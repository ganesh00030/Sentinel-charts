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
  dedupeSmcSentinelRules,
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

export function normalizeHiddenIndicatorKeys(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().slice(0, 64);
    if (!cleaned) continue;
    seen.add(cleaned);
    if (seen.size >= 50) break;
  }
  return Array.from(seen).sort();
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
  'footprint',
  'hollow',
  'bars',
  'line',
  'area',
  'heikin_ashi',
]);

export interface SyncedPaneSlot {
  symbol: string;
  interval: BybitInterval;
  chartType:
    | 'candles'
    | 'volume_candles'
    | 'footprint'
    | 'hollow'
    | 'bars'
    | 'line'
    | 'area'
    | 'heikin_ashi';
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
  const compactPaper = (execLimit: number, histLimit: number) => {
    if (!trimmed.paperAccount || typeof trimmed.paperAccount !== 'object') return;
    const pa = { ...(trimmed.paperAccount as Record<string, unknown>) };
    if (Array.isArray(pa.executions) && pa.executions.length > execLimit) {
      pa.executions = pa.executions.slice(0, execLimit);
    }
    if (Array.isArray(pa.history) && pa.history.length > histLimit) {
      pa.history = pa.history.slice(0, histLimit);
    }
    trimmed.paperAccount = pa;
  };

  compactPaper(100, 100);
  let serialized = JSON.stringify(trimmed);
  if (serialized.length <= maxChars) return serialized;

  compactPaper(30, 80);
  serialized = JSON.stringify(trimmed);
  if (serialized.length <= maxChars) return serialized;

  if (Array.isArray(trimmed.smcRules) && trimmed.smcRules.length > 40) {
    trimmed.smcRules = trimmed.smcRules.slice(0, 40);
  }
  serialized = JSON.stringify(trimmed);
  if (serialized.length <= maxChars) return serialized;

  // Trim bulky non-trade UI blobs before discarding paper trade history or active positions/orders
  compactPaper(0, 60);
  serialized = JSON.stringify(trimmed);
  if (serialized.length <= maxChars) return serialized;

  delete trimmed.indicatorPresets;
  serialized = JSON.stringify(trimmed);
  if (serialized.length <= maxChars) return serialized;

  delete trimmed.drawingTemplates;
  serialized = JSON.stringify(trimmed);
  if (serialized.length <= maxChars) return serialized;

  delete trimmed.smcRules;
  serialized = JSON.stringify(trimmed);
  if (serialized.length <= maxChars) return serialized;

  // Compact history and cancellation tombstones gently while preserving active positions, orders, and balances
  if (trimmed.paperAccount && typeof trimmed.paperAccount === 'object') {
    const trimCancelledOrderIds = (
      raw: unknown,
      limit: number
    ): Record<string, number> | undefined => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
      const entries = Object.entries(raw as Record<string, unknown>).filter(
        (entry): entry is [string, number] =>
          typeof entry[0] === 'string' &&
          entry[0].length > 0 &&
          typeof entry[1] === 'number' &&
          Number.isFinite(entry[1]) &&
          entry[1] > 0
      );
      if (entries.length === 0) return undefined;
      entries.sort((a, b) => b[1] - a[1]);
      return Object.fromEntries(entries.slice(0, limit));
    };

    const pa = { ...(trimmed.paperAccount as Record<string, unknown>) };
    pa.executions = [];
    if (Array.isArray(pa.history) && pa.history.length > 30) {
      pa.history = pa.history.slice(0, 30);
    }
    if (Array.isArray(pa.positions) && pa.positions.length > 50) {
      pa.positions = pa.positions.slice(0, 50);
    }
    if (Array.isArray(pa.orders) && pa.orders.length > 50) {
      pa.orders = pa.orders.slice(0, 50);
    }
    const keptCancelled50 = trimCancelledOrderIds(pa.cancelledOrderIds, 50);
    if (keptCancelled50) {
      pa.cancelledOrderIds = keptCancelled50;
    } else {
      delete pa.cancelledOrderIds;
    }
    trimmed.paperAccount = pa;
    serialized = JSON.stringify(trimmed);
    if (serialized.length <= maxChars) return serialized;

