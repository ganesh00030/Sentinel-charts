import {
  DEFAULT_VOLUME_BUBBLES_CONFIG,
  VOLUME_BUBBLE_COLOR_PRESETS,
  normalizeVolumeBubblesConfig,
  resolveVolumeBubbleColors,
  type BybitInterval,
  type BybitKline,
  type VolumeBubbleClassifyMode,
  type VolumeBubbleColorPreset,
  type VolumeBubbleColorSet,
  type VolumeBubbleConsensusMode,
  type VolumeBubbleDetectMethod,
  type VolumeBubbleLabelContent,
  type VolumeBubblesConfig,
} from '../../shared/types.ts';

export {
  DEFAULT_VOLUME_BUBBLES_CONFIG,
  VOLUME_BUBBLE_COLOR_PRESETS,
  normalizeVolumeBubblesConfig,
  resolveVolumeBubbleColors,
  type VolumeBubbleClassifyMode,
  type VolumeBubbleColorPreset,
  type VolumeBubbleColorSet,
  type VolumeBubbleConsensusMode,
  type VolumeBubbleDetectMethod,
  type VolumeBubbleLabelContent,
  type VolumeBubblesConfig,
};

export type VolumeBubbleLevel = 'small' | 'medium' | 'big';
export type VolumeBubbleSide = 'buy' | 'sell' | 'mixed';

export interface VolumeBubblePoint {
  id: string;
  time: number;
  timeMs: number;
  price: number;
  level: VolumeBubbleLevel;
  side: VolumeBubbleSide;
  volume: number;
  deltaAvailable: boolean;
  netDelta: number;
  absDelta: number;
  volRatio: number;
  effectiveMethod: VolumeBubbleDetectMethod;
  color: string;
  transparency: number;
  alpha: number;
  labelLines: string[];
  formattedVolume: string;
  formattedDelta: string;
  volWindows: { short: boolean; mid: boolean; long: boolean };
  deltaWindows: { short: boolean; mid: boolean; long: boolean };
}

export interface VolumeBubblesResult {
  bubbles: VolumeBubblePoint[];
  ltfInterval: BybitInterval | null;
  cumVolume: number;
  noVolumeData: boolean;
  anyDeltaAvailable: boolean;
}

export interface ComputeVolumeBubblesInput {
  chartKlines: readonly BybitKline[];
  ltfKlines: readonly BybitKline[];
  chartInterval: BybitInterval;
  config: VolumeBubblesConfig;
}

const INTERVAL_MINUTES = new Map<BybitInterval, number>([
  ['1', 1],
  ['3', 3],
  ['5', 5],
  ['15', 15],
  ['30', 30],
  ['60', 60],
  ['120', 120],
  ['240', 240],
  ['360', 360],
  ['720', 720],
  ['D', 1440],
  ['W', 10080],
  ['M', 43200],
]);

export function getVolumeBubbleIntervalMinutes(interval: BybitInterval): number {
  return INTERVAL_MINUTES.get(interval) ?? 1;
}

/**
 * Resolves the lower timeframe:
 * - If useCustomTF is true and customTF is strictly lower than chartInterval, use customTF.
 * - Intraday chart (> 1m): '1'
 * - Daily chart ('D'): '5'
 * - Weekly/Monthly ('W', 'M'): '60'
 * - '1' minute chart: null (Bybit has no sub-minute kline endpoint)
 */
export function resolveVolumeBubbleLtfInterval(
  chartInterval: BybitInterval,
  config?: Pick<VolumeBubblesConfig, 'useCustomTF' | 'customTF'>
): BybitInterval | null {
  const chartMin = INTERVAL_MINUTES.get(chartInterval);
  if (!chartMin || chartMin <= 1) return null;

  if (config?.useCustomTF && config.customTF) {
    const customMin = INTERVAL_MINUTES.get(config.customTF);
    if (customMin && customMin < chartMin) {
      return config.customTF;
    }
  }

  if (chartMin < 1440) return '1';
  if (chartMin === 1440) return '5';
  return '60';
}

