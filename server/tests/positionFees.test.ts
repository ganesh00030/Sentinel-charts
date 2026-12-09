import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_COMMISSION_RATE_PCT,
  sanitizeCommissionRatePct,
  computePositionCommissionAndBreakeven,
  formatCommissionRatePct,
  formatCommissionUsd,
} from '../../src/lib/positionFees.js';
import {
  createDefaultPaperAccount,
  placePaperOrder,
  updatePaperPositionLevels,
  evaluatePaperAccountOnPrice,
} from '../../src/lib/paperTrading.js';

test('default commission rate is 0.03% and sanitizes bounds cleanly', () => {
  assert.equal(DEFAULT_COMMISSION_RATE_PCT, 0.03);
  assert.equal(sanitizeCommissionRatePct(undefined), 0.03);
  assert.equal(sanitizeCommissionRatePct(''), 0.03);
  assert.equal(sanitizeCommissionRatePct('not-a-number'), 0.03);
  assert.equal(sanitizeCommissionRatePct(0), 0);
  assert.equal(sanitizeCommissionRatePct(-0.5), 0);
  assert.equal(sanitizeCommissionRatePct(5), 2);
  assert.equal(sanitizeCommissionRatePct('0.055'), 0.055);
  assert.equal(sanitizeCommissionRatePct(0.03456), 0.0346);
});

test('computes exact round-trip commission and breakeven for screenshot SHORT position (0.03%)', () => {
  const metrics = computePositionCommissionAndBreakeven({
    side: 'Sell',
    entryPrice: 50517.12,
    qty: 0.098,
    markPrice: 50540.0,
    commissionRatePct: DEFAULT_COMMISSION_RATE_PCT,
  });

  // Entry fee = 50517.12 * 0.098 * 0.0003 = 1.485203328
  // Exit fee  = 50540.00 * 0.098 * 0.0003 = 1.485876
  assert.ok(Math.abs(metrics.entryCommissionUsd - 1.485203328) < 1e-9);
  assert.ok(Math.abs(metrics.exitCommissionUsd - 1.485876) < 1e-9);
  assert.ok(Math.abs(metrics.totalCommissionUsd - 2.971079328) < 1e-9);
  assert.equal(formatCommissionUsd(metrics.totalCommissionUsd), '$2.97');

  // Exact Short BE = E * (1 - r) / (1 + r) = 50517.12 * 0.9997 / 1.0003 ≈ 50486.81881835...
  assert.ok(Math.abs(metrics.breakevenPrice - 50486.8188183545) < 1e-6);
  assert.equal(metrics.breakevenPrice.toFixed(2), '50486.82');

  // Closing at exact BE yields 0 net PnL (Gross PnL == Entry Fee + Exit Fee)
  const atBe = computePositionCommissionAndBreakeven({
    side: 'Sell',
    entryPrice: 50517.12,
    qty: 0.098,
    markPrice: metrics.breakevenPrice,
    commissionRatePct: DEFAULT_COMMISSION_RATE_PCT,
  });
  assert.ok(Math.abs(atBe.netPnlUsd) < 1e-9, `Expected ~0 net PnL at BE, got ${atBe.netPnlUsd}`);
});

test('computes exact round-trip commission and breakeven for LONG position', () => {
  const metrics = computePositionCommissionAndBreakeven({
    side: 'Buy',
    entryPrice: 60000,
    qty: 0.5,
    markPrice: 61000,
    commissionRatePct: 0.03,
  });

  // Entry fee = 60000 * 0.5 * 0.0003 = 9.00
  // Exit fee  = 61000 * 0.5 * 0.0003 = 9.15
  assert.ok(Math.abs(metrics.entryCommissionUsd - 9.0) < 1e-9);
  assert.ok(Math.abs(metrics.exitCommissionUsd - 9.15) < 1e-9);
  assert.ok(Math.abs(metrics.totalCommissionUsd - 18.15) < 1e-9);
  // Long BE = 60000 * 1.0003 / 0.9997 ≈ 60036.01080324...
  assert.ok(metrics.breakevenPrice > 60000);
  assert.ok(Math.abs(metrics.breakevenPrice - (60000 * 1.0003) / 0.9997) < 1e-9);

  // Closing at exact BE yields 0 net PnL
  const atBe = computePositionCommissionAndBreakeven({
    side: 'Buy',
    entryPrice: 60000,
    qty: 0.5,
    markPrice: metrics.breakevenPrice,
    commissionRatePct: 0.03,
  });
  assert.ok(Math.abs(atBe.netPnlUsd) < 1e-9, `Expected ~0 net PnL at BE, got ${atBe.netPnlUsd}`);
});

