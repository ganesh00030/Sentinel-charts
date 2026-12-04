import {
  isCryptocapUsdtD,
  type BybitInterval,
  type ChartPaneConfig,
  type MultiChartLayoutType,
} from '../../shared/types';

function getTabVisiblePaneCount(layout: MultiChartLayoutType): number {
  if (layout === '1x1') return 1;
  if (layout === '2x2') return 4;
  return 2;
}

export const MAX_DESKTOP_TABS = 4;
export const DESKTOP_TABS_STORAGE_KEY = 'sentinel_desktop_chart_tabs_v1';

export interface DesktopChartTab {
  id: string;
  slot: number;
  layoutType: MultiChartLayoutType;
  panes: ChartPaneConfig[];
  activePaneId: string;
  maximizedPaneId?: string | null;
}

const DEFAULT_TAB_PRESETS: Array<{ symbol: string; interval: BybitInterval }> = [
  { symbol: 'BTCUSDT', interval: '15' },
  { symbol: 'ETHUSDT', interval: '15' },
  { symbol: 'SOLUSDT', interval: '60' },
  { symbol: 'BNBUSDT', interval: '240' },
];

const INTERVAL_SHORT_LABELS: Record<BybitInterval, string> = {
  '1': '1m',
  '3': '3m',
  '5': '5m',
  '15': '15m',
  '30': '30m',
  '60': '1H',
  '120': '2H',
  '240': '4H',
  '360': '6H',
  '720': '12H',
  D: '1D',
  W: '1W',
  M: '1M',
};

export function formatTabIntervalLabel(interval: BybitInterval): string {
  return INTERVAL_SHORT_LABELS[interval] ?? String(interval);
}

/**
 * Extracts a short, crisp symbol name for a desktop chart tab button:
 * e.g. SOLUSDT -> SOL, ETHUSDT -> ETH, BTCUSDT -> BTC, SUIUSDC -> SUI, XRP-PERP -> XRP.
 */
export function formatTabSymbolLabel(symbol: string): string {
  const clean = (symbol || '').trim().toUpperCase();
  if (!clean) return 'TAB';
  if (isCryptocapUsdtD(clean)) return 'USDT.D';
  const stripped = clean
    .replace(/-PERP$/i, '')
    .replace(/PERP$/i, '')
    .replace(/(USDT|USDC|USD|BUSD)$/i, '');
  return stripped.length > 0 ? stripped : clean;
}

export function getTabPrimaryPane(tab: DesktopChartTab): ChartPaneConfig {
  return tab.panes.find((p) => p.id === tab.activePaneId) ?? tab.panes[0];
}

export function buildTabPanes(
  tabId: string,
  primarySymbol: string,
  primaryInterval: BybitInterval
): ChartPaneConfig[] {
  const prefix = tabId === 'dtab-1' ? '' : `${tabId}-`;
  const defaults = DEFAULT_TAB_PRESETS;
  return [
    {
      id: `${prefix}pane-1`,
      symbol: primarySymbol,
      interval: primaryInterval,
      chartType: 'candles',
    },
    {
      id: `${prefix}pane-2`,
      symbol: defaults[1].symbol,
      interval: defaults[1].interval,
      chartType: 'candles',
    },
    {
      id: `${prefix}pane-3`,
      symbol: defaults[2].symbol,
      interval: defaults[2].interval,
      chartType: 'candles',
    },
    {
      id: `${prefix}pane-4`,
      symbol: defaults[3].symbol,
      interval: defaults[3].interval,
      chartType: 'candles',
    },
  ];
}

export function createInitialDesktopTabs(
  initialPanes: ChartPaneConfig[],
  initialLayoutType: MultiChartLayoutType = '1x1'
): DesktopChartTab[] {
  const panes =
    initialPanes.length === 4
      ? initialPanes.map((p) => ({ ...p }))
      : buildTabPanes('dtab-1', 'BTCUSDT', '15');
  return [
    {
      id: 'dtab-1',
      slot: 1,
      layoutType: initialLayoutType,
      panes,
      activePaneId: panes[0].id,
    },
  ];
}

