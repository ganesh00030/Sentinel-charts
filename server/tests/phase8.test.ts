import test from 'node:test';
import assert from 'node:assert/strict';
import {
  intervalToSeconds,
  parseQuickIntervalInput,
  projectFutureCrosshairTime,
} from '../../src/lib/intervalParser';
import {
  cancelPaperOrder,
  closePaperPosition,
  computePaperPositionPnl,
  createDefaultPaperAccount,
  evaluatePaperAccountOnPrice,
  placePaperOrder,
} from '../../src/lib/paperTrading';

test('parseQuickIntervalInput resolves numeric minutes, hour shortcuts, and D/W/M accurately', () => {
  assert.deepEqual(parseQuickIntervalInput('15'), { interval: '15', displayLabel: '15 minutes' });
  assert.deepEqual(parseQuickIntervalInput('60'), { interval: '60', displayLabel: '1 hour' });
  assert.deepEqual(parseQuickIntervalInput('240'), { interval: '240', displayLabel: '4 hours' });
  assert.deepEqual(parseQuickIntervalInput('4h'), { interval: '240', displayLabel: '4 hours' });
  assert.deepEqual(parseQuickIntervalInput('1D'), { interval: 'D', displayLabel: '1 day' });
  assert.deepEqual(parseQuickIntervalInput('1w'), { interval: 'W', displayLabel: '1 week' });
  assert.deepEqual(parseQuickIntervalInput('1M'), { interval: 'M', displayLabel: '1 month' });
  assert.equal(parseQuickIntervalInput('999'), null);
  assert.equal(parseQuickIntervalInput(''), null);
});

test('projectFutureCrosshairTime projects timestamps aligned strictly to active timeframe', () => {
  const baseTime = 1_700_000_000;
  assert.equal(
    projectFutureCrosshairTime(baseTime, 249, 253, '15'),
    baseTime + 4 * intervalToSeconds('15')
  );
  assert.equal(
    projectFutureCrosshairTime(baseTime, 249, 251, '60'),
    baseTime + 2 * intervalToSeconds('60')
  );
  assert.equal(
    projectFutureCrosshairTime(baseTime, 249, 252, 'D'),
    baseTime + 3 * intervalToSeconds('D')
  );
  assert.equal(projectFutureCrosshairTime(baseTime, 249, 249, '15'), null);
  assert.equal(projectFutureCrosshairTime(baseTime, 249, 220, '15'), null);
});

test('Sentinel Paper Trading opens market positions and computes Buy/Sell PnL accurately', () => {
  const start = createDefaultPaperAccount(10_000);
  const afterBuy = placePaperOrder(start, {
    id: 'pos-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 0.5,
    entryPrice: 60_000,
    leverage: 10,
    takeProfit: 63_000,
    stopLoss: 59_000,
    nowMs: 1_000,
  });
  assert.equal(afterBuy.positions.length, 1);
  assert.ok(Math.abs(computePaperPositionPnl(afterBuy.positions[0], 62_000) - 1_000) < 1e-6);

  const closed = closePaperPosition(afterBuy, 'pos-1', 62_000, 'manual', 2_000);
  assert.equal(closed.positions.length, 0);
  assert.ok(Math.abs(closed.balanceUsd - 11_000) < 1e-6);
  assert.ok(Math.abs((closed.history[0]?.pnlUsd ?? 0) - 1_000) < 1e-6);
  assert.equal(closed.history[0]?.reason, 'manual');
});

test('Sentinel Paper Trading fills Limit orders and triggers Take Profit on live Bybit prices', () => {
  let acc = createDefaultPaperAccount(10_000);
  acc = placePaperOrder(acc, {
    id: 'ord-limit-buy',
    symbol: 'ETHUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 2,
    entryPrice: 3_000,
    leverage: 5,
    takeProfit: 3_450,
    stopLoss: 2_850,
    nowMs: 1_000,
  });
  assert.equal(acc.orders.length, 1);
  assert.equal(acc.positions.length, 0);

  const step1 = evaluatePaperAccountOnPrice(acc, 'ETHUSDT', 3_050, 2_000);
  assert.equal(step1.changed, false);

  const step2 = evaluatePaperAccountOnPrice(acc, 'ETHUSDT', 2_995, 3_000);
  assert.equal(step2.changed, true);
  assert.equal(step2.next.orders.length, 0);
  assert.equal(step2.next.positions.length, 1);

  const step3 = evaluatePaperAccountOnPrice(step2.next, 'ETHUSDT', 3_460, 4_000);
  assert.equal(step3.changed, true);
  assert.equal(step3.next.positions.length, 0);
  assert.ok(Math.abs(step3.next.balanceUsd - 10_900) < 1e-6);
  assert.equal(step3.next.history[0]?.reason, 'take_profit');
});

test('Sentinel Paper Trading triggers Stop Loss on Sell positions and cancels pending orders', () => {
  let acc = createDefaultPaperAccount(5_000);
  acc = placePaperOrder(acc, {
    id: 'short-1',
    symbol: 'SOLUSDT',
    side: 'Sell',
    orderType: 'Market',
    qty: 10,
    entryPrice: 150,
    leverage: 10,
    takeProfit: 120,
    stopLoss: 160,
    nowMs: 1_000,
  });
  acc = placePaperOrder(acc, {
    id: 'pending-cancel',
    symbol: 'SOLUSDT',
    side: 'Sell',
    orderType: 'Limit',
    qty: 5,
    entryPrice: 175,
    leverage: 10,
    takeProfit: null,
    stopLoss: null,
    nowMs: 1_500,
  });

  acc = cancelPaperOrder(acc, 'pending-cancel');
  assert.equal(acc.orders.length, 0);

  const stopHit = evaluatePaperAccountOnPrice(acc, 'SOLUSDT', 161, 2_000);
  assert.equal(stopHit.changed, true);
  assert.equal(stopHit.next.positions.length, 0);
  assert.ok(Math.abs(stopHit.next.balanceUsd - 4_900) < 1e-6);
  assert.equal(stopHit.next.history[0]?.reason, 'stop_loss');
});