    if (Array.isArray(pa.history) && pa.history.length > 10) {
      pa.history = pa.history.slice(0, 10);
    }
    const keptCancelled20 = trimCancelledOrderIds(pa.cancelledOrderIds, 20);
    if (keptCancelled20) {
      pa.cancelledOrderIds = keptCancelled20;
    } else {
      delete pa.cancelledOrderIds;
    }
    trimmed.paperAccount = pa;
    serialized = JSON.stringify(trimmed);
    if (serialized.length <= maxChars) return serialized;

    pa.history = [];
    delete pa.cancelledOrderIds;
    trimmed.paperAccount = pa;
    serialized = JSON.stringify(trimmed);
    if (serialized.length <= maxChars) return serialized;
  }

  delete trimmed.paperAccount;
  serialized = JSON.stringify(trimmed);
  if (serialized.length <= maxChars) return serialized;

  const minimalFallback = JSON.stringify({
    ...(trimmed.sourceDevice ? { sourceDevice: trimmed.sourceDevice } : {}),
    ...(trimmed.desktopChartState ? { desktopChartState: trimmed.desktopChartState } : {}),
    ...(trimmed.mobileChartState ? { mobileChartState: trimmed.mobileChartState } : {}),
    ...(trimmed.watchlists ? { watchlists: trimmed.watchlists } : {}),
    ...(trimmed.activeWatchlistId ? { activeWatchlistId: trimmed.activeWatchlistId } : {}),
    ...(trimmed.updatedAtMs ? { updatedAtMs: trimmed.updatedAtMs } : {}),
    ...(trimmed.sourceClientId ? { sourceClientId: trimmed.sourceClientId } : {}),
  });
  return minimalFallback.length <= maxChars ? minimalFallback : '{}';
}

export type WorkspaceDeviceKind = 'desktop' | 'mobile';

export interface ScopedChartViewportState {
  activeSymbol: string;
  activeInterval: BybitInterval;
  layoutType: MultiChartLayoutType;
  activeDesktopTabId?: string;
  activePaneId?: string;
  panes?: SyncedPaneSlot[];
  desktopTabs?: SyncedDesktopTab[];
}

export function normalizeScopedChartViewportState(raw: unknown): ScopedChartViewportState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const desktopTabs = normalizeDesktopTabsForSync(rec.desktopTabs);
  const panes = normalizeWorkspacePanesForSync(rec.panes);
  const activeDesktopTabId =
    typeof rec.activeDesktopTabId === 'string' && rec.activeDesktopTabId.trim()
      ? sanitizeId(rec.activeDesktopTabId.trim(), 'dtab')
      : undefined;
  const activePaneId =
    typeof rec.activePaneId === 'string' && rec.activePaneId.trim()
      ? sanitizeId(rec.activePaneId.trim(), 'pane')
      : undefined;

  let resolvedSymbol =
    typeof rec.activeSymbol === 'string' && rec.activeSymbol.trim()
      ? sanitizeSymbol(rec.activeSymbol)
      : '';
  let resolvedInterval =
    typeof rec.activeInterval === 'string' && VALID_INTERVALS.has(rec.activeInterval as BybitInterval)
      ? (rec.activeInterval as BybitInterval)
      : ('' as BybitInterval | '');
  let resolvedLayout =
    typeof rec.layoutType === 'string' && VALID_LAYOUTS.has(rec.layoutType as MultiChartLayoutType)
      ? (rec.layoutType as MultiChartLayoutType)
      : ('' as MultiChartLayoutType | '');

  if (desktopTabs && desktopTabs.length > 0) {
    const targetTab =
      (activeDesktopTabId ? desktopTabs.find((t) => t.id === activeDesktopTabId) : undefined) ??
      desktopTabs[0];
    if (!resolvedLayout) resolvedLayout = targetTab.layoutType;
    const prefix = targetTab.id === 'dtab-1' ? '' : `${targetTab.id}-`;
    const desiredPaneId = activePaneId ?? targetTab.activePaneId;
    const activeIdx = targetTab.panes.findIndex((_, idx) => `${prefix}pane-${idx + 1}` === desiredPaneId);
    const targetPane = targetTab.panes[activeIdx >= 0 ? activeIdx : 0] ?? targetTab.panes[0];
    if (targetPane) {
      if (!resolvedSymbol) resolvedSymbol = targetPane.symbol;
      if (!resolvedInterval) resolvedInterval = targetPane.interval;
    }
  } else if (panes && panes.length > 0) {
    const match = /^pane-([1-4])$/.exec(activePaneId ?? '');
    const idx = match ? Number(match[1]) - 1 : 0;
    const targetPane = panes[idx] ?? panes[0];
    if (!resolvedSymbol) resolvedSymbol = targetPane.symbol;
    if (!resolvedInterval) resolvedInterval = targetPane.interval;
  }

  if (!resolvedSymbol && !desktopTabs && !panes) {
    return null;
  }

  return {
    activeSymbol: resolvedSymbol || 'BTCUSDT',
    activeInterval: resolvedInterval || '15',
    layoutType: resolvedLayout || '1x1',
    ...(activeDesktopTabId ? { activeDesktopTabId } : {}),
    ...(activePaneId ? { activePaneId } : {}),
    ...(panes ? { panes } : {}),
    ...(desktopTabs ? { desktopTabs } : {}),
  };
}

