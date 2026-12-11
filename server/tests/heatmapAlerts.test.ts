import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getLiquidationHeatmapData } from '../market/coinglassHeatmap.ts';
import {
  evaluateHeatmapSnapshotForUser,
  sanitizeHeatmapAlertConfig,
  type HeatmapSideTrackerState,
} from '../alerts/heatmapEvaluator.ts';
import {
  TELEGRAM_HEATMAP_TOPIC_COLOR,
  TELEGRAM_HEATMAP_TOPIC_KEY,
  TELEGRAM_HEATMAP_TOPIC_NAME,
  TelegramService,
  formatTelegramHeatmapAlertHtml,
  parseTelegramTopicsEnv,
} from '../alerts/telegramService.ts';
import { AppDatabase } from '../db/database.ts';
import { formatAlertToastDisplay } from '../../src/lib/alertToastFilters.ts';
import {
  DEFAULT_HEATMAP_ALERT_CONFIG,
  type BybitKline,
  type BybitOrderbookSnapshot,
  type BybitTicker,
  type LiquidationHeatmapResponse,
} from '../../shared/types.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';

function makeTempDb(): { db: AppDatabase; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-heatmap-test-'));
  const dbPath = path.join(dir, 'test.sqlite');
  const db = new AppDatabase(dbPath);
  return {
    db,
    cleanup: () => {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore temp cleanup errors
      }
    },
  };
}

function makeSyntheticHeatmap(overrides?: Partial<LiquidationHeatmapResponse>): LiquidationHeatmapResponse {
  return {
    source: 'bybit_live_model',
    coin: 'BTC',
    symbol: 'BTCUSDT',
    exchange: 'Aggregated',
    model: 'model1',
    scope: 'coin',
    range: '24h',
    updatedAt: Date.now(),
    currentPrice: 90000,
    priceStep: 100,
    columnPeriodLabel: '15m',
    yAxis: [88000, 89000, 90000, 91000, 92000],
    candlesticks: [],
    matrix: [],
    maxCellValue: 120_000_000,
    maxShortLevel: {
      price: 91500,
      valueUsd: 120_000_000,
      side: 'short',
      distancePct: ((91500 - 90000) / 90000) * 100,
    },
    maxLongLevel: {
      price: 88500,
      valueUsd: 95_000_000,
      side: 'long',
      distancePct: ((88500 - 90000) / 90000) * 100,
    },
    aboveLevels: [
      {
        price: 91500,
        valueUsd: 120_000_000,
        side: 'short',
        distancePct: ((91500 - 90000) / 90000) * 100,
      },
    ],
    belowLevels: [
      {
        price: 88500,
        valueUsd: 95_000_000,
        side: 'long',
        distancePct: ((88500 - 90000) / 90000) * 100,
      },
    ],
    overview: {
      totalOpenUsd: 560_000_000,
      longsBelowUsd: 250_000_000,
      shortsAboveUsd: 310_000_000,
      longsPct: 44.6,
      shortsPct: 55.4,
      largestSingleLevelUsd: 120_000_000,
      liquidated24hUsd: 80_000_000,
      liquidated24hLongsUsd: 45_000_000,
      liquidated24hShortsUsd: 35_000_000,
    },
    ...overrides,
  };
}

