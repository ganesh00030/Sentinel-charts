import type { BybitKline } from './types.ts';

export const UTC_DAY_MS = 86_400_000;

/**
 * Returns the Unix epoch millisecond timestamp of 00:00:00.000 UTC for `nowMs`.
 */
export function getUtcDayStartMs(nowMs = Date.now()): number {
  const safeMs = Number.isFinite(nowMs) && nowMs > 0 ? nowMs : Date.now();
  return Math.floor(safeMs / UTC_DAY_MS) * UTC_DAY_MS;
}

/**
 * Resolves the TradingView-aligned Day-candle baseline price (`prevDayClose`)
 * from UTC-aligned Daily (`D`) klines:
 * - Prefers the most recent closed UTC Day candle strictly before today's UTC 00:00 boundary (`close`).
 * - Falls back to today's UTC Day candle `open` when a contract listed today and has no prior candle.
 */
export function resolvePrevDayCloseFromDailyKlines(
  klines: readonly BybitKline[],
  nowMs = Date.now()
): number | undefined {
  if (!Array.isArray(klines) || klines.length === 0) {
    return undefined;
  }

  const utcDayStartMs = getUtcDayStartMs(nowMs);
  let bestPrev: BybitKline | null = null;
  let earliestToday: BybitKline | null = null;

  for (const k of klines) {
    if (!k || !Number.isFinite(k.startTimeMs)) continue;
    if (k.startTimeMs < utcDayStartMs) {
      if (Number.isFinite(k.close) && k.close > 0) {
        if (!bestPrev || k.startTimeMs > bestPrev.startTimeMs) {
          bestPrev = k;
        }
      }
    } else if (Number.isFinite(k.open) && k.open > 0) {
      if (!earliestToday || k.startTimeMs < earliestToday.startTimeMs) {
        earliestToday = k;
      }
    }
  }

  if (bestPrev) {
    return bestPrev.close;
  }
  if (earliestToday) {
    return earliestToday.open;
  }
  return undefined;
}