/**
 * Resolves which chart viewport (symbol, timeframe, panes, tabs) a device should apply from a
 * remote workspace snapshot. Desktop (`desktopChartState`) and Mobile (`mobileChartState`) stay
 * completely independent so changing a USDT pair on Desktop never forces Mobile to switch (and
 * vice versa), while preserving both states across writes.
 */
export function resolveScopedWorkspaceChartUpdate(params: {
  rich: Record<string, unknown> | null;
  deviceKind: WorkspaceDeviceKind;
  activeSymbol?: string;
  activeInterval?: BybitInterval;
  layoutType?: MultiChartLayoutType;
}): {
  applyChartState: ScopedChartViewportState | null;
  remoteDesktopChartState: ScopedChartViewportState | null;
  remoteMobileChartState: ScopedChartViewportState | null;
} {
  const { rich, deviceKind } = params;
  const remoteDesktopChartState = normalizeScopedChartViewportState(rich?.desktopChartState);
  const remoteMobileChartState = normalizeScopedChartViewportState(rich?.mobileChartState);
  const sourceDevice =
    rich?.sourceDevice === 'desktop' || rich?.sourceDevice === 'mobile'
      ? (rich.sourceDevice as WorkspaceDeviceKind)
      : null;

  const buildLegacyChartState = (): ScopedChartViewportState | null => {
    if (rich) {
      const fromLegacyRich = normalizeScopedChartViewportState({
        activeSymbol: params.activeSymbol,
        activeInterval: params.activeInterval,
        layoutType: params.layoutType,
        activeDesktopTabId: rich.activeDesktopTabId,
        activePaneId: rich.activePaneId,
        panes: rich.panes,
        desktopTabs: rich.desktopTabs,
      });
      if (fromLegacyRich) return fromLegacyRich;
    }
    if (params.activeSymbol || params.activeInterval || params.layoutType) {
      return normalizeScopedChartViewportState({
        activeSymbol: params.activeSymbol ?? 'BTCUSDT',
        activeInterval: params.activeInterval ?? '15',
        layoutType: params.layoutType ?? '1x1',
      });
    }
    return null;
  };

  if (deviceKind === 'mobile') {
    return {
      applyChartState: remoteMobileChartState,
      remoteDesktopChartState,
      remoteMobileChartState,
    };
  }

  const applyChartState =
    remoteDesktopChartState ?? (sourceDevice === 'mobile' ? null : buildLegacyChartState());
  return {
    applyChartState,
    remoteDesktopChartState,
    remoteMobileChartState,
  };
}

/**
 * Computes a deterministic workspace content signature that ignores volatile local fields
 * (local pane IDs like `tab-1-pane-1` vs `pane-1`, `paperAccount.updatedAt`, `updatedAtMs`, `sourceClientId`,
 * `sourceDevice`, and object key order) so hydrating a remote Firebase snapshot never bounces an echo write back to Firestore.
 */
