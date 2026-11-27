import type { BybitInterval, BybitKline, BybitPerpInstrument, BybitTicker } from '../../shared/types';

/**
 * Offline cache for PUBLIC Bybit V5 market data only (instruments, tickers, recent candles).
 * Enables instant cold-start rendering on Android & mobile web before live streams connect.
 * NEVER stores auth tokens, passwords, or private user data.
 */

const INSTRUMENTS_KEY = 'sentinel_cache_instruments_v1';
const TICKERS_KEY = 'sentinel_cache_tickers_v1';
const KLINE_PREFIX = 'sentinel_cache_klines_v1_';
const MAX_CACHED_BARS = 180;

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

export function readCachedKlines(symbol: string, interval: BybitInterval): BybitKline[] {
  try {
    const raw = window.localStorage.getItem(`${KLINE_PREFIX}${symbol}_${interval}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BybitKline[]) : [];
  } catch {
    return [];
  }
}

export function writeCachedKlines(symbol: string, interval: BybitInterval, klines: BybitKline[]): void {
  try {
    if (klines.length === 0) return;
    window.localStorage.setItem(
      `${KLINE_PREFIX}${symbol}_${interval}`,
      JSON.stringify(klines.slice(-MAX_CACHED_BARS))
    );
  } catch {
    // Ignore storage quota errors
  }
}
