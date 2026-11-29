import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BybitInterval, BybitKline, SmcSentinelAlertRule } from '../../shared/types.ts';
import { AlertWorker } from '../alerts/alertWorker.ts';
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

test('DEFAULT_SMC_SENTINEL_RULES includes all 14 backup rules and 73 watchlist pairs with valid event IDs', () => {
  assert.equal(DEFAULT_SMC_SENTINEL_RULES.length, 14);
  assert.equal(DEFAULT_ALERTS_WATCHLIST.length, 73);
  assert.ok(DEFAULT_ALERTS_WATCHLIST.includes('XAUUSDT'));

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
});

test('AlertWorker preloads 250 historical candles and merges early live WS kline without stalling', async () => {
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
    assert.equal(restCalls[0].limit, 250);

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