test('Bybit live liquidation heatmap removes artificial x=0 orderbook streak and aligns largestSingleLevelUsd with active open levels', async () => {
  const prevCgKey = process.env.COINGLASS_API_KEY;
  delete process.env.COINGLASS_API_KEY;

  try {
    const startSec = Math.floor(Date.now() / 1000) - 96 * 900;
    const klines: BybitKline[] = [];
    let price = 47200;
    for (let i = 0; i < 96; i += 1) {
      const drift = Math.sin(i / 8) * 260 - (i > 60 ? 220 : 0);
      const open = price;
      const close = Math.max(45500, 47000 + drift);
      const high = Math.max(open, close) + 140;
      const low = Math.min(open, close) - 140;
      const tSec = startSec + i * 900;
      const volume = 1200 + (i % 7) * 180;
      klines.push({
        time: tSec,
        startTimeMs: tSec * 1000,
        open,
        high,
        low,
        close,
        volume,
        turnover: volume * close,
      });
      price = close;
    }

    const spotPrice = klines[klines.length - 1].close;
    const ticker: BybitTicker = {
      symbol: 'BTCUSDT',
      lastPrice: spotPrice,
      markPrice: spotPrice,
      indexPrice: spotPrice,
      price24hPcnt: -0.012,
      highPrice24h: 47800,
      lowPrice24h: 45800,
      turnover24h: 6_500_000_000,
      volume24h: 138_000,
      fundingRate: 0.0001,
      openInterest: 4_800_000_000 / spotPrice,
      openInterestValue: 4_800_000_000,
      bid1Price: spotPrice - 0.5,
      ask1Price: spotPrice + 0.5,
      nextFundingTime: Date.now() + 3_600_000,
      updatedAt: Date.now(),
    };

    const orderbook: BybitOrderbookSnapshot = {
      symbol: 'BTCUSDT',
      updateId: 1,
      timestamp: Date.now(),
      bids: Array.from({ length: 25 }, (_, i) => ({ price: spotPrice - (i + 1) * 2, size: 18 })),
      asks: Array.from({ length: 25 }, (_, i) => ({ price: spotPrice + (i + 1) * 2, size: 18 })),
    };

    const mockBybit = {
      getKlines: async () => ({ klines }),
      getTickers: async () => [ticker],
      getOrderbook: async () => orderbook,
    } as unknown as BybitRestClient;

    const data = await getLiquidationHeatmapData(mockBybit, {
      symbol: 'BTCUSDT',
      model: 'model1',
      scope: 'coin',
      range: '24h',
      forceRefresh: true,
    });

    assert.ok(data.maxShortLevel, 'Expected an active Max Short Liquidation level');
    assert.ok(data.maxLongLevel, 'Expected an active Max Long Liquidation level');
    assert.ok(data.maxShortLevel!.price > data.currentPrice, 'Max Short level must be strictly above spot');
    assert.ok(data.maxLongLevel!.price < data.currentPrice, 'Max Long level must be strictly below spot');

    const expectedLargest = Math.max(data.maxShortLevel!.valueUsd, data.maxLongLevel!.valueUsd);
    assert.equal(
      data.overview.largestSingleLevelUsd,
      expectedLargest,
      'largestSingleLevelUsd should match the largest active open level'
    );

    // Ensure x=0 does not have a single giant orderbook spike at current spot price dominating maxCellValue
    const spotRowIndex = data.yAxis.reduce(
      (bestIdx, yPrice, idx) =>
        Math.abs(yPrice - spotPrice) < Math.abs(data.yAxis[bestIdx] - spotPrice) ? idx : bestIdx,
      0
    );
    const x0SpotCell = data.matrix.find(([x, y]) => x === 0 && y === spotRowIndex);
    const x0SpotVal = x0SpotCell ? x0SpotCell[2] : 0;
    assert.ok(
      x0SpotVal < data.maxCellValue * 0.6,
      `Expected no artificial laser streak at x=0 spot row (got ${x0SpotVal} vs max ${data.maxCellValue})`
    );
  } finally {
    if (prevCgKey !== undefined) {
      process.env.COINGLASS_API_KEY = prevCgKey;
    }
  }
});

test('sanitizeHeatmapAlertConfig clamps ranges, enforces allowlists, and cleans symbols', () => {
  const clean = sanitizeHeatmapAlertConfig({
    enabled: true,
    model: 'invalid_model',
    scope: 'bad',
    symbols: ['btcusdt', ' ethusdt ', 'bad', 'SOLUSDT', 'BTCUSDT'],
    alertMaxLong: false,
    alertMaxShort: true,
    proximityPct: 99,
    shiftThresholdPct: 0.001,
    cooldownMinutes: 0,
    triggerMode: 'unknown',
    channels: ['in_app', 'malicious_channel', 'telegram'],
  });

  assert.equal(clean.enabled, true);
  assert.equal(clean.range, '24h');
  assert.equal(clean.model, DEFAULT_HEATMAP_ALERT_CONFIG.model);
  assert.equal(clean.scope, DEFAULT_HEATMAP_ALERT_CONFIG.scope);
  assert.equal(clean.triggerMode, DEFAULT_HEATMAP_ALERT_CONFIG.triggerMode);
  assert.deepEqual(clean.symbols, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);
  assert.equal(clean.alertMaxLong, false);
  assert.equal(clean.alertMaxShort, true);
  assert.equal(clean.proximityPct, 5);
  assert.equal(clean.shiftThresholdPct, 0.1);
  assert.equal(clean.cooldownMinutes, 1);
  assert.deepEqual(clean.channels, ['in_app', 'telegram']);
  assert.deepEqual(DEFAULT_HEATMAP_ALERT_CONFIG.symbols, [
    'BTCUSDT',
    'ETHUSDT',
    'SOLUSDT',
    'BNBUSDT',
  ]);
});

