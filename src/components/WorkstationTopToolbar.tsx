import { memo, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart2,
  BookmarkCheck,
  Bot,
  Camera,
  CandlestickChart,
  ChevronDown,
  Columns2,
  Crosshair,
  Grid2x2,
  Keyboard,
  LogOut,
  Maximize2,
  Minimize2,
  PanelRight,
  PlayCircle,
  Rows2,
  Search,
  Settings,
  Square,
  Star,
  UserCheck,
} from 'lucide-react';
import {
  BYBIT_INTERVALS,
  isCryptocapUsdtD,
  type BybitInterval,
  type BybitPerpInstrument,
  type BybitTicker,
  type ChartType,
  type LayoutSyncConfig,
  type MultiChartLayoutType,
  type UserProfile,
} from '../../shared/types';
import {
  formatFundingRate,
  formatPrice,
  INTERVAL_LABELS,
} from '../lib/format';
import {
  SentinelBotLogo,
  SmcAlertsIcon,
  TradingViewIndicatorsIcon,
} from './SentinelLogoIcon';
import { PWAInstallButton } from './PWAInstallButton';
import type { WsStreamHealth } from '../lib/wsClient';

interface WorkstationTopToolbarProps {
  symbol: string;
  interval: BybitInterval;
  favoriteTimeframes: BybitInterval[];
  chartType: ChartType;
  instrument: BybitPerpInstrument | undefined;
  ticker: BybitTicker | undefined;
  streamConnected: boolean;
  streamHealth?: WsStreamHealth;
  onReconnectStream?: () => void;
  layoutType: MultiChartLayoutType;
  syncConfig: LayoutSyncConfig;
  activeIndicatorCount: number;
  activeAlertCount: number;
  replayActive: boolean;
  rightSidebarOpen: boolean;
  saveStatus: string | null;
  user: UserProfile | null;
  firebaseUsername?: string | null;
  onOpenSymbolSearch: () => void;
  onChangeInterval: (interval: BybitInterval) => void;
  onToggleFavoriteTimeframe: (interval: BybitInterval) => void;
  onChangeChartType: (type: ChartType) => void;
  onOpenIndicators: () => void;
  onChangeLayoutType: (layout: MultiChartLayoutType) => void;
  onToggleSync: (key: keyof LayoutSyncConfig) => void;
  onToggleReplay: () => void;
  onOpenAlerts: () => void;
  onOpenAiBot: () => void;
  onOpenTradePanel: () => void;
  onOpenSnapshot: () => void;
  onToggleFullscreen: () => void;
  onOpenSettings: () => void;
  onSaveLayout: () => void;
  onToggleRightSidebar: () => void;
  onOpenAuth: () => void;
  onLogout: () => void;
  isMultiPane?: boolean;
  isPaneMaximized?: boolean;
  onToggleMaximizePane?: () => void;
  onOpenShortcuts?: () => void;
  maximizeShortcutHint?: string;
  shortcutsHint?: string;
}

const CHART_TYPES: Array<{ id: ChartType; label: string }> = [
  { id: 'candles', label: 'Candles' },
  { id: 'volume_candles', label: 'Volume Candles' },
  { id: 'footprint', label: 'Footprint' },
  { id: 'hollow', label: 'Hollow Candles' },
  { id: 'bars', label: 'OHLC Bars' },
  { id: 'line', label: 'Line' },
  { id: 'area', label: 'Area' },
  { id: 'heikin_ashi', label: 'Heikin Ashi' },
];

