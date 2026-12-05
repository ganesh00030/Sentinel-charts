import {
  CRYPTOCAP_USDTD_SYMBOL,
  isCryptocapUsdtD,
  upgradeDefaultWatchlistCollectionsIfNeeded,
  upgradeDefaultWatchlistSymbolsIfNeeded,
  type BybitInterval,
  type MultiChartLayoutType,
  type WatchlistCollection,
} from '../../shared/types';
import {
  normalizeSmcSentinelRule,
  upgradeDefaultAlertsWatchlistIfNeeded,
  upgradeDefaultSmcRulesIfNeeded,
  type SmcSentinelAlertRule,
} from './smcSentinelConfig';

export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const SYMBOL_PATTERN = /^(?:CRYPTOCAP:USDT\.D|[A-Z0-9]+)$/;

export const VALID_INTERVALS = new Set<BybitInterval>([
  '1',
  '3',
  '5',
  '15',
  '30',
  '60',
  '120',
  '240',
  '360',
  '720',
  'D',
  'W',
  'M',
]);

export const VALID_LAYOUTS = new Set<MultiChartLayoutType>(['1x1', '2x1', '1x2', '2x2']);

export const MAX_ID_LENGTH = 128;
export const MAX_SYMBOL_LENGTH = 24;
export const MAX_SYMBOLS_LIST = 200;
export const MAX_UI_STATE_JSON_LENGTH = 450_000;
export const MAX_DRAWINGS_JSON_LENGTH = 450_000;

export function sanitizeId(raw: string, fallbackPrefix = 'doc'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, MAX_ID_LENGTH);
  if (cleaned.length >= 1 && ID_PATTERN.test(cleaned)) return cleaned;
  return `${fallbackPrefix}_${Date.now()}`;
}

export function sanitizeSymbol(raw: string): string {
  const trimmed = raw.trim().toUpperCase();
  if (isCryptocapUsdtD(trimmed)) return CRYPTOCAP_USDTD_SYMBOL;
  const cleaned = trimmed
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, MAX_SYMBOL_LENGTH);
  return cleaned.length >= 3 && SYMBOL_PATTERN.test(cleaned) ? cleaned : 'BTCUSDT';
}

export function sanitizeInterval(raw: string): BybitInterval {
  return VALID_INTERVALS.has(raw as BybitInterval) ? (raw as BybitInterval) : '15';
}

export function sanitizeLayout(raw: string): MultiChartLayoutType {
  return VALID_LAYOUTS.has(raw as MultiChartLayoutType) ? (raw as MultiChartLayoutType) : '1x1';
}

export function sanitizeSymbolList(list: string[], maxSymbols = MAX_SYMBOLS_LIST): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const sym = sanitizeSymbol(raw);
    if (!seen.has(sym)) {
      seen.add(sym);
      out.push(sym);
      if (out.length >= maxSymbols) break;
    }
  }
  return out;
}

export function parseFirebaseUiStateJson(
  raw: string | undefined | null
): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Ignore malformed snapshot
  }
  return null;
}

export const VALID_CHART_TYPES = new Set([
  'candles',
  'volume_candles',
  'hollow',
  'bars',
  'line',
  'area',
  'heikin_ashi',
]);

export interface SyncedPaneSlot {
  symbol: string;
  interval: BybitInterval;
  chartType: 'candles' | 'volume_candles' | 'hollow' | 'bars' | 'line' | 'area' | 'heikin_ashi';
}

export function normalizeWorkspacePanesForSync(rawPanes: unknown): SyncedPaneSlot[] | null {
  if (!Array.isArray(rawPanes) || rawPanes.length !== 4) return null;
  return rawPanes.map((pane) => {
    const rec = pane && typeof pane === 'object' ? (pane as Record<string, unknown>) : {};
    const symbol = typeof rec.symbol === 'string' ? sanitizeSymbol(rec.symbol) : 'BTCUSDT';
    const interval = typeof rec.interval === 'string' ? sanitizeInterval(rec.interval) : '15';
    const chartType =
      typeof rec.chartType === 'string' && VALID_CHART_TYPES.has(rec.chartType)
        ? (rec.chartType as SyncedPaneSlot['chartType'])
        : 'candles';
    return { symbol, interval, chartType };
  });
}

