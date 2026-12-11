import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXECUTION_MARKER_FLASH_DURATION_MS,
  FILL_RECENCY_WINDOW_MS,
  ORDER_FILL_FLASH_DURATION_MS,
  computeMarkerFillFlashFrame,
  computeOrderFillFlashFrame,
  detectFilledOrderAndMarkerEvents,
  evaluateUnderdampedSpring,
  pruneExpiredFillFlashes,
  type MarkerFillFlashEntry,
  type OrderFillFlashEntry,
} from '../../src/chart/fillFlash.ts';
import type { PaperOrder, PaperPosition, TradeExecutionMarker } from '../../shared/types.ts';

test('evaluateUnderdampedSpring starts at 0, overshoots cleanly past 1.0, and settles at 1.0', () => {
  assert.equal(evaluateUnderdampedSpring(0), 0);
  let maxVal = 0;
  for (let ms = 10; ms <= 400; ms += 10) {
    maxVal = Math.max(maxVal, evaluateUnderdampedSpring(ms / 1000));
  }
  assert.ok(maxVal > 1.1 && maxVal < 1.4, `Expected subtle spring overshoot, got ${maxVal}`);
  const settled = evaluateUnderdampedSpring(1.0);
  assert.ok(Math.abs(settled - 1) < 0.015, `Expected settled value near 1.0, got ${settled}`);
});

test('computeMarkerFillFlashFrame produces spring scale bounce and respects reducedMotion', () => {
  const entry: MarkerFillFlashEntry = {
    markerId: 'm1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    action: 'entry',
    startedAtMs: 1000,
    durationMs: EXECUTION_MARKER_FLASH_DURATION_MS,
  };

  let peakScale = 0;
  for (let t = 10; t <= 400; t += 10) {
    const frame = computeMarkerFillFlashFrame(entry, 1000 + t, false);
    assert.equal(frame.active, true);
    peakScale = Math.max(peakScale, frame.arrowScale);
  }
  assert.ok(peakScale > 1.15 && peakScale <= 1.35, `Expected crisp arrow scale pop, got ${peakScale}`);

  const reduced = computeMarkerFillFlashFrame(entry, 1120, true);
  assert.equal(reduced.active, true);
  assert.equal(reduced.arrowScale, 1);
  assert.equal(reduced.arrowOffsetY, 0);
  assert.ok(reduced.haloAlpha > 0);

  const expired = computeMarkerFillFlashFrame(entry, 1000 + EXECUTION_MARKER_FLASH_DURATION_MS + 1);
  assert.equal(expired.active, false);
  assert.equal(expired.arrowScale, 1);
});

test('computeOrderFillFlashFrame drives expanding beam and dissolving badge cleanly', () => {
  const entry: OrderFillFlashEntry = {
    id: 'ord-fill-1',
    symbol: 'ETHUSDT',
    side: 'Sell',
    price: 3200.5,
    qty: 1,
    badgeKind: 'limit',
    anchorTimeSec: 1700000000,
    startedAtMs: 5000,
    durationMs: ORDER_FILL_FLASH_DURATION_MS,
  };

  const early = computeOrderFillFlashFrame(entry, 5120, false);
  assert.equal(early.active, true);
  assert.ok(early.lineAlpha > 0.4);
  assert.ok(early.bandAlpha > 0.05);
  assert.ok(early.badgeAlpha > 0.7);
  assert.ok(early.sweepProgress > 0.15);

  const late = computeOrderFillFlashFrame(entry, 5000 + ORDER_FILL_FLASH_DURATION_MS - 40, false);
  assert.equal(late.active, true);
  assert.ok(late.lineAlpha < early.lineAlpha);
  assert.ok(late.badgeAlpha < early.badgeAlpha);

  const done = computeOrderFillFlashFrame(entry, 5000 + ORDER_FILL_FLASH_DURATION_MS + 5, false);
  assert.equal(done.active, false);
  assert.equal(done.lineAlpha, 0);
});

