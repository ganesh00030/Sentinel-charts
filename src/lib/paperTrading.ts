import type {
  PaperAccountState,
  PaperClosedTrade,
  PaperOrder,
  PaperPosition,
  PaperTrailingStopConfig,
  TradeExecutionMarker,
} from '../../shared/types';

export const PAPER_ACCOUNT_STORAGE_KEY = 'sentinel_paper_account_v1';
export const PAPER_ACCOUNT_SCOPED_PREFIX = 'sentinel_paper_account_v2:';
export const DEFAULT_PAPER_BALANCE_USD = 10_000;
export const MAX_PAPER_HISTORY = 200;
export const MAX_PAPER_EXECUTIONS = 200;
export const MAX_PAPER_ORDERS = 100;
export const MAX_PAPER_POSITIONS = 100;
export const MAX_CANCELLED_ORDER_IDS = 200;

export function getPaperAccountStorageKey(userId?: string | null): string | null {
  const clean = typeof userId === 'string' ? userId.trim() : '';
  return clean ? `${PAPER_ACCOUNT_SCOPED_PREFIX}${encodeURIComponent(clean)}` : null;
}

/**
 * Uses the immutable Firebase UID as the primary localStorage scope when available so a
 * backend deploy/SQLite reset that issues a new backend user UUID never orphans local paper trades.
 * Returns null when signed out so guest sessions stay completely isolated and empty.
 */
export function resolvePaperAccountStorageOwner(
  backendUserId?: string | null,
  firebaseUid?: string | null
): string | null {
  const cleanFb = typeof firebaseUid === 'string' ? firebaseUid.trim() : '';
  if (cleanFb) return `fb:${cleanFb}`;
  const cleanUser = typeof backendUserId === 'string' ? backendUserId.trim() : '';
  return cleanUser || null;
}

/**
 * Prevents a freshly initialized blank paper account from overwriting existing cloud orders/history
 * after a deploy before hydration completes. Allows intentional resets (updatedAt > 0 or explicit flag).
 */
export function shouldPersistPaperToWorkspace(
  state: PaperAccountState,
  hydrated: boolean,
  explicitlyReset = false
): boolean {
  if (!hydrated) return false;
  if (explicitlyReset) return true;
  if (hasPaperAccountActivity(state)) return true;
  if (typeof state.resetAt === 'number' && Number.isFinite(state.resetAt) && state.resetAt > 0) {
    return true;
  }
  return typeof state.updatedAt === 'number' && Number.isFinite(state.updatedAt) && state.updatedAt > 0;
}

export function clearLegacyGlobalPaperAccount(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(PAPER_ACCOUNT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function clearPaperAccount(userId?: string | null): void {
  if (typeof window === 'undefined') return;
  const scopedKey = getPaperAccountStorageKey(userId);
  try {
    if (scopedKey) window.localStorage.removeItem(scopedKey);
    window.localStorage.removeItem(PAPER_ACCOUNT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function normalizeResetAt(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.round(raw) : undefined;
}

export function createDefaultPaperAccount(
  startingBalanceUsd = DEFAULT_PAPER_BALANCE_USD,
  updatedAt = 0,
  resetAt?: number
): PaperAccountState {
  const cleanResetAt = normalizeResetAt(resetAt);
  return {
    balanceUsd: startingBalanceUsd,
    startingBalanceUsd,
    positions: [],
    orders: [],
    history: [],
    executions: [],
    ...(cleanResetAt !== undefined ? { resetAt: cleanResetAt } : {}),
    updatedAt,
  };
}

const LEGACY_FULL_EXIT_ID_RE = /^(.+)-exit-\d+(?:-\d+)?$/;
const PARTIAL_EXIT_ID_RE = /-part-exit(?:-\d+)*$/;

/**
 * Maps legacy timestamped full-close execution marker IDs
 * (`<baseId>-exit-<ts>` or `<baseId>-exit-<exitAt>-<nowMs>`) to the deterministic
 * canonical ID `<baseId>-exit`, while leaving partial-close markers
 * (`<baseId>-part-exit-<ts>`), entry markers (`<baseId>-entry`), and unrelated IDs untouched.
 */
export function getCanonicalPaperExecutionKey(id: string): string {
  if (typeof id !== 'string' || !id) return id;
  if (PARTIAL_EXIT_ID_RE.test(id)) return id;
  const match = LEGACY_FULL_EXIT_ID_RE.exec(id);
  if (!match) return id;
  return `${match[1]}-exit`;
}

function dedupeById<T extends { id?: unknown }>(raw: unknown): T[] {
  if (!Array.isArray(raw)) return [];
  const out: T[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = (item as { id?: unknown }).id;
    if (typeof id === 'string' && id) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    out.push(item as T);
  }
  return out;
}

/**
 * Deduplicates paper execution markers by exact ID and canonical full-exit key
 * (`<baseId>-exit`). For collapsed legacy full-exit markers, prefers:
 * 1) an entry whose `execTimeMs` matches the non-partial `history` trade's `closedAt`,
 * 2) an entry already carrying the canonical `<baseId>-exit` ID,
 * 3) for colliding legacy IDs, the earliest valid `execTimeMs` (ties broken by first-seen
 *    order so `primary` wins).
 * Rewrites winning full-exit markers to `<baseId>-exit`, sorts newest-first by `execTimeMs`,
 * and caps at `limit`.
 */
export function dedupePaperExecutions(
  raw: readonly TradeExecutionMarker[],
  history?: readonly PaperClosedTrade[],
  limit = MAX_PAPER_EXECUTIONS
): TradeExecutionMarker[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];

  const closedAtByTradeId = new Map<string, number>();
  if (Array.isArray(history)) {
    for (const h of history) {
      if (!h || h.partial === true || typeof h.id !== 'string' || !h.id) continue;
      if (typeof h.closedAt === 'number' && Number.isFinite(h.closedAt) && h.closedAt > 0) {
        if (!closedAtByTradeId.has(h.id)) {
          closedAtByTradeId.set(h.id, h.closedAt);
        }
      }
    }
  }

  const byKey = new Map<
    string,
    { marker: TradeExecutionMarker; matchesHistory: boolean; isCanonical: boolean }
  >();

  for (const item of raw) {
    if (!item || typeof item.id !== 'string' || !item.id) continue;
    const isPaperFullExit =
      item.action === 'exit' && (!item.broker || item.broker === 'paper');
    const canonicalKey = isPaperFullExit ? getCanonicalPaperExecutionKey(item.id) : item.id;
    const isCanonicalFullExit =
      isPaperFullExit && canonicalKey.endsWith('-exit') && !PARTIAL_EXIT_ID_RE.test(canonicalKey);
    const baseTradeId = isCanonicalFullExit ? canonicalKey.slice(0, -'-exit'.length) : '';
    const targetClosedAt = baseTradeId ? closedAtByTradeId.get(baseTradeId) : undefined;
    const matchesHistory =
      typeof targetClosedAt === 'number' && item.execTimeMs === targetClosedAt;
    const isCanonical = item.id === canonicalKey;
    const normalized: TradeExecutionMarker =
      isCanonicalFullExit && item.id !== canonicalKey
        ? { ...item, id: canonicalKey }
        : item;

    const existing = byKey.get(canonicalKey);
    if (!existing) {
      byKey.set(canonicalKey, { marker: normalized, matchesHistory, isCanonical });
      continue;
    }

    if (!isCanonicalFullExit) {
      continue;
    }

    const existingMatches = existing.matchesHistory;
    const replace =
      (matchesHistory && !existingMatches) ||
      (matchesHistory === existingMatches && isCanonical && !existing.isCanonical) ||
      (matchesHistory === existingMatches &&
        !isCanonical &&
        !existing.isCanonical &&
        Number.isFinite(normalized.execTimeMs) &&
        normalized.execTimeMs > 0 &&
        (!Number.isFinite(existing.marker.execTimeMs) ||
          existing.marker.execTimeMs <= 0 ||
          normalized.execTimeMs < existing.marker.execTimeMs));

    if (replace) {
      byKey.set(canonicalKey, { marker: normalized, matchesHistory, isCanonical });
    }
  }

  return Array.from(byKey.values(), (v) => v.marker)
    .sort((a, b) => (b.execTimeMs || 0) - (a.execTimeMs || 0))
    .slice(0, limit);
}

function sanitizePaperExecutions(
  raw: unknown,
  history?: readonly PaperClosedTrade[]
): TradeExecutionMarker[] {
  if (!Array.isArray(raw)) return [];
  const out: TradeExecutionMarker[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<TradeExecutionMarker>;
    if (
      typeof rec.id !== 'string' ||
      typeof rec.symbol !== 'string' ||
      (rec.side !== 'Buy' && rec.side !== 'Sell') ||
      typeof rec.qty !== 'number' ||
      !Number.isFinite(rec.qty) ||
      rec.qty <= 0 ||
      typeof rec.price !== 'number' ||
      !Number.isFinite(rec.price) ||
      rec.price <= 0 ||
      typeof rec.execTimeMs !== 'number' ||
      !Number.isFinite(rec.execTimeMs)
    ) {
      continue;
    }
    out.push({
      id: rec.id,
      broker: 'paper',
      symbol: rec.symbol,
      side: rec.side,
      action: rec.action === 'exit' ? 'exit' : 'entry',
      qty: rec.qty,
      price: rec.price,
      execTimeMs: rec.execTimeMs,
      orderType: rec.orderType,
      reason: rec.reason,
      pnlUsd: typeof rec.pnlUsd === 'number' && Number.isFinite(rec.pnlUsd) ? rec.pnlUsd : undefined,
      sourceDrawingId: typeof rec.sourceDrawingId === 'string' ? rec.sourceDrawingId : undefined,
    });
  }
  return dedupePaperExecutions(out, history, MAX_PAPER_EXECUTIONS);
}

export function sanitizeCancelledOrderIds(
  raw: unknown,
  limit = MAX_CANCELLED_ORDER_IDS
): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const entries: Array<[string, number]> = [];
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const cleanId = typeof key === 'string' ? key.trim().slice(0, 96) : '';
    if (!cleanId) continue;
    if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) continue;
    entries.push([cleanId, Math.round(val)]);
  }
  if (entries.length === 0) return undefined;
  entries.sort((a, b) => b[1] - a[1]);
  const out: Record<string, number> = {};
  for (const [id, ts] of entries.slice(0, limit)) {
    out[id] = ts;
  }
  return out;
}

export function mergeCancelledOrderIds(
  primary?: Record<string, number> | null,
  secondary?: Record<string, number> | null,
  limit = MAX_CANCELLED_ORDER_IDS
): Record<string, number> | undefined {
  const merged = new Map<string, number>();
  for (const src of [primary, secondary]) {
    if (!src || typeof src !== 'object') continue;
    for (const [id, ts] of Object.entries(src)) {
      const cleanId = typeof id === 'string' ? id.trim().slice(0, 96) : '';
      if (!cleanId || typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) continue;
      const rounded = Math.round(ts);
      const prev = merged.get(cleanId) ?? 0;
      if (rounded > prev) merged.set(cleanId, rounded);
    }
  }
  if (merged.size === 0) return undefined;
  const sorted = Array.from(merged.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit);
  const out: Record<string, number> = {};
  for (const [id, ts] of sorted) {
    out[id] = ts;
  }
  return out;
}

function recordCancelledOrderIds(
  existing: Record<string, number> | undefined,
  ids: readonly string[],
  cancelledAtMs: number
): Record<string, number> | undefined {
  if (ids.length === 0) return existing;
  const addition: Record<string, number> = {};
  const ts = Math.max(1, Math.round(cancelledAtMs));
  for (const id of ids) {
    if (typeof id === 'string' && id.trim()) {
      addition[id.trim().slice(0, 96)] = ts;
    }
  }
  return mergeCancelledOrderIds(addition, existing, MAX_CANCELLED_ORDER_IDS);
}

export function sanitizePaperAccountState(raw: unknown): PaperAccountState {
  if (!raw || typeof raw !== 'object') return createDefaultPaperAccount();
  const parsed = raw as Partial<PaperAccountState>;
  const cancelledOrderIds = sanitizeCancelledOrderIds(parsed.cancelledOrderIds);
  const resetAt = normalizeResetAt(parsed.resetAt);
  const positions = dedupeById<PaperPosition>(parsed.positions);
  const orders = dedupeById<PaperOrder>(parsed.orders);
  const history = dedupeById<PaperClosedTrade>(parsed.history);
  return {
    balanceUsd:
      typeof parsed.balanceUsd === 'number' && Number.isFinite(parsed.balanceUsd)
        ? parsed.balanceUsd
        : DEFAULT_PAPER_BALANCE_USD,
    startingBalanceUsd:
      typeof parsed.startingBalanceUsd === 'number' &&
      Number.isFinite(parsed.startingBalanceUsd) &&
      parsed.startingBalanceUsd > 0
        ? parsed.startingBalanceUsd
        : DEFAULT_PAPER_BALANCE_USD,
    positions,
    orders,
    history,
    executions: sanitizePaperExecutions(parsed.executions, history),
    ...(cancelledOrderIds ? { cancelledOrderIds } : {}),
    ...(resetAt !== undefined ? { resetAt } : {}),
    updatedAt:
      typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt) && parsed.updatedAt >= 0
        ? parsed.updatedAt
        : 0,
  };
}

