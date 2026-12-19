import type { BybitKline, RsiSource } from '../../shared/types.ts';

export interface TimeValuePoint {
  time: number;
  value: number;
}

export interface BollingerPoint {
  time: number;
  upper: number;
  middle: number;
  lower: number;
}

export interface MacdPoint {
  time: number;
  macd: number;
  signal: number;
  histogram: number;
}

export interface CustomIndicatorOutput {
  name: string;
  color: string;
  lineWidth?: number;
  data: TimeValuePoint[];
}

export function computeHeikinAshi(klines: BybitKline[]): BybitKline[] {
  if (klines.length === 0) return [];
  const result: BybitKline[] = [];

  for (let i = 0; i < klines.length; i += 1) {
    const c = klines[i];
    const haClose = (c.open + c.high + c.low + c.close) / 4;
    const haOpen =
      i === 0 ? (c.open + c.close) / 2 : (result[i - 1].open + result[i - 1].close) / 2;
    const haHigh = Math.max(c.high, haOpen, haClose);
    const haLow = Math.min(c.low, haOpen, haClose);

    result.push({
      ...c,
      open: haOpen,
      high: haHigh,
      low: haLow,
      close: haClose,
    });
  }
  return result;
}

export function computeSMA(klines: BybitKline[], period: number): TimeValuePoint[] {
  if (period <= 0 || klines.length < period) return [];
  const out: TimeValuePoint[] = [];
  let sum = 0;

  for (let i = 0; i < klines.length; i += 1) {
    sum += klines[i].close;
    if (i >= period) {
      sum -= klines[i - period].close;
    }
    if (i >= period - 1) {
      out.push({ time: klines[i].time, value: sum / period });
    }
  }
  return out;
}

export function computeEMA(klines: BybitKline[], period: number): TimeValuePoint[] {
  if (period <= 0 || klines.length < period) return [];
  const k = 2 / (period + 1);
  let seed = 0;
  for (let i = 0; i < period; i += 1) {
    seed += klines[i].close;
  }
  let ema = seed / period;
  const out: TimeValuePoint[] = [{ time: klines[period - 1].time, value: ema }];

  for (let i = period; i < klines.length; i += 1) {
    ema = klines[i].close * k + ema * (1 - k);
    out.push({ time: klines[i].time, value: ema });
  }
  return out;
}

export function getKlineSourcePrice(k: BybitKline, source: RsiSource = 'close'): number {
  switch (source) {
    case 'open':
      return k.open;
    case 'high':
      return k.high;
    case 'low':
      return k.low;
    case 'hl2':
      return (k.high + k.low) / 2;
    case 'hlc3':
      return (k.high + k.low + k.close) / 3;
    case 'ohlc4':
      return (k.open + k.high + k.low + k.close) / 4;
    case 'close':
    default:
      return k.close;
  }
}

export function computeRSI(
  klines: BybitKline[],
  period = 14,
  source: RsiSource = 'close'
): TimeValuePoint[] {
  const len = Math.max(2, Math.round(period));
  if (klines.length <= len) return [];
  let avgGain = 0;
  let avgLoss = 0;

  for (let i = 1; i <= len; i += 1) {
    const diff = getKlineSourcePrice(klines[i], source) - getKlineSourcePrice(klines[i - 1], source);
    if (diff >= 0) avgGain += diff;
    else avgLoss += -diff;
  }
  avgGain /= len;
  avgLoss /= len;

  const toRsi = (g: number, l: number) => {
    if (l === 0) return g === 0 ? 50 : 100;
    const rs = g / l;
    return 100 - 100 / (1 + rs);
  };

  const out: TimeValuePoint[] = [{ time: klines[len].time, value: toRsi(avgGain, avgLoss) }];

  for (let i = len + 1; i < klines.length; i += 1) {
    const diff = getKlineSourcePrice(klines[i], source) - getKlineSourcePrice(klines[i - 1], source);
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (len - 1) + gain) / len;
    avgLoss = (avgLoss * (len - 1) + loss) / len;
    out.push({ time: klines[i].time, value: toRsi(avgGain, avgLoss) });
  }

  return out;
}