/**
 * Exact Pine Script `f_formatNum`:
 * - >= 1B -> B (up to 2 decimals)
 * - >= 1M -> M (up to 2 decimals)
 * - >= 1K -> K (up to 2 decimals)
 * - < 1K  -> integer
 */
export function formatVolumeBubbleNum(v: number): string {
  if (!Number.isFinite(v)) return '0';
  const av = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  const trimDec = (n: number, d: number) =>
    n.toFixed(d).replace(/\.?0+$/, '');
  if (av >= 1_000_000_000) return `${sign}${trimDec(av / 1_000_000_000, 2)}B`;
  if (av >= 1_000_000) return `${sign}${trimDec(av / 1_000_000, 2)}M`;
  if (av >= 1_000) return `${sign}${trimDec(av / 1_000, 2)}K`;
  return `${sign}${Math.round(av)}`;
}

export function formatVolumeBubbleRatio(ratio: number, decimals = 1): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return '0x';
  return `${ratio.toFixed(decimals).replace(/\.?0+$/, '')}x`;
}

/**
 * Exact Pine Script `ta.percentile_linear_interpolation(series, len, pct)`
 * over the trailing window Ending at `endIdx` (inclusive).
 * Returns `NaN` during warmup (`endIdx + 1 < length`).
 */
