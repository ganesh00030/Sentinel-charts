import type { BacktestConfig, BacktestSummary } from '../chart/backtester';

export interface BacktestRealismAudit {
  nextCandleEntryEnforced: boolean;
  roundTripFeeBps: number;
  assumedSlippageBps: number;
  estimatedFundingDragUsd: number;
  estimatedSlippageCostUsd: number;
  adjustedNetPnlUsd: number;
  worstLosingStreak: number;
  avgRMultiple: number;
  auditGrade: 'PASS' | 'WARN';
  warnings: string[];
}

export function computeBacktestRealismAudit(
  summary: BacktestSummary,
  config: BacktestConfig,
  options?: { slippageBpsPerSide?: number; fundingBpsPer8h?: number; avgHoldHours?: number }
): BacktestRealismAudit {
  const slippageBpsPerSide = Math.max(0, options?.slippageBpsPerSide ?? 2);
  const fundingBpsPer8h = Math.max(0, options?.fundingBpsPer8h ?? 1);
  const roundTripFeeBps = Math.max(0, config.feeBpsPerSide * 2);

  let curLossStreak = 0;
  let worstLosingStreak = 0;
  let sumR = 0;
  let estimatedFundingDragUsd = 0;
  let estimatedSlippageCostUsd = 0;

  for (const t of summary.trades) {
    sumR += t.rMultiple;
    if (t.netPnlUsd < 0) {
      curLossStreak += 1;
      if (curLossStreak > worstLosingStreak) worstLosingStreak = curLossStreak;
    } else {
      curLossStreak = 0;
    }
    const notional = Math.abs(t.qty * t.entryPrice);
    estimatedSlippageCostUsd += notional * ((slippageBpsPerSide * 2) / 10_000);
    const holdHours =
      options?.avgHoldHours ?? Math.max(0.5, (t.exitTimeSec - t.entryTimeSec) / 3600);
    const fundingIntervals = Math.max(0, holdHours / 8);
    estimatedFundingDragUsd += notional * (fundingBpsPer8h / 10_000) * fundingIntervals;
  }

  const avgRMultiple =
    summary.totalTrades > 0 ? Math.round((sumR / summary.totalTrades) * 100) / 100 : 0;
  const roundedSlip = Math.round(estimatedSlippageCostUsd * 100) / 100;
  const roundedFunding = Math.round(estimatedFundingDragUsd * 100) / 100;
  const adjustedNetPnlUsd =
    Math.round((summary.netPnlUsd - roundedSlip - roundedFunding) * 100) / 100;

  const warnings: string[] = [];
  if (summary.totalTrades < 20) warnings.push('Low sample size (< 20 trades)');
  if (config.feeBpsPerSide < 2) warnings.push('Fee assumption below typical taker rate');
  if (worstLosingStreak >= 6) warnings.push(`Deep losing streak (${worstLosingStreak} in a row)`);
  if (adjustedNetPnlUsd <= 0 && summary.netPnlUsd > 0) {
    warnings.push('Strategy turns negative after slippage + funding drag');
  }

  return {
    nextCandleEntryEnforced: true,
    roundTripFeeBps,
    assumedSlippageBps: slippageBpsPerSide * 2,
    estimatedFundingDragUsd: roundedFunding,
    estimatedSlippageCostUsd: roundedSlip,
    adjustedNetPnlUsd,
    worstLosingStreak,
    avgRMultiple,
    auditGrade: warnings.length === 0 ? 'PASS' : 'WARN',
    warnings,
  };
}