export const WorkstationTopToolbar = memo(function WorkstationTopToolbar({
  symbol,
  interval,
  favoriteTimeframes = ['1', '5', '15', '60', '240', 'D'],
  chartType,
  instrument,
  ticker,
  streamConnected,
  streamHealth,
  onReconnectStream,
  layoutType,
  syncConfig,
  activeIndicatorCount,
  activeAlertCount,
  replayActive,
  rightSidebarOpen,
  saveStatus,
  user,
  firebaseUsername = null,
  onOpenSymbolSearch,
  onChangeInterval,
  onToggleFavoriteTimeframe,
  onChangeChartType,
  onOpenIndicators,
  onChangeLayoutType,
  onToggleSync,
  onToggleReplay,
  onOpenAlerts,
  onOpenAiBot,
  onOpenTradePanel,
  onOpenSnapshot,
  onToggleFullscreen,
  onOpenSettings,
  onSaveLayout,
  onToggleRightSidebar,
  onOpenAuth,
  onLogout,
  isMultiPane = false,
  isPaneMaximized = false,
  onToggleMaximizePane,
  onOpenShortcuts,
  maximizeShortcutHint,
  shortcutsHint,
}: WorkstationTopToolbarProps) {
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const [chartTypeMenuOpen, setChartTypeMenuOpen] = useState(false);
  const [tfMenuOpen, setTfMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  const chartTypeMenuRef = useRef<HTMLDivElement | null>(null);
  const layoutMenuRef = useRef<HTMLDivElement | null>(null);
  const tfMenuRef = useRef<HTMLDivElement | null>(null);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

  // Auto-hide all toolbar dropdown menus on outside click or Escape
  useEffect(() => {
    if (!chartTypeMenuOpen && !layoutMenuOpen && !tfMenuOpen && !accountMenuOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (chartTypeMenuOpen && chartTypeMenuRef.current && !chartTypeMenuRef.current.contains(target)) {
        setChartTypeMenuOpen(false);
      }
      if (layoutMenuOpen && layoutMenuRef.current && !layoutMenuRef.current.contains(target)) {
        setLayoutMenuOpen(false);
      }
      if (tfMenuOpen && tfMenuRef.current && !tfMenuRef.current.contains(target)) {
        setTfMenuOpen(false);
      }
      if (accountMenuOpen && accountMenuRef.current && !accountMenuRef.current.contains(target)) {
        setAccountMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setChartTypeMenuOpen(false);
        setLayoutMenuOpen(false);
        setTfMenuOpen(false);
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside, { passive: true });
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [chartTypeMenuOpen, layoutMenuOpen, tfMenuOpen, accountMenuOpen]);

  const priceScale = instrument?.priceScale ?? (isCryptocapUsdtD(symbol) ? 3 : 2);
  const activeChartTypeLabel =
    CHART_TYPES.find((c) => c.id === chartType)?.label ?? 'Candles';

  const quickFavoriteIntervals = BYBIT_INTERVALS.filter((tf) => favoriteTimeframes.includes(tf));

  return (
    <header className="h-11 lg:h-12 border-b border-[#1a2232] bg-[#0d1118] px-2 lg:px-2.5 flex items-center justify-between gap-2 shrink-0 select-none z-30">
      {/* Left: Top-Left Sentinel Icon = Sign In / Sentinel Chart Terminal Account + Seamless Ghost Dropdown Controls */}
      <div className="flex items-center gap-1 min-w-0 flex-1">
        <div ref={accountMenuRef} className="relative shrink-0">
          <button
            type="button"
            data-testid="sentinel-account-trigger"
            onClick={() => {
              if (user) {
                setAccountMenuOpen((v) => !v);
                setChartTypeMenuOpen(false);
                setLayoutMenuOpen(false);
                setTfMenuOpen(false);
              } else {
                onOpenAuth();
              }
            }}
            aria-label={
              user
                ? `Sentinel Chart Terminal account: ${firebaseUsername || user.email || user.displayName}`
                : 'Sign in to Sentinel Chart Terminal account'
            }
            title={
              user
                ? `Signed in as ${firebaseUsername || user.email || user.displayName} — Click for account`
                : 'Sign In / Sentinel Chart Terminal Account'
            }
            className="relative flex items-center gap-1.5 px-1.5 py-1 rounded-md hover:bg-[#141c2b] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="relative inline-flex">
              <SentinelBotLogo className="w-7 h-7 lg:w-6 lg:h-6 shrink-0" />
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[#0d1118] ${
                  user ? 'bg-[#10b981]' : 'bg-[#64748b]'
                }`}
                aria-hidden="true"
              />
            </span>
            <span className="hidden xl:inline font-sentinel-brand text-[13.5px] font-bold tracking-[0.12em] uppercase text-[#f1f5f9]">
              SENTINEL CHART TERMINAL
            </span>
          </button>

          {user && accountMenuOpen && (
            <div
              role="menu"
              data-testid="sentinel-account-menu"
              className="absolute left-0 top-full mt-1 w-60 bg-[#0d1118] border border-[#1e293b] rounded-lg p-2.5 shadow-2xl z-50 space-y-2"
            >
              <div className="flex items-center gap-2 pb-2 border-b border-[#1a2232]">
                <div className="w-8 h-8 rounded-full bg-[#10b981]/15 border border-[#10b981]/40 flex items-center justify-center text-[#10b981] shrink-0">
                  <UserCheck className="w-4 h-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#f1f5f9] truncate">
                    {firebaseUsername ? `@${firebaseUsername}` : 'No snapshot username'}
                  </div>
                  <div className="text-[10px] text-[#8b96a8] truncate">{user.email}</div>
                </div>
              </div>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setAccountMenuOpen(false);
                  onOpenAuth();
                }}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-xs font-medium text-[#00e0ff] hover:bg-[#00e0ff]/10 transition-colors cursor-pointer"
              >
                <span>{firebaseUsername ? 'Change Snapshot Username' : 'Set Snapshot Username'}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setAccountMenuOpen(false);
                  onLogout();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-xs font-medium text-[#f43f5e] hover:bg-[#f43f5e]/10 transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>

        <span className="hidden lg:inline-block h-5 w-px bg-[#1a2232] mx-0.5 shrink-0" aria-hidden="true" />

        {/* Desktop Symbol Selector — clean borderless dropdown style matching 1x1 ▾ */}
        <button
          type="button"
          data-testid="desktop-symbol-trigger"
          onClick={onOpenSymbolSearch}
          aria-label="Search perpetual symbols"
          title="Switch Symbol (or type any letter)"
          className="hidden lg:inline-flex items-center gap-1 px-2 py-1.5 text-xs font-semibold text-[#f1f5f9] hover:bg-[#141c2b] rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span className="font-sentinel text-[13px] tracking-wide">{symbol}</span>
          <ChevronDown className="w-3 h-3 text-[#8b96a8]" aria-hidden="true" />
        </button>

        <span className="hidden lg:inline-block h-4 w-px bg-[#1a2232] shrink-0" aria-hidden="true" />

        {/* Quick Favorite Timeframe Strip (Desktop xl+) */}
        <div role="group" aria-label="Favorite timeframes" className="hidden xl:flex items-center gap-0.5 shrink-0">
          {quickFavoriteIntervals.map((tf) => {
            const active = tf === interval;
            return (
              <button
                key={tf}
                type="button"
                onClick={() => onChangeInterval(tf)}
                className={`px-1.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#10b981] text-[#07090e] font-semibold'
                    : 'text-[#8b96a8] hover:text-[#f1f5f9] hover:bg-[#141c2b]'
                }`}
              >
                {INTERVAL_LABELS[tf]}
              </button>
            );
          })}
        </div>

        {/* Desktop Timeframe Dropdown — clean borderless style matching 1x1 ▾ with Favorite Stars */}
        <div ref={tfMenuRef} className="relative hidden lg:block shrink-0">
          <button
            type="button"
            data-testid="desktop-timeframe-trigger"
            onClick={() => {
              setTfMenuOpen((v) => !v);
              setChartTypeMenuOpen(false);
              setLayoutMenuOpen(false);
              setAccountMenuOpen(false);
            }}
            aria-expanded={tfMenuOpen}
            aria-label="Select chart timeframe"
            title="Select Timeframe (or type a number)"
            className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-mono-tabular font-medium text-[#cbd5e1] hover:text-[#f1f5f9] hover:bg-[#141c2b] rounded transition-colors whitespace-nowrap cursor-pointer"
          >
            <span>{INTERVAL_LABELS[interval]}</span>
            <ChevronDown className="w-3 h-3 text-[#8b96a8]" aria-hidden="true" />
          </button>

          {tfMenuOpen && (
            <div
              role="menu"
              data-testid="timeframe-dropdown-menu"
              className="absolute left-0 top-full mt-1 w-44 max-h-72 overflow-y-auto bg-[#0d1118] border border-[#1e293b] rounded-md py-1 shadow-xl z-50"
            >
              <div className="px-2.5 py-1 text-[10px] font-sentinel font-bold uppercase tracking-wider text-[#64748b] border-b border-[#1a2232]">
                Timeframes & Favorites
              </div>
              {BYBIT_INTERVALS.map((tf) => {
                const selected = tf === interval;
                const isFav = favoriteTimeframes.includes(tf);
                return (
                  <div
                    key={tf}
                    className={`flex items-center justify-between px-2.5 py-1 text-xs transition-colors ${
                      selected
                        ? 'bg-[#14231f] text-[#10b981] font-semibold'
                        : 'text-[#cbd5e1] hover:bg-[#141c2b]'
                    }`}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onChangeInterval(tf);
                        setTfMenuOpen(false);
                      }}
                      className="flex-1 text-left font-mono-tabular py-0.5 cursor-pointer"
                    >
                      {INTERVAL_LABELS[tf]}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavoriteTimeframe(tf);
                      }}
                      aria-label={
                        isFav
                          ? `Remove ${INTERVAL_LABELS[tf]} from favorites`
                          : `Add ${INTERVAL_LABELS[tf]} to favorites`
                      }
                      className={`p-1 rounded cursor-pointer ${
                        isFav ? 'text-[#00e0ff]' : 'text-[#475569] hover:text-[#cbd5e1]'
                      }`}
                    >
                      <Star
                        className="w-3 h-3"
                        fill={isFav ? 'currentColor' : 'none'}
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Chart Type Popover (auto-closes on outside click) */}
        <div ref={chartTypeMenuRef} className="relative hidden lg:block shrink-0">
          <button
            type="button"
            onClick={() => {
              setChartTypeMenuOpen((v) => !v);
              setLayoutMenuOpen(false);
              setTfMenuOpen(false);
              setAccountMenuOpen(false);
            }}
            aria-expanded={chartTypeMenuOpen}
            aria-label="Select chart type"
            title={`Chart style: ${activeChartTypeLabel}`}
            className="inline-flex items-center gap-1 px-1.5 py-1.5 text-xs font-medium text-[#cbd5e1] hover:text-[#f1f5f9] hover:bg-[#141c2b] rounded transition-colors whitespace-nowrap cursor-pointer"
          >
            {chartType === 'bars' ? (
              <BarChart2 className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <CandlestickChart className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span className="hidden min-[1600px]:inline">{activeChartTypeLabel}</span>
            <ChevronDown className="w-3 h-3 text-[#8b96a8]" aria-hidden="true" />
          </button>

          {chartTypeMenuOpen && (
            <div
              role="menu"
              data-testid="chart-type-menu"
              className="absolute left-0 top-full mt-1 w-44 bg-[#0d1118] border border-[#1e293b] rounded-md py-1 shadow-xl z-50"
            >
              {CHART_TYPES.map((ct) => (
                <button
                  key={ct.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onChangeChartType(ct.id);
                    setChartTypeMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-1.5 text-xs transition-colors cursor-pointer ${
                    chartType === ct.id
                      ? 'bg-[#14231f] text-[#10b981] font-medium'
                      : 'text-[#8b96a8] hover:text-[#f1f5f9] hover:bg-[#141c2b]'
                  }`}
                >
                  {ct.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Indicators & SMC Button (TradingView-style Indicators icon) */}
        <button
          type="button"
          onClick={onOpenIndicators}
          aria-label="Open indicators and SMC settings"
          title="Indicators & SMC"
          className="hidden lg:inline-flex items-center gap-1 px-1.5 py-1 text-xs font-medium text-[#cbd5e1] hover:text-[#f1f5f9] hover:bg-[#141c2b] rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer h-8"
        >
          <TradingViewIndicatorsIcon className="w-4 h-4 text-[#10b981]" />
          <span>Indicators</span>
          <span className="text-[10px] font-mono-tabular text-[#8b96a8]">
            ({activeIndicatorCount})
          </span>
        </button>

        {/* Multi-Chart Layout Switcher (auto-closes on outside click) */}
        <div ref={layoutMenuRef} className="relative hidden lg:flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            data-testid="multi-chart-layout-trigger"
            onClick={() => {
              setLayoutMenuOpen((v) => !v);
              setChartTypeMenuOpen(false);
              setTfMenuOpen(false);
              setAccountMenuOpen(false);
            }}
            aria-expanded={layoutMenuOpen}
            aria-label="Multi-chart layout"
            className="inline-flex items-center gap-1 px-1.5 py-1.5 text-xs font-medium text-[#cbd5e1] hover:text-[#f1f5f9] hover:bg-[#141c2b] rounded transition-colors whitespace-nowrap cursor-pointer"
          >
            {layoutType === '1x1' && <Square className="w-3.5 h-3.5" aria-hidden="true" />}
            {layoutType === '1x2' && <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />}
            {layoutType === '2x1' && <Rows2 className="w-3.5 h-3.5" aria-hidden="true" />}
            {layoutType === '2x2' && <Grid2x2 className="w-3.5 h-3.5" aria-hidden="true" />}
            <span className="font-mono-tabular">{layoutType}</span>
            <ChevronDown className="w-3 h-3 text-[#8b96a8]" aria-hidden="true" />
          </button>

          {/* Direct Multi-Pane Crosshair Synchronization Toggle */}
          <button
            type="button"
            data-testid="crosshair-sync-toggle"
            onClick={() => onToggleSync('crosshair')}
            aria-pressed={syncConfig.crosshair}
            aria-label={
              syncConfig.crosshair
                ? 'Disable crosshair synchronization across all open charts'
                : 'Enable crosshair synchronization across all open charts'
            }
            title={
              syncConfig.crosshair
                ? 'Crosshair Sync ON — Replicating crosshair movement across all open charts (Click to disable)'
                : 'Crosshair Sync OFF — Click to synchronize crosshair movement across all open charts'
            }
            className={`inline-flex items-center gap-1 px-1.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer h-8 ${
              syncConfig.crosshair
                ? 'bg-[#10b981]/15 border-[#10b981]/45 text-[#10b981] hover:bg-[#10b981]/25'
                : 'border-transparent text-[#8b96a8] hover:text-[#f1f5f9] hover:bg-[#141c2b]'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden xl:inline text-[11px]">Sync</span>
          </button>

          {/* Multi-Pane Maximize / Restore Panel Toggle */}
          {(isMultiPane || isPaneMaximized) && onToggleMaximizePane && (
            <button
              type="button"
              data-testid="pane-maximize-toolbar-toggle"
              onClick={onToggleMaximizePane}
              aria-pressed={isPaneMaximized}
              aria-label={isPaneMaximized ? 'Restore chart panel grid' : 'Maximize active chart panel'}
              title={
                isPaneMaximized
                  ? `Restore Panel Grid${maximizeShortcutHint ? ` (${maximizeShortcutHint})` : ''}`
                  : `Maximize Active Panel${maximizeShortcutHint ? ` (${maximizeShortcutHint})` : ''}`
              }
              className={`inline-flex items-center gap-1 px-1.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer h-8 ${
                isPaneMaximized
                  ? 'bg-[#00e0ff]/18 border-[#00e0ff]/55 text-[#00e0ff] hover:bg-[#00e0ff]/28'
                  : 'border-transparent text-[#8b96a8] hover:text-[#f1f5f9] hover:bg-[#141c2b]'
              }`}
            >
              {isPaneMaximized ? (
                <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span className="hidden xl:inline text-[11px]">
                {isPaneMaximized ? 'Restore' : 'Max Panel'}
              </span>
            </button>
          )}

          {layoutMenuOpen && (
            <div
              role="menu"
              data-testid="multi-chart-menu"
              className="absolute left-0 top-full mt-1 w-60 bg-[#0d1118] border border-[#1e293b] rounded-md p-2.5 shadow-xl z-50 space-y-2.5"
            >
              <div className="text-[11px] font-medium text-[#8b96a8]">Grid Layout</div>
              <div className="grid grid-cols-4 gap-1">
                {(['1x1', '1x2', '2x1', '2x2'] as const).map((lt) => (
                  <button
                    key={lt}
                    type="button"
                    data-testid={`layout-option-${lt}`}
                    onClick={() => {
                      onChangeLayoutType(lt);
                      setLayoutMenuOpen(false);
                    }}
                    className={`py-1.5 text-xs font-mono-tabular rounded border cursor-pointer ${
                      layoutType === lt
                        ? 'bg-[#10b981] border-[#10b981] text-[#07090e] font-semibold'
                        : 'bg-[#07090e] border-[#1e293b] text-[#8b96a8] hover:text-[#f1f5f9]'
                    }`}
                  >
                    {lt}
                  </button>
                ))}
              </div>

              <div className="border-t border-[#1a2232] pt-2 space-y-1.5">
                <div className="text-[11px] font-medium text-[#8b96a8]">Sync Across Panes</div>
                {(
                  [
                    { key: 'crosshair', label: 'Sync Crosshair' },
                    { key: 'symbol', label: 'Sync Symbol' },
                    { key: 'timeframe', label: 'Sync Timeframe' },
                  ] as const
                ).map((item) => {
                  const active = syncConfig[item.key];
                  return (
                    <button
                      key={item.key}
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={active}
                      data-testid={`multi-chart-sync-${item.key}`}
                      onClick={() => onToggleSync(item.key)}
                      className="w-full flex items-center justify-between text-xs text-[#cbd5e1] hover:text-[#f1f5f9] cursor-pointer py-1 px-1.5 rounded hover:bg-[#141c2b] transition-colors"
                    >
                      <span>{item.label}</span>
                      <span
                        className={`inline-flex items-center w-7 h-4 rounded-full p-0.5 transition-colors ${
                          active ? 'bg-[#10b981]' : 'bg-[#1e293b]'
                        }`}
                      >
                        <span
                          className={`w-3 h-3 rounded-full bg-[#07090e] transition-transform ${
                            active ? 'translate-x-3' : 'translate-x-0'
                          }`}
                        />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Bar Replay Toggle */}
        <button
          type="button"
          onClick={onToggleReplay}
          aria-pressed={replayActive}
          title="Historical Bar Replay"
          className={`hidden lg:inline-flex items-center gap-1 px-1.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer h-8 ${
            replayActive
              ? 'bg-[#00e0ff]/15 border-[#00e0ff] text-[#00e0ff]'
              : 'border-transparent text-[#cbd5e1] hover:text-[#f1f5f9] hover:bg-[#141c2b]'
          }`}
        >
          <PlayCircle className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="hidden min-[1200px]:inline">Replay</span>
        </button>

        {/* AI Chart Bot Trigger */}
        <button
          type="button"
          onClick={onOpenAiBot}
          aria-label="Open Sentinel AI Chart Bot"
          title="Sentinel AI Chart Bot"
          className="hidden lg:inline-flex items-center gap-1 px-1.5 py-1 text-xs font-medium text-[#38bdf8] hover:bg-[#38bdf8]/15 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer h-8"
        >
          <Bot className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="hidden 2xl:inline">AI Bot</span>
        </button>

        {/* Trade Panel Trigger */}
        <button
          type="button"
          onClick={onOpenTradePanel}
          aria-label="Open Trade Panel"
          title="Trade Panel (Paper & Bybit)"
          className="hidden lg:inline-flex items-center gap-1 px-1.5 py-1 text-xs font-medium text-[#10b981] hover:bg-[#10b981]/15 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer h-8"
        >
          <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="hidden 2xl:inline">Trade</span>
        </button>
      </div>

      {/* Right: Mobile Icon-only Quick Actions + Desktop Live Mark/Funding, Cloud Save, Sidebar */}
      <div className="flex items-center gap-1 lg:gap-1.5 shrink-0 bg-[#0d1118] pl-1">
        {/* Mobile-only clean icon buttons */}
        <button
          type="button"
          onClick={onOpenSymbolSearch}
          aria-label="Search perpetual symbols"
          title="Search Bybit Perps"
          className="lg:hidden w-8 h-8 rounded flex items-center justify-center text-[#94a3b8] hover:text-[#f1f5f9] hover:bg-[#141c2b] cursor-pointer"
        >
          <Search className="w-4 h-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onOpenIndicators}
          aria-label="Open indicators and SMC settings"
          title="SMC & Indicators"
          className="lg:hidden w-8 h-8 rounded flex items-center justify-center text-[#10b981] hover:bg-[#10b981]/15 cursor-pointer"
        >
          <TradingViewIndicatorsIcon className="w-[18px] h-[18px]" />
        </button>

        <button
          type="button"
          onClick={onOpenAlerts}
          aria-label="Open SMC Alerts"
          title="SMC Alerts"
          className="lg:hidden relative w-8 h-8 rounded flex items-center justify-center text-[#00e0ff] hover:bg-[#141c2b] cursor-pointer"
        >
          <SmcAlertsIcon className="w-[18px] h-[18px]" />
          {activeAlertCount > 0 && (
            <span className="absolute top-0.5 right-0.5 w-2 h-2 rounded-full bg-[#10b981]" />
          )}
        </button>

        {/* WebSocket Stream Status Indicator Heartbeat (Detects live data flow vs. stalled socket vs. backoff retry) */}
        {(() => {
          const effState =
            streamHealth?.state ?? (streamConnected ? 'connected' : 'reconnecting');
          const isLive = effState === 'connected' && streamConnected;
          const isStalled = effState === 'stalled';
          const attempt = streamHealth?.reconnectAttempt ?? 0;
          const latency = streamHealth?.latencyMs;
          const badgeLabel = isLive
            ? 'LIVE'
            : isStalled
              ? 'STALLED'
              : attempt > 0
                ? `RETRY #${attempt}`
                : 'SYNCING';
          const badgeTitle = isLive
            ? `Bybit V5 Stream Live${latency !== null && latency !== undefined ? ` · Heartbeat ${latency}ms` : ''} (Click to resync)`
            : isStalled
              ? 'Stream connected but data updates stalled — click to force reconnect & backfill'
              : `Stream reconnecting with exponential backoff${
                  streamHealth?.nextRetryDelayMs
                    ? ` (next retry in ${(streamHealth.nextRetryDelayMs / 1000).toFixed(1)}s)`
                    : ''
                } — click to retry now`;
          const dotColor = isLive
            ? 'bg-[#10b981]'
            : isStalled
              ? 'bg-[#00e0ff]'
              : 'bg-[#ef4444]';
          const borderTextClass = isLive
            ? 'border-[#10b981]/30 text-[#10b981] bg-[#10b981]/10 hover:bg-[#10b981]/20'
            : isStalled
              ? 'border-[#00e0ff]/45 text-[#00e0ff] bg-[#00e0ff]/15 hover:bg-[#00e0ff]/25'
              : 'border-[#ef4444]/45 text-[#f87171] bg-[#ef4444]/15 hover:bg-[#ef4444]/25';

          return (
            <button
              type="button"
              data-testid="ws-status-heartbeat"
              data-stream-state={isLive ? 'connected' : isStalled ? 'stalled' : effState}
              onClick={() => onReconnectStream?.()}
              title={badgeTitle}
              aria-label={badgeTitle}
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border text-[10px] font-semibold font-mono-tabular tracking-wider transition-colors cursor-pointer whitespace-nowrap ${borderTextClass}`}
            >
              <span className="relative flex h-2 w-2">
                {(isLive || isStalled) && (
                  <span
                    key={streamHealth?.heartbeatSeq ?? 0}
                    className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${dotColor}`}
                  />
                )}
                <span className={`relative inline-flex rounded-full h-2 w-2 ${dotColor}`} />
              </span>
              <span className="hidden sm:inline">{badgeLabel}</span>
            </button>
          );
        })()}

        {/* Ultra-wide Desktop live Mark & Funding or CRYPTOCAP Index Metadata */}
        <div className="hidden min-[1660px]:flex items-center gap-2 text-[11px] font-mono-tabular text-[#8b96a8] whitespace-nowrap pr-1">
          {isCryptocapUsdtD(symbol) ? (
            <>
              <span className="text-[#f1f5f9]">CRYPTOCAP</span>
              <span aria-hidden="true">·</span>
              <span className="text-[#38bdf8]">Index crypto · %</span>
            </>
          ) : (
            <>
              <span className="text-[#f1f5f9]">Mark {formatPrice(ticker?.markPrice, priceScale)}</span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  (ticker?.fundingRate ?? 0) >= 0 ? 'text-[#00e0ff]' : 'text-[#10b981]'
                }
              >
                Fund {formatFundingRate(ticker?.fundingRate)}
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenSnapshot}
          aria-label="Capture, save, or share chart snapshot"
          title="Chart Snapshot (Save / Share)"
          className="hidden lg:inline-flex p-1.5 rounded text-[#8b96a8] hover:text-[#f1f5f9] hover:bg-[#141c2b] transition-colors cursor-pointer"
        >
          <Camera className="w-4 h-4" aria-hidden="true" />
        </button>

        {onOpenShortcuts && (
          <button
            type="button"
            data-testid="desktop-shortcuts-trigger"
            onClick={onOpenShortcuts}
            aria-label="Desktop keyboard shortcuts and panel options"
            title={`Desktop Shortcuts & Panel Options${shortcutsHint ? ` (${shortcutsHint})` : ''}`}
            className="hidden lg:inline-flex p-1.5 rounded text-[#8b96a8] hover:text-[#f1f5f9] hover:bg-[#141c2b] transition-colors cursor-pointer"
          >
            <Keyboard className="w-4 h-4" aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          onClick={onToggleFullscreen}
          aria-label="Enter chart full screen"
          title="Chart Full Screen"
          className="hidden lg:inline-flex p-1.5 rounded text-[#8b96a8] hover:text-[#f1f5f9] hover:bg-[#141c2b] transition-colors cursor-pointer"
        >
          <Maximize2 className="w-4 h-4" aria-hidden="true" />
        </button>

        <PWAInstallButton compact />

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Workspace settings and JSON backup"
          title="Settings & Backup (JSON)"
          className="inline-flex p-1.5 rounded text-[#8b96a8] hover:text-[#f1f5f9] hover:bg-[#141c2b] transition-colors cursor-pointer"
        >
          <Settings className="w-4 h-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onSaveLayout}
          title={saveStatus ?? 'Save current layout to cloud'}
          className="hidden lg:inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#cbd5e1] hover:text-[#f1f5f9] bg-[#07090e] border border-[#1e293b] rounded hover:border-[#10b981] transition-colors whitespace-nowrap cursor-pointer"
        >
          <BookmarkCheck className="w-3.5 h-3.5 text-[#10b981]" aria-hidden="true" />
          <span>{saveStatus ?? 'Save'}</span>
        </button>

        <button
          type="button"
          onClick={onToggleRightSidebar}
          aria-label={rightSidebarOpen ? 'Collapse right sidebar' : 'Expand right sidebar'}
          className={`hidden lg:inline-flex p-1.5 rounded border transition-colors cursor-pointer ${
            rightSidebarOpen
              ? 'border-[#10b981] text-[#10b981] bg-[#11201c]'
              : 'border-[#1e293b] text-[#8b96a8] hover:text-[#f1f5f9]'
          }`}
        >
          <PanelRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </header>
  );
});
