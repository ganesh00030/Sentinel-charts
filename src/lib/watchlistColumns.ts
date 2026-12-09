export type WatchlistColumnKey = 'symbol' | 'last' | 'chg' | 'chgPct';

export interface WatchlistColumnWeights {
  symbol: number;
  last: number;
  chg: number;
  chgPct: number;
}

export const WATCHLIST_COLUMN_ORDER: readonly WatchlistColumnKey[] = [
  'symbol',
  'last',
  'chg',
  'chgPct',
] as const;

export const WATCHLIST_COL_WEIGHTS_STORAGE_KEY = 'sentinel_watchlist_col_weights_v1';

export const DEFAULT_WATCHLIST_COL_WEIGHTS: Readonly<WatchlistColumnWeights> = Object.freeze({
  symbol: 33,
  last: 25,
  chg: 22,
  chgPct: 20,
});

export const WATCHLIST_COL_BOUNDS: Readonly<
  Record<WatchlistColumnKey, { min: number; max: number }>
> = Object.freeze({
  symbol: { min: 16, max: 62 },
  last: { min: 14, max: 46 },
  chg: { min: 12, max: 42 },
  chgPct: { min: 12, max: 42 },
});

function roundWeight(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Validates and normalizes persisted watchlist column weights so all four columns stay within
 * safe bounds and sum to 100.
 */
export function sanitizeWatchlistColWeights(
  raw: Partial<Record<WatchlistColumnKey, unknown>> | null | undefined
): WatchlistColumnWeights {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_WATCHLIST_COL_WEIGHTS };
  }

  const parsed: WatchlistColumnWeights = {
    symbol: Number(raw.symbol),
    last: Number(raw.last),
    chg: Number(raw.chg),
    chgPct: Number(raw.chgPct),
  };

  for (const key of WATCHLIST_COLUMN_ORDER) {
    const v = parsed[key];
    if (!Number.isFinite(v) || v <= 0) {
      return { ...DEFAULT_WATCHLIST_COL_WEIGHTS };
    }
  }

  const rawSum = parsed.symbol + parsed.last + parsed.chg + parsed.chgPct;
  if (!Number.isFinite(rawSum) || rawSum <= 0) {
    return { ...DEFAULT_WATCHLIST_COL_WEIGHTS };
  }

  // Normalize to sum = 100 then clamp to bounds and distribute any residual proportionally
  const normalized: WatchlistColumnWeights = {
    symbol: (parsed.symbol / rawSum) * 100,
    last: (parsed.last / rawSum) * 100,
    chg: (parsed.chg / rawSum) * 100,
    chgPct: (parsed.chgPct / rawSum) * 100,
  };

  for (const key of WATCHLIST_COLUMN_ORDER) {
    const { min, max } = WATCHLIST_COL_BOUNDS[key];
    normalized[key] = Math.max(min, Math.min(max, normalized[key]));
  }

  // Re-balance sum to 100 while respecting bounds
  for (let pass = 0; pass < 4; pass += 1) {
    const sum = normalized.symbol + normalized.last + normalized.chg + normalized.chgPct;
    const diff = 100 - sum;
    if (Math.abs(diff) < 0.001) break;
    const adjustable = WATCHLIST_COLUMN_ORDER.filter((key) =>
      diff > 0
        ? normalized[key] < WATCHLIST_COL_BOUNDS[key].max - 0.001
        : normalized[key] > WATCHLIST_COL_BOUNDS[key].min + 0.001
    );
    if (adjustable.length === 0) break;
    const step = diff / adjustable.length;
    for (const key of adjustable) {
      const { min, max } = WATCHLIST_COL_BOUNDS[key];
      normalized[key] = Math.max(min, Math.min(max, normalized[key] + step));
    }
  }

  return {
    symbol: roundWeight(normalized.symbol),
    last: roundWeight(normalized.last),
    chg: roundWeight(normalized.chg),
    chgPct: roundWeight(normalized.chgPct),
  };
}

/**
 * Transfers width between adjacent columns (`leftKey` and `rightKey`) during a horizontal
 * drag of `deltaPx` inside a grid container of width `containerWidthPx`.
 * Total column weight stays invariant and non-adjacent columns remain fixed.
 */
export function resizeWatchlistColumns(
  startWeights: WatchlistColumnWeights,
  leftKey: WatchlistColumnKey,
  rightKey: WatchlistColumnKey,
  deltaPx: number,
  containerWidthPx: number
): WatchlistColumnWeights {
  if (
    !Number.isFinite(deltaPx) ||
    !Number.isFinite(containerWidthPx) ||
    containerWidthPx <= 0 ||
    leftKey === rightKey
  ) {
    return { ...startWeights };
  }

  const totalWeight =
    startWeights.symbol + startWeights.last + startWeights.chg + startWeights.chgPct;
  if (!Number.isFinite(totalWeight) || totalWeight <= 0) {
    return { ...DEFAULT_WATCHLIST_COL_WEIGHTS };
  }

  const pairTotal = startWeights[leftKey] + startWeights[rightKey];
  const leftBounds = WATCHLIST_COL_BOUNDS[leftKey];
  const rightBounds = WATCHLIST_COL_BOUNDS[rightKey];

  const minLeft = Math.max(leftBounds.min, pairTotal - rightBounds.max);
  const maxLeft = Math.min(leftBounds.max, pairTotal - rightBounds.min);

  const deltaWeight = (deltaPx / containerWidthPx) * totalWeight;
  const clampedLeft = Math.max(minLeft, Math.min(maxLeft, startWeights[leftKey] + deltaWeight));
  const nextLeft = roundWeight(clampedLeft);
  const nextRight = roundWeight(pairTotal - nextLeft);

  return {
    ...startWeights,
    [leftKey]: nextLeft,
    [rightKey]: nextRight,
  };
}

export function buildWatchlistGridTemplate(weights: WatchlistColumnWeights): string {
  const safe = sanitizeWatchlistColWeights(weights);
  return `minmax(0, ${safe.symbol}fr) minmax(0, ${safe.last}fr) minmax(0, ${safe.chg}fr) minmax(0, ${safe.chgPct}fr)`;
}

export function loadWatchlistColWeights(): WatchlistColumnWeights {
  if (typeof window === 'undefined') return { ...DEFAULT_WATCHLIST_COL_WEIGHTS };
  try {
    const raw = window.localStorage.getItem(WATCHLIST_COL_WEIGHTS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_WATCHLIST_COL_WEIGHTS };
    const parsed = JSON.parse(raw) as Partial<Record<WatchlistColumnKey, unknown>>;
    return sanitizeWatchlistColWeights(parsed);
  } catch {
    return { ...DEFAULT_WATCHLIST_COL_WEIGHTS };
  }
}

export function saveWatchlistColWeights(weights: WatchlistColumnWeights): void {
  if (typeof window === 'undefined') return;
  try {
    const safe = sanitizeWatchlistColWeights(weights);
    window.localStorage.setItem(WATCHLIST_COL_WEIGHTS_STORAGE_KEY, JSON.stringify(safe));
  } catch {
    // Ignore storage quota / private mode errors
  }
}