export interface RsiDivergence {
  id: string;
  kind: 'regular_bull' | 'regular_bear';
  direction: 'bull' | 'bear';
  startTime: number;
  endTime: number;
  startRsi: number;
  endRsi: number;
  startPrice: number;
  endPrice: number;
}

export interface Rsi1CrossSignal {
  time: number;
  value: number;
  direction: 'up' | 'down';
  level: number;
}

/**
 * Detects strictly Regular RSI Divergences using TradingView's official RSI Divergence rules:
 * - Pivots (`ta.pivothigh` / `ta.pivotlow`) are detected on RSI 1 (`lbL = lbR = lookback`, default 5)
 * - Only consecutive RSI pivots are compared (`pivots[i - 1]` vs `pivots[i]`, matching `ta.valuewhen(..., 1)`)
 * - Bar separation between consecutive RSI pivots must be within `[rangeLower, 60]` (`rangeLower = max(2, lb)`)
 * - Regular Bullish: Price Lower Low (`currLow < prevLow`) & RSI Higher Low (`currRsi > prevRsi + sensitivity`)
 * - Regular Bearish: Price Higher High (`currHigh > prevHigh`) & RSI Lower High (`currRsi < prevRsi - sensitivity`)
 */
export function computeRsiDivergences(
  klines: BybitKline[],
  rsiPoints: TimeValuePoint[],
  lookback = 5,
  sensitivity = 0
): RsiDivergence[] {
  const n = klines.length;
  if (n < 12 || rsiPoints.length < 10) return [];

  const lb = Math.max(2, Math.min(20, Math.round(lookback)));
  const minDelta = Number.isFinite(sensitivity) ? Math.max(0, sensitivity) : 0;

  const klineIdxByTime = new Map<number, number>();
  for (let i = 0; i < n; i += 1) {
    klineIdxByTime.set(klines[i].time, i);
  }

  const aligned: Array<{
    barIdx: number;
    time: number;
    high: number;
    low: number;
    rsi: number;
  }> = [];

  for (let i = 0; i < rsiPoints.length; i += 1) {
    const pt = rsiPoints[i];
    if (!Number.isFinite(pt.value)) continue;
    const barIdx = klineIdxByTime.get(pt.time);
    if (barIdx === undefined) continue;
    const bar = klines[barIdx];
    aligned.push({
      barIdx,
      time: pt.time,
      high: bar.high,
      low: bar.low,
      rsi: pt.value,
    });
  }

  const m = aligned.length;
  if (m < lb * 2 + 3) return [];

  const highPivots: Array<{
    barIdx: number;
    time: number;
    price: number;
    rsi: number;
  }> = [];
  const lowPivots: Array<{
    barIdx: number;
    time: number;
    price: number;
    rsi: number;
  }> = [];

  for (let i = lb; i < m - lb; i += 1) {
    const curRsi = aligned[i].rsi;
    let isRsiHigh = true;
    let isRsiLow = true;

    for (let j = i - lb; j <= i + lb; j += 1) {
      if (j === i) continue;
      const cmp = aligned[j].rsi;
      if (j < i) {
        if (cmp >= curRsi) isRsiHigh = false;
        if (cmp <= curRsi) isRsiLow = false;
      } else {
        if (cmp > curRsi) isRsiHigh = false;
        if (cmp < curRsi) isRsiLow = false;
      }
      if (!isRsiHigh && !isRsiLow) break;
    }

    if (isRsiHigh) {
      highPivots.push({
        barIdx: aligned[i].barIdx,
        time: aligned[i].time,
        price: aligned[i].high,
        rsi: curRsi,
      });
    }
    if (isRsiLow) {
      lowPivots.push({
        barIdx: aligned[i].barIdx,
        time: aligned[i].time,
        price: aligned[i].low,
        rsi: curRsi,
      });
    }
  }

  const rangeLower = Math.max(3, lb + 1);
  const rangeUpper = Math.max(61, lb * 12 + 1);
  const divergences: RsiDivergence[] = [];

  // Compare ONLY consecutive RSI pivot highs (TradingView `ta.valuewhen(phFound, ..., 1)`)
  for (let i = 1; i < highPivots.length; i += 1) {
    const prev = highPivots[i - 1];
    const curr = highPivots[i];
    const span = curr.barIdx - prev.barIdx;
    if (span < rangeLower || span > rangeUpper) continue;

    if (curr.price > prev.price && curr.rsi < prev.rsi - minDelta) {
      divergences.push({
        id: `rsi-div-reg-bear-${prev.time}-${curr.time}`,
        kind: 'regular_bear',
        direction: 'bear',
        startTime: prev.time,
        endTime: curr.time,
        startRsi: prev.rsi,
        endRsi: curr.rsi,
        startPrice: prev.price,
        endPrice: curr.price,
      });
    }
  }

  // Compare ONLY consecutive RSI pivot lows (TradingView `ta.valuewhen(plFound, ..., 1)`)
  for (let i = 1; i < lowPivots.length; i += 1) {
    const prev = lowPivots[i - 1];
    const curr = lowPivots[i];
    const span = curr.barIdx - prev.barIdx;
    if (span < rangeLower || span > rangeUpper) continue;

    if (curr.price < prev.price && curr.rsi > prev.rsi + minDelta) {
      divergences.push({
        id: `rsi-div-reg-bull-${prev.time}-${curr.time}`,
        kind: 'regular_bull',
        direction: 'bull',
        startTime: prev.time,
        endTime: curr.time,
        startRsi: prev.rsi,
        endRsi: curr.rsi,
        startPrice: prev.price,
        endPrice: curr.price,
      });
    }
  }

  return divergences.sort((a, b) => a.endTime - b.endTime).slice(-32);
}

