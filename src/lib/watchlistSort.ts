import type { BybitTicker, WatchlistCollection, WatchlistSection } from '../../shared/types';

export type WatchlistSortKey = 'symbol' | 'last' | 'chg' | 'chgPct';
export type WatchlistSortDir = 'asc' | 'desc';

export interface WatchlistSortState {
  key: WatchlistSortKey;
  dir: WatchlistSortDir;
}

export const WATCHLIST_SORT_STORAGE_KEY = 'sentinel_watchlist_sort_v1';
export const WATCHLIST_SORT_MAP_STORAGE_KEY = 'sentinel_watchlist_sort_by_id_v1';
export const DEFAULT_WATCHLIST_1_SORT: WatchlistSortState = { key: 'symbol', dir: 'asc' };

export type WatchlistSortMap = Record<string, WatchlistSortState | null>;

function parseWatchlistSortEntry(raw: unknown): WatchlistSortState | null {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = raw as Partial<WatchlistSortState>;
  if (
    (parsed.key === 'symbol' ||
      parsed.key === 'last' ||
      parsed.key === 'chg' ||
      parsed.key === 'chgPct') &&
    (parsed.dir === 'asc' || parsed.dir === 'desc')
  ) {
    return { key: parsed.key, dir: parsed.dir };
  }
  return null;
}

export function getDefaultWatchlistSortForId(watchlistId: string): WatchlistSortState | null {
  return watchlistId === 'list-1' ? { ...DEFAULT_WATCHLIST_1_SORT } : null;
}

export function resolveWatchlistSortForId(
  sortById: WatchlistSortMap,
  watchlistId: string
): WatchlistSortState | null {
  if (Object.prototype.hasOwnProperty.call(sortById, watchlistId)) {
    return sortById[watchlistId] ?? null;
  }
  return getDefaultWatchlistSortForId(watchlistId);
}

export function loadSavedWatchlistSort(): WatchlistSortState | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(WATCHLIST_SORT_STORAGE_KEY);
    if (!raw) return null;
    return parseWatchlistSortEntry(JSON.parse(raw));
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

