import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_WATCHLIST_COL_WEIGHTS,
  WATCHLIST_COL_BOUNDS,
  buildWatchlistGridTemplate,
  resizeWatchlistColumns,
  sanitizeWatchlistColWeights,
} from '../../src/lib/watchlistColumns.ts';
import {
  applyAlertTriggeredToRules,
  mergeBackendAlertsSnapshot,
  mergeFirebaseAlertsSnapshot,
} from '../../src/lib/alertMerge.ts';
import { buildPriceAlertGuideLines } from '../../src/chart/velaPlugins.ts';
import type { AlertRuleRecord } from '../../shared/types.ts';

function makeRule(overrides: Partial<AlertRuleRecord> = {}): AlertRuleRecord {
  return {
    id: 'rule-1',
    symbol: 'BTCUSDT',
    timeframe: '15',
    conditionType: 'price_above',
    thresholdValue: 100000,
    thresholdUpper: null,
    trendline: null,
    channelsJson: JSON.stringify(['in_app', 'telegram', 'fcm']),
    frequency: 'once',
    note: null,
    active: true,
    triggeredCount: 0,
    lastTriggeredAt: null,
    createdAt: '2026-12-09T00:00:00.000Z',
    ...overrides,
  };
}

test('watchlistColumns: default weights sum to 100 and resize transfers width cleanly between adjacent columns', () => {
  const defaultSum =
    DEFAULT_WATCHLIST_COL_WEIGHTS.symbol +
    DEFAULT_WATCHLIST_COL_WEIGHTS.last +
    DEFAULT_WATCHLIST_COL_WEIGHTS.chg +
    DEFAULT_WATCHLIST_COL_WEIGHTS.chgPct;
  assert.equal(defaultSum, 100);

  // Drag Symbol | Last boundary +25px in a 250px grid => +10 weight from last -> symbol
  const widerSymbol = resizeWatchlistColumns(
    DEFAULT_WATCHLIST_COL_WEIGHTS,
    'symbol',
    'last',
    25,
    250
  );
  assert.equal(widerSymbol.symbol, 43);
  assert.equal(widerSymbol.last, 15);
  assert.equal(widerSymbol.chg, DEFAULT_WATCHLIST_COL_WEIGHTS.chg);
  assert.equal(widerSymbol.chgPct, DEFAULT_WATCHLIST_COL_WEIGHTS.chgPct);

  // Extreme drag clamps strictly at min/max bounds while preserving total weight
  const clampedRight = resizeWatchlistColumns(
    DEFAULT_WATCHLIST_COL_WEIGHTS,
    'symbol',
    'last',
    500,
    250
  );
  assert.equal(clampedRight.last, WATCHLIST_COL_BOUNDS.last.min);
  assert.equal(
    clampedRight.symbol + clampedRight.last,
    DEFAULT_WATCHLIST_COL_WEIGHTS.symbol + DEFAULT_WATCHLIST_COL_WEIGHTS.last
  );

  // Resize Chg | Chg% boundary
  const widerChg = resizeWatchlistColumns(
    DEFAULT_WATCHLIST_COL_WEIGHTS,
    'chg',
    'chgPct',
    12.5,
    250
  );
  assert.equal(widerChg.chg, 27);
  assert.equal(widerChg.chgPct, 15);
  assert.equal(widerChg.symbol, DEFAULT_WATCHLIST_COL_WEIGHTS.symbol);
  assert.equal(widerChg.last, DEFAULT_WATCHLIST_COL_WEIGHTS.last);

  // Grid template matches weights
  assert.equal(
    buildWatchlistGridTemplate(widerChg),
    'minmax(0, 33fr) minmax(0, 25fr) minmax(0, 27fr) minmax(0, 15fr)'
  );
});

test('watchlistColumns: sanitizeWatchlistColWeights recovers from malformed or out-of-range inputs', () => {
  assert.deepEqual(sanitizeWatchlistColWeights(null), DEFAULT_WATCHLIST_COL_WEIGHTS);
  assert.deepEqual(
    sanitizeWatchlistColWeights({ symbol: -5, last: 25, chg: 20, chgPct: 20 }),
    DEFAULT_WATCHLIST_COL_WEIGHTS
  );

  const clamped = sanitizeWatchlistColWeights({ symbol: 95, last: 2, chg: 2, chgPct: 1 });
  const sum = clamped.symbol + clamped.last + clamped.chg + clamped.chgPct;
  assert.ok(Math.abs(sum - 100) < 0.05);
  assert.ok(clamped.symbol <= WATCHLIST_COL_BOUNDS.symbol.max);
  assert.ok(clamped.last >= WATCHLIST_COL_BOUNDS.last.min);
  assert.ok(clamped.chg >= WATCHLIST_COL_BOUNDS.chg.min);
  assert.ok(clamped.chgPct >= WATCHLIST_COL_BOUNDS.chgPct.min);
});

