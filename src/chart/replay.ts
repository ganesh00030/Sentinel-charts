import type {
  BybitKline,
  ReplayClosedTrade,
  ReplayPosition,
} from '../../shared/types.ts';

export const DEFAULT_REPLAY_BALANCE = 10_000;

export type ReplayStartPreset =
  | 'last_25'
  | 'last_50'
  | 'last_100'
  | 'last_200'
  | 'pct_25'
  | 'pct_50'
  | 'pct_75';

export const REPLAY_START_PRESET_STORAGE_KEY = 'sentinel_replay_start_preset_v1';

export const REPLAY_START_PRESETS: ReadonlyArray<{ id: ReplayStartPreset; label: string }> = [
  { id: 'last_25', label: 'Last 25 bars' },
  { id: 'last_50', label: 'Last 50 bars' },
  { id: 'last_100', label: 'Last 100 bars' },
  { id: 'last_200', label: 'Last 200 bars' },
  { id: 'pct_25', label: '25% history' },
  { id: 'pct_50', label: '50% history' },
  { id: 'pct_75', label: '75% history' },
];

export function isReplayStartPreset(val: unknown): val is ReplayStartPreset {
  return REPLAY_START_PRESETS.some((p) => p.id === val);
}

export function computeReplayStartCount(
  totalCount: number,
  preset: ReplayStartPreset = 'pct_50'
): number {
  const safeTotal = Math.max(0, Math.floor(totalCount));
  if (safeTotal === 0) return 20;
  const minBars = Math.min(20, safeTotal);
  let target: number;
  switch (preset) {
    case 'last_25':
      target = safeTotal - 25;
      break;
    case 'last_50':
      target = safeTotal - 50;
      break;
    case 'last_100':
      target = safeTotal - 100;
      break;
    case 'last_200':
      target = safeTotal - 200;
      break;
    case 'pct_25':
      target = Math.floor(safeTotal * 0.25);
      break;
    case 'pct_75':
      target = Math.floor(safeTotal * 0.75);
      break;
    case 'pct_50':
    default:
      target = Math.floor(safeTotal * 0.5);
      break;
  }
  return Math.max(minBars, Math.min(safeTotal, target));
}

export function openReplayPosition(input: {
  id: string;
  symbol: string;
  side: 'long' | 'short';
  entryPrice: number;
  sizeUsdt: number;
  stopLoss: number | null;
  takeProfit: number | null;
  openedAtTime: number;
}): ReplayPosition {
  const safeSize = Math.max(10, Number.isFinite(input.sizeUsdt) ? input.sizeUsdt : 1000);
  const safeEntry = Math.max(1e-9, input.entryPrice);
  return {
    id: input.id,
    symbol: input.symbol,
    side: input.side,
    entryPrice: safeEntry,
    sizeUsdt: safeSize,
    qty: safeSize / safeEntry,
    stopLoss: input.stopLoss !== null && Number.isFinite(input.stopLoss) && input.stopLoss > 0 ? input.stopLoss : null,
    takeProfit:
      input.takeProfit !== null && Number.isFinite(input.takeProfit) && input.takeProfit > 0
        ? input.takeProfit
        : null,
    openedAtTime: input.openedAtTime,
  };
}

export function computeUnrealizedPnl(
  position: ReplayPosition,
  markPrice: number
): { pnlUsdt: number; pnlPct: number } {
  const diff =
    position.side === 'long'
      ? markPrice - position.entryPrice
      : position.entryPrice - markPrice;
  const pnlUsdt = diff * position.qty;
  const pnlPct = position.sizeUsdt > 0 ? (pnlUsdt / position.sizeUsdt) * 100 : 0;
  return { pnlUsdt, pnlPct };
}

export function closeReplayPosition(
  position: ReplayPosition,
  exitPrice: number,
  closedAtTime: number,
  reason: ReplayClosedTrade['reason'] = 'manual'
): ReplayClosedTrade {
  const { pnlUsdt, pnlPct } = computeUnrealizedPnl(position, exitPrice);
  return {
    id: position.id,
    symbol: position.symbol,
    side: position.side,
    entryPrice: position.entryPrice,
    exitPrice,
    sizeUsdt: position.sizeUsdt,
    pnlUsdt,
    pnlPct,
    reason,
    openedAtTime: position.openedAtTime,
    closedAtTime,
  };
}

/**
 * Evaluates all open positions against a newly revealed historical candle.
 * Automatically executes Stop Loss or Take Profit if touched by the candle's high/low range.
 * Conservative priority: if both SL and TP lie within the same bar, Stop Loss executes first.
 */
export function stepReplayCandle(
  positions: ReplayPosition[],
  candle: BybitKline,
  symbol: string
): {
  remainingPositions: ReplayPosition[];
  closedTrades: ReplayClosedTrade[];
} {
  const remainingPositions: ReplayPosition[] = [];
  const closedTrades: ReplayClosedTrade[] = [];

  for (const pos of positions) {
    if (pos.symbol !== symbol) {
      remainingPositions.push(pos);
      continue;
    }

    if (pos.side === 'long') {
      const hitSl = pos.stopLoss !== null && candle.low <= pos.stopLoss;
      const hitTp = pos.takeProfit !== null && candle.high >= pos.takeProfit;
      if (hitSl && pos.stopLoss !== null) {
        closedTrades.push(closeReplayPosition(pos, pos.stopLoss, candle.time, 'stop_loss'));
        continue;
      }
      if (hitTp && pos.takeProfit !== null) {
        closedTrades.push(closeReplayPosition(pos, pos.takeProfit, candle.time, 'take_profit'));
        continue;
      }
    } else {
      const hitSl = pos.stopLoss !== null && candle.high >= pos.stopLoss;
      const hitTp = pos.takeProfit !== null && candle.low <= pos.takeProfit;
      if (hitSl && pos.stopLoss !== null) {
        closedTrades.push(closeReplayPosition(pos, pos.stopLoss, candle.time, 'stop_loss'));
        continue;
      }
      if (hitTp && pos.takeProfit !== null) {
        closedTrades.push(closeReplayPosition(pos, pos.takeProfit, candle.time, 'take_profit'));
        continue;
      }
    }

    remainingPositions.push(pos);
  }

  return { remainingPositions, closedTrades };
}

export function computeReplayStats(
  positions: ReplayPosition[],
  closedTrades: ReplayClosedTrade[],
  currentPricesBySymbol: Record<string, number>,
  startingBalance = DEFAULT_REPLAY_BALANCE
): {
  realizedPnl: number;
  unrealizedPnl: number;
  equity: number;
  winRatePct: number;
  totalTrades: number;
} {
  const realizedPnl = closedTrades.reduce((sum, t) => sum + t.pnlUsdt, 0);
  const unrealizedPnl = positions.reduce((sum, p) => {
    const price = currentPricesBySymbol[p.symbol] ?? p.entryPrice;
    return sum + computeUnrealizedPnl(p, price).pnlUsdt;
  }, 0);
  const wins = closedTrades.filter((t) => t.pnlUsdt > 0).length;
  const winRatePct = closedTrades.length > 0 ? (wins / closedTrades.length) * 100 : 0;

  return {
    realizedPnl,
    unrealizedPnl,
    equity: startingBalance + realizedPnl + unrealizedPnl,
    winRatePct,
    totalTrades: closedTrades.length,
  };
}
