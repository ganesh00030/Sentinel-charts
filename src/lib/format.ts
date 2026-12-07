import { isCryptocapUsdtD, type BybitInterval, type ChartSettings } from '../../shared/types';

export function clampPriceScale(scale: number): number {
  if (!Number.isFinite(scale)) return 2;
  return Math.max(0, Math.min(8, Math.trunc(scale)));
}

export function deriveDecimalsFromTickSize(tickSize: number | undefined): number | null {
  if (typeof tickSize !== 'number' || !Number.isFinite(tickSize) || tickSize <= 0) {
    return null;
  }
  const exp = -Math.log10(tickSize);
  if (Number.isFinite(exp)) {
    const rounded = Math.round(exp);
    if (Math.abs(Math.pow(10, -rounded) - tickSize) / tickSize < 0.5) {
      return clampPriceScale(rounded);
    }
  }
  const fixed = tickSize.toFixed(10).replace(/0+$/, '');
  const dot = fixed.indexOf('.');
  return dot === -1 ? 0 : clampPriceScale(fixed.length - dot - 1);
}

export function resolveInstrumentPricePrecision(params: {
  activeInstrument?: { priceScale?: number; tickSize?: number } | null;
  symbol: string;
  precisionSetting?: ChartSettings['symbol']['precision'];
}): { priceScale: number; tickSize: number } {
  const { activeInstrument, symbol, precisionSetting } = params;
  if (precisionSetting !== undefined && precisionSetting !== 'default') {
    const numericSetting = Number(precisionSetting);
    if (Number.isFinite(numericSetting)) {
      const priceScale = clampPriceScale(numericSetting);
      return { priceScale, tickSize: Math.pow(10, -priceScale) };
    }
  }

  const fallbackScale = isCryptocapUsdtD(symbol) ? 3 : 2;
  if (activeInstrument) {
    const hasExplicitScale =
      typeof activeInstrument.priceScale === 'number' &&
      Number.isFinite(activeInstrument.priceScale) &&
      activeInstrument.priceScale >= 0;
    const derivedFromTick = deriveDecimalsFromTickSize(activeInstrument.tickSize);
    const priceScale = hasExplicitScale
      ? clampPriceScale(activeInstrument.priceScale!)
      : (derivedFromTick ?? fallbackScale);
    const tickSize =
      typeof activeInstrument.tickSize === 'number' &&
      Number.isFinite(activeInstrument.tickSize) &&
      activeInstrument.tickSize > 0
        ? activeInstrument.tickSize
        : Math.pow(10, -priceScale);
    return { priceScale, tickSize };
  }

  return {
    priceScale: fallbackScale,
    tickSize: Math.pow(10, -fallbackScale),
  };
}

export function formatPrice(price: number | undefined, priceScale = 2): string {
  if (price === undefined || !Number.isFinite(price)) return '—';
  const safeScale = clampPriceScale(priceScale);
  return price.toLocaleString('en-US', {
    minimumFractionDigits: safeScale,
    maximumFractionDigits: safeScale,
  });
}

export function formatPercent(ratio: number | undefined): string {
  if (ratio === undefined || !Number.isFinite(ratio)) return '—';
  const pct = ratio * 100;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

export function formatFundingRate(rate: number | undefined): string {
  if (rate === undefined || !Number.isFinite(rate)) return '—';
  const pct = rate * 100;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(4)}%`;
}

export function formatCompactUsd(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(value / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(value / 1e3).toFixed(1)}K`;
  return `$${value.toFixed(2)}`;
}

export function formatCompactNumber(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return value.toFixed(2);
}

export function formatQty(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
  if (value >= 100) return value.toFixed(1);
  if (value >= 1) return value.toFixed(3);
  return value.toFixed(4);
}