export function hasPaperAccountActivity(state: PaperAccountState): boolean {
  return (
    state.positions.length > 0 ||
    state.orders.length > 0 ||
    state.history.length > 0 ||
    (state.executions?.length ?? 0) > 0 ||
    Math.abs(state.balanceUsd - state.startingBalanceUsd) > 1e-6
  );
}

export function isBlankResetPaperAccount(state: PaperAccountState): boolean {
  return (
    state.positions.length === 0 &&
    state.orders.length === 0 &&
    state.history.length === 0 &&
    (state.executions?.length ?? 0) === 0 &&
    Math.abs(state.balanceUsd - state.startingBalanceUsd) <= 1e-6
  );
}

/**
 * Deduplicates closed paper trades by `id`, preserving the strictly earlier valid positive
 * `closedAt` when both sides contain the same closed trade (prevents a stale offline device
 * that prematurely re-closed a trade on open from overwriting the real historical exit candle).
 * Sorts newest-first by `closedAt` and caps at `limit`.
 */
export function mergePaperHistoryById(
  primary: readonly PaperClosedTrade[],
  secondary: readonly PaperClosedTrade[],
  limit = MAX_PAPER_HISTORY
): PaperClosedTrade[] {
  const byId = new Map<string, PaperClosedTrade>();
  const insertOrPreferEarlierClose = (item: PaperClosedTrade) => {
    if (!item || typeof item.id !== 'string' || !item.id) return;
    const existing = byId.get(item.id);
    if (!existing) {
      byId.set(item.id, item);
      return;
    }
    const existingClosedAt =
      typeof existing.closedAt === 'number' && Number.isFinite(existing.closedAt) && existing.closedAt > 0
        ? existing.closedAt
        : Number.POSITIVE_INFINITY;
    const candidateClosedAt =
      typeof item.closedAt === 'number' && Number.isFinite(item.closedAt) && item.closedAt > 0
        ? item.closedAt
        : Number.POSITIVE_INFINITY;
    if (candidateClosedAt < existingClosedAt) {
      byId.set(item.id, item);
    }
  };
  for (const item of primary) insertOrPreferEarlierClose(item);
  for (const item of secondary) insertOrPreferEarlierClose(item);
  return Array.from(byId.values())
    .sort((a, b) => (b.closedAt || 0) - (a.closedAt || 0))
    .slice(0, limit);
}

/**
 * Deduplicates execution markers by exact ID and canonical full-exit key
 * (`<baseId>-exit`), sorts newest-first by `execTimeMs`, and caps at `limit`.
 */
export function mergePaperExecutionsById(
  primary: readonly TradeExecutionMarker[],
  secondary: readonly TradeExecutionMarker[],
  limit = MAX_PAPER_EXECUTIONS,
  history?: readonly PaperClosedTrade[]
): TradeExecutionMarker[] {
  return dedupePaperExecutions([...primary, ...secondary], history, limit);
}

function mergeOpenPositionPair(primary: PaperPosition, secondary: PaperPosition): PaperPosition {
  let changed = false;
  let takeProfit = primary.takeProfit;
  let takeProfitUpdatedAt = primary.takeProfitUpdatedAt;
  let stopLoss = primary.stopLoss;
  let stopLossUpdatedAt = primary.stopLossUpdatedAt;
  let trailingStop = primary.trailingStop;

  const primTpTs = primary.takeProfitUpdatedAt ?? 0;
  const secTpTs = secondary.takeProfitUpdatedAt ?? 0;
  if (secTpTs > primTpTs) {
    takeProfit = secondary.takeProfit;
    takeProfitUpdatedAt = secondary.takeProfitUpdatedAt;
    changed = true;
  }

  const primSlTs = primary.stopLossUpdatedAt ?? 0;
  const secSlTs = secondary.stopLossUpdatedAt ?? 0;
  if (secSlTs > primSlTs) {
    stopLoss = secondary.stopLoss;
    stopLossUpdatedAt = secondary.stopLossUpdatedAt;
    changed = true;
  }

  if (
    primary.trailingStop &&
    secondary.trailingStop?.activated === true &&
    primary.trailingStop.activated !== true
  ) {
    trailingStop = { ...primary.trailingStop, activated: true };
    changed = true;
  }

  if (!changed) return primary;

  const next: PaperPosition = {
    ...primary,
    takeProfit,
    stopLoss,
  };
  if (takeProfitUpdatedAt !== undefined) {
    next.takeProfitUpdatedAt = takeProfitUpdatedAt;
  } else {
    delete next.takeProfitUpdatedAt;
  }
  if (stopLossUpdatedAt !== undefined) {
    next.stopLossUpdatedAt = stopLossUpdatedAt;
  } else {
    delete next.stopLossUpdatedAt;
  }
  if (trailingStop !== undefined) {
    next.trailingStop = trailingStop;
  }
  return next;
}

function canonicalizeValue(value: unknown): unknown {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return value === 0 ? 0 : value;
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    const val = obj[key];
    if (val === undefined) continue;
    sorted[key] = canonicalizeValue(val);
  }
  return sorted;
}

function sortItemsForComparison<T>(items: readonly T[] | undefined): T[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  return [...items].sort((a, b) => {
    const aid =
      a && typeof a === 'object' && typeof (a as { id?: unknown }).id === 'string'
        ? (a as { id: string }).id
        : '';
    const bid =
      b && typeof b === 'object' && typeof (b as { id?: unknown }).id === 'string'
        ? (b as { id: string }).id
        : '';
    if (aid !== bid) return aid < bid ? -1 : 1;
    const as = JSON.stringify(canonicalizeValue(a));
    const bs = JSON.stringify(canonicalizeValue(b));
    return as < bs ? -1 : as > bs ? 1 : 0;
  });
}

/**
 * Checks structural equality between two paper accounts while ignoring `updatedAt`
 * and array/object key ordering. Compares raw `executions` IDs as well so legacy
 * non-canonical/duplicate exit markers are detected as different from healed state.
 */
export function arePaperAccountsEquivalent(
  a: PaperAccountState,
  b: PaperAccountState
): boolean {
  if (!a || !b) return false;
  if (
    Math.abs((a.balanceUsd ?? 0) - (b.balanceUsd ?? 0)) > 1e-9 ||
    Math.abs((a.startingBalanceUsd ?? 0) - (b.startingBalanceUsd ?? 0)) > 1e-9
  ) {
    return false;
  }
  const payloadA = {
    resetAt: normalizeResetAt(a.resetAt) ?? 0,
    positions: sortItemsForComparison(a.positions),
    orders: sortItemsForComparison(a.orders),
    history: sortItemsForComparison(a.history),
    executions: sortItemsForComparison(a.executions),
    cancelledOrderIds:
      a.cancelledOrderIds && Object.keys(a.cancelledOrderIds).length > 0
        ? a.cancelledOrderIds
        : null,
  };
  const payloadB = {
    resetAt: normalizeResetAt(b.resetAt) ?? 0,
    positions: sortItemsForComparison(b.positions),
    orders: sortItemsForComparison(b.orders),
    history: sortItemsForComparison(b.history),
    executions: sortItemsForComparison(b.executions),
    cancelledOrderIds:
      b.cancelledOrderIds && Object.keys(b.cancelledOrderIds).length > 0
        ? b.cancelledOrderIds
        : null,
  };
  return (
    JSON.stringify(canonicalizeValue(payloadA)) === JSON.stringify(canonicalizeValue(payloadB))
  );
}

/**
 * Deterministically merges a `secondary` paper account snapshot into `primary`:
 * - Unions `orders` and open `positions` by ID (with `primary` winning on matching IDs,
 *   except per-field TP/SL edits with newer `*UpdatedAt` and monotonic trailing stop
 *   activation) so concurrent multi-device order placements or edits are preserved.
 * - Excludes orders recorded in `cancelledOrderIds` (explicit single/bulk/OCO cancellations) and
 *   orders/positions already filled or fully closed (`partial !== true`).
 * - Unions `history` and `executions` by ID (and canonical full-exit key `<baseId>-exit`)
 *   so closed trades or execution arrows are never lost or duplicated.
 * - Only adjusts `balanceUsd` for secondary closed trades whose position/order was still
 *   open in `primary` (never double-counting PnL for older truncated history rows).
 */
