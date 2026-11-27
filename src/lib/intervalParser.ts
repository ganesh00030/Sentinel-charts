import type { BybitInterval } from '../../shared/types';

export interface ParsedIntervalResult {
  interval: BybitInterval;
  displayLabel: string;
}

const MINUTE_MAP: Record<number, ParsedIntervalResult> = {
  1: { interval: '1', displayLabel: '1 minute' },
  3: { interval: '3', displayLabel: '3 minutes' },
  5: { interval: '5', displayLabel: '5 minutes' },
  15: { interval: '15', displayLabel: '15 minutes' },
  30: { interval: '30', displayLabel: '30 minutes' },
  60: { interval: '60', displayLabel: '1 hour' },
  120: { interval: '120', displayLabel: '2 hours' },
  240: { interval: '240', displayLabel: '4 hours' },
  360: { interval: '360', displayLabel: '6 hours' },
  720: { interval: '720', displayLabel: '12 hours' },
  1440: { interval: 'D', displayLabel: '1 day' },
};

const HOUR_MAP: Record<number, ParsedIntervalResult> = {
  1: { interval: '60', displayLabel: '1 hour' },
  2: { interval: '120', displayLabel: '2 hours' },
  4: { interval: '240', displayLabel: '4 hours' },
  6: { interval: '360', displayLabel: '6 hours' },
  12: { interval: '720', displayLabel: '12 hours' },
  24: { interval: 'D', displayLabel: '1 day' },
};

/**
 * Parses TradingView-style quick interval input (e.g. "15", "60", "4h", "1d", "1w", "1M")
 * into a supported Bybit V5 perpetual kline interval + human-readable description.
 */
export function parseQuickIntervalInput(raw: string): ParsedIntervalResult | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;

  const upper = cleaned.toUpperCase();
  if (upper === 'D' || upper === '1D') return { interval: 'D', displayLabel: '1 day' };
  if (upper === 'W' || upper === '1W') return { interval: 'W', displayLabel: '1 week' };
  if (cleaned === 'M' || cleaned === '1M' || upper === '1MO') {
    return { interval: 'M', displayLabel: '1 month' };
  }

  // Exact minutes (plain digits or "<n>m")
  const minMatch = /^(\d+)\s*m?$/i.exec(cleaned);
  if (minMatch) {
    const mins = Number(minMatch[1]);
    if (MINUTE_MAP[mins]) return MINUTE_MAP[mins];
    return null;
  }

  // Hours ("<n>h")
  const hrMatch = /^(\d+)\s*h$/i.exec(cleaned);
  if (hrMatch) {
    const hrs = Number(hrMatch[1]);
    if (HOUR_MAP[hrs]) return HOUR_MAP[hrs];
    return null;
  }

  // Days / Weeks ("<n>d", "<n>w")
  const dayMatch = /^(\d+)\s*d$/i.exec(cleaned);
  if (dayMatch && Number(dayMatch[1]) === 1) {
    return { interval: 'D', displayLabel: '1 day' };
  }
  const wkMatch = /^(\d+)\s*w$/i.exec(cleaned);
  if (wkMatch && Number(wkMatch[1]) === 1) {
    return { interval: 'W', displayLabel: '1 week' };
  }

  return null;
}

export function intervalToSeconds(interval: BybitInterval): number {
  switch (interval) {
    case '1':
      return 60;
    case '3':
      return 180;
    case '5':
      return 300;
    case '15':
      return 900;
    case '30':
      return 1800;
    case '60':
      return 3600;
    case '120':
      return 7200;
    case '240':
      return 14400;
    case '360':
      return 21600;
    case '720':
      return 43200;
    case 'D':
      return 86400;
    case 'W':
      return 604800;
    case 'M':
      return 2592000;
    default:
      return 900;
  }
}

/**
 * Projects a future (or past) Unix timestamp in seconds when the crosshair hovers
 * in empty chart whitespace beyond the rightmost loaded candle, aligned strictly
 * to the active timeframe's bar duration.
 */
export function projectFutureCrosshairTime(
  lastCandleTimeSec: number,
  lastBarLogicalIndex: number,
  cursorLogicalIndex: number,
  interval: BybitInterval
): number | null {
  if (
    !Number.isFinite(lastCandleTimeSec) ||
    !Number.isFinite(lastBarLogicalIndex) ||
    !Number.isFinite(cursorLogicalIndex)
  ) {
    return null;
  }
  const barsAhead = Math.round(cursorLogicalIndex - lastBarLogicalIndex);
  if (barsAhead <= 0) return null;
  return lastCandleTimeSec + barsAhead * intervalToSeconds(interval);
}