export interface SyncedDesktopTab {
  id: string;
  slot: number;
  layoutType: MultiChartLayoutType;
  panes: SyncedPaneSlot[];
  activePaneId: string;
}

export function normalizeDesktopTabsForSync(rawTabs: unknown): SyncedDesktopTab[] | null {
  if (!Array.isArray(rawTabs) || rawTabs.length === 0) return null;
  const out: SyncedDesktopTab[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < rawTabs.length && out.length < 4; i += 1) {
    const raw = rawTabs[i];
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const rawId = typeof rec.id === 'string' && rec.id.trim() ? sanitizeId(rec.id.trim(), 'dtab') : `dtab-${i + 1}`;
    if (seenIds.has(rawId)) continue;
    const normalizedPanes = normalizeWorkspacePanesForSync(rec.panes);
    if (!normalizedPanes) continue;
    seenIds.add(rawId);
    const slot =
      typeof rec.slot === 'number' && Number.isInteger(rec.slot) && rec.slot >= 1 && rec.slot <= 4
        ? rec.slot
        : out.length + 1;
    const layoutType = sanitizeLayout(typeof rec.layoutType === 'string' ? rec.layoutType : '1x1');
    const rawPanesArr = Array.isArray(rec.panes) ? rec.panes : [];
    const activeIdx =
      typeof rec.activePaneId === 'string'
        ? rawPanesArr.findIndex(
            (p) => p && typeof p === 'object' && (p as Record<string, unknown>).id === rec.activePaneId
          )
        : 0;
    const activePaneIdx = activeIdx >= 0 && activeIdx < 4 ? activeIdx : 0;
    const prefix = rawId === 'dtab-1' ? '' : `${rawId}-`;
    out.push({
      id: rawId,
      slot,
      layoutType,
      panes: normalizedPanes,
      activePaneId: `${prefix}pane-${activePaneIdx + 1}`,
    });
  }
  return out.length > 0 ? out : null;
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  const out: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    const v = obj[key];
    if (v !== undefined) {
      out[key] = canonicalizeValue(v);
    }
  }
  return out;
}

export function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

export interface WorkspaceSigInput {
  activeSymbol: string;
  activeInterval: BybitInterval | string;
  layoutType: MultiChartLayoutType | string;
  watchlistSymbols: string[];
  redFlagSymbols: string[];
  uiStateJson?: string;
}

function stripVolatilePaperFields(rawPaper: unknown): unknown {
  if (!rawPaper || typeof rawPaper !== 'object' || Array.isArray(rawPaper)) return rawPaper;
  const copy = { ...(rawPaper as Record<string, unknown>) };
  delete copy.updatedAt;
  return copy;
}

export function buildBoundedUiStateJson(
  rawJson: string | undefined | null,
  maxChars = MAX_UI_STATE_JSON_LENGTH
): string | undefined {
  if (!rawJson || typeof rawJson !== 'string') return undefined;
  if (rawJson.length <= maxChars) return rawJson;
  const parsed = parseFirebaseUiStateJson(rawJson);
  if (!parsed) return undefined;

  const trimmed: Record<string, unknown> = { ...parsed };
  if (trimmed.paperAccount && typeof trimmed.paperAccount === 'object') {
    const pa = { ...(trimmed.paperAccount as Record<string, unknown>) };
    if (Array.isArray(pa.history) && pa.history.length > 50) {
      pa.history = pa.history.slice(0, 50);
    }
    trimmed.paperAccount = pa;
  }
  let serialized = JSON.stringify(trimmed);
  if (serialized.length <= maxChars) return serialized;

  if (Array.isArray(trimmed.smcRules) && trimmed.smcRules.length > 40) {
    trimmed.smcRules = trimmed.smcRules.slice(0, 40);
  }
  serialized = JSON.stringify(trimmed);
  if (serialized.length <= maxChars) return serialized;

  delete trimmed.indicatorPresets;
  serialized = JSON.stringify(trimmed);
  if (serialized.length <= maxChars) return serialized;

  delete trimmed.paperAccount;
  serialized = JSON.stringify(trimmed);
  return serialized.length <= maxChars ? serialized : undefined;
}

/**
 * Computes a deterministic workspace content signature that ignores volatile local fields
 * (local pane IDs like `tab-1-pane-1` vs `pane-1`, `paperAccount.updatedAt`, `updatedAtMs`, `sourceClientId`,
 * and object key order) so hydrating a remote Firebase snapshot never bounces an echo write back to Firestore.
 */
