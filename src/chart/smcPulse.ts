import type { AlertLogRecord, SmcConfig } from '../../shared/types.ts';
import type { StructureBreak } from './smc.ts';

export const SMC_PULSE_DURATION_MS = 2_600;

export interface SmcStructurePulseEntry {
  breakId: string;
  startedAtMs: number;
  durationMs: number;
  sourceTimeframe: string;
  direction: 'bull' | 'bear';
}

export interface SmcStructurePulseOverlay {
  pulsesByBreakId: ReadonlyMap<string, SmcStructurePulseEntry>;
  nowMs: number;
}

const HIGH_TIMEFRAME_TOKENS = new Set([
  '60',
  '120',
  '240',
  '360',
  '720',
  '1h',
  '2h',
  '4h',
  '6h',
  '12h',
  'h1',
  'h2',
  'h4',
  'h6',
  'h12',
  '1d',
  'd',
  '1w',
  'w',
  'm',
  '1m_month',
]);

const SMC_STRUCTURE_EVENT_IDS = new Set([
  'internal_choch',
  'internal_bos',
  'internal_bos_first',
  'swing_choch',
  'swing_bos',
  'swing_bos_first',
  'cisd',
  'cisd_after_sweep',
  'smc_bos_bull',
  'smc_bos_bear',
  'smc_choch_bull',
  'smc_choch_bear',
]);

const SMC_STRUCTURE_MESSAGE_RE = /\b(CHoCH|BOS|1st\s*BOS|CISD|Market\s*Structure)\b/i;

/**
 * Returns true when `tf` represents a high timeframe (>= 1H: 1H, 2H, 4H, 6H, 12H, 1D, 1W, M).
 * Distinguishes uppercase `'M'` / `'1M'` (Monthly) from `'1m'` (1 minute).
 */
export function isHighTimeframe(tf: string | null | undefined): boolean {
  if (!tf) return false;
  const trimmed = tf.trim();
  if (!trimmed) return false;
  if (trimmed === 'M' || trimmed === '1M') return true;
  if (trimmed === '1m' || trimmed === '3m' || trimmed === '5m' || trimmed === '15m' || trimmed === '30m') {
    return false;
  }
  return HIGH_TIMEFRAME_TOKENS.has(trimmed.toLowerCase());
}

/**
 * Returns true when an incoming WebSocket `alert_triggered` record represents a high-timeframe
 * Market Structure Change event.
 */
export function isSmcStructureChangeAlert(
  log: Pick<AlertLogRecord, 'timeframe' | 'eventIds' | 'message'>
): boolean {
  if (!isHighTimeframe(log.timeframe)) return false;
  if (Array.isArray(log.eventIds) && log.eventIds.some((id) => SMC_STRUCTURE_EVENT_IDS.has(id))) {
    return true;
  }
  return typeof log.message === 'string' && SMC_STRUCTURE_MESSAGE_RE.test(log.message);
}

/**
 * Computes normalized pulse intensity [0..1] and beat ripple [0..1) for a subtle 3-beat breathing glow.
 */
export function computeSmcPulseIntensity(
  entry: SmcStructurePulseEntry,
  nowMs: number
): { active: boolean; intensity: number; ripple: number; progress: number } {
  const duration = Math.max(200, entry.durationMs);
  const elapsed = nowMs - entry.startedAtMs;
  if (elapsed < 0 || elapsed >= duration) {
    return { active: false, intensity: 0, ripple: 0, progress: 1 };
  }

  const progress = elapsed / duration;
  const attack = Math.min(1, progress / 0.07);
  const decay = Math.pow(1 - progress, 1.25);
  const wave = 0.22 + 0.78 * Math.pow(Math.sin(progress * Math.PI * 3), 2);
  const intensity = Math.max(0, Math.min(1, attack * decay * wave));
  const ripple = (progress * 3) % 1;
  return { active: true, intensity, ripple, progress };
}

/** Removes expired entries from `map` and returns how many active entries remain. */
export function pruneExpiredSmcPulses(
  map: Map<string, SmcStructurePulseEntry>,
  nowMs: number
): number {
  for (const [id, entry] of map.entries()) {
    if (nowMs >= entry.startedAtMs + entry.durationMs || nowMs < entry.startedAtMs - 1000) {
      map.delete(id);
    }
  }
  return map.size;
}

/**
 * Detects newly added StructureBreak items created by live WebSocket candle updates,
 * filtering out historical bars added by left-edge scroll-back pagination.
 */
