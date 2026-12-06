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
      host: 'sentinel-charts.onrender.com',
      origin: 'https://sentinel-charts.onrender.com',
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
