import type {
  BybitClosedPnlRecord,
  BybitPosition,
  BybitTradeDashboard,
} from '../../shared/types';

export interface LiveBybitPositionPnl {
  symbol: string;
  side: 'Buy' | 'Sell';
  size: number;
  avgPrice: number;
  markPrice: number;
  leverage: number;
  pnlUsd: number;
  roiPct: number;
}

export interface ClosedPnlCurvePoint {
  id: string;
  ts: number;
  symbol: string;
  side: 'Buy' | 'Sell';
  tradePnlUsd: number;
  cumulativePnlUsd: number;
}

export interface BybitClosedPnlStats {
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsd: number;
  bestTradeUsd: number;
  worstTradeUsd: number;
  curve: ClosedPnlCurvePoint[];
}

/**
 * Computes real-time linear USDT perpetual unrealized P&L and ROI% for a Bybit position
 * using the freshest live market price when available, falling back to Bybit's reported UPL.
 */
export function computeLiveBybitPositionPnl(
  pos: BybitPosition,
  liveMarkPrice?: number
): LiveBybitPositionPnl {
  const side: 'Buy' | 'Sell' = pos.side === 'Sell' ? 'Sell' : 'Buy';
  const mark =
    typeof liveMarkPrice === 'number' && Number.isFinite(liveMarkPrice) && liveMarkPrice > 0
      ? liveMarkPrice
      : pos.markPrice > 0
        ? pos.markPrice
        : pos.avgPrice;

  let pnlUsd = Number.isFinite(pos.unrealisedPnl) ? pos.unrealisedPnl : 0;
  if (
    typeof liveMarkPrice === 'number' &&
    Number.isFinite(liveMarkPrice) &&
    liveMarkPrice > 0 &&
    pos.avgPrice > 0 &&
    pos.size > 0
  ) {
    const delta = side === 'Buy' ? liveMarkPrice - pos.avgPrice : pos.avgPrice - liveMarkPrice;
    pnlUsd = delta * pos.size;
  }

  const notional = pos.avgPrice > 0 && pos.size > 0 ? pos.avgPrice * pos.size : pos.positionValue;
  const lev = Math.max(1, pos.leverage || 1);
  const initialMargin = notional > 0 ? notional / lev : 0;
  const roiPct = initialMargin > 0 ? (pnlUsd / initialMargin) * 100 : 0;

  return {
    symbol: pos.symbol,
    side,
    size: pos.size,
    avgPrice: pos.avgPrice,
    markPrice: mark,
    leverage: lev,
    pnlUsd,
    roiPct,
  };
}

/**
 * Computes real-time total unrealized P&L and per-position metrics for active Bybit positions.
 */
export function computeLiveBybitPortfolioPnl(
  positions: readonly BybitPosition[],
  currentPricesBySymbol: Record<string, number>,
  fallbackTotalUpl = 0
): {
  totalPnlUsd: number;
  totalMarginUsd: number;
  totalRoiPct: number;
  items: LiveBybitPositionPnl[];
} {
  if (!positions || positions.length === 0) {
    return {
      totalPnlUsd: 0,
      totalMarginUsd: 0,
      totalRoiPct: 0,
      items: [],
    };
  }

  let totalPnlUsd = 0;
  let totalMarginUsd = 0;
  const items: LiveBybitPositionPnl[] = [];

  for (const pos of positions) {
    if (pos.side === 'None' || pos.size <= 0) continue;
    const item = computeLiveBybitPositionPnl(pos, currentPricesBySymbol[pos.symbol]);
    items.push(item);
    totalPnlUsd += item.pnlUsd;
    const notional = item.avgPrice * item.size;
    if (notional > 0) {
      totalMarginUsd += notional / Math.max(1, item.leverage);
    }
  }

  if (items.length === 0 && Number.isFinite(fallbackTotalUpl)) {
    totalPnlUsd = fallbackTotalUpl;
  }

  const totalRoiPct = totalMarginUsd > 0 ? (totalPnlUsd / totalMarginUsd) * 100 : 0;

  return {
    totalPnlUsd,
    totalMarginUsd,
    totalRoiPct,
    items,
  };
}

export interface LiveBybitWalletSummary {
  walletBalance: number;
  availableBalance: number;
  liveOpenPnl: number;
  liveEquity: number;
  portfolio: {
    totalPnlUsd: number;
    totalMarginUsd: number;
    totalRoiPct: number;
    items: LiveBybitPositionPnl[];
  };
}

