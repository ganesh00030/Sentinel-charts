import type { BybitKline } from '../../shared/types';

export type BacktestStrategyId =
  | 'smc_choch_ob'
  | 'ema_rsi_trend'
  | 'fib_ote_reversal'
  | 'liq_sweep_cisd';

export interface BacktestStrategyMeta {
  id: BacktestStrategyId;
  name: string;
  description: string;
}

export const BACKTEST_STRATEGIES: readonly BacktestStrategyMeta[] = [
  {
    id: 'smc_choch_ob',
    name: 'SMC CHoCH + Order Block',
    description:
      'Detects causal swing CHoCH/BOS structure flips and enters on confirmed closed-candle OB retests.',
  },
  {
    id: 'ema_rsi_trend',
    name: 'EMA 20/50/200 + RSI Trend',
    description:
      'Trades trend pullbacks aligned with 20/50/200 EMA slope using causal Wilder RSI(14) momentum shifts.',
  },
  {
    id: 'fib_ote_reversal',
    name: 'Fib OTE (0.62–0.79) Reversal',
    description:
      'Measures causal swing impulses and enters when closed candles reject the ICT Golden OTE retracement zone.',
  },
  {
    id: 'liq_sweep_cisd',
    name: 'Liquidity Sweep + CISD',
    description:
      'Identifies causal swing stop-hunts closing back inside range with Change in State of Delivery confirmation.',
  },
];

export interface BacktestConfig {
  strategyId: BacktestStrategyId;
  initialEquityUsd: number;
  riskPerTradePct: number;
  leverage: number;
  feeBpsPerSide: number;
  targetRr: number;
  partialTpBeEnabled: boolean;
  trailingAtrMult: number;
}

export const DEFAULT_BACKTEST_CONFIG: BacktestConfig = {
  strategyId: 'smc_choch_ob',
  initialEquityUsd: 10_000,
  riskPerTradePct: 1,
  leverage: 10,
  feeBpsPerSide: 5.5,
  targetRr: 2.5,
  partialTpBeEnabled: true,
  trailingAtrMult: 0,
};

export interface BacktestTradeRecord {
  id: string;
  strategyId: BacktestStrategyId;
  side: 'Buy' | 'Sell';
  entryTimeSec: number;
  exitTimeSec: number;
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  takeProfit: number;
  qty: number;
  netPnlUsd: number;
  rMultiple: number;
  feesUsd: number;
  reason: 'take_profit' | 'stop_loss' | 'breakeven' | 'trailing_stop' | 'end_of_data';
  partialTpHit: boolean;
}

export interface BacktestEquityPoint {
  timeSec: number;
  equityUsd: number;
}

export interface BacktestSummary {
  strategyId: BacktestStrategyId;
  candlesEvaluated: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  initialEquityUsd: number;
  finalEquityUsd: number;
  netPnlUsd: number;
  returnPct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  expectancyUsd: number;
  trades: BacktestTradeRecord[];
  equityCurve: BacktestEquityPoint[];
}

export function computeCausalEma(values: readonly number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;

  let seedSum = 0;
  for (let i = 0; i < period; i += 1) {
    seedSum += values[i];
  }
  let ema = seedSum / period;
  out[period - 1] = ema;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i += 1) {
    ema = (values[i] - ema) * k + ema;
    out[i] = ema;
  }
  return out;
}

export function computeCausalWilderRsi(
  closes: readonly number[],
  period = 14
): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  if (period <= 0 || closes.length <= period) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i += 1) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i += 1) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function computeCausalAtr(
  klines: readonly BybitKline[],
  period = 14
): Array<number | null> {
  const out: Array<number | null> = new Array(klines.length).fill(null);
  if (period <= 0 || klines.length <= period) return out;

  const trs: number[] = new Array(klines.length).fill(0);
  for (let i = 0; i < klines.length; i += 1) {
    const k = klines[i];
    if (i === 0) {
      trs[i] = Math.max(0, k.high - k.low);
    } else {
      const prevClose = klines[i - 1].close;
      trs[i] = Math.max(
        k.high - k.low,
        Math.abs(k.high - prevClose),
        Math.abs(k.low - prevClose)
      );
    }
  }

  let atrSum = 0;
  for (let i = 1; i <= period; i += 1) {
    atrSum += trs[i];
  }
  let atr = atrSum / period;
  out[period] = atr;
  for (let i = period + 1; i < klines.length; i += 1) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out[i] = atr;
  }
  return out;
}