export function reconcilePaperAccountState(
  primaryRaw: PaperAccountState,
  secondaryRaw: PaperAccountState
): PaperAccountState {
  const primary = sanitizePaperAccountState(primaryRaw);
  const secondary = sanitizePaperAccountState(secondaryRaw);

  // Strict reset epoch dominance: never resurrect pre-reset positions/orders/history/executions
  // from an older generation into a newer reset generation (even after new trades open post-reset).
  const primaryResetAt = normalizeResetAt(primary.resetAt) ?? 0;
  const secondaryResetAt = normalizeResetAt(secondary.resetAt) ?? 0;
  if (primaryResetAt > secondaryResetAt) {
    return primary;
  }
  if (secondaryResetAt > primaryResetAt) {
    return secondary;
  }

  const mergedHistory = mergePaperHistoryById(
    primary.history,
    secondary.history,
    MAX_PAPER_HISTORY
  );
  const mergedExecutions = mergePaperExecutionsById(
    primary.executions ?? [],
    secondary.executions ?? [],
    MAX_PAPER_EXECUTIONS,
    mergedHistory
  );
  const mergedCancelled = mergeCancelledOrderIds(
    primary.cancelledOrderIds,
    secondary.cancelledOrderIds,
    MAX_CANCELLED_ORDER_IDS
  );

  const primaryHistoryIds = new Set(primary.history.map((h) => h.id));
  const secondaryFullCloseById = new Map<string, PaperClosedTrade>();
  for (const h of secondary.history) {
    if (h.partial !== true && !primaryHistoryIds.has(h.id)) {
      secondaryFullCloseById.set(h.id, h);
    }
  }

  const secondaryPosById = new Map<string, PaperPosition>();
  for (const pos of secondary.positions) {
    if (pos && typeof pos.id === 'string' && pos.id && !secondaryPosById.has(pos.id)) {
      secondaryPosById.set(pos.id, pos);
    }
  }

  let balanceAdjustment = 0;
  const closedPosIds = new Set<string>();
  const primaryPositions: PaperPosition[] = [];
  for (const pos of primary.positions) {
    const closedInSecondary = secondaryFullCloseById.get(pos.id);
    if (closedInSecondary) {
      balanceAdjustment += closedInSecondary.pnlUsd;
      closedPosIds.add(pos.id);
      continue;
    }
    const secPos = secondaryPosById.get(pos.id);
    primaryPositions.push(secPos ? mergeOpenPositionPair(pos, secPos) : pos);
  }

  const mergedFullClosedIds = new Set<string>();
  for (const h of mergedHistory) {
    if (h.partial !== true) mergedFullClosedIds.add(h.id);
  }

  const primaryPosIds = new Set(primary.positions.map((p) => p.id));
  let oldestPrimaryClosedAt = 0;
  if (primary.history.length >= MAX_PAPER_HISTORY) {
    let minClosed = Number.POSITIVE_INFINITY;
    for (const h of primary.history) {
      if (typeof h.closedAt === 'number' && Number.isFinite(h.closedAt) && h.closedAt > 0 && h.closedAt < minClosed) {
        minClosed = h.closedAt;
      }
    }
    if (Number.isFinite(minClosed)) oldestPrimaryClosedAt = minClosed;
  }

  const remainingPositions: PaperPosition[] = [...primaryPositions];
  const seenPosIds = new Set(remainingPositions.map((p) => p.id));
  for (const pos of secondary.positions) {
    if (!pos || typeof pos.id !== 'string' || !pos.id) continue;
    if (seenPosIds.has(pos.id) || primaryPosIds.has(pos.id)) continue;
    if (mergedFullClosedIds.has(pos.id)) continue;
    if (oldestPrimaryClosedAt > 0 && pos.openedAt > 0 && pos.openedAt < oldestPrimaryClosedAt) {
      continue;
    }
    seenPosIds.add(pos.id);
    remainingPositions.push(pos);
  }

  const activeOrClosedIds = new Set<string>(mergedFullClosedIds);
  for (const pos of remainingPositions) activeOrClosedIds.add(pos.id);

  let oldestPrimaryCancelledAt = 0;
  if (primary.cancelledOrderIds && Object.keys(primary.cancelledOrderIds).length >= MAX_CANCELLED_ORDER_IDS) {
    let minCancel = Number.POSITIVE_INFINITY;
    for (const ts of Object.values(primary.cancelledOrderIds)) {
      if (ts > 0 && ts < minCancel) minCancel = ts;
    }
    if (Number.isFinite(minCancel)) oldestPrimaryCancelledAt = minCancel;
  }

  const combinedOrders: PaperOrder[] = [];
  const seenOrderIds = new Set<string>();
  for (const ord of primary.orders) {
    if (!ord || typeof ord.id !== 'string' || !ord.id || seenOrderIds.has(ord.id)) continue;
    seenOrderIds.add(ord.id);
    combinedOrders.push(ord);
  }
  const primaryOrderIds = new Set(seenOrderIds);
  for (const ord of secondary.orders) {
    if (!ord || typeof ord.id !== 'string' || !ord.id || seenOrderIds.has(ord.id)) continue;
    if (
      !primaryOrderIds.has(ord.id) &&
      oldestPrimaryCancelledAt > 0 &&
      ord.createdAt > 0 &&
      ord.createdAt < oldestPrimaryCancelledAt
    ) {
      continue;
    }
    seenOrderIds.add(ord.id);
    combinedOrders.push(ord);
  }

  const remainingOrders = combinedOrders.filter((ord) => {
    if (activeOrClosedIds.has(ord.id)) {
      const closedInSecondary = secondaryFullCloseById.get(ord.id);
      if (closedInSecondary && !closedPosIds.has(ord.id)) {
        balanceAdjustment += closedInSecondary.pnlUsd;
        closedPosIds.add(ord.id);
      }
      return false;
    }
    const cancelledAt = mergedCancelled?.[ord.id];
    if (typeof cancelledAt === 'number' && cancelledAt >= (ord.createdAt || 0)) {
      return false;
    }
    return true;
  });

  const nextBalanceUsd =
    balanceAdjustment !== 0
      ? Math.max(0, primary.balanceUsd + balanceAdjustment)
      : primary.balanceUsd;

  return {
    ...primary,
    balanceUsd: nextBalanceUsd,
    positions: remainingPositions.slice(0, MAX_PAPER_POSITIONS),
    orders: remainingOrders.slice(0, MAX_PAPER_ORDERS),
    history: mergedHistory,
    executions: mergedExecutions,
    ...(mergedCancelled ? { cancelledOrderIds: mergedCancelled } : {}),
    ...(primaryResetAt > 0 ? { resetAt: primaryResetAt } : {}),
    updatedAt: Math.max(primary.updatedAt ?? 0, secondary.updatedAt ?? 0),
  };
}

function didMergeChangeRemote(merged: PaperAccountState, rawRemote: PaperAccountState): boolean {
  return !arePaperAccountsEquivalent(merged, rawRemote);
}

/**
 * Merges local and cloud paper accounts without letting a fresh blank device wipe out
 * active desktop/mobile orders, positions, or trade history, and preserves active orders,
 * closed trades, and execution markers across concurrent edits or compacted snapshots by ID union.
 */
export function resolveMergedPaperAccount(
  local: PaperAccountState,
  remote: PaperAccountState | null | undefined
): { state: PaperAccountState; shouldPushLocalToCloud: boolean } {
  if (!remote) {
    return {
      state: local,
      shouldPushLocalToCloud: hasPaperAccountActivity(local),
    };
  }

  const cleanLocal = sanitizePaperAccountState(local);
  const cleanRemote = sanitizePaperAccountState(remote);
  const localActive = hasPaperAccountActivity(cleanLocal);
  const remoteActive = hasPaperAccountActivity(cleanRemote);
  const localTs = cleanLocal.updatedAt ?? 0;
  const remoteTs = cleanRemote.updatedAt ?? 0;
  const localResetAt = normalizeResetAt(cleanLocal.resetAt) ?? 0;
  const remoteResetAt = normalizeResetAt(cleanRemote.resetAt) ?? 0;

  // Newer explicit reset epoch always wins cleanly, even after post-reset auto-trades have opened
  // or when the stale offline device still has older open positions/orders/history in localStorage.
  if (remoteResetAt > localResetAt) {
    const healedRemote = didMergeChangeRemote(cleanRemote, remote);
    return {
      state: healedRemote ? { ...cleanRemote, updatedAt: Math.max(remoteTs, localTs) + 1 } : cleanRemote,
      shouldPushLocalToCloud: healedRemote,
    };
  }
  if (localResetAt > remoteResetAt) {
    return {
      state: cleanLocal,
      shouldPushLocalToCloud: true,
    };
  }

  if (remoteActive && !localActive && localTs === 0) {
    const healedRemote = didMergeChangeRemote(cleanRemote, remote);
    return {
      state: healedRemote ? { ...cleanRemote, updatedAt: remoteTs + 1 } : cleanRemote,
      shouldPushLocalToCloud: healedRemote,
    };
  }
  if (localActive && !remoteActive && remoteTs === 0) {
    return {
      state: { ...cleanLocal, updatedAt: localTs || Date.now() },
      shouldPushLocalToCloud: true,
    };
  }
  if (remoteTs > localTs) {
    // Explicit blank reset on a newer device should clear state cleanly
    if (isBlankResetPaperAccount(cleanRemote)) {
      return { state: cleanRemote, shouldPushLocalToCloud: false };
    }
    const merged = reconcilePaperAccountState(cleanRemote, cleanLocal);
    const changedRemote = didMergeChangeRemote(merged, remote);
    return {
      state: changedRemote ? { ...merged, updatedAt: Math.max(remoteTs, localTs) + 1 } : merged,
      shouldPushLocalToCloud: changedRemote,
    };
  }
  if (remoteTs === localTs) {
    const merged = reconcilePaperAccountState(cleanLocal, cleanRemote);
    const changedRemote = didMergeChangeRemote(merged, remote);
    return {
      state: changedRemote ? { ...merged, updatedAt: Math.max(remoteTs, localTs) + 1 } : merged,
      shouldPushLocalToCloud: changedRemote,
    };
  }
  // Local timestamp is newer: honor explicit local blank reset
  if (isBlankResetPaperAccount(cleanLocal)) {
    return { state: cleanLocal, shouldPushLocalToCloud: true };
  }
  const merged = reconcilePaperAccountState(cleanLocal, cleanRemote);
  return { state: merged, shouldPushLocalToCloud: true };
}

export function loadPaperAccount(userId?: string | null): PaperAccountState {
  const scopedKey = getPaperAccountStorageKey(userId);
  if (!scopedKey || typeof window === 'undefined') return createDefaultPaperAccount();
  try {
    const raw = window.localStorage.getItem(scopedKey);
    if (!raw) return createDefaultPaperAccount();
    return sanitizePaperAccountState(JSON.parse(raw));
  } catch {
    return createDefaultPaperAccount();
  }
}