export function buildCanonicalWorkspaceSig(ws: WorkspaceSigInput): string {
  const rich = parseFirebaseUiStateJson(ws.uiStateJson);
  let normalizedRich: Record<string, unknown> | null = null;
  if (rich) {
    const copy: Record<string, unknown> = { ...rich };
    delete copy.updatedAtMs;
    delete copy.sourceClientId;
    const normalizedPanes = normalizeWorkspacePanesForSync(copy.panes);
    if (normalizedPanes) {
      copy.panes = normalizedPanes;
    }
    const normalizedTabs = normalizeDesktopTabsForSync(copy.desktopTabs);
    if (normalizedTabs) {
      copy.desktopTabs = normalizedTabs;
    }
    if ('paperAccount' in copy) {
      copy.paperAccount = stripVolatilePaperFields(copy.paperAccount);
    }
    if (Array.isArray(copy.watchlists) && copy.watchlists.length > 0) {
      copy.watchlists = upgradeDefaultWatchlistCollectionsIfNeeded(
        copy.watchlists as WatchlistCollection[]
      ).collections;
    }
    if (Array.isArray(copy.smcWatchlist)) {
      const cleanedWl = (copy.smcWatchlist as unknown[])
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim().toUpperCase());
      const dedupedWl = Array.from(new Set(cleanedWl));
      copy.smcWatchlist =
        dedupedWl.length > 0
          ? upgradeDefaultAlertsWatchlistIfNeeded(dedupedWl).watchlist
          : copy.smcWatchlist;
    }
    if (Array.isArray(copy.smcRules) && copy.smcRules.length > 0) {
      const normalizedRules = (copy.smcRules as unknown[])
        .map((r) => normalizeSmcSentinelRule(r))
        .filter((r): r is SmcSentinelAlertRule => r !== null);
      const upgradedRules =
        normalizedRules.length > 0
          ? upgradeDefaultSmcRulesIfNeeded(normalizedRules).rules
          : normalizedRules;
      copy.smcRules = upgradedRules.map(({ updatedAt: _u, ...rest }) => rest);
    }
    normalizedRich = copy;
  }
  const normalizedWatchlistSymbols = upgradeDefaultWatchlistSymbolsIfNeeded(
    sanitizeSymbolList(ws.watchlistSymbols ?? [])
  ).symbols;
  return canonicalJsonStringify({
    activeSymbol: sanitizeSymbol(ws.activeSymbol),
    activeInterval: sanitizeInterval(String(ws.activeInterval)),
    layoutType: sanitizeLayout(String(ws.layoutType)),
    watchlistSymbols: normalizedWatchlistSymbols,
    redFlagSymbols: sanitizeSymbolList(ws.redFlagSymbols ?? []),
    uiState: normalizedRich,
  });
}

export function buildCanonicalDrawingsSig(drawingsBySymbol: Record<string, unknown>): string {
  const cleaned: Record<string, unknown> = {};
  const keys = Object.keys(drawingsBySymbol).sort();
  for (const rawSym of keys) {
    const docVal = drawingsBySymbol[rawSym];
    if (!rawSym || !docVal) continue;
    const sym = rawSym.trim().toUpperCase();
    if (!sym) continue;
    cleaned[sym] = docVal;
  }
  return canonicalJsonStringify(cleaned);
}

export function buildBoundedDrawingsJson(
  drawingsBySymbol: Record<string, unknown>,
  maxChars = MAX_DRAWINGS_JSON_LENGTH
): string {
  const entries = Object.entries(drawingsBySymbol)
    .filter(([sym, docVal]) => Boolean(sym) && Boolean(docVal))
    .sort(([a], [b]) => a.localeCompare(b));
  const full = JSON.stringify(Object.fromEntries(entries));
  if (full.length <= maxChars) return full;

  // Trim oldest/extra symbols safely to stay well below Firestore's 1MB document limit
  const bounded: Record<string, unknown> = {};
  let approxLen = 2;
  for (const [sym, docVal] of entries) {
    const piece = `${JSON.stringify(sym)}:${JSON.stringify(docVal)},`;
    if (approxLen + piece.length > maxChars) continue;
    bounded[sym] = docVal;
    approxLen += piece.length;
  }
  return JSON.stringify(bounded);
}