test('detectFilledOrderAndMarkerEvents flashes filled open orders and TP/SL fills, ignores cancellations and old history', () => {
  const nowWallMs = 1_750_000_000_000;
  const nowPerfMs = 25_000;

  const limitOrd: PaperOrder = {
    id: 'ord-limit-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 0.2,
    price: 92_000,
    leverage: 10,
    takeProfit: 95_000,
    stopLoss: 90_500,
    createdAt: nowWallMs - 15_000,
  };
  const cancelledOrd: PaperOrder = {
    id: 'ord-cancel-2',
    symbol: 'BTCUSDT',
    side: 'Sell',
    orderType: 'Limit',
    qty: 0.1,
    price: 98_000,
    leverage: 10,
    takeProfit: null,
    stopLoss: null,
    createdAt: nowWallMs - 20_000,
  };

  const fillMarker: TradeExecutionMarker = {
    id: 'exec-fill-1',
    broker: 'paper',
    symbol: 'BTCUSDT',
    side: 'Buy',
    action: 'entry',
    qty: 0.2,
    price: 92_000,
    execTimeMs: nowWallMs - 500,
    orderType: 'Limit',
  };
  const tpMarker: TradeExecutionMarker = {
    id: 'exec-tp-2',
    broker: 'paper',
    symbol: 'BTCUSDT',
    side: 'Sell',
    action: 'exit',
    qty: 0.1,
    price: 95_000,
    execTimeMs: nowWallMs - 400,
    reason: 'take_profit',
    pnlUsd: 300,
  };
  const staleHistoricalMarker: TradeExecutionMarker = {
    id: 'exec-old-3',
    broker: 'paper',
    symbol: 'BTCUSDT',
    side: 'Buy',
    action: 'entry',
    qty: 0.5,
    price: 88_000,
    execTimeMs: nowWallMs - FILL_RECENCY_WINDOW_MS - 30_000,
  };

  const newPos: PaperPosition = {
    id: 'pos-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    qty: 0.2,
    entryPrice: 92_000,
    leverage: 10,
    takeProfit: 95_000,
    stopLoss: 90_500,
    openedAt: nowWallMs - 500,
  };

  const events = detectFilledOrderAndMarkerEvents({
    symbol: 'BTCUSDT',
    prevOrders: [limitOrd, cancelledOrd],
    currentOrders: [],
    prevPositions: [],
    currentPositions: [newPos],
    prevExecutionIds: new Set(),
    currentExecutions: [fillMarker, tpMarker, staleHistoricalMarker],
    nowWallMs,
    nowPerfMs,
  });

  // Only the 2 fresh live markers should flash (stale historical marker excluded)
  assert.deepEqual(
    events.markerFlashes.map((m) => m.markerId),
    ['exec-fill-1', 'exec-tp-2']
  );

  // Filled limit order + TP fill emit horizontal fill flashes; cancelled Sell Limit does NOT
  assert.equal(events.orderFlashes.length, 2);
  assert.ok(events.orderFlashes.some((f) => f.id === 'ord-fill-ord-limit-1' && f.badgeKind === 'limit'));
  assert.ok(events.orderFlashes.some((f) => f.id === 'exec-line-exec-tp-2' && f.badgeKind === 'tp'));
  assert.ok(!events.orderFlashes.some((f) => f.id.includes('ord-cancel-2')));

  // Pruning removes expired flashes cleanly
  const orderMap = new Map(events.orderFlashes.map((f) => [f.id, f]));
  const markerMap = new Map(events.markerFlashes.map((f) => [f.markerId, f]));
  assert.equal(pruneExpiredFillFlashes(orderMap, markerMap, nowPerfMs + 500), 4);
  assert.equal(pruneExpiredFillFlashes(orderMap, markerMap, nowPerfMs + ORDER_FILL_FLASH_DURATION_MS + 10), 0);
});
