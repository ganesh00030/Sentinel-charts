import type { BybitInterval, MultiChartLayoutType } from '../../shared/types';

export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const SYMBOL_PATTERN = /^[A-Z0-9]+$/;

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
  const cleaned = raw
    .trim()
    .toUpperCase()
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

export const VALID_CHART_TYPES = new Set(['candles', 'hollow', 'heikin_ashi', 'line', 'area']);

export interface SyncedPaneSlot {
  symbol: string;
  interval: BybitInterval;
  chartType: 'candles' | 'hollow' | 'heikin_ashi' | 'line' | 'area';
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

/**
 * Computes a deterministic workspace content signature that ignores volatile local fields
 * (local pane IDs like `tab-1-pane-1` vs `pane-1`, `updatedAtMs`, `sourceClientId`, and object key order)
 * so hydrating a remote Firebase snapshot never bounces an echo write back to Firestore.
 */
export function buildCanonicalWorkspaceSig(ws: WorkspaceSigInput): string {
  const rich = parseFirebaseUiStateJson(ws.uiStateJson);
  let normalizedRich: Record<string, unknown> | null = null;
  if (rich) {
    const copy: Record<string, unknown> = { ...rich };
    const normalizedPanes = normalizeWorkspacePanesForSync(copy.panes);
    if (normalizedPanes) {
      copy.panes = normalizedPanes;
    }
    normalizedRich = copy;
  }
  return canonicalJsonStringify({
    activeSymbol: sanitizeSymbol(ws.activeSymbol),
    activeInterval: sanitizeInterval(String(ws.activeInterval)),
    layoutType: sanitizeLayout(String(ws.layoutType)),
    watchlistSymbols: sanitizeSymbolList(ws.watchlistSymbols ?? []),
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