export function addDesktopTab(
  tabs: DesktopChartTab[]
): { tabs: DesktopChartTab[]; addedTab: DesktopChartTab | null } {
  if (tabs.length >= MAX_DESKTOP_TABS) {
    return { tabs, addedTab: null };
  }

  const usedSlots = new Set(tabs.map((t) => t.slot));
  let slot = 1;
  while (usedSlots.has(slot) && slot <= MAX_DESKTOP_TABS) {
    slot += 1;
  }

  const usedSymbols = new Set(tabs.map((t) => getTabPrimaryPane(t).symbol.toUpperCase()));
  const preset =
    DEFAULT_TAB_PRESETS.find((p) => !usedSymbols.has(p.symbol.toUpperCase())) ??
    DEFAULT_TAB_PRESETS[(slot - 1) % DEFAULT_TAB_PRESETS.length];

  const existingIds = new Set(tabs.map((t) => t.id));
  let id = `dtab-${slot}`;
  let suffix = 1;
  while (existingIds.has(id)) {
    suffix += 1;
    id = `dtab-${slot}-${suffix}`;
  }

  const panes = buildTabPanes(id, preset.symbol, preset.interval);
  const addedTab: DesktopChartTab = {
    id,
    slot,
    layoutType: '1x1',
    panes,
    activePaneId: panes[0].id,
  };

  return {
    tabs: [...tabs, addedTab],
    addedTab,
  };
}

export function removeDesktopTab(
  tabs: DesktopChartTab[],
  activeTabId: string,
  targetTabId: string
): { tabs: DesktopChartTab[]; activeTabId: string } {
  if (tabs.length <= 1) {
    return { tabs, activeTabId };
  }
  const idx = tabs.findIndex((t) => t.id === targetTabId);
  if (idx === -1) {
    return { tabs, activeTabId };
  }
  const nextTabs = tabs.filter((t) => t.id !== targetTabId);
  if (activeTabId !== targetTabId) {
    return { tabs: nextTabs, activeTabId };
  }
  const fallbackIdx = Math.max(0, Math.min(idx, nextTabs.length - 1));
  return {
    tabs: nextTabs,
    activeTabId: nextTabs[fallbackIdx].id,
  };
}

export function parseDesktopTabsStorage(
  raw: string | null,
  fallbackPanes: ChartPaneConfig[]
): { tabs: DesktopChartTab[]; activeTabId: string } {
  const fallbackTabs = createInitialDesktopTabs(fallbackPanes);
  if (!raw) {
    return { tabs: fallbackTabs, activeTabId: fallbackTabs[0].id };
  }
  try {
    const parsed = JSON.parse(raw) as {
      tabs?: unknown;
      activeTabId?: unknown;
    };
    if (!Array.isArray(parsed.tabs) || parsed.tabs.length === 0) {
      return { tabs: fallbackTabs, activeTabId: fallbackTabs[0].id };
    }
    const validTabs: DesktopChartTab[] = [];
    const seenIds = new Set<string>();
    for (let i = 0; i < parsed.tabs.length && validTabs.length < MAX_DESKTOP_TABS; i += 1) {
      const item = parsed.tabs[i] as Partial<DesktopChartTab> | null;
      if (!item || typeof item.id !== 'string' || !item.id || seenIds.has(item.id)) continue;
      if (!Array.isArray(item.panes) || item.panes.length !== 4) continue;
      const panesValid = item.panes.every(
        (p) =>
          p &&
          typeof p.id === 'string' &&
          typeof p.symbol === 'string' &&
          p.symbol.length > 0 &&
          typeof p.interval === 'string' &&
          typeof p.chartType === 'string'
      );
      if (!panesValid) continue;
      seenIds.add(item.id);
      const layoutType: MultiChartLayoutType =
        item.layoutType === '1x2' || item.layoutType === '2x1' || item.layoutType === '2x2'
          ? item.layoutType
          : '1x1';
      const activePaneId =
        typeof item.activePaneId === 'string' &&
        item.panes.some((p) => p.id === item.activePaneId)
          ? item.activePaneId
          : item.panes[0].id;
      const visibleCount = getTabVisiblePaneCount(layoutType);
      const maximizedPaneId =
        layoutType !== '1x1' &&
        typeof item.maximizedPaneId === 'string' &&
        item.panes.slice(0, visibleCount).some((p) => p.id === item.maximizedPaneId)
          ? item.maximizedPaneId
          : null;
      const slot =
        typeof item.slot === 'number' && Number.isInteger(item.slot) && item.slot >= 1 && item.slot <= MAX_DESKTOP_TABS
          ? item.slot
          : validTabs.length + 1;
      validTabs.push({
        id: item.id,
        slot,
        layoutType,
        panes: item.panes.map((p) => ({ ...p })),
        activePaneId,
        maximizedPaneId,
      });
    }
    if (validTabs.length === 0) {
      return { tabs: fallbackTabs, activeTabId: fallbackTabs[0].id };
    }
    const activeTabId =
      typeof parsed.activeTabId === 'string' && validTabs.some((t) => t.id === parsed.activeTabId)
        ? parsed.activeTabId
        : validTabs[0].id;
    return { tabs: validTabs, activeTabId };
  } catch {
    return { tabs: fallbackTabs, activeTabId: fallbackTabs[0].id };
  }
}
