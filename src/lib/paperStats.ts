import type { PaperClosedTrade } from '../../shared/types.ts';

export interface PaperPnlCurvePoint {
  index: number;
  label: string;
  symbol?: string;
  closedAt: number;
  tradePnlUsd: number;
  cumulativePnlUsd: number;
  equityUsd: number;
  isLive?: boolean;
}

export interface PaperPerformanceStats {
  totalTrades: number;
  winCount: number;
  lossCount: number;
  breakevenCount: number;
  grossProfitUsd: number;
  grossLossUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  overallPnlUsd: number;
  overallRoiPct: number | null;
  winRatePct: number | null;
  profitFactor: number | null;
  maxDrawdownUsd: number;
  maxDrawdownPct: number;
  currentDrawdownUsd: number;
  currentDrawdownPct: number;
  peakEquityUsd: number;
  startingBalanceUsd: number;
  currentEquityUsd: number;
  curve: PaperPnlCurvePoint[];
}

function roundMicro(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const rounded = Math.round(n * 1e6) / 1e6;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function roundCents(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const rounded = Math.round(n * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function formatSignedUsd(value: number): string {
  const safe = roundCents(value);
  const abs = Math.abs(safe).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${safe >= 0 ? '+' : '-'}$${abs}`;
}

export function formatUnsignedUsd(value: number): string {
  const safe = Math.abs(roundCents(value));
  return `$${safe.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatProfitFactor(pf: number | null): string {
  if (pf === null) return '—';
  if (!Number.isFinite(pf)) return '∞';
  return pf.toFixed(2);
}

export function computePaperPerformanceStats(
  history: ReadonlyArray<PaperClosedTrade>,
  unrealizedPnlUsd = 0,
  startingBalanceUsd = 10_000,
  includeLivePoint = false
): PaperPerformanceStats {
  const safeStart =
    Number.isFinite(startingBalanceUsd) && startingBalanceUsd > 0 ? startingBalanceUsd : 10_000;
  const safeUnrealized = Number.isFinite(unrealizedPnlUsd) ? roundMicro(unrealizedPnlUsd) : 0;

  // Sort oldest -> newest while preserving deterministic order for same-ms closes
  // Note: account.history is stored newest-first, so tie-break by higher original index first.
  const ordered = history
    .map((trade, origIdx) => ({ trade, origIdx }))
    .sort((a, b) => {
      const ta = Number.isFinite(a.trade.closedAt) ? a.trade.closedAt : 0;
      const tb = Number.isFinite(b.trade.closedAt) ? b.trade.closedAt : 0;
      if (ta !== tb) return ta - tb;
      return b.origIdx - a.origIdx;
    })
    .map((entry) => entry.trade);

  let winCount = 0;
  let lossCount = 0;
  let breakevenCount = 0;
  let grossProfitUsd = 0;
  let grossLossUsd = 0;
  let cumulativePnlUsd = 0;

  let peakEquityUsd = safeStart;
  let maxDrawdownUsd = 0;
  let maxDrawdownPct = 0;

  const firstTs = ordered.length > 0 ? ordered[0].openedAt ?? ordered[0].closedAt : Date.now();
  const curve: PaperPnlCurvePoint[] = [
    {
      index: 0,
      label: 'Start',
      closedAt: firstTs,
      tradePnlUsd: 0,
      cumulativePnlUsd: 0,
      equityUsd: safeStart,
    },
  ];

  ordered.forEach((trade, i) => {
    const pnl = Number.isFinite(trade.pnlUsd) ? roundMicro(trade.pnlUsd) : 0;
    if (pnl > 0) {
      winCount += 1;
      grossProfitUsd = roundMicro(grossProfitUsd + pnl);
    } else if (pnl < 0) {
      lossCount += 1;
      grossLossUsd = roundMicro(grossLossUsd + Math.abs(pnl));
    } else {
      breakevenCount += 1;
    }

    cumulativePnlUsd = roundMicro(cumulativePnlUsd + pnl);
    const equityUsd = roundMicro(safeStart + cumulativePnlUsd);

    if (equityUsd > peakEquityUsd) {
      peakEquityUsd = equityUsd;
    }
    const ddUsd = Math.max(0, roundMicro(peakEquityUsd - equityUsd));
    const ddPct = peakEquityUsd > 0 ? (ddUsd / peakEquityUsd) * 100 : 0;
    if (ddUsd > maxDrawdownUsd) {
      maxDrawdownUsd = ddUsd;
    }
    if (ddPct > maxDrawdownPct) {
      maxDrawdownPct = ddPct;
    }

    curve.push({
      index: i + 1,
      label: `#${i + 1}`,
      symbol: trade.symbol,
      closedAt: trade.closedAt,
      tradePnlUsd: pnl,
      cumulativePnlUsd,
      equityUsd,
    });
  });

  const realizedPnlUsd = cumulativePnlUsd;
  const overallPnlUsd = roundMicro(realizedPnlUsd + safeUnrealized);
  const currentEquityUsd = roundMicro(safeStart + overallPnlUsd);

  if (includeLivePoint || Math.abs(safeUnrealized) > 0) {
    if (currentEquityUsd > peakEquityUsd) {
      peakEquityUsd = currentEquityUsd;
    }
    const liveDdUsd = Math.max(0, roundMicro(peakEquityUsd - currentEquityUsd));
    const liveDdPct = peakEquityUsd > 0 ? (liveDdUsd / peakEquityUsd) * 100 : 0;
    if (liveDdUsd > maxDrawdownUsd) {
      maxDrawdownUsd = liveDdUsd;
    }
    if (liveDdPct > maxDrawdownPct) {
      maxDrawdownPct = liveDdPct;
    }

    curve.push({
      index: curve.length,
      label: 'Live',
      closedAt: Date.now(),
      tradePnlUsd: safeUnrealized,
      cumulativePnlUsd: overallPnlUsd,
      equityUsd: currentEquityUsd,
      isLive: true,
    });
  }

  const currentDrawdownUsd = Math.max(0, roundMicro(peakEquityUsd - currentEquityUsd));
  const currentDrawdownPct = peakEquityUsd > 0 ? (currentDrawdownUsd / peakEquityUsd) * 100 : 0;

  const totalTrades = ordered.length;
  const winRatePct = totalTrades > 0 ? (winCount / totalTrades) * 100 : null;
  const profitFactor =
    grossLossUsd > 0
      ? grossProfitUsd / grossLossUsd
      : grossProfitUsd > 0
        ? Number.POSITIVE_INFINITY
        : null;
  const overallRoiPct = safeStart > 0 ? (overallPnlUsd / safeStart) * 100 : null;

  return {
    totalTrades,
    winCount,
    lossCount,
    breakevenCount,
    grossProfitUsd: roundCents(grossProfitUsd),
    grossLossUsd: roundCents(grossLossUsd),
    realizedPnlUsd: roundCents(realizedPnlUsd),
    unrealizedPnlUsd: roundCents(safeUnrealized),
    overallPnlUsd: roundCents(overallPnlUsd),
    overallRoiPct,
    winRatePct,
    profitFactor,
    maxDrawdownUsd: roundCents(maxDrawdownUsd),
    maxDrawdownPct,
    currentDrawdownUsd: roundCents(currentDrawdownUsd),
    currentDrawdownPct,
    peakEquityUsd: roundCents(peakEquityUsd),
    startingBalanceUsd: safeStart,
    currentEquityUsd: roundCents(currentEquityUsd),
    curve,
  };
}
