import type { BybitTicker, WatchlistCollection, WatchlistSection } from '../../shared/types';

export type WatchlistSortKey = 'symbol' | 'last' | 'chg' | 'chgPct';
export type WatchlistSortDir = 'asc' | 'desc';

export interface WatchlistSortState {
  key: WatchlistSortKey;
  dir: WatchlistSortDir;
}

export const WATCHLIST_SORT_STORAGE_KEY = 'sentinel_watchlist_sort_v1';

export function loadSavedWatchlistSort(): WatchlistSortState | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(WATCHLIST_SORT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WatchlistSortState> | null;
    if (
      parsed &&
      (parsed.key === 'symbol' ||
        parsed.key === 'last' ||
        parsed.key === 'chg' ||
        parsed.key === 'chgPct') &&
      (parsed.dir === 'asc' || parsed.dir === 'desc')
    ) {
      return { key: parsed.key, dir: parsed.dir };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function saveWatchlistSort(sort: WatchlistSortState | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (sort) {
      window.localStorage.setItem(WATCHLIST_SORT_STORAGE_KEY, JSON.stringify(sort));
    } else {
      window.localStorage.removeItem(WATCHLIST_SORT_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Computes the absolute 24h price change from `prevPrice24h` when available,
 * or derives it accurately from `lastPrice` and Bybit's `price24hPcnt` ratio.
 */
export function computeTickerChange24h(ticker: BybitTicker | undefined): number | undefined {
  if (!ticker || !Number.isFinite(ticker.lastPrice) || ticker.lastPrice <= 0) {
    return undefined;
  }
  if (
    typeof ticker.prevPrice24h === 'number' &&
    Number.isFinite(ticker.prevPrice24h) &&
    ticker.prevPrice24h > 0
  ) {
    return ticker.lastPrice - ticker.prevPrice24h;
  }
  if (Number.isFinite(ticker.price24hPcnt)) {
    const denom = 1 + ticker.price24hPcnt;
    if (denom > 0) {
      return ticker.lastPrice - ticker.lastPrice / denom;
    }
  }
  return undefined;
}

export function formatPriceChange(change: number | undefined, priceScale = 2): string {
  if (change === undefined || !Number.isFinite(change)) return '—';
  const normalized = Object.is(change, -0) ? 0 : change;
  return normalized.toLocaleString('en-US', {
    minimumFractionDigits: priceScale,
    maximumFractionDigits: priceScale,
  });
}

/**
 * Cycles column sorting cleanly:
 * - `symbol`: asc (A→Z) → desc (Z→A) → null (custom order)
 * - `last`, `chg`, `chgPct`: desc (high→low) → asc (low→high) → null (custom order)
 */
export function nextWatchlistSort(
  current: WatchlistSortState | null,
  clickedKey: WatchlistSortKey
): WatchlistSortState | null {
  if (!current || current.key !== clickedKey) {
    return {
      key: clickedKey,
      dir: clickedKey === 'symbol' ? 'asc' : 'desc',
    };
  }
  const initialDir: WatchlistSortDir = clickedKey === 'symbol' ? 'asc' : 'desc';
  if (current.dir === initialDir) {
    return {
      key: clickedKey,
      dir: initialDir === 'asc' ? 'desc' : 'asc',
    };
  }
  return null;
}

function getNumericMetric(
  ticker: BybitTicker | undefined,
  key: Exclude<WatchlistSortKey, 'symbol'>
): number | undefined {
  if (!ticker) return undefined;
  if (key === 'last') {
    return Number.isFinite(ticker.lastPrice) && ticker.lastPrice > 0 ? ticker.lastPrice : undefined;
  }
  if (key === 'chg') {
    return computeTickerChange24h(ticker);
  }
  return Number.isFinite(ticker.price24hPcnt) ? ticker.price24hPcnt : undefined;
}

export function sortWatchlistSymbols(
  symbols: readonly string[],
  tickers: Record<string, BybitTicker>,
  sort: WatchlistSortState | null
): string[] {
  if (!sort) return [...symbols];

  return symbols
    .map((symbol, index) => ({ symbol, index }))
    .sort((a, b) => {
      if (sort.key === 'symbol') {
        const cmp = a.symbol.localeCompare(b.symbol, undefined, { numeric: true });
        if (cmp !== 0) return sort.dir === 'asc' ? cmp : -cmp;
        return a.index - b.index;
      }

      const av = getNumericMetric(tickers[a.symbol], sort.key);
      const bv = getNumericMetric(tickers[b.symbol], sort.key);
      const aOk = av !== undefined && Number.isFinite(av);
      const bOk = bv !== undefined && Number.isFinite(bv);

      // Push missing ticker rows to the bottom regardless of asc/desc
      if (!aOk && !bOk) return a.index - b.index;
      if (!aOk) return 1;
      if (!bOk) return -1;

      if (av !== bv) {
        return sort.dir === 'asc' ? av - bv : bv - av;
      }
      return a.index - b.index;
    })
    .map((item) => item.symbol);
}

// ── Watchlist Sections Helpers ────────────────────────────────────────────────────────

export function normalizeWatchlistCollection(col: WatchlistCollection): WatchlistCollection {
  const uniqueSymbols = Array.from(new Set(col.symbols));
  const validSet = new Set(uniqueSymbols);
  const rawSections = Array.isArray(col.sections) ? col.sections : [];
  if (rawSections.length === 0) {
    return { ...col, symbols: uniqueSymbols };
  }

  const assigned = new Set<string>();
  const sections: WatchlistSection[] = rawSections.map((sec) => {
    const cleanSyms: string[] = [];
    for (const s of sec.symbols ?? []) {
      if (validSet.has(s) && !assigned.has(s)) {
        assigned.add(s);
        cleanSyms.push(s);
      }
    }
    return {
      id: sec.id,
      name: sec.name.trim() || 'Section',
      symbols: cleanSyms,
      ...(sec.collapsed ? { collapsed: true } : {}),
    };
  });

  return {
    ...col,
    symbols: uniqueSymbols,
    sections,
  };
}

export function getUngroupedWatchlistSymbols(col: WatchlistCollection): string[] {
  const assigned = new Set<string>();
  for (const sec of col.sections ?? []) {
    for (const s of sec.symbols ?? []) {
      assigned.add(s);
    }
  }
  return col.symbols.filter((s) => !assigned.has(s));
}

/**
 * Produces the flattened top-to-bottom symbol order of a watchlist collection
 * matching the Watchlist panel (ungrouped symbols first, then each section's symbols,
 * all sorted by the active WatchlistSortState).
 */
export function getSortedWatchlistCollectionSymbols(
  col: WatchlistCollection | undefined,
  tickers: Record<string, BybitTicker>,
  sort: WatchlistSortState | null
): string[] {
  if (!col) return [];
  const normalized = normalizeWatchlistCollection(col);
  if (!normalized.sections || normalized.sections.length === 0) {
    return sortWatchlistSymbols(normalized.symbols, tickers, sort);
  }
  const ungrouped = sortWatchlistSymbols(
    getUngroupedWatchlistSymbols(normalized),
    tickers,
    sort
  );
  const sectioned = normalized.sections.flatMap((sec) =>
    sortWatchlistSymbols(sec.symbols, tickers, sort)
  );
  return [...ungrouped, ...sectioned];
}

export function createWatchlistSection(
  col: WatchlistCollection,
  rawName: string,
  sectionId?: string
): WatchlistCollection {
  const trimmed = rawName.trim();
  const baseSections = col.sections ?? [];
  const name = trimmed || `Section ${baseSections.length + 1}`;
  const id = sectionId || `sec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const nextSec: WatchlistSection = {
    id,
    name,
    symbols: [],
  };
  return {
    ...col,
    sections: [...baseSections, nextSec],
  };
}

export function renameWatchlistSection(
  col: WatchlistCollection,
  sectionId: string,
  rawName: string
): WatchlistCollection {
  const name = rawName.trim();
  if (!name || !col.sections) return col;
  return {
    ...col,
    sections: col.sections.map((sec) => (sec.id === sectionId ? { ...sec, name } : sec)),
  };
}

export function toggleWatchlistSectionCollapsed(
  col: WatchlistCollection,
  sectionId: string
): WatchlistCollection {
  if (!col.sections) return col;
  return {
    ...col,
    sections: col.sections.map((sec) =>
      sec.id === sectionId ? { ...sec, collapsed: !sec.collapsed } : sec
    ),
  };
}

export function deleteWatchlistSection(
  col: WatchlistCollection,
  sectionId: string
): WatchlistCollection {
  if (!col.sections) return col;
  const remaining = col.sections.filter((sec) => sec.id !== sectionId);
  return {
    ...col,
    sections: remaining.length > 0 ? remaining : undefined,
  };
}

export function moveSymbolToWatchlistSection(
  col: WatchlistCollection,
  symbol: string,
  targetSectionId: string | null
): WatchlistCollection {
  const symbols = col.symbols.includes(symbol) ? col.symbols : [...col.symbols, symbol];
  const baseSections = col.sections ?? [];
  const nextSections = baseSections.map((sec) => {
    const without = sec.symbols.filter((s) => s !== symbol);
    if (targetSectionId && sec.id === targetSectionId) {
      return { ...sec, symbols: [...without, symbol], collapsed: false };
    }
    return { ...sec, symbols: without };
  });
  return {
    ...col,
    symbols,
    ...(nextSections.length > 0 ? { sections: nextSections } : {}),
  };
}

export function removeSymbolFromWatchlistCollection(
  col: WatchlistCollection,
  symbol: string
): WatchlistCollection {
  const symbols = col.symbols.filter((s) => s !== symbol);
  if (!col.sections) {
    return { ...col, symbols };
  }
  return {
    ...col,
    symbols,
    sections: col.sections.map((sec) => ({
      ...sec,
      symbols: sec.symbols.filter((s) => s !== symbol),
    })),
  };
}

