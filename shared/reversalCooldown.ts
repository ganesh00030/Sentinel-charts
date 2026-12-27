import type { BybitAccountSlot, BybitClosedPnlRecord } from './types.ts';

/** Minimum gap required before an auto-trade can flip direction (LONG↔SHORT) on the same ticker. */
export const BYBIT_REVERSAL_COOLDOWN_MINUTES = 15;
export const BYBIT_REVERSAL_COOLDOWN_MS = BYBIT_REVERSAL_COOLDOWN_MINUTES * 60_000;

export interface ReversalCooldownHit {
  record: BybitClosedPnlRecord;
  closedSide: 'Buy' | 'Sell';
  closedAtMs: number;
  elapsedMs: number;
  remainingMs: number;
  sourceSlot: BybitAccountSlot;
}

/**
 * Formats milliseconds as a compact duration such as "12m 05s" or "42s".
 */
function formatDurationCompact(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins <= 0) return `${secs}s`;
  if (secs === 0) return `${mins}m`;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

/**
 * Finds the most recent closed position on `symbol` with the OPPOSITE side to `nextSide`
 * that closed strictly within `cooldownMs` of `nowMs`.
 *
 * Note: `BybitClosedPnlRecord.side` represents the closed POSITION side
 * ('Buy' = LONG, 'Sell' = SHORT), already normalized by `BybitPrivateClient.getClosedPnl`.
 */
export function findRecentOppositeClosedPosition(params: {
  closedPnlBySlot: Partial<Record<BybitAccountSlot, readonly BybitClosedPnlRecord[] | undefined>>;
  symbol: string;
  nextSide: 'Buy' | 'Sell';
  nowMs: number;
  cooldownMs?: number;
}): ReversalCooldownHit | null {
  const cleanSym = params.symbol.trim().toUpperCase();
  if (!cleanSym) return null;
  const cooldownMs =
    typeof params.cooldownMs === 'number' && Number.isFinite(params.cooldownMs) && params.cooldownMs > 0
      ? params.cooldownMs
      : BYBIT_REVERSAL_COOLDOWN_MS;
  const oppositeSide: 'Buy' | 'Sell' = params.nextSide === 'Buy' ? 'Sell' : 'Buy';

  let latest: ReversalCooldownHit | null = null;
  for (const slot of ['bybit_1', 'bybit_2'] as const) {
    const list = params.closedPnlBySlot[slot];
    if (!Array.isArray(list) || list.length === 0) continue;
    for (const rec of list) {
      if (!rec || rec.symbol.trim().toUpperCase() !== cleanSym) continue;
      if (rec.side !== oppositeSide) continue;
      const closedAtMs =
        typeof rec.updatedTime === 'number' && rec.updatedTime > 0
          ? rec.updatedTime
          : typeof rec.createdTime === 'number' && rec.createdTime > 0
            ? rec.createdTime
            : 0;
      if (closedAtMs <= 0) continue;
      // Ignore implausibly far-future clock skew (> 60s ahead)
      if (closedAtMs > params.nowMs + 60_000) continue;
      const elapsedMs = Math.max(0, params.nowMs - closedAtMs);
      if (elapsedMs >= cooldownMs) continue;
      const remainingMs = cooldownMs - elapsedMs;
      if (!latest || closedAtMs > latest.closedAtMs) {
        latest = {
          record: rec,
          closedSide: oppositeSide,
          closedAtMs,
          elapsedMs,
          remainingMs,
          sourceSlot: slot,
        };
      }
    }
  }
  return latest;
}

export function formatReversalCooldownReason(params: {
  symbol: string;
  nextSide: 'Buy' | 'Sell';
  hit: ReversalCooldownHit;
  cooldownMs?: number;
}): string {
  const cooldownMin = Math.round(
    (typeof params.cooldownMs === 'number' && params.cooldownMs > 0
      ? params.cooldownMs
      : BYBIT_REVERSAL_COOLDOWN_MS) / 60_000
  );
  const nextLabel = params.nextSide === 'Buy' ? 'LONG' : 'SHORT';
  const closedLabel = params.hit.closedSide === 'Buy' ? 'LONG' : 'SHORT';
  return `${params.symbol.trim().toUpperCase()} ${nextLabel} blocked: ${closedLabel} closed ${formatDurationCompact(
    params.hit.elapsedMs
  )} ago on ${params.hit.sourceSlot} (${cooldownMin}m anti-reversal gap; ${formatDurationCompact(
    params.hit.remainingMs
  )} left).`;
}