test('alertMerge: once-only alerts disarm immediately on trigger even without disarmed flag and remove chart guide lines', () => {
  const onceRule = makeRule({ id: 'once-1', frequency: 'once', active: true });
  const everyRule = makeRule({
    id: 'every-1',
    frequency: 'every_time',
    thresholdValue: 95000,
    conditionType: 'price_below',
    active: true,
  });

  // Before engagement: both price alert lines appear on the chart
  const linesBefore = buildPriceAlertGuideLines(
    [onceRule, everyRule],
    'BTCUSDT',
    true,
    (p) => p.toFixed(2)
  );
  assert.equal(linesBefore.length, 2);

  // [TEST] trigger must NOT disarm a one-time rule
  const afterTest = applyAlertTriggeredToRules([onceRule, everyRule], {
    alertId: 'once-1',
    triggeredAt: '2026-12-09T01:00:00.000Z',
    message: '[TEST] BTCUSDT (15) · Price Cross Above @ 100000',
  });
  assert.equal(afterTest.next.find((r) => r.id === 'once-1')?.active, true);
  assert.deepEqual(afterTest.disarmedAlertIds, []);

  // Real engagement (even from a polled log without explicit `disarmed: true`) must disarm `once`
  const afterLive = applyAlertTriggeredToRules([onceRule, everyRule], {
    alertId: 'once-1',
    triggeredAt: '2026-12-09T01:05:00.000Z',
    message: 'BTCUSDT Price Cross Above 100000',
  });
  assert.equal(afterLive.next.find((r) => r.id === 'once-1')?.active, false);
  assert.deepEqual(afterLive.disarmedAlertIds, ['once-1']);

  // Once engaged & disarmed, its chart alert line disappears immediately while every_time remains
  const linesAfter = buildPriceAlertGuideLines(
    afterLive.next,
    'BTCUSDT',
    true,
    (p) => p.toFixed(2)
  );
  assert.equal(linesAfter.length, 1);
  assert.equal(linesAfter[0]?.id, 'every-1');

  // Every-time alert remains armed after live engagement
  const afterEvery = applyAlertTriggeredToRules(afterLive.next, {
    alertId: 'every-1',
    triggeredAt: '2026-12-09T01:06:00.000Z',
    message: 'BTCUSDT Price Cross Below 95000',
  });
  assert.equal(afterEvery.next.find((r) => r.id === 'every-1')?.active, true);
  assert.deepEqual(afterEvery.disarmedAlertIds, []);
});

test('alertMerge: stale Firestore active=true snapshots cannot resurrect disarmed one-time alerts and flag repair', () => {
  const disarmedOnce = makeRule({
    id: 'once-1',
    frequency: 'once',
    active: false,
    triggeredCount: 1,
    lastTriggeredAt: '2026-12-09T01:05:00.000Z',
  });
  const staleCloudOnce = makeRule({
    id: 'once-1',
    frequency: 'once',
    active: true,
    triggeredCount: 0,
    lastTriggeredAt: null,
  });

  const mergedFromCloud = mergeFirebaseAlertsSnapshot(
    [disarmedOnce],
    [staleCloudOnce],
    new Set(['once-1']),
    new Set(['once-1'])
  );
  assert.equal(mergedFromCloud.next[0]?.active, false);
  assert.equal(mergedFromCloud.next[0]?.triggeredCount, 1);
  assert.deepEqual(mergedFromCloud.staleActiveCloudIds, ['once-1']);

  // Backend hydration reconciles stale local/Firestore active=true to active=false and flags cloud repair
  const mergedFromBackend = mergeBackendAlertsSnapshot(
    [staleCloudOnce],
    [disarmedOnce],
    true
  );
  assert.equal(mergedFromBackend.next[0]?.active, false);
  assert.deepEqual(mergedFromBackend.disarmedOnceIds, ['once-1']);
  assert.deepEqual(mergedFromBackend.staleActiveCloudIds, ['once-1']);
});
