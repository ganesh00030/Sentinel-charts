import type { BybitInterval, BybitKline, BybitPerpInstrument, BybitTicker } from '../../shared/types';

/**
 * Offline cache for PUBLIC Bybit V5 market data only (instruments, tickers, recent candles).
 * Enables instant cold-start rendering on Android & mobile web before live streams connect.
 * NEVER stores auth tokens, passwords, or private user data.
 */

const INSTRUMENTS_KEY = 'sentinel_cache_instruments_v1';
const TICKERS_KEY = 'sentinel_cache_tickers_v1';
const KLINE_PREFIX = 'sentinel_cache_klines_v1_';
const MAX_CACHED_BARS = 260;
const DEFAULT_FRESH_KLINE_CACHE_MAX_AGE_MS = 2 * 60 * 1000; // 2 minutes

interface CachedKlinesEnvelope {
  savedAtMs: number;
  klines: BybitKline[];
}

function intervalToMs(interval: BybitInterval): number {
  switch (interval) {
    case '1':
      return 60_000;
    case '3':
      return 3 * 60_000;
    case '5':
      return 5 * 60_000;
    case '15':
      return 15 * 60_000;
    case '30':
      return 30 * 60_000;
    case '60':
      return 60 * 60_000;
    case '120':
      return 2 * 60 * 60_000;
    case '240':
      return 4 * 60 * 60_000;
    case '360':
      return 6 * 60 * 60_000;
    case '720':
      return 12 * 60 * 60_000;
    case 'D':
      return 24 * 60 * 60_000;
    case 'W':
      return 7 * 24 * 60 * 60_000;
    case 'M':
      return 30 * 24 * 60 * 60_000;
    default:
      return 15 * 60_000;
  }
}

function parseCachedKlinesPayload(raw: string | null): CachedKlinesEnvelope {
  if (!raw) return { savedAtMs: 0, klines: [] };
  try {
    const parsed = JSON.parse(raw);
    // Legacy array format has no savedAtMs -> treat as savedAtMs = 0 (offline-only fallback, never pre-hydrated online)
    if (Array.isArray(parsed)) {
      return { savedAtMs: 0, klines: parsed as BybitKline[] };
    }
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as CachedKlinesEnvelope).klines)) {
      const env = parsed as CachedKlinesEnvelope;
      return {
        savedAtMs: typeof env.savedAtMs === 'number' && Number.isFinite(env.savedAtMs) ? env.savedAtMs : 0,
        klines: env.klines,
      };
    }
  } catch {
    // Ignore parse errors
  }
  return { savedAtMs: 0, klines: [] };
}

export function readCachedInstruments(): BybitPerpInstrument[] {
  try {
    const raw = window.localStorage.getItem(INSTRUMENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BybitPerpInstrument[]) : [];
  } catch {
    return [];
  }
}

export function writeCachedInstruments(instruments: BybitPerpInstrument[]): void {
  try {
    window.localStorage.setItem(INSTRUMENTS_KEY, JSON.stringify(instruments.slice(0, 1200)));
  } catch {
    // Ignore storage quota errors
  }
}

export function readCachedTickers(): Record<string, BybitTicker> {
  try {
    const raw = window.localStorage.getItem(TICKERS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, BybitTicker>) : {};
  } catch {
    return {};
  }
}

export function writeCachedTickers(tickers: Record<string, BybitTicker>): void {
  try {
    window.localStorage.setItem(TICKERS_KEY, JSON.stringify(tickers));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Reads cached klines regardless of age (intended strictly as an offline fallback when REST fetch fails).
 */
export function readCachedKlines(symbol: string, interval: BybitInterval): BybitKline[] {
  try {
    const raw = window.localStorage.getItem(`${KLINE_PREFIX}${symbol}_${interval}`);
    return parseCachedKlinesPayload(raw).klines;
  } catch {
    return [];
  }
}

/**
 * Reads cached klines ONLY when recently saved and current relative to `nowMs`.
 * Prevents flashing stale historical candles from previous sessions during ticker transitions.
 */
export function readFreshCachedKlines(
  symbol: string,
  interval: BybitInterval,
  maxAgeMs = DEFAULT_FRESH_KLINE_CACHE_MAX_AGE_MS,
  nowMs = Date.now()
): BybitKline[] {
  try {
    const raw = window.localStorage.getItem(`${KLINE_PREFIX}${symbol}_${interval}`);
    const { savedAtMs, klines } = parseCachedKlinesPayload(raw);
    if (klines.length === 0 || savedAtMs <= 0) return [];
    const cacheAgeMs = nowMs - savedAtMs;
    if (!Number.isFinite(cacheAgeMs) || cacheAgeMs < -60_000 || cacheAgeMs > maxAgeMs) {
      return [];
    }
    const lastBar = klines[klines.length - 1];
    const lastBarStartMs =
      typeof lastBar?.startTimeMs === 'number' && Number.isFinite(lastBar.startTimeMs) && lastBar.startTimeMs > 0
        ? lastBar.startTimeMs
        : typeof lastBar?.time === 'number' && Number.isFinite(lastBar.time)
          ? lastBar.time * 1000
          : 0;
    if (lastBarStartMs <= 0) return [];
    const maxBarLagMs = intervalToMs(interval) + Math.max(maxAgeMs, 2 * 60_000);
    if (nowMs - lastBarStartMs > maxBarLagMs) {
      return [];
    }
    return klines;
  } catch {
    return [];
  }
}

export function writeCachedKlines(symbol: string, interval: BybitInterval, klines: BybitKline[]): void {
  try {
    if (klines.length === 0) return;
    const payload: CachedKlinesEnvelope = {
      savedAtMs: Date.now(),
      klines: klines.slice(-MAX_CACHED_BARS),
    };
    window.localStorage.setItem(`${KLINE_PREFIX}${symbol}_${interval}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}
