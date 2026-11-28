import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BybitKline, SmcSentinelAlertRule } from '../../shared/types.ts';
import {
  evaluateSmcEventRulesForBar,
  mapSmcTfToBybitInterval,
} from '../alerts/smcEvaluator.ts';
import { AppDatabase } from '../db/database.ts';
import {
  ALL_SMC_EVENTS_MAP,
  DEFAULT_ALERTS_WATCHLIST,
  DEFAULT_SMC_SENTINEL_RULES,
  parseSmcSentinelBackupJson,
  upgradeDefaultSmcRulesIfNeeded,
} from '../../src/lib/smcSentinelConfig.ts';

function makeCandles(count: number, fn: (i: number) => { o: number; h: number; l: number; c: number }): BybitKline[] {
  const baseSec = 1_700_000_000;
  const out: BybitKline[] = [];
  for (let i = 0; i < count; i += 1) {
    const { o, h, l, c } = fn(i);
    const t = baseSec + i * 900;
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