export function percentileLinearInterpolationWindow(
  values: ArrayLike<number>,
  endIdx: number,
  length: number,
  pct: number
): number {
  const n = Math.max(1, Math.round(length));
  if (endIdx < 0 || endIdx + 1 < n) return Number.NaN;
  const start = endIdx - n + 1;
  const slice: number[] = [];
  for (let i = start; i <= endIdx; i += 1) {
    const v = values[i];
    if (Number.isFinite(v)) slice.push(v);
  }
  if (slice.length === 0) return Number.NaN;
  slice.sort((a, b) => a - b);
  const p = Math.max(0, Math.min(100, pct));
  const rank = (p / 100) * (slice.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  const frac = rank - lo;
  return slice[lo] + (slice[hi] - slice[lo]) * frac;
}

function fConsensus(
  pS: boolean,
  pM: boolean,
  pL: boolean,
  mode: VolumeBubbleConsensusMode
): boolean {
  const hits = (pS ? 1 : 0) + (pM ? 1 : 0) + (pL ? 1 : 0);
  if (mode === 'any') return hits >= 1;
  if (mode === 'majority') return hits >= 2;
  return hits >= 3;
}

function fDetect(vHit: boolean, dHit: boolean, method: VolumeBubbleDetectMethod): boolean {
  if (method === 'volume_only') return vHit;
  if (method === 'delta_only') return dHit;
  if (method === 'volume_and_delta') return vHit && dHit;
  return vHit || dHit;
}

export function getVolumeBubbleMethodLabel(method: VolumeBubbleDetectMethod): string {
  if (method === 'volume_only') return 'Volume Only';
  if (method === 'delta_only') return 'Delta Only';
  if (method === 'volume_and_delta') return 'Volume + Delta';
  return 'Volume OR Delta';
}

export function getVolumeBubbleClassifyLabel(mode: VolumeBubbleClassifyMode): string {
  if (mode === 'candle') return 'Candle Direction';
  if (mode === 'delta') return 'Delta Direction';
  return 'Both';
}

/**
 * Aggregates intrabar volume delta per chart bar from sorted lower-timeframe candles,
 * matching TradingView's `taLib.requestVolumeDelta(lowerTimeframe)` polarity rule:
 *   ltf.close > ltf.open  -> +ltf.volume
 *   ltf.close < ltf.open  -> -ltf.volume
 *   ltf.close === ltf.open -> 0
 */
function aggregateBarDeltas(
  sortedChart: readonly BybitKline[],
  sortedLtf: readonly BybitKline[],
  chartIntervalSec: number
): { hasDelta: Uint8Array; netDeltas: Float64Array } {
  const n = sortedChart.length;
  const hasDelta = new Uint8Array(n);
  const netDeltas = new Float64Array(n);
  if (n === 0 || sortedLtf.length === 0) {
    return { hasDelta, netDeltas };
  }

  let ltfIdx = 0;
  const ltfLen = sortedLtf.length;

  for (let i = 0; i < n; i += 1) {
    const barStart = sortedChart[i].time;
    const barEnd = i + 1 < n ? sortedChart[i + 1].time : barStart + chartIntervalSec;

    while (ltfIdx < ltfLen && sortedLtf[ltfIdx].time < barStart) {
      ltfIdx += 1;
    }

    let sum = 0;
    let count = 0;
    let scan = ltfIdx;
    while (scan < ltfLen && sortedLtf[scan].time < barEnd) {
      const k = sortedLtf[scan];
      const vol = Number.isFinite(k.volume) && k.volume > 0 ? k.volume : 0;
      if (k.close > k.open) sum += vol;
      else if (k.close < k.open) sum -= vol;
      count += 1;
      scan += 1;
    }
    ltfIdx = scan;

    if (count > 0) {
      hasDelta[i] = 1;
      netDeltas[i] = sum;
    }
  }

  return { hasDelta, netDeltas };
}

/**
 * Computes Volume Bubbles overlay bubbles directly from chart & LTF candles.
 */
export function computeVolumeBubbles(input: ComputeVolumeBubblesInput): VolumeBubblesResult {
  const config = normalizeVolumeBubblesConfig(input.config);
  const ltfInterval = resolveVolumeBubbleLtfInterval(input.chartInterval, config);

  if (!config.enabled || input.chartKlines.length === 0) {
    return {
      bubbles: [],
      ltfInterval,
      cumVolume: 0,
      noVolumeData: false,
      anyDeltaAvailable: false,
    };
  }

  const sortedChart = [...input.chartKlines].sort((a, b) => a.time - b.time);
  const n = sortedChart.length;

  const volumes = new Float64Array(n);
  let cumVolume = 0;
  for (let i = 0; i < n; i += 1) {
    const v = Number.isFinite(sortedChart[i].volume) && sortedChart[i].volume > 0 ? sortedChart[i].volume : 0;
    volumes[i] = v;
    cumVolume += v;
  }

  if (cumVolume === 0) {
    return {
      bubbles: [],
      ltfInterval,
      cumVolume: 0,
      noVolumeData: true,
      anyDeltaAvailable: false,
    };
  }

  const chartIntervalSec = getVolumeBubbleIntervalMinutes(input.chartInterval) * 60;
  const sortedLtf =
    ltfInterval && input.ltfKlines.length > 0
      ? [...input.ltfKlines].sort((a, b) => a.time - b.time)
      : [];

  const { hasDelta, netDeltas } = aggregateBarDeltas(sortedChart, sortedLtf, chartIntervalSec);

  const absDeltas = new Float64Array(n);
  let anyDeltaAvailable = false;
  for (let i = 0; i < n; i += 1) {
    if (hasDelta[i] === 1) {
      anyDeltaAvailable = true;
      absDeltas[i] = Math.abs(netDeltas[i]);
    } else {
      absDeltas[i] = 0;
    }
  }

  // Rolling SMA(volume, midLen) using prefix sums for O(1) lookup
  const volPrefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i += 1) {
    volPrefix[i + 1] = volPrefix[i] + volumes[i];
  }

  const colorSet = resolveVolumeBubbleColors(config);
  const bubbles: VolumeBubblePoint[] = [];

  for (let i = 0; i < n; i += 1) {
    const vol = volumes[i];
    const deltaAvailable = hasDelta[i] === 1;
    const netDelta = deltaAvailable ? netDeltas[i] : 0;
    const absDelta = absDeltas[i];

    // Guard against zero-volume bars triggering >= 0 thresholds
    if (vol <= 0 && absDelta <= 0) continue;

    // Percentile thresholds matching Pine Script ta.percentile_linear_interpolation
    const vSmallShort = percentileLinearInterpolationWindow(volumes, i, config.shortLen, config.smallPct);
    const vSmallMid = percentileLinearInterpolationWindow(volumes, i, config.midLen, config.smallPct);
    const vSmallLong = percentileLinearInterpolationWindow(volumes, i, config.longLen, config.smallPct);

    const vMedShort = percentileLinearInterpolationWindow(volumes, i, config.shortLen, config.mediumPct);
    const vMedMid = percentileLinearInterpolationWindow(volumes, i, config.midLen, config.mediumPct);
    const vMedLong = percentileLinearInterpolationWindow(volumes, i, config.longLen, config.mediumPct);

    const vBigShort = percentileLinearInterpolationWindow(volumes, i, config.shortLen, config.bigPct);
    const vBigMid = percentileLinearInterpolationWindow(volumes, i, config.midLen, config.bigPct);
    const vBigLong = percentileLinearInterpolationWindow(volumes, i, config.longLen, config.bigPct);

    const dSmallShort = percentileLinearInterpolationWindow(absDeltas, i, config.shortLen, config.smallPct);
    const dSmallMid = percentileLinearInterpolationWindow(absDeltas, i, config.midLen, config.smallPct);
    const dSmallLong = percentileLinearInterpolationWindow(absDeltas, i, config.longLen, config.smallPct);

    const dMedShort = percentileLinearInterpolationWindow(absDeltas, i, config.shortLen, config.mediumPct);
    const dMedMid = percentileLinearInterpolationWindow(absDeltas, i, config.midLen, config.mediumPct);
    const dMedLong = percentileLinearInterpolationWindow(absDeltas, i, config.longLen, config.mediumPct);

    const dBigShort = percentileLinearInterpolationWindow(absDeltas, i, config.shortLen, config.bigPct);
    const dBigMid = percentileLinearInterpolationWindow(absDeltas, i, config.midLen, config.bigPct);
    const dBigLong = percentileLinearInterpolationWindow(absDeltas, i, config.longLen, config.bigPct);

    const gte = (a: number, b: number) => Number.isFinite(b) && a >= b;

    const volBig = fConsensus(gte(vol, vBigShort), gte(vol, vBigMid), gte(vol, vBigLong), config.consensusMode);
    const volMed =
      !volBig &&
      fConsensus(gte(vol, vMedShort), gte(vol, vMedMid), gte(vol, vMedLong), config.consensusMode);
    const volSmall =
      !volBig &&
      !volMed &&
      fConsensus(gte(vol, vSmallShort), gte(vol, vSmallMid), gte(vol, vSmallLong), config.consensusMode);

    const deltaBig = fConsensus(
      gte(absDelta, dBigShort),
      gte(absDelta, dBigMid),
      gte(absDelta, dBigLong),
      config.consensusMode
    );
    const deltaMed =
      !deltaBig &&
      fConsensus(
        gte(absDelta, dMedShort),
        gte(absDelta, dMedMid),
        gte(absDelta, dMedLong),
        config.consensusMode
      );
    const deltaSmall =
      !deltaBig &&
      !deltaMed &&
      fConsensus(
        gte(absDelta, dSmallShort),
        gte(absDelta, dSmallMid),
        gte(absDelta, dSmallLong),
        config.consensusMode
      );

    const effectiveMethod: VolumeBubbleDetectMethod = deltaAvailable
      ? config.detectMethod
      : 'volume_only';

    const isBigCluster = fDetect(volBig, deltaBig, effectiveMethod);
    const isMedCluster =
      !isBigCluster && fDetect(volMed || volBig, deltaMed || deltaBig, effectiveMethod);
    const isSmallCluster =
      !isBigCluster &&
      !isMedCluster &&
      fDetect(volSmall || volMed || volBig, deltaSmall || deltaMed || deltaBig, effectiveMethod);

    const isBigVisible = isBigCluster && config.showBig;
    const isMedVisible = isMedCluster && config.showMedium;
    const isSmallVisible = isSmallCluster && config.showSmall;

    if (!isBigVisible && !isMedVisible && !isSmallVisible) continue;

    const level: VolumeBubbleLevel = isBigVisible ? 'big' : isMedVisible ? 'medium' : 'small';

    const k = sortedChart[i];
    const candleBuy = k.close >= k.open;
    const candleSell = k.close < k.open;

    const isBuy =
      config.classifyMode === 'candle'
        ? candleBuy
        : config.classifyMode === 'delta'
          ? deltaAvailable
            ? netDelta > 0
            : candleBuy
          : deltaAvailable
            ? candleBuy && netDelta > 0
            : candleBuy;

    const isSell =
      config.classifyMode === 'candle'
        ? candleSell
        : config.classifyMode === 'delta'
          ? deltaAvailable
            ? netDelta < 0
            : candleSell
          : deltaAvailable
            ? candleSell && netDelta < 0
            : candleSell;

    const side: VolumeBubbleSide = isBuy ? 'buy' : isSell ? 'sell' : 'mixed';
    const price = isSell ? k.high : k.low;

    const color =
      side === 'buy'
        ? colorSet.buyColor
        : side === 'sell'
          ? colorSet.sellColor
          : colorSet.mixColor;
    const transparency =
      side === 'buy'
        ? colorSet.buyTransparency
        : side === 'sell'
          ? colorSet.sellTransparency
          : colorSet.mixTransparency;
    const alpha = Math.max(0.05, Math.min(1, (100 - transparency) / 100));

    // SMA(volume, midLen)
    let avgVol = 0;
    if (i + 1 >= config.midLen) {
      avgVol = (volPrefix[i + 1] - volPrefix[i + 1 - config.midLen]) / config.midLen;
    } else if (i >= 0) {
      avgVol = volPrefix[i + 1] / (i + 1);
    }
    const volRatio = avgVol > 0 ? vol / avgVol : 0;

    const fv = formatVolumeBubbleNum(vol);
    const fd = formatVolumeBubbleNum(netDelta);
    const rx = formatVolumeBubbleRatio(volRatio, 1);

    let labelLines: string[] = [];
    if (config.showLabels) {
      switch (config.labelContent) {
        case 'volume':
          labelLines = [fv];
          break;
        case 'delta':
          labelLines = [deltaAvailable ? fd : fv];
          break;
        case 'ratio':
          labelLines = [rx];
          break;
        case 'vol_delta':
          labelLines = deltaAvailable ? [fv, fd] : [fv];
          break;
        case 'vol_ratio':
          labelLines = [fv, rx];
          break;
      }
    }

    const vWin =
      level === 'big'
        ? { short: gte(vol, vBigShort), mid: gte(vol, vBigMid), long: gte(vol, vBigLong) }
        : level === 'medium'
          ? { short: gte(vol, vMedShort), mid: gte(vol, vMedMid), long: gte(vol, vMedLong) }
          : { short: gte(vol, vSmallShort), mid: gte(vol, vSmallMid), long: gte(vol, vSmallLong) };

    const dWin =
      level === 'big'
        ? {
            short: gte(absDelta, dBigShort),
            mid: gte(absDelta, dBigMid),
            long: gte(absDelta, dBigLong),
          }
        : level === 'medium'
          ? {
              short: gte(absDelta, dMedShort),
              mid: gte(absDelta, dMedMid),
              long: gte(absDelta, dMedLong),
            }
          : {
              short: gte(absDelta, dSmallShort),
              mid: gte(absDelta, dSmallMid),
              long: gte(absDelta, dSmallLong),
            };

    bubbles.push({
      id: `vb-${k.time}-${level}-${side}`,
      time: k.time,
      timeMs: Number.isFinite(k.startTimeMs) && k.startTimeMs > 0 ? k.startTimeMs : k.time * 1000,
      price,
      level,
      side,
      volume: vol,
      deltaAvailable,
      netDelta,
      absDelta,
      volRatio,
      effectiveMethod,
      color,
      transparency,
      alpha,
      labelLines,
      formattedVolume: fv,
      formattedDelta: fd,
      volWindows: vWin,
      deltaWindows: dWin,
    });
  }

  return {
    bubbles,
    ltfInterval,
    cumVolume,
    noVolumeData: false,
    anyDeltaAvailable,
  };
}