test('evaluateHeatmapSnapshotForUser emits initial 24h max levels, proximity approach, hit/sweep, hysteresis re-arm, and cluster shifts', () => {
  const stateMap = new Map<string, HeatmapSideTrackerState>();
  const config = sanitizeHeatmapAlertConfig({
    enabled: true,
    symbols: ['BTCUSDT'],
    alertMaxShort: true,
    alertMaxLong: true,
    proximityPct: 0.5,
    shiftThresholdPct: 0.5,
    triggerMode: 'both',
    cooldownMinutes: 15,
    channels: ['in_app', 'telegram', 'fcm'],
  });

  const baseNow = 1_700_000_000_000;
  const snap = makeSyntheticHeatmap({ currentPrice: 90000 });

  // 1. Initial observation emits both 24h Max Short and Max Long levels with exact price
  const initial = evaluateHeatmapSnapshotForUser({
    config,
    heatmap: snap,
    nowMs: baseNow,
    stateMap,
    statePrefix: 'u1',
  });
  assert.equal(initial.length, 2);
  assert.equal(initial[0].side, 'short');
  assert.equal(initial[0].triggerKind, 'shift');
  assert.equal(initial[0].levelPrice, 91500);
  assert.ok(initial[0].message.includes('91,500'));
  assert.equal(initial[1].side, 'long');
  assert.equal(initial[1].triggerKind, 'shift');
  assert.equal(initial[1].levelPrice, 88500);
  assert.ok(initial[1].message.includes('88,500'));

  // 2. Repeating same snapshot immediately produces zero duplicates
  const dup = evaluateHeatmapSnapshotForUser({
    config,
    heatmap: snap,
    nowMs: baseNow + 60_000,
    stateMap,
    statePrefix: 'u1',
  });
  assert.equal(dup.length, 0);

  // 3. Live WS price moves within 0.5% of Max Short (91500) -> fires 'approach'
  const approach = evaluateHeatmapSnapshotForUser({
    config,
    heatmap: snap,
    livePrice: 91200, // 0.33% away from 91500
    nowMs: baseNow + 120_000,
    stateMap,
    statePrefix: 'u1',
    tickOnly: true,
  });
  assert.equal(approach.length, 1);
  assert.equal(approach[0].side, 'short');
  assert.equal(approach[0].triggerKind, 'approach');
  assert.equal(approach[0].levelPrice, 91500);

  // 4. Staying inside proximity zone does NOT spam
  const stillInside = evaluateHeatmapSnapshotForUser({
    config,
    heatmap: snap,
    livePrice: 91300,
    nowMs: baseNow + 20 * 60_000, // past cooldown, but still inside hysteresis zone
    stateMap,
    statePrefix: 'u1',
    tickOnly: true,
  });
  assert.equal(stillInside.length, 0);

  // 5. Price pulls away beyond 1.4x proximityPct (re-arms), then sweeps Max Long (88500) -> fires 'hit'
  evaluateHeatmapSnapshotForUser({
    config,
    heatmap: snap,
    livePrice: 90000,
    nowMs: baseNow + 21 * 60_000,
    stateMap,
    statePrefix: 'u1',
    tickOnly: true,
  });
  const longHit = evaluateHeatmapSnapshotForUser({
    config,
    heatmap: snap,
    livePrice: 88450, // swept 88500
    nowMs: baseNow + 22 * 60_000,
    stateMap,
    statePrefix: 'u1',
    tickOnly: true,
  });
  assert.equal(longHit.length, 1);
  assert.equal(longHit[0].side, 'long');
  assert.equal(longHit[0].triggerKind, 'hit');
  assert.equal(longHit[0].levelPrice, 88500);

  // 6. After cooldown, Max Short cluster shifts > 0.5% to 92800 -> emits new 'shift'
  const shiftedSnap = makeSyntheticHeatmap({
    currentPrice: 90000,
    maxShortLevel: {
      price: 92800,
      valueUsd: 165_000_000,
      side: 'short',
      distancePct: ((92800 - 90000) / 90000) * 100,
    },
  });
  const shifted = evaluateHeatmapSnapshotForUser({
    config,
    heatmap: shiftedSnap,
    nowMs: baseNow + 30 * 60_000,
    stateMap,
    statePrefix: 'u1',
  });
  assert.equal(shifted.length, 1);
  assert.equal(shifted[0].side, 'short');
  assert.equal(shifted[0].triggerKind, 'shift');
  assert.equal(shifted[0].levelPrice, 92800);
});

