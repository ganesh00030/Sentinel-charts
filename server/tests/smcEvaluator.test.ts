import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BybitInterval, BybitKline, SmcSentinelAlertRule } from '../../shared/types.ts';
import { AlertWorker, getLastClosedBarBoundary } from '../alerts/alertWorker.ts';
import {
  SMC_EVENT_LABELS,
  SMC_FIXED_DIRECTION,
  detectRsiDivStructureSeriesEvents,
  evaluateSmcEventRulesForBar,
  mapSmcTfToBybitInterval,
} from '../alerts/smcEvaluator.ts';
import {
  TelegramService,
  formatTelegramSmcDigestHtml,
  formatTelegramSmcGroupHtml,
} from '../alerts/telegramService.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';
import type { BybitWsHub } from '../bybit/wsHub.ts';
import { AppDatabase } from '../db/database.ts';
import {
  ALL_SMC_EVENTS_MAP,
  DEFAULT_ALERTS_WATCHLIST,
  DEFAULT_SMC_SENTINEL_RULES,
  SMC_JSON_REPLACEMENT_EPOCH,
  dedupeSmcSentinelRules,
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

test('DEFAULT_SMC_SENTINEL_RULES matches the 13 JSON rules and 76 watchlist pairs with valid event IDs', () => {
  assert.equal(DEFAULT_SMC_SENTINEL_RULES.length, 13);
  assert.equal(DEFAULT_SMC_SENTINEL_RULES[0].id, 'smc-rule-1797618363376');
  assert.equal(DEFAULT_SMC_SENTINEL_RULES[0].name, 'Ema Rsi');
  assert.deepEqual(DEFAULT_SMC_SENTINEL_RULES[0].events, ['ema_rsi_trend']);
  assert.ok(DEFAULT_SMC_SENTINEL_RULES.some((r) => r.id === 'al_fib_6279_rev' && r.enabled));
  const d41Rule = DEFAULT_SMC_SENTINEL_RULES.find((r) => r.id === 'smc-rule-1797187300790');
  assert.deepEqual(d41Rule?.timeframes, ['1H', '4H', '1D', '15m']);
  const wd4Rule = DEFAULT_SMC_SENTINEL_RULES.find((r) => r.id === '6dc7fef7');
  assert.equal(wd4Rule?.name, 'WD4 C/B + Rsi');
  assert.deepEqual(wd4Rule?.timeframes, ['4H', '1D', '1W']);
  assert.equal(
    DEFAULT_SMC_SENTINEL_RULES.some((r) => r.id === 'al_ob_tap' || r.id === 'al_mwtpkael'),
    false
  );
  assert.equal(DEFAULT_ALERTS_WATCHLIST.length, 76);
  assert.equal(DEFAULT_ALERTS_WATCHLIST[0], 'OKBUSDT');
  assert.equal(DEFAULT_ALERTS_WATCHLIST[1], 'CLANKERUSDT');
  assert.equal(DEFAULT_ALERTS_WATCHLIST[2], 'XAUUSDT');
  assert.ok(DEFAULT_ALERTS_WATCHLIST.includes('ZROUSDT'));

  for (const rule of DEFAULT_SMC_SENTINEL_RULES) {
    assert.ok(rule.events.length > 0, `Rule ${rule.name} should have events`);
    for (const evId of rule.events) {
      assert.ok(ALL_SMC_EVENTS_MAP[evId], `Unknown event ID ${evId} in ${rule.name}`);
    }
  }

  const deduped = dedupeSmcSentinelRules([
    DEFAULT_SMC_SENTINEL_RULES[0],
    { ...DEFAULT_SMC_SENTINEL_RULES[0], name: 'Duplicate Copy' },
    DEFAULT_SMC_SENTINEL_RULES[1],
  ]);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].name, DEFAULT_SMC_SENTINEL_RULES[0].name);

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
          {
            id: 'f2cqr8vy',
            name: 'Duplicate V2',
            enabled: false,
            timeframes: ['1H'],
            events: ['Internal CHoCH'],
            directions: ['Bullish'],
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
  assert.equal(upgraded.rules.length, 13);

  const legacy74 = DEFAULT_ALERTS_WATCHLIST.filter((s) => s !== 'OKBUSDT' && s !== 'CLANKERUSDT');
  const upgraded74 = upgradeDefaultAlertsWatchlistIfNeeded(legacy74);
  assert.equal(upgraded74.upgraded, true);
  assert.equal(upgraded74.watchlist.length, 76);
  assert.equal(upgraded74.watchlist[0], 'OKBUSDT');
  assert.equal(upgraded74.watchlist[1], 'CLANKERUSDT');

  const legacy72 = DEFAULT_ALERTS_WATCHLIST.filter(
    (s) => s !== 'OKBUSDT' && s !== 'CLANKERUSDT' && s !== 'XAUUSDT' && s !== 'ZROUSDT'
  );
  const upgraded72 = upgradeDefaultAlertsWatchlistIfNeeded(legacy72);
  assert.equal(upgraded72.upgraded, true);
  assert.equal(upgraded72.watchlist.length, 76);
  assert.ok(upgraded72.watchlist.includes('OKBUSDT'));
  assert.ok(upgraded72.watchlist.includes('CLANKERUSDT'));
  assert.ok(upgraded72.watchlist.includes('XAUUSDT'));
  assert.ok(upgraded72.watchlist.includes('ZROUSDT'));

  const customList = Array.from({ length: 73 }, (_, i) => `CUSTOM${i}USDT`);
  const customRes = upgradeDefaultAlertsWatchlistIfNeeded(customList);
  assert.equal(customRes.upgraded, false);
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

    // 32 bars: swing high 130 at idx 6, swing low 100 at idx 14 (low 99.5), internal high 115 at idx 24,
    // bearish delivery idx 25..27, strict liquidity sweep hammer at idx 28 (low 98.5, close 105.5),
    // recovery idx 29..31 -> bar 32 closes 118 (> 115) firing cisd_after_sweep (D41 $$$ + csd) + internal_choch.
    const wave = [
      115, 118, 121, 124, 127, 129, 130, 126, 122, 118, 114, 110, 106, 103, 100,
      102, 104, 106, 108, 110, 112, 113, 114, 114.5, 115, 112, 109, 105, 105.5, 107, 109, 112,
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
        low: idx === 28 ? 98.5 : Math.min(open, close) - 0.5,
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
    assert.equal(diag.smcEventRules, DEFAULT_SMC_SENTINEL_RULES.filter((r) => r.enabled).length);
    assert.ok(!pinnedTopics.includes('kline.60.BTCUSDT'), 'Hybrid mode must not pin 24/7 WS kline streams for SMC watchlist');
    assert.ok(diag.queuedPreloads + diag.loadingBuffers + diag.hydratedBuffers > 0, 'Expected SMC preload buffers to be registered');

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
    assert.ok(msg.includes('🟢 <b>H1 Bullish</b> · 3 pairs'), `Unexpected header: ${msg}`);
    assert.ok(!msg.includes('SMC Bullish BOS'), 'Must never hardcode SMC Bullish BOS');
    assert.ok(
      msg.includes('<b>1×</b> HYPEUSDT.P — RSI↑\n<b>1×</b> LINKUSDT.P — RSI↑\n<b>1×</b> WLDUSDT.P — RSI↑'),
      `Pairs must be sorted alphabetically in digest format: ${msg}`
    );
    assert.ok(msg.includes('🕒 ') && msg.includes('IST'), 'Must include Candle close timestamp');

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
    const rule: SmcSentinelAlertRule = {
      ...DEFAULT_SMC_SENTINEL_RULES.find((r) => r.id === 'fbmibhbd')!,
      timeframes: ['15m'],
    };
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
      editCalls[1].text.includes('<b>1×</b> DOGEUSDT.P — 1st BOS\n<b>1×</b> GRAMUSDT.P — 1st BOS\n<b>1×</b> XRPUSDT.P — 1st BOS'),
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

test('HTF FVG D-Tap fires immediately on LTF CHoCH/CISD even during a forming HTF candle (zero lookahead)', () => {
  const htfStep = 4 * 3600; // 4H
  const ltfStep = 900; // 15m
  const baseTime = 1_700_000_000 - (1_700_000_000 % htfStep);

  // Build 18 closed 4H candles (>=16 required by computeSmcAnalysis):
  // - Bars 0..14 steady base around 100
  // - Bar 14 high = 101, Bar 15 strong bull impulse (101..114), Bar 16 low = 109 => Bullish FVG [101, 109]
  // - Bar 17 (closed): 1st HTF tap into FVG [101, 109] with low=105, close=107
  const htfKlines: BybitKline[] = [];
  for (let i = 0; i < 15; i += 1) {
    const t = baseTime + i * htfStep;
    htfKlines.push({
      time: t,
      startTimeMs: t * 1000,
      open: 99.5,
      high: 101.0,
      low: 99.0,
      close: 100.5,
      volume: 100,
      turnover: 10_000,
    });
  }
  const t15 = baseTime + 15 * htfStep;
  htfKlines.push({
    time: t15,
    startTimeMs: t15 * 1000,
    open: 100.5,
    high: 114.0,
    low: 100.5,
    close: 113.5,
    volume: 300,
    turnover: 33_000,
  });
  const t16 = baseTime + 16 * htfStep;
  htfKlines.push({
    time: t16,
    startTimeMs: t16 * 1000,
    open: 113.5,
    high: 115.0,
    low: 109.0,
    close: 112.0,
    volume: 200,
    turnover: 22_000,
  });
  const t17 = baseTime + 17 * htfStep; // 1st tap candle (closed)
  htfKlines.push({
    time: t17,
    startTimeMs: t17 * 1000,
    open: 112.0,
    high: 112.2,
    low: 105.0,
    close: 107.0,
    volume: 220,
    turnover: 23_500,
  });

  // Forming 4H bar #18 starts at t18 = baseTime + 18 * htfStep (not closed yet!)
  const t18 = baseTime + 18 * htfStep;
  const ltfStart = t18 - 20 * ltfStep;
  const ltfKlines: BybitKline[] = [];
  for (let i = 0; i < 19; i += 1) {
    const t = ltfStart + i * ltfStep;
    const p = 111.0 - i * 0.2;
    ltfKlines.push({
      time: t,
      startTimeMs: t * 1000,
      open: p + 0.15,
      high: p + 0.3,
      low: p - 0.3,
      close: p - 0.1,
      volume: 50,
      turnover: 5_000,
    });
  }
  // Bullish pause bar just before t18 so the sweep leg begins a fresh bearish delivery sequence at t18
  ltfKlines.push({
    time: t18 - ltfStep,
    startTimeMs: (t18 - ltfStep) * 1000,
    open: 106.4,
    high: 107.2,
    low: 106.2,
    close: 107.0,
    volume: 60,
    turnover: 6_400,
  });
  // Inside forming 4H bar #18: sweeps below 1st tap low (105.0 -> low 103.2, still > FVG bottom 101)
  ltfKlines.push({
    time: t18,
    startTimeMs: t18 * 1000,
    open: 107.0,
    high: 107.2,
    low: 103.2,
    close: 105.8,
    volume: 90,
    turnover: 9_500,
  });
  ltfKlines.push({
    time: t18 + ltfStep,
    startTimeMs: (t18 + ltfStep) * 1000,
    open: 105.8,
    high: 106.0,
    low: 103.5,
    close: 104.2,
    volume: 95,
    turnover: 9_900,
  });
  // Sharp bullish CISD candle closing cleanly above bearSeqOpen (107.0)
  ltfKlines.push({
    time: t18 + 2 * ltfStep,
    startTimeMs: (t18 + 2 * ltfStep) * 1000,
    open: 104.2,
    high: 108.2,
    low: 104.0,
    close: 107.8,
    volume: 160,
    turnover: 17_200,
  });

  const dtapRule: SmcSentinelAlertRule = {
    id: 'rule-htf-fvg-dtap-ltf',
    name: 'HTF FVG D-Tap LTF',
    enabled: true,
    timeframes: ['15m'],
    events: ['htf_fvg_dtap'],
    combine: 'all',
    directions: ['bullish'],
    trendFilter: 'any',
    symbols: [],
    updatedAt: Date.now(),
  };

  // Without a 2nd sweep below 1st tap low (105.0), must NOT falsely fire using FVG forming candle as Tap 1
  const noSweepLtf = ltfKlines.map((bar, idx) =>
    idx >= ltfKlines.length - 3 ? { ...bar, low: Math.max(bar.low, 105.5) } : bar
  );
  const noSweepHits = evaluateSmcEventRulesForBar({
    rules: [dtapRule],
    symbol: 'BTCUSDT',
    timeframeLabel: '15m',
    klines: noSweepLtf,
    mtfContext: { htfKlines },
    isConfirmedClose: true,
  });
  assert.equal(noSweepHits.length, 0, 'Must NOT trigger htf_fvg_dtap without a genuine 2nd tap sweeping Tap 1 low');

  const hits = evaluateSmcEventRulesForBar({
    rules: [dtapRule],
    symbol: 'BTCUSDT',
    timeframeLabel: '15m',
    klines: ltfKlines,
    mtfContext: { htfKlines },
    isConfirmedClose: true,
  });

  assert.equal(hits.length, 1, 'Expected htf_fvg_dtap to trigger immediately on 15m CISD during forming 4H candle');
  assert.equal(hits[0].direction, 'bullish');
  assert.ok(hits[0].matchedEvents.includes('htf_fvg_dtap'));

  // Verify legacy default MTF rule migration switches ['4H','1D','1W','M'] -> ['15m','1H','4H','1D'] without re-adding deleted rules
  const legacyMtfRules = DEFAULT_SMC_SENTINEL_RULES.filter(
    (r) => r.id !== 'al_fib_6279_rev'
  ).map((r) =>
    r.id === 'al_mwpz6ii5'
      ? { ...r, timeframes: ['4H', '1D', '1W', 'M'] as SmcSentinelAlertRule['timeframes'] }
      : r
  );
  const migrated = upgradeDefaultSmcRulesIfNeeded(legacyMtfRules);
  assert.equal(migrated.upgraded, true);
  const migratedDtap = migrated.rules.find((r) => r.id === 'al_mwpz6ii5');
  assert.deepEqual(migratedDtap?.timeframes, ['15m', '1H', '4H', '1D']);
  assert.equal(
    migrated.rules.some((r) => r.id === 'al_fib_6279_rev'),
    false,
    'Deleted rules must stay deleted without backfill'
  );

  // Subsequent run must be idempotent
  const secondRun = upgradeDefaultSmcRulesIfNeeded(migrated.rules);
  assert.equal(secondRun.upgraded, false);

  // Verify AppDatabase runs strict one-time JSON epoch replacement for existing smc_event_configs without wiping later user edits
  const epochTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-smc-epoch-'));
  const epochDbPath = path.join(epochTmpDir, 'epoch.sqlite');
  let epochDb = new AppDatabase(epochDbPath);
  try {
    const user = epochDb.createUser('epoch@sentinel.local', 'Epoch User', 'hash');
    epochDb.upsertSmcEventConfig(user.id, [
      { ...DEFAULT_SMC_SENTINEL_RULES[0], id: 'old-stale-rule', name: 'Old Stale Rule' },
    ], ['BTCUSDT']);
    // Simulate pre-epoch DB by clearing the epoch marker
    (epochDb as unknown as { db: { prepare: (sql: string) => { run: () => void } } }).db
      .prepare("DELETE FROM app_settings WHERE key = 'smc_json_replace_epoch'")
      .run();
    epochDb.close();

    // Reopen triggers one-time strict replacement
    epochDb = new AppDatabase(epochDbPath);
    const replaced = epochDb.getSmcEventConfig(user.id);
    assert.ok(replaced);
    assert.equal(replaced.rules.length, 13);
    assert.equal(replaced.rules[0].id, 'smc-rule-1797618363376');
    assert.equal(replaced.watchlist.length, 76);
    assert.equal(replaced.watchlist[2], 'XAUUSDT');

    // Subsequent user customization persists across reopen because epoch is marked complete
    const customRule: SmcSentinelAlertRule = {
      ...DEFAULT_SMC_SENTINEL_RULES[0],
      id: 'user-custom-rule',
      name: 'User Custom Rule',
    };
    epochDb.upsertSmcEventConfig(user.id, [customRule, customRule], ['ETHUSDT']);
    epochDb.close();

    epochDb = new AppDatabase(epochDbPath);
    const persisted = epochDb.getSmcEventConfig(user.id);
    assert.ok(persisted);
    assert.equal(persisted.rules.length, 1, 'Duplicate custom rules must be deduped');
    assert.equal(persisted.rules[0].id, 'user-custom-rule');
    assert.deepEqual(persisted.watchlist, ['ETHUSDT']);
    const epochSetting = (
      epochDb as unknown as {
        db: { prepare: (sql: string) => { get: () => { value: string } | undefined } };
      }
    ).db
      .prepare("SELECT value FROM app_settings WHERE key = 'smc_json_replace_epoch'")
      .get();
    assert.equal(epochSetting?.value, SMC_JSON_REPLACEMENT_EPOCH);
  } finally {
    epochDb.close();
    fs.rmSync(epochTmpDir, { recursive: true, force: true });
  }
});

test('Single-TF Fib 62-79 Sharp Reversal (fib_zone_reversal) triggers on closed CHoCH/CISD out of 0.618-0.786 zone', () => {
  assert.ok(ALL_SMC_EVENTS_MAP['fib_zone_reversal'], 'fib_zone_reversal must be registered');
  assert.equal(ALL_SMC_EVENTS_MAP['fib_zone_reversal'].group, 'fib');
  assert.ok(
    DEFAULT_SMC_SENTINEL_RULES.some(
      (r) => r.id === 'al_fib_6279_rev' && r.enabled && r.events.includes('fib_zone_reversal')
    ),
    'Default enabled Fib 62-79 Sharp Reversal alert rule must exist'
  );

  // Build 32 bars (adaptive swing size = floor(30/3) = 10):
  // - Initial high at idx 0 (160) -> sets leg=0 at i=10
  // - Swing low at idx 8 (100) -> flips leg=1 at i=18 => loIdx=8, loVal=100
  // - Swing high at idx 19 (200) -> flips leg=0 at i=29 => hiIdx=19, hiVal=200 => bull wave [100..200], 62-79 zone = [121.4..138.2]
  // - Bar 29: bullish pause at 142 so next drop starts a fresh bearish delivery sequence
  // - Bar 30: drops sharply into 62-79 zone (open 142, low 128, close 130)
  // - Bar 31: sharp bullish CISD reversal candle closing cleanly above 142 (open 130, low 129, high 150, close 148)
  const raw: Array<{ o: number; h: number; l: number; c: number }> = [
    { o: 155, h: 160, l: 150, c: 152 }, // idx 0: initial high (160)
    { o: 152, h: 154, l: 144, c: 146 },
    { o: 146, h: 148, l: 138, c: 140 },
    { o: 140, h: 142, l: 132, c: 134 },
    { o: 134, h: 136, l: 124, c: 126 },
    { o: 126, h: 128, l: 118, c: 120 },
    { o: 120, h: 122, l: 110, c: 112 },
    { o: 112, h: 114, l: 104, c: 106 },
    { o: 106, h: 108, l: 100, c: 105 }, // idx 8: swing low (100)
    { o: 105, h: 114, l: 104, c: 112 },
    { o: 112, h: 122, l: 110, c: 120 },
    { o: 120, h: 130, l: 118, c: 128 },
    { o: 128, h: 138, l: 126, c: 136 },
    { o: 136, h: 148, l: 134, c: 146 },
    { o: 146, h: 158, l: 144, c: 156 },
    { o: 156, h: 168, l: 154, c: 166 },
    { o: 166, h: 178, l: 164, c: 176 },
    { o: 176, h: 188, l: 174, c: 186 },
    { o: 186, h: 196, l: 184, c: 194 },
    { o: 194, h: 200, l: 190, c: 195 }, // idx 19: swing high (200)
    { o: 195, h: 196, l: 184, c: 186 },
    { o: 186, h: 188, l: 176, c: 178 },
    { o: 178, h: 180, l: 168, c: 170 },
    { o: 170, h: 172, l: 160, c: 162 },
    { o: 162, h: 164, l: 154, c: 156 },
    { o: 156, h: 158, l: 148, c: 150 },
    { o: 150, h: 152, l: 144, c: 146 },
    { o: 146, h: 148, l: 142, c: 144 },
    { o: 144, h: 145, l: 140, c: 141 },
    { o: 141, h: 144, l: 140, c: 142 }, // idx 29: confirms swing high at idx 19 (bull pause)
    { o: 142, h: 143, l: 128, c: 130 }, // idx 30: taps 62-79 zone [121.4, 138.2]
    { o: 130, h: 150, l: 129, c: 148 }, // idx 31: sharp bullish CISD reversal candle
  ];

  const klines = makeCandles(raw.length, (i) => raw[i]);

  const fibRevRule: SmcSentinelAlertRule = {
    id: 'rule-fib-rev-test',
    name: 'Fib 62-79 Sharp Reversal',
    enabled: true,
    timeframes: ['15m'],
    events: ['fib_zone_reversal'],
    combine: 'all',
    directions: ['bullish'],
    trendFilter: 'any',
    symbols: [],
    updatedAt: Date.now(),
  };

  // Must NOT fire on unconfirmed candle
  const liveHits = evaluateSmcEventRulesForBar({
    rules: [fibRevRule],
    symbol: 'ETHUSDT',
    timeframeLabel: '15m',
    klines,
    isConfirmedClose: false,
  });
  assert.equal(liveHits.length, 0);

  // Must fire on confirmed candle close
  const confirmedHits = evaluateSmcEventRulesForBar({
    rules: [fibRevRule],
    symbol: 'ETHUSDT',
    timeframeLabel: '15m',
    klines,
    isConfirmedClose: true,
  });
  assert.equal(confirmedHits.length, 1, 'Expected single-TF Fib 62-79 Sharp Reversal hit on closed candle');
  assert.equal(confirmedHits[0].direction, 'bullish');
  assert.ok(confirmedHits[0].matchedEvents.includes('fib_zone_reversal'));
});

test('Single-TF 3 Drive and 3 Drive RSI trigger strictly after sharp CHoCH/CISD reversal without duplicate alerts', () => {
  const buildWaveSeries = (
    waypoints: Array<{ idx: number; price: number }>
  ): BybitKline[] => {
    const total = waypoints[waypoints.length - 1].idx + 1;
    const closes = new Array<number>(total).fill(waypoints[0].price);
    for (let w = 0; w < waypoints.length - 1; w += 1) {
      const a = waypoints[w];
      const b = waypoints[w + 1];
      const steps = b.idx - a.idx;
      for (let s = 0; s <= steps; s += 1) {
        closes[a.idx + s] = a.price + ((b.price - a.price) * s) / steps;
      }
    }
    return makeCandles(total, (i) => {
      const open = i === 0 ? closes[0] - 0.5 : closes[i - 1];
      const close = closes[i];
      return {
        o: open,
        h: Math.max(open, close) + 0.4,
        l: Math.min(open, close) - 0.4,
        c: close,
      };
    });
  };

  const ruleBoth: SmcSentinelAlertRule = {
    id: 'rule-3drive-both',
    name: '3 Drive + 3 Drive RSI',
    enabled: true,
    timeframes: ['15m'],
    events: ['three_drive', 'three_drive_rsi'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    updatedAt: Date.now(),
  };

  // 1) Bullish 3-Drive WITH Wilder RSI(14) divergence (steep Drive 1 -> moderate Drive 2 -> shallow Drive 3)
  const divBase = buildWaveSeries([
    { idx: 0, price: 180 },
    { idx: 15, price: 200 }, // H0
    { idx: 21, price: 132 }, // L1 (steep drop -> very low RSI)
    { idx: 27, price: 162 }, // H2 (< H0)
    { idx: 33, price: 126 }, // L3 (< L1, gentler -> higher RSI)
    { idx: 39, price: 144 }, // H4 (< H2)
    { idx: 45, price: 123 }, // L5 (< L3, shallowest -> highest RSI => bullish RSI div)
  ]);

  // At Drive 3 low (no sharp CHoCH/CISD yet), must NOT fire
  const preTurnHits = evaluateSmcEventRulesForBar({
    rules: [ruleBoth],
    symbol: 'SOLUSDT',
    timeframeLabel: '15m',
    klines: divBase,
    isConfirmedClose: true,
  });
  assert.equal(preTurnHits.length, 0, '3 Drive RSI must NOT fire before sharp CHoCH/CISD turn');

  // Append sharp bullish CISD reversal candle closing cleanly above H4 bearish delivery open (144)
  const lastDiv = divBase[divBase.length - 1];
  const divSharpTurn: BybitKline[] = [
    ...divBase,
    {
      time: lastDiv.time + 900,
      startTimeMs: (lastDiv.time + 900) * 1000,
      open: 123,
      high: 147,
      low: 122.5,
      close: 146,
      volume: 2500,
      turnover: 146 * 2500,
      confirm: true,
    },
  ];

  // Unconfirmed candle must NOT fire
  const liveDivHits = evaluateSmcEventRulesForBar({
    rules: [ruleBoth],
    symbol: 'SOLUSDT',
    timeframeLabel: '15m',
    klines: divSharpTurn,
    isConfirmedClose: false,
  });
  assert.equal(liveDivHits.length, 0, 'Unconfirmed candle must not fire 3 Drive RSI');

  // Confirmed sharp turn must fire ONLY three_drive_rsi (no duplicate three_drive alert)
  const divHits = evaluateSmcEventRulesForBar({
    rules: [ruleBoth],
    symbol: 'SOLUSDT',
    timeframeLabel: '15m',
    klines: divSharpTurn,
    isConfirmedClose: true,
  });
  assert.equal(divHits.length, 1, 'Expected single 3 Drive RSI alert (no duplicate 3 Drive)');
  assert.equal(divHits[0].direction, 'bullish');
  assert.deepEqual(divHits[0].matchedEvents, ['three_drive_rsi']);
  assert.ok(divHits[0].message.includes('3 Drive RSI'), `Unexpected alert message: ${divHits[0].message}`);

  // 2) Bullish 3-Drive WITHOUT RSI divergence (accelerating sell-off: shallow Drive 1 -> deeper Drive 2 -> washout Drive 3)
  const plainBase = buildWaveSeries([
    { idx: 0, price: 185 },
    { idx: 15, price: 200 }, // H0
    { idx: 21, price: 192 }, // L1 (mild dip -> high RSI)
    { idx: 27, price: 197 }, // H2 (< H0)
    { idx: 33, price: 176 }, // L3 (< L1 -> lower RSI)
    { idx: 39, price: 184 }, // H4 (< H2)
    { idx: 45, price: 132 }, // L5 (< L3, steep washout -> lowest RSI => NO RSI divergence)
  ]);

  const prePlainHits = evaluateSmcEventRulesForBar({
    rules: [ruleBoth],
    symbol: 'ETHUSDT',
    timeframeLabel: '15m',
    klines: plainBase,
    isConfirmedClose: true,
  });
  assert.equal(prePlainHits.length, 0, '3 Drive must NOT fire before sharp CHoCH/CISD turn');

  const lastPlain = plainBase[plainBase.length - 1];
  const plainSharpTurn: BybitKline[] = [
    ...plainBase,
    {
      time: lastPlain.time + 900,
      startTimeMs: (lastPlain.time + 900) * 1000,
      open: 132,
      high: 187,
      low: 131.5,
      close: 186,
      volume: 3200,
      turnover: 186 * 3200,
      confirm: true,
    },
  ];

  const plainHits = evaluateSmcEventRulesForBar({
    rules: [ruleBoth],
    symbol: 'ETHUSDT',
    timeframeLabel: '15m',
    klines: plainSharpTurn,
    isConfirmedClose: true,
  });
  assert.equal(plainHits.length, 1, 'Expected single 3 Drive alert on non-divergent 3-Drive sharp reversal');
  assert.equal(plainHits[0].direction, 'bullish');
  assert.deepEqual(plainHits[0].matchedEvents, ['three_drive']);
  assert.ok(plainHits[0].message.includes('3 Drive'), `Unexpected alert message: ${plainHits[0].message}`);

  // 3) One-shot check: a subsequent pullback + second CISD on the same 3-Drive must NOT re-trigger
  const afterSecondCisd: BybitKline[] = [
    ...plainSharpTurn,
    {
      time: lastPlain.time + 1800,
      startTimeMs: (lastPlain.time + 1800) * 1000,
      open: 186,
      high: 186.5,
      low: 179,
      close: 180,
      volume: 900,
      turnover: 180 * 900,
      confirm: true,
    },
    {
      time: lastPlain.time + 2700,
      startTimeMs: (lastPlain.time + 2700) * 1000,
      open: 180,
      high: 190,
      low: 179.5,
      close: 189,
      volume: 1400,
      turnover: 189 * 1400,
      confirm: true,
    },
  ];
  const repeatHits = evaluateSmcEventRulesForBar({
    rules: [ruleBoth],
    symbol: 'ETHUSDT',
    timeframeLabel: '15m',
    klines: afterSecondCisd,
    isConfirmedClose: true,
  });
  assert.equal(repeatHits.length, 0, 'Same 3-Drive setup must fire at most once');
});

test('Single-TF OB tap fires OB tap alone and OB tap + sharp CISD fires OB tap CISD without duplicates', () => {
  assert.ok(ALL_SMC_EVENTS_MAP['internal_ob_tap_cisd'], 'internal_ob_tap_cisd must be registered');
  assert.equal(ALL_SMC_EVENTS_MAP['internal_ob_tap_cisd'].group, 'ob');
  assert.ok(
    DEFAULT_SMC_SENTINEL_RULES.some(
      (r) => r.enabled && r.events.includes('internal_ob_tap_cisd')
    ),
    'Default enabled OB Tap CISD rule must exist'
  );

  // Build deterministic 26-bar single-TF series (effInt = Math.min(5, floor(26/6)) = 4):
  // - Pivot low at idx 3 (104) confirmed at idx 7 -> internal.leg = 1
  // - Pivot high at idx 9 (113) confirmed at idx 13 -> internal.leg = 0 (internal.high = 113)
  // - Lowest bar in leg at idx 14 (99.5..102.5)
  // - Break above 113 at idx 19 -> creates bullish internal OB [99.5, 102.5]
  // - Pullback tapping bullish OB on idx 24 without closing below 99.5
  const raw: Array<{ o: number; h: number; l: number; c: number }> = [
    { o: 112, h: 112.5, l: 110, c: 110.5 }, // 0
    { o: 110.5, h: 111, l: 108, c: 108.5 }, // 1
    { o: 108.5, h: 109, l: 106, c: 106.5 }, // 2
    { o: 106.5, h: 107, l: 104, c: 105.5 }, // 3: internal low (104)
    { o: 105.5, h: 108, l: 105, c: 107.5 }, // 4
    { o: 107.5, h: 109.5, l: 107, c: 109 }, // 5
    { o: 109, h: 111, l: 108.5, c: 110.5 }, // 6
    { o: 110.5, h: 112, l: 110, c: 111.5 }, // 7: confirms pivot low at 3
    { o: 111.5, h: 112.5, l: 111, c: 112 }, // 8
    { o: 112, h: 113, l: 111, c: 111.5 },   // 9: internal high (113)
    { o: 111.5, h: 112, l: 109, c: 109.5 }, // 10
    { o: 109.5, h: 110, l: 106, c: 106.5 }, // 11
    { o: 106.5, h: 107, l: 103, c: 103.5 }, // 12
    { o: 103.5, h: 104, l: 101, c: 101.5 }, // 13: confirms pivot high at 9 (113)
    { o: 101.5, h: 102.5, l: 99.5, c: 100.5 }, // 14: lowest bar -> bullish OB [99.5, 102.5]
    { o: 100.5, h: 104, l: 100, c: 103.5 }, // 15
    { o: 103.5, h: 107, l: 103, c: 106.5 }, // 16
    { o: 106.5, h: 110, l: 106, c: 109.5 }, // 17
    { o: 109.5, h: 112.5, l: 109, c: 112 }, // 18
    { o: 112, h: 116, l: 111.5, c: 115.5 }, // 19: breaks above internal high 113 -> stores bullish OB [99.5, 102.5]
    { o: 115.5, h: 117, l: 114, c: 115 },   // 20
    { o: 115, h: 115.5, l: 111, c: 111.5 }, // 21
    { o: 111.5, h: 112, l: 107, c: 107.5 }, // 22
    { o: 107.5, h: 108, l: 104, c: 104.5 }, // 23
    // 24: taps bullish OB (low 101.2 <= OB top 102.5, holds above OB bottom 99.5) — bearish tap candle (no CISD yet)
    { o: 104.5, h: 105, l: 101.2, c: 101.8 },
  ];

  const tapOnlyKlines = makeCandles(raw.length, (i) => raw[i]);

  const ruleObTap: SmcSentinelAlertRule = {
    id: 'rule-ob-tap-only',
    name: 'OB Tap',
    enabled: true,
    timeframes: ['15m'],
    events: ['internal_ob_tap'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    updatedAt: Date.now(),
  };

  const ruleObTapCisd: SmcSentinelAlertRule = {
    id: 'rule-ob-tap-cisd',
    name: 'OB Tap CISD',
    enabled: true,
    timeframes: ['15m'],
    events: ['internal_ob_tap_cisd'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    updatedAt: Date.now(),
  };

  // 1) Plain OB tap candle (no CISD yet) -> fires ONLY OB tap
  const tapOnlyHits = evaluateSmcEventRulesForBar({
    rules: [ruleObTap, ruleObTapCisd],
    symbol: 'BTCUSDT',
    timeframeLabel: '15m',
    klines: tapOnlyKlines,
    isConfirmedClose: true,
  });
  assert.equal(tapOnlyHits.length, 1, 'Plain OB tap must fire ONLY OB tap (not OB tap CISD)');
  assert.equal(tapOnlyHits[0].direction, 'bullish');
  assert.deepEqual(tapOnlyHits[0].matchedEvents, ['internal_ob_tap']);
  assert.ok(tapOnlyHits[0].message.includes('OB tap'), `Unexpected message: ${tapOnlyHits[0].message}`);

  // 2) Next candle gives sharp bullish CISD closing above bearish pullback open (115.5) -> fires OB tap CISD
  const lastTap = tapOnlyKlines[tapOnlyKlines.length - 1];
  const withSharpCisd: BybitKline[] = [
    ...tapOnlyKlines,
    {
      time: lastTap.time + 900,
      startTimeMs: (lastTap.time + 900) * 1000,
      open: 101.8,
      high: 117.2,
      low: 101.5,
      close: 116.5,
      volume: 3000,
      turnover: 116.5 * 3000,
      confirm: true,
    },
  ];

  // Unconfirmed candle must NOT fire
  assert.equal(
    evaluateSmcEventRulesForBar({
      rules: [ruleObTap, ruleObTapCisd],
      symbol: 'BTCUSDT',
      timeframeLabel: '15m',
      klines: withSharpCisd,
      isConfirmedClose: false,
    }).length,
    0,
    'Unconfirmed candle must not fire OB tap CISD'
  );

  const cisdHits = evaluateSmcEventRulesForBar({
    rules: [ruleObTap, ruleObTapCisd],
    symbol: 'BTCUSDT',
    timeframeLabel: '15m',
    klines: withSharpCisd,
    isConfirmedClose: true,
  });
  assert.equal(cisdHits.length, 1, 'Expected OB tap CISD alert on sharp bullish CISD close');
  assert.equal(cisdHits[0].direction, 'bullish');
  assert.deepEqual(cisdHits[0].matchedEvents, ['internal_ob_tap_cisd']);
  assert.ok(cisdHits[0].message.includes('OB tap CISD'), `Unexpected message: ${cisdHits[0].message}`);

  // 3) Same-bar OB tap + sharp CISD -> collapses to ONE OB tap CISD alert (no duplicate OB tap)
  const sameBarCisdKlines: BybitKline[] = [
    ...tapOnlyKlines.slice(0, -1),
    {
      time: lastTap.time,
      startTimeMs: lastTap.startTimeMs,
      open: 104.5,
      high: 117.5,
      low: 101.2, // taps OB [99.5, 102.5] AND sharply reverses above bearish sequence open (115.5)
      close: 116.8,
      volume: 3400,
      turnover: 116.8 * 3400,
      confirm: true,
    },
  ];
  const sameBarHits = evaluateSmcEventRulesForBar({
    rules: [ruleObTap, ruleObTapCisd],
    symbol: 'BTCUSDT',
    timeframeLabel: '15m',
    klines: sameBarCisdKlines,
    isConfirmedClose: true,
  });
  assert.equal(sameBarHits.length, 1, 'Same-bar OB tap + sharp CISD must emit only ONE OB tap CISD alert');
  assert.deepEqual(sameBarHits[0].matchedEvents, ['internal_ob_tap_cisd']);

  // 4) One-shot: subsequent pullback + second CISD on the same OB tap must NOT re-trigger
  const afterSecondCisd: BybitKline[] = [
    ...withSharpCisd,
    {
      time: lastTap.time + 1800,
      startTimeMs: (lastTap.time + 1800) * 1000,
      open: 116.5,
      high: 116.8,
      low: 112.5,
      close: 113.0,
      volume: 900,
      turnover: 113.0 * 900,
      confirm: true,
    },
    {
      time: lastTap.time + 2700,
      startTimeMs: (lastTap.time + 2700) * 1000,
      open: 113.0,
      high: 119.0,
      low: 112.8,
      close: 118.5,
      volume: 1600,
      turnover: 118.5 * 1600,
      confirm: true,
    },
  ];
  assert.equal(
    evaluateSmcEventRulesForBar({
      rules: [ruleObTapCisd],
      symbol: 'BTCUSDT',
      timeframeLabel: '15m',
      klines: afterSecondCisd,
      isConfirmedClose: true,
    }).length,
    0,
    'OB tap CISD must fire at most once per OB tap'
  );
});

test('HTF FVG D-Tap strictly ignores previously tapped/mitigated HTF FVGs (ZENUSDT Dec 5 -> Dec 14 regression)', () => {
  const htfStep = 4 * 3600;
  const ltfStep = 15 * 60;
  const baseSec = Date.UTC(2026, 11, 4, 0, 0, 0) / 1000;

  const mkHtf = (idx: number, o: number, h: number, l: number, c: number): BybitKline => ({
    time: baseSec + idx * htfStep,
    startTimeMs: (baseSec + idx * htfStep) * 1000,
    open: o,
    high: h,
    low: l,
    close: c,
    volume: 1000,
    turnover: c * 1000,
  });

  // 28 closed 4H candles:
  // - Bars 0..10: range around 3.60
  // - Bars 11..13: giant Bearish 4H FVG [3.20, 3.58] (bar 11 low = 3.58, bar 12 huge dump, bar 13 high = 3.20)
  // - Bars 14..18: ALREADY taps deep inside [3.20, 3.58] (up to 3.50 without breaking 3.58!)
  // - Bars 19..25: drops away below 3.20 (3.10..3.18)
  // - Bar 26: pokes 3.22 (touching old Dec 5 FVG bottom 3.20)
  // - Bar 27 (forming via 15m): pokes 3.24 (> 3.22) and reverses with 15m bearish CISD
  const htfKlines: BybitKline[] = [];
  for (let i = 0; i <= 10; i += 1) {
    htfKlines.push(mkHtf(i, 3.60, 3.65, 3.58, 3.62));
  }
  htfKlines.push(mkHtf(11, 3.62, 3.64, 3.58, 3.59)); // bar i-2: low = 3.58 (FVG top)
  htfKlines.push(mkHtf(12, 3.59, 3.59, 3.16, 3.18)); // bar i-1: giant bearish impulse
  htfKlines.push(mkHtf(13, 3.18, 3.20, 3.06, 3.12)); // bar i: high = 3.20 (FVG bottom -> Bear FVG [3.20, 3.58])
  // Earlier historical taps into that Bear FVG (never exceeding 3.58, so mitigatedTime remains null)
  htfKlines.push(mkHtf(14, 3.12, 3.30, 3.10, 3.28)); // ALREADY TAPPED here!
  htfKlines.push(mkHtf(15, 3.28, 3.45, 3.26, 3.42));
  htfKlines.push(mkHtf(16, 3.42, 3.50, 3.35, 3.36));
  htfKlines.push(mkHtf(17, 3.36, 3.38, 3.22, 3.24));
  htfKlines.push(mkHtf(18, 3.24, 3.26, 3.15, 3.16));
  // Moves away below 3.20 for 7 HTF bars
  for (let i = 19; i <= 25; i += 1) {
    htfKlines.push(mkHtf(i, 3.16, 3.18, 3.12, 3.15));
  }
  // Bar 26: comes back to poke 3.22 inside the old Bear FVG [3.20, 3.58]
  htfKlines.push(mkHtf(26, 3.15, 3.22, 3.14, 3.18));

  const t27 = baseSec + 27 * htfStep;
  const ltfKlines: BybitKline[] = [];
  for (let i = 0; i < 18; i += 1) {
    const t = t27 - (18 - i) * ltfStep;
    ltfKlines.push({
      time: t,
      startTimeMs: t * 1000,
      open: 3.16,
      high: 3.19,
      low: 3.15,
      close: 3.18,
      volume: 100,
      turnover: 318,
    });
  }
  // Inside forming 4H bar #27: rallies to 3.24 (> bar 26 high 3.22) then fires sharp bearish 15m CISD
  ltfKlines.push({
    time: t27,
    startTimeMs: t27 * 1000,
    open: 3.18,
    high: 3.24,
    low: 3.17,
    close: 3.22,
    volume: 120,
    turnover: 386,
  });
  ltfKlines.push({
    time: t27 + ltfStep,
    startTimeMs: (t27 + ltfStep) * 1000,
    open: 3.22,
    high: 3.23,
    low: 3.15,
    close: 3.16, // closes sharply below bullish open 3.18 -> bearish CISD
    volume: 180,
    turnover: 568,
  });

  const bearDtapRule: SmcSentinelAlertRule = {
    id: 'rule-zen-stale-fvg',
    name: 'HTF FVG D-Tap Bear',
    enabled: true,
    timeframes: ['15m'],
    events: ['htf_fvg_dtap'],
    combine: 'all',
    directions: ['bearish'],
    trendFilter: 'any',
    symbols: [],
    updatedAt: Date.now(),
  };

  const staleHits = evaluateSmcEventRulesForBar({
    rules: [bearDtapRule],
    symbol: 'ZENUSDT',
    timeframeLabel: '15m',
    klines: ltfKlines,
    mtfContext: { htfKlines },
    isConfirmedClose: true,
  });
  assert.equal(
    staleHits.length,
    0,
    'Previously tapped/mitigated ancient HTF FVG must NOT trigger htf_fvg_dtap days later'
  );
});

test('ICT CISD requires body close past delivery origin open and ignores wick pierces and shallow trend chop', () => {
  const cisdRule: SmcSentinelAlertRule = {
    id: 'rule-cisd-strict-test',
    name: 'Strict CISD',
    enabled: true,
    timeframes: ['1H'],
    events: ['cisd'],
    combine: 'all',
    directions: ['bullish'],
    trendFilter: 'any',
    symbols: [],
    updatedAt: Date.now(),
  };

  // Baseline volatility: steady swings so ATR is ~2.0, then 3-bar bearish delivery starting at open=110
  // followed by a wick-only pierce (high=112.5, close=108.5 < 110) — must NOT trigger CISD.
  const bars: Array<{ o: number; h: number; l: number; c: number }> = [];
  for (let i = 0; i < 18; i += 1) {
    const base = 105 + Math.sin(i * 0.7) * 3;
    const next = 105 + Math.sin((i + 1) * 0.7) * 3;
    bars.push({
      o: base,
      h: Math.max(base, next) + 1.0,
      l: Math.min(base, next) - 1.0,
      c: next,
    });
  }
  // 3-bar bearish delivery: open 110 -> close 101
  bars.push({ o: 110, h: 110.5, l: 106.5, c: 107 });
  bars.push({ o: 107, h: 107.4, l: 103.5, c: 104 });
  bars.push({ o: 104, h: 104.3, l: 100.5, c: 101 });
  // Bar 21: wick pierces above 110 (high 112.5) but body closes BELOW 110 at 108.5
  bars.push({ o: 101, h: 112.5, l: 100.8, c: 108.5 });

  const wickOnlyHits = evaluateSmcEventRulesForBar({
    rules: [cisdRule],
    symbol: 'BTCUSDT',
    timeframeLabel: '1H',
    klines: makeCandles(bars.length, (i) => bars[i], 3600),
    isConfirmedClose: true,
  });
  assert.equal(wickOnlyHits.length, 0, 'Wick-only pierce above delivery open must NOT trigger CISD');

  // Now bar 22 closes solidly ABOVE 110 (112) -> genuine bullish CISD must trigger
  const confirmedBars = [...bars, { o: 108.5, h: 112.6, l: 108.2, c: 112 }];
  const bodyCloseHits = evaluateSmcEventRulesForBar({
    rules: [cisdRule],
    symbol: 'BTCUSDT',
    timeframeLabel: '1H',
    klines: makeCandles(confirmedBars.length, (i) => confirmedBars[i], 3600),
    isConfirmedClose: true,
  });
  assert.equal(bodyCloseHits.length, 1, 'Solid body close past delivery origin open must trigger CISD');

  // Follow with a shallow 1-bar inside red chop bar inside the established bullish trend (no sweep, < 0.75 ATR, no new extreme)
  // and a bounce closing back above that tiny red open -> must NOT fire a repeat bullish CISD!
  const chopFollowUp = [
    ...confirmedBars,
    { o: 112, h: 114.2, l: 111.8, c: 114 },
    { o: 114, h: 114.1, l: 113.1, c: 113.4 }, // tiny 1-candle inside pullback (-0.6 vs ATR ~2.2)
    { o: 113.4, h: 114.9, l: 113.3, c: 114.7 }, // small bounce closing > 114
  ];
  const chopHits = evaluateSmcEventRulesForBar({
    rules: [cisdRule],
    symbol: 'BTCUSDT',
    timeframeLabel: '1H',
    klines: makeCandles(chopFollowUp.length, (i) => chopFollowUp[i], 3600),
    isConfirmedClose: true,
  });
  assert.equal(chopHits.length, 0, 'Shallow 1-candle inside pullback must NOT spam repeat bullish CISD alerts');
});

test('D41 $$$ + csd rule migrates legacy events and strictly suppresses plain unswept CISD alerts', () => {
  const defaultD41 = DEFAULT_SMC_SENTINEL_RULES.find((r) => r.id === 'smc-rule-1797187300790');
  assert.ok(defaultD41, 'D41 $$$ + csd rule must exist');
  assert.deepEqual(defaultD41.events, ['cisd_after_sweep']);

  const migrated = upgradeDefaultSmcRulesIfNeeded([
    {
      ...defaultD41,
      events: ['cisd', 'cisd_after_sweep'],
    },
  ]);
  assert.equal(migrated.upgraded, true);
  const migratedD41 = migrated.rules.find((r) => r.id === 'smc-rule-1797187300790');
  assert.ok(migratedD41);
  assert.deepEqual(migratedD41.events, ['cisd_after_sweep']);

  // Build plain unswept CISD: steadily rising bars -> 2-bar shallow pullback from 120 -> 115 (never sweeping any prior low) -> close 122
  const plainBars: Array<{ o: number; h: number; l: number; c: number }> = [];
  for (let i = 0; i < 20; i += 1) {
    const o = 100 + i * 0.9;
    const c = o + 0.9;
    plainBars.push({ o, h: c + 0.2, l: o - 0.2, c });
  }
  // idx 20..21: 2-bar bearish delivery from 118 -> 114 (well above earlier lows)
  plainBars.push({ o: 118, h: 118.3, l: 115.6, c: 116 });
  plainBars.push({ o: 116, h: 116.2, l: 113.7, c: 114 });
  // idx 22: closes cleanly above 118 -> triggers plain CISD, WITHOUT any liquidity sweep
  plainBars.push({ o: 114, h: 120.5, l: 113.8, c: 119.8 });
  const klines = makeCandles(plainBars.length, (i) => plainBars[i], 3600);

  const plainCisdHits = evaluateSmcEventRulesForBar({
    rules: [
      {
        id: 'plain-cisd-check',
        name: 'Plain CISD Check',
        enabled: true,
        timeframes: ['1H'],
        events: ['cisd'],
        combine: 'all',
        directions: ['bullish'],
        trendFilter: 'any',
        symbols: [],
        updatedAt: Date.now(),
      },
    ],
    symbol: 'ETHUSDT',
    timeframeLabel: '1H',
    klines,
    isConfirmedClose: true,
  });
  assert.equal(plainCisdHits.length, 1, 'Sanity check: plain CISD fires on idx 22');

  const d41Hits = evaluateSmcEventRulesForBar({
    rules: [defaultD41],
    symbol: 'ETHUSDT',
    timeframeLabel: '1H',
    klines,
    isConfirmedClose: true,
  });
  assert.equal(d41Hits.length, 0, 'D41 $$$ + csd must NOT fire on plain unswept CISD');

  const legacyCombinedHits = evaluateSmcEventRulesForBar({
    rules: [
      {
        ...defaultD41,
        events: ['cisd', 'cisd_after_sweep'],
        combine: 'all',
      },
    ],
    symbol: 'ETHUSDT',
    timeframeLabel: '1H',
    klines,
    isConfirmedClose: true,
  });
  assert.equal(
    legacyCombinedHits.length,
    0,
    'combine:all with both cisd & cisd_after_sweep must require cisd_after_sweep and not fall back to OR'
  );
});

test('Sustained multi-candle breakout below a liquidity pool (>2 closes beyond) does NOT falsely trigger cisd_after_sweep', () => {
  // Build confirmed low pool at idx 8 (low = 100), rally to 114 at idx 16,
  // then close 4 consecutive bars BELOW 100 (99, 98, 97, 96) before rallying back above 114.
  const raw: Array<{ o: number; h: number; l: number; c: number }> = [
    { o: 112, h: 114, l: 110, c: 111 },
    { o: 111, h: 112, l: 108, c: 109 },
    { o: 109, h: 110, l: 106, c: 107 },
    { o: 107, h: 108, l: 104, c: 105 },
    { o: 105, h: 106, l: 103, c: 104 },
    { o: 104, h: 105, l: 102, c: 103 },
    { o: 103, h: 104, l: 101, c: 102 },
    { o: 102, h: 103, l: 100.5, c: 101 },
    { o: 101, h: 102, l: 100, c: 101.2 }, // idx 8: pivot low = 100
    { o: 101.2, h: 104, l: 101, c: 103.5 },
    { o: 103.5, h: 106, l: 103, c: 105.5 },
    { o: 105.5, h: 108, l: 105, c: 107.5 },
    { o: 107.5, h: 110, l: 107, c: 109.5 },
    { o: 109.5, h: 112, l: 109, c: 111.5 },
    { o: 111.5, h: 114, l: 111, c: 113.5 }, // idx 14..15 confirms low pool at 100
    { o: 113.5, h: 114.5, l: 112.5, c: 114 },
    // Sustained multi-candle trend breakdown below 100 (4 closes beyond pool)
    { o: 114, h: 114.2, l: 104, c: 105 },
    { o: 105, h: 105.5, l: 98.5, c: 99 },  // close #1 beyond 100 (non-strict breakout)
    { o: 99, h: 99.5, l: 97.5, c: 98 },    // close #2 beyond 100
    { o: 98, h: 98.5, l: 96.5, c: 97 },    // close #3 beyond 100
    { o: 97, h: 97.5, l: 95.5, c: 96 },    // close #4 beyond 100
    { o: 96, h: 115.5, l: 95.8, c: 115 },  // sharp bounce back above 114
  ];

  const sweepCisdHits = evaluateSmcEventRulesForBar({
    rules: [
      {
        id: 'rule-cisd-sweep-only',
        name: 'CISD + Sweep Only',
        enabled: true,
        timeframes: ['1H'],
        events: ['cisd_after_sweep'],
        combine: 'all',
        directions: ['bullish'],
        trendFilter: 'any',
        symbols: [],
        updatedAt: Date.now(),
      },
    ],
    symbol: 'SOLUSDT',
    timeframeLabel: '1H',
    klines: makeCandles(raw.length, (i) => raw[i], 3600),
    isConfirmedClose: true,
  });
  assert.equal(
    sweepCisdHits.length,
    0,
    'Sustained 4-bar breakdown beyond pool must NOT falsely trigger cisd_after_sweep'
  );
});

test('ema_rsi_trend alert event fires strictly on closed candle, single timeframe, for bullish and bearish setups', () => {
  assert.ok(ALL_SMC_EVENTS_MAP.ema_rsi_trend, 'ema_rsi_trend must exist in ALL_SMC_EVENTS_MAP');
  assert.equal(ALL_SMC_EVENTS_MAP.ema_rsi_trend.group, 'ema');

  const makeTrendPullback = (direction: 'bullish' | 'bearish'): BybitKline[] => {
    // 215-bar steady trend so EMA 200 warms up cleanly and EMA20 > EMA50 (or < for bearish)
    const bars: Array<{ o: number; h: number; l: number; c: number }> = [];
    let price = direction === 'bullish' ? 100 : 300;
    for (let i = 0; i < 215; i += 1) {
      const step = direction === 'bullish' ? 0.8 : -0.8;
      const o = price;
      const c = price + step;
      bars.push({
        o,
        h: Math.max(o, c) + 0.3,
        l: Math.min(o, c) - 0.3,
        c,
      });
      price = c;
    }

    // Controlled pullback that pushes Wilder RSI(14) cleanly across 48 (bull) / 52 (bear)
    // without breaking EMA20 vs EMA50 or price vs EMA200.
    for (let i = 0; i < 10; i += 1) {
      const step = direction === 'bullish' ? -1.4 : 1.4;
      const o = price;
      const c = price + step;
      bars.push({
        o,
        h: Math.max(o, c) + 0.25,
        l: Math.min(o, c) - 0.25,
        c,
      });
      price = c;
    }

    // Resume in trend direction until RSI crosses back over 48 (bull) or 52 (bear)
    const klinesBase = makeCandles(bars.length, (i) => bars[i], 3600);
    const rules: SmcSentinelAlertRule[] = [
      {
        id: `rule-ema-rsi-${direction}`,
        name: 'EMA 20/50/200 + RSI Trend',
        enabled: true,
        timeframes: ['1H'],
        events: ['ema_rsi_trend'],
        combine: 'all',
        directions: [direction],
        trendFilter: 'any',
        symbols: [],
        updatedAt: Date.now(),
      },
    ];

    let matchedSeries: BybitKline[] | null = null;
    const baseSec = 1_700_000_000;
    const initialLen = klinesBase.length;
    for (let stepIdx = 0; stepIdx < 20; stepIdx += 1) {
      const move = direction === 'bullish' ? 2.2 : -2.2;
      const o = price;
      const c = price + move;
      const barTs = baseSec + (initialLen + stepIdx) * 3600;
      const nextBar: BybitKline = {
        time: barTs,
        startTimeMs: barTs * 1000,
        open: o,
        high: Math.max(o, c) + 0.3,
        low: Math.min(o, c) - 0.3,
        close: c,
        volume: 1500,
        turnover: c * 1500,
      };
      klinesBase.push(nextBar);
      price = c;

      const hits = evaluateSmcEventRulesForBar({
        rules,
        symbol: 'BTCUSDT',
        timeframeLabel: '1H',
        klines: klinesBase,
        isConfirmedClose: true,
      });
      if (hits.length > 0) {
        matchedSeries = [...klinesBase];
        break;
      }
    }

    assert.ok(matchedSeries, `Expected a ${direction} ema_rsi_trend signal during trend resumption`);
    return matchedSeries;
  };

  const bullSeries = makeTrendPullback('bullish');
  const bearSeries = makeTrendPullback('bearish');

  const bothRule: SmcSentinelAlertRule = {
    id: 'rule-ema-rsi-both',
    name: 'EMA 20/50/200 + RSI Trend Both',
    enabled: true,
    timeframes: ['1H'],
    events: ['ema_rsi_trend'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    updatedAt: Date.now(),
  };

  // Unconfirmed (forming) bar MUST NEVER fire an alert
  const liveBull = evaluateSmcEventRulesForBar({
    rules: [bothRule],
    symbol: 'BTCUSDT',
    timeframeLabel: '1H',
    klines: bullSeries,
    isConfirmedClose: false,
  });
  assert.equal(liveBull.length, 0, 'Unconfirmed live candle must not trigger ema_rsi_trend');

  // Confirmed closed bars trigger the exact matching direction
  const closedBull = evaluateSmcEventRulesForBar({
    rules: [bothRule],
    symbol: 'BTCUSDT',
    timeframeLabel: '1H',
    klines: bullSeries,
    isConfirmedClose: true,
  });
  assert.equal(closedBull.length, 1);
  assert.equal(closedBull[0].direction, 'bullish');
  assert.deepEqual(closedBull[0].matchedEvents, ['ema_rsi_trend']);

  const closedBear = evaluateSmcEventRulesForBar({
    rules: [bothRule],
    symbol: 'BTCUSDT',
    timeframeLabel: '1H',
    klines: bearSeries,
    isConfirmedClose: true,
  });
  assert.equal(closedBear.length, 1);
  assert.equal(closedBear[0].direction, 'bearish');
  assert.deepEqual(closedBear[0].matchedEvents, ['ema_rsi_trend']);
});

test('mtf_pd_sweep on 1D compares against strictly prior completed day (not latest itself)', () => {
  // Exact bullish structure wave where final bar (idx 32) sweeps the previous day low (107) and closes 118 firing CHoCH/CISD
  const wave = [
    115, 118, 121, 124, 127, 129, 130, 126, 122, 118, 114, 110, 106, 103, 100,
    102, 104, 106, 108, 110, 112, 113, 114, 114.5, 115, 112, 109, 105, 105.5, 107, 109, 112,
  ];
  const daySec = 86_400;
  const baseSec = Math.floor(Date.UTC(2026, 0, 1, 0, 0, 0) / 1000);
  const daily: BybitKline[] = wave.map((close, idx) => {
    const open = idx === 0 ? close - 0.5 : wave[idx - 1];
    const t = baseSec + idx * daySec;
    return {
      time: t,
      startTimeMs: t * 1000,
      open,
      high: Math.max(open, close) + 0.5,
      low: Math.min(open, close) - 0.5,
      close,
      volume: 1000,
      turnover: 1000 * close,
      confirm: true,
    };
  });
  // Latest 1D bar (idx 32) sweeps below idx 31's low (108.5) and reclaims sharply to 118 (bullish CHoCH + CISD)
  const lastTime = baseSec + 32 * daySec;
  daily.push({
    time: lastTime,
    startTimeMs: lastTime * 1000,
    open: 112,
    high: 119,
    low: 107.0,
    close: 118,
    volume: 3000,
    turnover: 3000 * 118,
    confirm: true,
  });

  const pdRule: SmcSentinelAlertRule = {
    id: 'rule-pd-sweep-1d',
    name: 'P-DWM swp',
    enabled: true,
    timeframes: ['1D'],
    events: ['mtf_pd_sweep'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    updatedAt: Date.now(),
  };

  const hits = evaluateSmcEventRulesForBar({
    rules: [pdRule],
    symbol: 'BTCUSDT',
    timeframeLabel: '1D',
    klines: daily,
    isConfirmedClose: true,
    mtfContext: { dailyKlines: daily },
  });

  assert.equal(hits.length, 1, '1D bar sweeping previous day low with bullish CHoCH/CISD must fire mtf_pd_sweep');
  assert.equal(hits[0].direction, 'bullish');
  assert.deepEqual(hits[0].matchedEvents, ['mtf_pd_sweep']);
});

test('AlertWorker reconciles delayed closes (10m-25m) and hydrates missing MTF extra context buffers before evaluation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-worker-mtf-rec-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = new AppDatabase(dbPath);
  try {
    const user = db.createUser('mtfrec@test.local', 'hash', 'MTF Rec User');
    const rule: SmcSentinelAlertRule = {
      id: 'rule-mtf-delayed',
      name: '1H PD Sweep',
      enabled: true,
      timeframes: ['1H'],
      events: ['mtf_pd_sweep'],
      combine: 'all',
      directions: ['bullish', 'bearish'],
      trendFilter: 'any',
      symbols: ['BTCUSDT'],
      updatedAt: Date.now(),
    };
    db.upsertSmcEventConfig(user.id, [rule], ['BTCUSDT']);

    // Use a real UTC-aligned 1H boundary and simulate reconciliation arriving 14 minutes late (>10m, <=25m)
    const nowAligned = Math.floor(Date.now() / 3_600_000) * 3_600_000;
    const { openSec, closeMs } = getLastClosedBarBoundary('60', nowAligned + 14 * 60_000);
    const wave = [
      115, 118, 121, 124, 127, 129, 130, 126, 122, 118, 114, 110, 106, 103, 100,
      102, 104, 106, 108, 110, 112, 113, 114, 114.5, 115, 112, 109, 105, 105.5, 107, 109, 112,
    ];
    const hourCandles: BybitKline[] = wave.map((close, idx) => {
      const open = idx === 0 ? close - 0.5 : wave[idx - 1];
      const t = openSec - (wave.length - idx) * 3600;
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
    hourCandles.push({
      time: openSec,
      startTimeMs: openSec * 1000,
      open: 112,
      high: 119,
      low: 106.5,
      close: 118,
      volume: 2000,
      turnover: 2000 * 118,
      confirm: true,
    });

    const daySec = 86_400;
    const prevDayOpenSec = Math.floor((openSec - daySec) / daySec) * daySec;
    const dailyCandles: BybitKline[] = [
      {
        time: prevDayOpenSec,
        startTimeMs: prevDayOpenSec * 1000,
        open: 110,
        high: 125,
        low: 108,
        close: 114,
        volume: 10000,
        turnover: 10000 * 114,
        confirm: true,
      },
    ];

    let failDailyOnce = true;
    const requestedIntervals: string[] = [];
    const mockRest = {
      getKlines: async (params: { symbol: string; interval: BybitInterval }) => {
        requestedIntervals.push(params.interval);
        if (params.interval === 'D' && failDailyOnce) {
          failDailyOnce = false;
          throw new Error('Transient daily REST timeout');
        }
        return {
          symbol: params.symbol,
          interval: params.interval,
          klines: params.interval === 'D' ? dailyCandles : hourCandles,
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
    (worker as unknown as { startedAtMs: number }).startedAtMs = closeMs - 600_000;
    worker.refresh(false);
    await new Promise((r) => setTimeout(r, 40));

    // Clear daily failure backoff to simulate the retry sweep after preload recovered
    (worker as unknown as { failedPreloadUntil: Map<string, number> }).failedPreloadUntil.clear();

    const reconciled = await worker.reconcileMissedCandleCloses(closeMs + 14 * 60_000, {
      includeSmc: true,
      includeActiveRules: true,
    });
    await worker.flushPendingSmcBatches();

    assert.equal(
      reconciled,
      2,
      'Both the unhydrated daily context buffer and the delayed 14-minute-old 1H close should be reconciled'
    );
    assert.ok(requestedIntervals.includes('D'), 'Missing daily context buffer must be fetched before evaluating mtf_pd_sweep');
    const logs = db.listAlertLogs(user.id, 10);
    assert.equal(logs.length, 1, 'mtf_pd_sweep must fire after daily context buffer hydrates');
    assert.ok(logs[0].message.includes('PD Sweep (MTF)'));
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ema_above_200, ema_below_200, ema_above_20_50, and ema_below_20_50 evaluate on closed candles with independent EMA warmup', () => {
  const newIds = ['ema_above_200', 'ema_below_200', 'ema_above_20_50', 'ema_below_20_50'] as const;
  for (const id of newIds) {
    assert.ok(ALL_SMC_EVENTS_MAP[id], `${id} must exist in ALL_SMC_EVENTS_MAP`);
    assert.equal(ALL_SMC_EVENTS_MAP[id].group, 'ema');
    assert.ok(SMC_EVENT_LABELS[id], `${id} must exist in SMC_EVENT_LABELS`);
    assert.ok(SMC_FIXED_DIRECTION.has(id), `${id} must be in SMC_FIXED_DIRECTION`);
  }

  const rule: SmcSentinelAlertRule = {
    id: 'rule-ema-pos-test',
    name: 'EMA Position Filter',
    enabled: true,
    timeframes: ['1H'],
    events: [...newIds],
    combine: 'any',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    updatedAt: Date.now(),
  };

  // 1. Insufficient warmup (< 50 bars) must not fire any of the 4 events
  const shortBars = makeCandles(40, (i) => {
    const c = 100 + i * 0.5;
    return { o: c - 0.3, h: c + 0.5, l: c - 0.5, c };
  }, 3600);
  assert.equal(
    evaluateSmcEventRulesForBar({
      rules: [rule],
      symbol: 'BTCUSDT',
      timeframeLabel: '1H',
      klines: shortBars,
      isConfirmedClose: true,
    }).length,
    0,
    'Bars shorter than EMA 50 warmup must not fire EMA position events'
  );

  // 2. 60-bar uptrend: EMA 20+50 warmed up, EMA 200 NOT warmed up yet
  const bars60Up = makeCandles(60, (i) => {
    const c = 100 + i * 1.0;
    return { o: c - 0.5, h: c + 0.4, l: c - 0.4, c };
  }, 3600);
  assert.equal(
    evaluateSmcEventRulesForBar({
      rules: [rule],
      symbol: 'BTCUSDT',
      timeframeLabel: '1H',
      klines: bars60Up,
      isConfirmedClose: false,
    }).length,
    0,
    'Unconfirmed live candle must never trigger EMA position events'
  );
  const hits60Up = evaluateSmcEventRulesForBar({
    rules: [rule],
    symbol: 'BTCUSDT',
    timeframeLabel: '1H',
    klines: bars60Up,
    isConfirmedClose: true,
  });
  assert.deepEqual(
    hits60Up.map((h) => ({ ev: h.matchedEvents[0], dir: h.direction })),
    [{ ev: 'ema_above_20_50', dir: 'bullish' }],
    'EMA 20+50 above must fire before EMA 200 warms up, without firing ema_above_200'
  );

  // 3. 210-bar uptrend: both ema_above_200 and ema_above_20_50 fire bullish only
  const bars210Up = makeCandles(210, (i) => {
    const c = 100 + i * 1.0;
    return { o: c - 0.5, h: c + 0.4, l: c - 0.4, c };
  }, 3600);
  const byEv = (a: { ev: string }, b: { ev: string }) => (a.ev < b.ev ? -1 : a.ev > b.ev ? 1 : 0);
  const hits210Up = evaluateSmcEventRulesForBar({
    rules: [rule],
    symbol: 'BTCUSDT',
    timeframeLabel: '1H',
    klines: bars210Up,
    isConfirmedClose: true,
  });
  assert.deepEqual(
    hits210Up.map((h) => ({ ev: h.matchedEvents[0], dir: h.direction })).sort(byEv),
    [
      { ev: 'ema_above_200', dir: 'bullish' },
      { ev: 'ema_above_20_50', dir: 'bullish' },
    ]
  );

  // 4. 210-bar downtrend: both ema_below_200 and ema_below_20_50 fire bearish only
  const bars210Down = makeCandles(210, (i) => {
    const c = 500 - i * 1.0;
    return { o: c + 0.5, h: c + 0.4, l: c - 0.4, c };
  }, 3600);
  const hits210Down = evaluateSmcEventRulesForBar({
    rules: [rule],
    symbol: 'BTCUSDT',
    timeframeLabel: '1H',
    klines: bars210Down,
    isConfirmedClose: true,
  });
  assert.deepEqual(
    hits210Down.map((h) => ({ ev: h.matchedEvents[0], dir: h.direction })).sort(byEv),
    [
      { ev: 'ema_below_200', dir: 'bearish' },
      { ev: 'ema_below_20_50', dir: 'bearish' },
    ]
  );

  // 5. Price between EMA 20 and EMA 50 fires neither ema_above_20_50 nor ema_below_20_50
  // After 210 bars rising by +1.0/bar from 100, close=309, EMA20≈299.5, EMA50≈284.5, EMA200≈210.
  // A close at 292 sits strictly between EMA 20 and EMA 50, while still strictly above EMA 200.
  const barsBetween = bars210Up.slice(0, -1).concat([
    {
      ...bars210Up[bars210Up.length - 1],
      open: 308,
      high: 309,
      low: 290,
      close: 292,
    },
  ]);
  const hitsBetween = evaluateSmcEventRulesForBar({
    rules: [rule],
    symbol: 'BTCUSDT',
    timeframeLabel: '1H',
    klines: barsBetween,
    isConfirmedClose: true,
  });
  assert.deepEqual(
    hitsBetween.map((h) => ({ ev: h.matchedEvents[0], dir: h.direction })),
    [{ ev: 'ema_above_200', dir: 'bullish' }],
    'Close strictly between EMA 20 and EMA 50 must not fire above or below EMA 20+50'
  );

  // 6. Exact equality (close === EMA 200) fires neither above nor below EMA 200
  const flatBars = makeCandles(210, () => ({ o: 100, h: 101, l: 99, c: 100 }), 3600);
  assert.equal(
    evaluateSmcEventRulesForBar({
      rules: [rule],
      symbol: 'BTCUSDT',
      timeframeLabel: '1H',
      klines: flatBars,
      isConfirmedClose: true,
    }).length,
    0,
    'Flat series where close equals EMAs must not fire strictly above/below events'
  );

  // 7. Telegram formatting uses clean labels without redundant direction suffix
  const tgChunks = formatTelegramSmcGroupHtml({
    timeframe: '1H',
    combo: ['ema_above_20_50'],
    direction: 'bullish',
    symbols: ['BTCUSDT'],
    closeTimeMs: 1_700_000_000_000,
  });
  assert.equal(tgChunks.length, 1);
  assert.ok(tgChunks[0].includes('Price Above EMA 20 + EMA 50:'), tgChunks[0]);
  assert.ok(!tgChunks[0].includes('Bullish:'), tgChunks[0]);
});

test('rsi_div_structure_rsi fires strictly at internal CHoCH / 1st BOS / BOS close after confirmed regular RSI div + RSI Up/Down', () => {
  assert.ok(ALL_SMC_EVENTS_MAP.rsi_div_structure_rsi, 'rsi_div_structure_rsi must exist in ALL_SMC_EVENTS_MAP');
  assert.equal(ALL_SMC_EVENTS_MAP.rsi_div_structure_rsi.group, 'rsi');
  assert.ok(SMC_EVENT_LABELS.rsi_div_structure_rsi, 'rsi_div_structure_rsi must exist in SMC_EVENT_LABELS');

  const klines = makeCandles(50, (i) => {
    // Bullish Regular Divergence: pivot 1 low at bar 10 (price 90, RSI 25), pivot 2 low at bar 20 (price 85, RSI 35)
    let low = 96;
    let high = 104;
    let close = 100;
    if (i === 10) {
      low = 90;
      close = 95;
    } else if (i === 20) {
      low = 85;
      close = 92;
    } else if (i >= 21 && i <= 35) {
      low = 94;
      high = 106;
      close = 101;
    }
    return { o: close - 1, h: high, l: low, c: close };
  }, 3600);

  const rsi14 = klines.map((bar, i) => {
    let value = 50;
    if (i === 10) value = 25;
    else if (i === 15) value = 58;
    else if (i === 20) value = 35;
    else if (i >= 21 && i <= 25) value = 48;
    else if (i === 27) value = 64;
    else if (i > 27) value = 62;
    return { time: bar.time, value };
  });

  // 1. Before confirmBarIdx (20 + 5 = 25), internal_choch MUST NOT fire (zero repainting)
  const earlyEvents = detectRsiDivStructureSeriesEvents({
    klines,
    rsi14,
    smcEvents: [{ barIndex: 23, ts: klines[23].time, event: 'internal_choch', direction: 'bullish' }],
    rsiEvents: [{ barIndex: 22, event: 'rsi_up', direction: 'bullish' }],
    lookback: 5,
    sensitivity: 0,
  });
  assert.equal(earlyEvents.length, 0, 'Must not fire before RSI pivot right-side lookback confirms');

  // 2. After confirmBarIdx (25) WITHOUT rsi_up -> MUST NOT fire
  const noRsiUp = detectRsiDivStructureSeriesEvents({
    klines,
    rsi14,
    smcEvents: [{ barIndex: 26, ts: klines[26].time, event: 'internal_choch', direction: 'bullish' }],
    rsiEvents: [],
    lookback: 5,
    sensitivity: 0,
  });
  assert.equal(noRsiUp.length, 0, 'Must require matching rsi_up between divergence pivot 2 and break bar');

  // 3. Confirmed bull div + rsi_up + CHoCH (26) + 1st BOS+BOS same bar (29) + BOS (32)
  //    Should fire on 26, 29 (deduped once), and 32.
  const fired = detectRsiDivStructureSeriesEvents({
    klines,
    rsi14,
    smcEvents: [
      { barIndex: 26, ts: klines[26].time, event: 'internal_choch', direction: 'bullish' },
      { barIndex: 29, ts: klines[29].time, event: 'internal_bos_first', direction: 'bullish' },
      { barIndex: 29, ts: klines[29].time, event: 'internal_bos', direction: 'bullish' },
      { barIndex: 32, ts: klines[32].time, event: 'internal_bos', direction: 'bullish' },
      // Non-internal swing event must NOT trigger it
      { barIndex: 31, ts: klines[31].time, event: 'swing_bos', direction: 'bullish' },
    ],
    rsiEvents: [{ barIndex: 26, event: 'rsi_up', direction: 'bullish' }],
    lookback: 5,
    sensitivity: 0,
  });
  assert.deepEqual(
    fired.map((e) => ({ barIndex: e.barIndex, event: e.event, direction: e.direction })),
    [
      { barIndex: 26, event: 'rsi_div_structure_rsi', direction: 'bullish' },
      { barIndex: 29, event: 'rsi_div_structure_rsi', direction: 'bullish' },
      { barIndex: 32, event: 'rsi_div_structure_rsi', direction: 'bullish' },
    ]
  );

  // 4. Close below divergence pivot low (85) invalidates the divergence
  const invalidatedKlines = klines.map((bar, i) =>
    i === 24 ? { ...bar, close: 84, low: 83 } : bar
  );
  const afterInvalidation = detectRsiDivStructureSeriesEvents({
    klines: invalidatedKlines,
    rsi14,
    smcEvents: [{ barIndex: 29, ts: invalidatedKlines[29].time, event: 'internal_bos_first', direction: 'bullish' }],
    rsiEvents: [{ barIndex: 27, event: 'rsi_up', direction: 'bullish' }],
    lookback: 5,
    sensitivity: 0,
  });
  assert.equal(afterInvalidation.length, 0, 'Must not fire after a bar closes beyond the divergence pivot extreme');

  // 5. Bearish symmetry: Regular bearish divergence + rsi_down + bearish internal_bos_first
  const bearKlines = makeCandles(50, (i) => {
    let low = 96;
    let high = 104;
    let close = 100;
    if (i === 10) {
      high = 110;
      close = 105;
    } else if (i === 20) {
      high = 115;
      close = 108;
    } else if (i >= 21 && i <= 35) {
      high = 106;
      low = 94;
      close = 99;
    }
    return { o: close + 1, h: high, l: low, c: close };
  }, 3600);
  const bearRsi14 = bearKlines.map((bar, i) => {
    let value = 50;
    if (i === 10) value = 75;
    else if (i === 15) value = 42;
    else if (i === 20) value = 66;
    else if (i >= 21 && i <= 25) value = 52;
    else if (i === 27) value = 36;
    else if (i > 27) value = 38;
    return { time: bar.time, value };
  });
  const bearFired = detectRsiDivStructureSeriesEvents({
    klines: bearKlines,
    rsi14: bearRsi14,
    smcEvents: [{ barIndex: 28, ts: bearKlines[28].time, event: 'internal_bos_first', direction: 'bearish' }],
    rsiEvents: [{ barIndex: 27, event: 'rsi_down', direction: 'bearish' }],
    lookback: 5,
    sensitivity: 0,
  });
  assert.deepEqual(
    bearFired.map((e) => ({ barIndex: e.barIndex, event: e.event, direction: e.direction })),
    [{ barIndex: 28, event: 'rsi_div_structure_rsi', direction: 'bearish' }]
  );

  // 6. Telegram digest renders compact label
  const digest = formatTelegramSmcDigestHtml({
    timeframe: '60',
    direction: 'bullish',
    signalsBySymbol: { '1000TURBOUSDT': ['rsi_div_structure_rsi'] },
    closeTimeMs: Date.UTC(2026, 11, 31, 4, 0, 0),
  });
  assert.equal(digest.length, 1);
  assert.ok(digest[0].includes('1000TURBOUSDT.P — RSI Div+BOS'), digest[0]);
});


