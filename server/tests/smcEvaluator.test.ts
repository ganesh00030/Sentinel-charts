import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BybitInterval, BybitKline, SmcSentinelAlertRule } from '../../shared/types.ts';
import { AlertWorker, getLastClosedBarBoundary } from '../alerts/alertWorker.ts';
import {
  evaluateSmcEventRulesForBar,
  mapSmcTfToBybitInterval,
} from '../alerts/smcEvaluator.ts';
import { TelegramService } from '../alerts/telegramService.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';
import type { BybitWsHub } from '../bybit/wsHub.ts';
import { AppDatabase } from '../db/database.ts';
import {
  ALL_SMC_EVENTS_MAP,
  DEFAULT_ALERTS_WATCHLIST,
  DEFAULT_SMC_SENTINEL_RULES,
  parseSmcSentinelBackupJson,
  upgradeDefaultAlertsWatchlistIfNeeded,
  upgradeDefaultSmcRulesIfNeeded,
} from '../../src/lib/smcSentinelConfig.ts';

function makeCandles(
  count: number,
  fn: (i: number) => { o: number; h: number; l: number; c: number },
  intervalSec = 900
): BybitKline[] {
  const baseSec = 1_700_000_000;
  const out: BybitKline[] = [];
  for (let i = 0; i < count; i += 1) {
    const { o, h, l, c } = fn(i);
    const t = baseSec + i * intervalSec;
    out.push({
      time: t,
      startTimeMs: t * 1000,
      open: o,
      high: h,
      low: l,
      close: c,
      volume: 1000 + i * 10,
      turnover: c * (1000 + i * 10),
      confirm: true,
    });
  }
  return out;
}

test('mapSmcTfToBybitInterval maps all SMC Sentinel timeframes cleanly', () => {
  assert.equal(mapSmcTfToBybitInterval('15m'), '15');
  assert.equal(mapSmcTfToBybitInterval('1H'), '60');
  assert.equal(mapSmcTfToBybitInterval('4H'), '240');
  assert.equal(mapSmcTfToBybitInterval('1D'), 'D');
  assert.equal(mapSmcTfToBybitInterval('1W'), 'W');
  assert.equal(mapSmcTfToBybitInterval('M'), 'M');
});

test('evaluateSmcEventRulesForBar detects RSI regime cross and respects isConfirmedClose', () => {
  // Build 60 bars: drop steadily through bar 38 (forcing Wilder RSI-14 <= 40 within lookback),
  // alternate small bars 39..58 (keeping RSI around ~48-54 < 60), then surge on bar 59 to cross >= 60.
  const klines = makeCandles(60, (i) => {
    if (i <= 38) {
      const p = 120 - i * 0.9;
      return { o: p + 0.4, h: p + 0.5, l: p - 0.5, c: p };
    }
    if (i < 59) {
      const base = 85.8 + (i % 2 === 0 ? 0.4 : -0.3);
      return { o: base - 0.2, h: base + 0.5, l: base - 0.5, c: base };
    }
    return { o: 85.5, h: 99, l: 85.2, c: 98.5 };
  });

  const rule: SmcSentinelAlertRule = {
    id: 'rule-rsi-test',
    name: 'RSI Up Rule',
    enabled: true,
    timeframes: ['15m'],
    events: ['rsi_up', 'rsi_down'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    updatedAt: Date.now(),
  };

  const unconfirmed = evaluateSmcEventRulesForBar({
    rules: [rule],
    symbol: 'BTCUSDT',
    timeframeLabel: '15m',
    klines,
    isConfirmedClose: false,
  });
  assert.equal(unconfirmed.length, 0, 'RSI cross must wait for candle close confirmation');

  const confirmed = evaluateSmcEventRulesForBar({
    rules: [rule],
    symbol: 'BTCUSDT',
    timeframeLabel: '15m',
    klines,
    isConfirmedClose: true,
  });
  assert.equal(confirmed.length, 1);
  assert.equal(confirmed[0].direction, 'bullish');
  assert.ok(confirmed[0].matchedEvents.includes('rsi_up'));
});

test('AppDatabase stores and retrieves smc_event_configs and merges smc_event_logs into listAlertLogs', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-smc-db-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = new AppDatabase(dbPath);
  try {
    const user = db.createUser('smc@test.local', 'hash', 'SMC Tester');
    const rule: SmcSentinelAlertRule = {
      id: 'smc-rule-1',
      name: '15m CHoCH',
      enabled: true,
      timeframes: ['15m'],
      events: ['internal_choch'],
      combine: 'all',
      directions: ['bullish', 'bearish'],
      trendFilter: 'any',
      symbols: [],
      updatedAt: Date.now(),
    };

    const saved = db.upsertSmcEventConfig(user.id, [rule], ['btcusdt', 'ETHUSDT', 'BTCUSDT']);
    assert.deepEqual(saved.watchlist, ['BTCUSDT', 'ETHUSDT']);

    const loaded = db.getSmcEventConfig(user.id);
    assert.ok(loaded);
    assert.equal(loaded.rules.length, 1);
    assert.equal(loaded.rules[0].name, '15m CHoCH');
    assert.deepEqual(loaded.watchlist, ['BTCUSDT', 'ETHUSDT']);

    const log = db.recordSmcEventTrigger({
      ruleId: rule.id,
      userId: user.id,
      symbol: 'BTCUSDT',
      triggerPrice: 95000,
      message: 'BTCUSDT (15m) Bullish · Internal CHoCH [15m CHoCH]',
      deliveredChannels: ['in_app', 'telegram'],
    });
    assert.equal(log.symbol, 'BTCUSDT');

    const logs = db.listAlertLogs(user.id, 10);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].alertId, rule.id);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DEFAULT_SMC_SENTINEL_RULES includes all 14 backup rules and 74 watchlist pairs with valid event IDs', () => {
  assert.equal(DEFAULT_SMC_SENTINEL_RULES.length, 14);
  assert.equal(DEFAULT_ALERTS_WATCHLIST.length, 74);
  assert.ok(DEFAULT_ALERTS_WATCHLIST.includes('XAUUSDT'));
  assert.ok(DEFAULT_ALERTS_WATCHLIST.includes('ZROUSDT'));

  for (const rule of DEFAULT_SMC_SENTINEL_RULES) {
    assert.ok(rule.events.length > 0, `Rule ${rule.name} should have events`);
    for (const evId of rule.events) {
      assert.ok(ALL_SMC_EVENTS_MAP[evId], `Unknown event ID ${evId} in ${rule.name}`);
    }
  }

  const parsedV2 = parseSmcSentinelBackupJson(
    JSON.stringify({
      version: 2,
      data: {
        smcSavedAlertsV2: [
          {
            id: 'f2cqr8vy',
            name: '15m C/B vt Rsi',
            enabled: true,
            timeframes: ['15m'],
            events: ['Internal CHoCH', 'Internal 1st BOS', 'RSI Up', 'RSI Down'],
            directions: ['Bullish', 'Bearish'],
            combine: 'all',
            symbols: [],
            trendFilter: 'any',
          },
        ],
        smcWatchPairs: ['btcusdt', 'XAUUSDT'],
      },
    })
  );
  assert.equal(parsedV2.smcRules?.length, 1);
  assert.deepEqual(parsedV2.smcRules?.[0].events, [
    'internal_choch',
    'internal_bos_first',
    'rsi_up',
    'rsi_down',
  ]);
  assert.deepEqual(parsedV2.smcRules?.[0].directions, ['bullish', 'bearish']);
  assert.deepEqual(parsedV2.alertsWatchlist, ['BTCUSDT', 'XAUUSDT']);

  const upgraded = upgradeDefaultSmcRulesIfNeeded([
    { ...DEFAULT_SMC_SENTINEL_RULES[0], id: 'smc-rule-fvg-htf' },
    { ...DEFAULT_SMC_SENTINEL_RULES[1], id: 'smc-rule-15m-cb-rsi' },
    { ...DEFAULT_SMC_SENTINEL_RULES[2], id: 'smc-rule-wd41-cb-rsi' },
    { ...DEFAULT_SMC_SENTINEL_RULES[3], id: 'smc-rule-htf-fvg-dtap' },
  ]);
  assert.equal(upgraded.upgraded, true);
  assert.equal(upgraded.rules.length, 14);

  const legacy73 = DEFAULT_ALERTS_WATCHLIST.filter((s) => s !== 'ZROUSDT');
  const upgraded73 = upgradeDefaultAlertsWatchlistIfNeeded(legacy73);
  assert.equal(upgraded73.upgraded, true);
  assert.equal(upgraded73.watchlist.length, 74);
  assert.ok(upgraded73.watchlist.includes('ZROUSDT'));

  const legacy72 = DEFAULT_ALERTS_WATCHLIST.filter((s) => s !== 'XAUUSDT' && s !== 'ZROUSDT');
  const upgraded72 = upgradeDefaultAlertsWatchlistIfNeeded(legacy72);
  assert.equal(upgraded72.upgraded, true);
  assert.equal(upgraded72.watchlist.length, 74);
  assert.ok(upgraded72.watchlist.includes('XAUUSDT'));
  assert.ok(upgraded72.watchlist.includes('ZROUSDT'));

  const customList = Array.from({ length: 73 }, (_, i) => `CUSTOM${i}USDT`);
  const customRes = upgradeDefaultAlertsWatchlistIfNeeded(customList);
  assert.equal(customRes.upgraded, false);
});