export function formatFundingCountdown(nextFundingTimeMs: number | undefined, nowMs: number): string {
  if (!nextFundingTimeMs || nextFundingTimeMs <= nowMs) return '00:00:00';
  const totalSeconds = Math.max(0, Math.floor((nextFundingTimeMs - nowMs) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':');
}

export function getIntervalDurationSeconds(interval: BybitInterval): number {
  if (interval === 'D') return 86_400;
  if (interval === 'W') return 7 * 86_400;
  if (interval === 'M') return 30 * 86_400;
  const mins = Number(interval);
  return Number.isFinite(mins) && mins > 0 ? mins * 60 : 900;
}

/**
 * Exact UTC exchange candle open boundary in seconds (matching Bybit V5 Linear Perps):
 * - 'W' opens Monday 00:00:00 UTC (NOT Thursday Unix epoch 0)
 * - 'M' opens 1st of the UTC month 00:00:00 UTC
 * - Sub-day & 'D' align cleanly to UTC midnight / epoch multiples
 */
export function getUtcBarStartSeconds(timestampSec: number, interval: BybitInterval): number {
  if (!Number.isFinite(timestampSec)) return 0;
  if (interval === 'W') {
    const dt = new Date(timestampSec * 1000);
    const daysSinceMon = (dt.getUTCDay() + 6) % 7;
    return Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate() - daysSinceMon) / 1000;
  }
  if (interval === 'M') {
    const dt = new Date(timestampSec * 1000);
    return Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), 1) / 1000;
  }
  const durationSec = Math.max(60, getIntervalDurationSeconds(interval));
  return Math.floor(timestampSec / durationSec) * durationSec;
}

/**
 * Exact UTC exchange candle close timestamp in seconds for a candle starting at `barStartSec`.
 */
export function getUtcBarCloseSeconds(barStartSec: number, interval: BybitInterval): number {
  if (!Number.isFinite(barStartSec)) return 0;
  if (interval === 'M') {
    const dt = new Date(barStartSec * 1000);
    return Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1) / 1000;
  }
  if (interval === 'W') {
    return barStartSec + 7 * 86_400;
  }
  return barStartSec + Math.max(60, getIntervalDurationSeconds(interval));
}

export function formatBarCountdown(
  lastCandleStartSec: number | undefined,
  interval: BybitInterval,
  nowMs: number
): string {
  const nowSec = nowMs / 1000;
  let closeTimeSec: number;

  if (lastCandleStartSec && Number.isFinite(lastCandleStartSec)) {
    closeTimeSec = getUtcBarCloseSeconds(lastCandleStartSec, interval);
    if (nowSec >= closeTimeSec) {
      const currentStartSec = getUtcBarStartSeconds(nowSec + 0.001, interval);
      closeTimeSec = getUtcBarCloseSeconds(currentStartSec, interval);
    }
  } else {
    const currentStartSec = getUtcBarStartSeconds(nowSec + 0.001, interval);
    closeTimeSec = getUtcBarCloseSeconds(currentStartSec, interval);
  }

  const remaining = Math.max(0, Math.floor(closeTimeSec - nowSec));
  if (remaining >= 86_400) {
    const days = Math.floor(remaining / 86_400);
    const hours = Math.floor((remaining % 86_400) / 3600);
    return `${days}d ${String(hours).padStart(2, '0')}h`;
  }
  if (remaining >= 3600) {
    const hours = Math.floor(remaining / 3600);
    const minutes = Math.floor((remaining % 3600) / 60);
    const seconds = remaining % 60;
    return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':');
  }
  const minutes = Math.floor(remaining / 60);
  const seconds = remaining % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatCandleTime(timestampSec: number): string {
  const d = new Date(timestampSec * 1000);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export const INTERVAL_LABELS: Record<BybitInterval, string> = {
  '1': '1m',
  '3': '3m',
  '5': '5m',
  '15': '15m',
  '30': '30m',
  '60': '1H',
  '120': '2H',
  '240': '4H',
  '360': '6H',
  '720': '12H',
  D: '1D',
  W: '1W',
  M: '1M',
};

export const INTERVAL_LONG_LABELS: Record<BybitInterval, string> = {
  '1': '1 minute',
  '3': '3 minutes',
  '5': '5 minutes',
  '15': '15 minutes',
  '30': '30 minutes',
  '60': '1 hour',
  '120': '2 hours',
  '240': '4 hours',
  '360': '6 hours',
  '720': '12 hours',
  D: '1 day',
  W: '1 week',
  M: '1 month',
};

export const QUICK_INTERVALS: readonly BybitInterval[] = [
  '1',
  '5',
  '15',
  '60',
  '240',
  'D',
  'W',
  'M',
];
