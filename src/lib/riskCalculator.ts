import type { TradeSizingMode } from '../../shared/types';

export interface TradeRiskInput {
  side: 'Buy' | 'Sell';
  entryPrice: number;
  takeProfit: number | null;
  stopLoss: number | null;
  sizingMode: TradeSizingMode;
  sizingValue: number;
  accountBalanceUsd: number;
  leverage: number;
  tickSize: number;
  qtyStep?: number;
}

export interface TradeRiskOutput {
  units: number;
  orderValueUsd: number;
  marginUsd: number;
  pctBalance: number;
  riskUsd: number | null;
  riskPctBalance: number | null;
  rewardUsd: number | null;
  rewardPctBalance: number | null;
  riskReward: number | null;
  tpTicks: number | null;
  slTicks: number | null;
  tpPct: number | null;
  slPct: number | null;
  estLiquidationPrice: number | null;
  slValid: boolean;
  tpValid: boolean;
}

function roundToStep(value: number, step: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (!Number.isFinite(step) || step <= 0) return value;
  const decimals = Math.max(0, Math.round(-Math.log10(step)));
  const rounded = Math.floor(value / step + 1e-9) * step;
  const fixed = Number(rounded.toFixed(Math.min(8, decimals)));
  if (fixed > 0) return fixed;
  // Preserve non-zero fractional precision for small risk budgets on high-priced pairs (e.g. BTCUSDT)
  return Number(value.toFixed(Math.min(6, Math.max(4, decimals + 2))));
}

/**
 * Pure TradingView-style Position Size & Risk Calculator for Linear Perpetuals.
 * Supports all 5 sizing modes:
 * - units: direct base asset quantity
 * - usd_margin: margin USD committed (units = (marginUsd * leverage) / entryPrice)
 * - pct_balance: % of account balance as margin
 * - risk_usd: exact USD risk from Entry to SL (units = riskUsd / |entry - sl|)
 * - risk_pct_balance: % of balance risked from Entry to SL
 */
export function calculateTradeRisk(input: TradeRiskInput): TradeRiskOutput {
  const {
    side,
    entryPrice,
    takeProfit,
    stopLoss,
    sizingMode,
    sizingValue,
    accountBalanceUsd,
    leverage,
    tickSize,
    qtyStep = 0.0001,
  } = input;

  const safeEntry = Number.isFinite(entryPrice) && entryPrice > 0 ? entryPrice : 0;
  const safeBalance =
    Number.isFinite(accountBalanceUsd) && accountBalanceUsd > 0 ? accountBalanceUsd : 0;
  const safeLev = Number.isFinite(leverage) && leverage >= 1 ? leverage : 1;
  const safeVal = Number.isFinite(sizingValue) && sizingValue > 0 ? sizingValue : 0;
  const safeTick = Number.isFinite(tickSize) && tickSize > 0 ? tickSize : 0.1;

  const isLong = side === 'Buy';
  const hasSl = stopLoss !== null && Number.isFinite(stopLoss) && stopLoss > 0 && safeEntry > 0;
  const hasTp =
    takeProfit !== null && Number.isFinite(takeProfit) && takeProfit > 0 && safeEntry > 0;

  const slValid = hasSl ? (isLong ? stopLoss! < safeEntry : stopLoss! > safeEntry) : true;
  const tpValid = hasTp ? (isLong ? takeProfit! > safeEntry : takeProfit! < safeEntry) : true;

  const slDist = hasSl ? Math.abs(safeEntry - stopLoss!) : 0;
  const tpDist = hasTp ? Math.abs(takeProfit! - safeEntry) : 0;

  let rawUnits = 0;
  if (safeEntry > 0 && safeVal > 0) {
    if (sizingMode === 'units') {
      rawUnits = safeVal;
    } else if (sizingMode === 'usd_margin') {
      rawUnits = (safeVal * safeLev) / safeEntry;
    } else if (sizingMode === 'pct_balance') {
      const marginTarget = (safeBalance * safeVal) / 100;
      rawUnits = (marginTarget * safeLev) / safeEntry;
    } else if (sizingMode === 'risk_usd') {
      rawUnits = slDist > 0 ? safeVal / slDist : 0;
    } else if (sizingMode === 'risk_pct_balance') {
      const riskBudget = (safeBalance * safeVal) / 100;
      rawUnits = slDist > 0 ? riskBudget / slDist : 0;
    }
  }

  const units = sizingMode === 'units' ? rawUnits : roundToStep(rawUnits, qtyStep);
  const orderValueUsd = units * safeEntry;
  const marginUsd = safeLev > 0 ? orderValueUsd / safeLev : orderValueUsd;
  const pctBalance = safeBalance > 0 ? (marginUsd / safeBalance) * 100 : 0;

  const riskUsd = hasSl ? units * slDist : null;
  const riskPctBalance =
    riskUsd !== null && safeBalance > 0 ? (riskUsd / safeBalance) * 100 : null;

  const rewardUsd = hasTp ? units * tpDist : null;
  const rewardPctBalance =
    rewardUsd !== null && safeBalance > 0 ? (rewardUsd / safeBalance) * 100 : null;

  const riskReward = hasSl && hasTp && slDist > 0 ? tpDist / slDist : null;

  const tpTicks = hasTp ? Math.round(tpDist / safeTick) : null;
  const slTicks = hasSl ? Math.round(slDist / safeTick) : null;
  const tpPct = hasTp && safeEntry > 0 ? (tpDist / safeEntry) * 100 : null;
  const slPct = hasSl && safeEntry > 0 ? (slDist / safeEntry) * 100 : null;

  // Approximate isolated perpetual liquidation price (accounting for ~0.5% maintenance margin)
  const mmr = 0.005;
  const estLiquidationPrice =
    safeEntry > 0 && safeLev > 1
      ? isLong
        ? Math.max(0, safeEntry * (1 - 1 / safeLev + mmr))
        : safeEntry * (1 + 1 / safeLev - mmr)
      : null;

  return {
    units,
    orderValueUsd,
    marginUsd,
    pctBalance,
    riskUsd,
    riskPctBalance,
    rewardUsd,
    rewardPctBalance,
    riskReward,
    tpTicks,
    slTicks,
    tpPct,
    slPct,
    estLiquidationPrice,
    slValid,
    tpValid,
  };
}