test('AlertWorker preloads 500 historical candles and merges early live WS kline without stalling', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-worker-preload-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = new AppDatabase(dbPath);
  try {
    const user = db.createUser('preload@test.local', 'hash', 'Preload User');
    const rule: SmcSentinelAlertRule = {
      id: 'rule-ema-200-test',
      name: '15m EMA200',
      enabled: true,
      timeframes: ['15m'],
      events: ['rsi_up'],
      combine: 'all',
      directions: ['bullish'],
      trendFilter: 'any',
      symbols: ['BTCUSDT'],
      updatedAt: Date.now(),
    };
    db.upsertSmcEventConfig(user.id, [rule], ['BTCUSDT']);

    const histCandles = makeCandles(249, (i) => {
      if (i <= 228) {
        const p = 140 - i * 0.25;
        return { o: p + 0.3, h: p + 0.5, l: p - 0.5, c: p };
      }
      const base = 83 + (i % 2 === 0 ? 0.4 : -0.3);
      return { o: base - 0.2, h: base + 0.5, l: base - 0.5, c: base };
    });
    const lastHist = histCandles[histCandles.length - 1];
    const liveCandle: BybitKline = {
      time: lastHist.time + 900,
      startTimeMs: (lastHist.time + 900) * 1000,
      open: 83.2,
      high: 84.0,
      low: 82.8,
      close: 83.6,
      volume: 4200,
      turnover: 83.6 * 4200,
      confirm: false,
    };

    const restCalls: Array<{ symbol: string; interval: BybitInterval; limit?: number }> = [];
    const mockRest = {
      getKlines: async (params: { symbol: string; interval: BybitInterval; limit?: number }) => {
        restCalls.push(params);
        return {
          symbol: params.symbol,
          interval: params.interval,
          klines: histCandles,
          nextEndMs: null,
          hasMore: false,
        };
      },
      getTickers: async () => [],
    } as unknown as BybitRestClient;

    const sentLogs: unknown[] = [];
    const mockWsHub = {
      onTicker: () => () => {},
      onKline: () => () => {},
      pinServerTopics: () => {},
      sendToUser: (_userId: string, payload: unknown) => {
        sentLogs.push(payload);
      },
    } as unknown as BybitWsHub;

    const worker = new AlertWorker(db, mockRest, mockWsHub, undefined, { batchWindowMs: 10 });
    worker.refresh(false);

    // Wait for initial preload queued by refresh(), then simulate an early live kline before hydration on a fresh rule
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(restCalls.length >= 1);
    assert.equal(restCalls[0].limit, 500);

    // Now simulate an unhydrated key receiving a live WS kline BEFORE REST completes
    const ethRule: SmcSentinelAlertRule = {
      ...rule,
      id: 'rule-eth-race',
      symbols: ['ETHUSDT'],
    };
    db.upsertSmcEventConfig(user.id, [ethRule], ['ETHUSDT']);
    // Refresh populates smcIndexByKey; immediately inject a live kline before REST resolves
    let releaseRest!: () => void;
    const ethRestPromise = new Promise<void>((resolve) => {
      releaseRest = resolve;
    });
    (mockRest as unknown as { getKlines: typeof mockRest.getKlines }).getKlines = async (params) => {
      restCalls.push(params);
      await ethRestPromise;
      return {
        symbol: params.symbol,
        interval: params.interval,
        klines: histCandles,
        nextEndMs: null,
        hasMore: false,
      };
    };

    worker.refresh(false);
    // Live WS kline arrives while REST preload is still in flight
    worker.handleKline('ETHUSDT', '15', liveCandle);
    releaseRest();
    await new Promise((resolve) => setTimeout(resolve, 30));

    const diag = worker.getDiagnostics();
    assert.ok(diag.hydratedBuffers >= 1, 'ETHUSDT buffer should hydrate despite early WS kline');

    // Next confirmed candle close on hydrated 250-candle buffer should fire RSI Up rule
    const confirmBar: BybitKline = {
      time: liveCandle.time,
      startTimeMs: liveCandle.startTimeMs,
      open: 83.2,
      high: 99.5,
      low: 83.0,
      close: 98.5,
      volume: 5000,
      turnover: 98.5 * 5000,
      confirm: true,
    };
    worker.handleKline('ETHUSDT', '15', confirmBar);
    await worker.flushPendingSmcBatches();

    const dbLogs = db.listAlertLogs(user.id, 10);
    assert.ok(dbLogs.length >= 1, 'Expected SMC rule to trigger once 250-candle buffer hydrated');
    assert.equal(dbLogs[0].symbol, 'ETHUSDT');
    assert.ok(sentLogs.length >= 1);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AlertWorker enables 24/7 env-only fallback when TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set without DB users', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-worker-env-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = new AppDatabase(dbPath);
  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevChat = process.env.TELEGRAM_CHAT_ID;
  const prevAuto = process.env.TELEGRAM_AUTO_TOPICS;
  const prevFallback = process.env.SMC_ENV_FALLBACK;
  const origFetch = globalThis.fetch;

  try {
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_BOT_TOKEN';
    process.env.TELEGRAM_CHAT_ID = '-1001234567890';
    process.env.TELEGRAM_AUTO_TOPICS = 'false';
    delete process.env.SMC_ENV_FALLBACK;

    const telegramCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      telegramCalls.push({ url, body });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    // 32 bars: swing high 130 at idx 6, drop to 100, internal high 115 at idx 25, pullback to 106, then bar 32 breaks 115 at 118 (< 130)
    const wave = [
      115, 118, 121, 124, 127, 129, 130, 126, 122, 118, 114, 110, 106, 103, 100,
      102, 104, 106, 108, 110, 112, 113, 114, 114.5, 115, 112, 110, 108, 106, 107, 109, 112,
    ];
    const baseSec = 1_700_000_000;
    const histCandles: BybitKline[] = wave.map((close, idx) => {
      const open = idx === 0 ? close - 0.5 : wave[idx - 1];
      const t = baseSec + idx * 3600;
      return {
        time: t,
        startTimeMs: t * 1000,
        open,
        high: Math.max(open, close) + 0.5,
        low: Math.min(open, close) - 0.5,
        close,
        volume: 500,
        turnover: 500 * close,
        confirm: true,
      };
    });

    const mockRest = {
      getKlines: async (params: { symbol: string; interval: BybitInterval }) => ({
        symbol: params.symbol,
        interval: params.interval,
        klines: histCandles,
        nextEndMs: null,
        hasMore: false,
      }),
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

    const telegram = new TelegramService(db);
    const worker = new AlertWorker(db, mockRest, mockWsHub, telegram, { batchWindowMs: 10 });
    worker.refresh(false);

    const diag = worker.getDiagnostics();
    assert.equal(diag.envFallbackActive, true);
    assert.equal(diag.smcEventRules, DEFAULT_SMC_SENTINEL_RULES.length);
    assert.ok(pinnedTopics.includes('kline.60.BTCUSDT'));

    // Let background preload queue settle, ensure BTCUSDT:60 buffer is ready, then feed internal structure-break bar
    await new Promise((resolve) => setTimeout(resolve, 40));
    await worker.ensureCandleBuffer('BTCUSDT', '60');
    const lastHist = histCandles[histCandles.length - 1];
    worker.handleKline('BTCUSDT', '60', {
      time: lastHist.time + 3600,
      startTimeMs: (lastHist.time + 3600) * 1000,
      open: 112,
      high: 119,
      low: 111.5,
      close: 118,
      volume: 3000,
      turnover: 118 * 3000,
      confirm: true,
    });

    await worker.flushPendingSmcBatches();
    assert.ok(
      telegramCalls.some(
        (c) => c.url.includes('sendMessage') && c.body.chat_id === '-1001234567890'
      ),
      'Expected env-only 24/7 fallback to dispatch alert to TELEGRAM_CHAT_ID'
    );
  } finally {
    globalThis.fetch = origFetch;
    if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevToken;
    if (prevChat === undefined) delete process.env.TELEGRAM_CHAT_ID;
    else process.env.TELEGRAM_CHAT_ID = prevChat;
    if (prevAuto === undefined) delete process.env.TELEGRAM_AUTO_TOPICS;
    else process.env.TELEGRAM_AUTO_TOPICS = prevAuto;
    if (prevFallback === undefined) delete process.env.SMC_ENV_FALLBACK;
    else process.env.SMC_ENV_FALLBACK = prevFallback;
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AlertWorker groups multiple pairs firing the same SMC event on the same candle into ONE SMC_bot message and deduplicates overlapping rules', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-worker-group-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = new AppDatabase(dbPath);
  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevChat = process.env.TELEGRAM_CHAT_ID;
  const prevAuto = process.env.TELEGRAM_AUTO_TOPICS;
  const origFetch = globalThis.fetch;

  try {
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_BOT_TOKEN';
    process.env.TELEGRAM_CHAT_ID = '-1001234567890';
    process.env.TELEGRAM_AUTO_TOPICS = 'false';

    const user = db.createUser('group@test.local', 'hash', 'Group Tester');
    db.upsertPushConfig(user.id, {
      telegramChatId: '-1001234567890',
      telegramAutoTopics: false,
      platform: 'web',
    });

    // Two overlapping rules both matching rsi_up on 1H — must NOT duplicate!
    const ruleA: SmcSentinelAlertRule = {
      id: 'rule-overlap-a',
      name: 'Rule A',
      enabled: true,
      timeframes: ['1H'],
      events: ['rsi_up'],
      combine: 'all',
      directions: ['bullish'],
      trendFilter: 'any',
      symbols: [],
      updatedAt: Date.now(),
    };
    const ruleB: SmcSentinelAlertRule = {
      id: 'rule-overlap-b',
      name: 'Rule B',
      enabled: true,
      timeframes: ['1H'],
      events: ['rsi_up'],
      combine: 'all',
      directions: ['bullish'],
      trendFilter: 'any',
      symbols: [],
      updatedAt: Date.now(),
    };
    db.upsertSmcEventConfig(user.id, [ruleA, ruleB], ['WLDUSDT', 'LINKUSDT', 'HYPEUSDT']);

    const sentMessages: string[] = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as { text?: string }) : {};
      if (body.text) sentMessages.push(body.text);
      return new Response(JSON.stringify({ ok: true, result: { message_id: 100 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const histCandles = makeCandles(
      59,
      (i) => {
        if (i <= 38) {
          const p = 120 - i * 0.9;
          return { o: p + 0.4, h: p + 0.5, l: p - 0.5, c: p };
        }
        const base = 85.8 + (i % 2 === 0 ? 0.4 : -0.3);
        return { o: base - 0.2, h: base + 0.5, l: base - 0.5, c: base };
      },
      3600
    );

    const mockRest = {
      getKlines: async (params: { symbol: string; interval: BybitInterval }) => ({
        symbol: params.symbol,
        interval: params.interval,
        klines: histCandles,
        nextEndMs: null,
        hasMore: false,
      }),
      getTickers: async () => [],
    } as unknown as BybitRestClient;

    const wsEvents: Array<{ type: string; log: { symbols?: string[]; eventIds?: string[] } }> = [];
    const mockWsHub = {
      onTicker: () => () => {},
      onKline: () => () => {},
      pinServerTopics: () => {},
      sendToUser: (_userId: string, payload: unknown) => {
        wsEvents.push(payload as { type: string; log: { symbols?: string[]; eventIds?: string[] } });
      },
    } as unknown as BybitWsHub;

    const telegram = new TelegramService(db);
    const worker = new AlertWorker(db, mockRest, mockWsHub, telegram, { batchWindowMs: 25 });
    worker.refresh(false);
    await new Promise((resolve) => setTimeout(resolve, 40));

    const lastHist = histCandles[histCandles.length - 1];
    const surgeBar: BybitKline = {
      time: lastHist.time + 3600,
      startTimeMs: (lastHist.time + 3600) * 1000,
      open: 85.5,
      high: 99,
      low: 85.2,
      close: 98.5,
      volume: 4000,
      turnover: 98.5 * 4000,
      confirm: true,
    };

    // Unconfirmed mid-bar candle must NEVER trigger
    worker.handleKline('HYPEUSDT', '60', { ...surgeBar, confirm: false });
    await worker.flushPendingSmcBatches();
    assert.equal(sentMessages.length, 0, 'Unconfirmed candles must not fire SMC alerts');

    // All 3 pairs close on the exact same 1H bar
    worker.handleKline('WLDUSDT', '60', surgeBar);
    worker.handleKline('LINKUSDT', '60', surgeBar);
    worker.handleKline('HYPEUSDT', '60', surgeBar);

    await worker.flushPendingSmcBatches();

    assert.equal(sentMessages.length, 1, 'All 3 pairs must be grouped into ONE Telegram message');
    const msg = sentMessages[0];
    assert.ok(msg.includes('🟢 <u><b> # H1 RSI Up:</b></u>'), `Unexpected header: ${msg}`);
    assert.ok(!msg.includes('SMC Bullish BOS'), 'Must never hardcode SMC Bullish BOS');
    assert.ok(
      msg.includes('▶️ HYPEUSDT.P - 1H\n▶️ LINKUSDT.P - 1H\n▶️ WLDUSDT.P - 1H'),
      `Pairs must be sorted alphabetically in SMC_bot format: ${msg}`
    );
    assert.ok(msg.includes('🕒 Candle close:'), 'Must include Candle close footer');

    assert.equal(wsEvents.length, 1, 'In-app WS notification must also be grouped into ONE alert');
    assert.deepEqual(wsEvents[0].log.symbols, ['HYPEUSDT', 'LINKUSDT', 'WLDUSDT']);
    assert.deepEqual(wsEvents[0].log.eventIds, ['rsi_up']);
  } finally {
    globalThis.fetch = origFetch;
    if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevToken;
    if (prevChat === undefined) delete process.env.TELEGRAM_CHAT_ID;
    else process.env.TELEGRAM_CHAT_ID = prevChat;
    if (prevAuto === undefined) delete process.env.TELEGRAM_AUTO_TOPICS;
    else process.env.TELEGRAM_AUTO_TOPICS = prevAuto;
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

/**
 * Helper: builds a deterministic 15m candle series ending with a Bullish Internal 1st BOS on the final bar
 * (rally to swing high -> internal low pivot & break down setting bearish bias -> bounce/pullback ->
 *  bullish Internal CHoCH -> pullback creating internal high -> final bar closes above internal high).
 */
function makeFirstBos15mSeries(firstBosOpenSec: number): BybitKline[] {
  const pre: number[] = [];
  for (let i = 0; i < 40; i += 1) pre.push(110 + i);
  for (let i = 1; i <= 15; i += 1) pre.push(149 - i * 1.9);
  for (let i = 1; i <= 7; i += 1) pre.push(120.5 + i * 1.1);
  for (let i = 1; i <= 18; i += 1) pre.push(128 - i * 1.55);

  const tail = [
    102, 104, 106, 108, 110, 112,
    110, 108, 107, 106, 105, 104,
    106, 109, 112, 114, 116, 118,
    116, 115, 114, 113, 112, 111.5, 111,
    112, 113, 114, 114.5, 115, 115.5, 116,
    122,
  ];
  const closes = [...pre, ...tail];
  const startSec = firstBosOpenSec - (closes.length - 1) * 900;
  return closes.map((close, idx) => {
    const open = idx === 0 ? close - 0.5 : closes[idx - 1];
    const t = startSec + idx * 900;
    return {
      time: t,
      startTimeMs: t * 1000,
      open,
      high: Math.max(open, close) + 0.3,
      low: Math.min(open, close) - 0.3,
      close,
      volume: 1500,
      turnover: close * 1500,
      confirm: true,
    };
  });
}

test('getLastClosedBarBoundary aligns UTC boundaries accurately for 15m, 1H, 1D, 1W, and M', () => {
  // 2026-11-29 17:00:05 UTC (22:30:05 IST) -> last closed 15m bar opened at 16:45:00 UTC (22:15 IST)
  const now15 = Date.UTC(2026, 10, 29, 17, 0, 5);
  const b15 = getLastClosedBarBoundary('15', now15);
  assert.equal(b15.openSec, Date.UTC(2026, 10, 29, 16, 45, 0) / 1000);
  assert.equal(b15.closeMs, Date.UTC(2026, 10, 29, 17, 0, 0));

  // Monday 2026-11-30 00:00:10 UTC -> last closed weekly bar opened Monday 2026-11-23 00:00:00 UTC
  const nowW = Date.UTC(2026, 10, 30, 0, 0, 10);
  const bW = getLastClosedBarBoundary('W', nowW);
  assert.equal(bW.openSec, Date.UTC(2026, 10, 23, 0, 0, 0) / 1000);
  assert.equal(bW.closeMs, Date.UTC(2026, 10, 30, 0, 0, 0));

  // 2026-12-01 00:00:10 UTC -> last closed monthly bar opened 2026-11-01 00:00:00 UTC
  const nowM = Date.UTC(2026, 11, 1, 0, 0, 10);
  const bM = getLastClosedBarBoundary('M', nowM);
  assert.equal(bM.openSec, Date.UTC(2026, 10, 1, 0, 0, 0) / 1000);
  assert.equal(bM.closeMs, Date.UTC(2026, 11, 1, 0, 0, 0));
});

test('AlertWorker fires 15m 1st BOS even when confirm:true arrives AFTER the newer open candle is already in buffer', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-1stbos-ooo-'));
  const db = new AppDatabase(path.join(tmpDir, 'test.sqlite'));
  try {
    const user = db.createUser('ooo@test.local', 'hash', 'OOO User');
    const rule = DEFAULT_SMC_SENTINEL_RULES.find((r) => r.id === 'fbmibhbd')!;
    db.upsertSmcEventConfig(user.id, [rule], ['API3USDT']);

    const closeBarOpenSec = Date.UTC(2026, 10, 29, 16, 45, 0) / 1000;
    const series = makeFirstBos15mSeries(closeBarOpenSec);
    const histWithoutClose = series.slice(0, -1);
    const firstBosBar = series[series.length - 1];
    const nextOpenBar: BybitKline = {
      time: closeBarOpenSec + 900,
      startTimeMs: (closeBarOpenSec + 900) * 1000,
      open: firstBosBar.close,
      high: firstBosBar.close + 0.1,
      low: firstBosBar.close - 0.1,
      close: firstBosBar.close,
      volume: 10,
      turnover: 10 * firstBosBar.close,
      confirm: false,
    };

    const mockRest = {
      getKlines: async (params: { symbol: string; interval: BybitInterval }) => ({
        symbol: params.symbol,
        interval: params.interval,
        // REST already contains the unconfirmed 10:15 tick + new 10:30 open candle at the tail
        klines: [...histWithoutClose, { ...firstBosBar, close: 116.2, confirm: false }, nextOpenBar],
        nextEndMs: null,
        hasMore: false,
      }),
      getTickers: async () => [],
    } as unknown as BybitRestClient;

    const wsEvents: Array<{ log: { eventIds?: string[]; symbols?: string[] } }> = [];
    const mockWsHub = {
      onTicker: () => () => {},
      onKline: () => () => {},
      pinServerTopics: () => {},
      sendToUser: (_u: string, payload: unknown) => {
        wsEvents.push(payload as { log: { eventIds?: string[]; symbols?: string[] } });
      },
    } as unknown as BybitWsHub;

    const worker = new AlertWorker(db, mockRest, mockWsHub, undefined, { batchWindowMs: 5 });
    worker.refresh(false);
    await new Promise((r) => setTimeout(r, 30));

    // Out-of-order confirmed close for 10:15 arrives while 10:30 open candle is already buf[buf.length - 1]
    worker.handleKline('API3USDT', '15', { ...firstBosBar, confirm: true });
    await worker.flushPendingSmcBatches();

    assert.equal(wsEvents.length, 1, 'Out-of-order confirm:true must still evaluate 10:15 and fire 1st BOS');
    assert.deepEqual(wsEvents[0].log.symbols, ['API3USDT']);
    assert.deepEqual(wsEvents[0].log.eventIds, ['internal_bos_first']);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AlertWorker recovers missed 15m 1st BOS via UTC boundary sweeper and live rollover without duplicates', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-1stbos-reconcile-'));
  const db = new AppDatabase(path.join(tmpDir, 'test.sqlite'));
  try {
    const user = db.createUser('reconcile@test.local', 'hash', 'Reconcile User');
    const rule = DEFAULT_SMC_SENTINEL_RULES.find((r) => r.id === 'fbmibhbd')!;
    db.upsertSmcEventConfig(user.id, [rule], ['API3USDT']);

    const closeBarOpenSec = Date.UTC(2026, 10, 29, 16, 45, 0) / 1000;
    const series = makeFirstBos15mSeries(closeBarOpenSec);
    const nextOpenBar: BybitKline = {
      time: closeBarOpenSec + 900,
      startTimeMs: (closeBarOpenSec + 900) * 1000,
      open: 122,
      high: 122.2,
      low: 121.8,
      close: 122.1,
      volume: 50,
      turnover: 50 * 122.1,
      confirm: false,
    };

    let bypassCalls = 0;
    const mockRest = {
      getKlines: async (params: { symbol: string; interval: BybitInterval; bypassCache?: boolean }) => {
        if (params.bypassCache) bypassCalls += 1;
        return {
          symbol: params.symbol,
          interval: params.interval,
          klines: [...series, nextOpenBar],
          nextEndMs: null,
          hasMore: false,
        };
      },
      getTickers: async () => [],
    } as unknown as BybitRestClient;

    const wsEvents: Array<{ log: { eventIds?: string[]; symbols?: string[] } }> = [];
    const mockWsHub = {
      onTicker: () => () => {},
      onKline: () => () => {},
      pinServerTopics: () => {},
      sendToUser: (_u: string, payload: unknown) => {
        wsEvents.push(payload as { log: { eventIds?: string[]; symbols?: string[] } });
      },
    } as unknown as BybitWsHub;

    const worker = new AlertWorker(db, mockRest, mockWsHub, undefined, { batchWindowMs: 5 });
    worker.refresh(false);
    await new Promise((r) => setTimeout(r, 30));

    // Simulate WS missing the 10:15 confirm:true packet completely; UTC sweeper runs at 10:30:05 IST
    const reconciledCount = await worker.reconcileMissedCandleCloses(Date.UTC(2026, 10, 29, 17, 0, 5));
    await worker.flushPendingSmcBatches();

    assert.equal(reconciledCount, 1);
    assert.ok(bypassCalls >= 1, 'Reconciler must bypass stale REST klines cache');
    assert.equal(wsEvents.length, 1, 'Missed 1st BOS close must be recovered by UTC boundary sweeper');
    assert.deepEqual(wsEvents[0].log.symbols, ['API3USDT']);
    assert.deepEqual(wsEvents[0].log.eventIds, ['internal_bos_first']);

    // Second sweep at 10:30:15 IST must make 0 additional reconciles and emit 0 duplicates
    const prevBypass = bypassCalls;
    const secondSweep = await worker.reconcileMissedCandleCloses(Date.UTC(2026, 10, 29, 17, 0, 15));
    await worker.flushPendingSmcBatches();
    assert.equal(secondSweep, 0);
    assert.equal(bypassCalls, prevBypass, 'Already-evaluated close must not make redundant REST calls');
    assert.equal(wsEvents.length, 1, 'Must never emit duplicate alerts');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AlertWorker prioritizes 15m preloads ahead of HTF preloads and replays confirm:true received before hydration', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-1stbos-prio-'));
  const db = new AppDatabase(path.join(tmpDir, 'test.sqlite'));
  try {
    const user = db.createUser('prio@test.local', 'hash', 'Prio User');
    const htfRule: SmcSentinelAlertRule = {
      id: 'htf-first',
      name: 'HTF First',
      enabled: true,
      timeframes: ['4H', '1D', '1W', 'M'],
      events: ['fvg_tap'],
      combine: 'all',
      directions: ['bullish', 'bearish'],
      trendFilter: 'any',
      symbols: ['API3USDT'],
      updatedAt: Date.now(),
    };
    const m15Rule = { ...DEFAULT_SMC_SENTINEL_RULES.find((r) => r.id === 'fbmibhbd')!, symbols: ['API3USDT'] };
    db.upsertSmcEventConfig(user.id, [htfRule, m15Rule], ['API3USDT']);

    const closeBarOpenSec = Date.UTC(2026, 10, 29, 16, 45, 0) / 1000;
    const series = makeFirstBos15mSeries(closeBarOpenSec);
    const firstBosBar = series[series.length - 1];

    const callOrder: BybitInterval[] = [];
    let releaseM15!: () => void;
    const m15Gate = new Promise<void>((resolve) => {
      releaseM15 = resolve;
    });

    const mockRest = {
      getKlines: async (params: { symbol: string; interval: BybitInterval }) => {
        callOrder.push(params.interval);
        if (params.interval === '15') {
          await m15Gate;
        }
        return {
          symbol: params.symbol,
          interval: params.interval,
          klines: series,
          nextEndMs: null,
          hasMore: false,
        };
      },
      getTickers: async () => [],
    } as unknown as BybitRestClient;

    const wsEvents: Array<{ log: { eventIds?: string[]; symbols?: string[] } }> = [];
    const mockWsHub = {
      onTicker: () => () => {},
      onKline: () => () => {},
      pinServerTopics: () => {},
      sendToUser: (_u: string, payload: unknown) => {
        wsEvents.push(payload as { log: { eventIds?: string[]; symbols?: string[] } });
      },
    } as unknown as BybitWsHub;

    const worker = new AlertWorker(db, mockRest, mockWsHub, undefined, { batchWindowMs: 5 });
    worker.refresh(false);

    // Confirm 15m was dequeued first ahead of 4H/1D/1W/M
    assert.equal(callOrder[0], '15', `Expected 15m preload first, got order: ${callOrder.join(',')}`);

    // Confirmed 1st BOS close arrives while 15m REST preload is still in flight (buf.length === 1 < 15)
    worker.handleKline('API3USDT', '15', { ...firstBosBar, confirm: true });
    assert.equal(wsEvents.length, 0);

    // Once hydration resolves, the queued pending close must replay immediately and fire 1st BOS
    releaseM15();
    await new Promise((r) => setTimeout(r, 40));
    await worker.flushPendingSmcBatches();

    assert.equal(wsEvents.length, 1, 'Pending confirmed close must replay immediately once buffer hydrates');
    assert.deepEqual(wsEvents[0].log.symbols, ['API3USDT']);
    assert.deepEqual(wsEvents[0].log.eventIds, ['internal_bos_first']);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AlertWorker consolidates same-candle same-event waves into ONE Telegram message via editMessageText without sending multiple messages', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-1stbos-consolidate-'));
  const db = new AppDatabase(path.join(tmpDir, 'test.sqlite'));
  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevChat = process.env.TELEGRAM_CHAT_ID;
  const prevAuto = process.env.TELEGRAM_AUTO_TOPICS;
  const origFetch = globalThis.fetch;

  try {
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_BOT_TOKEN';
    process.env.TELEGRAM_CHAT_ID = '-1001234567890';
    process.env.TELEGRAM_AUTO_TOPICS = 'false';

    const user = db.createUser('consolidate@test.local', 'hash', 'Consolidate User');
    db.upsertPushConfig(user.id, {
      telegramChatId: '-1001234567890',
      telegramAutoTopics: false,
      platform: 'web',
    });

    const rule = {
      ...DEFAULT_SMC_SENTINEL_RULES.find((r) => r.id === 'fbmibhbd')!,
      symbols: ['DOGEUSDT', 'XRPUSDT', 'GRAMUSDT'],
    };
    db.upsertSmcEventConfig(user.id, [rule], ['DOGEUSDT', 'XRPUSDT', 'GRAMUSDT']);

    const closeBarOpenSec = Date.UTC(2026, 10, 29, 16, 45, 0) / 1000;
    const series = makeFirstBos15mSeries(closeBarOpenSec);
    const firstBosBar = series[series.length - 1];
    const histSeries = series.slice(0, -1);

    const tgCalls: Array<{ method: string; messageId?: number; text: string }> = [];
    let nextMsgId = 777;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(input);
      const method = urlStr.split('/').pop() ?? '';
      const body = init?.body ? (JSON.parse(String(init.body)) as { message_id?: number; text?: string }) : {};
      tgCalls.push({ method, messageId: body.message_id, text: body.text ?? '' });
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: method === 'sendMessage' ? nextMsgId++ : body.message_id } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const mockRest = {
      getKlines: async (params: { symbol: string; interval: BybitInterval }) => ({
        symbol: params.symbol,
        interval: params.interval,
        klines: histSeries,
        nextEndMs: null,
        hasMore: false,
      }),
      getTickers: async () => [],
    } as unknown as BybitRestClient;

    const mockWsHub = {
      onTicker: () => () => {},
      onKline: () => () => {},
      pinServerTopics: () => {},
      sendToUser: () => 0,
    } as unknown as BybitWsHub;

    const telegram = new TelegramService(db);
    const worker = new AlertWorker(db, mockRest, mockWsHub, telegram, { batchWindowMs: 10 });
    worker.refresh(false);
    await new Promise((r) => setTimeout(r, 40));

    // Wave 1 arrives & flushes first
    worker.handleKline('DOGEUSDT', '15', { ...firstBosBar, confirm: true });
    await worker.flushPendingSmcBatches();

    // Wave 2 arrives later for the exact same 15m candle close
    worker.handleKline('XRPUSDT', '15', { ...firstBosBar, confirm: true });
    await worker.flushPendingSmcBatches();

    // Wave 3 arrives later for the exact same 15m candle close
    worker.handleKline('GRAMUSDT', '15', { ...firstBosBar, confirm: true });
    await worker.flushPendingSmcBatches();

    const sendCalls = tgCalls.filter((c) => c.method === 'sendMessage');
    const editCalls = tgCalls.filter((c) => c.method === 'editMessageText');

    assert.equal(sendCalls.length, 1, `Expected strictly 1 sendMessage call, got ${sendCalls.length}`);
    assert.equal(editCalls.length, 2, `Expected 2 in-place editMessageText consolidations, got ${editCalls.length}`);
    assert.equal(editCalls[0].messageId, 777);
    assert.equal(editCalls[1].messageId, 777);
    assert.ok(
      editCalls[1].text.includes('▶️ DOGEUSDT.P - 15m\n▶️ GRAMUSDT.P - 15m\n▶️ XRPUSDT.P - 15m'),
      `Final consolidated message must contain all 3 pairs sorted: ${editCalls[1].text}`
    );
  } finally {
    globalThis.fetch = origFetch;
    if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevToken;
    if (prevChat === undefined) delete process.env.TELEGRAM_CHAT_ID;
    else process.env.TELEGRAM_CHAT_ID = prevChat;
    if (prevAuto === undefined) delete process.env.TELEGRAM_AUTO_TOPICS;
    else process.env.TELEGRAM_AUTO_TOPICS = prevAuto;
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('1st BOS fires after sharp V-bottom CHoCH when internal.leg stays 0 and when internal/swing pivots coincide', () => {
  // Build a series where:
  // 1) Downtrend establishes bearish internal bias (internalBias = -1, internal.leg = 0)
  // 2) Sharp 2-bar V-bottom (< 5 bars so leg never flips to 1) rips above prior internal high -> Bullish CHoCH
  // 3) Genuine 5-bar pullback high forms and then breaks -> MUST emit internal_bos_first
  const bars: Array<{ o: number; h: number; l: number; c: number }> = [];
  // Bars 0..19: initial rally & drop establishing bearish bias and internal high around 110
  for (let i = 0; i < 6; i += 1) {
    bars.push({ o: 100 + i, h: 102 + i, l: 99 + i, c: 101 + i });
  }
  // Pivot high at bar 6 (h=112)
  bars.push({ o: 108, h: 112, l: 107, c: 110 });
  // 6 bars down to establish internal high at 112 (leg -> 0) and break lower
  for (let i = 0; i < 6; i += 1) {
    const p = 109 - i * 1.5;
    bars.push({ o: p + 0.5, h: p + 0.8, l: p - 1, c: p - 0.6 });
  }
  // Establish low pivot (6 bars above bar 13 low)
  bars.push({ o: 99, h: 100, l: 96, c: 98 }); // bar 13 low=96
  for (let i = 0; i < 6; i += 1) {
    const p = 99 + i * 0.8;
    bars.push({ o: p - 0.3, h: p + 0.8, l: 97.5, c: p + 0.4 });
  }
  // Break below 96 to force bearish bias = -1, then form lower internal high at 105
  bars.push({ o: 98, h: 98.5, l: 93, c: 94 });
  bars.push({ o: 95, h: 105, l: 94.5, c: 104 }); // high = 105
  // 5 bars lower so 105 is confirmed as internal high (leg = 0)
  bars.push({ o: 103, h: 103.5, l: 100, c: 101 });
  bars.push({ o: 101, h: 102, l: 98, c: 99 });
  bars.push({ o: 99, h: 100, l: 95, c: 96 });
  bars.push({ o: 96, h: 97, l: 91, c: 92 });
  bars.push({ o: 92, h: 94, l: 89, c: 93 }); // 5th bar after 105; confirms high=105 with leg=0
  // Sharp V-bottom (<5 bars!) rips straight above 105 -> Bullish CHoCH while leg is STILL 0!
  bars.push({ o: 93, h: 100, l: 92.5, c: 99.5 });
  bars.push({ o: 99.5, h: 108, l: 99, c: 107 }); // Bullish Internal CHoCH!
  // New high at 114 followed by 5-bar pullback (all highs < 114)
  bars.push({ o: 107, h: 114, l: 106.5, c: 113 });
  bars.push({ o: 112.5, h: 113, l: 110, c: 111 });
  bars.push({ o: 111, h: 111.5, l: 109, c: 110 });
  bars.push({ o: 110, h: 111, l: 108.5, c: 109.5 });
  bars.push({ o: 109.5, h: 110.5, l: 108.5, c: 110 });
  bars.push({ o: 110, h: 112, l: 109.5, c: 111.5 }); // 5th bar after 114 -> MUST register internal high=114!
  // Breakout close above 114 -> MUST emit internal_bos_first!
  bars.push({ o: 111.5, h: 116.5, l: 111, c: 116 });

  const klines = makeCandles(bars.length, (i) => bars[i]);
  const rule: SmcSentinelAlertRule = {
    id: 'rule-vbottom-1st-bos',
    name: '1st BOS V-Bottom',
    enabled: true,
    timeframes: ['15m'],
    events: ['internal_bos_first'],
    combine: 'all',
    directions: ['bullish'],
    trendFilter: 'any',
    symbols: [],
    updatedAt: Date.now(),
  };

  const hits = evaluateSmcEventRulesForBar({
    rules: [rule],
    symbol: 'XRPUSDT',
    timeframeLabel: '15m',
    klines,
    isConfirmedClose: true,
  });

  assert.equal(hits.length, 1, 'Expected internal_bos_first after sharp V-bottom CHoCH');
  assert.equal(hits[0].direction, 'bullish');
  assert.ok(hits[0].matchedEvents.includes('internal_bos_first'));
});

test('Market Structure events include cisd and cisd_after_sweep and fire strictly on closed bars', () => {
  assert.ok(ALL_SMC_EVENTS_MAP['cisd'], 'cisd must be registered in ALL_SMC_EVENTS_MAP');
  assert.ok(
    ALL_SMC_EVENTS_MAP['cisd_after_sweep'],
    'cisd_after_sweep must be registered in ALL_SMC_EVENTS_MAP'
  );
  assert.equal(ALL_SMC_EVENTS_MAP['cisd'].group, 'market_structure');
  assert.equal(ALL_SMC_EVENTS_MAP['cisd_after_sweep'].group, 'market_structure');

  // Build 32 bars:
  // - Form a clear local low pool at 95.0 (bars 8..16)
  // - Rally to 104, then bearish delivery run drops below 95.0 (sweeping liquidity at bar 29, low=93.5)
  // - 2 candles later (bar 31), bullish candle closes above the bearish delivery sequence open -> Bullish CISD + CISD after Liquidity Sweep!
  const bars: Array<{ o: number; h: number; l: number; c: number }> = [];
  for (let i = 0; i < 8; i += 1) {
    bars.push({ o: 102 - i * 0.4, h: 103 - i * 0.4, l: 101 - i * 0.4, c: 101.6 - i * 0.4 });
  }
  // Bar 8: local low at 95.0
  bars.push({ o: 98, h: 98.5, l: 95.0, c: 97.5 });
  // Bars 9..20: rise away from 95.0 so 95.0 is confirmed in localLowPools
  for (let i = 0; i < 12; i += 1) {
    const base = 98 + i * 0.5;
    bars.push({ o: base, h: base + 1.2, l: base - 0.5, c: base + 0.8 });
  }
  // Bars 21..26: steady high range around 103..105
  for (let i = 0; i < 6; i += 1) {
    const base = 103 + (i % 2) * 0.6;
    bars.push({ o: base, h: base + 1, l: base - 0.8, c: base + 0.4 });
  }
  // Bar 27: start bearish delivery sequence (open = 103.0, close = 99.0)
  bars.push({ o: 103.0, h: 103.2, l: 98.5, c: 99.0 });
  // Bar 28: bearish candle pushing down (open = 99.0, close = 96.0)
  bars.push({ o: 99.0, h: 99.2, l: 95.6, c: 96.0 });
  // Bar 29: sweeps below local low pool 95.0 (low = 93.2, long lower wick reclaiming 95.8) -> Liquidity Sweep!
  bars.push({ o: 96.0, h: 96.4, l: 93.2, c: 95.8 });
  // Bar 30: small consolidation candle (open = 95.8, close = 98.5, still < bearSeqOpen 103.0)
  bars.push({ o: 95.8, h: 99.0, l: 95.4, c: 98.5 });
  // Bar 31: strong bullish candle closing at 104.2 > bearSeqOpen (103.0) -> Bullish CISD + CISD after Liquidity Sweep!
  bars.push({ o: 98.5, h: 104.8, l: 98.2, c: 104.2 });

  const klines = makeCandles(bars.length, (i) => bars[i]);

  const cisdRule: SmcSentinelAlertRule = {
    id: 'rule-cisd',
    name: 'CISD Test',
    enabled: true,
    timeframes: ['15m'],
    events: ['cisd'],
    combine: 'all',
    directions: ['bullish'],
    trendFilter: 'any',
    symbols: [],
    updatedAt: Date.now(),
  };

  const cisdSweepRule: SmcSentinelAlertRule = {
    id: 'rule-cisd-sweep',
    name: 'CISD After Sweep Test',
    enabled: true,
    timeframes: ['15m'],
    events: ['cisd_after_sweep'],
    combine: 'all',
    directions: ['bullish'],
    trendFilter: 'any',
    symbols: [],
    updatedAt: Date.now(),
  };

  // Must NOT fire on unconfirmed live candle (no repainting)
  const unconfirmed = evaluateSmcEventRulesForBar({
    rules: [cisdRule, cisdSweepRule],
    symbol: 'BTCUSDT',
    timeframeLabel: '15m',
    klines,
    isConfirmedClose: false,
  });
  assert.equal(unconfirmed.length, 0, 'CISD events must wait for confirmed candle close');

  const confirmed = evaluateSmcEventRulesForBar({
    rules: [cisdRule, cisdSweepRule],
    symbol: 'BTCUSDT',
    timeframeLabel: '15m',
    klines,
    isConfirmedClose: true,
  });
  assert.ok(confirmed.length >= 1, 'Expected confirmed CISD + CISD after Liquidity Sweep hit');
  const allMatched = confirmed.flatMap((h) => h.matchedEvents);
  assert.ok(allMatched.includes('cisd'), `Expected cisd in ${allMatched.join(',')}`);
  assert.ok(
    allMatched.includes('cisd_after_sweep'),
    `Expected cisd_after_sweep in ${allMatched.join(',')}`
  );
});


