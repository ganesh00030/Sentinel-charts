import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BybitInterval, BybitKline, SmcSentinelAlertRule } from '../../shared/types.ts';
import { AppDatabase } from '../db/database.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';
import type { BybitWsHub } from '../bybit/wsHub.ts';
import { AlertWorker, getLastClosedBarBoundary } from '../alerts/alertWorker.ts';
import { PropFirmGuardService } from '../trading/propFirmGuardService.ts';
import { PerpWsClient } from '../../src/lib/wsClient.ts';

test('AlertWorker does not loop reconcile REST calls on hydrated symbols with fewer than 15 historical bars', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-short-history-'));
  const db = new AppDatabase(path.join(tmpDir, 'test.sqlite'));
  try {
    const user = db.createUser('shorthist@test.local', 'hash', 'ShortHist');
    const weeklyRule: SmcSentinelAlertRule = {
      id: 'weekly-short-test',
      name: 'Weekly 1st BOS',
      enabled: true,
      timeframes: ['1W'],
      events: ['internal_bos_first'],
      combine: 'all',
      directions: ['bullish', 'bearish'],
      trendFilter: 'any',
      symbols: [],
      channels: ['in_app'],
      updatedAt: Date.now(),
    };
    db.upsertSmcEventConfig(user.id, [weeklyRule], ['NEWLISTUSDT']);

    const { openSec, closeMs } = getLastClosedBarBoundary('W', Date.UTC(2026, 11, 7, 12, 0, 0));
    // Simulate a newly listed pair with only 3 weekly candles in Bybit history
    const shortHistory: BybitKline[] = [
      {
        startTimeMs: (openSec - 2 * 604_800) * 1000,
        time: openSec - 2 * 604_800,
        open: 1,
        high: 1.1,
        low: 0.9,
        close: 1.05,
        volume: 100,
        turnover: 105,
        confirm: true,
      },
      {
        startTimeMs: (openSec - 604_800) * 1000,
        time: openSec - 604_800,
        open: 1.05,
        high: 1.2,
        low: 1.0,
        close: 1.15,
        volume: 100,
        turnover: 115,
        confirm: true,
      },
      {
        startTimeMs: openSec * 1000,
        time: openSec,
        open: 1.15,
        high: 1.25,
        low: 1.1,
        close: 1.22,
        volume: 100,
        turnover: 122,
        confirm: true,
      },
    ];

    let bypassCalls = 0;
    const mockRest = {
      getKlines: async (params: { symbol: string; interval: BybitInterval; bypassCache?: boolean }) => {
        if (params.bypassCache) bypassCalls += 1;
        return {
          symbol: params.symbol,
          interval: params.interval,
          klines: shortHistory,
          nextEndMs: null,
          hasMore: false,
        };
      },
      getTickers: async () => [],
    } as unknown as BybitRestClient;

    const mockWsHub = {
      onTicker: () => () => {},
      onKline: () => () => {},
      pinServerTopics: () => {},
      sendToUser: () => {},
    } as unknown as BybitWsHub;

    const worker = new AlertWorker(db, mockRest, mockWsHub, undefined, { batchWindowMs: 5 });
    // Pretend server started slightly before the weekly boundary
    (worker as unknown as { startedAtMs: number }).startedAtMs = closeMs - 1_000;
    worker.refresh(false);
    await new Promise((r) => setTimeout(r, 30));

    // First sweep past close+5s reconciles once and marks the short-history bar evaluated
    await worker.reconcileMissedCandleCloses(closeMs + 6_000);
    const callsAfterFirst = bypassCalls;
    assert.ok(callsAfterFirst <= 1, 'Expected at most one bypass REST call for initial short-history check');

    // Subsequent sweeps must make 0 REST calls for the same short-history bar
    await worker.reconcileMissedCandleCloses(closeMs + 10_000);
    await worker.reconcileMissedCandleCloses(closeMs + 15_000);
    await worker.reconcileMissedCandleCloses(closeMs + 20_000);
    assert.equal(bypassCalls, callsAfterFirst, 'Short-history hydrated bar must never loop reconcile REST calls');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AlertWorker backs off failed reconcile fetches instead of hammering Bybit every poll', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-reconcile-backoff-'));
  const db = new AppDatabase(path.join(tmpDir, 'test.sqlite'));
  try {
    const user = db.createUser('backoff@test.local', 'hash', 'Backoff');
    const rule: SmcSentinelAlertRule = {
      id: 'fail-backoff-test',
      name: '15m BOS',
      enabled: true,
      timeframes: ['15m'],
      events: ['internal_bos_first'],
      combine: 'all',
      directions: ['bullish', 'bearish'],
      trendFilter: 'any',
      symbols: [],
      channels: ['in_app'],
      updatedAt: Date.now(),
    };
    db.upsertSmcEventConfig(user.id, [rule], ['FAILUSDT']);

    const { closeMs } = getLastClosedBarBoundary('15', Date.now());
    let getKlinesCalls = 0;
    const mockRest = {
      getKlines: async () => {
        getKlinesCalls += 1;
        throw new Error('Bybit temporary 429 rate limit');
      },
      getTickers: async () => [],
    } as unknown as BybitRestClient;

    const mockWsHub = {
      onTicker: () => () => {},
      onKline: () => () => {},
      pinServerTopics: () => {},
      sendToUser: () => {},
    } as unknown as BybitWsHub;

    const worker = new AlertWorker(db, mockRest, mockWsHub, undefined, { batchWindowMs: 5 });
    (worker as unknown as { startedAtMs: number }).startedAtMs = closeMs - 1_000;
    worker.refresh(false);
    await new Promise((r) => setTimeout(r, 30));

    const callsBeforeSweep = getKlinesCalls;
    // Sweep inside failure backoff window repeatedly
    await worker.reconcileMissedCandleCloses(closeMs + 6_000);
    await worker.reconcileMissedCandleCloses(closeMs + 9_000);
    await worker.reconcileMissedCandleCloses(closeMs + 12_000);
    await worker.reconcileMissedCandleCloses(closeMs + 15_000);

    // Preload failed -> failedPreloadUntil is active for 30s from Date.now(), so sweeps must make 0 extra REST calls
    assert.equal(getKlinesCalls, callsBeforeSweep, 'Failed preload backoff must prevent repeat reconcile bursts');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PerpWsClient uses direct-bybit by default and isolates CRYPTOCAP:USDT.D + auth to lightweight Render sidecar', () => {
  const originalWebSocket = globalThis.WebSocket;
  const originalWindow = (globalThis as unknown as { window?: unknown }).window;
  const createdSockets: Array<{ url: string; sent: string[]; socket: FakeWs }> = [];

  class FakeWs {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    public readyState = FakeWs.CONNECTING;
    public onopen: (() => void) | null = null;
    public onmessage: ((ev: { data: string }) => void) | null = null;
    public onclose: (() => void) | null = null;
    public onerror: (() => void) | null = null;
    private readonly record: { url: string; sent: string[]; socket: FakeWs };

    constructor(url: string) {
      this.record = { url, sent: [], socket: this };
      createdSockets.push(this.record);
    }

    send(payload: string): void {
      this.record.sent.push(payload);
    }

    close(): void {
      this.readyState = FakeWs.CLOSED;
      this.onclose?.();
    }

    triggerOpen(): void {
      this.readyState = FakeWs.OPEN;
      this.onopen?.();
    }
  }

  (globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWs;
  (globalThis as unknown as { window: unknown }).window = {
    location: {
      protocol: 'https:',
      host: 'example-terminal.onrender.com',
      origin: 'https://example-terminal.onrender.com',
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const client = new PerpWsClient();
  try {
    assert.equal(client.getHealth().transport, 'direct-bybit');

    client.subscribe(['tickers.BTCUSDT', 'orderbook.50.BTCUSDT', 'tickers.CRYPTOCAP:USDT.D']);
    client.connect();

    const bybitConn = createdSockets.find((s) => s.url.includes('stream.bybit.com'));
    const backendConn = createdSockets.find((s) => !s.url.includes('stream.bybit.com'));

    assert.ok(bybitConn, 'Must connect directly to Bybit public linear WebSocket');
    assert.ok(backendConn, 'Should open lightweight sidecar only for CRYPTOCAP:USDT.D');

    bybitConn.socket.triggerOpen();
    backendConn.socket.triggerOpen();

    const bybitSubs = bybitConn.sent.join(' ');
    const backendSubs = backendConn.sent.join(' ');

    assert.ok(bybitSubs.includes('tickers.BTCUSDT'), 'Bybit socket receives Bybit ticker subscription');
    assert.ok(bybitSubs.includes('orderbook.50.BTCUSDT'), 'Bybit socket receives Bybit orderbook subscription');
    assert.ok(!bybitSubs.includes('CRYPTOCAP:USDT.D'), 'Bybit socket must never subscribe to CRYPTOCAP:USDT.D');

    assert.ok(backendSubs.includes('CRYPTOCAP:USDT.D'), 'Sidecar socket subscribes to CRYPTOCAP:USDT.D');
    assert.ok(!backendSubs.includes('BTCUSDT'), 'Render sidecar must NEVER subscribe to Bybit market streams');
  } finally {
    client.dispose();
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = originalWebSocket;
    (globalThis as unknown as { window?: unknown }).window = originalWindow;
  }
});

test('BybitRestClient.getTickers queries ?symbol= for single linear symbol instead of fetching full exchange list', async () => {
  const { BybitRestClient } = await import('../bybit/restClient.ts');
  const originalFetch = globalThis.fetch;
  const seenUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    seenUrls.push(url);
    return new Response(
      JSON.stringify({
        retCode: 0,
        retMsg: 'OK',
        time: Date.now(),
        result: {
          list: [
            {
              symbol: 'BTCUSDT',
              lastPrice: '100000',
              markPrice: '100000',
              indexPrice: '100000',
              price24hPcnt: '0.02',
              highPrice24h: '101000',
              lowPrice24h: '98000',
              turnover24h: '5000000000',
              volume24h: '50000',
              openInterest: '10000',
              openInterestValue: '1000000000',
              fundingRate: '0.0001',
              nextFundingTime: String(Date.now() + 3600_000),
              bid1Price: '99999',
              ask1Price: '100001',
            },
          ],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const client = new BybitRestClient();
    const tickers = await client.getTickers(['BTCUSDT']);
    assert.equal(tickers.length, 1);
    assert.equal(tickers[0].symbol, 'BTCUSDT');
    assert.equal(seenUrls.length, 1);
    assert.ok(
      seenUrls[0].includes('/v5/market/tickers?category=linear&symbol=BTCUSDT'),
      `Expected single-symbol ticker query, got ${seenUrls[0]}`
    );
    assert.ok(
      !seenUrls.some((u) => u.includes('/v5/market/instruments-info')),
      'Single-symbol lookup must not fetch full instruments-info list'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('PaperTradingWorker skips background REST kline polling while WS is connected and symbol ticks are fresh', async () => {
  const { PaperTradingWorker } = await import('../trading/paperTradingWorker.ts');
  const { createDefaultPaperAccount, placePaperOrder } = await import('../../src/lib/paperTrading.ts');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-paper-ws-skip-'));
  const db = new AppDatabase(path.join(tmpDir, 'test.sqlite'));
  try {
    const user = db.createUser('paperws@test.local', 'hash', 'PaperWS');
    const now = Date.now();
    const state = placePaperOrder(createDefaultPaperAccount(10_000), {
      id: 'limit-1',
      symbol: 'BTCUSDT',
      side: 'Buy',
      orderType: 'Limit',
      qty: 0.1,
      entryPrice: 80_000,
      leverage: 10,
      livePrice: 100_000,
      takeProfit: null,
      stopLoss: null,
      nowMs: now - 10_000,
    });
    db.savePaperAccount(user.id, state, now - 10_000);

    let klineRestCalls = 0;
    const mockRest = {
      getKlines: async (params: { symbol: string; interval: BybitInterval }) => {
        klineRestCalls += 1;
        return {
          symbol: params.symbol,
          interval: params.interval,
          klines: [
            {
              time: Math.floor(now / 1000) - 60,
              startTimeMs: now - 60_000,
              open: 100_000,
              high: 100_100,
              low: 99_900,
              close: 100_050,
              volume: 10,
              turnover: 1_000_000,
              confirm: true,
            },
          ],
          nextEndMs: null,
          hasMore: false,
        };
      },
    } as unknown as BybitRestClient;

    let tickerCb: ((sym: string, delta: { lastPrice?: number }) => void) | null = null;
    const mockWsHub = {
      onTicker: (cb: (sym: string, delta: { lastPrice?: number }) => void) => {
        tickerCb = cb;
        return () => {};
      },
      onKline: () => () => {},
      onUpstreamReconnect: () => () => {},
      pinServerTopics: () => {},
      sendToUser: () => {},
      getStatus: () => ({ upstreamConnected: true, activeClients: 0, subscribedTopics: [] }),
    } as unknown as BybitWsHub;

    const worker = new PaperTradingWorker(db, mockRest, mockWsHub);
    worker.start();
    await new Promise((r) => setTimeout(r, 25));
    const afterStartupCalls = klineRestCalls;
    assert.ok(afterStartupCalls >= 1, 'Startup reconciliation should fetch initial klines once');

    // Feed a fresh live WS tick for BTCUSDT -> background interval reconcile should skip REST
    tickerCb!('BTCUSDT', { lastPrice: 100_020 });
    await worker.reconcileAllActiveSymbols(true);
    assert.equal(
      klineRestCalls,
      afterStartupCalls,
      'Must skip redundant REST kline call when WS is connected and symbol tick is fresh'
    );
    worker.stop();
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('BybitOrderFillMonitor skips getPositions when no open orders exist', async () => {
  const { BybitOrderFillMonitor } = await import('../trading/bybitOrderFillMonitor.ts');
  const { encryptVaultSecret } = await import('../bybit/privateClient.ts');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-fill-idle-'));
  const db = new AppDatabase(path.join(tmpDir, 'test.sqlite'));
  try {
    const user = db.createUser('fillidle@test.local', 'hash', 'FillIdle');
    db.upsertTradeCredentials(user.id, {
      apiKeyEnc: encryptVaultSecret('KEY_TEST_123456'),
      apiSecretEnc: encryptVaultSecret('SECRET_TEST_123456'),
      apiKeyMask: 'KEY_...3456',
      testnet: false,
      environment: 'mainnet',
      accountSlot: 'bybit_1',
    });

    let positionsCalls = 0;
    let openOrderCalls = 0;
    const monitor = new BybitOrderFillMonitor(db, {
      clientFactory: () => ({
        getOpenOrders: async () => {
          openOrderCalls += 1;
          return [];
        },
        getPositions: async () => {
          positionsCalls += 1;
          return [];
        },
        getExecutions: async () => [],
      }),
    });

    await monitor.pollAllAccounts();
    assert.equal(openOrderCalls, 1);
    assert.equal(positionsCalls, 0, 'Must skip getPositions when openOrders is empty');
    monitor.stop();
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AlertWorker best-hybrid pins WS only for price/non-SMC rules, polls SMC on 5-minute sweeps with limit=5, and auto-heals >4 bar gaps', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-hybrid-alerts-'));
  const db = new AppDatabase(path.join(tmpDir, 'test.sqlite'));
  try {
    const user = db.createUser('hybrid@test.local', 'hash', 'HybridUser');
    const smcRule: SmcSentinelAlertRule = {
      id: 'hybrid-smc-15m',
      name: '15m SMC',
      enabled: true,
      timeframes: ['15m'],
      events: ['internal_bos_first'],
      combine: 'all',
      directions: ['bullish', 'bearish'],
      trendFilter: 'any',
      symbols: [],
      channels: ['in_app'],
      updatedAt: Date.now(),
    };
    db.upsertSmcEventConfig(user.id, [smcRule], ['BTCUSDT']);

    db.createAlert(user.id, {
      symbol: 'ETHUSDT',
      timeframe: '15',
      conditionType: 'price_above',
      thresholdValue: 4000,
      channels: ['in_app'],
      frequency: 'once',
    });
    db.createAlert(user.id, {
      symbol: 'SOLUSDT',
      timeframe: '15',
      conditionType: 'rsi_above',
      thresholdValue: 70,
      channels: ['in_app'],
      frequency: 'once',
    });

    const { openSec, closeMs } = getLastClosedBarBoundary('15', Date.UTC(2026, 11, 16, 10, 15, 0));
    const buildBars = (endSec: number, count: number): BybitKline[] => {
      const list: BybitKline[] = [];
      for (let i = count - 1; i >= 0; i -= 1) {
        const t = endSec - i * 900;
        list.push({
          time: t,
          startTimeMs: t * 1000,
          open: 100,
          high: 101,
          low: 99,
          close: 100.5,
          volume: 100,
          turnover: 10050,
          confirm: true,
        });
      }
      return list;
    };

    let currentEndSec = openSec - 900;
    const restCalls: Array<{ symbol: string; interval: BybitInterval; limit?: number; bypassCache?: boolean }> = [];
    const mockRest = {
      getKlines: async (params: {
        symbol: string;
        interval: BybitInterval;
        limit?: number;
        bypassCache?: boolean;
      }) => {
        restCalls.push(params);
        return {
          symbol: params.symbol,
          interval: params.interval,
          klines: buildBars(currentEndSec, 60),
          nextEndMs: null,
          hasMore: false,
        };
      },
      getTickers: async () => [],
    } as unknown as BybitRestClient;

    const pinnedTopics: string[] = [];
    const mockWsHub = {
      onTicker: () => () => {},
      onKline: () => () => {},
      pinServerTopics: (_source: string, topics: string[]) => {
        pinnedTopics.splice(0, pinnedTopics.length, ...topics);
      },
      sendToUser: () => {},
    } as unknown as BybitWsHub;

    const worker = new AlertWorker(db, mockRest, mockWsHub, undefined, { batchWindowMs: 5 });
    (worker as unknown as { startedAtMs: number }).startedAtMs = closeMs - 900_000;
    worker.refresh(false);

    // 1. Selective WS pinning: tickers.ETHUSDT & kline.15.SOLUSDT pinned; SMC BTCUSDT NOT pinned 24/7
    assert.ok(pinnedTopics.includes('tickers.ETHUSDT'), 'Price/drawing alert must keep live WS ticker pin');
    assert.ok(pinnedTopics.includes('kline.15.SOLUSDT'), 'Non-SMC candle alert keeps WS kline pin');
    assert.ok(!pinnedTopics.includes('kline.15.BTCUSDT'), 'SMC watchlist pair must not pin 24/7 WS kline');

    await new Promise((r) => setTimeout(r, 40));
    assert.ok(
      restCalls.some((c) => c.symbol === 'BTCUSDT' && c.limit === 250 && !c.bypassCache),
      'Initial preload should hydrate BTCUSDT:15 once'
    );
    restCalls.length = 0;

    // 2. Non-SMC only sweep (30s fallback) must NOT query BTCUSDT
    await worker.reconcileMissedCandleCloses(closeMs + 6_000, {
      includeSmc: false,
      includeActiveRules: true,
    });
    assert.ok(
      !restCalls.some((c) => c.symbol === 'BTCUSDT'),
      'includeSmc=false sweep must skip SMC watchlist REST polling'
    );

    // 3. 5-minute hybrid SMC sweep (1 bar newer than hydrated tail) uses lightweight limit=5
    restCalls.length = 0;
    currentEndSec = openSec;
    await worker.reconcileMissedCandleCloses(closeMs + 6_000, {
      includeSmc: true,
      includeActiveRules: true,
    });
    const smallCatchup = restCalls.find((c) => c.symbol === 'BTCUSDT' && c.bypassCache);
    assert.ok(smallCatchup, '5-minute sweep should evaluate due BTCUSDT close');
    assert.equal(smallCatchup.limit, 5, 'Contiguous 5-minute catch-up should only request limit=5');

    // Repeat call for same closed bar makes 0 REST calls
    restCalls.length = 0;
    await worker.reconcileMissedCandleCloses(closeMs + 12_000, {
      includeSmc: true,
      includeActiveRules: true,
    });
    assert.equal(restCalls.length, 0, 'Already evaluated bar must make 0 repeat REST calls');

    // 4. Gap > 4 bars auto-heals by falling back to limit=250
    const sixBarsLaterOpenSec = openSec + 6 * 900;
    const sixBarsLaterCloseMs = closeMs + 6 * 900 * 1000;
    currentEndSec = sixBarsLaterOpenSec;
    await worker.reconcileMissedCandleCloses(sixBarsLaterCloseMs + 6_000, {
      includeSmc: true,
      includeActiveRules: true,
    });
    const gapHeal = restCalls.find((c) => c.symbol === 'BTCUSDT' && c.bypassCache);
    assert.ok(gapHeal, 'Expected gap-heal REST fetch for BTCUSDT');
    assert.equal(gapHeal.limit, 250, 'Gap >4 bars must auto-heal with PRELOAD_CANDLE_LIMIT (250)');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PropFirmGuardService slows idle polls, caches closedPnl, shares snapshots, and preserves realizedPnl on historySkipped', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-propguard-bw-'));
  const db = new AppDatabase(path.join(tmpDir, 'test.sqlite'));
  try {
    const user = db.createUser('pgbw@test.local', 'hash', 'PropGuardBW');
    let nowMs = Date.UTC(2026, 11, 24, 12, 0, 0);
    let walletCalls = 0;
    let closedPnlCalls = 0;
    let sharedSnapshots = 0;

    const svc = new PropFirmGuardService(db, {
      nowMs: () => nowMs,
      pollIntervalMs: 20_000,
      idlePollIntervalMs: 120_000,
      onAccountSnapshot: () => {
        sharedSnapshots += 1;
      },
      credentialResolver: (_uid, slot) => ({
        creds: { apiKey: 'k', apiSecret: 's', testnet: true, environment: 'testnet' },
        status: {
          connected: slot === 'bybit_1',
          source: slot === 'bybit_1' ? 'user' : 'none',
          testnet: true,
          environment: 'testnet',
          apiKeyMask: 'k***',
          updatedAt: null,
          accountSlot: slot,
        },
      }),
      clientFactory: () => ({
        getWalletBalance: async () => {
          walletCalls += 1;
          return {
            totalEquity: 1050,
            totalAvailableBalance: 1050,
            totalWalletBalance: 1050,
            totalPerpUPL: 0,
            accountIMRate: 0,
            accountMMRate: 0,
          };
        },
        getPositions: async () => [],
        getOpenOrders: async () => [],
        getClosedPnl: async () => {
          closedPnlCalls += 1;
          return [
            {
              id: 'pnl-1',
              orderId: 'ord-1',
              symbol: 'BTCUSDT',
              side: 'Sell',
              qty: 0.01,
              avgEntryPrice: 100000,
              avgExitPrice: 105000,
              leverage: 10,
              closedPnl: 50,
              orderType: 'Market',
              execType: 'Trade',
              createdTime: nowMs - 60_000,
              updatedTime: nowMs - 60_000,
            },
          ];
        },
        cancelPendingEntryOrders: async () => ({ cancelledOrderIds: [], failedCount: 0 }),
        closePositionMarket: async () => ({ orderId: 'o1', orderLinkId: 'l1' }),
        placeOrder: async () => ({ orderId: 'o1', orderLinkId: 'l1' }),
        setTradingStop: async () => ({ ok: true }),
      }),
    });

    // 1. Initial sync fetches wallet + positions + openOrders + closedPnl and shares snapshot
    await svc.syncAccount(user.id, 'bybit_1', { respectCadence: true });
    assert.equal(walletCalls, 1);
    assert.equal(closedPnlCalls, 1);
    assert.equal(sharedSnapshots, 1);

    // 2. Idle account skips poll at +30s when respectCadence is true
    nowMs += 30_000;
    await svc.syncAccount(user.id, 'bybit_1', { respectCadence: true });
    assert.equal(walletCalls, 1);

    // 3. Idle account polls after 120s, but skips closedPnl because positions are unchanged and <5m elapsed
    nowMs += 95_000;
    await svc.syncAccount(user.id, 'bybit_1', { respectCadence: true });
    assert.equal(walletCalls, 2);
    assert.equal(closedPnlCalls, 1);
    assert.equal(sharedSnapshots, 2);

    // 4. Lightweight dashboard snapshot with historySkipped preserves cached realizedPnl=50
    const afterLight = await svc.processDashboardSnapshot(user.id, 'bybit_1', {
      testnet: true,
      environment: 'testnet',
      wallet: {
        totalEquity: 1050,
        totalAvailableBalance: 1050,
        totalWalletBalance: 1050,
        totalPerpUPL: 0,
        accountIMRate: 0,
        accountMMRate: 0,
      },
      positions: [],
      openOrders: [],
      executions: [],
      closedPnl: [],
      historySkipped: true,
      updatedAt: new Date(nowMs).toISOString(),
    });
    assert.equal(afterLight.dailyState.realizedPnl, 50);

    // 5. After 5 minutes elapsed, closedPnl refreshes automatically
    nowMs += 5 * 60_000;
    await svc.syncAccount(user.id, 'bybit_1', { respectCadence: true });
    assert.equal(closedPnlCalls, 2);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});