/**
 * Emits Up/Down triangle signals on RSI 1 candle close:
 * - Up arrow: RSI 1 crossing upperLevel (60) for the 1st time after coming from <= lowerLevel (40)
 * - Down arrow: RSI 1 crossing lowerLevel (40) for the 1st time after coming from >= upperLevel (60)
 */
export function computeRsi1CrossSignals(
  rsi1Points: TimeValuePoint[],
  upperLevel = 60,
  lowerLevel = 40
): Rsi1CrossSignal[] {
  if (rsi1Points.length < 2) return [];
  const signals: Rsi1CrossSignal[] = [];
  let zone: 'unknown' | 'from_lower' | 'from_upper' =
    rsi1Points[0].value <= lowerLevel
      ? 'from_lower'
      : rsi1Points[0].value >= upperLevel
        ? 'from_upper'
        : 'unknown';

  for (let i = 1; i < rsi1Points.length; i += 1) {
    const prev = rsi1Points[i - 1].value;
    const curr = rsi1Points[i].value;

    if (zone === 'from_lower' && prev < upperLevel && curr >= upperLevel) {
      signals.push({
        time: rsi1Points[i].time,
        value: curr,
        direction: 'up',
        level: upperLevel,
      });
      zone = 'from_upper';
      continue;
    }

    if (zone === 'from_upper' && prev > lowerLevel && curr <= lowerLevel) {
      signals.push({
        time: rsi1Points[i].time,
        value: curr,
        direction: 'down',
        level: lowerLevel,
      });
      zone = 'from_lower';
      continue;
    }

    if (curr <= lowerLevel) zone = 'from_lower';
    else if (curr >= upperLevel) zone = 'from_upper';
  }

  return signals;
}

export function computeSeriesMA(
  points: TimeValuePoint[],
  length = 14,
  maType: 'sma' | 'ema' = 'sma'
): TimeValuePoint[] {
  const len = Math.max(2, Math.round(length));
  if (points.length < len) return [];

  if (maType === 'ema') {
    const k = 2 / (len + 1);
    let seed = 0;
    for (let i = 0; i < len; i += 1) seed += points[i].value;
    let ema = seed / len;
    const out: TimeValuePoint[] = [{ time: points[len - 1].time, value: ema }];
    for (let i = len; i < points.length; i += 1) {
      ema = points[i].value * k + ema * (1 - k);
      out.push({ time: points[i].time, value: ema });
    }
    return out;
  }

  const out: TimeValuePoint[] = [];
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    sum += points[i].value;
    if (i >= len) sum -= points[i - len].value;
    if (i >= len - 1) {
      out.push({ time: points[i].time, value: sum / len });
    }
  }
  return out;
}