export function buildCanonicalWorkspaceSig(ws: WorkspaceSigInput): string {
  const rich = parseFirebaseUiStateJson(ws.uiStateJson);
  let normalizedRich: Record<string, unknown> | null = null;
  if (rich) {
    const copy: Record<string, unknown> = { ...rich };
    delete copy.updatedAtMs;
    delete copy.sourceClientId;
    delete copy.sourceDevice;
    const normalizedPanes = normalizeWorkspacePanesForSync(copy.panes);
    if (normalizedPanes) {
      copy.panes = normalizedPanes;
    }
    const normalizedTabs = normalizeDesktopTabsForSync(copy.desktopTabs);
    if (normalizedTabs) {
      copy.desktopTabs = normalizedTabs;
    }
    if ('desktopChartState' in copy) {
      const normalizedDesktop = normalizeScopedChartViewportState(copy.desktopChartState);
      if (normalizedDesktop) {
        copy.desktopChartState = normalizedDesktop;
      } else {
        delete copy.desktopChartState;
      }
    }
    if ('mobileChartState' in copy) {
      const normalizedMobile = normalizeScopedChartViewportState(copy.mobileChartState);
      if (normalizedMobile) {
        copy.mobileChartState = normalizedMobile;
      } else {
        delete copy.mobileChartState;
      }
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
      const normalizedRules = dedupeSmcSentinelRules(
        (copy.smcRules as unknown[])
          .map((r) => normalizeSmcSentinelRule(r))
          .filter((r): r is SmcSentinelAlertRule => r !== null)
      );
      const upgradedRules =
        normalizedRules.length > 0
          ? upgradeDefaultSmcRulesIfNeeded(normalizedRules).rules
          : normalizedRules;
      copy.smcRules = upgradedRules.map(({ updatedAt: _u, ...rest }) => rest);
    }
    if (
      'drawingTemplates' in copy &&
      copy.drawingTemplates &&
      typeof copy.drawingTemplates === 'object' &&
      !Array.isArray(copy.drawingTemplates)
    ) {
      const rawTemplates = copy.drawingTemplates as Record<string, unknown>;
      const normalizedTemplates: Record<string, Array<{ name: string; settings: Record<string, unknown> }>> = {};
      for (const toolType of Object.keys(rawTemplates).sort()) {
        const rawList = rawTemplates[toolType];
        if (!Array.isArray(rawList)) continue;
        const byName = new Map<string, { name: string; settings: Record<string, unknown> }>();
        for (const item of rawList) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as { name?: unknown; settings?: unknown };
          const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 60) : '';
          if (!name || !rec.settings || typeof rec.settings !== 'object' || Array.isArray(rec.settings)) {
            continue;
          }
          byName.set(name, { name, settings: rec.settings as Record<string, unknown> });
        }
        const sortedEntries = Array.from(byName.values()).sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
        );
        if (sortedEntries.length > 0) {
          normalizedTemplates[toolType] = sortedEntries;
        }
      }
      copy.drawingTemplates = normalizedTemplates;
    }
    if ('hiddenIndicatorKeys' in copy) {
      const normalizedHidden = normalizeHiddenIndicatorKeys(copy.hiddenIndicatorKeys);
      if (normalizedHidden.length > 0) {
        copy.hiddenIndicatorKeys = normalizedHidden;
      } else {
        delete copy.hiddenIndicatorKeys;
      }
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

export interface SyncDrawingEntryLike {
  version?: number;
  drawings?: unknown[];
  updatedAtMs?: number;
  deletedAtMs?: number;
  [key: string]: unknown;
}

function getDrawingEntryList(entry: unknown): unknown[] {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
  const list = (entry as { drawings?: unknown }).drawings;
  return Array.isArray(list) ? list : [];
}

function isDrawingEntryTombstone(entry: unknown): boolean {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
  const rec = entry as SyncDrawingEntryLike;
  if (getDrawingEntryList(rec).length > 0) return false;
  return (
    typeof rec.deletedAtMs === 'number' &&
    Number.isFinite(rec.deletedAtMs) &&
    rec.deletedAtMs > 0
  );
}

function getDrawingEntryTs(entry: unknown): number {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return 0;
  const rec = entry as SyncDrawingEntryLike;
  const u = typeof rec.updatedAtMs === 'number' && Number.isFinite(rec.updatedAtMs) ? rec.updatedAtMs : 0;
  const d = typeof rec.deletedAtMs === 'number' && Number.isFinite(rec.deletedAtMs) ? rec.deletedAtMs : 0;
  return Math.max(u, d);
}

export function buildCanonicalDrawingsSig(drawingsBySymbol: Record<string, unknown>): string {
  const cleaned: Record<string, unknown> = {};
  const keys = Object.keys(drawingsBySymbol).sort();
  for (const rawSym of keys) {
    const docVal = drawingsBySymbol[rawSym];
    if (!rawSym || !docVal || typeof docVal !== 'object' || Array.isArray(docVal)) continue;
    const sym = rawSym.trim().toUpperCase();
    if (!sym) continue;
    const drawings = getDrawingEntryList(docVal);
    if (drawings.length === 0) continue;
    const version =
      typeof (docVal as { version?: unknown }).version === 'number'
        ? (docVal as { version: number }).version
        : 1;
    cleaned[sym] = { version, drawings };
  }
  return canonicalJsonStringify(cleaned);
}

const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

function getUtf8ByteLength(value: string): number {
  if (utf8Encoder) return utf8Encoder.encode(value).byteLength;
  let bytes = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

export function buildCanonicalDrawingsSyncSig(drawingsBySymbol: Record<string, unknown>): string {
  const cleaned: Record<string, unknown> = {};
  const keys = Object.keys(drawingsBySymbol).sort();
  for (const rawSym of keys) {
    const docVal = drawingsBySymbol[rawSym];
    if (!rawSym || !docVal || typeof docVal !== 'object' || Array.isArray(docVal)) continue;
    const sym = rawSym.trim().toUpperCase();
    if (!sym) continue;
    const drawings = getDrawingEntryList(docVal);
    const version =
      typeof (docVal as { version?: unknown }).version === 'number'
        ? (docVal as { version: number }).version
        : 1;
    if (drawings.length > 0) {
      cleaned[sym] = { version, drawings };
    } else if (isDrawingEntryTombstone(docVal)) {
      cleaned[sym] = { version, deletedAtMs: getDrawingEntryTs(docVal), drawings: [] };
    }
  }
  return canonicalJsonStringify(cleaned);
}

export function buildBoundedDrawingsPayload(
  drawingsBySymbol: Record<string, unknown>,
  maxBytes = MAX_DRAWINGS_JSON_LENGTH
): { json: string; includedSymbols: string[] } {
  const normalizedEntries: Array<[string, unknown, number, boolean]> = [];
  const seen = new Set<string>();
  for (const [rawSym, docVal] of Object.entries(drawingsBySymbol)) {
    const sym = rawSym.trim().toUpperCase();
    if (!sym || seen.has(sym) || !docVal || typeof docVal !== 'object' || Array.isArray(docVal)) {
      continue;
    }
    const list = getDrawingEntryList(docVal);
    const hasDrawings = list.length > 0;
    const hasTombstone = !hasDrawings && isDrawingEntryTombstone(docVal);
    if (!hasDrawings && !hasTombstone) continue;
    seen.add(sym);
    normalizedEntries.push([sym, docVal, getDrawingEntryTs(docVal), hasDrawings]);
  }

  normalizedEntries.sort(([a], [b]) => a.localeCompare(b));
  const full = JSON.stringify(
    Object.fromEntries(normalizedEntries.map(([sym, docVal]) => [sym, docVal]))
  );
  if (getUtf8ByteLength(full) <= maxBytes) {
    return {
      json: full,
      includedSymbols: normalizedEntries.map(([sym]) => sym),
    };
  }

  // Keep active non-empty drawings before tombstones, prioritizing most recently updated symbols
  const prioritized = [...normalizedEntries].sort((a, b) => {
    if (a[3] !== b[3]) return a[3] ? -1 : 1;
    if (a[2] !== b[2]) return b[2] - a[2];
    return a[0].localeCompare(b[0]);
  });

  const selected: Array<[string, unknown]> = [];
  let approxBytes = 2;
  for (const [sym, docVal] of prioritized) {
    const pieceBytes = getUtf8ByteLength(`${JSON.stringify(sym)}:${JSON.stringify(docVal)},`);
    if (approxBytes + pieceBytes > maxBytes) continue;
    selected.push([sym, docVal]);
    approxBytes += pieceBytes;
  }
  selected.sort(([a], [b]) => a.localeCompare(b));
  return {
    json: JSON.stringify(Object.fromEntries(selected)),
    includedSymbols: selected.map(([sym]) => sym),
  };
}

export function buildBoundedDrawingsJson(
  drawingsBySymbol: Record<string, unknown>,
  maxChars = MAX_DRAWINGS_JSON_LENGTH
): string {
  return buildBoundedDrawingsPayload(drawingsBySymbol, maxChars).json;
}

export interface ReconcileDrawingsMapsInput {
  localMap: Record<string, SyncDrawingEntryLike>;
  remoteMap: Record<string, SyncDrawingEntryLike>;
  dirtySymbols?: ReadonlySet<string> | readonly string[];
  isInitialHydration: boolean;
  remoteSnapshotTs?: number;
  localSnapshotTs?: number;
  lastSyncedMap?: Record<string, SyncDrawingEntryLike>;
}

export interface ReconcileDrawingsMapsResult {
  mergedMap: Record<string, SyncDrawingEntryLike>;
  changedSymbols: string[];
  deletedSymbols: string[];
  shouldPushMergedToRemote: boolean;
}

/**
 * Per-symbol non-destructive cross-device drawings reconciliation:
 * - Never wipes a local ticker missing from a partial or 450KB-truncated remote snapshot
 * - Propagates intentional deletions strictly via per-symbol deletedAtMs/empty-doc tombstones
 * - Accepts clean remote edits regardless of client clock skew, while protecting unsynced local edits
 */
export function reconcileCrossDeviceDrawingsMaps(
  input: ReconcileDrawingsMapsInput
): ReconcileDrawingsMapsResult {
  const dirtySet = new Set<string>();
  if (input.dirtySymbols) {
    for (const s of input.dirtySymbols) {
      const sym = typeof s === 'string' ? s.trim().toUpperCase() : '';
      if (sym) dirtySet.add(sym);
    }
  }

  const normalizeMap = (raw: Record<string, SyncDrawingEntryLike> | undefined) => {
    const out: Record<string, SyncDrawingEntryLike> = {};
    if (!raw) return out;
    for (const [rawSym, entry] of Object.entries(raw)) {
      const sym = rawSym.trim().toUpperCase();
      if (!sym || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      out[sym] = entry;
    }
    return out;
  };

  const localNorm = normalizeMap(input.localMap);
  const remoteNorm = normalizeMap(input.remoteMap);
  const lastSyncedNorm = normalizeMap(input.lastSyncedMap);

  const allSymbols = Array.from(
    new Set([...Object.keys(localNorm), ...Object.keys(remoteNorm)])
  ).sort();

  const mergedMap: Record<string, SyncDrawingEntryLike> = {};
  const changedSymbols: string[] = [];
  const deletedSymbols: string[] = [];
  let shouldPushMergedToRemote = false;

  const sameDrawings = (a: SyncDrawingEntryLike | undefined, b: SyncDrawingEntryLike | undefined) =>
    canonicalJsonStringify(getDrawingEntryList(a)) === canonicalJsonStringify(getDrawingEntryList(b));

  for (const sym of allSymbols) {
    const local = localNorm[sym];
    const remote = remoteNorm[sym];
    const lastSynced = lastSyncedNorm[sym];
    const isDirty = dirtySet.has(sym);

    const localDrawings = getDrawingEntryList(local);
    const remoteDrawings = getDrawingEntryList(remote);
    const localHasDrawings = localDrawings.length > 0;
    const remoteHasDrawings = remoteDrawings.length > 0;
    const remoteIsTombstone = Boolean(remote && isDrawingEntryTombstone(remote));
    const localIsTombstone = Boolean(local && isDrawingEntryTombstone(local));

    if (!local && remote) {
      if (remoteHasDrawings) {
        mergedMap[sym] = remote;
        changedSymbols.push(sym);
      } else if (remoteIsTombstone) {
        mergedMap[sym] = remote;
      }
      continue;
    }

    if (local && !remote) {
      if (localHasDrawings || localIsTombstone) {
        mergedMap[sym] = local;
        shouldPushMergedToRemote = true;
      }
      continue;
    }

    if (!local || !remote) continue;

    if (isDirty) {
      const remoteTs = getDrawingEntryTs(remote);
      const localTs = getDrawingEntryTs(local);
      if (localIsTombstone && remoteHasDrawings && localTs > 0 && remoteTs > localTs) {
        // Stale un-synced local tombstone must never overwrite strictly newer remote drawings
        mergedMap[sym] = remote;
        changedSymbols.push(sym);
      } else {
        mergedMap[sym] = local;
        shouldPushMergedToRemote = true;
      }
      continue;
    }

    if (remoteIsTombstone) {
      const remoteTs = getDrawingEntryTs(remote) || (input.remoteSnapshotTs ?? 0);
      const localTs = getDrawingEntryTs(local) || (input.localSnapshotTs ?? 0);
      if (localHasDrawings && localTs > 0 && remoteTs > 0 && localTs > remoteTs) {
        // Strictly older remote tombstone must never wipe newer local drawings
        mergedMap[sym] = local;
        shouldPushMergedToRemote = true;
      } else {
        mergedMap[sym] = remote;
        if (localHasDrawings) {
          deletedSymbols.push(sym);
        }
      }
      continue;
    }

    if (localIsTombstone && remoteHasDrawings) {
      const remoteTs = getDrawingEntryTs(remote);
      const localTs = getDrawingEntryTs(local);
      if (
        !lastSynced ||
        !sameDrawings(remote, lastSynced) ||
        (localTs > 0 && remoteTs > localTs)
      ) {
        mergedMap[sym] = remote;
        changedSymbols.push(sym);
      } else {
        mergedMap[sym] = local;
        shouldPushMergedToRemote = true;
      }
      continue;
    }

    if (sameDrawings(local, remote)) {
      const rTs = getDrawingEntryTs(remote);
      const lTs = getDrawingEntryTs(local);
      mergedMap[sym] = rTs >= lTs ? remote : local;
      continue;
    }

    if (
      input.isInitialHydration &&
      !lastSynced &&
      localHasDrawings &&
      remoteHasDrawings &&
      getDrawingEntryTs(local) === 0 &&
      (input.localSnapshotTs ?? 0) === 0
    ) {
      const seenIds = new Set(
        remoteDrawings
          .map((d) =>
            d && typeof d === 'object' && typeof (d as { id?: unknown }).id === 'string'
              ? (d as { id: string }).id
              : ''
          )
          .filter(Boolean)
      );
      const extraLocal = localDrawings.filter((d) => {
        const id =
          d && typeof d === 'object' && typeof (d as { id?: unknown }).id === 'string'
            ? (d as { id: string }).id
            : '';
        return !id || !seenIds.has(id);
      });
      if (extraLocal.length > 0) {
        mergedMap[sym] = {
          ...remote,
          drawings: [...remoteDrawings, ...extraLocal],
          updatedAtMs: Math.max(getDrawingEntryTs(remote), input.remoteSnapshotTs ?? 0, Date.now()),
        };
        changedSymbols.push(sym);
        shouldPushMergedToRemote = true;
      } else {
        mergedMap[sym] = remote;
        changedSymbols.push(sym);
      }
      continue;
    }

    if (!remoteHasDrawings && !remoteIsTombstone) {
      // Empty remote doc without an explicit deletedAtMs tombstone must never wipe local drawings
      if (localHasDrawings || localIsTombstone) {
        mergedMap[sym] = local;
        shouldPushMergedToRemote = true;
      }
      continue;
    }

    const localEntryTs = getDrawingEntryTs(local);
    const remoteEntryTs = getDrawingEntryTs(remote);
    const effectiveLocalTs = localEntryTs || (input.localSnapshotTs ?? 0);
    const effectiveRemoteTs = remoteEntryTs || (input.remoteSnapshotTs ?? 0);
    if (
      localHasDrawings &&
      remoteHasDrawings &&
      effectiveLocalTs > 0 &&
      effectiveLocalTs > effectiveRemoteTs
    ) {
      // Never let an out-of-order older or unstamped remote snapshot overwrite strictly newer local drawings
      mergedMap[sym] = local;
      shouldPushMergedToRemote = true;
      continue;
    }

    // Clean local symbol without newer local timestamp: accept remote regardless of clock skew
    mergedMap[sym] = remote;
    changedSymbols.push(sym);
  }

  return {
    mergedMap,
    changedSymbols,
    deletedSymbols,
    shouldPushMergedToRemote,
  };
}