interface SwingPoint {
  index: number;
  price: number;
  confirmedAt: number;
}

const PIVOT_LEFT = 5;
const PIVOT_RIGHT = 2;

function detectCausalSwingAtBar(
  klines: readonly BybitKline[],
  barIndex: number
): { high: SwingPoint | null; low: SwingPoint | null } {
  const p = barIndex - PIVOT_RIGHT;
  if (p < PIVOT_LEFT || barIndex >= klines.length) {
    return { high: null, low: null };
  }
  const cand = klines[p];
  let isHigh = true;
  let isLow = true;
  for (let j = p - PIVOT_LEFT; j <= p + PIVOT_RIGHT; j += 1) {
    if (j === p) continue;
    if (klines[j].high >= cand.high) isHigh = false;
    if (klines[j].low <= cand.low) isLow = false;
    if (!isHigh && !isLow) break;
  }
  return {
    high: isHigh ? { index: p, price: cand.high, confirmedAt: barIndex } : null,
    low: isLow ? { index: p, price: cand.low, confirmedAt: barIndex } : null,
  };
}

interface SignalCandidate {
  side: 'Buy' | 'Sell';
  stopLoss: number;
}

/**
 * Runs a strictly non-repainting closed-candle backtest over `klines`.
 * Signals generated on closed bar `i` execute strictly at bar `i + 1` open.
 * Intrabar SL/TP evaluation applies conservative SL-before-TP ordering.
 */