export function computeMACD(
  klines: BybitKline[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9
): MacdPoint[] {
  if (klines.length < slowPeriod + signalPeriod) return [];
  const fastMap = new Map(computeEMA(klines, fastPeriod).map((p) => [p.time, p.value]));
  const slow = computeEMA(klines, slowPeriod);

  const macdLine: TimeValuePoint[] = [];
  for (const pt of slow) {
    const fastVal = fastMap.get(pt.time);
    if (fastVal !== undefined) {
      macdLine.push({ time: pt.time, value: fastVal - pt.value });
    }
  }
  if (macdLine.length < signalPeriod) return [];

  const k = 2 / (signalPeriod + 1);
  let seed = 0;
  for (let i = 0; i < signalPeriod; i += 1) seed += macdLine[i].value;
  let signal = seed / signalPeriod;

  const out: MacdPoint[] = [
    {
      time: macdLine[signalPeriod - 1].time,
      macd: macdLine[signalPeriod - 1].value,
      signal,
      histogram: macdLine[signalPeriod - 1].value - signal,
    },
  ];

  for (let i = signalPeriod; i < macdLine.length; i += 1) {
    signal = macdLine[i].value * k + signal * (1 - k);
    out.push({
      time: macdLine[i].time,
      macd: macdLine[i].value,
      signal,
      histogram: macdLine[i].value - signal,
    });
  }
  return out;
}

/**
 * Session-anchored UTC daily VWAP.
 */
export function computeVWAP(klines: BybitKline[]): TimeValuePoint[] {
  const out: TimeValuePoint[] = [];
  let currentDayKey = '';
  let cumPV = 0;
  let cumVol = 0;

  for (const c of klines) {
    const d = new Date(c.time * 1000);
    const dayKey = `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
    if (dayKey !== currentDayKey) {
      currentDayKey = dayKey;
      cumPV = 0;
      cumVol = 0;
    }
    const typical = (c.high + c.low + c.close) / 3;
    const vol = Math.max(0, c.volume);
    cumPV += typical * vol;
    cumVol += vol;
    if (cumVol > 0) {
      out.push({ time: c.time, value: cumPV / cumVol });
    }
  }
  return out;
}

export function computeBollingerBands(
  klines: BybitKline[],
  period = 20,
  stdDevMult = 2
): BollingerPoint[] {
  if (period <= 1 || klines.length < period) return [];
  const out: BollingerPoint[] = [];

  for (let i = period - 1; i < klines.length; i += 1) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j += 1) {
      sum += klines[j].close;
    }
    const mean = sum / period;
    let sqDiffSum = 0;
    for (let j = i - period + 1; j <= i; j += 1) {
      const diff = klines[j].close - mean;
      sqDiffSum += diff * diff;
    }
    const std = Math.sqrt(sqDiffSum / period);
    out.push({
      time: klines[i].time,
      upper: mean + std * stdDevMult,
      middle: mean,
      lower: mean - std * stdDevMult,
    });
  }
  return out;
}

export function computeATR(klines: BybitKline[], period = 14): TimeValuePoint[] {
  if (period <= 0 || klines.length <= period) return [];
  const trs: number[] = [];

  for (let i = 1; i < klines.length; i += 1) {
    const c = klines[i];
    const prevClose = klines[i - 1].close;
    const tr = Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose)
    );
    trs.push(tr);
  }

  let atr = 0;
  for (let i = 0; i < period; i += 1) atr += trs[i];
  atr /= period;

  const out: TimeValuePoint[] = [{ time: klines[period].time, value: atr }];
  for (let i = period; i < trs.length; i += 1) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out.push({ time: klines[i + 1].time, value: atr });
  }
  return out;
}

export const DEFAULT_CUSTOM_SCRIPT_CODE = `// Return { name, color, data: [{ time, value }] }
// Helpers provided: candles, ema(candles, period), sma(candles, period)
const fast = ema(candles, 9);
const slow = ema(candles, 21);
const slowMap = new Map(slow.map((p) => [p.time, p.value]));
const ribbonMid = fast
  .filter((p) => slowMap.has(p.time))
  .map((p) => ({
    time: p.time,
    value: (p.value + slowMap.get(p.time)) / 2,
  }));

return {
  name: 'EMA 9/21 Midline',
  color: '#f472b6',
  data: ribbonMid,
};`;

const MAX_CUSTOM_SCRIPT_LENGTH = 20_000;

const FORBIDDEN_SCRIPT_PATTERNS =
  /\b(window|document|globalThis|global|self|importScripts|fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|cookie|eval|Function|import|require|process|constructor|prototype|__proto__|Reflect|Proxy)\b/;

/**
 * Runs a user-defined pure JS indicator script over a frozen clone of Bybit candles.
 * Blocks browser/network/global/prototype-escape identifiers before execution.
 */
export function evaluateCustomIndicator(
  sourceCode: string,
  klines: BybitKline[]
): { output: CustomIndicatorOutput | null; error: string | null } {
  if (!sourceCode.trim()) {
    return { output: null, error: 'Script source is empty.' };
  }
  if (sourceCode.length > MAX_CUSTOM_SCRIPT_LENGTH) {
    return {
      output: null,
      error: `Script source exceeds the ${MAX_CUSTOM_SCRIPT_LENGTH.toLocaleString()} character limit.`,
    };
  }
  if (FORBIDDEN_SCRIPT_PATTERNS.test(sourceCode)) {
    return {
      output: null,
      error: 'Restricted identifier detected. Scripts must be pure candle math only.',
    };
  }

  try {
    const safeCandles = klines.map((c) => Object.freeze({ ...c }));
    const runner = new Function(
      'candles',
      'ema',
      'sma',
      'rsi',
      'vwap',
      'atr',
      `"use strict";\n${sourceCode}`
    ) as (
      candles: readonly BybitKline[],
      emaFn: typeof computeEMA,
      smaFn: typeof computeSMA,
      rsiFn: typeof computeRSI,
      vwapFn: typeof computeVWAP,
      atrFn: typeof computeATR
    ) => unknown;

    const raw = runner(safeCandles, computeEMA, computeSMA, computeRSI, computeVWAP, computeATR);
    if (!raw || typeof raw !== 'object') {
      return { output: null, error: 'Script must return an object with { name, color, data }.' };
    }

    const obj = raw as Record<string, unknown>;
    const rawData = Array.isArray(obj.data) ? obj.data : [];
    const data: TimeValuePoint[] = [];

    for (const pt of rawData) {
      if (!pt || typeof pt !== 'object') continue;
      const t = Number((pt as Record<string, unknown>).time);
      const v = Number((pt as Record<string, unknown>).value);
      if (Number.isFinite(t) && Number.isFinite(v)) {
        data.push({ time: t, value: v });
      }
    }

    const color =
      typeof obj.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(obj.color)
        ? obj.color
        : '#f472b6';

    return {
      output: {
        name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'Custom Script',
        color,
        data,
      },
      error: null,
    };
  } catch (err) {
    return {
      output: null,
      error: err instanceof Error ? err.message : 'Script runtime error',
    };
  }
}

export interface VolumeProfileBin {
  index: number;
  priceLow: number;
  priceHigh: number;
  midPrice: number;
  buyVolume: number;
  sellVolume: number;
  totalVolume: number;
  intensity: number;
  isPoc: boolean;
  isHvn: boolean;
  inValueArea: boolean;
}

export interface VolumeProfileResult {
  bins: VolumeProfileBin[];
  minPrice: number;
  maxPrice: number;
  step: number;
  maxVolume: number;
  totalVolume: number;
  pocIndex: number;
  pocPrice: number;
  vah: number;
  val: number;
  hvnIndices: number[];
}

/**
 * Computes a Visible-Range Volume Profile (VPVR) with Up/Down volume split,
 * Point of Control (POC), 70% Value Area (VAH/VAL), and High-Volume Nodes (HVN).
 */
export function computeVisibleVolumeProfile(
  klines: BybitKline[],
  visibleRange?: { fromTime: number; toTime: number } | null,
  rowCount = 42,
  valueAreaRatio = 0.7
): VolumeProfileResult | null {
  if (klines.length === 0) return null;

  const slice = visibleRange
    ? klines.filter(
        (c) => c.time >= visibleRange.fromTime && c.time <= visibleRange.toTime
      )
    : klines.slice(-180);

  if (slice.length < 2) return null;

  let minPrice = Infinity;
  let maxPrice = -Infinity;
  for (const c of slice) {
    if (c.low < minPrice) minPrice = c.low;
    if (c.high > maxPrice) maxPrice = c.high;
  }
  if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice) || maxPrice <= minPrice) {
    return null;
  }

  const rows = Math.max(12, Math.min(80, Math.round(rowCount)));
  const step = (maxPrice - minPrice) / rows;
  const buyVols = new Float64Array(rows);
  const sellVols = new Float64Array(rows);
  const totVols = new Float64Array(rows);

  for (const c of slice) {
    const startIdx = Math.max(0, Math.min(rows - 1, Math.floor((c.low - minPrice) / step)));
    const endIdx = Math.max(0, Math.min(rows - 1, Math.floor((c.high - minPrice) / step)));
    const span = Math.max(1, endIdx - startIdx + 1);
    const v = c.volume > 0 ? c.volume : 1;
    const perRow = v / span;
    const isUp = c.close >= c.open;
    for (let idx = startIdx; idx <= endIdx; idx += 1) {
      totVols[idx] += perRow;
      if (isUp) buyVols[idx] += perRow;
      else sellVols[idx] += perRow;
    }
  }

  let maxVolume = 0;
  let totalVolume = 0;
  let pocIndex = 0;
  for (let i = 0; i < rows; i += 1) {
    totalVolume += totVols[i];
    if (totVols[i] > maxVolume) {
      maxVolume = totVols[i];
      pocIndex = i;
    }
  }
  if (maxVolume <= 0 || totalVolume <= 0) return null;

  // Value Area expansion (70% of total visible volume centered on POC)
  const targetVa = totalVolume * Math.max(0.5, Math.min(0.95, valueAreaRatio));
  const inVa = new Uint8Array(rows);
  inVa[pocIndex] = 1;
  let vaAcc = totVols[pocIndex];
  let lo = pocIndex;
  let hi = pocIndex;

  while (vaAcc < targetVa && (lo > 0 || hi < rows - 1)) {
    const belowVol = lo > 0 ? totVols[lo - 1] : -1;
    const aboveVol = hi < rows - 1 ? totVols[hi + 1] : -1;
    if (aboveVol >= belowVol && hi < rows - 1) {
      hi += 1;
      inVa[hi] = 1;
      vaAcc += totVols[hi];
    } else if (lo > 0) {
      lo -= 1;
      inVa[lo] = 1;
      vaAcc += totVols[lo];
    } else {
      break;
    }
  }

  // High-Volume Nodes (HVN): rows >= 65% of peak volume or prominent local volume peaks (>= 50% of peak)
  const hvnIndices: number[] = [];
  const hvnSet = new Set<number>();
  for (let i = 0; i < rows; i += 1) {
    const cur = totVols[i];
    const ratio = cur / maxVolume;
    const prev = i > 0 ? totVols[i - 1] : 0;
    const next = i < rows - 1 ? totVols[i + 1] : 0;
    const isLocalPeak = cur >= prev && cur >= next && ratio >= 0.5;
    if (ratio >= 0.65 || isLocalPeak) {
      hvnSet.add(i);
      hvnIndices.push(i);
    }
  }

  const bins: VolumeProfileBin[] = [];
  for (let i = 0; i < rows; i += 1) {
    const pLow = minPrice + i * step;
    const pHigh = pLow + step;
    bins.push({
      index: i,
      priceLow: pLow,
      priceHigh: pHigh,
      midPrice: pLow + step * 0.5,
      buyVolume: buyVols[i],
      sellVolume: sellVols[i],
      totalVolume: totVols[i],
      intensity: totVols[i] / maxVolume,
      isPoc: i === pocIndex,
      isHvn: hvnSet.has(i),
      inValueArea: inVa[i] === 1,
    });
  }

  return {
    bins,
    minPrice,
    maxPrice,
    step,
    maxVolume,
    totalVolume,
    pocIndex,
    pocPrice: minPrice + (pocIndex + 0.5) * step,
    vah: minPrice + (hi + 1) * step,
    val: minPrice + lo * step,
    hvnIndices,
  };
}

