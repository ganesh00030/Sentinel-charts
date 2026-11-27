import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  closeReplayPosition,
  computeReplayStats,
  computeUnrealizedPnl,
  openReplayPosition,
  stepReplayCandle,
} from './replay.ts';
import type { BybitKline } from '../../shared/types.ts';

function makeBar(time: number, open: number, high: number, low: number, close: number): BybitKline {
  return {
    time,
    startTimeMs: time * 1000,
    open,
    high,
    low,
    close,
    volume: 100,
    turnover: close * 100,
    confirm: true,
  };
}

describe('Bar Replay & Paper Trading Engine', () => {
  it('computes unrealized P&L accurately for Long and Short positions', () => {
    const longPos = openReplayPosition({
      id: 'p1',
      symbol: 'BTCUSDT',
      side: 'long',
      entryPrice: 100_000,
      sizeUsdt: 2_000,
      stopLoss: 98_000,
      takeProfit: 105_000,
      openedAtTime: 1000,
    });

    const longPnl = computeUnrealizedPnl(longPos, 102_500);
    assert.ok(Math.abs(longPnl.pnlUsdt - 50) < 1e-6);
    assert.ok(Math.abs(longPnl.pnlPct - 2.5) < 1e-6);

    const shortPos = openReplayPosition({
      id: 'p2',
      symbol: 'ETHUSDT',
      side: 'short',
      entryPrice: 3_000,
      sizeUsdt: 1_500,
      stopLoss: 3_150,
      takeProfit: 2_700,
      openedAtTime: 1000,
    });

    const shortPnl = computeUnrealizedPnl(shortPos, 2_850);
    assert.ok(Math.abs(shortPnl.pnlUsdt - 75) < 1e-6);
    assert.ok(Math.abs(shortPnl.pnlPct - 5.0) < 1e-6);
  });

  it('auto-executes Take Profit and Stop Loss on stepped historical candles', () => {
    const longTp = openReplayPosition({
      id: 'p-tp',
      symbol: 'BTCUSDT',
      side: 'long',
      entryPrice: 90_000,
      sizeUsdt: 900,
      stopLoss: 88_000,
      takeProfit: 94_500,
      openedAtTime: 1000,
    });

    const shortSl = openReplayPosition({
      id: 'p-sl',
      symbol: 'BTCUSDT',
      side: 'short',
      entryPrice: 90_000,
      sizeUsdt: 900,
      stopLoss: 92_000,
      takeProfit: 86_000,
      openedAtTime: 1000,
    });

    const step = stepReplayCandle([longTp, shortSl], makeBar(1060, 90_500, 95_000, 90_100, 94_200), 'BTCUSDT');
    assert.equal(step.remainingPositions.length, 0);
    assert.equal(step.closedTrades.length, 2);

    const tpTrade = step.closedTrades.find((t) => t.id === 'p-tp');
    const slTrade = step.closedTrades.find((t) => t.id === 'p-sl');
    assert.equal(tpTrade?.reason, 'take_profit');
    assert.ok(Math.abs((tpTrade?.pnlUsdt ?? 0) - 45) < 1e-6);
    assert.equal(slTrade?.reason, 'stop_loss');
    assert.ok(Math.abs((slTrade?.pnlUsdt ?? 0) - -20) < 1e-6);
  });

  it('tracks equity, realized P&L, and win rate after manual closes', () => {
    const p1 = openReplayPosition({
      id: 'p1',
      symbol: 'SOLUSDT',
      side: 'long',
      entryPrice: 150,
      sizeUsdt: 1_500,
      stopLoss: null,
      takeProfit: null,
      openedAtTime: 1000,
    });
    const p2 = openReplayPosition({
      id: 'p2',
      symbol: 'SOLUSDT',
      side: 'short',
      entryPrice: 160,
      sizeUsdt: 1_600,
      stopLoss: null,
      takeProfit: null,
      openedAtTime: 1060,
    });

    const closed1 = closeReplayPosition(p1, 165, 1120, 'manual'); // +150
    const stats = computeReplayStats([p2], [closed1], { SOLUSDT: 155 }, 10_000); // unrealized +50
    assert.ok(Math.abs(stats.realizedPnl - 150) < 1e-6);
    assert.ok(Math.abs(stats.unrealizedPnl - 50) < 1e-6);
    assert.ok(Math.abs(stats.equity - 10_200) < 1e-6);
    assert.equal(stats.winRatePct, 100);
    assert.equal(stats.totalTrades, 1);
  });
});
