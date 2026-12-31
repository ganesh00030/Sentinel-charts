import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  BarChart3,
  Bell,
  Bookmark,
  Bot,
  Briefcase,
  FileText,
  Layers,
  List,
  Plus,
  X,
} from 'lucide-react';
import { ALERT_TOAST_DISMISS_MS, AlertToastCard } from './components/AlertToastCard';
import { type DrawingTypeKey, type SnapMode } from '@luxalgo/vela';
import {
  BYBIT_REVERSAL_COOLDOWN_MS,
  findRecentOppositeClosedPosition,
  formatReversalCooldownReason,
} from '../shared/reversalCooldown';
import {
  BYBIT_ACCOUNT_SLOTS,
  DEFAULT_PERIOD_LEVELS_CONFIG,
  DEFAULT_VOLUME_BUBBLES_CONFIG,
  DEFAULT_BYBIT_ACCOUNT_NAMES,
  DEFAULT_CANDLE_STYLE,
  DEFAULT_CHART_SETTINGS,
  DEFAULT_RSI_CONFIG,
  DEFAULT_SMC_CONFIG,
  DEFAULT_WATCHLIST_COLLECTIONS,
  DEFAULT_WATCHLIST_SYMBOLS,
  isCryptocapUsdtD,
  mergeChartSettings,
  normalizePeriodLevelsConfig,
  normalizeVolumeBubblesConfig,
  normalizeBybitAccountSlot,
  normalizeIndicatorStyles,
  normalizeRsiConfig,
  normalizeSmcConfig,
  normalizeTrendlineGeometry,
  sanitizeBybitAccountName,
  upgradeDefaultWatchlistCollectionsIfNeeded,
  upgradeDefaultWatchlistSymbolsIfNeeded,
  upgradeLegacyCandleStyle,
  type AlertConditionType,
  type AlertLogRecord,
  type AlertRuleRecord,
  type AnalysisNoteRecord,
  type AuthResponse,
  type BybitAccountSlot,
  type BybitExecutionFill,
  type BybitInterval,
  type BybitKline,
  type BybitPerpInstrument,
  type BybitPosition,
  type BybitTicker,
  type BybitTradeDashboard,
  type BybitTradeStatus,
  type CandleStyleConfig,
  type ChartDrawing,
  type TrendlineAlertGeometry,
  type ChartPaneConfig,
  type ChartSettings,
  type ChartType,
  type CustomIndicatorScript,
  type DrawingLineStyle,
  type DrawingPoint,
  type GoToDateRequest,
  type IndicatorPreset,
  type IndicatorSettings,
  type LayoutSyncConfig,
  type MultiChartLayoutType,
  type NotificationSettings,
  type PaperAccountState,
  type PaperOrder,
  type PaperPosition,
  type PaperTrailingStopConfig,
  type ReplayClosedTrade,
  type ReplayPosition,
  type TradeBrokerMode,
  type TradeChartPreview,
  type TradeExecutionMarker,
  type TradeSetupDraft,
  type TradingSessionSettings,
  type UserProfile,
  type WatchlistCollection,
  type WorkspaceBackupPayload,
} from '../shared/types';
import { getUtcDayStartMs, UTC_DAY_MS } from '../shared/dailyBaseline';
import {
  amendBybitOrder,
  cancelBybitOrder,
  createUserAlert,
  deleteUserAlert,
  deleteUserNote,
  deleteUserScript,
  exchangeFirebaseSession,
  fetchInstruments,
  fetchKlines,
  fetchMissingPrevDayCloses,
  fetchNotificationSettings,
  fetchPaperAccount,
  fetchTickers,
  fetchTradeAccounts,
  fetchTradeDashboard,
  fetchUserAlertLogs,
  fetchUserAlerts,
  fetchUserLayouts,
  fetchUserWorkspace,
  fetchVelaDrawingsSnapshot,
  getAccessToken,
  getBybitMarketFallbackState,
  logoutUser,
  executePropGuardCopyTrade,
  sendLimitOrderTelegramAlert,
  placeBybitOrder,
  registerBybitVaultRestoreHandler,
  registerSessionRefreshHandler,
  restoreAuthSession,
  fetchAutoTradeState,
  fetchVapidPublicKey,
  saveAutoTradeState,
  saveNotificationSettings,
  savePaperAccountCloud,
  saveSmcEventConfig,
  saveUserLayout,
  saveUserNote,
  saveUserScript,
  saveUserWatchlist,
  saveVelaDrawingsSnapshot,
  saveWebPushSubscription,
  setAccessToken,
  setupTelegramTopics,
  testSmcEventRule,
  testUserAlert,
  toggleUserAlert,
  triggerSessionRefresh,
  updateBybitAccountName,
  updateBybitTradingStop,
  updatePropGuardRouting,
  verifyTelegramWebhook,
} from './lib/api';
import {
  compressSnapshotDataUrl,
  renderTradeJournalSnapshot,
} from './chart/tradeJournalSnapshot';
import {
  applyAlertTriggeredToRules,
  isDisarmedOnceAlert,
  mergeBackendAlertsSnapshot,
  mergeFirebaseAlertsSnapshot,
} from './lib/alertMerge';
import {
  SMC_JSON_REPLACEMENT_EPOCH,
  dedupeSmcSentinelRules,
  loadAlertsWatchlist,
  loadSmcSentinelRules,
  normalizeSmcSentinelRule,
  saveAlertsWatchlist,
  saveSmcSentinelRules,
  upgradeDefaultAlertsWatchlistIfNeeded,
  upgradeDefaultSmcRulesIfNeeded,
  type SmcSentinelAlertRule,
} from './lib/smcSentinelConfig';
import {
  readCachedInstruments,
  readCachedTickers,
  writeCachedInstruments,
  writeCachedTickers,
} from './lib/offlineCache';
import {
  clearNativeAuthToken,
  dispatchDeviceAlertNotification,
  initNativeAndroidShell,
  isNativeAndroid,
  isWebPushSupported,
  registerAndroidFcmPush,
  registerWebPushSubscription,
  requestDeviceNotificationPermission,
  saveJsonBackupToDevice,
  saveNativeAuthToken,
  syncAndroidBackgroundAlertPoller,
  triggerHaptic,
} from './lib/nativeBridge';
import { PerpWsClient, type WsStreamHealth } from './lib/wsClient';
import {
  DESKTOP_TABS_STORAGE_KEY,
  MAX_DESKTOP_TABS,
  addDesktopTab,
  formatTabIntervalLabel,
  formatTabSymbolLabel,
  getTabPrimaryPane,
  parseDesktopTabsStorage,
  removeDesktopTab,
  type DesktopChartTab,
} from './lib/desktopTabs';
import {
  formatShortcutCombo,
  loadDesktopShortcutsConfig,
  matchesShortcutEvent,
  saveDesktopShortcutsConfig,
  type DesktopShortcutsConfig,
} from './lib/desktopShortcuts';
import { DEFAULT_CUSTOM_SCRIPT_CODE } from './chart/indicators';
import {
  closeReplayPosition,
  computeReplayStartCount,
  computeReplayStats,
  DEFAULT_REPLAY_BALANCE,
  isReplayStartPreset,
  openReplayPosition,
  REPLAY_START_PRESET_STORAGE_KEY,
  stepReplayCandle,
  type ReplayStartPreset,
} from './chart/replay';
import {
  clearDirtyVelaDrawingSymbols,
  clearVelaDrawingsDoc,
  EMPTY_VELA_DRAWING_UI_STATE,
  loadDirtyVelaDrawingSymbols,
  loadVelaDrawingsDoc,
  loadVelaDrawingsMeta,
  loadVelaDrawingsSyncMap,
  loadVelaDrawingsUpdatedAtMs,
  loadVelaToolTemplates,
  mergeDrawingTemplatesUnion,
  migrateLegacyChartDrawingsToVelaDoc,
  normalizeVelaToolTemplatesMap,
  onVelaDrawingsSaved,
  saveVelaDrawingsDoc,
  saveVelaDrawingsMeta,
  saveVelaDrawingsUpdatedAtMs,
  saveVelaToolTemplates,
  type VelaDrawingControllerHandle,
  type VelaDrawingUiState,
  type VelaToolTemplatesMap,
  type VelaToolbarMode,
} from './chart/velaDrawings';
import { TradingChartPane } from './chart/TradingChartPane';
import { createCrosshairSyncBus } from './lib/crosshairSync';
import { WorkstationTopToolbar } from './components/WorkstationTopToolbar';
import { DeskCommandPanel } from './components/DeskCommandPanel';
import { WatchlistPanel } from './components/WatchlistPanel';
import {
  appendSymbolToWatchlistCollection,
  createWatchlistSection,
  deleteWatchlistSection,
  getDefaultWatchlistSortForId,
  getSortedWatchlistCollectionSymbols,
  loadSavedWatchlistSortMap,
  moveSymbolToWatchlistSection,
  nudgeSymbolInWatchlistCollection,
  removeSymbolFromWatchlistCollection,
  renameWatchlistSection,
  reorderSymbolInWatchlistCollection,
  resolveAdjacentWatchlistSymbol,
  resolveWatchlistSortForId,
  saveWatchlistSortMap,
  toggleWatchlistSectionCollapsed,
  type WatchlistSortMap,
  type WatchlistSortState,
  type WatchlistVisibleOrderSnapshot,
} from './lib/watchlistSort';
import { ObjectTreePanel } from './components/ObjectTreePanel';
import {
  SmcAlertsPanel,
  getConditionMeta,
  type TelegramTopicsSetupResult,
  type TelegramVerifyResult,
} from './components/SmcAlertsPanel';
import {
  EMPTY_MUTED_ALERT_FILTERS,
  formatAlertEventLabel,
  formatAlertToastDisplay,
  isAlertLogMuted,
  loadMutedAlertFilters,
  muteAlertEvent,
  muteAlertRule,
  saveMutedAlertFilters,
  unmuteAlertEvent,
  unmuteAlertRule,
  type MutedAlertFilters,
} from './lib/alertToastFilters';
import { AnalysisNotesPanel } from './components/AnalysisNotesPanel';
import { AlertLogsPanel } from './components/AlertLogsPanel';
import { ReplayControlBar } from './components/ReplayControlBar';
import {
  BottomWorkstationDrawer,
  type BottomDrawerTab,
} from './components/BottomWorkstationDrawer';
import { MobileRollerBar } from './components/MobileRollerBar';
import { MobileBottomNav, type MobileViewTab } from './components/MobileBottomNav';
import { MobilePositionsPanel } from './components/MobilePositionsPanel';
import { IndicatorsModal } from './components/IndicatorsModal';
import { IndicatorPresetsSidebar } from './components/IndicatorPresetsSidebar';
import { SymbolSearchModal } from './components/SymbolSearchModal';
import { AuthModal } from './components/AuthModal';
import { ProfileSettingsModal } from './components/ProfileSettingsModal';
import { GoogleHandoffOverlay } from './components/GoogleHandoffOverlay';
import { MobileDrawingsSheet } from './components/MobileDrawingsSheet';
import { SnapshotModal } from './components/SnapshotModal';
import { PnlSnapshotModal } from './components/PnlSnapshotModal';
import type { PnlSnapshotPayload } from './chart/pnlSnapshotComposer';
import { TradePanel, type TradeLevelDragPatch } from './components/TradePanel';
import { AutoTradePanel } from './components/AutoTradePanel';
import {
  appendAutoTradeLog,
  areKlinesFresh,
  buildAutoTradeDedupKey,
  buildAutoTradeLogSummary,
  buildAutoTradePositionDrawing,
  buildMissingAutoTradeDrawingsFromLogs,
  computeAutoTradeSetup,
  computeLimitFillDistancePct,
  dedupeAutoTradePositionDrawings,
  getAccountRiskConfig,
  hasMatchingAutoTradePositionDrawing,
  isPaperFillBracketValid,
  loadAutoTradeConfig,
  loadAutoTradeLogs,
  loadAutoTradeUpdatedAtMs,
  loadBackfilledAutoTradeDrawingIds,
  loadExecutedDedupKeys,
  mapTimeframeToBybitInterval,
  matchAlertToAutoTrade,
  mergeAutoTradeLogs,
  normalizeAutoTradeConfig,
  resolveFreshPaperFillPrice,
  saveAutoTradeConfig,
  saveAutoTradeLogs,
  saveAutoTradeUpdatedAtMs,
  saveBackfilledAutoTradeDrawingIds,
  saveExecutedDedupKeys,
  type AutoTradeComputedSetup,
  type AutoTradeConfig,
  type AutoTradeExecutionLog,
} from './lib/autoTradeEngine';
import { AiChartBotPanel } from './components/AiChartBotPanel';
import { WorkspaceSettingsModal } from './components/WorkspaceSettingsModal';
import {
  AUTO_UPDATE_CHECK_INTERVAL_MS,
  checkForAppUpdate,
  detectMobileOrTabletMode,
  loadAppUpdaterSettings,
  saveAppUpdaterSettings,
  type AppUpdateCheckResult,
} from './lib/appUpdater';
import { ChartSettingsModal } from './components/ChartSettingsModal';
import { GoToDateModal } from './components/GoToDateModal';
import { TimeframePickerModal } from './components/TimeframePickerModal';
import { IntervalQuickInputModal } from './components/IntervalQuickInputModal';
import { DesktopShortcutsModal } from './components/DesktopShortcutsModal';
import { MobileAllSettingsSheet } from './components/MobileAllSettingsSheet';
import { FloatingFavoritesBar } from './components/FloatingFavoritesBar';
import {
  StrategyBacktestPanel,
  type BacktestStrategySeed,
} from './components/StrategyBacktestPanel';
import type { BacktestChartOverlayState } from './chart/backtestMarkers';
import type { BacktestStrategyId } from './chart/backtester';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import {
  SidebarProvider,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarMenuBadge,
} from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useFirebase } from './contexts/FirebaseContext';
import {
  buildBoundedDrawingsPayload,
  buildBoundedUiStateJson,
  buildCanonicalDrawingsSyncSig,
  buildCanonicalWorkspaceSig,
  createFirebaseAlert,
  deleteFirebaseAlert,
  deleteFirebaseNote,
  loadFirebaseBybitAccountNames,
  normalizeDesktopTabsForSync,
  normalizeHiddenIndicatorKeys,
  normalizeScopedChartViewportState,
  normalizeWorkspacePanesForSync,
  parseFirebaseUiStateJson,
  reconcileCrossDeviceDrawingsMaps,
  resolveScopedWorkspaceChartUpdate,
  saveFirebaseBybitAccountNames,
  saveFirebaseDrawings,
  saveFirebaseNote,
  saveFirebaseUsername,
  saveFirebaseWorkspace,
  subscribeFirebaseAlerts,
  subscribeFirebaseDrawings,
  subscribeFirebaseNotes,
  subscribeFirebaseUserProfile,
  subscribeFirebaseWorkspace,
  toggleFirebaseAlert,
  type FirebaseWorkspaceData,
  type ScopedChartViewportState,
  type SyncDrawingEntryLike,
  type WorkspaceDeviceKind,
} from './lib/firebaseSync';
import {
  loadCachedFirebaseUsername,
  saveCachedFirebaseUsername,
} from './lib/firebaseUsername';
import { restoreBybitCredentialsFromFirebaseVault } from './lib/bybitVaultSync';
import { filterChartOverlayBybitOrders } from './lib/bybitPnl';
import {
  buildPaperReconcileKlinePlan,
  cancelAllPaperOrders,
  cancelPaperOrder,
  closeAllPaperPositionsForSymbol,
  clearLegacyGlobalPaperAccount,
  closePaperPosition,
  closePartialPaperPosition,
  combineReconcileCandles,
  createDefaultPaperAccount,
  DEFAULT_PAPER_BALANCE_USD,
  evaluatePaperAccountOnCandles,
  evaluatePaperAccountOnLivePrices,
  evaluatePaperAccountOnPrice,
  getEarliestPaperTargetTimestamp,
  hasActivePaperSymbol,
  hasPaperAccountActivity,
  isBlankResetPaperAccount,
  loadPaperAccount,
  placePaperOrder,
  reconcilePaperAccountState,
  resolveMergedPaperAccount,
  resolvePaperAccountStorageOwner,
  reversePaperPosition,
  sanitizePaperAccountState,
  savePaperAccount,
  shouldPersistPaperToWorkspace,
  updatePaperOrderLevels,
  updatePaperPositionLevels,
  type LivePaperPriceSample,
  type PaperCandleBar,
} from './lib/paperTrading';
import {
  derivePaperExecutionMarkers,
  mapBybitExecutionsToMarkers,
  mergeBybitExecutionMarkers,
} from './chart/executionArrows';
import {
  buildOrderFillAlertLog,
  extractFilledPaperOrders,
} from '../shared/orderFillAlerts';

function paperAccountContentSig(state: PaperAccountState): string {
  return JSON.stringify({
    b: state.balanceUsd,
    sb: state.startingBalanceUsd,
    p: state.positions,
    o: state.orders,
    h: state.history,
    e: state.executions ?? [],
    c: state.cancelledOrderIds ?? {},
    r: state.resetAt ?? 0,
  });
}

const EMPTY_ACTIVE_KLINES: BybitKline[] = [];

type RightTab =
  | 'watchlist'
  | 'trade'
  | 'auto-trade'
  | 'alerts'
  | 'notes'
  | 'objects'
  | 'presets'
  | 'backtest';

const AUTOSAVE_STORAGE_KEY = 'sentinel_chart_autosave_v1';
const INDICATOR_PRESETS_STORAGE_KEY = 'sentinel_chart_indicator_presets_v1';
const WATCHLISTS_STORAGE_KEY = 'sentinel_chart_watchlists_v1';
const WATCHLISTS_UPDATED_AT_KEY = 'sentinel_chart_watchlists_updated_ms_v1';
const SESSION_SETTINGS_STORAGE_KEY = 'sentinel_chart_sessions_v1';

function loadWatchlistsUpdatedAtMs(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(WATCHLISTS_UPDATED_AT_KEY);
    if (!raw) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
  } catch {
    return 0;
  }
}

function saveWatchlistsUpdatedAtMs(tsMs: number): void {
  if (typeof window === 'undefined') return;
  try {
    const safe = Number.isFinite(tsMs) && tsMs > 0 ? Math.round(tsMs) : 0;
    if (safe > 0) {
      window.localStorage.setItem(WATCHLISTS_UPDATED_AT_KEY, String(safe));
    }
  } catch {
    // Ignore storage quota errors
  }
}
const CHART_SETTINGS_STORAGE_KEY = 'sentinel_chart_settings_v1';
const LOCAL_ALERTS_STORAGE_KEY = 'sentinel_local_alerts_v1';
const LAST_SEEN_ALERT_ISO_STORAGE_KEY = 'sentinel_last_seen_alert_iso_v1';
const FAVORITE_TIMEFRAMES_STORAGE_KEY = 'sentinel_favorite_timeframes_v1';
const SHOW_FLOATING_FAVS_DESKTOP_KEY = 'sentinel_show_floating_favs_desktop_v1';
const SHOW_FLOATING_FAVS_MOBILE_KEY = 'sentinel_show_floating_favs_mobile_v1';
const RIGHT_SIDEBAR_WIDTH_STORAGE_KEY = 'sentinel_right_sidebar_width_v1';
const AI_BOT_ENABLED_STORAGE_KEY = 'sentinel_ai_bot_enabled_v1';
const TRADE_BROKER_MODE_STORAGE_KEY = 'sentinel_trade_broker_mode_v1';
const BYBIT_ACTIVE_SLOT_STORAGE_KEY = 'sentinel_bybit_active_slot_v1';
const BYBIT_ACCOUNT_NAMES_STORAGE_KEY = 'sentinel_bybit_account_names_v1';
const BYBIT_EXECUTIONS_STORAGE_KEY = 'sentinel_bybit_executions_v1';
const BYBIT_EXECUTIONS_SLOT2_STORAGE_KEY = 'sentinel_bybit_executions_slot2_v1';
const BYBIT_EXECUTIONS_CLEARED_AT_KEY = 'sentinel_bybit_executions_cleared_at_v1';
const BYBIT_EXECUTIONS_CLEARED_AT_SLOT2_KEY = 'sentinel_bybit_executions_cleared_at_slot2_v1';
const HIDDEN_INDICATORS_STORAGE_KEY = 'sentinel_hidden_indicators_v1';
const DEFAULT_RIGHT_SIDEBAR_WIDTH = 364;
const MIN_RIGHT_SIDEBAR_WIDTH = 260;
const DEFAULT_FAVORITE_TIMEFRAMES: BybitInterval[] = ['1', '5', '15', '60', '240', 'D'];
const AUTOSAVE_INTERVAL_MS = 15 * 60 * 1000;

const INITIAL_INDICATORS: IndicatorSettings = {
  ema20: false,
  ema50: false,
  ema200: false,
  sma50: false,
  vwap: false,
  bb: false,
  volume: false,
  volumeProfile: false,
  tickLevel: false,
  rsi: false,
  rsiConfig: { ...DEFAULT_RSI_CONFIG },
  macd: false,
  atr: false,
  styles: normalizeIndicatorStyles(),
  smc: { ...DEFAULT_SMC_CONFIG, enabled: false },
  periodLevels: { ...DEFAULT_PERIOD_LEVELS_CONFIG },
  volumeBubbles: { ...DEFAULT_VOLUME_BUBBLES_CONFIG },
};

const INITIAL_PANES: ChartPaneConfig[] = [
  { id: 'pane-1', symbol: 'BTCUSDT', interval: '15', chartType: 'candles' },
  { id: 'pane-2', symbol: 'ETHUSDT', interval: '15', chartType: 'candles' },
  { id: 'pane-3', symbol: 'SOLUSDT', interval: '60', chartType: 'candles' },
  { id: 'pane-4', symbol: 'BNBUSDT', interval: '240', chartType: 'candles' },
];

const INITIAL_SCRIPTS: CustomIndicatorScript[] = [
  {
    id: 'starter-ema-midline',
    name: 'EMA 9/21 Midline',
    sourceCode: DEFAULT_CUSTOM_SCRIPT_CODE,
    enabled: false,
    updatedAt: new Date().toISOString(),
  },
];

function getVisiblePaneCount(layout: MultiChartLayoutType): number {
  if (layout === '1x1') return 1;
  if (layout === '1x2' || layout === '2x1') return 2;
  return 4;
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function App() {
  const [watchlists, setWatchlists] = useState<WatchlistCollection[]>(() => {
    try {
      const raw = window.localStorage.getItem(WATCHLISTS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          collections?: WatchlistCollection[];
        };
        if (Array.isArray(parsed.collections) && parsed.collections.length > 0) {
          return upgradeDefaultWatchlistCollectionsIfNeeded(parsed.collections).collections;
        }
      }
    } catch {
      // ignore
    }
    return DEFAULT_WATCHLIST_COLLECTIONS.map((c) => ({ ...c, symbols: [...c.symbols] }));
  });
  const [activeWatchlistId, setActiveWatchlistId] = useState<string>(() => {
    try {
      const raw = window.localStorage.getItem(WATCHLISTS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { activeId?: string };
        if (typeof parsed.activeId === 'string' && parsed.activeId) return parsed.activeId;
      }
    } catch {
      // ignore
    }
    return 'list-1';
  });

  const [watchlistSortById, setWatchlistSortById] = useState<WatchlistSortMap>(() =>
    loadSavedWatchlistSortMap()
  );
  useEffect(() => {
    saveWatchlistSortMap(watchlistSortById);
  }, [watchlistSortById]);

  const activeWatchlistCollection = useMemo(
    () =>
      watchlists.find((w) => w.id === activeWatchlistId) ??
      watchlists.find((w) => w.id === 'list-1') ??
      watchlists.find((w) => !w.isRedFlag) ??
      watchlists[0] ??
      null,
    [watchlists, activeWatchlistId]
  );

  const effectiveActiveWatchlistId = activeWatchlistCollection?.id ?? activeWatchlistId;
  const effectiveActiveWatchlistIdRef = useRef(effectiveActiveWatchlistId);
  effectiveActiveWatchlistIdRef.current = effectiveActiveWatchlistId;

  const watchlistSort = useMemo(
    () => resolveWatchlistSortForId(watchlistSortById, effectiveActiveWatchlistId),
    [watchlistSortById, effectiveActiveWatchlistId]
  );

  const setWatchlistSort = useCallback(
    (next: WatchlistSortState | null) => {
      setWatchlistSortById((prev) => ({
        ...prev,
        [effectiveActiveWatchlistId]: next,
      }));
    },
    [effectiveActiveWatchlistId]
  );

  const watchlist = useMemo(() => {
    return activeWatchlistCollection
      ? activeWatchlistCollection.symbols
      : [...DEFAULT_WATCHLIST_SYMBOLS];
  }, [activeWatchlistCollection]);

  const redFlagSymbols = useMemo(() => {
    const red = watchlists.find((w) => w.isRedFlag || w.id === 'red');
    return red ? red.symbols : [];
  }, [watchlists]);

  const redFlagSymbolSet = useMemo(() => new Set(redFlagSymbols), [redFlagSymbols]);

  const [instruments, setInstruments] = useState<BybitPerpInstrument[]>(
    () => readCachedInstruments() ?? []
  );
  const [instrumentsLoading, setInstrumentsLoading] = useState(false);
  const instrumentsFetchInFlightRef = useRef(false);
  const [tickers, setTickers] = useState<Record<string, BybitTicker>>(
    () => readCachedTickers() ?? {}
  );

  const sortedWatchlist = useMemo(() => {
    if (!activeWatchlistCollection) return watchlist;
    return getSortedWatchlistCollectionSymbols(
      activeWatchlistCollection,
      tickers,
      watchlistSort
    );
  }, [activeWatchlistCollection, tickers, watchlistSort, watchlist]);

  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const isMobileLandscapeViewport = useCallback((): boolean => {
    if (typeof window === 'undefined') return false;
    const orientationType = window.screen?.orientation?.type;
    if (typeof orientationType === 'string' && orientationType.startsWith('portrait')) {
      return false;
    }
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w <= h) return false;
    const isCoarse =
      typeof window.matchMedia === 'function' &&
      (window.matchMedia('(pointer: coarse)').matches ||
        window.matchMedia('(any-pointer: coarse)').matches);
    if (isCoarse && h <= 600) return true;
    return w < 1024 && h <= 560;
  }, []);
  const wasMobileLandscapeRef = useRef<boolean>(isMobileLandscapeViewport());

  // Multi-Chart Workstation State (Desktop supports up to 4 parallel chart tabs)
  const initialDesktopTabsState = useMemo(() => {
    try {
      const raw =
        typeof window !== 'undefined'
          ? window.localStorage.getItem(DESKTOP_TABS_STORAGE_KEY)
          : null;
      return parseDesktopTabsStorage(raw, INITIAL_PANES);
    } catch {
      return parseDesktopTabsStorage(null, INITIAL_PANES);
    }
  }, []);
  const [desktopTabs, setDesktopTabs] = useState<DesktopChartTab[]>(
    () => initialDesktopTabsState.tabs
  );
  const [activeDesktopTabId, setActiveDesktopTabId] = useState<string>(
    () => initialDesktopTabsState.activeTabId
  );
  const activeDesktopTabIdRef = useRef(activeDesktopTabId);
  activeDesktopTabIdRef.current = activeDesktopTabId;

  const activeDesktopTab = useMemo(
    () => desktopTabs.find((t) => t.id === activeDesktopTabId) ?? desktopTabs[0],
    [desktopTabs, activeDesktopTabId]
  );
  const layoutType = activeDesktopTab.layoutType;
  const panes = activeDesktopTab.panes;
  const activePaneId = activeDesktopTab.activePaneId;

  const desktopTabsRef = useRef(desktopTabs);
  desktopTabsRef.current = desktopTabs;

  const setLayoutType = useCallback(
    (updater: MultiChartLayoutType | ((prev: MultiChartLayoutType) => MultiChartLayoutType)) => {
      setDesktopTabs((prevTabs) => {
        let changed = false;
        const nextTabs = prevTabs.map((tab) => {
          if (tab.id !== activeDesktopTabIdRef.current) return tab;
          const nextLayout =
            typeof updater === 'function' ? updater(tab.layoutType) : updater;
          if (nextLayout === tab.layoutType && !tab.maximizedPaneId) return tab;
          changed = true;
          return { ...tab, layoutType: nextLayout, maximizedPaneId: null };
        });
        return changed ? nextTabs : prevTabs;
      });
    },
    []
  );

  const setPanes = useCallback(
    (updater: ChartPaneConfig[] | ((prev: ChartPaneConfig[]) => ChartPaneConfig[])) => {
      setDesktopTabs((prevTabs) => {
        let changed = false;
        const nextTabs = prevTabs.map((tab) => {
          if (tab.id !== activeDesktopTabIdRef.current) return tab;
          const nextPanesRaw =
            typeof updater === 'function' ? updater(tab.panes) : updater;
          const nextPanes =
            typeof updater === 'function'
              ? nextPanesRaw
              : nextPanesRaw.map((incoming, idx) => ({
                  ...incoming,
                  id: tab.panes[idx]?.id ?? incoming.id,
                }));
          const nextActivePaneId = nextPanes.some((p) => p.id === tab.activePaneId)
            ? tab.activePaneId
            : (nextPanes[0]?.id ?? tab.activePaneId);
          const samePanes =
            nextPanes.length === tab.panes.length &&
            nextPanes.every((p, idx) => {
              const cur = tab.panes[idx];
              return (
                cur &&
                p.id === cur.id &&
                p.symbol === cur.symbol &&
                p.interval === cur.interval &&
                p.chartType === cur.chartType
              );
            });
          if (samePanes && nextActivePaneId === tab.activePaneId) return tab;
          changed = true;
          return { ...tab, panes: nextPanes, activePaneId: nextActivePaneId };
        });
        return changed ? nextTabs : prevTabs;
      });
    },
    []
  );

  const setActivePaneId = useCallback(
    (updater: string | ((prev: string) => string)) => {
      setDesktopTabs((prevTabs) => {
        let changed = false;
        const nextTabs = prevTabs.map((tab) => {
          if (tab.id !== activeDesktopTabIdRef.current) return tab;
          const nextId = typeof updater === 'function' ? updater(tab.activePaneId) : updater;
          if (nextId === tab.activePaneId) return tab;
          changed = true;
          return { ...tab, activePaneId: nextId };
        });
        return changed ? nextTabs : prevTabs;
      });
    },
    []
  );

  const effectiveMaximizedPaneId = useMemo(() => {
    const count = getVisiblePaneCount(activeDesktopTab.layoutType);
    if (count <= 1 || !activeDesktopTab.maximizedPaneId) return null;
    const visible = activeDesktopTab.panes.slice(0, count);
    return visible.some((p) => p.id === activeDesktopTab.maximizedPaneId)
      ? activeDesktopTab.maximizedPaneId
      : null;
  }, [activeDesktopTab]);

  const activeDesktopTabRef = useRef(activeDesktopTab);
  activeDesktopTabRef.current = activeDesktopTab;

  const handleToggleMaximizePane = useCallback(
    (targetTabId?: string, targetPaneId?: string) => {
      const currentTab = activeDesktopTabRef.current;
      const isTargetActiveTab = !targetTabId || targetTabId === currentTab.id;
      if (isTargetActiveTab && getVisiblePaneCount(currentTab.layoutType) <= 1) {
        setChartFullscreen((v) => !v);
        if (currentTab.maximizedPaneId) {
          setDesktopTabs((prevTabs) =>
            prevTabs.map((tab) =>
              tab.id === currentTab.id ? { ...tab, maximizedPaneId: null } : tab
            )
          );
        }
        return;
      }
      setDesktopTabs((prevTabs) =>
        prevTabs.map((tab) => {
          const resolvedTabId = targetTabId ?? activeDesktopTabIdRef.current;
          if (tab.id !== resolvedTabId) return tab;
          const count = getVisiblePaneCount(tab.layoutType);
          if (count <= 1) {
            return tab.maximizedPaneId ? { ...tab, maximizedPaneId: null } : tab;
          }
          const visible = tab.panes.slice(0, count);
          const paneId =
            targetPaneId && visible.some((p) => p.id === targetPaneId)
              ? targetPaneId
              : visible.some((p) => p.id === tab.activePaneId)
                ? tab.activePaneId
                : visible[0].id;
          const nextMax = tab.maximizedPaneId === paneId ? null : paneId;
          return {
            ...tab,
            activePaneId: paneId,
            maximizedPaneId: nextMax,
          };
        })
      );
    },
    []
  );

  const handleMaximizeActivePane = useCallback(() => {
    const currentTab = activeDesktopTabRef.current;
    if (getVisiblePaneCount(currentTab.layoutType) <= 1) {
      setChartFullscreen(true);
      return;
    }
    setDesktopTabs((prevTabs) =>
      prevTabs.map((tab) => {
        if (tab.id !== activeDesktopTabIdRef.current) return tab;
        const count = getVisiblePaneCount(tab.layoutType);
        if (count <= 1) return tab;
        const visible = tab.panes.slice(0, count);
        const paneId = visible.some((p) => p.id === tab.activePaneId)
          ? tab.activePaneId
          : visible[0].id;
        if (tab.maximizedPaneId === paneId) return tab;
        return { ...tab, activePaneId: paneId, maximizedPaneId: paneId };
      })
    );
  }, []);

  const handleRestoreMaximizedPane = useCallback(() => {
    const currentTab = activeDesktopTabRef.current;
    const count = getVisiblePaneCount(currentTab.layoutType);
    if (count > 1 && currentTab.maximizedPaneId) {
      setDesktopTabs((prevTabs) =>
        prevTabs.map((tab) => {
          if (tab.id !== activeDesktopTabIdRef.current || !tab.maximizedPaneId) return tab;
          return { ...tab, maximizedPaneId: null };
        })
      );
      return;
    }
    setChartFullscreen(false);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        DESKTOP_TABS_STORAGE_KEY,
        JSON.stringify({
          tabs: desktopTabs,
          activeTabId: activeDesktopTabId,
        })
      );
    } catch {
      // ignore storage quota failures
    }
  }, [desktopTabs, activeDesktopTabId]);

  const handleSelectDesktopTab = useCallback((tabId: string) => {
    setReplayPlaying(false);
    setActiveDesktopTabId(tabId);
  }, []);

  const handleAddDesktopTab = useCallback(() => {
    setReplayPlaying(false);
    const { tabs: nextTabs, addedTab } = addDesktopTab(desktopTabsRef.current);
    setDesktopTabs(nextTabs);
    if (addedTab) {
      setActiveDesktopTabId(addedTab.id);
    }
  }, []);

  const handleRemoveDesktopTab = useCallback((targetTabId: string) => {
    setReplayPlaying(false);
    const { tabs: nextTabs, activeTabId: nextActiveId } = removeDesktopTab(
      desktopTabsRef.current,
      activeDesktopTabIdRef.current,
      targetTabId
    );
    setDesktopTabs(nextTabs);
    if (nextActiveId !== activeDesktopTabIdRef.current) {
      setActiveDesktopTabId(nextActiveId);
    }
  }, []);
  const [syncConfig, setSyncConfig] = useState<LayoutSyncConfig>({
    crosshair: true,
    symbol: false,
    timeframe: false,
  });
  const [crosshairSyncBus] = useState(() => createCrosshairSyncBus());

  // Indicators, Saved Presets, SMC, Candle Style, and Custom Scripts
  const [indicatorPresets, setIndicatorPresets] = useState<IndicatorPreset[]>(() => {
    try {
      const raw = window.localStorage.getItem(INDICATOR_PRESETS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as IndicatorPreset[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [indicators, setIndicators] = useState<IndicatorSettings>(() => {
    try {
      const raw = window.localStorage.getItem(INDICATOR_PRESETS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as IndicatorPreset[];
        const def = Array.isArray(parsed) ? parsed.find((p) => p.isDefault) : undefined;
        if (def?.indicators) {
          return {
            ...INITIAL_INDICATORS,
            ...def.indicators,
            rsiConfig: normalizeRsiConfig(def.indicators.rsiConfig),
            styles: normalizeIndicatorStyles(def.indicators.styles),
            smc: normalizeSmcConfig(def.indicators.smc),
            periodLevels: normalizePeriodLevelsConfig(def.indicators.periodLevels, def.indicators.smc),
            volumeBubbles: normalizeVolumeBubblesConfig(def.indicators.volumeBubbles),
          };
        }
      }
    } catch {
      // ignore
    }
    return INITIAL_INDICATORS;
  });
  const [hiddenIndicatorKeys, setHiddenIndicatorKeys] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem(HIDDEN_INDICATORS_STORAGE_KEY);
      if (!raw) return [];
      return normalizeHiddenIndicatorKeys(JSON.parse(raw));
    } catch {
      return [];
    }
  });
  const handleChangeHiddenIndicatorKeys = useCallback((nextKeys: string[]) => {
    const normalized = normalizeHiddenIndicatorKeys(nextKeys);
    try {
      window.localStorage.setItem(HIDDEN_INDICATORS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // ignore storage quota
    }
    setHiddenIndicatorKeys((prev) =>
      JSON.stringify(prev) === JSON.stringify(normalized) ? prev : normalized
    );
  }, []);
  const [candleStyle, setCandleStyle] = useState<CandleStyleConfig>(() => {
    try {
      const raw = window.localStorage.getItem(INDICATOR_PRESETS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as IndicatorPreset[];
        const def = Array.isArray(parsed) ? parsed.find((p) => p.isDefault) : undefined;
        if (def?.candleStyle) return def.candleStyle;
      }
      const savedChartRaw = window.localStorage.getItem(CHART_SETTINGS_STORAGE_KEY);
      if (savedChartRaw) {
        const merged = mergeChartSettings(JSON.parse(savedChartRaw) as Partial<ChartSettings>);
        return {
          upColor: merged.symbol.bodyUpColor,
          downColor: merged.symbol.bodyDownColor,
        };
      }
    } catch {
      // ignore
    }
    return { ...DEFAULT_CANDLE_STYLE };
  });
  const [sessionSettings, setSessionSettings] = useState<TradingSessionSettings>(() => {
    try {
      const raw = window.localStorage.getItem(SESSION_SETTINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<TradingSessionSettings>;
        return {
          showClock: typeof parsed.showClock === 'boolean' ? parsed.showClock : true,
          showSessionBoxes:
            typeof parsed.showSessionBoxes === 'boolean' ? parsed.showSessionBoxes : false,
        };
      }
    } catch {
      // ignore
    }
    return { showClock: true, showSessionBoxes: false };
  });
  const [chartSettings, setChartSettings] = useState<ChartSettings>(() => {
    try {
      const raw = window.localStorage.getItem(CHART_SETTINGS_STORAGE_KEY);
      if (raw) {
        return mergeChartSettings(JSON.parse(raw) as Partial<ChartSettings>);
      }
    } catch {
      // ignore
    }
    return DEFAULT_CHART_SETTINGS;
  });
  const chartSettingsRef = useRef<ChartSettings>(chartSettings);
  chartSettingsRef.current = chartSettings;
  const [customScripts, setCustomScripts] = useState<CustomIndicatorScript[]>(INITIAL_SCRIPTS);
  const [activeKlinesState, setActiveKlinesState] = useState<{
    symbol: string;
    interval: BybitInterval;
    items: BybitKline[];
  }>({ symbol: '', interval: '15', items: EMPTY_ACTIVE_KLINES });
  const handleActiveKlinesChange = useCallback(
    (klines: BybitKline[], symbol: string, interval: BybitInterval) => {
      setActiveKlinesState((prev) =>
        prev.symbol === symbol && prev.interval === interval && prev.items === klines
          ? prev
          : { symbol, interval, items: klines }
      );
    },
    []
  );

  // Vela Native Drawing Controller & UI State
  const drawingControllerRef = useRef<VelaDrawingControllerHandle | null>(null);
  const [velaDrawingUi, setVelaDrawingUi] = useState<VelaDrawingUiState>(
    EMPTY_VELA_DRAWING_UI_STATE
  );
  const [priceAlertToolActive, setPriceAlertToolActive] = useState(false);
  const priceAlertToolActiveRef = useRef(priceAlertToolActive);
  priceAlertToolActiveRef.current = priceAlertToolActive;

  // Phase 3: Alerts, Alert Logs, Notes & Notification Settings
  const [alerts, setAlerts] = useState<AlertRuleRecord[]>(() => {
    try {
      const raw = window.localStorage.getItem(LOCAL_ALERTS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as AlertRuleRecord[];
      }
    } catch {
      // ignore corrupted local alerts cache
    }
    return [];
  });
  const [alertLogs, setAlertLogs] = useState<AlertLogRecord[]>([]);
  const [toasts, setToasts] = useState<AlertLogRecord[]>([]);
  const alertsRef = useRef<AlertRuleRecord[]>(alerts);
  alertsRef.current = alerts;
  const backendAlertIdsRef = useRef<Set<string>>(new Set());
  const backendAlertsHydratedRef = useRef(false);
  const pendingBackendAlertSyncAtRef = useRef<Map<string, number>>(new Map());
  const disarmedOnceAlertIdsRef = useRef<Set<string>>(new Set());
  const lastSeenAlertMsRef = useRef<number>((() => {
    try {
      const iso = window.localStorage.getItem(LAST_SEEN_ALERT_ISO_STORAGE_KEY);
      if (iso) {
        const ms = Date.parse(iso);
        if (Number.isFinite(ms) && ms > 0) return ms;
      }
    } catch {
      // ignore storage errors
    }
    return 0;
  })());
  const [mutedAlertFilters, setMutedAlertFilters] = useState<MutedAlertFilters>(() =>
    loadMutedAlertFilters()
  );
  const mutedAlertFiltersRef = useRef<MutedAlertFilters>(mutedAlertFilters);
  mutedAlertFiltersRef.current = mutedAlertFilters;
  const [expandedToastFilterId, setExpandedToastFilterId] = useState<string | null>(null);
  const expandedToastFilterIdRef = useRef<string | null>(null);
  expandedToastFilterIdRef.current = expandedToastFilterId;
  const toastDismissTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const toastDismissMetaRef = useRef<
    Map<string, { startedAt: number; remainingMs: number; paused: boolean }>
  >(new Map());
  const [smcConfigSyncVersion, setSmcConfigSyncVersion] = useState(0);
  const [drawingTemplatesSyncVersion, setDrawingTemplatesSyncVersion] = useState(0);
  const drawingTemplatesHydratedRef = useRef(false);
  const hasRemoteDrawingTemplatesRef = useRef(false);
  const hasLocalDrawingTemplatesMutationRef = useRef(false);
  const legacyTemplatesPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [notes, setNotes] = useState<AnalysisNoteRecord[]>(() => {
    try {
      const raw = window.localStorage.getItem('sentinel_analysis_notes_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as AnalysisNoteRecord[];
      }
    } catch {
      // Ignore storage read errors
    }
    return [];
  });
  const notesRef = useRef<AnalysisNoteRecord[]>(notes);
  notesRef.current = notes;
  const [firebaseNotesHydrated, setFirebaseNotesHydrated] = useState(false);
  const journalingInFlightRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    try {
      window.localStorage.setItem('sentinel_analysis_notes_v1', JSON.stringify(notes));
    } catch {
      // Quota fallback: keep snapshots on the 12 newest notes
      try {
        const compact = notes.map((n, idx) =>
          idx < 12 ? n : { ...n, snapshotDataUrl: null }
        );
        window.localStorage.setItem('sentinel_analysis_notes_v1', JSON.stringify(compact));
      } catch {
        // Ignore storage quota errors
      }
    }
  }, [notes]);
  const [notificationSettings, setNotificationSettings] = useState<NotificationSettings>({
    telegramChatId: '',
    fcmToken: '',
    telegramAutoTopics: true,
    telegramServerConfigured: false,
    fcmServerConfigured: false,
    telegramTopics: {},
  });

  // Phase 3: Historical Bar Replay & Paper Trading Simulator
  const [replayActive, setReplayActive] = useState(false);
  const replayActiveRef = useRef(replayActive);
  replayActiveRef.current = replayActive;
  const [replayStartPreset, setReplayStartPreset] = useState<ReplayStartPreset>(() => {
    try {
      const saved = window.localStorage.getItem(REPLAY_START_PRESET_STORAGE_KEY);
      if (isReplayStartPreset(saved)) return saved;
    } catch {
      // ignore
    }
    return 'pct_50';
  });
  const [replayVisibleCount, setReplayVisibleCount] = useState<number>(60);
  const replayVisibleCountRef = useRef(replayVisibleCount);
  replayVisibleCountRef.current = replayVisibleCount;
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeedMs, setReplaySpeedMs] = useState<number>(900);
  const [replayPositions, setReplayPositions] = useState<ReplayPosition[]>([]);
  const replayPositionsRef = useRef<ReplayPosition[]>(replayPositions);
  replayPositionsRef.current = replayPositions;
  const [replayClosedTrades, setReplayClosedTrades] = useState<ReplayClosedTrade[]>([]);

  const [streamConnected, setStreamConnected] = useState(false);

  // Responsive Chrome Panels & Modals (Desktop right panel starts collapsed/hidden by default)
  const [rightSidebarOpen, setRightSidebarOpen] = useState(false);
  const [rightTab, setRightTab] = useState<RightTab>('watchlist');
  const [deskHubOpen, setDeskHubOpen] = useState(false);
  const [rightSidebarWidth, setRightSidebarWidth] = useState<number>(() => {
    try {
      const raw = Number(window.localStorage.getItem(RIGHT_SIDEBAR_WIDTH_STORAGE_KEY));
      if (Number.isFinite(raw) && raw >= MIN_RIGHT_SIDEBAR_WIDTH && raw <= 900) {
        return raw;
      }
    } catch {
      // ignore
    }
    return DEFAULT_RIGHT_SIDEBAR_WIDTH;
  });
  const [isResizingRightSidebar, setIsResizingRightSidebar] = useState(false);
  const rightResizeStartRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const [bottomDrawerOpen, setBottomDrawerOpen] = useState(false);
  const [bottomTab, setBottomTab] = useState<BottomDrawerTab>('paper');
  const [paperAccount, setPaperAccount] = useState<PaperAccountState>(() =>
    createDefaultPaperAccount()
  );
  const paperAccountRef = useRef<PaperAccountState>(paperAccount);
  paperAccountRef.current = paperAccount;
  const paperAccountUserIdRef = useRef<string | null>(null);
  const prevPaperFillSnapshotRef = useRef<PaperAccountState | null>(null);
  const seenLocalPaperFillIdsRef = useRef<Set<string>>(new Set());
  // Shared Live Bybit Multi-Account State (2 simultaneous accounts: bybit_1 & bybit_2)
  const [activeBybitSlot, setActiveBybitSlot] = useState<BybitAccountSlot>(() => {
    try {
      return normalizeBybitAccountSlot(window.localStorage.getItem(BYBIT_ACTIVE_SLOT_STORAGE_KEY));
    } catch {
      return 'bybit_1';
    }
  });
  const [bybitAccountNames, setBybitAccountNames] = useState<Record<BybitAccountSlot, string>>(() => {
    try {
      const raw = window.localStorage.getItem(BYBIT_ACCOUNT_NAMES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Record<BybitAccountSlot, string>>;
        return {
          bybit_1: sanitizeBybitAccountName(parsed.bybit_1, 'bybit_1'),
          bybit_2: sanitizeBybitAccountName(parsed.bybit_2, 'bybit_2'),
        };
      }
    } catch {
      // ignore
    }
    return { ...DEFAULT_BYBIT_ACCOUNT_NAMES };
  });
  const [bybitStatuses, setBybitStatuses] = useState<
    Record<BybitAccountSlot, BybitTradeStatus | null>
  >({ bybit_1: null, bybit_2: null });
  const [bybitDashboards, setBybitDashboards] = useState<
    Record<BybitAccountSlot, BybitTradeDashboard | null>
  >({ bybit_1: null, bybit_2: null });
  const bybitStatus = bybitStatuses[activeBybitSlot];
  const bybitDashboard = bybitDashboards[activeBybitSlot];
  const refreshBybitAccountRef = useRef<(() => Promise<void>) | null>(null);
  const [autoTradeConfig, setAutoTradeConfig] = useState<AutoTradeConfig>(() =>
    loadAutoTradeConfig()
  );
  const autoTradeConfigRef = useRef<AutoTradeConfig>(autoTradeConfig);
  autoTradeConfigRef.current = autoTradeConfig;
  const [autoTradeLogs, setAutoTradeLogs] = useState<AutoTradeExecutionLog[]>(() =>
    loadAutoTradeLogs()
  );
  const autoTradeLogsRef = useRef<AutoTradeExecutionLog[]>(autoTradeLogs);
  autoTradeLogsRef.current = autoTradeLogs;
  const autoTradeUpdatedAtRef = useRef<number>(loadAutoTradeUpdatedAtMs());
  const autoTradeSyncDirtyRef = useRef<boolean>(false);
  const [autoTradeSyncStatus, setAutoTradeSyncStatus] = useState<
    'idle' | 'syncing' | 'synced' | 'retrying'
  >('idle');
  const pendingPaperAutoTradeEffectsRef = useRef<
    Map<string, { onAccepted: () => void; onRejected: () => void; timerId: ReturnType<typeof setTimeout> }>
  >(new Map());
  const autoTradeDedupRef = useRef<Set<string>>(loadExecutedDedupKeys());
  const autoTradeInFlightRef = useRef<Set<string>>(new Set());
  const autoTradeSymbolInFlightRef = useRef<Set<string>>(new Set());
  const autoTradeReservedSlotsRef = useRef<Record<'paper' | BybitAccountSlot, number>>({
    paper: 0,
    bybit_1: 0,
    bybit_2: 0,
  });
  const autoTradeLastAtBySymbolRef = useRef<Record<string, number>>({});
  const handleAutoTradeAlertRef = useRef<((log: AlertLogRecord) => void) | null>(null);
  const applyRemoteAutoTradeStateRef = useRef<
    ((snapshot: { configJson: string; logsJson: string; updatedAt: number; sourceClientId?: string } | null | undefined, options?: { isInitialHydration?: boolean }) => void) | null
  >(null);

  const pushAutoTradeStateToCloud = useCallback(
    (nextConfig: AutoTradeConfig, nextLogs: AutoTradeExecutionLog[], updatedAtMs: number): Promise<boolean> => {
      autoTradeSyncDirtyRef.current = true;
      if (!paperAccountUserIdRef.current) {
        setAutoTradeSyncStatus('retrying');
        return Promise.resolve(false);
      }
      setAutoTradeSyncStatus('syncing');
      return saveAutoTradeState(
        JSON.stringify(nextConfig),
        JSON.stringify(nextLogs.slice(0, 50)),
        paperSyncClientIdRef.current,
        updatedAtMs
      )
        .then((res) => {
          const ackTs = res?.autoTradeState?.updatedAt;
          if (res?.autoTradeState && ackTs) {
            if (!res.applied) {
              // Server held a newer state from another device — adopt it so all platforms stay aligned
              autoTradeSyncDirtyRef.current = false;
              applyRemoteAutoTradeStateRef.current?.(res.autoTradeState);
              setAutoTradeSyncStatus('synced');
              return true;
            }
            const nextLocalTs = Math.max(autoTradeUpdatedAtRef.current, ackTs);
            autoTradeUpdatedAtRef.current = nextLocalTs;
            saveAutoTradeUpdatedAtMs(nextLocalTs);
            if (updatedAtMs >= nextLocalTs || nextLocalTs === ackTs) {
              autoTradeSyncDirtyRef.current = false;
              setAutoTradeSyncStatus('synced');
            }
            return true;
          }
          if (updatedAtMs >= autoTradeUpdatedAtRef.current) {
            autoTradeSyncDirtyRef.current = false;
            setAutoTradeSyncStatus('synced');
          }
          return true;
        })
        .catch(() => {
          // Keep dirty flag set so focus/online/poll retries cloud sync
          autoTradeSyncDirtyRef.current = true;
          setAutoTradeSyncStatus('retrying');
          return false;
        });
    },
    []
  );

  const applyRemoteAutoTradeState = useCallback(
    (
      snapshot:
        | { configJson: string; logsJson: string; updatedAt: number; sourceClientId?: string }
        | null
        | undefined,
      options?: { isInitialHydration?: boolean }
    ) => {
      if (!snapshot || typeof snapshot.configJson !== 'string') return;
      if (snapshot.sourceClientId && snapshot.sourceClientId === paperSyncClientIdRef.current) {
        return;
      }
      const incomingTs =
        typeof snapshot.updatedAt === 'number' && Number.isFinite(snapshot.updatedAt)
          ? Math.round(snapshot.updatedAt)
          : 0;
      const localTs = autoTradeUpdatedAtRef.current;

      let parsedRemoteConfig: AutoTradeConfig | null = null;
      try {
        parsedRemoteConfig = normalizeAutoTradeConfig(JSON.parse(snapshot.configJson));
      } catch {
        parsedRemoteConfig = null;
      }
      const remoteDisarmedWhileLocalArmed =
        parsedRemoteConfig !== null &&
        !parsedRemoteConfig.enabled &&
        autoTradeConfigRef.current.enabled &&
        !autoTradeSyncDirtyRef.current;

      // On initial hydration, if this device has a pending unsynced edit/disarm or a strictly
      // newer local edit (and server isn't holding a Kill Switch against an armed local state), push it up.
      if (options?.isInitialHydration) {
        if (
          autoTradeSyncDirtyRef.current ||
          (localTs > 0 &&
            incomingTs > 0 &&
            localTs > incomingTs &&
            !remoteDisarmedWhileLocalArmed)
        ) {
          const pushTs = Math.max(localTs, incomingTs + 1);
          autoTradeUpdatedAtRef.current = pushTs;
          saveAutoTradeUpdatedAtMs(pushTs);
          void pushAutoTradeStateToCloud(autoTradeConfigRef.current, autoTradeLogsRef.current, pushTs);
          return;
        }
      } else if (localTs > 0 && incomingTs > 0 && incomingTs < localTs) {
        // Retry unsynced local changes (e.g., offline Kill Switch) instead of silently ignoring
        if (autoTradeSyncDirtyRef.current) {
          const pushTs = Math.max(localTs, incomingTs + 1);
          autoTradeUpdatedAtRef.current = pushTs;
          saveAutoTradeUpdatedAtMs(pushTs);
          void pushAutoTradeStateToCloud(autoTradeConfigRef.current, autoTradeLogsRef.current, pushTs);
          return;
        }
        // Respect a server-held Kill Switch even if local clock is skewed ahead
        if (!remoteDisarmedWhileLocalArmed) {
          return;
        }
      }

      if (parsedRemoteConfig) {
        autoTradeConfigRef.current = parsedRemoteConfig;
        saveAutoTradeConfig(parsedRemoteConfig);
        setAutoTradeConfig((prev) =>
          JSON.stringify(prev) === JSON.stringify(parsedRemoteConfig) ? prev : parsedRemoteConfig!
        );
      }

      try {
        const parsedLogsRaw = JSON.parse(snapshot.logsJson || '[]');
        if (Array.isArray(parsedLogsRaw)) {
          const incomingLogs = parsedLogsRaw.slice(0, 50) as AutoTradeExecutionLog[];
          const nextLogs =
            incomingLogs.length === 0 && incomingTs > localTs
              ? []
              : mergeAutoTradeLogs(autoTradeLogsRef.current, incomingLogs);
          autoTradeLogsRef.current = nextLogs;
          saveAutoTradeLogs(nextLogs);
          setAutoTradeLogs(nextLogs);
        }
      } catch {
        // Ignore malformed remote logs JSON
      }

      if (incomingTs > 0) {
        autoTradeUpdatedAtRef.current = incomingTs;
        saveAutoTradeUpdatedAtMs(incomingTs);
      }
      autoTradeSyncDirtyRef.current = false;
      setAutoTradeSyncStatus('synced');
    },
    [pushAutoTradeStateToCloud]
  );
  applyRemoteAutoTradeStateRef.current = applyRemoteAutoTradeState;

  const handleUpdateAutoTradeConfig = useCallback(
    (next: AutoTradeConfig) => {
      const prev = autoTradeConfigRef.current;
      const normalized = normalizeAutoTradeConfig(next);
      const nextTs = Math.max(Date.now(), autoTradeUpdatedAtRef.current + 1);
      autoTradeUpdatedAtRef.current = nextTs;
      saveAutoTradeUpdatedAtMs(nextTs);
      autoTradeConfigRef.current = normalized;
      setAutoTradeConfig(normalized);
      saveAutoTradeConfig(normalized);
      void pushAutoTradeStateToCloud(normalized, autoTradeLogsRef.current, nextTs);
      if (
        paperAccountUserIdRef.current &&
        (prev.bybitRoutingMode !== normalized.bybitRoutingMode ||
          prev.bybitPrimaryAccount !== normalized.bybitPrimaryAccount)
      ) {
        void updatePropGuardRouting(
          normalized.bybitRoutingMode,
          normalized.bybitPrimaryAccount
        ).catch(() => {});
      }
    },
    [pushAutoTradeStateToCloud]
  );
  const pushAutoTradeLog = useCallback(
    (entry: AutoTradeExecutionLog) => {
      const nextLogs = appendAutoTradeLog(autoTradeLogsRef.current, entry);
      const nextTs = Math.max(Date.now(), autoTradeUpdatedAtRef.current + 1);
      autoTradeUpdatedAtRef.current = nextTs;
      saveAutoTradeUpdatedAtMs(nextTs);
      autoTradeLogsRef.current = nextLogs;
      setAutoTradeLogs(nextLogs);
      saveAutoTradeLogs(nextLogs);
      void pushAutoTradeStateToCloud(autoTradeConfigRef.current, nextLogs, nextTs);
    },
    [pushAutoTradeStateToCloud]
  );
  const handleClearAutoTradeLogs = useCallback(() => {
    const nextTs = Math.max(Date.now(), autoTradeUpdatedAtRef.current + 1);
    autoTradeUpdatedAtRef.current = nextTs;
    saveAutoTradeUpdatedAtMs(nextTs);
    autoTradeLogsRef.current = [];
    setAutoTradeLogs([]);
    saveAutoTradeLogs([]);
    void pushAutoTradeStateToCloud(autoTradeConfigRef.current, [], nextTs);
  }, [pushAutoTradeStateToCloud]);
  const [tradeBrokerMode, setTradeBrokerMode] = useState<TradeBrokerMode>(() => {
    try {
      const saved = window.localStorage.getItem(TRADE_BROKER_MODE_STORAGE_KEY);
      if (saved === 'bybit' || saved === 'paper') return saved;
    } catch {
      // ignore
    }
    return 'paper';
  });
  const [bybitExecutionsBySlot, setBybitExecutionsBySlot] = useState<
    Record<BybitAccountSlot, TradeExecutionMarker[]>
  >(() => {
    const readExecs = (storageKey: string): TradeExecutionMarker[] => {
      try {
        const raw = window.localStorage.getItem(storageKey);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(
          (m): m is TradeExecutionMarker =>
            Boolean(m) &&
            m.broker === 'bybit' &&
            typeof m.symbol === 'string' &&
            (m.side === 'Buy' || m.side === 'Sell') &&
            typeof m.qty === 'number' &&
            m.qty > 0 &&
            typeof m.price === 'number' &&
            m.price > 0 &&
            typeof m.execTimeMs === 'number' &&
            m.execTimeMs > 0
        );
      } catch {
        return [];
      }
    };
    return {
      bybit_1: readExecs(BYBIT_EXECUTIONS_STORAGE_KEY),
      bybit_2: readExecs(BYBIT_EXECUTIONS_SLOT2_STORAGE_KEY),
    };
  });
  const bybitClearedAtMsRef = useRef<Record<BybitAccountSlot, number>>((() => {
    const readTs = (key: string) => {
      try {
        const raw = Number(window.localStorage.getItem(key));
        return Number.isFinite(raw) && raw > 0 ? raw : 0;
      } catch {
        return 0;
      }
    };
    return {
      bybit_1: readTs(BYBIT_EXECUTIONS_CLEARED_AT_KEY),
      bybit_2: readTs(BYBIT_EXECUTIONS_CLEARED_AT_SLOT2_KEY),
    };
  })());
  useEffect(() => {
    try {
      window.localStorage.setItem(TRADE_BROKER_MODE_STORAGE_KEY, tradeBrokerMode);
    } catch {
      // ignore
    }
  }, [tradeBrokerMode]);
  useEffect(() => {
    try {
      window.localStorage.setItem(BYBIT_ACTIVE_SLOT_STORAGE_KEY, activeBybitSlot);
    } catch {
      // ignore
    }
  }, [activeBybitSlot]);
  useEffect(() => {
    try {
      window.localStorage.setItem(
        BYBIT_ACCOUNT_NAMES_STORAGE_KEY,
        JSON.stringify(bybitAccountNames)
      );
    } catch {
      // ignore
    }
  }, [bybitAccountNames]);
  useEffect(() => {
    try {
      window.localStorage.setItem(
        BYBIT_EXECUTIONS_STORAGE_KEY,
        JSON.stringify(bybitExecutionsBySlot.bybit_1)
      );
      window.localStorage.setItem(
        BYBIT_EXECUTIONS_SLOT2_STORAGE_KEY,
        JSON.stringify(bybitExecutionsBySlot.bybit_2)
      );
    } catch {
      // ignore
    }
  }, [bybitExecutionsBySlot]);
  const handleSyncBybitExecutions = useCallback(
    (fills: BybitExecutionFill[], slotOverride?: BybitAccountSlot) => {
      const slot = normalizeBybitAccountSlot(slotOverride ?? activeBybitSlot);
      const cutoff = bybitClearedAtMsRef.current[slot] ?? 0;
      const mapped = mapBybitExecutionsToMarkers(fills).filter((m) => m.execTimeMs > cutoff);
      if (mapped.length === 0) return;
      setBybitExecutionsBySlot((prev) => ({
        ...prev,
        [slot]: mergeBybitExecutionMarkers(prev[slot], mapped),
      }));
    },
    [activeBybitSlot]
  );
  const handleRecordBybitExecution = useCallback(
    (marker: TradeExecutionMarker, slotOverride?: BybitAccountSlot) => {
      const slot = normalizeBybitAccountSlot(slotOverride ?? activeBybitSlot);
      setBybitExecutionsBySlot((prev) => ({
        ...prev,
        [slot]: mergeBybitExecutionMarkers(prev[slot], [marker]),
      }));
    },
    [activeBybitSlot]
  );
  const handleResetBybitExecutions = useCallback(
    (slotOverride?: BybitAccountSlot) => {
      const slot = normalizeBybitAccountSlot(slotOverride ?? activeBybitSlot);
      const now = Date.now();
      bybitClearedAtMsRef.current[slot] = now;
      setBybitExecutionsBySlot((prev) => ({ ...prev, [slot]: [] }));
      try {
        window.localStorage.setItem(
          slot === 'bybit_2' ? BYBIT_EXECUTIONS_CLEARED_AT_SLOT2_KEY : BYBIT_EXECUTIONS_CLEARED_AT_KEY,
          String(now)
        );
        window.localStorage.setItem(
          slot === 'bybit_2' ? BYBIT_EXECUTIONS_SLOT2_STORAGE_KEY : BYBIT_EXECUTIONS_STORAGE_KEY,
          '[]'
        );
      } catch {
        // ignore
      }
    },
    [activeBybitSlot]
  );
  const activeExecutionMarkers = useMemo<TradeExecutionMarker[]>(() => {
    if (tradeBrokerMode === 'bybit') return bybitExecutionsBySlot[activeBybitSlot];
    return derivePaperExecutionMarkers(paperAccount);
  }, [tradeBrokerMode, bybitExecutionsBySlot, activeBybitSlot, paperAccount]);
  const paperSyncClientIdRef = useRef<string>(
    `tab_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`
  );
  const paperCloudHydratedRef = useRef(false);
  const paperExplicitlyResetRef = useRef(false);
  const paperResetPendingCloudRef = useRef(false);
  const pendingFirebasePaperRef = useRef<{ uid: string; state: PaperAccountState } | null>(null);
  const lastSyncedPaperSigRef = useRef<string>('');
  const paperCloudPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const paperCloudPushFirstQueuedAtRef = useRef<number>(0);
  const pendingPaperPushRef = useRef<(() => void) | null>(null);
  const { firebaseUser, authReady, userDocReady, firebaseError, signOutFirebase } = useFirebase();
  const firebaseUserRef = useRef(firebaseUser);
  firebaseUserRef.current = firebaseUser;
  const userDocReadyRef = useRef(userDocReady);
  userDocReadyRef.current = userDocReady;
  const [firebaseUsername, setFirebaseUsername] = useState<string | null>(() =>
    loadCachedFirebaseUsername(firebaseUser?.uid)
  );
  const prevSnapshotUsernameRef = useRef<string | null>(firebaseUsername);
  const syncDisarmedAlertsToFirebaseRef = useRef((ids: readonly string[]) => {
    const fbUser = firebaseUserRef.current;
    if (!fbUser || !userDocReadyRef.current || ids.length === 0) return;
    for (const id of ids) {
      if (!id) continue;
      void toggleFirebaseAlert(fbUser.uid, id, false).catch(() => {});
    }
  });
  const syncOrphanedAlertsToBackendRef = useRef((candidates: readonly AlertRuleRecord[]) => {
    if (!backendAlertsHydratedRef.current || !getAccessToken() || candidates.length === 0) return;
    const nowMs = Date.now();
    for (const rule of candidates) {
      if (!rule.active) continue;
      if (!/^[a-zA-Z0-9_-]{4,80}$/.test(rule.id)) continue;
      if (backendAlertIdsRef.current.has(rule.id)) continue;
      if (disarmedOnceAlertIdsRef.current.has(rule.id)) continue;
      const lastAttemptAt = pendingBackendAlertSyncAtRef.current.get(rule.id) ?? 0;
      if (nowMs - lastAttemptAt < 60_000) continue;

      let channels: string[] = ['in_app', 'telegram', 'fcm'];
      try {
        const parsed = JSON.parse(rule.channelsJson);
        if (Array.isArray(parsed) && parsed.length > 0) {
          channels = parsed.map(String);
        }
      } catch {
        // default channels
      }

      pendingBackendAlertSyncAtRef.current.set(rule.id, nowMs);
      void createUserAlert({
        id: rule.id,
        symbol: rule.symbol,
        timeframe: rule.timeframe as BybitInterval,
        conditionType: rule.conditionType,
        thresholdValue: rule.thresholdValue,
        ...(typeof rule.thresholdUpper === 'number' && rule.thresholdUpper > 0
          ? { thresholdUpper: rule.thresholdUpper }
          : {}),
        ...(rule.trendline ? { trendline: rule.trendline } : {}),
        channels,
        frequency: rule.frequency,
        ...(rule.note ? { note: rule.note } : {}),
      })
        .then((res) => {
          backendAlertIdsRef.current.add(res.alert.id);
          pendingBackendAlertSyncAtRef.current.delete(rule.id);
          if (isDisarmedOnceAlert(res.alert)) {
            disarmedOnceAlertIdsRef.current.add(res.alert.id);
            syncDisarmedAlertsToFirebaseRef.current([res.alert.id]);
          }
          setAlerts((prev) =>
            prev.some((a) => a.id === res.alert.id)
              ? prev.map((a) => (a.id === res.alert.id ? res.alert : a))
              : [res.alert, ...prev]
          );
        })
        .catch(() => {
          // Leave cooldown in place so next catch-up cycle retries without spamming
        });
    }
  });
  const firebaseWorkspaceHydratedRef = useRef(false);
  const [firebaseWorkspaceHydrated, setFirebaseWorkspaceHydrated] = useState(false);
  const lastFirebaseWsSigRef = useRef<string>('');
  const lastAppliedFirebaseWsTsRef = useRef<number>(0);
  const suppressFirebaseWsPushUntilMsRef = useRef<number>(0);
  const suppressedRemoteFirebaseSigRef = useRef<string>('');
  const firebaseDrawingsHydratedRef = useRef(false);
  const backendDrawingsHydratedRef = useRef(false);
  const lastFirebaseDrawingsSigRef = useRef<string>('');
  const lastBackendDrawingsSigRef = useRef<string>('');
  const inFlightFirebaseDrawingsSigRef = useRef<string>('');
  const inFlightBackendDrawingsSigRef = useRef<string>('');
  const lastSyncedDrawingsMapRef = useRef<Record<string, SyncDrawingEntryLike>>({});
  const lastAppliedDrawingsTsRef = useRef<number>(loadVelaDrawingsUpdatedAtMs());
  const localDrawingsDirtyRef = useRef(loadDirtyVelaDrawingSymbols().length > 0);
  const scheduleDrawingsPushRef = useRef<((delayMs?: number) => void) | null>(null);
  const reconcileAutoTradeDrawingsFromLogsRef = useRef<(() => void) | null>(null);
  const applyRemoteDrawingsRef = useRef<
    ((input: {
      drawingsBySymbolJson: string;
      updatedAtMs?: number;
      sourceClientId?: string;
      transport: 'firebase' | 'backend';
      isInitialHydration: boolean;
    }) => void) | null
  >(null);
  const lastLocalWatchlistTsRef = useRef<number>(loadWatchlistsUpdatedAtMs());
  const buildFirebaseWorkspacePayloadRef = useRef<(() => FirebaseWorkspaceData) | null>(null);
  const applyRemoteWorkspaceUiRef = useRef<
    ((input: {
      uiStateJson?: string | null;
      layoutType?: MultiChartLayoutType;
      activeSymbol?: string;
      activeInterval?: BybitInterval;
      watchlistSymbols?: string[];
      redFlagSymbols?: string[];
      updatedAtMs?: number;
      sourceLabel?: string;
    }) => void) | null
  >(null);
  const backendUiHydratedRef = useRef(false);
  const [backendUiHydrated, setBackendUiHydrated] = useState(false);
  const lastBackendUiSigRef = useRef<string>('');
  const lastAppliedBackendUiTsRef = useRef<number>(0);
  const suppressBackendUiPushUntilMsRef = useRef<number>(0);
  const suppressedRemoteBackendSigRef = useRef<string>('');
  const [workspaceDeviceKind] = useState<WorkspaceDeviceKind>(() =>
    typeof window !== 'undefined' && (isNativeAndroid() || window.innerWidth < 1024)
      ? 'mobile'
      : 'desktop'
  );
  const remoteDesktopChartStateRef = useRef<ScopedChartViewportState | null>(null);
  const remoteMobileChartStateRef = useRef<ScopedChartViewportState | null>(null);
  const bridgedFirebaseUidRef = useRef<string | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileViewTab>('chart');
  const [indicatorsModalOpen, setIndicatorsModalOpen] = useState(false);
  const [indicatorsModalFocusKey, setIndicatorsModalFocusKey] = useState<string | null>(null);
  const handleOpenIndicators = useCallback((focusKey?: string) => {
    setIndicatorsModalFocusKey(focusKey ?? null);
    setIndicatorsModalOpen(true);
  }, []);
  const [symbolSearchOpen, setSymbolSearchOpen] = useState(false);
  const [symbolSearchInitialQuery, setSymbolSearchInitialQuery] = useState('');
  const [intervalQuickOpen, setIntervalQuickOpen] = useState(false);
  const [intervalQuickInitialValue, setIntervalQuickInitialValue] = useState('');
  const [mobileAllSettingsOpen, setMobileAllSettingsOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [profileSettingsOpen, setProfileSettingsOpen] = useState(false);
  const [drawingsSheetOpen, setDrawingsSheetOpen] = useState(false);
  const [showFloatingFavoritesDesktop, setShowFloatingFavoritesDesktop] = useState<boolean>(() => {
    try {
      const raw = window.localStorage.getItem(SHOW_FLOATING_FAVS_DESKTOP_KEY);
      if (raw === '0' || raw === 'false') return false;
      if (raw === '1' || raw === 'true') return true;
    } catch {
      // ignore
    }
    return true;
  });
  const [showFloatingFavoritesMobile, setShowFloatingFavoritesMobile] = useState<boolean>(() => {
    try {
      const raw = window.localStorage.getItem(SHOW_FLOATING_FAVS_MOBILE_KEY);
      if (raw === '0' || raw === 'false') return false;
      if (raw === '1' || raw === 'true') return true;
    } catch {
      // ignore
    }
    return false;
  });
  const showFloatingFavorites = isDesktopViewport
    ? showFloatingFavoritesDesktop
    : showFloatingFavoritesMobile;
  const [favoriteTimeframes, setFavoriteTimeframes] = useState<BybitInterval[]>(() => {
    try {
      const raw = window.localStorage.getItem(FAVORITE_TIMEFRAMES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as BybitInterval[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return [...DEFAULT_FAVORITE_TIMEFRAMES];
  });
  const [chartFullscreen, setChartFullscreen] = useState<boolean>(() =>
    isMobileLandscapeViewport()
  );
  const [snapshotModalOpen, setSnapshotModalOpen] = useState(false);
  const [snapshotDataUrl, setSnapshotDataUrl] = useState<string | null>(null);
  const [pnlSnapshotPayload, setPnlSnapshotPayload] = useState<PnlSnapshotPayload | null>(null);
  const [tradeModalOpen, setTradeModalOpen] = useState(false);
  const [aiBotEnabled, setAiBotEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(AI_BOT_ENABLED_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [aiBotOpen, setAiBotOpen] = useState(false);
  const handleToggleAiBotEnabled = useCallback((enabled: boolean) => {
    setAiBotEnabled(enabled);
    if (!enabled) {
      setAiBotOpen(false);
    }
    try {
      window.localStorage.setItem(AI_BOT_ENABLED_STORAGE_KEY, String(enabled));
    } catch {
      // ignore storage quota
    }
  }, []);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsFocusSection, setSettingsFocusSection] = useState<'updates' | null>(null);
  const [showApkUpdater, setShowApkUpdater] = useState<boolean>(() => detectMobileOrTabletMode());
  const [appUpdateResult, setAppUpdateResult] = useState<AppUpdateCheckResult | null>(null);
  const [appUpdateBannerDismissedVersion, setAppUpdateBannerDismissedVersion] = useState<string>(
    () => loadAppUpdaterSettings().dismissedVersion || ''
  );

  useEffect(() => {
    setShowApkUpdater(detectMobileOrTabletMode());
  }, [isDesktopViewport]);

  useEffect(() => {
    if (!showApkUpdater) return;
    const prefs = loadAppUpdaterSettings();
    if (!prefs.autoCheckEnabled || !prefs.githubRepo) return;
    const elapsed = Date.now() - prefs.lastCheckedAtMs;
    if (prefs.lastCheckedAtMs > 0 && elapsed < AUTO_UPDATE_CHECK_INTERVAL_MS) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void checkForAppUpdate(prefs.githubRepo, controller.signal)
        .then((res) => {
          const latestPrefs = loadAppUpdaterSettings();
          saveAppUpdaterSettings({
            ...latestPrefs,
            lastCheckedAtMs: res.checkedAtMs,
          });
          setAppUpdateResult(res);
        })
        .catch(() => {
          // Silent background check failure (offline or rate-limited)
        });
    }, 4000);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [showApkUpdater]);

  const [chartSettingsModalOpen, setChartSettingsModalOpen] = useState(false);
  const [goToDateModalOpen, setGoToDateModalOpen] = useState(false);
  const [timeframePickerOpen, setTimeframePickerOpen] = useState(false);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false);
  const [shortcutConfig, setShortcutConfig] = useState<DesktopShortcutsConfig>(() =>
    loadDesktopShortcutsConfig()
  );
  const handleUpdateShortcutConfig = useCallback((next: DesktopShortcutsConfig) => {
    setShortcutConfig(next);
    saveDesktopShortcutsConfig(next);
  }, []);
  const [goToDateRequest, setGoToDateRequest] = useState<GoToDateRequest | null>(null);
  const [backtestModalOpen, setBacktestModalOpen] = useState(false);
  const [backtestOverlay, setBacktestOverlay] = useState<BacktestChartOverlayState | null>(null);
  const [selectedBacktestTradeId, setSelectedBacktestTradeId] = useState<string | null>(null);
  const [backtestStrategySeed, setBacktestStrategySeed] = useState<BacktestStrategySeed | null>(
    null
  );
  const handleDismissBacktestOverlay = useCallback(() => {
    setBacktestOverlay(null);
    setSelectedBacktestTradeId(null);
  }, []);
  const handleJumpToCandleTime = useCallback((targetTimeSec: number) => {
    setGoToDateRequest({ mode: 'date', targetTimeSec, nonce: Date.now() });
    setBacktestModalOpen(false);
  }, []);
  const [tradeDraft, setTradeDraft] = useState<TradeSetupDraft | null>(null);
  const [tradePreview, setTradePreview] = useState<TradeChartPreview | null>(null);
  const [tradeLevelPatch, setTradeLevelPatch] = useState<TradeLevelDragPatch | null>(null);
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(true);
  const [lastAutoSaveAt, setLastAutoSaveAt] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const userRef = useRef<UserProfile | null>(user);
  userRef.current = user;
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);

  useEffect(() => {
    if (user) return;
    try {
      window.localStorage.setItem(LOCAL_ALERTS_STORAGE_KEY, JSON.stringify(alerts));
    } catch {
      // ignore storage quota
    }
  }, [alerts, user]);

  const [wsClient] = useState(() => new PerpWsClient());
  const wsRef = useRef<PerpWsClient | null>(wsClient);
  wsRef.current = wsClient;
  const paperCandleReconciledSymbolsRef = useRef<Set<string>>(new Set());
  const shouldDeferPaperEvalToServer = useCallback((): boolean => {
    const activeUser = userRef.current;
    if (!activeUser || paperAccountUserIdRef.current !== activeUser.id) return false;
    if (!paperCloudHydratedRef.current) return true;
    const health = wsRef.current?.getHealth();
    return Boolean(health?.connected && health.transport !== 'direct-bybit');
  }, []);
  const canEvaluatePaperLivePriceForSymbol = useCallback(
    (account: PaperAccountState, symbol: string, nowMs: number): boolean => {
      if (paperCandleReconciledSymbolsRef.current.has(symbol)) return true;
      const STALE_UNRECONCILED_MS = 120_000;
      const hasOlderPosition = account.positions.some(
        (p) => p.symbol === symbol && p.openedAt > 0 && nowMs - p.openedAt > STALE_UNRECONCILED_MS
      );
      if (hasOlderPosition) return false;
      const hasOlderOrder = account.orders.some(
        (o) => o.symbol === symbol && o.createdAt > 0 && nowMs - o.createdAt > STALE_UNRECONCILED_MS
      );
      return !hasOlderOrder;
    },
    []
  );
  const [streamHealth, setStreamHealth] = useState<WsStreamHealth>(() => wsClient.getHealth());
  const snapshotCaptureRef = useRef<(() => string | null) | null>(null);
  const pendingTickersRef = useRef<Record<string, Partial<BybitTicker>>>({});
  const tickerFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleToggleSync = useCallback((key: keyof LayoutSyncConfig) => {
    setSyncConfig((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  useEffect(() => {
    if (!syncConfig.crosshair) {
      crosshairSyncBus.clear();
    }
  }, [syncConfig.crosshair, crosshairSyncBus]);

  const activePane = useMemo(
    () => panes.find((p) => p.id === activePaneId) ?? panes[0],
    [panes, activePaneId]
  );
  const activeSymbol = activePane.symbol;
  const activeInterval = activePane.interval;
  const activeSymbolRef = useRef(activeSymbol);
  activeSymbolRef.current = activeSymbol;
  const activeKlines = useMemo(
    () =>
      activeKlinesState.symbol === activeSymbol && activeKlinesState.interval === activeInterval
        ? activeKlinesState.items
        : EMPTY_ACTIVE_KLINES,
    [activeKlinesState, activeSymbol, activeInterval]
  );

  const visiblePanes = useMemo(
    () => panes.slice(0, getVisiblePaneCount(layoutType)),
    [panes, layoutType]
  );

  const instrumentsBySymbol = useMemo(() => {
    const map = new Map<string, BybitPerpInstrument>();
    for (const inst of instruments) map.set(inst.symbol, inst);
    return map;
  }, [instruments]);

  const activeInstrument = instrumentsBySymbol.get(activeSymbol);
  const activePriceScale =
    activeInstrument?.priceScale ?? (isCryptocapUsdtD(activeSymbol) ? 3 : 2);


  const activeIndicatorCount = useMemo(() => {
    let count = 0;
    const keys: Array<Exclude<keyof IndicatorSettings, 'smc'>> = [
      'ema20',
      'ema50',
      'ema200',
      'sma50',
      'vwap',
      'bb',
      'volume',
      'volumeProfile',
      'tickLevel',
      'rsi',
      'macd',
      'atr',
    ];
    for (const k of keys) if (indicators[k]) count += 1;
    if (indicators.smc.enabled) count += 1;
    if (indicators.periodLevels?.enabled) count += 1;
    if (indicators.volumeBubbles?.enabled) count += 1;
    count += customScripts.filter((s) => s.enabled).length;
    return count;
  }, [indicators, customScripts]);

  const updateMutedAlertFilters = useCallback(
    (updater: (prev: MutedAlertFilters) => MutedAlertFilters) => {
      const next = updater(mutedAlertFiltersRef.current);
      mutedAlertFiltersRef.current = next;
      saveMutedAlertFilters(next);
      setMutedAlertFilters(next);
      setToasts((cur) => {
        const filtered: AlertLogRecord[] = [];
        for (const t of cur) {
          if (isAlertLogMuted(t, next)) {
            const existingTimer = toastDismissTimersRef.current.get(t.id);
            if (existingTimer) {
              clearTimeout(existingTimer);
              toastDismissTimersRef.current.delete(t.id);
            }
            toastDismissMetaRef.current.delete(t.id);
          } else {
            filtered.push(t);
          }
        }
        return filtered.length === cur.length ? cur : filtered;
      });
    },
    []
  );

  const handleMuteAlertRule = useCallback(
    (ruleIds: string[], label?: string) => {
      updateMutedAlertFilters((prev) => {
        let next = prev;
        for (const id of ruleIds) {
          next = muteAlertRule(next, id, label);
        }
        return next;
      });
      setExpandedToastFilterId(null);
    },
    [updateMutedAlertFilters]
  );

  const handleMuteAlertEvent = useCallback(
    (eventId: string) => {
      updateMutedAlertFilters((prev) => muteAlertEvent(prev, eventId));
      setExpandedToastFilterId(null);
    },
    [updateMutedAlertFilters]
  );

  const handleUnmuteAlertRule = useCallback(
    (ruleId: string) => {
      updateMutedAlertFilters((prev) => unmuteAlertRule(prev, ruleId));
    },
    [updateMutedAlertFilters]
  );

  const handleUnmuteAlertEvent = useCallback(
    (eventId: string) => {
      updateMutedAlertFilters((prev) => unmuteAlertEvent(prev, eventId));
    },
    [updateMutedAlertFilters]
  );

  const handleClearMutedAlertFilters = useCallback(() => {
    updateMutedAlertFilters(() => ({ ...EMPTY_MUTED_ALERT_FILTERS }));
  }, [updateMutedAlertFilters]);

  const scheduleToastAutoDismiss = useCallback(
    (logId: string, delayMs = ALERT_TOAST_DISMISS_MS) => {
      const prevTimer = toastDismissTimersRef.current.get(logId);
      if (prevTimer) {
        clearTimeout(prevTimer);
        toastDismissTimersRef.current.delete(logId);
      }
      if (expandedToastFilterIdRef.current === logId) {
        toastDismissMetaRef.current.set(logId, {
          startedAt: Date.now(),
          remainingMs: delayMs,
          paused: true,
        });
        return;
      }
      toastDismissMetaRef.current.set(logId, {
        startedAt: Date.now(),
        remainingMs: delayMs,
        paused: false,
      });
      const timer = setTimeout(() => {
        toastDismissTimersRef.current.delete(logId);
        if (expandedToastFilterIdRef.current === logId) {
          toastDismissMetaRef.current.set(logId, {
            startedAt: Date.now(),
            remainingMs: 4000,
            paused: true,
          });
          return;
        }
        toastDismissMetaRef.current.delete(logId);
        setToasts((prev) => prev.filter((t) => t.id !== logId));
      }, delayMs);
      toastDismissTimersRef.current.set(logId, timer);
    },
    []
  );

  const pauseToastAutoDismiss = useCallback((logId: string) => {
    const meta = toastDismissMetaRef.current.get(logId);
    if (!meta || meta.paused) return;
    const prevTimer = toastDismissTimersRef.current.get(logId);
    if (prevTimer) {
      clearTimeout(prevTimer);
      toastDismissTimersRef.current.delete(logId);
    }
    const elapsed = Math.max(0, Date.now() - meta.startedAt);
    toastDismissMetaRef.current.set(logId, {
      startedAt: Date.now(),
      remainingMs: Math.max(400, meta.remainingMs - elapsed),
      paused: true,
    });
  }, []);

  const resumeToastAutoDismiss = useCallback(
    (logId: string) => {
      const meta = toastDismissMetaRef.current.get(logId);
      if (!meta || !meta.paused) return;
      if (expandedToastFilterIdRef.current === logId) return;
      scheduleToastAutoDismiss(logId, meta.remainingMs);
    },
    [scheduleToastAutoDismiss]
  );

  const handleToggleToastFilter = useCallback(
    (logId: string) => {
      const prevExpanded = expandedToastFilterIdRef.current;
      const nextExpanded = prevExpanded === logId ? null : logId;
      expandedToastFilterIdRef.current = nextExpanded;
      setExpandedToastFilterId(nextExpanded);
      if (prevExpanded && prevExpanded !== nextExpanded) {
        resumeToastAutoDismiss(prevExpanded);
      }
      if (nextExpanded) {
        pauseToastAutoDismiss(nextExpanded);
      } else {
        resumeToastAutoDismiss(logId);
      }
    },
    [pauseToastAutoDismiss, resumeToastAutoDismiss]
  );

  const handleDismissToast = useCallback((logId: string) => {
    const prevTimer = toastDismissTimersRef.current.get(logId);
    if (prevTimer) {
      clearTimeout(prevTimer);
      toastDismissTimersRef.current.delete(logId);
    }
    toastDismissMetaRef.current.delete(logId);
    setExpandedToastFilterId((cur) => (cur === logId ? null : cur));
    setToasts((prev) => prev.filter((item) => item.id !== logId));
  }, []);

  const handleClearAllToasts = useCallback(() => {
    toastDismissTimersRef.current.forEach((timer) => clearTimeout(timer));
    toastDismissTimersRef.current.clear();
    toastDismissMetaRef.current.clear();
    setExpandedToastFilterId(null);
    setToasts([]);
  }, []);

  useEffect(() => {
    const timers = toastDismissTimersRef.current;
    const metas = toastDismissMetaRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
      metas.clear();
    };
  }, []);

  const updateLastSeenAlertWatermark = useCallback((iso?: string | null) => {
    const parsed = iso ? Date.parse(iso) : NaN;
    const candidateMs = Number.isFinite(parsed) && parsed > 0 ? parsed : Date.now();
    if (candidateMs > lastSeenAlertMsRef.current) {
      lastSeenAlertMsRef.current = candidateMs;
      try {
        window.localStorage.setItem(
          LAST_SEEN_ALERT_ISO_STORAGE_KEY,
          new Date(candidateMs).toISOString()
        );
      } catch {
        // ignore storage errors
      }
    }
  }, []);

  const pushAlertToast = useCallback(
    (log: AlertLogRecord) => {
      updateLastSeenAlertWatermark(log.triggeredAt);
      const orderFillTag =
        log.alertId === 'order_filled' && Array.isArray(log.ruleIds) && log.ruleIds[0]
          ? log.ruleIds[0]
          : undefined;
      const matchesExistingFillTag = (existing: AlertLogRecord) =>
        Boolean(
          orderFillTag &&
            existing.alertId === 'order_filled' &&
            Array.isArray(existing.ruleIds) &&
            existing.ruleIds.includes(orderFillTag)
        );
      setAlertLogs((prev) => {
        if (prev.some((existing) => existing.id === log.id || matchesExistingFillTag(existing))) {
          return prev;
        }
        return [log, ...prev].slice(0, 100);
      });
      if (isAlertLogMuted(log, mutedAlertFiltersRef.current)) {
        return;
      }
      setToasts((prev) => {
        if (prev.some((t) => t.id === log.id || matchesExistingFillTag(t))) return prev;
        return [log, ...prev].slice(0, 4);
      });
      scheduleToastAutoDismiss(log.id, ALERT_TOAST_DISMISS_MS);

      const pushChannelEnabled =
        log.pushRequested !== undefined
          ? log.pushRequested
          : (Array.isArray(log.deliveredChannels) &&
              (log.deliveredChannels.includes('fcm') ||
                log.deliveredChannels.includes('web_push'))) ||
            log.alertId === 'order_filled';
      const alreadyPushedViaWebPush =
        Array.isArray(log.deliveredChannels) && log.deliveredChannels.includes('web_push');

      if (!isNativeAndroid() && pushChannelEnabled && !alreadyPushedViaWebPush) {
        const view = formatAlertToastDisplay(log);
        const summary =
          view.detailLine ||
          (view.pairs.length > 0
            ? `${view.pairs.slice(0, 4).join(', ')}${view.pairs.length > 4 ? ` +${view.pairs.length - 4}` : ''}`
            : log.message);
        const bodyParts = [summary, view.note ? `Note: ${view.note}` : null].filter(Boolean);
        void dispatchDeviceAlertNotification({
          id: log.id,
          tag: orderFillTag,
          symbol: log.symbol,
          title: view.headerTitle,
          body: bodyParts.join(' · '),
          triggeredAt: log.triggeredAt,
          allowForegroundWebNotification: view.isTest,
        });
      }
    },
    [scheduleToastAutoDismiss, updateLastSeenAlertWatermark]
  );

  // 0. Initialize Android native shell (OLED StatusBar + viewport / mobile-landscape fullscreen listener)
  useEffect(() => {
    void initNativeAndroidShell();
    const updateOrientation = () => {
      const nextDesktop = window.innerWidth >= 1024;
      setIsDesktopViewport((prev) => (prev === nextDesktop ? prev : nextDesktop));

      const nextMobileLandscape = isMobileLandscapeViewport();
      if (nextMobileLandscape !== wasMobileLandscapeRef.current) {
        wasMobileLandscapeRef.current = nextMobileLandscape;
        setChartFullscreen(nextMobileLandscape);
      }
    };
    updateOrientation();
    window.addEventListener('resize', updateOrientation);
    window.addEventListener('orientationchange', updateOrientation);
    const screenOrientation = window.screen?.orientation;
    screenOrientation?.addEventListener?.('change', updateOrientation);
    return () => {
      window.removeEventListener('resize', updateOrientation);
      window.removeEventListener('orientationchange', updateOrientation);
      screenOrientation?.removeEventListener?.('change', updateOrientation);
    };
  }, [isMobileLandscapeViewport]);

  // 0b. Persist local preferences (watchlists, indicator presets, session settings)
  useEffect(() => {
    try {
      window.localStorage.setItem(
        WATCHLISTS_STORAGE_KEY,
        JSON.stringify({ collections: watchlists, activeId: activeWatchlistId })
      );
    } catch {
      // ignore quota errors
    }
  }, [watchlists, activeWatchlistId]);

  useEffect(() => {
    try {
      window.localStorage.setItem(INDICATOR_PRESETS_STORAGE_KEY, JSON.stringify(indicatorPresets));
    } catch {
      // ignore quota errors
    }
  }, [indicatorPresets]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SESSION_SETTINGS_STORAGE_KEY, JSON.stringify(sessionSettings));
    } catch {
      // ignore quota errors
    }
  }, [sessionSettings]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CHART_SETTINGS_STORAGE_KEY, JSON.stringify(chartSettings));
    } catch {
      // ignore quota errors
    }
  }, [chartSettings]);


  // Keep candleStyle & sessionSettings synced with ChartSettings
  const handleUpdateChartSettings = useCallback((next: ChartSettings) => {
    setChartSettings(next);
    setCandleStyle({
      upColor: next.symbol.bodyUpColor,
      downColor: next.symbol.bodyDownColor,
    });
    setSessionSettings({
      showClock: next.events.showSessionClock,
      showSessionBoxes: next.events.showSessionBoxes,
    });
  }, []);

  // Clear chart trade preview overlay when Trade Panel is closed on both Desktop & Mobile
  const isTradePanelVisible =
    tradeModalOpen ||
    (!isDesktopViewport && mobileTab === 'trade') ||
    (isDesktopViewport && rightSidebarOpen && rightTab === 'trade' && !chartFullscreen);
  useEffect(() => {
    if (!isTradePanelVisible) {
      setTradePreview((prev) => (prev === null ? prev : null));
    }
  }, [isTradePanelVisible]);

  // 0c. Hydrate non-sensitive local workspace auto-save on initial mount
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(AUTOSAVE_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<WorkspaceBackupPayload> & { savedAt?: string };
      const hasSavedWatchlists = Boolean(window.localStorage.getItem(WATCHLISTS_STORAGE_KEY));
      if (!hasSavedWatchlists) {
        if (Array.isArray(parsed.watchlists) && parsed.watchlists.length > 0) {
          setWatchlists(upgradeDefaultWatchlistCollectionsIfNeeded(parsed.watchlists).collections);
          if (parsed.activeWatchlistId) setActiveWatchlistId(parsed.activeWatchlistId);
        } else if (Array.isArray(parsed.watchlist) && parsed.watchlist.length > 0) {
          const nextSymbols = upgradeDefaultWatchlistSymbolsIfNeeded(parsed.watchlist).symbols;
          setWatchlists((prev) =>
            upgradeDefaultWatchlistCollectionsIfNeeded(
              prev.map((w) => (w.id === 'list-1' ? { ...w, symbols: nextSymbols } : w))
            ).collections
          );
        }
      }
      const hasSavedDesktopTabs = Boolean(window.localStorage.getItem(DESKTOP_TABS_STORAGE_KEY));
      if (!hasSavedDesktopTabs) {
        if (parsed.layoutType) setLayoutType(parsed.layoutType);
        if (Array.isArray(parsed.panes) && parsed.panes.length === 4) setPanes(parsed.panes);
      }
      if (parsed.syncConfig) setSyncConfig(parsed.syncConfig);
      if (parsed.indicators) {
        setIndicators({
          ...INITIAL_INDICATORS,
          ...parsed.indicators,
          rsiConfig: normalizeRsiConfig(parsed.indicators.rsiConfig),
          styles: normalizeIndicatorStyles(parsed.indicators.styles),
          smc: normalizeSmcConfig(parsed.indicators.smc),
          periodLevels: normalizePeriodLevelsConfig(parsed.indicators.periodLevels, parsed.indicators.smc),
          volumeBubbles: normalizeVolumeBubblesConfig(parsed.indicators.volumeBubbles),
        });
      }
      if (Array.isArray(parsed.hiddenIndicatorKeys)) {
        handleChangeHiddenIndicatorKeys(parsed.hiddenIndicatorKeys);
      }
      const mergedSavedChartSettings = parsed.chartSettings
        ? mergeChartSettings(parsed.chartSettings)
        : null;
      if (parsed.candleStyle) {
        setCandleStyle(
          upgradeLegacyCandleStyle(parsed.candleStyle, parsed.chartSettings?.colorDefaultsVersion)
        );
      } else if (mergedSavedChartSettings) {
        setCandleStyle({
          upColor: mergedSavedChartSettings.symbol.bodyUpColor,
          downColor: mergedSavedChartSettings.symbol.bodyDownColor,
        });
      }
      if (Array.isArray(parsed.indicatorPresets) && parsed.indicatorPresets.length > 0) {
        setIndicatorPresets(parsed.indicatorPresets);
      }
      if (parsed.sessionSettings) {
        setSessionSettings({
          showClock: Boolean(parsed.sessionSettings.showClock),
          showSessionBoxes: Boolean(parsed.sessionSettings.showSessionBoxes),
        });
      }
      if (mergedSavedChartSettings) {
        setChartSettings(mergedSavedChartSettings);
      }
      if (parsed.savedAt) setLastAutoSaveAt(parsed.savedAt);
    } catch {
      // Ignore malformed local auto-save
    }
  }, []);

  // 0d. Restore signed-in session across Android APK restarts & web page reloads
  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const retryDelays = [2500, 6000];

    const attemptRestore = async (attempt: number) => {
      try {
        const restored = await restoreAuthSession();
        if (cancelled) return;
        if (restored) {
          await handleAuthenticatedRef.current(restored, { isRestore: true });
        }
      } catch {
        // Keep stored native token untouched on offline/Render cold-start errors and retry
        if (cancelled || attempt >= retryDelays.length) return;
        retryTimer = setTimeout(() => {
          if (!cancelled) void attemptRestore(attempt + 1);
        }, retryDelays[attempt]);
      }
    };

    void attemptRestore(0);
    return () => {
      cancelled = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
    };
  }, []);

  // 1. Fetch Bybit V5 Linear Perpetual catalog (hydrates & persists public offline cache with retry)
  const refreshInstruments = useCallback(() => {
    if (instrumentsFetchInFlightRef.current) return;
    instrumentsFetchInFlightRef.current = true;
    setInstrumentsLoading(true);
    fetchInstruments()
      .then((res) => {
        const list = Array.isArray(res?.instruments) ? res.instruments : [];
        if (list.length > 0) {
          setInstruments(list);
          writeCachedInstruments(list);
        }
      })
      .catch(() => {})
      .finally(() => {
        instrumentsFetchInFlightRef.current = false;
        setInstrumentsLoading(false);
      });
  }, []);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const loadWithRetry = (attempt: number) => {
      if (cancelled) return;
      instrumentsFetchInFlightRef.current = true;
      setInstrumentsLoading(true);
      fetchInstruments()
        .then((res) => {
          if (cancelled) return;
          const list = Array.isArray(res?.instruments) ? res.instruments : [];
          if (list.length > 0) {
            setInstruments(list);
            writeCachedInstruments(list);
            return;
          }
          if (attempt < 2) {
            retryTimer = setTimeout(() => loadWithRetry(attempt + 1), 2500 * (attempt + 1));
          }
        })
        .catch(() => {
          if (!cancelled && attempt < 2) {
            retryTimer = setTimeout(() => loadWithRetry(attempt + 1), 2500 * (attempt + 1));
          }
        })
        .finally(() => {
          instrumentsFetchInFlightRef.current = false;
          if (!cancelled) {
            setInstrumentsLoading(false);
          }
        });
    };

    loadWithRetry(0);
    return () => {
      cancelled = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
    };
  }, []);

  // 2. Hydrate REST tickers for watchlist + open chart panes + all open Paper/Bybit position & order symbols
  const trackedTradeSymbolsKey = useMemo(() => {
    const syms = new Set<string>();
    for (const pos of paperAccount.positions) {
      if (pos.symbol) syms.add(pos.symbol);
    }
    for (const ord of paperAccount.orders) {
      if (ord.symbol) syms.add(ord.symbol);
    }
    for (const slot of BYBIT_ACCOUNT_SLOTS) {
      const dash = bybitDashboards[slot];
      if (!dash) continue;
      for (const pos of dash.positions) {
        if (pos.symbol && pos.side !== 'None' && pos.size > 0) syms.add(pos.symbol);
      }
      for (const ord of dash.openOrders) {
        if (ord.symbol) syms.add(ord.symbol);
      }
    }
    return Array.from(syms).sort().join(',');
  }, [paperAccount.positions, paperAccount.orders, bybitDashboards]);

  const monitoredSymbols = useMemo(() => {
    const tabSymbols: string[] = [];
    const tabsToMonitor = isDesktopViewport ? desktopTabs : [activeDesktopTab];
    for (const tab of tabsToMonitor) {
      const count = getVisiblePaneCount(tab.layoutType);
      for (const p of tab.panes.slice(0, count)) {
        tabSymbols.push(p.symbol);
      }
    }
    const tradeSymbols = trackedTradeSymbolsKey ? trackedTradeSymbolsKey.split(',') : [];
    return Array.from(new Set([...watchlist, ...tabSymbols, ...tradeSymbols]));
  }, [watchlist, isDesktopViewport, desktopTabs, activeDesktopTab, trackedTradeSymbolsKey]);

  const liveSessionPricesRef = useRef<Record<string, LivePaperPriceSample>>({});
  const [liveSessionPricesVersion, setLiveSessionPricesVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchTickers(monitoredSymbols)
      .then((res) => {
        if (cancelled) return;
        const incoming = Array.isArray(res?.tickers) ? res.tickers : [];
        if (incoming.length === 0) return;
        const fetchedAtMs = Date.now();
        const curPaper = paperAccountRef.current;
        let touchedTrackedPaper = false;
        for (const t of incoming) {
          if (
            t?.symbol &&
            typeof t.lastPrice === 'number' &&
            Number.isFinite(t.lastPrice) &&
            t.lastPrice > 0
          ) {
            liveSessionPricesRef.current[t.symbol] = {
              price: t.lastPrice,
              receivedAtMs: fetchedAtMs,
            };
            if (
              !touchedTrackedPaper &&
              (curPaper.orders.some((o) => o.symbol === t.symbol) ||
                curPaper.positions.some((p) => p.symbol === t.symbol))
            ) {
              touchedTrackedPaper = true;
            }
          }
        }
        if (touchedTrackedPaper) {
          setLiveSessionPricesVersion((v) => v + 1);
        }
        setTickers((prev) => {
          const next = { ...prev };
          for (const t of incoming) {
            if (t?.symbol) next[t.symbol] = t;
          }
          writeCachedTickers(next);
          return next;
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [monitoredSymbols]);

  const [utcDayStartMs, setUtcDayStartMs] = useState<number>(() => getUtcDayStartMs());

  // Automatically roll over UTC Day-candle baseline right after 00:00:00 UTC
  useEffect(() => {
    const nextMidnightMs = utcDayStartMs + UTC_DAY_MS + 1_500;
    const delayMs = Math.max(1_000, nextMidnightMs - Date.now());
    const timer = setTimeout(() => {
      setUtcDayStartMs(getUtcDayStartMs());
    }, Math.min(delayMs, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [utcDayStartMs]);

  // Progressively hydrate UTC Day-candle prevDayClose baselines (active chart + watchlist first)
  useEffect(() => {
    const targets = Array.from(new Set([activeSymbol, ...monitoredSymbols].filter(Boolean)));
    if (targets.length === 0) return;

    const controller = new AbortController();
    fetchMissingPrevDayCloses(
      targets,
      (updates) => {
        if (controller.signal.aborted) return;
        setTickers((prev) => {
          let changed = false;
          let next: Record<string, BybitTicker> | null = null;
          for (const [sym, prevDayClose] of Object.entries(updates)) {
            const existing = prev[sym];
            if (!existing || existing.prevDayClose === prevDayClose) continue;
            if (!next) next = { ...prev };
            next[sym] = { ...existing, prevDayClose };
            changed = true;
          }
          if (!changed || !next) return prev;
          writeCachedTickers(next);
          return next;
        });
      },
      controller.signal
    ).catch(() => {});

    return () => {
      controller.abort();
    };
  }, [activeSymbol, monitoredSymbols, utcDayStartMs]);

  // 3. Mount multiplexed Bybit V5 WebSocket client (+ real-time alert_triggered & stream health listener)
  useEffect(() => {
    wsRef.current = wsClient;

    const unsubConn = wsClient.onConnectionChange((isConn) => {
      if (!isConn) setStreamConnected((prev) => (prev ? false : prev));
    });

    const unsubHealth = wsClient.onHealthChange((health) => {
      setStreamHealth((prev) =>
        prev.state === health.state &&
        prev.transport === health.transport &&
        prev.connected === health.connected &&
        prev.stalled === health.stalled &&
        prev.reconnectAttempt === health.reconnectAttempt &&
        prev.nextRetryDelayMs === health.nextRetryDelayMs &&
        prev.latencyMs === health.latencyMs
          ? prev
          : health
      );
      setStreamConnected((prev) => (prev === health.connected ? prev : health.connected));
    });

    const unsubAuthErr = wsClient.onAuthError(() => {
      void triggerSessionRefresh();
    });

    const unsubMsg = wsClient.onMessage((msg) => {
      if (msg.type === 'status') {
        setStreamConnected((prev) => (prev === msg.connected ? prev : msg.connected));
        return;
      }

      if (msg.type === 'alert_triggered') {
        pushAlertToast(msg.log);
        handleAutoTradeAlertRef.current?.(msg.log);
        const disarmedIds = new Set<string>();
        if (msg.log.disarmed && !msg.log.message.startsWith('[TEST]')) {
          disarmedIds.add(msg.log.alertId);
        }
        const currentRules = alertsRef.current;
        const appliedPreview = applyAlertTriggeredToRules(currentRules, msg.log);
        for (const id of appliedPreview.disarmedAlertIds) {
          disarmedIds.add(id);
        }
        setAlerts((prev) => {
          const applied = applyAlertTriggeredToRules(prev, msg.log);
          for (const id of applied.disarmedAlertIds) {
            disarmedOnceAlertIdsRef.current.add(id);
          }
          return applied.changed ? applied.next : prev;
        });
        if (disarmedIds.size > 0) {
          const idList = Array.from(disarmedIds);
          for (const id of idList) {
            disarmedOnceAlertIdsRef.current.add(id);
          }
          syncDisarmedAlertsToFirebaseRef.current(idList);
        }
        return;
      }

      if (msg.type === 'paper_account_updated') {
        const ownerUserId = paperAccountUserIdRef.current;
        if (!ownerUserId) return;
        if (msg.sourceClientId && msg.sourceClientId === paperSyncClientIdRef.current) {
          return;
        }
        const isAuthoritativeServerExec = msg.sourceClientId === 'paper-trading-worker';
        const curLocal = paperAccountRef.current;
        const localTs = curLocal.updatedAt ?? 0;
        const rawIncomingTs = msg.updatedAt ?? msg.state?.updatedAt ?? Date.now();
        const incoming = sanitizePaperAccountState({
          ...msg.state,
          updatedAt: isAuthoritativeServerExec
            ? Math.max(rawIncomingTs, localTs + 1)
            : rawIncomingTs,
        });
        const incomingTs = incoming.updatedAt ?? 0;
        const localResetAt = curLocal.resetAt ?? 0;
        const incomingResetAt = incoming.resetAt ?? 0;
        let nextState: PaperAccountState;
        if (incomingResetAt > localResetAt) {
          // Newer reset epoch from another device or server — discard stale pre-reset state completely
          paperResetPendingCloudRef.current = false;
          nextState = incoming;
        } else if (localResetAt > incomingResetAt) {
          // Local reset is newer than this stale broadcast — ignore completely
          return;
        } else if (!isAuthoritativeServerExec && localTs > 0 && incomingTs > 0 && incomingTs < localTs) {
          // Local snapshot has a newer clock: preserve pending local reset, otherwise union non-destructively
          if (isBlankResetPaperAccount(curLocal) || paperResetPendingCloudRef.current) {
            return;
          }
          nextState = reconcilePaperAccountState(curLocal, incoming);
          if (paperAccountContentSig(nextState) === paperAccountContentSig(curLocal)) {
            return;
          }
        } else {
          nextState =
            !isAuthoritativeServerExec && isBlankResetPaperAccount(incoming) && incomingTs > localTs
              ? incoming
              : reconcilePaperAccountState(incoming, curLocal);
        }
        const sig = paperAccountContentSig(nextState);
        lastSyncedPaperSigRef.current = sig;
        const storageOwner = resolvePaperAccountStorageOwner(
          ownerUserId,
          firebaseUserRef.current?.uid
        );
        paperAccountRef.current = nextState;
        savePaperAccount(nextState, storageOwner);
        setPaperAccount(nextState);
        return;
      }

      if (msg.type === 'workspace_ui_updated') {
        if (msg.sourceClientId && msg.sourceClientId === paperSyncClientIdRef.current) {
          return;
        }
        applyRemoteWorkspaceUiRef.current?.({
          uiStateJson: msg.configJson,
          layoutType: msg.layoutType,
          updatedAtMs:
            typeof msg.updatedAtMs === 'number' && Number.isFinite(msg.updatedAtMs)
              ? msg.updatedAtMs
              : Date.parse(msg.updatedAt) || Date.now(),
        });
        return;
      }

      if (msg.type === 'drawings_updated') {
        if (msg.sourceClientId && msg.sourceClientId === paperSyncClientIdRef.current) {
          return;
        }
        applyRemoteDrawingsRef.current?.({
          drawingsBySymbolJson: msg.drawingsBySymbolJson,
          updatedAtMs:
            typeof msg.updatedAtMs === 'number' && Number.isFinite(msg.updatedAtMs)
              ? msg.updatedAtMs
              : typeof msg.updatedAt === 'number' && Number.isFinite(msg.updatedAt)
                ? msg.updatedAt
                : Date.now(),
          sourceClientId: msg.sourceClientId,
          transport: 'backend',
          isInitialHydration: !backendDrawingsHydratedRef.current,
        });
        return;
      }

      if (msg.type === 'auto_trade_state_updated') {
        applyRemoteAutoTradeStateRef.current?.({
          configJson: msg.configJson,
          logsJson: msg.logsJson,
          updatedAt: msg.updatedAt,
          sourceClientId: msg.sourceClientId,
        });
        return;
      }

      if (msg.type === 'ticker') {
        const rawLastPrice = msg.data?.lastPrice;
        if (
          typeof rawLastPrice === 'number' &&
          Number.isFinite(rawLastPrice) &&
          rawLastPrice > 0
        ) {
          const tickNow = Date.now();
          liveSessionPricesRef.current[msg.symbol] = {
            price: rawLastPrice,
            receivedAtMs: tickNow,
          };
          if (!replayActiveRef.current && !shouldDeferPaperEvalToServer()) {
            const curPaper = paperAccountRef.current;
            const hasOpenForSymbol =
              curPaper.orders.some((o) => o.symbol === msg.symbol) ||
              curPaper.positions.some((p) => p.symbol === msg.symbol);
            if (hasOpenForSymbol && canEvaluatePaperLivePriceForSymbol(curPaper, msg.symbol, tickNow)) {
              setPaperAccount((prev) => {
                if (!canEvaluatePaperLivePriceForSymbol(prev, msg.symbol, tickNow)) {
                  return prev;
                }
                const res = evaluatePaperAccountOnPrice(
                  prev,
                  msg.symbol,
                  rawLastPrice,
                  tickNow,
                  tickNow
                );
                return res.changed ? res.next : prev;
              });
            }
          }
        }

        const queued = pendingTickersRef.current[msg.symbol];
        pendingTickersRef.current[msg.symbol] = queued
          ? { ...queued, ...msg.data }
          : { ...msg.data };
        if (!tickerFlushTimerRef.current) {
          tickerFlushTimerRef.current = setTimeout(() => {
            tickerFlushTimerRef.current = null;
            const batch = pendingTickersRef.current;
            pendingTickersRef.current = {};
            const symbols = Object.keys(batch);
            if (symbols.length === 0) return;
            setTickers((prev) => {
              let changed = false;
              let next: Record<string, BybitTicker> | null = null;
              const now = Date.now();
              for (let i = 0; i < symbols.length; i += 1) {
                const sym = symbols[i];
                const patch = batch[sym];
                const existing = prev[sym];
                if (
                  existing &&
                  (patch.lastPrice === undefined || patch.lastPrice === existing.lastPrice) &&
                  (patch.markPrice === undefined || patch.markPrice === existing.markPrice) &&
                  (patch.price24hPcnt === undefined || patch.price24hPcnt === existing.price24hPcnt) &&
                  (patch.highPrice24h === undefined || patch.highPrice24h === existing.highPrice24h) &&
                  (patch.lowPrice24h === undefined || patch.lowPrice24h === existing.lowPrice24h) &&
                  (patch.fundingRate === undefined || patch.fundingRate === existing.fundingRate) &&
                  (patch.bid1Price === undefined || patch.bid1Price === existing.bid1Price) &&
                  (patch.ask1Price === undefined || patch.ask1Price === existing.ask1Price)
                ) {
                  continue;
                }
                if (!next) next = { ...prev };
                next[sym] = {
                  symbol: sym,
                  lastPrice: existing?.lastPrice ?? 0,
                  markPrice: existing?.markPrice ?? 0,
                  indexPrice: existing?.indexPrice ?? 0,
                  price24hPcnt: existing?.price24hPcnt ?? 0,
                  ...(existing?.prevPrice24h !== undefined ? { prevPrice24h: existing.prevPrice24h } : {}),
                  ...(existing?.prevDayClose !== undefined ? { prevDayClose: existing.prevDayClose } : {}),
                  highPrice24h: existing?.highPrice24h ?? 0,
                  lowPrice24h: existing?.lowPrice24h ?? 0,
                  volume24h: existing?.volume24h ?? 0,
                  turnover24h: existing?.turnover24h ?? 0,
                  openInterest: existing?.openInterest ?? 0,
                  openInterestValue: existing?.openInterestValue ?? 0,
                  fundingRate: existing?.fundingRate ?? 0,
                  nextFundingTime: existing?.nextFundingTime ?? 0,
                  bid1Price: existing?.bid1Price ?? 0,
                  ask1Price: existing?.ask1Price ?? 0,
                  updatedAt: existing?.updatedAt ?? now,
                  ...patch,
                };
                changed = true;
              }
              return changed && next ? next : prev;
            });
          }, 300);
        }
        return;
      }
    });

    wsClient.connect();

    return () => {
      if (tickerFlushTimerRef.current) {
        clearTimeout(tickerFlushTimerRef.current);
        tickerFlushTimerRef.current = null;
      }
      pendingTickersRef.current = {};
      unsubConn();
      unsubHealth();
      unsubAuthErr();
      unsubMsg();
    };
  }, [wsClient, pushAlertToast, shouldDeferPaperEvalToServer, canEvaluatePaperLivePriceForSymbol]);

  useEffect(() => {
    return () => {
      wsClient.dispose();
    };
  }, [wsClient]);

  // Backfill REST tickers gently only while tab is visible (8s when stream degraded, 30s when healthy)
  useEffect(() => {
    let cancelled = false;
    let inFlight = false;

    const refreshTickers = () => {
      if (cancelled || inFlight || monitoredSymbols.length === 0) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      inFlight = true;
      fetchTickers(monitoredSymbols)
        .then((res) => {
          if (cancelled) return;
          const incoming = Array.isArray(res?.tickers) ? res.tickers : [];
          if (incoming.length === 0) return;
          const fetchedAtMs = Date.now();
          const curPaper = paperAccountRef.current;
          let touchedTrackedPaper = false;
          for (const t of incoming) {
            if (
              t?.symbol &&
              typeof t.lastPrice === 'number' &&
              Number.isFinite(t.lastPrice) &&
              t.lastPrice > 0
            ) {
              liveSessionPricesRef.current[t.symbol] = {
                price: t.lastPrice,
                receivedAtMs: fetchedAtMs,
              };
              if (
                !touchedTrackedPaper &&
                (curPaper.orders.some((o) => o.symbol === t.symbol) ||
                  curPaper.positions.some((p) => p.symbol === t.symbol))
              ) {
                touchedTrackedPaper = true;
              }
            }
          }
          if (touchedTrackedPaper) {
            setLiveSessionPricesVersion((v) => v + 1);
          }
          setTickers((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const t of incoming) {
              if (!t?.symbol) continue;
              const cur = prev[t.symbol];
              if (
                !cur ||
                cur.lastPrice !== t.lastPrice ||
                cur.price24hPcnt !== t.price24hPcnt ||
                cur.prevDayClose !== t.prevDayClose ||
                cur.markPrice !== t.markPrice ||
                cur.highPrice24h !== t.highPrice24h ||
                cur.lowPrice24h !== t.lowPrice24h
              ) {
                next[t.symbol] = t;
                changed = true;
              }
            }
            if (!changed) return prev;
            writeCachedTickers(next);
            return next;
          });
        })
        .catch(() => {})
        .finally(() => {
          inFlight = false;
        });
    };

    if (streamHealth.state === 'stalled') {
      refreshTickers();
    }

    const pollIntervalMs =
      streamHealth.connected || getBybitMarketFallbackState().inFallback ? 30_000 : 12_000;
    const pollTimer = setInterval(() => {
      refreshTickers();
    }, pollIntervalMs);

    return () => {
      cancelled = true;
      clearInterval(pollTimer);
    };
  }, [streamHealth.state, streamHealth.connected, monitoredSymbols]);

  // Subscribe strictly to lightweight tickers (DOM / L2 depth removed)
  useEffect(() => {
    const topics = monitoredSymbols.map((sym) => `tickers.${sym}`);
    wsClient.subscribe(topics);
    return () => {
      wsClient.unsubscribe(topics);
    };
  }, [wsClient, monitoredSymbols]);

  // --- Phase 3: Bar Replay Mechanics & Paper Trading ---
  const replayCandle = useMemo(() => {
    if (!replayActive || activeKlines.length === 0) return null;
    const idx = Math.max(0, Math.min(activeKlines.length - 1, replayVisibleCount - 1));
    return activeKlines[idx] ?? null;
  }, [replayActive, activeKlines, replayVisibleCount]);

  const currentPricesBySymbol = useMemo(() => {
    const map: Record<string, number> = {};
    for (const [sym, t] of Object.entries(tickers)) {
      if (t.lastPrice > 0) map[sym] = t.lastPrice;
    }
    if (replayActive && replayCandle) {
      map[activeSymbol] = replayCandle.close;
    }
    return map;
  }, [tickers, replayActive, replayCandle, activeSymbol]);

  const replayStats = useMemo(
    () =>
      computeReplayStats(
        replayPositions,
        replayClosedTrades,
        currentPricesBySymbol,
        DEFAULT_REPLAY_BALANCE
      ),
    [replayPositions, replayClosedTrades, currentPricesBySymbol]
  );

  // Persist right sidebar width & handle drag-resize between chart and right sidebar
  useEffect(() => {
    try {
      window.localStorage.setItem(
        RIGHT_SIDEBAR_WIDTH_STORAGE_KEY,
        String(Math.round(rightSidebarWidth))
      );
    } catch {
      // ignore
    }
  }, [rightSidebarWidth]);

  useEffect(() => {
    if (!isResizingRightSidebar) return;
    const handlePointerMove = (e: PointerEvent) => {
      if (!rightResizeStartRef.current) return;
      const dx = rightResizeStartRef.current.startX - e.clientX;
      const maxWidth = Math.max(360, window.innerWidth - 360);
      const nextWidth = Math.max(
        MIN_RIGHT_SIDEBAR_WIDTH,
        Math.min(maxWidth, rightResizeStartRef.current.startWidth + dx)
      );
      setRightSidebarWidth(nextWidth);
    };
    const handlePointerUp = () => {
      setIsResizingRightSidebar(false);
      rightResizeStartRef.current = null;
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [isResizingRightSidebar]);

  // Flush any queued paper account cloud push on app background/pagehide without starving rapid updates
  useEffect(() => {
    const flushOnBackground = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'hidden') {
        pendingPaperPushRef.current?.();
      }
    };
    const flushOnUnload = () => {
      pendingPaperPushRef.current?.();
    };
    window.addEventListener('pagehide', flushOnUnload);
    window.addEventListener('beforeunload', flushOnUnload);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', flushOnBackground);
    }
    return () => {
      window.removeEventListener('pagehide', flushOnUnload);
      window.removeEventListener('beforeunload', flushOnUnload);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', flushOnBackground);
      }
      if (paperCloudPushTimerRef.current) {
        clearTimeout(paperCloudPushTimerRef.current);
        paperCloudPushTimerRef.current = null;
      }
      pendingPaperPushRef.current?.();
    };
  }, []);

  // Persist Vela Paper Trading account strictly per signed-in user + sync across that user's devices
  useEffect(() => {
    const activeUserId = user?.id ?? null;
    const activeOwnerId = paperAccountUserIdRef.current;
    const isActiveSessionOwner =
      Boolean(activeUserId) &&
      (activeOwnerId === activeUserId ||
        (Boolean(firebaseUserRef.current?.uid) && activeUserId === firebaseUserRef.current?.uid));
    if (!activeUserId || !isActiveSessionOwner) return;
    const storageOwner = resolvePaperAccountStorageOwner(
      activeUserId,
      firebaseUserRef.current?.uid
    );
    if (
      paperCloudHydratedRef.current ||
      hasPaperAccountActivity(paperAccount) ||
      paperExplicitlyResetRef.current
    ) {
      savePaperAccount(paperAccount, storageOwner);
    }
    if (!paperCloudHydratedRef.current) return;
    if (
      !shouldPersistPaperToWorkspace(
        paperAccount,
        paperCloudHydratedRef.current,
        paperExplicitlyResetRef.current
      )
    ) {
      return;
    }

    const sig = paperAccountContentSig(paperAccount);
    if (sig === lastSyncedPaperSigRef.current) return;

    if (paperCloudPushTimerRef.current) {
      clearTimeout(paperCloudPushTimerRef.current);
      paperCloudPushTimerRef.current = null;
    }

    const payload: PaperAccountState = {
      ...paperAccount,
      updatedAt: Math.max(Date.now(), (paperAccount.updatedAt ?? 0) + 1),
    };
    const clientId = paperSyncClientIdRef.current;
    const expectedBackendUserId = paperAccountUserIdRef.current;

    const sendReset =
      paperResetPendingCloudRef.current &&
      isBlankResetPaperAccount(payload) &&
      (payload.resetAt ?? 0) > 0;

    const pushNow = () => {
      if (paperCloudPushTimerRef.current) {
        clearTimeout(paperCloudPushTimerRef.current);
        paperCloudPushTimerRef.current = null;
      }
      paperCloudPushFirstQueuedAtRef.current = 0;
      pendingPaperPushRef.current = null;
      if (!expectedBackendUserId || paperAccountUserIdRef.current !== expectedBackendUserId) return;
      lastSyncedPaperSigRef.current = sig;
      void savePaperAccountCloud(payload, clientId, sendReset ? { reset: true } : undefined)
        .then((res) => {
          if (paperAccountUserIdRef.current !== expectedBackendUserId) return;
          if (sendReset) {
            paperResetPendingCloudRef.current = false;
          }
          if (res?.paperAccount) {
            const serverState = sanitizePaperAccountState(res.paperAccount);
            const serverSig = paperAccountContentSig(serverState);
            const serverResetAt = serverState.resetAt ?? 0;
            const curLocal = paperAccountRef.current;
            const curResetAt = curLocal.resetAt ?? 0;
            if (serverResetAt > curResetAt) {
              // Server belongs to a newer reset epoch — adopt immediately and drop stale local trades
              paperResetPendingCloudRef.current = false;
              lastSyncedPaperSigRef.current = serverSig;
              paperAccountRef.current = serverState;
              savePaperAccount(serverState, storageOwner);
              setPaperAccount(serverState);
            } else if (paperAccountContentSig(curLocal) === sig) {
              if (serverSig !== sig) {
                // Server merged back trades/executions/orders from another device or worker — adopt immediately
                lastSyncedPaperSigRef.current = serverSig;
                paperAccountRef.current = serverState;
                savePaperAccount(serverState, storageOwner);
                setPaperAccount(serverState);
              } else {
                savePaperAccount(serverState, storageOwner);
                if (
                  (curLocal.updatedAt ?? 0) !== (serverState.updatedAt ?? 0) ||
                  (curLocal.resetAt ?? 0) !== (serverState.resetAt ?? 0)
                ) {
                  setPaperAccount((prev) =>
                    paperAccountContentSig(prev) === sig
                      ? { ...prev, updatedAt: serverState.updatedAt, resetAt: serverState.resetAt }
                      : prev
                  );
                }
              }
            } else if (
              curResetAt <= serverResetAt &&
              !(
                paperResetPendingCloudRef.current &&
                isBlankResetPaperAccount(curLocal)
              )
            ) {
              const localTs = curLocal.updatedAt ?? 0;
              const serverTs = serverState.updatedAt ?? 0;
              const merged =
                serverTs > localTs
                  ? reconcilePaperAccountState(serverState, curLocal)
                  : reconcilePaperAccountState(curLocal, serverState);
              const mergedSig = paperAccountContentSig(merged);
              if (mergedSig !== paperAccountContentSig(curLocal)) {
                lastSyncedPaperSigRef.current = mergedSig === serverSig ? serverSig : '';
                paperAccountRef.current = merged;
                savePaperAccount(merged, storageOwner);
                setPaperAccount(merged);
              }
            }
          }
        })
        .catch(() => {
          // Reset signature on network failure so next edit or reconnect retries cloud push
          if (
            paperAccountUserIdRef.current === expectedBackendUserId &&
            lastSyncedPaperSigRef.current === sig
          ) {
            lastSyncedPaperSigRef.current = '';
          }
        });
    };

    pendingPaperPushRef.current = pushNow;
    const now = Date.now();
    if (paperCloudPushFirstQueuedAtRef.current === 0) {
      paperCloudPushFirstQueuedAtRef.current = now;
    }
    const elapsedMs = now - paperCloudPushFirstQueuedAtRef.current;
    const delayMs = elapsedMs >= 1_000 ? 0 : 250;
    paperCloudPushTimerRef.current = setTimeout(pushNow, delayMs);
  }, [paperAccount, user]);

  // Reconcile cloud paper account on app/tab focus, network restore, or background poll so mobile reflects desktop orders even after sleep
  useEffect(() => {
    if (!user) return;
    let disposed = false;

    const pullRemotePaperAccount = () => {
      const targetUserId = user.id;
      if (
        disposed ||
        !paperCloudHydratedRef.current ||
        paperAccountUserIdRef.current !== targetUserId
      ) {
        return;
      }
      void fetchPaperAccount()
        .then((res) => {
          if (
            disposed ||
            !res?.paperAccount ||
            paperAccountUserIdRef.current !== targetUserId
          ) {
            return;
          }
          const remote = sanitizePaperAccountState({
            ...res.paperAccount,
            updatedAt: res.updatedAt || res.paperAccount.updatedAt || 0,
          });
          const local = paperAccountRef.current;
          const localSig = paperAccountContentSig(local);
          // Skip overwriting an explicit local blank reset that hasn't pushed yet
          // unless the remote snapshot carries a strictly newer reset epoch.
          if (
            paperResetPendingCloudRef.current &&
            isBlankResetPaperAccount(local) &&
            (remote.resetAt ?? 0) <= (local.resetAt ?? 0)
          ) {
            return;
          }
          if ((remote.resetAt ?? 0) > (local.resetAt ?? 0)) {
            paperResetPendingCloudRef.current = false;
          }
          const merged = resolveMergedPaperAccount(local, remote);
          const mergedSig = paperAccountContentSig(merged.state);
          if (mergedSig !== localSig) {
            if (!merged.shouldPushLocalToCloud) {
              lastSyncedPaperSigRef.current = mergedSig;
            } else {
              lastSyncedPaperSigRef.current = '';
            }
            const storageOwner = resolvePaperAccountStorageOwner(
              targetUserId,
              firebaseUserRef.current?.uid
            );
            paperAccountRef.current = merged.state;
            savePaperAccount(merged.state, storageOwner);
            setPaperAccount(merged.state);
          }
        })
        .catch(() => {
          // Non-fatal background sync poll
        });
    };

    const pullRemoteAutoTradeState = () => {
      if (disposed || !paperAccountUserIdRef.current) return;
      if (autoTradeSyncDirtyRef.current) {
        void pushAutoTradeStateToCloud(
          autoTradeConfigRef.current,
          autoTradeLogsRef.current,
          Math.max(Date.now(), autoTradeUpdatedAtRef.current)
        );
        return;
      }
      void fetchAutoTradeState()
        .then((res) => {
          if (disposed) return;
          if (res?.autoTradeState) {
            applyRemoteAutoTradeStateRef.current?.(res.autoTradeState);
          }
        })
        .catch(() => {
          // Non-fatal background sync poll
        });
    };

    const onFocusOrVisible = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        pullRemotePaperAccount();
        pullRemoteAutoTradeState();
      }
    };

    window.addEventListener('focus', onFocusOrVisible);
    window.addEventListener('online', onFocusOrVisible);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onFocusOrVisible);
    }
    const pollId = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      pullRemotePaperAccount();
      pullRemoteAutoTradeState();
    }, 60_000);

    return () => {
      disposed = true;
      clearInterval(pollId);
      window.removeEventListener('focus', onFocusOrVisible);
      window.removeEventListener('online', onFocusOrVisible);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onFocusOrVisible);
      }
    };
  }, [user]);

  const currentPricesBySymbolRef = useRef(currentPricesBySymbol);
  currentPricesBySymbolRef.current = currentPricesBySymbol;

  // Live-only paper evaluation: strictly consumes verified live session ticks (WS/REST),
  // NEVER stale localStorage cached tickers, bar-replay candles, or coarse/cached chart klines.
  // Defers to the authoritative 24/7 server worker when signed in with an active backend stream.
  useEffect(() => {
    if (replayActive || shouldDeferPaperEvalToServer()) return;
    if (paperAccount.orders.length === 0 && paperAccount.positions.length === 0) return;
    const samples = liveSessionPricesRef.current;
    const sampleSymbols = Object.keys(samples);
    if (sampleSymbols.length === 0) return;
    const evalNow = Date.now();
    setPaperAccount((prev) => {
      const eligibleSamples: Record<string, LivePaperPriceSample | undefined> = {};
      let hasEligible = false;
      for (const sym of sampleSymbols) {
        if (!canEvaluatePaperLivePriceForSymbol(prev, sym, evalNow)) continue;
        eligibleSamples[sym] = samples[sym];
        hasEligible = true;
      }
      if (!hasEligible) return prev;
      const res = evaluatePaperAccountOnLivePrices(prev, eligibleSamples, evalNow);
      return res.changed ? res.next : prev;
    });
  }, [
    replayActive,
    liveSessionPricesVersion,
    paperAccount.orders.length,
    paperAccount.positions.length,
    streamConnected,
    streamHealth.transport,
    user,
    shouldDeferPaperEvalToServer,
    canEvaluatePaperLivePriceForSymbol,
  ]);

  // Guest/local-mode Paper Limit & Stop order-fill alerts (signed-in users receive 24/7 server WS + FCM + Web Push)
  useEffect(() => {
    const prev = prevPaperFillSnapshotRef.current;
    prevPaperFillSnapshotRef.current = paperAccount;
    if (!prev || user) return;

    const fills = extractFilledPaperOrders(prev, paperAccount, [], Date.now());
    for (const fill of fills) {
      if (seenLocalPaperFillIdsRef.current.has(fill.orderId)) continue;
      seenLocalPaperFillIdsRef.current.add(fill.orderId);
      if (seenLocalPaperFillIdsRef.current.size > 500) {
        const oldest = seenLocalPaperFillIdsRef.current.values().next().value;
        if (oldest !== undefined) seenLocalPaperFillIdsRef.current.delete(oldest);
      }
      pushAlertToast(buildOrderFillAlertLog(fill));
    }
  }, [paperAccount, user, pushAlertToast]);

  // Background multi-symbol 1m-candle reconciler: ensures resting Limit/Stop orders and open TP/SL
  // positions on ANY USDT pair (not just the currently open chart) fill/close accurately after
  // background sleep, app resume, or fast intra-minute wicks without relying on coarse chart bars.
  const trackedPaperTargetsKey = useMemo(() => {
    if (paperAccount.orders.length === 0 && paperAccount.positions.length === 0) return '';
    const orderKeys = paperAccount.orders
      .map((ord) => `O:${ord.id}:${ord.symbol}:${ord.price}:${ord.stopLoss ?? ''}:${ord.takeProfit ?? ''}`)
      .sort();
    const posKeys = paperAccount.positions
      .map((pos) => `P:${pos.id}:${pos.symbol}:${pos.stopLoss ?? ''}:${pos.takeProfit ?? ''}`)
      .sort();
    return [...orderKeys, ...posKeys].join('|');
  }, [paperAccount.orders, paperAccount.positions]);

  useEffect(() => {
    if (replayActive || !trackedPaperTargetsKey || shouldDeferPaperEvalToServer()) return;
    let disposed = false;
    let inFlight = false;
    let rerunQueued = false;

    const reconcileAllTrackedPaperSymbols = async () => {
      if (disposed || shouldDeferPaperEvalToServer()) return;
      if (inFlight) {
        rerunQueued = true;
        return;
      }
      inFlight = true;

      try {
        const snapshot = paperAccountRef.current;
        const symbols = Array.from(
          new Set([
            ...snapshot.orders.map((o) => o.symbol),
            ...snapshot.positions.map((p) => p.symbol),
          ])
        ).filter(Boolean);

        if (symbols.length === 0) return;

        let cursor = 0;
        const workerCount = Math.min(2, symbols.length);
        const workers = Array.from({ length: workerCount }, async () => {
          while (!disposed && cursor < symbols.length) {
            const sym = symbols[cursor];
            cursor += 1;
            const earliestMs = getEarliestPaperTargetTimestamp(paperAccountRef.current, sym);
            if (earliestMs === null) continue;

            try {
              const plan = buildPaperReconcileKlinePlan(earliestMs, Date.now());
              let bars: PaperCandleBar[] = [];
              if (plan.length === 1) {
                const page = await fetchKlines({
                  symbol: sym,
                  interval: plan[0].interval,
                  limit: plan[0].limit,
                });
                if (page.symbol !== sym) continue;
                bars = page.klines;
              } else if (plan.length >= 2) {
                const [coarsePage, finePage] = await Promise.all([
                  fetchKlines({
                    symbol: sym,
                    interval: plan[0].interval,
                    limit: plan[0].limit,
                  }),
                  fetchKlines({
                    symbol: sym,
                    interval: plan[1].interval,
                    limit: plan[1].limit,
                  }),
                ]);
                if (coarsePage.symbol !== sym || finePage.symbol !== sym) continue;
                bars = combineReconcileCandles(coarsePage.klines, finePage.klines);
              }

              if (disposed || bars.length === 0 || shouldDeferPaperEvalToServer()) continue;
              const latestClose = bars[bars.length - 1]?.close;
              const evalNow = Date.now();
              if (typeof latestClose === 'number' && Number.isFinite(latestClose) && latestClose > 0) {
                liveSessionPricesRef.current[sym] = {
                  price: latestClose,
                  receivedAtMs: evalNow,
                };
              }

              setPaperAccount((prev) => {
                let state = prev;
                let changed = false;
                const candleRes = evaluatePaperAccountOnCandles(state, sym, bars, evalNow);
                if (candleRes.changed) {
                  state = candleRes.next;
                  changed = true;
                } else if (
                  typeof latestClose === 'number' &&
                  Number.isFinite(latestClose) &&
                  latestClose > 0
                ) {
                  const priceRes = evaluatePaperAccountOnPrice(
                    state,
                    sym,
                    latestClose,
                    evalNow,
                    evalNow
                  );
                  if (priceRes.changed) {
                    state = priceRes.next;
                    changed = true;
                  }
                }
                return changed ? state : prev;
              });
            } catch {
              // Non-fatal: retry on next visibility resume or periodic tick
            } finally {
              paperCandleReconciledSymbolsRef.current.add(sym);
            }
          }
        });

        await Promise.all(workers);
      } finally {
        inFlight = false;
        if (!disposed && rerunQueued) {
          rerunQueued = false;
          void reconcileAllTrackedPaperSymbols();
        }
      }
    };

    void reconcileAllTrackedPaperSymbols();

    const onResume = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        paperCandleReconciledSymbolsRef.current.clear();
        void reconcileAllTrackedPaperSymbols();
      }
    };

    window.addEventListener('focus', onResume);
    window.addEventListener('online', onResume);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onResume);
    }

    const pollId = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void reconcileAllTrackedPaperSymbols();
    }, 60_000);

    return () => {
      disposed = true;
      clearInterval(pollId);
      window.removeEventListener('focus', onResume);
      window.removeEventListener('online', onResume);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onResume);
      }
    };
  }, [
    replayActive,
    trackedPaperTargetsKey,
    streamConnected,
    streamHealth.transport,
    user,
    shouldDeferPaperEvalToServer,
  ]);

  const handleCancelPaperOrder = useCallback((orderId: string) => {
    setPaperAccount((prev) => cancelPaperOrder(prev, orderId));
  }, []);

  const handleCancelAllPaperOrders = useCallback(() => {
    setPaperAccount((prev) => cancelAllPaperOrders(prev));
  }, []);

  const handleClosePaperPosition = useCallback(
    (posId: string, markPrice?: number) => {
      setPaperAccount((prev) => {
        const target = prev.positions.find((p) => p.id === posId);
        if (!target) return prev;
        const exitPrice =
          typeof markPrice === 'number' && Number.isFinite(markPrice) && markPrice > 0
            ? markPrice
            : currentPricesBySymbol[target.symbol] ?? target.entryPrice;
        return closePaperPosition(prev, posId, exitPrice, 'manual');
      });
    },
    [currentPricesBySymbol]
  );

  const handleScaleOutPaperPosition = useCallback(
    (posId: string, pct: 25 | 50 | 75, markPrice?: number) => {
      setPaperAccount((prev) => {
        const target = prev.positions.find((p) => p.id === posId);
        if (!target) return prev;
        const exitPrice =
          typeof markPrice === 'number' && Number.isFinite(markPrice) && markPrice > 0
            ? markPrice
            : currentPricesBySymbolRef.current[target.symbol] ?? target.entryPrice;
        const instMeta = instrumentsBySymbol.get(target.symbol);
        return closePartialPaperPosition(prev, posId, pct, exitPrice, {
          qtyStep: instMeta?.qtyStep,
          minOrderQty: instMeta?.minOrderQty,
        });
      });
    },
    [instrumentsBySymbol]
  );

  const handleCloseAllPaperPositions = useCallback(
    (symbol: string) => {
      setPaperAccount((prev) => {
        const fallbackPrice = prev.positions.find((p) => p.symbol === symbol)?.entryPrice ?? 0;
        const exitPrice = currentPricesBySymbol[symbol] ?? fallbackPrice;
        return closeAllPaperPositionsForSymbol(prev, symbol, exitPrice);
      });
    },
    [currentPricesBySymbol]
  );

  const handleReversePaperPosition = useCallback(
    (posId: string, markPrice?: number) => {
      setPaperAccount((prev) => {
        const target = prev.positions.find((p) => p.id === posId);
        if (!target) return prev;
        const execPrice =
          typeof markPrice === 'number' && Number.isFinite(markPrice) && markPrice > 0
            ? markPrice
            : currentPricesBySymbol[target.symbol] ?? target.entryPrice;
        return reversePaperPosition(prev, posId, execPrice);
      });
    },
    [currentPricesBySymbol]
  );

  const handleUpdatePaperOrderLevel = useCallback(
    (orderId: string, level: 'price' | 'tp' | 'sl', nextPrice: number | null) => {
      setPaperAccount((prev) => {
        if (level === 'price') {
          return nextPrice !== null ? updatePaperOrderLevels(prev, orderId, { price: nextPrice }) : prev;
        }
        return updatePaperOrderLevels(
          prev,
          orderId,
          level === 'tp' ? { takeProfit: nextPrice } : { stopLoss: nextPrice }
        );
      });
    },
    []
  );

  const handleUpdatePaperPositionLevel = useCallback(
    (posId: string, level: 'tp' | 'sl', nextPrice: number | null) => {
      setPaperAccount((prev) => {
        const target = prev.positions.find((p) => p.id === posId);
        const liveMark = target ? currentPricesBySymbolRef.current[target.symbol] : undefined;
        return updatePaperPositionLevels(
          prev,
          posId,
          level === 'tp' ? { takeProfit: nextPrice } : { stopLoss: nextPrice },
          liveMark
        );
      });
    },
    []
  );

  const handleBatchUpdatePaperOrderLevels = useCallback(
    (
      orderId: string,
      patch: { qty?: number; price?: number; takeProfit?: number | null; stopLoss?: number | null }
    ) => {
      setPaperAccount((prev) => updatePaperOrderLevels(prev, orderId, patch));
    },
    []
  );

  const handleBatchUpdatePaperPositionLevels = useCallback(
    (
      posId: string,
      patch: {
        takeProfit?: number | null;
        stopLoss?: number | null;
        trailingStop?: PaperTrailingStopConfig | null;
      }
    ) => {
      setPaperAccount((prev) => {
        const target = prev.positions.find((p) => p.id === posId);
        const liveMark = target ? currentPricesBySymbolRef.current[target.symbol] : undefined;
        return updatePaperPositionLevels(prev, posId, patch, liveMark);
      });
    },
    []
  );

  const handleResetPaperAccount = useCallback(() => {
    paperExplicitlyResetRef.current = true;
    paperResetPendingCloudRef.current = true;
    setPaperAccount((prev) => {
      const nextTs = Math.max(Date.now(), (prev.updatedAt ?? 0) + 1, (prev.resetAt ?? 0) + 1);
      return createDefaultPaperAccount(DEFAULT_PAPER_BALANCE_USD, nextTs, nextTs);
    });
  }, []);

  // --- Shared Live Bybit Account State (strictly isolated from Paper Trading) ---
  const [bybitLoading, setBybitLoading] = useState(false);
  const [bybitError, setBybitError] = useState<string | null>(null);

  const handleSyncBybitAccountState = useCallback(
    (state: {
      slot: BybitAccountSlot;
      status: BybitTradeStatus | null;
      dashboard: BybitTradeDashboard | null;
    }) => {
      const slot = normalizeBybitAccountSlot(state.slot);
      setBybitStatuses((prev) => ({ ...prev, [slot]: state.status }));
      setBybitDashboards((prev) => ({ ...prev, [slot]: state.dashboard }));
      if (state.status?.accountName) {
        setBybitAccountNames((prev) => {
          const clean = sanitizeBybitAccountName(state.status!.accountName, slot);
          return prev[slot] === clean ? prev : { ...prev, [slot]: clean };
        });
      }
      setBybitError(null);
      if (state.dashboard && Array.isArray(state.dashboard.executions)) {
        handleSyncBybitExecutions(state.dashboard.executions, slot);
      }
    },
    [handleSyncBybitExecutions]
  );

  const firebaseUid = firebaseUser?.uid ?? null;

  const handleRenameBybitAccount = useCallback(
    (slot: BybitAccountSlot, nextName: string) => {
      const normSlot = normalizeBybitAccountSlot(slot);
      const cleanName = sanitizeBybitAccountName(nextName, normSlot);
      setBybitAccountNames((prev) => {
        const updated = { ...prev, [normSlot]: cleanName };
        if (firebaseUid) {
          void saveFirebaseBybitAccountNames(firebaseUid, updated).catch(() => {});
        }
        return updated;
      });
      setBybitStatuses((prev) => {
        const cur = prev[normSlot];
        return cur ? { ...prev, [normSlot]: { ...cur, accountName: cleanName } } : prev;
      });
      if (user) {
        void updateBybitAccountName(normSlot, cleanName).catch(() => {});
      }
    },
    [user, firebaseUid]
  );

  useEffect(() => {
    if (!user || !firebaseUid) {
      registerBybitVaultRestoreHandler(null);
      return;
    }
    registerBybitVaultRestoreHandler(async (slot) => {
      const normSlot = normalizeBybitAccountSlot(slot);
      const restored = await restoreBybitCredentialsFromFirebaseVault(firebaseUid, normSlot);
      if (restored?.connected) {
        setBybitStatuses((prev) => ({ ...prev, [normSlot]: restored }));
        return true;
      }
      return false;
    });
    return () => {
      registerBybitVaultRestoreHandler(null);
    };
  }, [user, firebaseUid]);

  const ensureBackendTokenForAlert = useCallback(async (): Promise<boolean> => {
    if (getAccessToken()) return true;
    if (!firebaseUser) return false;
    try {
      const idToken = await firebaseUser.getIdToken();
      if (!idToken) return false;
      const authRes = await exchangeFirebaseSession(idToken);
      if (!authRes?.token) return false;
      setAccessToken(authRes.token);
      void saveNativeAuthToken(authRes.token);
      void syncAndroidBackgroundAlertPoller(true, authRes.token);
      try {
        wsRef.current?.authenticate(authRes.token);
      } catch {
        // ignore ws re-auth errors
      }
      return true;
    } catch {
      return false;
    }
  }, [firebaseUser]);

  const bybitStatusesRef = useRef(bybitStatuses);
  bybitStatusesRef.current = bybitStatuses;
  const bybitDashPollCountRef = useRef(0);
  const refreshBybitAccount = useCallback(async (options?: { includeHistory?: boolean; light?: boolean }) => {
    if (!user) {
      setBybitStatuses({ bybit_1: null, bybit_2: null });
      setBybitDashboards({ bybit_1: null, bybit_2: null });
      setBybitError(null);
      return;
    }
    const isLight = Boolean(options?.light);
    const includeHistory = options?.includeHistory ?? true;
    if (!isLight) {
      setBybitLoading(true);
    }
    setBybitError(null);
    try {
      let resolvedStatuses: Record<BybitAccountSlot, BybitTradeStatus>;
      const cachedStatuses = bybitStatusesRef.current;
      if (isLight && (cachedStatuses.bybit_1 || cachedStatuses.bybit_2)) {
        resolvedStatuses = {
          bybit_1: cachedStatuses.bybit_1 ?? {
            connected: false,
            source: 'none',
            testnet: false,
            apiKeyMask: null,
            updatedAt: null,
            accountSlot: 'bybit_1',
          },
          bybit_2: cachedStatuses.bybit_2 ?? {
            connected: false,
            source: 'none',
            testnet: false,
            apiKeyMask: null,
            updatedAt: null,
            accountSlot: 'bybit_2',
          },
        };
      } else {
        const { accounts } = await fetchTradeAccounts();
        resolvedStatuses = {
          bybit_1: accounts.bybit_1,
          bybit_2: accounts.bybit_2,
        };

        if (firebaseUid) {
          await Promise.all(
            BYBIT_ACCOUNT_SLOTS.map(async (slot) => {
              if (!resolvedStatuses[slot]?.connected) {
                const restored = await restoreBybitCredentialsFromFirebaseVault(firebaseUid, slot);
                if (restored?.connected) {
                  resolvedStatuses[slot] = restored;
                }
              }
            })
          );
        }

        setBybitStatuses(resolvedStatuses);
        setBybitAccountNames((prev) => ({
          bybit_1: resolvedStatuses.bybit_1?.accountName
            ? sanitizeBybitAccountName(resolvedStatuses.bybit_1.accountName, 'bybit_1')
            : prev.bybit_1,
          bybit_2: resolvedStatuses.bybit_2?.accountName
            ? sanitizeBybitAccountName(resolvedStatuses.bybit_2.accountName, 'bybit_2')
            : prev.bybit_2,
        }));
      }

      let activeSlotError: string | null = null;
      const nextDashboards: Record<BybitAccountSlot, BybitTradeDashboard | null> = {
        bybit_1: null,
        bybit_2: null,
      };

      await Promise.all(
        BYBIT_ACCOUNT_SLOTS.map(async (slot) => {
          if (!resolvedStatuses[slot]?.connected) {
            nextDashboards[slot] = null;
            return;
          }
          try {
            const dash = await fetchTradeDashboard(undefined, slot, { includeHistory });
            nextDashboards[slot] = dash;
            if (!dash.historySkipped && Array.isArray(dash.executions)) {
              handleSyncBybitExecutions(dash.executions, slot);
            }
          } catch (slotErr) {
            if (slot === activeBybitSlot) {
              activeSlotError =
                slotErr instanceof Error ? slotErr.message : 'Failed to load Bybit account';
            }
          }
        })
      );

      setBybitDashboards((prev) => {
        const mergeDash = (
          slot: BybitAccountSlot,
          incoming: BybitTradeDashboard | null
        ): BybitTradeDashboard | null => {
          if (!resolvedStatuses[slot]?.connected) return null;
          if (!incoming) return prev[slot];
          if (incoming.historySkipped && prev[slot]) {
            return {
              ...incoming,
              executions: prev[slot]!.executions ?? [],
              closedPnl: prev[slot]!.closedPnl ?? [],
            };
          }
          return incoming;
        };
        return {
          bybit_1: mergeDash('bybit_1', nextDashboards.bybit_1),
          bybit_2: mergeDash('bybit_2', nextDashboards.bybit_2),
        };
      });
      if (activeSlotError) {
        setBybitError(activeSlotError);
      }
    } catch (err) {
      setBybitError(err instanceof Error ? err.message : 'Failed to load Bybit account');
    } finally {
      setBybitLoading(false);
    }
  }, [user, firebaseUid, activeBybitSlot, handleSyncBybitExecutions]);
  refreshBybitAccountRef.current = refreshBybitAccount;

  // Proactively restore encrypted Bybit API keys & custom account names from Firebase Firestore after a fresh deploy/restart
  const restoredBybitVaultUidRef = useRef<string | null>(null);
  useEffect(() => {
    if (!user || !firebaseUid || !userDocReady) {
      if (!firebaseUid) {
        restoredBybitVaultUidRef.current = null;
      }
      return;
    }
    if (restoredBybitVaultUidRef.current === firebaseUid) return;
    restoredBybitVaultUidRef.current = firebaseUid;
    let cancelled = false;
    void Promise.all([
      fetchTradeAccounts(),
      loadFirebaseBybitAccountNames(firebaseUid).catch(() => null),
    ])
      .then(async ([accountsRes, cloudNames]) => {
        if (cancelled) return;
        if (cloudNames) {
          setBybitAccountNames(cloudNames);
          for (const slot of BYBIT_ACCOUNT_SLOTS) {
            const serverName = accountsRes.accounts[slot]?.accountName;
            if (
              cloudNames[slot] &&
              cloudNames[slot] !== DEFAULT_BYBIT_ACCOUNT_NAMES[slot] &&
              serverName === DEFAULT_BYBIT_ACCOUNT_NAMES[slot]
            ) {
              void updateBybitAccountName(slot, cloudNames[slot]).catch(() => {});
            }
          }
        }
        const resolvedStatuses: Record<BybitAccountSlot, BybitTradeStatus> = {
          bybit_1: accountsRes.accounts.bybit_1,
          bybit_2: accountsRes.accounts.bybit_2,
        };
        let restoredAny = false;
        await Promise.all(
          BYBIT_ACCOUNT_SLOTS.map(async (slot) => {
            if (!resolvedStatuses[slot]?.connected) {
              const restored = await restoreBybitCredentialsFromFirebaseVault(firebaseUid, slot);
              if (restored?.connected) {
                resolvedStatuses[slot] = restored;
                restoredAny = true;
              }
            }
          })
        );
        if (cancelled) return;
        setBybitStatuses(resolvedStatuses);
        if (
          tradeBrokerMode === 'bybit' &&
          (restoredAny || resolvedStatuses.bybit_1.connected || resolvedStatuses.bybit_2.connected)
        ) {
          void refreshBybitAccount();
        }
      })
      .catch(() => {
        // Non-fatal: will retry automatically when Bybit mode is opened
      });
    return () => {
      cancelled = true;
    };
  }, [user, firebaseUid, userDocReady, tradeBrokerMode, refreshBybitAccount]);

  useEffect(() => {
    if (!user) {
      setBybitStatuses({ bybit_1: null, bybit_2: null });
      setBybitDashboards({ bybit_1: null, bybit_2: null });
      setBybitError(null);
      return;
    }
    if (tradeBrokerMode === 'bybit') {
      void refreshBybitAccount();
    }
  }, [user, firebaseUid, userDocReady, tradeBrokerMode, refreshBybitAccount]);

  const anyBybitConnected = Boolean(
    bybitStatuses.bybit_1?.connected || bybitStatuses.bybit_2?.connected
  );

  const hasBybitActiveOrdersOrPositions = BYBIT_ACCOUNT_SLOTS.some((slot) => {
    const dash = bybitDashboards[slot];
    if (!dash) return false;
    return dash.openOrders.length > 0 || dash.positions.some((p) => p.size > 0 && p.side !== 'None');
  });

  useEffect(() => {
    if (tradeBrokerMode !== 'bybit' || !user || !anyBybitConnected) return;
    const intervalMs = hasBybitActiveOrdersOrPositions ? 10_000 : 60_000;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      bybitDashPollCountRef.current += 1;
      const includeHistory =
        !hasBybitActiveOrdersOrPositions || bybitDashPollCountRef.current % 3 === 0;
      void refreshBybitAccount({ includeHistory, light: true });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [tradeBrokerMode, user, anyBybitConnected, hasBybitActiveOrdersOrPositions, refreshBybitAccount]);

  const handleCloseBybitPosition = useCallback(
    async (pos: BybitPosition) => {
      if (pos.side === 'None' || pos.size <= 0) return;
      setBybitError(null);
      try {
        const closeSide: 'Buy' | 'Sell' = pos.side === 'Buy' ? 'Sell' : 'Buy';
        const res = await placeBybitOrder({
          symbol: pos.symbol,
          side: closeSide,
          orderType: 'Market',
          qty: pos.size,
          reduceOnly: true,
          accountSlot: activeBybitSlot,
        });
        const fillPx =
          pos.markPrice > 0
            ? pos.markPrice
            : (currentPricesBySymbolRef.current[pos.symbol] ?? pos.avgPrice);
        if (fillPx > 0) {
          handleRecordBybitExecution(
            {
              id: `bybit-${res.orderId || Date.now()}-${Date.now()}`,
              broker: 'bybit',
              symbol: pos.symbol,
              side: closeSide,
              action: 'exit',
              qty: pos.size,
              price: fillPx,
              execTimeMs: Date.now(),
              orderType: 'Market',
              reason: 'manual',
            },
            activeBybitSlot
          );
        }
        await refreshBybitAccount();
      } catch (err) {
        setBybitError(err instanceof Error ? err.message : 'Failed to close Bybit position');
      }
    },
    [activeBybitSlot, handleRecordBybitExecution, refreshBybitAccount]
  );

  const handleCancelBybitOrder = useCallback(
    async (ordSymbol: string, orderId: string) => {
      setBybitError(null);
      try {
        await cancelBybitOrder(ordSymbol, orderId, activeBybitSlot);
        await refreshBybitAccount();
      } catch (err) {
        setBybitError(err instanceof Error ? err.message : 'Failed to cancel Bybit order');
      }
    },
    [activeBybitSlot, refreshBybitAccount]
  );

  const handleAmendBybitOrder = useCallback(
    async (
      ordSymbol: string,
      orderId: string,
      patch: { qty?: number; price?: number; takeProfit?: number | null; stopLoss?: number | null }
    ) => {
      setBybitError(null);
      await amendBybitOrder({
        symbol: ordSymbol,
        orderId,
        ...patch,
        accountSlot: activeBybitSlot,
      });
      await refreshBybitAccount();
    },
    [activeBybitSlot, refreshBybitAccount]
  );

  const handleUpdateBybitPositionLevels = useCallback(
    async (
      posSymbol: string,
      patch: {
        takeProfit?: number | null;
        stopLoss?: number | null;
        trailingStop?: number | null;
        activePrice?: number | null;
        positionIdx?: number;
      }
    ) => {
      setBybitError(null);
      const matchedPosIdx =
        patch.positionIdx ??
        bybitDashboard?.positions.find((p) => p.symbol === posSymbol)?.positionIdx;
      try {
        await updateBybitTradingStop({
          symbol: posSymbol,
          takeProfit: patch.takeProfit,
          stopLoss: patch.stopLoss,
          ...(patch.trailingStop !== undefined ? { trailingStop: patch.trailingStop } : {}),
          ...(patch.activePrice !== undefined ? { activePrice: patch.activePrice } : {}),
          ...(typeof matchedPosIdx === 'number' ? { positionIdx: matchedPosIdx } : {}),
          accountSlot: activeBybitSlot,
        });
        await refreshBybitAccount();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to update Bybit position TP/SL';
        setBybitError(message);
        throw err;
      }
    },
    [activeBybitSlot, bybitDashboard?.positions, refreshBybitAccount]
  );

  // Map live Bybit positions & open orders to chart overlay objects ONLY when Bybit mode is active
  const chartBybitPositions = useMemo<PaperPosition[]>(() => {
    if (tradeBrokerMode !== 'bybit' || !bybitStatus?.connected || !bybitDashboard) return [];
    return bybitDashboard.positions
      .filter((p) => (p.side === 'Buy' || p.side === 'Sell') && p.size > 0 && p.avgPrice > 0)
      .map((p) => ({
        id: `bybit-pos:${p.symbol}:${p.side}`,
        symbol: p.symbol,
        side: p.side === 'Sell' ? 'Sell' : 'Buy',
        qty: p.size,
        entryPrice: p.avgPrice,
        leverage: p.leverage || 1,
        takeProfit: p.takeProfit,
        stopLoss: p.stopLoss,
        openedAt: Date.now(),
      }));
  }, [tradeBrokerMode, bybitStatus?.connected, bybitDashboard]);

  const chartBybitOrders = useMemo<PaperOrder[]>(() => {
    if (tradeBrokerMode !== 'bybit' || !bybitStatus?.connected || !bybitDashboard) return [];
    return filterChartOverlayBybitOrders(bybitDashboard.openOrders, bybitDashboard.positions)
      .filter((o) => o.qty > 0 && o.price > 0)
      .map((o) => ({
        id: `bybit-ord:${o.symbol}:${o.orderId}`,
        symbol: o.symbol,
        side: o.side,
        orderType: o.orderType === 'Stop' ? ('Stop' as const) : ('Limit' as const),
        qty: o.qty,
        price: o.price,
        leverage: 1,
        takeProfit: o.takeProfit ?? null,
        stopLoss: o.stopLoss ?? null,
        createdAt: o.createdTime || Date.now(),
      }));
  }, [tradeBrokerMode, bybitStatus?.connected, bybitDashboard]);

  const handleCloseChartBybitPosition = useCallback(
    (overlayId: string) => {
      if (!bybitDashboard) return;
      const parts = overlayId.split(':');
      if (parts.length < 3 || parts[0] !== 'bybit-pos') return;
      const [, sym, sideStr] = parts;
      const pos = bybitDashboard.positions.find((p) => p.symbol === sym && p.side === sideStr);
      if (pos) void handleCloseBybitPosition(pos);
    },
    [bybitDashboard, handleCloseBybitPosition]
  );

  const handleCancelChartBybitOrder = useCallback(
    (overlayId: string) => {
      const parts = overlayId.split(':');
      if (parts.length < 3 || parts[0] !== 'bybit-ord') return;
      const sym = parts[1];
      const orderId = parts.slice(2).join(':');
      void handleCancelBybitOrder(sym, orderId);
    },
    [handleCancelBybitOrder]
  );

  const handleUpdateChartBybitPositionLevel = useCallback(
    (overlayId: string, level: 'tp' | 'sl', price: number | null) => {
      const parts = overlayId.split(':');
      if (parts.length < 3 || parts[0] !== 'bybit-pos') return;
      const sym = parts[1];
      const sideStr = parts[2];
      const pos = bybitDashboard?.positions.find((p) => p.symbol === sym && p.side === sideStr);
      void handleUpdateBybitPositionLevels(sym, {
        ...(level === 'tp' ? { takeProfit: price } : { stopLoss: price }),
        ...(typeof pos?.positionIdx === 'number' ? { positionIdx: pos.positionIdx } : {}),
      }).catch(() => {});
    },
    [bybitDashboard?.positions, handleUpdateBybitPositionLevels]
  );

  const handleBatchUpdateChartBybitPositionLevels = useCallback(
    (overlayId: string, patch: { takeProfit?: number | null; stopLoss?: number | null }) => {
      const parts = overlayId.split(':');
      if (parts.length < 3 || parts[0] !== 'bybit-pos') return;
      const sym = parts[1];
      const sideStr = parts[2];
      const pos = bybitDashboard?.positions.find((p) => p.symbol === sym && p.side === sideStr);
      void handleUpdateBybitPositionLevels(sym, {
        ...patch,
        ...(typeof pos?.positionIdx === 'number' ? { positionIdx: pos.positionIdx } : {}),
      }).catch(() => {});
    },
    [bybitDashboard?.positions, handleUpdateBybitPositionLevels]
  );

  const handleSelectReplayStartPreset = useCallback(
    (nextPreset: ReplayStartPreset) => {
      setReplayStartPreset(nextPreset);
      try {
        window.localStorage.setItem(REPLAY_START_PRESET_STORAGE_KEY, nextPreset);
      } catch {
        // ignore
      }
      setReplayPlaying(false);
      setReplayVisibleCount(computeReplayStartCount(activeKlines.length, nextPreset));
    },
    [activeKlines.length]
  );

  const toggleReplayMode = useCallback(() => {
    const nextActive = !replayActiveRef.current;
    replayActiveRef.current = nextActive;
    setReplayActive(nextActive);
    setReplayPlaying(false);
    if (nextActive) {
      const startCount = computeReplayStartCount(activeKlines.length, replayStartPreset);
      replayVisibleCountRef.current = startCount;
      setReplayVisibleCount(startCount);
      setBottomTab('replay');
      setBottomDrawerOpen(true);
    }
  }, [activeKlines.length, replayStartPreset]);

  const handleStepForward = useCallback(() => {
    if (activeKlines.length === 0) return;
    const prevCount = replayVisibleCountRef.current;
    if (prevCount >= activeKlines.length) {
      setReplayPlaying(false);
      return;
    }
    const nextCount = prevCount + 1;
    replayVisibleCountRef.current = nextCount;
    setReplayVisibleCount(nextCount);
    const revealedCandle = activeKlines[nextCount - 1];
    if (revealedCandle && replayPositionsRef.current.length > 0) {
      const result = stepReplayCandle(
        replayPositionsRef.current,
        revealedCandle,
        activeSymbolRef.current
      );
      replayPositionsRef.current = result.remainingPositions;
      setReplayPositions(result.remainingPositions);
      if (result.closedTrades.length > 0) {
        setReplayClosedTrades((closed) => [...result.closedTrades, ...closed]);
      }
    }
  }, [activeKlines]);

  const handleStepBack = useCallback(() => {
    setReplayPlaying(false);
    setReplayVisibleCount((prev) => Math.max(20, prev - 1));
  }, []);

  useEffect(() => {
    if (!replayActive || !replayPlaying) return;
    const id = setInterval(() => {
      handleStepForward();
    }, replaySpeedMs);
    return () => clearInterval(id);
  }, [replayActive, replayPlaying, replaySpeedMs, handleStepForward]);

  const handleOpenReplayTrade = (input: {
    side: 'long' | 'short';
    sizeUsdt: number;
    stopLoss: number | null;
    takeProfit: number | null;
  }) => {
    const price = replayCandle?.close ?? tickers[activeSymbol]?.lastPrice;
    if (!price || !Number.isFinite(price)) return;
    const pos = openReplayPosition({
      id: makeId('pos'),
      symbol: activeSymbol,
      side: input.side,
      entryPrice: price,
      sizeUsdt: input.sizeUsdt,
      stopLoss: input.stopLoss,
      takeProfit: input.takeProfit,
      openedAtTime: replayCandle?.time ?? Math.floor(Date.now() / 1000),
    });
    setReplayPositions((prev) => [pos, ...prev]);
    setBottomTab('replay');
    setBottomDrawerOpen(true);
  };

  const handleCloseReplayPosition = (positionId: string) => {
    const target = replayPositionsRef.current.find((p) => p.id === positionId);
    if (!target) return;
    const exitPrice = currentPricesBySymbol[target.symbol] ?? target.entryPrice;
    const closed = closeReplayPosition(
      target,
      exitPrice,
      replayCandle?.time ?? Math.floor(Date.now() / 1000),
      'manual'
    );
    const remaining = replayPositionsRef.current.filter((p) => p.id !== positionId);
    replayPositionsRef.current = remaining;
    setReplayPositions(remaining);
    setReplayClosedTrades((trades) => [closed, ...trades]);
  };

  // --- Phase 3: Alerts CRUD & Test Fire ---
  const handleCreateAlert = async (input: {
    symbol: string;
    timeframe: BybitInterval;
    conditionType: AlertConditionType;
    thresholdValue: number;
    thresholdUpper?: number | null;
    trendline?: TrendlineAlertGeometry | null;
    channels: string[];
    frequency?: 'once' | 'every_time';
    note?: string;
  }) => {
    const frequency: 'once' | 'every_time' = input.frequency === 'once' ? 'once' : 'every_time';
    const cleanNote = input.note?.trim() ? input.note.trim().slice(0, 240) : undefined;
    const effectiveChannels =
      Array.isArray(input.channels) && input.channels.length > 0
        ? input.channels
        : ['in_app', 'telegram', 'fcm'];
    const thresholdUpper =
      typeof input.thresholdUpper === 'number' &&
      Number.isFinite(input.thresholdUpper) &&
      input.thresholdUpper > 0
        ? input.thresholdUpper
        : null;
    const trendline = normalizeTrendlineGeometry(input.trendline);
    let createdBackendAlert: AlertRuleRecord | null = null;

    if (user || firebaseUser) {
      const hasToken = await ensureBackendTokenForAlert();
      if (hasToken) {
        try {
          const res = await createUserAlert({
            ...input,
            ...(thresholdUpper !== null ? { thresholdUpper } : {}),
            ...(trendline ? { trendline } : {}),
            channels: effectiveChannels,
            frequency,
            note: cleanNote,
          });
          createdBackendAlert = res.alert;
          backendAlertIdsRef.current.add(createdBackendAlert.id);
        } catch {
          // Fall back to Firestore or local alert record if session expired or offline
        }
      }
    }

    if (firebaseUser && userDocReady) {
      try {
        const alertId = await createFirebaseAlert(firebaseUser.uid, {
          ...(createdBackendAlert ? { id: createdBackendAlert.id } : {}),
          symbol: input.symbol,
          timeframe: input.timeframe,
          conditionType: input.conditionType,
          thresholdValue: input.thresholdValue,
          ...(thresholdUpper !== null ? { thresholdUpper } : {}),
          ...(trendline ? { trendline } : {}),
          channels: effectiveChannels,
          frequency,
          note: cleanNote,
        });
        const syncedRecord: AlertRuleRecord = createdBackendAlert ?? {
          id: alertId,
          userId: firebaseUser.uid,
          symbol: input.symbol,
          timeframe: input.timeframe,
          conditionType: input.conditionType,
          thresholdValue: input.thresholdValue,
          thresholdUpper,
          trendline,
          channelsJson: JSON.stringify(effectiveChannels),
          frequency,
          note: cleanNote ?? null,
          active: true,
          triggeredCount: 0,
          lastTriggeredAt: null,
          createdAt: new Date().toISOString(),
        };
        setAlerts((prev) =>
          prev.some((a) => a.id === syncedRecord.id) ? prev : [syncedRecord, ...prev]
        );
        return;
      } catch {
        // Surface via handleFirestoreError log and continue fallback
      }
    }

    if (createdBackendAlert) {
      setAlerts((prev) =>
        prev.some((a) => a.id === createdBackendAlert!.id)
          ? prev
          : [createdBackendAlert!, ...prev]
      );
      return;
    }

    const localAlert: AlertRuleRecord = {
      id: makeId('alrt'),
      symbol: input.symbol,
      timeframe: input.timeframe,
      conditionType: input.conditionType,
      thresholdValue: input.thresholdValue,
      thresholdUpper,
      trendline,
      channelsJson: JSON.stringify(effectiveChannels),
      frequency,
      note: cleanNote ?? null,
      active: true,
      triggeredCount: 0,
      lastTriggeredAt: null,
      createdAt: new Date().toISOString(),
    };
    setAlerts((prev) => [localAlert, ...prev]);
  };

  const handleToggleAlert = async (id: string, active: boolean) => {
    if (active) {
      disarmedOnceAlertIdsRef.current.delete(id);
    }
    if (firebaseUser && userDocReady) {
      void toggleFirebaseAlert(firebaseUser.uid, id, active).catch(() => {});
    }
    if (user || firebaseUser) {
      const hasToken = await ensureBackendTokenForAlert();
      if (hasToken) {
        try {
          const res = await toggleUserAlert(id, active);
          backendAlertIdsRef.current.add(res.alert.id);
          setAlerts((prev) => prev.map((a) => (a.id === id ? res.alert : a)));
          return;
        } catch {
          // Fall back to local state update
        }
      }
    }
    setAlerts((prev) => prev.map((a) => (a.id === id ? { ...a, active } : a)));
  };

  const handleDeleteAlert = async (id: string) => {
    disarmedOnceAlertIdsRef.current.delete(id);
    if (firebaseUser && userDocReady) {
      void deleteFirebaseAlert(firebaseUser.uid, id).catch(() => {});
    }
    if (user || firebaseUser) {
      const hasToken = await ensureBackendTokenForAlert();
      if (hasToken) {
        try {
          await deleteUserAlert(id);
        } catch {
          // Fall back to local removal
        }
      }
    }
    backendAlertIdsRef.current.delete(id);
    setAlerts((prev) => prev.filter((a) => a.id !== id));
  };

  const handleTestAlert = async (id: string) => {
    if (user || firebaseUser) {
      const hasToken = await ensureBackendTokenForAlert();
      if (hasToken) {
        try {
          const res = await testUserAlert(id);
          pushAlertToast(res.log);
          return;
        } catch {
          // fallback below
        }
      }
    }
    const rule = alerts.find((a) => a.id === id);
    if (!rule) return;
    const price = tickers[rule.symbol]?.lastPrice ?? rule.thresholdValue ?? 0;
    const meta = getConditionMeta(rule.conditionType);
    let ruleChannels: string[] = ['in_app', 'telegram', 'fcm'];
    try {
      const parsed = JSON.parse(rule.channelsJson);
      if (Array.isArray(parsed) && parsed.length > 0) ruleChannels = parsed.map(String);
    } catch {
      // ignore
    }
    const log: AlertLogRecord = {
      id: makeId('log'),
      alertId: rule.id,
      symbol: rule.symbol,
      triggerPrice: price,
      message: `[TEST] ${rule.symbol} (${rule.timeframe}) · ${meta.label}`,
      note: rule.note ?? null,
      deliveredChannels: ruleChannels,
      triggeredAt: new Date().toISOString(),
    };
    pushAlertToast(log);
    setAlerts((prev) =>
      prev.map((a) =>
        a.id === rule.id
          ? { ...a, triggeredCount: a.triggeredCount + 1, lastTriggeredAt: log.triggeredAt }
          : a
      )
    );
  };

  const handleTestSmcRule = async (
    rule: SmcSentinelAlertRule,
    sampleSymbol?: string
  ): Promise<AlertLogRecord | null> => {
    const sym = (sampleSymbol || rule.symbols[0] || activeSymbol || 'BTCUSDT').trim().toUpperCase();
    if (user) {
      try {
        const res = await testSmcEventRule({ rule, symbol: sym });
        pushAlertToast(res.log);
        return res.log;
      } catch {
        // Fallback to local toast if offline
      }
    }
    const price = tickers[sym]?.lastPrice ?? 0;
    const tfSample = rule.timeframes[0] ?? '1H';
    const dir = rule.directions[0] ?? 'bullish';
    const combo = rule.events.length > 0 ? [rule.events[0]] : ['internal_choch'];
    const evText = combo.map((id) => formatAlertEventLabel(id)).join(' + ');
    const ruleChans =
      Array.isArray(rule.channels) && rule.channels.length > 0
        ? rule.channels
        : ['in_app', 'telegram', 'fcm'];
    const localLog: AlertLogRecord = {
      id: makeId('log'),
      alertId: rule.id,
      symbol: sym,
      triggerPrice: price,
      message: `[TEST] ${tfSample} ${evText} ${dir === 'bullish' ? 'Bullish' : 'Bearish'} · ${sym} [${rule.name}]`,
      deliveredChannels: ruleChans,
      triggeredAt: new Date().toISOString(),
      ruleName: rule.name,
      ruleIds: [rule.id],
      eventIds: combo,
      timeframe: tfSample,
      direction: dir,
      symbols: [sym],
      closeTimeMs: Date.now(),
    };
    pushAlertToast(localLog);
    return localLog;
  };

  const handleSaveNotificationSettings = async (input: {
    telegramChatId: string;
    fcmToken: string;
    telegramAutoTopics?: boolean;
  }) => {
    if (user) {
      const updated = await saveNotificationSettings({
        ...input,
        platform: isNativeAndroid() ? 'android' : 'web',
      });
      setNotificationSettings(updated);
      return;
    }
    setNotificationSettings((prev) => ({
      ...prev,
      telegramChatId: input.telegramChatId,
      fcmToken: input.fcmToken,
      telegramAutoTopics: input.telegramAutoTopics ?? prev.telegramAutoTopics ?? true,
    }));
  };

  const handleVerifyTelegram = async (
    telegramChatId: string,
    telegramAutoTopics = true
  ): Promise<TelegramVerifyResult> => {
    if (!user) {
      return {
        ok: false,
        verified: false,
        error: 'Sign in first so Sentinel Chart Terminal can save your Chat ID and send a server ping.',
      };
    }
    const result = await verifyTelegramWebhook(telegramChatId, telegramAutoTopics);
    setNotificationSettings((prev) => ({
      ...prev,
      telegramChatId,
      telegramAutoTopics,
      telegramServerConfigured: result.serverConfigured ?? prev.telegramServerConfigured,
      telegramTopics: result.telegramTopics ?? prev.telegramTopics,
    }));
    void triggerHaptic(result.verified ? 'medium' : 'light');
    return result;
  };

  const handleSetupTelegramTopics = async (input: {
    telegramChatId: string;
    timeframes: string[];
    includePrice?: boolean;
  }): Promise<TelegramTopicsSetupResult> => {
    if (!user) {
      return {
        ok: false,
        error: 'Sign in first so Sentinel Chart Terminal can create and save your Telegram forum topics.',
      };
    }
    const result = await setupTelegramTopics({
      telegramChatId: input.telegramChatId,
      timeframes: input.timeframes,
      includePrice: input.includePrice ?? true,
      sendTestPings: false,
    });
    if (result.telegramTopics) {
      setNotificationSettings((prev) => ({
        ...prev,
        telegramChatId: input.telegramChatId || prev.telegramChatId,
        telegramAutoTopics: true,
        telegramServerConfigured: result.serverConfigured ?? prev.telegramServerConfigured,
        telegramTopics: result.telegramTopics,
      }));
    }
    void triggerHaptic(result.ok ? 'medium' : 'light');
    return result;
  };

  // --- Phase 3: Personal Analysis Notes CRUD ---
  const handleSaveNote = async (input: {
    id?: string;
    symbol: string;
    timeframe: string;
    title: string;
    content: string;
    snapshotDataUrl: string | null;
  }) => {
    const safeTitle = (input.title.trim() || 'Chart Note').slice(0, 120);
    const compressedSnapshot = await compressSnapshotDataUrl(input.snapshotDataUrl);
    const normalizedInput = {
      ...input,
      symbol: input.symbol.trim().toUpperCase(),
      title: safeTitle,
      snapshotDataUrl: compressedSnapshot,
    };

    if (firebaseUser && userDocReady) {
      const noteId = await saveFirebaseNote(firebaseUser.uid, {
        id: normalizedInput.id,
        symbol: normalizedInput.symbol,
        timeframe: normalizedInput.timeframe,
        title: normalizedInput.title,
        content: normalizedInput.content,
        snapshotDataUrl: normalizedInput.snapshotDataUrl,
      });
      if (!user || user.id === firebaseUser.uid) {
        const now = new Date().toISOString();
        const syncedNote: AnalysisNoteRecord = {
          id: noteId,
          symbol: normalizedInput.symbol,
          timeframe: normalizedInput.timeframe,
          title: normalizedInput.title,
          content: normalizedInput.content,
          snapshotDataUrl: normalizedInput.snapshotDataUrl,
          createdAt: now,
          updatedAt: now,
        };
        setNotes((prev) => {
          const exists = prev.some((n) => n.id === noteId);
          return exists ? prev.map((n) => (n.id === noteId ? syncedNote : n)) : [syncedNote, ...prev];
        });
        return;
      }
    }

    if (user && (!firebaseUser || user.id !== firebaseUser.uid)) {
      const res = await saveUserNote(normalizedInput);
      setNotes((prev) => {
        const exists = prev.some((n) => n.id === res.note.id);
        return exists ? prev.map((n) => (n.id === res.note.id ? res.note : n)) : [res.note, ...prev];
      });
      return;
    }

    const now = new Date().toISOString();
    const id = normalizedInput.id ?? makeId('note');
    const localNote: AnalysisNoteRecord = {
      id,
      symbol: normalizedInput.symbol,
      timeframe: normalizedInput.timeframe,
      title: normalizedInput.title,
      content: normalizedInput.content,
      snapshotDataUrl: normalizedInput.snapshotDataUrl,
      createdAt: now,
      updatedAt: now,
    };
    setNotes((prev) => {
      const exists = prev.some((n) => n.id === id);
      return exists ? prev.map((n) => (n.id === id ? localNote : n)) : [localNote, ...prev];
    });
  };

  const handleSaveNoteRef = useRef(handleSaveNote);
  handleSaveNoteRef.current = handleSaveNote;

  const handleDeleteNote = async (id: string) => {
    if (firebaseUser && userDocReady) {
      void deleteFirebaseNote(firebaseUser.uid, id).catch(() => {});
    }
    if (user && (!firebaseUser || user.id !== firebaseUser.uid)) {
      await deleteUserNote(id);
    }
    setNotes((prev) => prev.filter((n) => n.id !== id));
  };

  // Automated Trade Journaling Effect:
  // Generates a dedicated offscreen chart snapshot strictly for each closed trade's own symbol
  // covering entry -> exit without ever switching or hijacking the user's active chart.
  useEffect(() => {
    if (!authReady) return;
    if (firebaseUser && (!userDocReady || !firebaseNotesHydrated)) return;

    let cancelled = false;
    void (async () => {
      try {
        const journaledKey = 'sentinel_journaled_trades_v2';
        let journaledIds: string[] = [];
        try {
          const raw = window.localStorage.getItem(journaledKey);
          const parsed = raw ? JSON.parse(raw) : [];
          if (Array.isArray(parsed)) {
            journaledIds = parsed.filter((x): x is string => typeof x === 'string');
          }
        } catch {
          journaledIds = [];
        }
        const journaledSet = new Set<string>(journaledIds);
        const existingNoteIds = new Set(notesRef.current.map((n) => n.id));

        const toJournal: Array<{
          noteId: string;
          symbol: string;
          side: string;
          entryPrice: number;
          exitPrice: number;
          stopLoss?: number | null;
          takeProfit?: number | null;
          pnlUsdt: number;
          pnlPct: number;
          openedAtMs: number;
          closedAtMs: number;
          accountName: string;
        }> = [];

        const sanitizeNoteId = (rawId: string) =>
          rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);

        const recentCutoffMs = Date.now() - 7 * 86_400_000;
        for (const slot of BYBIT_ACCOUNT_SLOTS) {
          const closedList = bybitDashboards[slot]?.closedPnl ?? [];
          const acctLabel = bybitAccountNames[slot] || DEFAULT_BYBIT_ACCOUNT_NAMES[slot];
          for (const t of closedList.slice(0, 10)) {
            const closedAtMs = t.updatedTime || t.createdTime;
            if (!closedAtMs || closedAtMs < recentCutoffMs) continue;
            const noteId = sanitizeNoteId(`journal_${slot}_${t.id || t.orderId}`);
            if (
              journaledSet.has(noteId) ||
              existingNoteIds.has(noteId) ||
              journalingInFlightRef.current.has(noteId)
            ) {
              continue;
            }
            const pnlPct =
              t.avgEntryPrice > 0
                ? ((t.avgExitPrice - t.avgEntryPrice) / t.avgEntryPrice) *
                  (t.side === 'Buy' ? 1 : -1) *
                  100
                : 0;
            toJournal.push({
              noteId,
              symbol: t.symbol.toUpperCase(),
              side: t.side,
              entryPrice: t.avgEntryPrice,
              exitPrice: t.avgExitPrice,
              pnlUsdt: t.closedPnl,
              pnlPct,
              openedAtMs: t.createdTime || closedAtMs - 60_000,
              closedAtMs,
              accountName: acctLabel,
            });
          }
        }

        if (toJournal.length === 0) return;

        const setupTypes = [
          'London Breakout',
          'CHoCH Reversal',
          'Order Block FVG',
          'Momentum Continuation',
          'Liquidation Sweep',
        ];

        for (const trade of toJournal) {
          if (cancelled) return;
          if (journalingInFlightRef.current.has(trade.noteId)) continue;
          journalingInFlightRef.current.add(trade.noteId);
          try {
            const hash = trade.noteId.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
            const setupType = setupTypes[Math.abs(hash) % setupTypes.length];
            const dateObj = new Date(trade.closedAtMs);
            const utcHour = dateObj.getUTCHours() + dateObj.getUTCMinutes() / 60;
            let session = 'Asia';
            if (utcHour >= 8 && utcHour < 13.5) session = 'London';
            else if (utcHour >= 13.5 && utcHour < 16) session = 'New York / Overlap';
            else if (utcHour >= 16 && utcHour < 21) session = 'New York';

            const isWin = trade.pnlUsdt >= 0;
            const sign = isWin ? '+' : '';
            const title = `[Trade Journal] [${setupType}] ${trade.symbol} — ${isWin ? 'WIN' : 'LOSS'} (${sign}$${trade.pnlUsdt.toFixed(2)})`.slice(
              0,
              120
            );
            const content = [
              `**Account:** ${trade.accountName} | **Setup:** ${setupType} | **Session:** ${session}`,
              `**Side:** ${trade.side.toUpperCase()} | **Entry:** ${trade.entryPrice} → **Exit:** ${trade.exitPrice}`,
              `**Realized PnL:** ${sign}$${trade.pnlUsdt.toFixed(2)} (${sign}${trade.pnlPct.toFixed(2)}%)`,
              `**Opened:** ${new Date(trade.openedAtMs).toLocaleString()} | **Closed:** ${new Date(trade.closedAtMs).toLocaleString()}`,
              `---`,
              `*Automated trade journal entry — full trade chart captured for ${trade.symbol}.*`,
            ].join('\n');

            // Render a standalone candlestick chart strictly for trade.symbol (never switches active chart)
            const { snapshotDataUrl, interval } = await renderTradeJournalSnapshot({
              symbol: trade.symbol,
              side: trade.side,
              entryPrice: trade.entryPrice,
              exitPrice: trade.exitPrice,
              stopLoss: trade.stopLoss,
              takeProfit: trade.takeProfit,
              pnlUsdt: trade.pnlUsdt,
              pnlPct: trade.pnlPct,
              openedAtMs: trade.openedAtMs,
              closedAtMs: trade.closedAtMs,
              accountName: trade.accountName,
              setupType,
            });

            if (cancelled) return;

            await handleSaveNoteRef.current({
              id: trade.noteId,
              symbol: trade.symbol,
              timeframe: interval,
              title,
              content,
              snapshotDataUrl,
            });

            journaledSet.add(trade.noteId);
            try {
              window.localStorage.setItem(journaledKey, JSON.stringify(Array.from(journaledSet)));
            } catch {
              // Ignore localStorage quota errors
            }
          } catch {
            // Do not mark as journaled if saving failed so it can retry cleanly
          } finally {
            journalingInFlightRef.current.delete(trade.noteId);
          }
        }
      } catch {
        // Non-fatal
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    firebaseUser,
    userDocReady,
    firebaseNotesHydrated,
    bybitDashboards,
    bybitAccountNames,
  ]);

  const captureActiveChartSnapshot = useCallback((): string | null => {
    return snapshotCaptureRef.current ? snapshotCaptureRef.current() : null;
  }, []);

  // Pane Mutations
  const handleSelectSymbol = useCallback(
    (symbol: string) => {
      setPanes((prev) =>
        prev.map((pane) => {
          if (syncConfig.symbol || pane.id === activePaneId) {
            return { ...pane, symbol };
          }
          return pane;
        })
      );
      setMobileTab('chart');
    },
    [activePaneId, syncConfig.symbol]
  );

  const handleChangeInterval = useCallback(
    (nextInterval: BybitInterval) => {
      setPanes((prev) =>
        prev.map((pane) => {
          if (syncConfig.timeframe || pane.id === activePaneId) {
            return { ...pane, interval: nextInterval };
          }
          return pane;
        })
      );
    },
    [activePaneId, syncConfig.timeframe]
  );

  const handleSelectBacktestScanResult = useCallback(
    (result: {
      symbol: string;
      interval: BybitInterval;
      strategyId: BacktestStrategyId;
      partialTpBeEnabled: boolean;
    }) => {
      setBacktestStrategySeed({
        strategyId: result.strategyId,
        partialTpBeEnabled: result.partialTpBeEnabled,
        nonce: Date.now(),
      });
      setSelectedBacktestTradeId(null);
      handleSelectSymbol(result.symbol);
      handleChangeInterval(result.interval);
    },
    [handleSelectSymbol, handleChangeInterval]
  );

  const handleChangeChartType = useCallback(
    (nextType: ChartType) => {
      setPanes((prev) =>
        prev.map((pane) => (pane.id === activePaneId ? { ...pane, chartType: nextType } : pane))
      );
    },
    [activePaneId]
  );

  // Transfer exact Entry / SL / TP from a Long/Short chart drawing directly into Trade Panel
  const handleSendDrawingToTrade = useCallback(
    (draft: Omit<TradeSetupDraft, 'nonce'>) => {
      if (draft.symbol && draft.symbol !== activeSymbolRef.current) {
        handleSelectSymbol(draft.symbol);
      }
      setTradeDraft({ ...draft, nonce: Date.now() });
      const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 1024;
      if (isDesktop) {
        setChartFullscreen(false);
        setRightTab('trade');
        setRightSidebarOpen(true);
      } else {
        setTradeModalOpen(true);
      }
    },
    [handleSelectSymbol]
  );

  // Vela Native Drawing Controller Actions
  const handleRegisterDrawingController = useCallback(
    (ctrl: VelaDrawingControllerHandle | null) => {
      drawingControllerRef.current = ctrl;
    },
    []
  );

  const handleRegisterSnapshotter = useCallback((fn: (() => string | null) | null) => {
    snapshotCaptureRef.current = fn;
  }, []);

  const handleDrawingUiStateChange = useCallback((next: VelaDrawingUiState) => {
    setVelaDrawingUi((prev) => {
      if (
        prev.activeTool === next.activeTool &&
        prev.activeMode === next.activeMode &&
        prev.snapMode === next.snapMode &&
        prev.stayMode === next.stayMode &&
        prev.autoLock === next.autoLock &&
        prev.canUndo === next.canUndo &&
        prev.canRedo === next.canRedo &&
        prev.favorites.length === next.favorites.length &&
        prev.selectedIds.length === next.selectedIds.length &&
        prev.drawings.length === next.drawings.length &&
        prev.favorites.every((f, i) => f === next.favorites[i]) &&
        prev.selectedIds.every((id, i) => id === next.selectedIds[i]) &&
        JSON.stringify(prev.drawings) === JSON.stringify(next.drawings)
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const handleTradePreviewChange = useCallback((next: TradeChartPreview | null) => {
    setTradePreview((prev) => {
      if (prev === next) return prev;
      if (
        prev &&
        next &&
        prev.symbol === next.symbol &&
        prev.side === next.side &&
        prev.orderType === next.orderType &&
        Object.is(prev.entryPrice, next.entryPrice) &&
        Object.is(prev.takeProfit, next.takeProfit) &&
        Object.is(prev.stopLoss, next.stopLoss) &&
        Object.is(prev.qty, next.qty) &&
        Object.is(prev.riskUsd, next.riskUsd) &&
        Object.is(prev.rewardUsd, next.rewardUsd) &&
        Object.is(prev.riskReward, next.riskReward) &&
        prev.sourceDrawingId === next.sourceDrawingId
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const handleClosePriceAlertTool = useCallback(() => {
    setPriceAlertToolActive(false);
  }, []);

  const handleSelectVelaSnapMode = useCallback((mode: SnapMode) => {
    drawingControllerRef.current?.setSnapMode(mode);
  }, []);

  const handleSelectVelaTool = useCallback((tool: DrawingTypeKey | null) => {
    setPriceAlertToolActive(false);
    drawingControllerRef.current?.setTool(tool);
  }, []);

  const handleSelectVelaMode = useCallback((mode: VelaToolbarMode) => {
    setPriceAlertToolActive(false);
    drawingControllerRef.current?.setMode(mode);
  }, []);

  const handleTogglePriceAlertTool = useCallback(() => {
    const next = !priceAlertToolActiveRef.current;
    priceAlertToolActiveRef.current = next;
    setPriceAlertToolActive(next);
    if (next) {
      drawingControllerRef.current?.setTool(null);
      drawingControllerRef.current?.setMode(null);
    }
  }, []);

  const handleCycleVelaSnapMode = useCallback(() => {
    const next: SnapMode =
      velaDrawingUi.snapMode === 'off'
        ? 'weak'
        : velaDrawingUi.snapMode === 'weak'
          ? 'strong'
          : 'off';
    drawingControllerRef.current?.setSnapMode(next);
  }, [velaDrawingUi.snapMode]);

  const handleToggleVelaFavorite = useCallback(
    (tool: DrawingTypeKey) => {
      const isFav = velaDrawingUi.favorites.includes(tool);
      drawingControllerRef.current?.setFavorite(tool, !isFav);
    },
    [velaDrawingUi.favorites]
  );

  const handleUndoDrawing = useCallback(() => {
    drawingControllerRef.current?.undo();
  }, []);

  const handleRedoDrawing = useCallback(() => {
    drawingControllerRef.current?.redo();
  }, []);

  const handleToggleFloatingFavorites = useCallback(() => {
    if (isDesktopViewport) {
      setShowFloatingFavoritesDesktop((prev) => {
        const next = !prev;
        try {
          window.localStorage.setItem(SHOW_FLOATING_FAVS_DESKTOP_KEY, next ? '1' : '0');
        } catch {
          // ignore storage quota
        }
        return next;
      });
    } else {
      setShowFloatingFavoritesMobile((prev) => {
        const next = !prev;
        try {
          window.localStorage.setItem(SHOW_FLOATING_FAVS_MOBILE_KEY, next ? '1' : '0');
        } catch {
          // ignore storage quota
        }
        return next;
      });
    }
  }, [isDesktopViewport]);

  const handleToggleFavoriteTimeframe = useCallback((tf: BybitInterval) => {
    setFavoriteTimeframes((prev) => {
      const exists = prev.includes(tf);
      if (exists && prev.length <= 1) return prev;
      const next = exists ? prev.filter((t) => t !== tf) : [...prev, tf];
      try {
        window.localStorage.setItem(FAVORITE_TIMEFRAMES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
  }, []);

  const handleAdjustTradeLevel = useCallback((level: 'entry' | 'tp' | 'sl', nextPrice: number) => {
    setTradeLevelPatch({ level, price: nextPrice, nonce: Date.now() + Math.random() });
  }, []);

  // Custom JS Indicator Scripts CRUD
  const handleSaveScript = async (input: {
    id?: string;
    name: string;
    sourceCode: string;
    enabled: boolean;
  }) => {
    const localId = input.id ?? `script-${Date.now()}`;
    const localRecord: CustomIndicatorScript = {
      id: localId,
      name: input.name,
      sourceCode: input.sourceCode,
      enabled: input.enabled,
      updatedAt: new Date().toISOString(),
    };

    if (user) {
      try {
        const res = await saveUserScript(input);
        setCustomScripts((prev) => {
          const exists = prev.some((s) => s.id === res.script.id);
          return exists
            ? prev.map((s) => (s.id === res.script.id ? res.script : s))
            : [res.script, ...prev];
        });
        return;
      } catch {
        // Fallback to local update if offline
      }
    }

    setCustomScripts((prev) => {
      const exists = prev.some((s) => s.id === localId);
      return exists ? prev.map((s) => (s.id === localId ? localRecord : s)) : [localRecord, ...prev];
    });
  };

  const handleToggleScript = (id: string) => {
    setCustomScripts((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        const updated = { ...s, enabled: !s.enabled };
        if (user) void saveUserScript(updated).catch(() => {});
        return updated;
      })
    );
  };

  const handleDeleteScript = (id: string) => {
    setCustomScripts((prev) => prev.filter((s) => s.id !== id));
    if (user) void deleteUserScript(id).catch(() => {});
  };

  // Indicator Presets CRUD
  const handleSaveIndicatorPreset = useCallback(
    (name: string, setAsDefault = false) => {
      const now = new Date().toISOString();
      setIndicatorPresets((prev) => {
        const existingIdx = prev.findIndex(
          (p) => p.name.toLowerCase() === name.trim().toLowerCase()
        );
        const clonedIndicators: IndicatorSettings = {
          ...indicators,
          smc: { ...indicators.smc },
        };
        const clonedStyle: CandleStyleConfig = { ...candleStyle };

        if (existingIdx >= 0) {
          return prev.map((p, idx) =>
            idx === existingIdx
              ? {
                  ...p,
                  indicators: clonedIndicators,
                  candleStyle: clonedStyle,
                  isDefault: setAsDefault ? true : p.isDefault,
                  updatedAt: now,
                }
              : setAsDefault
                ? { ...p, isDefault: false }
                : p
          );
        }

        const nextPreset: IndicatorPreset = {
          id: makeId('ind'),
          name: name.trim(),
          indicators: clonedIndicators,
          candleStyle: clonedStyle,
          isDefault: setAsDefault,
          updatedAt: now,
        };
        const cleared = setAsDefault ? prev.map((p) => ({ ...p, isDefault: false })) : prev;
        return [nextPreset, ...cleared];
      });
    },
    [indicators, candleStyle]
  );

  const handleSaveCurrentIndicatorSettings = useCallback(() => {
    handleSaveIndicatorPreset('Default Setup', true);
    setSyncNotice('Indicator settings saved as default');
  }, [handleSaveIndicatorPreset]);

  const handleApplyIndicatorPreset = useCallback((preset: IndicatorPreset) => {
    setIndicators({
      ...INITIAL_INDICATORS,
      ...preset.indicators,
      rsiConfig: normalizeRsiConfig(preset.indicators.rsiConfig),
      styles: normalizeIndicatorStyles(preset.indicators.styles),
      smc: normalizeSmcConfig(preset.indicators.smc),
      periodLevels: normalizePeriodLevelsConfig(preset.indicators.periodLevels, preset.indicators.smc),
      volumeBubbles: normalizeVolumeBubblesConfig(preset.indicators.volumeBubbles),
    });
    if (preset.candleStyle) {
      setCandleStyle({ ...preset.candleStyle });
    }
  }, []);

  const handleSetDefaultIndicatorPreset = useCallback((presetId: string) => {
    setIndicatorPresets((prev) =>
      prev.map((p) => ({ ...p, isDefault: p.id === presetId }))
    );
  }, []);

  const handleDeleteIndicatorPreset = useCallback((presetId: string) => {
    setIndicatorPresets((prev) => prev.filter((p) => p.id !== presetId));
  }, []);

  // Multiple Watchlists Management + Cloud Sync
  const persistWatchlistIfSignedIn = useCallback(
    async (nextSymbols: string[]) => {
      if (!user) return;
      try {
        await saveUserWatchlist(nextSymbols);
      } catch (err) {
        console.error('Watchlist background sync failed:', err);
      }
    },
    [user]
  );

  const handleSelectWatchlist = useCallback((id: string) => {
    setActiveWatchlistId(id);
  }, []);

  const watchlistsRef = useRef(watchlists);
  watchlistsRef.current = watchlists;

  const markWatchlistsMutatedLocally = useCallback(() => {
    const nextTs = Math.max(Date.now(), lastLocalWatchlistTsRef.current + 1);
    lastLocalWatchlistTsRef.current = nextTs;
    saveWatchlistsUpdatedAtMs(nextTs);
  }, []);

  const handleCreateWatchlist = useCallback(
    (customLabel?: string) => {
      const prev = watchlistsRef.current;
      const numericCount = prev.filter((w) => !w.isRedFlag).length;
      const label = customLabel?.trim() || String(numericCount + 1);
      const id = makeId('wl');
      const created: WatchlistCollection = {
        id,
        label,
        symbols: ['BTCUSDT', 'ETHUSDT'],
      };
      markWatchlistsMutatedLocally();
      setWatchlists((cur) => [...cur, created]);
      setActiveWatchlistId(id);
    },
    [markWatchlistsMutatedLocally]
  );

  const handleRenameWatchlist = useCallback(
    (id: string, label: string) => {
      markWatchlistsMutatedLocally();
      setWatchlists((prev) =>
        prev.map((w) => (w.id === id && !w.isRedFlag ? { ...w, label } : w))
      );
    },
    [markWatchlistsMutatedLocally]
  );

  const handleDeleteWatchlist = useCallback(
    (id: string) => {
      const prev = watchlistsRef.current;
      const target = prev.find((w) => w.id === id);
      if (!target || target.isRedFlag || target.id === 'list-1') return;
      const remaining = prev.filter((w) => w.id !== id);
      if (remaining.filter((w) => !w.isRedFlag).length === 0) return;
      markWatchlistsMutatedLocally();
      setWatchlists(remaining);
      if (activeWatchlistId === id || effectiveActiveWatchlistIdRef.current === id) {
        const fallback =
          remaining.find((w) => w.id === 'list-1') ??
          remaining.find((w) => !w.isRedFlag) ??
          remaining[0];
        if (fallback) setActiveWatchlistId(fallback.id);
      }
    },
    [activeWatchlistId, markWatchlistsMutatedLocally]
  );

  const handleResetDefaultWatchlist = useCallback(() => {
    const defaultSymbols = [...DEFAULT_WATCHLIST_SYMBOLS];
    markWatchlistsMutatedLocally();
    setWatchlists((prev) => {
      const hasList1 = prev.some((w) => w.id === 'list-1');
      if (hasList1) {
        return prev.map((w) =>
          w.id === 'list-1'
            ? {
                ...w,
                label: w.label?.trim() || '1',
                symbols: defaultSymbols,
                sections: undefined,
              }
            : w
        );
      }
      const next = [...prev];
      const redIdx = next.findIndex((w) => Boolean(w.isRedFlag) || w.id === 'red');
      const restored: WatchlistCollection = {
        id: 'list-1',
        label: '1',
        symbols: defaultSymbols,
      };
      if (redIdx >= 0) {
        next.splice(redIdx + 1, 0, restored);
      } else {
        next.unshift(restored);
      }
      return next;
    });
    setActiveWatchlistId('list-1');
    setWatchlistSortById((prev) => ({
      ...prev,
      'list-1': getDefaultWatchlistSortForId('list-1'),
    }));
    void persistWatchlistIfSignedIn(defaultSymbols);
  }, [markWatchlistsMutatedLocally, persistWatchlistIfSignedIn]);

  const handleToggleRedFlagSymbol = useCallback(
    (symbol: string) => {
      markWatchlistsMutatedLocally();
      setWatchlists((prev) => {
        const hasRedList = prev.some((w) => w.isRedFlag || w.id === 'red');
        if (!hasRedList) {
          return [
            {
              id: 'red',
              label: 'Red',
              isRedFlag: true,
              symbols: [symbol],
            },
            ...prev,
          ];
        }
        return prev.map((w) => {
          if (!w.isRedFlag && w.id !== 'red') return w;
          const exists = w.symbols.includes(symbol);
          if (exists) {
            return removeSymbolFromWatchlistCollection(w, symbol);
          }
          return appendSymbolToWatchlistCollection(w, symbol);
        });
      });
    },
    [markWatchlistsMutatedLocally]
  );

  const handleAddSymbol = useCallback(
    (symbol: string) => {
      const targetId = effectiveActiveWatchlistIdRef.current;
      const curList = watchlistsRef.current.find((w) => w.id === targetId);
      if (!curList || curList.symbols.includes(symbol)) return;
      const updatedPreview = appendSymbolToWatchlistCollection(curList, symbol);
      markWatchlistsMutatedLocally();
      setWatchlists((prev) =>
        prev.map((w) => {
          if (w.id !== targetId) return w;
          if (w.symbols.includes(symbol)) return w;
          return appendSymbolToWatchlistCollection(w, symbol);
        })
      );
      if (targetId === 'list-1') {
        void persistWatchlistIfSignedIn(updatedPreview.symbols);
      }
    },
    [markWatchlistsMutatedLocally, persistWatchlistIfSignedIn]
  );

  const handleRemoveSymbol = useCallback(
    (symbol: string) => {
      const targetId = effectiveActiveWatchlistIdRef.current;
      const curList = watchlistsRef.current.find((w) => w.id === targetId);
      if (!curList || (!curList.isRedFlag && curList.symbols.length <= 1)) return;
      if (!curList.symbols.includes(symbol)) return;
      const updatedPreview = removeSymbolFromWatchlistCollection(curList, symbol);
      markWatchlistsMutatedLocally();
      setWatchlists((prev) =>
        prev.map((w) => {
          if (w.id !== targetId) return w;
          if (!w.isRedFlag && w.symbols.length <= 1) return w;
          return removeSymbolFromWatchlistCollection(w, symbol);
        })
      );
      if (targetId === 'list-1') {
        void persistWatchlistIfSignedIn(updatedPreview.symbols);
      }
    },
    [markWatchlistsMutatedLocally, persistWatchlistIfSignedIn]
  );

  const handleCreateWatchlistSection = useCallback(
    (name: string) => {
      const targetId = effectiveActiveWatchlistIdRef.current;
      markWatchlistsMutatedLocally();
      setWatchlists((prev) =>
        prev.map((w) =>
          w.id === targetId ? createWatchlistSection(w, name, makeId('sec')) : w
        )
      );
    },
    [markWatchlistsMutatedLocally]
  );

  const handleRenameWatchlistSection = useCallback(
    (sectionId: string, name: string) => {
      const targetId = effectiveActiveWatchlistIdRef.current;
      markWatchlistsMutatedLocally();
      setWatchlists((prev) =>
        prev.map((w) =>
          w.id === targetId ? renameWatchlistSection(w, sectionId, name) : w
        )
      );
    },
    [markWatchlistsMutatedLocally]
  );

  const handleToggleWatchlistSectionCollapsed = useCallback(
    (sectionId: string) => {
      const targetId = effectiveActiveWatchlistIdRef.current;
      markWatchlistsMutatedLocally();
      setWatchlists((prev) =>
        prev.map((w) =>
          w.id === targetId ? toggleWatchlistSectionCollapsed(w, sectionId) : w
        )
      );
    },
    [markWatchlistsMutatedLocally]
  );

  const handleDeleteWatchlistSection = useCallback(
    (sectionId: string) => {
      const targetId = effectiveActiveWatchlistIdRef.current;
      markWatchlistsMutatedLocally();
      setWatchlists((prev) =>
        prev.map((w) =>
          w.id === targetId ? deleteWatchlistSection(w, sectionId) : w
        )
      );
    },
    [markWatchlistsMutatedLocally]
  );

  const handleMoveSymbolToWatchlistSection = useCallback(
    (symbol: string, sectionId: string | null) => {
      const targetId = effectiveActiveWatchlistIdRef.current;
      markWatchlistsMutatedLocally();
      setWatchlists((prev) =>
        prev.map((w) =>
          w.id === targetId ? moveSymbolToWatchlistSection(w, symbol, sectionId) : w
        )
      );
    },
    [markWatchlistsMutatedLocally]
  );

  const handleReorderWatchlistSymbol = useCallback(
    (
      sourceSymbol: string,
      targetSymbol: string,
      targetSectionId: string | null,
      position: 'before' | 'after',
      visibleOrder: WatchlistVisibleOrderSnapshot
    ) => {
      const targetId = effectiveActiveWatchlistIdRef.current;
      markWatchlistsMutatedLocally();
      setWatchlists((prev) =>
        prev.map((w) =>
          w.id === targetId
            ? reorderSymbolInWatchlistCollection(
                w,
                sourceSymbol,
                targetSymbol,
                targetSectionId,
                position,
                visibleOrder
              )
            : w
        )
      );
      setWatchlistSort(null);
    },
    [markWatchlistsMutatedLocally, setWatchlistSort]
  );

  const handleNudgeWatchlistSymbol = useCallback(
    (
      symbol: string,
      direction: 'up' | 'down',
      visibleOrder: WatchlistVisibleOrderSnapshot
    ) => {
      const targetId = effectiveActiveWatchlistIdRef.current;
      markWatchlistsMutatedLocally();
      setWatchlists((prev) =>
        prev.map((w) =>
          w.id === targetId
            ? nudgeSymbolInWatchlistCollection(w, symbol, direction, visibleOrder)
            : w
        )
      );
      setWatchlistSort(null);
    },
    [markWatchlistsMutatedLocally, setWatchlistSort]
  );

  // Cloud Save Layout (supports both Firebase Cloud Firestore and Express backend accounts)
  const handleSaveLayout = async () => {
    if (!user && !firebaseUser) {
      setAuthModalOpen(true);
      return;
    }
    setSaveStatus('Saving...');
    try {
      const saveTasks: Promise<unknown>[] = [];
      const payload = buildFirebaseWorkspacePayloadRef.current?.();
      const contentSig = payload ? buildCanonicalWorkspaceSig(payload) : '';
      const nowMs = payload?.updatedAtMs ?? Date.now();
      const allDrawings = loadVelaDrawingsSyncMap();
      const drawingsSig = buildCanonicalDrawingsSyncSig(allDrawings);
      if (firebaseUser && userDocReady && payload) {
        lastFirebaseWsSigRef.current = contentSig;
        lastAppliedFirebaseWsTsRef.current = nowMs;
        saveTasks.push(saveFirebaseWorkspace(firebaseUser.uid, payload));
        saveTasks.push(
          saveFirebaseDrawings(firebaseUser.uid, allDrawings, paperSyncClientIdRef.current, nowMs).then(
            (res) => {
              lastFirebaseDrawingsSigRef.current = drawingsSig;
              if (!user || !getAccessToken() || lastBackendDrawingsSigRef.current === drawingsSig) {
                clearDirtyVelaDrawingSymbols(res.includedSymbols);
                localDrawingsDirtyRef.current = loadDirtyVelaDrawingSymbols().length > 0;
              }
            }
          )
        );
      }
      if (user && getAccessToken() && payload) {
        lastBackendUiSigRef.current = contentSig;
        lastAppliedBackendUiTsRef.current = nowMs;
        const boundedDrawings = buildBoundedDrawingsPayload(allDrawings, 900_000);
        saveTasks.push(
          saveVelaDrawingsSnapshot(boundedDrawings.json, paperSyncClientIdRef.current, nowMs).then(
            () => {
              lastBackendDrawingsSigRef.current = drawingsSig;
              if (
                !firebaseUser ||
                !userDocReady ||
                lastFirebaseDrawingsSigRef.current === drawingsSig
              ) {
                clearDirtyVelaDrawingSymbols(boundedDrawings.includedSymbols);
                localDrawingsDirtyRef.current = loadDirtyVelaDrawingSymbols().length > 0;
              }
            }
          )
        );
        const boundedJson =
          buildBoundedUiStateJson(payload.uiStateJson) ??
          payload.uiStateJson ??
          JSON.stringify({
            panes,
            syncConfig,
            indicators,
            hiddenIndicatorKeys,
            candleStyle,
            indicatorPresets,
            watchlists,
            activeWatchlistId,
            sessionSettings,
            chartSettings,
          });
        saveTasks.push(
          saveUserLayout({
            id: `default-workstation:${user.id}`,
            name: 'SMC Sentinel Workstation',
            layoutType,
            configJson: boundedJson,
            sourceClientId: paperSyncClientIdRef.current,
            updatedAtMs: nowMs,
          })
        );
        const primaryList1Symbols =
          watchlists.find((w) => w.id === 'list-1')?.symbols ?? payload.watchlistSymbols;
        if (primaryList1Symbols.length > 0) {
          void saveUserWatchlist(primaryList1Symbols).catch(() => {});
        }
      }
      await Promise.all(saveTasks);
      setSaveStatus('Saved');
      setTimeout(() => setSaveStatus(null), 2500);
    } catch (err) {
      setSaveStatus('Error');
      console.error('Background settings save failed:', err);
      setTimeout(() => setSaveStatus(null), 3000);
    }
  };

  // Non-sensitive Workspace Snapshot (used by both 15-minute Background Auto-Save and JSON Backup)
  const buildWorkspaceBackup = useCallback((): WorkspaceBackupPayload => {
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      brand: 'SENTINEL CHART TERMINAL',
      layoutType,
      panes,
      syncConfig,
      indicators,
      hiddenIndicatorKeys,
      candleStyle,
      watchlist: watchlists.find((w) => w.id === 'list-1')?.symbols ?? watchlist,
      watchlists,
      activeWatchlistId,
      indicatorPresets,
      sessionSettings,
      chartSettings,
      favoriteTools: [],
      customScripts,
      drawings: [],
    };
  }, [
    layoutType,
    panes,
    syncConfig,
    indicators,
    hiddenIndicatorKeys,
    candleStyle,
    watchlist,
    watchlists,
    activeWatchlistId,
    indicatorPresets,
    sessionSettings,
    chartSettings,
    customScripts,
  ]);

  const performBackgroundAutoSave = useCallback(() => {
    const savedAt = new Date().toISOString();
    try {
      // Strictly non-sensitive workspace preferences only (never auth tokens or API keys)
      window.localStorage.setItem(
        AUTOSAVE_STORAGE_KEY,
        JSON.stringify({
          savedAt,
          layoutType,
          panes,
          syncConfig,
          indicators,
          hiddenIndicatorKeys,
          candleStyle,
          watchlist: watchlists.find((w) => w.id === 'list-1')?.symbols ?? watchlist,
          watchlists,
          activeWatchlistId,
          indicatorPresets,
          sessionSettings,
          chartSettings,
        })
      );
      setLastAutoSaveAt(savedAt);
    } catch {
      // Ignore storage quota issues
    }

    const payload = buildFirebaseWorkspacePayloadRef.current?.();
    if (firebaseUser && userDocReady && payload) {
      void saveFirebaseWorkspace(firebaseUser.uid, payload).catch(() => {});
    }
    if (user && getAccessToken() && payload) {
      const boundedJson =
        buildBoundedUiStateJson(payload.uiStateJson) ??
        payload.uiStateJson ??
        JSON.stringify({
          panes,
          syncConfig,
          indicators,
          hiddenIndicatorKeys,
          candleStyle,
          indicatorPresets,
          watchlists,
          activeWatchlistId,
          sessionSettings,
          chartSettings,
        });
      void saveUserLayout({
        id: `default-workstation:${user.id}`,
        name: 'SMC Sentinel Workstation',
        layoutType,
        configJson: boundedJson,
        sourceClientId: paperSyncClientIdRef.current,
        updatedAtMs: payload.updatedAtMs ?? Date.now(),
      }).catch(() => {});
      const primaryList1Symbols =
        watchlists.find((w) => w.id === 'list-1')?.symbols ?? payload.watchlistSymbols;
      if (primaryList1Symbols.length > 0) {
        void saveUserWatchlist(primaryList1Symbols).catch(() => {});
      }
    }
  }, [
    layoutType,
    panes,
    syncConfig,
    indicators,
    hiddenIndicatorKeys,
    candleStyle,
    watchlist,
    watchlists,
    activeWatchlistId,
    indicatorPresets,
    sessionSettings,
    chartSettings,
    user,
    firebaseUser,
    userDocReady,
  ]);

  const autoSaveFnRef = useRef(performBackgroundAutoSave);
  autoSaveFnRef.current = performBackgroundAutoSave;

  // 15-Minute Background Auto-Save Timer
  useEffect(() => {
    if (!autoSaveEnabled) return;
    const id = setInterval(() => {
      autoSaveFnRef.current();
    }, AUTOSAVE_INTERVAL_MS);
    return () => clearInterval(id);
  }, [autoSaveEnabled]);

  const handleDownloadWorkspaceBackup = useCallback(async () => {
    const payload = buildWorkspaceBackup();
    const filename = `sentinel-chart-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const res = await saveJsonBackupToDevice(payload, filename);
    return res.message;
  }, [buildWorkspaceBackup]);

  const handleRestoreWorkspaceBackup = useCallback(
    (payload: WorkspaceBackupPayload) => {
      setLayoutType(payload.layoutType);
      if (Array.isArray(payload.panes) && payload.panes.length === 4) setPanes(payload.panes);
      if (payload.syncConfig) setSyncConfig(payload.syncConfig);
      if (payload.indicators) {
        setIndicators({
          ...INITIAL_INDICATORS,
          ...payload.indicators,
          rsiConfig: normalizeRsiConfig(payload.indicators.rsiConfig),
          styles: normalizeIndicatorStyles(payload.indicators.styles),
          smc: normalizeSmcConfig(payload.indicators.smc),
          periodLevels: normalizePeriodLevelsConfig(payload.indicators.periodLevels, payload.indicators.smc),
          volumeBubbles: normalizeVolumeBubblesConfig(payload.indicators.volumeBubbles),
        });
      }
      if (Array.isArray(payload.hiddenIndicatorKeys)) {
        handleChangeHiddenIndicatorKeys(payload.hiddenIndicatorKeys);
      }
      const mergedBackupChartSettings = payload.chartSettings
        ? mergeChartSettings(payload.chartSettings)
        : null;
      if (payload.candleStyle) {
        setCandleStyle(
          upgradeLegacyCandleStyle(payload.candleStyle, payload.chartSettings?.colorDefaultsVersion)
        );
      } else if (mergedBackupChartSettings) {
        setCandleStyle({
          upColor: mergedBackupChartSettings.symbol.bodyUpColor,
          downColor: mergedBackupChartSettings.symbol.bodyDownColor,
        });
      }
      if (Array.isArray(payload.watchlists) && payload.watchlists.length > 0) {
        setWatchlists(upgradeDefaultWatchlistCollectionsIfNeeded(payload.watchlists).collections);
        if (payload.activeWatchlistId) setActiveWatchlistId(payload.activeWatchlistId);
      } else if (Array.isArray(payload.watchlist) && payload.watchlist.length > 0) {
        setWatchlists((prev) =>
          prev.map((w) => (w.id === activeWatchlistId ? { ...w, symbols: payload.watchlist } : w))
        );
      }
      if (Array.isArray(payload.indicatorPresets)) setIndicatorPresets(payload.indicatorPresets);
      if (payload.sessionSettings) setSessionSettings(payload.sessionSettings);
      if (mergedBackupChartSettings) setChartSettings(mergedBackupChartSettings);
      if (Array.isArray(payload.customScripts)) setCustomScripts(payload.customScripts);
      if (Array.isArray(payload.drawings) && payload.drawings.length > 0) {
        const grouped = new Map<string, ChartDrawing[]>();
        for (const item of payload.drawings) {
          if (!item?.symbol) continue;
          const bucket = grouped.get(item.symbol) ?? [];
          bucket.push(item);
          grouped.set(item.symbol, bucket);
        }
        for (const [sym, list] of grouped.entries()) {
          const doc = migrateLegacyChartDrawingsToVelaDoc(list);
          if (doc) {
            saveVelaDrawingsDoc(sym, doc);
            if (sym === activeSymbolRef.current) {
              drawingControllerRef.current?.fromJSON(doc);
            }
          }
        }
      }
      setSyncNotice('Workspace restored from JSON backup');
    },
    [activeWatchlistId]
  );

  const handleOpenSnapshotModal = useCallback(() => {
    void triggerHaptic('medium');
    const captured = captureActiveChartSnapshot();
    setSnapshotDataUrl(captured);
    setSnapshotModalOpen(true);
  }, [captureActiveChartSnapshot]);

  const handleSaveFirebaseUsername = useCallback(
    async (rawUsername: string | null): Promise<string | null> => {
      const fbUser = firebaseUserRef.current;
      if (!fbUser) {
        throw new Error('Sign in with Google / Firebase first to save a username.');
      }
      const saved = await saveFirebaseUsername(fbUser.uid, rawUsername);
      setFirebaseUsername(saved);
      saveCachedFirebaseUsername(fbUser.uid, saved);
      return saved;
    },
    []
  );

  useEffect(() => {
    if (prevSnapshotUsernameRef.current === firebaseUsername) return;
    prevSnapshotUsernameRef.current = firebaseUsername;
    if (!snapshotModalOpen) return;
    const refreshed = captureActiveChartSnapshot();
    if (refreshed) {
      setSnapshotDataUrl(refreshed);
    }
  }, [firebaseUsername, snapshotModalOpen, captureActiveChartSnapshot]);

  const handleApplyAiIndicatorPatch = useCallback(
    (patch: Partial<Omit<IndicatorSettings, 'smc'>> & { smcEnabled?: boolean }) => {
      setIndicators((prev) => {
        const next: IndicatorSettings = { ...prev, smc: { ...prev.smc } };
        const { smcEnabled, ...rest } = patch;
        for (const [k, v] of Object.entries(rest)) {
          if (typeof v === 'boolean' && k in next && k !== 'smc') {
            (next as unknown as Record<string, boolean>)[k] = v;
          }
        }
        if (typeof smcEnabled === 'boolean') {
          next.smc.enabled = smcEnabled;
        }
        return next;
      });
    },
    []
  );

  const handleInstallAiCustomScript = useCallback(
    (script: { name: string; sourceCode: string }) => {
      void handleSaveScript({
        name: script.name,
        sourceCode: script.sourceCode,
        enabled: true,
      });
    },
    [handleSaveScript]
  );

  // Unified cross-device UI state applicator shared by Firebase Firestore, Express /ws broadcasts, and REST login/poll
  const applyRemoteWorkspaceUi = useCallback(
    (input: {
      uiStateJson?: string | null;
      layoutType?: MultiChartLayoutType;
      activeSymbol?: string;
      activeInterval?: BybitInterval;
      watchlistSymbols?: string[];
      redFlagSymbols?: string[];
      updatedAtMs?: number;
      sourceLabel?: string;
    }) => {
      const rich = parseFirebaseUiStateJson(input.uiStateJson);
      if (
        (firebaseWorkspaceHydratedRef.current || backendUiHydratedRef.current) &&
        typeof rich?.sourceClientId === 'string' &&
        rich.sourceClientId === paperSyncClientIdRef.current
      ) {
        return;
      }

      const effectiveUpdatedAtMs =
        typeof input.updatedAtMs === 'number' && Number.isFinite(input.updatedAtMs)
          ? input.updatedAtMs
          : typeof rich?.updatedAtMs === 'number' && Number.isFinite(rich.updatedAtMs)
            ? Number(rich.updatedAtMs)
            : 0;

      const mostRecentAppliedTs = Math.max(
        lastAppliedFirebaseWsTsRef.current,
        lastAppliedBackendUiTsRef.current
      );
      if (effectiveUpdatedAtMs > 0 && mostRecentAppliedTs > 0 && effectiveUpdatedAtMs < mostRecentAppliedTs) {
        return;
      }

      const {
        applyChartState,
        remoteDesktopChartState,
        remoteMobileChartState,
      } = resolveScopedWorkspaceChartUpdate({
        rich,
        deviceKind: workspaceDeviceKind,
        activeSymbol: input.activeSymbol,
        activeInterval: input.activeInterval,
        layoutType: input.layoutType,
      });

      const sigTopLevel =
        remoteDesktopChartState ??
        normalizeScopedChartViewportState({
          activeSymbol: input.activeSymbol,
          activeInterval: input.activeInterval,
          layoutType: input.layoutType,
          activeDesktopTabId: rich?.activeDesktopTabId,
          activePaneId: rich?.activePaneId,
          panes: rich?.panes,
          desktopTabs: rich?.desktopTabs,
        });

      const fallbackSymbol = input.activeSymbol ?? sigTopLevel?.activeSymbol ?? activeSymbolRef.current;
      const fallbackInterval = input.activeInterval ?? sigTopLevel?.activeInterval ?? '15';
      const fallbackLayout = input.layoutType ?? sigTopLevel?.layoutType ?? '1x1';

      const richWatchlists =
        Array.isArray(rich?.watchlists) && rich.watchlists.length > 0
          ? (rich.watchlists as WatchlistCollection[])
          : null;
      const fallbackWatchlistSymbols =
        input.watchlistSymbols ??
        richWatchlists?.find((w) => w.id === 'list-1' || (!w.isRedFlag && w.id !== 'red'))
          ?.symbols ??
        [];
      const fallbackRedFlagSymbols =
        input.redFlagSymbols ??
        richWatchlists?.find((w) => w.isRedFlag || w.id === 'red' || w.id === 'list-red')
          ?.symbols ??
        [];

      const contentSig = buildCanonicalWorkspaceSig({
        activeSymbol: fallbackSymbol,
        activeInterval: fallbackInterval,
        layoutType: fallbackLayout,
        watchlistSymbols: fallbackWatchlistSymbols,
        redFlagSymbols: fallbackRedFlagSymbols,
        uiStateJson: input.uiStateJson ?? undefined,
      });

      if (
        contentSig === lastFirebaseWsSigRef.current &&
        contentSig === lastBackendUiSigRef.current
      ) {
        return;
      }

      if (remoteDesktopChartState) {
        remoteDesktopChartStateRef.current = remoteDesktopChartState;
      }
      if (remoteMobileChartState) {
        remoteMobileChartStateRef.current = remoteMobileChartState;
      }

      lastFirebaseWsSigRef.current = contentSig;
      lastBackendUiSigRef.current = contentSig;
      if (effectiveUpdatedAtMs > 0) {
        lastAppliedFirebaseWsTsRef.current = Math.max(
          lastAppliedFirebaseWsTsRef.current,
          effectiveUpdatedAtMs
        );
        lastAppliedBackendUiTsRef.current = Math.max(
          lastAppliedBackendUiTsRef.current,
          effectiveUpdatedAtMs
        );
      }

      // Suppress bouncing an echo write ONLY for this exact remote snapshot signature
      const suppressUntil = Date.now() + 1_300;
      suppressedRemoteFirebaseSigRef.current = contentSig;
      suppressedRemoteBackendSigRef.current = contentSig;
      suppressFirebaseWsPushUntilMsRef.current = suppressUntil;
      suppressBackendUiPushUntilMsRef.current = suppressUntil;

      let appliedDesktopTabs = false;
      if (applyChartState) {
        if (applyChartState.desktopTabs && applyChartState.desktopTabs.length > 0) {
          appliedDesktopTabs = true;
          const preliminaryTabs: DesktopChartTab[] = applyChartState.desktopTabs.map((t) => {
            const prefix = t.id === 'dtab-1' ? '' : `${t.id}-`;
            const fullPanes: ChartPaneConfig[] = t.panes.map((slot, idx) => ({
              id: `${prefix}pane-${idx + 1}`,
              symbol: slot.symbol,
              interval: slot.interval,
              chartType: slot.chartType,
            }));
            const validActivePaneId = fullPanes.some((p) => p.id === t.activePaneId)
              ? t.activePaneId
              : fullPanes[0].id;
            return {
              id: t.id,
              slot: t.slot,
              layoutType: t.layoutType,
              panes: fullPanes,
              activePaneId: validActivePaneId,
            };
          });
          const targetTabId =
            applyChartState.activeDesktopTabId &&
            preliminaryTabs.some((t) => t.id === applyChartState.activeDesktopTabId)
              ? applyChartState.activeDesktopTabId
              : preliminaryTabs[0].id;
          const restoredTabs: DesktopChartTab[] = preliminaryTabs.map((t) => {
            if (
              t.id === targetTabId &&
              applyChartState.activePaneId &&
              t.panes.some((p) => p.id === applyChartState.activePaneId)
            ) {
              return { ...t, activePaneId: applyChartState.activePaneId };
            }
            return t;
          });
          activeDesktopTabIdRef.current = targetTabId;
          setDesktopTabs((prev) =>
            JSON.stringify(prev) === JSON.stringify(restoredTabs) ? prev : restoredTabs
          );
          setActiveDesktopTabId((prev) => (prev === targetTabId ? prev : targetTabId));
        } else {
          if (applyChartState.panes) {
            const scopedPanes = applyChartState.panes;
            setPanes((prev) =>
              prev.map((p, idx) => ({
                ...p,
                symbol: scopedPanes[idx].symbol,
                interval: scopedPanes[idx].interval,
                chartType: scopedPanes[idx].chartType,
              }))
            );
          } else {
            setPanes((prev) =>
              prev.map((p, idx) =>
                idx === 0
                  ? {
                      ...p,
                      symbol: applyChartState.activeSymbol,
                      interval: applyChartState.activeInterval,
                    }
                  : p
              )
            );
          }
          if (applyChartState.activePaneId) {
            const nextPaneId = applyChartState.activePaneId;
            setActivePaneId(nextPaneId);
          }
        }
      }

      if (rich) {

        if (typeof rich.rightSidebarOpen === 'boolean') {
          setRightSidebarOpen((prev) =>
            prev === rich.rightSidebarOpen ? prev : (rich.rightSidebarOpen as boolean)
          );
        }
        if (
          typeof rich.rightTab === 'string' &&
          ['watchlist', 'trade', 'auto-trade', 'alerts', 'notes', 'objects', 'presets'].includes(
            rich.rightTab
          )
        ) {
          setRightTab((prev) => (prev === rich.rightTab ? prev : (rich.rightTab as RightTab)));
        }
        if (typeof rich.bottomDrawerOpen === 'boolean') {
          setBottomDrawerOpen((prev) =>
            prev === rich.bottomDrawerOpen ? prev : (rich.bottomDrawerOpen as boolean)
          );
        }
        if (
          typeof rich.bottomTab === 'string' &&
          ['paper', 'alerts', 'replay', 'alert_logs', 'backtest', 'scripts', 'notes'].includes(
            rich.bottomTab
          )
        ) {
          setBottomTab((prev) =>
            prev === rich.bottomTab ? prev : (rich.bottomTab as BottomDrawerTab)
          );
        }
        if (typeof rich.showFloatingFavoritesDesktop === 'boolean') {
          setShowFloatingFavoritesDesktop((prev) =>
            prev === rich.showFloatingFavoritesDesktop
              ? prev
              : (rich.showFloatingFavoritesDesktop as boolean)
          );
        }
        if (typeof rich.showFloatingFavoritesMobile === 'boolean') {
          setShowFloatingFavoritesMobile((prev) =>
            prev === rich.showFloatingFavoritesMobile
              ? prev
              : (rich.showFloatingFavoritesMobile as boolean)
          );
        }
        if (rich.syncConfig && typeof rich.syncConfig === 'object') {
          const nextSync = rich.syncConfig as LayoutSyncConfig;
          setSyncConfig((prev) =>
            JSON.stringify(prev) === JSON.stringify(nextSync) ? prev : nextSync
          );
        }
        if (rich.indicators && typeof rich.indicators === 'object') {
          const incomingInd = rich.indicators as Partial<IndicatorSettings>;
          const nextInd: IndicatorSettings = {
            ...INITIAL_INDICATORS,
            ...incomingInd,
            rsiConfig: normalizeRsiConfig(incomingInd.rsiConfig),
            styles: normalizeIndicatorStyles(incomingInd.styles),
            smc: normalizeSmcConfig(incomingInd.smc),
            periodLevels: normalizePeriodLevelsConfig(incomingInd.periodLevels, incomingInd.smc),
            volumeBubbles: normalizeVolumeBubblesConfig(incomingInd.volumeBubbles),
          };
          setIndicators((prev) =>
            JSON.stringify(prev) === JSON.stringify(nextInd) ? prev : nextInd
          );
        }
        if (Array.isArray(rich.hiddenIndicatorKeys)) {
          handleChangeHiddenIndicatorKeys(rich.hiddenIndicatorKeys);
        }
        if (rich.candleStyle && typeof rich.candleStyle === 'object') {
          const remoteChartSettings =
            rich.chartSettings && typeof rich.chartSettings === 'object'
              ? (rich.chartSettings as Partial<ChartSettings>)
              : undefined;
          const nextStyle = upgradeLegacyCandleStyle(
            rich.candleStyle as CandleStyleConfig,
            remoteChartSettings?.colorDefaultsVersion
          );
          setCandleStyle((prev) =>
            JSON.stringify(prev) === JSON.stringify(nextStyle) ? prev : nextStyle
          );
        }
        if (Array.isArray(rich.indicatorPresets)) {
          const nextPresets = rich.indicatorPresets as IndicatorPreset[];
          setIndicatorPresets((prev) =>
            JSON.stringify(prev) === JSON.stringify(nextPresets) ? prev : nextPresets
          );
        }
        const allowRemoteWatchlists =
          lastLocalWatchlistTsRef.current === 0 ||
          effectiveUpdatedAtMs >= lastLocalWatchlistTsRef.current;
        if (allowRemoteWatchlists) {
          if (Array.isArray(rich.watchlists) && rich.watchlists.length > 0) {
            const nextWl = upgradeDefaultWatchlistCollectionsIfNeeded(
              rich.watchlists as WatchlistCollection[]
            ).collections;
            setWatchlists((prev) =>
              JSON.stringify(prev) === JSON.stringify(nextWl) ? prev : nextWl
            );
            if (typeof rich.activeWatchlistId === 'string' && rich.activeWatchlistId) {
              setActiveWatchlistId((prev) =>
                prev === rich.activeWatchlistId ? prev : (rich.activeWatchlistId as string)
              );
            }
            if (effectiveUpdatedAtMs > 0) {
              lastLocalWatchlistTsRef.current = effectiveUpdatedAtMs;
              saveWatchlistsUpdatedAtMs(effectiveUpdatedAtMs);
            }
          } else if (
            (input.watchlistSymbols && input.watchlistSymbols.length > 0) ||
            (input.redFlagSymbols && input.redFlagSymbols.length > 0)
          ) {
            setWatchlists((prev) => {
              const mapped = prev.map((w) => {
                if (w.id === 'list-1' && input.watchlistSymbols && input.watchlistSymbols.length > 0) {
                  return {
                    ...w,
                    symbols: upgradeDefaultWatchlistSymbolsIfNeeded(input.watchlistSymbols).symbols,
                  };
                }
                if (
                  (w.isRedFlag || w.id === 'red' || w.id === 'list-red') &&
                  input.redFlagSymbols
                ) {
                  return { ...w, symbols: input.redFlagSymbols };
                }
                return w;
              });
              const nextWl = upgradeDefaultWatchlistCollectionsIfNeeded(mapped).collections;
              return JSON.stringify(prev) === JSON.stringify(nextWl) ? prev : nextWl;
            });
            if (effectiveUpdatedAtMs > 0) {
              lastLocalWatchlistTsRef.current = effectiveUpdatedAtMs;
              saveWatchlistsUpdatedAtMs(effectiveUpdatedAtMs);
            }
          }
        }
        if (rich.sessionSettings && typeof rich.sessionSettings === 'object') {
          const ss = rich.sessionSettings as Partial<TradingSessionSettings>;
          const nextSession: TradingSessionSettings = {
            showClock: typeof ss.showClock === 'boolean' ? ss.showClock : true,
            showSessionBoxes: Boolean(ss.showSessionBoxes),
          };
          setSessionSettings((prev) =>
            JSON.stringify(prev) === JSON.stringify(nextSession) ? prev : nextSession
          );
        }
        if (rich.chartSettings && typeof rich.chartSettings === 'object') {
          const nextChartSettings = mergeChartSettings(rich.chartSettings as Partial<ChartSettings>);
          setChartSettings((prev) =>
            JSON.stringify(prev) === JSON.stringify(nextChartSettings) ? prev : nextChartSettings
          );
        }
        if (Array.isArray(rich.favoriteTimeframes) && rich.favoriteTimeframes.length > 0) {
          const nextFavTf = rich.favoriteTimeframes as BybitInterval[];
          setFavoriteTimeframes((prev) =>
            JSON.stringify(prev) === JSON.stringify(nextFavTf) ? prev : nextFavTf
          );
        }
        if (rich.paperAccount && typeof rich.paperAccount === 'object') {
          const incomingPaper = sanitizePaperAccountState(rich.paperAccount);
          const fbUid = firebaseUserRef.current?.uid ?? null;
          const backendUserId = paperAccountUserIdRef.current;
          const storageOwner = resolvePaperAccountStorageOwner(backendUserId, fbUid);

          if (
            fbUid &&
            (hasPaperAccountActivity(incomingPaper) ||
              (incomingPaper.updatedAt ?? 0) > 0 ||
              (incomingPaper.resetAt ?? 0) > 0)
          ) {
            const prevPending = pendingFirebasePaperRef.current;
            const incomingResetAt = incomingPaper.resetAt ?? 0;
            const prevPendingResetAt = prevPending?.state.resetAt ?? 0;
            if (
              !prevPending ||
              prevPending.uid !== fbUid ||
              incomingResetAt > prevPendingResetAt ||
              (incomingResetAt === prevPendingResetAt &&
                ((incomingPaper.updatedAt ?? 0) >= (prevPending.state.updatedAt ?? 0) ||
                  (!hasPaperAccountActivity(prevPending.state) &&
                    hasPaperAccountActivity(incomingPaper))))
            ) {
              pendingFirebasePaperRef.current = { uid: fbUid, state: incomingPaper };
            }
          }

          if (storageOwner) {
            const curPaper = paperAccountRef.current;
            const curResetAt = curPaper.resetAt ?? 0;
            const incomingResetAt = incomingPaper.resetAt ?? 0;
            if (
              incomingResetAt > curResetAt ||
              !(
                paperResetPendingCloudRef.current &&
                isBlankResetPaperAccount(curPaper)
              )
            ) {
              if (incomingResetAt > curResetAt) {
                paperResetPendingCloudRef.current = false;
              }
              const merged = resolveMergedPaperAccount(curPaper, incomingPaper);
              const mergedSig = paperAccountContentSig(merged.state);
              if (mergedSig !== paperAccountContentSig(curPaper)) {
                lastSyncedPaperSigRef.current = merged.shouldPushLocalToCloud
                  ? ''
                  : mergedSig;
                savePaperAccount(merged.state, storageOwner);
                paperAccountRef.current = merged.state;
                setPaperAccount(merged.state);
              }
            }
          }
        }
        if (
          rich.smcConfigEpoch === SMC_JSON_REPLACEMENT_EPOCH &&
          Array.isArray(rich.smcRules) &&
          rich.smcRules.length > 0
        ) {
          const rawIncomingRules = dedupeSmcSentinelRules(
            (rich.smcRules as SmcSentinelAlertRule[])
              .map((r) => normalizeSmcSentinelRule(r))
              .filter((r): r is SmcSentinelAlertRule => r !== null)
          );
          const incomingRules =
            rawIncomingRules.length > 0
              ? upgradeDefaultSmcRulesIfNeeded(rawIncomingRules).rules
              : (rich.smcRules as SmcSentinelAlertRule[]);
          const currentRules = loadSmcSentinelRules();
          const maxRuleUpdatedAt = (list: SmcSentinelAlertRule[]) =>
            list.reduce((m, r) => (typeof r.updatedAt === 'number' && r.updatedAt > m ? r.updatedAt : m), 0);
          const incomingMaxTs = maxRuleUpdatedAt(incomingRules);
          const currentMaxTs = maxRuleUpdatedAt(currentRules);
          const rulesChanged =
            JSON.stringify(incomingRules) !== JSON.stringify(currentRules);
          const shouldApplyIncomingRules =
            rulesChanged && (incomingMaxTs >= currentMaxTs || currentRules.length === 0);
          let wlChanged = false;
          let nextWl = loadAlertsWatchlist();
          if (Array.isArray(rich.smcWatchlist)) {
            const cleanedWl = (rich.smcWatchlist as unknown[])
              .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
              .map((s) => s.trim().toUpperCase());
            const dedupedWl = Array.from(new Set(cleanedWl));
            const incomingWl =
              dedupedWl.length > 0
                ? upgradeDefaultAlertsWatchlistIfNeeded(dedupedWl).watchlist
                : (rich.smcWatchlist as string[]);
            const currentWl = loadAlertsWatchlist();
            wlChanged = JSON.stringify(incomingWl) !== JSON.stringify(currentWl);
            if (wlChanged && incomingMaxTs >= currentMaxTs) {
              saveAlertsWatchlist(incomingWl);
              nextWl = incomingWl;
            } else {
              wlChanged = false;
            }
          }
          if (shouldApplyIncomingRules) {
            saveSmcSentinelRules(incomingRules);
          }
          if (shouldApplyIncomingRules || wlChanged) {
            setSmcConfigSyncVersion((v) => v + 1);
            if (getAccessToken()) {
              void saveSmcEventConfig({
                rules: shouldApplyIncomingRules ? incomingRules : currentRules,
                watchlist: nextWl,
              }).catch(() => {});
            }
          }
        }
        const currentLocalTemplates = normalizeVelaToolTemplatesMap(loadVelaToolTemplates() ?? {});
        const hasLocalTemplates = Object.keys(currentLocalTemplates).length > 0;
        const hasIncomingTemplatesField =
          'drawingTemplates' in rich &&
          Boolean(rich.drawingTemplates) &&
          typeof rich.drawingTemplates === 'object' &&
          !Array.isArray(rich.drawingTemplates);
        if (hasIncomingTemplatesField) {
          hasRemoteDrawingTemplatesRef.current = true;
          const incomingTemplates = normalizeVelaToolTemplatesMap(rich.drawingTemplates);
          const isFirstHydration = !drawingTemplatesHydratedRef.current;
          drawingTemplatesHydratedRef.current = true;

          // On first hydration, union remote + local (remote wins on same-name collision)
          // so pre-existing Desktop templates are never wiped if an empty Mobile device wrote first.
          const nextTemplates: VelaToolTemplatesMap =
            isFirstHydration && hasLocalTemplates
              ? mergeDrawingTemplatesUnion(incomingTemplates, currentLocalTemplates)
              : incomingTemplates;

          const currentSig = JSON.stringify(currentLocalTemplates);
          const nextSig = JSON.stringify(nextTemplates);
          if (nextSig !== currentSig) {
            saveVelaToolTemplates(nextTemplates);
            window.dispatchEvent(
              new CustomEvent('sentinel:vela-templates-updated', {
                detail: { paneId: 'cloud-sync', source: 'cloud-sync', templates: nextTemplates },
              })
            );
          }
          if (isFirstHydration && nextSig !== JSON.stringify(incomingTemplates)) {
            if (legacyTemplatesPushTimerRef.current) clearTimeout(legacyTemplatesPushTimerRef.current);
            legacyTemplatesPushTimerRef.current = setTimeout(() => {
              hasLocalDrawingTemplatesMutationRef.current = true;
              setDrawingTemplatesSyncVersion((v) => v + 1);
            }, 1450);
          }
        } else if (hasLocalTemplates) {
          // Legacy cloud doc created before drawingTemplates sync existed: preserve local templates and upload them
          drawingTemplatesHydratedRef.current = true;
          if (legacyTemplatesPushTimerRef.current) clearTimeout(legacyTemplatesPushTimerRef.current);
          legacyTemplatesPushTimerRef.current = setTimeout(() => {
            hasLocalDrawingTemplatesMutationRef.current = true;
            setDrawingTemplatesSyncVersion((v) => v + 1);
          }, 1450);
        }
      } else {
        if (
          (lastLocalWatchlistTsRef.current === 0 ||
            effectiveUpdatedAtMs >= lastLocalWatchlistTsRef.current) &&
          ((input.watchlistSymbols && input.watchlistSymbols.length > 0) ||
            (input.redFlagSymbols && input.redFlagSymbols.length > 0))
        ) {
          setWatchlists((prev) => {
            const mapped = prev.map((w) => {
              if (w.id === 'list-1' && input.watchlistSymbols && input.watchlistSymbols.length > 0) {
                return {
                  ...w,
                  symbols: upgradeDefaultWatchlistSymbolsIfNeeded(input.watchlistSymbols).symbols,
                };
              }
              if (
                (w.isRedFlag || w.id === 'red' || w.id === 'list-red') &&
                input.redFlagSymbols
              ) {
                return { ...w, symbols: input.redFlagSymbols };
              }
              return w;
            });
            const nextWl = upgradeDefaultWatchlistCollectionsIfNeeded(mapped).collections;
            return JSON.stringify(prev) === JSON.stringify(nextWl) ? prev : nextWl;
          });
          if (effectiveUpdatedAtMs > 0) {
            lastLocalWatchlistTsRef.current = effectiveUpdatedAtMs;
            saveWatchlistsUpdatedAtMs(effectiveUpdatedAtMs);
          }
        }
      }

      if (applyChartState && !appliedDesktopTabs) {
        setLayoutType(applyChartState.layoutType);
      }
      if (input.sourceLabel) {
        setSyncNotice((prev) => (prev === input.sourceLabel ? prev : input.sourceLabel!));
      }
    },
    [workspaceDeviceKind, handleChangeHiddenIndicatorKeys]
  );

  applyRemoteWorkspaceUiRef.current = applyRemoteWorkspaceUi;

  // Auth & Full Cloud Workspace Hydration (+ WS session binding for live alert push)
  const handleAuthenticated = async (
    auth: AuthResponse,
    options?: { isRestore?: boolean; isFirebaseBridge?: boolean }
  ) => {
    const targetUserId = auth.user.id;
    const stablePaperOwner = resolvePaperAccountStorageOwner(
      targetUserId,
      firebaseUserRef.current?.uid
    );
    if (paperAccountUserIdRef.current !== targetUserId) {
      const prevOwnerId = paperAccountUserIdRef.current;
      const inMemoryBeforeAuth = paperAccountRef.current;
      const isSameUserTransition =
        prevOwnerId === null ||
        prevOwnerId === firebaseUserRef.current?.uid ||
        prevOwnerId === targetUserId;
      if (!isSameUserTransition) {
        if (paperCloudPushTimerRef.current) {
          clearTimeout(paperCloudPushTimerRef.current);
          paperCloudPushTimerRef.current = null;
        }
        paperCloudPushFirstQueuedAtRef.current = 0;
        pendingPaperPushRef.current = null;
      }
      paperAccountUserIdRef.current = targetUserId;
      paperCloudHydratedRef.current = false;
      paperCandleReconciledSymbolsRef.current.clear();
      paperExplicitlyResetRef.current = false;
      paperResetPendingCloudRef.current = false;
      lastSyncedPaperSigRef.current = '';
      prevPaperFillSnapshotRef.current = null;
      seenLocalPaperFillIdsRef.current.clear();
      let scopedLocal = loadPaperAccount(stablePaperOwner);
      if (!hasPaperAccountActivity(scopedLocal) && stablePaperOwner !== targetUserId) {
        const legacyLocal = loadPaperAccount(targetUserId);
        if (hasPaperAccountActivity(legacyLocal) || (legacyLocal.updatedAt ?? 0) > (scopedLocal.updatedAt ?? 0)) {
          scopedLocal = legacyLocal;
        }
      }
      const pendingFb = pendingFirebasePaperRef.current;
      if (pendingFb && firebaseUserRef.current?.uid === pendingFb.uid) {
        scopedLocal = resolveMergedPaperAccount(scopedLocal, pendingFb.state).state;
      }
      if (
        isSameUserTransition &&
        (hasPaperAccountActivity(inMemoryBeforeAuth) || (inMemoryBeforeAuth.updatedAt ?? 0) > 0)
      ) {
        scopedLocal = resolveMergedPaperAccount(scopedLocal, inMemoryBeforeAuth).state;
      }
      paperAccountRef.current = scopedLocal;
      setPaperAccount(scopedLocal);
    }
    setAccessToken(auth.token);
    setUser(auth.user);
    void saveNativeAuthToken(auth.token);
    void syncAndroidBackgroundAlertPoller(true, auth.token);
    if (isNativeAndroid()) {
      void requestDeviceNotificationPermission().catch(() => {});
    }
    try {
      wsRef.current?.authenticate(auth.token);
    } catch {
      // Keep session alive even if socket reconnect is pending
    }

    try {
      const [ws, notif] = await Promise.all([
        fetchUserWorkspace(),
        fetchNotificationSettings().catch(() => null),
      ]);

      if (notif) {
        setNotificationSettings(notif);
        // Auto-register Android FCM push token & native notification permission on native Capacitor Android builds
        if (isNativeAndroid()) {
          void registerAndroidFcmPush((token) => {
            if (token && token !== notif.fcmToken) {
              void saveNotificationSettings({
                fcmToken: token,
                platform: 'android',
              })
                .then(setNotificationSettings)
                .catch(() => {});
            }
          }).catch(() => {});
        } else if (isWebPushSupported() && Notification.permission === 'granted') {
          // Silently sync browser/PWA background Web Push subscription on login
          void registerWebPushSubscription({
            fetchPublicKey: fetchVapidPublicKey,
            saveSubscription: saveWebPushSubscription,
            requestPermission: false,
          })
            .then((res) => {
              if (res.subscribed && typeof res.subscriptionCount === 'number') {
                setNotificationSettings((prev) => ({
                  ...prev,
                  webPushConfigured: true,
                  webPushSubscriptionCount: res.subscriptionCount,
                }));
              }
            })
            .catch(() => {});
        }
      }

      if (Array.isArray(ws?.layouts) && ws.layouts.length > 0) {
        const latest = ws.layouts[0];
        if (latest) {
          applyRemoteWorkspaceUi({
            uiStateJson: latest.configJson,
            layoutType: latest.layoutType,
            watchlistSymbols:
              Array.isArray(ws?.watchlist?.symbols) && ws.watchlist.symbols.length > 0
                ? upgradeDefaultWatchlistSymbolsIfNeeded(ws.watchlist.symbols).symbols
                : undefined,
            updatedAtMs: Date.parse(latest.updatedAt) || undefined,
          });
        }
      } else {
        if (Array.isArray(ws?.watchlist?.symbols) && ws.watchlist.symbols.length > 0) {
          const nextSymbols = upgradeDefaultWatchlistSymbolsIfNeeded(ws.watchlist.symbols).symbols;
          setWatchlists((prev) => {
            const mapped = prev.map((w) => (w.id === 'list-1' ? { ...w, symbols: nextSymbols } : w));
            const nextWl = upgradeDefaultWatchlistCollectionsIfNeeded(mapped).collections;
            return JSON.stringify(prev) === JSON.stringify(nextWl) ? prev : nextWl;
          });
        }
        if (buildFirebaseWorkspacePayloadRef.current) {
          // First time this account connects to backend: seed current workspace layout immediately
          const seedPayload = buildFirebaseWorkspacePayloadRef.current();
          const sig = buildCanonicalWorkspaceSig(seedPayload);
          lastBackendUiSigRef.current = sig;
          lastAppliedBackendUiTsRef.current = seedPayload.updatedAtMs ?? Date.now();
          const boundedJson =
            buildBoundedUiStateJson(seedPayload.uiStateJson) ?? seedPayload.uiStateJson;
          if (boundedJson) {
            void saveUserLayout({
              id: `default-workstation:${auth.user.id}`,
              name: 'SMC Sentinel Workstation',
              layoutType: seedPayload.layoutType,
              configJson: boundedJson,
              sourceClientId: paperSyncClientIdRef.current,
              updatedAtMs: seedPayload.updatedAtMs ?? Date.now(),
            }).catch(() => {});
          }
        }
      }
      backendUiHydratedRef.current = true;
      setBackendUiHydrated(true);

      if (Array.isArray(ws?.drawings) && ws.drawings.length > 0) {
        const grouped = new Map<string, ChartDrawing[]>();
        for (const rec of ws.drawings) {
          try {
            const payload = JSON.parse(rec.payloadJson) as {
              points?: DrawingPoint[];
              color?: string;
              lineStyle?: DrawingLineStyle;
              label?: string;
              fibLevels?: number[];
              profitColor?: string;
              stopColor?: string;
              accountSize?: number;
              riskPct?: number;
            };
            const legacyItem: ChartDrawing = {
              id: rec.id,
              symbol: rec.symbol,
              timeframe: rec.timeframe,
              toolType: rec.toolType as ChartDrawing['toolType'],
              points: Array.isArray(payload.points) ? payload.points : [],
              color: payload.color ?? '#2962FF',
              lineStyle: payload.lineStyle,
              label: payload.label,
              fibLevels: payload.fibLevels,
              profitColor: payload.profitColor,
              stopColor: payload.stopColor,
              accountSize: payload.accountSize,
              riskPct: payload.riskPct,
              visible: rec.visible,
              locked: rec.locked,
              updatedAt: rec.updatedAt,
            };
            const bucket = grouped.get(rec.symbol) ?? [];
            bucket.push(legacyItem);
            grouped.set(rec.symbol, bucket);
          } catch {
            // Skip invalid drawing row
          }
        }
        for (const [sym, list] of grouped.entries()) {
          try {
            const existingDoc = loadVelaDrawingsDoc(sym);
            if (existingDoc && Array.isArray(existingDoc.drawings) && existingDoc.drawings.length > 0) {
              continue;
            }
            const doc = migrateLegacyChartDrawingsToVelaDoc(list);
            if (doc) {
              saveVelaDrawingsDoc(sym, doc, { silent: true, source: 'legacy-ws-import' });
            }
          } catch {
            // Skip broken drawing import for single symbol
          }
        }
      }
      if (ws?.velaDrawings?.drawingsBySymbolJson) {
        applyRemoteDrawingsRef.current?.({
          drawingsBySymbolJson: ws.velaDrawings.drawingsBySymbolJson,
          updatedAtMs:
            typeof ws.velaDrawings.updatedAt === 'number' && Number.isFinite(ws.velaDrawings.updatedAt)
              ? ws.velaDrawings.updatedAt
              : 0,
          sourceClientId: ws.velaDrawings.sourceClientId,
          transport: 'backend',
          isInitialHydration: !backendDrawingsHydratedRef.current,
        });
      } else {
        const wasBackendDrawingsHydrated = backendDrawingsHydratedRef.current;
        backendDrawingsHydratedRef.current = true;
        if (!wasBackendDrawingsHydrated) {
          const localSyncMap = loadVelaDrawingsSyncMap();
          if (Object.keys(localSyncMap).length > 0) {
            scheduleDrawingsPushRef.current?.(200);
          }
          reconcileAutoTradeDrawingsFromLogsRef.current?.();
        }
      }
      if (Array.isArray(ws?.scripts) && ws.scripts.length > 0) setCustomScripts(ws.scripts);
      if (!firebaseUser || !userDocReady) {
        if (Array.isArray(ws?.notes)) setNotes(ws.notes);
      }
      if (Array.isArray(ws?.alerts)) {
        backendAlertIdsRef.current = new Set(ws.alerts.map((a) => a.id));
        backendAlertsHydratedRef.current = true;
        const includeFirestoreOnly = Boolean(firebaseUserRef.current && userDocReadyRef.current);
        const preview = mergeBackendAlertsSnapshot(
          alertsRef.current,
          ws.alerts,
          includeFirestoreOnly
        );
        for (const rule of ws.alerts) {
          if (rule.active) {
            disarmedOnceAlertIdsRef.current.delete(rule.id);
          }
        }
        for (const id of preview.disarmedOnceIds) {
          disarmedOnceAlertIdsRef.current.add(id);
        }
        setAlerts((prev) => {
          const mergedRes = mergeBackendAlertsSnapshot(prev, ws.alerts, includeFirestoreOnly);
          return JSON.stringify(prev) === JSON.stringify(mergedRes.next) ? prev : mergedRes.next;
        });
        if (preview.staleActiveCloudIds.length > 0) {
          syncDisarmedAlertsToFirebaseRef.current(preview.staleActiveCloudIds);
        }
        if (includeFirestoreOnly) {
          syncOrphanedAlertsToBackendRef.current(preview.next);
        }
      }
      if (Array.isArray(ws?.alertLogs)) {
        setAlertLogs(ws.alertLogs);
        const prevWatermarkMs = lastSeenAlertMsRef.current;
        if (prevWatermarkMs > 0) {
          const unseen = ws.alertLogs
            .filter((log) => {
              if (log.message.startsWith('[TEST]')) return false;
              const ts = Date.parse(log.triggeredAt);
              return Number.isFinite(ts) && ts > prevWatermarkMs;
            })
            .slice(0, 3)
            .reverse();
          for (const unseenLog of unseen) {
            pushAlertToast(unseenLog);
          }
        }
        const newestIso = ws.alertLogs[0]?.triggeredAt;
        if (newestIso) {
          updateLastSeenAlertWatermark(newestIso);
        } else if (prevWatermarkMs === 0) {
          updateLastSeenAlertWatermark();
        }
      }
      if (
        ws?.smcEventConfig &&
        (ws.smcEventConfig.rules.length > 0 || ws.smcEventConfig.watchlist.length > 0)
      ) {
        const rawRules =
          ws.smcEventConfig.rules.length > 0
            ? dedupeSmcSentinelRules(ws.smcEventConfig.rules)
            : loadSmcSentinelRules();
        const rawWl =
          ws.smcEventConfig.watchlist.length > 0
            ? Array.from(new Set(ws.smcEventConfig.watchlist.map((s) => s.trim().toUpperCase()).filter(Boolean)))
            : loadAlertsWatchlist();
        const { rules: finalRules, upgraded: rulesUpgraded } =
          upgradeDefaultSmcRulesIfNeeded(rawRules);
        const { watchlist: finalWl, upgraded: wlUpgraded } =
          upgradeDefaultAlertsWatchlistIfNeeded(rawWl);

        saveSmcSentinelRules(finalRules);
        saveAlertsWatchlist(finalWl);
        setSmcConfigSyncVersion((v) => v + 1);

        if (
          rulesUpgraded ||
          wlUpgraded ||
          rawRules.length !== ws.smcEventConfig.rules.length
        ) {
          void saveSmcEventConfig({
            rules: finalRules,
            watchlist: finalWl,
          }).catch(() => {});
        }
      } else {
        // First cloud sync for this account: upload local SMC Sentinel rules & alerts watchlist so 24/7 worker activates immediately
        void saveSmcEventConfig({
          rules: loadSmcSentinelRules(),
          watchlist: loadAlertsWatchlist(),
        }).catch(() => {});
      }

      // Hydrate & reconcile cross-device Paper Trading account across immutable local scope, Firestore snapshot, and backend SQLite
      if (paperAccountUserIdRef.current !== targetUserId) return;
      const hydratedFbUid = firebaseUserRef.current?.uid ?? null;
      const hydratedOwner = resolvePaperAccountStorageOwner(targetUserId, hydratedFbUid);
      let baseLocalPaper = loadPaperAccount(hydratedOwner);
      if (
        !hasPaperAccountActivity(baseLocalPaper) &&
        (baseLocalPaper.resetAt ?? 0) === 0 &&
        (baseLocalPaper.updatedAt ?? 0) === 0 &&
        hydratedOwner !== targetUserId
      ) {
        const legacyUserPaper = loadPaperAccount(targetUserId);
        if (
          hasPaperAccountActivity(legacyUserPaper) ||
          (legacyUserPaper.resetAt ?? 0) > 0 ||
          (legacyUserPaper.updatedAt ?? 0) > (baseLocalPaper.updatedAt ?? 0)
        ) {
          baseLocalPaper = legacyUserPaper;
        }
      }
      const pendingFbPaper = pendingFirebasePaperRef.current;
      if (pendingFbPaper && hydratedFbUid === pendingFbPaper.uid) {
        baseLocalPaper = resolveMergedPaperAccount(baseLocalPaper, pendingFbPaper.state).state;
      }
      if (
        paperAccountRef.current &&
        (hasPaperAccountActivity(paperAccountRef.current) ||
          (paperAccountRef.current.resetAt ?? 0) > 0)
      ) {
        baseLocalPaper = resolveMergedPaperAccount(baseLocalPaper, paperAccountRef.current).state;
      }
      const remoteWsPaper = ws?.paperAccount ?? null;
      const mergedPaper = resolveMergedPaperAccount(baseLocalPaper, remoteWsPaper);
      const mergedSig = paperAccountContentSig(mergedPaper.state);
      lastSyncedPaperSigRef.current = mergedSig;
      paperCloudHydratedRef.current = true;
      if (
        hasPaperAccountActivity(mergedPaper.state) ||
        (mergedPaper.state.updatedAt ?? 0) > 0 ||
        (mergedPaper.state.resetAt ?? 0) > 0
      ) {
        savePaperAccount(mergedPaper.state, hydratedOwner);
      }
      if (mergedSig !== paperAccountContentSig(paperAccountRef.current)) {
        paperAccountRef.current = mergedPaper.state;
        setPaperAccount(mergedPaper.state);
      }
      if (mergedPaper.shouldPushLocalToCloud) {
        const shouldSendReset =
          isBlankResetPaperAccount(mergedPaper.state) &&
          (mergedPaper.state.resetAt ?? 0) > (remoteWsPaper?.resetAt ?? 0);
        void savePaperAccountCloud(
          mergedPaper.state,
          paperSyncClientIdRef.current,
          shouldSendReset ? { reset: true } : undefined
        ).catch(() => {});
      }

      // Hydrate & reconcile cross-device Auto Trade armed state, settings, and logs
      if (ws?.autoTradeState) {
        applyRemoteAutoTradeStateRef.current?.(ws.autoTradeState, {
          isInitialHydration: true,
        });
      } else if (
        autoTradeConfigRef.current.enabled ||
        autoTradeLogsRef.current.length > 0 ||
        autoTradeUpdatedAtRef.current > 0
      ) {
        const seedTs = Math.max(Date.now(), autoTradeUpdatedAtRef.current);
        autoTradeUpdatedAtRef.current = seedTs;
        saveAutoTradeUpdatedAtMs(seedTs);
        pushAutoTradeStateToCloud(autoTradeConfigRef.current, autoTradeLogsRef.current, seedTs);
      }
    } catch {
      if (paperAccountUserIdRef.current === targetUserId) {
        paperCloudHydratedRef.current = true;
      }
      backendUiHydratedRef.current = true;
      setBackendUiHydrated(true);
    }
  };

  const handleAuthenticatedRef = useRef(handleAuthenticated);
  handleAuthenticatedRef.current = handleAuthenticated;

  const handleCloseAuthModal = useCallback(() => {
    setAuthModalOpen(false);
  }, []);

  const handleModalAuthenticated = useCallback((auth: AuthResponse) => {
    void handleAuthenticatedRef.current(auth);
  }, []);

  const buildFirebaseWorkspacePayload = useCallback((): FirebaseWorkspaceData => {
    const primarySymbols =
      watchlists.find((w) => w.id === 'list-1' || (!w.isRedFlag && w.id !== 'red'))?.symbols ?? [];
    const redSymbols =
      watchlists.find((w) => w.isRedFlag || w.id === 'red' || w.id === 'list-red')?.symbols ?? [];
    const syncedPanes =
      normalizeWorkspacePanesForSync(panes) ??
      panes.map((p) => ({
        symbol: p.symbol,
        interval: p.interval,
        chartType: p.chartType,
      }));
    const syncedDesktopTabs = normalizeDesktopTabsForSync(desktopTabs);
    const localChartState: ScopedChartViewportState = {
      activeSymbol,
      activeInterval: activePane.interval,
      layoutType,
      activeDesktopTabId,
      activePaneId,
      panes: syncedPanes,
      ...(syncedDesktopTabs ? { desktopTabs: syncedDesktopTabs } : {}),
    };
    const desktopChartState =
      workspaceDeviceKind === 'desktop'
        ? localChartState
        : (remoteDesktopChartStateRef.current ?? undefined);
    const mobileChartState =
      workspaceDeviceKind === 'mobile'
        ? localChartState
        : (remoteMobileChartStateRef.current ?? undefined);
    const primaryTopLevel =
      workspaceDeviceKind === 'desktop'
        ? localChartState
        : (desktopChartState ?? localChartState);
    const nowMs = Date.now();
    void drawingTemplatesSyncVersion;
    const localDrawingTemplates = normalizeVelaToolTemplatesMap(loadVelaToolTemplates() ?? {});
    const includeDrawingTemplates =
      Object.keys(localDrawingTemplates).length > 0 ||
      hasLocalDrawingTemplatesMutationRef.current ||
      hasRemoteDrawingTemplatesRef.current;
    const uiStateJson = JSON.stringify({
      sourceDevice: workspaceDeviceKind,
      ...(desktopChartState ? { desktopChartState } : {}),
      ...(mobileChartState ? { mobileChartState } : {}),
      panes: primaryTopLevel.panes ?? syncedPanes,
      desktopTabs: primaryTopLevel.desktopTabs ?? syncedDesktopTabs ?? undefined,
      activeDesktopTabId: primaryTopLevel.activeDesktopTabId ?? activeDesktopTabId,
      activePaneId: primaryTopLevel.activePaneId ?? activePaneId,
      rightSidebarOpen,
      rightTab,
      bottomDrawerOpen,
      bottomTab,
      showFloatingFavoritesDesktop,
      showFloatingFavoritesMobile,
      syncConfig,
      indicators,
      hiddenIndicatorKeys,
      candleStyle,
      indicatorPresets,
      watchlists,
      activeWatchlistId,
      sessionSettings,
      chartSettings,
      favoriteTimeframes,
      ...(paperAccountUserIdRef.current &&
      paperAccountUserIdRef.current === user?.id &&
      (!firebaseUserRef.current || firebaseWorkspaceHydratedRef.current) &&
      shouldPersistPaperToWorkspace(
        paperAccount,
        paperCloudHydratedRef.current,
        paperExplicitlyResetRef.current
      )
        ? { paperAccount }
        : {}),
      smcConfigEpoch: SMC_JSON_REPLACEMENT_EPOCH,
      smcRules: loadSmcSentinelRules(),
      smcWatchlist: loadAlertsWatchlist(),
      ...(includeDrawingTemplates ? { drawingTemplates: localDrawingTemplates } : {}),
      updatedAtMs: nowMs,
      sourceClientId: paperSyncClientIdRef.current,
    });
    return {
      activeSymbol: primaryTopLevel.activeSymbol,
      activeInterval: primaryTopLevel.activeInterval,
      layoutType: primaryTopLevel.layoutType,
      watchlistSymbols: primarySymbols,
      redFlagSymbols: redSymbols,
      uiStateJson,
      sourceClientId: paperSyncClientIdRef.current,
      updatedAtMs: nowMs,
    };
  }, [
    workspaceDeviceKind,
    watchlists,
    activeWatchlistId,
    panes,
    desktopTabs,
    activeDesktopTabId,
    activePaneId,
    rightSidebarOpen,
    rightTab,
    bottomDrawerOpen,
    bottomTab,
    showFloatingFavoritesDesktop,
    showFloatingFavoritesMobile,
    activeSymbol,
    activePane.interval,
    layoutType,
    syncConfig,
    indicators,
    hiddenIndicatorKeys,
    candleStyle,
    indicatorPresets,
    sessionSettings,
    chartSettings,
    favoriteTimeframes,
    paperAccount,
    smcConfigSyncVersion,
    drawingTemplatesSyncVersion,
  ]);

  buildFirebaseWorkspacePayloadRef.current = buildFirebaseWorkspacePayload;

  // Bridge Firebase Google Sign-In with Express backend session by email so Desktop Google login & Android Terminal Account share the exact same backend user and real-time /ws channel
  useEffect(() => {
    if (!authReady) return;
    if (!firebaseUser) {
      bridgedFirebaseUidRef.current = null;
      registerSessionRefreshHandler(null);
      return;
    }

    registerSessionRefreshHandler(async () => {
      try {
        const freshIdToken = await firebaseUser.getIdToken(true);
        if (!freshIdToken) return null;
        const authRes = await exchangeFirebaseSession(freshIdToken);
        if (!authRes?.token) return null;
        bridgedFirebaseUidRef.current = firebaseUser.uid;
        setAccessToken(authRes.token);
        await handleAuthenticatedRef.current(authRes, {
          isRestore: true,
          isFirebaseBridge: true,
        });
        return authRes.token;
      } catch {
        return null;
      }
    });

    if (bridgedFirebaseUidRef.current === firebaseUser.uid) {
      return () => {
        registerSessionRefreshHandler(null);
      };
    }

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;
    let attempt = 0;
    const retryDelays = [3_000, 8_000, 20_000, 45_000];

    const attemptBridge = async (forceRefreshToken = false) => {
      if (cancelled || inFlight || bridgedFirebaseUidRef.current === firebaseUser.uid) {
        return;
      }
      inFlight = true;
      try {
        const idToken = await firebaseUser.getIdToken(forceRefreshToken);
        if (cancelled || !idToken) return;
        const authRes = await exchangeFirebaseSession(idToken);
        if (cancelled || !authRes?.token) {
          throw new Error('Firebase session bridge returned empty token');
        }
        bridgedFirebaseUidRef.current = firebaseUser.uid;
        await handleAuthenticatedRef.current(authRes, {
          isRestore: true,
          isFirebaseBridge: true,
        });
      } catch {
        // Retry automatically on Render cold-start or brief offline wakeups so background alerts & sync always attach
        if (cancelled || bridgedFirebaseUidRef.current === firebaseUser.uid) return;
        if (attempt < retryDelays.length) {
          const delayMs = retryDelays[attempt];
          attempt += 1;
          if (retryTimer !== null) clearTimeout(retryTimer);
          retryTimer = setTimeout(() => {
            if (!cancelled) void attemptBridge(attempt >= 2);
          }, delayMs);
        }
      } finally {
        inFlight = false;
      }
    };

    const handleConnectivityWake = () => {
      if (
        !cancelled &&
        bridgedFirebaseUidRef.current !== firebaseUser.uid &&
        (typeof document === 'undefined' || document.visibilityState === 'visible')
      ) {
        void attemptBridge(false);
      }
    };

    void attemptBridge(false);
    window.addEventListener('online', handleConnectivityWake);
    window.addEventListener('focus', handleConnectivityWake);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleConnectivityWake);
    }

    return () => {
      cancelled = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      window.removeEventListener('online', handleConnectivityWake);
      window.removeEventListener('focus', handleConnectivityWake);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleConnectivityWake);
      }
      registerSessionRefreshHandler(null);
    };
  }, [authReady, firebaseUser]);

  // Firebase Auth & Real-Time Firestore Listeners (attached ONLY when authReady && firebaseUser && userDocReady)
  useEffect(() => {
    if (!authReady) return;
    if (!firebaseUser) {
      firebaseWorkspaceHydratedRef.current = false;
      setFirebaseWorkspaceHydrated((prev) => (prev ? false : prev));
      lastFirebaseWsSigRef.current = '';
      lastAppliedFirebaseWsTsRef.current = 0;
      suppressFirebaseWsPushUntilMsRef.current = 0;
      firebaseDrawingsHydratedRef.current = false;
      lastFirebaseDrawingsSigRef.current = '';
      inFlightFirebaseDrawingsSigRef.current = '';
      lastSyncedDrawingsMapRef.current = {};
      remoteDesktopChartStateRef.current = null;
      remoteMobileChartStateRef.current = null;
      drawingTemplatesHydratedRef.current = false;
      hasRemoteDrawingTemplatesRef.current = false;
      setFirebaseUsername(null);
      saveCachedFirebaseUsername(null, null);
      setFirebaseNotesHydrated(false);
      return;
    }

    const cachedName = loadCachedFirebaseUsername(firebaseUser.uid);
    if (cachedName) {
      setFirebaseUsername((prev) => prev ?? cachedName);
    }

    // Immediately hydrate cached local paper orders/positions under fb:<uid> before Render cold-start bridge completes
    if (paperAccountUserIdRef.current === null) {
      const preBridgeOwner = resolvePaperAccountStorageOwner(null, firebaseUser.uid);
      paperAccountUserIdRef.current = firebaseUser.uid;
      const cachedPaper = loadPaperAccount(preBridgeOwner);
      const inMem = paperAccountRef.current;
      const initialPaper =
        hasPaperAccountActivity(inMem) || (inMem.updatedAt ?? 0) > 0
          ? resolveMergedPaperAccount(cachedPaper, inMem).state
          : cachedPaper;
      if (
        paperAccountContentSig(initialPaper) !== paperAccountContentSig(inMem) ||
        (initialPaper.updatedAt ?? 0) !== (inMem.updatedAt ?? 0)
      ) {
        paperAccountRef.current = initialPaper;
        setPaperAccount(initialPaper);
      }
    }

    const nextEmail = firebaseUser.email ?? '';
    const nextDisplayName =
      firebaseUser.displayName?.trim() || firebaseUser.email?.split('@')[0] || 'Trader';
    setUser((prev) => {
      if (
        prev &&
        prev.email.toLowerCase() === nextEmail.toLowerCase() &&
        prev.displayName === nextDisplayName
      ) {
        return prev;
      }
      return {
        id: prev?.id ?? firebaseUser.uid,
        email: nextEmail,
        displayName: nextDisplayName,
        createdAt: prev?.createdAt ?? firebaseUser.metadata?.creationTime ?? new Date().toISOString(),
      };
    });

    if (!userDocReady) {
      if (firebaseError) {
        console.error('Firebase background sync paused:', firebaseError);
      }
      return;
    }

    const reportFirestoreSyncError = (err: unknown) => {
      console.error('Firebase background sync error:', err);
    };

    const uid = firebaseUser.uid;
    const unsubProfile = subscribeFirebaseUserProfile(
      uid,
      (profile) => {
        const nextUsername = profile?.username ?? null;
        setFirebaseUsername(nextUsername);
        saveCachedFirebaseUsername(uid, nextUsername);
      },
      () => {
        // Non-fatal: keep cached username on transient read errors
      }
    );
    const unsubWorkspace = subscribeFirebaseWorkspace(
      uid,
      (ws) => {
        if (!ws) {
          // First-time Firebase sync for this account: seed current device UI state immediately
          const seedPayload = buildFirebaseWorkspacePayloadRef.current?.();
          if (seedPayload) {
            lastFirebaseWsSigRef.current = buildCanonicalWorkspaceSig(seedPayload);
            lastAppliedFirebaseWsTsRef.current = seedPayload.updatedAtMs ?? Date.now();
            void saveFirebaseWorkspace(uid, seedPayload).catch(reportFirestoreSyncError);
          }
          firebaseWorkspaceHydratedRef.current = true;
          setFirebaseWorkspaceHydrated((prev) => (prev ? prev : true));
          return;
        }

        const wasHydrated = firebaseWorkspaceHydratedRef.current;
        firebaseWorkspaceHydratedRef.current = true;
        setFirebaseWorkspaceHydrated((prev) => (prev ? prev : true));

        // Ignore our own write echo once already hydrated
        if (wasHydrated && ws.sourceClientId === paperSyncClientIdRef.current) {
          return;
        }

        applyRemoteWorkspaceUiRef.current?.({
          uiStateJson: ws.uiStateJson,
          layoutType: ws.layoutType,
          activeSymbol: ws.activeSymbol,
          activeInterval: ws.activeInterval,
          watchlistSymbols: ws.watchlistSymbols,
          redFlagSymbols: ws.redFlagSymbols,
          updatedAtMs: ws.updatedAtMs,
        });
      },
      (err) => {
        console.error('Firebase workspace background listener error:', err);
      }
    );

    const unsubDrawings = subscribeFirebaseDrawings(
      uid,
      (snap) => {
        if (!snap) {
          firebaseDrawingsHydratedRef.current = true;
          const localSyncMap = loadVelaDrawingsSyncMap();
          if (Object.keys(localSyncMap).length > 0) {
            scheduleDrawingsPushRef.current?.(150);
          }
          reconcileAutoTradeDrawingsFromLogsRef.current?.();
          return;
        }
        const wasHydrated = firebaseDrawingsHydratedRef.current;
        firebaseDrawingsHydratedRef.current = true;
        if (wasHydrated && snap.sourceClientId === paperSyncClientIdRef.current) return;
        applyRemoteDrawingsRef.current?.({
          drawingsBySymbolJson: snap.drawingsBySymbolJson,
          updatedAtMs: snap.updatedAtMs,
          sourceClientId: snap.sourceClientId,
          transport: 'firebase',
          isInitialHydration: !wasHydrated,
        });
      },
      reportFirestoreSyncError
    );

    const unsubNotes = subscribeFirebaseNotes(
      uid,
      (cloudNotes) => {
        setFirebaseNotesHydrated(true);
        setNotes((prev) =>
          JSON.stringify(prev) === JSON.stringify(cloudNotes) ? prev : cloudNotes
        );
      },
      reportFirestoreSyncError
    );

    const unsubAlerts = subscribeFirebaseAlerts(
      uid,
      (cloudAlerts) => {
        const preview = mergeFirebaseAlertsSnapshot(
          alertsRef.current,
          cloudAlerts,
          backendAlertIdsRef.current,
          disarmedOnceAlertIdsRef.current
        );
        setAlerts((prev) => {
          const mergedRes = mergeFirebaseAlertsSnapshot(
            prev,
            cloudAlerts,
            backendAlertIdsRef.current,
            disarmedOnceAlertIdsRef.current
          );
          return JSON.stringify(prev) === JSON.stringify(mergedRes.next) ? prev : mergedRes.next;
        });
        if (preview.staleActiveCloudIds.length > 0) {
          syncDisarmedAlertsToFirebaseRef.current(preview.staleActiveCloudIds);
        }
        syncOrphanedAlertsToBackendRef.current(cloudAlerts);
      },
      reportFirestoreSyncError
    );

    return () => {
      unsubProfile();
      unsubWorkspace();
      unsubDrawings();
      unsubNotes();
      unsubAlerts();
    };
  }, [authReady, firebaseUser, userDocReady, firebaseError]);

  // Unified non-destructive cross-device drawings sync engine (Firebase + Backend REST/WS + offline dirty queue)
  useEffect(() => {
    let disposed = false;
    let pushTimer: ReturnType<typeof setTimeout> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryAttempt = 0;

    const clearTimers = () => {
      if (pushTimer) {
        clearTimeout(pushTimer);
        pushTimer = null;
      }
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const canPushFirebase = () =>
      Boolean(firebaseUser && userDocReady && firebaseDrawingsHydratedRef.current);
    const canPushBackend = () =>
      Boolean(user && getAccessToken() && backendDrawingsHydratedRef.current);

    const reportDrawingsSyncError = (err: unknown) => {
      console.error('Drawings background sync error:', err);
    };

    const scheduleRetry = () => {
      if (disposed || retryTimer) return;
      const delayMs = Math.min(30_000, 2_000 * 2 ** Math.min(retryAttempt, 4));
      retryAttempt += 1;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (!disposed) flushNow();
      }, delayMs);
    };

    const maybeClearDirtySymbols = (includedSymbols: readonly string[], sig: string) => {
      const fbReady = canPushFirebase();
      const beReady = canPushBackend();
      const fbDone = !fbReady || lastFirebaseDrawingsSigRef.current === sig;
      const beDone = !beReady || lastBackendDrawingsSigRef.current === sig;
      if (fbDone && beDone) {
        clearDirtyVelaDrawingSymbols(includedSymbols);
        localDrawingsDirtyRef.current = loadDirtyVelaDrawingSymbols().length > 0;
        retryAttempt = 0;
      }
    };

    const schedulePush = (delayMs = 600) => {
      if (disposed) return;
      if (pushTimer) clearTimeout(pushTimer);
      pushTimer = setTimeout(() => {
        pushTimer = null;
        flushNow();
      }, delayMs);
    };

    const flushNow = () => {
      if (disposed) return;
      if (pushTimer) {
        clearTimeout(pushTimer);
        pushTimer = null;
      }
      const fbReady = canPushFirebase();
      const beReady = canPushBackend();
      if (!fbReady && !beReady) return;

      const rawLocalSyncMap = loadVelaDrawingsSyncMap();
      const dirtySymSet = new Set(loadDirtyVelaDrawingSymbols().map((s) => s.trim().toUpperCase()));
      const basePushTs = Math.max(
        lastAppliedDrawingsTsRef.current,
        loadVelaDrawingsUpdatedAtMs(),
        Date.now()
      );
      let pushTs = basePushTs;
      const localSyncMap: Record<string, SyncDrawingEntryLike> = {};
      let metaAdjusted = false;
      const metaSnapshot = loadVelaDrawingsMeta();

      for (const [rawSym, entry] of Object.entries(rawLocalSyncMap)) {
        const sym = rawSym.trim().toUpperCase();
        if (!sym || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const entryObj = entry as SyncDrawingEntryLike;
        const entryTs = Math.max(
          typeof entryObj.updatedAtMs === 'number' && Number.isFinite(entryObj.updatedAtMs)
            ? entryObj.updatedAtMs
            : 0,
          typeof entryObj.deletedAtMs === 'number' && Number.isFinite(entryObj.deletedAtMs)
            ? entryObj.deletedAtMs
            : 0
        );
        const lastEntry = lastSyncedDrawingsMapRef.current[sym];
        const lastEntryTs = Math.max(
          typeof lastEntry?.updatedAtMs === 'number' && Number.isFinite(lastEntry.updatedAtMs)
            ? lastEntry.updatedAtMs
            : 0,
          typeof lastEntry?.deletedAtMs === 'number' && Number.isFinite(lastEntry.deletedAtMs)
            ? lastEntry.deletedAtMs
            : 0
        );

        if (dirtySymSet.has(sym) && (entryTs <= lastEntryTs || entryTs < basePushTs)) {
          const nextSymTs = Math.max(entryTs, lastEntryTs + 1, basePushTs);
          const isTombstone =
            Array.isArray(entryObj.drawings) &&
            entryObj.drawings.length === 0 &&
            typeof entryObj.deletedAtMs === 'number' &&
            entryObj.deletedAtMs > 0;
          localSyncMap[sym] = {
            ...entryObj,
            updatedAtMs: nextSymTs,
            ...(isTombstone ? { deletedAtMs: nextSymTs } : {}),
          };
          metaSnapshot[sym] = {
            updatedAtMs: nextSymTs,
            ...(isTombstone ? { deletedAtMs: nextSymTs } : {}),
          };
          metaAdjusted = true;
          if (nextSymTs > pushTs) pushTs = nextSymTs;
        } else {
          localSyncMap[sym] = entryObj;
          if (entryTs > pushTs) pushTs = entryTs;
        }
      }

      if (metaAdjusted) {
        saveVelaDrawingsMeta(metaSnapshot);
      }
      const sig = buildCanonicalDrawingsSyncSig(localSyncMap);
      lastAppliedDrawingsTsRef.current = pushTs;
      saveVelaDrawingsUpdatedAtMs(pushTs);

      const computeBoundedSig = (map: Record<string, unknown>, maxBytes?: number) => {
        try {
          const payload = buildBoundedDrawingsPayload(map, maxBytes);
          const parsed = JSON.parse(payload.json) as Record<string, unknown>;
          return {
            bounded: payload,
            sig: buildCanonicalDrawingsSyncSig(parsed),
          };
        } catch {
          return {
            bounded: buildBoundedDrawingsPayload(map, maxBytes),
            sig,
          };
        }
      };

      if (fbReady && firebaseUser) {
        const fbPack = computeBoundedSig(localSyncMap);
        if (
          fbPack.sig !== lastFirebaseDrawingsSigRef.current &&
          fbPack.sig !== inFlightFirebaseDrawingsSigRef.current
        ) {
          const uid = firebaseUser.uid;
          inFlightFirebaseDrawingsSigRef.current = fbPack.sig;
          void saveFirebaseDrawings(uid, localSyncMap, paperSyncClientIdRef.current, pushTs)
            .then((res) => {
              if (inFlightFirebaseDrawingsSigRef.current === fbPack.sig) {
                inFlightFirebaseDrawingsSigRef.current = '';
              }
              if (disposed) return;
              let persistedSig = fbPack.sig;
              try {
                const persistedObj = JSON.parse(res.json) as Record<string, SyncDrawingEntryLike>;
                persistedSig = buildCanonicalDrawingsSyncSig(persistedObj);
                lastSyncedDrawingsMapRef.current = {
                  ...lastSyncedDrawingsMapRef.current,
                  ...persistedObj,
                };
              } catch {
                // Keep fbPack.sig fallback
              }
              lastFirebaseDrawingsSigRef.current = persistedSig;
              maybeClearDirtySymbols(res.includedSymbols, persistedSig === fbPack.sig ? sig : persistedSig);
              const latestFbSig = computeBoundedSig(loadVelaDrawingsSyncMap()).sig;
              if (latestFbSig !== persistedSig && latestFbSig !== inFlightFirebaseDrawingsSigRef.current) {
                schedulePush(250);
              }
            })
            .catch((err) => {
              if (inFlightFirebaseDrawingsSigRef.current === fbPack.sig) {
                inFlightFirebaseDrawingsSigRef.current = '';
              }
              if (disposed) return;
              localDrawingsDirtyRef.current = true;
              reportDrawingsSyncError(err);
              scheduleRetry();
            });
        }
      }

      if (beReady) {
        const bePack = computeBoundedSig(localSyncMap, 900_000);
        if (
          bePack.sig !== lastBackendDrawingsSigRef.current &&
          bePack.sig !== inFlightBackendDrawingsSigRef.current
        ) {
          inFlightBackendDrawingsSigRef.current = bePack.sig;
          void saveVelaDrawingsSnapshot(bePack.bounded.json, paperSyncClientIdRef.current, pushTs)
            .then(() => {
              if (inFlightBackendDrawingsSigRef.current === bePack.sig) {
                inFlightBackendDrawingsSigRef.current = '';
              }
              if (disposed) return;
              let persistedSig = bePack.sig;
              try {
                const persistedObj = JSON.parse(bePack.bounded.json) as Record<string, SyncDrawingEntryLike>;
                persistedSig = buildCanonicalDrawingsSyncSig(persistedObj);
                lastSyncedDrawingsMapRef.current = {
                  ...lastSyncedDrawingsMapRef.current,
                  ...persistedObj,
                };
              } catch {
                // Keep bePack.sig fallback
              }
              lastBackendDrawingsSigRef.current = persistedSig;
              maybeClearDirtySymbols(bePack.bounded.includedSymbols, persistedSig === bePack.sig ? sig : persistedSig);
              const latestBeSig = computeBoundedSig(loadVelaDrawingsSyncMap(), 900_000).sig;
              if (latestBeSig !== persistedSig && latestBeSig !== inFlightBackendDrawingsSigRef.current) {
                schedulePush(250);
              }
            })
            .catch(() => {
              if (inFlightBackendDrawingsSigRef.current === bePack.sig) {
                inFlightBackendDrawingsSigRef.current = '';
              }
              if (disposed) return;
              localDrawingsDirtyRef.current = true;
              scheduleRetry();
            });
        }
      }
    };

    const applyRemoteDrawings = (input: {
      drawingsBySymbolJson: string;
      updatedAtMs?: number;
      sourceClientId?: string;
      transport: 'firebase' | 'backend';
      isInitialHydration: boolean;
    }) => {
      if (disposed) return;
      if (input.transport === 'backend') {
        backendDrawingsHydratedRef.current = true;
      } else {
        firebaseDrawingsHydratedRef.current = true;
      }
      if (!input.isInitialHydration && input.sourceClientId === paperSyncClientIdRef.current) {
        return;
      }
      try {
        const parsed = JSON.parse(input.drawingsBySymbolJson) as Record<
          string,
          SyncDrawingEntryLike
        >;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;

        const remoteSig = buildCanonicalDrawingsSyncSig(parsed);
        const snapTs =
          typeof input.updatedAtMs === 'number' && Number.isFinite(input.updatedAtMs)
            ? input.updatedAtMs
            : 0;
        const localMap = loadVelaDrawingsSyncMap();
        const dirtySymbols = loadDirtyVelaDrawingSymbols();
        const localTs = Math.max(lastAppliedDrawingsTsRef.current, loadVelaDrawingsUpdatedAtMs());

        const reconciled = reconcileCrossDeviceDrawingsMaps({
          localMap: localMap as unknown as Record<string, SyncDrawingEntryLike>,
          remoteMap: parsed,
          dirtySymbols,
          isInitialHydration: input.isInitialHydration,
          remoteSnapshotTs: snapTs,
          localSnapshotTs: localTs,
          lastSyncedMap: lastSyncedDrawingsMapRef.current,
        });

        if (input.transport === 'firebase') {
          lastFirebaseDrawingsSigRef.current = remoteSig;
        } else {
          lastBackendDrawingsSigRef.current = remoteSig;
        }

        const nextSyncedBaseline: Record<string, SyncDrawingEntryLike> = {
          ...lastSyncedDrawingsMapRef.current,
        };
        for (const [rawSym, entry] of Object.entries(reconciled.mergedMap)) {
          const sym = rawSym.trim().toUpperCase();
          if (sym && entry && typeof entry === 'object' && !Array.isArray(entry)) {
            nextSyncedBaseline[sym] = entry;
          }
        }
        lastSyncedDrawingsMapRef.current = nextSyncedBaseline;

        if (snapTs > 0) {
          lastAppliedDrawingsTsRef.current = Math.max(lastAppliedDrawingsTsRef.current, snapTs);
          saveVelaDrawingsUpdatedAtMs(lastAppliedDrawingsTsRef.current);
        }

        const remoteWonSymbols: string[] = [];
        for (const sym of reconciled.deletedSymbols) {
          const remoteEntry = reconciled.mergedMap[sym];
          const deletedAtMs =
            typeof remoteEntry?.deletedAtMs === 'number' && Number.isFinite(remoteEntry.deletedAtMs)
              ? remoteEntry.deletedAtMs
              : snapTs || Date.now();
          const updatedAtMs =
            typeof remoteEntry?.updatedAtMs === 'number' && Number.isFinite(remoteEntry.updatedAtMs)
              ? remoteEntry.updatedAtMs
              : deletedAtMs;
          clearVelaDrawingsDoc(sym, {
            silent: true,
            source: 'cloud-sync',
            updatedAtMs,
            deletedAtMs,
          });
          remoteWonSymbols.push(sym);
        }

        for (const sym of reconciled.changedSymbols) {
          const docVal = reconciled.mergedMap[sym];
          if (docVal && Array.isArray(docVal.drawings)) {
            const updatedAtMs =
              typeof docVal.updatedAtMs === 'number' && Number.isFinite(docVal.updatedAtMs)
                ? docVal.updatedAtMs
                : snapTs || Date.now();
            saveVelaDrawingsDoc(
              sym,
              docVal as Parameters<typeof saveVelaDrawingsDoc>[1],
              {
                silent: true,
                source: 'cloud-sync',
                updatedAtMs,
              }
            );
            remoteWonSymbols.push(sym);
          }
        }

        if (remoteWonSymbols.length > 0) {
          clearDirtyVelaDrawingSymbols(remoteWonSymbols);
        }
        const remainingDirty = loadDirtyVelaDrawingSymbols();

        const mergedSig = buildCanonicalDrawingsSyncSig(reconciled.mergedMap);
        const otherTransportNeedsPush =
          (canPushFirebase() && lastFirebaseDrawingsSigRef.current !== mergedSig) ||
          (canPushBackend() && lastBackendDrawingsSigRef.current !== mergedSig);

        if (reconciled.shouldPushMergedToRemote || otherTransportNeedsPush || remainingDirty.length > 0) {
          schedulePush(250);
        } else {
          localDrawingsDirtyRef.current = false;
        }
        reconcileAutoTradeDrawingsFromLogsRef.current?.();
      } catch {
        // Ignore malformed cloud drawings snapshot
      }
    };

    scheduleDrawingsPushRef.current = schedulePush;
    applyRemoteDrawingsRef.current = applyRemoteDrawings;

    const unsubLocalDrawings = onVelaDrawingsSaved(() => {
      localDrawingsDirtyRef.current = true;
      lastAppliedDrawingsTsRef.current = Math.max(lastAppliedDrawingsTsRef.current, Date.now());
      if (canPushFirebase() || canPushBackend()) {
        schedulePush(600);
      }
    });

    const onBackgroundFlush = () => {
      if (
        (pushTimer || loadDirtyVelaDrawingSymbols().length > 0) &&
        (typeof document === 'undefined' || document.visibilityState === 'hidden')
      ) {
        flushNow();
      }
    };
    const onOnlineOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (loadDirtyVelaDrawingSymbols().length > 0 || localDrawingsDirtyRef.current) {
        schedulePush(100);
      }
    };

    window.addEventListener('pagehide', onBackgroundFlush);
    window.addEventListener('online', onOnlineOrFocus);
    window.addEventListener('focus', onOnlineOrFocus);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onBackgroundFlush);
      document.addEventListener('visibilitychange', onOnlineOrFocus);
    }

    if (loadDirtyVelaDrawingSymbols().length > 0 && (canPushFirebase() || canPushBackend())) {
      schedulePush(200);
    }

    return () => {
      disposed = true;
      clearTimers();
      scheduleDrawingsPushRef.current = null;
      applyRemoteDrawingsRef.current = null;
      unsubLocalDrawings();
      window.removeEventListener('pagehide', onBackgroundFlush);
      window.removeEventListener('online', onOnlineOrFocus);
      window.removeEventListener('focus', onOnlineOrFocus);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onBackgroundFlush);
        document.removeEventListener('visibilitychange', onOnlineOrFocus);
      }
    };
  }, [authReady, firebaseUser, userDocReady, user]);

  // Real-time debounced Firestore sync whenever any workspace/UI/chart/watchlist/indicator/paper setting changes
  useEffect(() => {
    if (!authReady || !firebaseUser || !userDocReady || !firebaseWorkspaceHydrated) {
      return;
    }
    const payload = buildFirebaseWorkspacePayload();
    const contentSig = buildCanonicalWorkspaceSig(payload);
    if (
      Date.now() <= suppressFirebaseWsPushUntilMsRef.current &&
      contentSig === suppressedRemoteFirebaseSigRef.current
    ) {
      lastFirebaseWsSigRef.current = contentSig;
      return;
    }
    if (contentSig === lastFirebaseWsSigRef.current) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const pushNow = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (
        Date.now() <= suppressFirebaseWsPushUntilMsRef.current &&
        contentSig === suppressedRemoteFirebaseSigRef.current
      ) {
        lastFirebaseWsSigRef.current = contentSig;
        return;
      }
      lastFirebaseWsSigRef.current = contentSig;
      lastAppliedFirebaseWsTsRef.current = payload.updatedAtMs ?? Date.now();
      void saveFirebaseWorkspace(firebaseUser.uid, payload).catch((err) => {
        console.error('Firebase workspace background sync error:', err);
      });
    };

    timer = setTimeout(pushNow, 600);
    const flushOnBg = () => {
      if (timer && (typeof document === 'undefined' || document.visibilityState === 'hidden')) {
        pushNow();
      }
    };
    window.addEventListener('pagehide', flushOnBg);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', flushOnBg);
    }

    return () => {
      window.removeEventListener('pagehide', flushOnBg);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', flushOnBg);
      }
      if (timer) clearTimeout(timer);
    };
  }, [
    authReady,
    firebaseUser,
    userDocReady,
    firebaseWorkspaceHydrated,
    buildFirebaseWorkspacePayload,
  ]);

  // Listen for local drawing template saves/deletes (Desktop toolbar, Settings modal, Mobile menu, or other browser tabs)
  // and trigger immediate debounced cross-device cloud sync
  useEffect(() => {
    const onTemplatesUpdated = (evt: Event) => {
      const custom = evt as CustomEvent<{ source?: string }>;
      if (custom.detail?.source === 'cloud-sync') return;
      hasLocalDrawingTemplatesMutationRef.current = true;
      setDrawingTemplatesSyncVersion((v) => v + 1);
    };
    const onStorage = (evt: StorageEvent) => {
      if (evt.key === 'sentinel_vela_drawing_templates_v1') {
        setDrawingTemplatesSyncVersion((v) => v + 1);
      }
    };
    window.addEventListener('sentinel:vela-templates-updated', onTemplatesUpdated);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('sentinel:vela-templates-updated', onTemplatesUpdated);
      window.removeEventListener('storage', onStorage);
      if (legacyTemplatesPushTimerRef.current) {
        clearTimeout(legacyTemplatesPushTimerRef.current);
        legacyTemplatesPushTimerRef.current = null;
      }
    };
  }, []);

  // Real-time debounced Backend / WebSocket UI sync for Terminal Accounts & Google-bridged sessions (syncs Desktop <-> Android App)
  useEffect(() => {
    if (!user || !backendUiHydrated || !getAccessToken()) {
      return;
    }
    const payload = buildFirebaseWorkspacePayload();
    const contentSig = buildCanonicalWorkspaceSig(payload);
    if (
      Date.now() <= suppressBackendUiPushUntilMsRef.current &&
      contentSig === suppressedRemoteBackendSigRef.current
    ) {
      lastBackendUiSigRef.current = contentSig;
      return;
    }
    if (contentSig === lastBackendUiSigRef.current) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const pushNow = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (
        Date.now() <= suppressBackendUiPushUntilMsRef.current &&
        contentSig === suppressedRemoteBackendSigRef.current
      ) {
        lastBackendUiSigRef.current = contentSig;
        return;
      }
      if (!getAccessToken()) return;
      lastBackendUiSigRef.current = contentSig;
      const nowMs = payload.updatedAtMs ?? Date.now();
      lastAppliedBackendUiTsRef.current = nowMs;
      const boundedJson =
        buildBoundedUiStateJson(payload.uiStateJson) ?? payload.uiStateJson;
      if (!boundedJson) return;
      void saveUserLayout({
        id: `default-workstation:${user.id}`,
        name: 'SMC Sentinel Workstation',
        layoutType: payload.layoutType,
        configJson: boundedJson,
        sourceClientId: paperSyncClientIdRef.current,
        updatedAtMs: nowMs,
      }).catch(() => {});
    };

    timer = setTimeout(pushNow, 600);
    const flushOnBg = () => {
      if (timer && (typeof document === 'undefined' || document.visibilityState === 'hidden')) {
        pushNow();
      }
    };
    window.addEventListener('pagehide', flushOnBg);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', flushOnBg);
    }

    return () => {
      window.removeEventListener('pagehide', flushOnBg);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', flushOnBg);
      }
      if (timer) clearTimeout(timer);
    };
  }, [user, backendUiHydrated, buildFirebaseWorkspacePayload]);

  // Reconcile cloud workspace layout on app/tab focus or network restore so Android/Mobile reflects Desktop changes even after sleep
  useEffect(() => {
    if (!user) return;
    let disposed = false;

    const pullRemoteWorkspaceLayout = () => {
      if (disposed || !getAccessToken()) return;
      if (backendUiHydratedRef.current) {
        void fetchUserLayouts()
          .then((res) => {
            if (disposed || !Array.isArray(res?.layouts) || res.layouts.length === 0) return;
            const latest = res.layouts[0];
            if (!latest?.configJson) return;
            const parsed = parseFirebaseUiStateJson(latest.configJson);
            if (parsed?.sourceClientId === paperSyncClientIdRef.current) return;
            applyRemoteWorkspaceUiRef.current?.({
              uiStateJson: latest.configJson,
              layoutType: latest.layoutType,
              updatedAtMs:
                typeof parsed?.updatedAtMs === 'number'
                  ? Number(parsed.updatedAtMs)
                  : Date.parse(latest.updatedAt) || undefined,
            });
          })
          .catch(() => {
            // Non-fatal background sync check
          });
      }
      if (backendDrawingsHydratedRef.current) {
        void fetchVelaDrawingsSnapshot()
          .then((res) => {
            if (disposed || !res?.drawingsBySymbolJson) return;
            applyRemoteDrawingsRef.current?.({
              drawingsBySymbolJson: res.drawingsBySymbolJson,
              updatedAtMs: res.updatedAt,
              sourceClientId: res.sourceClientId,
              transport: 'backend',
              isInitialHydration: false,
            });
          })
          .catch(() => {
            // Non-fatal background sync check
          });
      }
      if (loadDirtyVelaDrawingSymbols().length > 0 || localDrawingsDirtyRef.current) {
        scheduleDrawingsPushRef.current?.(100);
      }
    };

    const onFocusOrVisible = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        pullRemoteWorkspaceLayout();
      }
    };

    window.addEventListener('focus', onFocusOrVisible);
    window.addEventListener('online', onFocusOrVisible);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onFocusOrVisible);
    }

    return () => {
      disposed = true;
      window.removeEventListener('focus', onFocusOrVisible);
      window.removeEventListener('online', onFocusOrVisible);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onFocusOrVisible);
      }
    };
  }, [user]);

  // Missed-Alert Catch-Up Sync: poll recent server alert logs on Android wake/focus/online + 25s foreground cadence
  // so alerts triggered while WebView WS slept in Android Doze always surface as OS notifications + toasts.
  useEffect(() => {
    if (!user) return;
    let disposed = false;
    let inFlight = false;

    const pullMissedAlertLogs = () => {
      if (disposed || inFlight || !getAccessToken()) return;
      inFlight = true;
      void fetchUserAlertLogs(20)
        .then((res) => {
          if (disposed || !Array.isArray(res?.logs)) return;
          if (res.logs.length === 0) {
            if (lastSeenAlertMsRef.current === 0) {
              updateLastSeenAlertWatermark();
            }
            return;
          }
          const watermarkMs = lastSeenAlertMsRef.current;
          if (watermarkMs === 0) {
            setAlertLogs((prev) => (prev.length === 0 ? res.logs : prev));
            updateLastSeenAlertWatermark(res.logs[0]?.triggeredAt);
            return;
          }
          // Merge ALL fetched logs into Alert Logs state so alerts #5..#20 are never lost when offline/sleeping
          setAlertLogs((prev) => {
            const byId = new Map<string, AlertLogRecord>();
            for (const item of res.logs) byId.set(item.id, item);
            for (const item of prev) {
              if (!byId.has(item.id)) byId.set(item.id, item);
            }
            return Array.from(byId.values())
              .sort((a, b) => (Date.parse(b.triggeredAt) || 0) - (Date.parse(a.triggeredAt) || 0))
              .slice(0, 100);
          });
          const allUnseen = res.logs.filter((log) => {
            if (log.message.startsWith('[TEST]')) return false;
            const ts = Date.parse(log.triggeredAt);
            return Number.isFinite(ts) && ts > watermarkMs;
          });
          const unseen = allUnseen.slice(0, 4).reverse();

          const disarmedIds = new Set<string>();
          for (const log of unseen) {
            pushAlertToast(log);
            if (log.disarmed && !log.message.startsWith('[TEST]')) {
              disarmedIds.add(log.alertId);
            }
            const preview = applyAlertTriggeredToRules(alertsRef.current, log);
            for (const id of preview.disarmedAlertIds) {
              disarmedIds.add(id);
            }
            setAlerts((prev) => {
              const applied = applyAlertTriggeredToRules(prev, log);
              for (const id of applied.disarmedAlertIds) {
                disarmedOnceAlertIdsRef.current.add(id);
              }
              return applied.changed ? applied.next : prev;
            });
          }
          if (disarmedIds.size > 0) {
            const idList = Array.from(disarmedIds);
            for (const id of idList) {
              disarmedOnceAlertIdsRef.current.add(id);
            }
            syncDisarmedAlertsToFirebaseRef.current(idList);
          }

          // Reconcile backend alert armed/disarmed status whenever unseen triggers arrived
          // or while active one-time alerts are open (covers direct-bybit WS failover or Doze sleep)
          const hasActiveOnceAlerts = alertsRef.current.some(
            (a) => a.active && a.frequency === 'once'
          );
          if (unseen.length > 0 || hasActiveOnceAlerts) {
            void fetchUserAlerts()
              .then((alertRes) => {
                if (disposed || !Array.isArray(alertRes?.alerts)) return;
                backendAlertIdsRef.current = new Set(alertRes.alerts.map((a) => a.id));
                backendAlertsHydratedRef.current = true;
                const includeFirestoreOnly = Boolean(
                  firebaseUserRef.current && userDocReadyRef.current
                );
                const preview = mergeBackendAlertsSnapshot(
                  alertsRef.current,
                  alertRes.alerts,
                  includeFirestoreOnly
                );
                for (const rule of alertRes.alerts) {
                  if (rule.active) {
                    disarmedOnceAlertIdsRef.current.delete(rule.id);
                  }
                }
                for (const id of preview.disarmedOnceIds) {
                  disarmedOnceAlertIdsRef.current.add(id);
                }
                setAlerts((prev) => {
                  const mergedRes = mergeBackendAlertsSnapshot(
                    prev,
                    alertRes.alerts,
                    includeFirestoreOnly
                  );
                  return JSON.stringify(prev) === JSON.stringify(mergedRes.next)
                    ? prev
                    : mergedRes.next;
                });
                if (preview.staleActiveCloudIds.length > 0) {
                  syncDisarmedAlertsToFirebaseRef.current(preview.staleActiveCloudIds);
                }
                if (includeFirestoreOnly) {
                  syncOrphanedAlertsToBackendRef.current(preview.next);
                }
              })
              .catch(() => {
                // Non-fatal alert state reconciliation
              });
          }
        })
        .catch(() => {
          // Non-fatal catch-up failure
        })
        .finally(() => {
          inFlight = false;
        });
    };

    let lastWebPushSyncAt = 0;
    let webPushConfirmed = false;

    const syncDeviceNotificationChannelOnResume = () => {
      const token = getAccessToken();
      if (!token) return;
      if (isNativeAndroid()) {
        void syncAndroidBackgroundAlertPoller(true, token);
      } else if (
        isWebPushSupported() &&
        Notification.permission === 'granted' &&
        Date.now() - lastWebPushSyncAt > (webPushConfirmed ? 10 * 60_000 : 30_000)
      ) {
        lastWebPushSyncAt = Date.now();
        void registerWebPushSubscription({
          fetchPublicKey: fetchVapidPublicKey,
          saveSubscription: saveWebPushSubscription,
          requestPermission: false,
        })
          .then((res) => {
            if (res.subscribed) {
              webPushConfirmed = true;
              if (typeof res.subscriptionCount === 'number') {
                setNotificationSettings((prev) => ({
                  ...prev,
                  webPushConfigured: true,
                  webPushSubscriptionCount: res.subscriptionCount!,
                }));
              }
            }
          })
          .catch(() => {});
      }
    };

    const onResume = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        pullMissedAlertLogs();
        syncDeviceNotificationChannelOnResume();
      }
    };

    const intervalId = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        pullMissedAlertLogs();
      }
    }, 5 * 60_000);

    window.addEventListener('focus', onResume);
    window.addEventListener('online', onResume);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onResume);
    }

    return () => {
      disposed = true;
      clearInterval(intervalId);
      window.removeEventListener('focus', onResume);
      window.removeEventListener('online', onResume);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onResume);
      }
    };
  }, [user, pushAlertToast, updateLastSeenAlertWatermark]);

  const handleLogout = () => {
    void logoutUser();
    void clearNativeAuthToken();
    void syncAndroidBackgroundAlertPoller(false);
    backendAlertIdsRef.current.clear();
    backendAlertsHydratedRef.current = false;
    pendingBackendAlertSyncAtRef.current.clear();
    disarmedOnceAlertIdsRef.current.clear();
    if (firebaseUser) {
      void signOutFirebase().catch(() => {});
    }
    wsRef.current?.authenticate(null);
    if (paperCloudPushTimerRef.current) {
      clearTimeout(paperCloudPushTimerRef.current);
      paperCloudPushTimerRef.current = null;
    }
    paperCloudPushFirstQueuedAtRef.current = 0;
    pendingPaperPushRef.current = null;
    paperAccountUserIdRef.current = null;
    paperCloudHydratedRef.current = false;
    paperExplicitlyResetRef.current = false;
    paperResetPendingCloudRef.current = false;
    pendingFirebasePaperRef.current = null;
    lastSyncedPaperSigRef.current = '';
    prevPaperFillSnapshotRef.current = null;
    seenLocalPaperFillIdsRef.current.clear();
    clearLegacyGlobalPaperAccount();
    const emptyPaper = createDefaultPaperAccount();
    paperAccountRef.current = emptyPaper;
    setPaperAccount(emptyPaper);
    firebaseWorkspaceHydratedRef.current = false;
    setFirebaseWorkspaceHydrated(false);
    lastFirebaseWsSigRef.current = '';
    lastAppliedFirebaseWsTsRef.current = 0;
    suppressFirebaseWsPushUntilMsRef.current = 0;
    backendUiHydratedRef.current = false;
    setBackendUiHydrated(false);
    lastBackendUiSigRef.current = '';
    lastAppliedBackendUiTsRef.current = 0;
    suppressBackendUiPushUntilMsRef.current = 0;
    bridgedFirebaseUidRef.current = null;
    firebaseDrawingsHydratedRef.current = false;
    backendDrawingsHydratedRef.current = false;
    lastFirebaseDrawingsSigRef.current = '';
    lastBackendDrawingsSigRef.current = '';
    inFlightFirebaseDrawingsSigRef.current = '';
    inFlightBackendDrawingsSigRef.current = '';
    lastSyncedDrawingsMapRef.current = {};
    setUser(null);
    setSyncNotice('Signed out · Local session');
  };

  // Keyboard Shortcuts: Customizable Desktop Shortcuts, Panel Maximize/Restore, Type Letter -> Symbol Search, Type Number -> Interval
  const anyModalOpen =
    symbolSearchOpen ||
    intervalQuickOpen ||
    indicatorsModalOpen ||
    authModalOpen ||
    profileSettingsOpen ||
    drawingsSheetOpen ||
    snapshotModalOpen ||
    aiBotOpen ||
    settingsModalOpen ||
    chartSettingsModalOpen ||
    goToDateModalOpen ||
    timeframePickerOpen ||
    shortcutsModalOpen ||
    mobileAllSettingsOpen ||
    tradeModalOpen;

  useEffect(() => {
    const applyLayoutShortcut = (nextLayout: MultiChartLayoutType) => {
      setLayoutType(nextLayout);
      const count = getVisiblePaneCount(nextLayout);
      if (!panes.slice(0, count).some((p) => p.id === activePaneId)) {
        setActivePaneId(panes[0]?.id ?? 'pane-1');
      }
    };

    const focusPaneByIndex = (idx: number) => {
      const targetPane = visiblePanes[idx];
      if (!targetPane) return;
      setDesktopTabs((prevTabs) =>
        prevTabs.map((tab) => {
          if (tab.id !== activeDesktopTabIdRef.current) return tab;
          return {
            ...tab,
            activePaneId: targetPane.id,
            maximizedPaneId: tab.maximizedPaneId ? targetPane.id : tab.maximizedPaneId,
          };
        })
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable ||
            target.closest?.('input, textarea, select, [contenteditable="true"]'))
      );

      if (e.key === 'Escape') {
        if (shortcutsModalOpen) {
          // Let DesktopShortcutsModal capture Escape first if it is currently recording a binding
          if (e.defaultPrevented) return;
          e.preventDefault();
          setShortcutsModalOpen(false);
          return;
        }
        if (anyModalOpen) {
          e.preventDefault();
          setSymbolSearchOpen(false);
          setSymbolSearchInitialQuery('');
          setIntervalQuickOpen(false);
          setIntervalQuickInitialValue('');
          setIndicatorsModalOpen(false);
          setDrawingsSheetOpen(false);
          setSnapshotModalOpen(false);
          setAiBotOpen(false);
          setSettingsModalOpen(false);
          setChartSettingsModalOpen(false);
          setGoToDateModalOpen(false);
          setTimeframePickerOpen(false);
          setMobileAllSettingsOpen(false);
          setAuthModalOpen(false);
          setTradeModalOpen(false);
          return;
        }
        if (inEditable) return;
        const hadActiveTool =
          priceAlertToolActive || Boolean(velaDrawingUi.activeTool || velaDrawingUi.activeMode);
        if (hadActiveTool) {
          setPriceAlertToolActive(false);
          drawingControllerRef.current?.setTool(null);
          drawingControllerRef.current?.setMode(null);
          return;
        }
        if (shortcutConfig.options.escRestoresMaximizedFirst && effectiveMaximizedPaneId) {
          e.preventDefault();
          e.stopPropagation();
          handleRestoreMaximizedPane();
          return;
        }
        if (chartFullscreen) {
          e.preventDefault();
          e.stopPropagation();
          setChartFullscreen(false);
        }
        return;
      }

      if (inEditable || anyModalOpen) return;

      const consume = () => {
        e.preventDefault();
        e.stopPropagation();
      };

      const bindings = shortcutConfig.bindings;
      const isSingleKeyM =
        shortcutConfig.options.singleKeyPanelMode &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        (e.code === 'KeyM' || e.key.toLowerCase() === 'm');
      const isSingleKeyF =
        shortcutConfig.options.singleKeyPanelMode &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        (e.code === 'KeyF' || e.key.toLowerCase() === 'f');

      if (matchesShortcutEvent(e, bindings.toggleMaximizePane) || isSingleKeyM) {
        consume();
        if (!e.repeat) handleToggleMaximizePane();
        return;
      }

      if (matchesShortcutEvent(e, bindings.maximizePane)) {
        consume();
        if (!e.repeat) handleMaximizeActivePane();
        return;
      }

      if (matchesShortcutEvent(e, bindings.restorePane)) {
        consume();
        if (!e.repeat) handleRestoreMaximizedPane();
        return;
      }

      if (matchesShortcutEvent(e, bindings.toggleFullscreen) || isSingleKeyF) {
        consume();
        if (!e.repeat) setChartFullscreen((v) => !v);
        return;
      }

      if (matchesShortcutEvent(e, bindings.nextPane)) {
        if (visiblePanes.length > 1) {
          consume();
          const curIdx = visiblePanes.findIndex((p) => p.id === activePaneId);
          const nextIdx = (curIdx + 1) % visiblePanes.length;
          focusPaneByIndex(nextIdx);
        }
        return;
      }

      if (matchesShortcutEvent(e, bindings.focusPane1)) {
        consume();
        focusPaneByIndex(0);
        return;
      }
      if (matchesShortcutEvent(e, bindings.focusPane2)) {
        consume();
        focusPaneByIndex(1);
        return;
      }
      if (matchesShortcutEvent(e, bindings.focusPane3)) {
        consume();
        focusPaneByIndex(2);
        return;
      }
      if (matchesShortcutEvent(e, bindings.focusPane4)) {
        consume();
        focusPaneByIndex(3);
        return;
      }

      if (matchesShortcutEvent(e, bindings.layout1x1)) {
        consume();
        applyLayoutShortcut('1x1');
        return;
      }
      if (matchesShortcutEvent(e, bindings.layout1x2)) {
        consume();
        applyLayoutShortcut('1x2');
        return;
      }
      if (matchesShortcutEvent(e, bindings.layout2x1)) {
        consume();
        applyLayoutShortcut('2x1');
        return;
      }
      if (matchesShortcutEvent(e, bindings.layout2x2)) {
        consume();
        applyLayoutShortcut('2x2');
        return;
      }

      if (matchesShortcutEvent(e, bindings.openShortcuts)) {
        consume();
        if (!e.repeat) setShortcutsModalOpen(true);
        return;
      }

      if (matchesShortcutEvent(e, bindings.openSymbolSearch)) {
        consume();
        if (!e.repeat) {
          setSymbolSearchInitialQuery('');
          setSymbolSearchOpen(true);
        }
        return;
      }

      if (matchesShortcutEvent(e, bindings.openTradePanel)) {
        consume();
        if (!e.repeat) {
          if (window.innerWidth >= 1024) {
            setRightTab('trade');
            setRightSidebarOpen(true);
          } else {
            setTradeModalOpen(true);
          }
        }
        return;
      }

      if (matchesShortcutEvent(e, bindings.goToDate)) {
        consume();
        if (!e.repeat) setGoToDateModalOpen(true);
        return;
      }

      if (matchesShortcutEvent(e, bindings.openIndicators)) {
        consume();
        if (!e.repeat) setIndicatorsModalOpen(true);
        return;
      }

      if (matchesShortcutEvent(e, bindings.toggleRightSidebar)) {
        consume();
        if (!e.repeat) setRightSidebarOpen((v) => !v);
        return;
      }

      // Built-in Vela Drawing Tool Hotkeys (Alt+H/T/V/F/P/S/B/A — matched via physical e.code so macOS Option+key works too)
      if (matchesShortcutEvent(e, 'Alt+H')) {
        consume();
        handleSelectVelaTool('hline');
        return;
      }
      if (matchesShortcutEvent(e, 'Alt+T')) {
        consume();
        handleSelectVelaTool('trendline');
        return;
      }
      if (matchesShortcutEvent(e, 'Alt+V')) {
        consume();
        handleSelectVelaTool('vline');
        return;
      }
      if (matchesShortcutEvent(e, 'Alt+F')) {
        consume();
        handleSelectVelaTool('fibretracement');
        return;
      }
      if (matchesShortcutEvent(e, 'Alt+P')) {
        consume();
        handleSelectVelaTool('longposition' as DrawingTypeKey);
        return;
      }
      if (matchesShortcutEvent(e, 'Alt+S')) {
        consume();
        handleSelectVelaTool('shortposition' as DrawingTypeKey);
        return;
      }
      if (matchesShortcutEvent(e, 'Alt+B')) {
        consume();
        handleSelectVelaTool('box');
        return;
      }
      if (matchesShortcutEvent(e, 'Alt+A')) {
        consume();
        handleTogglePriceAlertTool();
        return;
      }

      // Desktop-only: Spacebar / ArrowDown -> next (below) ticker; ArrowUp -> previous (above) ticker in present watchlist
      if (
        isDesktopViewport &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        (e.code === 'Space' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp')
      ) {
        const inInteractiveOverlay = Boolean(
          target?.closest?.(
            '[role="dialog"], [role="menu"], [role="listbox"], [role="combobox"], [role="slider"], [role="spinbutton"], .vela-dialog, .vela-popover, [data-slot="select-content"], [data-slot="popover-content"], [data-slot="context-menu-content"]'
          ) ||
            document.querySelector(
              '.vela-dialog, [role="dialog"], [role="menu"], [role="listbox"], [data-slot="select-content"]'
            )
        );
        if (!inInteractiveOverlay && sortedWatchlist.length > 0) {
          const direction = e.key === 'ArrowUp' ? 'prev' : 'next';
          const nextSymbol = resolveAdjacentWatchlistSymbol(
            sortedWatchlist,
            activeSymbol,
            direction
          );
          if (nextSymbol) {
            consume();
            handleSelectSymbol(nextSymbol);
            return;
          }
        }
      }

      // Desktop Home View: Typing a digit (0-9) opens TradingView-style "Change interval" modal;
      // Typing any letter (A-Z) opens symbol search pre-seeded with that letter!
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.length === 1) {
        if (shortcutConfig.options.typeDigitToInterval && /^[0-9]$/.test(e.key)) {
          consume();
          setIntervalQuickInitialValue(e.key);
          setIntervalQuickOpen(true);
          return;
        }
        if (shortcutConfig.options.typeLetterToSearch && /^[a-zA-Z]$/.test(e.key)) {
          consume();
          setSymbolSearchInitialQuery(e.key.toUpperCase());
          setSymbolSearchOpen(true);
        }
      }
    };

    // Capture phase ensures Vela UI buttons/toolbars calling stopPropagation() never swallow desktop shortcuts
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    anyModalOpen,
    shortcutsModalOpen,
    shortcutConfig,
    effectiveMaximizedPaneId,
    chartFullscreen,
    priceAlertToolActive,
    velaDrawingUi.activeTool,
    velaDrawingUi.activeMode,
    visiblePanes,
    panes,
    activePaneId,
    isDesktopViewport,
    sortedWatchlist,
    activeSymbol,
    handleSelectSymbol,
    setLayoutType,
    setActivePaneId,
    handleToggleMaximizePane,
    handleMaximizeActivePane,
    handleRestoreMaximizedPane,
    handleSelectVelaTool,
    handleTogglePriceAlertTool,
  ]);

  const handleMobileTabSelect = (tab: MobileViewTab) => {
    setMobileTab(tab);
    if (tab === 'replay' && !replayActive) {
      const startCount = computeReplayStartCount(activeKlines.length, replayStartPreset);
      setReplayVisibleCount(startCount);
      setReplayActive(true);
    }
  };

  const getLayoutGridClass = (lt: MultiChartLayoutType) =>
    lt === '1x1'
      ? 'grid-cols-1 grid-rows-1'
      : lt === '1x2'
        ? 'grid-cols-2 grid-rows-1'
        : lt === '2x1'
          ? 'grid-cols-1 grid-rows-2'
          : 'grid-cols-2 grid-rows-2';

  const mountedDesktopTabs = isDesktopViewport ? desktopTabs : [activeDesktopTab];

  const handleQuickSnapshotToNote = () => {
    void triggerHaptic('medium');
    setMobileTab('notes');
    setRightSidebarOpen(true);
    setRightTab('notes');
  };

  const activeAlertCount = alerts.filter((a) => a.active).length;

  useEffect(() => {
    const pending = pendingPaperAutoTradeEffectsRef.current;
    if (pending.size === 0) return;
    const presentIds = new Set<string>();
    for (const p of paperAccount.positions) presentIds.add(p.id);
    for (const o of paperAccount.orders) presentIds.add(o.id);
    for (const h of paperAccount.history) presentIds.add(h.id);
    for (const [id, entry] of Array.from(pending.entries())) {
      if (presentIds.has(id)) {
        pending.delete(id);
        clearTimeout(entry.timerId);
        entry.onAccepted();
      }
    }
  }, [paperAccount]);

  reconcileAutoTradeDrawingsFromLogsRef.current = () => {
    const expectsCloudHydration = Boolean(firebaseUserRef.current || getAccessToken());
    if (
      expectsCloudHydration &&
      !backendDrawingsHydratedRef.current &&
      !firebaseDrawingsHydratedRef.current
    ) {
      return;
    }
    const logs = autoTradeLogsRef.current;
    if (!Array.isArray(logs) || logs.length === 0) return;
    try {
      const syncMap = loadVelaDrawingsSyncMap();
      let cleanedAnyDupes = false;
      for (const [sym, entry] of Object.entries(syncMap)) {
        if (!entry || !Array.isArray(entry.drawings) || entry.drawings.length < 2) continue;
        const deduped = dedupeAutoTradePositionDrawings(entry.drawings);
        if (deduped.removedCount > 0) {
          saveVelaDrawingsDoc(
            sym,
            { version: entry.version || 1, drawings: deduped.drawings },
            { source: 'auto-trade' }
          );
          entry.drawings = deduped.drawings;
          cleanedAnyDupes = true;
        }
      }
      const reconciledIds = loadBackfilledAutoTradeDrawingIds();
      const deps = autoTradeDepsRef.current;
      const { additionsBySymbol, seenIds } = buildMissingAutoTradeDrawingsFromLogs({
        logs,
        existingBySymbol: syncMap as Record<
          string,
          {
            drawings?: ReadonlyArray<{ id?: unknown; zIndex?: unknown; text?: { value?: unknown } } | null | undefined>;
            deletedAtMs?: number;
          }
        >,
        reconciledIds,
        fallbackAccountBalanceUsd: {
          paper:
            paperAccountRef.current.balanceUsd > 0 ? paperAccountRef.current.balanceUsd : 10_000,
          bybit_1:
            deps.bybitDashboards.bybit_1?.wallet?.totalAvailableBalance ??
            deps.bybitDashboards.bybit_1?.wallet?.totalEquity ??
            1_000,
          bybit_2:
            deps.bybitDashboards.bybit_2?.wallet?.totalAvailableBalance ??
            deps.bybitDashboards.bybit_2?.wallet?.totalEquity ??
            10_000,
        },
      });
      if (seenIds.length > 0) {
        let addedAnyId = false;
        for (const id of seenIds) {
          if (!reconciledIds.has(id)) {
            reconciledIds.add(id);
            addedAnyId = true;
          }
        }
        if (addedAnyId) {
          saveBackfilledAutoTradeDrawingIds(reconciledIds);
        }
      }
      const symbolsToSave = Object.keys(additionsBySymbol);
      if (symbolsToSave.length === 0) {
        if (cleanedAnyDupes) {
          scheduleDrawingsPushRef.current?.(100);
        }
        return;
      }
      for (const sym of symbolsToSave) {
        const additions = additionsBySymbol[sym];
        if (!additions || additions.length === 0) continue;
        const existingDoc = loadVelaDrawingsDoc(sym) ?? { version: 1, drawings: [] };
        const nextDoc = {
          version: existingDoc.version || 1,
          drawings: [
            ...existingDoc.drawings,
            ...(additions as unknown as (typeof existingDoc.drawings)[number][]),
          ],
        };
        saveVelaDrawingsDoc(sym, nextDoc, { source: 'auto-trade-backfill' });
      }
      scheduleDrawingsPushRef.current?.(150);
    } catch {
      // Never break app startup or sync if drawing reconciliation encounters malformed data
    }
  };

  useEffect(() => {
    reconcileAutoTradeDrawingsFromLogsRef.current?.();
  }, [autoTradeLogs]);

  const autoTradeDepsRef = useRef({
    activeSymbol,
    activeInterval: activePane.interval,
    activeKlines,
    instrumentsBySymbol,
    tickers,
    bybitDashboards,
    bybitStatuses,
  });
  autoTradeDepsRef.current = {
    activeSymbol,
    activeInterval: activePane.interval,
    activeKlines,
    instrumentsBySymbol,
    tickers,
    bybitDashboards,
    bybitStatuses,
  };

  const handleManualAutoTradePaperTest = useCallback(
    (setup: AutoTradeComputedSetup) => {
      if (!setup.valid) return;
      const nowMs = Date.now();
      const orderId = `auto-test-${nowMs}-${Math.random().toString(36).slice(2, 6)}`;
      const deps = autoTradeDepsRef.current;
      const matchingActiveKlines =
        setup.symbol === deps.activeSymbol && setup.interval === deps.activeInterval
          ? deps.activeKlines
          : undefined;
      const liveMark = resolveFreshPaperFillPrice({
        liveSample: liveSessionPricesRef.current[setup.symbol],
        klines: matchingActiveKlines,
        interval: setup.interval,
        setupEntryPrice: setup.entryPrice,
        nowMs,
      });
      const testTf =
        setup.interval === '15'
          ? '15m'
          : setup.interval === '30'
            ? '30m'
            : setup.interval === '60'
              ? '1H'
              : setup.interval === '120'
                ? '2H'
                : setup.interval === '240'
                  ? '4H'
                  : setup.interval === '360'
                    ? '6H'
                    : setup.interval === '720'
                      ? '12H'
                      : setup.interval === 'D'
                        ? '1D'
                        : setup.interval === 'W'
                          ? '1W'
                          : 'M';
      const paperLeverage = getAccountRiskConfig(autoTradeConfigRef.current, 'paper').leverage;
      if (
        !isPaperFillBracketValid({
          side: setup.side,
          fillPrice: liveMark,
          stopLoss: setup.stopLoss,
          takeProfit: setup.takeProfit,
        })
      ) {
        pushAutoTradeLog({
          id: orderId,
          timestampMs: nowMs,
          status: 'skipped',
          platform: 'paper',
          strategyTag: 'RULE',
          symbol: setup.symbol,
          timeframe: testTf,
          side: setup.side,
          entryPrice: liveMark || setup.entryPrice,
          stopLoss: setup.stopLoss,
          takeProfit: setup.takeProfit,
          priceScale: setup.priceScale,
          tickSize: setup.tickSize,
          slSource: setup.slSource,
          slDist: setup.slDist,
          slPct: setup.slPct,
          atrValue: setup.atrValue,
          internalSwingLow: setup.internalSwingLow,
          internalSwingHigh: setup.internalSwingHigh,
          candleCloseMs: setup.candleCloseMs || undefined,
          matchedEvents: [],
          summary: buildAutoTradeLogSummary({
            status: 'skipped',
            strategyTag: 'RULE',
            side: setup.side,
            timeframe: testTf,
            slSource: setup.slSource,
            simulated: true,
          }),
          reason: `Paper test skipped: live fill (${liveMark || 'n/a'}) invalidated SL (${setup.stopLoss}) or TP (${setup.takeProfit ?? 'none'})`,
          simulated: true,
        });
        return;
      }
      setPaperAccount((prev) =>
        placePaperOrder(prev, {
          id: orderId,
          symbol: setup.symbol,
          side: setup.side,
          orderType: 'Market',
          qty: setup.qty,
          entryPrice: setup.entryPrice,
          livePrice: liveMark,
          leverage: paperLeverage,
          takeProfit: setup.takeProfit,
          stopLoss: setup.stopLoss,
          trailingStop: setup.trailingStop ?? undefined,
          rejectInvalidBrackets: true,
          nowMs,
        })
      );
      pushAutoTradeLog({
        id: orderId,
        timestampMs: nowMs,
        status: 'filled',
        platform: 'paper',
        strategyTag: 'RULE',
        symbol: setup.symbol,
        timeframe: testTf,
        side: setup.side,
        entryPrice: liveMark,
        stopLoss: setup.stopLoss,
        takeProfit: setup.takeProfit,
        priceScale: setup.priceScale,
        tickSize: setup.tickSize,
        slSource: setup.slSource,
        slDist: setup.slDist,
        slPct: setup.slPct,
        atrValue: setup.atrValue,
        internalSwingLow: setup.internalSwingLow,
        internalSwingHigh: setup.internalSwingHigh,
        qty: setup.qty,
        notionalUsd: setup.notionalUsd,
        marginUsd: setup.marginUsd,
        leverage: paperLeverage,
        riskUsd: setup.riskUsd,
        rewardUsd: setup.rewardUsd,
        riskReward: setup.riskReward,
        trailingSummary: setup.trailingSummary ?? undefined,
        trailingActivationPrice: setup.trailingStop?.activationPrice ?? null,
        trailingCallbackDist: setup.trailingStop?.callbackDist ?? null,
        candleCloseMs: setup.candleCloseMs || undefined,
        matchedEvents: [],
        summary: buildAutoTradeLogSummary({
          status: 'filled',
          strategyTag: 'RULE',
          side: setup.side,
          timeframe: testTf,
          slSource: setup.slSource,
          simulated: true,
        }),
        reason: `Paper test fill (${setup.slSource})`,
        orderId,
        simulated: true,
      });
      try {
        const cleanSym = setup.symbol.trim().toUpperCase();
        const existingDoc = loadVelaDrawingsDoc(cleanSym) ?? { version: 1, drawings: [] };
        const maxZ = existingDoc.drawings.reduce(
          (acc, d) => (typeof d?.zIndex === 'number' && Number.isFinite(d.zIndex) ? Math.max(acc, d.zIndex) : acc),
          0
        );
        const testRiskPct =
          paperAccountRef.current.balanceUsd > 0
            ? Math.max(0.05, Math.min(25, (setup.riskUsd / paperAccountRef.current.balanceUsd) * 100))
            : 1;
        const drawing = buildAutoTradePositionDrawing({
          symbol: cleanSym,
          timeframe: testTf,
          side: setup.side,
          entryPrice: liveMark,
          stopLoss: setup.stopLoss,
          takeProfit: setup.takeProfit,
          candleTimeSec: setup.candleTimeSec,
          candleCloseMs: setup.candleCloseMs || nowMs,
          candlesWidth: 10,
          accountBalanceUsd: paperAccountRef.current.balanceUsd,
          riskPercent: testRiskPct,
          label: `AUTO ${testTf} ${setup.side === 'Buy' ? 'LONG' : 'SHORT'}`,
          zIndex: maxZ + 1,
          createdAtMs: nowMs,
        });
        if (
          drawing &&
          !hasMatchingAutoTradePositionDrawing(existingDoc.drawings, drawing.id)
        ) {
          saveVelaDrawingsDoc(
            cleanSym,
            {
              version: existingDoc.version || 1,
              drawings: [
                ...existingDoc.drawings,
                drawing as unknown as (typeof existingDoc.drawings)[number],
              ],
            },
            { source: 'auto-trade' }
          );
          const seenIds = loadBackfilledAutoTradeDrawingIds();
          seenIds.add(drawing.id);
          saveBackfilledAutoTradeDrawingIds(seenIds);
          scheduleDrawingsPushRef.current?.(100);
        }
      } catch {
        // Never interrupt paper test fill if drawing persistence fails
      }
      void triggerHaptic('medium');
    },
    [pushAutoTradeLog]
  );

  handleAutoTradeAlertRef.current = (log: AlertLogRecord) => {
    const cfg = autoTradeConfigRef.current;
    if (!cfg.enabled) return;
    const deps = autoTradeDepsRef.current;
    const smcRules = loadSmcSentinelRules();
    const match = matchAlertToAutoTrade(log, cfg, smcRules, deps.activeSymbol);
    if (!match.matched || !match.side || !match.timeframe || !match.strategyTag) {
      return;
    }

    const armedPaper = Boolean(cfg.armedAccounts?.paper ?? (cfg.enabled && cfg.platform === 'paper'));
    const armedBybitSlots: BybitAccountSlot[] = (['bybit_1', 'bybit_2'] as const).filter(
      (slot) => Boolean(cfg.armedAccounts?.[slot] ?? (cfg.enabled && cfg.platform === slot))
    );
    if (!armedPaper && armedBybitSlots.length === 0) return;

    const bybitInterval = mapTimeframeToBybitInterval(match.timeframe);
    const parsedAlertTs = log.triggeredAt ? Date.parse(log.triggeredAt) : NaN;
    const alertTriggeredAtMs =
      Number.isFinite(parsedAlertTs) && parsedAlertTs > 0 ? parsedAlertTs : Date.now();
    const closeTimeMs =
      typeof log.closeTimeMs === 'number' && Number.isFinite(log.closeTimeMs) && log.closeTimeMs > 0
        ? log.closeTimeMs
        : alertTriggeredAtMs;
    const alertMessage = typeof log.message === 'string' && log.message.trim() ? log.message.trim() : undefined;

    const hasActiveBybitSymbol = (slot: BybitAccountSlot, rawSym: string): boolean => {
      const clean = rawSym.trim().toUpperCase();
      const dash = deps.bybitDashboards[slot];
      if (!dash) return false;
      if (dash.positions.some((p) => p.symbol.trim().toUpperCase() === clean && p.size > 0)) {
        return true;
      }
      return dash.openOrders.some(
        (o) => o.symbol.trim().toUpperCase() === clean && !o.reduceOnly
      );
    };

    const logSkipped = (
      platform: 'paper' | BybitAccountSlot,
      sym: string,
      reason: string,
      extra?: Partial<AutoTradeExecutionLog>
    ) => {
      const skipTs = Date.now();
      pushAutoTradeLog({
        id: `skip-${platform}-${skipTs}-${sym}-${Math.random().toString(36).slice(2, 5)}`,
        timestampMs: skipTs,
        status: 'skipped',
        platform,
        strategyTag: match.strategyTag!,
        symbol: sym,
        timeframe: match.timeframe!,
        side: match.side!,
        candleCloseMs: closeTimeMs,
        alertTriggeredAtMs,
        latencyMs: Math.max(0, skipTs - alertTriggeredAtMs),
        matchedEvents: match.matchedEvents,
        ruleName: log.ruleName,
        alertMessage,
        summary: buildAutoTradeLogSummary({
          status: 'skipped',
          strategyTag: match.strategyTag!,
          side: match.side!,
          timeframe: match.timeframe!,
          ruleName: log.ruleName,
          matchedEvents: match.matchedEvents,
          slSource: extra?.slSource,
          reason,
        }),
        reason,
        ...extra,
      });
    };

    const appendAutoTradePositionDrawing = (params: {
      symbol: string;
      timeframe: NonNullable<typeof match.timeframe>;
      side: 'Buy' | 'Sell';
      entryPrice: number;
      stopLoss: number;
      takeProfit: number | null;
      candleTimeSec?: number;
      candleCloseMs?: number;
      accountBalanceUsd: number;
      riskPercent: number;
      platform: 'paper' | BybitAccountSlot;
    }) => {
      try {
        const cleanSym = params.symbol.trim().toUpperCase();
        const existingDoc = loadVelaDrawingsDoc(cleanSym) ?? { version: 1, drawings: [] };
        const dedupedExisting = dedupeAutoTradePositionDrawings(existingDoc.drawings);
        const maxZ = dedupedExisting.drawings.reduce(
          (acc, d) => (typeof d?.zIndex === 'number' && Number.isFinite(d.zIndex) ? Math.max(acc, d.zIndex) : acc),
          0
        );
        const drawing = buildAutoTradePositionDrawing({
          symbol: cleanSym,
          timeframe: params.timeframe,
          side: params.side,
          entryPrice: params.entryPrice,
          stopLoss: params.stopLoss,
          takeProfit: params.takeProfit,
          candleTimeSec: params.candleTimeSec,
          candleCloseMs: params.candleCloseMs,
          candlesWidth: 10,
          accountBalanceUsd: params.accountBalanceUsd,
          riskPercent: params.riskPercent,
          label: `AUTO ${params.timeframe} ${params.side === 'Buy' ? 'LONG' : 'SHORT'}`,
          zIndex: maxZ + 1,
          createdAtMs: Date.now(),
        });
        if (!drawing) return;
        if (hasMatchingAutoTradePositionDrawing(dedupedExisting.drawings, drawing.id)) {
          if (dedupedExisting.removedCount > 0) {
            saveVelaDrawingsDoc(
              cleanSym,
              { version: existingDoc.version || 1, drawings: dedupedExisting.drawings },
              { source: 'auto-trade' }
            );
            scheduleDrawingsPushRef.current?.(100);
          }
          return;
        }
        const nextDoc = {
          version: existingDoc.version || 1,
          drawings: [
            ...dedupedExisting.drawings,
            drawing as unknown as (typeof existingDoc.drawings)[number],
          ],
        };
        saveVelaDrawingsDoc(cleanSym, nextDoc, { source: 'auto-trade' });
        const seenIds = loadBackfilledAutoTradeDrawingIds();
        seenIds.add(drawing.id);
        saveBackfilledAutoTradeDrawingIds(seenIds);
        scheduleDrawingsPushRef.current?.(100);
      } catch {
        // Never interrupt execution logging if chart drawing persistence fails
      }
    };

    for (const rawSym of match.symbols) {
      const sym = rawSym.trim().toUpperCase();
      if (!sym) continue;

      const dedupKey = buildAutoTradeDedupKey({
        symbol: sym,
        timeframe: match.timeframe,
        side: match.side,
        closeTimeMs,
      });
      if (autoTradeDedupRef.current.has(dedupKey) || autoTradeInFlightRef.current.has(dedupKey)) {
        continue;
      }

      // Synchronously filter & reserve accounts BEFORE any await so burst alerts can NEVER
      // double-enter the same ticker or exceed each account's own maxConcurrentPositions/cooldown.
      const paperRisk = getAccountRiskConfig(cfg, 'paper');
      const nowCheckMs = Date.now();
      let runPaper = false;
      if (armedPaper) {
        const paperSymLock = `paper:${sym}`;
        const lastPaperAt = autoTradeLastAtBySymbolRef.current[paperSymLock] ?? 0;
        if (
          autoTradeSymbolInFlightRef.current.has(paperSymLock) ||
          hasActivePaperSymbol(paperAccountRef.current, sym)
        ) {
          logSkipped('paper', sym, `${sym} already has an open position or pending entry in paper`);
        } else if (
          paperRisk.cooldownMinutes > 0 &&
          nowCheckMs - lastPaperAt < paperRisk.cooldownMinutes * 60_000
        ) {
          logSkipped('paper', sym, `Cooldown active (${paperRisk.cooldownMinutes}m)`);
        } else if (
          paperAccountRef.current.positions.length + autoTradeReservedSlotsRef.current.paper >=
          paperRisk.maxConcurrentPositions
        ) {
          logSkipped('paper', sym, `Max open positions (${paperRisk.maxConcurrentPositions}) reached`);
        } else {
          runPaper = true;
        }
      }

      const eligibleBybitSlots: BybitAccountSlot[] = [];
      if (armedBybitSlots.length > 0) {
        const connectedSlots = armedBybitSlots.filter((s) => deps.bybitStatuses[s]?.connected);
        for (const offSlot of armedBybitSlots) {
          if (!connectedSlots.includes(offSlot)) {
            const errTs = Date.now();
            const reason = `${offSlot} not connected`;
            pushAutoTradeLog({
              id: `err-${offSlot}-${errTs}-${sym}`,
              timestampMs: errTs,
              status: 'error',
              platform: offSlot,
              strategyTag: match.strategyTag!,
              symbol: sym,
              timeframe: match.timeframe!,
              side: match.side!,
              candleCloseMs: closeTimeMs,
              alertTriggeredAtMs,
              latencyMs: Math.max(0, errTs - alertTriggeredAtMs),
              matchedEvents: match.matchedEvents,
              ruleName: log.ruleName,
              alertMessage,
              summary: buildAutoTradeLogSummary({
                status: 'error',
                strategyTag: match.strategyTag!,
                side: match.side!,
                timeframe: match.timeframe!,
                ruleName: log.ruleName,
                matchedEvents: match.matchedEvents,
                reason,
              }),
              reason,
            });
          }
        }

        const otherBybitHolder = (['bybit_1', 'bybit_2'] as const).find(
          (slot) =>
            autoTradeSymbolInFlightRef.current.has(`${slot}:${sym}`) ||
            hasActiveBybitSymbol(slot, sym)
        );
        const reversalCooldownHit = findRecentOppositeClosedPosition({
          closedPnlBySlot: {
            bybit_1: deps.bybitDashboards.bybit_1?.closedPnl,
            bybit_2: deps.bybitDashboards.bybit_2?.closedPnl,
          },
          symbol: sym,
          nextSide: match.side!,
          nowMs: nowCheckMs,
          cooldownMs: BYBIT_REVERSAL_COOLDOWN_MS,
        });
        for (const slot of connectedSlots) {
          const slotRisk = getAccountRiskConfig(cfg, slot);
          const lastSlotAt = autoTradeLastAtBySymbolRef.current[`${slot}:${sym}`] ?? 0;
          if (otherBybitHolder) {
            const ownerMsg =
              otherBybitHolder === slot
                ? `${sym} already has an open position or working entry order on ${slot}`
                : `${sym} blocked: ${otherBybitHolder} already holds an open position or pending entry on ${sym}`;
            logSkipped(slot, sym, ownerMsg);
          } else if (reversalCooldownHit) {
            logSkipped(
              slot,
              sym,
              formatReversalCooldownReason({
                symbol: sym,
                nextSide: match.side!,
                hit: reversalCooldownHit,
                cooldownMs: BYBIT_REVERSAL_COOLDOWN_MS,
              })
            );
          } else if (
            slotRisk.cooldownMinutes > 0 &&
            nowCheckMs - lastSlotAt < slotRisk.cooldownMinutes * 60_000
          ) {
            logSkipped(slot, sym, `Cooldown active (${slotRisk.cooldownMinutes}m) on ${slot}`);
          } else if (
            (deps.bybitDashboards[slot]?.positions.length ?? 0) +
              autoTradeReservedSlotsRef.current[slot] >=
            slotRisk.maxConcurrentPositions
          ) {
            logSkipped(slot, sym, `Max open positions (${slotRisk.maxConcurrentPositions}) reached on ${slot}`);
          } else {
            eligibleBybitSlots.push(slot);
          }
        }
      }

      if (!runPaper && eligibleBybitSlots.length === 0) {
        continue;
      }

      // Claim synchronous locks & slot reservations before awaiting klines/API
      const lockedSymbolKeys: string[] = [];
      const reservedPlatforms: Array<'paper' | BybitAccountSlot> = [];
      autoTradeInFlightRef.current.add(dedupKey);
      if (runPaper) {
        const key = `paper:${sym}`;
        autoTradeSymbolInFlightRef.current.add(key);
        lockedSymbolKeys.push(key);
        autoTradeReservedSlotsRef.current.paper += 1;
        reservedPlatforms.push('paper');
      }
      for (const slot of eligibleBybitSlots) {
        const key = `${slot}:${sym}`;
        autoTradeSymbolInFlightRef.current.add(key);
        lockedSymbolKeys.push(key);
        autoTradeReservedSlotsRef.current[slot] += 1;
        reservedPlatforms.push(slot);
      }

      const runAsync = async () => {
        try {
          // Fetch klines once for shared candle-close setup math (never reuse stale active chart bars)
          const fetchNowMs = Date.now();
          let klines: BybitKline[];
          if (
            sym === deps.activeSymbol &&
            bybitInterval === deps.activeInterval &&
            deps.activeKlines.length >= 25 &&
            areKlinesFresh(deps.activeKlines, bybitInterval, fetchNowMs)
          ) {
            klines = deps.activeKlines;
          } else {
            const fetched = await fetchKlines({ symbol: sym, interval: bybitInterval, limit: 200 });
            klines = fetched.klines;
          }

          const instrument = deps.instrumentsBySymbol.get(sym) ?? null;
          const freshSampleForFallback = liveSessionPricesRef.current[sym];
          const freshFallbackTicker =
            freshSampleForFallback &&
            Number.isFinite(freshSampleForFallback.price) &&
            freshSampleForFallback.price > 0 &&
            Date.now() - freshSampleForFallback.receivedAtMs <= 15_000
              ? freshSampleForFallback.price
              : undefined;
          const fallbackPrice = log.triggerPrice || freshFallbackTicker;
          let anyExecuted = false;

          // 1. PAPER mode execution (100% isolated from Bybit / CFT Prop Guard)
          if (runPaper) {
            if (hasActivePaperSymbol(paperAccountRef.current, sym)) {
              logSkipped('paper', sym, `${sym} already has an open position or pending entry in paper`);
            } else if (paperAccountRef.current.positions.length >= paperRisk.maxConcurrentPositions) {
              logSkipped('paper', sym, `Max open positions (${paperRisk.maxConcurrentPositions}) reached`);
            } else {
              const paperBal = paperAccountRef.current.balanceUsd;
              const paperSetup = computeAutoTradeSetup({
                symbol: sym,
                interval: bybitInterval,
                klines,
                side: match.side!,
                config: cfg,
                platform: 'paper',
                matchedEvents: match.matchedEvents,
                accountBalanceUsd: paperBal,
                instrument,
                fallbackEntryPrice: fallbackPrice,
              });
              if (!paperSetup.valid) {
                logSkipped('paper', sym, paperSetup.error ?? 'Setup validation failed', {
                  entryPrice: paperSetup.entryPrice || undefined,
                  stopLoss: paperSetup.stopLoss || undefined,
                  takeProfit: paperSetup.takeProfit,
                  priceScale: paperSetup.priceScale,
                  tickSize: paperSetup.tickSize,
                  slSource: paperSetup.slSource,
                  slDist: paperSetup.slDist || undefined,
                  slPct: paperSetup.slPct || undefined,
                  atrValue: paperSetup.atrValue,
                  internalSwingLow: paperSetup.internalSwingLow,
                  internalSwingHigh: paperSetup.internalSwingHigh,
                  candleCloseMs: paperSetup.candleCloseMs || closeTimeMs,
                });
              } else {
                const nowMs = Date.now();
                const maxPaperLev =
                  instrument?.maxLeverage && instrument.maxLeverage > 0 ? instrument.maxLeverage : 100;
                const effPaperLeverage = Math.max(1, Math.min(paperRisk.leverage, maxPaperLev));
                // Never read deps.tickers[sym] here (it can hold hours-old localStorage cache).
                const paperLivePrice = resolveFreshPaperFillPrice({
                  liveSample: liveSessionPricesRef.current[sym],
                  klines,
                  interval: bybitInterval,
                  setupEntryPrice: paperSetup.entryPrice,
                  nowMs,
                });
                const isPaperRestingLimit =
                  paperSetup.orderType === 'Limit' &&
                  Number.isFinite(paperLivePrice) &&
                  paperLivePrice > 0 &&
                  (paperSetup.side === 'Buy'
                    ? paperSetup.entryPrice < paperLivePrice
                    : paperSetup.entryPrice > paperLivePrice);
                const paperCheckPrice = isPaperRestingLimit ? paperSetup.entryPrice : paperLivePrice;
                if (
                  !isPaperFillBracketValid({
                    side: paperSetup.side,
                    fillPrice: paperCheckPrice,
                    stopLoss: paperSetup.stopLoss,
                    takeProfit: paperSetup.takeProfit,
                  })
                ) {
                  logSkipped(
                    'paper',
                    sym,
                    `${isPaperRestingLimit ? 'Limit' : 'Live fill'} (${paperCheckPrice || 'n/a'}) invalidated SL (${paperSetup.stopLoss}) or TP (${paperSetup.takeProfit ?? 'none'})`,
                    {
                      entryPrice: paperCheckPrice || paperSetup.entryPrice || undefined,
                      stopLoss: paperSetup.stopLoss || undefined,
                      takeProfit: paperSetup.takeProfit,
                      priceScale: paperSetup.priceScale,
                      tickSize: paperSetup.tickSize,
                      slSource: paperSetup.slSource,
                      slDist: paperSetup.slDist || undefined,
                      slPct: paperSetup.slPct || undefined,
                      atrValue: paperSetup.atrValue,
                      internalSwingLow: paperSetup.internalSwingLow,
                      internalSwingHigh: paperSetup.internalSwingHigh,
                      candleCloseMs: paperSetup.candleCloseMs || closeTimeMs,
                    }
                  );
                } else {
                  // Deterministic ID ensures mobile + desktop tabs reacting to the same alert reconcile to 1 position
                  const orderId = `auto-paper-${sym}-${match.timeframe}-${Math.round(closeTimeMs)}`;
                  const orderInput = {
                    id: orderId,
                    symbol: sym,
                    side: paperSetup.side,
                    orderType: paperSetup.orderType,
                    qty: paperSetup.qty,
                    entryPrice: paperSetup.entryPrice,
                    livePrice: paperLivePrice,
                    leverage: effPaperLeverage,
                    takeProfit: paperSetup.takeProfit,
                    stopLoss: paperSetup.stopLoss,
                    trailingStop: paperSetup.trailingStop ?? undefined,
                    rejectIfSymbolOpen: true,
                    rejectInvalidBrackets: true,
                    maxOpenPositions: paperRisk.maxConcurrentPositions,
                    nowMs,
                    expiresAtMs: paperSetup.expiresAtMs ?? undefined,
                    entrySource: paperSetup.entrySource,
                    timeframe: match.timeframe!,
                    cancelOnTpHit: cfg.cancelLimitOnTpHit,
                    cancelOnOppositeBreak: cfg.cancelLimitOnOppositeBreak,
                    isAutoTrade: true,
                    strategyTag: match.strategyTag!,
                    initialRiskDist: paperSetup.slDist,
                    breakevenTriggerPrice: paperSetup.breakevenTriggerPrice ?? undefined,
                    breakevenStopPrice: paperSetup.breakevenStopPrice ?? undefined,
                  };
                  const paperRiskPct =
                    paperRisk.riskMode === 'risk_pct'
                      ? paperRisk.riskValue
                      : paperBal > 0
                        ? Math.max(0.05, Math.min(25, (paperSetup.riskUsd / paperBal) * 100))
                        : 1;
                  const prevPending = pendingPaperAutoTradeEffectsRef.current.get(orderId);
                  if (prevPending) {
                    clearTimeout(prevPending.timerId);
                  }
                  const timerId = setTimeout(() => {
                    const item = pendingPaperAutoTradeEffectsRef.current.get(orderId);
                    if (!item) return;
                    pendingPaperAutoTradeEffectsRef.current.delete(orderId);
                    const committed =
                      paperAccountRef.current.positions.some((p) => p.id === orderId) ||
                      paperAccountRef.current.orders.some((o) => o.id === orderId) ||
                      paperAccountRef.current.history.some((h) => h.id === orderId);
                    if (committed) {
                      item.onAccepted();
                    } else {
                      item.onRejected();
                    }
                  }, 2500);
                  pendingPaperAutoTradeEffectsRef.current.set(orderId, {
                    timerId,
                    onAccepted: () => {
                      autoTradeLastAtBySymbolRef.current[`paper:${sym}`] = nowMs;
                      autoTradeDedupRef.current.add(dedupKey);
                      saveExecutedDedupKeys(autoTradeDedupRef.current);
                      appendAutoTradePositionDrawing({
                        symbol: sym,
                        timeframe: match.timeframe!,
                        side: paperSetup.side,
                        entryPrice: paperCheckPrice,
                        stopLoss: paperSetup.stopLoss,
                        takeProfit: paperSetup.takeProfit,
                        candleTimeSec: paperSetup.candleTimeSec,
                        candleCloseMs: paperSetup.candleCloseMs || closeTimeMs,
                        accountBalanceUsd: paperBal,
                        riskPercent: paperRiskPct,
                        platform: 'paper',
                      });
                      pushAutoTradeLog({
                        id: orderId,
                        timestampMs: nowMs,
                        status: 'filled',
                        platform: 'paper',
                        strategyTag: match.strategyTag!,
                        symbol: sym,
                        timeframe: match.timeframe!,
                        side: paperSetup.side,
                        orderType: paperSetup.orderType,
                        entryPrice: paperCheckPrice,
                        entrySource: paperSetup.entrySource,
                        expiresAtMs: paperSetup.expiresAtMs,
                        breakevenTriggerPrice: paperSetup.breakevenTriggerPrice,
                        breakevenStopPrice: paperSetup.breakevenStopPrice,
                        stopLoss: paperSetup.stopLoss,
                        takeProfit: paperSetup.takeProfit,
                        priceScale: paperSetup.priceScale,
                        tickSize: paperSetup.tickSize,
                        slSource: paperSetup.slSource,
                        slDist: paperSetup.slDist,
                        slPct: paperSetup.slPct,
                        atrValue: paperSetup.atrValue,
                        internalSwingLow: paperSetup.internalSwingLow,
                        internalSwingHigh: paperSetup.internalSwingHigh,
                        qty: paperSetup.qty,
                        notionalUsd: paperSetup.notionalUsd,
                        marginUsd: paperSetup.marginUsd,
                        leverage: effPaperLeverage,
                        riskUsd: paperSetup.riskUsd,
                        rewardUsd: paperSetup.rewardUsd,
                        riskReward: paperSetup.riskReward,
                        trailingSummary: paperSetup.trailingSummary ?? undefined,
                        trailingActivationPrice: paperSetup.trailingStop?.activationPrice ?? null,
                        trailingCallbackDist: paperSetup.trailingStop?.callbackDist ?? null,
                        candleCloseMs: paperSetup.candleCloseMs || closeTimeMs,
                        alertTriggeredAtMs,
                        latencyMs: Math.max(0, nowMs - alertTriggeredAtMs),
                        matchedEvents: match.matchedEvents,
                        ruleName: log.ruleName,
                        alertMessage,
                        summary: buildAutoTradeLogSummary({
                          status: 'filled',
                          strategyTag: match.strategyTag!,
                          side: paperSetup.side,
                          timeframe: match.timeframe!,
                          orderType: paperSetup.orderType,
                          entrySource: paperSetup.entrySource,
                          ruleName: log.ruleName,
                          matchedEvents: match.matchedEvents,
                          slSource: paperSetup.slSource,
                        }),
                        reason:
                          paperSetup.orderType === 'Limit'
                            ? `${match.strategyTag} limit @ ${paperSetup.entrySource ?? 'structure'} (${paperSetup.slSource})`
                            : `${match.strategyTag} close entry (${paperSetup.slSource})`,
                        orderId,
                      });
                      if (paperSetup.orderType === 'Limit') {
                        void sendLimitOrderTelegramAlert({
                          orderId,
                          status: 'placed',
                          platform: 'paper',
                          symbol: sym,
                          timeframe: match.timeframe!,
                          side: paperSetup.side,
                          entryPrice: paperSetup.entryPrice,
                          entrySource: paperSetup.entrySource,
                          stopLoss: paperSetup.stopLoss,
                          takeProfit: paperSetup.takeProfit,
                          riskReward: paperSetup.riskReward,
                          fillDistancePct: computeLimitFillDistancePct({
                            side: paperSetup.side,
                            entryPrice: paperSetup.entryPrice,
                            livePrice: paperLivePrice,
                          }),
                          expiresAtMs: paperSetup.expiresAtMs,
                        }).catch(() => undefined);
                      }
                    },
                    onRejected: () => {
                      logSkipped(
                        'paper',
                        sym,
                        `${sym} skipped: duplicate entry, invalid bracket, or max open positions (${paperRisk.maxConcurrentPositions}) reached`
                      );
                    },
                  });
                  setPaperAccount((prev) => placePaperOrder(prev, orderInput));
                }
              }
            }
          }

          // 2. Live Bybit API accounts (bybit_1 / bybit_2) routed exclusively through Prop Guard
          //    - Single armed slot -> strictly targets ONLY that slot via allowedAccountIds
          //    - Both armed -> uses Rotate / Copy Both / Primary Only + atomic same-ticker mutex
          if (eligibleBybitSlots.length > 0) {
            const readyBybitSlots: Array<{ slot: BybitAccountSlot; balance: number }> = [];
            const slotBalMap = new Map<BybitAccountSlot, number>();
            for (const slot of eligibleBybitSlots) {
              const wallet = deps.bybitDashboards[slot]?.wallet;
              const rawBal = wallet?.totalAvailableBalance ?? wallet?.totalEquity;
              if (typeof rawBal === 'number' && Number.isFinite(rawBal) && rawBal > 0) {
                readyBybitSlots.push({ slot, balance: rawBal });
                slotBalMap.set(slot, rawBal);
              } else {
                logSkipped(slot, sym, `wallet balance not synced on ${slot}`);
              }
            }

            if (readyBybitSlots.length > 0) {
              const setupBySlot = new Map<BybitAccountSlot, AutoTradeComputedSetup>();
              for (const entry of readyBybitSlots) {
                const slotSetup = computeAutoTradeSetup({
                  symbol: sym,
                  interval: bybitInterval,
                  klines,
                  side: match.side!,
                  config: cfg,
                  platform: entry.slot,
                  matchedEvents: match.matchedEvents,
                  accountBalanceUsd: entry.balance,
                  instrument,
                  fallbackEntryPrice: fallbackPrice,
                });
                setupBySlot.set(entry.slot, slotSetup);
              }

              const validSlots = readyBybitSlots.filter((entry) => {
                const s = setupBySlot.get(entry.slot);
                if (!s || !s.valid) {
                  logSkipped(entry.slot, sym, s?.error ?? 'Setup validation failed', {
                    entryPrice: s?.entryPrice || undefined,
                    stopLoss: s?.stopLoss || undefined,
                    takeProfit: s?.takeProfit,
                    priceScale: s?.priceScale,
                    tickSize: s?.tickSize,
                    slSource: s?.slSource,
                    slDist: s?.slDist || undefined,
                    slPct: s?.slPct || undefined,
                    atrValue: s?.atrValue,
                    internalSwingLow: s?.internalSwingLow,
                    internalSwingHigh: s?.internalSwingHigh,
                    candleCloseMs: s?.candleCloseMs || closeTimeMs,
                  });
                  return false;
                }
                return true;
              });

              if (validSlots.length > 0) {
                const refSlot = validSlots[0].slot;
                const refBal = validSlots[0].balance;
                const refRisk = getAccountRiskConfig(cfg, refSlot);
                const bybitSetup = setupBySlot.get(refSlot)!;
                const allowedAccountIds = validSlots.map((v) => v.slot);
                const smcEventId = `smc-${sym}-${match.timeframe}-${Math.round(closeTimeMs)}`;
                const globalRiskPct =
                  refRisk.riskMode === 'risk_pct'
                    ? refRisk.riskValue
                    : bybitSetup.entryPrice > 0 && refBal > 0
                      ? Math.max(0.05, Math.min(25, (bybitSetup.riskUsd / refBal) * 100))
                      : 1;
                const accountRiskOverrides: Partial<
                  Record<BybitAccountSlot, { riskMode: 'risk_pct' | 'risk_usd'; riskValue: number; leverage: number }>
                > = {};
                for (const slot of allowedAccountIds) {
                  const sr = getAccountRiskConfig(cfg, slot);
                  accountRiskOverrides[slot] = {
                    riskMode: sr.riskMode,
                    riskValue: sr.riskValue,
                    leverage: sr.leverage,
                  };
                }
                const copyRes = await executePropGuardCopyTrade({
                  symbol: sym,
                  side: bybitSetup.side,
                  orderType: bybitSetup.orderType,
                  entryPrice: bybitSetup.entryPrice,
                  stopLoss: bybitSetup.stopLoss,
                  takeProfit: bybitSetup.takeProfit,
                  trailingStopDist: bybitSetup.trailingStop?.callbackDist ?? null,
                  trailingActivationPrice: bybitSetup.trailingStop?.activationPrice ?? null,
                  globalRiskPct,
                  accountRiskOverrides,
                  allowedAccountIds,
                  smcEventId,
                  timeframe: match.timeframe!,
                  ruleName: log.ruleName,
                });
                const fillTs = Date.now();
                if (copyRes.results.some((r) => r.status === 'filled')) {
                  anyExecuted = true;
                }
                for (const accRes of copyRes.results) {
                  const slotRisk = getAccountRiskConfig(cfg, accRes.accountId);
                  const slotSetup = setupBySlot.get(accRes.accountId) ?? null;
                  const slotBal = slotBalMap.get(accRes.accountId);
                  const maxSlotLev =
                    instrument?.maxLeverage && instrument.maxLeverage > 0 ? instrument.maxLeverage : 100;
                  const effSlotLeverage = Math.max(1, Math.min(slotRisk.leverage, maxSlotLev));
                  if (accRes.status === 'filled') {
                    autoTradeLastAtBySymbolRef.current[`${accRes.accountId}:${sym}`] = fillTs;
                    const appliedPct =
                      accRes.riskPctApplied ??
                      (slotRisk.riskMode === 'risk_pct'
                        ? slotRisk.riskValue
                        : slotBal && slotBal > 0
                          ? Math.max(0.05, Math.min(25, (slotRisk.riskValue / slotBal) * 100))
                          : globalRiskPct);
                    appendAutoTradePositionDrawing({
                      symbol: sym,
                      timeframe: match.timeframe!,
                      side: bybitSetup.side,
                      entryPrice: bybitSetup.entryPrice,
                      stopLoss: bybitSetup.stopLoss,
                      takeProfit: bybitSetup.takeProfit,
                      candleTimeSec: bybitSetup.candleTimeSec,
                      candleCloseMs: bybitSetup.candleCloseMs || closeTimeMs,
                      accountBalanceUsd: slotBal ?? 0,
                      riskPercent: appliedPct,
                      platform: accRes.accountId,
                    });
                  }
                  const resolvedQty = accRes.qty ?? slotSetup?.qty;
                  const notionalUsd =
                    typeof accRes.qty === 'number' && accRes.qty > 0
                      ? accRes.qty * bybitSetup.entryPrice
                      : slotSetup?.notionalUsd;
                  const marginUsd =
                    typeof notionalUsd === 'number' && effSlotLeverage > 0
                      ? notionalUsd / effSlotLeverage
                      : slotSetup?.marginUsd;
                  const riskUsd =
                    typeof accRes.riskUsd === 'number'
                      ? accRes.riskUsd
                      : slotSetup?.riskUsd;
                  const rewardUsd =
                    bybitSetup.riskReward && typeof accRes.riskUsd === 'number'
                      ? accRes.riskUsd * bybitSetup.riskReward
                      : slotSetup?.rewardUsd ?? null;
                  pushAutoTradeLog({
                    id: accRes.orderId || `pg-${accRes.accountId}-${fillTs}-${Math.random().toString(36).slice(2, 6)}`,
                    timestampMs: fillTs,
                    status: accRes.status,
                    platform: accRes.accountId,
                    strategyTag: match.strategyTag!,
                    symbol: sym,
                    timeframe: match.timeframe!,
                    side: bybitSetup.side,
                    orderType: bybitSetup.orderType,
                    entryPrice: bybitSetup.entryPrice,
                    entrySource: bybitSetup.entrySource,
                    expiresAtMs: bybitSetup.expiresAtMs,
                    breakevenTriggerPrice: bybitSetup.breakevenTriggerPrice,
                    breakevenStopPrice: bybitSetup.breakevenStopPrice,
                    stopLoss: bybitSetup.stopLoss,
                    takeProfit: bybitSetup.takeProfit,
                    priceScale: bybitSetup.priceScale,
                    tickSize: bybitSetup.tickSize,
                    slSource: bybitSetup.slSource,
                    slDist: bybitSetup.slDist,
                    slPct: bybitSetup.slPct,
                    atrValue: bybitSetup.atrValue,
                    internalSwingLow: bybitSetup.internalSwingLow,
                    internalSwingHigh: bybitSetup.internalSwingHigh,
                    qty: resolvedQty,
                    notionalUsd,
                    marginUsd,
                    leverage: effSlotLeverage,
                    riskUsd,
                    rewardUsd,
                    riskReward: bybitSetup.riskReward,
                    trailingSummary: bybitSetup.trailingSummary ?? undefined,
                    trailingActivationPrice: bybitSetup.trailingStop?.activationPrice ?? null,
                    trailingCallbackDist: bybitSetup.trailingStop?.callbackDist ?? null,
                    candleCloseMs: bybitSetup.candleCloseMs || closeTimeMs,
                    alertTriggeredAtMs,
                    latencyMs: Math.max(0, fillTs - alertTriggeredAtMs),
                    matchedEvents: match.matchedEvents,
                    ruleName: log.ruleName,
                    alertMessage,
                    summary: buildAutoTradeLogSummary({
                      status: accRes.status,
                      strategyTag: match.strategyTag!,
                      side: bybitSetup.side,
                      timeframe: match.timeframe!,
                      orderType: bybitSetup.orderType,
                      entrySource: bybitSetup.entrySource,
                      ruleName: log.ruleName,
                      matchedEvents: match.matchedEvents,
                      slSource: bybitSetup.slSource,
                      reason: accRes.reason,
                    }),
                    reason:
                      bybitSetup.orderType === 'Limit'
                        ? `${copyRes.routingMode} · Limit @ ${bybitSetup.entrySource ?? 'structure'} · ${accRes.reason}`
                        : `${copyRes.routingMode} · ${accRes.reason}`,
                    orderId: accRes.orderId,
                  });
                  if (accRes.status === 'filled' && bybitSetup.orderType === 'Limit') {
                    const livePx =
                      liveSessionPricesRef.current[sym]?.price ??
                      fallbackPrice ??
                      bybitSetup.entryPrice;
                    void sendLimitOrderTelegramAlert({
                      orderId: accRes.orderId || `pg-${accRes.accountId}-${fillTs}`,
                      status: 'placed',
                      platform: accRes.accountId,
                      symbol: sym,
                      timeframe: match.timeframe!,
                      side: bybitSetup.side,
                      entryPrice: bybitSetup.entryPrice,
                      entrySource: bybitSetup.entrySource,
                      stopLoss: bybitSetup.stopLoss,
                      takeProfit: bybitSetup.takeProfit,
                      riskReward: bybitSetup.riskReward,
                      fillDistancePct: computeLimitFillDistancePct({
                        side: bybitSetup.side,
                        entryPrice: bybitSetup.entryPrice,
                        livePrice: livePx,
                      }),
                      expiresAtMs: bybitSetup.expiresAtMs,
                    }).catch(() => undefined);
                  }
                }
                void refreshBybitAccountRef.current?.();
              }
            }
          }

          if (anyExecuted) {
            autoTradeDedupRef.current.add(dedupKey);
            saveExecutedDedupKeys(autoTradeDedupRef.current);
          }
        } catch (err) {
          const errTs = Date.now();
          const reason = err instanceof Error ? err.message : 'Auto-trade execution failed';
          pushAutoTradeLog({
            id: `err-${errTs}-${sym}`,
            timestampMs: errTs,
            status: 'error',
            platform: cfg.platform,
            strategyTag: match.strategyTag!,
            symbol: sym,
            timeframe: match.timeframe!,
            side: match.side!,
            candleCloseMs: closeTimeMs,
            alertTriggeredAtMs,
            latencyMs: Math.max(0, errTs - alertTriggeredAtMs),
            matchedEvents: match.matchedEvents,
            ruleName: log.ruleName,
            alertMessage,
            summary: buildAutoTradeLogSummary({
              status: 'error',
              strategyTag: match.strategyTag!,
              side: match.side!,
              timeframe: match.timeframe!,
              ruleName: log.ruleName,
              matchedEvents: match.matchedEvents,
              reason,
            }),
            reason,
          });
        } finally {
          autoTradeInFlightRef.current.delete(dedupKey);
          for (const key of lockedSymbolKeys) {
            autoTradeSymbolInFlightRef.current.delete(key);
          }
          for (const plat of reservedPlatforms) {
            autoTradeReservedSlotsRef.current[plat] = Math.max(
              0,
              autoTradeReservedSlotsRef.current[plat] - 1
            );
          }
        }
      };
      void runAsync();
    }
  };
  const maximizeShortcutHint = shortcutConfig.bindings.toggleMaximizePane
    ? formatShortcutCombo(shortcutConfig.bindings.toggleMaximizePane)
    : undefined;
  const shortcutsHint = shortcutConfig.bindings.openShortcuts
    ? formatShortcutCombo(shortcutConfig.bindings.openShortcuts)
    : undefined;

  const effectiveRightSidebarWidth = rightSidebarWidth;

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden flex flex-col bg-background text-foreground">
      {/* Top Workstation Toolbar (always visible unless user toggles Chart Fullscreen) */}
      {!chartFullscreen && (
        <WorkstationTopToolbar
          symbol={activePane.symbol}
          interval={activePane.interval}
          favoriteTimeframes={favoriteTimeframes}
          chartType={activePane.chartType}
          instrument={activeInstrument}
          ticker={tickers[activePane.symbol]}
          streamConnected={streamConnected}
          streamHealth={streamHealth}
          onReconnectStream={() => wsClient.reconnectNow()}
          layoutType={layoutType}
          syncConfig={syncConfig}
          activeIndicatorCount={activeIndicatorCount}
          activeAlertCount={activeAlertCount}
          replayActive={replayActive}
          rightSidebarOpen={rightSidebarOpen}
          aiBotEnabled={aiBotEnabled}
          saveStatus={saveStatus}
          user={user}
          isMultiPane={visiblePanes.length > 1}
          isPaneMaximized={Boolean(effectiveMaximizedPaneId)}
          onToggleMaximizePane={() => handleToggleMaximizePane()}
          onOpenShortcuts={() => setShortcutsModalOpen(true)}
          maximizeShortcutHint={maximizeShortcutHint}
          shortcutsHint={shortcutsHint}
          onOpenSymbolSearch={() => {
            setSymbolSearchInitialQuery('');
            setSymbolSearchOpen(true);
          }}
          onChangeInterval={handleChangeInterval}
          onToggleFavoriteTimeframe={handleToggleFavoriteTimeframe}
          onChangeChartType={handleChangeChartType}
          onOpenIndicators={() => handleOpenIndicators()}
          onChangeLayoutType={(lt) => {
            setLayoutType(lt);
            const count = getVisiblePaneCount(lt);
            if (!panes.slice(0, count).some((p) => p.id === activePaneId)) {
              setActivePaneId(panes[0]?.id ?? 'pane-1');
            }
          }}
          onToggleSync={handleToggleSync}
          onToggleReplay={toggleReplayMode}
          onOpenDeskHub={() => setDeskHubOpen(true)}
          onOpenAlerts={() => {
            if (isDesktopViewport) {
              setBottomTab('alerts');
              setBottomDrawerOpen(true);
            } else {
              setMobileTab('alerts');
            }
          }}
          onOpenAiBot={() => setAiBotOpen(true)}
          onOpenTradePanel={() => {
            setRightSidebarOpen(true);
            setRightTab('trade');
          }}
          onOpenSnapshot={handleOpenSnapshotModal}
          onToggleFullscreen={() => setChartFullscreen((v) => !v)}
          onOpenSettings={() => {
            setSettingsFocusSection(null);
            setSettingsModalOpen(true);
          }}
          appUpdateAvailable={showApkUpdater && Boolean(appUpdateResult?.updateAvailable)}
          onSaveLayout={() => void handleSaveLayout()}
          onToggleRightSidebar={() => setRightSidebarOpen((v) => !v)}
          photoUrl={firebaseUser?.photoURL ?? null}
          firebaseUsername={firebaseUsername}
          onOpenProfileSettings={() => setProfileSettingsOpen(true)}
          onOpenAuth={() => setAuthModalOpen(true)}
          onLogout={handleLogout}
          canUndoDrawing={velaDrawingUi.canUndo}
          canRedoDrawing={velaDrawingUi.canRedo}
          onUndoDrawing={handleUndoDrawing}
          onRedoDrawing={handleRedoDrawing}
        />
      )}

      {/* Main Middle Row: Desktop Pro Layout + Seamless Mobile Tab Views */}
      <div className="flex-1 flex min-h-0 min-w-0 relative">
        {/* Center Chart Workspace (Always visible on Desktop or Fullscreen; visible on Mobile when tab is 'chart' or 'replay') */}
        <div
          className={`flex-1 flex-col min-w-0 min-h-0 ${
            chartFullscreen || mobileTab === 'chart' || mobileTab === 'replay'
              ? 'flex'
              : 'hidden lg:flex'
          }`}
        >
          {replayActive && (
            <ReplayControlBar
              symbol={activeSymbol}
              priceScale={activePriceScale}
              currentPrice={replayCandle?.close ?? tickers[activeSymbol]?.lastPrice ?? null}
              visibleCount={replayVisibleCount}
              totalCount={activeKlines.length}
              klines={activeKlines}
              startPreset={replayStartPreset}
              playing={replayPlaying}
              speedMs={replaySpeedMs}
              equity={replayStats.equity}
              unrealizedPnl={replayStats.unrealizedPnl}
              onTogglePlay={() => setReplayPlaying((v) => !v)}
              onStepForward={handleStepForward}
              onStepBack={handleStepBack}
              onSeek={(count) => {
                setReplayPlaying(false);
                setReplayVisibleCount(count);
              }}
              onSelectStartPreset={handleSelectReplayStartPreset}
              onChangeSpeed={setReplaySpeedMs}
              onResetReplay={() => {
                setReplayPlaying(false);
                setReplayVisibleCount(computeReplayStartCount(activeKlines.length, replayStartPreset));
              }}
              onOpenTrade={handleOpenReplayTrade}
              onExitReplay={() => {
                setReplayPlaying(false);
                setReplayActive(false);
                if (mobileTab === 'replay') setMobileTab('chart');
              }}
            />
          )}

          <div className="relative flex-1 flex min-h-0 min-w-0">
            {mountedDesktopTabs.map((tab) => {
              const isTabActive = tab.id === activeDesktopTab.id;
              const tabVisiblePanes = tab.panes.slice(0, getVisiblePaneCount(tab.layoutType));
              const tabGridClass = getLayoutGridClass(tab.layoutType);
              const tabEffectiveMaxPaneId =
                tabVisiblePanes.length > 1 &&
                tab.maximizedPaneId &&
                tabVisiblePanes.some((p) => p.id === tab.maximizedPaneId)
                  ? tab.maximizedPaneId
                  : null;
              return (
                <main
                  key={tab.id}
                  data-testid={`desktop-tab-stage-${tab.id}`}
                  data-tab-active={isTabActive ? 'true' : 'false'}
                  aria-label="TradingView Bybit Perpetual Chart Canvas"
                  aria-hidden={!isTabActive}
                  className={`absolute inset-0 grid ${tabGridClass} gap-px bg-border min-h-0 min-w-0 ${
                    isTabActive
                      ? 'z-10 opacity-100 pointer-events-auto visible'
                      : 'z-0 opacity-0 pointer-events-none invisible'
                  }`}
                >
                  {tabVisiblePanes.map((pane) => {
                    const isPaneActive = isTabActive && pane.id === tab.activePaneId;
                    return (
                      <TradingChartPane
                        key={pane.id}
                        paneId={pane.id}
                        isActive={isPaneActive}
                        isMultiPane={tabVisiblePanes.length > 1}
                        chartFullscreen={chartFullscreen}
                        symbol={pane.symbol}
                        interval={pane.interval}
                        chartType={pane.chartType}
                        instrument={instrumentsBySymbol.get(pane.symbol)}
                        ticker={tickers[pane.symbol]}
                        wsClient={wsClient}
                        indicators={indicators}
                        candleStyle={candleStyle}
                        customScripts={customScripts}
                        priceAlertToolActive={isPaneActive ? priceAlertToolActive : false}
                        onClosePriceAlertTool={handleClosePriceAlertTool}
                        onRegisterDrawingController={
                          isPaneActive ? handleRegisterDrawingController : undefined
                        }
                        onDrawingUiStateChange={
                          isPaneActive ? handleDrawingUiStateChange : undefined
                        }
                        crosshairSyncBus={crosshairSyncBus}
                        syncCrosshairEnabled={syncConfig.crosshair}
                        onToggleCrosshairSync={() => handleToggleSync('crosshair')}
                        replayActive={replayActive && isPaneActive}
                        replayVisibleCount={replayVisibleCount}
                        replayPositions={replayPositions}
                        paperOrders={
                          tradeBrokerMode === 'paper' ? paperAccount.orders : chartBybitOrders
                        }
                        paperPositions={
                          tradeBrokerMode === 'paper'
                            ? paperAccount.positions
                            : chartBybitPositions
                        }
                        executionMarkers={activeExecutionMarkers}
                        backtestOverlay={
                          backtestOverlay &&
                          backtestOverlay.visible &&
                          backtestOverlay.symbol === pane.symbol &&
                          backtestOverlay.interval === pane.interval
                            ? backtestOverlay
                            : null
                        }
                        onDismissBacktestOverlay={handleDismissBacktestOverlay}
                        alerts={alerts}
                        chartSettings={chartSettings}
                        tradePreview={tradePreview}
                        goToDateRequest={isPaneActive ? goToDateRequest : null}
                        showSessionClock={sessionSettings.showClock}
                        showSessionBoxes={sessionSettings.showSessionBoxes}
                        onToggleSessionBoxes={() =>
                          setSessionSettings((prev) => ({
                            ...prev,
                            showSessionBoxes: !prev.showSessionBoxes,
                          }))
                        }
                        onHideSessionClock={() =>
                          setSessionSettings((prev) => ({
                            ...prev,
                            showClock: false,
                          }))
                        }
                        onChangeTimezone={(timezone) =>
                          setChartSettings((prev) => ({
                            ...prev,
                            symbol: { ...prev.symbol, timezone },
                          }))
                        }
                        onOpenChartSettings={() => setChartSettingsModalOpen(true)}
                        onOpenGoToDate={() => setGoToDateModalOpen(true)}
                        onOpenIndicators={handleOpenIndicators}
                        onChangeIndicators={setIndicators}
                        hiddenIndicatorKeys={hiddenIndicatorKeys}
                        onChangeHiddenIndicatorKeys={handleChangeHiddenIndicatorKeys}
                        onToggleCustomScript={handleToggleScript}
                        onTradeFromDrawing={handleSendDrawingToTrade}
                        onActivatePane={() => {
                          if (!isTabActive) {
                            setActiveDesktopTabId(tab.id);
                          }
                          setDesktopTabs((prevTabs) => {
                            let changed = false;
                            const nextTabs = prevTabs.map((t) => {
                              if (t.id !== tab.id || t.activePaneId === pane.id) return t;
                              changed = true;
                              return { ...t, activePaneId: pane.id };
                            });
                            return changed ? nextTabs : prevTabs;
                          });
                        }}
                        onCreateAlert={handleCreateAlert}
                        onDeleteAlert={handleDeleteAlert}
                        onAdjustTradeLevel={handleAdjustTradeLevel}
                        onCancelPaperOrder={
                          tradeBrokerMode === 'paper'
                            ? handleCancelPaperOrder
                            : handleCancelChartBybitOrder
                        }
                        onClosePaperPosition={
                          tradeBrokerMode === 'paper'
                            ? handleClosePaperPosition
                            : handleCloseChartBybitPosition
                        }
                        onReversePaperPosition={
                          tradeBrokerMode === 'paper' ? handleReversePaperPosition : undefined
                        }
                        onUpdatePaperOrderLevel={
                          tradeBrokerMode === 'paper' ? handleUpdatePaperOrderLevel : undefined
                        }
                        onUpdatePaperPositionLevel={
                          tradeBrokerMode === 'paper'
                            ? handleUpdatePaperPositionLevel
                            : handleUpdateChartBybitPositionLevel
                        }
                        onBatchUpdatePaperOrderLevels={
                          tradeBrokerMode === 'paper'
                            ? handleBatchUpdatePaperOrderLevels
                            : undefined
                        }
                        onBatchUpdatePaperPositionLevels={
                          tradeBrokerMode === 'paper'
                            ? handleBatchUpdatePaperPositionLevels
                            : handleBatchUpdateChartBybitPositionLevels
                        }
                        onKlinesChange={isPaneActive ? handleActiveKlinesChange : undefined}
                        onRegisterSnapshotter={
                          isPaneActive ? handleRegisterSnapshotter : undefined
                        }
                        isRedFlagged={redFlagSymbolSet.has(pane.symbol)}
                        onToggleRedFlag={handleToggleRedFlagSymbol}
                        isMaximized={tabEffectiveMaxPaneId === pane.id}
                        isHiddenBehindMaximized={Boolean(
                          tabEffectiveMaxPaneId && tabEffectiveMaxPaneId !== pane.id
                        )}
                        onToggleMaximizePane={() => handleToggleMaximizePane(tab.id, pane.id)}
                        maximizeShortcutHint={maximizeShortcutHint}
                        doubleClickHudToMaximize={shortcutConfig.options.doubleClickHudToMaximize}
                        snapshotAuthorName={firebaseUsername ?? undefined}
                      />
                    );
                  })}
                </main>
              );
            })}

            {/* Draggable Compact Floating Favorite Drawings Bar (Desktop, Tablet & Mobile) */}
            {showFloatingFavorites && velaDrawingUi.favorites.length > 0 && (
              <FloatingFavoritesBar
                favoriteTools={velaDrawingUi.favorites}
                activeTool={velaDrawingUi.activeTool}
                activeMode={velaDrawingUi.activeMode}
                priceAlertActive={priceAlertToolActive}
                canUndo={velaDrawingUi.canUndo}
                canRedo={velaDrawingUi.canRedo}
                onSelectTool={handleSelectVelaTool}
                onTogglePriceAlert={handleTogglePriceAlertTool}
                onUndo={() => drawingControllerRef.current?.undo()}
                onRedo={() => drawingControllerRef.current?.redo()}
              />
            )}
          </div>

          {/* Desktop Expandable Bottom Drawer (hidden in Chart Fullscreen) */}
          {!chartFullscreen && (
            <div className="hidden lg:block">
              <BottomWorkstationDrawer
                open={bottomDrawerOpen}
                activeTab={bottomTab}
                scripts={customScripts}
                activeKlines={activeKlines}
                alertLogs={alertLogs}
                activeAlertCount={activeAlertCount}
                paperAccount={paperAccount}
                timezone={chartSettings.symbol.timezone}
                alertsPanelNode={
                  <SmcAlertsPanel
                    layout="horizontal"
                    symbol={activeSymbol}
                    interval={activePane.interval}
                    currentPrice={tickers[activeSymbol]?.lastPrice}
                    priceScale={activePriceScale}
                    user={user}
                    alerts={alerts}
                    alertLogs={alertLogs}
                    notificationSettings={notificationSettings}
                    instruments={instruments}
                    tickers={tickers}
                    onSelectSymbol={handleSelectSymbol}
                    onCreateAlert={handleCreateAlert}
                    onToggleAlert={handleToggleAlert}
                    onDeleteAlert={handleDeleteAlert}
                    onTestAlert={handleTestAlert}
                    onTestSmcRule={handleTestSmcRule}
                    smcSyncVersion={smcConfigSyncVersion}
                    mutedAlertFilters={mutedAlertFilters}
                    onUnmuteAlertRule={handleUnmuteAlertRule}
                    onUnmuteAlertEvent={handleUnmuteAlertEvent}
                    onClearMutedAlertFilters={handleClearMutedAlertFilters}
                    onSaveNotificationSettings={handleSaveNotificationSettings}
                    onVerifyTelegram={handleVerifyTelegram}
                    onSetupTelegramTopics={handleSetupTelegramTopics}
                    onOpenAuth={() => setAuthModalOpen(true)}
                    onClosePanel={() => setBottomDrawerOpen(false)}
                  />
                }
                positions={replayPositions}
                closedTrades={replayClosedTrades}
                currentPricesBySymbol={currentPricesBySymbol}
                replayStats={replayStats}
                onChangeTab={setBottomTab}
                onToggleOpen={() => setBottomDrawerOpen((v) => !v)}
                onSelectSymbol={handleSelectSymbol}
                onSaveScript={(s) => void handleSaveScript(s)}
                onToggleScript={handleToggleScript}
                onDeleteScript={handleDeleteScript}
                activeSymbol={activeSymbol}
                onClosePosition={handleCloseReplayPosition}
                onCancelPaperOrder={handleCancelPaperOrder}
                onCancelAllPaperOrders={handleCancelAllPaperOrders}
                onClosePaperPosition={handleClosePaperPosition}
                onScaleOutPaperPosition={handleScaleOutPaperPosition}
                onCloseAllPaperPositions={handleCloseAllPaperPositions}
                onReversePaperPosition={handleReversePaperPosition}
                onUpdatePaperPositionLevels={handleBatchUpdatePaperPositionLevels}
                onUpdatePaperOrderLevels={handleBatchUpdatePaperOrderLevels}
                onResetPaperAccount={handleResetPaperAccount}
                brokerMode={tradeBrokerMode}
                onBrokerModeChange={setTradeBrokerMode}
                activeBybitSlot={activeBybitSlot}
                bybitAccountNames={bybitAccountNames}
                bybitStatuses={bybitStatuses}
                bybitDashboards={bybitDashboards}
                onSelectBybitSlot={setActiveBybitSlot}
                onRenameBybitAccount={handleRenameBybitAccount}
                user={user}
                bybitStatus={bybitStatus}
                bybitDashboard={bybitDashboard}
                bybitLoading={bybitLoading}
                bybitError={bybitError}
                onRefreshBybit={() => void refreshBybitAccount()}
                onCloseBybitPosition={handleCloseBybitPosition}
                onCancelBybitOrder={handleCancelBybitOrder}
                onAmendBybitOrder={handleAmendBybitOrder}
                instrumentsBySymbol={instrumentsBySymbol}
                onUpdateBybitPositionLevels={handleUpdateBybitPositionLevels}
                onOpenTradePanel={() => {
                  setRightSidebarOpen(true);
                  setRightTab('trade');
                }}
                onOpenAuth={() => setAuthModalOpen(true)}
                onSharePnl={setPnlSnapshotPayload}
                activeInterval={activePane.interval}
                activePriceScale={activePriceScale}
                onJumpToCandleTime={handleJumpToCandleTime}
              />
            </div>
          )}
        </div>

        {/* Mobile Full-Height Dedicated Views (Watchlist, Trade, Positions, Alerts, Notes) */}
        {!isDesktopViewport && !chartFullscreen && mobileTab === 'markets' && (
          <div className="flex-1 flex flex-col min-h-0 min-w-0 w-full overflow-x-hidden lg:hidden bg-background">
            <WatchlistPanel
              watchlists={watchlists}
              activeWatchlistId={activeWatchlistId}
              watchlist={watchlist}
              activeSymbol={activeSymbol}
              instruments={instruments}
              instrumentsBySymbol={instrumentsBySymbol}
              tickers={tickers}
              syncNotice={syncNotice}
              onSelectWatchlist={handleSelectWatchlist}
              onCreateWatchlist={handleCreateWatchlist}
              onRenameWatchlist={handleRenameWatchlist}
              onDeleteWatchlist={handleDeleteWatchlist}
              onResetDefaultWatchlist={handleResetDefaultWatchlist}
              onToggleRedFlagSymbol={handleToggleRedFlagSymbol}
              onSelectSymbol={handleSelectSymbol}
              onAddSymbol={handleAddSymbol}
              onRemoveSymbol={handleRemoveSymbol}
              onCreateSection={handleCreateWatchlistSection}
              onRenameSection={handleRenameWatchlistSection}
              onToggleSectionCollapsed={handleToggleWatchlistSectionCollapsed}
              onDeleteSection={handleDeleteWatchlistSection}
              onMoveSymbolToSection={handleMoveSymbolToWatchlistSection}
              onReorderSymbol={handleReorderWatchlistSymbol}
              onNudgeSymbol={handleNudgeWatchlistSymbol}
              sortState={watchlistSort}
              onChangeSortState={setWatchlistSort}
            />
          </div>
        )}

        {!isDesktopViewport && !chartFullscreen && mobileTab === 'trade' && (
          <div className="flex-1 flex flex-col min-h-0 min-w-0 w-full overflow-x-hidden lg:hidden bg-background">
            <TradePanel
              symbol={activeSymbol}
              currentPrice={tickers[activeSymbol]?.lastPrice}
              currentPricesBySymbol={currentPricesBySymbol}
              ticker={tickers[activeSymbol]}
              instrument={activeInstrument}
              timezone={chartSettings.symbol.timezone}
              user={user}
              brokerMode={tradeBrokerMode}
              onBrokerModeChange={setTradeBrokerMode}
              activeBybitSlot={activeBybitSlot}
              bybitAccountNames={bybitAccountNames}
              bybitStatuses={bybitStatuses}
              bybitDashboards={bybitDashboards}
              onSelectBybitSlot={setActiveBybitSlot}
              onRenameBybitAccount={handleRenameBybitAccount}
              paperAccount={paperAccount}
              onPaperAccountChange={setPaperAccount}
              onBybitExecutionsSync={handleSyncBybitExecutions}
              onBybitExecutionRecord={handleRecordBybitExecution}
              onResetBybitExecutions={handleResetBybitExecutions}
              onBybitAccountSync={handleSyncBybitAccountState}
              externalBybitStatus={bybitStatus}
              externalBybitDashboard={bybitDashboard}
              tradeDraft={tradeDraft}
              tradeLevelPatch={tradeLevelPatch}
              onPreviewChange={handleTradePreviewChange}
              onOpenAuth={() => setAuthModalOpen(true)}
              onSharePnl={setPnlSnapshotPayload}
            />
          </div>
        )}

        {!isDesktopViewport && !chartFullscreen && mobileTab === 'auto-trade' && (
          <div className="flex-1 flex flex-col min-h-0 min-w-0 w-full overflow-x-hidden lg:hidden bg-background">
            <AutoTradePanel
              symbol={activeSymbol}
              interval={activePane.interval}
              klines={activeKlines}
              instrument={activeInstrument}
              livePrice={tickers[activeSymbol]?.lastPrice}
              config={autoTradeConfig}
              onChangeConfig={handleUpdateAutoTradeConfig}
              logs={autoTradeLogs}
              onClearLogs={handleClearAutoTradeLogs}
              smcRules={loadSmcSentinelRules()}
              paperBalanceUsd={paperAccount.balanceUsd}
              paperOpenPositionsCount={paperAccount.positions.length}
              bybitAccountNames={bybitAccountNames}
              bybitStatuses={bybitStatuses}
              bybitDashboards={bybitDashboards}
              instrumentsBySymbol={instrumentsBySymbol}
              onSelectSymbol={(sym) => {
                handleSelectSymbol(sym);
                setMobileTab('chart');
              }}
              onExecuteManualPaperTest={handleManualAutoTradePaperTest}
              syncStatus={autoTradeSyncStatus}
              compact
            />
          </div>
        )}

        {!isDesktopViewport && !chartFullscreen && mobileTab === 'positions' && (
          <div className="flex-1 flex flex-col min-h-0 min-w-0 w-full overflow-x-hidden lg:hidden bg-background">
            <MobilePositionsPanel
              activeSymbol={activeSymbol}
              paperAccount={paperAccount}
              currentPricesBySymbol={currentPricesBySymbol}
              instrumentsBySymbol={instrumentsBySymbol}
              timezone={chartSettings.symbol.timezone}
              replayActive={replayActive}
              replayPositions={replayPositions}
              replayClosedTrades={replayClosedTrades}
              onSelectSymbol={handleSelectSymbol}
              onOpenTradeTab={() => setMobileTab('trade')}
              onClosePaperPosition={handleClosePaperPosition}
              onScaleOutPaperPosition={handleScaleOutPaperPosition}
              onCloseAllPaperPositions={handleCloseAllPaperPositions}
              onReversePaperPosition={handleReversePaperPosition}
              onUpdatePaperPositionLevels={handleBatchUpdatePaperPositionLevels}
              onCancelPaperOrder={handleCancelPaperOrder}
              onCancelAllPaperOrders={handleCancelAllPaperOrders}
              onUpdatePaperOrderLevels={handleBatchUpdatePaperOrderLevels}
              onResetPaperAccount={handleResetPaperAccount}
              onCloseReplayPosition={handleCloseReplayPosition}
              brokerMode={tradeBrokerMode}
              onBrokerModeChange={setTradeBrokerMode}
              activeBybitSlot={activeBybitSlot}
              bybitAccountNames={bybitAccountNames}
              bybitStatuses={bybitStatuses}
              bybitDashboards={bybitDashboards}
              onSelectBybitSlot={setActiveBybitSlot}
              onRenameBybitAccount={handleRenameBybitAccount}
              user={user}
              bybitStatus={bybitStatus}
              bybitDashboard={bybitDashboard}
              bybitLoading={bybitLoading}
              bybitError={bybitError}
              onRefreshBybit={() => void refreshBybitAccount()}
              onCloseBybitPosition={handleCloseBybitPosition}
              onCancelBybitOrder={handleCancelBybitOrder}
              onAmendBybitOrder={handleAmendBybitOrder}
              onUpdateBybitPositionLevels={handleUpdateBybitPositionLevels}
              onOpenAuth={() => setAuthModalOpen(true)}
              onSharePnl={setPnlSnapshotPayload}
            />
          </div>
        )}

        {!isDesktopViewport && !chartFullscreen && mobileTab === 'presets' && (
          <div className="flex-1 flex flex-col min-h-0 min-w-0 w-full overflow-x-hidden lg:hidden bg-background">
            <IndicatorPresetsSidebar
              presets={indicatorPresets}
              indicators={indicators}
              onApplyPreset={handleApplyIndicatorPreset}
              onSavePreset={handleSaveIndicatorPreset}
              onSetDefaultPreset={handleSetDefaultIndicatorPreset}
              onDeletePreset={handleDeleteIndicatorPreset}
              onOpenIndicatorsModal={() => setIndicatorsModalOpen(true)}
            />
          </div>
        )}

        {!isDesktopViewport && !chartFullscreen && mobileTab === 'alerts' && (
          <div className="flex-1 flex flex-col min-h-0 min-w-0 w-full overflow-x-hidden lg:hidden bg-background">
            <SmcAlertsPanel
              symbol={activeSymbol}
              interval={activePane.interval}
              currentPrice={tickers[activeSymbol]?.lastPrice}
              priceScale={activePriceScale}
              user={user}
              alerts={alerts}
              alertLogs={alertLogs}
              notificationSettings={notificationSettings}
              instruments={instruments}
              tickers={tickers}
              onSelectSymbol={(sym) => {
                handleSelectSymbol(sym);
                setMobileTab('chart');
              }}
              onCreateAlert={handleCreateAlert}
              onToggleAlert={handleToggleAlert}
              onDeleteAlert={handleDeleteAlert}
              onTestAlert={handleTestAlert}
              onTestSmcRule={handleTestSmcRule}
              smcSyncVersion={smcConfigSyncVersion}
              mutedAlertFilters={mutedAlertFilters}
              onUnmuteAlertRule={handleUnmuteAlertRule}
              onUnmuteAlertEvent={handleUnmuteAlertEvent}
              onClearMutedAlertFilters={handleClearMutedAlertFilters}
              onSaveNotificationSettings={handleSaveNotificationSettings}
              onVerifyTelegram={handleVerifyTelegram}
              onSetupTelegramTopics={handleSetupTelegramTopics}
              onOpenAuth={() => setAuthModalOpen(true)}
            />
          </div>
        )}

        {!isDesktopViewport && !chartFullscreen && mobileTab === 'alert-logs' && (
          <div className="flex-1 flex flex-col min-h-0 min-w-0 w-full overflow-x-hidden lg:hidden bg-background">
            <AlertLogsPanel
              alertLogs={alertLogs}
              priceScale={activePriceScale}
              onSelectSymbol={(sym) => {
                handleSelectSymbol(sym);
                setMobileTab('chart');
              }}
              onClearLogs={() => setAlertLogs([])}
              mutedAlertFilters={mutedAlertFilters}
              onUnmuteAlertRule={handleUnmuteAlertRule}
              onUnmuteAlertEvent={handleUnmuteAlertEvent}
              onClearMutedAlertFilters={handleClearMutedAlertFilters}
            />
          </div>
        )}

        {!isDesktopViewport && !chartFullscreen && mobileTab === 'backtest' && (
          <div className="flex-1 flex flex-col min-h-0 min-w-0 w-full overflow-x-hidden lg:hidden bg-background">
            <StrategyBacktestPanel
              symbol={activeSymbol}
              interval={activePane.interval}
              klines={activeKlines}
              priceScale={activePriceScale}
              showChartMarkers={Boolean(backtestOverlay?.visible)}
              selectedTradeId={selectedBacktestTradeId}
              onSelectTradeId={setSelectedBacktestTradeId}
              onOverlayChange={setBacktestOverlay}
              watchlistName={activeWatchlistCollection?.label}
              watchlistSymbols={activeWatchlistCollection?.symbols}
              strategySeed={backtestStrategySeed}
              onSelectScanResult={(res) => {
                handleSelectBacktestScanResult(res);
                setMobileTab('chart');
              }}
              onJumpToCandleTime={(ts) => {
                handleJumpToCandleTime(ts);
                setMobileTab('chart');
              }}
              compact
            />
          </div>
        )}

        {!isDesktopViewport && !chartFullscreen && mobileTab === 'notes' && (
          <div className="flex-1 flex flex-col min-h-0 min-w-0 w-full overflow-x-hidden lg:hidden bg-background">
            <AnalysisNotesPanel
              symbol={activeSymbol}
              interval={activePane.interval}
              user={user}
              notes={notes}
              onCaptureSnapshot={captureActiveChartSnapshot}
              onSaveNote={handleSaveNote}
              onDeleteNote={handleDeleteNote}
              onSelectSymbol={handleSelectSymbol}
              onOpenAuth={() => setAuthModalOpen(true)}
            />
          </div>
        )}

        {/* Desktop Drag-Resizable Chart / Right Sidebar Splitter + Spring-Animated Collapsible Panel Drawer */}
        <AnimatePresence initial={false}>
          {isDesktopViewport && rightSidebarOpen && !chartFullscreen && (
            <motion.div
              key="desktop-right-splitter"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize chart and right sidebar width"
              title="Drag to resize sidebar width (double-click to reset)"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              onPointerDown={(e) => {
                e.preventDefault();
                rightResizeStartRef.current = {
                  startX: e.clientX,
                  startWidth: rightSidebarWidth,
                };
                setIsResizingRightSidebar(true);
              }}
              onDoubleClick={() => setRightSidebarWidth(DEFAULT_RIGHT_SIDEBAR_WIDTH)}
              className={`hidden lg:flex w-1.5 -ml-[3px] z-30 cursor-col-resize items-center justify-center shrink-0 select-none group transition-colors ${
                isResizingRightSidebar
                  ? 'bg-primary/35'
                  : 'bg-transparent hover:bg-primary/20'
              }`}
            >
              <span
                className={`w-[2px] h-14 rounded-full transition-colors ${
                  isResizingRightSidebar
                    ? 'bg-primary'
                    : 'bg-border group-hover:bg-primary'
                }`}
              />
            </motion.div>
          )}

          {isDesktopViewport && rightSidebarOpen && !chartFullscreen && (
            <motion.aside
              key="desktop-right-sidebar"
              data-testid="desktop-right-sidebar"
              aria-label="Right terminal sidebar"
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: effectiveRightSidebarWidth, opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={
                isResizingRightSidebar
                  ? { duration: 0 }
                  : { type: 'spring', stiffness: 360, damping: 34, mass: 0.85 }
              }
              className="hidden lg:flex border-l border-border bg-card text-card-foreground flex-col min-h-0 min-w-0 shrink-0 overflow-hidden"
            >
              {rightTab === 'watchlist' && (
                <WatchlistPanel
                  watchlists={watchlists}
                  activeWatchlistId={activeWatchlistId}
                  watchlist={watchlist}
                  activeSymbol={activeSymbol}
                  instruments={instruments}
                  instrumentsBySymbol={instrumentsBySymbol}
                  tickers={tickers}
                  syncNotice={syncNotice}
                  onSelectWatchlist={handleSelectWatchlist}
                  onCreateWatchlist={handleCreateWatchlist}
                  onRenameWatchlist={handleRenameWatchlist}
                  onDeleteWatchlist={handleDeleteWatchlist}
                  onResetDefaultWatchlist={handleResetDefaultWatchlist}
                  onToggleRedFlagSymbol={handleToggleRedFlagSymbol}
                  onSelectSymbol={handleSelectSymbol}
                  onAddSymbol={handleAddSymbol}
                  onRemoveSymbol={handleRemoveSymbol}
                  onCreateSection={handleCreateWatchlistSection}
                  onRenameSection={handleRenameWatchlistSection}
                  onToggleSectionCollapsed={handleToggleWatchlistSectionCollapsed}
                  onDeleteSection={handleDeleteWatchlistSection}
                  onMoveSymbolToSection={handleMoveSymbolToWatchlistSection}
                  onReorderSymbol={handleReorderWatchlistSymbol}
                  onNudgeSymbol={handleNudgeWatchlistSymbol}
                  sortState={watchlistSort}
                  onChangeSortState={setWatchlistSort}
                />
              )}

              {rightTab === 'trade' && (
                <TradePanel
                  symbol={activeSymbol}
                  currentPrice={tickers[activeSymbol]?.lastPrice}
                  currentPricesBySymbol={currentPricesBySymbol}
                  ticker={tickers[activeSymbol]}
                  instrument={activeInstrument}
                  timezone={chartSettings.symbol.timezone}
                  user={user}
                  brokerMode={tradeBrokerMode}
                  onBrokerModeChange={setTradeBrokerMode}
                  activeBybitSlot={activeBybitSlot}
                  bybitAccountNames={bybitAccountNames}
                  bybitStatuses={bybitStatuses}
                  bybitDashboards={bybitDashboards}
                  onSelectBybitSlot={setActiveBybitSlot}
                  onRenameBybitAccount={handleRenameBybitAccount}
                  tradeDraft={tradeDraft}
                  tradeLevelPatch={tradeLevelPatch}
                  paperAccount={paperAccount}
                  onPaperAccountChange={setPaperAccount}
                  onBybitExecutionsSync={handleSyncBybitExecutions}
                  onBybitExecutionRecord={handleRecordBybitExecution}
                  onResetBybitExecutions={handleResetBybitExecutions}
                  onBybitAccountSync={handleSyncBybitAccountState}
                  externalBybitStatus={bybitStatus}
                  externalBybitDashboard={bybitDashboard}
                  onPreviewChange={handleTradePreviewChange}
                  onOpenAuth={() => setAuthModalOpen(true)}
                  onSharePnl={setPnlSnapshotPayload}
                />
              )}

              {rightTab === 'auto-trade' && (
                <div className="p-4 text-center space-y-2 text-xs text-muted-foreground">
                  <div className="text-foreground font-semibold">Auto Trade open in fullscreen</div>
                  <p className="text-[11px]">Use the fullscreen workstation to manage per-account sizing, arming, and logs.</p>
                </div>
              )}

              {rightTab === 'alerts' && (
                <SmcAlertsPanel
                  symbol={activeSymbol}
                  interval={activePane.interval}
                  currentPrice={tickers[activeSymbol]?.lastPrice}
                  priceScale={activePriceScale}
                  user={user}
                  alerts={alerts}
                  alertLogs={alertLogs}
                  notificationSettings={notificationSettings}
                  instruments={instruments}
                  tickers={tickers}
                  onSelectSymbol={handleSelectSymbol}
                  onCreateAlert={handleCreateAlert}
                  onToggleAlert={handleToggleAlert}
                  onDeleteAlert={handleDeleteAlert}
                  onTestAlert={handleTestAlert}
                  onTestSmcRule={handleTestSmcRule}
                  smcSyncVersion={smcConfigSyncVersion}
                  mutedAlertFilters={mutedAlertFilters}
                  onUnmuteAlertRule={handleUnmuteAlertRule}
                  onUnmuteAlertEvent={handleUnmuteAlertEvent}
                  onClearMutedAlertFilters={handleClearMutedAlertFilters}
                  onSaveNotificationSettings={handleSaveNotificationSettings}
                  onVerifyTelegram={handleVerifyTelegram}
                  onSetupTelegramTopics={handleSetupTelegramTopics}
                  onOpenAuth={() => setAuthModalOpen(true)}
                />
              )}

              {rightTab === 'notes' && (
                <AnalysisNotesPanel
                  symbol={activeSymbol}
                  interval={activePane.interval}
                  user={user}
                  notes={notes}
                  onCaptureSnapshot={captureActiveChartSnapshot}
                  onSaveNote={handleSaveNote}
                  onDeleteNote={handleDeleteNote}
                  onSelectSymbol={handleSelectSymbol}
                  onOpenAuth={() => setAuthModalOpen(true)}
                />
              )}

              {rightTab === 'objects' && (
                <ObjectTreePanel
                  symbol={activeSymbol}
                  priceScale={activePriceScale}
                  drawings={velaDrawingUi.drawings}
                  selectedIds={velaDrawingUi.selectedIds}
                  onSelect={(id) => drawingControllerRef.current?.select(id)}
                  onOpenSettings={(id) => drawingControllerRef.current?.openSettings(id)}
                  onToggleVisible={(id, nextVisible) =>
                    drawingControllerRef.current?.show(id, nextVisible)
                  }
                  onToggleLocked={(id, nextLocked) =>
                    drawingControllerRef.current?.lock(id, nextLocked)
                  }
                  onClone={(id) => drawingControllerRef.current?.clone(id)}
                  onBringToFront={(id) => drawingControllerRef.current?.bringToFront(id)}
                  onSendToBack={(id) => drawingControllerRef.current?.sendToBack(id)}
                  onDelete={(id) => drawingControllerRef.current?.remove(id)}
                  onClearAll={() => drawingControllerRef.current?.clear()}
                />
              )}

              {rightTab === 'presets' && (
                <IndicatorPresetsSidebar
                  presets={indicatorPresets}
                  indicators={indicators}
                  onApplyPreset={handleApplyIndicatorPreset}
                  onSavePreset={handleSaveIndicatorPreset}
                  onSetDefaultPreset={handleSetDefaultIndicatorPreset}
                  onDeletePreset={handleDeleteIndicatorPreset}
                  onOpenIndicatorsModal={() => setIndicatorsModalOpen(true)}
                />
              )}

              {rightTab === 'backtest' && (
                <StrategyBacktestPanel
                  symbol={activeSymbol}
                  interval={activePane.interval}
                  klines={activeKlines}
                  priceScale={activePriceScale}
                  showChartMarkers={Boolean(backtestOverlay?.visible)}
                  selectedTradeId={selectedBacktestTradeId}
                  onSelectTradeId={setSelectedBacktestTradeId}
                  onOverlayChange={setBacktestOverlay}
                  watchlistName={activeWatchlistCollection?.label}
                  watchlistSymbols={activeWatchlistCollection?.symbols}
                  strategySeed={backtestStrategySeed}
                  onSelectScanResult={handleSelectBacktestScanResult}
                  onJumpToCandleTime={handleJumpToCandleTime}
                  compact
                />
              )}
            </motion.aside>
          )}
        </AnimatePresence>

        {/* Desktop Vertical Right-Side Dock Rail using shadcn SidebarMenu */}
        {!chartFullscreen && (
          <SidebarProvider className="hidden lg:flex w-12 min-h-0 shrink-0 z-20">
            <nav
              role="tablist"
              aria-label="Desktop right side panels"
              aria-orientation="vertical"
              data-testid="desktop-right-rail"
              className="flex w-12 flex-col items-center py-2 gap-1.5 border-l border-border bg-sidebar text-sidebar-foreground shrink-0 overflow-y-auto overflow-x-hidden"
            >
              <SidebarMenu className="items-center gap-1 px-1">
                {(
                  [
                    { id: 'watchlist', label: 'Watch', icon: List },
                    { id: 'trade', label: 'Trade', icon: Briefcase },
                    { id: 'auto-trade', label: 'Auto', icon: Bot },
                    { id: 'alerts', label: 'Alerts', icon: Bell, badge: activeAlertCount },
                    { id: 'notes', label: 'Notes', icon: FileText },
                    { id: 'objects', label: 'Obj', icon: Layers },
                    { id: 'presets', label: 'Presets', icon: Bookmark, badge: indicatorPresets.length },
                    { id: 'backtest', label: 'Backtest', icon: BarChart3 },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const isSelected =
                    tab.id === 'alerts'
                      ? bottomDrawerOpen && bottomTab === 'alerts'
                      : rightSidebarOpen && rightTab === tab.id;
                  return (
                    <SidebarMenuItem key={tab.id} className="w-10">
                      <SidebarMenuButton
                        role="tab"
                        isActive={isSelected}
                        data-testid={`desktop-rail-${tab.id}`}
                        aria-selected={isSelected}
                        tooltip={isSelected ? `Hide ${tab.label}` : `Open ${tab.label}`}
                        onClick={() => {
                          if (tab.id === 'alerts') {
                            if (bottomDrawerOpen && bottomTab === 'alerts') {
                              setBottomDrawerOpen(false);
                            } else {
                              setBottomTab('alerts');
                              setBottomDrawerOpen(true);
                            }
                            return;
                          }
                          if (isSelected) {
                            setRightSidebarOpen(false);
                          } else {
                            setRightTab(tab.id);
                            setRightSidebarOpen(true);
                          }
                        }}
                        className={`relative h-auto w-10 py-2 px-0.5 flex flex-col items-center justify-center gap-1 cursor-pointer ${
                          isSelected
                            ? 'bg-primary/15 text-primary font-semibold'
                            : 'text-muted-foreground hover:text-foreground hover:bg-accent'
                        }`}
                      >
                        <Icon className="size-4 shrink-0" aria-hidden="true" />
                        <span className="text-[9px] font-medium tracking-wide leading-none">
                          {tab.label}
                        </span>
                      </SidebarMenuButton>
                      {'badge' in tab && tab.badge > 0 && (
                        <SidebarMenuBadge className="top-0.5 right-0.5 min-w-[14px] h-[14px] px-1 rounded-full bg-primary text-primary-foreground text-[9px] font-mono-tabular font-bold">
                          {tab.badge > 9 ? '9+' : tab.badge}
                        </SidebarMenuBadge>
                      )}
                      {tab.id === 'auto-trade' && autoTradeConfig.enabled && (
                        <span
                          className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-emerald-400 animate-pulse ring-2 ring-sidebar"
                          aria-hidden="true"
                        />
                      )}
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>

              {/* Desktop Parallel Chart Tabs (max 4, anchored bottom-to-top below Presets) */}
              <div
                data-testid="desktop-chart-tabs"
                aria-label="Parallel chart tabs"
                className="mt-auto w-full flex flex-col items-center gap-1.5 pt-2 border-t border-border"
              >
                {desktopTabs.length < MAX_DESKTOP_TABS && (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          variant="outline"
                          size="icon-sm"
                          data-testid="add-desktop-tab-btn"
                          aria-label="Add chart tab"
                          onClick={handleAddDesktopTab}
                          className="w-10 h-8 border-dashed text-primary hover:text-primary"
                        />
                      }
                    >
                      <Plus className="size-4 shrink-0" aria-hidden="true" />
                    </TooltipTrigger>
                    <TooltipContent side="left">
                      Add chart tab ({desktopTabs.length}/{MAX_DESKTOP_TABS})
                    </TooltipContent>
                  </Tooltip>
                )}

                <div
                  data-testid="desktop-chart-tabs-stack"
                  className="w-full flex flex-col-reverse items-center gap-1.5"
                >
                  {desktopTabs.map((tab, index) => {
                    const primaryPane = getTabPrimaryPane(tab);
                    const tabLabel = formatTabSymbolLabel(primaryPane.symbol);
                    const tabInterval = formatTabIntervalLabel(primaryPane.interval);
                    const isTabActive = tab.id === activeDesktopTab.id;
                    return (
                      <div
                        key={tab.id}
                        data-testid={`desktop-tab-item-${tab.id}`}
                        className="relative group w-10"
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={isTabActive}
                          data-testid={`desktop-tab-btn-${tab.id}`}
                          data-tab-index={index + 1}
                          data-tab-symbol={primaryPane.symbol}
                          data-tab-interval={primaryPane.interval}
                          title={`Tab ${index + 1}: ${primaryPane.symbol} (${tabInterval})`}
                          onClick={() => handleSelectDesktopTab(tab.id)}
                          className={`w-10 py-1.5 px-0.5 rounded-md flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer border ${
                            isTabActive
                              ? 'bg-primary/15 text-primary border-primary/50 font-semibold'
                              : 'bg-card border-border text-muted-foreground hover:text-foreground hover:bg-accent'
                          }`}
                        >
                          <span className="text-[9px] font-bold tracking-tight uppercase leading-tight max-w-full truncate px-0.5">
                            {tabLabel}
                          </span>
                          <span className="font-mono-tabular text-[8px] leading-none opacity-80">
                            {tabInterval}
                          </span>
                        </button>
                        {desktopTabs.length > 1 && (
                          <button
                            type="button"
                            data-testid={`delete-desktop-tab-${tab.id}`}
                            aria-label={`Close ${tabLabel} tab`}
                            title={`Close ${tabLabel} tab`}
                            onClick={() => handleRemoveDesktopTab(tab.id)}
                            className="absolute -top-1.5 -right-1 w-4 h-4 rounded-full bg-popover border border-border text-muted-foreground hover:text-destructive hover:border-destructive/60 flex items-center justify-center transition-all cursor-pointer shadow-sm z-10"
                          >
                            <X className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </nav>
          </SidebarProvider>
        )}
      </div>

      {/* Rollable Pair + Timeframe + Sideways Scrollable Actions Bar (Shown on mobile chart AND Fullscreen mode) */}
      {(chartFullscreen || mobileTab === 'chart' || mobileTab === 'replay') && (
        <MobileRollerBar
          watchlist={sortedWatchlist}
          favoriteTimeframes={favoriteTimeframes}
          activeSymbol={activePane.symbol}
          activeInterval={activePane.interval}
          isFullscreen={chartFullscreen}
          hasActiveDrawingTool={
            velaDrawingUi.activeTool !== null || velaDrawingUi.activeMode !== null
          }
          hasSelectedDrawing={velaDrawingUi.selectedIds.length > 0}
          priceAlertToolActive={priceAlertToolActive}
          snapMode={velaDrawingUi.snapMode}
          canUndo={velaDrawingUi.canUndo}
          canRedo={velaDrawingUi.canRedo}
          onUndo={() => drawingControllerRef.current?.undo()}
          onRedo={() => drawingControllerRef.current?.redo()}
          onSelectSnapMode={handleSelectVelaSnapMode}
          onSelectSymbol={handleSelectSymbol}
          onSelectInterval={handleChangeInterval}
          onOpenDrawings={() => setDrawingsSheetOpen(true)}
          onTogglePriceAlertTool={handleTogglePriceAlertTool}
          onToggleFullscreen={() => setChartFullscreen((v) => !v)}
          onOpenSnapshot={handleOpenSnapshotModal}
          onOpenGoToDate={() => setGoToDateModalOpen(true)}
          onOpenAlerts={() => {
            setChartFullscreen(false);
            if (isDesktopViewport) {
              setBottomTab('alerts');
              setBottomDrawerOpen(true);
            } else {
              setMobileTab('alerts');
            }
          }}
          onOpenSymbolSearch={() => {
            setSymbolSearchInitialQuery('');
            setSymbolSearchOpen(true);
          }}
          onOpenTimeframePicker={() => setTimeframePickerOpen(true)}
          onOpenAllSettings={() => setMobileAllSettingsOpen(true)}
          appUpdateAvailable={showApkUpdater && Boolean(appUpdateResult?.updateAvailable)}
        />
      )}

      {/* Mobile Side-Scrolling Bottom Navigation (hidden only in Chart Fullscreen) */}
      {!chartFullscreen && (
        <MobileBottomNav
          activeTab={mobileTab}
          positionCount={
            tradeBrokerMode === 'bybit'
              ? (bybitDashboard?.positions.length ?? 0) + (bybitDashboard?.openOrders.length ?? 0)
              : paperAccount.positions.length +
                paperAccount.orders.length +
                (replayActive ? replayPositions.length : 0)
          }
          presetCount={indicatorPresets.length}
          alertCount={activeAlertCount}
          alertLogCount={alertLogs.length}
          noteCount={notes.length}
          replayActive={replayActive}
          autoTradeArmed={autoTradeConfig.enabled}
          onSelectTab={handleMobileTabSelect}
        />
      )}

      {/* In-App Live Alert Notification Toasts (elevated glass cards + spring physics + pause-synced countdown) */}
      <MotionConfig reducedMotion="user">
        <div
          aria-live="polite"
          aria-label="Triggered alert notifications"
          style={
            isDesktopViewport
              ? { right: rightSidebarOpen ? `${effectiveRightSidebarWidth + 60}px` : '64px' }
              : undefined
          }
          className="pointer-events-none fixed bottom-16 right-3 lg:bottom-12 z-50 flex flex-col gap-1.5 max-w-[356px] w-[calc(100vw-24px)] transition-[right] duration-300 ease-out"
        >
          <AnimatePresence mode="popLayout" initial={false}>
            {toasts.length > 0 && (
              <motion.div
                key="toast-clear-all-bar"
                layout="position"
                initial={{ opacity: 0, x: 24, y: 12, scale: 0.94 }}
                animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
                exit={{
                  opacity: 0,
                  x: 36,
                  y: 6,
                  scale: 0.94,
                  transition: {
                    type: 'spring',
                    stiffness: 420,
                    damping: 34,
                    mass: 0.6,
                    opacity: { duration: 0.16, ease: [0.32, 0.72, 0, 1] },
                  },
                }}
                transition={{
                  type: 'spring',
                  stiffness: 380,
                  damping: 30,
                  mass: 0.65,
                  layout: { type: 'spring', stiffness: 360, damping: 32, mass: 0.7 },
                  opacity: { duration: 0.2, ease: [0.22, 1, 0.36, 1] },
                }}
                className="flex justify-end origin-bottom-right will-change-transform"
              >
                <Button
                  variant="secondary"
                  size="xs"
                  data-testid="toast-clear-all"
                  onClick={handleClearAllToasts}
                  aria-label="Clear all alert notifications"
                  className="pointer-events-auto h-6 px-2 rounded-lg bg-popover/78 hover:bg-white/[0.1] backdrop-blur-2xl border border-white/[0.14] text-muted-foreground hover:text-foreground shadow-[0_8px_22px_-8px_rgba(0,0,0,0.75)] text-[10.5px] font-medium font-mono-tabular whitespace-nowrap shrink-0 transition-colors"
                >
                  <X className="size-3" aria-hidden="true" />
                  <span>{toasts.length > 1 ? `Clear all (${toasts.length})` : 'Clear all'}</span>
                </Button>
              </motion.div>
            )}

            {toasts.map((t) => (
              <AlertToastCard
                key={t.id}
                toast={t}
                filterOpen={expandedToastFilterId === t.id}
                dismissDurationMs={ALERT_TOAST_DISMISS_MS}
                onSelectSymbol={handleSelectSymbol}
                onToggleFilter={handleToggleToastFilter}
                onDismiss={handleDismissToast}
                onMuteRule={handleMuteAlertRule}
                onMuteEvent={handleMuteAlertEvent}
                onPauseTimer={pauseToastAutoDismiss}
                onResumeTimer={resumeToastAutoDismiss}
              />
            ))}
          </AnimatePresence>
        </div>
      </MotionConfig>

      {/* Modals */}
      <SymbolSearchModal
        open={symbolSearchOpen}
        initialQuery={symbolSearchInitialQuery}
        instruments={instruments}
        instrumentsLoading={instrumentsLoading}
        onRetryLoadInstruments={refreshInstruments}
        watchlist={watchlist}
        redFlagSymbols={redFlagSymbols}
        onSelectSymbol={handleSelectSymbol}
        onAddToWatchlist={handleAddSymbol}
        onRemoveFromWatchlist={handleRemoveSymbol}
        onToggleRedFlagSymbol={handleToggleRedFlagSymbol}
        onClose={() => {
          setSymbolSearchOpen(false);
          setSymbolSearchInitialQuery('');
        }}
      />

      <IntervalQuickInputModal
        open={intervalQuickOpen}
        initialValue={intervalQuickInitialValue}
        onCommitInterval={handleChangeInterval}
        onClose={() => {
          setIntervalQuickOpen(false);
          setIntervalQuickInitialValue('');
        }}
      />

      <MobileAllSettingsSheet
        open={mobileAllSettingsOpen}
        chartType={activePane.chartType}
        sessionSettings={sessionSettings}
        isFullscreen={chartFullscreen}
        user={user}
        firebaseUsername={firebaseUsername}
        onChangeChartType={handleChangeChartType}
        onToggleSessionClock={() =>
          setSessionSettings((prev) => ({ ...prev, showClock: !prev.showClock }))
        }
        onToggleSessionBoxes={() =>
          setSessionSettings((prev) => ({ ...prev, showSessionBoxes: !prev.showSessionBoxes }))
        }
        onOpenChartSettings={() => setChartSettingsModalOpen(true)}
        onOpenWorkspaceSettings={() => {
          setSettingsFocusSection(null);
          setSettingsModalOpen(true);
        }}
        onOpenAppUpdates={
          showApkUpdater
            ? () => {
                setSettingsFocusSection('updates');
                setSettingsModalOpen(true);
              }
            : undefined
        }
        updateAvailable={showApkUpdater && Boolean(appUpdateResult?.updateAvailable)}
        onOpenGoToDate={() => setGoToDateModalOpen(true)}
        onOpenIndicators={() => handleOpenIndicators()}
        onOpenDrawings={() => setDrawingsSheetOpen(true)}
        onOpenTradePanel={() => setTradeModalOpen(true)}
        onOpenSnapshot={handleOpenSnapshotModal}
        onToggleReplay={toggleReplayMode}
        onToggleFullscreen={() => setChartFullscreen((v) => !v)}
        onOpenAlerts={() => {
          setChartFullscreen(false);
          if (isDesktopViewport) {
            setBottomTab('alerts');
            setBottomDrawerOpen(true);
          } else {
            setMobileTab('alerts');
          }
        }}
        onOpenNotes={() => {
          setChartFullscreen(false);
          setMobileTab('notes');
          setRightSidebarOpen(true);
          setRightTab('notes');
        }}
        onOpenWatchlist={() => {
          setChartFullscreen(false);
          setMobileTab('markets');
          setRightSidebarOpen(true);
          setRightTab('watchlist');
        }}
        onOpenSymbolSearch={() => {
          setSymbolSearchInitialQuery('');
          setSymbolSearchOpen(true);
        }}
        onOpenBacktester={() => setBacktestModalOpen(true)}
        onOpenAuth={() => {
          if (user) {
            setProfileSettingsOpen(true);
          } else {
            setAuthModalOpen(true);
          }
        }}
        onClose={() => setMobileAllSettingsOpen(false)}
      />

      <IndicatorsModal
        open={indicatorsModalOpen}
        initialFocusKey={indicatorsModalFocusKey}
        indicators={indicators}
        presets={indicatorPresets}
        onChangeIndicators={setIndicators}
        onSavePreset={handleSaveIndicatorPreset}
        onApplyPreset={handleApplyIndicatorPreset}
        onSetDefaultPreset={handleSetDefaultIndicatorPreset}
        onDeletePreset={handleDeleteIndicatorPreset}
        onSaveCurrentSettings={handleSaveCurrentIndicatorSettings}
        onClose={() => {
          setIndicatorsModalOpen(false);
          setIndicatorsModalFocusKey(null);
        }}
      />

      <AuthModal
        open={authModalOpen}
        onClose={handleCloseAuthModal}
        onAuthenticated={handleModalAuthenticated}
        firebaseUsername={firebaseUsername}
        userEmail={user?.email ?? firebaseUser?.email ?? null}
        onSaveFirebaseUsername={handleSaveFirebaseUsername}
        onLogout={handleLogout}
      />

      <ProfileSettingsModal
        open={profileSettingsOpen}
        user={user}
        photoUrl={firebaseUser?.photoURL ?? null}
        firebaseSignedIn={Boolean(firebaseUser)}
        userDocReady={userDocReady}
        firebaseUsername={firebaseUsername}
        timezone={chartSettings.symbol.timezone}
        timeHoursFormat={chartSettings.scales.timeHoursFormat}
        tradeBrokerMode={tradeBrokerMode}
        bybitStatuses={bybitStatuses}
        lastAutoSaveAt={lastAutoSaveAt}
        saveStatus={saveStatus}
        onSaveFirebaseUsername={handleSaveFirebaseUsername}
        onChangeTimezone={(tz) =>
          handleUpdateChartSettings({
            ...chartSettings,
            symbol: { ...chartSettings.symbol, timezone: tz },
          })
        }
        onChangeTimeHoursFormat={(fmt) =>
          handleUpdateChartSettings({
            ...chartSettings,
            scales: { ...chartSettings.scales, timeHoursFormat: fmt },
          })
        }
        onChangeTradeBrokerMode={setTradeBrokerMode}
        onSaveLayoutNow={() => void handleSaveLayout()}
        onOpenTradePanel={() => {
          if (isDesktopViewport) {
            setRightSidebarOpen(true);
            setRightTab('trade');
          } else {
            setTradeModalOpen(true);
          }
        }}
        onOpenAlerts={() => {
          if (isDesktopViewport) {
            setBottomTab('alerts');
            setBottomDrawerOpen(true);
          } else {
            setMobileTab('alerts');
          }
        }}
        onOpenWorkspaceSettings={() => {
          setSettingsFocusSection(null);
          setSettingsModalOpen(true);
        }}
        onOpenAuth={() => setAuthModalOpen(true)}
        onLogout={handleLogout}
        onClose={() => setProfileSettingsOpen(false)}
      />

      <GoogleHandoffOverlay
        onAuthenticated={handleModalAuthenticated}
      />

      <MobileDrawingsSheet
        open={drawingsSheetOpen}
        activeTool={velaDrawingUi.activeTool}
        activeMode={velaDrawingUi.activeMode}
        priceAlertActive={priceAlertToolActive}
        favoriteTools={velaDrawingUi.favorites}
        showFloatingFavorites={showFloatingFavorites}
        snapMode={velaDrawingUi.snapMode}
        stayMode={velaDrawingUi.stayMode}
        autoLock={velaDrawingUi.autoLock}
        allDrawingsLocked={
          velaDrawingUi.drawings.length > 0 &&
          velaDrawingUi.drawings.every((d) => Boolean(d.locked))
        }
        canUndo={velaDrawingUi.canUndo}
        canRedo={velaDrawingUi.canRedo}
        drawingCount={velaDrawingUi.drawings.length}
        onSelectTool={handleSelectVelaTool}
        onSelectMode={handleSelectVelaMode}
        onTogglePriceAlert={handleTogglePriceAlertTool}
        onToggleFavorite={handleToggleVelaFavorite}
        onToggleFloatingFavorites={handleToggleFloatingFavorites}
        onCycleSnapMode={handleCycleVelaSnapMode}
        onToggleStayMode={() =>
          drawingControllerRef.current?.setStayMode(!velaDrawingUi.stayMode)
        }
        onToggleAutoLock={() =>
          drawingControllerRef.current?.setAutoLock(!velaDrawingUi.autoLock)
        }
        onUndo={() => drawingControllerRef.current?.undo()}
        onRedo={() => drawingControllerRef.current?.redo()}
        onClearAll={() => drawingControllerRef.current?.clear()}
        onClose={() => setDrawingsSheetOpen(false)}
      />

      <SnapshotModal
        open={snapshotModalOpen}
        dataUrl={snapshotDataUrl}
        symbol={activeSymbol}
        interval={activePane.interval}
        firebaseSignedIn={Boolean(firebaseUser)}
        snapshotUsername={firebaseUsername}
        onSaveUsername={handleSaveFirebaseUsername}
        onOpenAuth={() => setAuthModalOpen(true)}
        onSaveToNote={handleQuickSnapshotToNote}
        onClose={() => setSnapshotModalOpen(false)}
      />

      <PnlSnapshotModal
        open={pnlSnapshotPayload !== null}
        payload={pnlSnapshotPayload}
        instrument={
          pnlSnapshotPayload
            ? (instrumentsBySymbol.get(pnlSnapshotPayload.symbol) ?? null)
            : null
        }
        precisionSetting={chartSettings.symbol.precision}
        timezone={chartSettings.symbol.timezone}
        firebaseSignedIn={Boolean(firebaseUser)}
        snapshotUsername={firebaseUsername}
        onSaveUsername={handleSaveFirebaseUsername}
        onOpenAuth={() => setAuthModalOpen(true)}
        onClose={() => setPnlSnapshotPayload(null)}
      />

      <Sheet open={tradeModalOpen} onOpenChange={(next) => !next && setTradeModalOpen(false)}>
        <SheetContent side="right" showCloseButton={false} className="w-full sm:max-w-md p-0 gap-0">
          <SheetTitle className="sr-only">Bybit Trade Panel</SheetTitle>
          <TradePanel
            symbol={activeSymbol}
            currentPrice={tickers[activeSymbol]?.lastPrice}
            currentPricesBySymbol={currentPricesBySymbol}
            ticker={tickers[activeSymbol]}
            instrument={activeInstrument}
            timezone={chartSettings.symbol.timezone}
            user={user}
            brokerMode={tradeBrokerMode}
            onBrokerModeChange={setTradeBrokerMode}
            activeBybitSlot={activeBybitSlot}
            bybitAccountNames={bybitAccountNames}
            bybitStatuses={bybitStatuses}
            bybitDashboards={bybitDashboards}
            onSelectBybitSlot={setActiveBybitSlot}
            onRenameBybitAccount={handleRenameBybitAccount}
            tradeDraft={tradeDraft}
            tradeLevelPatch={tradeLevelPatch}
            paperAccount={paperAccount}
            onPaperAccountChange={setPaperAccount}
            onBybitExecutionsSync={handleSyncBybitExecutions}
            onBybitExecutionRecord={handleRecordBybitExecution}
            onResetBybitExecutions={handleResetBybitExecutions}
            onBybitAccountSync={handleSyncBybitAccountState}
            externalBybitStatus={bybitStatus}
            externalBybitDashboard={bybitDashboard}
            onPreviewChange={handleTradePreviewChange}
            onOpenAuth={() => {
              setTradeModalOpen(false);
              setAuthModalOpen(true);
            }}
            onSharePnl={setPnlSnapshotPayload}
            onClose={() => setTradeModalOpen(false)}
          />
        </SheetContent>
      </Sheet>

      {aiBotEnabled && (
        <AiChartBotPanel
          open={aiBotOpen}
          symbol={activeSymbol}
          interval={activePane.interval}
          priceScale={activePriceScale}
          ticker={tickers[activeSymbol]}
          indicators={indicators}
          klines={activeKlines}
          onApplyIndicatorPatch={handleApplyAiIndicatorPatch}
          onInstallCustomScript={handleInstallAiCustomScript}
          onCreateAlert={handleCreateAlert}
          onClose={() => setAiBotOpen(false)}
        />
      )}

      <WorkspaceSettingsModal
        open={settingsModalOpen}
        showAppUpdater={showApkUpdater}
        focusSection={showApkUpdater ? settingsFocusSection : null}
        lastAutoSaveAt={lastAutoSaveAt}
        autoSaveEnabled={autoSaveEnabled}
        sessionSettings={sessionSettings}
        aiBotEnabled={aiBotEnabled}
        latestUpdateResult={showApkUpdater ? appUpdateResult : null}
        onUpdateResultChange={setAppUpdateResult}
        onToggleAiBot={handleToggleAiBotEnabled}
        onToggleAutoSave={() => setAutoSaveEnabled((v) => !v)}
        onTriggerAutoSaveNow={performBackgroundAutoSave}
        onChangeSessionSettings={setSessionSettings}
        onDownloadBackup={handleDownloadWorkspaceBackup}
        onRestoreBackup={handleRestoreWorkspaceBackup}
        onClose={() => {
          setSettingsModalOpen(false);
          setSettingsFocusSection(null);
        }}
      />

      <ChartSettingsModal
        open={chartSettingsModalOpen}
        settings={chartSettings}
        onApply={handleUpdateChartSettings}
        onClose={() => setChartSettingsModalOpen(false)}
      />

      <GoToDateModal
        open={goToDateModalOpen}
        onGoTo={(req) => {
          setGoToDateRequest({ ...req, nonce: Date.now() });
          setGoToDateModalOpen(false);
        }}
        onClose={() => setGoToDateModalOpen(false)}
      />

      <TimeframePickerModal
        open={timeframePickerOpen}
        activeInterval={activePane.interval}
        favoriteTimeframes={favoriteTimeframes}
        onSelectInterval={handleChangeInterval}
        onToggleFavoriteTimeframe={handleToggleFavoriteTimeframe}
        onClose={() => setTimeframePickerOpen(false)}
      />

      <DesktopShortcutsModal
        open={shortcutsModalOpen}
        config={shortcutConfig}
        layoutType={layoutType}
        isPaneMaximized={Boolean(effectiveMaximizedPaneId)}
        activeSymbol={activePane.symbol}
        onChangeConfig={handleUpdateShortcutConfig}
        onMaximizeActivePane={handleMaximizeActivePane}
        onRestoreMaximizedPane={handleRestoreMaximizedPane}
        onClose={() => setShortcutsModalOpen(false)}
      />

      <Dialog open={backtestModalOpen} onOpenChange={setBacktestModalOpen}>
        <DialogContent className="w-[95vw] sm:max-w-4xl max-h-[88dvh] overflow-y-auto bg-background border-border p-4">
          <DialogHeader>
            <DialogTitle className="font-sentinel text-sm font-bold uppercase tracking-wider">
              Strategy Backtester · {activeSymbol} ({activePane.interval})
            </DialogTitle>
          </DialogHeader>
          <StrategyBacktestPanel
            symbol={activeSymbol}
            interval={activePane.interval}
            klines={activeKlines}
            priceScale={activePriceScale}
            showChartMarkers={Boolean(backtestOverlay?.visible)}
            selectedTradeId={selectedBacktestTradeId}
            onSelectTradeId={setSelectedBacktestTradeId}
            onOverlayChange={setBacktestOverlay}
            watchlistName={activeWatchlistCollection?.label}
            watchlistSymbols={activeWatchlistCollection?.symbols}
            strategySeed={backtestStrategySeed}
            onSelectScanResult={(res) => {
              handleSelectBacktestScanResult(res);
              setBacktestModalOpen(false);
            }}
            onJumpToCandleTime={handleJumpToCandleTime}
          />
        </DialogContent>
      </Dialog>

      <DeskCommandPanel
        open={deskHubOpen}
        onClose={() => setDeskHubOpen(false)}
        activeSymbol={activeSymbol}
        currentPrice={tickers[activeSymbol]?.lastPrice ?? 0}
        authenticated={Boolean(user)}
      />

      {isDesktopViewport && rightSidebarOpen && rightTab === 'auto-trade' && (
        <div
          data-testid="auto-trade-fullscreen-overlay"
          className="fixed inset-0 z-[95] bg-[#0B0E14] text-foreground flex flex-col overflow-hidden"
        >
          <AutoTradePanel
            symbol={activeSymbol}
            interval={activePane.interval}
            klines={activeKlines}
            instrument={activeInstrument}
            livePrice={tickers[activeSymbol]?.lastPrice}
            config={autoTradeConfig}
            onChangeConfig={handleUpdateAutoTradeConfig}
            logs={autoTradeLogs}
            onClearLogs={handleClearAutoTradeLogs}
            smcRules={loadSmcSentinelRules()}
            paperBalanceUsd={paperAccount.balanceUsd}
            paperOpenPositionsCount={paperAccount.positions.length}
            bybitAccountNames={bybitAccountNames}
            bybitStatuses={bybitStatuses}
            bybitDashboards={bybitDashboards}
            instrumentsBySymbol={instrumentsBySymbol}
            onSelectSymbol={(sym) => {
              handleSelectSymbol(sym);
              setRightSidebarOpen(false);
            }}
            onExecuteManualPaperTest={handleManualAutoTradePaperTest}
            syncStatus={autoTradeSyncStatus}
            fullscreenDesktop
            onClose={() => setRightSidebarOpen(false)}
          />
        </div>
      )}

      {showApkUpdater &&
        appUpdateResult?.updateAvailable &&
        appUpdateResult.latest.version !== appUpdateBannerDismissedVersion && (
          <div
            role="status"
            data-testid="app-update-available-banner"
            className="fixed bottom-16 lg:bottom-4 right-3 z-50 max-w-xs rounded-xl border border-emerald-500/45 bg-popover/95 backdrop-blur px-3.5 py-2.5 shadow-2xl flex items-center justify-between gap-3"
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold text-foreground truncate">
                Update v{appUpdateResult.latest.version} Ready
              </div>
              <div className="text-[11px] text-muted-foreground truncate">
                {appUpdateResult.hasApkAsset
                  ? 'New GitHub Release APK available'
                  : 'New GitHub Release published'}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setSettingsFocusSection('updates');
                  setSettingsModalOpen(true);
                }}
                className="h-7 px-2.5 text-[11px] font-semibold bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 hover:bg-emerald-500/30"
              >
                Update
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label="Dismiss update notification"
                onClick={() => {
                  const ver = appUpdateResult.latest.version;
                  setAppUpdateBannerDismissedVersion(ver);
                  const latestPrefs = loadAppUpdaterSettings();
                  saveAppUpdaterSettings({
                    ...latestPrefs,
                    dismissedVersion: ver,
                  });
                }}
                className="h-7 px-2 text-[11px] text-muted-foreground hover:text-foreground"
              >
                Later
              </Button>
            </div>
          </div>
        )}
    </div>
  );
}
