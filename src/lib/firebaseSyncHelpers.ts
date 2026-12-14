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