export function loadSavedWatchlistSortMap(): WatchlistSortMap {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(WATCHLIST_SORT_MAP_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown> | null;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const out: WatchlistSortMap = {};
        for (const [id, entry] of Object.entries(parsed)) {
          if (entry === null) {
            out[id] = null;
          } else {
            const valid = parseWatchlistSortEntry(entry);
            if (valid) out[id] = valid;
          }
        }
        return out;
      }
    }
    const legacy = loadSavedWatchlistSort();
    if (legacy) {
      return { 'list-1': legacy };
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

export function saveWatchlistSortMap(sortById: WatchlistSortMap): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(WATCHLIST_SORT_MAP_STORAGE_KEY, JSON.stringify(sortById));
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

/**
 * Computes the UTC Day-candle price change (`lastPrice - prevDayClose`) matching TradingView,
 * falling back to 24h change until `prevDayClose` is resolved.
 */
export function computeTickerDayChange(ticker: BybitTicker | undefined): number | undefined {
  if (!ticker || !Number.isFinite(ticker.lastPrice) || ticker.lastPrice <= 0) {
    return undefined;
  }
  if (
    typeof ticker.prevDayClose === 'number' &&
    Number.isFinite(ticker.prevDayClose) &&
    ticker.prevDayClose > 0
  ) {
    return ticker.lastPrice - ticker.prevDayClose;
  }
  return computeTickerChange24h(ticker);
}

/**
 * Computes the UTC Day-candle fractional change (`(lastPrice - prevDayClose) / prevDayClose`),
 * falling back to `price24hPcnt` until `prevDayClose` is resolved.
 */
export function computeTickerDayChangePcnt(ticker: BybitTicker | undefined): number | undefined {
  if (!ticker) return undefined;
  if (
    Number.isFinite(ticker.lastPrice) &&
    ticker.lastPrice > 0 &&
    typeof ticker.prevDayClose === 'number' &&
    Number.isFinite(ticker.prevDayClose) &&
    ticker.prevDayClose > 0
  ) {
    return (ticker.lastPrice - ticker.prevDayClose) / ticker.prevDayClose;
  }
  return Number.isFinite(ticker.price24hPcnt) ? ticker.price24hPcnt : undefined;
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
    return computeTickerDayChange(ticker);
  }
  return computeTickerDayChangePcnt(ticker);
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

/**
 * Resolves the next (`'next'` / below) or previous (`'prev'` / above) ticker in the
 * currently displayed watchlist order, wrapping cleanly at list boundaries.
 */
export function resolveAdjacentWatchlistSymbol(
  orderedSymbols: readonly string[],
  currentSymbol: string,
  direction: 'next' | 'prev'
): string | null {
  if (orderedSymbols.length === 0) return null;
  const idx = orderedSymbols.indexOf(currentSymbol);
  let target: string;
  if (idx === -1) {
    target = direction === 'next' ? orderedSymbols[0] : orderedSymbols[orderedSymbols.length - 1];
  } else {
    const step = direction === 'next' ? 1 : -1;
    target = orderedSymbols[(idx + step + orderedSymbols.length) % orderedSymbols.length];
  }
  return target && target !== currentSymbol ? target : null;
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

/**
 * Appends a new symbol to the visual bottom of a watchlist collection.
 * When the collection has sections, appends to the last section's symbol list
 * (expanding it if collapsed) so the new ticker does not jump to the ungrouped top.
 */
export function appendSymbolToWatchlistCollection(
  col: WatchlistCollection,
  symbol: string
): WatchlistCollection {
  if (col.symbols.includes(symbol)) return col;
  const nextSymbols = [...col.symbols, symbol];
  if (!col.sections || col.sections.length === 0) {
    return { ...col, symbols: nextSymbols };
  }
  const lastIdx = col.sections.length - 1;
  const nextSections = col.sections.map((sec, idx) =>
    idx === lastIdx
      ? {
          ...sec,
          symbols: sec.symbols.includes(symbol) ? sec.symbols : [...sec.symbols, symbol],
        }
      : sec
  );
  return {
    ...col,
    symbols: nextSymbols,
    sections: nextSections,
  };
}

export interface WatchlistVisibleOrderSnapshot {
  ungrouped: readonly string[];
  sections?: ReadonlyArray<{ id: string; symbols: readonly string[] }>;
}

function materializeVisibleOrder(
  col: WatchlistCollection,
  visibleOrder?: WatchlistVisibleOrderSnapshot
): WatchlistCollection {
  const normalized = normalizeWatchlistCollection(col);
  if (!visibleOrder) return normalized;

  const validSet = new Set(normalized.symbols);
  const used = new Set<string>();

  const nextSections = (normalized.sections ?? []).map((sec) => {
    const snap = visibleOrder.sections?.find((s) => s.id === sec.id);
    const ordered: string[] = [];
    for (const s of snap?.symbols ?? sec.symbols) {
      if (validSet.has(s) && !used.has(s)) {
        used.add(s);
        ordered.push(s);
      }
    }
    for (const s of sec.symbols) {
      if (validSet.has(s) && !used.has(s)) {
        used.add(s);
        ordered.push(s);
      }
    }
    return { ...sec, symbols: ordered };
  });

  const nextUngrouped: string[] = [];
  for (const s of visibleOrder.ungrouped) {
    if (validSet.has(s) && !used.has(s)) {
      used.add(s);
      nextUngrouped.push(s);
    }
  }
  for (const s of normalized.symbols) {
    if (!used.has(s)) {
      used.add(s);
      nextUngrouped.push(s);
    }
  }

  return {
    ...normalized,
    symbols: [...nextUngrouped, ...nextSections.flatMap((sec) => sec.symbols)],
    ...(nextSections.length > 0 ? { sections: nextSections } : {}),
  };
}

function insertRelativeToTarget(
  list: string[],
  sourceSymbol: string,
  targetSymbol: string,
  position: 'before' | 'after'
): string[] {
  const next = list.filter((s) => s !== sourceSymbol);
  const targetIdx = next.indexOf(targetSymbol);
  if (targetIdx === -1) {
    return [...next, sourceSymbol];
  }
  const insertIdx = position === 'before' ? targetIdx : targetIdx + 1;
  next.splice(insertIdx, 0, sourceSymbol);
  return next;
}

/**
 * Reorders `sourceSymbol` directly before or after `targetSymbol` inside `targetSectionId`
 * (or the top ungrouped list when `targetSectionId === null`). Supports dragging within the
 * same list/section or across sections, and preserves visible order if transitioning from a
 * column-sorted view into custom user order.
 */
export function reorderSymbolInWatchlistCollection(
  col: WatchlistCollection,
  sourceSymbol: string,
  targetSymbol: string,
  targetSectionId: string | null,
  position: 'before' | 'after',
  visibleOrder?: WatchlistVisibleOrderSnapshot
): WatchlistCollection {
  if (!sourceSymbol || !targetSymbol || sourceSymbol === targetSymbol) {
    return col;
  }
  const base = materializeVisibleOrder(col, visibleOrder);
  if (!base.symbols.includes(sourceSymbol)) {
    return col;
  }

  const baseSections = base.sections ?? [];
  let nextUngrouped = getUngroupedWatchlistSymbols(base).filter((s) => s !== sourceSymbol);
  let nextSections = baseSections.map((sec) => ({
    ...sec,
    symbols: sec.symbols.filter((s) => s !== sourceSymbol),
  }));

  if (targetSectionId === null || !nextSections.some((sec) => sec.id === targetSectionId)) {
    nextUngrouped = insertRelativeToTarget(nextUngrouped, sourceSymbol, targetSymbol, position);
  } else {
    nextSections = nextSections.map((sec) =>
      sec.id === targetSectionId
        ? {
            ...sec,
            collapsed: false,
            symbols: insertRelativeToTarget(sec.symbols, sourceSymbol, targetSymbol, position),
          }
        : sec
    );
  }

  return {
    ...base,
    symbols: [...nextUngrouped, ...nextSections.flatMap((sec) => sec.symbols)],
    ...(nextSections.length > 0 ? { sections: nextSections } : {}),
  };
}

/**
 * Moves `symbol` one slot up or down within its current watchlist list or section.
 */
export function nudgeSymbolInWatchlistCollection(
  col: WatchlistCollection,
  symbol: string,
  direction: 'up' | 'down',
  visibleOrder?: WatchlistVisibleOrderSnapshot
): WatchlistCollection {
  const base = materializeVisibleOrder(col, visibleOrder);
  if (!base.symbols.includes(symbol)) return col;

  const delta = direction === 'up' ? -1 : 1;
  const baseSections = base.sections ?? [];
  const nextUngrouped = getUngroupedWatchlistSymbols(base);
  const ungroupedIdx = nextUngrouped.indexOf(symbol);

  if (ungroupedIdx !== -1) {
    const swapIdx = ungroupedIdx + delta;
    if (swapIdx < 0 || swapIdx >= nextUngrouped.length) return col;
    const reordered = [...nextUngrouped];
    [reordered[ungroupedIdx], reordered[swapIdx]] = [reordered[swapIdx], reordered[ungroupedIdx]];
    return {
      ...base,
      symbols: [...reordered, ...baseSections.flatMap((sec) => sec.symbols)],
      ...(baseSections.length > 0 ? { sections: baseSections } : {}),
    };
  }

  let changed = false;
  const nextSections = baseSections.map((sec) => {
    const idx = sec.symbols.indexOf(symbol);
    if (idx === -1) return sec;
    const swapIdx = idx + delta;
    if (swapIdx < 0 || swapIdx >= sec.symbols.length) return sec;
    changed = true;
    const reordered = [...sec.symbols];
    [reordered[idx], reordered[swapIdx]] = [reordered[swapIdx], reordered[idx]];
    return { ...sec, symbols: reordered };
  });

  if (!changed) return col;

  return {
    ...base,
    symbols: [...nextUngrouped, ...nextSections.flatMap((sec) => sec.symbols)],
    ...(nextSections.length > 0 ? { sections: nextSections } : {}),
  };
}