export function detectNewLiveStructureBreaks(params: {
  prevIds: ReadonlySet<string>;
  currentBreaks: readonly StructureBreak[];
  latestCandleTimeSec: number;
  intervalSec: number;
}): StructureBreak[] {
  const { prevIds, currentBreaks, latestCandleTimeSec, intervalSec } = params;
  if (currentBreaks.length === 0 || latestCandleTimeSec <= 0) return [];
  const recencyThreshold = latestCandleTimeSec - Math.max(60, intervalSec) * 2;
  const added: StructureBreak[] = [];
  for (const brk of currentBreaks) {
    if (!prevIds.has(brk.id) && brk.endTime >= recencyThreshold) {
      added.push(brk);
    }
  }
  return added;
}

function inferBreakFilters(params: {
  eventIds?: readonly string[];
  direction?: 'bullish' | 'bearish';
  message?: string;
}): {
  tier: 'swing' | 'internal' | null;
  kind: 'CHoCH' | 'BOS' | null;
  direction: 'bull' | 'bear' | null;
} {
  let tier: 'swing' | 'internal' | null = null;
  let kind: 'CHoCH' | 'BOS' | null = null;
  let direction: 'bull' | 'bear' | null =
    params.direction === 'bullish'
      ? 'bull'
      : params.direction === 'bearish'
        ? 'bear'
        : null;

  for (const id of params.eventIds ?? []) {
    if (id.startsWith('swing_')) tier = 'swing';
    else if (id.startsWith('internal_')) tier = 'internal';

    if (id.includes('choch')) kind = 'CHoCH';
    else if (id.includes('bos')) kind = 'BOS';

    if (!direction) {
      if (id.endsWith('_bull')) direction = 'bull';
      else if (id.endsWith('_bear')) direction = 'bear';
    }
  }

  if (params.message) {
    if (!tier) {
      if (/\bSwing\b/i.test(params.message)) tier = 'swing';
      else if (/\bInternal\b/i.test(params.message)) tier = 'internal';
    }
    if (!kind) {
      if (/\bCHoCH\b/i.test(params.message)) kind = 'CHoCH';
      else if (/\bBOS\b/i.test(params.message)) kind = 'BOS';
    }
    if (!direction) {
      if (/\bBull(?:ish)?\b/i.test(params.message)) direction = 'bull';
      else if (/\bBear(?:ish)?\b/i.test(params.message)) direction = 'bear';
    }
  }

  return { tier, kind, direction };
}

function pickLatestBreakIds(list: readonly StructureBreak[], maxCount = 2): string[] {
  if (list.length === 0) return [];
  let maxEnd = -Infinity;
  for (const b of list) {
    if (b.endTime > maxEnd) maxEnd = b.endTime;
  }
  const latest = list.filter((b) => b.endTime === maxEnd);
  return latest.slice(-maxCount).map((b) => b.id);
}

/**
 * Selects visible `StructureBreak` IDs on the active chart that correspond to an incoming
 * high-timeframe WebSocket market structure change event.
 */
export function findMatchingStructureBreakIds(params: {
  structureBreaks: readonly StructureBreak[];
  smcConfig: Pick<SmcConfig, 'showSwingStructure' | 'showInternalStructure'>;
  eventIds?: readonly string[];
  direction?: 'bullish' | 'bearish';
  message?: string;
}): string[] {
  const visible = params.structureBreaks.filter((b) => {
    if (b.tier === 'swing' && !params.smcConfig.showSwingStructure) return false;
    if (b.tier === 'internal' && !params.smcConfig.showInternalStructure) return false;
    return true;
  });
  if (visible.length === 0) return [];

  const filters = inferBreakFilters(params);

  const strict = visible.filter(
    (b) =>
      (!filters.tier || b.tier === filters.tier) &&
      (!filters.kind || b.kind === filters.kind) &&
      (!filters.direction || b.direction === filters.direction)
  );
  if (strict.length > 0) return pickLatestBreakIds(strict);

  const byKindAndDir = visible.filter(
    (b) =>
      (!filters.kind || b.kind === filters.kind) &&
      (!filters.direction || b.direction === filters.direction)
  );
  if (byKindAndDir.length > 0) return pickLatestBreakIds(byKindAndDir);

  if (filters.direction) {
    const byDir = visible.filter((b) => b.direction === filters.direction);
    if (byDir.length > 0) return pickLatestBreakIds(byDir);
  }

  return pickLatestBreakIds(visible, 1);
}