/**
 * Computes real-time Bybit wallet summary (live Open P&L and tick-adjusted Equity)
 * using live ticker prices across ALL open positions regardless of the active chart symbol.
 */
export function computeLiveBybitWalletSummary(
  dashboard: BybitTradeDashboard | null | undefined,
  currentPricesBySymbol: Record<string, number>
): LiveBybitWalletSummary {
  if (!dashboard) {
    return {
      walletBalance: 0,
      availableBalance: 0,
      liveOpenPnl: 0,
      liveEquity: 0,
      portfolio: {
        totalPnlUsd: 0,
        totalMarginUsd: 0,
        totalRoiPct: 0,
        items: [],
      },
    };
  }

  const activePositions = dashboard.positions.filter((p) => p.side !== 'None' && p.size > 0);
  const portfolio = computeLiveBybitPortfolioPnl(
    activePositions,
    currentPricesBySymbol,
    dashboard.wallet.totalPerpUPL
  );

  const reportedPositionsUpl = activePositions.reduce(
    (sum, p) => sum + (Number.isFinite(p.unrealisedPnl) ? p.unrealisedPnl : 0),
    0
  );
  const reportedWalletUpl = Number.isFinite(dashboard.wallet.totalPerpUPL)
    ? dashboard.wallet.totalPerpUPL
    : 0;
  const liveOpenPnl = activePositions.length > 0 ? portfolio.totalPnlUsd : reportedWalletUpl;
  const uplDelta = activePositions.length > 0 ? portfolio.totalPnlUsd - reportedPositionsUpl : 0;

  const walletBalance = Number.isFinite(dashboard.wallet.totalWalletBalance)
    ? dashboard.wallet.totalWalletBalance
    : 0;
  const availableBalance = Number.isFinite(dashboard.wallet.totalAvailableBalance)
    ? dashboard.wallet.totalAvailableBalance
    : 0;
  const reportedEquity = Number.isFinite(dashboard.wallet.totalEquity)
    ? dashboard.wallet.totalEquity
    : 0;

  const liveEquity =
    reportedEquity > 0 ? reportedEquity + uplDelta : walletBalance + liveOpenPnl;

  return {
    walletBalance,
    availableBalance,
    liveOpenPnl,
    liveEquity,
    portfolio,
  };
}

/**
 * Computes realized closed-position statistics and chronological cumulative P&L curve.
 */
export function computeBybitClosedPnlStats(
  records: readonly BybitClosedPnlRecord[]
): BybitClosedPnlStats {
  if (!records || records.length === 0) {
    return {
      totalTrades: 0,
      wins: 0,
      losses: 0,
      winRatePct: 0,
      netPnlUsd: 0,
      bestTradeUsd: 0,
      worstTradeUsd: 0,
      curve: [],
    };
  }

  // Sort oldest -> newest for cumulative equity curve
  const chronological = [...records].sort(
    (a, b) => (a.updatedTime || a.createdTime) - (b.updatedTime || b.createdTime)
  );

  let wins = 0;
  let losses = 0;
  let netPnlUsd = 0;
  let bestTradeUsd = -Infinity;
  let worstTradeUsd = Infinity;
  const curve: ClosedPnlCurvePoint[] = [];

  for (const rec of chronological) {
    const pnl = Number.isFinite(rec.closedPnl) ? rec.closedPnl : 0;
    if (pnl > 0) wins += 1;
    else if (pnl < 0) losses += 1;
    netPnlUsd += pnl;
    if (pnl > bestTradeUsd) bestTradeUsd = pnl;
    if (pnl < worstTradeUsd) worstTradeUsd = pnl;
    curve.push({
      id: rec.id,
      ts: rec.updatedTime || rec.createdTime || Date.now(),
      symbol: rec.symbol,
      side: rec.side,
      tradePnlUsd: pnl,
      cumulativePnlUsd: netPnlUsd,
    });
  }

  const totalTrades = chronological.length;
  const winRatePct = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;

  return {
    totalTrades,
    wins,
    losses,
    winRatePct,
    netPnlUsd,
    bestTradeUsd: Number.isFinite(bestTradeUsd) ? bestTradeUsd : 0,
    worstTradeUsd: Number.isFinite(worstTradeUsd) ? worstTradeUsd : 0,
    curve,
  };
}

export function computeClosedRecordRoiPct(rec: BybitClosedPnlRecord): number {
  const notional = rec.avgEntryPrice * rec.qty;
  const margin = notional > 0 ? notional / Math.max(1, rec.leverage || 1) : 0;
  return margin > 0 ? (rec.closedPnl / margin) * 100 : 0;
}