test('editing commission rate dynamically updates BE and commission across rates', () => {
  const zeroFee = computePositionCommissionAndBreakeven({
    side: 'Buy',
    entryPrice: 2500,
    qty: 2,
    markPrice: 2600,
    commissionRatePct: 0,
  });
  assert.equal(zeroFee.totalCommissionUsd, 0);
  assert.equal(zeroFee.breakevenPrice, 2500);
  assert.equal(formatCommissionRatePct(0), '0%');
  assert.equal(formatCommissionUsd(0), '$0.00');

  const takerFee = computePositionCommissionAndBreakeven({
    side: 'Buy',
    entryPrice: 2500,
    qty: 2,
    markPrice: 2600,
    commissionRatePct: 0.055,
  });
  const defaultFee = computePositionCommissionAndBreakeven({
    side: 'Buy',
    entryPrice: 2500,
    qty: 2,
    markPrice: 2600,
    commissionRatePct: 0.03,
  });

  assert.ok(takerFee.totalCommissionUsd > defaultFee.totalCommissionUsd);
  assert.ok(takerFee.breakevenPrice > defaultFee.breakevenPrice);
  assert.equal(formatCommissionRatePct(0.03), '0.03%');
  assert.equal(formatCommissionRatePct(0.055), '0.055%');
  assert.equal(formatCommissionUsd(0.0042), '$0.0042');
});

test('updatePaperPositionLevels allows setting protective BE stop loss when mark price is in profit', () => {
  // 1. LONG position in profit: entry 100, mark 105, BE ~100.06
  let acct = createDefaultPaperAccount(10_000);
  acct = placePaperOrder(acct, {
    id: 'ord-long-be',
    symbol: 'SOLUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 10,
    entryPrice: 100,
    livePrice: 100,
    leverage: 10,
    takeProfit: null,
    stopLoss: null,
  });
  const longPos = acct.positions[0]!;
  const longMetrics = computePositionCommissionAndBreakeven({
    side: 'Buy',
    entryPrice: longPos.entryPrice,
    qty: longPos.qty,
    markPrice: 105,
    commissionRatePct: 0.03,
  });
  const longBe = Number(longMetrics.breakevenPrice.toFixed(4));
  assert.ok(longBe > longPos.entryPrice);

  // Setting SL = BE when markPrice (105) > BE (~100.06) succeeds
  const withBeSl = updatePaperPositionLevels(acct, longPos.id, { stopLoss: longBe }, 105);
  assert.equal(withBeSl.positions[0]?.stopLoss, longBe);

  // Rejecting SL above current livePrice (e.g. 106 when mark is 105)
  const invalidSl = updatePaperPositionLevels(acct, longPos.id, { stopLoss: 106 }, 105);
  assert.equal(invalidSl.positions[0]?.stopLoss, null);

  // When price retraces down to BE, paper engine triggers SL cleanly at BE
  const retrace = evaluatePaperAccountOnPrice(withBeSl, 'SOLUSDT', longBe);
  assert.equal(retrace.closedPositionIds.length, 1);
  assert.equal(retrace.next.positions.length, 0);
  assert.equal(retrace.next.history[0]?.reason, 'stop_loss');
  assert.equal(retrace.next.history[0]?.exitPrice, longBe);

  // 2. SHORT position in profit: entry 50517.12, mark 50000, BE 50486.82
  let shortAcct = createDefaultPaperAccount(10_000);
  shortAcct = placePaperOrder(shortAcct, {
    id: 'ord-short-be',
    symbol: 'BTCUSDT',
    side: 'Sell',
    orderType: 'Market',
    qty: 0.098,
    entryPrice: 50517.12,
    livePrice: 50517.12,
    leverage: 10,
    takeProfit: null,
    stopLoss: null,
  });
  const shortPos = shortAcct.positions[0]!;
  const shortMetrics = computePositionCommissionAndBreakeven({
    side: 'Sell',
    entryPrice: shortPos.entryPrice,
    qty: shortPos.qty,
    markPrice: 50000,
    commissionRatePct: 0.03,
  });
  const shortBe = Number(shortMetrics.breakevenPrice.toFixed(2));
  assert.ok(shortBe < shortPos.entryPrice);

  const shortWithBe = updatePaperPositionLevels(shortAcct, shortPos.id, { stopLoss: shortBe }, 50000);
  assert.equal(shortWithBe.positions[0]?.stopLoss, shortBe);
});