export function runStrategyBacktest(
  klines: readonly BybitKline[],
  configInput?: Partial<BacktestConfig>
): BacktestSummary {
  const config: BacktestConfig = {
    ...DEFAULT_BACKTEST_CONFIG,
    ...configInput,
  };
  const initialEquity = Math.max(10, Number(config.initialEquityUsd) || 10_000);
  const riskPct = Math.max(0.05, Math.min(25, Number(config.riskPerTradePct) || 1));
  const leverage = Math.max(1, Math.min(100, Number(config.leverage) || 10));
  const feeRate = Math.max(0, (Number(config.feeBpsPerSide) || 0) / 10_000);
  const targetRr = Math.max(0.5, Math.min(20, Number(config.targetRr) || 2.5));
  const trailingAtrMult = Math.max(0, Number(config.trailingAtrMult) || 0);

  if (!Array.isArray(klines) || klines.length < 30) {
    return {
      strategyId: config.strategyId,
      candlesEvaluated: klines?.length ?? 0,
      totalTrades: 0,
      wins: 0,
      losses: 0,
      winRatePct: 0,
      initialEquityUsd: initialEquity,
      finalEquityUsd: initialEquity,
      netPnlUsd: 0,
      returnPct: 0,
      profitFactor: 0,
      maxDrawdownPct: 0,
      expectancyUsd: 0,
      trades: [],
      equityCurve:
        Array.isArray(klines) && klines.length > 0
          ? [{ timeSec: klines[0].time, equityUsd: initialEquity }]
          : [],
    };
  }

  const closes = klines.map((k) => k.close);
  const ema20 = computeCausalEma(closes, 20);
  const ema50 = computeCausalEma(closes, 50);
  const ema200 = computeCausalEma(closes, 200);
  const rsi14 = computeCausalWilderRsi(closes, 14);
  const atr14 = computeCausalAtr(klines, 14);

  let latestSwingHigh: SwingPoint | null = null;
  let latestSwingLow: SwingPoint | null = null;
  let structureBias: 'bull' | 'bear' | null = null;
  let bullOb: { top: number; bottom: number } | null = null;
  let bearOb: { top: number; bottom: number } | null = null;

  interface OpenPosition {
    id: string;
    side: 'Buy' | 'Sell';
    entryTimeSec: number;
    entryPrice: number;
    initialSl: number;
    stopLoss: number;
    takeProfit: number;
    oneRPrice: number;
    initialQty: number;
    remainingQty: number;
    riskDist: number;
    realizedPnlUsd: number;
    feesUsd: number;
    partialTpHit: boolean;
    movedToBe: boolean;
    trailActivated: boolean;
  }

  let equity = initialEquity;
  let peakEquity = initialEquity;
  let maxDrawdownPct = 0;
  let openPos: OpenPosition | null = null;
  let pendingSignal: SignalCandidate | null = null;
  let tradeSeq = 0;

  const trades: BacktestTradeRecord[] = [];
  const equityCurve: BacktestEquityPoint[] = [{ timeSec: klines[0].time, equityUsd: equity }];

  const recordEquity = (timeSec: number) => {
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;
    equityCurve.push({ timeSec, equityUsd: Number(equity.toFixed(2)) });
  };

  for (let i = 0; i < klines.length; i += 1) {
    const bar = klines[i];
    const atrVal = atr14[i];

    // 1. Update causal swing structure strictly as of bar `i` close (never future bars)
    const newSwings = detectCausalSwingAtBar(klines, i);
    if (newSwings.high) latestSwingHigh = newSwings.high;
    if (newSwings.low) latestSwingLow = newSwings.low;

    // 2. Open pending signal from previous closed bar at this bar's OPEN (non-repainting)
    if (!openPos && pendingSignal) {
      const entryPrice = bar.open;
      const slPrice = pendingSignal.stopLoss;
      const validSl =
        pendingSignal.side === 'Buy' ? slPrice < entryPrice : slPrice > entryPrice;
      const riskDist = Math.abs(entryPrice - slPrice);
      const minRisk = Math.max(entryPrice * 0.001, (atrVal ?? entryPrice * 0.005) * 0.35);

      if (validSl && riskDist >= minRisk && equity > 0) {
        const riskUsd = equity * (riskPct / 100);
        const maxNotional = equity * leverage;
        const rawQty = riskUsd / riskDist;
        const maxQty = maxNotional / entryPrice;
        const qty = Math.min(rawQty, maxQty);
        if (qty > 0 && Number.isFinite(qty)) {
          const entryFee = entryPrice * qty * feeRate;
          equity = Math.max(0, equity - entryFee);
          const tpPrice =
            pendingSignal.side === 'Buy'
              ? entryPrice + riskDist * targetRr
              : Math.max(entryPrice * 0.01, entryPrice - riskDist * targetRr);
          const oneRPrice =
            pendingSignal.side === 'Buy'
              ? entryPrice + riskDist
              : Math.max(entryPrice * 0.01, entryPrice - riskDist);

          tradeSeq += 1;
          openPos = {
            id: `bt-${tradeSeq}`,
            side: pendingSignal.side,
            entryTimeSec: bar.time,
            entryPrice,
            initialSl: slPrice,
            stopLoss: slPrice,
            takeProfit: tpPrice,
            oneRPrice,
            initialQty: qty,
            remainingQty: qty,
            riskDist,
            realizedPnlUsd: -entryFee,
            feesUsd: entryFee,
            partialTpHit: false,
            movedToBe: false,
            trailActivated: false,
          };
        }
      }
      pendingSignal = null;
    }

    // 3. Evaluate open position on bar `i` (conservative SL-before-TP intrabar order)
    if (openPos) {
      const pos = openPos;
      const hitSl =
        pos.side === 'Buy' ? bar.low <= pos.stopLoss : bar.high >= pos.stopLoss;
      const hitTp =
        pos.side === 'Buy' ? bar.high >= pos.takeProfit : bar.low <= pos.takeProfit;

      if (hitSl) {
        const exitPrice = pos.stopLoss;
        const gross =
          (pos.side === 'Buy' ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice) *
          pos.remainingQty;
        const exitFee = exitPrice * pos.remainingQty * feeRate;
        const netTotal = pos.realizedPnlUsd + gross - exitFee;
        equity = Math.max(0, equity + gross - exitFee);
        const totalRiskUsd = pos.riskDist * pos.initialQty;
        const reason: BacktestTradeRecord['reason'] = pos.trailActivated
          ? 'trailing_stop'
          : pos.movedToBe
            ? 'breakeven'
            : 'stop_loss';
        trades.push({
          id: pos.id,
          strategyId: config.strategyId,
          side: pos.side,
          entryTimeSec: pos.entryTimeSec,
          exitTimeSec: bar.time,
          entryPrice: pos.entryPrice,
          exitPrice,
          stopLoss: pos.initialSl,
          takeProfit: pos.takeProfit,
          qty: pos.initialQty,
          netPnlUsd: netTotal,
          rMultiple: totalRiskUsd > 0 ? netTotal / totalRiskUsd : 0,
          feesUsd: pos.feesUsd + exitFee,
          reason,
          partialTpHit: pos.partialTpHit,
        });
        openPos = null;
        recordEquity(bar.time);
      } else {
        // Optional 50% partial @ +1R + Breakeven move
        if (config.partialTpBeEnabled && !pos.partialTpHit) {
          const hitOneR =
            pos.side === 'Buy' ? bar.high >= pos.oneRPrice : bar.low <= pos.oneRPrice;
          if (hitOneR) {
            const closeQty = pos.remainingQty * 0.5;
            const gross =
              (pos.side === 'Buy'
                ? pos.oneRPrice - pos.entryPrice
                : pos.entryPrice - pos.oneRPrice) * closeQty;
            const exitFee = pos.oneRPrice * closeQty * feeRate;
            equity = Math.max(0, equity + gross - exitFee);
            pos.remainingQty -= closeQty;
            pos.realizedPnlUsd += gross - exitFee;
            pos.feesUsd += exitFee;
            pos.partialTpHit = true;

            const feeBuffer = pos.entryPrice * feeRate * 2.1;
            const bePrice =
              pos.side === 'Buy' ? pos.entryPrice + feeBuffer : pos.entryPrice - feeBuffer;
            if (
              (pos.side === 'Buy' && bePrice > pos.stopLoss) ||
              (pos.side === 'Sell' && bePrice < pos.stopLoss)
            ) {
              pos.stopLoss = bePrice;
              pos.movedToBe = true;
            }
          }
        }

        if (hitTp) {
          const exitPrice = pos.takeProfit;
          const gross =
            (pos.side === 'Buy' ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice) *
            pos.remainingQty;
          const exitFee = exitPrice * pos.remainingQty * feeRate;
          const netTotal = pos.realizedPnlUsd + gross - exitFee;
          equity = Math.max(0, equity + gross - exitFee);
          const totalRiskUsd = pos.riskDist * pos.initialQty;
          trades.push({
            id: pos.id,
            strategyId: config.strategyId,
            side: pos.side,
            entryTimeSec: pos.entryTimeSec,
            exitTimeSec: bar.time,
            entryPrice: pos.entryPrice,
            exitPrice,
            stopLoss: pos.initialSl,
            takeProfit: pos.takeProfit,
            qty: pos.initialQty,
            netPnlUsd: netTotal,
            rMultiple: totalRiskUsd > 0 ? netTotal / totalRiskUsd : 0,
            feesUsd: pos.feesUsd + exitFee,
            reason: 'take_profit',
            partialTpHit: pos.partialTpHit,
          });
          openPos = null;
          recordEquity(bar.time);
        } else if (trailingAtrMult > 0 && atrVal && atrVal > 0) {
          // Monotonic trailing SL ratchet evaluated strictly at closed bar end
          const trailDist = atrVal * trailingAtrMult;
          const candidateSl =
            pos.side === 'Buy' ? bar.high - trailDist : bar.low + trailDist;
          if (
            (pos.side === 'Buy' && candidateSl > pos.stopLoss && candidateSl > pos.entryPrice) ||
            (pos.side === 'Sell' && candidateSl < pos.stopLoss && candidateSl < pos.entryPrice)
          ) {
            pos.stopLoss = candidateSl;
            pos.trailActivated = true;
          }
        }
      }
    }

    // 4. Evaluate closed-candle strategy signal at bar `i` (to execute at `i + 1` open)
    if (!openPos && i >= 22 && i < klines.length - 1 && atrVal && atrVal > 0) {
      const prev = klines[i - 1];
      if (config.strategyId === 'smc_choch_ob') {
        if (latestSwingHigh && bar.close > latestSwingHigh.price && structureBias !== 'bull') {
          structureBias = 'bull';
          for (let k = i - 1; k >= Math.max(0, i - 6); k -= 1) {
            if (klines[k].close < klines[k].open) {
              bullOb = { top: klines[k].high, bottom: klines[k].low };
              break;
            }
          }
        } else if (latestSwingLow && bar.close < latestSwingLow.price && structureBias !== 'bear') {
          structureBias = 'bear';
          for (let k = i - 1; k >= Math.max(0, i - 6); k -= 1) {
            if (klines[k].close > klines[k].open) {
              bearOb = { top: klines[k].high, bottom: klines[k].low };
              break;
            }
          }
        }

        if (
          structureBias === 'bull' &&
          bullOb &&
          bar.low <= bullOb.top &&
          bar.close > bullOb.bottom &&
          bar.close > bar.open
        ) {
          pendingSignal = {
            side: 'Buy',
            stopLoss: Math.min(bullOb.bottom, bar.low) - atrVal * 0.25,
          };
          bullOb = null;
        } else if (
          structureBias === 'bear' &&
          bearOb &&
          bar.high >= bearOb.bottom &&
          bar.close < bearOb.top &&
          bar.close < bar.open
        ) {
          pendingSignal = {
            side: 'Sell',
            stopLoss: Math.max(bearOb.top, bar.high) + atrVal * 0.25,
          };
          bearOb = null;
        }
      } else if (config.strategyId === 'ema_rsi_trend') {
        const e20 = ema20[i];
        const e50 = ema50[i];
        const e200 = ema200[i] ?? e50;
        const rsi = rsi14[i];
        const prevRsi = rsi14[i - 1];
        if (e20 !== null && e50 !== null && e200 !== null && rsi !== null && prevRsi !== null) {
          const bullTrend = e20 > e50 && bar.close > e200;
          const bearTrend = e20 < e50 && bar.close < e200;
          if (bullTrend && prevRsi < 48 && rsi >= 48 && bar.close > bar.open) {
            pendingSignal = {
              side: 'Buy',
              stopLoss: Math.min(bar.low, prev.low) - atrVal * 0.4,
            };
          } else if (bearTrend && prevRsi > 52 && rsi <= 52 && bar.close < bar.open) {
            pendingSignal = {
              side: 'Sell',
              stopLoss: Math.max(bar.high, prev.high) + atrVal * 0.4,
            };
          }
        }
      } else if (config.strategyId === 'fib_ote_reversal') {
        if (latestSwingHigh && latestSwingLow && latestSwingHigh.price > latestSwingLow.price) {
          const range = latestSwingHigh.price - latestSwingLow.price;
          if (range > atrVal * 1.2) {
            if (latestSwingHigh.index > latestSwingLow.index) {
              // Bullish impulse low -> high, pullback into 0.62–0.79 OTE
              const oteTop = latestSwingHigh.price - range * 0.62;
              const oteBottom = latestSwingHigh.price - range * 0.79;
              if (bar.low <= oteTop && bar.low >= oteBottom && bar.close > bar.open) {
                pendingSignal = {
                  side: 'Buy',
                  stopLoss: Math.min(oteBottom, bar.low) - atrVal * 0.3,
                };
              }
            } else {
              // Bearish impulse high -> low, bounce into 0.62–0.79 OTE
              const oteBottom = latestSwingLow.price + range * 0.62;
              const oteTop = latestSwingLow.price + range * 0.79;
              if (bar.high >= oteBottom && bar.high <= oteTop && bar.close < bar.open) {
                pendingSignal = {
                  side: 'Sell',
                  stopLoss: Math.max(oteTop, bar.high) + atrVal * 0.3,
                };
              }
            }
          }
        }
      } else if (config.strategyId === 'liq_sweep_cisd') {
        if (
          latestSwingLow &&
          bar.low < latestSwingLow.price &&
          bar.close > latestSwingLow.price &&
          bar.close > prev.open
        ) {
          pendingSignal = {
            side: 'Buy',
            stopLoss: bar.low - atrVal * 0.25,
          };
        } else if (
          latestSwingHigh &&
          bar.high > latestSwingHigh.price &&
          bar.close < latestSwingHigh.price &&
          bar.close < prev.open
        ) {
          pendingSignal = {
            side: 'Sell',
            stopLoss: bar.high + atrVal * 0.25,
          };
        }
      }
    }
  }

  // Close remaining open position at final closed candle close
  if (openPos) {
    const lastBar = klines[klines.length - 1];
    const exitPrice = lastBar.close;
    const gross =
      (openPos.side === 'Buy'
        ? exitPrice - openPos.entryPrice
        : openPos.entryPrice - exitPrice) * openPos.remainingQty;
    const exitFee = exitPrice * openPos.remainingQty * feeRate;
    const netTotal = openPos.realizedPnlUsd + gross - exitFee;
    equity = Math.max(0, equity + gross - exitFee);
    const totalRiskUsd = openPos.riskDist * openPos.initialQty;
    trades.push({
      id: openPos.id,
      strategyId: config.strategyId,
      side: openPos.side,
      entryTimeSec: openPos.entryTimeSec,
      exitTimeSec: lastBar.time,
      entryPrice: openPos.entryPrice,
      exitPrice,
      stopLoss: openPos.initialSl,
      takeProfit: openPos.takeProfit,
      qty: openPos.initialQty,
      netPnlUsd: netTotal,
      rMultiple: totalRiskUsd > 0 ? netTotal / totalRiskUsd : 0,
      feesUsd: openPos.feesUsd + exitFee,
      reason: 'end_of_data',
      partialTpHit: openPos.partialTpHit,
    });
    recordEquity(lastBar.time);
  } else {
    recordEquity(klines[klines.length - 1].time);
  }

  const wins = trades.filter((t) => t.netPnlUsd > 0).length;
  const losses = trades.length - wins;
  const winRatePct = trades.length > 0 ? (wins / trades.length) * 100 : 0;
  const grossWins = trades.filter((t) => t.netPnlUsd > 0).reduce((s, t) => s + t.netPnlUsd, 0);
  const grossLosses = Math.abs(
    trades.filter((t) => t.netPnlUsd < 0).reduce((s, t) => s + t.netPnlUsd, 0)
  );
  const profitFactor =
    grossLosses > 0 ? grossWins / grossLosses : grossWins > 0 ? 99.9 : 0;
  const netPnlUsd = equity - initialEquity;
  const returnPct = initialEquity > 0 ? (netPnlUsd / initialEquity) * 100 : 0;
  const expectancyUsd = trades.length > 0 ? netPnlUsd / trades.length : 0;

  return {
    strategyId: config.strategyId,
    candlesEvaluated: klines.length,
    totalTrades: trades.length,
    wins,
    losses,
    winRatePct,
    initialEquityUsd: initialEquity,
    finalEquityUsd: equity,
    netPnlUsd,
    returnPct,
    profitFactor,
    maxDrawdownPct,
    expectancyUsd,
    trades,
    equityCurve,
  };
}