export function savePaperAccount(state: PaperAccountState, userId?: string | null): void {
  const scopedKey = getPaperAccountStorageKey(userId);
  if (!scopedKey || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(scopedKey, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function computePaperPositionPnl(pos: PaperPosition, markPrice: number): number {
  if (!Number.isFinite(markPrice) || markPrice <= 0) return 0;
  const diff = pos.side === 'Buy' ? markPrice - pos.entryPrice : pos.entryPrice - markPrice;
  return diff * pos.qty;
}

export function resolvePaperPositionMarkPrice(
  pos: Pick<PaperPosition, 'symbol' | 'entryPrice'>,
  currentPricesBySymbol?: Record<string, number>,
  activeSymbol?: string,
  activeMarkPrice?: number
): number {
  const mappedPrice = currentPricesBySymbol?.[pos.symbol];
  if (typeof mappedPrice === 'number' && Number.isFinite(mappedPrice) && mappedPrice > 0) {
    return mappedPrice;
  }
  if (
    activeSymbol &&
    pos.symbol === activeSymbol &&
    typeof activeMarkPrice === 'number' &&
    Number.isFinite(activeMarkPrice) &&
    activeMarkPrice > 0
  ) {
    return activeMarkPrice;
  }
  return pos.entryPrice;
}

export function computePaperPortfolioUnrealizedPnl(
  positions: readonly PaperPosition[],
  currentPricesBySymbol?: Record<string, number>,
  activeSymbol?: string,
  activeMarkPrice?: number
): number {
  let total = 0;
  for (const pos of positions) {
    const mark = resolvePaperPositionMarkPrice(
      pos,
      currentPricesBySymbol,
      activeSymbol,
      activeMarkPrice
    );
    total += computePaperPositionPnl(pos, mark);
  }
  return total;
}

export function sanitizeBracketLevels(
  side: 'Buy' | 'Sell',
  entryPrice: number,
  takeProfit: number | null,
  stopLoss: number | null,
  livePrice?: number
): { takeProfit: number | null; stopLoss: number | null } {
  const hasLive = typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0;
  const tpRef = hasLive
    ? side === 'Buy'
      ? Math.min(entryPrice, livePrice!)
      : Math.max(entryPrice, livePrice!)
    : entryPrice;
  const slRef = hasLive
    ? side === 'Buy'
      ? Math.max(entryPrice, livePrice!)
      : Math.min(entryPrice, livePrice!)
    : entryPrice;

  const validTp =
    takeProfit !== null &&
    Number.isFinite(takeProfit) &&
    takeProfit > 0 &&
    (side === 'Buy' ? takeProfit > tpRef : takeProfit < tpRef)
      ? takeProfit
      : null;

  const validSl =
    stopLoss !== null &&
    Number.isFinite(stopLoss) &&
    stopLoss > 0 &&
    (side === 'Buy' ? stopLoss < slRef : stopLoss > slRef)
      ? stopLoss
      : null;

  return { takeProfit: validTp, stopLoss: validSl };
}

function countStepDecimals(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 6;
  const str = step.toExponential();
  const expIdx = str.indexOf('e-');
  if (expIdx >= 0) {
    const exp = Number(str.slice(expIdx + 2));
    return Number.isFinite(exp) ? Math.min(8, exp) : 6;
  }
  const fixed = String(step);
  const dot = fixed.indexOf('.');
  return dot >= 0 ? Math.min(8, fixed.length - dot - 1) : 0;
}

export function roundQtyToStep(qty: number, qtyStep = 0.0001): number {
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  const safeStep = Number.isFinite(qtyStep) && qtyStep > 0 ? qtyStep : 0.0001;
  const decimals = countStepDecimals(safeStep);
  const floored = Math.floor(qty / safeStep + 1e-9) * safeStep;
  return Number(floored.toFixed(decimals));
}

export function canPlacePostOnlyLimitOrder(
  side: 'Buy' | 'Sell',
  limitPrice: number,
  livePrice?: number
): boolean {
  if (typeof livePrice !== 'number' || !Number.isFinite(livePrice) || livePrice <= 0) {
    return true;
  }
  return side === 'Buy' ? limitPrice < livePrice : limitPrice > livePrice;
}

export function sanitizeTrailingStopConfig(
  raw: PaperTrailingStopConfig | null | undefined
): PaperTrailingStopConfig | undefined {
  if (!raw || !Number.isFinite(raw.callbackDist) || raw.callbackDist <= 0) {
    return undefined;
  }
  const activationPrice =
    typeof raw.activationPrice === 'number' &&
    Number.isFinite(raw.activationPrice) &&
    raw.activationPrice > 0
      ? raw.activationPrice
      : undefined;
  const stepSize =
    typeof raw.stepSize === 'number' && Number.isFinite(raw.stepSize) && raw.stepSize > 0
      ? raw.stepSize
      : undefined;
  const activated = activationPrice === undefined ? true : Boolean(raw.activated);
  return {
    callbackDist: raw.callbackDist,
    ...(activationPrice !== undefined ? { activationPrice } : {}),
    ...(stepSize !== undefined ? { stepSize } : {}),
    activated,
  };
}

/**
 * Ratchets a position's Stop Loss monotonically using its stepped trailing stop config.
 * Evaluates strictly against the favorable price extreme (high for Long, low for Short)
 * and never loosens an existing Stop Loss.
 */
export function applyTrailingStopRatchet(
  pos: PaperPosition,
  marketHigh: number,
  marketLow = marketHigh,
  nowMs = Date.now()
): { position: PaperPosition; changed: boolean } {
  const cfg = pos.trailingStop;
  if (!cfg || !Number.isFinite(cfg.callbackDist) || cfg.callbackDist <= 0) {
    return { position: pos, changed: false };
  }
  const extremePrice = pos.side === 'Buy' ? marketHigh : marketLow;
  if (!Number.isFinite(extremePrice) || extremePrice <= 0) {
    return { position: pos, changed: false };
  }

  let isActivated = cfg.activationPrice === undefined || cfg.activated === true;
  if (!isActivated && cfg.activationPrice !== undefined) {
    if (
      (pos.side === 'Buy' && extremePrice >= cfg.activationPrice) ||
      (pos.side === 'Sell' && extremePrice <= cfg.activationPrice)
    ) {
      isActivated = true;
    }
  }

  if (!isActivated) {
    return { position: pos, changed: false };
  }

  let candidateSl =
    pos.side === 'Buy'
      ? extremePrice - cfg.callbackDist
      : extremePrice + cfg.callbackDist;

  if (!Number.isFinite(candidateSl) || candidateSl <= 0) {
    return { position: pos, changed: false };
  }

  const currentSl = pos.stopLoss;
  if (cfg.stepSize && Number.isFinite(cfg.stepSize) && cfg.stepSize > 0) {
    const step = cfg.stepSize;
    if (currentSl !== null && Number.isFinite(currentSl)) {
      if (pos.side === 'Buy') {
        const delta = candidateSl - currentSl;
        if (delta < step - 1e-12) {
          candidateSl = currentSl;
        } else {
          const steps = Math.floor((delta + 1e-12) / step);
          candidateSl = currentSl + steps * step;
        }
      } else {
        const delta = currentSl - candidateSl;
        if (delta < step - 1e-12) {
          candidateSl = currentSl;
        } else {
          const steps = Math.floor((delta + 1e-12) / step);
          candidateSl = currentSl - steps * step;
        }
      }
    } else {
      candidateSl =
        pos.side === 'Buy'
          ? Math.floor(candidateSl / step) * step
          : Math.ceil(candidateSl / step) * step;
    }
  }

  let slUpdated = false;
  let nextSl = currentSl;
  if (currentSl === null || !Number.isFinite(currentSl)) {
    nextSl = candidateSl;
    slUpdated = true;
  } else if (pos.side === 'Buy' && candidateSl > currentSl + 1e-12) {
    nextSl = candidateSl;
    slUpdated = true;
  } else if (pos.side === 'Sell' && candidateSl < currentSl - 1e-12) {
    nextSl = candidateSl;
    slUpdated = true;
  }

  const activationChanged = cfg.activated !== true;
  if (!slUpdated && !activationChanged) {
    return { position: pos, changed: false };
  }

  const nextPos: PaperPosition = {
    ...pos,
    stopLoss: nextSl,
    trailingStop: {
      ...cfg,
      activated: true,
    },
    ...(slUpdated ? { stopLossUpdatedAt: Math.max(nowMs, pos.openedAt) } : {}),
  };
  return { position: nextPos, changed: true };
}

export function hasActivePaperSymbol(account: PaperAccountState, symbol: string): boolean {
  const clean = symbol.trim().toUpperCase();
  if (!clean) return false;
  if (
    account.positions.some(
      (p) => p.symbol.trim().toUpperCase() === clean && Number.isFinite(p.qty) && p.qty > 0
    )
  ) {
    return true;
  }
  return account.orders.some(
    (o) =>
      o.symbol.trim().toUpperCase() === clean &&
      !o.reduceOnly &&
      Number.isFinite(o.qty) &&
      o.qty > 0
  );
}

export function placePaperOrder(
  account: PaperAccountState,
  input: {
    id: string;
    symbol: string;
    side: 'Buy' | 'Sell';
    orderType: 'Market' | 'Limit' | 'Stop';
    qty: number;
    entryPrice: number;
    livePrice?: number;
    leverage: number;
    takeProfit: number | null;
    stopLoss: number | null;
    trailingStop?: PaperTrailingStopConfig;
    postOnly?: boolean;
    reduceOnly?: boolean;
    ocoGroupId?: string;
    sourceDrawingId?: string;
    rejectIfSymbolOpen?: boolean;
    rejectInvalidBrackets?: boolean;
    maxOpenPositions?: number;
    nowMs?: number;
    expiresAtMs?: number;
    entrySource?: string;
    timeframe?: PaperOrder['timeframe'];
    cancelOnTpHit?: boolean;
    cancelOnOppositeBreak?: boolean;
    isAutoTrade?: boolean;
    strategyTag?: string;
    initialRiskDist?: number;
    breakevenTriggerPrice?: number;
    breakevenStopPrice?: number;
  }
): PaperAccountState {
  if (!Number.isFinite(input.qty) || input.qty <= 0) {
    return account;
  }
  // Never insert duplicate order/position IDs (prevents cross-device alert double-fills & closed/cancelled re-entry)
  if (
    account.positions.some((p) => p.id === input.id) ||
    account.orders.some((o) => o.id === input.id) ||
    account.history.some((h) => h.partial !== true && h.id === input.id) ||
    Boolean(
      account.cancelledOrderIds &&
        Object.prototype.hasOwnProperty.call(account.cancelledOrderIds, input.id)
    )
  ) {
    return account;
  }
  // Auto-trade guard: block duplicate entries on tickers that already have an open position or working entry order
  if (!input.reduceOnly && input.rejectIfSymbolOpen && hasActivePaperSymbol(account, input.symbol)) {
    return account;
  }
  const now = input.nowMs ?? Date.now();
  const hasLive =
    typeof input.livePrice === 'number' &&
    Number.isFinite(input.livePrice) &&
    input.livePrice > 0;
  const live = hasLive ? input.livePrice! : input.entryPrice;
  const trailingStop = sanitizeTrailingStopConfig(input.trailingStop);

  // Post-Only Limit orders reject immediately if they would cross the book as taker
  if (
    input.postOnly &&
    input.orderType === 'Limit' &&
    !canPlacePostOnlyLimitOrder(input.side, input.entryPrice, hasLive ? live : undefined)
  ) {
    return account;
  }

  // Reduce-Only checks: must have opposing open position on the same symbol
  let effectiveQty = input.qty;
  if (input.reduceOnly) {
    const opposingTotal = account.positions
      .filter((p) => p.symbol === input.symbol && p.side !== input.side)
      .reduce((sum, p) => sum + p.qty, 0);
    if (opposingTotal <= 1e-12) {
      return account;
    }
    effectiveQty = Math.min(effectiveQty, opposingTotal);
  }

  // Determine whether this order fills immediately (Market, or already-marketable Limit/Stop)
  const isMarketableLimit =
    input.orderType === 'Limit' &&
    hasLive &&
    (input.side === 'Buy' ? input.entryPrice >= live : input.entryPrice <= live);
  const isMarketableStop =
    input.orderType === 'Stop' &&
    hasLive &&
    (input.side === 'Buy' ? live >= input.entryPrice : live <= input.entryPrice);

  if (input.orderType === 'Market' || isMarketableLimit || isMarketableStop) {
    const fillPrice = live;
    if (input.reduceOnly) {
      let remainingClose = effectiveQty;
      let nextAcc = account;
      const opposing = account.positions.filter(
        (p) => p.symbol === input.symbol && p.side !== input.side
      );
      for (const pos of opposing) {
        if (remainingClose <= 1e-12) break;
        if (remainingClose >= pos.qty - 1e-12) {
          remainingClose = Math.max(0, remainingClose - pos.qty);
          nextAcc = closePaperPosition(nextAcc, pos.id, fillPrice, 'manual', now);
        } else {
          nextAcc = closePartialPaperPosition(nextAcc, pos.id, remainingClose, fillPrice, {
            isQty: true,
            nowMs: now,
          });
          remainingClose = 0;
        }
      }
      return nextAcc;
    }

    if (
      typeof input.maxOpenPositions === 'number' &&
      Number.isFinite(input.maxOpenPositions) &&
      input.maxOpenPositions >= 0 &&
      account.positions.length >= input.maxOpenPositions
    ) {
      return account;
    }

    const { takeProfit, stopLoss } = sanitizeBracketLevels(
      input.side,
      fillPrice,
      input.takeProfit,
      input.stopLoss
    );
    if (input.rejectInvalidBrackets) {
      const slRequired = input.stopLoss !== null;
      const tpRequired = input.takeProfit !== null;
      if (
        !Number.isFinite(fillPrice) ||
        fillPrice <= 0 ||
        (slRequired && stopLoss === null) ||
        (tpRequired && takeProfit === null)
      ) {
        return account;
      }
    }
    const pos: PaperPosition = {
      id: input.id,
      symbol: input.symbol,
      side: input.side,
      qty: effectiveQty,
      initialQty: effectiveQty,
      entryPrice: fillPrice,
      ...(input.entrySource ? { entrySource: input.entrySource } : {}),
      leverage: input.leverage,
      takeProfit,
      stopLoss,
      ...(trailingStop ? { trailingStop } : {}),
      ...(typeof input.initialRiskDist === 'number' && input.initialRiskDist > 0
        ? { initialRiskDist: input.initialRiskDist }
        : {}),
      ...(typeof input.breakevenTriggerPrice === 'number' && input.breakevenTriggerPrice > 0
        ? { breakevenTriggerPrice: input.breakevenTriggerPrice }
        : {}),
      ...(typeof input.breakevenStopPrice === 'number' && input.breakevenStopPrice > 0
        ? { breakevenStopPrice: input.breakevenStopPrice }
        : {}),
      orderCreatedAt: now,
      openedAt: now,
    };
    const execMarker: TradeExecutionMarker = {
      id: `${input.id}-entry`,
      broker: 'paper',
      symbol: input.symbol,
      side: input.side,
      action: 'entry',
      qty: effectiveQty,
      price: fillPrice,
      execTimeMs: now,
      orderType: input.orderType,
      sourceDrawingId: input.sourceDrawingId,
    };
    const nextUpdatedAt = Math.max(now, (account.updatedAt ?? 0) + 1);
    return {
      ...account,
      positions: [pos, ...account.positions],
      executions: [execMarker, ...(account.executions ?? [])].slice(0, MAX_PAPER_EXECUTIONS),
      updatedAt: nextUpdatedAt,
    };
  }

  const { takeProfit, stopLoss } = sanitizeBracketLevels(
    input.side,
    input.entryPrice,
    input.takeProfit,
    input.stopLoss
  );

  const order: PaperOrder = {
    id: input.id,
    symbol: input.symbol,
    side: input.side,
    orderType: input.orderType,
    qty: effectiveQty,
    price: input.entryPrice,
    leverage: input.leverage,
    takeProfit,
    stopLoss,
    ...(trailingStop ? { trailingStop } : {}),
    ...(input.postOnly ? { postOnly: true } : {}),
    ...(input.reduceOnly ? { reduceOnly: true } : {}),
    ...(input.ocoGroupId ? { ocoGroupId: input.ocoGroupId } : {}),
    ...(typeof input.expiresAtMs === 'number' && input.expiresAtMs > 0
      ? { expiresAtMs: input.expiresAtMs }
      : {}),
    ...(input.entrySource ? { entrySource: input.entrySource } : {}),
    ...(input.timeframe ? { timeframe: input.timeframe } : {}),
    ...(typeof input.cancelOnTpHit === 'boolean' ? { cancelOnTpHit: input.cancelOnTpHit } : {}),
    ...(typeof input.cancelOnOppositeBreak === 'boolean'
      ? { cancelOnOppositeBreak: input.cancelOnOppositeBreak }
      : {}),
    ...(input.isAutoTrade ? { isAutoTrade: true } : {}),
    ...(input.strategyTag ? { strategyTag: input.strategyTag } : {}),
    ...(typeof input.initialRiskDist === 'number' && input.initialRiskDist > 0
      ? { initialRiskDist: input.initialRiskDist }
      : {}),
    ...(typeof input.breakevenTriggerPrice === 'number' && input.breakevenTriggerPrice > 0
      ? { breakevenTriggerPrice: input.breakevenTriggerPrice }
      : {}),
    ...(typeof input.breakevenStopPrice === 'number' && input.breakevenStopPrice > 0
      ? { breakevenStopPrice: input.breakevenStopPrice }
      : {}),
    createdAt: now,
  };
  const nextUpdatedAt = Math.max(now, (account.updatedAt ?? 0) + 1);
  return {
    ...account,
    orders: [order, ...account.orders],
    updatedAt: nextUpdatedAt,
  };
}

export interface PlacePaperOcoOrderLeg {
  id: string;
  side: 'Buy' | 'Sell';
  orderType: 'Limit' | 'Stop';
  qty: number;
  entryPrice: number;
  takeProfit: number | null;
  stopLoss: number | null;
  postOnly?: boolean;
  reduceOnly?: boolean;
  trailingStop?: PaperTrailingStopConfig;
}

/**
 * Places a linked pair of One-Cancels-Other (OCO) paper orders sharing `ocoGroupId`.
 * When either leg fills, the evaluation engine automatically cancels the sibling leg.
 */
export function placePaperOcoOrders(
  account: PaperAccountState,
  input: {
    ocoGroupId: string;
    symbol: string;
    leverage: number;
    livePrice?: number;
    primary: PlacePaperOcoOrderLeg;
    secondary: PlacePaperOcoOrderLeg;
    nowMs?: number;
  }
): { next: PaperAccountState; placed: boolean; reason?: string } {
  const now = input.nowMs ?? Date.now();
  const legs = [input.primary, input.secondary];
  for (const leg of legs) {
    if (!Number.isFinite(leg.qty) || leg.qty <= 0 || !Number.isFinite(leg.entryPrice) || leg.entryPrice <= 0) {
      return { next: account, placed: false, reason: 'Invalid OCO leg quantity or price.' };
    }
    if (leg.postOnly && leg.orderType === 'Limit' && !canPlacePostOnlyLimitOrder(leg.side, leg.entryPrice, input.livePrice)) {
      return { next: account, placed: false, reason: 'Post-Only OCO limit leg would cross the market.' };
    }
  }

  let acc = account;
  for (let i = 0; i < legs.length; i += 1) {
    const leg = legs[i];
    const beforeCount = acc.orders.length + acc.positions.length;
    acc = placePaperOrder(acc, {
      id: leg.id,
      symbol: input.symbol,
      side: leg.side,
      orderType: leg.orderType,
      qty: leg.qty,
      entryPrice: leg.entryPrice,
      livePrice: input.livePrice,
      leverage: input.leverage,
      takeProfit: leg.takeProfit,
      stopLoss: leg.stopLoss,
      trailingStop: leg.trailingStop,
      postOnly: leg.postOnly,
      reduceOnly: leg.reduceOnly,
      ocoGroupId: input.ocoGroupId,
      nowMs: now,
    });
    const afterCount = acc.orders.length + acc.positions.length;
    // If the first leg immediately filled at market, do NOT place the sibling leg (OCO auto-cancelled)
    if (acc.positions.length > account.positions.length && i === 0) {
      return { next: acc, placed: true };
    }
    if (afterCount === beforeCount) {
      return { next: account, placed: false, reason: 'OCO order leg rejected.' };
    }
  }
  return { next: acc, placed: true };
}

export function closePaperPosition(
  account: PaperAccountState,
  positionId: string,
  exitPrice: number,
  reason: PaperClosedTrade['reason'] = 'manual',
  nowMs = Date.now()
): PaperAccountState {
  const target = account.positions.find((p) => p.id === positionId);
  if (!target) return account;
  const safeExit = Number.isFinite(exitPrice) && exitPrice > 0 ? exitPrice : target.entryPrice;
  const pnlUsd = computePaperPositionPnl(target, safeExit);
  const closed: PaperClosedTrade = {
    id: target.id,
    symbol: target.symbol,
    side: target.side,
    qty: target.qty,
    entryPrice: target.entryPrice,
    exitPrice: safeExit,
    leverage: target.leverage,
    pnlUsd,
    reason,
    orderCreatedAt: target.orderCreatedAt ?? target.openedAt,
    openedAt: target.openedAt,
    closedAt: nowMs,
  };
  const exitExec: TradeExecutionMarker = {
    id: `${target.id}-exit`,
    broker: 'paper',
    symbol: target.symbol,
    side: target.side === 'Buy' ? 'Sell' : 'Buy',
    action: 'exit',
    qty: target.qty,
    price: safeExit,
    execTimeMs: nowMs,
    reason,
    pnlUsd,
  };
  return {
    ...account,
    balanceUsd: Math.max(0, account.balanceUsd + pnlUsd),
    positions: account.positions.filter((p) => p.id !== positionId),
    history: [closed, ...account.history].slice(0, MAX_PAPER_HISTORY),
    executions: [exitExec, ...(account.executions ?? [])].slice(0, MAX_PAPER_EXECUTIONS),
    updatedAt: Math.max(nowMs, (account.updatedAt ?? 0) + 1),
  };
}

/**
 * Partially closes (scales out) an open paper position with exact lot-step (`qtyStep`) precision.
 * Automatically preserves remaining TP/SL/trailingStop, logs a `partial: true` closed trade record,
 * and delegates to a full close if the remaining quantity falls below `minOrderQty`.
 */
export function closePartialPaperPosition(
  account: PaperAccountState,
  positionId: string,
  closePctOrQty: number,
  exitPrice: number,
  options?: {
    isQty?: boolean;
    qtyStep?: number;
    minOrderQty?: number;
    nowMs?: number;
  }
): PaperAccountState {
  const target = account.positions.find((p) => p.id === positionId);
  if (!target || !Number.isFinite(closePctOrQty) || closePctOrQty <= 0) return account;

  const nowMs = options?.nowMs ?? Date.now();
  const qtyStep = options?.qtyStep && options.qtyStep > 0 ? options.qtyStep : 0.0001;
  const minOrderQty = options?.minOrderQty && options.minOrderQty > 0 ? options.minOrderQty : qtyStep;
  const rawCloseQty = options?.isQty ? closePctOrQty : (target.qty * Math.min(100, closePctOrQty)) / 100;
  const steppedCloseQty = roundQtyToStep(rawCloseQty, qtyStep);

  if (steppedCloseQty <= 0) return account;

  const remainingRaw = target.qty - steppedCloseQty;
  const remainingQty = roundQtyToStep(Math.max(0, remainingRaw), qtyStep);
  if (steppedCloseQty >= target.qty - 1e-12 || remainingQty < minOrderQty - 1e-12) {
    return closePaperPosition(account, positionId, exitPrice, 'manual', nowMs);
  }

  const safeExit = Number.isFinite(exitPrice) && exitPrice > 0 ? exitPrice : target.entryPrice;
  const diff = target.side === 'Buy' ? safeExit - target.entryPrice : target.entryPrice - safeExit;
  const pnlUsd = diff * steppedCloseQty;

  const closedPart: PaperClosedTrade = {
    id: `${target.id}-part-${nowMs}-${Math.random().toString(36).slice(2, 5)}`,
    symbol: target.symbol,
    side: target.side,
    qty: steppedCloseQty,
    entryPrice: target.entryPrice,
    exitPrice: safeExit,
    leverage: target.leverage,
    pnlUsd,
    reason: 'manual',
    partial: true,
    orderCreatedAt: target.orderCreatedAt ?? target.openedAt,
    openedAt: target.openedAt,
    closedAt: nowMs,
  };

  const exitExec: TradeExecutionMarker = {
    id: `${target.id}-part-exit-${nowMs}`,
    broker: 'paper',
    symbol: target.symbol,
    side: target.side === 'Buy' ? 'Sell' : 'Buy',
    action: 'exit',
    qty: steppedCloseQty,
    price: safeExit,
    execTimeMs: nowMs,
    reason: 'manual',
    pnlUsd,
  };

  const nextPositions = account.positions.map((pos) =>
    pos.id === positionId
      ? {
          ...pos,
          qty: remainingQty,
          initialQty: pos.initialQty ?? pos.qty,
          lastQty: remainingQty,
        }
      : pos
  );

  return {
    ...account,
    balanceUsd: Math.max(0, account.balanceUsd + pnlUsd),
    positions: nextPositions,
    history: [closedPart, ...account.history].slice(0, MAX_PAPER_HISTORY),
    executions: [exitExec, ...(account.executions ?? [])].slice(0, MAX_PAPER_EXECUTIONS),
    updatedAt: Math.max(nowMs, (account.updatedAt ?? 0) + 1),
  };
}

/**
 * Liquidates all open paper positions belonging to `symbol` at `exitPrice`,
 * preserving open positions on other symbols and recording closed trades in history.
 */
export function closeAllPaperPositionsForSymbol(
  account: PaperAccountState,
  symbol: string,
  exitPrice: number,
  nowMs = Date.now()
): PaperAccountState {
  const targets = account.positions.filter((p) => p.symbol === symbol);
  if (targets.length === 0) return account;

  let totalPnl = 0;
  const exitExecs: TradeExecutionMarker[] = [];
  const closedTrades: PaperClosedTrade[] = targets.map((pos) => {
    const safeExit = Number.isFinite(exitPrice) && exitPrice > 0 ? exitPrice : pos.entryPrice;
    const pnlUsd = computePaperPositionPnl(pos, safeExit);
    totalPnl += pnlUsd;
    exitExecs.push({
      id: `${pos.id}-exit`,
      broker: 'paper',
      symbol: pos.symbol,
      side: pos.side === 'Buy' ? 'Sell' : 'Buy',
      action: 'exit',
      qty: pos.qty,
      price: safeExit,
      execTimeMs: nowMs,
      reason: 'manual',
      pnlUsd,
    });
    return {
      id: pos.id,
      symbol: pos.symbol,
      side: pos.side,
      qty: pos.qty,
      entryPrice: pos.entryPrice,
      exitPrice: safeExit,
      leverage: pos.leverage,
      pnlUsd,
      reason: 'manual',
      orderCreatedAt: pos.orderCreatedAt ?? pos.openedAt,
      openedAt: pos.openedAt,
      closedAt: nowMs,
    };
  });

  return {
    ...account,
    balanceUsd: Math.max(0, account.balanceUsd + totalPnl),
    positions: account.positions.filter((p) => p.symbol !== symbol),
    history: [...closedTrades, ...account.history].slice(0, MAX_PAPER_HISTORY),
    executions: [...exitExecs, ...(account.executions ?? [])].slice(0, MAX_PAPER_EXECUTIONS),
    updatedAt: Math.max(nowMs, (account.updatedAt ?? 0) + 1),
  };
}

export function reversePaperPosition(
  account: PaperAccountState,
  positionId: string,
  marketPrice: number,
  nowMs = Date.now()
): PaperAccountState {
  const target = account.positions.find((p) => p.id === positionId);
  if (!target) return account;
  const safePrice = Number.isFinite(marketPrice) && marketPrice > 0 ? marketPrice : target.entryPrice;
  const afterClose = closePaperPosition(account, positionId, safePrice, 'manual', nowMs);
  const nextSide: 'Buy' | 'Sell' = target.side === 'Buy' ? 'Sell' : 'Buy';
  return placePaperOrder(afterClose, {
    id: `pp-rev-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
    symbol: target.symbol,
    side: nextSide,
    orderType: 'Market',
    qty: target.qty,
    entryPrice: safePrice,
    livePrice: safePrice,
    leverage: target.leverage,
    takeProfit: null,
    stopLoss: null,
    nowMs,
  });
}

export function cancelPaperOrder(account: PaperAccountState, orderId: string): PaperAccountState {
  const nextOrders = account.orders.filter((o) => o.id !== orderId);
  if (nextOrders.length === account.orders.length) return account;
  const nextUpdatedAt = Math.max(Date.now(), (account.updatedAt ?? 0) + 1);
  const cancelledOrderIds = recordCancelledOrderIds(account.cancelledOrderIds, [orderId], nextUpdatedAt);
  return {
    ...account,
    orders: nextOrders,
    ...(cancelledOrderIds ? { cancelledOrderIds } : {}),
    updatedAt: nextUpdatedAt,
  };
}

export function cancelAllPaperOrders(account: PaperAccountState): PaperAccountState {
  if (account.orders.length === 0) return account;
  const nextUpdatedAt = Math.max(Date.now(), (account.updatedAt ?? 0) + 1);
  const cancelledOrderIds = recordCancelledOrderIds(
    account.cancelledOrderIds,
    account.orders.map((o) => o.id),
    nextUpdatedAt
  );
  return {
    ...account,
    orders: [],
    ...(cancelledOrderIds ? { cancelledOrderIds } : {}),
    updatedAt: nextUpdatedAt,
  };
}

export function updatePaperOrderLevels(
  account: PaperAccountState,
  orderId: string,
  patch: { qty?: number; price?: number; takeProfit?: number | null; stopLoss?: number | null }
): PaperAccountState {
  let updated = false;
  const nextOrders = account.orders.map((ord) => {
    if (ord.id !== orderId) return ord;
    updated = true;
    const nextQty =
      typeof patch.qty === 'number' && Number.isFinite(patch.qty) && patch.qty > 0
        ? patch.qty
        : ord.qty;
    const nextPrice =
      typeof patch.price === 'number' && Number.isFinite(patch.price) && patch.price > 0
        ? patch.price
        : ord.price;
    const rawTp = patch.takeProfit !== undefined ? patch.takeProfit : ord.takeProfit;
    const rawSl = patch.stopLoss !== undefined ? patch.stopLoss : ord.stopLoss;
    const sanitized = sanitizeBracketLevels(ord.side, nextPrice, rawTp, rawSl);
    return {
      ...ord,
      qty: nextQty,
      price: nextPrice,
      takeProfit: sanitized.takeProfit,
      stopLoss: sanitized.stopLoss,
    };
  });
  return updated
    ? {
        ...account,
        orders: nextOrders,
        updatedAt: Math.max(Date.now(), (account.updatedAt ?? 0) + 1),
      }
    : account;
}

export function updatePaperPositionLevels(
  account: PaperAccountState,
  positionId: string,
  patch: {
    takeProfit?: number | null;
    stopLoss?: number | null;
    trailingStop?: PaperTrailingStopConfig | null;
  },
  livePrice?: number,
  nowMs = Date.now()
): PaperAccountState {
  let updated = false;
  const nextPositions = account.positions.map((pos) => {
    if (pos.id !== positionId) return pos;
    updated = true;
    const rawTp = patch.takeProfit !== undefined ? patch.takeProfit : pos.takeProfit;
    const rawSl = patch.stopLoss !== undefined ? patch.stopLoss : pos.stopLoss;
    const sanitized = sanitizeBracketLevels(pos.side, pos.entryPrice, rawTp, rawSl, livePrice);

    const tpChanged = sanitized.takeProfit !== pos.takeProfit;
    const slChanged = sanitized.stopLoss !== pos.stopLoss;

    const nextTpUpdatedAt = tpChanged
      ? Math.max(nowMs, pos.openedAt)
      : pos.takeProfitUpdatedAt;
    const nextSlUpdatedAt = slChanged
      ? Math.max(nowMs, pos.openedAt)
      : pos.stopLossUpdatedAt;

    const nextPos: PaperPosition = {
      ...pos,
      takeProfit: sanitized.takeProfit,
      stopLoss: sanitized.stopLoss,
    };
    if (patch.trailingStop !== undefined) {
      const sanitizedTrail = sanitizeTrailingStopConfig(patch.trailingStop);
      if (sanitizedTrail) {
        nextPos.trailingStop = sanitizedTrail;
      } else {
        delete nextPos.trailingStop;
      }
    }
    if (nextTpUpdatedAt !== undefined) {
      nextPos.takeProfitUpdatedAt = nextTpUpdatedAt;
    } else {
      delete nextPos.takeProfitUpdatedAt;
    }
    if (nextSlUpdatedAt !== undefined) {
      nextPos.stopLossUpdatedAt = nextSlUpdatedAt;
    } else {
      delete nextPos.stopLossUpdatedAt;
    }
    return nextPos;
  });
  return updated
    ? {
        ...account,
        positions: nextPositions,
        updatedAt: Math.max(nowMs, (account.updatedAt ?? 0) + 1),
      }
    : account;
}

export interface LivePaperPriceSample {
  price: number;
  receivedAtMs: number;
}

/**
 * Evaluates live Bybit market price against open Vela Paper Trading pending orders
 * (Limit/Stop fills) and active positions (TP/SL exits) for a single symbol.
 *
 * Safety guarantees:
 * - Never executes an order or position against a stale tick (`priceTimeMs < createdAt` / `openedAt`).
 * - Never fills a resting order AND closes its new position in the exact same 0ms tick call;
 *   newly filled positions are evaluated on subsequent live ticks / 1m candles.
 */
function applyBreakevenStop(
  pos: PaperPosition,
  highPrice: number,
  lowPrice: number,
  eventTimeMs: number
): { position: PaperPosition; changed: boolean } {
  if (
    pos.breakevenApplied ||
    typeof pos.breakevenTriggerPrice !== 'number' ||
    !Number.isFinite(pos.breakevenTriggerPrice) ||
    pos.breakevenTriggerPrice <= 0 ||
    typeof pos.breakevenStopPrice !== 'number' ||
    !Number.isFinite(pos.breakevenStopPrice) ||
    pos.breakevenStopPrice <= 0
  ) {
    return { position: pos, changed: false };
  }
  const triggered =
    pos.side === 'Buy'
      ? highPrice >= pos.breakevenTriggerPrice
      : lowPrice <= pos.breakevenTriggerPrice;
  if (!triggered) return { position: pos, changed: false };

  const currentSl = pos.stopLoss;
  const shouldTighten =
    currentSl === null ||
    (pos.side === 'Buy'
      ? pos.breakevenStopPrice > currentSl
      : pos.breakevenStopPrice < currentSl);

  return {
    changed: true,
    position: {
      ...pos,
      stopLoss: shouldTighten ? pos.breakevenStopPrice : currentSl,
      breakevenApplied: true,
      ...(shouldTighten ? { stopLossUpdatedAt: eventTimeMs } : {}),
    },
  };
}

function shouldCancelPaperLimitOnTpHit(ord: PaperOrder): boolean {
  if (ord.orderType !== 'Limit') return false;
  if (ord.cancelOnTpHit === false) return false;
  if (ord.cancelOnTpHit === true) return true;
  // Recover auto-trade Limit orders saved before server sanitizer preserved cancelOnTpHit
  return ord.isAutoTrade === true || ord.id.startsWith('auto-paper-');
}

export function evaluatePaperAccountOnPrice(
  account: PaperAccountState,
  symbol: string,
  livePrice: number,
  nowMs = Date.now(),
  priceTimeMs = nowMs
): {
  next: PaperAccountState;
  changed: boolean;
  filledOrderIds: string[];
  closedPositionIds: string[];
  cancelledOrderIds?: string[];
  breakevenPositionIds?: string[];
} {
  if (!Number.isFinite(livePrice) || livePrice <= 0) {
    return { next: account, changed: false, filledOrderIds: [], closedPositionIds: [] };
  }
  const safePriceTimeMs =
    typeof priceTimeMs === 'number' && Number.isFinite(priceTimeMs) && priceTimeMs > 0
      ? priceTimeMs
      : nowMs;

  let changed = false;
  let balanceUsd = account.balanceUsd;
  const remainingOrders: PaperOrder[] = [];
  const newlyFilledPositions: PaperPosition[] = [];
  const nextHistory: PaperClosedTrade[] = [...account.history];
  const nextExecutions: TradeExecutionMarker[] = [...(account.executions ?? [])];
  const filledOrderIds: string[] = [];
  const closedPositionIds: string[] = [];
  const breakevenPositionIds: string[] = [];

  // 1. Check active positions that were ALREADY open before this tick for TP / SL hits
  const survivingPositions: PaperPosition[] = [];
  for (const pos of account.positions) {
    if (pos.symbol !== symbol || safePriceTimeMs < pos.openedAt) {
      survivingPositions.push(pos);
      continue;
    }
    const tpActiveAfterMs = Math.max(pos.openedAt, pos.takeProfitUpdatedAt ?? 0);
    const slActiveAfterMs = Math.max(pos.openedAt, pos.stopLossUpdatedAt ?? 0);

    const hitTp =
      pos.takeProfit !== null &&
      safePriceTimeMs >= tpActiveAfterMs &&
      (pos.side === 'Buy' ? livePrice >= pos.takeProfit : livePrice <= pos.takeProfit);
    const hitSl =
      pos.stopLoss !== null &&
      safePriceTimeMs >= slActiveAfterMs &&
      (pos.side === 'Buy' ? livePrice <= pos.stopLoss : livePrice >= pos.stopLoss);

    if (hitTp || hitSl) {
      changed = true;
      closedPositionIds.push(pos.id);
      const exitPrice = hitTp ? pos.takeProfit! : pos.stopLoss!;
      const pnlUsd = computePaperPositionPnl(pos, exitPrice);
      const reason = hitTp ? 'take_profit' : 'stop_loss';
      const activeFloorMs = hitTp ? tpActiveAfterMs : slActiveAfterMs;
      const closedAt = Math.max(nowMs, activeFloorMs + 1);
      balanceUsd = Math.max(0, balanceUsd + pnlUsd);
      nextHistory.unshift({
        id: pos.id,
        symbol: pos.symbol,
        side: pos.side,
        qty: pos.qty,
        entryPrice: pos.entryPrice,
        exitPrice,
        leverage: pos.leverage,
        pnlUsd,
        reason,
        orderCreatedAt: pos.orderCreatedAt ?? pos.openedAt,
        openedAt: pos.openedAt,
        closedAt,
      });
      nextExecutions.unshift({
        id: `${pos.id}-exit`,
        broker: 'paper',
        symbol: pos.symbol,
        side: pos.side === 'Buy' ? 'Sell' : 'Buy',
        action: 'exit',
        qty: pos.qty,
        price: exitPrice,
        execTimeMs: closedAt,
        reason,
        pnlUsd,
      });
    } else {
      const be = applyBreakevenStop(pos, livePrice, livePrice, safePriceTimeMs);
      if (be.changed) {
        changed = true;
        breakevenPositionIds.push(pos.id);
      }
      const trailed = applyTrailingStopRatchet(be.position, livePrice, livePrice, safePriceTimeMs);
      if (trailed.changed) changed = true;
      survivingPositions.push(trailed.position);
    }
  }

  // 2. Check pending Limit / Stop orders created at or before this tick for fill (with OCO sibling cancellation)
  const triggeredOcoGroups = new Set<string>();
  const cancelledOcoOrderIds: string[] = [];
  for (const ord of account.orders) {
    if (ord.ocoGroupId && triggeredOcoGroups.has(ord.ocoGroupId)) {
      changed = true;
      cancelledOcoOrderIds.push(ord.id);
      continue;
    }
    if (ord.symbol !== symbol || safePriceTimeMs < ord.createdAt) {
      remainingOrders.push(ord);
      continue;
    }
    const isExpired =
      ord.orderType === 'Limit' &&
      typeof ord.expiresAtMs === 'number' &&
      ord.expiresAtMs > 0 &&
      nowMs >= ord.expiresAtMs;
    const hitTpBeforeFill =
      shouldCancelPaperLimitOnTpHit(ord) &&
      typeof ord.takeProfit === 'number' &&
      ord.takeProfit > 0 &&
      (ord.side === 'Buy' ? livePrice >= ord.takeProfit : livePrice <= ord.takeProfit);
    if (isExpired || hitTpBeforeFill) {
      changed = true;
      cancelledOcoOrderIds.push(ord.id);
      continue;
    }
    const shouldFill =
      ord.orderType === 'Limit'
        ? ord.side === 'Buy'
          ? livePrice <= ord.price
          : livePrice >= ord.price
        : ord.side === 'Buy'
          ? livePrice >= ord.price
          : livePrice <= ord.price;

    if (shouldFill) {
      changed = true;
      filledOrderIds.push(ord.id);
      if (ord.ocoGroupId) triggeredOcoGroups.add(ord.ocoGroupId);
      const { takeProfit, stopLoss } = sanitizeBracketLevels(
        ord.side,
        ord.price,
        ord.takeProfit,
        ord.stopLoss
      );
      const openedAt = Math.max(nowMs, ord.createdAt);
      newlyFilledPositions.unshift({
        id: ord.id,
        symbol: ord.symbol,
        side: ord.side,
        qty: ord.qty,
        initialQty: ord.qty,
        entryPrice: ord.price,
        ...(ord.entrySource ? { entrySource: ord.entrySource } : {}),
        leverage: ord.leverage,
        takeProfit,
        stopLoss,
        ...(ord.trailingStop ? { trailingStop: ord.trailingStop } : {}),
        ...(typeof ord.initialRiskDist === 'number' && ord.initialRiskDist > 0
          ? { initialRiskDist: ord.initialRiskDist }
          : {}),
        ...(typeof ord.breakevenTriggerPrice === 'number' && ord.breakevenTriggerPrice > 0
          ? { breakevenTriggerPrice: ord.breakevenTriggerPrice }
          : {}),
        ...(typeof ord.breakevenStopPrice === 'number' && ord.breakevenStopPrice > 0
          ? { breakevenStopPrice: ord.breakevenStopPrice }
          : {}),
        orderCreatedAt: ord.createdAt,
        openedAt,
      });
      nextExecutions.unshift({
        id: `${ord.id}-entry`,
        broker: 'paper',
        symbol: ord.symbol,
        side: ord.side,
        action: 'entry',
        qty: ord.qty,
        price: ord.price,
        execTimeMs: openedAt,
        orderType: ord.orderType,
      });
    } else {
      remainingOrders.push(ord);
    }
  }

  const finalRemainingOrders =
    triggeredOcoGroups.size > 0
      ? remainingOrders.filter((o) => {
          if (o.ocoGroupId && triggeredOcoGroups.has(o.ocoGroupId)) {
            cancelledOcoOrderIds.push(o.id);
            return false;
          }
          return true;
        })
      : remainingOrders;

  if (!changed) {
    return { next: account, changed: false, filledOrderIds: [], closedPositionIds: [] };
  }

  const nextUpdatedAt = Math.max(nowMs, (account.updatedAt ?? 0) + 1);
  const nextCancelledOrderIds = recordCancelledOrderIds(
    account.cancelledOrderIds,
    cancelledOcoOrderIds,
    nextUpdatedAt
  );

  return {
    changed: true,
    filledOrderIds,
    closedPositionIds,
    ...(cancelledOcoOrderIds.length > 0 ? { cancelledOrderIds: cancelledOcoOrderIds } : {}),
    ...(breakevenPositionIds.length > 0 ? { breakevenPositionIds } : {}),
    next: {
      ...account,
      balanceUsd,
      positions: [...newlyFilledPositions, ...survivingPositions],
      orders: finalRemainingOrders,
      history: nextHistory.slice(0, MAX_PAPER_HISTORY),
      executions: nextExecutions.slice(0, MAX_PAPER_EXECUTIONS),
      ...(nextCancelledOrderIds ? { cancelledOrderIds: nextCancelledOrderIds } : {}),
      updatedAt: nextUpdatedAt,
    },
  };
}

/**
 * Evaluates ALL open paper orders and positions across every symbol present in `pricesBySymbol`.
 */
export function evaluatePaperAccountOnPrices(
  account: PaperAccountState,
  pricesBySymbol: Record<string, number>,
  nowMs = Date.now()
): { next: PaperAccountState; changed: boolean } {
  if (account.orders.length === 0 && account.positions.length === 0) {
    return { next: account, changed: false };
  }

  const symbols = new Set<string>();
  for (const o of account.orders) symbols.add(o.symbol);
  for (const p of account.positions) symbols.add(p.symbol);

  let current = account;
  let anyChanged = false;
  for (const sym of symbols) {
    const price = pricesBySymbol[sym];
    if (!Number.isFinite(price) || price <= 0) continue;
    const res = evaluatePaperAccountOnPrice(current, sym, price, nowMs, nowMs);
    if (res.changed) {
      current = res.next;
      anyChanged = true;
    }
  }
  return { next: current, changed: anyChanged };
}

/**
 * Evaluates open paper orders and positions strictly against timestamped LIVE-session price samples
 * (never offline-cached localStorage tickers or historical replay bars).
 */
export function evaluatePaperAccountOnLivePrices(
  account: PaperAccountState,
  livePricesBySymbol: Record<string, LivePaperPriceSample | undefined>,
  nowMs = Date.now(),
  maxStaleAgeMs = 120_000
): { next: PaperAccountState; changed: boolean } {
  if (account.orders.length === 0 && account.positions.length === 0) {
    return { next: account, changed: false };
  }

  const symbols = new Set<string>();
  for (const o of account.orders) symbols.add(o.symbol);
  for (const p of account.positions) symbols.add(p.symbol);

  let current = account;
  let anyChanged = false;
  for (const sym of symbols) {
    const sample = livePricesBySymbol[sym];
    if (
      !sample ||
      !Number.isFinite(sample.price) ||
      sample.price <= 0 ||
      !Number.isFinite(sample.receivedAtMs) ||
      sample.receivedAtMs <= 0
    ) {
      continue;
    }
    if (nowMs - sample.receivedAtMs > maxStaleAgeMs) {
      continue;
    }
    const res = evaluatePaperAccountOnPrice(
      current,
      sym,
      sample.price,
      nowMs,
      sample.receivedAtMs
    );
    if (res.changed) {
      current = res.next;
      anyChanged = true;
    }
  }
  return { next: current, changed: anyChanged };
}

export interface PaperCandleBar {
  time: number;
  startTimeMs?: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

/**
 * Evaluates resting orders & open positions against chronological candle OHLC bars for `symbol`.
 * Non-repainting / zero-false-positive guarantee:
 * - Only evaluates candles that opened STRICTLY AFTER `ord.createdAt` (or `pos.openedAt`),
 *   so historical wicks inside the order/entry candle before placement never false-fill or false-stop.
 * - On post-creation candles: if a Limit order fills AND the same candle's wick pierces Stop Loss,
 *   Stop Loss triggers conservatively (`reason: 'stop_loss'`).
 * - On post-entry candles for open positions: checks Stop Loss BEFORE Take Profit if both lie
 *   inside the same bar's [low, high] range.
 */
export function evaluatePaperAccountOnCandles(
  account: PaperAccountState,
  symbol: string,
  candles: readonly PaperCandleBar[],
  nowMs = Date.now()
): { next: PaperAccountState; changed: boolean; filledOrderIds: string[]; closedPositionIds: string[] } {
  if (
    !symbol ||
    candles.length === 0 ||
    (account.orders.length === 0 && account.positions.length === 0)
  ) {
    return { next: account, changed: false, filledOrderIds: [], closedPositionIds: [] };
  }

  const hasSymbolTarget =
    account.orders.some((o) => o.symbol === symbol) ||
    account.positions.some((p) => p.symbol === symbol);
  if (!hasSymbolTarget) {
    return { next: account, changed: false, filledOrderIds: [], closedPositionIds: [] };
  }

  const ordered = candles
    .map((c) => {
      const startMs =
        typeof c.startTimeMs === 'number' && Number.isFinite(c.startTimeMs) && c.startTimeMs > 0
          ? c.startTimeMs
          : c.time * 1000;
      return { ...c, startMs };
    })
    .filter(
      (c) =>
        Number.isFinite(c.startMs) &&
        c.startMs > 0 &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.high) &&
        c.low > 0 &&
        c.high >= c.low
    )
    .sort((a, b) => a.startMs - b.startMs);

  if (ordered.length === 0) {
    return { next: account, changed: false, filledOrderIds: [], closedPositionIds: [] };
  }

  let changed = false;
  let balanceUsd = account.balanceUsd;
  let openOrders = [...account.orders];
  let openPositions = [...account.positions];
  const nextHistory: PaperClosedTrade[] = [...account.history];
  const nextExecutions: TradeExecutionMarker[] = [...(account.executions ?? [])];
  const filledOrderIds: string[] = [];
  const closedPositionIds: string[] = [];

  const cancelledOcoOrderIds: string[] = [];

  for (const bar of ordered) {
    const barStartMs = bar.startMs;

    // 1. Check active positions whose entry (and modified SL/TP level) occurred strictly before this candle opened
    if (openPositions.length > 0) {
      const survivingPositions: PaperPosition[] = [];
      for (const pos of openPositions) {
        if (pos.symbol !== symbol || barStartMs <= pos.openedAt) {
          survivingPositions.push(pos);
          continue;
        }
        const slActiveAfterMs = Math.max(pos.openedAt, pos.stopLossUpdatedAt ?? 0);
        const tpActiveAfterMs = Math.max(pos.openedAt, pos.takeProfitUpdatedAt ?? 0);

        const hitSl =
          pos.stopLoss !== null &&
          barStartMs > slActiveAfterMs &&
          (pos.side === 'Buy' ? bar.low <= pos.stopLoss : bar.high >= pos.stopLoss);
        const hitTp =
          pos.takeProfit !== null &&
          barStartMs > tpActiveAfterMs &&
          (pos.side === 'Buy' ? bar.high >= pos.takeProfit : bar.low <= pos.takeProfit);

        if (hitSl || hitTp) {
          changed = true;
          closedPositionIds.push(pos.id);
          // Conservative execution: SL takes priority over TP when both are inside one bar
          const reason: PaperClosedTrade['reason'] = hitSl ? 'stop_loss' : 'take_profit';
          const exitPrice = hitSl ? pos.stopLoss! : pos.takeProfit!;
          const pnlUsd = computePaperPositionPnl(pos, exitPrice);
          const activeFloorMs = hitSl ? slActiveAfterMs : tpActiveAfterMs;
          const exitAt = Math.max(barStartMs + 1, activeFloorMs + 1);
          balanceUsd = Math.max(0, balanceUsd + pnlUsd);
          nextHistory.unshift({
            id: pos.id,
            symbol: pos.symbol,
            side: pos.side,
            qty: pos.qty,
            entryPrice: pos.entryPrice,
            exitPrice,
            leverage: pos.leverage,
            pnlUsd,
            reason,
            orderCreatedAt: pos.orderCreatedAt ?? pos.openedAt,
            openedAt: pos.openedAt,
            closedAt: exitAt,
          });
          nextExecutions.unshift({
            id: `${pos.id}-exit`,
            broker: 'paper',
            symbol: pos.symbol,
            side: pos.side === 'Buy' ? 'Sell' : 'Buy',
            action: 'exit',
            qty: pos.qty,
            price: exitPrice,
            execTimeMs: exitAt,
            reason,
            pnlUsd,
          });
        } else {
          const be = applyBreakevenStop(pos, bar.high, bar.low, barStartMs);
          if (be.changed) changed = true;
          const trailed = applyTrailingStopRatchet(be.position, bar.high, bar.low, barStartMs);
          if (trailed.changed) changed = true;
          survivingPositions.push(trailed.position);
        }
      }
      openPositions = survivingPositions;
    }

    // 2. Check resting orders created strictly before this candle opened (with OCO sibling cancel)
    if (openOrders.length > 0) {
      const remainingOrders: PaperOrder[] = [];
      const triggeredOcoGroups = new Set<string>();
      for (const ord of openOrders) {
        if (ord.ocoGroupId && triggeredOcoGroups.has(ord.ocoGroupId)) {
          changed = true;
          cancelledOcoOrderIds.push(ord.id);
          continue;
        }
        if (ord.symbol !== symbol || barStartMs <= ord.createdAt) {
          remainingOrders.push(ord);
          continue;
        }
        const isExpired =
          ord.orderType === 'Limit' &&
          typeof ord.expiresAtMs === 'number' &&
          ord.expiresAtMs > 0 &&
          barStartMs >= ord.expiresAtMs;
        const shouldFill =
          ord.orderType === 'Limit'
            ? ord.side === 'Buy'
              ? bar.low <= ord.price
              : bar.high >= ord.price
            : ord.side === 'Buy'
              ? bar.high >= ord.price
              : bar.low <= ord.price;
        const hitTpBeforeFill =
          !shouldFill &&
          shouldCancelPaperLimitOnTpHit(ord) &&
          typeof ord.takeProfit === 'number' &&
          ord.takeProfit > 0 &&
          (ord.side === 'Buy' ? bar.high >= ord.takeProfit : bar.low <= ord.takeProfit);
        if (isExpired || hitTpBeforeFill) {
          changed = true;
          cancelledOcoOrderIds.push(ord.id);
          continue;
        }

        if (!shouldFill) {
          remainingOrders.push(ord);
          continue;
        }

        changed = true;
        filledOrderIds.push(ord.id);
        if (ord.ocoGroupId) triggeredOcoGroups.add(ord.ocoGroupId);
        const { takeProfit, stopLoss } = sanitizeBracketLevels(
          ord.side,
          ord.price,
          ord.takeProfit,
          ord.stopLoss
        );
        const fillAt = barStartMs;
        nextExecutions.unshift({
          id: `${ord.id}-entry`,
          broker: 'paper',
          symbol: ord.symbol,
          side: ord.side,
          action: 'entry',
          qty: ord.qty,
          price: ord.price,
          execTimeMs: fillAt,
          orderType: ord.orderType,
        });

        // For a resting Limit order active before bar open:
        // 1. Any wick beyond SL on the fill bar physically guarantees Entry -> SL traversal.
        // 2. If SL was NOT touched and the bar's final close already reached TP, price is
        //    mathematically guaranteed to have traversed Entry -> TP before bar close.
        const sameBarSlHit =
          ord.orderType === 'Limit' &&
          stopLoss !== null &&
          (ord.side === 'Buy' ? bar.low <= stopLoss : bar.high >= stopLoss);

        const sameBarTpHit =
          ord.orderType === 'Limit' &&
          !sameBarSlHit &&
          takeProfit !== null &&
          (ord.side === 'Buy' ? bar.close >= takeProfit : bar.close <= takeProfit);

        const openedPos: PaperPosition = {
          id: ord.id,
          symbol: ord.symbol,
          side: ord.side,
          qty: ord.qty,
          initialQty: ord.qty,
          entryPrice: ord.price,
          ...(ord.entrySource ? { entrySource: ord.entrySource } : {}),
          leverage: ord.leverage,
          takeProfit,
          stopLoss,
          ...(ord.trailingStop ? { trailingStop: ord.trailingStop } : {}),
          ...(typeof ord.initialRiskDist === 'number' && ord.initialRiskDist > 0
            ? { initialRiskDist: ord.initialRiskDist }
            : {}),
          ...(typeof ord.breakevenTriggerPrice === 'number' && ord.breakevenTriggerPrice > 0
            ? { breakevenTriggerPrice: ord.breakevenTriggerPrice }
            : {}),
          ...(typeof ord.breakevenStopPrice === 'number' && ord.breakevenStopPrice > 0
            ? { breakevenStopPrice: ord.breakevenStopPrice }
            : {}),
          orderCreatedAt: ord.createdAt,
          openedAt: fillAt,
        };

        if (sameBarSlHit && stopLoss !== null) {
          closedPositionIds.push(ord.id);
          const pnlUsd = computePaperPositionPnl(openedPos, stopLoss);
          const exitAt = fillAt + 1;
          balanceUsd = Math.max(0, balanceUsd + pnlUsd);
          nextHistory.unshift({
            id: ord.id,
            symbol: ord.symbol,
            side: ord.side,
            qty: ord.qty,
            entryPrice: ord.price,
            exitPrice: stopLoss,
            leverage: ord.leverage,
            pnlUsd,
            reason: 'stop_loss',
            orderCreatedAt: ord.createdAt,
            openedAt: fillAt,
            closedAt: exitAt,
          });
          nextExecutions.unshift({
            id: `${ord.id}-exit`,
            broker: 'paper',
            symbol: ord.symbol,
            side: ord.side === 'Buy' ? 'Sell' : 'Buy',
            action: 'exit',
            qty: ord.qty,
            price: stopLoss,
            execTimeMs: exitAt,
            reason: 'stop_loss',
            pnlUsd,
          });
        } else if (sameBarTpHit && takeProfit !== null) {
          closedPositionIds.push(ord.id);
          const pnlUsd = computePaperPositionPnl(openedPos, takeProfit);
          const exitAt = fillAt + 1;
          balanceUsd = Math.max(0, balanceUsd + pnlUsd);
          nextHistory.unshift({
            id: ord.id,
            symbol: ord.symbol,
            side: ord.side,
            qty: ord.qty,
            entryPrice: ord.price,
            exitPrice: takeProfit,
            leverage: ord.leverage,
            pnlUsd,
            reason: 'take_profit',
            orderCreatedAt: ord.createdAt,
            openedAt: fillAt,
            closedAt: exitAt,
          });
          nextExecutions.unshift({
            id: `${ord.id}-exit`,
            broker: 'paper',
            symbol: ord.symbol,
            side: ord.side === 'Buy' ? 'Sell' : 'Buy',
            action: 'exit',
            qty: ord.qty,
            price: takeProfit,
            execTimeMs: exitAt,
            reason: 'take_profit',
            pnlUsd,
          });
        } else {
          openPositions.unshift(openedPos);
        }
      }
      openOrders =
        triggeredOcoGroups.size > 0
          ? remainingOrders.filter((o) => {
              if (o.ocoGroupId && triggeredOcoGroups.has(o.ocoGroupId)) {
                cancelledOcoOrderIds.push(o.id);
                return false;
              }
              return true;
            })
          : remainingOrders;
    }
  }

  if (!changed) {
    return { next: account, changed: false, filledOrderIds: [], closedPositionIds: [] };
  }

  const nextUpdatedAt = Math.max(nowMs, (account.updatedAt ?? 0) + 1);
  const nextCancelledOrderIds = recordCancelledOrderIds(
    account.cancelledOrderIds,
    cancelledOcoOrderIds,
    nextUpdatedAt
  );

  return {
    changed: true,
    filledOrderIds,
    closedPositionIds,
    next: {
      ...account,
      balanceUsd,
      positions: openPositions,
      orders: openOrders,
      history: nextHistory.slice(0, MAX_PAPER_HISTORY),
      executions: nextExecutions.slice(0, MAX_PAPER_EXECUTIONS),
      ...(nextCancelledOrderIds ? { cancelledOrderIds: nextCancelledOrderIds } : {}),
      updatedAt: nextUpdatedAt,
    },
  };
}

/**
 * Evaluates `candles` against `targetSymbol` ONLY when the candle stream's own symbol tag
 * matches `targetSymbol` (and optional interval tag matches when provided). Prevents cross-symbol
 * or stale-pane chart buffers from triggering Limit fills or SL/TP exits on symbol/pane switches.
 */
export function evaluateSymbolTaggedCandles(
  account: PaperAccountState,
  targetSymbol: string,
  klinesSymbol: string,
  candles: readonly PaperCandleBar[],
  nowMs = Date.now(),
  options?: { klinesInterval?: string; targetInterval?: string }
): { next: PaperAccountState; changed: boolean; filledOrderIds: string[]; closedPositionIds: string[] } {
  if (
    !targetSymbol ||
    !klinesSymbol ||
    klinesSymbol !== targetSymbol ||
    (options?.targetInterval &&
      options?.klinesInterval &&
      options.klinesInterval !== options.targetInterval)
  ) {
    return { next: account, changed: false, filledOrderIds: [], closedPositionIds: [] };
  }
  return evaluatePaperAccountOnCandles(account, targetSymbol, candles, nowMs);
}

/**
 * Returns the earliest open-order `createdAt` or open-position `openedAt` timestamp (ms)
 * for `symbol`, or `null` if the account has no active orders/positions on `symbol`.
 */
export function getEarliestPaperTargetTimestamp(
  account: PaperAccountState,
  symbol: string
): number | null {
  let earliest = Number.POSITIVE_INFINITY;
  for (const ord of account.orders) {
    if (ord.symbol === symbol && Number.isFinite(ord.createdAt) && ord.createdAt > 0) {
      if (ord.createdAt < earliest) earliest = ord.createdAt;
    }
  }
  for (const pos of account.positions) {
    if (pos.symbol !== symbol || !Number.isFinite(pos.openedAt) || pos.openedAt <= 0) continue;
    if (pos.stopLoss === null && pos.takeProfit === null) continue;
    const slSince =
      pos.stopLoss !== null ? Math.max(pos.openedAt, pos.stopLossUpdatedAt ?? 0) : Number.POSITIVE_INFINITY;
    const tpSince =
      pos.takeProfit !== null ? Math.max(pos.openedAt, pos.takeProfitUpdatedAt ?? 0) : Number.POSITIVE_INFINITY;
    const posEarliest = Math.min(slSince, tpSince);
    if (Number.isFinite(posEarliest) && posEarliest < earliest) {
      earliest = posEarliest;
    }
  }
  return Number.isFinite(earliest) ? earliest : null;
}

export interface PaperReconcileKlineRequest {
  interval: '1' | '15' | '60';
  limit: number;
}

/**
 * Builds the minimal Bybit kline fetch plan needed to reconcile every candle since `earliestMs`:
 * - Up to ~16 hours old: a single `1m` fetch (10–1000 bars) for minute-level wick accuracy.
 * - Older than ~16 hours: a coarse (`15m` or `60m`) backfill + recent `1m` tail (240 bars).
 */
export function buildPaperReconcileKlinePlan(
  earliestMs: number,
  nowMs = Date.now()
): PaperReconcileKlineRequest[] {
  const safeAgeMs = Math.max(0, nowMs - earliestMs);
  const elapsedMin = Math.ceil(safeAgeMs / 60_000) + 3;
  if (elapsedMin <= 1000) {
    return [{ interval: '1', limit: Math.max(10, Math.min(1000, elapsedMin)) }];
  }

  const fineLimit = 240; // Last 4 hours at 1m granularity
  const coarseInterval: '15' | '60' = elapsedMin > 14_000 ? '60' : '15';
  const coarseStepMin = coarseInterval === '60' ? 60 : 15;
  const coarseLimit = Math.max(10, Math.min(1000, Math.ceil(elapsedMin / coarseStepMin) + 3));
  return [
    { interval: coarseInterval, limit: coarseLimit },
    { interval: '1', limit: fineLimit },
  ];
}

/**
 * Combines optional coarse older bars + fine 1m recent bars into a single strictly chronological,
 * non-overlapping candle sequence for `evaluatePaperAccountOnCandles`.
 */
export function combineReconcileCandles(
  coarseBars: readonly PaperCandleBar[],
  fineBars: readonly PaperCandleBar[]
): PaperCandleBar[] {
  const toStartMs = (c: PaperCandleBar): number =>
    typeof c.startTimeMs === 'number' && Number.isFinite(c.startTimeMs) && c.startTimeMs > 0
      ? c.startTimeMs
      : c.time * 1000;

  if (coarseBars.length === 0) return [...fineBars];
  if (fineBars.length === 0) return [...coarseBars];

  let earliestFineMs = Number.POSITIVE_INFINITY;
  for (const bar of fineBars) {
    const ms = toStartMs(bar);
    if (Number.isFinite(ms) && ms > 0 && ms < earliestFineMs) {
      earliestFineMs = ms;
    }
  }
  if (!Number.isFinite(earliestFineMs)) return [...coarseBars];

  const olderCoarse = coarseBars.filter((bar) => toStartMs(bar) < earliestFineMs);
  return [...olderCoarse, ...fineBars];
}

/**
 * Human-readable exit timing label for closed paper trades (`TP'ed`, `SL'ed`, or `Closed`).
 */
export function getPaperExitTimingLabel(reason: PaperClosedTrade['reason']): string {
  if (reason === 'take_profit') return "TP'ed";
  if (reason === 'stop_loss') return "SL'ed";
  return 'Closed';
}

/**
 * Formats a paper trading lifecycle timestamp (Created / Entered / TP'ed / SL'ed)
 * in compact tabular format (`Dec 10, 16:47:12`) using the active chart timezone.
 */
export function formatPaperTradeTimestamp(
  tsMs?: number | null,
  timezone?: string
): string {
  if (typeof tsMs !== 'number' || !Number.isFinite(tsMs) || tsMs <= 0) return '—';
  const d = new Date(tsMs);
  const safeTz = timezone && timezone !== 'Local' ? timezone : undefined;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: safeTz,
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    const mon = get('month');
    const day = get('day');
    const hr = get('hour') === '24' ? '00' : get('hour');
    const min = get('minute');
    const sec = get('second');
    if (mon && day && hr && min && sec) {
      return `${mon} ${day}, ${hr}:${min}:${sec}`;
    }
  } catch {
    // Fallback to UTC ISO slice
  }
  const iso = d.toISOString();
  return `${iso.slice(5, 10)} ${iso.slice(11, 19)} UTC`;
}



