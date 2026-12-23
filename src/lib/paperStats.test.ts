import assert from 'node:assert/strict';
import test from 'node:test';
import type { PaperClosedTrade } from '../../shared/types.ts';
import {
  computePaperPerformanceStats,
  formatProfitFactor,
  formatSignedUsd,
} from './paperStats.ts';

function makeTrade(overrides: Partial<PaperClosedTrade> & { id: string; pnlUsd: number; closedAt: number }): PaperClosedTrade {
  return {
    symbol: 'BTCUSDT',
    side: 'Buy',
    qty: 0.1,
    entryPrice: 60000,
    exitPrice: 61000,
    leverage: 10,
    reason: 'take_profit',
    ...overrides,
  };
}

test('returns clean empty baseline stats when no closed trades exist', () => {
  const stats = computePaperPerformanceStats([], 0, 10_000, false);
  assert.equal(stats.totalTrades, 0);
  assert.equal(stats.winCount, 0);
  assert.equal(stats.lossCount, 0);
  assert.equal(stats.grossProfitUsd, 0);
  assert.equal(stats.grossLossUsd, 0);
  assert.equal(stats.overallPnlUsd, 0);
  assert.equal(stats.winRatePct, null);
  assert.equal(stats.profitFactor, null);
  assert.equal(stats.maxDrawdownUsd, 0);
  assert.equal(stats.curve.length, 1);
  assert.equal(formatProfitFactor(null), '—');
  assert.equal(formatSignedUsd(-0), '+$0.00');
});

test('computes overall PnL, win rate, profit factor, total wins/losses, and max drawdown accurately', () => {
  // Stored newest-first like account.history
  const historyNewestFirst: PaperClosedTrade[] = [
    makeTrade({ id: 't4', pnlUsd: 150, closedAt: 4000 }),
    makeTrade({ id: 't3', pnlUsd: -100, closedAt: 3000 }),
    makeTrade({ id: 't2', pnlUsd: -200, closedAt: 2000 }),
    makeTrade({ id: 't1', pnlUsd: 400, closedAt: 1000 }),
  ];

  // Chronological equity starting 10000:
  // t1 (+400) -> 10400 (peak)
  // t2 (-200) -> 10200 (dd 200)
  // t3 (-100) -> 10100 (dd 300 / 10400 = 2.8846%)
  // t4 (+150) -> 10250 (dd 150)
  // live (+50) -> 10300 (dd 100)
  const stats = computePaperPerformanceStats(historyNewestFirst, 50, 10_000, true);
  assert.equal(stats.totalTrades, 4);
  assert.equal(stats.winCount, 2);
  assert.equal(stats.lossCount, 2);
  assert.equal(stats.grossProfitUsd, 550);
  assert.equal(stats.grossLossUsd, 300);
  assert.equal(stats.realizedPnlUsd, 250);
  assert.equal(stats.unrealizedPnlUsd, 50);
  assert.equal(stats.overallPnlUsd, 300);
  assert.equal(stats.winRatePct, 50);
  assert.ok(stats.profitFactor !== null && Math.abs(stats.profitFactor - 550 / 300) < 1e-9);
  assert.equal(stats.maxDrawdownUsd, 300);
  assert.ok(Math.abs(stats.maxDrawdownPct - (300 / 10_400) * 100) < 1e-6);
  assert.equal(stats.curve.length, 6);
  assert.equal(stats.curve[5].isLive, true);
  assert.equal(stats.curve[5].cumulativePnlUsd, 300);
});

test('handles all-wins (Infinity profit factor) and live open drawdown', () => {
  const history = [makeTrade({ id: 't1', pnlUsd: 250, closedAt: 1000 })];
  const stats = computePaperPerformanceStats(history, -400, 10_000, true);
  assert.equal(stats.profitFactor, Number.POSITIVE_INFINITY);
  assert.equal(formatProfitFactor(stats.profitFactor), '∞');
  assert.equal(stats.winRatePct, 100);
  assert.equal(stats.overallPnlUsd, -150);
  // Peak after t1 = 10250, live equity = 9850 -> dd = 400
  assert.equal(stats.maxDrawdownUsd, 400);
  assert.equal(stats.currentDrawdownUsd, 400);
});

test('handles all-losses with 0.00 profit factor and counts breakeven trades', () => {
  const history = [
    makeTrade({ id: 't2', pnlUsd: 0, closedAt: 2000 }),
    makeTrade({ id: 't1', pnlUsd: -80, closedAt: 1000 }),
  ];
  const stats = computePaperPerformanceStats(history, 0, 10_000, false);
  assert.equal(stats.totalTrades, 2);
  assert.equal(stats.winCount, 0);
  assert.equal(stats.lossCount, 1);
  assert.equal(stats.breakevenCount, 1);
  assert.equal(stats.profitFactor, 0);
  assert.equal(formatProfitFactor(stats.profitFactor), '0.00');
  assert.equal(stats.maxDrawdownUsd, 80);
});
