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
  Redo2,
  Rows2,
  Search,
  Settings,
  ShieldCheck,
  Square,
  Star,
  Undo2,
  UserCheck,
  UserCog,
} from 'lucide-react';
import {
  BYBIT_INTERVALS,
  type BybitInterval,
  type BybitPerpInstrument,
  type BybitTicker,
  type ChartType,
  type LayoutSyncConfig,
  type MultiChartLayoutType,
  type UserProfile,
} from '../../shared/types';
import { INTERVAL_LABELS } from '../lib/format';
import {
  SentinelBotLogo,
  SmcAlertsIcon,
  TradingViewIndicatorsIcon,
} from './SentinelLogoIcon';
import { PWAInstallButton } from './PWAInstallButton';
import type { WsStreamHealth } from '../lib/wsClient';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Separator } from '@/components/ui/separator';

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
  aiBotEnabled?: boolean;
  saveStatus: string | null;
  user: UserProfile | null;
  photoUrl?: string | null;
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
  onOpenDeskHub?: () => void;
  onOpenTradePanel: () => void;
  onOpenSnapshot: () => void;
  onToggleFullscreen: () => void;
  onOpenSettings: () => void;
  appUpdateAvailable?: boolean;
  onSaveLayout: () => void;
  onToggleRightSidebar: () => void;
  onOpenProfileSettings: () => void;
  onOpenAuth: () => void;
  onLogout: () => void;
  isMultiPane?: boolean;
  isPaneMaximized?: boolean;
  onToggleMaximizePane?: () => void;
  onOpenShortcuts?: () => void;
  maximizeShortcutHint?: string;
  shortcutsHint?: string;
  canUndoDrawing?: boolean;
  canRedoDrawing?: boolean;
  onUndoDrawing?: () => void;
  onRedoDrawing?: () => void;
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

const TIMEFRAME_GROUPS: ReadonlyArray<{
  label: string;
  items: readonly BybitInterval[];
}> = [
  { label: 'Minutes', items: ['1', '3', '5', '15', '30'] },
  { label: 'Hours', items: ['60', '120', '240', '360', '720'] },
  { label: 'Days / Weeks / Months', items: ['D', 'W', 'M'] },
];

const TIMEFRAME_FULL_NAMES: Record<BybitInterval, string> = {
  '1': '1 minute',
  '3': '3 minutes',
  '5': '5 minutes',
  '15': '15 minutes',
  '30': '30 minutes',
  '60': '1 hour',
  '120': '2 hours',
  '240': '4 hours',
  '360': '6 hours',
  '720': '12 hours',
  D: '1 day',
  W: '1 week',
  M: '1 month',
};

