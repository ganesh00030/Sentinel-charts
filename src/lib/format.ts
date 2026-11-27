import type { BybitInterval } from '../../shared/types';

export function formatPrice(price: number | undefined, priceScale = 2): string {
  if (price === undefined || !Number.isFinite(price)) return '—';
  return price.toLocaleString('en-US', {
    minimumFractionDigits: priceScale,
    maximumFractionDigits: priceScale,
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

export function formatBarCountdown(
  lastCandleStartSec: number | undefined,
  interval: BybitInterval,
  nowMs: number
): string {
  const nowSec = nowMs / 1000;
  let closeTimeSec: number;

  if (interval === 'M') {
    const baseMs =
      lastCandleStartSec && Number.isFinite(lastCandleStartSec)
        ? lastCandleStartSec * 1000
        : nowMs;
    const d = new Date(baseMs);
    closeTimeSec = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000;
    if (nowSec >= closeTimeSec) {
      const curr = new Date(nowMs);
      closeTimeSec = Date.UTC(curr.getUTCFullYear(), curr.getUTCMonth() + 1, 1) / 1000;
    }
  } else {
    const durationSec = getIntervalDurationSeconds(interval);
    if (lastCandleStartSec && Number.isFinite(lastCandleStartSec)) {
      closeTimeSec = lastCandleStartSec + durationSec;
      if (nowSec >= closeTimeSec) {
        closeTimeSec = Math.ceil((nowSec + 0.001) / durationSec) * durationSec;
      }
    } else {
      closeTimeSec = Math.ceil((nowSec + 0.001) / durationSec) * durationSec;
    }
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
