import type { BybitInterval, BybitKline } from '../../shared/types';

export interface AutoHtfSpec {
  tf: BybitInterval;
  displayName: string;
  durationSec: number;
}

export interface LiveHtfCandleState {
  tf: BybitInterval;
  displayName: string;
  open: number;
  high: number;
  low: number;
  close: number;
  startTimeSec: number;
  openAnchorTimeSec: number;
  closeTimeMs: number;
  timeLeftMs: number;
  range: number;
  isBull: boolean;
  timerStr: string;
}

const HTF_MANUAL_SPECS: Partial<Record<BybitInterval, AutoHtfSpec>> = {
  '5': { tf: '5', displayName: '5M CANDLE', durationSec: 5 * 60 },
  '15': { tf: '15', displayName: '15M CANDLE', durationSec: 15 * 60 },
  '30': { tf: '30', displayName: '30M CANDLE', durationSec: 30 * 60 },
  '60': { tf: '60', displayName: '1H CANDLE', durationSec: 60 * 60 },
  '120': { tf: '120', displayName: '2H CANDLE', durationSec: 2 * 60 * 60 },
  '240': { tf: '240', displayName: '4H CANDLE', durationSec: 4 * 60 * 60 },
  D: { tf: 'D', displayName: 'DAILY CANDLE', durationSec: 24 * 60 * 60 },
  W: { tf: 'W', displayName: 'WEEKLY CANDLE', durationSec: 7 * 24 * 60 * 60 },
  M: { tf: 'M', displayName: 'MONTHLY CANDLE', durationSec: 30 * 24 * 60 * 60 },
};

/**
 * Exact Auto HTF mapping ported from the pasted Pine Script v6 HTF Candle Widget:
 * 1m -> 5m, 3m -> 15m, 5m -> 1H, 15m/30m -> 4H, 1H -> DAILY, 2H/4H -> WEEKLY, 6H/12H/D/W/M -> MONTHLY.
 * When `manualTf` is provided (and not `'auto'`), that timeframe is used directly.
 */
export function resolveAutoHtfInterval(
  interval: BybitInterval,
  manualTf?: 'auto' | BybitInterval
): AutoHtfSpec {
  if (manualTf && manualTf !== 'auto') {
    const manualSpec = HTF_MANUAL_SPECS[manualTf];
    if (manualSpec) return manualSpec;
  }
  switch (interval) {
    case '1':
      return { tf: '5', displayName: '5M CANDLE', durationSec: 5 * 60 };
    case '3':
      return { tf: '15', displayName: '15M CANDLE', durationSec: 15 * 60 };
    case '5':
      return { tf: '60', displayName: '1H CANDLE', durationSec: 60 * 60 };
    case '15':
    case '30':
      return { tf: '240', displayName: '4H CANDLE', durationSec: 4 * 60 * 60 };
    case '60':
      return { tf: 'D', displayName: 'DAILY CANDLE', durationSec: 24 * 60 * 60 };
    case '120':
    case '240':
      return { tf: 'W', displayName: 'WEEKLY CANDLE', durationSec: 7 * 24 * 60 * 60 };
    case '360':
    case '720':
    case 'D':
    case 'W':
    case 'M':
    default:
      return { tf: 'M', displayName: 'MONTHLY CANDLE', durationSec: 30 * 24 * 60 * 60 };
  }
}

/** Compute exact UTC close timestamp in ms for a Bybit linear perp bar starting at `barOpenTimeSec`. */
export function computeHtfCloseTimeMs(barOpenTimeSec: number, tf: BybitInterval): number {
  if (tf === 'M') {
    const d = new Date(barOpenTimeSec * 1000);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0, 0);
  }
  const secMap: Record<Exclude<BybitInterval, 'M'>, number> = {
    '1': 60,
    '3': 180,
    '5': 300,
    '15': 900,
    '30': 1800,
    '60': 3600,
    '120': 7200,
    '240': 14400,
    '360': 21600,
    '720': 43200,
    D: 86400,
    W: 604800,
  };
  return (barOpenTimeSec + secMap[tf]) * 1000;
}

export function formatHtfCountdown(timeLeftMs: number): string {
  const clamped = Math.max(0, Math.floor(timeLeftMs));
  const totalSec = Math.floor(clamped / 1000);
  const seconds = totalSec % 60;
  const minutes = Math.floor(totalSec / 60) % 60;
  const hours = Math.floor(totalSec / 3600);
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

/**
 * Compute live HTF OHLC candle state by anchoring on the latest HTF bar
 * and overlaying all current-TF bars inside that HTF period + live price.
 */
export function computeLiveHtfCandleState(
  htfBars: readonly BybitKline[],
  chartKlines: readonly BybitKline[],
  spec: AutoHtfSpec,
  livePrice?: number | null,
  nowMs: number = Date.now()
): LiveHtfCandleState | null {
  if (!htfBars || htfBars.length === 0) return null;
  const latestHtf = htfBars[htfBars.length - 1];
  if (!latestHtf) return null;

  let open = latestHtf.open;
  let high = latestHtf.high;
  let low = latestHtf.low;
  let close = latestHtf.close;
  const startTimeSec = latestHtf.time;
  let openAnchorTimeSec = startTimeSec;

  // Merge current-TF candles inside the active HTF period for zero-lag intrabar accuracy
  if (chartKlines.length > 0) {
    let foundFirst = false;
    for (let i = 0; i < chartKlines.length; i++) {
      const c = chartKlines[i];
      if (c.time < startTimeSec) continue;
      if (!foundFirst) {
        foundFirst = true;
        openAnchorTimeSec = c.time;
      }
      if (c.high > high) high = c.high;
      if (c.low < low) low = c.low;
      close = c.close;
    }
  }

  if (typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0) {
    close = livePrice;
    if (livePrice > high) high = livePrice;
    if (livePrice < low) low = livePrice;
  }

  const closeTimeMs = computeHtfCloseTimeMs(startTimeSec, spec.tf);
  const timeLeftMs = Math.max(0, closeTimeMs - nowMs);
  const range = Math.max(0, high - low);

  return {
    tf: spec.tf,
    displayName: spec.displayName,
    open,
    high,
    low,
    close,
    startTimeSec,
    openAnchorTimeSec,
    closeTimeMs,
    timeLeftMs,
    range,
    isBull: close >= open,
    timerStr: formatHtfCountdown(timeLeftMs),
  };
}