export const WorkstationTopToolbar = memo(function WorkstationTopToolbar({
  symbol,
  interval,
  favoriteTimeframes = ['1', '5', '15', '60', '240', 'D'],
  chartType,
  streamConnected,
  streamHealth,
  onReconnectStream,
  layoutType,
  syncConfig,
  activeIndicatorCount,
  activeAlertCount,
  replayActive,
  rightSidebarOpen,
  aiBotEnabled = false,
  saveStatus,
  user,
  photoUrl = null,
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
  appUpdateAvailable = false,
  onSaveLayout,
  onToggleRightSidebar,
  onOpenProfileSettings,
  onOpenAuth,
  onLogout,
  isMultiPane = false,
  isPaneMaximized = false,
  onToggleMaximizePane,
  onOpenShortcuts,
  maximizeShortcutHint,
  shortcutsHint,
  canUndoDrawing = false,
  canRedoDrawing = false,
  onUndoDrawing,
  onRedoDrawing,
  onOpenDeskHub,
}: WorkstationTopToolbarProps) {
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const [chartTypeMenuOpen, setChartTypeMenuOpen] = useState(false);
  const [tfMenuOpen, setTfMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  const chartTypeMenuRef = useRef<HTMLDivElement | null>(null);
  const layoutMenuRef = useRef<HTMLDivElement | null>(null);
  const tfMenuRef = useRef<HTMLDivElement | null>(null);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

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

  const activeChartTypeLabel =
    CHART_TYPES.find((c) => c.id === chartType)?.label ?? 'Candles';

  const quickFavoriteIntervals = BYBIT_INTERVALS.filter((tf) => favoriteTimeframes.includes(tf));

  return (
    <header className="h-11 lg:h-12 border-b border-border bg-sidebar text-sidebar-foreground px-2 lg:px-2.5 flex items-center justify-between gap-2 shrink-0 select-none z-30">
      <div className="flex items-center gap-1 min-w-0 flex-1">
        <div ref={accountMenuRef} className="relative shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="sm"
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
            className="relative flex items-center gap-1.5 px-1.5 py-1 h-8 rounded-md hover:bg-accent transition-colors whitespace-nowrap shrink-0"
          >
            <span className="relative inline-flex">
              <SentinelBotLogo className="w-7 h-7 lg:w-6 lg:h-6 shrink-0" />
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-sidebar ${
                  user ? 'bg-emerald-500' : 'bg-muted-foreground'
                }`}
                aria-hidden="true"
              />
            </span>
            <span className="hidden xl:inline min-[1680px]:hidden text-[12.5px] font-bold tracking-[0.12em] uppercase text-foreground">
              SENTINEL
            </span>
            <span className="hidden min-[1680px]:inline text-[13px] font-bold tracking-[0.1em] uppercase text-foreground">
              SENTINEL CHART TERMINAL
            </span>
          </Button>

          {user && accountMenuOpen && (
            <div
              role="menu"
              data-testid="sentinel-account-menu"
              className="absolute left-0 top-full mt-1 w-64 bg-popover text-popover-foreground border border-border rounded-xl p-2 shadow-2xl z-50 space-y-1.5"
            >
              <div className="flex items-center gap-2.5 px-1.5 pb-2 border-b border-border">
                {photoUrl ? (
                  <img
                    src={photoUrl}
                    alt={firebaseUsername || user.displayName || 'Profile'}
                    referrerPolicy="no-referrer"
                    className="w-9 h-9 rounded-full object-cover border border-emerald-500/40 shrink-0"
                  />
                ) : (
                  <div className="w-9 h-9 rounded-full bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center text-emerald-400 shrink-0">
                    <UserCheck className="w-4 h-4" aria-hidden="true" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-foreground truncate">
                    {firebaseUsername ? `@${firebaseUsername}` : user.displayName || 'No username set'}
                  </div>
                  <div className="text-[10.5px] text-muted-foreground truncate">{user.email}</div>
                </div>
              </div>

              <div className="space-y-0.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  role="menuitem"
                  data-testid="open-profile-settings-item"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    onOpenProfileSettings();
                  }}
                  className="w-full justify-between px-2 h-8 text-xs font-medium text-foreground hover:bg-accent"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <UserCog className="w-3.5 h-3.5 text-chart-1 shrink-0" aria-hidden="true" />
                    <span className="truncate">Profile Settings</span>
                  </span>
                  <span className="text-[10px] font-mono-tabular text-chart-1 truncate max-w-[84px]">
                    {firebaseUsername ? `@${firebaseUsername}` : 'Set handle'}
                  </span>
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  role="menuitem"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    onOpenSettings();
                  }}
                  className="w-full justify-start gap-2 px-2 h-8 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-accent"
                >
                  <Settings className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Workspace Settings</span>
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  role="menuitem"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    onSaveLayout();
                  }}
                  className="w-full justify-start gap-2 px-2 h-8 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-accent"
                >
                  <BookmarkCheck className="w-3.5 h-3.5 text-chart-2 shrink-0" aria-hidden="true" />
                  <span>{saveStatus ?? 'Sync Layout Now'}</span>
                </Button>

                {onOpenShortcuts && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    role="menuitem"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onOpenShortcuts();
                    }}
                    className="hidden lg:inline-flex w-full justify-start gap-2 px-2 h-8 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-accent"
                  >
                    <Keyboard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Keyboard Shortcuts</span>
                  </Button>
                )}
              </div>

              <Separator />

              <Button
                type="button"
                variant="ghost"
                size="sm"
                role="menuitem"
                onClick={() => {
                  setAccountMenuOpen(false);
                  onLogout();
                }}
                className="w-full justify-start gap-2 px-2 h-8 text-xs font-medium text-destructive hover:text-destructive hover:bg-destructive/10"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sign Out</span>
              </Button>
            </div>
          )}
        </div>

        <Separator orientation="vertical" className="hidden lg:inline-block h-5 mx-0.5 shrink-0" />

        {/* Desktop Symbol Selector */}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="desktop-symbol-trigger"
          onClick={onOpenSymbolSearch}
          aria-label="Search perpetual symbols"
          title="Switch Symbol (or type any letter)"
          className="hidden lg:inline-flex items-center gap-1 px-2 h-8 text-xs font-semibold text-foreground hover:bg-accent whitespace-nowrap shrink-0"
        >
          <span className="text-[13px] tracking-wide font-semibold">{symbol}</span>
          <ChevronDown className="w-3 h-3 text-muted-foreground" aria-hidden="true" />
        </Button>

        {/* AI Chart Bot Button (enabled via Settings — placed beside search) */}
        {aiBotEnabled && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onOpenAiBot}
            aria-label="Open Sentinel AI Chart Bot"
            title="Sentinel AI Chart Bot"
            className="hidden lg:inline-flex items-center gap-1 px-1.5 h-8 text-xs font-medium text-chart-1 hover:bg-accent whitespace-nowrap shrink-0"
          >
            <Bot className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden 2xl:inline">AI Bot</span>
          </Button>
        )}

        <Separator orientation="vertical" className="hidden lg:inline-block h-4 shrink-0" />

        {/* Quick Favorite Timeframe Strip + Grouped Dropdown */}
        <div ref={tfMenuRef} className="relative hidden lg:flex items-center gap-0.5 shrink-0">
          <div role="group" aria-label="Favorite timeframes" className="hidden xl:flex items-center gap-0.5 shrink-0">
            {quickFavoriteIntervals.map((tf) => {
              const active = tf === interval;
              return (
                <Button
                  key={tf}
                  type="button"
                  variant={active ? 'default' : 'ghost'}
                  size="xs"
                  onClick={() => onChangeInterval(tf)}
                  className={`px-2 h-7 text-[11px] font-mono-tabular font-medium whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-primary text-primary-foreground font-semibold'
                      : 'text-muted-foreground hover:text-foreground hover:bg-accent'
                  }`}
                >
                  {INTERVAL_LABELS[tf]}
                </Button>
              );
            })}
            {!favoriteTimeframes.includes(interval) && (
              <Button
                type="button"
                variant="default"
                size="xs"
                onClick={() => setTfMenuOpen((v) => !v)}
                className="px-2 h-7 text-[11px] font-mono-tabular font-semibold bg-primary text-primary-foreground whitespace-nowrap shrink-0"
              >
                {INTERVAL_LABELS[interval]}
              </Button>
            )}
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="desktop-timeframe-trigger"
            onClick={() => {
              setTfMenuOpen((v) => !v);
              setChartTypeMenuOpen(false);
              setLayoutMenuOpen(false);
              setAccountMenuOpen(false);
            }}
            aria-expanded={tfMenuOpen}
            aria-label="Select chart timeframe"
            title="All Timeframes (or type a number)"
            className="inline-flex items-center gap-1 px-1.5 xl:px-1 h-8 xl:h-7 text-xs font-mono-tabular font-medium text-foreground hover:bg-accent whitespace-nowrap rounded-md"
          >
            <span className="xl:hidden">{INTERVAL_LABELS[interval]}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-muted-foreground transition-transform duration-150 ${
                tfMenuOpen ? 'rotate-180 text-foreground' : ''
              }`}
              aria-hidden="true"
            />
          </Button>

          {tfMenuOpen && (
            <div
              role="menu"
              data-testid="timeframe-dropdown-menu"
              className="absolute left-0 top-full mt-1 w-56 max-h-[75vh] overflow-y-auto bg-popover text-popover-foreground border border-border rounded-lg py-1.5 shadow-2xl z-50"
            >
              {TIMEFRAME_GROUPS.map((group, groupIdx) => (
                <div
                  key={group.label}
                  className={groupIdx > 0 ? 'mt-1 pt-1 border-t border-border/70' : ''}
                >
                  <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {group.label}
                  </div>
                  <div className="space-y-0.5 px-1">
                    {group.items.map((tf) => {
                      const selected = tf === interval;
                      const isFav = favoriteTimeframes.includes(tf);
                      return (
                        <div
                          key={tf}
                          className={`group flex items-center justify-between gap-2 px-2 py-1 rounded-md text-xs transition-colors ${
                            selected
                              ? 'bg-primary/20 text-chart-1 font-semibold'
                              : 'text-foreground hover:bg-accent'
                          }`}
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              onChangeInterval(tf);
                              setTfMenuOpen(false);
                            }}
                            className="flex-1 flex items-center justify-between gap-2 text-left py-0.5 cursor-pointer"
                          >
                            <span className="font-mono-tabular font-semibold min-w-[2.25rem]">
                              {INTERVAL_LABELS[tf]}
                            </span>
                            <span
                              className={`flex-1 text-[11px] font-normal ${
                                selected ? 'text-chart-1/90' : 'text-muted-foreground'
                              }`}
                            >
                              {TIMEFRAME_FULL_NAMES[tf]}
                            </span>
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
                            title={isFav ? 'Remove from favorites' : 'Add to favorites'}
                            className={`p-1 rounded cursor-pointer transition-opacity ${
                              isFav
                                ? 'text-chart-2 opacity-100'
                                : 'text-muted-foreground/60 hover:text-foreground opacity-60 group-hover:opacity-100'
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
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Chart Type Popover */}
        <div ref={chartTypeMenuRef} className="relative hidden lg:block shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setChartTypeMenuOpen((v) => !v);
              setLayoutMenuOpen(false);
              setTfMenuOpen(false);
              setAccountMenuOpen(false);
            }}
            aria-expanded={chartTypeMenuOpen}
            aria-label="Select chart type"
            title={`Chart style: ${activeChartTypeLabel}`}
            className="inline-flex items-center gap-1 px-1.5 h-8 text-xs font-medium text-foreground hover:bg-accent whitespace-nowrap"
          >
            {chartType === 'bars' ? (
              <BarChart2 className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <CandlestickChart className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span className="hidden min-[1600px]:inline">{activeChartTypeLabel}</span>
            <ChevronDown className="w-3 h-3 text-muted-foreground" aria-hidden="true" />
          </Button>

          {chartTypeMenuOpen && (
            <div
              role="menu"
              data-testid="chart-type-menu"
              className="absolute left-0 top-full mt-1 w-44 bg-popover text-popover-foreground border border-border rounded-md py-1 shadow-xl z-50"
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
                      ? 'bg-primary/20 text-chart-1 font-medium'
                      : 'text-muted-foreground hover:text-foreground hover:bg-accent'
                  }`}
                >
                  {ct.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Indicators & SMC Button */}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onOpenIndicators}
          aria-label="Open indicators and SMC settings"
          title="Indicators & SMC"
          className="hidden lg:inline-flex items-center gap-1 px-1.5 h-8 text-xs font-medium text-foreground hover:bg-accent whitespace-nowrap shrink-0"
        >
          <TradingViewIndicatorsIcon className="w-4 h-4 text-chart-2" />
          <span>Indicators</span>
          <span className="text-[10px] font-mono-tabular text-muted-foreground">
            ({activeIndicatorCount})
          </span>
        </Button>

        {/* Multi-Chart Layout Switcher */}
        <div ref={layoutMenuRef} className="relative hidden lg:flex items-center gap-0.5 shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="multi-chart-layout-trigger"
            onClick={() => {
              setLayoutMenuOpen((v) => !v);
              setChartTypeMenuOpen(false);
              setTfMenuOpen(false);
              setAccountMenuOpen(false);
            }}
            aria-expanded={layoutMenuOpen}
            aria-label="Multi-chart layout"
            className="inline-flex items-center gap-1 px-1.5 h-8 text-xs font-medium text-foreground hover:bg-accent whitespace-nowrap"
          >
            {layoutType === '1x1' && <Square className="w-3.5 h-3.5" aria-hidden="true" />}
            {layoutType === '1x2' && <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />}
            {layoutType === '2x1' && <Rows2 className="w-3.5 h-3.5" aria-hidden="true" />}
            {layoutType === '2x2' && <Grid2x2 className="w-3.5 h-3.5" aria-hidden="true" />}
            <span className="font-mono-tabular">{layoutType}</span>
            <ChevronDown className="w-3 h-3 text-muted-foreground" aria-hidden="true" />
          </Button>

          {/* Direct Multi-Pane Crosshair Synchronization Toggle */}
          <Button
            type="button"
            variant={syncConfig.crosshair ? 'outline' : 'ghost'}
            size="sm"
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
            className={`px-1.5 h-8 text-xs font-medium whitespace-nowrap shrink-0 ${
              syncConfig.crosshair
                ? 'bg-primary/15 border-chart-2/60 text-chart-1 hover:bg-primary/25'
                : 'text-muted-foreground hover:text-foreground hover:bg-accent'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden xl:inline text-[11px]">Sync</span>
          </Button>

          {/* Multi-Pane Maximize / Restore Panel Toggle */}
          {(isMultiPane || isPaneMaximized) && onToggleMaximizePane && (
            <Button
              type="button"
              variant={isPaneMaximized ? 'default' : 'ghost'}
              size="sm"
              data-testid="pane-maximize-toolbar-toggle"
              onClick={onToggleMaximizePane}
              aria-pressed={isPaneMaximized}
              aria-label={isPaneMaximized ? 'Restore chart panel grid' : 'Maximize active chart panel'}
              title={
                isPaneMaximized
                  ? `Restore Panel Grid${maximizeShortcutHint ? ` (${maximizeShortcutHint})` : ''}`
                  : `Maximize Active Panel${maximizeShortcutHint ? ` (${maximizeShortcutHint})` : ''}`
              }
              className={`px-1.5 h-8 text-xs font-medium whitespace-nowrap shrink-0 ${
                isPaneMaximized
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground hover:bg-accent'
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
            </Button>
          )}

          {layoutMenuOpen && (
            <div
              role="menu"
              data-testid="multi-chart-menu"
              className="absolute left-0 top-full mt-1 w-60 bg-popover text-popover-foreground border border-border rounded-md p-2.5 shadow-xl z-50 space-y-2.5"
            >
              <div className="text-[11px] font-medium text-muted-foreground">Grid Layout</div>
              <div className="grid grid-cols-4 gap-1">
                {(['1x1', '1x2', '2x1', '2x2'] as const).map((lt) => (
                  <Button
                    key={lt}
                    type="button"
                    variant={layoutType === lt ? 'default' : 'outline'}
                    size="xs"
                    data-testid={`layout-option-${lt}`}
                    onClick={() => {
                      onChangeLayoutType(lt);
                      setLayoutMenuOpen(false);
                    }}
                    className={`h-8 text-xs font-mono-tabular ${
                      layoutType === lt
                        ? 'bg-primary text-primary-foreground border-primary font-semibold'
                        : 'bg-background/60 border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {lt}
                  </Button>
                ))}
              </div>

              <div className="border-t border-border pt-2 space-y-1.5">
                <div className="text-[11px] font-medium text-muted-foreground">Sync Across Panes</div>
                {(
                  [
                    { key: 'crosshair', label: 'Sync Crosshair' },
                    { key: 'symbol', label: 'Sync Symbol' },
                    { key: 'timeframe', label: 'Sync Timeframe' },
                  ] as const
                ).map((item) => {
                  const active = syncConfig[item.key];
                  return (
                    <div
                      key={item.key}
                      role="menuitemcheckbox"
                      aria-checked={active}
                      data-testid={`multi-chart-sync-${item.key}`}
                      onClick={() => onToggleSync(item.key)}
                      className="w-full flex items-center justify-between text-xs text-foreground cursor-pointer py-1 px-1.5 rounded hover:bg-accent transition-colors"
                    >
                      <span>{item.label}</span>
                      <Switch checked={active} aria-hidden="true" className="pointer-events-none" />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Bar Replay Toggle */}
        <Button
          type="button"
          variant={replayActive ? 'default' : 'ghost'}
          size="sm"
          onClick={onToggleReplay}
          aria-pressed={replayActive}
          title="Historical Bar Replay"
          className={`hidden lg:inline-flex items-center gap-1 px-1.5 h-8 text-xs font-medium whitespace-nowrap shrink-0 ${
            replayActive
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:text-foreground hover:bg-accent'
          }`}
        >
          <PlayCircle className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="hidden min-[1200px]:inline">Replay</span>
        </Button>

        {/* Trade Panel Trigger */}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onOpenTradePanel}
          aria-label="Open Trade Panel"
          title="Trade Panel (Paper & Bybit)"
          className="hidden lg:inline-flex items-center gap-1 px-1.5 h-8 text-xs font-medium text-emerald-400 hover:bg-emerald-500/10 whitespace-nowrap shrink-0"
        >
          <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="hidden 2xl:inline">Trade</span>
        </Button>

        {(onUndoDrawing || onRedoDrawing) && (
          <>
            <Separator orientation="vertical" className="hidden lg:inline-block h-4 mx-0.5 shrink-0" />
            <div role="group" aria-label="Drawing history" className="hidden lg:inline-flex items-center gap-0.5 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                data-testid="desktop-undo-drawing"
                onClick={() => onUndoDrawing?.()}
                disabled={!canUndoDrawing}
                aria-label="Undo drawing"
                title="Undo Drawing (Ctrl+Z)"
                className="h-8 w-7 text-muted-foreground hover:text-foreground disabled:opacity-35 disabled:pointer-events-none"
              >
                <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                data-testid="desktop-redo-drawing"
                onClick={() => onRedoDrawing?.()}
                disabled={!canRedoDrawing}
                aria-label="Redo drawing"
                title="Redo Drawing (Ctrl+Y)"
                className="h-8 w-7 text-muted-foreground hover:text-foreground disabled:opacity-35 disabled:pointer-events-none"
              >
                <Redo2 className="w-3.5 h-3.5" aria-hidden="true" />
              </Button>
            </div>
          </>
        )}
      </div>

      {/* Right Quick Actions */}
      <div className="flex items-center gap-1 lg:gap-1.5 shrink-0 pl-1.5 lg:pl-2.5 lg:border-l lg:border-border/50 bg-sidebar relative z-10">
        {/* Mobile quick icon buttons */}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onOpenSymbolSearch}
          aria-label="Search perpetual symbols"
          title="Search Bybit Perps"
          className="lg:hidden text-muted-foreground hover:text-foreground"
        >
          <Search className="w-4 h-4" aria-hidden="true" />
        </Button>

        {aiBotEnabled && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onOpenAiBot}
            aria-label="Open Sentinel AI Chart Bot"
            title="Sentinel AI Chart Bot"
            className="lg:hidden text-chart-1 hover:bg-accent"
          >
            <Bot className="w-4 h-4" aria-hidden="true" />
          </Button>
        )}

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onOpenIndicators}
          aria-label="Open indicators and SMC settings"
          title="SMC & Indicators"
          className="lg:hidden text-chart-2 hover:bg-accent"
        >
          <TradingViewIndicatorsIcon className="w-[18px] h-[18px]" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onOpenAlerts}
          aria-label="Open SMC Alerts"
          title="SMC Alerts"
          className="lg:hidden relative text-chart-1 hover:bg-accent"
        >
          <SmcAlertsIcon className="w-[18px] h-[18px]" />
          {activeAlertCount > 0 && (
            <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-emerald-400" />
          )}
        </Button>

        {onOpenDeskHub && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-testid="open-desk-hub-btn"
            onClick={onOpenDeskHub}
            title="Sentinel Desk Command Hub (Risk Brakes, Brief, Journal, Multi-Venue, Google AI & MCP)"
            className="h-7 px-2 text-[10.5px] font-semibold border-sky-500/35 text-sky-300 bg-sky-500/10 hover:bg-sky-500/20 whitespace-nowrap"
          >
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Desk</span>
          </Button>
        )}

        {/* WebSocket Stream Status Indicator Heartbeat */}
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
            ? 'bg-emerald-500'
            : isStalled
              ? 'bg-amber-400'
              : 'bg-destructive';
          const borderTextClass = isLive
            ? 'border-emerald-500/35 text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20'
            : isStalled
              ? 'border-amber-500/45 text-amber-300 bg-amber-500/15 hover:bg-amber-500/25'
              : 'border-destructive/45 text-destructive bg-destructive/15 hover:bg-destructive/25';

          return (
            <Button
              type="button"
              variant="outline"
              size="xs"
              data-testid="ws-status-heartbeat"
              data-stream-state={isLive ? 'connected' : isStalled ? 'stalled' : effState}
              onClick={() => onReconnectStream?.()}
              title={badgeTitle}
              aria-label={badgeTitle}
              className={`h-7 px-2 text-[10px] font-semibold font-mono-tabular tracking-wider whitespace-nowrap ${borderTextClass}`}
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
            </Button>
          );
        })()}

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onOpenSnapshot}
          aria-label="Capture, save, or share chart snapshot"
          title="Chart Snapshot (Save / Share)"
          className="hidden lg:inline-flex text-muted-foreground hover:text-foreground"
        >
          <Camera className="w-4 h-4" aria-hidden="true" />
        </Button>

        {onOpenShortcuts && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            data-testid="desktop-shortcuts-trigger"
            onClick={onOpenShortcuts}
            aria-label="Desktop keyboard shortcuts and panel options"
            title={`Desktop Shortcuts & Panel Options${shortcutsHint ? ` (${shortcutsHint})` : ''}`}
            className="hidden lg:inline-flex text-muted-foreground hover:text-foreground"
          >
            <Keyboard className="w-4 h-4" aria-hidden="true" />
          </Button>
        )}

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onToggleFullscreen}
          aria-label="Enter chart full screen"
          title="Chart Full Screen"
          className="hidden lg:inline-flex text-muted-foreground hover:text-foreground"
        >
          <Maximize2 className="w-4 h-4" aria-hidden="true" />
        </Button>

        <PWAInstallButton compact />

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onOpenSettings}
          aria-label={
            appUpdateAvailable
              ? 'Update available — open app settings'
              : 'Workspace settings and JSON backup'
          }
          title={
            appUpdateAvailable
              ? 'Update Available · Open App Settings'
              : 'Settings & Backup (JSON)'
          }
          className="relative text-muted-foreground hover:text-foreground"
        >
          <Settings className="w-4 h-4" aria-hidden="true" />
          {appUpdateAvailable && (
            <span
              className="absolute top-1 right-1 w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-background"
              aria-hidden="true"
            />
          )}
        </Button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onSaveLayout}
          title={saveStatus ?? 'Save current layout to cloud'}
          className="hidden lg:inline-flex items-center gap-1 px-2.5 h-8 text-xs font-medium border-border bg-background/60 hover:border-chart-2 whitespace-nowrap"
        >
          <BookmarkCheck className="w-3.5 h-3.5 text-chart-2" aria-hidden="true" />
          <span>{saveStatus ?? 'Save'}</span>
        </Button>

        <Button
          type="button"
          variant={rightSidebarOpen ? 'outline' : 'ghost'}
          size="icon-sm"
          onClick={onToggleRightSidebar}
          aria-label={rightSidebarOpen ? 'Collapse right sidebar' : 'Expand right sidebar'}
          className={`hidden lg:inline-flex ${
            rightSidebarOpen
              ? 'border-chart-2 text-chart-1 bg-primary/15'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <PanelRight className="w-4 h-4" aria-hidden="true" />
        </Button>
      </div>
    </header>
  );
});