test('AppDatabase persists and retrieves per-user heatmap_alert_configs', () => {
  const { db, cleanup } = makeTempDb();
  try {
    const user = db.createUser('heatmap@example.com', 'Heatmap Trader', 'hash-placeholder');
    const userId = user.id;
    assert.equal(db.getHeatmapAlertConfig(userId), null);

    const saved = db.upsertHeatmapAlertConfig(userId, {
      ...DEFAULT_HEATMAP_ALERT_CONFIG,
      enabled: true,
      symbols: ['BTCUSDT', 'ETHUSDT'],
      proximityPct: 0.4,
      cooldownMinutes: 10,
    });
    assert.equal(saved.enabled, true);
    assert.deepEqual(saved.symbols, ['BTCUSDT', 'ETHUSDT']);

    const loaded = db.getHeatmapAlertConfig(userId);
    assert.ok(loaded);
    assert.equal(loaded!.enabled, true);
    assert.equal(loaded!.proximityPct, 0.4);
    assert.equal(loaded!.cooldownMinutes, 10);

    const all = db.listAllHeatmapAlertConfigs();
    assert.equal(all.length, 1);
    assert.equal(all[0].userId, userId);
  } finally {
    cleanup();
  }
});

test('TelegramService auto-creates dedicated Liquidation Heatmap topic once, routes alerts into it, and escapes HTML', async () => {
  const { db, cleanup } = makeTempDb();
  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevTopics = process.env.TELEGRAM_TOPICS;
  const origFetch = globalThis.fetch;

  process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN_SECRET';
  delete process.env.TELEGRAM_TOPICS;

  const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
  let createdTopicCount = 0;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    let body: Record<string, unknown> | undefined;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        // ignore non-json
      }
    }
    calls.push({ url, body });

    if (url.includes('/getChat')) {
      return new Response(
        JSON.stringify({
          ok: true,
          result: { id: -1001234567890, type: 'supergroup', is_forum: true, title: 'Sentinel Signals' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/getMyDescription') || url.includes('/getUpdates')) {
      return new Response(
        JSON.stringify({ ok: true, result: url.includes('/getUpdates') ? [] : { description: '' } }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }
    if (url.includes('/createForumTopic')) {
      createdTopicCount += 1;
      return new Response(
        JSON.stringify({
          ok: true,
          result: { message_thread_id: 777, name: body?.name ?? TELEGRAM_HEATMAP_TOPIC_NAME },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/sendMessage')) {
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: 900 + calls.length } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ ok: true, result: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    // Verify TELEGRAM_TOPICS env parser recognizes heatmap aliases
    const parsedEnv = parseTelegramTopicsEnv(JSON.stringify({ 'Liquidation Heatmap': 505 }));
    assert.equal(parsedEnv[TELEGRAM_HEATMAP_TOPIC_KEY], 505);

    const html = formatTelegramHeatmapAlertHtml({
      symbol: 'BTCUSDT<script>',
      coin: 'BTC',
      side: 'short',
      triggerKind: 'approach',
      levelPrice: 91500,
      levelValueUsd: 128_600_000,
      currentPrice: 91200,
      distancePct: 0.33,
      model: 'model1',
      scope: 'coin',
      opposingLevel: { side: 'long', price: 88500, valueUsd: 95_000_000, distancePct: -2.96 },
    });
    assert.ok(html.includes('24H HEATMAP · MAX SHORT LIQUIDATION'));
    assert.ok(html.includes('Max Short Liq Price'));
    assert.ok(html.includes('91,500'));
    assert.ok(html.includes('$128.6M'));
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('&lt;script&gt;'));

    const tg = new TelegramService(db);

    const first = await tg.deliverHeatmapAlert({
      chatId: '-1001234567890',
      autoTopics: true,
      payload: {
        symbol: 'BTCUSDT',
        coin: 'BTC',
        side: 'short',
        triggerKind: 'approach',
        levelPrice: 91500,
        levelValueUsd: 128_600_000,
        currentPrice: 91200,
        distancePct: 0.33,
        model: 'model1',
        scope: 'coin',
      },
    });

    assert.equal(first.ok, true);
    assert.equal(first.threadId, 777);
    assert.equal(createdTopicCount, 1);

    const createCall = calls.find((c) => c.url.includes('/createForumTopic'));
    assert.ok(createCall, 'Expected createForumTopic call');
    assert.equal(createCall!.body?.name, TELEGRAM_HEATMAP_TOPIC_NAME);
    assert.equal(createCall!.body?.icon_color, TELEGRAM_HEATMAP_TOPIC_COLOR);

    // Second alert must reuse threadId 777 without creating another topic
    const second = await tg.deliverHeatmapAlert({
      chatId: '-1001234567890',
      autoTopics: true,
      payload: {
        symbol: 'BTCUSDT',
        coin: 'BTC',
        side: 'long',
        triggerKind: 'hit',
        levelPrice: 88500,
        levelValueUsd: 103_200_000,
        currentPrice: 88490,
        distancePct: 0.01,
        model: 'model1',
        scope: 'coin',
      },
    });
    assert.equal(second.ok, true);
    assert.equal(second.threadId, 777);
    assert.equal(createdTopicCount, 1, 'Heatmap topic must not be duplicated on subsequent alerts');

    const sentToHeatmap = calls.filter(
      (c) => c.url.includes('/sendMessage') && c.body?.message_thread_id === 777
    );
    assert.equal(sentToHeatmap.length, 2);
  } finally {
    globalThis.fetch = origFetch;
    if (prevToken !== undefined) process.env.TELEGRAM_BOT_TOKEN = prevToken;
    else delete process.env.TELEGRAM_BOT_TOKEN;
    if (prevTopics !== undefined) process.env.TELEGRAM_TOPICS = prevTopics;
    else delete process.env.TELEGRAM_TOPICS;
    cleanup();
  }
});

test('formatAlertToastDisplay renders clear labels for 24h heatmap max short and max long alerts', () => {
  const shortToast = formatAlertToastDisplay({
    id: 'log-short-1',
    alertId: 'heatmap_24h_max_short',
    symbol: 'BTCUSDT',
    triggerPrice: 91200,
    deliveredChannels: ['in_app', 'telegram', 'fcm'],
    triggeredAt: new Date().toISOString(),
    message:
      'BTCUSDT 24h Heatmap · Max Short Liq APPROACHING @ $91,500 ($128.6M) · Mark $91,200 (+0.33%)',
  });
  assert.equal(shortToast.kind, 'bearish');
  assert.equal(shortToast.headerTitle, '24h Max Short Liq: BTCUSDT.P');
  assert.ok(shortToast.detailLine?.includes('$91,500'));

  const longToast = formatAlertToastDisplay({
    id: 'log-long-1',
    alertId: 'heatmap_24h_max_long',
    symbol: 'ETHUSDT',
    triggerPrice: 3118,
    deliveredChannels: ['in_app', 'telegram', 'fcm'],
    triggeredAt: new Date().toISOString(),
    message:
      'ETHUSDT 24h Heatmap · Max Long Liq SWEPT @ $3,120 ($64.2M) · Mark $3,118 (+0.06%)',
  });
  assert.equal(longToast.kind, 'bullish');
  assert.equal(longToast.headerTitle, '24h Max Long Liq: ETHUSDT.P');
  assert.ok(longToast.detailLine?.includes('$3,120'));
});
