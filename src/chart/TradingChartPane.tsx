import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Vela,
  type DrawingActionView,
  type DrawingTypeKey,
  type IndicatorHandle,
  type PriceAxisTickContext,
} from '@luxalgo/vela';
import {
  createSentinelBybitFeed,
  toVelaTimeframe,
  type SentinelBybitFeed,
} from './velaBybitFeed';
import {
  buildPriceAlertGuideLines,
  mapEpochSecToX,
  registerSentinelVelaPlugins,
  registerVelaBridge,
  unregisterVelaBridge,
  type VelaGuideLine,
  type VelaIndicatorBridgeData,
  type VelaOverlayBridge,
  type VelaRsiBridgeData,
  type VelaRsiOverlayState,
  type VelaViewportSnapshot,
} from './velaPlugins';
import {
  computeStudyPaneWeightUpdates,
  isMobileViewportWidth,
} from './paneWeights';
import {
  VELA_LONG_POSITION_TYPE,
  VELA_SHORT_POSITION_TYPE,
  VELA_TOOL_SHORTCUTS,
  applyAdaptivePriceAxisWidth,
  buildDefaultDrawingResetPatch,
  buildDrawingPatchFromTemplate,
  buildSentinelVelaToolbarOption,
  cancelVelaDrawingInteraction,
  computeAdaptivePriceAxisWidth,
  computeAutoLockBulkPatches,
  computeGrabHandlePanFraction,
  computeHandleReadoutPosition,
  computePriceScaleHoverLabel,
  computeVelaPlusButtonState,
  disableVelaNativeScrollButton,
  drawingHasStyleSupport,
  enforceAutoLockOnDoc,
  extractDrawingTemplateSettings,
  extractTemplatePreviewColor,
  extractVelaPositionSetup,
  findVelaDrawingAtPoint,
  formatStudyCrosshairValue,
  formatVelaPriceAxisTicks,
  formatVelaPriceSurface,
  getContrastTextColor,
  getVelaDrawingDisplayLabel,
  getVelaNativeRenderer,
  installVelaAutoLockSupport,
  installVelaCrosshairSmoothing,
  installVelaCursorSupport,
  installVelaDoubleTapGuard,
  installVelaHandleHighlightSupport,
  installVelaPositionPainter,
  installVelaSmoothDragSupport,
  installVelaTemplateMenuSupport,
  installVelaTextDrawingFix,
  installVelaTrendlineOrthoSupport,
  invalidateVelaScene,
  isEditableTextDrawingType,
  canPersistDrawingsForSymbol,
  isTrendlineOrthoType,
  isVelaChartDragging,
  isVelaPositionType,
  loadVelaAutoLock,
  loadVelaDrawingsDoc,
  loadVelaFavorites,
  loadVelaSnapMode,
  loadVelaStayMode,
  loadVelaToolDefaults,
  loadVelaToolTemplates,
  loadVelaTrendlineOrthoLock,
  mergeDrawingTemplatesUnion,
  mergeVelaToolTemplatesPreservingText,
  normalizeDrawingSymbolKey,
  normalizeVelaToolTemplatesMap,
  openVelaDrawingSettingsPanel,
  openVelaTextEditor,
  registerSentinelDrawingIcons,
  removeDrawingTemplate,
  resolveActiveHandleReadout,
  resolveActivePositionCrosshair,
  resolveLiveSelectedDrawingAxisTags,
  resolveLiveSelectedPositionAxisLevels,
  resolveMobileTemplatesMenuPlacement,
  resolveVelaChartPaneAtY,
  resolveVelaPlotLocalPoint,
  resolveVisibleTradePreview,
  saveVelaAutoLock,
  saveVelaDrawingsDoc,
  saveVelaFavorites,
  saveVelaSnapMode,
  saveVelaStayMode,
  saveVelaToolDefaults,
  saveVelaToolTemplates,
  shouldSyncViewportOverlays,
  sortDrawingTemplates,
  spreadSelectedAxisTagPositions,
  toPureVelaDrawingsDoc,
  upsertDrawingTemplate,
  VELA_DRAWINGS_DOC_UPDATED_EVENT,
  VELA_TRENDLINE_ORTHO_EVENT,
  type VelaAutoLockControllerHandle,
  type VelaDrawingControllerHandle,
  type VelaDrawingUiState,
  type VelaToolTemplateSettings,
  type VelaToolTemplatesMap,
  type VelaToolbarMode,
  type VelaTrendlineOrthoControllerHandle,
} from './velaDrawings';
import type { DrawingsDocument } from '@luxalgo/vela';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Bell,
  BellPlus,
  Briefcase,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ChevronsRight,
  Clock,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  GripHorizontal,
  GripVertical,
  LayoutGrid,
  Lock,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  SlidersHorizontal,
  Trash2,
  Type,
  Undo2,
  Unlock,
  WandSparkles,
  X,
} from 'lucide-react';
import {
  DEFAULT_CHART_SETTINGS,
  DEFAULT_RSI_CONFIG,
  evaluateTrendlinePriceAt,
  hexToRgba,
  isCryptocapUsdtD,
  isTrendlineAlertCondition,
  normalizeIndicatorStyles,
  normalizePeriodLevelsConfig,
  normalizeRsiConfig,
  type AlertConditionType,
  type AlertRuleRecord,
  type AlertTriggerFrequency,
  type BybitInterval,
  type BybitKline,
  type BybitPerpInstrument,
  type BybitTicker,
  type CandleStyleConfig,
  type ChartSettings,
  type ChartType,
  type CustomIndicatorScript,
  type FootprintMode,
  type GoToDateRequest,
  type IndicatorSettings,
  type PaperOrder,
  type PaperPosition,
  type ReplayPosition,
  type RsiConfig,
  type RsiSource,
  type TradeChartPreview,
  type TradeExecutionMarker,
  type TradeSetupDraft,
  type TrendlineAlertGeometry,
} from '../../shared/types';
import { computePaperPositionPnl } from '../lib/paperTrading';
import { fetchKlines, fetchRecentTrades, getBybitMarketFallbackState } from '../lib/api';
import { readCachedKlines, readFreshCachedKlines, writeCachedKlines } from '../lib/offlineCache';
import { sharedFootprintStore } from './footprint';
import { triggerHaptic } from '../lib/nativeBridge';
import type { PerpWsClient } from '../lib/wsClient';
import {
  computeATR,
  computeBollingerBands,
  computeEMA,
  computeMACD,
  computeRSI,
  computeRsi1CrossSignals,
  computeRsiDivergences,
  computeSMA,
  computeVWAP,
  evaluateCustomIndicator,
} from './indicators';
import {
  computeSmcAnalysis,
  extractPeriodLevels,
  filterClosedSmcKlines,
  type PeriodLevel,
  type StructureBias,
} from './smc';
import {
  computeLiveHtfCandleState,
  resolveAutoHtfInterval,
  type LiveHtfCandleState,
} from './htfCandle';
import { useSmcWorker } from './useSmcWorker';
import { renderChartOverlay } from './canvasRenderer';
import {
  clusterExecutionArrows,
  formatExecutionQty,
  formatExecutionTimestamp,
  hitTestExecutionArrow,
  renderExecutionArrows,
  type RenderedExecutionArrowCluster,
} from './executionArrows';
import {
  computeBacktestTradeGeometries,
  renderBacktestTradeMarkers,
  type BacktestChartOverlayState,
} from './backtestMarkers';
import {
  applyBracketDragPrice,
  computeBracketLevelUsdt,
  createOrderBracketDraft,
  formatSignedUsdtParts,
  hasBracketDraftChanges,
  removeBracketDraftLevel,
  renderActiveBracketZones,
  resolveActiveBracketAxisTags,
  type BracketDragLevel,
  type OrderBracketDraft,
} from './orderBracketDraft';
import {
  SMC_PULSE_DURATION_MS,
  detectNewLiveStructureBreaks,
  findMatchingStructureBreakIds,
  isHighTimeframe,
  isSmcStructureChangeAlert,
  pruneExpiredSmcPulses,
  type SmcStructurePulseEntry,
} from './smcPulse';
import {
  detectFilledOrderAndMarkerEvents,
  pruneExpiredFillFlashes,
  renderOrderFillFlashes,
  type MarkerFillFlashEntry,
  type OrderFillFlashEntry,
} from './fillFlash';
import { TradingSessionsWidget } from '../components/TradingSessionsWidget';
import { PositionActionConfirmSubBar } from '../components/PositionActionConfirm';
import {
  formatBarCountdown,
  formatCandleChange,
  formatCompactNumber,
  formatPrice,
  getUtcBarCloseSeconds,
  getUtcBarStartSeconds,
  INTERVAL_LABELS,
  resolveInstrumentPricePrecision,
} from '../lib/format';
import {
  TIMEZONE_OPTIONS,
  formatChartTimestampInTimezone,
  formatLiveClockInTimezone,
} from '../lib/timezones';
import { intervalToSeconds, projectFutureCrosshairTime } from '../lib/intervalParser';
import {
  resolveSyncedCrosshairTarget,
  type CrosshairSyncBus,
  type CrosshairSyncEvent,
} from '../lib/crosshairSync';
import {
  computeVolumeBubbles,
  getVolumeBubbleClassifyLabel,
  getVolumeBubbleMethodLabel,
  normalizeVolumeBubblesConfig,
  resolveVolumeBubbleColors,
  type VolumeBubblePoint,
  type VolumeBubblesConfig,
  type VolumeBubblesResult,
} from './volumeBubbles';
import { useVolumeBubblesData } from './volumeBubblesData';
import { FuturisticSettingsIcon } from '../components/SentinelLogoIcon';
import { RedTagFlagIcon } from '../components/RedTagFlagIcon';
import { composeSentinelSnapshotCanvas } from './snapshotComposer';

export type { CrosshairSyncBus, CrosshairSyncEvent };

registerSentinelVelaPlugins();
registerSentinelDrawingIcons();

function findKlineByTime(arr: readonly BybitKline[], targetSec: number): BybitKline | null {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const t = arr[mid].time;
    if (t === targetSec) return arr[mid];
    if (t < targetSec) lo = mid + 1;
    else hi = mid - 1;
  }
  return null;
}

interface VelaIndicatorHandles {
  overlay?: IndicatorHandle;
  ema20?: IndicatorHandle;
  ema50?: IndicatorHandle;
  ema200?: IndicatorHandle;
  sma50?: IndicatorHandle;
  vwap?: IndicatorHandle;
  bb?: IndicatorHandle;
  custom?: IndicatorHandle;
  rsi?: IndicatorHandle;
  macd?: IndicatorHandle;
  atr?: IndicatorHandle;
}

interface TradingChartPaneProps {
  paneId: string;
  isActive: boolean;
  isMultiPane: boolean;
  chartFullscreen?: boolean;
  symbol: string;
  interval: BybitInterval;
  chartType: ChartType;
  instrument: BybitPerpInstrument | undefined;
  ticker: BybitTicker | undefined;
  wsClient: PerpWsClient | null;
  indicators: IndicatorSettings;
  candleStyle: CandleStyleConfig;
  customScripts: CustomIndicatorScript[];
  priceAlertToolActive?: boolean;
  onClosePriceAlertTool?: () => void;
  onRegisterDrawingController?: (controller: VelaDrawingControllerHandle | null) => void;
  onDrawingUiStateChange?: (state: VelaDrawingUiState) => void;
  crosshairSyncBus?: CrosshairSyncBus;
  syncCrosshairEnabled: boolean;
  onToggleCrosshairSync?: () => void;
  replayActive?: boolean;
  replayVisibleCount?: number;
  replayPositions?: ReplayPosition[];
  paperOrders?: PaperOrder[];
  paperPositions?: PaperPosition[];
  executionMarkers?: TradeExecutionMarker[];
  onCancelPaperOrder?: (orderId: string) => void;
  onClosePaperPosition?: (positionId: string, markPrice: number) => void;
  onReversePaperPosition?: (positionId: string, markPrice: number) => void;
  onUpdatePaperOrderLevel?: (
    orderId: string,
    level: 'price' | 'tp' | 'sl',
    nextPrice: number | null
  ) => void;
  onUpdatePaperPositionLevel?: (
    positionId: string,
    level: 'tp' | 'sl',
    nextPrice: number | null
  ) => void;
  onBatchUpdatePaperOrderLevels?: (
    orderId: string,
    patch: { price?: number; takeProfit?: number | null; stopLoss?: number | null }
  ) => void;
  onBatchUpdatePaperPositionLevels?: (
    positionId: string,
    patch: { takeProfit?: number | null; stopLoss?: number | null }
  ) => void;
  alerts?: AlertRuleRecord[];
  chartSettings?: ChartSettings;
  tradePreview?: TradeChartPreview | null;
  goToDateRequest?: GoToDateRequest | null;
  showSessionClock?: boolean;
  showSessionBoxes?: boolean;
  onToggleSessionBoxes?: () => void;
  onHideSessionClock?: () => void;
  onChangeTimezone?: (timezone: string) => void;
  onOpenChartSettings?: () => void;
  onOpenGoToDate?: () => void;
  onOpenIndicators?: (focusKey?: string) => void;
  onChangeIndicators?: (next: IndicatorSettings) => void;
  hiddenIndicatorKeys?: string[];
  onChangeHiddenIndicatorKeys?: (next: string[]) => void;
  onToggleCustomScript?: (scriptId: string) => void;
  onTradeFromDrawing?: (draft: Omit<TradeSetupDraft, 'nonce'>) => void;
  onActivatePane: () => void;
  onCreateAlert?: (input: {
    symbol: string;
    timeframe: BybitInterval;
    conditionType: AlertConditionType;
    thresholdValue: number;
    thresholdUpper?: number | null;
    trendline?: TrendlineAlertGeometry | null;
    channels: string[];
    frequency?: AlertTriggerFrequency;
    note?: string;
  }) => Promise<void> | void;
  onDeleteAlert?: (id: string) => Promise<void> | void;
  onAdjustTradeLevel?: (level: 'entry' | 'tp' | 'sl', nextPrice: number) => void;
  onKlinesChange?: (klines: BybitKline[], symbol: string, interval: BybitInterval) => void;
  onRegisterSnapshotter?: (captureFn: (() => string | null) | null) => void;
  isRedFlagged?: boolean;
  onToggleRedFlag?: (symbol: string) => void;
  isMaximized?: boolean;
  isHiddenBehindMaximized?: boolean;
  onToggleMaximizePane?: () => void;
  maximizeShortcutHint?: string;
  doubleClickHudToMaximize?: boolean;
  snapshotAuthorName?: string;
  backtestOverlay?: BacktestChartOverlayState | null;
  onDismissBacktestOverlay?: () => void;
}

const MTF_INTERVALS: readonly BybitInterval[] = ['15', '60', '240', 'D'];
const EMPTY_KLINES: BybitKline[] = [];
const EMPTY_POINT_MAP = new Map<number, never>();
const PRICE_ALERT_CONDITIONS: ReadonlySet<AlertConditionType> = new Set([
  'price_above',
  'price_below',
  'rect_enter',
  'rect_exit',
  'rect_inside',
  'rect_outside',
  'trendline_cross',
  'trendline_cross_up',
  'trendline_cross_down',
  'trendline_above',
  'trendline_below',
  'candle_close_above',
  'candle_close_below',
]);

export const TradingChartPane = memo(function TradingChartPane({
  paneId,
  isActive,
  isMultiPane,
  chartFullscreen = false,
  symbol,
  interval,
  chartType,
  instrument,
  ticker,
  wsClient,
  indicators,
  candleStyle,
  customScripts,
  priceAlertToolActive = false,
  onClosePriceAlertTool,
  onRegisterDrawingController,
  onDrawingUiStateChange,
  crosshairSyncBus,
  syncCrosshairEnabled,
  onToggleCrosshairSync,
  replayActive = false,
  replayVisibleCount,
  replayPositions = [],
  paperOrders = [],
  paperPositions = [],
  executionMarkers = [],
  onCancelPaperOrder,
  onClosePaperPosition,
  onReversePaperPosition,
  onUpdatePaperOrderLevel,
  onUpdatePaperPositionLevel,
  onBatchUpdatePaperOrderLevels,
  onBatchUpdatePaperPositionLevels,
  alerts = [],
  chartSettings = DEFAULT_CHART_SETTINGS,
  tradePreview = null,
  goToDateRequest = null,
  showSessionClock = true,
  showSessionBoxes = false,
  onToggleSessionBoxes,
  onHideSessionClock,
  onChangeTimezone,
  onOpenChartSettings,
  onOpenGoToDate,
  onOpenIndicators,
  onChangeIndicators,
  hiddenIndicatorKeys: propHiddenIndicatorKeys,
  onChangeHiddenIndicatorKeys,
  onToggleCustomScript,
  onTradeFromDrawing,
  onActivatePane,
  onCreateAlert,
  onDeleteAlert,
  onAdjustTradeLevel,
  onKlinesChange,
  onRegisterSnapshotter,
  isRedFlagged = false,
  onToggleRedFlag,
  isMaximized = false,
  isHiddenBehindMaximized = false,
  onToggleMaximizePane,
  maximizeShortcutHint,
  doubleClickHudToMaximize = true,
  snapshotAuthorName,
  backtestOverlay = null,
  onDismissBacktestOverlay,
}: TradingChartPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const paneRootRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<Vela | null>(null);
  const feedRef = useRef<SentinelBybitFeed | null>(null);
  const bridgeIdRef = useRef<string>(
    `sentinel-pane-${paneId}-${Math.random().toString(36).slice(2, 8)}`
  );
  const bridgeRef = useRef<VelaOverlayBridge | null>(null);
  const handlesRef = useRef<VelaIndicatorHandles>({});
  const overlayVersionRef = useRef(0);
  const indicatorVersionRef = useRef(0);
  const replayGuideLinesRef = useRef<VelaGuideLine[]>([]);
  const paperGuideLinesRef = useRef<VelaGuideLine[]>([]);
  const alertGuideLinesRef = useRef<VelaGuideLine[]>([]);
  const tradePreviewGuideLinesRef = useRef<VelaGuideLine[]>([]);
  const scaleGuideLinesRef = useRef<VelaGuideLine[]>([]);
  const rsi1AxisTagRef = useRef<HTMLDivElement | null>(null);
  const rsi2AxisTagRef = useRef<HTMLDivElement | null>(null);
  const lastSyncedMetaRef = useRef<{
    symbol: string;
    interval: BybitInterval;
    count: number;
    firstTime: number;
    lastTime: number;
  }>({
    symbol: '',
    interval: '15',
    count: 0,
    firstTime: 0,
    lastTime: 0,
  });
  const lastAppliedTickSizeRef = useRef<number | null>(null);
  const lastClosedSmcCacheRef = useRef<{ key: string; items: BybitKline[] }>({
    key: '',
    items: EMPTY_KLINES,
  });
  const closedSmcKlinesRef = useRef<BybitKline[]>(EMPTY_KLINES);
  const lastHtfClosedSigRef = useRef<Record<'60' | '240' | 'D', string>>({
    '60': '',
    '240': '',
    D: '',
  });
  const tickerDrawingsRafRef = useRef<number | null>(null);

  // Vela native drawing state refs (keep event handlers & pointer tracking 100% fresh without remounting Vela)
  const restoredDrawingsSymbolRef = useRef<string>('');
  const activeChartSymbolRef = useRef<string>(normalizeDrawingSymbolKey(symbol));
  const symbolTransitionInFlightRef = useRef<boolean>(false);
  const pendingExternalDrawingsResyncRef = useRef<string>('');
  const selectedVelaIdsRef = useRef<string[]>([]);
  const activeVelaToolRef = useRef<DrawingTypeKey | null>(null);
  const activeVelaModeRef = useRef<VelaToolbarMode>(null);
  const toolbarGutterRef = useRef<number>(0);
  const [toolbarGutterPx, setToolbarGutterPx] = useState(0);

  // Auto-scale OFF by default (user can toggle ON/OFF at any time via footer 'auto' or mobile 'A' button)
  const [autoScale, setAutoScale] = useState(false);
  const autoScalePrefRef = useRef(false);
  const temporarilyAutoScalingRef = useRef(false);
  const marketSwitchingRef = useRef(false);
  const marketFrameGenRef = useRef(0);
  const lastRenderedMarketKeyRef = useRef(`${symbol}:${interval}`);

  // Magic clean-chart toggle: hides ALL indicators & ALL Vela drawings on this chart pane
  const [magicHidden, setMagicHidden] = useState(false);
  const magicHiddenRef = useRef(false);
  magicHiddenRef.current = magicHidden;
  const magicHiddenDrawingIdsRef = useRef<Set<string>>(new Set());
  const suppressDrawingPersistRef = useRef(false);

  // Per-indicator individual hide/unhide state (controlled cross-device via App when provided, with localStorage fallback)
  const [localHiddenIndicatorKeys, setLocalHiddenIndicatorKeys] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem('sentinel_hidden_indicators_v1');
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? new Set(parsed.filter((k): k is string => typeof k === 'string'))
        : new Set();
    } catch {
      return new Set();
    }
  });
  const hiddenIndicatorKeys = useMemo(
    () =>
      propHiddenIndicatorKeys !== undefined
        ? new Set(propHiddenIndicatorKeys)
        : localHiddenIndicatorKeys,
    [propHiddenIndicatorKeys, localHiddenIndicatorKeys]
  );
  const hiddenIndicatorKeysRef = useRef<Set<string>>(hiddenIndicatorKeys);
  hiddenIndicatorKeysRef.current = hiddenIndicatorKeys;
  const prevSyncedHiddenKeysRef = useRef<Set<string>>(hiddenIndicatorKeys);
  const [indicatorsListCollapsed, setIndicatorsListCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('sentinel_indicators_collapsed_v1') === '1';
    } catch {
      return false;
    }
  });

  const [seriesVersion, setSeriesVersion] = useState(0);
  const [viewportTick, setViewportTick] = useState(0);
  const [klineState, setKlineState] = useState<{
    symbol: string;
    interval: BybitInterval;
    items: BybitKline[];
  }>({ symbol, interval, items: EMPTY_KLINES });
  const klines =
    klineState.symbol === symbol && klineState.interval === interval
      ? klineState.items
      : EMPTY_KLINES;
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{
    candle: BybitKline;
    x: number;
    y: number;
  } | null>(null);
  const [periodLevels, setPeriodLevels] = useState<PeriodLevel[]>([]);
  const [mtfBias, setMtfBias] = useState<Record<string, StructureBias>>({});
  const htfCandleBarsRef = useRef<{ symbol: string; tf: BybitInterval; bars: BybitKline[] }>({
    symbol: '',
    tf: 'D',
    bars: [],
  });
  const htfCandleStateCacheRef = useRef<{
    key: string;
    state: LiveHtfCandleState | null;
  }>({ key: '', state: null });
  const [priceAxisWidthPx, setPriceAxisWidthPx] = useState<number>(64);
  const [alertHoverGuide, setAlertHoverGuide] = useState<{
    y: number;
    price: number;
    above: boolean;
  } | null>(null);
  const [alertDraft, setAlertDraft] = useState<{
    x: number;
    y: number;
    priceStr: string;
    upperPriceStr?: string;
    trendline?: TrendlineAlertGeometry | null;
    sourceLabel?: string;
    conditionType:
      | 'price_above'
      | 'price_below'
      | 'rect_enter'
      | 'rect_exit'
      | 'rect_inside'
      | 'rect_outside'
      | 'trendline_cross'
      | 'trendline_cross_up'
      | 'trendline_cross_down'
      | 'trendline_above'
      | 'trendline_below'
      | 'candle_close_above'
      | 'candle_close_below';
    frequency: AlertTriggerFrequency;
    channels: string[];
    note: string;
    saving: boolean;
    errorMsg?: string | null;
  } | null>(null);
  const [isViewingPast, setIsViewingPast] = useState(false);
  const [logScale, setLogScale] = useState(false);
  const [percentScale, setPercentScale] = useState(false);
  const [tzPopoverOpen, setTzPopoverOpen] = useState(false);
  const [rsiPaneTopPx, setRsiPaneTopPx] = useState<number | null>(null);
  const [hasVelaPaneControls, setHasVelaPaneControls] = useState(false);
  const lastRsiPaneTopPxRef = useRef<number | null>(null);
  const rsiPaneTopRafRef = useRef<number | null>(null);
  const [jumpingDate, setJumpingDate] = useState(false);
  const [plusMenu, setPlusMenu] = useState<{
    price: number;
    y: number;
    rightOffset: number;
  } | null>(null);
  const [quickAlertChannels, setQuickAlertChannels] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('sentinel_quick_alert_channels_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(
            (c): c is string => c === 'in_app' || c === 'telegram' || c === 'fcm'
          );
          if (valid.length > 0) return valid;
        }
      }
    } catch {
      // ignore storage errors
    }
    return ['in_app', 'telegram', 'fcm'];
  });
  const updateQuickAlertChannels = useCallback((next: string[]) => {
    const clean = next.length > 0 ? next : ['in_app'];
    setQuickAlertChannels(clean);
    try {
      localStorage.setItem('sentinel_quick_alert_channels_v1', JSON.stringify(clean));
    } catch {
      // ignore storage errors
    }
  }, []);
  const [mobileCrosshair, setMobileCrosshair] = useState<{
    x: number;
    y: number;
    price: number;
    paneKind: 'price' | 'study';
    studyValue: number | null;
    studyLabel: string | null;
    timeSec: number | null;
    timeLabel: string;
    rightScaleWidth: number;
  } | null>(null);
  const [hoveredAlertId, setHoveredAlertId] = useState<string | null>(null);
  const [confirmDeleteAlert, setConfirmDeleteAlert] = useState<AlertRuleRecord | null>(null);
  const [draggingTradeLevel, setDraggingTradeLevel] = useState<'entry' | 'tp' | 'sl' | null>(null);
  const [rsiEditOpen, setRsiEditOpen] = useState(false);
  const [drawingsVersion, setDrawingsVersion] = useState(0);
  const [positionLongPressMenu, setPositionLongPressMenu] = useState<{
    drawingId: string;
    x: number;
    y: number;
  } | null>(null);
  const [mobileTemplatesOpen, setMobileTemplatesOpen] = useState(false);
  const [mobileTemplatesSaving, setMobileTemplatesSaving] = useState(false);
  const [mobileTemplateNameInput, setMobileTemplateNameInput] = useState('');
  const [mobileTemplateSearch, setMobileTemplateSearch] = useState('');
  const [mobileTemplatesRev, setMobileTemplatesRev] = useState(0);
  const [bracketDraft, setBracketDraft] = useState<OrderBracketDraft | null>(null);
  const bracketDraftRef = useRef<OrderBracketDraft | null>(null);
  bracketDraftRef.current = bracketDraft;
  const [activeBracketEntityKey, setActiveBracketEntityKey] = useState<string | null>(null);
  const activeBracketEntityKeyRef = useRef<string | null>(null);
  activeBracketEntityKeyRef.current = activeBracketEntityKey;
  const [pendingChartCloseEntityKey, setPendingChartCloseEntityKey] = useState<string | null>(null);
  const entryWasSelectedBeforePointerDownRef = useRef(false);
  const suppressNextBracketClickRef = useRef(false);
  const [hoveredBracketEntityKey, setHoveredBracketEntityKey] = useState<string | null>(null);
  const bracketHoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [draggingBracket, setDraggingBracket] = useState<{
    kind: 'order' | 'position';
    id: string;
    level: BracketDragLevel;
    startClientY: number;
    moved: boolean;
  } | null>(null);
  const draggingBracketRef = useRef(draggingBracket);
  draggingBracketRef.current = draggingBracket;
  const isTouchInteractionRef = useRef(false);

  const [footprintMode, setFootprintMode] = useState<FootprintMode>('split');
  const [footprintShowVa, setFootprintShowVa] = useState(true);
  const [isGrabPanning, setIsGrabPanning] = useState(false);

  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const chartFullscreenRef = useRef(chartFullscreen);
  chartFullscreenRef.current = chartFullscreen;
  const isMultiPaneRef = useRef(isMultiPane);
  isMultiPaneRef.current = isMultiPane;
  const syncCrosshairEnabledRef = useRef(syncCrosshairEnabled);
  syncCrosshairEnabledRef.current = syncCrosshairEnabled;
  const chartSettingsRef = useRef(chartSettings);
  chartSettingsRef.current = chartSettings;
  const footprintModeRef = useRef<FootprintMode>(footprintMode);
  footprintModeRef.current = footprintMode;
  const footprintShowVaRef = useRef(footprintShowVa);
  footprintShowVaRef.current = footprintShowVa;
  const hoveredCandleTimeRef = useRef<number | null>(null);
  const mobileCrosshairRef = useRef(mobileCrosshair);
  mobileCrosshairRef.current = mobileCrosshair;
  const updateMobileCrosshair = useCallback(
    (
      next: {
        x: number;
        y: number;
        price: number;
        paneKind: 'price' | 'study';
        studyValue: number | null;
        studyLabel: string | null;
        timeSec: number | null;
        timeLabel: string;
        rightScaleWidth: number;
      } | null
    ) => {
      mobileCrosshairRef.current = next;
      if (next === null) {
        mobileCrosshairDraggingRef.current = false;
        setIsGrabPanning(false);
      }
      if (chartRef.current) {
        try {
          getVelaNativeRenderer(chartRef.current)?.renderCrosshairLayer?.();
        } catch {
          // Safe guard
        }
      }
      setMobileCrosshair(next);
    },
    []
  );
  const priceAlertToolActiveRef = useRef(priceAlertToolActive);
  priceAlertToolActiveRef.current = priceAlertToolActive;
  const activeTradePreviewRef = useRef<TradeChartPreview | null>(null);
  const symbolPriceAlertsRef = useRef<AlertRuleRecord[]>([]);
  const symbolPaperCountRef = useRef<{ positions: number; orders: number }>({
    positions: 0,
    orders: 0,
  });
  const symbolPaperPositionsRef = useRef<PaperPosition[]>([]);
  const symbolPaperOrdersRef = useRef<PaperOrder[]>([]);
  const executionMarkersRef = useRef<TradeExecutionMarker[]>(executionMarkers);
  executionMarkersRef.current = executionMarkers;
  const backtestOverlayRef = useRef<BacktestChartOverlayState | null>(backtestOverlay);
  backtestOverlayRef.current = backtestOverlay;
  const volumeBubblesResultRef = useRef<VolumeBubblesResult>({
    bubbles: [],
    ltfInterval: null,
    cumVolume: 0,
    noVolumeData: false,
    anyDeltaAvailable: false,
  });
  const vbConfigRef = useRef<VolumeBubblesConfig>(
    normalizeVolumeBubblesConfig(indicators.volumeBubbles)
  );
  const renderedVolumeBubblesRef = useRef<
    Array<{ x: number; y: number; r: number; bubble: VolumeBubblePoint }>
  >([]);
  const [hoveredVolumeBubble, setHoveredVolumeBubble] = useState<{
    x: number;
    y: number;
    bubble: VolumeBubblePoint;
  } | null>(null);
  const hoveredVolumeBubbleIdRef = useRef<string | null>(null);
  hoveredVolumeBubbleIdRef.current = hoveredVolumeBubble?.bubble.id ?? null;
  const vbBubbleEnterAtRef = useRef<Map<string, number>>(new Map());
  const vbHoverAnimRef = useRef<Map<string, { hovered: boolean; progress: number; lastTs: number }>>(new Map());
  const vbAnimRafRef = useRef<number | null>(null);
  const vbNeedsAnimRef = useRef<boolean>(false);
  const ensureVbAnimationLoopRef = useRef<(() => void) | null>(null);
  const renderedExecutionArrowsRef = useRef<RenderedExecutionArrowCluster[]>([]);
  const [selectedExecutionCluster, setSelectedExecutionCluster] =
    useState<RenderedExecutionArrowCluster | null>(null);
  const selectedExecutionClusterIdRef = useRef<string | null>(null);
  selectedExecutionClusterIdRef.current = selectedExecutionCluster?.id ?? null;
  const executionArrowTapRef = useRef<{
    clientX: number;
    clientY: number;
    time: number;
    hit: RenderedExecutionArrowCluster | null;
  } | null>(null);
  const executionDetailCardRef = useRef<HTMLDivElement | null>(null);
  const paperPillElMapRef = useRef<Map<string, { el: HTMLDivElement; price: number }>>(new Map());
  const onTradeFromDrawingRef = useRef(onTradeFromDrawing);
  onTradeFromDrawingRef.current = onTradeFromDrawing;
  const onCreateAlertRef = useRef(onCreateAlert);
  onCreateAlertRef.current = onCreateAlert;
  const onDrawingUiStateChangeRef = useRef(onDrawingUiStateChange);
  onDrawingUiStateChangeRef.current = onDrawingUiStateChange;
  const onRegisterDrawingControllerRef = useRef(onRegisterDrawingController);
  onRegisterDrawingControllerRef.current = onRegisterDrawingController;
  const onRegisterSnapshotterRef = useRef(onRegisterSnapshotter);
  onRegisterSnapshotterRef.current = onRegisterSnapshotter;
  const onKlinesChangeRef = useRef(onKlinesChange);
  onKlinesChangeRef.current = onKlinesChange;
  const positionLongPressMenuRef = useRef(positionLongPressMenu);
  positionLongPressMenuRef.current = positionLongPressMenu;
  const pendingChartCloseEntityKeyRef = useRef(pendingChartCloseEntityKey);
  pendingChartCloseEntityKeyRef.current = pendingChartCloseEntityKey;
  const lastMobileCrosshairDismissMsRef = useRef(0);
  const lastExecutionArrowTapMsRef = useRef(0);
  const hudTitleTouchStartRef = useRef<{ x: number; y: number } | null>(null);
  const hudTitleTouchTapRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const lastHudTouchMaximizeMsRef = useRef(0);

  const lastDrawingUiSigRef = useRef<string>('');
  const lastBroadcastCrosshairRef = useRef<{ time: number | null; price: number | null } | null>(null);
  const autoLockRef = useRef<boolean>(loadVelaAutoLock());
  const autoLockSupportRef = useRef<VelaAutoLockControllerHandle | null>(null);
  const [trendlineOrthoLock, setTrendlineOrthoLock] = useState<boolean>(() =>
    loadVelaTrendlineOrthoLock()
  );
  const trendlineOrthoLockRef = useRef<boolean>(trendlineOrthoLock);
  trendlineOrthoLockRef.current = trendlineOrthoLock;
  const trendlineOrthoSupportRef = useRef<VelaTrendlineOrthoControllerHandle | null>(null);
  const suppressTemplatesBroadcastRef = useRef<boolean>(false);
  const lastTemplatesSigRef = useRef<string>('');

  // High-frequency DOM refs updated without triggering React re-renders
  const overlayRafRef = useRef<number | null>(null);
  const smcPulseMapRef = useRef<Map<string, SmcStructurePulseEntry>>(new Map());
  const smcPulseRafRef = useRef<number | null>(null);
  const orderFillFlashMapRef = useRef<Map<string, OrderFillFlashEntry>>(new Map());
  const markerFillFlashMapRef = useRef<Map<string, MarkerFillFlashEntry>>(new Map());
  const fillFlashRafRef = useRef<number | null>(null);
  const prevFillTrackerRef = useRef<{
    symbol: string;
    broker: 'paper' | 'bybit' | null;
    orders: PaperOrder[];
    positions: PaperPosition[];
    executionIds: Set<string>;
    seeded: boolean;
  }>({
    symbol: '',
    broker: null,
    orders: [],
    positions: [],
    executionIds: new Set(),
    seeded: false,
  });
  const prevSmcBreakStateRef = useRef<{
    scopeKey: string;
    ids: Set<string>;
    seeded: boolean;
  }>({ scopeKey: '', ids: new Set(), seeded: false });
  const lastLiveWsKlineAtRef = useRef<{
    symbol: string;
    interval: BybitInterval;
    atMs: number;
  } | null>(null);
  const htfBuffersRef = useRef<{
    symbol: string;
    klinesByTf: Record<'60' | '240' | 'D', BybitKline[]>;
    breakIdsByTf: Record<'60' | '240' | 'D', Set<string> | null>;
    lastCheckAt: Record<'60' | '240' | 'D', number>;
  }>({
    symbol: '',
    klinesByTf: { '60': [], '240': [], D: [] },
    breakIdsByTf: { '60': null, '240': null, D: null },
    lastCheckAt: { '60': 0, '240': 0, D: 0 },
  });
  const viewportTickRafRef = useRef<number | null>(null);
  const scheduleViewportTickRef = useRef<() => void>(() => {});
  const applyDefaultPaneWeightsRef = useRef<(forceAll?: boolean) => void>(() => {});
  const lastYBoundsRef = useRef<{ top: number; bottom: number } | null>(null);
  const lastViewportBoxRef = useRef<{ height: number; top: number } | null>(null);
  const countdownElRef = useRef<HTMLDivElement | null>(null);
  const countdownPriceTextRef = useRef<HTMLDivElement | null>(null);
  const countdownTimeTextRef = useRef<HTMLDivElement | null>(null);
  const liveClockTextRef = useRef<HTMLSpanElement | null>(null);
  const liveTickCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingLiveKlineRef = useRef<{
    symbol: string;
    interval: BybitInterval;
    bar: BybitKline;
  } | null>(null);
  const initialLoadPendingRef = useRef(false);
  const pendingInitialWsBarsRef = useRef<{
    symbol: string;
    interval: BybitInterval;
    items: BybitKline[];
  }>({ symbol: '', interval: '15', items: [] });
  const posTpAxisTagRef = useRef<HTMLDivElement | null>(null);
  const posEntryAxisTagRef = useRef<HTMLDivElement | null>(null);
  const posSlAxisTagRef = useRef<HTMLDivElement | null>(null);
  const bracketEntryAxisTagRef = useRef<HTMLDivElement | null>(null);
  const bracketTpAxisTagRef = useRef<HTMLDivElement | null>(null);
  const bracketSlAxisTagRef = useRef<HTMLDivElement | null>(null);
  const drawingAxisTagPoolRef = useRef<Array<HTMLDivElement | null>>([]);
  const handleReadoutElRef = useRef<HTMLDivElement | null>(null);
  const handleReadoutTagRef = useRef<HTMLSpanElement | null>(null);
  const handleReadoutPriceRef = useRef<HTMLSpanElement | null>(null);
  const handleReadoutDeltaRef = useRef<HTMLSpanElement | null>(null);
  const handleReadoutTimeRef = useRef<HTMLDivElement | null>(null);
  const priceScalePanelRef = useRef<HTMLDivElement | null>(null);
  const priceScaleHoverLabelRef = useRef<HTMLDivElement | null>(null);
  const lastAdaptiveAxisWidthRef = useRef<number | null>(null);
  const adaptiveAxisRafRef = useRef<number | null>(null);
  const measureTextCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const barCountdownTextRef = useRef<string | null>(null);
  const pointerScrollRafRef = useRef<number | null>(null);
  const lastPointerEventRef = useRef<{
    clientX: number;
    clientY: number;
    target: EventTarget | null;
  } | null>(null);
  const priceScaleScrollOffsetRef = useRef<number>(0);
  const futureTimeElRef = useRef<HTMLDivElement | null>(null);
  const desktopPlusBtnRef = useRef<HTMLButtonElement | null>(null);
  const mobilePlusBtnRef = useRef<HTMLButtonElement | null>(null);
  const pressedPlusTargetRef = useRef<{
    price: number;
    y: number;
    rightScaleWidth: number;
  } | null>(null);
  const isHoveringPlusBtnRef = useRef(false);
  const isNearPlusBtnRef = useRef(false);
  const plusMenuOpenRef = useRef(false);
  plusMenuOpenRef.current = plusMenu !== null;
  const isHoveringAlertPillRef = useRef(false);
  const crosshairHoverRef = useRef<{ price: number; y: number; rightScaleWidth: number } | null>(
    null
  );
  const tzMenuRef = useRef<HTMLDivElement | null>(null);
  const plusMenuRef = useRef<HTMLDivElement | null>(null);
  const positionMenuRef = useRef<HTMLDivElement | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchOriginRef = useRef<{ x: number; y: number } | null>(null);
  const mobileCrosshairDraggingRef = useRef(false);
  const awaitingLongPressReleaseRef = useRef(false);
  const ignorePositionMenuClickUntilRef = useRef(0);
  const cursorTapCandidateRef = useRef<{
    clientX: number;
    clientY: number;
    time: number;
  } | null>(null);

  const [lockedDeleteConfirm, setLockedDeleteConfirm] = useState<{
    ids: string[];
    count: number;
    onConfirm: () => void;
  } | null>(null);

  const klinesRef = useRef<BybitKline[]>([]);
  const nextEndMsRef = useRef<number | null>(null);
  const hasMoreRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const pendingLoadEarlierAfterDragRef = useRef(false);
  const userInteractedWithViewportRef = useRef(false);
  const lastIndicatorConfigSigRef = useRef<string>('');

  const isExternalCrosshairRef = useRef(false);
  const crosshairPaneKindRef = useRef<'price' | 'study' | null>(null);
  const priceAxisTicksHookRef = useRef<
    ((ctx: PriceAxisTickContext) => ReturnType<typeof formatVelaPriceAxisTicks>) | null
  >(null);
  const lastSyncedPrecisionRef = useRef<{ priceScale: number; tickSize: number } | null>(null);
  const symbolRef = useRef(symbol);
  const intervalRef = useRef(interval);
  const replayActiveRef = useRef(replayActive);
  const instrumentRef = useRef(instrument);
  const tickerRef = useRef(ticker);
  const snapshotAuthorRef = useRef(snapshotAuthorName);
  const sentinelIconImgRef = useRef<HTMLImageElement | null>(null);

  symbolRef.current = symbol;
  intervalRef.current = interval;
  replayActiveRef.current = replayActive;
  instrumentRef.current = instrument;
  tickerRef.current = ticker;
  snapshotAuthorRef.current = snapshotAuthorName;

  // Helper to snapshot & push Vela's current drawing UI state to App (deduplicated to avoid redundant parent re-renders)
  const emitDrawingUiState = useCallback((force = false) => {
    const chart = chartRef.current;
    if (!chart) return;
    try {
      const activeTool = chart.drawings.getTool();
      const activeMode = chart.drawings.getMode();
      activeVelaToolRef.current = activeTool;
      activeVelaModeRef.current = activeMode;
      const snapMode = chart.drawings.getSnapMode();
      const stayMode = chart.drawings.getStayMode();
      const autoLock = autoLockRef.current;
      const favorites = chart.drawings.favorites();
      const drawings = chart.drawings.all();
      const selectedIds = selectedVelaIdsRef.current;
      const canUndo = chart.drawings.canUndo();
      const canRedo = chart.drawings.canRedo();

      const sig = JSON.stringify([
        activeTool,
        activeMode,
        snapMode,
        stayMode,
        autoLock,
        favorites,
        selectedIds,
        canUndo,
        canRedo,
        drawings,
      ]);
      if (!force && sig === lastDrawingUiSigRef.current) return;
      lastDrawingUiSigRef.current = sig;

      const snapshot: VelaDrawingUiState = {
        activeTool,
        activeMode,
        snapMode,
        stayMode,
        autoLock,
        favorites,
        drawings,
        selectedIds,
        canUndo,
        canRedo,
      };
      if (isActiveRef.current) {
        onDrawingUiStateChangeRef.current?.(snapshot);
      }
    } catch {
      // Safe guard if chart is tearing down
    }
  }, []);

  const persistChartDrawings = useCallback(
    (options?: {
      silent?: boolean;
      source?: string;
      allowEmpty?: boolean;
      docOverride?: ReturnType<Vela['drawings']['toJSON']>;
    }) => {
      const chart = chartRef.current;
      if (!chart) return;
      const targetSymbol = normalizeDrawingSymbolKey(symbolRef.current);
      if (
        !canPersistDrawingsForSymbol({
          suppressPersist: suppressDrawingPersistRef.current,
          transitionInFlight: symbolTransitionInFlightRef.current,
          activeChartSymbol: activeChartSymbolRef.current,
          propSymbol: targetSymbol,
        })
      ) {
        return;
      }
      try {
        const rawDoc = options?.docOverride ?? chart.drawings.toJSON();
        const doc = toPureVelaDrawingsDoc(rawDoc);
        if (options?.allowEmpty === false && doc.drawings.length === 0) {
          return;
        }
        if (
          magicHiddenRef.current &&
          magicHiddenDrawingIdsRef.current.size > 0 &&
          Array.isArray(doc.drawings)
        ) {
          const hiddenIds = magicHiddenDrawingIdsRef.current;
          saveVelaDrawingsDoc(
            targetSymbol,
            {
              ...doc,
              drawings: doc.drawings.map((d) =>
                hiddenIds.has(d.id) ? { ...d, visible: true } : d
              ),
            },
            {
              silent: options?.silent,
              source: options?.source ?? `pane:${bridgeIdRef.current}`,
            }
          );
        } else {
          saveVelaDrawingsDoc(targetSymbol, doc, {
            silent: options?.silent,
            source: options?.source ?? `pane:${bridgeIdRef.current}`,
          });
        }
      } catch {
        // Ignore persistence errors
      }
    },
    []
  );

  const applySymbolDrawingsToChart = useCallback(
    (chart: Vela, rawTargetSymbol: string) => {
      const targetSymbol = normalizeDrawingSymbolKey(rawTargetSymbol);
      if (!targetSymbol) return;
      const prevSuppress = suppressDrawingPersistRef.current;
      suppressDrawingPersistRef.current = true;
      try {
        selectedVelaIdsRef.current = [];
        magicHiddenDrawingIdsRef.current.clear();
        const loaded = loadVelaDrawingsDoc(targetSymbol);
        const cleanTargetDoc = loaded
          ? toPureVelaDrawingsDoc(autoLockRef.current ? enforceAutoLockOnDoc(loaded) : loaded)
          : ({ version: 1, drawings: [] } as DrawingsDocument);
        const currentDoc = toPureVelaDrawingsDoc(chart.drawings.toJSON());
        if (JSON.stringify(currentDoc.drawings) !== JSON.stringify(cleanTargetDoc.drawings)) {
          chart.drawings.fromJSON(cleanTargetDoc);
        }
        if (loaded && cleanTargetDoc.drawings.length > 0 && autoLockRef.current) {
          const loadedPure = toPureVelaDrawingsDoc(loaded);
          if (JSON.stringify(loadedPure.drawings) !== JSON.stringify(cleanTargetDoc.drawings)) {
            saveVelaDrawingsDoc(targetSymbol, cleanTargetDoc, { silent: true });
          }
        }
        if (magicHiddenRef.current && cleanTargetDoc.drawings.length > 0) {
          const visIds = chart.drawings
            .all()
            .filter((d) => d.visible !== false)
            .map((d) => d.id);
          if (visIds.length > 0) {
            magicHiddenDrawingIdsRef.current = new Set(visIds);
            chart.drawings.updateMany(visIds.map((id) => ({ id, patch: { visible: false } })));
          }
        }
        activeChartSymbolRef.current = targetSymbol;
        restoredDrawingsSymbolRef.current = targetSymbol;
        if (pendingExternalDrawingsResyncRef.current === targetSymbol) {
          pendingExternalDrawingsResyncRef.current = '';
        }
      } catch {
        // Safe guard
      } finally {
        suppressDrawingPersistRef.current = prevSuppress;
      }
      setDrawingsVersion((v) => v + 1);
      emitDrawingUiState(true);
    },
    [emitDrawingUiState]
  );

  const applyAutoLockState = useCallback(
    (nextOn: boolean, opts?: { broadcast?: boolean; syncDrawings?: boolean }) => {
      autoLockRef.current = nextOn;
      saveVelaAutoLock(nextOn);
      autoLockSupportRef.current?.syncToolbar(nextOn);

      const chart = chartRef.current;
      if (chart && opts?.syncDrawings !== false) {
        try {
          const patches = computeAutoLockBulkPatches(chart.drawings.all(), nextOn);
          if (patches.length > 0) {
            chart.drawings.updateMany(patches);
            persistChartDrawings();
          }
          const native = getVelaNativeRenderer(chart) as {
            userDrawings?: {
              selectedIds?: Set<string>;
              popup?: { isOpen?: () => boolean; close?: () => void };
            };
          } | null;
          const ud = native?.userDrawings;
          if (ud?.popup?.isOpen?.()) {
            const selIds = Array.from(ud.selectedIds ?? []);
            ud.popup.close?.();
            if (selIds.length === 1) {
              chart.drawings.openSettings(selIds[0]);
            } else if (selIds.length >= 2) {
              chart.drawings.select(selIds);
            }
          }
          autoLockSupportRef.current?.syncPopup();
        } catch {
          // Safe guard
        }
      }

      emitDrawingUiState(true);
      if (opts?.broadcast !== false && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('sentinel:vela-autolock-updated', {
            detail: { paneId: bridgeIdRef.current, autoLock: nextOn },
          })
        );
      }
    },
    [emitDrawingUiState]
  );

  // Auto-hide timezone popover & (+) price action menu on outside click or Escape
  useEffect(() => {
    if (!tzPopoverOpen && !plusMenu) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (tzPopoverOpen && tzMenuRef.current && !tzMenuRef.current.contains(target)) {
        setTzPopoverOpen(false);
      }
      if (
        plusMenu &&
        plusMenuRef.current &&
        !plusMenuRef.current.contains(target) &&
        desktopPlusBtnRef.current !== target &&
        !desktopPlusBtnRef.current?.contains(target) &&
        mobilePlusBtnRef.current !== target &&
        !mobilePlusBtnRef.current?.contains(target)
      ) {
        setPlusMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTzPopoverOpen(false);
        setPlusMenu(null);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown, { passive: true });
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [tzPopoverOpen, plusMenu]);

  // Dismiss mobile Long/Short long-press menu on outside pointerdown, Escape, or symbol switch
  useEffect(() => {
    setPositionLongPressMenu((prev) => (prev === null ? prev : null));
  }, [symbol]);

  useEffect(() => {
    setMobileTemplatesOpen(false);
    setMobileTemplatesSaving(false);
    setMobileTemplateNameInput('');
    setMobileTemplateSearch('');
    if (!positionLongPressMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (target instanceof Node && positionMenuRef.current?.contains(target)) return;
      setPositionLongPressMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPositionLongPressMenu(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [positionLongPressMenu]);

  // Dismiss execution arrow detail card & order/position bracket edits on Escape or symbol switch
  useEffect(() => {
    setSelectedExecutionCluster((prev) => (prev === null ? prev : null));
    setBracketDraft(null);
    setActiveBracketEntityKey(null);
    setHoveredBracketEntityKey(null);
    setPendingChartCloseEntityKey(null);
    setDraggingBracket(null);
  }, [symbol]);

  useEffect(() => {
    if (
      pendingChartCloseEntityKey &&
      activeBracketEntityKey !== pendingChartCloseEntityKey
    ) {
      setPendingChartCloseEntityKey(null);
    }
  }, [activeBracketEntityKey, pendingChartCloseEntityKey]);

  useEffect(() => {
    if (
      !selectedExecutionCluster &&
      !bracketDraft &&
      !activeBracketEntityKey &&
      !pendingChartCloseEntityKey
    ) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedExecutionCluster(null);
        setBracketDraft(null);
        setActiveBracketEntityKey(null);
        setPendingChartCloseEntityKey(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [
    selectedExecutionCluster,
    bracketDraft,
    activeBracketEntityKey,
    pendingChartCloseEntityKey,
  ]);

  // 1-second live bar countdown & timezone clock updated directly via DOM refs (zero 1Hz React re-renders)
  useEffect(() => {
    const updateClockDom = () => {
      const now = Date.now();
      const latest = klinesRef.current[klinesRef.current.length - 1] ?? null;
      const cd = !replayActiveRef.current
        ? formatBarCountdown(latest?.time, intervalRef.current, now)
        : null;
      barCountdownTextRef.current = cd;
      if (countdownTimeTextRef.current) {
        countdownTimeTextRef.current.textContent = cd ?? '';
      }
      if (countdownElRef.current) {
        if (cd) {
          countdownElRef.current.setAttribute('aria-label', `Bar closes in ${cd}`);
        } else {
          countdownElRef.current.removeAttribute('aria-label');
        }
      }
      if (liveClockTextRef.current) {
        const s = chartSettingsRef.current;
        liveClockTextRef.current.textContent = formatLiveClockInTimezone(
          now,
          s.symbol.timezone,
          s.scales.timeHoursFormat
        );
      }
    };
    updateClockDom();
    const id = setInterval(updateClockDom, 1000);
    return () => clearInterval(id);
  }, [
    replayActive,
    interval,
    symbol,
    chartSettings.symbol.timezone,
    chartSettings.scales.timeHoursFormat,
  ]);

  const renderedMarketKey = `${symbol}:${interval}`;
  if (lastRenderedMarketKeyRef.current !== renderedMarketKey) {
    lastRenderedMarketKeyRef.current = renderedMarketKey;
    marketSwitchingRef.current = true;
  }

  // In Replay mode, slice historical Bybit candles to the current stepped bar index
  const displayedKlines = useMemo(() => {
    if (replayActive && typeof replayVisibleCount === 'number' && klines.length > 0) {
      const clamped = Math.max(15, Math.min(klines.length, replayVisibleCount));
      return klines.slice(0, clamped);
    }
    return klines;
  }, [klines, replayActive, replayVisibleCount]);

  klinesRef.current = displayedKlines;

  const activeInstrument = instrument;
  const { priceScale, tickSize } = resolveInstrumentPricePrecision({
    activeInstrument,
    symbol,
    precisionSetting: chartSettings.symbol.precision,
  });

  const activeTradePreview = useMemo(() => {
    void drawingsVersion;
    const drawings = chartRef.current?.drawings.all() ?? [];
    return resolveVisibleTradePreview(
      tradePreview,
      symbol,
      chartSettings.trading.showOrderPreviewLines,
      drawings
    );
  }, [tradePreview, chartSettings.trading.showOrderPreviewLines, symbol, drawingsVersion]);

  const smcEngineOptions = useMemo(
    () => ({
      swingLen: indicators.smc.swingLength ?? 50,
      internalLen: indicators.smc.internalLength ?? 5,
      fvgAuto: indicators.smc.fvgAutoThreshold !== false,
      fvgExtend: 10,
      obCount: indicators.smc.internalObCount ?? 5,
      obFilter: indicators.smc.obFilter ?? 'atr',
      obTapMode: indicators.smc.obTapMode ?? 'hold',
    }),
    [
      indicators.smc.swingLength,
      indicators.smc.internalLength,
      indicators.smc.fvgAutoThreshold,
      indicators.smc.internalObCount,
      indicators.smc.obFilter,
      indicators.smc.obTapMode,
    ]
  );

  // Strictly confirmed/closed candles for non-repainting SMC market structure evaluation.
  // Keeps a stable array reference across intrabar ticks so the SMC Web Worker never thrashes.
  const closedSmcKlines = useMemo(() => {
    const closed = filterClosedSmcKlines(displayedKlines, interval);
    const first = closed.length > 0 ? closed[0] : null;
    const last = closed.length > 0 ? closed[closed.length - 1] : null;
    const key = `${renderedMarketKey}:${closed.length}:${first?.time ?? 0}:${last?.time ?? 0}:${last?.open ?? 0}:${last?.high ?? 0}:${last?.low ?? 0}:${last?.close ?? 0}`;
    if (lastClosedSmcCacheRef.current.key === key) {
      return lastClosedSmcCacheRef.current.items;
    }
    lastClosedSmcCacheRef.current = { key, items: closed };
    return closed;
  }, [displayedKlines, interval, renderedMarketKey]);
  closedSmcKlinesRef.current = closedSmcKlines;

  // Offload heavy SMC indicator calculations (OB/FVG/Structure/RSI Divergence) to a dedicated Web Worker
  const smcResult = useSmcWorker(
    indicators.smc.enabled,
    closedSmcKlines,
    periodLevels,
    smcEngineOptions,
    renderedMarketKey
  );

  const rsiCfg: RsiConfig = useMemo(
    () => normalizeRsiConfig(indicators.rsiConfig),
    [indicators.rsiConfig]
  );

  const indicatorStyles = useMemo(
    () => normalizeIndicatorStyles(indicators.styles),
    [indicators.styles]
  );
  const indicatorStylesRef = useRef(indicatorStyles);
  indicatorStylesRef.current = indicatorStyles;

  const updateRsiConfig = useCallback(
    (patch: Partial<RsiConfig>) => {
      if (!onChangeIndicators) return;
      onChangeIndicators({
        ...indicators,
        rsiConfig: {
          ...normalizeRsiConfig(indicators.rsiConfig),
          ...patch,
          configVersion: 2,
        },
      });
    },
    [indicators, onChangeIndicators]
  );

  // Precompute indicator series & O(1) timestamp lookup maps for persistent candle hover tooltip & series updates
  const indicatorSeriesData = useMemo(() => {
    const ema20 = indicators.ema20 ? computeEMA(displayedKlines, 20) : [];
    const ema50 = indicators.ema50 ? computeEMA(displayedKlines, 50) : [];
    const ema200 = indicators.ema200 ? computeEMA(displayedKlines, 200) : [];
    const sma50 = indicators.sma50 ? computeSMA(displayedKlines, 50) : [];
    const vwap = indicators.vwap ? computeVWAP(displayedKlines) : [];
    const bb = indicators.bb ? computeBollingerBands(displayedKlines, 20, 2) : [];
    const rsi1 = indicators.rsi
      ? computeRSI(displayedKlines, rsiCfg.rsi1Length, rsiCfg.source)
      : [];
    const rsi2 = indicators.rsi
      ? computeRSI(displayedKlines, rsiCfg.rsi2Length, rsiCfg.source)
      : [];
    const rsi1Divergences =
      indicators.rsi && rsiCfg.showDivergence !== false
        ? computeRsiDivergences(
            displayedKlines,
            rsi1,
            rsiCfg.divLookback ?? 5,
            rsiCfg.divSensitivity ?? 0
          )
        : [];
    const rsi1CrossSignals =
      indicators.rsi && rsiCfg.showCrossSignals !== false
        ? computeRsi1CrossSignals(rsi1, rsiCfg.upperLevel, rsiCfg.lowerLevel)
        : [];
    const macd = indicators.macd ? computeMACD(displayedKlines, 12, 26, 9) : [];
    const atr = indicators.atr ? computeATR(displayedKlines, 14) : [];

    const toMap = <T extends { time: number }>(arr: T[]): Map<number, T> => {
      if (arr.length === 0) return EMPTY_POINT_MAP as Map<number, T>;
      const m = new Map<number, T>();
      for (const item of arr) m.set(item.time, item);
      return m;
    };

    return {
      ema20,
      ema50,
      ema200,
      sma50,
      vwap,
      bb,
      rsi1,
      rsi2,
      rsi1Divergences,
      rsi1CrossSignals,
      macd,
      atr,
      maps: {
        ema20: toMap(ema20),
        ema50: toMap(ema50),
        ema200: toMap(ema200),
        sma50: toMap(sma50),
        vwap: toMap(vwap),
        bb: toMap(bb),
        rsi1: toMap(rsi1),
        rsi2: toMap(rsi2),
        macd: toMap(macd),
        atr: toMap(atr),
      },
    };
  }, [
    displayedKlines,
    indicators.ema20,
    indicators.ema50,
    indicators.ema200,
    indicators.sma50,
    indicators.vwap,
    indicators.bb,
    indicators.rsi,
    rsiCfg.rsi1Length,
    rsiCfg.rsi2Length,
    rsiCfg.source,
    rsiCfg.showDivergence,
    rsiCfg.divLookback,
    rsiCfg.divSensitivity,
    rsiCfg.showCrossSignals,
    rsiCfg.upperLevel,
    rsiCfg.lowerLevel,
    indicators.macd,
    indicators.atr,
  ]);

  // Preload Sentinel icon & display fonts for synchronous high-res Canvas snapshot composition
  useEffect(() => {
    if (typeof Image !== 'undefined' && !sentinelIconImgRef.current) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = '/icons/icon-192x192.png';
      sentinelIconImgRef.current = img;
    }
    if (typeof document !== 'undefined' && 'fonts' in document) {
      void document.fonts.load('400 12px "Roboto Variable"').catch(() => {});
      void document.fonts.load('600 12px "Roboto Variable"').catch(() => {});
      void document.fonts.load('700 12px "Roboto Variable"').catch(() => {});
    }
  }, []);

  // Register composite PNG snapshotter for active pane (Vela composites candles, indicators, Sentinel layers, AND Vela user drawings)
  useEffect(() => {
    if (!isActive) return;
    const capture = (): string | null => {
      const chart = chartRef.current;
      if (!chart) return null;
      try {
        let rawChartCanvas: HTMLCanvasElement | null = null;
        const baseCanvas = chart.renderer.screenshotCanvas();
        if (baseCanvas && baseCanvas.width > 0 && baseCanvas.height > 0) {
          const chartOut = document.createElement('canvas');
          chartOut.width = baseCanvas.width;
          chartOut.height = baseCanvas.height;
          const ctx = chartOut.getContext('2d');
          if (ctx) {
            const cfg = chartSettingsRef.current.canvas;
            if (cfg.bgType === 'gradient') {
              const grad = ctx.createLinearGradient(0, 0, 0, chartOut.height);
              grad.addColorStop(0, cfg.bgColor);
              grad.addColorStop(1, cfg.bgColorBottom);
              ctx.fillStyle = grad;
            } else {
              ctx.fillStyle = cfg.bgColor || '#000000';
            }
            ctx.fillRect(0, 0, chartOut.width, chartOut.height);
            ctx.drawImage(baseCanvas, 0, 0);
            rawChartCanvas = chartOut;
          }
        }

        const container = containerRef.current;
        if (!rawChartCanvas && container) {
          const rect = container.getBoundingClientRect();
          const dpr = window.devicePixelRatio || 1;
          const width = Math.max(1, Math.round(rect.width * dpr));
          const height = Math.max(1, Math.round(rect.height * dpr));
          const canvases = Array.from(container.querySelectorAll('canvas')).filter(
            (c) => c.width > 0 && c.height > 0
          );
          if (canvases.length > 0) {
            const fallbackOut = document.createElement('canvas');
            fallbackOut.width = width;
            fallbackOut.height = height;
            const ctx = fallbackOut.getContext('2d');
            if (ctx) {
              ctx.fillStyle = chartSettingsRef.current.canvas.bgColor || '#000000';
              ctx.fillRect(0, 0, fallbackOut.width, fallbackOut.height);
              for (const c of canvases) {
                const cr = c.getBoundingClientRect();
                const dx = Math.round((cr.left - rect.left) * dpr);
                const dy = Math.round((cr.top - rect.top) * dpr);
                const dw = Math.max(1, Math.round(cr.width * dpr));
                const dh = Math.max(1, Math.round(cr.height * dpr));
                ctx.drawImage(c, dx, dy, dw, dh);
              }
              rawChartCanvas = fallbackOut;
            }
          }
        }

        if (!rawChartCanvas) return null;

        const containerWidth = container?.getBoundingClientRect().width ?? 0;
        const actualDpr =
          containerWidth > 0
            ? rawChartCanvas.width / containerWidth
            : window.devicePixelRatio || 1;

        const framedCanvas = composeSentinelSnapshotCanvas(rawChartCanvas, {
          symbol: symbolRef.current,
          interval: intervalRef.current,
          instrument: instrumentRef.current,
          ticker: tickerRef.current,
          chartSettings: chartSettingsRef.current,
          authorName: snapshotAuthorRef.current,
          nowMs: Date.now(),
          dpr: actualDpr,
          brandIcon: sentinelIconImgRef.current,
        });

        return (framedCanvas ?? rawChartCanvas).toDataURL('image/png');
      } catch {
        return null;
      }
    };

    onRegisterSnapshotterRef.current?.(capture);
    return () => {
      onRegisterSnapshotterRef.current?.(null);
    };
  }, [isActive]);

  // Register imperative Vela drawing controller handle with App when this pane is active
  useEffect(() => {
    if (!isActive) return;
    const handle: VelaDrawingControllerHandle = {
      setTool: (type) => {
        if (type !== null) {
          updateMobileCrosshair(null);
        }
        chartRef.current?.drawings.setTool(type);
        emitDrawingUiState();
      },
      setMode: (mode) => {
        chartRef.current?.drawings.setMode(mode);
        emitDrawingUiState();
      },
      setSnapMode: (mode) => {
        chartRef.current?.drawings.setSnapMode(mode);
        saveVelaSnapMode(mode);
        emitDrawingUiState();
      },
      setStayMode: (on) => {
        chartRef.current?.drawings.setStayMode(on);
        saveVelaStayMode(on);
        emitDrawingUiState();
      },
      setAutoLock: (on) => {
        applyAutoLockState(on);
      },
      setFavorite: (type, on) => {
        const chart = chartRef.current;
        if (!chart) return;
        chart.drawings.setFavorite(type, on);
        saveVelaFavorites(chart.drawings.favorites());
        emitDrawingUiState();
      },
      setFavorites: (types) => {
        const chart = chartRef.current;
        if (!chart) return;
        chart.drawings.setFavorites(types);
        saveVelaFavorites(chart.drawings.favorites());
        emitDrawingUiState();
      },
      select: (ids) => {
        chartRef.current?.drawings.select(ids);
        emitDrawingUiState();
      },
      openSettings: (id) => {
        chartRef.current?.drawings.openSettings(id);
      },
      lock: (id, locked) => {
        chartRef.current?.drawings.lock(id, locked);
        autoLockSupportRef.current?.syncPopup();
        emitDrawingUiState();
      },
      show: (id, visible) => {
        chartRef.current?.drawings.show(id, visible);
        emitDrawingUiState();
      },
      clone: (id) => {
        chartRef.current?.drawings.clone(id);
        emitDrawingUiState();
      },
      bringToFront: (id) => {
        chartRef.current?.drawings.bringToFront(id);
        emitDrawingUiState();
      },
      sendToBack: (id) => {
        chartRef.current?.drawings.sendToBack(id);
        emitDrawingUiState();
      },
      remove: (id) => {
        const chart = chartRef.current;
        if (!chart) return;
        const target = chart.drawings.all().find((d) => d.id === id);
        if (!target) return;
        const executeDelete = () => {
          try {
            if (target.locked) chart.drawings.lock(id, false);
            chart.drawings.remove(id);
            persistChartDrawings();
            emitDrawingUiState();
          } catch {
            // Safe guard
          }
        };
        if (target.locked) {
          setLockedDeleteConfirm({
            ids: [id],
            count: 1,
            onConfirm: executeDelete,
          });
          return;
        }
        executeDelete();
      },
      undo: () => {
        chartRef.current?.drawings.undo();
        emitDrawingUiState();
      },
      redo: () => {
        chartRef.current?.drawings.redo();
        emitDrawingUiState();
      },
      clear: () => {
        const chart = chartRef.current;
        if (!chart) return;
        const unlockedIds = chart.drawings
          .all()
          .filter((d) => !d.locked)
          .map((d) => d.id);
        if (unlockedIds.length === 0) return;
        chart.drawings.removeMany(unlockedIds);
        persistChartDrawings();
        emitDrawingUiState();
      },
      all: () => chartRef.current?.drawings.all() ?? [],
      toJSON: () => chartRef.current?.drawings.toJSON() ?? { version: 1, drawings: [] },
      fromJSON: (doc, options) => {
        const chart = chartRef.current;
        if (!chart) return;
        const targetSymbol = normalizeDrawingSymbolKey(symbolRef.current);
        if (symbolTransitionInFlightRef.current || activeChartSymbolRef.current !== targetSymbol) {
          return;
        }
        const silent = Boolean(options?.silent);
        const prevSuppress = suppressDrawingPersistRef.current;
        suppressDrawingPersistRef.current = true;
        try {
          if (doc) {
            const docToLoad = toPureVelaDrawingsDoc(
              autoLockRef.current ? enforceAutoLockOnDoc(doc) : doc
            );
            const currentJson = toPureVelaDrawingsDoc(chart.drawings.toJSON());
            if (JSON.stringify(currentJson.drawings) !== JSON.stringify(docToLoad.drawings)) {
              chart.drawings.fromJSON(docToLoad);
            }
            saveVelaDrawingsDoc(targetSymbol, toPureVelaDrawingsDoc(chart.drawings.toJSON()), {
              silent,
              source: `pane:${bridgeIdRef.current}`,
            });
          } else {
            if (chart.drawings.all().length > 0) {
              chart.drawings.fromJSON({ version: 1, drawings: [] });
            }
            saveVelaDrawingsDoc(targetSymbol, { version: 1, drawings: [] }, {
              silent,
              source: `pane:${bridgeIdRef.current}`,
            });
          }
        } finally {
          suppressDrawingPersistRef.current = prevSuppress;
        }
        emitDrawingUiState();
      },
    };

    onRegisterDrawingControllerRef.current?.(handle);
    emitDrawingUiState(false);
    return () => {
      onRegisterDrawingControllerRef.current?.(null);
    };
  }, [isActive, emitDrawingUiState, applyAutoLockState]);

  const lastNotifiedKlinesRef = useRef<{
    symbol: string;
    interval: BybitInterval;
    items: BybitKline[];
  } | null>(null);
  // Notify parent when active pane full klines update (for Replay, Custom Scripts & AI Chart Bot)
  useEffect(() => {
    if (!isActive) {
      lastNotifiedKlinesRef.current = null;
      return;
    }
    const prev = lastNotifiedKlinesRef.current;
    if (
      prev &&
      prev.symbol === symbol &&
      prev.interval === interval &&
      prev.items === klines
    ) {
      return;
    }
    lastNotifiedKlinesRef.current = { symbol, interval, items: klines };
    onKlinesChangeRef.current?.(klines, symbol, interval);
  }, [isActive, symbol, interval, klines]);

  // Mutable live refs read synchronously by Vela's native layer renderers (zero stale closures, zero React re-renders)
  const indicatorsRef = useRef(indicators);
  indicatorsRef.current = indicators;
  const rsiCfgRef = useRef(rsiCfg);
  rsiCfgRef.current = rsiCfg;
  const indicatorSeriesDataRef = useRef(indicatorSeriesData);
  indicatorSeriesDataRef.current = indicatorSeriesData;
  const customScriptsRef = useRef(customScripts);
  customScriptsRef.current = customScripts;
  const smcResultRef = useRef(smcResult);
  smcResultRef.current = smcResult;
  const periodLevelsRef = useRef(periodLevels);
  periodLevelsRef.current = periodLevels;
  const showSessionBoxesRef = useRef(showSessionBoxes);
  showSessionBoxesRef.current = showSessionBoxes;
  const chartTypeRef = useRef(chartType);
  chartTypeRef.current = chartType;
  const priceScaleRef = useRef(priceScale);
  priceScaleRef.current = priceScale;
  const tickSizeRef = useRef(tickSize);
  tickSizeRef.current = tickSize;
  const tickerLastPriceRef = useRef(ticker?.lastPrice ?? null);
  tickerLastPriceRef.current = ticker?.lastPrice ?? null;

  const measureScaleTextPx = useCallback((text: string, bold: boolean, fontSize: number) => {
    if (typeof document === 'undefined') return text.length * fontSize * 0.6;
    if (!measureTextCtxRef.current) {
      const canvas = document.createElement('canvas');
      measureTextCtxRef.current = canvas.getContext('2d');
    }
    const ctx = measureTextCtxRef.current;
    if (!ctx) return text.length * fontSize * 0.6;
    ctx.font = `${bold ? '600 ' : ''}${fontSize}px 'Roboto Variable', sans-serif`;
    return ctx.measureText(text).width;
  }, []);

  const syncAdaptivePriceAxisWidth = useCallback(
    (boundsOverride?: { top: number; bottom: number } | null) => {
      const chart = chartRef.current;
      if (!chart) return;
      // Never resize the right price axis or call native.syncSize() while the user is actively dragging
      if (lastAdaptiveAxisWidthRef.current !== null && isVelaChartDragging(chart)) {
        return;
      }
      const samples: number[] = [];
      const arr = klinesRef.current;
      const last = arr[arr.length - 1];
      if (last && Number.isFinite(last.close)) samples.push(last.close);
      if (tickerLastPriceRef.current !== null && Number.isFinite(tickerLastPriceRef.current)) {
        samples.push(tickerLastPriceRef.current);
      }
      const bounds = boundsOverride ?? lastYBoundsRef.current;
      if (bounds) {
        if (Number.isFinite(bounds.top)) samples.push(bounds.top);
        if (Number.isFinite(bounds.bottom)) samples.push(bounds.bottom);
      } else if (arr.length > 0) {
        let minP = Infinity;
        let maxP = -Infinity;
        const start = Math.max(0, arr.length - 60);
        for (let i = start; i < arr.length; i += 1) {
          if (arr[i].low < minP) minP = arr[i].low;
          if (arr[i].high > maxP) maxP = arr[i].high;
        }
        if (Number.isFinite(minP)) samples.push(minP);
        if (Number.isFinite(maxP)) samples.push(maxP);
      }

      const cfg = chartSettingsRef.current;
      const useCd = cfg.scales.showCountdown && !replayActiveRef.current;
      const targetMasterW = computeAdaptivePriceAxisWidth({
        samplePrices: samples,
        priceScale: priceScaleRef.current,
        countdownText: useCd ? barCountdownTextRef.current : null,
        fontSize: cfg.canvas.scaleFontSize,
        measureTextPx: measureScaleTextPx,
        previousWidthPx: lastAdaptiveAxisWidthRef.current,
      });

      if (lastAdaptiveAxisWidthRef.current === targetMasterW) return;
      lastAdaptiveAxisWidthRef.current = targetMasterW;
      applyAdaptivePriceAxisWidth(chart, targetMasterW);
      setPriceAxisWidthPx((prev) => (prev === targetMasterW ? prev : targetMasterW));
    },
    [measureScaleTextPx]
  );

  const scheduleAdaptiveAxisWidthSync = useCallback(
    (boundsOverride?: { top: number; bottom: number } | null) => {
      if (adaptiveAxisRafRef.current !== null) return;
      adaptiveAxisRafRef.current = requestAnimationFrame(() => {
        adaptiveAxisRafRef.current = null;
        syncAdaptivePriceAxisWidth(boundsOverride ?? lastYBoundsRef.current);
      });
    },
    [syncAdaptivePriceAxisWidth]
  );

  // Synchronous overlay painter invoked inside Vela's 'sentinel.overlay' renderer layer
  // User drawings are rendered natively by @luxalgo/vela's L1.5 layer; Sentinel renders SMC 3.1, Volume Profile, Heatmap, Sessions & Mobile Crosshair.
  const renderOverlayFrame = useCallback(
    (ctx: CanvasRenderingContext2D, vp: VelaViewportSnapshot) => {
      const w = vp.width;
      const h = vp.height;

      const rawVis = vp.coords.visibleTimeRange();
      const visibleTimeRange =
        rawVis && Number.isFinite(rawVis.from) && Number.isFinite(rawVis.to)
          ? { fromTime: rawVis.from / 1000, toTime: rawVis.to / 1000 }
          : null;

      const mapTimeToX = (sec: number): number | null =>
        mapEpochSecToX(vp.coords, sec, klinesRef.current);

      const priceToY = (price: number): number | null => {
        const py = vp.coords.priceToY(price, vp.scale, vp.bounds) - vp.bounds.top;
        return Number.isFinite(py) ? py : null;
      };

      const liveTickerPx =
        tickerLastPriceRef.current ??
        klinesRef.current[klinesRef.current.length - 1]?.close ??
        null;
      const cfg = chartSettingsRef.current;
      const curInd = indicatorsRef.current;
      const hideAll = magicHiddenRef.current;
      const chartReadyForOverlays =
        !hideAll &&
        vp.barCount >= 2 &&
        klinesRef.current.length >= 2 &&
        !initialLoadPendingRef.current &&
        !marketSwitchingRef.current;

      if (!chartReadyForOverlays) {
        renderedExecutionArrowsRef.current = [];
        return;
      }

      const pulseNowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const hiddenKeys = hiddenIndicatorKeysRef.current;
      const showSmcEffective = !hideAll && curInd.smc.enabled && !hiddenKeys.has('smc');
      const activeSmcPulse =
        showSmcEffective && smcPulseMapRef.current.size > 0
          ? { pulsesByBreakId: smcPulseMapRef.current, nowMs: pulseNowMs }
          : null;

      renderChartOverlay(
        ctx,
        {
          width: w,
          height: h,
          priceScale: priceScaleRef.current,
          tickSize: tickSizeRef.current,
          livePrice: liveTickerPx,
          timeToX: mapTimeToX,
          priceToY,
        },
        showSmcEffective ? smcResultRef.current : null,
        showSmcEffective ? curInd.smc : { ...curInd.smc, enabled: false },
        [],
        null,
        null,
        undefined,
        null,
        { enabled: !hideAll && showSessionBoxesRef.current, klines: klinesRef.current },
        {
          enabled:
            !hideAll &&
            cfg.events.showSessionBreaks &&
            intervalRef.current !== 'D' &&
            intervalRef.current !== 'W' &&
            intervalRef.current !== 'M',
          color: cfg.events.sessionBreaksColor || '#38bdf8',
          klines: klinesRef.current,
        },
        cfg.trading.extendedPriceLines ? activeTradePreviewRef.current : null,
        {
          enabled: chartTypeRef.current === 'volume_candles',
          klines: klinesRef.current,
          showBody: cfg.symbol.showBody,
          bodyUpColor: cfg.symbol.bodyUpColor,
          bodyDownColor: cfg.symbol.bodyDownColor,
          showBorders: cfg.symbol.showBorders,
          borderUpColor: cfg.symbol.borderUpColor,
          borderDownColor: cfg.symbol.borderDownColor,
          showWick: cfg.symbol.showWick,
          wickUpColor: cfg.symbol.wickUpColor,
          wickDownColor: cfg.symbol.wickDownColor,
          colorBarsOnPrevClose: cfg.symbol.colorBarsOnPrevClose,
        },
        null,
        undefined,
        {
          enabled: !hideAll && Boolean(curInd.volumeProfile) && !hiddenKeys.has('volumeProfile'),
          klines: klinesRef.current,
          visibleRange: visibleTimeRange,
        },
        activeSmcPulse,
        {
          enabled: chartTypeRef.current === 'footprint',
          symbol: symbolRef.current,
          intervalSec: Math.max(60, intervalToSeconds(intervalRef.current)),
          klines: klinesRef.current,
          mode: footprintModeRef.current,
          showValueArea: footprintShowVaRef.current,
          bodyUpColor: cfg.symbol.bodyUpColor,
          bodyDownColor: cfg.symbol.bodyDownColor,
        },
        {
          enabled: !hideAll && Boolean(curInd.tickLevel) && !hiddenKeys.has('tickLevel'),
          symbol: symbolRef.current,
          intervalSec: Math.max(60, intervalToSeconds(intervalRef.current)),
          klines: klinesRef.current,
          hoveredTimeSec: hoveredCandleTimeRef.current,
        },
        (() => {
          const showHtf =
            !hideAll &&
            curInd.smc.showHtfCandle !== false &&
            !hiddenKeys.has('htf');
          if (!showHtf) return { enabled: false, state: null, klines: EMPTY_KLINES };
          const htfStore = htfCandleBarsRef.current;
          const spec = resolveAutoHtfInterval(intervalRef.current, curInd.smc.htfManualTf);
          const bars =
            htfStore.symbol === symbolRef.current && htfStore.tf === spec.tf
              ? htfStore.bars
              : EMPTY_KLINES;
          const klines = klinesRef.current;
          const lastBar = klines.length > 0 ? klines[klines.length - 1] : null;
          const lastHtfBar = bars.length > 0 ? bars[bars.length - 1] : null;
          const nowMs = Date.now();
          const nowSec = Math.floor(nowMs / 1000);
          const cacheKey = [
            symbolRef.current,
            spec.tf,
            bars.length,
            lastHtfBar ? `${lastHtfBar.time}:${lastHtfBar.high}:${lastHtfBar.low}:${lastHtfBar.close}` : '',
            klines.length,
            lastBar ? `${lastBar.time}:${lastBar.high}:${lastBar.low}:${lastBar.close}` : '',
            liveTickerPx ?? '',
            nowSec,
          ].join('|');
          let state: LiveHtfCandleState | null;
          if (htfCandleStateCacheRef.current.key === cacheKey) {
            state = htfCandleStateCacheRef.current.state;
          } else {
            state = computeLiveHtfCandleState(bars, klines, spec, liveTickerPx, nowMs);
            htfCandleStateCacheRef.current = { key: cacheKey, state };
          }
          return {
            enabled: true,
            state,
            klines,
            offsetBars: curInd.smc.htfOffsetBars,
            widthBars: curInd.smc.htfWidthBars,
          };
        })(),
        (() => {
          const plCfg = normalizePeriodLevelsConfig(curInd.periodLevels, curInd.smc);
          const showPl = !hideAll && plCfg.enabled && !hiddenKeys.has('periodLevels');
          return {
            enabled: showPl,
            levels: periodLevelsRef.current,
            klines: klinesRef.current,
            showDaily: plCfg.showDaily,
            dailyColor: plCfg.dailyColor,
            dailyStyle: plCfg.dailyStyle,
            showWeekly: plCfg.showWeekly,
            weeklyColor: plCfg.weeklyColor,
            weeklyStyle: plCfg.weeklyStyle,
            showMonthly: plCfg.showMonthly,
            monthlyColor: plCfg.monthlyColor,
            monthlyStyle: plCfg.monthlyStyle,
          };
        })()
      );

      // Active order/position TP/SL staging shaded zone & vertical bracket spine (only while editing/dragging)
      const activeDraft = hideAll ? null : bracketDraftRef.current;
      if (
        activeDraft &&
        (activeDraft.takeProfit !== null ||
          activeDraft.stopLoss !== null ||
          hasBracketDraftChanges(activeDraft))
      ) {
        const anchorCandle = klinesRef.current[klinesRef.current.length - 1] ?? null;
        renderActiveBracketZones(
          ctx,
          {
            width: w,
            height: h,
            timeToX: mapTimeToX,
            priceToY,
          },
          {
            side: activeDraft.side,
            entryPrice: activeDraft.entryPrice,
            takeProfit: activeDraft.takeProfit,
            stopLoss: activeDraft.stopLoss,
            anchorTimeSec: anchorCandle ? anchorCandle.time : null,
            align: cfg.trading.orderPositionAlignment ?? 'left',
          }
        );
      }

      // Subtle spring-physics fill flash beams on recently filled open orders & TP/SL levels
      const hasOrderFlashes = !hideAll && orderFillFlashMapRef.current.size > 0;
      const hasMarkerFlashes = !hideAll && markerFillFlashMapRef.current.size > 0;
      const flashNowMs =
        hasOrderFlashes || hasMarkerFlashes
          ? typeof performance !== 'undefined'
            ? performance.now()
            : Date.now()
          : 0;
      const reducedMotion =
        (hasOrderFlashes || hasMarkerFlashes) &&
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (hasOrderFlashes) {
        renderOrderFillFlashes(
          ctx,
          {
            width: w,
            height: h,
            timeToX: mapTimeToX,
            priceToY,
          },
          orderFillFlashMapRef.current,
          flashNowMs,
          (p) => formatPrice(p, priceScaleRef.current),
          reducedMotion
        );
      }

      // Backtest Entry/Exit/SL/TP trade markers (60fps canvas overlay, zero React re-renders)
      const btOverlay = backtestOverlayRef.current;
      if (
        !hideAll &&
        btOverlay &&
        btOverlay.visible &&
        btOverlay.symbol === symbolRef.current &&
        btOverlay.interval === intervalRef.current &&
        btOverlay.trades.length > 0
      ) {
        const btGeometries = computeBacktestTradeGeometries(
          btOverlay.trades,
          klinesRef.current,
          {
            width: w,
            height: h,
            timeToX: mapTimeToX,
            priceToY,
          },
          Math.max(60, intervalToSeconds(intervalRef.current)),
          btOverlay.selectedTradeId
        );
        if (btGeometries.length > 0) {
          renderBacktestTradeMarkers(ctx, btGeometries, w, h);
        }
      }

      // Executed Paper / Bybit Buy & Sell arrows (strictly separated by active broker mode)
      const arrowClusters = hideAll
        ? []
        : clusterExecutionArrows(
            executionMarkersRef.current,
            symbolRef.current,
            klinesRef.current,
            {
              width: w,
              height: h,
              timeToX: mapTimeToX,
              priceToY,
            },
            Math.max(60, intervalToSeconds(intervalRef.current))
          );
      renderedExecutionArrowsRef.current = arrowClusters;
      if (arrowClusters.length > 0) {
        renderExecutionArrows(
          ctx,
          arrowClusters,
          selectedExecutionClusterIdRef.current,
          undefined,
          hasMarkerFlashes
            ? {
                flashesByMarkerId: markerFillFlashMapRef.current,
                nowMs: flashNowMs,
                reducedMotion,
              }
            : null
        );
      }

      // Volume Bubbles price-chart overlay (60fps canvas pass with smooth entry scale & hover pulse)
      const vbCfg = vbConfigRef.current;
      const vbRes = volumeBubblesResultRef.current;
      const nextRenderedBubbles: Array<{
        x: number;
        y: number;
        r: number;
        bubble: VolumeBubblePoint;
      }> = [];
      let vbStillAnimating = false;
      if (
        !hideAll &&
        vbCfg.enabled &&
        !hiddenKeys.has('volumeBubbles') &&
        vbRes.bubbles.length > 0
      ) {
        const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const prefersReducedMotion =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const enterMap = vbBubbleEnterAtRef.current;
        const hoverMap = vbHoverAnimRef.current;
        const activeHoverId = hoveredVolumeBubbleIdRef.current;
        const VB_ENTER_MS = 380;
        const VB_HOVER_MS = 180;
        const VB_STAGGER_STEP_MS = 18;
        const VB_MAX_STAGGER_MS = 220;
        const VB_PULSE_PERIOD_MS = 1400;

        // First collect visible bubbles so stagger only applies to what is on screen
        const visibleBubbles: Array<{ x: number; y: number; baseR: number; bubble: VolumeBubblePoint }> = [];
        for (const b of vbRes.bubbles) {
          const xRaw = mapTimeToX(b.time);
          if (xRaw === null || !Number.isFinite(xRaw) || xRaw < -48 || xRaw > w + 48) {
            continue;
          }
          const yRaw = priceToY(b.price);
          if (yRaw === null || !Number.isFinite(yRaw) || yRaw < -48 || yRaw > h + 48) {
            continue;
          }
          const baseR = vbCfg.showLabels
            ? b.level === 'big'
              ? 24
              : b.level === 'medium'
                ? 18.5
                : 14
            : b.level === 'big'
              ? 17
              : b.level === 'medium'
                ? 12
                : 8.5;
          visibleBubbles.push({ x: xRaw, y: yRaw, baseR, bubble: b });
        }

        // Seed entry timestamps for newly appearing bubbles (oldest -> newest stagger capped nicely)
        let newCount = 0;
        for (let vi = 0; vi < visibleBubbles.length; vi += 1) {
          const id = visibleBubbles[vi].bubble.id;
          if (!enterMap.has(id)) {
            if (prefersReducedMotion) {
              enterMap.set(id, nowPerf - VB_ENTER_MS - VB_MAX_STAGGER_MS);
            } else {
              const stagger = Math.min(VB_MAX_STAGGER_MS, newCount * VB_STAGGER_STEP_MS);
              enterMap.set(id, nowPerf + stagger);
              newCount += 1;
            }
          }
        }

        // Update hover transition map so enter & exit ease smoothly without snapping
        if (activeHoverId && !hoverMap.has(activeHoverId)) {
          hoverMap.set(activeHoverId, { hovered: true, progress: 0, lastTs: nowPerf });
        }
        for (const [id, st] of hoverMap.entries()) {
          const isTarget = id === activeHoverId;
          st.hovered = isTarget;
          const dt = Math.max(0, Math.min(64, nowPerf - st.lastTs));
          st.lastTs = nowPerf;
          if (prefersReducedMotion) {
            st.progress = isTarget ? 1 : 0;
          } else {
            const delta = dt / VB_HOVER_MS;
            st.progress = isTarget
              ? Math.min(1, st.progress + delta)
              : Math.max(0, st.progress - delta);
          }
          if (!isTarget && st.progress <= 0.001) {
            hoverMap.delete(id);
          } else if (isTarget || st.progress > 0.001) {
            vbStillAnimating = vbStillAnimating || (!prefersReducedMotion && (isTarget || st.progress > 0.001));
          }
        }

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        // Draw non-hovered bubbles first, then hovered bubble on top so pulse & lift never clip behind neighbors
        const drawOrder = activeHoverId
          ? [
              ...visibleBubbles.filter((it) => it.bubble.id !== activeHoverId),
              ...visibleBubbles.filter((it) => it.bubble.id === activeHoverId),
            ]
          : visibleBubbles;

        for (const { x: xRaw, y: yRaw, baseR, bubble: b } of drawOrder) {
          const enterAt = enterMap.get(b.id) ?? nowPerf;
          const elapsed = nowPerf - enterAt;
          let entryScale = 1;
          let entryAlpha = 1;

          if (!prefersReducedMotion && elapsed < VB_ENTER_MS) {
            vbStillAnimating = true;
            if (elapsed <= 0) {
              // Waiting for stagger slot — keep invisible until start
              nextRenderedBubbles.push({ x: xRaw, y: yRaw, r: baseR, bubble: b });
              continue;
            }
            const t = Math.max(0, Math.min(1, elapsed / VB_ENTER_MS));
            // easeOutBack for tactile elastic pop-in (0.15 -> ~1.06 -> 1.0)
            const c1 = 1.70158;
            const c3 = c1 + 1;
            const easedBack = 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
            entryScale = Math.max(0.15, 0.15 + 0.85 * easedBack);
            // easeOutCubic for crisp opacity fade-in
            entryAlpha = 1 - Math.pow(1 - t, 3);
          }

          const hState = hoverMap.get(b.id);
          const hRaw = hState ? hState.progress : 0;
          const hEase = 1 - Math.pow(1 - hRaw, 3);
          const pulsePhase = ((nowPerf % VB_PULSE_PERIOD_MS) / VB_PULSE_PERIOD_MS);
          const breath =
            !prefersReducedMotion && hEase > 0.001
              ? Math.sin(pulsePhase * Math.PI * 2) * 0.045 * hEase
              : 0;
          const hoverScale = 1 + 0.13 * hEase + breath;
          const totalScale = entryScale * hoverScale;
          const drawR = Math.max(1.5, baseR * totalScale);

          // Expanding soft pulse halo ring while hovered
          if (hEase > 0.01) {
            const ringProgress = prefersReducedMotion ? 0.35 : pulsePhase;
            const ringRadius = drawR + 2 + ringProgress * (baseR * 0.55 + 8);
            const ringAlpha = prefersReducedMotion
              ? 0.38 * hEase
              : (1 - ringProgress) * 0.55 * hEase * entryAlpha;
            if (ringAlpha > 0.01) {
              ctx.globalAlpha = ringAlpha;
              ctx.strokeStyle = b.color;
              ctx.lineWidth = Math.max(1.2, 2.4 * (1 - ringProgress * 0.5));
              ctx.beginPath();
              ctx.arc(xRaw, yRaw, ringRadius, 0, Math.PI * 2);
              ctx.stroke();
            }
          }

          // Main bubble fill
          ctx.globalAlpha = Math.min(1, b.alpha * entryAlpha + 0.12 * hEase * entryAlpha);
          ctx.fillStyle = b.color;
          ctx.beginPath();
          ctx.arc(xRaw, yRaw, drawR, 0, Math.PI * 2);
          ctx.fill();

          // Crisp border stroke (brightens cleanly on hover)
          ctx.globalAlpha = Math.min(1, (b.alpha + 0.18 + 0.25 * hEase) * entryAlpha);
          ctx.strokeStyle = hEase > 0.25 ? '#f8fafc' : b.color;
          ctx.lineWidth = (b.level === 'big' ? 1.5 : 1.1) + 0.85 * hEase;
          ctx.stroke();

          // Centered label scales smoothly with the bubble
          if (vbCfg.showLabels && b.labelLines.length > 0 && entryAlpha > 0.15) {
            const baseFontSize = b.level === 'big' ? 9.5 : b.level === 'medium' ? 8.5 : 7.5;
            const fontSize = Math.max(5.5, baseFontSize * totalScale);
            ctx.globalAlpha = Math.min(1, 0.96 * entryAlpha);
            ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
            ctx.lineWidth = Math.max(1.4, 2.4 * totalScale);
            ctx.strokeStyle = 'rgba(11, 14, 20, 0.72)';
            ctx.fillStyle = '#f8fafc';
            const lineH = fontSize + 1.5 * totalScale;
            const startY = yRaw - ((b.labelLines.length - 1) * lineH) / 2;
            for (let li = 0; li < b.labelLines.length; li += 1) {
              const txt = b.labelLines[li];
              const ly = startY + li * lineH;
              ctx.strokeText(txt, xRaw, ly);
              ctx.fillText(txt, xRaw, ly);
            }
          }

          nextRenderedBubbles.push({ x: xRaw, y: yRaw, r: baseR, bubble: b });
        }
        ctx.restore();
      }
      vbNeedsAnimRef.current = vbStillAnimating;
      renderedVolumeBubblesRef.current = nextRenderedBubbles;
      if (vbStillAnimating) {
        ensureVbAnimationLoopRef.current?.();
      }
    },
    []
  );

  // Sync selected drawing price levels (Long/Short TP/Entry/SL + boxes, lines, Fibs, channels, etc.)
  // onto the right price-axis bar strictly when selected (unselected/hovered drawings show nothing)
  const syncSelectedPositionAxisTags = useCallback((vp: VelaViewportSnapshot | null) => {
    const tpEl = posTpAxisTagRef.current;
    const entryEl = posEntryAxisTagRef.current;
    const slEl = posSlAxisTagRef.current;
    const poolEls = drawingAxisTagPoolRef.current;
    const hidePoolFrom = (startIdx: number) => {
      for (let i = startIdx; i < poolEls.length; i += 1) {
        const el = poolEls[i];
        if (el) el.style.display = 'none';
      }
    };
    const hideAll = () => {
      if (tpEl) tpEl.style.display = 'none';
      if (entryEl) entryEl.style.display = 'none';
      if (slEl) slEl.style.display = 'none';
      hidePoolFrom(0);
    };

    if (!vp || magicHiddenRef.current || !chartRef.current) {
      hideAll();
      return;
    }

    const levels = resolveLiveSelectedPositionAxisLevels(
      chartRef.current,
      selectedVelaIdsRef.current
    );
    const extraTags = resolveLiveSelectedDrawingAxisTags(
      chartRef.current,
      selectedVelaIdsRef.current,
      {
        excludeDrawingIds: levels ? [levels.drawingId] : undefined,
        paneId: 'price',
      }
    );

    if (!levels && extraTags.length === 0) {
      hideAll();
      return;
    }

    const h = vp.height;
    const curPriceScale = priceScaleRef.current;
    const tagWidth = `${Math.max(38, Math.floor(vp.rightScaleWidth))}px`;
    const priceToY = (price: number): number | null => {
      const py = vp.coords.priceToY(price, vp.scale, vp.bounds) - vp.bounds.top;
      return Number.isFinite(py) ? py : null;
    };

    interface PendingAxisTag {
      el: HTMLDivElement;
      price: number;
      bgColor: string;
      textColor: string;
      y: number;
    }
    const pendingTags: PendingAxisTag[] = [];

    const tryPushTag = (
      el: HTMLDivElement | null,
      price: number,
      bgColor: string,
      textColor: string
    ) => {
      if (!el) return;
      const y = priceToY(price);
      if (y !== null && y >= 6 && y <= h - 8) {
        pendingTags.push({ el, price, bgColor, textColor, y });
      } else {
        el.style.display = 'none';
      }
    };

    if (levels) {
      tryPushTag(tpEl, levels.targetPrice, levels.tpBgColor, levels.tpTextColor);
      tryPushTag(entryEl, levels.entryPrice, levels.entryBgColor, levels.entryTextColor);
      tryPushTag(slEl, levels.stopPrice, levels.slBgColor, levels.slTextColor);
    } else {
      if (tpEl) tpEl.style.display = 'none';
      if (entryEl) entryEl.style.display = 'none';
      if (slEl) slEl.style.display = 'none';
    }

    let poolIdx = 0;
    for (let i = 0; i < extraTags.length && poolIdx < poolEls.length; i += 1) {
      const tag = extraTags[i];
      const y = priceToY(tag.price);
      if (y === null || y < 6 || y > h - 8) continue;
      const el = poolEls[poolIdx];
      if (el) {
        pendingTags.push({
          el,
          price: tag.price,
          bgColor: tag.bgColor,
          textColor: tag.textColor,
          y,
        });
      }
      poolIdx += 1;
    }
    hidePoolFrom(poolIdx);

    if (pendingTags.length === 0) return;

    const placedTags = spreadSelectedAxisTagPositions(
      pendingTags,
      9,
      Math.max(9, h - 10),
      19
    );
    for (const tag of placedTags) {
      const { el } = tag;
      el.textContent = formatPrice(tag.price, curPriceScale);
      el.style.display = 'flex';
      el.style.top = '0px';
      el.style.transform = `translate3d(0, ${Math.round(tag.adjustedY - 9)}px, 0)`;
      el.style.width = tagWidth;
      el.style.backgroundColor = tag.bgColor;
      el.style.color = tag.textColor;
    }
  }, []);

  // Sync clicked / dragged Paper Order & Position price-level tags directly on the right price axis at 60fps
  const syncActiveBracketAxisTags = useCallback((vp: VelaViewportSnapshot | null) => {
    const entryEl = bracketEntryAxisTagRef.current;
    const tpEl = bracketTpAxisTagRef.current;
    const slEl = bracketSlAxisTagRef.current;
    const hideAll = () => {
      if (entryEl) entryEl.style.display = 'none';
      if (tpEl) tpEl.style.display = 'none';
      if (slEl) slEl.style.display = 'none';
    };

    if (!vp || !chartSettingsRef.current.trading.showPositionsAndOrders) {
      hideAll();
      return;
    }

    const curDrag = draggingBracketRef.current;
    const draggingEntityKey = curDrag ? `${curDrag.kind}:${curDrag.id}` : null;
    const specs = resolveActiveBracketAxisTags({
      selectedEntityKey: activeBracketEntityKeyRef.current,
      draggingEntityKey,
      draft: bracketDraftRef.current,
      positions: symbolPaperPositionsRef.current,
      orders: symbolPaperOrdersRef.current,
    });

    if (specs.length === 0) {
      hideAll();
      return;
    }

    const h = vp.height;
    const rightScaleWidth = vp.rightScaleWidth;
    const curPriceScale = priceScaleRef.current;
    const tagWidth = `${Math.max(40, Math.floor(rightScaleWidth))}px`;
    const priceToY = (price: number): number | null => {
      const y = vp.coords.priceToY(price, vp.scale, vp.bounds);
      return Number.isFinite(y) ? y - vp.bounds.top : null;
    };

    hideAll();
    const pendingTags: Array<{
      el: HTMLDivElement;
      price: number;
      bgColor: string;
      textColor: string;
      y: number;
    }> = [];

    for (const spec of specs) {
      const el =
        spec.level === 'entry' ? entryEl : spec.level === 'tp' ? tpEl : slEl;
      if (!el) continue;
      const y = priceToY(spec.price);
      if (y !== null && y >= 6 && y <= h - 8) {
        pendingTags.push({
          el,
          price: spec.price,
          bgColor: spec.bgColor,
          textColor: spec.textColor,
          y,
        });
      }
    }

    if (pendingTags.length === 0) return;

    const placedTags = spreadSelectedAxisTagPositions(
      pendingTags,
      9,
      Math.max(9, h - 10),
      19
    );
    for (const tag of placedTags) {
      const { el } = tag;
      el.textContent = formatPrice(tag.price, curPriceScale);
      el.style.display = 'flex';
      el.style.top = '0px';
      el.style.transform = `translate3d(0, ${Math.round(tag.adjustedY - 9)}px, 0)`;
      el.style.width = tagWidth;
      el.style.backgroundColor = tag.bgColor;
      el.style.color = tag.textColor;
    }
  }, []);

  // Sync floating visual coordinate readout (price + timestamp + role badge) near the crosshair
  // directly via DOM refs at 60fps whenever a drawing handle is being moved or placed
  const syncDrawingHandleReadout = useCallback((vp: VelaViewportSnapshot | null) => {
    const el = handleReadoutElRef.current;
    if (!el) return;

    if (!vp || magicHiddenRef.current || !chartRef.current) {
      el.style.display = 'none';
      return;
    }

    const readout = resolveActiveHandleReadout(chartRef.current);
    if (!readout) {
      el.style.display = 'none';
      return;
    }

    const tagEl = handleReadoutTagRef.current;
    const priceEl = handleReadoutPriceRef.current;
    const deltaEl = handleReadoutDeltaRef.current;
    const timeEl = handleReadoutTimeRef.current;

    if (tagEl) {
      tagEl.textContent = readout.roleLabel;
      tagEl.style.color = readout.accentColor;
    }
    if (priceEl) {
      priceEl.textContent = formatPrice(readout.price, priceScaleRef.current);
    }
    if (deltaEl) {
      if (readout.deltaPct !== null && Number.isFinite(readout.deltaPct)) {
        const sign = readout.deltaPct >= 0 ? '+' : '';
        deltaEl.textContent = `${sign}${readout.deltaPct.toFixed(2)}%`;
        deltaEl.style.color = readout.deltaPct >= 0 ? '#10b981' : '#f43f5e';
        deltaEl.style.display = 'inline';
      } else {
        deltaEl.style.display = 'none';
      }
    }
    if (timeEl) {
      const cfg = chartSettingsRef.current;
      const timeSec = Math.round(readout.timeMs / 1000);
      timeEl.textContent = formatChartTimestampInTimezone(timeSec, cfg.symbol.timezone, {
        timeHoursFormat: cfg.scales.timeHoursFormat,
        dayOfWeek: false,
      });
    }

    el.style.display = 'flex';
    const isTouchViewport = typeof window !== 'undefined' && window.innerWidth < 1024;
    const pos = computeHandleReadoutPosition({
      x: readout.x,
      y: readout.y,
      plotWidth: vp.width,
      plotHeight: vp.height,
      gutterWidth: toolbarGutterRef.current,
      tooltipWidth: el.offsetWidth || 138,
      tooltipHeight: el.offsetHeight || 38,
      isTouch: isTouchViewport,
    });
    el.style.transform = `translate3d(${pos.left}px, ${pos.top}px, 0)`;
  }, []);

  // Sync unified 2-row Live Price + Countdown badge and Y-axis price-bounds tracking right after each Vela frame
  const syncDomOverlaysAfterRender = useCallback(
    (vp: VelaViewportSnapshot) => {
      const h = vp.height;
      const rightScaleWidth = vp.rightScaleWidth;
      const curPriceScale = priceScaleRef.current;

      const panelEl = priceScalePanelRef.current;
      if (panelEl) {
        panelEl.style.width = `${Math.max(38, Math.floor(rightScaleWidth))}px`;
        if (priceScaleScrollOffsetRef.current !== 0) {
          priceScaleScrollOffsetRef.current = 0;
          panelEl.style.transform = 'translate3d(0, 0px, 0)';
        }
      }

      const priceToY = (price: number): number | null => {
        const py = vp.coords.priceToY(price, vp.scale, vp.bounds) - vp.bounds.top;
        return Number.isFinite(py) ? py : null;
      };

      // Track Y-axis price-scale bounds & pane box on every paint frame so DOM alert pills, trade handles & paper order/position pills stay locked during scroll/zoom/autoscale
      const prevBox = lastViewportBoxRef.current;
      const boxChanged =
        !prevBox || prevBox.height !== h || prevBox.top !== vp.bounds.top;
      if (boxChanged) {
        lastViewportBoxRef.current = { height: h, top: vp.bounds.top };
      }

      const yTopPrice = vp.coords.yToPrice(vp.bounds.top, vp.scale, vp.bounds);
      const yBottomPrice = vp.coords.yToPrice(vp.bounds.top + h, vp.scale, vp.bounds);
      let yBoundsChanged = false;
      if (Number.isFinite(yTopPrice) && Number.isFinite(yBottomPrice)) {
        const prevY = lastYBoundsRef.current;
        if (
          !prevY ||
          Math.abs(prevY.top - yTopPrice) > 1e-9 ||
          Math.abs(prevY.bottom - yBottomPrice) > 1e-9
        ) {
          yBoundsChanged = true;
          lastYBoundsRef.current = { top: yTopPrice, bottom: yBottomPrice };
          if (!isVelaChartDragging(chartRef.current)) {
            scheduleAdaptiveAxisWidthSync(lastYBoundsRef.current);
          }
        }
      } else if (lastAdaptiveAxisWidthRef.current === null) {
        scheduleAdaptiveAxisWidthSync(null);
      }

      if (
        (yBoundsChanged || boxChanged) &&
        shouldSyncViewportOverlays({
          hasTradePreview: Boolean(activeTradePreviewRef.current),
          priceAlertCount: symbolPriceAlertsRef.current.length,
          paperPositionCount: symbolPaperCountRef.current.positions,
          paperOrderCount: symbolPaperCountRef.current.orders,
        })
      ) {
        scheduleViewportTickRef.current();
      }

      // Synchronously lock mounted paper position/order/TP/SL pills on the exact paint frame (zero-frame lag)
      if (paperPillElMapRef.current.size > 0) {
        for (const entry of paperPillElMapRef.current.values()) {
          const py = priceToY(entry.price);
          if (py !== null && Number.isFinite(py) && py > 8 && py < h - 8) {
            entry.el.style.top = `${Math.round(py - 11)}px`;
            entry.el.style.visibility = 'visible';
          } else {
            entry.el.style.visibility = 'hidden';
          }
        }
      }

      // Update unified 2-row Price + Countdown badge directly on DOM (matches active candle bull/bear color!)
      const badgeEl = countdownElRef.current;
      if (badgeEl) {
        const arr = klinesRef.current;
        const latest = arr[arr.length - 1];
        if (latest && !replayActiveRef.current && chartSettingsRef.current.scales.showCountdown) {
          const y = priceToY(latest.close);
          if (y !== null && Number.isFinite(y) && y > 12 && y < h - 16) {
            if (countdownPriceTextRef.current) {
              countdownPriceTextRef.current.textContent = formatPrice(latest.close, curPriceScale);
            }
            const symColors = chartSettingsRef.current.symbol;
            const isBullBar = latest.close >= latest.open;
            const activeCandleColor = isBullBar
              ? symColors.bodyUpColor || '#ffffff'
              : symColors.bodyDownColor || '#5a96ff';
            badgeEl.style.backgroundColor = activeCandleColor;
            badgeEl.style.color = getContrastTextColor(activeCandleColor);
            badgeEl.style.display = 'flex';
            badgeEl.style.top = '0px';
            badgeEl.style.transform = `translate3d(0, ${Math.round(y - 14)}px, 0)`;
            badgeEl.style.width = `${Math.max(38, Math.floor(rightScaleWidth))}px`;
          } else {
            badgeEl.style.display = 'none';
          }
        } else {
          badgeEl.style.display = 'none';
        }
      }

      // Keep selected Long/Short TP, Entry, SL price-axis badges, active order/position price tags & active handle coordinate tooltip synchronized at 60fps
      syncSelectedPositionAxisTags(vp);
      syncActiveBracketAxisTags(vp);
      syncDrawingHandleReadout(vp);
    },
    [
      syncSelectedPositionAxisTags,
      syncActiveBracketAxisTags,
      syncDrawingHandleReadout,
      scheduleAdaptiveAxisWidthSync,
    ]
  );

  // Sync Dual RSI pane top offset + integer-only RSI1/RSI2 right-axis tags directly via DOM refs (no decimals, no "rsi1 14"/"rsi2 88", no 60/40 labels)
  const syncRsiOverlayAfterRender = useCallback((state: VelaRsiOverlayState) => {
    const r1El = rsi1AxisTagRef.current;
    const r2El = rsi2AxisTagRef.current;
    const isRsiPaneHidden =
      magicHiddenRef.current ||
      !indicatorsRef.current.rsi ||
      hiddenIndicatorKeysRef.current.has('rsi') ||
      !Number.isFinite(state.heightPx) ||
      state.heightPx < 16;
    if (isRsiPaneHidden) {
      lastRsiPaneTopPxRef.current = null;
      if (rsiPaneTopRafRef.current !== null) {
        cancelAnimationFrame(rsiPaneTopRafRef.current);
        rsiPaneTopRafRef.current = null;
      }
      setRsiPaneTopPx((prev) => (prev === null ? prev : null));
      if (r1El) r1El.style.display = 'none';
      if (r2El) r2El.style.display = 'none';
      return;
    }

    const topRounded = Math.round(state.topPx);
    if (Number.isFinite(topRounded) && topRounded > 0) {
      const prevTop = lastRsiPaneTopPxRef.current;
      if (prevTop === null || Math.abs(prevTop - topRounded) >= 2) {
        lastRsiPaneTopPxRef.current = topRounded;
        if (rsiPaneTopRafRef.current !== null) {
          cancelAnimationFrame(rsiPaneTopRafRef.current);
        }
        rsiPaneTopRafRef.current = requestAnimationFrame(() => {
          rsiPaneTopRafRef.current = null;
          setRsiPaneTopPx((prev) => (prev === topRounded ? prev : topRounded));
        });
      }
    }

    const minY = state.topPx + 8;
    const maxY = state.topPx + state.heightPx - 10;
    let y1 = state.rsi1Y;
    let y2 = state.rsi2Y;

    if (y1 !== null && y2 !== null && Math.abs(y1 - y2) < 16) {
      const mid = (y1 + y2) / 2;
      if (y1 <= y2) {
        y1 = mid - 8.5;
        y2 = mid + 8.5;
      } else {
        y1 = mid + 8.5;
        y2 = mid - 8.5;
      }
    }

    const showRsiLabels = rsiCfgRef.current.showLabels === true;

    if (r1El) {
      if (
        showRsiLabels &&
        indicatorsRef.current.rsi &&
        state.rsi1Val !== null &&
        y1 !== null &&
        y1 >= minY &&
        y1 <= maxY
      ) {
        r1El.style.display = 'flex';
        r1El.style.top = `${Math.round(y1 - 8)}px`;
        r1El.style.width = `${Math.max(38, Math.floor(state.rightScaleWidth))}px`;
        r1El.style.backgroundColor = rsiCfgRef.current.rsi1Color;
        r1El.textContent = String(Math.round(state.rsi1Val));
      } else {
        r1El.style.display = 'none';
      }
    }

    if (r2El) {
      if (
        showRsiLabels &&
        indicatorsRef.current.rsi &&
        state.rsi2Val !== null &&
        y2 !== null &&
        y2 >= minY &&
        y2 <= maxY
      ) {
        r2El.style.display = 'flex';
        r2El.style.top = `${Math.round(y2 - 8)}px`;
        r2El.style.width = `${Math.max(38, Math.floor(state.rightScaleWidth))}px`;
        r2El.style.backgroundColor = state.rsi2Color;
        r2El.textContent = String(Math.round(state.rsi2Val));
      } else {
        r2El.style.display = 'none';
      }
    }
  }, []);

  // Single-RAF coalescer triggers Vela's 'sentinel.overlay' native layer repaint without React re-renders
  const scheduleOverlayDraw = useCallback(() => {
    if (overlayRafRef.current !== null) return;
    overlayRafRef.current = requestAnimationFrame(() => {
      overlayRafRef.current = null;
      if (!invalidateVelaScene(chartRef.current, 3)) {
        const overlayHandle = handlesRef.current.overlay;
        if (overlayHandle) {
          overlayVersionRef.current += 1;
          overlayHandle.setInputs({
            bridgeId: bridgeIdRef.current,
            version: overlayVersionRef.current,
          });
        }
      }
    });
  }, []);

  // Drives 60fps Volume Bubbles entry scale and hover pulse transitions without React re-renders
  const ensureVbAnimationLoop = useCallback(() => {
    if (vbAnimRafRef.current !== null) return;
    const step = () => {
      vbAnimRafRef.current = null;
      if (!invalidateVelaScene(chartRef.current, 3)) {
        const overlayHandle = handlesRef.current.overlay;
        if (overlayHandle) {
          overlayVersionRef.current += 1;
          overlayHandle.setInputs({
            bridgeId: bridgeIdRef.current,
            version: overlayVersionRef.current,
          });
        }
      }
      if (
        (vbNeedsAnimRef.current ||
          hoveredVolumeBubbleIdRef.current !== null ||
          vbHoverAnimRef.current.size > 0) &&
        vbConfigRef.current.enabled &&
        !magicHiddenRef.current
      ) {
        vbAnimRafRef.current = requestAnimationFrame(step);
      }
    };
    vbAnimRafRef.current = requestAnimationFrame(step);
  }, []);
  ensureVbAnimationLoopRef.current = ensureVbAnimationLoop;

  useEffect(() => {
    scheduleOverlayDraw();
  }, [backtestOverlay, scheduleOverlayDraw]);

  // Starts/refreshes subtle 60fps canvas pulse animation on matching SMC structure break lines & labels
  const triggerSmcStructurePulse = useCallback(
    (breakIds: string[], sourceTimeframe: string, direction: 'bull' | 'bear') => {
      if (
        breakIds.length === 0 ||
        !indicatorsRef.current.smc.enabled ||
        magicHiddenRef.current ||
        replayActiveRef.current
      ) {
        return;
      }
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      for (const id of breakIds) {
        const existing = smcPulseMapRef.current.get(id);
        if (existing && nowMs - existing.startedAtMs < 450) {
          continue;
        }
        smcPulseMapRef.current.set(id, {
          breakId: id,
          startedAtMs: nowMs,
          durationMs: SMC_PULSE_DURATION_MS,
          sourceTimeframe,
          direction,
        });
      }
      if (smcPulseMapRef.current.size === 0 || smcPulseRafRef.current !== null) return;

      const step = () => {
        const tickNow = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const remaining = pruneExpiredSmcPulses(smcPulseMapRef.current, tickNow);
        if (!invalidateVelaScene(chartRef.current, 3)) {
          const overlayHandle = handlesRef.current.overlay;
          if (overlayHandle) {
            overlayVersionRef.current += 1;
            overlayHandle.setInputs({
              bridgeId: bridgeIdRef.current,
              version: overlayVersionRef.current,
            });
          }
        }
        if (
          remaining > 0 &&
          indicatorsRef.current.smc.enabled &&
          !magicHiddenRef.current &&
          !replayActiveRef.current
        ) {
          smcPulseRafRef.current = requestAnimationFrame(step);
        } else {
          smcPulseMapRef.current.clear();
          smcPulseRafRef.current = null;
        }
      };

      smcPulseRafRef.current = requestAnimationFrame(step);
    },
    []
  );

  // Drives 60fps spring-physics fill flash animations on canvas without React re-renders
  const startFillFlashLoop = useCallback(() => {
    if (
      magicHiddenRef.current ||
      replayActiveRef.current ||
      (orderFillFlashMapRef.current.size === 0 && markerFillFlashMapRef.current.size === 0)
    ) {
      return;
    }
    if (fillFlashRafRef.current !== null) return;

    const step = () => {
      const tickNow = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const remaining = pruneExpiredFillFlashes(
        orderFillFlashMapRef.current,
        markerFillFlashMapRef.current,
        tickNow
      );
      if (!invalidateVelaScene(chartRef.current, 3)) {
        const overlayHandle = handlesRef.current.overlay;
        if (overlayHandle) {
          overlayVersionRef.current += 1;
          overlayHandle.setInputs({
            bridgeId: bridgeIdRef.current,
            version: overlayVersionRef.current,
          });
        }
      }
      if (remaining > 0 && !magicHiddenRef.current && !replayActiveRef.current) {
        fillFlashRafRef.current = requestAnimationFrame(step);
      } else {
        orderFillFlashMapRef.current.clear();
        markerFillFlashMapRef.current.clear();
        fillFlashRafRef.current = null;
      }
    };

    fillFlashRafRef.current = requestAnimationFrame(step);
  }, []);

  // Clear pending price alert draft when Price Alert tool is deactivated
  useEffect(() => {
    if (!priceAlertToolActive) {
      setAlertHoverGuide((prev) => (prev === null ? prev : null));
      setAlertDraft((prev) => (prev === null ? prev : null));
    }
  }, [priceAlertToolActive]);

  // Repaint canvas overlays immediately once SMC Sentinel webfonts finish loading
  useEffect(() => {
    if (typeof document === 'undefined' || !document.fonts?.ready) return;
    let cancelled = false;
    void document.fonts.ready.then(() => {
      if (cancelled) return;
      scheduleOverlayDraw();
    });
    return () => {
      cancelled = true;
    };
  }, [scheduleOverlayDraw]);

  // 1. Mount @luxalgo/vela charting engine instance ONCE (powered exclusively by Sentinel's Bybit V5 feed + Vela native 79-tool drawing engine)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    if (countdownElRef.current) countdownElRef.current.style.display = 'none';
    if (posTpAxisTagRef.current) posTpAxisTagRef.current.style.display = 'none';
    if (posEntryAxisTagRef.current) posEntryAxisTagRef.current.style.display = 'none';
    if (posSlAxisTagRef.current) posSlAxisTagRef.current.style.display = 'none';
    if (bracketEntryAxisTagRef.current) bracketEntryAxisTagRef.current.style.display = 'none';
    if (bracketTpAxisTagRef.current) bracketTpAxisTagRef.current.style.display = 'none';
    if (bracketSlAxisTagRef.current) bracketSlAxisTagRef.current.style.display = 'none';
    for (const el of drawingAxisTagPoolRef.current) {
      if (el) el.style.display = 'none';
    }
    if (priceScaleHoverLabelRef.current) priceScaleHoverLabelRef.current.style.display = 'none';
    if (futureTimeElRef.current) futureTimeElRef.current.style.display = 'none';
    if (desktopPlusBtnRef.current) desktopPlusBtnRef.current.style.display = 'none';
    if (rsi1AxisTagRef.current) rsi1AxisTagRef.current.style.display = 'none';
    if (rsi2AxisTagRef.current) rsi2AxisTagRef.current.style.display = 'none';

    const bridgeId = bridgeIdRef.current;
    const bridge: VelaOverlayBridge = {
      viewport: null,
      rsiPaneTopPx: null,
      showVolume: () =>
        !magicHiddenRef.current &&
        Boolean(indicatorsRef.current.volume) &&
        !hiddenIndicatorKeysRef.current.has('volume'),
      getVolumeColors: () => ({
        up: 'rgba(16, 185, 129, 0.28)',
        down: 'rgba(244, 63, 94, 0.28)',
      }),
      renderOverlay: (ctx, vp) => renderOverlayFrame(ctx, vp),
      getGuideLines: () => [
        ...scaleGuideLinesRef.current,
        ...alertGuideLinesRef.current,
        ...replayGuideLinesRef.current,
        ...paperGuideLinesRef.current,
        ...tradePreviewGuideLinesRef.current,
      ],
      onAfterOverlayRender: (vp) => syncDomOverlaysAfterRender(vp),
      getIndicatorData: (): VelaIndicatorBridgeData => {
        const d = indicatorSeriesDataRef.current;
        const enabledCustom = customScriptsRef.current
          .filter((s) => s.enabled && !hiddenIndicatorKeysRef.current.has(`custom:${s.id}`))
          .map((script) => {
            const ev = evaluateCustomIndicator(script.sourceCode, klinesRef.current);
            return {
              id: script.id,
              title: script.name,
              color: ev.output?.color ?? '#38bdf8',
              lineWidth: 2,
              points: ev.output?.data ?? [],
            };
          });
        return {
          ema20: d.ema20,
          ema50: d.ema50,
          ema200: d.ema200,
          sma50: d.sma50,
          vwap: d.vwap,
          bb: {
            upper: d.bb.map((b) => ({ time: b.time, value: b.upper })),
            middle: d.bb.map((b) => ({ time: b.time, value: b.middle })),
            lower: d.bb.map((b) => ({ time: b.time, value: b.lower })),
          },
          macd: {
            macd: d.macd.map((m) => ({ time: m.time, value: m.macd })),
            signal: d.macd.map((m) => ({ time: m.time, value: m.signal })),
            histogram: d.macd.map((m) => ({
              time: m.time,
              value: m.histogram,
              color:
                m.histogram >= 0
                  ? hexToRgba(indicatorStylesRef.current.macd.histUpColor, 0.55)
                  : hexToRgba(indicatorStylesRef.current.macd.histDownColor, 0.55),
            })),
          },
          atr: d.atr,
          customScripts: enabledCustom,
        };
      },
      getRsiData: (): VelaRsiBridgeData | null => {
        if (
          magicHiddenRef.current ||
          !indicatorsRef.current.rsi ||
          hiddenIndicatorKeysRef.current.has('rsi')
        ) {
          return null;
        }
        const d = indicatorSeriesDataRef.current;
        const cfg = rsiCfgRef.current;
        return {
          rsi1: d.rsi1,
          rsi2: d.rsi2,
          rsi1CrossSignals: d.rsi1CrossSignals,
          divergences:
            cfg.showDivergence !== false
              ? d.rsi1Divergences.map((div) => ({
                  startTime: div.startTime,
                  endTime: div.endTime,
                  startRsi: div.startRsi,
                  endRsi: div.endRsi,
                  kind: div.direction === 'bull' ? 'bullish' : 'bearish',
                }))
              : [],
          cfg: {
            upperLevel: cfg.upperLevel,
            lowerLevel: cfg.lowerLevel,
            showLevelLines: cfg.showLevelLines !== false,
            crossLevel: cfg.crossLevel,
            showCrossLevel: Boolean(cfg.showCrossLine),
            rsi1Color: cfg.rsi1Color,
            rsi2AboveColor: cfg.rsi2AboveColor,
            rsi2BelowColor: cfg.rsi2BelowColor,
            lineWidth: cfg.lineWidth,
            rsi1LineWidth: cfg.rsi1LineWidth ?? cfg.lineWidth,
            rsi2LineWidth: cfg.rsi2LineWidth ?? cfg.lineWidth,
          },
        };
      },
      onRsiRender: (state) => syncRsiOverlayAfterRender(state),
    };
    bridgeRef.current = bridge;
    registerVelaBridge(bridgeId, bridge);

    const feed = createSentinelBybitFeed({
      symbol: symbolRef.current,
      tickSize: tickSizeRef.current,
    });
    if (klinesRef.current.length > 0) {
      feed.setSnapshot(klinesRef.current, tickSizeRef.current, symbolRef.current);
    }
    feedRef.current = feed;

    // Format price pane ticks with activeInstrument.priceScale and Dual RSI study pane ticks as integers
    const priceAxisTicks = (ctx: PriceAxisTickContext) =>
      formatVelaPriceAxisTicks(ctx, priceScaleRef.current, rsiCfgRef.current);
    priceAxisTicksHookRef.current = priceAxisTicks;
    lastSyncedPrecisionRef.current = {
      priceScale: priceScaleRef.current,
      tickSize: tickSizeRef.current,
    };

    const initCfg = chartSettingsRef.current;
    const chart = new Vela(
      container,
      {
        symbol: symbolRef.current,
        timeframe: toVelaTimeframe(intervalRef.current),
        live: true,
        volume: false,
        drawings: {
          toolbar: isActiveRef.current && !chartFullscreenRef.current,
          clearOnSymbolChange: false,
        },
        nativeBackend: 'auto',
        animations: {
          intro: false,
          liveBar: false,
          zoom: true,
          pan: true,
          autoscale: false,
        },
        currentPriceLine: initCfg.scales.showSymbolLastLine,
        logScale: false,
        hourCycle: initCfg.scales.timeHoursFormat === '12h' ? 'h12' : 'h23',
        formatters: {
          price: (value, ctx) =>
            formatVelaPriceSurface({
              value,
              priceScale: priceScaleRef.current,
              mode: ctx.mode,
              surface: ctx.surface,
              crosshairPaneKind: crosshairPaneKindRef.current,
              fallback: ctx.fallback,
            }),
          timeStamp: (ms, ctx) =>
            formatChartTimestampInTimezone(Math.round(ms / 1000), ctx.timeZone || initCfg.symbol.timezone || 'UTC', {
              timeHoursFormat: chartSettingsRef.current.scales.timeHoursFormat,
              dayOfWeek: true,
              includeTime: ctx.withTime,
            }),
        },
        priceAxis: { ticks: priceAxisTicks },
        theme: {
          // Always pass an opaque dark hex color to Vela so Vela's UI chrome (drawing settings
          // dialogs, style/template menus, checkboxes, buttons, and callout/note canvas fills)
          // computes opaque dark surfaces and high-contrast ink instead of transparent bleed-through.
          background: initCfg.canvas.bgColor || '#000000',
          textColor: initCfg.canvas.scaleTextColor || '#8b96a8',
          gridColor: initCfg.canvas.vertGridColor || '#111724',
          borderColor: 'rgba(255, 255, 255, 0.08)',
          upColor: initCfg.symbol.bodyUpColor || '#ffffff',
          downColor: initCfg.symbol.bodyDownColor || '#5a96ff',
          fontFamily: "'Roboto Variable', sans-serif",
        },
      },
      { dataFeed: feed }
    );

    chart.renderer.set({
      settings: false,
      indicatorTitles: false,
      indicatorValues: false,
      indicatorNameLabels: false,
      indicatorValueLabels: false,
      countdown: false,
      attribution: false,
    });
    chart.renderer.applyConfig({
      priceScale: {
        borderColor: 'rgba(0, 0, 0, 0)',
      },
    });

    getVelaNativeRenderer(chart)?.setPricePrecision?.(tickSizeRef.current);

    lastAdaptiveAxisWidthRef.current = null;
    syncAdaptivePriceAxisWidth(null);

    // Install TradingView-style Long/Short (`position`) pill painter (units, %, ticks, balance, R:R)
    // + live price-synced diagonal arrow & active trade progress shading, and hook Vela's drawing
    // render pass so right price-axis TP/Entry/SL tags track at 60fps on click/drag
    installVelaPositionPainter(
      chart,
      () => ({
        priceScale: priceScaleRef.current,
        tickSize: tickSizeRef.current,
        livePrice:
          tickerLastPriceRef.current ??
          klinesRef.current[klinesRef.current.length - 1]?.close ??
          null,
        candles: klinesRef.current,
      }),
      () => {
        const vp = bridgeRef.current?.viewport ?? null;
        syncSelectedPositionAxisTags(vp);
        syncDrawingHandleReadout(vp);
      }
    );

    // Install silky exponential transition ease on Vela's native crosshair movement
    // and pin the horizontal crosshair line & right-axis chip whenever the pointer hovers the (+) button or opens the (+) menu
    const uninstallCrosshairSmoothing = installVelaCrosshairSmoothing(chart, {
      tauMs: 42,
      onSmoothedPosition: () => {
        syncDrawingHandleReadout(bridgeRef.current?.viewport ?? null);
      },
      onRenderPaneKind: (kind) => {
        crosshairPaneKindRef.current = kind;
      },
      getOverrideCrosshair: () => resolveActivePositionCrosshair(chart),
      getMobileCrosshair: () => {
        const mc = mobileCrosshairRef.current;
        if (!mc) return null;
        const canvasCfg = chartSettingsRef.current.canvas;
        return {
          x: mc.x,
          y: mc.y,
          color: canvasCfg.crosshairColor,
          style: canvasCfg.crosshairStyle,
        };
      },
      getPinnedCrosshair: () => {
        if (
          (isHoveringPlusBtnRef.current || plusMenuOpenRef.current) &&
          crosshairHoverRef.current !== null
        ) {
          return { y: crosshairHoverRef.current.y };
        }
        return null;
      },
    });

    // Install Text drawing inline-editor fix & mobile floating toolbar positioning guard
    const uninstallTextDrawingFix = installVelaTextDrawingFix(chart);

    // Install Auto-Lock left-toolbar button, creation auto-lock, and locked-drawing Yes/No delete confirmation
    const autoLockSupport = installVelaAutoLockSupport(chart, {
      getAutoLock: () => autoLockRef.current,
      onToggleAutoLock: (nextOn) => applyAutoLockState(nextOn),
      onRequestDeleteLocked: (ids, confirmDelete) => {
        setLockedDeleteConfirm({
          ids,
          count: ids.length,
          onConfirm: () => {
            try {
              for (const id of ids) {
                const found = chart.drawings.all().find((d) => d.id === id);
                if (found?.locked) {
                  chart.drawings.lock(id, false);
                }
              }
              confirmDelete();
              persistChartDrawings();
              emitDrawingUiState();
            } catch {
              // Safe guard
            }
            void triggerHaptic('medium');
          },
        });
      },
    });
    autoLockSupportRef.current = autoLockSupport;

    // Install TradingView-style Drawing Templates (⊞+) button & dropdown directly in .vela-dpop after the drag grip
    const templateMenuSupport = installVelaTemplateMenuSupport(chart, {
      paneId: bridgeIdRef.current,
    });

    // Install Straight Horizontal/Vertical Lock toggle in Vela's Lines flyout & floating trendline sub-menu
    const trendlineOrthoSupport = installVelaTrendlineOrthoSupport(chart, {
      getEnabled: () => trendlineOrthoLockRef.current,
      onChange: (nextOn) => {
        trendlineOrthoLockRef.current = nextOn;
        setTrendlineOrthoLock(nextOn);
      },
      onDrawingsAligned: () => {
        try {
          persistChartDrawings();
          emitDrawingUiState();
        } catch {
          // Safe guard
        }
        void triggerHaptic('light');
      },
    });
    trendlineOrthoSupportRef.current = trendlineOrthoSupport;
    const onExternalTrendlineOrthoSync = (ev: Event) => {
      const detail = (ev as CustomEvent<{ enabled?: boolean }>).detail;
      if (typeof detail?.enabled === 'boolean') {
        trendlineOrthoLockRef.current = detail.enabled;
        setTrendlineOrthoLock(detail.enabled);
      }
    };
    window.addEventListener(VELA_TRENDLINE_ORTHO_EVENT, onExternalTrendlineOrthoSync);

    // Stabilize Vela's native data-area double-click / touch double-tap pane maximize (maximizes
    // the chart panel and hides the RSI study panel, restoring on next double-click/tap) without
    // triggering app fullscreen or Android synthetic dblclick double-fires.
    const uninstallDoubleTapGuard = installVelaDoubleTapGuard(chart, {
      shouldIgnoreDataDoubleActivate: () => {
        if (
          activeVelaToolRef.current !== null ||
          activeVelaModeRef.current !== null ||
          priceAlertToolActiveRef.current ||
          Boolean(mobileCrosshairRef.current) ||
          plusMenuOpenRef.current ||
          Boolean(positionLongPressMenuRef.current) ||
          Boolean(pendingChartCloseEntityKeyRef.current)
        ) {
          return true;
        }
        const now = Date.now();
        if (
          now - lastMobileCrosshairDismissMsRef.current < 500 ||
          now - lastExecutionArrowTapMsRef.current < 500
        ) {
          return true;
        }
        return false;
      },
      onDataDoubleActivate: (_x, _y, { isTouch, maximizedPaneId }) => {
        if (isTouch) {
          void triggerHaptic('light');
        }
        if (maximizedPaneId === 'price') {
          lastRsiPaneTopPxRef.current = null;
          if (rsiPaneTopRafRef.current !== null) {
            cancelAnimationFrame(rsiPaneTopRafRef.current);
            rsiPaneTopRafRef.current = null;
          }
          setRsiPaneTopPx((prev) => (prev === null ? prev : null));
          if (rsi1AxisTagRef.current) rsi1AxisTagRef.current.style.display = 'none';
          if (rsi2AxisTagRef.current) rsi2AxisTagRef.current.style.display = 'none';
        }
      },
    });

    // Eliminate 2px DRAG_SLOP autoscale snap, unclamped rightOffset jump, and integer-bar scale steps during chart dragging
    // Also freeze chart pan/zoom/scale/fling gestures whenever precision mobile crosshair is active
    const uninstallSmoothDrag = installVelaSmoothDragSupport(chart, {
      isAutoScaleLocked: () => autoScalePrefRef.current,
      isViewportLocked: () => Boolean(mobileCrosshairRef.current),
    });

    // Enforce arrow cursor when hovering/dragging editable drawings and hand-hold ('grabbing') while dragging charts
    const uninstallCursorSupport = installVelaCursorSupport(chart);

    // Add 60fps canvas micro-animations (pop-in scale, click ripple, glow) to drawing selection handles
    const uninstallHandleHighlights = installVelaHandleHighlightSupport(chart);

    // Remove Vela's built-in scroll-to-latest button so only Sentinel's single Scroll-to-Present control renders
    disableVelaNativeScrollButton(chart);

    // Adaptive layout mode + default study pane sizing:
    // Vela creates study panes (like Dual RSI) asynchronously on first bar emit and fires `pane:changed`,
    // so we listen to `pane:changed` to apply mobile-only 50% RSI height reduction as soon as the pane mounts,
    // without overwriting manual user pane-separator drags.
    const sizedStudyPaneIds = new Set<string>();
    let isApplyingPaneWeights = false;
    const applyDefaultStudyPaneWeights = (forceAll = false) => {
      if (isApplyingPaneWeights) return;
      try {
        const isMobile = isMobileViewportWidth(window.innerWidth);
        const h = handlesRef.current;
        const updates = computeStudyPaneWeightUpdates({
          panes: chart.panes.list(),
          isMobile,
          sizedStudyPaneIds,
          rsiHandleId: h.rsi?.id,
          atrHandleId: h.atr?.id,
          forceAll,
        });
        if (updates.length === 0) return;
        isApplyingPaneWeights = true;
        try {
          for (const u of updates) {
            chart.panes.setHeightWeight(u.paneId, u.weight);
          }
        } finally {
          isApplyingPaneWeights = false;
        }
      } catch {
        isApplyingPaneWeights = false;
      }
    };
    applyDefaultPaneWeightsRef.current = applyDefaultStudyPaneWeights;
    const syncVelaPaneControls = () => {
      try {
        const next = chart.panes.list().length > 1;
        setHasVelaPaneControls((prev) => (prev === next ? prev : next));
      } catch {
        // Safe guard
      }
    };
    syncVelaPaneControls();
    const unsubPaneChanged = chart.on('pane:changed', () => {
      syncVelaPaneControls();
      applyDefaultStudyPaneWeights(false);
    });

    // Adaptive layout mode: desktop shows Vela's docked left toolbar; mobile uses fullscreen dialogs + MobileDrawingsSheet
    let lastLayoutIsMobile: boolean | null = null;
    const syncLayoutMode = () => {
      const isMobile = isMobileViewportWidth(window.innerWidth);
      const mode = isMobile ? 'mobile' : 'desktop';
      if (!isMobile) setPositionLongPressMenu(null);
      try {
        chart.renderer.setLayoutMode(mode);
        if (lastLayoutIsMobile !== isMobile) {
          const crossedBreakpoint = lastLayoutIsMobile !== null;
          lastLayoutIsMobile = isMobile;
          applyDefaultStudyPaneWeights(crossedBreakpoint);
        }
      } catch {
        // Safe guard
      }
    };
    syncLayoutMode();
    window.addEventListener('resize', syncLayoutMode);

    // Configure Vela native drawings: separate Long/Short toolbar, shortcuts, persisted favorites/snap/stay/defaults/templates, and Sentinel actions
    try {
      chart.drawings.setToolbar(buildSentinelVelaToolbarOption());
      chart.drawings.setToolShortcuts(VELA_TOOL_SHORTCUTS);
      chart.drawings.setFavorites(loadVelaFavorites());
      chart.drawings.setSnapMode(loadVelaSnapMode());
      chart.drawings.setStayMode(loadVelaStayMode());

      const defaultPositionProps = {
        props: {
          profitColor: '#2962FF',
          lossColor: '#787B86',
          accountBalance: 5000,
          riskPercent: 1,
        },
      };
      const savedDefaults = loadVelaToolDefaults();
      if (savedDefaults) {
        const mergedDefaults: Record<string, unknown> = { ...savedDefaults };
        const fallbackPos = mergedDefaults.position ?? defaultPositionProps;
        if (!mergedDefaults[VELA_LONG_POSITION_TYPE]) {
          mergedDefaults[VELA_LONG_POSITION_TYPE] = fallbackPos;
        }
        if (!mergedDefaults[VELA_SHORT_POSITION_TYPE]) {
          mergedDefaults[VELA_SHORT_POSITION_TYPE] = fallbackPos;
        }
        chart.drawings.setToolDefaults(mergedDefaults);
      } else {
        // Seed dark minimalist defaults for separate Long & Short position tools
        chart.drawings.setToolDefaults({
          position: defaultPositionProps,
          [VELA_LONG_POSITION_TYPE]: defaultPositionProps,
          [VELA_SHORT_POSITION_TYPE]: defaultPositionProps,
        });
      }

      const savedTemplates = loadVelaToolTemplates();
      if (savedTemplates) {
        lastTemplatesSigRef.current = JSON.stringify(savedTemplates);
        chart.drawings.setToolTemplates(savedTemplates);
      }

      // Restore per-symbol drawings immediately on mount
      const mountSym = normalizeDrawingSymbolKey(symbolRef.current);
      const initialDoc = loadVelaDrawingsDoc(mountSym);
      if (initialDoc) {
        const docToLoad = toPureVelaDrawingsDoc(
          autoLockRef.current ? enforceAutoLockOnDoc(initialDoc) : initialDoc
        );
        suppressDrawingPersistRef.current = true;
        try {
          chart.drawings.fromJSON(docToLoad);
        } finally {
          suppressDrawingPersistRef.current = false;
        }
        if (docToLoad !== initialDoc) {
          saveVelaDrawingsDoc(mountSym, docToLoad, { silent: true });
        }
      }
      activeChartSymbolRef.current = mountSym;
      restoredDrawingsSymbolRef.current = mountSym;
    } catch {
      // Safe guard
    }

    // Host-contributed actions on Vela's native selection toolbar & settings dialog
    chart.renderer.setDrawingActions((drawingId: string): DrawingActionView[] => {
      const drawing = chart.drawings.all().find((d) => d.id === drawingId);
      if (!drawing) return [];
      const actions: DrawingActionView[] = [];

      if (isVelaPositionType(drawing.type) && onTradeFromDrawingRef.current) {
        const setup = extractVelaPositionSetup(drawing);
        if (setup) {
          actions.push({
            id: 'sentinel-trade',
            icon: 'sentinel.trade',
            label: 'Send to Trade Panel',
            toolbar: true,
            settings: true,
            run: () => {
              void triggerHaptic('medium');
              try {
                chart.drawings.setTool(null);
                chart.drawings.setMode(null);
              } catch {
                // Safe guard
              }
              const refPx =
                tickerLastPriceRef.current ??
                klinesRef.current[klinesRef.current.length - 1]?.close ??
                0;
              const isLong = setup.side === 'Buy';
              const inferredOrderType: 'Limit' | 'Stop' =
                refPx > 0
                  ? isLong
                    ? setup.entryPrice > refPx * 1.0002
                      ? 'Stop'
                      : 'Limit'
                    : setup.entryPrice < refPx * 0.9998
                      ? 'Stop'
                      : 'Limit'
                  : 'Limit';
              const ps = priceScaleRef.current;
              onTradeFromDrawingRef.current?.({
                symbol: symbolRef.current,
                side: setup.side,
                orderType: inferredOrderType,
                entryPrice: Number(setup.entryPrice.toFixed(ps)),
                takeProfit: Number(setup.takeProfit.toFixed(ps)),
                stopLoss: Number(setup.stopLoss.toFixed(ps)),
                sourceDrawingId: drawing.id,
              });
            },
          });
        }
      }

      if (drawing.type === 'hline' && onCreateAlertRef.current) {
        const price = drawing.anchors[0]?.price;
        if (Number.isFinite(price) && price > 0) {
          actions.push({
            id: 'sentinel-alert',
            icon: 'sentinel.alert',
            label: 'Create Price Alert',
            toolbar: true,
            settings: true,
            run: () => {
              const refPx =
                tickerLastPriceRef.current ??
                klinesRef.current[klinesRef.current.length - 1]?.close ??
                price;
              const rect = container.getBoundingClientRect();
              const ps = priceScaleRef.current;
              setAlertDraft({
                x: Math.max(12 + toolbarGutterRef.current, Math.min((rect.width || 420) - 272, (rect.width || 420) / 2 - 130)),
                y: Math.max(48, Math.min((rect.height || 320) - 295, (rect.height || 320) / 2 - 100)),
                priceStr: price.toFixed(ps),
                conditionType: price >= refPx ? 'price_above' : 'price_below',
                frequency: 'once',
                channels: ['in_app', 'telegram', 'fcm'],
                note: '',
                saving: false,
              });
              void triggerHaptic('light');
            },
          });
        }
      }

      if (
        ((drawing.type as string) === 'box' ||
          (drawing.type as string) === 'rect' ||
          (drawing.type as string) === 'rectangle') &&
        onCreateAlertRef.current
      ) {
        const p0 = drawing.anchors[0]?.price;
        const p1 = drawing.anchors[1]?.price;
        if (Number.isFinite(p0) && Number.isFinite(p1) && p0 > 0 && p1 > 0) {
          const rectLow = Math.min(p0, p1);
          const rectHigh = Math.max(p0, p1);
          actions.push({
            id: 'sentinel-alert',
            icon: 'sentinel.alert',
            label: 'Create Alert',
            toolbar: true,
            settings: true,
            run: () => {
              const rect = container.getBoundingClientRect();
              const ps = priceScaleRef.current;
              setAlertDraft({
                x: Math.max(
                  12 + toolbarGutterRef.current,
                  Math.min((rect.width || 420) - 310, (rect.width || 420) / 2 - 148)
                ),
                y: Math.max(44, Math.min((rect.height || 360) - 360, (rect.height || 360) / 2 - 150)),
                priceStr: rectLow.toFixed(ps),
                upperPriceStr: rectHigh.toFixed(ps),
                sourceLabel: 'Rectangle',
                conditionType: 'rect_enter',
                frequency: 'once',
                channels: ['in_app', 'telegram', 'fcm'],
                note: '',
                saving: false,
              });
              void triggerHaptic('light');
            },
          });
        }
      }

      if (
        ((drawing.type as string) === 'trendline' ||
          (drawing.type as string) === 'ray' ||
          (drawing.type as string) === 'extendedline') &&
        onCreateAlertRef.current
      ) {
        const a0 = drawing.anchors[0];
        const a1 = drawing.anchors[1];
        if (
          a0 &&
          a1 &&
          Number.isFinite(a0.time) &&
          Number.isFinite(a0.price) &&
          a0.price > 0 &&
          Number.isFinite(a1.time) &&
          Number.isFinite(a1.price) &&
          a1.price > 0
        ) {
          const t1Ms = a0.time > 1e12 ? Math.round(a0.time) : Math.round(a0.time * 1000);
          const t2Ms = a1.time > 1e12 ? Math.round(a1.time) : Math.round(a1.time * 1000);
          const tlGeom: TrendlineAlertGeometry =
            t1Ms <= t2Ms
              ? {
                  t1Ms,
                  p1: a0.price,
                  t2Ms,
                  p2: a1.price,
                  extendLeft:
                    Boolean((drawing.style as { extendLeft?: boolean } | undefined)?.extendLeft) ||
                    (drawing.type as string) === 'extendedline',
                  extendRight: true,
                }
              : {
                  t1Ms: t2Ms,
                  p1: a1.price,
                  t2Ms: t1Ms,
                  p2: a0.price,
                  extendLeft:
                    Boolean((drawing.style as { extendLeft?: boolean } | undefined)?.extendLeft) ||
                    (drawing.type as string) === 'extendedline',
                  extendRight: true,
                };
          actions.push({
            id: 'sentinel-alert',
            icon: 'sentinel.alert',
            label: 'Create Alert',
            toolbar: true,
            settings: true,
            run: () => {
              const rect = container.getBoundingClientRect();
              const ps = priceScaleRef.current;
              setAlertDraft({
                x: Math.max(
                  12 + toolbarGutterRef.current,
                  Math.min((rect.width || 420) - 310, (rect.width || 420) / 2 - 148)
                ),
                y: Math.max(44, Math.min((rect.height || 360) - 360, (rect.height || 360) / 2 - 150)),
                priceStr: tlGeom.p1.toFixed(ps),
                upperPriceStr: tlGeom.p2.toFixed(ps),
                trendline: tlGeom,
                sourceLabel: (drawing.type as string) === 'ray' ? 'Ray' : 'Trendline',
                conditionType: 'trendline_cross',
                frequency: 'once',
                channels: ['in_app', 'telegram', 'fcm'],
                note: '',
                saving: false,
              });
              void triggerHaptic('light');
            },
          });
        }
      }

      const isTouchOrMobileViewport =
        typeof window !== 'undefined' &&
        (window.innerWidth < 1024 ||
          (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches));
      if (isTouchOrMobileViewport) {
        const isLocked = Boolean(drawing.locked);
        actions.push({
          id: 'sentinel-mobile-lock',
          icon: isLocked ? 'sentinel.unlock' : 'sentinel.lock',
          label: isLocked ? 'Unlock' : 'Lock',
          toolbar: false,
          settings: true,
          run: () => {
            try {
              chart.drawings.lock(drawing.id, !isLocked);
              const native = getVelaNativeRenderer(chart);
              native?.userDrawings?.popup?.close?.();
            } catch {
              // Safe guard
            }
            void triggerHaptic('light');
          },
        });
        actions.push({
          id: 'sentinel-mobile-delete',
          icon: 'sentinel.trash',
          label: isLocked ? 'Delete (Locked)' : 'Delete',
          toolbar: false,
          settings: true,
          run: () => {
            try {
              const native = getVelaNativeRenderer(chart);
              native?.userDrawings?.popup?.close?.();
            } catch {
              // Safe guard
            }
            const executeDelete = () => {
              try {
                if (isLocked) chart.drawings.lock(drawing.id, false);
                chart.drawings.remove(drawing.id);
                persistChartDrawings();
                emitDrawingUiState();
              } catch {
                // Safe guard
              }
              void triggerHaptic('medium');
            };
            if (isLocked) {
              setLockedDeleteConfirm({
                ids: [drawing.id],
                count: 1,
                onConfirm: executeDelete,
              });
              return;
            }
            executeDelete();
          },
        });
      }

      return actions;
    });

    // Observe Vela's --vela-toolbar-gutter CSS variable so left-anchored Sentinel HUD overlays & pointer x coordinates stay pixel-aligned
    const readToolbarGutter = () => {
      const raw = container.style.getPropertyValue('--vela-toolbar-gutter');
      const parsed = Number.parseFloat(raw);
      const px = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
      if (px !== toolbarGutterRef.current) {
        toolbarGutterRef.current = px;
        setToolbarGutterPx(px);
      }
    };
    readToolbarGutter();
    const gutterObserver = new MutationObserver(readToolbarGutter);
    gutterObserver.observe(container, { attributes: true, attributeFilter: ['style'] });

    // Subscribe to Vela native drawing lifecycle events for per-symbol persistence + App UI sync
    const persistCurrentDrawings = (allowEmpty = true) => {
      persistChartDrawings({ allowEmpty });
      emitDrawingUiState();
    };

    const drawingUnsubs: Array<() => void> = [
      chart.on('drawing:created', (ev) => {
        if (autoLockRef.current && ev?.id) {
          const created = chart.drawings.all().find((d) => d.id === ev.id);
          if (created && !created.locked) {
            chart.drawings.lock(ev.id, true);
          }
        }
        setDrawingsVersion((v) => v + 1);
        persistCurrentDrawings(false);
        syncSelectedPositionAxisTags(bridgeRef.current?.viewport ?? null);
      }),
      chart.on('drawing:edited', () => {
        persistCurrentDrawings(false);
        syncSelectedPositionAxisTags(bridgeRef.current?.viewport ?? null);
      }),
      chart.on('drawing:removed', () => {
        setDrawingsVersion((v) => v + 1);
        setPositionLongPressMenu((cur) => {
          if (!cur) return null;
          return chart.drawings.all().some((d) => d.id === cur.drawingId) ? cur : null;
        });
        persistCurrentDrawings();
        syncSelectedPositionAxisTags(bridgeRef.current?.viewport ?? null);
      }),
      chart.on('drawing:history', () => {
        setDrawingsVersion((v) => v + 1);
        persistCurrentDrawings();
        syncSelectedPositionAxisTags(bridgeRef.current?.viewport ?? null);
      }),
      chart.on('drawing:replaced', () => {
        selectedVelaIdsRef.current = [];
        setPositionLongPressMenu(null);
        setDrawingsVersion((v) => v + 1);
        emitDrawingUiState();
        syncSelectedPositionAxisTags(bridgeRef.current?.viewport ?? null);
      }),
      chart.on('drawing:selected', (ev) => {
        selectedVelaIdsRef.current = ev.ids ?? [];
        emitDrawingUiState();
        syncSelectedPositionAxisTags(bridgeRef.current?.viewport ?? null);
      }),
      chart.on('drawing:tool', () => {
        emitDrawingUiState();
      }),
      chart.on('drawing:mode', () => {
        emitDrawingUiState();
      }),
      chart.on('drawing:snap', (ev) => {
        saveVelaSnapMode(ev.mode);
        emitDrawingUiState();
      }),
      chart.on('drawing:stay', (ev) => {
        saveVelaStayMode(ev.on);
        emitDrawingUiState();
      }),
      chart.on('drawing:favorites', () => {
        saveVelaFavorites(chart.drawings.favorites());
        emitDrawingUiState();
      }),
      chart.on('drawing:defaults', () => {
        saveVelaToolDefaults(chart.drawings.toolDefaults());
      }),
      chart.on('drawing:templates', () => {
        if (suppressTemplatesBroadcastRef.current) return;
        const nextTemplates = mergeVelaToolTemplatesPreservingText(
          chart.drawings.toolTemplates(),
          loadVelaToolTemplates()
        );
        const nextSig = JSON.stringify(nextTemplates);
        if (nextSig === lastTemplatesSigRef.current) return;
        lastTemplatesSigRef.current = nextSig;
        saveVelaToolTemplates(nextTemplates);
        setMobileTemplatesRev((v) => v + 1);
        window.dispatchEvent(
          new CustomEvent('sentinel:vela-templates-updated', {
            detail: { paneId: bridgeIdRef.current, templates: nextTemplates },
          })
        );
      }),
    ];

    const onExternalTemplatesSync = (evt: Event) => {
      const custom = evt as CustomEvent<{
        paneId?: string;
        source?: string;
        templates?: VelaToolTemplatesMap;
      }>;
      if (custom.detail?.paneId && custom.detail.paneId === bridgeIdRef.current) return;
      const rawIncoming =
        custom.detail && 'templates' in custom.detail
          ? custom.detail.templates ?? {}
          : loadVelaToolTemplates() ?? {};
      const incoming = normalizeVelaToolTemplatesMap(rawIncoming);
      const incomingSig = JSON.stringify(incoming);
      setMobileTemplatesRev((v) => v + 1);
      if (incomingSig === lastTemplatesSigRef.current) return;
      lastTemplatesSigRef.current = incomingSig;
      suppressTemplatesBroadcastRef.current = true;
      try {
        chart.drawings.setToolTemplates(incoming);
      } catch {
        // Safe guard
      } finally {
        suppressTemplatesBroadcastRef.current = false;
      }
    };
    window.addEventListener('sentinel:vela-templates-updated', onExternalTemplatesSync);

    const onExternalAutoLockSync = (evt: Event) => {
      const custom = evt as CustomEvent<{ paneId?: string; autoLock?: boolean }>;
      if (
        custom.detail?.paneId === bridgeIdRef.current ||
        typeof custom.detail?.autoLock !== 'boolean'
      ) {
        return;
      }
      applyAutoLockState(custom.detail.autoLock, { broadcast: false, syncDrawings: true });
    };
    window.addEventListener('sentinel:vela-autolock-updated', onExternalAutoLockSync);

    const onExternalDrawingsDocSync = (evt: Event) => {
      const custom = evt as CustomEvent<{
        symbol?: string;
        doc?: Parameters<typeof saveVelaDrawingsDoc>[1];
        source?: string;
      }>;
      const incomingSym = normalizeDrawingSymbolKey(custom.detail?.symbol ?? '');
      const currentSym = normalizeDrawingSymbolKey(symbolRef.current);
      if (
        !custom.detail ||
        !incomingSym ||
        incomingSym !== currentSym
      ) {
        return;
      }
      if (symbolTransitionInFlightRef.current || activeChartSymbolRef.current !== currentSym) {
        pendingExternalDrawingsResyncRef.current = currentSym;
        return;
      }
      if (custom.detail.source === `pane:${bridgeIdRef.current}`) return;
      const incomingDoc = custom.detail.doc;
      if (!incomingDoc || !Array.isArray(incomingDoc.drawings)) return;
      const docToLoad = toPureVelaDrawingsDoc(
        autoLockRef.current ? enforceAutoLockOnDoc(incomingDoc) : incomingDoc
      );
      const currentJson = toPureVelaDrawingsDoc(chart.drawings.toJSON());
      if (JSON.stringify(currentJson.drawings) === JSON.stringify(docToLoad.drawings)) {
        activeChartSymbolRef.current = currentSym;
        restoredDrawingsSymbolRef.current = currentSym;
        return;
      }
      const prevSuppress = suppressDrawingPersistRef.current;
      suppressDrawingPersistRef.current = true;
      try {
        magicHiddenDrawingIdsRef.current.clear();
        chart.drawings.fromJSON(docToLoad);
        if (magicHiddenRef.current && docToLoad.drawings.length > 0) {
          const visIds = chart.drawings
            .all()
            .filter((d) => d.visible !== false)
            .map((d) => d.id);
          if (visIds.length > 0) {
            magicHiddenDrawingIdsRef.current = new Set(visIds);
            chart.drawings.updateMany(visIds.map((id) => ({ id, patch: { visible: false } })));
          }
        }
        activeChartSymbolRef.current = currentSym;
        restoredDrawingsSymbolRef.current = currentSym;
      } catch {
        // Safe guard
      } finally {
        suppressDrawingPersistRef.current = prevSuppress;
      }
      setDrawingsVersion((v) => v + 1);
      emitDrawingUiState(true);
      try {
        const native = getVelaNativeRenderer(chart);
        native?.userDrawings?.render?.();
        invalidateVelaScene(chart, 3);
      } catch {
        // Safe guard
      }
    };
    window.addEventListener(VELA_DRAWINGS_DOC_UPDATED_EVENT, onExternalDrawingsDocSync);

    chartRef.current = chart;

    // Mount persistent primary overlay native indicator (renders SMC, Volume Profile, Heatmap, Sessions, Volume, Guide Lines)
    handlesRef.current = {
      overlay: chart.addNativeIndicator('sentinel.overlay', {
        inputs: { bridgeId, version: 0 },
      }),
    };

    const scheduleViewportTick = () => {
      if (viewportTickRafRef.current !== null) return;
      viewportTickRafRef.current = requestAnimationFrame(() => {
        viewportTickRafRef.current = null;
        setViewportTick((t) => t + 1);
      });
    };
    scheduleViewportTickRef.current = scheduleViewportTick;

    // Sync autoScale badge state after Vela price-scale drag, wheel, or double-click reset
    const syncAutoScaleState = () => {
      if (temporarilyAutoScalingRef.current) return;
      try {
        const isAuto = Boolean(chart.renderer.get('autoScale'));
        autoScalePrefRef.current = isAuto;
        setAutoScale((prev) => (prev === isAuto ? prev : isAuto));
        if (
          shouldSyncViewportOverlays({
            hasTradePreview: Boolean(activeTradePreviewRef.current),
            priceAlertCount: symbolPriceAlertsRef.current.length,
            paperPositionCount: symbolPaperCountRef.current.positions,
            paperOrderCount: symbolPaperCountRef.current.orders,
          })
        ) {
          scheduleViewportTick();
        }
      } catch {
        // Safe guard if chart disposed
      }
    };

    const onContainerPointerDown = () => {
      if (mobileCrosshairRef.current || klinesRef.current.length === 0) return;
      userInteractedWithViewportRef.current = true;
    };

    const onContainerPointerUpOrCancel = () => {
      if (mobileCrosshairRef.current) return;
      syncAutoScaleState();
      scheduleAdaptiveAxisWidthSync(lastYBoundsRef.current);
      if (
        pendingLoadEarlierAfterDragRef.current &&
        !replayActiveRef.current &&
        !marketSwitchingRef.current &&
        hasMoreRef.current &&
        !loadingMoreRef.current
      ) {
        pendingLoadEarlierAfterDragRef.current = false;
        void loadEarlierRef.current();
      }
    };

    container.addEventListener('pointerdown', onContainerPointerDown, { passive: true });
    container.addEventListener('pointerup', onContainerPointerUpOrCancel, { passive: true });
    container.addEventListener('pointercancel', onContainerPointerUpOrCancel, { passive: true });
    container.addEventListener('dblclick', syncAutoScaleState, { passive: true });

    // Unified requestAnimationFrame-throttled update pipeline shared by pointermove, scroll, and wheel events.
    // Updates the price level panel's transform offset, the floating exact-price cursor hover label on the price scale,
    // desktop (+) quick-action button, and future-whitespace crosshair timestamp directly via DOM refs (`will-change: transform`)
    // without triggering full React component re-renders.
    const pointerHost = paneRootRef.current ?? container;

    const flushPriceScaleAndPointerSync = () => {
      pointerScrollRafRef.current = null;
      const vp = bridge.viewport;
      if (!vp) return;

      // Sync existing price level panel badges directly on the DOM during scroll/wheel without full React re-render
      syncDomOverlaysAfterRender(vp);

      const ev = lastPointerEventRef.current;
      if (!ev) return;

      const rect = container.getBoundingClientRect();
      const gutter = toolbarGutterRef.current;
      const x = ev.clientX - rect.left - gutter;
      const y = ev.clientY - rect.top;
      const rightW = vp.rightScaleWidth;
      const pane0H = vp.height;
      const futureEl = futureTimeElRef.current;
      const plusBtnEl = desktopPlusBtnRef.current;
      const priceHoverEl = priceScaleHoverLabelRef.current;

      const targetNode = ev.target;
      const targetEl =
        targetNode instanceof Element
          ? targetNode
          : targetNode instanceof Node
            ? targetNode.parentElement
            : null;
      const pointerOverVelaControl = Boolean(
        targetEl?.closest(
          '.vela-pc-btn, .vela-ind-ctl, .vela-ind-close, .vela-ind-fold, [data-vela-pane]'
        )
      );
      const pointerInPaneControlStrip =
        y >= 0 && y <= 36 && x >= vp.width - 116 && x <= vp.width + 4;
      const pointerOverPlusBtn = Boolean(
        !pointerOverVelaControl &&
          plusBtnEl &&
          ((targetNode instanceof Node &&
            (targetNode === plusBtnEl || plusBtnEl.contains(targetNode))) ||
            (typeof plusBtnEl.matches === 'function' && plusBtnEl.matches(':hover')))
      );
      isHoveringPlusBtnRef.current = pointerOverPlusBtn;

      const isIdleForPlus =
        !mobileCrosshairRef.current &&
        !priceAlertToolActiveRef.current &&
        activeVelaToolRef.current === null &&
        activeVelaModeRef.current === null &&
        !pointerOverVelaControl &&
        (!pointerInPaneControlStrip || plusMenuOpenRef.current);

      const yToPriceAt = (py: number) =>
        vp.coords.yToPrice(py + vp.bounds.top, vp.scale, vp.bounds);

      // Compute Vela-native right price-axis (+) button state across both the candle plot and the right price scale
      const plusState = computeVelaPlusButtonState({
        x,
        y,
        plotWidth: vp.width,
        plotHeight: pane0H,
        rightScaleWidth: rightW,
        isIdle: isIdleForPlus,
        isButtonHovered: pointerOverPlusBtn,
        isMenuOpen: plusMenuOpenRef.current,
        previous: crosshairHoverRef.current,
        yToPrice: yToPriceAt,
      });

      if (plusBtnEl) {
        if (plusState) {
          crosshairHoverRef.current = {
            price: plusState.price,
            y: plusState.y,
            rightScaleWidth: plusState.rightScaleWidth,
          };
          isNearPlusBtnRef.current = plusState.locked;
          plusBtnEl.style.display = 'flex';
          plusBtnEl.style.top = '0px';
          plusBtnEl.style.right = `${plusState.rightPx}px`;
          plusBtnEl.style.transform = `translate3d(0, ${plusState.translateY}px, 0)`;
          if (pointerOverPlusBtn) {
            getVelaNativeRenderer(chart)?.renderCrosshairLayer?.();
          }
        } else {
          isNearPlusBtnRef.current = false;
          plusBtnEl.style.display = 'none';
          crosshairHoverRef.current = null;
        }
      }

      // Check if cursor is hovering over the right price scale ("price level panel")
      const hoverLabel = computePriceScaleHoverLabel({
        x,
        y,
        plotWidth: vp.width,
        plotHeight: pane0H,
        rightScaleWidth: rightW,
        priceScale: priceScaleRef.current,
        yToPrice: yToPriceAt,
      });

      if (hoverLabel !== null) {
        if (priceHoverEl) {
          priceHoverEl.textContent = hoverLabel.formattedPrice;
          priceHoverEl.style.display = 'flex';
          priceHoverEl.style.width = `${hoverLabel.widthPx}px`;
          priceHoverEl.style.transform = `translate3d(0, ${hoverLabel.translateY}px, 0)`;
        }
        if (futureEl) futureEl.style.display = 'none';
        return;
      }

      if (priceHoverEl) {
        priceHoverEl.style.display = 'none';
      }

      if (x < 0 || y < 0 || x > vp.width) {
        if (futureEl) futureEl.style.display = 'none';
        if (!isHoveringAlertPillRef.current) {
          setHoveredAlertId((prev) => (prev === null ? prev : null));
        }
        if (hoveredVolumeBubbleIdRef.current !== null) {
          setHoveredVolumeBubble(null);
        }
        return;
      }

      if (!pointerOverVelaControl && y <= pane0H && renderedVolumeBubblesRef.current.length > 0) {
        let bestBubble: { x: number; y: number; r: number; bubble: VolumeBubblePoint } | null = null;
        let bestDist = Infinity;
        for (const item of renderedVolumeBubblesRef.current) {
          const d = Math.hypot(x - item.x, y - item.y);
          if (d <= item.r + 4 && d < bestDist) {
            bestDist = d;
            bestBubble = item;
          }
        }
        if (bestBubble) {
          if (hoveredVolumeBubbleIdRef.current !== bestBubble.bubble.id) {
            setHoveredVolumeBubble({
              x: bestBubble.x,
              y: bestBubble.y,
              bubble: bestBubble.bubble,
            });
          }
        } else if (hoveredVolumeBubbleIdRef.current !== null) {
          setHoveredVolumeBubble(null);
        }
      } else if (hoveredVolumeBubbleIdRef.current !== null) {
        setHoveredVolumeBubble(null);
      }

      const hoveredPrice = yToPriceAt(y);
      const hasValidPrice = Number.isFinite(hoveredPrice) && y <= pane0H;

      // Desktop proximity hover detection for Price, Rectangle & Trendline Alert lines
      if (hasValidPrice && symbolPriceAlertsRef.current.length > 0 && !isHoveringAlertPillRef.current) {
        let nearAlertId: string | null = null;
        let minDy = 12;
        const arrHover = klinesRef.current;
        let hoverTimeMs: number | null = null;
        if (arrHover.length > 0) {
          const logicalHover = vp.coords.xToLogical(x);
          if (Number.isFinite(logicalHover)) {
            const idxClamp = Math.max(0, Math.min(arrHover.length - 1, Math.round(logicalHover)));
            if (logicalHover <= arrHover.length - 1 && logicalHover >= 0) {
              hoverTimeMs = arrHover[idxClamp].time * 1000;
            } else if (logicalHover > arrHover.length - 1) {
              const futSec = projectFutureCrosshairTime(
                arrHover[arrHover.length - 1].time,
                arrHover.length - 1,
                logicalHover,
                intervalRef.current
              );
              if (futSec !== null) hoverTimeMs = futSec * 1000;
            }
          }
        }
        const nowMsHover = Date.now();
        for (const rule of symbolPriceAlertsRef.current) {
          if (isTrendlineAlertCondition(rule.conditionType) && rule.trendline) {
            const linePxAtCursor =
              hoverTimeMs !== null
                ? evaluateTrendlinePriceAt(rule.trendline, hoverTimeMs)
                : null;
            const linePxAtNow =
              evaluateTrendlinePriceAt(rule.trendline, nowMsHover) ?? rule.thresholdValue;
            for (const candPx of [linePxAtCursor, linePxAtNow]) {
              if (candPx !== null && Number.isFinite(candPx)) {
                const ayLine = vp.coords.priceToY(candPx, vp.scale, vp.bounds) - vp.bounds.top;
                if (Number.isFinite(ayLine)) {
                  const dyLine = Math.abs(y - ayLine);
                  if (dyLine <= minDy) {
                    minDy = dyLine;
                    nearAlertId = rule.id;
                  }
                }
              }
            }
            continue;
          }
          const ay = vp.coords.priceToY(rule.thresholdValue, vp.scale, vp.bounds) - vp.bounds.top;
          if (Number.isFinite(ay)) {
            const dy = Math.abs(y - ay);
            if (dy <= minDy) {
              minDy = dy;
              nearAlertId = rule.id;
            }
          }
          if (
            typeof rule.thresholdUpper === 'number' &&
            Number.isFinite(rule.thresholdUpper) &&
            rule.thresholdUpper > 0
          ) {
            const ayUpper =
              vp.coords.priceToY(rule.thresholdUpper, vp.scale, vp.bounds) - vp.bounds.top;
            if (Number.isFinite(ayUpper)) {
              const dyUpper = Math.abs(y - ayUpper);
              if (dyUpper <= minDy) {
                minDy = dyUpper;
                nearAlertId = rule.id;
              }
            }
          }
        }
        setHoveredAlertId((prev) => (prev === nearAlertId ? prev : nearAlertId));
      }

      // Project future crosshair timestamp when hovering right of the latest candle
      const arr = klinesRef.current;
      if (arr.length > 0) {
        const logical = vp.coords.xToLogical(x);
        const lastIdx = arr.length - 1;
        if (Number.isFinite(logical) && logical > lastIdx + 0.5) {
          const lastCandle = arr[lastIdx];
          const futureSec = projectFutureCrosshairTime(
            lastCandle.time,
            lastIdx,
            logical,
            intervalRef.current
          );
          if (futureEl && futureSec !== null) {
            const cfg = chartSettingsRef.current;
            futureEl.textContent = formatChartTimestampInTimezone(
              futureSec,
              cfg.symbol.timezone,
              {
                timeHoursFormat: cfg.scales.timeHoursFormat,
                dayOfWeek: true,
              }
            );
            futureEl.style.display = 'inline-flex';
            const chipW = futureEl.offsetWidth || 136;
            const snappedFutureX = vp.coords.logicalToX(Math.round(logical));
            const anchorX = Number.isFinite(snappedFutureX) ? snappedFutureX : x;
            const minLeft = gutter;
            const maxLeft = Math.max(gutter, gutter + vp.width - chipW);
            const chipLeft = Math.max(
              minLeft,
              Math.min(maxLeft, Math.round(gutter + anchorX - chipW / 2))
            );
            const chipTop = container.offsetTop + container.clientHeight - 21;
            futureEl.style.transform = `translate3d(${chipLeft}px, ${chipTop}px, 0)`;
          } else if (futureEl) {
            futureEl.style.display = 'none';
          }
        } else if (futureEl) {
          futureEl.style.display = 'none';
        }
      } else if (futureEl) {
        futureEl.style.display = 'none';
      }
    };

    const schedulePriceScaleAndPointerSync = () => {
      if (pointerScrollRafRef.current !== null) return;
      pointerScrollRafRef.current = requestAnimationFrame(flushPriceScaleAndPointerSync);
    };

    const onContainerPointerMove = (e: PointerEvent) => {
      lastPointerEventRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        target: e.target,
      };
      schedulePriceScaleAndPointerSync();
    };

    const onContainerWheelOrScroll = (e: Event) => {
      const targetEl = e.target instanceof Element ? e.target : null;
      const inPopup = Boolean(
        targetEl?.closest(
          '.vela-dpop, .vela-popover, .vela-dialog, [data-slot="popover"], [data-slot="dialog-content"]'
        )
      );
      if (e instanceof WheelEvent) {
        lastPointerEventRef.current = {
          clientX: e.clientX,
          clientY: e.clientY,
          target: e.target,
        };
        priceScaleScrollOffsetRef.current = Math.max(
          -24,
          Math.min(24, priceScaleScrollOffsetRef.current - e.deltaY * 0.08)
        );
        if (!inPopup && (Math.abs(e.deltaX) > 2 || (e.shiftKey && Math.abs(e.deltaY) > 2))) {
          const rect = container.getBoundingClientRect();
          const vp = bridge.viewport;
          const relX = e.clientX - rect.left - toolbarGutterRef.current;
          const onPlot = vp ? relX >= 0 && relX <= vp.width : true;
          if (onPlot) {
            userInteractedWithViewportRef.current = true;
          }
        }
      } else {
        const scrollTop = (e.target as HTMLElement | null)?.scrollTop ?? container.scrollTop ?? 0;
        priceScaleScrollOffsetRef.current = -scrollTop;
      }
      syncAutoScaleState();
      schedulePriceScaleAndPointerSync();
    };

    const onContainerPointerLeave = (e: PointerEvent) => {
      if (e.pointerType === 'touch' && pressedPlusTargetRef.current) {
        return;
      }
      lastPointerEventRef.current = null;
      const futureEl = futureTimeElRef.current;
      const plusBtnEl = desktopPlusBtnRef.current;
      const priceHoverEl = priceScaleHoverLabelRef.current;
      isHoveringPlusBtnRef.current = false;
      isNearPlusBtnRef.current = false;
      if (futureEl) futureEl.style.display = 'none';
      if (priceHoverEl) priceHoverEl.style.display = 'none';
      if (plusBtnEl && !plusMenuOpenRef.current) {
        plusBtnEl.style.display = 'none';
        crosshairHoverRef.current = null;
      }
      if (!isHoveringAlertPillRef.current) {
        setHoveredAlertId((prev) => (prev === null ? prev : null));
      }
    };

    container.addEventListener('wheel', onContainerWheelOrScroll, { passive: true });
    container.addEventListener('scroll', onContainerWheelOrScroll, { passive: true });
    pointerHost.addEventListener('scroll', onContainerWheelOrScroll, { passive: true });
    pointerHost.addEventListener('pointermove', onContainerPointerMove, { passive: true });
    pointerHost.addEventListener('pointerleave', onContainerPointerLeave, { passive: true });

    const resizeObserver = new ResizeObserver(() => {
      if (!containerRef.current || !chartRef.current) return;
      const { width, height } = containerRef.current.getBoundingClientRect();
      if (width > 0 && height > 0) {
        chartRef.current.resize();
        readToolbarGutter();
        scheduleViewportTick();
      }
    });
    resizeObserver.observe(container);

    const unsubViewport = chart.on('viewport:changed', () => {
      if (
        shouldSyncViewportOverlays({
          hasTradePreview: Boolean(activeTradePreviewRef.current),
          priceAlertCount: symbolPriceAlertsRef.current.length,
          paperPositionCount: symbolPaperCountRef.current.positions,
          paperOrderCount: symbolPaperCountRef.current.orders,
        })
      ) {
        scheduleViewportTick();
      }
      const total = klinesRef.current.length;
      const vp = bridge.viewport;
      const vis = vp ? vp.coords.visibleLogicalRange() : null;
      const viewingPast = total > 5 && vis !== null && vis.to < total - 2;
      setIsViewingPast((prev) => (prev === viewingPast ? prev : viewingPast));

      if (
        !replayActiveRef.current &&
        !marketSwitchingRef.current &&
        vis &&
        vis.from < 12 &&
        hasMoreRef.current &&
        !loadingMoreRef.current
      ) {
        if (isVelaChartDragging(chart)) {
          pendingLoadEarlierAfterDragRef.current = true;
        } else {
          void loadEarlierRef.current();
        }
      }
    });

    const unsubCrosshair = chart.renderer.onCrosshairMove((ev) => {
      if (isExternalCrosshairRef.current) return;
      // Skip full React component re-renders (`setHoverInfo`) on every bar crossed while actively panning/dragging
      const draggingNow = isVelaChartDragging(chart);

      crosshairPaneKindRef.current = ev.paneKind ?? null;

      if (ev.time === null) {
        hoveredCandleTimeRef.current = null;
        if (!draggingNow) {
          setHoverInfo((prev) => (prev === null ? prev : null));
        }
        if (curIndTickLevelActiveRef.current) {
          scheduleOverlayDraw();
        }
        if (isMultiPaneRef.current && syncCrosshairEnabledRef.current) {
          const prevB = lastBroadcastCrosshairRef.current;
          if (!prevB || prevB.time !== null || prevB.price !== null) {
            lastBroadcastCrosshairRef.current = { time: null, price: null };
            crosshairSyncBusRef.current?.publish({
              sourcePaneId: paneId,
              sourceSymbol: symbolRef.current,
              sourceInterval: intervalRef.current,
              time: null,
              price: null,
            });
          }
        }
        return;
      }

      const sec = Math.round(ev.time / 1000);
      hoveredCandleTimeRef.current = Number.isFinite(sec) ? sec : null;
      if (curIndTickLevelActiveRef.current) {
        scheduleOverlayDraw();
      }
      if (!draggingNow) {
        const arr = klinesRef.current;
        const found = findKlineByTime(arr, sec);
        const vp = bridge.viewport;
        const cx = vp ? vp.coords.timeToX(ev.time) : 0;
        const cy =
          vp && ev.price !== null && ev.paneKind !== 'study'
            ? vp.coords.priceToY(ev.price, vp.scale, vp.bounds) - vp.bounds.top
            : 0;

        if (found) {
          setHoverInfo((prev) =>
            prev && prev.candle.time === found.time && prev.candle.close === found.close
              ? prev
              : {
                  candle: found,
                  x: Number.isFinite(cx) ? cx : 0,
                  y: Number.isFinite(cy) ? cy : 0,
                }
          );
        } else {
          setHoverInfo((prev) => (prev === null ? prev : null));
        }
      }

      if (isMultiPaneRef.current && syncCrosshairEnabledRef.current) {
        const nextTime = Number.isFinite(sec) ? sec : null;
        const nextPrice =
          ev.paneKind !== 'study' && ev.price !== null && Number.isFinite(ev.price)
            ? ev.price
            : null;
        const prevB = lastBroadcastCrosshairRef.current;
        if (!prevB || prevB.time !== nextTime || prevB.price !== nextPrice) {
          lastBroadcastCrosshairRef.current = { time: nextTime, price: nextPrice };
          crosshairSyncBusRef.current?.publish({
            sourcePaneId: paneId,
            sourceSymbol: symbolRef.current,
            sourceInterval: intervalRef.current,
            time: nextTime,
            price: nextPrice,
          });
        }
      }
    });

    emitDrawingUiState();

    return () => {
      if (overlayRafRef.current !== null) {
        cancelAnimationFrame(overlayRafRef.current);
        overlayRafRef.current = null;
      }
      if (viewportTickRafRef.current !== null) {
        cancelAnimationFrame(viewportTickRafRef.current);
        viewportTickRafRef.current = null;
      }
      if (pointerScrollRafRef.current !== null) {
        cancelAnimationFrame(pointerScrollRafRef.current);
        pointerScrollRafRef.current = null;
      }
      if (adaptiveAxisRafRef.current !== null) {
        cancelAnimationFrame(adaptiveAxisRafRef.current);
        adaptiveAxisRafRef.current = null;
      }
      if (rsiPaneTopRafRef.current !== null) {
        cancelAnimationFrame(rsiPaneTopRafRef.current);
        rsiPaneTopRafRef.current = null;
      }
      lastRsiPaneTopPxRef.current = null;
      lastAdaptiveAxisWidthRef.current = null;
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      window.removeEventListener('resize', syncLayoutMode);
      gutterObserver.disconnect();
      container.removeEventListener('pointerdown', onContainerPointerDown);
      container.removeEventListener('pointerup', onContainerPointerUpOrCancel);
      container.removeEventListener('pointercancel', onContainerPointerUpOrCancel);
      container.removeEventListener('dblclick', syncAutoScaleState);
      container.removeEventListener('wheel', onContainerWheelOrScroll);
      container.removeEventListener('scroll', onContainerWheelOrScroll);
      pointerHost.removeEventListener('scroll', onContainerWheelOrScroll);
      pointerHost.removeEventListener('pointermove', onContainerPointerMove);
      pointerHost.removeEventListener('pointerleave', onContainerPointerLeave);
      scheduleViewportTickRef.current = () => {};
      if (smcPulseRafRef.current !== null) {
        cancelAnimationFrame(smcPulseRafRef.current);
        smcPulseRafRef.current = null;
      }
      if (tickerDrawingsRafRef.current !== null) {
        cancelAnimationFrame(tickerDrawingsRafRef.current);
        tickerDrawingsRafRef.current = null;
      }
      smcPulseMapRef.current.clear();
      if (fillFlashRafRef.current !== null) {
        cancelAnimationFrame(fillFlashRafRef.current);
        fillFlashRafRef.current = null;
      }
      orderFillFlashMapRef.current.clear();
      markerFillFlashMapRef.current.clear();
      resizeObserver.disconnect();
      applyDefaultPaneWeightsRef.current = () => {};
      unsubPaneChanged();
      unsubViewport();
      unsubCrosshair();
      window.removeEventListener('sentinel:vela-templates-updated', onExternalTemplatesSync);
      window.removeEventListener('sentinel:vela-autolock-updated', onExternalAutoLockSync);
      window.removeEventListener(VELA_DRAWINGS_DOC_UPDATED_EVENT, onExternalDrawingsDocSync);
      window.removeEventListener(VELA_TRENDLINE_ORTHO_EVENT, onExternalTrendlineOrthoSync);
      for (const unsub of drawingUnsubs) unsub();
      uninstallHandleHighlights();
      uninstallCursorSupport();
      uninstallSmoothDrag();
      uninstallDoubleTapGuard();
      trendlineOrthoSupport.uninstall();
      if (trendlineOrthoSupportRef.current === trendlineOrthoSupport) {
        trendlineOrthoSupportRef.current = null;
      }
      templateMenuSupport.uninstall();
      autoLockSupport.uninstall();
      if (autoLockSupportRef.current === autoLockSupport) {
        autoLockSupportRef.current = null;
      }
      uninstallTextDrawingFix();
      uninstallCrosshairSmoothing();
      chart.destroy();
      feed.destroy();
      unregisterVelaBridge(bridgeId);
      chartRef.current = null;
      feedRef.current = null;
      bridgeRef.current = null;
      priceAxisTicksHookRef.current = null;
      crosshairPaneKindRef.current = null;
      lastSyncedPrecisionRef.current = null;
      handlesRef.current = {};
    };
  }, [
    paneId,
    renderOverlayFrame,
    syncDomOverlaysAfterRender,
    syncRsiOverlayAfterRender,
    syncSelectedPositionAxisTags,
    syncDrawingHandleReadout,
    emitDrawingUiState,
    persistChartDrawings,
    applyAutoLockState,
    syncAdaptivePriceAxisWidth,
    scheduleAdaptiveAxisWidthSync,
  ]);

  // Show Vela's docked left drawing toolbar ONLY on the active, non-fullscreen pane
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    try {
      chart.drawings.showToolbar(isActive && !chartFullscreen);
    } catch {
      // Safe guard
    }
  }, [isActive, chartFullscreen]);

  // 1B. Live-apply TradingView-style Chart Settings & Chart Style (Canvas, Scales, Timezone, Crosshair, Candle Cosmetics) without remounting
  useEffect(() => {
    const chart = chartRef.current;
    const container = containerRef.current;
    if (!chart || !container) return;

    const { canvas, scales, symbol: symOpt } = chartSettings;
    const useUnifiedCountdownBadge = scales.showCountdown && !replayActive;

    if (canvas.bgType === 'gradient') {
      container.style.background = `linear-gradient(180deg, ${canvas.bgColor} 0%, ${canvas.bgColorBottom} 100%)`;
    } else {
      container.style.background = canvas.bgColor;
    }

    const velaPriceStyle =
      chartType === 'heikin_ashi'
        ? 'heikinashi'
        : chartType === 'bars'
          ? 'bars'
          : chartType === 'line'
            ? 'line'
            : chartType === 'area'
              ? 'area'
              : 'candles';

    const isVolCandles = chartType === 'volume_candles' || chartType === 'footprint';
    const isHollow = chartType === 'hollow';
    const upBody = isHollow ? canvas.bgColor : symOpt.bodyUpColor;

    chart.renderer.applyConfig({
      layout: {
        // Keep Vela layout background opaque so drawing dialogs, popovers, and canvas labels never turn transparent
        background: canvas.bgColor || '#000000',
        textColor: canvas.scaleTextColor,
        fontSize: canvas.scaleFontSize,
        fontFamily: "'Roboto Variable', sans-serif",
      },
      grid: {
        vertLines: {
          visible: canvas.showVertGrid,
          color: canvas.vertGridColor,
        },
        horzLines: {
          visible: canvas.showHorzGrid,
          color: canvas.horzGridColor,
        },
      },
      crosshair: {
        color: canvas.crosshairColor,
        width: 1,
        style:
          canvas.crosshairStyle === 'solid'
            ? 'solid'
            : canvas.crosshairStyle === 'dotted'
              ? 'dotted'
              : 'dashed',
        opacity: 0.75,
        labelBackground: '#161e2e',
      },
      priceScale: {
        borderColor: 'rgba(0, 0, 0, 0)',
        currentPriceLine: scales.showSymbolLastLine,
        priceLabel: !useUnifiedCountdownBadge,
        countdown: false,
        indicatorNameLabels: false,
        indicatorValueLabels: false,
      },
      margins: {
        top: Math.max(2, Math.min(40, Math.round(canvas.marginTopPct))),
        bottom: Math.max(4, Math.min(40, Math.round(canvas.marginBottomPct))),
        right: Math.max(2, Math.min(40, Math.round(canvas.rightOffsetBars))),
      },
      panes: {
        separatorColor: canvas.paneSeparatorColor,
      },
      timeScale: {
        timezone: symOpt.timezone || 'UTC',
      },
      candles: {
        upColor: upBody,
        downColor: symOpt.bodyDownColor,
        bodyVisible: isVolCandles ? false : symOpt.showBody,
        borderVisible: isVolCandles ? false : isHollow ? true : symOpt.showBorders,
        borderUpColor: symOpt.borderUpColor,
        borderDownColor: symOpt.borderDownColor,
        wickVisible: isVolCandles ? false : symOpt.showWick,
        wickUpColor: symOpt.wickUpColor,
        wickDownColor: symOpt.wickDownColor,
      },
      bars: {
        upColor: symOpt.bodyUpColor,
        downColor: symOpt.bodyDownColor,
      },
      line: {
        color: symOpt.bodyUpColor,
        width: 2,
      },
      area: {
        lineColor: symOpt.bodyUpColor,
        width: 2,
        topColor: 'rgba(90, 150, 255, 0.24)',
        bottomColor: 'rgba(90, 150, 255, 0.02)',
      },
      series: {
        style: velaPriceStyle,
      },
    });

    chart.renderer.set('priceStyle', velaPriceStyle);
    try {
      chart.setLocale({
        hourCycle: scales.timeHoursFormat === '12h' ? 'h12' : 'h23',
        formatters: {
          price: (value, ctx) =>
            formatVelaPriceSurface({
              value,
              priceScale: priceScaleRef.current,
              mode: ctx.mode,
              surface: ctx.surface,
              crosshairPaneKind: crosshairPaneKindRef.current,
              fallback: ctx.fallback,
            }),
          timeStamp: (ms, ctx) =>
            formatChartTimestampInTimezone(Math.round(ms / 1000), ctx.timeZone || symOpt.timezone || 'UTC', {
              timeHoursFormat: scales.timeHoursFormat,
              dayOfWeek: true,
              includeTime: ctx.withTime,
            }),
        },
      });
    } catch {
      // Safe guard
    }
    scheduleAdaptiveAxisWidthSync();
    scheduleOverlayDraw();
  }, [
    chartSettings,
    chartType,
    candleStyle.upColor,
    candleStyle.downColor,
    replayActive,
    scheduleOverlayDraw,
    scheduleAdaptiveAxisWidthSync,
  ]);

  // 1B-2. Immediately resync Vela precision, axis ticks, localization formatters & adaptive axis width when activeInstrument.priceScale or user precision updates
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const prev = lastSyncedPrecisionRef.current;
    if (prev && prev.priceScale === priceScale && prev.tickSize === tickSize) {
      return;
    }
    lastSyncedPrecisionRef.current = { priceScale, tickSize };

    feedRef.current?.setTickSize(tickSize);
    const native = getVelaNativeRenderer(chart);
    native?.setPricePrecision?.(tickSize);
    if (priceAxisTicksHookRef.current) {
      try {
        chart.renderer.set('priceAxisTicks', priceAxisTicksHookRef.current);
      } catch {
        // Safe guard
      }
    }
    const curCfg = chartSettingsRef.current;
    try {
      chart.setLocale({
        hourCycle: curCfg.scales.timeHoursFormat === '12h' ? 'h12' : 'h23',
        formatters: {
          price: (value, ctx) =>
            formatVelaPriceSurface({
              value,
              priceScale: priceScaleRef.current,
              mode: ctx.mode,
              surface: ctx.surface,
              crosshairPaneKind: crosshairPaneKindRef.current,
              fallback: ctx.fallback,
            }),
          timeStamp: (ms, ctx) =>
            formatChartTimestampInTimezone(
              Math.round(ms / 1000),
              ctx.timeZone || curCfg.symbol.timezone || 'UTC',
              {
                timeHoursFormat: curCfg.scales.timeHoursFormat,
                dayOfWeek: true,
                includeTime: ctx.withTime,
              }
            ),
        },
      });
    } catch {
      // Safe guard
    }
    try {
      native?.userDrawings?.render?.();
    } catch {
      // Safe guard
    }
    invalidateVelaScene(chart);
    syncAdaptivePriceAxisWidth(lastYBoundsRef.current);
    const vp = bridgeRef.current?.viewport;
    if (vp) {
      syncDomOverlaysAfterRender(vp);
    }
    scheduleOverlayDraw();
  }, [
    priceScale,
    tickSize,
    syncAdaptivePriceAxisWidth,
    syncDomOverlaysAfterRender,
    scheduleOverlayDraw,
  ]);

  // 1C. Handle Go to Specific Date / Custom Range navigation (auto-fetches Bybit historical klines if needed)
  useEffect(() => {
    if (!goToDateRequest || !isActive) return;
    const chart = chartRef.current;
    if (!chart) return;
    let cancelled = false;

    const navigate = async () => {
      const barSec = intervalToSeconds(intervalRef.current);
      const reqFrom = goToDateRequest.fromTimeSec ?? goToDateRequest.targetTimeSec;
      const reqTo = goToDateRequest.toTimeSec ?? goToDateRequest.targetTimeSec;
      const targetStart =
        goToDateRequest.mode === 'range'
          ? Math.min(reqFrom, reqTo)
          : goToDateRequest.targetTimeSec - barSec * 45;
      const targetEnd =
        goToDateRequest.mode === 'range'
          ? Math.max(reqFrom, reqTo)
          : goToDateRequest.targetTimeSec + barSec * 45;

      const currentArr = klinesRef.current;
      const earliestLoaded = currentArr.length > 0 ? currentArr[0].time : Infinity;

      if (targetStart < earliestLoaded) {
        setJumpingDate(true);
        try {
          const reqSym = symbolRef.current;
          const reqTf = intervalRef.current;
          const fetchEndMs = (targetEnd + barSec * 40) * 1000;
          const res = await fetchKlines({
            symbol: reqSym,
            interval: reqTf,
            limit: 300,
            end: fetchEndMs,
          });
          if (cancelled) return;
          if (res.klines.length > 0) {
            setKlineState((prev) => {
              if (prev.symbol !== reqSym || prev.interval !== reqTf) return prev;
              const merged = new Map<number, BybitKline>();
              for (const k of res.klines) merged.set(k.time, k);
              for (const k of prev.items) merged.set(k.time, k);
              return {
                symbol: reqSym,
                interval: reqTf,
                items: Array.from(merged.values()).sort((a, b) => a.time - b.time),
              };
            });
          }
        } catch {
          // Keep existing candles if Bybit historical fetch fails
        } finally {
          if (!cancelled) setJumpingDate(false);
        }
      }

      if (cancelled) return;
      setTimeout(() => {
        try {
          chart.setVisibleRange({
            from: targetStart * 1000,
            to: targetEnd * 1000,
          });
          scheduleOverlayDraw();
        } catch {
          // Safe guard if requested date is out of contract listing history
        }
      }, 90);
    };

    void navigate();
    return () => {
      cancelled = true;
    };
  }, [goToDateRequest, isActive, scheduleOverlayDraw]);

  const crosshairSyncBusRef = useRef<CrosshairSyncBus | undefined>(crosshairSyncBus);
  crosshairSyncBusRef.current = crosshairSyncBus;

  // Apply synced crosshair from sibling panes in multi-chart mode via zero-React-render bus
  useEffect(() => {
    if (!crosshairSyncBus) return;

    const applySyncedEvent = (event: CrosshairSyncEvent | null) => {
      const chart = chartRef.current;
      if (!chart) return;

      const resolved = resolveSyncedCrosshairTarget({
        event,
        targetPaneId: paneId,
        targetSymbol: symbolRef.current,
        targetInterval: intervalRef.current,
        targetKlines: klinesRef.current,
        syncEnabled: syncCrosshairEnabledRef.current,
      });

      if (resolved.isSelf) return;

      isExternalCrosshairRef.current = true;
      try {
        if (resolved.shouldClear || resolved.timeMs === null) {
          chart.renderer.setExternalCrosshair(null, null);
          setHoverInfo((prev) => (prev === null ? prev : null));
        } else {
          chart.renderer.setExternalCrosshair(resolved.timeMs, resolved.price);
          if (resolved.matchedCandle) {
            const matched = resolved.matchedCandle;
            setHoverInfo((prev) =>
              prev && prev.candle.time === matched.time && prev.candle.close === matched.close
                ? prev
                : { candle: matched, x: 0, y: 0 }
            );
          }
        }
      } catch {
        // Safe guard if timestamp not in this pane's range
      } finally {
        isExternalCrosshairRef.current = false;
      }
    };

    const unsub = crosshairSyncBus.subscribe(applySyncedEvent);
    const existing = crosshairSyncBus.getLastEvent();
    if (existing) {
      applySyncedEvent(existing);
    }

    return unsub;
  }, [crosshairSyncBus, paneId]);

  // Immediately clear any external crosshair overlay when crosshair sync is toggled OFF
  useEffect(() => {
    if (syncCrosshairEnabled) return;
    const chart = chartRef.current;
    if (!chart) return;
    isExternalCrosshairRef.current = true;
    try {
      chart.renderer.setExternalCrosshair(null, null);
      setHoverInfo((prev) => (prev === null ? prev : null));
    } catch {
      // Safe guard
    } finally {
      isExternalCrosshairRef.current = false;
    }
  }, [syncCrosshairEnabled]);

  // Deterministically swap per-symbol Vela drawings BEFORE Effect 2 & Effect 5B trigger async market loads
  useEffect(() => {
    const chart = chartRef.current;
    const nextSym = normalizeDrawingSymbolKey(symbol);
    if (!chart || !nextSym) return;
    const prevSym = activeChartSymbolRef.current;
    if (prevSym === nextSym) return;

    try {
      const native = getVelaNativeRenderer(chart) as {
        userDrawings?: {
          textEditor?: unknown;
          finishTextEditor?: (commit: boolean) => void;
        };
      } | null;
      const ud = native?.userDrawings;
      if (ud?.textEditor && typeof ud.finishTextEditor === 'function' && prevSym) {
        const prevSuppress = suppressDrawingPersistRef.current;
        suppressDrawingPersistRef.current = true;
        try {
          ud.finishTextEditor(true);
        } finally {
          suppressDrawingPersistRef.current = prevSuppress;
        }
        const prevDoc = toPureVelaDrawingsDoc(chart.drawings.toJSON());
        if (Array.isArray(prevDoc.drawings) && prevDoc.drawings.length > 0) {
          const normalizedPrevDoc =
            magicHiddenRef.current && magicHiddenDrawingIdsRef.current.size > 0
              ? {
                  ...prevDoc,
                  drawings: prevDoc.drawings.map((d) =>
                    magicHiddenDrawingIdsRef.current.has(d.id) ? { ...d, visible: true } : d
                  ),
                }
              : prevDoc;
          const storedPrevDoc = loadVelaDrawingsDoc(prevSym);
          const changedFromStorage =
            !storedPrevDoc ||
            JSON.stringify(toPureVelaDrawingsDoc(storedPrevDoc).drawings) !==
              JSON.stringify(normalizedPrevDoc.drawings);
          if (changedFromStorage) {
            saveVelaDrawingsDoc(prevSym, normalizedPrevDoc, {
              source: `pane:${bridgeIdRef.current}`,
            });
          }
        }
      }
    } catch {
      // Safe guard
    }

    symbolTransitionInFlightRef.current = true;
    try {
      applySymbolDrawingsToChart(chart, nextSym);
    } finally {
      symbolTransitionInFlightRef.current = false;
    }
    if (pendingExternalDrawingsResyncRef.current === nextSym) {
      pendingExternalDrawingsResyncRef.current = '';
      symbolTransitionInFlightRef.current = true;
      try {
        applySymbolDrawingsToChart(chart, nextSym);
      } finally {
        symbolTransitionInFlightRef.current = false;
      }
    }
  }, [symbol, applySymbolDrawingsToChart]);

  // 2. Fetch initial Bybit V5 historical klines when symbol or timeframe changes (only pre-hydrating genuinely fresh cache; stale caches remain strictly offline-only fallback)
  useEffect(() => {
    let cancelled = false;
    marketSwitchingRef.current = true;
    temporarilyAutoScalingRef.current = true;
    pendingInitialWsBarsRef.current = { symbol, interval, items: [] };

    const freshCached = readFreshCachedKlines(symbol, interval);
    if (freshCached.length > 0) {
      initialLoadPendingRef.current = false;
      setKlineState({ symbol, interval, items: freshCached });
      setLoading(false);
    } else {
      initialLoadPendingRef.current = true;
      setKlineState({ symbol, interval, items: EMPTY_KLINES });
      setLoading(true);
    }
    setError(null);
    setIsViewingPast(false);
    // Temporarily enable autoScale while the new symbol/timeframe frames its full present swing; Effect 5B locks it back OFF after setMarket resolves
    chartRef.current?.renderer.set('autoScale', true);
    nextEndMsRef.current = null;
    hasMoreRef.current = false;
    pendingLoadEarlierAfterDragRef.current = false;
    userInteractedWithViewportRef.current = false;
    lastSyncedMetaRef.current = {
      symbol: '',
      interval,
      count: 0,
      firstTime: 0,
      lastTime: 0,
    };

    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const maxRetries = 4;

    const loadInitialKlines = (attempt: number) => {
      fetchKlines({ symbol, interval, limit: 500 })
        .then((res) => {
          if (cancelled) return;
          initialLoadPendingRef.current = false;
          setError(null);
          const bufferedWs =
            pendingInitialWsBarsRef.current.symbol === symbol &&
            pendingInitialWsBarsRef.current.interval === interval
              ? pendingInitialWsBarsRef.current.items
              : [];
          pendingInitialWsBarsRef.current = { symbol, interval, items: [] };

          // Force Effect 5B to perform a full feed.setSnapshot replacement over any offline cache
          // even when firstTime/lastTime match on higher timeframes (15m/1H/4H/1D), while preserving
          // symbol identity so an active user drag started on cached bars is never snapped back.
          const keepSymbolForActiveDrag =
            freshCached.length > 0 &&
            (userInteractedWithViewportRef.current || isVelaChartDragging(chartRef.current));
          lastSyncedMetaRef.current = {
            symbol: keepSymbolForActiveDrag ? symbol : '',
            interval,
            count: keepSymbolForActiveDrag ? Math.max(1, klinesRef.current.length) : 0,
            firstTime: 0,
            lastTime: 0,
          };
          setKlineState((prev) => {
            const merged = new Map<number, BybitKline>();
            for (const k of res.klines) merged.set(k.time, k);
            const newestRestTime = res.klines.length > 0 ? res.klines[res.klines.length - 1].time : 0;
            for (const k of bufferedWs) {
              if (k.time >= newestRestTime) merged.set(k.time, k);
            }
            if (prev.symbol === symbol && prev.interval === interval && prev.items.length > 0) {
              for (const k of prev.items) {
                if (k.time > newestRestTime) merged.set(k.time, k);
              }
            }
            const nextItems = Array.from(merged.values()).sort((a, b) => a.time - b.time);
            writeCachedKlines(symbol, interval, nextItems);
            return { symbol, interval, items: nextItems };
          });
          nextEndMsRef.current = res.nextEndMs;
          hasMoreRef.current = res.hasMore;
          setLoading(false);
        })
        .catch((err) => {
          if (cancelled) return;
          if (attempt < maxRetries) {
            const delayMs = [2_000, 4_000, 7_000, 12_000][attempt] ?? 5_000;
            retryTimer = setTimeout(() => {
              if (!cancelled) loadInitialKlines(attempt + 1);
            }, delayMs);
            return;
          }
          initialLoadPendingRef.current = false;
          if (freshCached.length === 0) {
            const offlineFallback = readCachedKlines(symbol, interval);
            if (offlineFallback.length > 0) {
              setKlineState({ symbol, interval, items: offlineFallback });
            } else {
              setError(err instanceof Error ? err.message : 'Failed to load Bybit perpetual klines');
            }
          }
          setLoading(false);
        });
    };

    loadInitialKlines(0);

    return () => {
      cancelled = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
    };
  }, [symbol, interval]);

  // Infinite scroll-back pagination loader
  const loadEarlierHistory = useCallback(async () => {
    const endMs = nextEndMsRef.current;
    if (!endMs || loadingMoreRef.current || !hasMoreRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);

    const reqSym = symbolRef.current;
    const reqTf = intervalRef.current;

    try {
      const res = await fetchKlines({ symbol: reqSym, interval: reqTf, limit: 200, end: endMs });
      if (symbolRef.current !== reqSym || intervalRef.current !== reqTf) return;

      nextEndMsRef.current = res.nextEndMs;
      hasMoreRef.current = res.hasMore;
      setKlineState((prev) => {
        if (prev.symbol !== reqSym || prev.interval !== reqTf) return prev;
        const merged = new Map<number, BybitKline>();
        for (const k of res.klines) merged.set(k.time, k);
        for (const k of prev.items) merged.set(k.time, k);
        return {
          symbol: reqSym,
          interval: reqTf,
          items: Array.from(merged.values()).sort((a, b) => a.time - b.time),
        };
      });
    } catch {
      // Keep current candles intact on transient scroll-back error
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, []);

  const loadEarlierRef = useRef(loadEarlierHistory);
  loadEarlierRef.current = loadEarlierHistory;

  // 3. Subscribe to real-time Bybit V5 kline & ticker WebSocket updates + live bar watchdog (paused while Replay is active)
  useEffect(() => {
    if (!wsClient) return;
    const topic = `kline.${interval}.${symbol}`;
    wsClient.subscribe([topic]);

    const applyIncomingKlines = (reqSym: string, reqTf: BybitInterval, incoming: BybitKline[]) => {
      if (incoming.length === 0) return;
      if (initialLoadPendingRef.current && klinesRef.current.length === 0) {
        const buf =
          pendingInitialWsBarsRef.current.symbol === reqSym &&
          pendingInitialWsBarsRef.current.interval === reqTf
            ? pendingInitialWsBarsRef.current.items
            : [];
        pendingInitialWsBarsRef.current = {
          symbol: reqSym,
          interval: reqTf,
          items: [...buf, ...incoming],
        };
        return;
      }

      // 60fps fast-path: push live unconfirmed updates to the current forming bar directly
      // to Vela's canvas feed without triggering full React indicator recomputes on every tick.
      const curItems = klinesRef.current;
      const curLast = curItems.length > 0 ? curItems[curItems.length - 1] : null;
      if (incoming.length === 1 && curLast) {
        const bar = incoming[0];
        if (!bar.confirm && bar.time === curLast.time) {
          const prevPending =
            pendingLiveKlineRef.current &&
            pendingLiveKlineRef.current.symbol === reqSym &&
            pendingLiveKlineRef.current.interval === reqTf &&
            pendingLiveKlineRef.current.bar.time === bar.time
              ? pendingLiveKlineRef.current.bar
              : curLast;
          if (
            prevPending.close === bar.close &&
            prevPending.high === bar.high &&
            prevPending.low === bar.low &&
            prevPending.open === bar.open &&
            prevPending.volume === bar.volume &&
            prevPending.turnover === bar.turnover
          ) {
            return;
          }
          try {
            feedRef.current?.pushBar(bar);
          } catch {
            // Safe guard
          }
          if (countdownPriceTextRef.current) {
            countdownPriceTextRef.current.textContent = formatPrice(
              bar.close,
              priceScaleRef.current
            );
          }
          scheduleOverlayDraw();
          pendingLiveKlineRef.current = { symbol: reqSym, interval: reqTf, bar };
          if (!liveTickCommitTimerRef.current) {
            liveTickCommitTimerRef.current = setTimeout(() => {
              liveTickCommitTimerRef.current = null;
              flushPendingLiveKline();
            }, 500);
          }
          return;
        }
      }

      // Confirmed candle close, new UTC bucket, or historical backfill -> commit immediately
      if (liveTickCommitTimerRef.current) {
        clearTimeout(liveTickCommitTimerRef.current);
        liveTickCommitTimerRef.current = null;
      }
      pendingLiveKlineRef.current = null;

      setKlineState((prev) => {
        if (prev.symbol !== reqSym || prev.interval !== reqTf) return prev;
        const items = prev.items;
        if (items.length === 0) {
          return {
            symbol: reqSym,
            interval: reqTf,
            items: [...incoming].sort((a, b) => a.time - b.time),
          };
        }
        let next = items;
        let mutated = false;
        for (const bar of incoming) {
          const last = next[next.length - 1];
          if (bar.time === last.time) {
            if (
              last.close !== bar.close ||
              last.high !== bar.high ||
              last.low !== bar.low ||
              last.open !== bar.open ||
              last.volume !== bar.volume ||
              last.confirm !== bar.confirm
            ) {
              if (!mutated) {
                next = next.slice();
                mutated = true;
              }
              next[next.length - 1] = bar;
            }
          } else if (bar.time > last.time) {
            if (!mutated) {
              next = next.slice();
              mutated = true;
            }
            next.push(bar);
          } else {
            // If a synthetic unconfirmed trailing bar fell inside the same UTC period as an
            // authoritative exchange bar, drop the misaligned synthetic bar and replace it.
            if (
              !last.confirm &&
              getUtcBarStartSeconds(last.time, reqTf) === bar.time &&
              last.time !== bar.time
            ) {
              if (!mutated) {
                next = next.slice();
                mutated = true;
              }
              next[next.length - 1] = bar;
              continue;
            }
            // Backfill recent closed bar (e.g. previous candle confirmation)
            const idx = next.findIndex((k) => k.time === bar.time);
            if (idx >= 0) {
              const prevBar = next[idx];
              if (
                prevBar.close !== bar.close ||
                prevBar.high !== bar.high ||
                prevBar.low !== bar.low ||
                prevBar.open !== bar.open ||
                prevBar.volume !== bar.volume
              ) {
                if (!mutated) {
                  next = next.slice();
                  mutated = true;
                }
                next[idx] = bar;
              }
            }
          }
        }
        return mutated ? { symbol: reqSym, interval: reqTf, items: next } : prev;
      });
    };

    const flushPendingLiveKline = () => {
      const pending = pendingLiveKlineRef.current;
      if (!pending) return;
      if (isVelaChartDragging(chartRef.current)) {
        if (!liveTickCommitTimerRef.current) {
          liveTickCommitTimerRef.current = setTimeout(() => {
            liveTickCommitTimerRef.current = null;
            flushPendingLiveKline();
          }, 200);
        }
        return;
      }
      pendingLiveKlineRef.current = null;
      const { symbol: reqSym, interval: reqTf, bar } = pending;
      setKlineState((prev) => {
        if (prev.symbol !== reqSym || prev.interval !== reqTf || prev.items.length === 0) {
          return prev;
        }
        const items = prev.items;
        const last = items[items.length - 1];
        if (bar.time !== last.time) {
          return prev;
        }
        if (
          last.close === bar.close &&
          last.high === bar.high &&
          last.low === bar.low &&
          last.open === bar.open &&
          last.volume === bar.volume &&
          last.turnover === bar.turnover &&
          last.confirm === bar.confirm
        ) {
          return prev;
        }
        const copy = items.slice(0, -1);
        copy.push(bar);
        return { symbol: reqSym, interval: reqTf, items: copy };
      });
    };

    const syncLivePriceTick = (reqSym: string, reqTf: BybitInterval, px: number) => {
      if (typeof px !== 'number' || !Number.isFinite(px) || px <= 0) return;
      const nowSec = Math.floor(Date.now() / 1000);
      const currentBucketSec = getUtcBarStartSeconds(nowSec, reqTf);

      const curItems = klinesRef.current;
      const curLast = curItems.length > 0 ? curItems[curItems.length - 1] : null;
      if (curLast) {
        const nextOpenSec = getUtcBarCloseSeconds(curLast.time, reqTf);
        const maxSyntheticOpenSec = getUtcBarCloseSeconds(nextOpenSec, reqTf);
        if (currentBucketSec >= nextOpenSec && currentBucketSec <= maxSyntheticOpenSec) {
          if (liveTickCommitTimerRef.current) {
            clearTimeout(liveTickCommitTimerRef.current);
            liveTickCommitTimerRef.current = null;
          }
          pendingLiveKlineRef.current = null;
          setKlineState((prev) => {
            if (prev.symbol !== reqSym || prev.interval !== reqTf || prev.items.length === 0) {
              return prev;
            }
            const items = prev.items;
            const last = items[items.length - 1];
            const prevNextOpen = getUtcBarCloseSeconds(last.time, reqTf);
            const prevMaxSynth = getUtcBarCloseSeconds(prevNextOpen, reqTf);
            if (currentBucketSec >= prevNextOpen && currentBucketSec <= prevMaxSynth) {
              const openPx = last.close;
              const newBar: BybitKline = {
                startTimeMs: currentBucketSec * 1000,
                time: currentBucketSec,
                open: openPx,
                high: Math.max(openPx, px),
                low: Math.min(openPx, px),
                close: px,
                volume: 0,
                turnover: 0,
                confirm: false,
              };
              return { symbol: reqSym, interval: reqTf, items: [...items, newBar] };
            }
            return prev;
          });
          return;
        }

        // Fast-path 60fps canvas + axis price update without triggering React indicator recompute storm
        const baseBar =
          pendingLiveKlineRef.current &&
          pendingLiveKlineRef.current.symbol === reqSym &&
          pendingLiveKlineRef.current.interval === reqTf &&
          pendingLiveKlineRef.current.bar.time === curLast.time
            ? pendingLiveKlineRef.current.bar
            : curLast;
        if (baseBar.close === px && px <= baseBar.high && px >= baseBar.low) {
          return;
        }
        const updatedLast: BybitKline = {
          ...baseBar,
          close: px,
          high: Math.max(baseBar.high, px),
          low: Math.min(baseBar.low, px),
        };
        try {
          feedRef.current?.pushBar(updatedLast);
        } catch {
          // Safe guard
        }
        if (countdownPriceTextRef.current) {
          countdownPriceTextRef.current.textContent = formatPrice(px, priceScaleRef.current);
        }
        scheduleOverlayDraw();

        pendingLiveKlineRef.current = { symbol: reqSym, interval: reqTf, bar: updatedLast };
        if (!liveTickCommitTimerRef.current) {
          liveTickCommitTimerRef.current = setTimeout(() => {
            liveTickCommitTimerRef.current = null;
            flushPendingLiveKline();
          }, 500);
        }
        return;
      }
    };

    const unsub = wsClient.onMessage((msg) => {
      if (replayActiveRef.current) return;
      const reqSym = symbolRef.current;
      const reqTf = intervalRef.current;

      if (msg.type === 'kline') {
        if (msg.symbol !== reqSym || msg.interval !== reqTf) return;
        lastLiveWsKlineAtRef.current = {
          symbol: reqSym,
          interval: reqTf,
          atMs: typeof performance !== 'undefined' ? performance.now() : Date.now(),
        };
        applyIncomingKlines(reqSym, reqTf, [msg.data]);
        return;
      }

      // Real-time sub-second price tick sync from live ticker stream so the forming candle
      // moves smoothly on every trade even between kline snapshots.
      if (msg.type === 'ticker' && msg.symbol === reqSym) {
        const px = msg.data.lastPrice;
        if (typeof px === 'number' && Number.isFinite(px) && px > 0) {
          syncLivePriceTick(reqSym, reqTf, px);
        }
      }
    });

    // Adaptive live candle sync: fast 1.5s backfill directly from Bybit when WS klines lag,
    // backing off to 10s when falling back through the Render proxy (or up to 30s on errors)
    // and pausing completely while the tab is hidden.
    let backfillInFlight = false;
    let lastResubscribeAt = 0;
    let lastBackfillAttemptAt = 0;
    let lastBackfillSource: 'direct' | 'proxy' = 'direct';
    let consecutiveBackfillErrors = 0;
    const watchdogTimer = setInterval(() => {
      if (replayActiveRef.current || backfillInFlight || initialLoadPendingRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const reqSym = symbolRef.current;
      const reqTf = intervalRef.current;
      const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const lastWs = lastLiveWsKlineAtRef.current;
      const elapsedSinceWs =
        lastWs && lastWs.symbol === reqSym && lastWs.interval === reqTf
          ? nowPerf - lastWs.atMs
          : Number.POSITIVE_INFINITY;

      const currentItems = klinesRef.current;
      const lastBar = currentItems.length > 0 ? currentItems[currentItems.length - 1] : null;
      const nowSec = Date.now() / 1000;
      const boundaryOverdue = Boolean(
        lastBar && nowSec >= getUtcBarCloseSeconds(lastBar.time, reqTf) + 0.5
      );

      if (elapsedSinceWs > 1_000 || boundaryOverdue) {
        const usingProxy =
          lastBackfillSource === 'proxy' || getBybitMarketFallbackState().inFallback;
        const baseBackoffMs = usingProxy ? 10_000 : 1_500;
        const minGapMs =
          consecutiveBackfillErrors > 0
            ? Math.min(30_000, baseBackoffMs * Math.pow(2, Math.min(consecutiveBackfillErrors, 4)))
            : baseBackoffMs;
        if (lastBackfillAttemptAt > 0 && nowPerf - lastBackfillAttemptAt < minGapMs) {
          return;
        }
        if (elapsedSinceWs > 10_000 && nowPerf - lastResubscribeAt > 15_000) {
          lastResubscribeAt = nowPerf;
          wsClient.resubscribe([`kline.${reqTf}.${reqSym}`]);
        }
        backfillInFlight = true;
        lastBackfillAttemptAt = nowPerf;
        fetchKlines({ symbol: reqSym, interval: reqTf, limit: 3 })
          .then((res) => {
            if (res.source === 'proxy' || res.source === 'direct') {
              lastBackfillSource = res.source;
            }
            consecutiveBackfillErrors = 0;
            if (symbolRef.current !== reqSym || intervalRef.current !== reqTf) return;
            applyIncomingKlines(reqSym, reqTf, res.klines);
          })
          .catch(() => {
            consecutiveBackfillErrors += 1;
          })
          .finally(() => {
            backfillInFlight = false;
          });
      }
    }, 1_000);

    return () => {
      if (liveTickCommitTimerRef.current) {
        clearTimeout(liveTickCommitTimerRef.current);
        liveTickCommitTimerRef.current = null;
      }
      pendingLiveKlineRef.current = null;
      clearInterval(watchdogTimer);
      unsub();
      wsClient.unsubscribe([topic]);
    };
  }, [wsClient, symbol, interval]);

  // 3B. Subscribe to real-time Bybit V5 publicTrade tape + backfill recent trades when Footprint OR Tick-Level Delta is active
  const curIndTickLevelActiveRef = useRef(Boolean(indicators.tickLevel));
  curIndTickLevelActiveRef.current = Boolean(indicators.tickLevel);
  const wantsTickTape =
    !isCryptocapUsdtD(symbol) &&
    (chartType === 'footprint' || Boolean(indicators.tickLevel));

  useEffect(() => {
    if (!wantsTickTape) return;
    let cancelled = false;
    const reqSym = symbol;

    void fetchRecentTrades(reqSym, 1000)
      .then((trades) => {
        if (cancelled || symbolRef.current !== reqSym || trades.length === 0) return;
        const added = sharedFootprintStore.ingestTrades(trades, tickSizeRef.current);
        if (added > 0) {
          scheduleOverlayDraw();
        }
      })
      .catch(() => {});

    if (!wsClient) {
      return () => {
        cancelled = true;
      };
    }

    const tradeTopic = `publicTrade.${reqSym}`;
    wsClient.subscribe([tradeTopic]);
    const unsubTrade = wsClient.onMessage((msg) => {
      if (replayActiveRef.current) return;
      if (msg.type === 'trade' && msg.symbol === symbolRef.current) {
        const added = sharedFootprintStore.ingestTrades(msg.data, tickSizeRef.current);
        if (added > 0) {
          scheduleOverlayDraw();
        }
      }
    });

    return () => {
      cancelled = true;
      unsubTrade();
      wsClient.unsubscribe([tradeTopic]);
    };
  }, [wsClient, symbol, wantsTickTape, scheduleOverlayDraw]);

  // 3A. Sync forming candle close/high/low directly to the 60fps Vela canvas whenever parent ticker prop updates.
  // Only trigger a React state update when a new UTC candle bucket rolls over.
  useEffect(() => {
    if (replayActiveRef.current) return;
    const px = ticker?.lastPrice;
    if (typeof px !== 'number' || !Number.isFinite(px) || px <= 0) return;
    const reqSym = symbolRef.current;
    const reqTf = intervalRef.current;
    const nowSec = Math.floor(Date.now() / 1000);
    const currentBucketSec = getUtcBarStartSeconds(nowSec, reqTf);

    const curItems = klinesRef.current;
    const curLast = curItems.length > 0 ? curItems[curItems.length - 1] : null;
    if (curLast) {
      const nextOpenSec = getUtcBarCloseSeconds(curLast.time, reqTf);
      const maxSyntheticOpenSec = getUtcBarCloseSeconds(nextOpenSec, reqTf);
      if (currentBucketSec >= nextOpenSec && currentBucketSec <= maxSyntheticOpenSec) {
        setKlineState((prev) => {
          if (prev.symbol !== reqSym || prev.interval !== reqTf || prev.items.length === 0) {
            return prev;
          }
          const items = prev.items;
          const last = items[items.length - 1];
          const prevNextOpen = getUtcBarCloseSeconds(last.time, reqTf);
          const prevMaxSynth = getUtcBarCloseSeconds(prevNextOpen, reqTf);
          if (currentBucketSec >= prevNextOpen && currentBucketSec <= prevMaxSynth) {
            const openPx = last.close;
            const newBar: BybitKline = {
              startTimeMs: currentBucketSec * 1000,
              time: currentBucketSec,
              open: openPx,
              high: Math.max(openPx, px),
              low: Math.min(openPx, px),
              close: px,
              volume: 0,
              turnover: 0,
              confirm: false,
            };
            return { symbol: reqSym, interval: reqTf, items: [...items, newBar] };
          }
          return prev;
        });
      } else if (curLast.close !== px || px > curLast.high || px < curLast.low) {
        const updatedLast: BybitKline = {
          ...curLast,
          close: px,
          high: Math.max(curLast.high, px),
          low: Math.min(curLast.low, px),
        };
        try {
          feedRef.current?.pushBar(updatedLast);
        } catch {
          // Safe guard
        }
        if (countdownPriceTextRef.current) {
          countdownPriceTextRef.current.textContent = formatPrice(px, priceScaleRef.current);
        }
      }
    }

    // Coalesced 60fps repaint of Long/Short position diagonal arrow & PnL pills whenever ticker price ticks
    const chart = chartRef.current;
    if (chart && !isVelaChartDragging(chart)) {
      const native = getVelaNativeRenderer(chart);
      const drawings = native?.userDrawings?.drawings;
      if (
        Array.isArray(drawings) &&
        drawings.some((d) => d && d.visible !== false && isVelaPositionType(typeof d.type === 'string' ? d.type : null))
      ) {
        if (tickerDrawingsRafRef.current === null) {
          tickerDrawingsRafRef.current = window.requestAnimationFrame(() => {
            tickerDrawingsRafRef.current = null;
            try {
              native?.userDrawings?.render?.();
            } catch {
              // Safe guard
            }
          });
        }
      }
    }
  }, [ticker?.lastPrice]);

  // 3B. Detect newly formed Market Structure Changes when viewing a high-timeframe chart updated via WS
  useEffect(() => {
    const scopeKey = `${symbol}:${interval}:${replayActive ? 'R' : 'L'}`;
    if (prevSmcBreakStateRef.current.scopeKey !== scopeKey) {
      prevSmcBreakStateRef.current = { scopeKey, ids: new Set(), seeded: false };
      smcPulseMapRef.current.clear();
    }

    if (!smcResult || !indicators.smc.enabled) return;

    const currentIds = new Set(smcResult.structureBreaks.map((b) => b.id));
    if (!prevSmcBreakStateRef.current.seeded) {
      prevSmcBreakStateRef.current = { scopeKey, ids: currentIds, seeded: true };
      return;
    }

    const prevIds = prevSmcBreakStateRef.current.ids;
    prevSmcBreakStateRef.current.ids = currentIds;

    if (replayActive || loadingMoreRef.current || !isHighTimeframe(interval)) return;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const lastWs = lastLiveWsKlineAtRef.current;
    if (
      !lastWs ||
      lastWs.symbol !== symbol ||
      lastWs.interval !== interval ||
      nowMs - lastWs.atMs > 6_000
    ) {
      return;
    }

    const closedBars = closedSmcKlinesRef.current;
    const latestCandleTimeSec = closedBars.length > 0 ? closedBars[closedBars.length - 1].time : 0;
    const added = detectNewLiveStructureBreaks({
      prevIds,
      currentBreaks: smcResult.structureBreaks,
      latestCandleTimeSec,
      intervalSec: intervalToSeconds(interval),
    });
    if (added.length > 0) {
      triggerSmcStructurePulse(
        added.map((b) => b.id),
        interval,
        added[added.length - 1].direction
      );
    }
  }, [smcResult, symbol, interval, replayActive, indicators.smc.enabled, triggerSmcStructurePulse]);

  // 4. Fetch real Bybit D/W/M period levels (standalone PD/PW/PM indicator) and MTF SMC trend biases ONLY when enabled
  const periodLevelsEnabled = normalizePeriodLevelsConfig(indicators.periodLevels, indicators.smc).enabled;
  useEffect(() => {
    setPeriodLevels((prev) => (prev.length === 0 ? prev : []));
    setMtfBias((prev) => (Object.keys(prev).length === 0 ? prev : {}));
    const showPeriod = !magicHidden && periodLevelsEnabled && !hiddenIndicatorKeys.has('periodLevels');
    const showMtf = indicators.smc.enabled && indicators.smc.showMtfTable;
    if (!showPeriod && !showMtf) return;
    let cancelled = false;
    htfBuffersRef.current = {
      symbol,
      klinesByTf: { '60': [], '240': [], D: [] },
      breakIdsByTf: { '60': null, '240': null, D: null },
      lastCheckAt: { '60': 0, '240': 0, D: 0 },
    };

    const loadStaggered = async () => {
      const dLimit = showMtf ? 250 : 5;
      const dRes = await fetchKlines({ symbol, interval: 'D', limit: dLimit }).catch(() => null);
      if (cancelled) return;

      const [wRes, mRes] = showPeriod
        ? await Promise.all([
            fetchKlines({ symbol, interval: 'W', limit: 5 }).catch(() => null),
            fetchKlines({ symbol, interval: 'M', limit: 5 }).catch(() => null),
          ])
        : [null, null];
      if (cancelled) return;

      if (showPeriod) {
        setPeriodLevels(
          extractPeriodLevels({
            daily: dRes?.klines,
            weekly: wRes?.klines,
            monthly: mRes?.klines,
          })
        );
      }

      if (!showMtf) return;

      const m15Res = await fetchKlines({ symbol, interval: '15', limit: 250 }).catch(() => null);
      if (cancelled) return;
      const h1Res = await fetchKlines({ symbol, interval: '60', limit: 250 }).catch(() => null);
      if (cancelled) return;
      const h4Res = await fetchKlines({ symbol, interval: '240', limit: 250 }).catch(() => null);
      if (cancelled) return;

      const closedM15 = m15Res ? filterClosedSmcKlines(m15Res.klines, '15') : null;
      const closedH1 = h1Res ? filterClosedSmcKlines(h1Res.klines, '60') : null;
      const closedH4 = h4Res ? filterClosedSmcKlines(h4Res.klines, '240') : null;
      const closedD = dRes ? filterClosedSmcKlines(dRes.klines, 'D') : null;

      const h1Smc = closedH1 ? computeSmcAnalysis(closedH1) : null;
      const h4Smc = closedH4 ? computeSmcAnalysis(closedH4) : null;
      const dSmc = closedD ? computeSmcAnalysis(closedD) : null;

      const sigOf = (bars: BybitKline[] | null) => {
        if (!bars || bars.length === 0) return '';
        const last = bars[bars.length - 1];
        return `${bars.length}:${last.time}:${last.close}`;
      };
      lastHtfClosedSigRef.current = {
        '60': sigOf(closedH1),
        '240': sigOf(closedH4),
        D: sigOf(closedD),
      };

      htfBuffersRef.current = {
        symbol,
        klinesByTf: {
          '60': h1Res?.klines ?? [],
          '240': h4Res?.klines ?? [],
          D: dRes?.klines ?? [],
        },
        breakIdsByTf: {
          '60': h1Smc ? new Set(h1Smc.structureBreaks.map((b) => b.id)) : null,
          '240': h4Smc ? new Set(h4Smc.structureBreaks.map((b) => b.id)) : null,
          D: dSmc ? new Set(dSmc.structureBreaks.map((b) => b.id)) : null,
        },
        lastCheckAt: { '60': 0, '240': 0, D: 0 },
      };

      setMtfBias({
        '15': closedM15 ? computeSmcAnalysis(closedM15).bias : 'Neutral',
        '60': h1Smc ? h1Smc.bias : 'Neutral',
        '240': h4Smc ? h4Smc.bias : 'Neutral',
        D: dSmc ? dSmc.bias : 'Neutral',
      });
    };

    void loadStaggered();

    return () => {
      cancelled = true;
    };
  }, [
    symbol,
    magicHidden,
    periodLevelsEnabled,
    hiddenIndicatorKeys,
    indicators.smc.enabled,
    indicators.smc.showMtfTable,
  ]);

  useEffect(() => {
    scheduleOverlayDraw();
  }, [periodLevels, indicators.periodLevels, scheduleOverlayDraw]);

  // 4A. Fetch Higher Timeframe (HTF) candle independent of SMC so it is visible on the default chart view
  const htfHidden = hiddenIndicatorKeys.has('htf');
  useEffect(() => {
    const showHtf =
      !magicHidden &&
      indicators.smc.showHtfCandle !== false &&
      !htfHidden;
    if (!showHtf) return;

    const spec = resolveAutoHtfInterval(interval, indicators.smc.htfManualTf);
    let cancelled = false;
    let lastRolloverFetchAt = 0;

    const checkRollover = () => {
      const store = htfCandleBarsRef.current;
      const bars =
        store.symbol === symbol && store.tf === spec.tf ? store.bars : EMPTY_KLINES;
      const livePx =
        tickerLastPriceRef.current ??
        klinesRef.current[klinesRef.current.length - 1]?.close ??
        null;
      const nowMs = Date.now();
      const state = computeLiveHtfCandleState(bars, klinesRef.current, spec, livePx, nowMs);
      if (state && state.timeLeftMs === 0 && nowMs - lastRolloverFetchAt > 5_000) {
        lastRolloverFetchAt = nowMs;
        void loadHtfBar();
      }
    };

    const loadHtfBar = async () => {
      lastRolloverFetchAt = Date.now();
      if (
        (spec.tf === '60' || spec.tf === '240' || spec.tf === 'D') &&
        htfBuffersRef.current.symbol === symbol &&
        htfBuffersRef.current.klinesByTf[spec.tf].length > 0 &&
        (htfCandleBarsRef.current.symbol !== symbol || htfCandleBarsRef.current.tf !== spec.tf)
      ) {
        htfCandleBarsRef.current = {
          symbol,
          tf: spec.tf,
          bars: htfBuffersRef.current.klinesByTf[spec.tf].slice(-3),
        };
        htfCandleStateCacheRef.current.key = '';
        scheduleOverlayDraw();
      }

      const res = await fetchKlines({ symbol, interval: spec.tf, limit: 3 }).catch(() => null);
      if (cancelled || !res || res.klines.length === 0) return;
      htfCandleBarsRef.current = {
        symbol,
        tf: spec.tf,
        bars: res.klines,
      };
      htfCandleStateCacheRef.current.key = '';
      scheduleOverlayDraw();
    };

    const handleResumeBackfill = () => {
      if (document.visibilityState === 'visible') {
        const nowMs = Date.now();
        if (nowMs - lastRolloverFetchAt < 15_000) return;
        lastRolloverFetchAt = nowMs;
        void loadHtfBar();
      }
    };

    void loadHtfBar();
    const timer = window.setInterval(checkRollover, 5_000);
    window.addEventListener('online', handleResumeBackfill);
    document.addEventListener('visibilitychange', handleResumeBackfill);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('online', handleResumeBackfill);
      document.removeEventListener('visibilitychange', handleResumeBackfill);
    };
  }, [
    symbol,
    interval,
    magicHidden,
    indicators.smc.showHtfCandle,
    indicators.smc.htfManualTf,
    htfHidden,
    scheduleOverlayDraw,
  ]);

  // 4B. Listen for high-timeframe WebSocket events (extra HTF kline streams ONLY when MTF Trend Table is enabled)
  useEffect(() => {
    if (!wsClient || !indicators.smc.enabled) return;
    const extraHtfIntervals = indicators.smc.showMtfTable
      ? (['60', '240', 'D'] as const).filter((tf) => tf !== interval)
      : [];
    const extraTopics = extraHtfIntervals.map((tf) => `kline.${tf}.${symbol}`);
    if (extraTopics.length > 0) {
      wsClient.subscribe(extraTopics);
    }

    const unsub = wsClient.onMessage((msg) => {
      if (replayActiveRef.current || !indicatorsRef.current.smc.enabled) return;

      if (msg.type === 'alert_triggered') {
        const curSym = symbolRef.current;
        const matchesSym =
          msg.log.symbol === curSym ||
          (Array.isArray(msg.log.symbols) && msg.log.symbols.includes(curSym));
        if (!matchesSym || !isSmcStructureChangeAlert(msg.log)) return;

        const currentBreaks = smcResultRef.current?.structureBreaks ?? [];
        const matchedIds = findMatchingStructureBreakIds({
          structureBreaks: currentBreaks,
          smcConfig: indicatorsRef.current.smc,
          eventIds: msg.log.eventIds,
          direction: msg.log.direction,
          message: msg.log.message,
        });
        if (matchedIds.length > 0) {
          triggerSmcStructurePulse(
            matchedIds,
            msg.log.timeframe ?? '1H',
            msg.log.direction === 'bearish' ? 'bear' : 'bull'
          );
        }
        return;
      }

      if (
        indicatorsRef.current.smc.showMtfTable &&
        msg.type === 'kline' &&
        msg.symbol === symbolRef.current &&
        (msg.interval === '60' || msg.interval === '240' || msg.interval === 'D') &&
        msg.interval !== intervalRef.current
      ) {
        const tf = msg.interval;
        const store = htfBuffersRef.current;
        if (store.symbol !== msg.symbol) return;
        const buf = store.klinesByTf[tf];
        if (!buf || buf.length < 20) return;

        const last = buf[buf.length - 1];
        if (last.time === msg.data.time) {
          buf[buf.length - 1] = msg.data;
        } else if (msg.data.time > last.time) {
          buf.push(msg.data);
          if (buf.length > 260) buf.shift();
        } else {
          return;
        }

        // Strictly evaluate MTF SMC structure on confirmed/closed candles only (no repainting, no main-thread tick storm)
        const closedBuf = filterClosedSmcKlines(buf, tf);
        const lastClosed = closedBuf.length > 0 ? closedBuf[closedBuf.length - 1] : null;
        const closedSig = lastClosed ? `${closedBuf.length}:${lastClosed.time}:${lastClosed.close}` : '';
        if (!closedSig || closedSig === lastHtfClosedSigRef.current[tf]) return;
        lastHtfClosedSigRef.current[tf] = closedSig;

        const prevIds = store.breakIdsByTf[tf];
        const analysis = computeSmcAnalysis(closedBuf);
        const nextIds = new Set(analysis.structureBreaks.map((b) => b.id));
        store.breakIdsByTf[tf] = nextIds;

        setMtfBias((prev) =>
          prev[tf] === analysis.bias ? prev : { ...prev, [tf]: analysis.bias }
        );

        if (!prevIds) return;
        const latestCandleTimeSec = lastClosed?.time ?? 0;
        const newBreaks = detectNewLiveStructureBreaks({
          prevIds,
          currentBreaks: analysis.structureBreaks,
          latestCandleTimeSec,
          intervalSec: intervalToSeconds(tf),
        });
        if (newBreaks.length === 0) return;

        const latestHtfBreak = newBreaks[newBreaks.length - 1];
        const syntheticEventId =
          latestHtfBreak.tier === 'swing'
            ? latestHtfBreak.kind === 'CHoCH'
              ? 'swing_choch'
              : 'swing_bos'
            : latestHtfBreak.kind === 'CHoCH'
              ? 'internal_choch'
              : 'internal_bos';

        const matchedIds = findMatchingStructureBreakIds({
          structureBreaks: smcResultRef.current?.structureBreaks ?? [],
          smcConfig: indicatorsRef.current.smc,
          eventIds: [syntheticEventId],
          direction: latestHtfBreak.direction === 'bull' ? 'bullish' : 'bearish',
        });
        if (matchedIds.length > 0) {
          triggerSmcStructurePulse(matchedIds, tf, latestHtfBreak.direction);
        }
      }
    });

    return () => {
      unsub();
      if (extraTopics.length > 0) {
        wsClient.unsubscribe(extraTopics);
      }
    };
  }, [
    wsClient,
    symbol,
    interval,
    indicators.smc.enabled,
    indicators.smc.showMtfTable,
    triggerSmcStructurePulse,
  ]);

  // Stable key for enabled custom scripts so native indicator syncs cleanly when scripts change
  const enabledScriptsKey = useMemo(
    () =>
      customScripts
        .filter((s) => s.enabled)
        .map((s) => `${s.id}:${s.updatedAt}`)
        .join('|'),
    [customScripts]
  );

  const vbConfig = useMemo(
    () => normalizeVolumeBubblesConfig(indicators.volumeBubbles),
    [indicators.volumeBubbles]
  );
  vbConfigRef.current = vbConfig;

  const vbData = useVolumeBubblesData({
    symbol,
    chartInterval: interval,
    chartKlines: displayedKlines,
    config: vbConfig,
    replayActive,
  });

  const volumeBubblesResult = useMemo<VolumeBubblesResult>(() => {
    if (!vbConfig.enabled || displayedKlines.length === 0) {
      return {
        bubbles: [],
        ltfInterval: vbData.ltfInterval,
        cumVolume: 0,
        noVolumeData: false,
        anyDeltaAvailable: false,
      };
    }
    return computeVolumeBubbles({
      chartKlines: displayedKlines,
      ltfKlines: vbData.ltfKlines,
      chartInterval: interval,
      config: vbConfig,
    });
  }, [vbConfig, displayedKlines, vbData.ltfKlines, vbData.ltfInterval, interval]);
  volumeBubblesResultRef.current = volumeBubblesResult;

  // 5A. STRUCTURAL Native Indicator Mount/Unmount Effect — mounts/removes Vela native indicators cleanly without ever destroying primary candles
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const bridgeId = bridgeIdRef.current;
    const h = handlesRef.current;

    let structuralChanged = false;
    const syncHandle = (
      key: Exclude<keyof VelaIndicatorHandles, 'overlay'>,
      enabled: boolean,
      nativeType: string,
      extraInputs?: Record<string, string | number | boolean>
    ) => {
      const existing = h[key];
      if (enabled && !existing) {
        h[key] = chart.addNativeIndicator(nativeType, {
          inputs: { bridgeId, version: indicatorVersionRef.current, ...extraInputs },
        });
        structuralChanged = true;
      } else if (!enabled && existing) {
        try {
          existing.remove();
        } catch {
          // Ignore already removed handle
        }
        delete h[key];
        structuralChanged = true;
      }
    };

    const showInd = !magicHidden;
    const hiddenKeys = hiddenIndicatorKeysRef.current;
    const rsiHidden = hiddenKeys.has('rsi');
    syncHandle('ema20', showInd && indicators.ema20, 'sentinel.ema', {
      key: 'ema20',
      color: indicatorStyles.ema20.color,
      width: indicatorStyles.ema20.lineWidth,
    });
    syncHandle('ema50', showInd && indicators.ema50, 'sentinel.ema', {
      key: 'ema50',
      color: indicatorStyles.ema50.color,
      width: indicatorStyles.ema50.lineWidth,
    });
    syncHandle('ema200', showInd && indicators.ema200, 'sentinel.ema', {
      key: 'ema200',
      color: indicatorStyles.ema200.color,
      width: indicatorStyles.ema200.lineWidth,
    });
    syncHandle('sma50', showInd && indicators.sma50, 'sentinel.sma', {
      color: indicatorStyles.sma50.color,
      width: indicatorStyles.sma50.lineWidth,
    });
    syncHandle('vwap', showInd && indicators.vwap, 'sentinel.vwap', {
      color: indicatorStyles.vwap.color,
      width: indicatorStyles.vwap.lineWidth,
    });
    syncHandle('bb', showInd && indicators.bb, 'sentinel.bb', {
      upperColor: indicatorStyles.bb.upperColor,
      middleColor: indicatorStyles.bb.middleColor,
      lowerColor: indicatorStyles.bb.lowerColor,
      width: indicatorStyles.bb.lineWidth,
    });
    syncHandle('custom', showInd && enabledScriptsKey.length > 0, 'sentinel.custom');
    syncHandle('rsi', showInd && indicators.rsi && !rsiHidden, 'sentinel.dual-rsi');
    syncHandle('macd', showInd && indicators.macd, 'sentinel.macd', {
      macdColor: indicatorStyles.macd.macdColor,
      signalColor: indicatorStyles.macd.signalColor,
      macdWidth: indicatorStyles.macd.macdLineWidth,
      signalWidth: indicatorStyles.macd.signalLineWidth,
      histUpColor: indicatorStyles.macd.histUpColor,
      histDownColor: indicatorStyles.macd.histDownColor,
    });
    syncHandle('atr', showInd && indicators.atr, 'sentinel.atr', {
      color: indicatorStyles.atr.color,
      width: indicatorStyles.atr.lineWidth,
    });

    // Apply per-indicator individual visibility flags to mounted Vela native handles
    const handleVisibilityPairs: ReadonlyArray<
      readonly [Exclude<keyof VelaIndicatorHandles, 'overlay'>, boolean]
    > = [
      ['ema20', !hiddenKeys.has('ema20_50') && !hiddenKeys.has('ema20')],
      ['ema50', !hiddenKeys.has('ema20_50') && !hiddenKeys.has('ema50')],
      ['ema200', !hiddenKeys.has('ema200')],
      ['sma50', !hiddenKeys.has('sma50')],
      ['vwap', !hiddenKeys.has('vwap')],
      ['bb', !hiddenKeys.has('bb')],
      ['rsi', !hiddenKeys.has('rsi')],
      ['macd', !hiddenKeys.has('macd')],
      ['atr', !hiddenKeys.has('atr')],
    ];
    for (const [hk, visible] of handleVisibilityPairs) {
      const handle = h[hk];
      if (!handle) continue;
      try {
        handle.setVisible(visible);
      } catch {
        // Ignore stale handle
      }
    }

    if (!showInd || !indicators.rsi || rsiHidden) {
      lastRsiPaneTopPxRef.current = null;
      if (rsiPaneTopRafRef.current !== null) {
        cancelAnimationFrame(rsiPaneTopRafRef.current);
        rsiPaneTopRafRef.current = null;
      }
      setRsiPaneTopPx((prev) => (prev === null ? prev : null));
      if (rsi1AxisTagRef.current) rsi1AxisTagRef.current.style.display = 'none';
      if (rsi2AxisTagRef.current) rsi2AxisTagRef.current.style.display = 'none';
    }

    const prevHidden = prevSyncedHiddenKeysRef.current;
    const hiddenKeysChanged =
      prevHidden !== hiddenIndicatorKeys &&
      (prevHidden.size !== hiddenIndicatorKeys.size ||
        Array.from(hiddenIndicatorKeys).some((k) => !prevHidden.has(k)));
    if (hiddenKeysChanged) {
      prevSyncedHiddenKeysRef.current = hiddenIndicatorKeys;
      if (h.custom) {
        indicatorVersionRef.current += 1;
        try {
          h.custom.setInputs({
            bridgeId: bridgeIdRef.current,
            version: indicatorVersionRef.current,
          });
        } catch {
          // Ignore stale custom handle
        }
      }
      invalidateVelaScene(chart);
    }

    // Balance price vs newly mounted study pane height weights cleanly (mobile RSI panel default height is 50% of desktop)
    applyDefaultPaneWeightsRef.current(false);

    if (structuralChanged) {
      setSeriesVersion((v) => v + 1);
    }
    scheduleOverlayDraw();
  }, [
    magicHidden,
    indicators.volume,
    indicators.ema20,
    indicators.ema50,
    indicators.ema200,
    indicators.sma50,
    indicators.vwap,
    indicators.bb,
    indicators.rsi,
    indicators.macd,
    indicators.atr,
    indicatorStyles,
    enabledScriptsKey,
    hiddenIndicatorKeys,
    scheduleOverlayDraw,
  ]);

  // Repaint SMC canvas overlay immediately whenever SMC visibility, opacity, or color settings change
  useEffect(() => {
    scheduleOverlayDraw();
  }, [indicators.smc, scheduleOverlayDraw]);

  // Repaint Volume Bubbles canvas overlay immediately & kick off entry scaling animation when data or settings change
  useEffect(() => {
    const enterMap = vbBubbleEnterAtRef.current;
    if (!vbConfig.enabled || volumeBubblesResult.bubbles.length === 0) {
      enterMap.clear();
      vbHoverAnimRef.current.clear();
      vbNeedsAnimRef.current = false;
      if (vbAnimRafRef.current !== null) {
        cancelAnimationFrame(vbAnimRafRef.current);
        vbAnimRafRef.current = null;
      }
      scheduleOverlayDraw();
      return;
    }
    const liveIds = new Set(volumeBubblesResult.bubbles.map((b) => b.id));
    for (const id of enterMap.keys()) {
      if (!liveIds.has(id)) enterMap.delete(id);
    }
    ensureVbAnimationLoop();
  }, [volumeBubblesResult, vbConfig, scheduleOverlayDraw, ensureVbAnimationLoop]);

  // Smoothly animate hover lift & expanding pulse ring (both on enter and exit)
  useEffect(() => {
    if (!vbConfig.enabled) return;
    ensureVbAnimationLoop();
  }, [hoveredVolumeBubble, vbConfig.enabled, ensureVbAnimationLoop]);

  // Cleanup Volume Bubbles animation RAF on unmount
  useEffect(() => {
    return () => {
      if (vbAnimRafRef.current !== null) {
        cancelAnimationFrame(vbAnimRafRef.current);
        vbAnimRafRef.current = null;
      }
    };
  }, []);

  // 5B. INCREMENTAL Bybit V5 Data Sync Effect — streams live ticks via feed.pushBar(), restores per-symbol Vela drawings, and keeps autoScale OFF by default after initial price fit
  useEffect(() => {
    const chart = chartRef.current;
    const feed = feedRef.current;
    if (!chart || !feed) return;

    const len = displayedKlines.length;
    if (len === 0) {
      const prevMeta = lastSyncedMetaRef.current;
      const marketChanged = prevMeta.symbol !== symbol || prevMeta.interval !== interval;
      feed.setSnapshot([], tickSize, symbol);
      lastSyncedMetaRef.current = {
        symbol,
        interval,
        count: 0,
        firstTime: 0,
        lastTime: 0,
      };
      if (marketChanged) {
        const frameGen = ++marketFrameGenRef.current;
        marketSwitchingRef.current = true;
        temporarilyAutoScalingRef.current = true;
        const targetSymKey = normalizeDrawingSymbolKey(symbol);
        if (activeChartSymbolRef.current !== targetSymKey) {
          symbolTransitionInFlightRef.current = true;
          try {
            applySymbolDrawingsToChart(chart, targetSymKey);
          } finally {
            symbolTransitionInFlightRef.current = false;
          }
        }
        void chart
          .setMarket({
            symbol,
            timeframe: toVelaTimeframe(interval),
            force: true,
          })
          .then(() => {
            if (chartRef.current === chart && marketFrameGenRef.current === frameGen) {
              scheduleOverlayDraw();
            }
          });
      }
      return;
    }

    const firstTime = displayedKlines[0].time;
    const lastCandle = displayedKlines[len - 1];
    const prev = lastSyncedMetaRef.current;
    const sameMarket = prev.symbol === symbol && prev.interval === interval;

    const canIncrementalUpdate =
      sameMarket &&
      prev.count > 0 &&
      prev.firstTime === firstTime &&
      ((len === prev.count && lastCandle.time === prev.lastTime) ||
        (len === prev.count + 1 && lastCandle.time > prev.lastTime));

    if (canIncrementalUpdate) {
      feed.setTickSize(tickSize);
      feed.pushBar(lastCandle);
      // Only update price precision when tickSize changed, and avoid redundant drawing renders while dragging
      const native = getVelaNativeRenderer(chart);
      if (lastAppliedTickSizeRef.current !== tickSize) {
        lastAppliedTickSizeRef.current = tickSize;
        native?.setPricePrecision?.(tickSize);
      }
      if (!isVelaChartDragging(chart)) {
        const drawings = native?.userDrawings?.drawings;
        if (
          Array.isArray(drawings) &&
          drawings.some((d) => d && d.visible !== false && isVelaPositionType(typeof d.type === 'string' ? d.type : null))
        ) {
          try {
            native?.userDrawings?.render?.();
          } catch {
            // Safe guard
          }
        }
      }
    } else {
      const isHistoricalPrepend =
        sameMarket &&
        prev.count > 0 &&
        firstTime < prev.firstTime &&
        lastCandle.time === prev.lastTime;
      const isReplayStep = replayActiveRef.current && sameMarket && prev.count > 0;
      const isUserPannedRefresh =
        sameMarket &&
        prev.count > 0 &&
        (userInteractedWithViewportRef.current || isVelaChartDragging(chart));
      const shouldPreserveViewport =
        isHistoricalPrepend || isReplayStep || isUserPannedRefresh;

      // Read UNCLAMPED visible time range (preserving right-side future whitespace!) instead of
      // chart.getVisibleRange(), which Vela clamps to `lastBar` (erasing rightOffset to 0).
      let prevRange: { from: number; to: number } | null = null;
      if (shouldPreserveViewport) {
        const vp = bridgeRef.current?.viewport;
        const vr = vp ? vp.coords.visibleLogicalRange() : null;
        if (vp && vr && Number.isFinite(vr.from) && Number.isFinite(vr.to) && vr.to > vr.from) {
          const f = vp.coords.logicalToTime(vr.from);
          const t = vp.coords.logicalToTime(vr.to);
          if (Number.isFinite(f) && Number.isFinite(t) && t > f) {
            prevRange = { from: f, to: t };
          }
        }
        if (!prevRange) {
          prevRange = chart.getVisibleRange();
        }
      }

      const targetVisibleRange = prevRange;

      const targetSymbol = symbol;
      const targetInterval = interval;
      const frameGen = ++marketFrameGenRef.current;

      if (!shouldPreserveViewport) {
        marketSwitchingRef.current = true;
        temporarilyAutoScalingRef.current = true;
        try {
          chart.renderer.set('autoScale', true);
        } catch {
          // Safe guard
        }
      }

      feed.setSnapshot(displayedKlines, tickSize, symbol);
      syncAdaptivePriceAxisWidth(null);
      void chart
        .setMarket({
          symbol,
          timeframe: toVelaTimeframe(interval),
          force: true,
          visibleRange: targetVisibleRange ?? undefined,
        })
        .then(() => {
          if (
            chartRef.current !== chart ||
            symbolRef.current !== targetSymbol ||
            intervalRef.current !== targetInterval ||
            marketFrameGenRef.current !== frameGen
          ) {
            return;
          }

          // Flush the latest forming candle after Vela's async setMarket finishes activating live feed subscription
          if (!replayActiveRef.current && klinesRef.current.length > 0) {
            const latestLive = klinesRef.current[klinesRef.current.length - 1];
            try {
              feed.setTickSize(tickSize);
              feed.pushBar(latestLive);
            } catch {
              // Safe guard
            }
          }

          // Re-apply target range explicitly after setMarket settles so present candle sits at 50% center
          // (unless the user is actively dragging the chart right now, in which case never snap their pointer drag back!)
          if (targetVisibleRange && !isVelaChartDragging(chart)) {
            try {
              chart.setVisibleRange(targetVisibleRange);
            } catch {
              // Safe guard
            }
          }

          // Verify Vela chart drawings match the saved per-symbol document after async setMarket resolves
          const targetSymKey = normalizeDrawingSymbolKey(targetSymbol);
          const storedDoc = loadVelaDrawingsDoc(targetSymKey);
          if (
            activeChartSymbolRef.current !== targetSymKey ||
            restoredDrawingsSymbolRef.current !== targetSymKey ||
            pendingExternalDrawingsResyncRef.current === targetSymKey ||
            (storedDoc && storedDoc.drawings.length > 0 && chart.drawings.all().length === 0)
          ) {
            pendingExternalDrawingsResyncRef.current = '';
            symbolTransitionInFlightRef.current = true;
            try {
              applySymbolDrawingsToChart(chart, targetSymKey);
            } finally {
              symbolTransitionInFlightRef.current = false;
            }
          }

          // Lift market-switch guard after first paint frame, then lock autoScale OFF after second frame if preference is OFF.
          requestAnimationFrame(() => {
            if (chartRef.current !== chart || marketFrameGenRef.current !== frameGen) return;
            marketSwitchingRef.current = false;
            scheduleOverlayDraw();

            requestAnimationFrame(() => {
              if (chartRef.current !== chart || marketFrameGenRef.current !== frameGen) return;
              if (!autoScalePrefRef.current) {
                try {
                  chart.renderer.set('autoScale', false);
                  setAutoScale((prev) => (prev === false ? prev : false));
                } catch {
                  // Safe guard
                }
              }
              temporarilyAutoScalingRef.current = false;
            });
          });
        })
        .catch(() => {
          if (chartRef.current === chart && marketFrameGenRef.current === frameGen) {
            marketSwitchingRef.current = false;
            temporarilyAutoScalingRef.current = false;
            scheduleOverlayDraw();
          }
        });
    }

    lastSyncedMetaRef.current = {
      symbol,
      interval,
      count: len,
      firstTime,
      lastTime: lastCandle.time,
    };

    // Only call structural `handle.setInputs(...)` when the indicator config signature or full dataset changes;
    // on incremental live bar ticks (`canIncrementalUpdate === true`), `feed.pushBar(lastCandle)` already invokes
    // `onBars()` on all mounted native indicators via Vela's non-structural `updateIndicator` fast path.
    const nextConfigSig = `${symbol}:${interval}:${seriesVersion}:${enabledScriptsKey}:${JSON.stringify(rsiCfg)}:${JSON.stringify(indicatorStyles)}`;
    if (!canIncrementalUpdate || lastIndicatorConfigSigRef.current !== nextConfigSig) {
      lastIndicatorConfigSigRef.current = nextConfigSig;
      indicatorVersionRef.current += 1;
      const ver = indicatorVersionRef.current;
      const bridgeId = bridgeIdRef.current;
      const h = handlesRef.current;
      const bump = (handle?: IndicatorHandle, extra?: Record<string, string | number | boolean>) => {
        if (!handle) return;
        handle.setInputs({ bridgeId, version: ver, ...extra });
      };
      bump(h.ema20, {
        key: 'ema20',
        color: indicatorStyles.ema20.color,
        width: indicatorStyles.ema20.lineWidth,
      });
      bump(h.ema50, {
        key: 'ema50',
        color: indicatorStyles.ema50.color,
        width: indicatorStyles.ema50.lineWidth,
      });
      bump(h.ema200, {
        key: 'ema200',
        color: indicatorStyles.ema200.color,
        width: indicatorStyles.ema200.lineWidth,
      });
      bump(h.sma50, {
        color: indicatorStyles.sma50.color,
        width: indicatorStyles.sma50.lineWidth,
      });
      bump(h.vwap, {
        color: indicatorStyles.vwap.color,
        width: indicatorStyles.vwap.lineWidth,
      });
      bump(h.bb, {
        upperColor: indicatorStyles.bb.upperColor,
        middleColor: indicatorStyles.bb.middleColor,
        lowerColor: indicatorStyles.bb.lowerColor,
        width: indicatorStyles.bb.lineWidth,
      });
      bump(h.custom);
      bump(h.rsi);
      bump(h.macd, {
        macdColor: indicatorStyles.macd.macdColor,
        signalColor: indicatorStyles.macd.signalColor,
        macdWidth: indicatorStyles.macd.macdLineWidth,
        signalWidth: indicatorStyles.macd.signalLineWidth,
        histUpColor: indicatorStyles.macd.histUpColor,
        histDownColor: indicatorStyles.macd.histDownColor,
      });
      bump(h.atr, {
        color: indicatorStyles.atr.color,
        width: indicatorStyles.atr.lineWidth,
      });
    }

    scheduleOverlayDraw();
  }, [
    displayedKlines,
    symbol,
    interval,
    priceScale,
    tickSize,
    indicatorSeriesData,
    customScripts,
    rsiCfg,
    indicatorStyles,
    seriesVersion,
    scheduleOverlayDraw,
    emitDrawingUiState,
  ]);

  // 5C. Sync Replay Paper Trade lines (Entry, SL, TP) onto Vela overlay only while Replay mode is active
  useEffect(() => {
    const nextLines: VelaGuideLine[] = [];
    if (replayActive) {
      const align = chartSettings.trading.orderPositionAlignment ?? 'left';
      const extendLine = chartSettings.trading.extendedPriceLines === true;
      for (const pos of replayPositions) {
        if (pos.symbol !== symbol) continue;
        nextLines.push({
          price: pos.entryPrice,
          color: pos.side === 'long' ? '#10b981' : '#f43f5e',
          width: 2,
          lineStyle: 'solid',
          label: `REPLAY ${pos.side.toUpperCase()} $${pos.sizeUsdt}`,
          align,
          extendLine,
        });
        if (pos.stopLoss !== null) {
          nextLines.push({
            price: pos.stopLoss,
            color: '#f43f5e',
            width: 1,
            lineStyle: 'dashed',
            label: 'REPLAY SL',
            align,
            extendLine,
          });
        }
        if (pos.takeProfit !== null) {
          nextLines.push({
            price: pos.takeProfit,
            color: '#10b981',
            width: 1,
            lineStyle: 'dashed',
            label: 'REPLAY TP',
            align,
            extendLine,
          });
        }
      }
    }
    replayGuideLinesRef.current = nextLines;
    scheduleOverlayDraw();
  }, [
    replayActive,
    replayPositions,
    symbol,
    seriesVersion,
    chartSettings.trading.orderPositionAlignment,
    chartSettings.trading.extendedPriceLines,
    scheduleOverlayDraw,
  ]);

  // 5C-2. Sync Vela Paper Trading Order & Position Lines (Entry, Limit/Stop, TP, SL) onto chart canvas
  const symbolPaperPositions = useMemo(
    () => paperPositions.filter((p) => p.symbol === symbol),
    [paperPositions, symbol]
  );
  const symbolPaperOrders = useMemo(
    () => paperOrders.filter((o) => o.symbol === symbol),
    [paperOrders, symbol]
  );
  symbolPaperCountRef.current = {
    positions: symbolPaperPositions.length,
    orders: symbolPaperOrders.length,
  };
  symbolPaperPositionsRef.current = symbolPaperPositions;
  symbolPaperOrdersRef.current = symbolPaperOrders;

  useEffect(() => {
    if (
      !chartSettings.trading.showPositionsAndOrders ||
      !chartSettings.trading.extendedPriceLines
    ) {
      paperGuideLinesRef.current = [];
      scheduleOverlayDraw();
      if (symbolPaperPositions.length > 0 || symbolPaperOrders.length > 0) {
        scheduleViewportTickRef.current();
      }
      return;
    }

    const nextLines: VelaGuideLine[] = [];
    for (const pos of symbolPaperPositions) {
      nextLines.push({
        id: `paper-pos-${pos.id}`,
        price: pos.entryPrice,
        color: pos.side === 'Buy' ? '#10b981' : '#ef4444',
        width: 2,
        lineStyle: 'solid',
      });
      if (pos.takeProfit !== null && Number.isFinite(pos.takeProfit) && pos.takeProfit > 0) {
        nextLines.push({
          id: `paper-pos-tp-${pos.id}`,
          price: pos.takeProfit,
          color: '#10b981',
          width: 1.5,
          lineStyle: 'dashed',
        });
      }
      if (pos.stopLoss !== null && Number.isFinite(pos.stopLoss) && pos.stopLoss > 0) {
        nextLines.push({
          id: `paper-pos-sl-${pos.id}`,
          price: pos.stopLoss,
          color: '#00e0ff',
          width: 1.5,
          lineStyle: 'dashed',
        });
      }
    }
    for (const ord of symbolPaperOrders) {
      nextLines.push({
        id: `paper-ord-${ord.id}`,
        price: ord.price,
        color: ord.side === 'Buy' ? '#2962ff' : '#ef4444',
        width: 1.5,
        lineStyle: 'dashed',
      });
      if (ord.takeProfit !== null && Number.isFinite(ord.takeProfit) && ord.takeProfit > 0) {
        nextLines.push({
          id: `paper-ord-tp-${ord.id}`,
          price: ord.takeProfit,
          color: 'rgba(16, 185, 129, 0.72)',
          width: 1,
          lineStyle: 'dotted',
        });
      }
      if (ord.stopLoss !== null && Number.isFinite(ord.stopLoss) && ord.stopLoss > 0) {
        nextLines.push({
          id: `paper-ord-sl-${ord.id}`,
          price: ord.stopLoss,
          color: 'rgba(0, 224, 255, 0.75)',
          width: 1,
          lineStyle: 'dotted',
        });
      }
    }
    paperGuideLinesRef.current = nextLines;
    scheduleOverlayDraw();
    if (nextLines.length > 0) {
      scheduleViewportTickRef.current();
    }
  }, [
    symbolPaperPositions,
    symbolPaperOrders,
    symbol,
    seriesVersion,
    chartSettings.trading.showPositionsAndOrders,
    chartSettings.trading.extendedPriceLines,
    scheduleOverlayDraw,
  ]);

  // 5C-ii. Sync executed Paper / Bybit arrow markers onto overlay and auto-clear detail card on reset
  useEffect(() => {
    setSelectedExecutionCluster((prev) => {
      if (!prev) return null;
      const validIds = new Set(
        executionMarkers.filter((m) => m.symbol === symbol).map((m) => m.id)
      );
      const remaining = prev.fills.filter((f) => validIds.has(f.id));
      if (remaining.length === 0) return null;
      if (remaining.length === prev.fills.length) return prev;
      return { ...prev, fills: remaining };
    });
    scheduleOverlayDraw();
  }, [executionMarkers, symbol, seriesVersion, scheduleOverlayDraw]);

  useEffect(() => {
    scheduleOverlayDraw();
  }, [selectedExecutionCluster, scheduleOverlayDraw]);

  // 5C-iii. Trigger subtle spring-physics fill flashes when open orders fill or new execution markers land
  useEffect(() => {
    const tracker = prevFillTrackerRef.current;
    const symbolExecutions = executionMarkers.filter((m) => m.symbol === symbol);
    const currentBroker: 'paper' | 'bybit' | null = symbolExecutions[0]?.broker ?? null;
    const brokerChanged =
      tracker.broker !== null && currentBroker !== null && tracker.broker !== currentBroker;
    const symbolChanged = tracker.symbol !== symbol;

    if (!tracker.seeded || symbolChanged || brokerChanged) {
      if (symbolChanged || brokerChanged) {
        orderFillFlashMapRef.current.clear();
        markerFillFlashMapRef.current.clear();
        if (fillFlashRafRef.current !== null) {
          cancelAnimationFrame(fillFlashRafRef.current);
          fillFlashRafRef.current = null;
        }
      }
      prevFillTrackerRef.current = {
        symbol,
        broker: currentBroker,
        orders: symbolPaperOrders,
        positions: symbolPaperPositions,
        executionIds: new Set(symbolExecutions.map((m) => m.id)),
        seeded: true,
      };
      return;
    }

    const nowWallMs = Date.now();
    const nowPerfMs = typeof performance !== 'undefined' ? performance.now() : nowWallMs;
    const { orderFlashes, markerFlashes } = detectFilledOrderAndMarkerEvents({
      symbol,
      prevOrders: tracker.orders,
      currentOrders: symbolPaperOrders,
      prevPositions: tracker.positions,
      currentPositions: symbolPaperPositions,
      prevExecutionIds: tracker.executionIds,
      currentExecutions: symbolExecutions,
      nowWallMs,
      nowPerfMs,
    });

    prevFillTrackerRef.current = {
      symbol,
      broker: currentBroker ?? tracker.broker,
      orders: symbolPaperOrders,
      positions: symbolPaperPositions,
      executionIds: new Set(symbolExecutions.map((m) => m.id)),
      seeded: true,
    };

    if (orderFlashes.length === 0 && markerFlashes.length === 0) return;

    for (const f of orderFlashes) {
      orderFillFlashMapRef.current.set(f.id, f);
    }
    for (const f of markerFlashes) {
      markerFillFlashMapRef.current.set(f.markerId, f);
    }
    startFillFlashLoop();
  }, [
    symbol,
    symbolPaperOrders,
    symbolPaperPositions,
    executionMarkers,
    startFillFlashLoop,
  ]);

  // 5D. Sync active SMC / Price Alert horizontal lines onto Vela overlay
  const symbolPriceAlerts = useMemo(
    () =>
      alerts.filter(
        (a) =>
          a.symbol === symbol &&
          a.active &&
          PRICE_ALERT_CONDITIONS.has(a.conditionType) &&
          Number.isFinite(a.thresholdValue) &&
          a.thresholdValue > 0
      ),
    [alerts, symbol]
  );
  symbolPriceAlertsRef.current = symbolPriceAlerts;
  activeTradePreviewRef.current = activeTradePreview;

  useEffect(() => {
    alertGuideLinesRef.current = buildPriceAlertGuideLines(
      symbolPriceAlerts,
      symbol,
      chartSettings.alerts.showAlertLines,
      (p) => formatPrice(p, priceScale)
    );
    setHoveredAlertId((prev) =>
      prev && !symbolPriceAlerts.some((a) => a.id === prev) ? null : prev
    );
    scheduleOverlayDraw();
    scheduleViewportTickRef.current();
  }, [
    symbolPriceAlerts,
    symbol,
    priceScale,
    seriesVersion,
    chartSettings.alerts.showAlertLines,
    scheduleOverlayDraw,
  ]);

  // Immediately strip a disarmed one-time price alert line from the canvas overlay on the same frame
  // `alert_triggered` arrives, without waiting for parent React reconciliation or SMC indicator state.
  useEffect(() => {
    if (!wsClient) return;
    const unsub = wsClient.onMessage((msg) => {
      if (msg.type !== 'alert_triggered') return;
      const isTest = typeof msg.log.message === 'string' && msg.log.message.startsWith('[TEST]');
      if (isTest) return;
      const alertId = msg.log.alertId;
      if (!alertId) return;
      const matchingRule = symbolPriceAlertsRef.current.find((a) => a.id === alertId);
      const shouldDisarm = Boolean(msg.log.disarmed) || matchingRule?.frequency === 'once';
      if (!shouldDisarm) return;

      const prevLines = alertGuideLinesRef.current;
      const nextLines = prevLines.filter(
        (line) => line.id !== alertId && !(line.id && line.id.startsWith(`${alertId}:`))
      );
      if (nextLines.length !== prevLines.length || matchingRule) {
        symbolPriceAlertsRef.current = symbolPriceAlertsRef.current.filter((a) => a.id !== alertId);
        alertGuideLinesRef.current = nextLines;
        setHoveredAlertId((prev) => (prev === alertId ? null : prev));
        scheduleOverlayDraw();
        scheduleViewportTickRef.current();
      }
    });
    return () => {
      unsub();
    };
  }, [wsClient, scheduleOverlayDraw]);

  // 5E. Sync Trade Panel Live Order Preview Price Lines (Entry / TP / SL)
  useEffect(() => {
    if (!activeTradePreview || !chartSettings.trading.extendedPriceLines) {
      tradePreviewGuideLinesRef.current = [];
      scheduleOverlayDraw();
      return;
    }

    const align = chartSettings.trading.orderPositionAlignment ?? 'left';
    const nextLines: VelaGuideLine[] = [];
    const qtyTag = activeTradePreview.qty > 0 ? `${activeTradePreview.qty}` : '';
    if (activeTradePreview.entryPrice > 0) {
      const sideColor = activeTradePreview.side === 'Buy' ? '#2962ff' : '#f43f5e';
      nextLines.push({
        price: activeTradePreview.entryPrice,
        color: sideColor,
        width: 2,
        lineStyle: 'solid',
        label: `${activeTradePreview.side.toUpperCase()} ${activeTradePreview.orderType.toUpperCase()}${qtyTag ? ` · ${qtyTag}` : ''}`,
        align,
      });
    }
    if (activeTradePreview.takeProfit !== null && activeTradePreview.takeProfit > 0) {
      const rrPart =
        activeTradePreview.riskReward !== null
          ? ` (1:${activeTradePreview.riskReward.toFixed(2)})`
          : '';
      const rewPart =
        activeTradePreview.rewardUsd !== null && activeTradePreview.rewardUsd > 0
          ? ` +$${activeTradePreview.rewardUsd.toFixed(1)}`
          : '';
      nextLines.push({
        price: activeTradePreview.takeProfit,
        color: '#10b981',
        width: 2,
        lineStyle: 'dashed',
        label: `TP${rewPart}${rrPart}`,
        align,
      });
    }
    if (activeTradePreview.stopLoss !== null && activeTradePreview.stopLoss > 0) {
      const riskPart =
        activeTradePreview.riskUsd !== null && activeTradePreview.riskUsd > 0
          ? ` -$${activeTradePreview.riskUsd.toFixed(1)}`
          : '';
      nextLines.push({
        price: activeTradePreview.stopLoss,
        color: '#00e0ff',
        width: 2,
        lineStyle: 'dashed',
        label: `SL${riskPart}`,
        align,
      });
    }
    tradePreviewGuideLinesRef.current = nextLines;
    scheduleOverlayDraw();
  }, [
    activeTradePreview,
    seriesVersion,
    chartSettings.trading.extendedPriceLines,
    chartSettings.trading.orderPositionAlignment,
    scheduleOverlayDraw,
  ]);

  // 5F. Sync Optional Scale Reference Lines (Prev Day Close, High/Low, Bid/Ask)
  useEffect(() => {
    const nextLines: VelaGuideLine[] = [];
    const { scales } = chartSettings;
    if (scales.showHighLow && ticker && ticker.highPrice24h > 0 && ticker.lowPrice24h > 0) {
      nextLines.push(
        {
          price: ticker.highPrice24h,
          color: 'rgba(16, 185, 129, 0.5)',
          width: 1,
          lineStyle: 'dotted',
          label: '24H H',
        },
        {
          price: ticker.lowPrice24h,
          color: 'rgba(244, 63, 94, 0.5)',
          width: 1,
          lineStyle: 'dotted',
          label: '24H L',
        }
      );
    }
    if (scales.showBidAsk && ticker && ticker.bid1Price > 0 && ticker.ask1Price > 0) {
      nextLines.push(
        {
          price: ticker.bid1Price,
          color: 'rgba(56, 189, 248, 0.55)',
          width: 1,
          lineStyle: 'dotted',
          label: 'BID',
        },
        {
          price: ticker.ask1Price,
          color: 'rgba(244, 63, 94, 0.55)',
          width: 1,
          lineStyle: 'dotted',
          label: 'ASK',
        }
      );
    }
    if (scales.showPrevDayClose && ticker && ticker.lastPrice > 0) {
      let prevClose = 0;
      if (
        typeof ticker.prevDayClose === 'number' &&
        Number.isFinite(ticker.prevDayClose) &&
        ticker.prevDayClose > 0
      ) {
        prevClose = ticker.prevDayClose;
      } else {
        const denom = 1 + ticker.price24hPcnt;
        prevClose = denom > 0 ? ticker.lastPrice / denom : 0;
      }
      if (prevClose > 0 && Number.isFinite(prevClose)) {
        nextLines.push({
          price: prevClose,
          color: 'rgba(148, 163, 184, 0.55)',
          width: 1,
          lineStyle: 'dashed',
          label: 'PREV',
        });
      }
    }
    scaleGuideLinesRef.current = nextLines;
    scheduleOverlayDraw();
  }, [
    chartSettings.scales.showHighLow,
    chartSettings.scales.showBidAsk,
    chartSettings.scales.showPrevDayClose,
    ticker?.highPrice24h,
    ticker?.lowPrice24h,
    ticker?.bid1Price,
    ticker?.ask1Price,
    ticker?.lastPrice,
    ticker?.price24hPcnt,
    ticker?.prevDayClose,
    seriesVersion,
    scheduleOverlayDraw,
  ]);

  // Repaint overlay whenever visual overlay inputs change
  useEffect(() => {
    scheduleOverlayDraw();
  }, [
    smcResult,
    indicators.smc,
    indicators.volumeProfile,
    indicators.volume,
    indicators.tickLevel,
    footprintMode,
    footprintShowVa,
    showSessionBoxes,
    mobileCrosshair,
    chartType,
    priceScale,
    tickSize,
    scheduleOverlayDraw,
  ]);

  // Helper: compute crosshair coordinate, price/study value, and time (spanning price + RSI panes) for mobile long-press
  const computeMobileCrosshairAt = useCallback((clientX: number, clientY: number) => {
    const container = containerRef.current;
    const vp = bridgeRef.current?.viewport;
    if (!container || !vp) return null;
    const localPt = resolveVelaPlotLocalPoint(
      chartRef.current,
      container,
      clientX,
      clientY,
      toolbarGutterRef.current
    );
    if (!localPt) return null;
    const rightW = vp.rightScaleWidth || 68;
    const totalPlotH = Math.max(vp.height || 0, Number(vp.coords.height) || vp.height || container.clientHeight);
    const rawX = Math.max(2, Math.min(vp.width - 2, localPt.x));
    const y = Math.max(8, Math.min(Math.max(16, totalPlotH - 8), localPt.y));

    const matchedPane = resolveVelaChartPaneAtY(chartRef.current, y);
    let paneKind: 'price' | 'study' = 'price';
    let studyValue: number | null = null;
    let studyLabel: string | null = null;
    let resolvedPrice = 0;

    if (matchedPane && matchedPane.kind === 'study' && matchedPane.scale) {
      paneKind = 'study';
      const rawStudy = vp.coords.yToPrice(
        y,
        matchedPane.scale as Parameters<typeof vp.coords.yToPrice>[1],
        matchedPane.bounds
      );
      if (Number.isFinite(rawStudy)) {
        studyValue = Number(rawStudy);
        studyLabel = formatStudyCrosshairValue(studyValue, matchedPane.scale);
      }
      const fallbackPrice =
        tickerLastPriceRef.current ?? klinesRef.current[klinesRef.current.length - 1]?.close ?? 0;
      resolvedPrice = Number.isFinite(fallbackPrice) ? fallbackPrice : 0;
    } else {
      const priceBounds =
        matchedPane && matchedPane.kind === 'price' ? matchedPane.bounds : vp.bounds;
      const priceScaleObj =
        matchedPane && matchedPane.kind === 'price' && matchedPane.scale
          ? (matchedPane.scale as Parameters<typeof vp.coords.yToPrice>[1])
          : vp.scale;
      const rawPrice = vp.coords.yToPrice(y, priceScaleObj, priceBounds);
      if (!Number.isFinite(rawPrice)) return null;
      resolvedPrice = Number(rawPrice);
    }

    const arr = klinesRef.current;
    let x = rawX;
    let timeSec: number | null = null;
    if (arr.length > 0) {
      const logical = vp.coords.xToLogical(rawX);
      if (Number.isFinite(logical)) {
        const snappedLogical = Math.round(logical);
        const candleCenterX = vp.coords.logicalToX(snappedLogical);
        if (Number.isFinite(candleCenterX)) {
          x = Math.max(2, Math.min(vp.width - 2, candleCenterX));
        }
        const lastIdx = arr.length - 1;
        const stepSec = Math.max(60, intervalToSeconds(intervalRef.current));
        if (snappedLogical >= lastIdx) {
          timeSec =
            projectFutureCrosshairTime(arr[lastIdx].time, lastIdx, snappedLogical, intervalRef.current) ??
            arr[lastIdx].time + Math.round((snappedLogical - lastIdx) * stepSec);
        } else if (snappedLogical <= 0) {
          timeSec = arr[0].time + Math.round(snappedLogical * stepSec);
        } else {
          const idx = Math.max(0, Math.min(lastIdx, snappedLogical));
          timeSec = arr[idx].time;
        }
      }
    }
    const cfg = chartSettingsRef.current;
    const timeLabel =
      timeSec !== null
        ? formatChartTimestampInTimezone(timeSec, cfg.symbol.timezone, {
            timeHoursFormat: cfg.scales.timeHoursFormat,
            dayOfWeek: true,
          })
        : '';
    return {
      x,
      y,
      price: resolvedPrice,
      paneKind,
      studyValue,
      studyLabel,
      timeSec,
      timeLabel,
      rightScaleWidth: rightW,
    };
  }, []);

  // Mobile Long-Press Handlers:
  // 1) Long-pressing ANY drawing (Trendline, Fib, H-Line, Box, Text/Callout/Note/Comment/Signpost,
  //    Long/Short Position, etc. — whether selected or unselected, locked or unlocked) opens the
  //    Sentinel Mobile Drawing Action Menu with Edit Text, Settings, Duplicate, Lock/Unlock, Hide,
  //    Z-order, and Delete. (Dragging > 10px cancels the timer so normal drags work cleanly.)
  // 2) Long-pressing empty chart space (in either the price pane or the RSI panel) activates precision mobile crosshair.
  const handleTouchStartChart = (e: React.TouchEvent<HTMLDivElement>) => {
    const targetEl = e.target as HTMLElement | null;
    if (
      targetEl?.closest(
        '.vela-dpop, .vela-dialog, .vela-popover, .sentinel-vela-text-editor, .sentinel-vela-text-done, [data-slot="popover"], [data-slot="dialog-content"], [role="menu"], [data-testid^="price-plus-menu-"], [data-testid^="mobile-position-longpress-menu-"], [data-testid^="crosshair-pan-grab-"], [data-testid^="footprint-mode-bar-"], textarea, input, button'
      )
    ) {
      return;
    }

    if (
      priceAlertToolActiveRef.current ||
      activeVelaToolRef.current !== null ||
      activeVelaModeRef.current !== null ||
      e.touches.length !== 1
    ) {
      return;
    }
    const t = e.touches[0];

    const container = containerRef.current;
    const chart = chartRef.current;
    if (container && chart && !mobileCrosshairRef.current) {
      const localPt = resolveVelaPlotLocalPoint(
        chart,
        container,
        t.clientX,
        t.clientY,
        toolbarGutterRef.current
      );
      const hitDrawing = localPt
        ? findVelaDrawingAtPoint(chart, localPt.x, localPt.y, 24)
        : null;
      if (hitDrawing) {
        const rect = container.getBoundingClientRect();
        const menuX = t.clientX - rect.left;
        const menuY = t.clientY - rect.top;
        touchOriginRef.current = { x: t.clientX, y: t.clientY };
        if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = setTimeout(() => {
          longPressTimerRef.current = null;
          void triggerHaptic('medium');
          awaitingLongPressReleaseRef.current = true;
          cancelVelaDrawingInteraction(chart);
          updateMobileCrosshair(null);
          setPlusMenu(null);
          setPositionLongPressMenu({
            drawingId: hitDrawing.id,
            x: menuX,
            y: menuY,
          });
        }, 420);
        return;
      }
    }

    if (mobileCrosshairRef.current) {
      mobileCrosshairDraggingRef.current = true;
      const next = computeMobileCrosshairAt(t.clientX, t.clientY);
      if (next) updateMobileCrosshair(next);
      return;
    }

    touchOriginRef.current = { x: t.clientX, y: t.clientY };
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    const startX = t.clientX;
    const startY = t.clientY;
    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      const next = computeMobileCrosshairAt(startX, startY);
      if (next) {
        void triggerHaptic('medium');
        mobileCrosshairDraggingRef.current = true;
        updateMobileCrosshair(next);
      }
    }, 380);
  };

  const handleTouchMoveChart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      return;
    }
    const t = e.touches[0];
    if (mobileCrosshairDraggingRef.current && mobileCrosshairRef.current) {
      const next = computeMobileCrosshairAt(t.clientX, t.clientY);
      if (next) updateMobileCrosshair(next);
      return;
    }
    if (longPressTimerRef.current && touchOriginRef.current) {
      const dist = Math.hypot(
        t.clientX - touchOriginRef.current.x,
        t.clientY - touchOriginRef.current.y
      );
      if (dist > 10) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    }
  };

  const handleTouchEndChart = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    if (awaitingLongPressReleaseRef.current) {
      awaitingLongPressReleaseRef.current = false;
      ignorePositionMenuClickUntilRef.current = Date.now() + 180;
    }
    mobileCrosshairDraggingRef.current = false;
  };

  // Interactive vertical drag handler for Trade Panel SL / TP / Entry chart handles
  useEffect(() => {
    if (!draggingTradeLevel || !onAdjustTradeLevel) return;

    const handleMove = (e: PointerEvent) => {
      const container = containerRef.current;
      const vp = bridgeRef.current?.viewport;
      if (!container || !vp) return;
      const rect = container.getBoundingClientRect();
      const y = Math.max(8, Math.min(rect.height - 28, e.clientY - rect.top));
      const rawPrice = vp.coords.yToPrice(y + vp.bounds.top, vp.scale, vp.bounds);
      if (!Number.isFinite(rawPrice) || rawPrice <= 0) return;
      const snapped = Math.max(tickSize, Math.round(rawPrice / tickSize) * tickSize);
      onAdjustTradeLevel(draggingTradeLevel, Number(snapped.toFixed(priceScale)));
    };

    const handleUp = () => {
      setDraggingTradeLevel(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [draggingTradeLevel, onAdjustTradeLevel, tickSize, priceScale]);

  // Compute screen coordinates for interactive Price Alert `>` markers + hover/tap delete pills
  const priceAlertOverlayMarkers = useMemo(() => {
    void viewportTick;
    if (!chartSettings.alerts.showAlertLines || symbolPriceAlerts.length === 0) return [];
    const vp = bridgeRef.current?.viewport;
    const container = containerRef.current;
    if (!vp || !container) return [];
    const h = vp.height || container.clientHeight;
    const rightScaleWidth = vp.rightScaleWidth || 68;

    const nowMs = Date.now();
    return symbolPriceAlerts
      .map((rule) => {
        const isRect =
          rule.conditionType === 'rect_enter' ||
          rule.conditionType === 'rect_exit' ||
          rule.conditionType === 'rect_inside' ||
          rule.conditionType === 'rect_outside';
        const isTrendline = isTrendlineAlertCondition(rule.conditionType) && Boolean(rule.trendline);
        const anchorPrice = isTrendline
          ? (evaluateTrendlinePriceAt(rule.trendline, nowMs) ?? rule.thresholdValue)
          : isRect &&
              typeof rule.thresholdUpper === 'number' &&
              Number.isFinite(rule.thresholdUpper) &&
              rule.thresholdUpper > 0
            ? Math.max(rule.thresholdValue, rule.thresholdUpper)
            : rule.thresholdValue;
        const y = vp.coords.priceToY(anchorPrice, vp.scale, vp.bounds) - vp.bounds.top;
        if (!Number.isFinite(y) || y < 10 || y > h - 10) {
          return null;
        }
        return { rule, y, rightScaleWidth };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [
    chartSettings.alerts.showAlertLines,
    symbolPriceAlerts,
    displayedKlines,
    seriesVersion,
    viewportTick,
  ]);

  // Compute screen coordinates for interactive SL / TP / Entry drag-handles on the chart
  const tradePreviewDragHandles = useMemo(() => {
    void viewportTick;
    if (!activeTradePreview || !onAdjustTradeLevel) return [];
    const vp = bridgeRef.current?.viewport;
    const container = containerRef.current;
    if (!vp || !container) return [];
    const h = vp.height || container.clientHeight;
    const rightScaleWidth = vp.rightScaleWidth || 68;
    const priceToY = (p: number) => vp.coords.priceToY(p, vp.scale, vp.bounds) - vp.bounds.top;

    const handles: Array<{
      level: 'entry' | 'tp' | 'sl';
      y: number;
      price: number;
      label: string;
      rightScaleWidth: number;
    }> = [];

    if (activeTradePreview.takeProfit !== null && activeTradePreview.takeProfit > 0) {
      const yTp = priceToY(activeTradePreview.takeProfit);
      if (Number.isFinite(yTp) && yTp > 10 && yTp < h - 10) {
        const rrPart =
          activeTradePreview.riskReward !== null
            ? ` 1:${activeTradePreview.riskReward.toFixed(2)}`
            : '';
        const rewPart =
          activeTradePreview.rewardUsd !== null && activeTradePreview.rewardUsd > 0
            ? ` +$${activeTradePreview.rewardUsd.toFixed(1)}`
            : '';
        handles.push({
          level: 'tp',
          y: yTp,
          price: activeTradePreview.takeProfit,
          label: `TP${rewPart}${rrPart}`,
          rightScaleWidth,
        });
      }
    }

    if (activeTradePreview.stopLoss !== null && activeTradePreview.stopLoss > 0) {
      const ySl = priceToY(activeTradePreview.stopLoss);
      if (Number.isFinite(ySl) && ySl > 10 && ySl < h - 10) {
        const riskPart =
          activeTradePreview.riskUsd !== null && activeTradePreview.riskUsd > 0
            ? ` -$${activeTradePreview.riskUsd.toFixed(1)}`
            : '';
        handles.push({
          level: 'sl',
          y: ySl,
          price: activeTradePreview.stopLoss,
          label: `SL${riskPart}`,
          rightScaleWidth,
        });
      }
    }

    if (activeTradePreview.entryPrice > 0 && activeTradePreview.orderType !== 'Market') {
      const yEntry = priceToY(activeTradePreview.entryPrice);
      if (Number.isFinite(yEntry) && yEntry > 10 && yEntry < h - 10) {
        handles.push({
          level: 'entry',
          y: yEntry,
          price: activeTradePreview.entryPrice,
          label: `${activeTradePreview.side === 'Buy' ? 'LONG' : 'SHORT'} ${activeTradePreview.orderType.toUpperCase()}`,
          rightScaleWidth,
        });
      }
    }

    return handles;
  }, [activeTradePreview, onAdjustTradeLevel, displayedKlines, seriesVersion, viewportTick]);

  // Keep staged bracketDraft synced if the underlying position/order disappears (filled, closed, canceled, or reset)
  useEffect(() => {
    if (!bracketDraft) return;
    const exists =
      bracketDraft.kind === 'position'
        ? symbolPaperPositions.some((p) => p.id === bracketDraft.id)
        : symbolPaperOrders.some((o) => o.id === bracketDraft.id);
    if (!exists) {
      setBracketDraft(null);
      setDraggingBracket(null);
    }
  }, [bracketDraft, symbolPaperPositions, symbolPaperOrders]);

  useEffect(() => {
    scheduleOverlayDraw();
  }, [bracketDraft, scheduleOverlayDraw]);

  useEffect(() => {
    return () => {
      if (bracketHoverTimerRef.current) {
        clearTimeout(bracketHoverTimerRef.current);
      }
    };
  }, []);

  const handleBracketMouseEnter = useCallback((entityKey: string) => {
    if (isTouchInteractionRef.current) return;
    if (bracketHoverTimerRef.current) {
      clearTimeout(bracketHoverTimerRef.current);
      bracketHoverTimerRef.current = null;
    }
    setHoveredBracketEntityKey(entityKey);
  }, []);

  const handleBracketMouseLeave = useCallback((entityKey: string) => {
    if (bracketHoverTimerRef.current) {
      clearTimeout(bracketHoverTimerRef.current);
    }
    bracketHoverTimerRef.current = setTimeout(() => {
      bracketHoverTimerRef.current = null;
      setHoveredBracketEntityKey((cur) => (cur === entityKey ? null : cur));
    }, 260);
  }, []);

  const beginBracketDrag = useCallback(
    (
      entity: {
        kind: 'order' | 'position';
        id: string;
        side: 'Buy' | 'Sell';
        qty: number;
        entryPrice: number;
        takeProfit: number | null;
        stopLoss: number | null;
      },
      level: BracketDragLevel,
      e: React.PointerEvent
    ) => {
      e.stopPropagation();
      e.preventDefault();
      if (e.pointerType === 'touch') {
        isTouchInteractionRef.current = true;
      }
      const entityKey = `${entity.kind}:${entity.id}`;
      setActiveBracketEntityKey(entityKey);
      setPendingChartCloseEntityKey(null);
      setBracketDraft((prev) => {
        if (prev && prev.kind === entity.kind && prev.id === entity.id) {
          return prev;
        }
        return createOrderBracketDraft(entity);
      });
      setDraggingBracket({
        kind: entity.kind,
        id: entity.id,
        level,
        startClientY: e.clientY,
        moved: false,
      });
    },
    []
  );

  const handleCommitBracketDraft = useCallback(() => {
    const draft = bracketDraftRef.current;
    if (!draft) return;
    if (draft.kind === 'order') {
      if (onBatchUpdatePaperOrderLevels) {
        onBatchUpdatePaperOrderLevels(draft.id, {
          price: draft.entryPrice,
          takeProfit: draft.takeProfit,
          stopLoss: draft.stopLoss,
        });
      } else {
        if (Math.abs(draft.entryPrice - draft.baseEntry) >= 1e-9) {
          onUpdatePaperOrderLevel?.(draft.id, 'price', draft.entryPrice);
        }
        onUpdatePaperOrderLevel?.(draft.id, 'tp', draft.takeProfit);
        onUpdatePaperOrderLevel?.(draft.id, 'sl', draft.stopLoss);
      }
    } else {
      if (onBatchUpdatePaperPositionLevels) {
        onBatchUpdatePaperPositionLevels(draft.id, {
          takeProfit: draft.takeProfit,
          stopLoss: draft.stopLoss,
        });
      } else {
        onUpdatePaperPositionLevel?.(draft.id, 'tp', draft.takeProfit);
        onUpdatePaperPositionLevel?.(draft.id, 'sl', draft.stopLoss);
      }
    }
    setBracketDraft(null);
    setDraggingBracket(null);
    setActiveBracketEntityKey(null);
    setPendingChartCloseEntityKey(null);
    triggerHaptic('light');
  }, [
    onBatchUpdatePaperOrderLevels,
    onBatchUpdatePaperPositionLevels,
    onUpdatePaperOrderLevel,
    onUpdatePaperPositionLevel,
  ]);

  const handleRevertBracketDraft = useCallback(() => {
    setBracketDraft(null);
    setDraggingBracket(null);
    setActiveBracketEntityKey(null);
    setPendingChartCloseEntityKey(null);
    triggerHaptic('light');
  }, []);

  const handleRemoveBracketLevel = useCallback(
    (kind: 'order' | 'position', id: string, level: 'tp' | 'sl') => {
      const activeDraft = bracketDraftRef.current;
      if (activeDraft && activeDraft.kind === kind && activeDraft.id === id) {
        const next = removeBracketDraftLevel(activeDraft, level);
        setBracketDraft(hasBracketDraftChanges(next) ? next : null);
        triggerHaptic('light');
        return;
      }
      if (kind === 'position') {
        onUpdatePaperPositionLevel?.(id, level, null);
      } else {
        onUpdatePaperOrderLevel?.(id, level, null);
      }
      triggerHaptic('light');
    },
    [onUpdatePaperOrderLevel, onUpdatePaperPositionLevel]
  );

  // Interactive vertical drag handler for Order Entry, TP, and SL (updates draft live without mutating saved state until OK ✓)
  useEffect(() => {
    if (!draggingBracket) return;

    const handleMove = (e: PointerEvent) => {
      const curDrag = draggingBracketRef.current;
      const container = containerRef.current;
      const vp = bridgeRef.current?.viewport;
      if (!curDrag || !container || !vp) return;
      if (!curDrag.moved && Math.abs(e.clientY - curDrag.startClientY) >= 4) {
        curDrag.moved = true;
      }
      const rect = container.getBoundingClientRect();
      const maxY = Math.max(8, (vp.height || rect.height) - 8);
      const y = Math.max(8, Math.min(maxY, e.clientY - rect.top));
      const rawPrice = vp.coords.yToPrice(y + vp.bounds.top, vp.scale, vp.bounds);
      if (!Number.isFinite(rawPrice) || rawPrice <= 0) return;

      setBracketDraft((prev) => {
        if (!prev || prev.kind !== curDrag.kind || prev.id !== curDrag.id) return prev;
        const livePx = ticker?.markPrice ?? ticker?.lastPrice ?? klinesRef.current[klinesRef.current.length - 1]?.close;
        return applyBracketDragPrice(prev, curDrag.level, rawPrice, tickSize, priceScale, livePx);
      });
    };

    const handleUp = () => {
      const curDrag = draggingBracketRef.current;
      // Short click/tap on ghost TP/SL tag without dragging spawns a staged draggable TP/SL pill at a clean offset!
      if (curDrag && !curDrag.moved && (curDrag.level === 'tp' || curDrag.level === 'sl')) {
        const container = containerRef.current;
        const vp = bridgeRef.current?.viewport;
        setBracketDraft((prev) => {
          if (!prev || prev.kind !== curDrag.kind || prev.id !== curDrag.id) return prev;
          const alreadySet = curDrag.level === 'tp' ? prev.takeProfit !== null : prev.stopLoss !== null;
          if (alreadySet) return prev;
          let targetPrice: number | null = null;
          if (vp && container) {
            const entryY = vp.coords.priceToY(prev.entryPrice, vp.scale, vp.bounds);
            const h = vp.height || container.clientHeight;
            const profitUp = prev.side === 'Buy';
            const moveUp = curDrag.level === 'tp' ? profitUp : !profitUp;
            const offsetY = Math.max(
              vp.bounds.top + 14,
              Math.min(vp.bounds.top + h - 14, entryY + (moveUp ? -42 : 42))
            );
            const candidate = vp.coords.yToPrice(offsetY, vp.scale, vp.bounds);
            if (Number.isFinite(candidate) && candidate > 0) {
              targetPrice = candidate;
            }
          }
          if (targetPrice === null) {
            const pctDelta = prev.entryPrice * 0.005;
            const profitUp = prev.side === 'Buy';
            const moveUp = curDrag.level === 'tp' ? profitUp : !profitUp;
            targetPrice = prev.entryPrice + (moveUp ? pctDelta : -pctDelta);
          }
          const livePx = ticker?.markPrice ?? ticker?.lastPrice ?? klinesRef.current[klinesRef.current.length - 1]?.close;
          return applyBracketDragPrice(prev, curDrag.level, targetPrice, tickSize, priceScale, livePx);
        });
      }
      if (curDrag?.moved) {
        suppressNextBracketClickRef.current = true;
      }
      setDraggingBracket(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [draggingBracket, tickSize, priceScale]);

  // Immediately refresh right price-axis level badges when an order/position is clicked, dragged, or updated
  useEffect(() => {
    syncActiveBracketAxisTags(bridgeRef.current?.viewport ?? null);
  }, [
    activeBracketEntityKey,
    draggingBracket,
    bracketDraft,
    symbolPaperPositions,
    symbolPaperOrders,
    priceScale,
    chartSettings.trading.showPositionsAndOrders,
    syncActiveBracketAxisTags,
  ]);

  // Compute screen coordinates for Vela Paper Trading interactive chart groups (Positions, Orders, TP/SL + Hover/Tap Ghost Tags)
  const orderPositionAlignment = chartSettings.trading.orderPositionAlignment ?? 'left';
  const paperChartGroups = useMemo(() => {
    void viewportTick;
    if (!chartSettings.trading.showPositionsAndOrders) return [];
    if (symbolPaperPositions.length === 0 && symbolPaperOrders.length === 0) return [];
    const vp = bridgeRef.current?.viewport;
    const container = containerRef.current;
    if (!vp || !container) return [];
    const h = vp.height || container.clientHeight;
    const rightScaleWidth = vp.rightScaleWidth || 68;
    const priceToY = (p: number) => vp.coords.priceToY(p, vp.scale, vp.bounds) - vp.bounds.top;
    const liveMark =
      ticker?.lastPrice ?? klinesRef.current[klinesRef.current.length - 1]?.close ?? 0;

    type PaperChartGroup = {
      entityKey: string;
      kind: 'position' | 'order';
      id: string;
      side: 'Buy' | 'Sell';
      orderType?: 'Limit' | 'Stop';
      qty: number;
      entryPrice: number;
      entryY: number;
      entryVisible: boolean;
      takeProfit: number | null;
      tpY: number | null;
      tpUsdt: number | null;
      stopLoss: number | null;
      slY: number | null;
      slUsdt: number | null;
      livePnlUsd: number;
      isDirty: boolean;
      rightScaleWidth: number;
      staggerPx: number;
      rightOffset: number;
      baseEntity: {
        kind: 'order' | 'position';
        id: string;
        side: 'Buy' | 'Sell';
        qty: number;
        entryPrice: number;
        takeProfit: number | null;
        stopLoss: number | null;
      };
    };

    const rawGroups: Omit<PaperChartGroup, 'staggerPx' | 'rightOffset'>[] = [];

    for (const pos of symbolPaperPositions) {
      const activeDraft =
        bracketDraft && bracketDraft.kind === 'position' && bracketDraft.id === pos.id
          ? bracketDraft
          : null;
      const effEntry = pos.entryPrice;
      const effTp = activeDraft ? activeDraft.takeProfit : pos.takeProfit;
      const effSl = activeDraft ? activeDraft.stopLoss : pos.stopLoss;
      const entryY = priceToY(effEntry);
      const tpY = effTp !== null && effTp > 0 ? priceToY(effTp) : null;
      const slY = effSl !== null && effSl > 0 ? priceToY(effSl) : null;
      const mark = liveMark > 0 ? liveMark : effEntry;
      const livePnlUsd = computePaperPositionPnl(pos, mark);

      rawGroups.push({
        entityKey: `position:${pos.id}`,
        kind: 'position',
        id: pos.id,
        side: pos.side,
        qty: pos.qty,
        entryPrice: effEntry,
        entryY,
        entryVisible: Number.isFinite(entryY) && entryY > 8 && entryY < h - 8,
        takeProfit: effTp,
        tpY: tpY !== null && Number.isFinite(tpY) && tpY > 8 && tpY < h - 8 ? tpY : null,
        tpUsdt: effTp !== null ? computeBracketLevelUsdt(pos.side, pos.qty, effEntry, effTp) : null,
        stopLoss: effSl,
        slY: slY !== null && Number.isFinite(slY) && slY > 8 && slY < h - 8 ? slY : null,
        slUsdt: effSl !== null ? computeBracketLevelUsdt(pos.side, pos.qty, effEntry, effSl) : null,
        livePnlUsd,
        isDirty: Boolean(activeDraft && hasBracketDraftChanges(activeDraft)),
        rightScaleWidth,
        baseEntity: {
          kind: 'position',
          id: pos.id,
          side: pos.side,
          qty: pos.qty,
          entryPrice: pos.entryPrice,
          takeProfit: pos.takeProfit,
          stopLoss: pos.stopLoss,
        },
      });
    }

    for (const ord of symbolPaperOrders) {
      const activeDraft =
        bracketDraft && bracketDraft.kind === 'order' && bracketDraft.id === ord.id
          ? bracketDraft
          : null;
      const effEntry = activeDraft ? activeDraft.entryPrice : ord.price;
      const effTp = activeDraft ? activeDraft.takeProfit : ord.takeProfit;
      const effSl = activeDraft ? activeDraft.stopLoss : ord.stopLoss;
      const entryY = priceToY(effEntry);
      const tpY = effTp !== null && effTp > 0 ? priceToY(effTp) : null;
      const slY = effSl !== null && effSl > 0 ? priceToY(effSl) : null;

      rawGroups.push({
        entityKey: `order:${ord.id}`,
        kind: 'order',
        id: ord.id,
        side: ord.side,
        orderType: ord.orderType,
        qty: ord.qty,
        entryPrice: effEntry,
        entryY,
        entryVisible: Number.isFinite(entryY) && entryY > 8 && entryY < h - 8,
        takeProfit: effTp,
        tpY: tpY !== null && Number.isFinite(tpY) && tpY > 8 && tpY < h - 8 ? tpY : null,
        tpUsdt: effTp !== null ? computeBracketLevelUsdt(ord.side, ord.qty, effEntry, effTp) : null,
        stopLoss: effSl,
        slY: slY !== null && Number.isFinite(slY) && slY > 8 && slY < h - 8 ? slY : null,
        slUsdt: effSl !== null ? computeBracketLevelUsdt(ord.side, ord.qty, effEntry, effSl) : null,
        livePnlUsd: 0,
        isDirty: Boolean(activeDraft && hasBracketDraftChanges(activeDraft)),
        rightScaleWidth,
        baseEntity: {
          kind: 'order',
          id: ord.id,
          side: ord.side,
          qty: ord.qty,
          entryPrice: ord.price,
          takeProfit: ord.takeProfit,
          stopLoss: ord.stopLoss,
        },
      });
    }

    const placedY: number[] = [];
    return rawGroups.map((group) => {
      let collisionCount = 0;
      for (const prevY of placedY) {
        if (Math.abs(prevY - group.entryY) < 22) collisionCount += 1;
      }
      const staggerPx = collisionCount * 8;
      const rightOffset = group.rightScaleWidth + 14 + staggerPx;
      placedY.push(group.entryY);
      return { ...group, staggerPx, rightOffset };
    });
  }, [
    chartSettings.trading.showPositionsAndOrders,
    symbolPaperPositions,
    symbolPaperOrders,
    bracketDraft,
    ticker?.lastPrice,
    displayedKlines,
    seriesVersion,
    viewportTick,
  ]);

  // Price Alert Line placement handlers (independent of Vela's native drawing tools)
  const handlePriceAlertPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const container = containerRef.current;
    const vp = bridgeRef.current?.viewport;
    if (!container || !vp) return;
    const rect = container.getBoundingClientRect();
    const rawY = e.clientY - rect.top;
    const y = Math.max(4, Math.min(Math.max(8, vp.height - 4), rawY));
    const rawPrice = vp.coords.yToPrice(y + vp.bounds.top, vp.scale, vp.bounds);
    if (!Number.isFinite(rawPrice) || rawPrice <= 0) return;
    const priceNum = Number(rawPrice);
    const refPrice =
      ticker?.lastPrice ?? klinesRef.current[klinesRef.current.length - 1]?.close ?? priceNum;
    setAlertHoverGuide({ y, price: priceNum, above: priceNum >= refPrice });
  };

  const handlePriceAlertPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    onActivatePane();
    e.preventDefault();
    e.stopPropagation();
    const container = containerRef.current;
    if (!container) return;
    const vp = bridgeRef.current?.viewport;
    const rect = container.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    const fallbackPrice =
      ticker?.lastPrice ?? klinesRef.current[klinesRef.current.length - 1]?.close ?? 0;

    let targetPrice = fallbackPrice;
    if (vp) {
      const clampedY = Math.max(4, Math.min(Math.max(8, vp.height - 4), localY));
      const rawPrice = vp.coords.yToPrice(clampedY + vp.bounds.top, vp.scale, vp.bounds);
      if (Number.isFinite(rawPrice) && rawPrice > 0) {
        targetPrice = Number(rawPrice);
      }
    }
    if (!Number.isFinite(targetPrice) || targetPrice <= 0) return;

    const refPrice = fallbackPrice > 0 ? fallbackPrice : targetPrice;
    const inferredCondition = targetPrice >= refPrice ? 'price_above' : 'price_below';
    const maxW = Math.max(280, rect.width || 420);
    const maxH = Math.max(240, rect.height || 320);
    setAlertDraft({
      x: Math.max(8, Math.min(maxW - 268, Math.max(toolbarGutterRef.current, localX - 120))),
      y: Math.max(40, Math.min(maxH - 295, localY + 12)),
      priceStr: targetPrice.toFixed(priceScale),
      conditionType: inferredCondition,
      frequency: 'once',
      channels: [...quickAlertChannels],
      note: '',
      saving: false,
      errorMsg: null,
    });
    void triggerHaptic('light');
  };

  const commitPriceAlert = async () => {
    if (!alertDraft) return;
    if (!onCreateAlert) {
      setAlertDraft((prev) =>
        prev ? { ...prev, saving: false, errorMsg: 'Alert handler unavailable' } : prev
      );
      return;
    }

    const isRectCond =
      alertDraft.conditionType === 'rect_enter' ||
      alertDraft.conditionType === 'rect_exit' ||
      alertDraft.conditionType === 'rect_inside' ||
      alertDraft.conditionType === 'rect_outside';
    const isTrendlineCond = isTrendlineAlertCondition(alertDraft.conditionType);
    const isFromRectangle = alertDraft.upperPriceStr !== undefined && !alertDraft.trendline;

    let thresholdValue = Number(alertDraft.priceStr);
    let thresholdUpper: number | null = null;
    let trendlinePayload: TrendlineAlertGeometry | null = null;

    if (isTrendlineCond && alertDraft.trendline) {
      const p1Parsed = Number(alertDraft.priceStr);
      const p2Parsed = Number(alertDraft.upperPriceStr ?? '');
      if (!Number.isFinite(p1Parsed) || p1Parsed <= 0 || !Number.isFinite(p2Parsed) || p2Parsed <= 0) {
        setAlertDraft((prev) =>
          prev
            ? { ...prev, saving: false, errorMsg: 'Enter valid trendline anchor prices above 0' }
            : prev
        );
        return;
      }
      trendlinePayload = {
        ...alertDraft.trendline,
        p1: p1Parsed,
        p2: p2Parsed,
      };
      thresholdValue = evaluateTrendlinePriceAt(trendlinePayload, Date.now()) ?? p2Parsed;
    } else if (isRectCond) {
      const upperParsed = Number(alertDraft.upperPriceStr ?? '');
      if (
        !Number.isFinite(thresholdValue) ||
        thresholdValue <= 0 ||
        !Number.isFinite(upperParsed) ||
        upperParsed <= 0
      ) {
        setAlertDraft((prev) =>
          prev ? { ...prev, saving: false, errorMsg: 'Enter valid top & bottom prices above 0' } : prev
        );
        return;
      }
      const low = Math.min(thresholdValue, upperParsed);
      const high = Math.max(thresholdValue, upperParsed);
      thresholdValue = low;
      thresholdUpper = high;
    } else if (isFromRectangle && alertDraft.conditionType === 'price_above') {
      // Greater Than on a rectangle targets the Top boundary
      const upperParsed = Number(alertDraft.upperPriceStr ?? '');
      if (!Number.isFinite(upperParsed) || upperParsed <= 0) {
        setAlertDraft((prev) =>
          prev ? { ...prev, saving: false, errorMsg: 'Enter a valid top price above 0' } : prev
        );
        return;
      }
      thresholdValue = upperParsed;
    } else if (!Number.isFinite(thresholdValue) || thresholdValue <= 0) {
      setAlertDraft((prev) =>
        prev ? { ...prev, saving: false, errorMsg: 'Enter a valid price above 0' } : prev
      );
      return;
    }

    setAlertDraft((prev) => (prev ? { ...prev, saving: true, errorMsg: null } : prev));
    try {
      const cleanNote = alertDraft.note.trim();
      await onCreateAlert({
        symbol,
        timeframe: interval,
        conditionType: alertDraft.conditionType,
        thresholdValue,
        ...(thresholdUpper !== null ? { thresholdUpper } : {}),
        ...(trendlinePayload ? { trendline: trendlinePayload } : {}),
        channels:
          alertDraft.channels.length > 0 ? alertDraft.channels : ['in_app', 'telegram', 'fcm'],
        frequency: alertDraft.frequency,
        ...(cleanNote ? { note: cleanNote } : {}),
      });
      void triggerHaptic('medium');
      setAlertDraft(null);
      setAlertHoverGuide(null);
      onClosePriceAlertTool?.();
    } catch (err) {
      setAlertDraft((prev) =>
        prev
          ? {
              ...prev,
              saving: false,
              errorMsg: err instanceof Error ? err.message : 'Failed to create alert',
            }
          : prev
      );
    }
  };

  const handleToggleAutoScale = () => {
    const chart = chartRef.current;
    if (!chart) return;
    const next = !autoScale;
    autoScalePrefRef.current = next;
    chart.renderer.set('autoScale', next);
    setAutoScale(next);
    scheduleOverlayDraw();
  };

  const handleToggleLogScale = () => {
    const chart = chartRef.current;
    if (!chart) return;
    const next = !logScale;
    chart.renderer.set({
      logScale: next,
      scaleMode: 'price',
    });
    setLogScale(next);
    if (next) setPercentScale(false);
    scheduleOverlayDraw();
  };

  const handleTogglePercentScale = () => {
    const chart = chartRef.current;
    if (!chart) return;
    const next = !percentScale;
    chart.renderer.set({
      scaleMode: next ? 'percent' : 'price',
      logScale: false,
    });
    setPercentScale(next);
    if (next) setLogScale(false);
    scheduleOverlayDraw();
  };

  const handleScrollToPresent = () => {
    const chart = chartRef.current;
    if (!chart) return;
    const frameGen = ++marketFrameGenRef.current;
    temporarilyAutoScalingRef.current = true;
    try {
      chart.renderer.set('autoScale', true);
      const native = getVelaNativeRenderer(chart) as { scrollToRealtime?: () => void } | null;
      if (typeof native?.scrollToRealtime === 'function') {
        native.scrollToRealtime();
      } else {
        chart.panBy(1000);
      }
    } catch {
      chart.panBy(1000);
    }
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (chartRef.current !== chart || marketFrameGenRef.current !== frameGen) return;
        if (!autoScalePrefRef.current) {
          try {
            chart.renderer.set('autoScale', false);
            setAutoScale(false);
          } catch {
            // Safe guard
          }
        }
        temporarilyAutoScalingRef.current = false;
      });
    });
    setIsViewingPast(false);
    scheduleOverlayDraw();
  };

  // Non-blocking pane activation + execution arrow tap hit-test + mobile crosshair dismiss
  const handlePanePointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    const targetEl = e.target as HTMLElement | null;
    if (
      targetEl?.closest(
        'textarea, input, .vela-dpop, .vela-popover, .vela-dialog, [data-slot="popover"], [data-slot="dialog-content"], [data-testid^="execution-detail-card-"], [data-testid^="paper-chart-pill-"], [data-testid^="paper-ghost-"], [data-testid^="paper-close-confirm-"]'
      )
    ) {
      executionArrowTapRef.current = null;
      return;
    }
    if (e.pointerType === 'touch') {
      isTouchInteractionRef.current = true;
    } else if (e.pointerType === 'mouse') {
      isTouchInteractionRef.current = false;
    }
    if (pendingChartCloseEntityKey) {
      setPendingChartCloseEntityKey(null);
    }
    if (activeBracketEntityKey && !hasBracketDraftChanges(bracketDraftRef.current)) {
      setActiveBracketEntityKey(null);
    }
    onActivatePane();

    const isUiControl = Boolean(
      targetEl?.closest(
        'button, [role="menu"], [role="menuitem"], [data-testid^="price-plus-menu-"], [data-testid^="mobile-crosshair-plus-"], [data-testid^="crosshair-plus-btn-"], [data-testid^="crosshair-pan-grab-"], [data-testid^="footprint-mode-bar-"], [aria-label="Set Price Alert on Chart"]'
      )
    );

    if (!isUiControl && !activeVelaToolRef.current && !plusMenuOpenRef.current) {
      const localPt = resolveVelaPlotLocalPoint(
        chartRef.current,
        containerRef.current,
        e.clientX,
        e.clientY
      );
      const hitTol = e.pointerType === 'touch' ? 28 : 19;
      const hitCluster = localPt
        ? hitTestExecutionArrow(renderedExecutionArrowsRef.current, localPt.x, localPt.y, hitTol)
        : null;
      if (hitCluster || selectedExecutionClusterIdRef.current) {
        executionArrowTapRef.current = {
          clientX: e.clientX,
          clientY: e.clientY,
          time: Date.now(),
          hit: hitCluster,
        };
      } else {
        executionArrowTapRef.current = null;
      }
    } else {
      executionArrowTapRef.current = null;
    }

    if (mobileCrosshairRef.current && !plusMenuOpenRef.current && !isUiControl) {
      cursorTapCandidateRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        time: Date.now(),
      };
    } else {
      cursorTapCandidateRef.current = null;
    }
  };

  const handlePanePointerUpCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    const arrowTap = executionArrowTapRef.current;
    executionArrowTapRef.current = null;
    if (arrowTap) {
      const moved = Math.hypot(e.clientX - arrowTap.clientX, e.clientY - arrowTap.clientY);
      const elapsed = Date.now() - arrowTap.time;
      if (moved <= 10 && elapsed <= 450) {
        if (arrowTap.hit) {
          const hit = arrowTap.hit;
          lastExecutionArrowTapMsRef.current = Date.now();
          setSelectedExecutionCluster((prev) => (prev?.id === hit.id ? null : hit));
          triggerHaptic('light');
          cursorTapCandidateRef.current = null;
          return;
        }
        if (selectedExecutionClusterIdRef.current) {
          setSelectedExecutionCluster(null);
        }
      }
    }

    const tap = cursorTapCandidateRef.current;
    cursorTapCandidateRef.current = null;
    if (!tap || !mobileCrosshairRef.current) return;
    const moved = Math.hypot(e.clientX - tap.clientX, e.clientY - tap.clientY);
    const elapsed = Date.now() - tap.time;
    if (moved <= 8 && elapsed <= 400) {
      lastMobileCrosshairDismissMsRef.current = Date.now();
      updateMobileCrosshair(null);
    }
  };

  const latestCandle = displayedKlines[displayedKlines.length - 1] ?? null;
  const mobileCrosshairCandle =
    mobileCrosshair?.timeSec != null
      ? displayedKlines.find((c) => c.time === mobileCrosshair.timeSec) ?? null
      : null;
  const displayedCandle = hoverInfo?.candle ?? mobileCrosshairCandle ?? latestCandle;
  const candleBull = displayedCandle ? displayedCandle.close >= displayedCandle.open : true;
  const latestBull = latestCandle ? latestCandle.close >= latestCandle.open : true;
  const bullCandleColor = chartSettings.symbol.bodyUpColor || '#ffffff';
  const bearCandleColor = chartSettings.symbol.bodyDownColor || '#5a96ff';
  const activeCandleOhlcColor = candleBull ? bullCandleColor : bearCandleColor;
  const livePriceLabelBg = latestBull ? bullCandleColor : bearCandleColor;
  const livePriceLabelFg = getContrastTextColor(livePriceLabelBg);
  const barCountdownText = !replayActive
    ? formatBarCountdown(latestCandle?.time, interval, Date.now())
    : null;
  barCountdownTextRef.current = barCountdownText;

  // Magic button handler: cleanly hides/restores ALL indicators + ALL Vela drawings on this chart
  const handleToggleMagicHide = useCallback(() => {
    const chart = chartRef.current;
    const nextHidden = !magicHiddenRef.current;
    magicHiddenRef.current = nextHidden;
    setMagicHidden(nextHidden);

    if (chart) {
      try {
        if (nextHidden) {
          const visibleIds = chart.drawings
            .all()
            .filter((d) => d.visible !== false)
            .map((d) => d.id);
          magicHiddenDrawingIdsRef.current = new Set(visibleIds);
          suppressDrawingPersistRef.current = true;
          chart.drawings.select(null);
          if (visibleIds.length > 0) {
            chart.drawings.updateMany(
              visibleIds.map((id) => ({ id, patch: { visible: false } }))
            );
          }
          suppressDrawingPersistRef.current = false;
        } else {
          const existingIds = new Set(chart.drawings.all().map((d) => d.id));
          const toRestore = Array.from(magicHiddenDrawingIdsRef.current).filter((id) =>
            existingIds.has(id)
          );
          magicHiddenDrawingIdsRef.current.clear();
          suppressDrawingPersistRef.current = true;
          if (toRestore.length > 0) {
            chart.drawings.updateMany(
              toRestore.map((id) => ({ id, patch: { visible: true } }))
            );
          }
          suppressDrawingPersistRef.current = false;
        }
      } catch {
        suppressDrawingPersistRef.current = false;
      }
      emitDrawingUiState();
    }
    scheduleOverlayDraw();
  }, [emitDrawingUiState, scheduleOverlayDraw]);

  const defaultQuickOrderQty = instrument?.minOrderQty ?? 0.01;
  const liveRefPrice =
    ticker?.lastPrice ?? klinesRef.current[klinesRef.current.length - 1]?.close ?? 0;
  const leftHudOffsetPx = toolbarGutterPx + 8;

  return (
    <div
      ref={paneRootRef}
      data-testid={`chart-pane-${paneId}`}
      onPointerDownCapture={handlePanePointerDownCapture}
      onPointerUpCapture={handlePanePointerUpCapture}
      onTouchStart={handleTouchStartChart}
      onTouchMove={handleTouchMoveChart}
      onTouchEnd={handleTouchEndChart}
      onTouchCancel={handleTouchEndChart}
      style={{
        backgroundColor: chartSettings.canvas.bgColor || '#000000',
      }}
      className={`${
        isMaximized ? '!absolute inset-0 z-20' : 'relative'
      } flex flex-col overflow-hidden min-h-0 min-w-0 ${
        isHiddenBehindMaximized ? 'opacity-0 pointer-events-none invisible' : ''
      } ${
        isMultiPane
          ? isActive
            ? 'ring-1 ring-inset ring-primary/75'
            : 'ring-1 ring-inset ring-border'
          : ''
      }`}
    >
      {isMultiPane && isActive && (
        <div
          aria-hidden="true"
          data-testid={`active-pane-pulse-border-${paneId}`}
          className="pointer-events-none absolute inset-0 z-30 border border-chart-2/80 animate-active-pane-pulse"
        />
      )}
      {/* Compact OHLCV Legend Bar + Per-Indicator Separate Panels (automatically clears Vela's left drawing toolbar gutter & top-right bias box) */}
      <div
        style={{ left: leftHudOffsetPx, right: priceAxisWidthPx + 8 }}
        className={`pointer-events-none absolute top-1.5 ${
          !magicHidden &&
          indicators.smc.enabled &&
          indicators.smc.showMtfTable &&
          !hiddenIndicatorKeys.has('smc')
            ? hasVelaPaneControls
              ? 'pr-[54px] sm:pr-[206px]'
              : 'pr-[54px] sm:pr-[176px]'
            : ''
        } z-20 flex flex-col items-start gap-1 text-[9.5px] sm:text-[11px]`}
      >
        <div className="flex flex-wrap items-center gap-x-1.5 sm:gap-x-2 gap-y-0.5 max-w-full">
        {chartSettings.statusLine.showTitle && (
          <span
            onPointerDownCapture={
              (isMultiPane || isMaximized) && doubleClickHudToMaximize && onToggleMaximizePane
                ? (e) => {
                    if (e.pointerType !== 'touch') return;
                    hudTitleTouchStartRef.current = { x: e.clientX, y: e.clientY };
                  }
                : undefined
            }
            onPointerUp={
              (isMultiPane || isMaximized) && doubleClickHudToMaximize && onToggleMaximizePane
                ? (e) => {
                    if (e.pointerType !== 'touch') return;
                    const start = hudTitleTouchStartRef.current;
                    hudTitleTouchStartRef.current = null;
                    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 14) {
                      hudTitleTouchTapRef.current = null;
                      return;
                    }
                    const now = Date.now();
                    const prev = hudTitleTouchTapRef.current;
                    if (
                      prev &&
                      now - prev.time <= 420 &&
                      Math.hypot(e.clientX - prev.x, e.clientY - prev.y) <= 36
                    ) {
                      hudTitleTouchTapRef.current = null;
                      lastHudTouchMaximizeMsRef.current = now;
                      e.stopPropagation();
                      void triggerHaptic('light');
                      onToggleMaximizePane();
                      return;
                    }
                    hudTitleTouchTapRef.current = { x: e.clientX, y: e.clientY, time: now };
                  }
                : undefined
            }
            onDoubleClick={
              (isMultiPane || isMaximized) && doubleClickHudToMaximize && onToggleMaximizePane
                ? (e) => {
                    e.stopPropagation();
                    if (Date.now() - lastHudTouchMaximizeMsRef.current <= 500) return;
                    onToggleMaximizePane();
                  }
                : undefined
            }
            title={
              (isMultiPane || isMaximized) && doubleClickHudToMaximize && onToggleMaximizePane
                ? isMaximized
                  ? 'Double-click to restore panel grid'
                  : 'Double-click to maximize panel'
                : undefined
            }
            style={{
              backgroundColor:
                chartSettings.statusLine.bgOpacity > 0
                  ? `rgba(18, 18, 18, ${(chartSettings.statusLine.bgOpacity / 100).toFixed(2)})`
                  : 'transparent',
            }}
            className={`font-sans text-[11px] sm:text-sm font-bold tracking-wide text-foreground px-1 sm:px-1.5 py-0.5 rounded whitespace-nowrap inline-flex items-center gap-1 sm:gap-1.5 max-w-full overflow-hidden ${
              (isMultiPane || isMaximized) && doubleClickHudToMaximize && onToggleMaximizePane
                ? 'pointer-events-auto cursor-pointer select-none touch-manipulation'
                : ''
            }`}
          >
            {chartSettings.statusLine.showOpenMarketStatus && (
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
            )}
            <span className="truncate">
              {symbol} · {INTERVAL_LABELS[interval]}
              {replayActive
                ? ' · REPLAY'
                : !isMultiPane
                  ? isCryptocapUsdtD(symbol)
                    ? ' · CRYPTOCAP INDEX · %'
                    : ' · BYBIT PERP'
                  : ''}
            </span>
          </span>
        )}
        {/* Red Tag Watchlist Toggle Button right between BYBIT PERP and Magic Button (Desktop & Mobile) */}
        {onToggleRedFlag && (
          <button
            type="button"
            data-testid={`red-tag-btn-${paneId}`}
            data-red-flagged={isRedFlagged ? 'true' : 'false'}
            onClick={(e) => {
              e.stopPropagation();
              onToggleRedFlag(symbol);
            }}
            aria-pressed={isRedFlagged}
            aria-label={
              isRedFlagged
                ? `Remove ${symbol} from Red List`
                : `Add ${symbol} to Red List`
            }
            title={
              isRedFlagged
                ? `${symbol} is in Red List — click to remove`
                : `Add ${symbol} to Red List`
            }
            className={`pointer-events-auto w-5 h-5 rounded inline-flex items-center justify-center transition-colors cursor-pointer touch-manipulation shrink-0 ${
              isRedFlagged
                ? 'bg-background/85 text-[#ff4d57] border border-[#ff4d57]/40 hover:bg-rose-950/60 shadow-[0_0_8px_rgba(255,77,87,0.22)]'
                : 'bg-background/85 text-muted-foreground hover:text-[#ff4d57] hover:bg-accent border border-border'
            }`}
          >
            <RedTagFlagIcon className="w-3.5 h-3.5" />
          </button>
        )}
        {/* Tiny Magic Button right beside BYBIT PERP to hide/show all indicators & drawings */}
        <button
          type="button"
          data-testid={`magic-hide-btn-${paneId}`}
          onClick={(e) => {
            e.stopPropagation();
            handleToggleMagicHide();
          }}
          aria-pressed={magicHidden}
          aria-label={
            magicHidden
              ? 'Show all indicators and drawings'
              : 'Hide all indicators and drawings'
          }
          title={
            magicHidden
              ? 'Magic Clean View ON — click to restore indicators & drawings'
              : 'Hide all indicators & drawings'
          }
          className={`pointer-events-auto w-5 h-5 rounded inline-flex items-center justify-center transition-colors cursor-pointer touch-manipulation shrink-0 ${
            magicHidden
              ? 'bg-chart-2/22 text-chart-1 ring-1 ring-chart-2/65 shadow-[0_0_8px_rgba(129,140,248,0.28)]'
              : 'bg-background/85 text-muted-foreground hover:text-chart-1 hover:bg-accent border border-border'
          }`}
        >
          <WandSparkles className="w-3 h-3" aria-hidden="true" />
        </button>
        {/* Multi-Pane Crosshair Synchronization Toggle directly in each pane's HUD */}
        {isMultiPane && onToggleCrosshairSync && (
          <button
            type="button"
            data-testid={`pane-crosshair-sync-toggle-${paneId}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleCrosshairSync();
            }}
            aria-pressed={syncCrosshairEnabled}
            aria-label={
              syncCrosshairEnabled
                ? 'Disable crosshair synchronization across all open charts'
                : 'Enable crosshair synchronization across all open charts'
            }
            title={
              syncCrosshairEnabled
                ? 'Crosshair Sync ON — Replicating crosshair across all charts (Click to disable)'
                : 'Crosshair Sync OFF — Click to synchronize crosshair across all charts'
            }
            className={`pointer-events-auto h-5 px-1.5 rounded inline-flex items-center gap-1 text-[10px] font-medium transition-colors cursor-pointer touch-manipulation shrink-0 ${
              syncCrosshairEnabled
                ? 'bg-emerald-500/20 text-emerald-400 ring-1 ring-emerald-500/60'
                : 'bg-background/85 text-muted-foreground hover:text-foreground hover:bg-accent border border-border'
            }`}
          >
            <Crosshair className="w-3 h-3" aria-hidden="true" />
            <span className="hidden sm:inline">Sync</span>
          </button>
        )}
        {/* Multi-Pane Maximize / Restore Panel Toggle right in each pane HUD */}
        {(isMultiPane || isMaximized) && onToggleMaximizePane && (
          <button
            type="button"
            data-testid={`pane-maximize-toggle-${paneId}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleMaximizePane();
            }}
            aria-pressed={isMaximized}
            aria-label={isMaximized ? 'Restore panel grid' : 'Maximize panel'}
            title={
              isMaximized
                ? `Restore panel grid${maximizeShortcutHint ? ` (${maximizeShortcutHint})` : ''}`
                : `Maximize panel${maximizeShortcutHint ? ` (${maximizeShortcutHint})` : ''}`
            }
            className={`pointer-events-auto h-5 px-1.5 rounded inline-flex items-center gap-1 text-[10px] font-medium transition-colors cursor-pointer touch-manipulation shrink-0 ${
              isMaximized
                ? 'bg-chart-2/20 text-chart-1 ring-1 ring-chart-2/65'
                : 'bg-background/85 text-muted-foreground hover:text-foreground hover:bg-accent border border-border'
            }`}
          >
            {isMaximized ? (
              <Minimize2 className="w-3 h-3" aria-hidden="true" />
            ) : (
              <Maximize2 className="w-3 h-3" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">{isMaximized ? 'Restore' : 'Max'}</span>
          </button>
        )}
        {displayedCandle && chartSettings.statusLine.showOhlc && (
          <span
            style={{
              backgroundColor:
                chartSettings.statusLine.bgOpacity > 0
                  ? `rgba(7, 9, 14, ${(chartSettings.statusLine.bgOpacity / 100).toFixed(2)})`
                  : 'transparent',
            }}
            className="font-mono-tabular flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[#8b96a8] px-1.5 py-0.5 rounded"
          >
            <span className="whitespace-nowrap">
              O{' '}
              <strong style={{ color: activeCandleOhlcColor }}>
                {formatPrice(displayedCandle.open, priceScale)}
              </strong>
            </span>
            <span className="whitespace-nowrap">
              H{' '}
              <strong style={{ color: activeCandleOhlcColor }}>
                {formatPrice(displayedCandle.high, priceScale)}
              </strong>
            </span>
            <span className="whitespace-nowrap">
              L{' '}
              <strong style={{ color: activeCandleOhlcColor }}>
                {formatPrice(displayedCandle.low, priceScale)}
              </strong>
            </span>
            <span className="whitespace-nowrap">
              C{' '}
              <strong style={{ color: activeCandleOhlcColor }}>
                {formatPrice(displayedCandle.close, priceScale)}
              </strong>
            </span>
            {(chartSettings.statusLine.showBarChange && displayedCandle.open !== 0) ||
            chartSettings.statusLine.showVolume ? (
              <span className="inline-flex items-center gap-x-2 whitespace-nowrap basis-full sm:basis-auto">
                {chartSettings.statusLine.showBarChange && displayedCandle.open !== 0 && (
                  <span style={{ color: activeCandleOhlcColor }} className="font-semibold">
                    {formatCandleChange(displayedCandle.open, displayedCandle.close, priceScale).combined}
                  </span>
                )}
                {chartSettings.statusLine.showVolume && (
                  <span className="text-[#94a3b8]">
                    Vol {formatCompactNumber(displayedCandle.volume)}
                  </span>
                )}
              </span>
            ) : null}
          </span>
        )}
        {(chartSettings.statusLine.showBuySellButtons ||
          chartSettings.trading.showBuySellButtons) &&
          ticker &&
          onTradeFromDrawing && (
            <div className="pointer-events-auto inline-flex items-center gap-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const entry = ticker.bid1Price || ticker.lastPrice;
                  onTradeFromDrawing({
                    symbol,
                    side: 'Sell',
                    orderType: 'Market',
                    entryPrice: Number(entry.toFixed(priceScale)),
                    takeProfit: Number((entry * 0.98).toFixed(priceScale)),
                    stopLoss: Number((entry * 1.01).toFixed(priceScale)),
                  });
                }}
                className="px-1.5 py-0.5 rounded bg-[#f43f5e]/90 hover:bg-[#f43f5e] text-white font-mono-tabular text-[10px] font-bold cursor-pointer"
              >
                SELL {formatPrice(ticker.bid1Price || ticker.lastPrice, priceScale)}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const entry = ticker.ask1Price || ticker.lastPrice;
                  onTradeFromDrawing({
                    symbol,
                    side: 'Buy',
                    orderType: 'Market',
                    entryPrice: Number(entry.toFixed(priceScale)),
                    takeProfit: Number((entry * 1.02).toFixed(priceScale)),
                    stopLoss: Number((entry * 0.99).toFixed(priceScale)),
                  });
                }}
                className="px-1.5 py-0.5 rounded bg-[#2962ff]/90 hover:bg-[#2962ff] text-white font-mono-tabular text-[10px] font-bold cursor-pointer"
              >
                BUY {formatPrice(ticker.ask1Price || ticker.lastPrice, priceScale)}
              </button>
            </div>
          )}
        {!isMultiPane && !replayActive && ticker && (
          <span className="hidden sm:inline font-mono-tabular text-muted-foreground bg-background/85 px-1.5 py-0.5 rounded">
            Mark {formatPrice(ticker.markPrice, priceScale)}
          </span>
        )}
        {(loadingMore || jumpingDate) && (
          <span className="text-emerald-400 bg-background/85 px-1.5 py-0.5 rounded">
            {jumpingDate ? 'Jumping to date...' : 'Loading history...'}
          </span>
        )}
        {chartType === 'footprint' && !magicHidden && (
          <div
            data-testid={`footprint-mode-bar-${paneId}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="pointer-events-auto inline-flex items-center gap-0.5 bg-popover/90 border border-border rounded px-1 py-0.5"
          >
            {(
              [
                { id: 'split', label: 'Split' },
                { id: 'delta', label: 'Δ' },
                { id: 'cluster', label: 'Cluster' },
                { id: 'total', label: 'Vol' },
                { id: 'ladder', label: 'Ladder' },
              ] as const
            ).map((m) => {
              const active = footprintMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setFootprintMode(m.id);
                  }}
                  className={`px-1.5 py-0.5 rounded text-[9.5px] font-semibold transition-colors cursor-pointer touch-manipulation ${
                    active
                      ? 'bg-chart-2/20 text-chart-1'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setFootprintShowVa((v) => !v);
              }}
              aria-pressed={footprintShowVa}
              title="Toggle 70% Value Area bracket"
              className={`ml-0.5 px-1.5 py-0.5 rounded text-[9.5px] font-semibold border-l border-border transition-colors cursor-pointer touch-manipulation ${
                footprintShowVa ? 'text-chart-1' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              VA
            </button>
          </div>
        )}
        </div>

        {/* Separate panel row per active indicator with individual Hide/Unhide, Settings, and Remove */}
        {!magicHidden &&
          (() => {
            const activeRows: Array<{
              key: string;
              label: string;
              colors: string[];
              onRemove?: () => void;
            }> = [];
            if (indicators.smc.enabled) {
              activeRows.push({
                key: 'smc',
                label: 'SMC',
                colors: [indicators.smc.levelColor || '#facc15'],
                onRemove: onChangeIndicators
                  ? () =>
                      onChangeIndicators({
                        ...indicators,
                        smc: { ...indicators.smc, enabled: false },
                      })
                  : undefined,
              });
            }
            const plLegendCfg = normalizePeriodLevelsConfig(indicators.periodLevels, indicators.smc);
            if (plLegendCfg.enabled) {
              const plColors: string[] = [];
              if (plLegendCfg.showDaily) plColors.push(plLegendCfg.dailyColor);
              if (plLegendCfg.showWeekly) plColors.push(plLegendCfg.weeklyColor);
              if (plLegendCfg.showMonthly) plColors.push(plLegendCfg.monthlyColor);
              const plParts: string[] = [];
              if (plLegendCfg.showDaily) plParts.push('PD');
              if (plLegendCfg.showWeekly) plParts.push('PW');
              if (plLegendCfg.showMonthly) plParts.push('PM');
              activeRows.push({
                key: 'periodLevels',
                label: plParts.length > 0 ? plParts.join('/') : 'PD/PW/PM',
                colors: plColors.length > 0 ? plColors : [plLegendCfg.dailyColor],
                onRemove: onChangeIndicators
                  ? () =>
                      onChangeIndicators({
                        ...indicators,
                        periodLevels: { ...plLegendCfg, enabled: false },
                      })
                  : undefined,
              });
            }
            if (indicators.smc.showHtfCandle !== false) {
              activeRows.push({
                key: 'htf',
                label: 'HTF',
                colors: ['#00f2ff'],
                onRemove: onChangeIndicators
                  ? () =>
                      onChangeIndicators({
                        ...indicators,
                        smc: { ...indicators.smc, showHtfCandle: false },
                      })
                  : undefined,
              });
            }
            if (indicators.ema20 || indicators.ema50) {
              const pairColors: string[] = [];
              if (indicators.ema20) pairColors.push(indicatorStyles.ema20.color);
              if (indicators.ema50) pairColors.push(indicatorStyles.ema50.color);
              activeRows.push({
                key: 'ema20_50',
                label: 'E20,50',
                colors: pairColors,
                onRemove: onChangeIndicators
                  ? () =>
                      onChangeIndicators({
                        ...indicators,
                        ema20: false,
                        ema50: false,
                      })
                  : undefined,
              });
            }
            if (indicators.ema200) {
              activeRows.push({
                key: 'ema200',
                label: 'E200',
                colors: [indicatorStyles.ema200.color],
                onRemove: onChangeIndicators
                  ? () => onChangeIndicators({ ...indicators, ema200: false })
                  : undefined,
              });
            }
            if (indicators.sma50) {
              activeRows.push({
                key: 'sma50',
                label: 'S50',
                colors: [indicatorStyles.sma50.color],
                onRemove: onChangeIndicators
                  ? () => onChangeIndicators({ ...indicators, sma50: false })
                  : undefined,
              });
            }
            if (indicators.vwap) {
              activeRows.push({
                key: 'vwap',
                label: 'VWAP',
                colors: [indicatorStyles.vwap.color],
                onRemove: onChangeIndicators
                  ? () => onChangeIndicators({ ...indicators, vwap: false })
                  : undefined,
              });
            }
            if (indicators.bb) {
              activeRows.push({
                key: 'bb',
                label: 'BB',
                colors: [indicatorStyles.bb.upperColor],
                onRemove: onChangeIndicators
                  ? () => onChangeIndicators({ ...indicators, bb: false })
                  : undefined,
              });
            }
            if (indicators.volume) {
              activeRows.push({
                key: 'volume',
                label: 'VOL',
                colors: ['#10b981'],
                onRemove: onChangeIndicators
                  ? () => onChangeIndicators({ ...indicators, volume: false })
                  : undefined,
              });
            }
            if (indicators.volumeProfile) {
              activeRows.push({
                key: 'volumeProfile',
                label: 'VP',
                colors: ['#38bdf8'],
                onRemove: onChangeIndicators
                  ? () => onChangeIndicators({ ...indicators, volumeProfile: false })
                  : undefined,
              });
            }
            if (indicators.tickLevel) {
              activeRows.push({
                key: 'tickLevel',
                label: 'TL',
                colors: ['#a78bfa'],
                onRemove: onChangeIndicators
                  ? () => onChangeIndicators({ ...indicators, tickLevel: false })
                  : undefined,
              });
            }
            if (indicators.rsi) {
              activeRows.push({
                key: 'rsi',
                label: 'RSI',
                colors: [rsiCfg.rsi1Color],
                onRemove: onChangeIndicators
                  ? () => onChangeIndicators({ ...indicators, rsi: false })
                  : undefined,
              });
            }
            if (indicators.macd) {
              activeRows.push({
                key: 'macd',
                label: 'MACD',
                colors: [indicatorStyles.macd.macdColor],
                onRemove: onChangeIndicators
                  ? () => onChangeIndicators({ ...indicators, macd: false })
                  : undefined,
              });
            }
            if (indicators.atr) {
              activeRows.push({
                key: 'atr',
                label: 'ATR',
                colors: [indicatorStyles.atr.color],
                onRemove: onChangeIndicators
                  ? () => onChangeIndicators({ ...indicators, atr: false })
                  : undefined,
              });
            }
            if (vbConfig.enabled) {
              const vbColors = resolveVolumeBubbleColors(vbConfig);
              activeRows.push({
                key: 'volumeBubbles',
                label: 'Vol Bubbles',
                colors: [vbColors.buyColor, vbColors.sellColor, vbColors.mixColor],
                onRemove: onChangeIndicators
                  ? () =>
                      onChangeIndicators({
                        ...indicators,
                        volumeBubbles: { ...vbConfig, enabled: false },
                      })
                  : undefined,
              });
            }
            for (const script of customScripts) {
              if (!script.enabled) continue;
              activeRows.push({
                key: `custom:${script.id}`,
                label: script.name,
                colors: ['#38bdf8'],
                onRemove: onToggleCustomScript
                  ? () => onToggleCustomScript(script.id)
                  : undefined,
              });
            }

            if (activeRows.length === 0) return null;

            const toggleRowVisibility = (rowKey: string) => {
              const nextSet = new Set(hiddenIndicatorKeysRef.current);
              const nextHidden = !nextSet.has(rowKey);
              if (nextHidden) nextSet.add(rowKey);
              else nextSet.delete(rowKey);
              hiddenIndicatorKeysRef.current = nextSet;
              const nextSorted = Array.from(nextSet).sort();
              if (onChangeHiddenIndicatorKeys) {
                onChangeHiddenIndicatorKeys(nextSorted);
              } else {
                setLocalHiddenIndicatorKeys(nextSet);
                try {
                  localStorage.setItem(
                    'sentinel_hidden_indicators_v1',
                    JSON.stringify(nextSorted)
                  );
                } catch {
                  // Ignore storage quota errors
                }
              }
              if (rowKey.startsWith('custom:')) {
                indicatorVersionRef.current += 1;
                handlesRef.current.custom?.setInputs({
                  bridgeId: bridgeIdRef.current,
                  version: indicatorVersionRef.current,
                });
              }
              if (rowKey === 'volume' && chartRef.current) {
                invalidateVelaScene(chartRef.current);
              }
              scheduleOverlayDraw();
            };

            const toggleCollapsed = () => {
              setIndicatorsListCollapsed((prev) => {
                const next = !prev;
                try {
                  localStorage.setItem('sentinel_indicators_collapsed_v1', next ? '1' : '0');
                } catch {
                  // Ignore storage quota errors
                }
                return next;
              });
            };

            return (
              <div
                data-testid={`indicator-legend-stack-${paneId}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                className="pointer-events-auto flex flex-col items-start gap-[3px] select-none"
              >
                {indicatorsListCollapsed ? (
                  <button
                    type="button"
                    data-testid={`indicator-legend-expand-${paneId}`}
                    onClick={toggleCollapsed}
                    title={`Show ${activeRows.length} active indicator${activeRows.length === 1 ? '' : 's'}`}
                    aria-expanded={false}
                    className="inline-flex items-center gap-1 px-1.5 h-5 rounded bg-background/85 hover:bg-accent border border-border text-[10.5px] font-mono-tabular font-medium text-foreground/90 cursor-pointer transition-colors"
                  >
                    <ChevronDown className="w-3 h-3 text-muted-foreground" aria-hidden="true" />
                    <span>{activeRows.length}</span>
                  </button>
                ) : (
                  <>
                    {activeRows.map((row) => {
                      const isHidden = hiddenIndicatorKeys.has(row.key);
                      return (
                        <div
                          key={row.key}
                          data-testid={`indicator-legend-row-${paneId}-${row.key}`}
                          data-hidden={isHidden ? 'true' : 'false'}
                          className={`group flex items-center gap-1.5 px-1.5 h-[22px] rounded border transition-colors ${
                            isHidden
                              ? 'bg-background/70 border-border/60 text-muted-foreground'
                              : 'bg-background/65 sm:bg-background/45 hover:bg-[#0d1117]/92 border-border/50 sm:border-transparent hover:border-border text-foreground/90'
                          }`}
                        >
                          <span className="inline-flex items-center gap-[2px] shrink-0" aria-hidden="true">
                            {row.colors.map((c, idx) => (
                              <span
                                key={`${row.key}-dot-${idx}`}
                                className={`w-1.5 h-1.5 rounded-full transition-opacity ${
                                  isHidden ? 'opacity-30' : 'opacity-90'
                                }`}
                                style={{ backgroundColor: c }}
                              />
                            ))}
                          </span>
                          <span
                            className={`text-[10.5px] sm:text-[11px] font-medium leading-none truncate max-w-[160px] ${
                              isHidden ? 'line-through opacity-60' : ''
                            }`}
                          >
                            {row.label}
                          </span>
                          <div
                            className={`flex items-center gap-0.5 ml-0.5 transition-opacity ${
                              isHidden
                                ? 'opacity-100'
                                : 'opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100'
                            }`}
                          >
                            <button
                              type="button"
                              data-testid={`indicator-toggle-eye-${paneId}-${row.key}`}
                              onClick={() => toggleRowVisibility(row.key)}
                              aria-pressed={isHidden}
                              aria-label={isHidden ? `Show ${row.label}` : `Hide ${row.label}`}
                              title={isHidden ? `Show ${row.label}` : `Hide ${row.label}`}
                              className={`w-5 h-5 sm:w-4 sm:h-4 rounded inline-flex items-center justify-center cursor-pointer transition-colors ${
                                isHidden
                                  ? 'text-amber-400 hover:bg-accent'
                                  : 'text-muted-foreground hover:text-foreground hover:bg-accent'
                              }`}
                            >
                              {isHidden ? (
                                <EyeOff className="w-3.5 h-3.5 sm:w-3 sm:h-3" aria-hidden="true" />
                              ) : (
                                <Eye className="w-3.5 h-3.5 sm:w-3 sm:h-3" aria-hidden="true" />
                              )}
                            </button>
                            {onOpenIndicators && (
                              <button
                                type="button"
                                data-testid={`indicator-settings-btn-${paneId}-${row.key}`}
                                onClick={() => onOpenIndicators(row.key)}
                                aria-label={`${row.label} settings`}
                                title="Settings"
                                className="w-5 h-5 sm:w-4 sm:h-4 rounded inline-flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent cursor-pointer transition-colors"
                              >
                                <Settings2 className="w-3.5 h-3.5 sm:w-3 sm:h-3" aria-hidden="true" />
                              </button>
                            )}
                            {row.onRemove && (
                              <button
                                type="button"
                                data-testid={`indicator-remove-btn-${paneId}-${row.key}`}
                                onClick={row.onRemove}
                                aria-label={`Remove ${row.label}`}
                                title="Remove"
                                className="w-5 h-5 sm:w-4 sm:h-4 rounded inline-flex items-center justify-center text-muted-foreground hover:text-rose-400 hover:bg-rose-500/15 cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5 sm:w-3 sm:h-3" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    <button
                      type="button"
                      data-testid={`indicator-legend-collapse-${paneId}`}
                      onClick={toggleCollapsed}
                      title="Collapse indicators list"
                      aria-expanded={true}
                      className="inline-flex items-center justify-center w-6 h-4 rounded bg-background/75 hover:bg-accent border border-border/80 text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                    >
                      <ChevronUp className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </>
                )}
              </div>
            );
          })()}
      </div>

      {/* Optional Background Symbol Watermark */}
      {chartSettings.canvas.showWatermark && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[1] flex items-center justify-center select-none"
        >
          <div className="font-sans text-3xl sm:text-5xl font-extrabold tracking-[0.14em] text-foreground/[0.04] uppercase">
            {symbol} · {INTERVAL_LABELS[interval]}
          </div>
        </div>
      )}

      {/* Multi-Timeframe SMC Sentinel Bias — Vertical compact stack flush to top-right corner on Mobile */}
      {!magicHidden &&
        displayedKlines.length >= 2 &&
        !(loading && klines.length === 0) &&
        indicators.smc.enabled &&
        indicators.smc.showMtfTable &&
        !hiddenIndicatorKeys.has('smc') && (
        <div
          data-testid={`mobile-smc-bias-${paneId}`}
          aria-label="SMC Sentinel Bias"
          style={{ right: priceAxisWidthPx + 4 }}
          className="pointer-events-none sm:hidden absolute top-0.5 z-20 bg-popover/92 border border-border rounded px-1 py-0.5 text-[8px] leading-tight font-mono-tabular shadow-md"
        >
          <div className="font-sans text-[8px] leading-none tracking-wider uppercase text-muted-foreground font-bold mb-0.5 text-center border-b border-border pb-0.5">
            BIAS
          </div>
          <div className="flex flex-col gap-[1px]">
            {MTF_INTERVALS.map((tf) => {
              const bias = mtfBias[tf] ?? 'Neutral';
              const tfLabel = tf === 'D' ? 'D' : INTERVAL_LABELS[tf];
              const color =
                bias === 'Bullish'
                  ? 'text-emerald-400'
                  : bias === 'Bearish'
                    ? 'text-rose-400'
                    : 'text-muted-foreground';
              return (
                <div key={tf} className="flex items-center justify-between gap-1.5">
                  <span className="text-muted-foreground">{tfLabel}</span>
                  <span className={`font-bold w-2 text-center ${color}`}>
                    {bias === 'Bullish' ? 'B' : bias === 'Bearish' ? 'b' : '-'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Multi-Timeframe SMC Sentinel Bias — Positioned beside Vela's top-right pane control button on Desktop */}
      {!magicHidden &&
        displayedKlines.length >= 2 &&
        !(loading && klines.length === 0) &&
        indicators.smc.enabled &&
        indicators.smc.showMtfTable &&
        !hiddenIndicatorKeys.has('smc') && (
        <div
          data-testid={`desktop-smc-bias-${paneId}`}
          aria-label="SMC Multi-Timeframe Trend Table"
          style={{ right: priceAxisWidthPx + (hasVelaPaneControls ? 36 : 6) }}
          className="pointer-events-none hidden sm:block absolute top-1 z-10 bg-popover/92 border border-border rounded px-2 py-1 text-[10px] font-mono-tabular shadow-md"
        >
          <div className="font-sans text-[10px] tracking-wider uppercase text-muted-foreground font-semibold mb-0.5 leading-tight">
            SMC Sentinel Bias
          </div>
          <div className="grid grid-cols-4 gap-2">
            {MTF_INTERVALS.map((tf) => {
              const bias = mtfBias[tf] ?? 'Neutral';
              const color =
                bias === 'Bullish'
                  ? 'text-emerald-400'
                  : bias === 'Bearish'
                    ? 'text-rose-400'
                    : 'text-muted-foreground';
              return (
                <div key={tf} className="text-center">
                  <div className="text-muted-foreground leading-tight">{INTERVAL_LABELS[tf]}</div>
                  <div className={`font-semibold leading-tight ${color}`}>
                    {bias === 'Bullish' ? 'BULL' : bias === 'Bearish' ? 'BEAR' : 'FLAT'}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* @luxalgo/vela mount container (hosts WebGL/Canvas2D plot + Vela native docked drawing toolbar + native drawing overlays/popups) */}
      <div ref={containerRef} className="w-full h-full flex-1 min-h-0 touch-none" />

      {/* RSI Details Layout pinned at Top-Left of the RSI Panel cleanly below Vela's native RSI legend pill (no duplicate RSI text when showLabels is off) */}
      {!magicHidden &&
        indicators.rsi &&
        !hiddenIndicatorKeys.has('rsi') &&
        rsiPaneTopPx !== null &&
        (rsiCfg.showLabels === true || rsiEditOpen) && (
        <div
          data-testid={`rsi-panel-hud-${paneId}`}
          style={{ top: rsiPaneTopPx + 30, left: leftHudOffsetPx }}
          className="pointer-events-none absolute z-10 flex items-center gap-1.5 text-[10px]"
        >
          <div className="pointer-events-auto relative inline-flex items-center">
            {rsiCfg.showLabels !== true ? null : (
              (() => {
                const activeRsiTimeSec =
                  hoverInfo?.candle.time ?? mobileCrosshair?.timeSec ?? null;
                const hoveredRsi1 =
                  activeRsiTimeSec !== null
                    ? indicatorSeriesData.maps.rsi1.get(activeRsiTimeSec)?.value ?? null
                    : null;
                const hoveredRsi2 =
                  activeRsiTimeSec !== null
                    ? indicatorSeriesData.maps.rsi2.get(activeRsiTimeSec)?.value ?? null
                    : null;
                const activeRsi1 =
                  hoveredRsi1 ??
                  (indicatorSeriesData.rsi1.length > 0
                    ? indicatorSeriesData.rsi1[indicatorSeriesData.rsi1.length - 1].value
                    : null);
                const activeRsi2 =
                  hoveredRsi2 ??
                  (indicatorSeriesData.rsi2.length > 0
                    ? indicatorSeriesData.rsi2[indicatorSeriesData.rsi2.length - 1].value
                    : null);
                const rsi2LiveColor =
                  activeRsi2 !== null && activeRsi2 < rsiCfg.crossLevel
                    ? rsiCfg.rsi2BelowColor
                    : rsiCfg.rsi2AboveColor;
                return (
                  <button
                    type="button"
                    data-testid={`rsi-quick-edit-btn-${paneId}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (onChangeIndicators) setRsiEditOpen((v) => !v);
                    }}
                    title="Edit RSI 1 & RSI 2 indicator settings"
                    className="inline-flex items-center gap-1.5 text-[10px] font-mono-tabular bg-popover/90 border border-border hover:border-chart-2/70 px-1.5 py-0.5 rounded cursor-pointer transition-colors"
                  >
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: rsiCfg.rsi1Color }}
                        aria-hidden="true"
                      />
                      <span className="text-muted-foreground">RSI1</span>
                      {activeRsi1 !== null && (
                        <span className="font-semibold" style={{ color: rsiCfg.rsi1Color }}>
                          {Math.round(activeRsi1)}
                        </span>
                      )}
                    </span>
                    <span className="text-border">·</span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: rsi2LiveColor }}
                        aria-hidden="true"
                      />
                      <span className="text-muted-foreground">RSI2</span>
                      {activeRsi2 !== null && (
                        <span className="font-semibold" style={{ color: rsi2LiveColor }}>
                          {Math.round(activeRsi2)}
                        </span>
                      )}
                    </span>
                    {onChangeIndicators && (
                      <SlidersHorizontal className="w-2.5 h-2.5 text-muted-foreground" aria-hidden="true" />
                    )}
                  </button>
                );
              })()
            )}

            {rsiEditOpen && onChangeIndicators && (
              <div
                data-testid={`rsi-quick-edit-popover-${paneId}`}
                onClick={(e) => e.stopPropagation()}
                className="absolute bottom-full left-0 mb-1.5 w-[288px] max-h-[65dvh] overflow-y-auto overscroll-contain touch-pan-y rounded-lg bg-popover/98 backdrop-blur-md border border-border shadow-2xl p-3 space-y-2.5 z-40 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2 border-b border-border pb-1.5">
                  <span className="font-semibold text-foreground">Edit Dual RSI (RSI 1 &amp; RSI 2)</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => updateRsiConfig({ ...DEFAULT_RSI_CONFIG })}
                      className="text-[10px] text-chart-1 hover:underline cursor-pointer"
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => setRsiEditOpen(false)}
                      aria-label="Close RSI editor"
                      className="text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-0.5 text-[10px] text-muted-foreground">
                    <span>RSI 1 Length</span>
                    <input
                      type="number"
                      min={2}
                      max={200}
                      value={rsiCfg.rsi1Length}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          updateRsiConfig({ rsi1Length: Math.max(2, Math.min(200, Math.round(val))) });
                        }
                      }}
                      className="w-full bg-background border border-input rounded px-2 py-1 text-xs font-mono-tabular text-foreground focus:outline-none focus:border-chart-2"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5 text-[10px] text-muted-foreground">
                    <span>RSI 2 Length (50 Cross)</span>
                    <input
                      type="number"
                      min={2}
                      max={200}
                      value={rsiCfg.rsi2Length}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          updateRsiConfig({ rsi2Length: Math.max(2, Math.min(200, Math.round(val))) });
                        }
                      }}
                      className="w-full bg-background border border-input rounded px-2 py-1 text-xs font-mono-tabular text-foreground focus:outline-none focus:border-emerald-500"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <label className="flex flex-col gap-0.5 text-[10px] text-emerald-400">
                    <span>Upper (Green)</span>
                    <input
                      type="number"
                      min={51}
                      max={99}
                      value={rsiCfg.upperLevel}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          updateRsiConfig({ upperLevel: Math.max(51, Math.min(99, Math.round(val))) });
                        }
                      }}
                      className="w-full bg-background border border-input rounded px-1.5 py-1 text-xs font-mono-tabular text-foreground"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5 text-[10px] text-muted-foreground">
                    <span>Cross Level</span>
                    <input
                      type="number"
                      min={10}
                      max={90}
                      value={rsiCfg.crossLevel}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          updateRsiConfig({ crossLevel: Math.max(10, Math.min(90, Math.round(val))) });
                        }
                      }}
                      className="w-full bg-background border border-input rounded px-1.5 py-1 text-xs font-mono-tabular text-foreground"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5 text-[10px] text-rose-400">
                    <span>Lower (Red)</span>
                    <input
                      type="number"
                      min={1}
                      max={49}
                      value={rsiCfg.lowerLevel}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          updateRsiConfig({ lowerLevel: Math.max(1, Math.min(49, Math.round(val))) });
                        }
                      }}
                      className="w-full bg-background border border-input rounded px-1.5 py-1 text-xs font-mono-tabular text-foreground"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <label className="flex flex-col gap-0.5 text-[10px] text-muted-foreground">
                    <span>Source</span>
                    <select
                      value={rsiCfg.source}
                      onChange={(e) => updateRsiConfig({ source: e.target.value as RsiSource })}
                      className="w-full bg-background border border-input rounded px-1 py-1 text-xs text-foreground"
                    >
                      <option value="close" className="bg-popover">Close</option>
                      <option value="open" className="bg-popover">Open</option>
                      <option value="high" className="bg-popover">High</option>
                      <option value="low" className="bg-popover">Low</option>
                      <option value="hl2" className="bg-popover">HL2</option>
                      <option value="hlc3" className="bg-popover">HLC3</option>
                      <option value="ohlc4" className="bg-popover">OHLC4</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-0.5 text-[10px] text-chart-1">
                    <span>RSI 1 Thick</span>
                    <select
                      value={rsiCfg.rsi1LineWidth ?? rsiCfg.lineWidth}
                      onChange={(e) => updateRsiConfig({ rsi1LineWidth: Number(e.target.value) })}
                      className="w-full bg-background border border-input rounded px-1 py-1 text-xs font-mono-tabular text-foreground"
                    >
                      <option value={1} className="bg-popover">1px</option>
                      <option value={1.5} className="bg-popover">1.5px</option>
                      <option value={2} className="bg-popover">2px</option>
                      <option value={2.5} className="bg-popover">2.5px</option>
                      <option value={3} className="bg-popover">3px</option>
                      <option value={4} className="bg-popover">4px</option>
                      <option value={5} className="bg-popover">5px</option>
                      <option value={6} className="bg-popover">6px</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-0.5 text-[10px] text-emerald-400">
                    <span>RSI 2 Thick</span>
                    <select
                      value={rsiCfg.rsi2LineWidth ?? rsiCfg.lineWidth}
                      onChange={(e) => updateRsiConfig({ rsi2LineWidth: Number(e.target.value) })}
                      className="w-full bg-background border border-input rounded px-1 py-1 text-xs font-mono-tabular text-foreground"
                    >
                      <option value={1} className="bg-popover">1px</option>
                      <option value={1.5} className="bg-popover">1.5px</option>
                      <option value={2} className="bg-popover">2px</option>
                      <option value={2.5} className="bg-popover">2.5px</option>
                      <option value={3} className="bg-popover">3px</option>
                      <option value={4} className="bg-popover">4px</option>
                      <option value={5} className="bg-popover">5px</option>
                      <option value={6} className="bg-popover">6px</option>
                    </select>
                  </label>
                </div>

                <div className="border-t border-border pt-2 flex items-center justify-between gap-2 text-[10px] text-foreground/85">
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <span>RSI 1</span>
                    <input
                      type="color"
                      value={rsiCfg.rsi1Color}
                      onChange={(e) => updateRsiConfig({ rsi1Color: e.target.value })}
                      className="w-5 h-5 bg-transparent border border-input rounded cursor-pointer"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <span>&gt;{rsiCfg.crossLevel}</span>
                    <input
                      type="color"
                      value={rsiCfg.rsi2AboveColor}
                      onChange={(e) => updateRsiConfig({ rsi2AboveColor: e.target.value })}
                      className="w-5 h-5 bg-transparent border border-input rounded cursor-pointer"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <span>&lt;{rsiCfg.crossLevel}</span>
                    <input
                      type="color"
                      value={rsiCfg.rsi2BelowColor}
                      onChange={(e) => updateRsiConfig({ rsi2BelowColor: e.target.value })}
                      className="w-5 h-5 bg-transparent border border-input rounded cursor-pointer"
                    />
                  </label>
                </div>

                <div className="border-t border-border pt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-foreground/85">
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rsiCfg.showLevelLines !== false}
                      onChange={(e) => updateRsiConfig({ showLevelLines: e.target.checked })}
                      className="accent-emerald-500 cursor-pointer"
                    />
                    <span>60/40 Lines</span>
                  </label>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rsiCfg.showDivergence !== false}
                      onChange={(e) => updateRsiConfig({ showDivergence: e.target.checked })}
                      className="accent-primary cursor-pointer"
                    />
                    <span>RSI 1 Div</span>
                  </label>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rsiCfg.showCrossSignals !== false}
                      onChange={(e) => updateRsiConfig({ showCrossSignals: e.target.checked })}
                      className="accent-emerald-500 cursor-pointer"
                    />
                    <span>60/40 Arrows</span>
                  </label>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rsiCfg.showLabels === true}
                      onChange={(e) => updateRsiConfig({ showLabels: e.target.checked })}
                      className="accent-primary cursor-pointer"
                    />
                    <span>Labels</span>
                  </label>
                  <label className="inline-flex items-center gap-1 text-muted-foreground">
                    <span>Sens</span>
                    <input
                      type="number"
                      min={0}
                      max={15}
                      step={0.5}
                      value={rsiCfg.divSensitivity ?? 0}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          updateRsiConfig({ divSensitivity: Math.max(0, Math.min(15, Number(val.toFixed(1)))) });
                        }
                      }}
                      className="w-12 bg-background border border-input rounded px-1 py-0.5 text-[10px] font-mono-tabular text-foreground"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Dual RSI Right-Axis Integer-Only Present Level Tags */}
      <div
        ref={rsi1AxisTagRef}
        data-testid={`rsi1-axis-tag-${paneId}`}
        style={{ display: 'none' }}
        className="pointer-events-none absolute right-0 z-20 h-4 px-1 items-center justify-center text-zinc-950 font-mono-tabular text-[10px] font-bold rounded-l-[2px] leading-none shadow"
      />
      <div
        ref={rsi2AxisTagRef}
        data-testid={`rsi2-axis-tag-${paneId}`}
        style={{ display: 'none' }}
        className="pointer-events-none absolute right-0 z-20 h-4 px-1 items-center justify-center text-zinc-950 font-mono-tabular text-[10px] font-bold rounded-l-[2px] leading-none shadow"
      />

      {/* Right Price Level Panel (GPU-accelerated container with will-change: transform for zero-re-render scroll & hover labels) */}
      <div
        ref={priceScalePanelRef}
        data-testid={`price-level-panel-${paneId}`}
        style={{ willChange: 'transform', transform: 'translate3d(0, 0px, 0)' }}
        className="pointer-events-none absolute top-0 right-0 bottom-0 z-20 overflow-visible"
      >
        {/* Unified 2-Row Right Price Axis Live Price + Bar Countdown Badge (color matches active candle color) */}
        <div
          ref={countdownElRef}
          data-testid={`bar-countdown-axis-${paneId}`}
          aria-label={barCountdownText ? `Bar closes in ${barCountdownText}` : undefined}
          style={{
            willChange: 'transform',
            top: 0,
            backgroundColor: livePriceLabelBg,
            color: livePriceLabelFg,
          }}
          className="pointer-events-none absolute right-0 z-20 flex-col items-center justify-center px-1 py-[2px] text-center font-mono-tabular rounded-[2px] shadow-sm"
        >
          <div
            ref={countdownPriceTextRef}
            className="text-[11px] font-bold leading-[13px] tracking-tight whitespace-nowrap"
          />
          <div
            ref={countdownTimeTextRef}
            className="text-[9.5px] font-semibold leading-[11px] opacity-90 whitespace-nowrap"
          >
            {barCountdownText ?? ''}
          </div>
        </div>

        {/* Selected Long/Short (`position`) Drawing TP, Entry, and SL Badges on Right Price Level Bar */}
        <div
          ref={posTpAxisTagRef}
          data-testid={`position-tp-axis-tag-${paneId}`}
          style={{ display: 'none', willChange: 'transform', top: 0 }}
          className="pointer-events-none absolute right-0 z-[25] h-[18px] px-1 items-center justify-center font-mono-tabular text-[11px] font-bold leading-none rounded-[2px] shadow-sm whitespace-nowrap"
        />
        <div
          ref={posEntryAxisTagRef}
          data-testid={`position-entry-axis-tag-${paneId}`}
          style={{ display: 'none', willChange: 'transform', top: 0 }}
          className="pointer-events-none absolute right-0 z-[25] h-[18px] px-1 items-center justify-center font-mono-tabular text-[11px] font-bold leading-none rounded-[2px] shadow-sm whitespace-nowrap"
        />
        <div
          ref={posSlAxisTagRef}
          data-testid={`position-sl-axis-tag-${paneId}`}
          style={{ display: 'none', willChange: 'transform', top: 0 }}
          className="pointer-events-none absolute right-0 z-[25] h-[18px] px-1 items-center justify-center font-mono-tabular text-[11px] font-bold leading-none rounded-[2px] shadow-sm whitespace-nowrap"
        />

        {/* Clicked / Dragged Paper Order & Position Entry, TP, and SL Badges on Right Price Panel */}
        <div
          ref={bracketEntryAxisTagRef}
          data-testid={`paper-bracket-entry-axis-tag-${paneId}`}
          style={{ display: 'none', willChange: 'transform', top: 0 }}
          className="pointer-events-none absolute right-0 z-[26] h-[18px] px-1 items-center justify-center font-mono-tabular text-[11px] font-bold leading-none rounded-[2px] shadow-sm whitespace-nowrap"
        />
        <div
          ref={bracketTpAxisTagRef}
          data-testid={`paper-bracket-tp-axis-tag-${paneId}`}
          style={{ display: 'none', willChange: 'transform', top: 0 }}
          className="pointer-events-none absolute right-0 z-[26] h-[18px] px-1 items-center justify-center font-mono-tabular text-[11px] font-bold leading-none rounded-[2px] shadow-sm whitespace-nowrap"
        />
        <div
          ref={bracketSlAxisTagRef}
          data-testid={`paper-bracket-sl-axis-tag-${paneId}`}
          style={{ display: 'none', willChange: 'transform', top: 0 }}
          className="pointer-events-none absolute right-0 z-[26] h-[18px] px-1 items-center justify-center font-mono-tabular text-[11px] font-bold leading-none rounded-[2px] shadow-sm whitespace-nowrap"
        />

        {/* Selected Drawing (Box / Line / Fib / Channel / Range / Zone) Price Level Tags (60fps DOM Pool) */}
        {Array.from({ length: 16 }).map((_, idx) => (
          <div
            key={idx}
            ref={(el) => {
              drawingAxisTagPoolRef.current[idx] = el;
            }}
            data-testid={`drawing-axis-tag-${paneId}-${idx}`}
            style={{ display: 'none', willChange: 'transform', top: 0 }}
            className="pointer-events-none absolute right-0 z-[25] h-[18px] px-1 items-center justify-center font-mono-tabular text-[11px] font-bold leading-none rounded-[2px] shadow-sm whitespace-nowrap"
          />
        ))}

        {/* Floating Exact-Price Cursor Label when hovering over the Right Price Scale */}
        <div
          ref={priceScaleHoverLabelRef}
          data-testid={`price-scale-hover-label-${paneId}`}
          style={{ display: 'none', willChange: 'transform', top: 0 }}
          className="pointer-events-none absolute right-0 z-[28] h-[19px] px-1.5 items-center justify-center bg-[#2962ff] text-white border border-[#60a5fa]/60 font-mono-tabular text-[11px] font-bold leading-none rounded-[2px] shadow-md whitespace-nowrap"
        />
      </div>

      {/* Price & Rectangle Alert Lines: clean `>` side-arrow indicator + hover/tap pill with Trash delete trigger */}
      {priceAlertOverlayMarkers.map(({ rule, y, rightScaleWidth }) => {
        const isHovered = hoveredAlertId === rule.id;
        const isRect =
          rule.conditionType === 'rect_enter' ||
          rule.conditionType === 'rect_exit' ||
          rule.conditionType === 'rect_inside' ||
          rule.conditionType === 'rect_outside';
        const rectActionWord =
          rule.conditionType === 'rect_enter'
            ? 'Entering'
            : rule.conditionType === 'rect_exit'
              ? 'Exiting'
              : rule.conditionType === 'rect_inside'
                ? 'Inside'
                : 'Outside';
        const isTrendline = isTrendlineAlertCondition(rule.conditionType) && Boolean(rule.trendline);
        const trendlineActionWord =
          rule.conditionType === 'trendline_cross_up'
            ? 'Crossing Up trendline'
            : rule.conditionType === 'trendline_cross_down'
              ? 'Crossing Down trendline'
              : rule.conditionType === 'trendline_above'
                ? 'Greater Than trendline'
                : rule.conditionType === 'trendline_below'
                  ? 'Less Than trendline'
                  : 'Crossing trendline';
        const priceRangeLabel = isTrendline
          ? `${trendlineActionWord} ${formatPrice(
              evaluateTrendlinePriceAt(rule.trendline, Date.now()) ?? rule.thresholdValue,
              priceScale
            )}`
          : isRect &&
              typeof rule.thresholdUpper === 'number' &&
              Number.isFinite(rule.thresholdUpper) &&
              rule.thresholdUpper > 0
            ? `${rectActionWord} ${formatPrice(
                Math.min(rule.thresholdValue, rule.thresholdUpper),
                priceScale
              )}–${formatPrice(Math.max(rule.thresholdValue, rule.thresholdUpper), priceScale)}`
            : `Crossing ${formatPrice(rule.thresholdValue, priceScale)}`;
        const pairDisplay = isCryptocapUsdtD(symbol) ? symbol : `${symbol}.P`;
        return (
          <div
            key={rule.id}
            style={{ top: Math.round(y - 11), right: Math.round(rightScaleWidth + 2) }}
            onMouseEnter={() => {
              isHoveringAlertPillRef.current = true;
              setHoveredAlertId(rule.id);
            }}
            onMouseLeave={() => {
              isHoveringAlertPillRef.current = false;
              setHoveredAlertId((cur) => (cur === rule.id ? null : cur));
            }}
            onClick={(e) => e.stopPropagation()}
            className="absolute z-25 flex items-center gap-1 select-none"
          >
            {isHovered && (
              <div
                data-testid={`alert-hover-pill-${rule.id}`}
                className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-0.5 rounded bg-popover/95 border border-border text-[11px] font-mono-tabular text-foreground shadow-xl max-w-[290px]"
              >
                <span className="truncate">
                  {pairDisplay} {priceRangeLabel}
                  {rule.note ? ` · ${rule.note}` : ''}
                </span>
                {onDeleteAlert && (
                  <button
                    type="button"
                    data-testid={`alert-delete-trigger-${rule.id}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDeleteAlert(rule);
                    }}
                    aria-label={`Delete alert ${priceRangeLabel}`}
                    title="Delete alert"
                    className="p-1 rounded text-muted-foreground hover:text-rose-400 hover:bg-rose-500/15 transition-colors cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              data-testid={`alert-side-arrow-${rule.id}`}
              onClick={(e) => {
                e.stopPropagation();
                setHoveredAlertId((cur) => (cur === rule.id ? null : rule.id));
              }}
              aria-label={`Alert ${priceRangeLabel}`}
              title={`${pairDisplay} ${priceRangeLabel}${rule.note ? ` — ${rule.note}` : ''}`}
              className="w-5 h-5 rounded-sm bg-popover/90 hover:bg-primary text-chart-1 hover:text-primary-foreground border border-chart-2/70 flex items-center justify-center shadow cursor-pointer transition-colors"
            >
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        );
      })}

      {/* Interactive Chart Drag-Handles for Trade Panel Stop Loss (SL), Take Profit (TP) & Entry Lines */}
      {tradePreviewDragHandles.map((handle) => {
        const isDragging = draggingTradeLevel === handle.level;
        const toneClass =
          handle.level === 'tp'
            ? 'bg-emerald-950/95 border-emerald-500 text-emerald-200 hover:bg-emerald-500 hover:text-zinc-950'
            : handle.level === 'sl'
              ? 'bg-popover/95 border-chart-2 text-chart-1 hover:bg-primary hover:text-primary-foreground'
              : 'bg-blue-950/95 border-blue-500 text-blue-200 hover:bg-blue-500 hover:text-zinc-950';
        return (
          <div
            key={handle.level}
            role="slider"
            tabIndex={0}
            aria-label={`Drag ${handle.level.toUpperCase()} price line`}
            aria-valuenow={handle.price}
            data-testid={`trade-drag-handle-${handle.level}`}
            style={
              orderPositionAlignment === 'left'
                ? {
                    top: Math.round(handle.y - 11),
                    left: Math.round(leftHudOffsetPx),
                  }
                : {
                    top: Math.round(handle.y - 11),
                    right: Math.round(handle.rightScaleWidth + 28),
                  }
            }
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              setDraggingTradeLevel(handle.level);
            }}
            onClick={(e) => e.stopPropagation()}
            title={`Drag vertically to freely adjust ${handle.level.toUpperCase()} price & Risk/Reward ratio`}
            className={`absolute z-30 inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-mono-tabular font-bold shadow-lg cursor-ns-resize touch-none select-none transition-colors ${toneClass} ${
              isDragging ? 'ring-2 ring-white/80 scale-105' : ''
            }`}
          >
            <GripVertical className="w-3 h-3 opacity-80 shrink-0" aria-hidden="true" />
            <span>{handle.label}</span>
          </div>
        );
      })}

      {/* Vela Paper Trading Interactive Order & Position Chart Controls (Hover on Desktop / Click on Mobile for TP/SL Drag + Back/OK + Click-Revealed Remove) */}
      {paperChartGroups.map((group) => {
        const isSelected = activeBracketEntityKey === group.entityKey;
        const isConfirmingClose = pendingChartCloseEntityKey === group.entityKey;
        const isHovered = hoveredBracketEntityKey === group.entityKey;
        const isDraggingThis =
          draggingBracket !== null &&
          draggingBracket.kind === group.kind &&
          draggingBracket.id === group.id;
        const controlsExpanded =
          isSelected || isHovered || group.isDirty || isDraggingThis || isConfirmingClose;
        const showActionButtons = isSelected || group.isDirty || isConfirmingClose;
        const isBuy = group.side === 'Buy';
        const accentBg = isBuy ? 'bg-[#2563eb]' : 'bg-[#f43f5e]';
        const accentHoverBg = isBuy ? 'hover:bg-[#3b82f6]' : 'hover:bg-[#fb7185]';
        const accentBorder = isBuy ? 'border-[#2563eb]' : 'border-[#f43f5e]';
        const accentText = isBuy ? 'text-[#38bdf8]' : 'text-[#fb7185]';

        const liveMark =
          ticker?.lastPrice ??
          klinesRef.current[klinesRef.current.length - 1]?.close ??
          group.entryPrice;

        const baseHorizontalStyle =
          orderPositionAlignment === 'left'
            ? { left: Math.round(leftHudOffsetPx + group.staggerPx) }
            : { right: Math.round(group.rightOffset) };

        // Profit side sits above Entry for Buy/Long and below Entry for Sell/Short
        const tpAboveEntry = isBuy;
        const showGhostTp = controlsExpanded && !isConfirmingClose && group.takeProfit === null;
        const showGhostSl = controlsExpanded && !isConfirmingClose && group.stopLoss === null;
        const confirmPlaceAbove =
          group.entryY > Math.max(120, (containerRef.current?.clientHeight ?? 360) - 96);

        const entryPillKey = `${group.kind}-${group.id}`;
        const tpPillKey = `${group.kind}-tp-${group.id}`;
        const slPillKey = `${group.kind}-sl-${group.id}`;

        const canEditOrderEntry = group.kind === 'order' && Boolean(onUpdatePaperOrderLevel || onBatchUpdatePaperOrderLevels);
        const canEditTpSl =
          group.kind === 'position'
            ? Boolean(onUpdatePaperPositionLevel || onBatchUpdatePaperPositionLevels)
            : Boolean(onUpdatePaperOrderLevel || onBatchUpdatePaperOrderLevels);

        const livePnlParts = formatSignedUsdtParts(group.livePnlUsd);
        const tpParts = formatSignedUsdtParts(group.tpUsdt ?? 0);
        const slParts = formatSignedUsdtParts(group.slUsdt ?? 0);

        return (
          <div key={group.entityKey} className="contents">
            {/* 1. Main Entry / Position Pill + Click-Revealed Close/Cancel (×) OR Back (↩) + OK (✓) + Ghost TP/SL Drag Tags */}
            {group.entryVisible && (
              <div
                ref={(el) => {
                  if (el) {
                    paperPillElMapRef.current.set(entryPillKey, {
                      el,
                      price: group.entryPrice,
                    });
                  } else {
                    paperPillElMapRef.current.delete(entryPillKey);
                  }
                }}
                data-testid={`paper-chart-pill-${group.kind}-${group.id}`}
                style={{
                  top: Math.round(group.entryY - 12),
                  ...baseHorizontalStyle,
                }}
                onMouseEnter={() => handleBracketMouseEnter(group.entityKey)}
                onMouseLeave={() => handleBracketMouseLeave(group.entityKey)}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  entryWasSelectedBeforePointerDownRef.current =
                    activeBracketEntityKeyRef.current === group.entityKey;
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (suppressNextBracketClickRef.current) {
                    suppressNextBracketClickRef.current = false;
                    return;
                  }
                  if (group.isDirty) {
                    setActiveBracketEntityKey(group.entityKey);
                    return;
                  }
                  setActiveBracketEntityKey(
                    entryWasSelectedBeforePointerDownRef.current ? null : group.entityKey
                  );
                }}
                className={`absolute flex items-center gap-1 lg:gap-1.5 select-none ${
                  isConfirmingClose ? 'z-[34]' : 'z-[29]'
                }`}
              >
                {/* Left circular action buttons: Back (↩) + OK (✓) when dirty, else Close/Delete (×) ONLY when clicked */}
                {group.isDirty ? (
                  <div className="inline-flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      data-testid={`paper-bracket-revert-${group.id}`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRevertBracketDraft();
                      }}
                      title="Revert unsaved level changes"
                      aria-label="Revert level changes"
                      className={`w-[19px] h-[19px] lg:w-[22px] lg:h-[22px] rounded-full inline-flex items-center justify-center bg-[#070b14]/95 border-[1.5px] ${accentBorder} ${accentText} hover:bg-[#162033] shadow-md transition-colors cursor-pointer`}
                    >
                      <Undo2 className="w-2.5 h-2.5 lg:w-3 lg:h-3" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      data-testid={`paper-bracket-confirm-${group.id}`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCommitBracketDraft();
                      }}
                      title="Confirm & apply level changes"
                      aria-label="Confirm level changes"
                      className={`w-[19px] h-[19px] lg:w-[22px] lg:h-[22px] rounded-full inline-flex items-center justify-center ${accentBg} ${accentHoverBg} text-white shadow-md transition-colors cursor-pointer`}
                    >
                      <Check className="w-2.5 h-2.5 lg:w-3 lg:h-3 stroke-[2.5]" aria-hidden="true" />
                    </button>
                  </div>
                ) : (
                  showActionButtons &&
                  ((group.kind === 'position' && onClosePaperPosition) ||
                    (group.kind === 'order' && onCancelPaperOrder)) && (
                    <button
                      type="button"
                      data-testid={`paper-entry-remove-${group.id}`}
                      aria-expanded={isConfirmingClose}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveBracketEntityKey(group.entityKey);
                        setPendingChartCloseEntityKey((prev) =>
                          prev === group.entityKey ? null : group.entityKey
                        );
                        triggerHaptic('light');
                      }}
                      title={
                        group.kind === 'position'
                          ? 'Close position at market'
                          : 'Cancel / delete pending order'
                      }
                      aria-label={
                        group.kind === 'position'
                          ? 'Close position at market'
                          : 'Delete pending order'
                      }
                      className={`w-[19px] h-[19px] lg:w-[22px] lg:h-[22px] rounded-full inline-flex items-center justify-center shrink-0 ${accentBg} ${accentHoverBg} text-white shadow-md transition-colors cursor-pointer ${
                        isConfirmingClose ? 'ring-2 ring-white/80' : ''
                      }`}
                    >
                      <X className="w-2.5 h-2.5 lg:w-3 lg:h-3 stroke-[2.5]" aria-hidden="true" />
                    </button>
                  )
                )}

                {/* Main Entry Pill + Stacked Ghost [ ⋮⋮ TP ⟩ and [ ⋮⋮ SL ⟩ Tags */}
                <div className="relative flex items-center">
                  {/* Top ghost tag (TP for Long, SL for Short) */}
                  {((tpAboveEntry && showGhostTp) || (!tpAboveEntry && showGhostSl)) && canEditTpSl && (
                    <button
                      type="button"
                      data-testid={`paper-ghost-${tpAboveEntry ? 'tp' : 'sl'}-${group.id}`}
                      onPointerDown={(e) =>
                        beginBracketDrag(group.baseEntity, tpAboveEntry ? 'tp' : 'sl', e)
                      }
                      onClick={(e) => e.stopPropagation()}
                      title={
                        tpAboveEntry
                          ? 'Drag vertically to set Take Profit'
                          : 'Drag vertically to set Stop Loss'
                      }
                      className={`absolute left-0 bottom-full mb-1 inline-flex items-center gap-0.5 lg:gap-1 px-1.5 lg:px-2 py-[1px] lg:py-0.5 rounded-[5px] bg-popover/92 border text-[10px] lg:text-[11px] font-sans font-semibold tracking-wide shadow-lg cursor-ns-resize touch-none transition-colors ${
                        tpAboveEntry
                          ? 'border-border text-muted-foreground hover:border-emerald-500 hover:text-emerald-400'
                          : 'border-border text-muted-foreground hover:border-chart-2 hover:text-chart-1'
                      }`}
                    >
                      <GripVertical className="w-2.5 h-2.5 lg:w-3 lg:h-3 opacity-75 shrink-0" aria-hidden="true" />
                      <span>{tpAboveEntry ? 'TP' : 'SL'}</span>
                    </button>
                  )}

                  {/* Main Position / Order Pill Body */}
                  <div
                    onPointerDown={(e) => {
                      entryWasSelectedBeforePointerDownRef.current =
                        activeBracketEntityKeyRef.current === group.entityKey;
                      if (canEditOrderEntry && controlsExpanded && !isConfirmingClose) {
                        beginBracketDrag(group.baseEntity, 'entry', e);
                      } else if (canEditOrderEntry && e.pointerType === 'mouse' && !isConfirmingClose) {
                        beginBracketDrag(group.baseEntity, 'entry', e);
                      }
                    }}
                    title={
                      group.kind === 'order'
                        ? 'Drag vertically to move entry price (TP/SL stay fixed & recalculate USDT)'
                        : 'Click to view price levels & actions, or hover/click to set TP & SL'
                    }
                    className={`inline-flex items-stretch rounded-[5px] border-[1.5px] ${accentBorder} bg-background/95 shadow-lg overflow-hidden text-[10px] tracking-tight lg:text-[11px] lg:tracking-normal font-mono-tabular font-bold transition-transform ${
                      canEditOrderEntry ? 'cursor-ns-resize touch-none' : 'cursor-pointer'
                    } ${
                      isDraggingThis && draggingBracket?.level === 'entry'
                        ? 'ring-2 ring-white/80 scale-[1.03]'
                        : ''
                    }`}
                  >
                    <span
                      className={`${accentBg} text-white px-1.5 lg:px-2 py-[1px] lg:py-0.5 inline-flex items-center gap-0.5 lg:gap-1 shrink-0`}
                    >
                      {canEditOrderEntry && (
                        <GripVertical className="w-2.5 h-2.5 lg:w-3 lg:h-3 opacity-85 shrink-0" aria-hidden="true" />
                      )}
                      <span>{formatExecutionQty(group.qty)}</span>
                    </span>
                    <span className="px-1.5 lg:px-2 py-[1px] lg:py-0.5 inline-flex items-center gap-1 lg:gap-1.5 whitespace-nowrap">
                      {group.kind === 'position' ? (
                        <span
                          className={`inline-flex items-baseline gap-[2px] lg:gap-1 ${
                            group.livePnlUsd >= 0 ? 'text-[#10b981]' : 'text-[#f43f5e]'
                          }`}
                        >
                          <span>{livePnlParts.amount}</span>
                          <span className="text-[7px] lg:text-[9.5px] font-semibold opacity-80 leading-none">
                            {livePnlParts.unit}
                          </span>
                        </span>
                      ) : (
                        <>
                          <span className="font-sans text-[9px] lg:text-[10px] uppercase tracking-tight lg:tracking-wide text-muted-foreground">
                            {group.orderType ?? 'LIMIT'}
                          </span>
                          <span className="text-foreground">
                            {formatPrice(group.entryPrice, priceScale)}
                          </span>
                        </>
                      )}
                    </span>
                  </div>

                  {/* Bottom ghost tag (SL for Long, TP for Short) */}
                  {((tpAboveEntry && showGhostSl) || (!tpAboveEntry && showGhostTp)) && canEditTpSl && (
                    <button
                      type="button"
                      data-testid={`paper-ghost-${tpAboveEntry ? 'sl' : 'tp'}-${group.id}`}
                      onPointerDown={(e) =>
                        beginBracketDrag(group.baseEntity, tpAboveEntry ? 'sl' : 'tp', e)
                      }
                      onClick={(e) => e.stopPropagation()}
                      title={
                        tpAboveEntry
                          ? 'Drag vertically to set Stop Loss'
                          : 'Drag vertically to set Take Profit'
                      }
                      className={`absolute left-0 top-full mt-1 inline-flex items-center gap-0.5 lg:gap-1 px-1.5 lg:px-2 py-[1px] lg:py-0.5 rounded-[5px] bg-popover/92 border text-[10px] lg:text-[11px] font-sans font-semibold tracking-wide shadow-lg cursor-ns-resize touch-none transition-colors ${
                        tpAboveEntry
                          ? 'border-border text-muted-foreground hover:border-chart-2 hover:text-chart-1'
                          : 'border-border text-muted-foreground hover:border-emerald-500 hover:text-emerald-400'
                      }`}
                    >
                      <GripVertical className="w-2.5 h-2.5 lg:w-3 lg:h-3 opacity-75 shrink-0" aria-hidden="true" />
                      <span>{tpAboveEntry ? 'SL' : 'TP'}</span>
                    </button>
                  )}
                </div>

                {/* On-Chart Yes / No Confirmation Submenu before Closing Position or Canceling Pending Order */}
                {isConfirmingClose && (
                  <div
                    data-testid={`paper-close-confirm-${group.id}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    className={`absolute ${
                      orderPositionAlignment === 'left' ? 'left-0' : 'right-0'
                    } ${
                      confirmPlaceAbove ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
                    } z-[35] rounded-lg bg-popover/98 backdrop-blur-md shadow-[0_12px_32px_rgba(0,0,0,0.78)]`}
                  >
                    <PositionActionConfirmSubBar
                      variant="inline"
                      action={group.kind === 'position' ? 'close' : 'cancel'}
                      testIdPrefix={`chart-trade-confirm-${group.id}`}
                      detail={
                        group.kind === 'position'
                          ? `${livePnlParts.amount} ${livePnlParts.unit}`
                          : `${group.orderType ?? 'LIMIT'} @ ${formatPrice(group.entryPrice, priceScale)}`
                      }
                      onCancel={() => {
                        setPendingChartCloseEntityKey(null);
                      }}
                      onConfirm={() => {
                        setPendingChartCloseEntityKey(null);
                        setActiveBracketEntityKey(null);
                        if (group.kind === 'position') {
                          onClosePaperPosition?.(group.id, liveMark);
                        } else {
                          onCancelPaperOrder?.(group.id);
                        }
                        triggerHaptic('light');
                      }}
                    />
                  </div>
                )}
              </div>
            )}

            {/* 2. Placed or Staged TP Pill: Click-Revealed Remove (−) + Always-Draggable [ ⋮⋮ ] [ qty | +XX.XX USDT ] */}
            {group.takeProfit !== null && group.tpY !== null && (
              <div
                ref={(el) => {
                  if (el) {
                    paperPillElMapRef.current.set(tpPillKey, {
                      el,
                      price: group.takeProfit!,
                    });
                  } else {
                    paperPillElMapRef.current.delete(tpPillKey);
                  }
                }}
                data-testid={`paper-chart-pill-${group.kind}_tp-${group.id}`}
                style={{
                  top: Math.round(group.tpY - 12),
                  ...baseHorizontalStyle,
                }}
                onMouseEnter={() => handleBracketMouseEnter(group.entityKey)}
                onMouseLeave={() => handleBracketMouseLeave(group.entityKey)}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  if (suppressNextBracketClickRef.current) {
                    suppressNextBracketClickRef.current = false;
                    return;
                  }
                  setActiveBracketEntityKey(group.entityKey);
                }}
                className="absolute z-[29] flex items-center gap-1 lg:gap-1.5 select-none"
              >
                {canEditTpSl && showActionButtons && (
                  <button
                    type="button"
                    data-testid={`paper-tp-remove-${group.id}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveBracketLevel(group.kind, group.id, 'tp');
                    }}
                    title="Remove Take Profit"
                    aria-label="Remove Take Profit"
                    className="w-[19px] h-[19px] lg:w-[22px] lg:h-[22px] rounded-full inline-flex items-center justify-center shrink-0 bg-background/95 border-[1.5px] border-[#10b981] text-[#10b981] hover:bg-[#10b981]/20 shadow-md transition-colors cursor-pointer"
                  >
                    <Minus className="w-2.5 h-2.5 lg:w-3 lg:h-3 stroke-[2.5]" aria-hidden="true" />
                  </button>
                )}

                <div
                  onPointerDown={(e) => {
                    if (!canEditTpSl) return;
                    beginBracketDrag(group.baseEntity, 'tp', e);
                  }}
                  title={`Drag vertically to adjust TP (${formatPrice(group.takeProfit, priceScale)})`}
                  className={`inline-flex items-stretch rounded-[5px] border-[1.5px] border-[#10b981] bg-background/95 shadow-lg overflow-hidden text-[10px] tracking-tight lg:text-[11px] lg:tracking-normal font-mono-tabular font-bold ${
                    canEditTpSl ? 'cursor-ns-resize touch-none' : 'cursor-pointer'
                  } ${
                    isDraggingThis && draggingBracket?.level === 'tp'
                      ? 'ring-2 ring-[#34d399] scale-[1.03]'
                      : ''
                  }`}
                >
                  <span className="bg-[#10b981] text-zinc-950 px-0.5 lg:px-1 py-[1px] lg:py-0.5 inline-flex items-center shrink-0">
                    <GripVertical className="w-2.5 h-2.5 lg:w-3 lg:h-3" aria-hidden="true" />
                  </span>
                  <span className="px-1.5 lg:px-2 py-[1px] lg:py-0.5 inline-flex items-center gap-1 lg:gap-1.5 text-[#10b981] whitespace-nowrap">
                    <span>{formatExecutionQty(group.qty)}</span>
                    <span className="text-[#10b981]/45 font-normal">|</span>
                    <span className="inline-flex items-baseline gap-[2px] lg:gap-1">
                      <span>{tpParts.amount}</span>
                      <span className="text-[7px] lg:text-[9.5px] font-semibold opacity-80 leading-none">
                        {tpParts.unit}
                      </span>
                    </span>
                  </span>
                </div>
              </div>
            )}

            {/* 3. Placed or Staged SL Pill: Click-Revealed Remove (−) + Always-Draggable [ ⋮⋮ ] [ qty | -XX.XX USDT ] */}
            {group.stopLoss !== null && group.slY !== null && (
              <div
                ref={(el) => {
                  if (el) {
                    paperPillElMapRef.current.set(slPillKey, {
                      el,
                      price: group.stopLoss!,
                    });
                  } else {
                    paperPillElMapRef.current.delete(slPillKey);
                  }
                }}
                data-testid={`paper-chart-pill-${group.kind}_sl-${group.id}`}
                style={{
                  top: Math.round(group.slY - 12),
                  ...baseHorizontalStyle,
                }}
                onMouseEnter={() => handleBracketMouseEnter(group.entityKey)}
                onMouseLeave={() => handleBracketMouseLeave(group.entityKey)}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  if (suppressNextBracketClickRef.current) {
                    suppressNextBracketClickRef.current = false;
                    return;
                  }
                  setActiveBracketEntityKey(group.entityKey);
                }}
                className="absolute z-[29] flex items-center gap-1 lg:gap-1.5 select-none"
              >
                {canEditTpSl && showActionButtons && (
                  <button
                    type="button"
                    data-testid={`paper-sl-remove-${group.id}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveBracketLevel(group.kind, group.id, 'sl');
                    }}
                    title="Remove Stop Loss"
                    aria-label="Remove Stop Loss"
                    className="w-[19px] h-[19px] lg:w-[22px] lg:h-[22px] rounded-full inline-flex items-center justify-center shrink-0 bg-background/95 border-[1.5px] border-chart-2 text-chart-1 hover:bg-chart-2/20 shadow-md transition-colors cursor-pointer"
                  >
                    <Minus className="w-2.5 h-2.5 lg:w-3 lg:h-3 stroke-[2.5]" aria-hidden="true" />
                  </button>
                )}

                <div
                  onPointerDown={(e) => {
                    if (!canEditTpSl) return;
                    beginBracketDrag(group.baseEntity, 'sl', e);
                  }}
                  title={`Drag vertically to adjust SL (${formatPrice(group.stopLoss, priceScale)})`}
                  className={`inline-flex items-stretch rounded-[5px] border-[1.5px] border-chart-2 bg-background/95 shadow-lg overflow-hidden text-[10px] tracking-tight lg:text-[11px] lg:tracking-normal font-mono-tabular font-bold ${
                    canEditTpSl ? 'cursor-ns-resize touch-none' : 'cursor-pointer'
                  } ${
                    isDraggingThis && draggingBracket?.level === 'sl'
                      ? 'ring-2 ring-chart-1 scale-[1.03]'
                      : ''
                  }`}
                >
                  <span className="bg-chart-2 text-primary-foreground px-0.5 lg:px-1 py-[1px] lg:py-0.5 inline-flex items-center shrink-0">
                    <GripVertical className="w-2.5 h-2.5 lg:w-3 lg:h-3" aria-hidden="true" />
                  </span>
                  <span className="px-1.5 lg:px-2 py-[1px] lg:py-0.5 inline-flex items-center gap-1 lg:gap-1.5 text-chart-1 whitespace-nowrap">
                    <span>{formatExecutionQty(group.qty)}</span>
                    <span className="text-chart-1/45 font-normal">|</span>
                    <span className="inline-flex items-baseline gap-[2px] lg:gap-1">
                      <span>{slParts.amount}</span>
                      <span className="text-[7px] lg:text-[9.5px] font-semibold opacity-80 leading-none">
                        {slParts.unit}
                      </span>
                    </span>
                  </span>
                </div>
              </div>
            )}
          </div>
        );
      })}

      {/* "Delete this alert?" Confirmation Modal */}
      {confirmDeleteAlert && onDeleteAlert && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={`delete-alert-title-${paneId}`}
          data-testid="confirm-delete-alert-modal"
          onClick={(e) => {
            e.stopPropagation();
            setConfirmDeleteAlert(null);
          }}
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-popover border border-border rounded-xl shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <h3
                id={`delete-alert-title-${paneId}`}
                className="text-base font-bold text-foreground"
              >
                Delete this alert?
              </h3>
              <button
                type="button"
                onClick={() => setConfirmDeleteAlert(null)}
                aria-label="Cancel delete alert"
                className="text-muted-foreground hover:text-foreground p-0.5 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <p className="text-sm text-muted-foreground leading-relaxed">
              Doing this will permanently delete your &quot;
              {isCryptocapUsdtD(confirmDeleteAlert.symbol)
                ? confirmDeleteAlert.symbol
                : `${confirmDeleteAlert.symbol}.P`}{' '}
              Crossing {formatPrice(confirmDeleteAlert.thresholdValue, priceScale)}&quot; alert.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteAlert(null)}
                className="px-4 py-2 rounded-lg border border-border bg-secondary hover:bg-accent text-xs font-semibold text-foreground transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="confirm-delete-alert-btn"
                onClick={() => {
                  const targetId = confirmDeleteAlert.id;
                  setConfirmDeleteAlert(null);
                  setHoveredAlertId(null);
                  void onDeleteAlert(targetId);
                }}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Future Crosshair Timestamp Chip on Time Axis (matches Vela past-candle time layout) */}
      <div
        ref={futureTimeElRef}
        data-testid={`future-time-pill-${paneId}`}
        style={{
          display: 'none',
          top: 0,
          left: 0,
          willChange: 'transform',
          fontFamily: "'Roboto Variable', sans-serif",
        }}
        className="pointer-events-none absolute z-30 h-[16px] px-1 pt-[2px] bg-[#161e2e] text-[#ffffff] text-[11px] font-normal leading-none whitespace-nowrap items-center justify-center"
      />

      {/* Vela-Replenished Hover (+) Quick Alert / Order / H-Line Button beside Right Price Axis */}
      <button
        ref={desktopPlusBtnRef}
        type="button"
        data-testid={`crosshair-plus-btn-${paneId}`}
        style={{ display: 'none', willChange: 'transform', top: 0 }}
        onPointerDown={(e) => {
          e.stopPropagation();
          if (crosshairHoverRef.current) {
            pressedPlusTargetRef.current = crosshairHoverRef.current;
          }
        }}
        onPointerEnter={() => {
          isHoveringPlusBtnRef.current = true;
          isNearPlusBtnRef.current = true;
          if (chartRef.current) {
            getVelaNativeRenderer(chartRef.current)?.renderCrosshairLayer?.();
          }
        }}
        onPointerLeave={(e) => {
          isHoveringPlusBtnRef.current = false;
          if (e.pointerType === 'touch') {
            return;
          }
          const related = e.relatedTarget;
          const stayedInsidePane = Boolean(
            related instanceof Node && paneRootRef.current?.contains(related)
          );
          if (!stayedInsidePane && desktopPlusBtnRef.current && !plusMenuOpenRef.current) {
            isNearPlusBtnRef.current = false;
            desktopPlusBtnRef.current.style.display = 'none';
            crosshairHoverRef.current = null;
          }
          if (chartRef.current) {
            getVelaNativeRenderer(chartRef.current)?.renderCrosshairLayer?.();
          }
        }}
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          const cur = crosshairHoverRef.current ?? pressedPlusTargetRef.current;
          pressedPlusTargetRef.current = null;
          if (!cur || !Number.isFinite(cur.price) || cur.price <= 0) return;

          // Shift+Click: instant 1-click price alert creation at hovered level
          if (e.shiftKey) {
            const cond: AlertConditionType =
              cur.price >= liveRefPrice ? 'price_above' : 'price_below';
            void onCreateAlert?.({
              symbol,
              timeframe: interval,
              conditionType: cond,
              thresholdValue: Number(cur.price.toFixed(priceScale)),
              channels: ['in_app', 'telegram', 'fcm'],
              frequency: 'once',
            });
            void triggerHaptic('medium');
            setPlusMenu(null);
            return;
          }

          setPlusMenu((prev) =>
            prev && Math.abs(prev.price - cur.price) < 1e-9
              ? null
              : {
                  price: cur.price,
                  y: cur.y,
                  rightOffset: cur.rightScaleWidth + 22,
                }
          );
          void triggerHaptic('light');
        }}
        aria-label="Add price alert, order, or horizontal line at hovered price"
        title="Click for price alert & order menu · Shift+Click to add instant price alert"
        className="absolute z-30 w-4 h-4 rounded-full bg-[#1e293b] hover:bg-[#2962ff] border border-[#475569] hover:border-[#60a5fa] text-[#f8fafc] flex items-center justify-center shadow-sm transition-colors cursor-pointer"
      >
        <Plus className="w-2.5 h-2.5" strokeWidth={2.5} aria-hidden="true" />
      </button>

      {/* Active Drawing Handle Visual Coordinate Readout (60fps DOM-ref tooltip near crosshair) */}
      <div
        ref={handleReadoutElRef}
        data-testid={`handle-coordinate-readout-${paneId}`}
        aria-hidden="true"
        style={{ display: 'none', top: 0, left: 0, willChange: 'transform' }}
        className="pointer-events-none absolute z-[34] flex-col gap-0.5 px-2 py-1 rounded-md bg-popover/95 border border-chart-2/40 shadow-[0_6px_18px_rgba(0,0,0,0.65)] backdrop-blur-sm select-none whitespace-nowrap"
      >
        <div className="flex items-center gap-1.5 leading-none">
          <span
            ref={handleReadoutTagRef}
            className="text-[9px] font-sans font-bold uppercase tracking-wider text-chart-1"
          />
          <span
            ref={handleReadoutPriceRef}
            className="text-[11px] font-mono-tabular font-bold text-foreground"
          />
          <span
            ref={handleReadoutDeltaRef}
            style={{ display: 'none' }}
            className="text-[9px] font-mono-tabular font-semibold"
          />
        </div>
        <div
          ref={handleReadoutTimeRef}
          className="text-[9px] font-mono-tabular font-medium text-muted-foreground leading-none"
        />
      </div>

      {/* Mobile Long-Press Crosshair HUD */}
      {mobileCrosshair && (
        <>
          <div
            style={{ top: Math.max(8, mobileCrosshair.y - 11) }}
            className="pointer-events-none absolute right-[1px] z-30 px-1.5 py-0.5 rounded-[2px] bg-[#2962ff] text-white font-mono-tabular text-[10px] font-bold shadow"
          >
            {mobileCrosshair.paneKind === 'study' && mobileCrosshair.studyLabel
              ? mobileCrosshair.studyLabel
              : formatPrice(mobileCrosshair.price, priceScale)}
          </div>

          {mobileCrosshair.paneKind === 'price' && (
            <button
              ref={mobilePlusBtnRef}
              type="button"
              data-testid={`mobile-crosshair-plus-${paneId}`}
              style={{
                top: Math.max(8, mobileCrosshair.y - 12),
                right: mobileCrosshair.rightScaleWidth + 4,
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
              }}
              onTouchStart={(e) => {
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                setPlusMenu((prev) =>
                  prev && Math.abs(prev.price - mobileCrosshair.price) < 1e-9
                    ? null
                    : {
                        price: mobileCrosshair.price,
                        y: mobileCrosshair.y,
                        rightOffset: mobileCrosshair.rightScaleWidth + 32,
                      }
                );
                void triggerHaptic('light');
              }}
              aria-label="Open quick price alert and order actions"
              className="absolute z-[32] w-7 h-7 rounded-full bg-[#2962ff] hover:bg-[#1e53e5] border border-white/40 text-white flex items-center justify-center shadow-lg cursor-pointer touch-manipulation"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
            </button>
          )}

          {mobileCrosshair.timeLabel && (
            <div
              style={{
                left: Math.max(
                  leftHudOffsetPx,
                  Math.min(
                    (containerRef.current?.clientWidth ?? 360) - mobileCrosshair.rightScaleWidth - 150,
                    toolbarGutterPx + mobileCrosshair.x - 68
                  )
                ),
                fontFamily: "'Roboto Variable', sans-serif",
              }}
              className="pointer-events-none absolute bottom-[5px] z-30 h-[16px] px-1 pt-[2px] bg-[#161e2e] text-[#ffffff] text-[11px] font-normal leading-none inline-flex items-center justify-center whitespace-nowrap"
            >
              {mobileCrosshair.timeLabel}
            </div>
          )}

          {/* Subtle Crosshair-Only Pan "Grab" Handle: manually pan chart while crosshair lock suppresses auto-scrolling */}
          <div
            role="slider"
            tabIndex={0}
            aria-label="Grab handle to manually pan chart while crosshair is active"
            aria-orientation="horizontal"
            aria-valuenow={0}
            data-testid={`crosshair-pan-grab-${paneId}`}
            style={{
              left: '50%',
              transform: 'translateX(-50%)',
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              const chart = chartRef.current;
              const container = containerRef.current;
              if (!chart || !container) return;
              setIsGrabPanning(true);
              void triggerHaptic('light');

              let prevX = e.clientX;
              const pointerId = e.pointerId;
              const el = e.currentTarget;
              try {
                el.setPointerCapture(pointerId);
              } catch {
                // Safe guard on synthetic pointer events
              }

              const onMove = (ev: PointerEvent) => {
                if (ev.pointerId !== pointerId) return;
                const dx = ev.clientX - prevX;
                if (Math.abs(dx) < 0.5) return;
                prevX = ev.clientX;
                const vp = bridgeRef.current?.viewport;
                const vpWidth = vp?.width || Math.max(180, container.clientWidth - (vp?.rightScaleWidth ?? 64));
                const fraction = computeGrabHandlePanFraction(dx, vpWidth);
                if (fraction !== 0) {
                  userInteractedWithViewportRef.current = true;
                  try {
                    chart.panBy(fraction);
                  } catch {
                    // Safe guard
                  }
                  const activeCross = mobileCrosshairRef.current;
                  if (activeCross && containerRef.current) {
                    const rect = containerRef.current.getBoundingClientRect();
                    const updated = computeMobileCrosshairAt(
                      rect.left + toolbarGutterRef.current + activeCross.x,
                      rect.top + activeCross.y
                    );
                    if (updated) {
                      updateMobileCrosshair({
                        ...updated,
                        y: activeCross.y,
                      });
                    }
                  }
                  scheduleOverlayDraw();
                }
              };

              const onUp = (ev: PointerEvent) => {
                if (ev.pointerId !== pointerId) return;
                setIsGrabPanning(false);
                try {
                  el.releasePointerCapture(pointerId);
                } catch {
                  // Safe guard
                }
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
                window.removeEventListener('pointercancel', onUp);
              };

              window.addEventListener('pointermove', onMove);
              window.addEventListener('pointerup', onUp);
              window.addEventListener('pointercancel', onUp);
            }}
            onTouchStart={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
            onTouchEnd={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            title="Drag horizontally to pan chart while crosshair is active"
            className={`absolute bottom-7 z-[31] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full backdrop-blur-md border text-[10px] font-medium tracking-wide shadow-lg touch-none select-none transition-colors ${
              isGrabPanning
                ? 'bg-accent/95 border-chart-2/75 text-foreground cursor-grabbing'
                : 'bg-popover/85 hover:bg-accent border-border text-muted-foreground hover:text-foreground cursor-grab'
            }`}
          >
            <GripHorizontal className="w-3.5 h-3.5 text-chart-1 shrink-0" aria-hidden="true" />
            <span>Grab to pan</span>
          </div>
        </>
      )}

      {/* Universal (+) Price Action Menu (Alert, Order, or Vela Native Horizontal Line) */}
      {plusMenu && (
        <div
          ref={plusMenuRef}
          role="menu"
          data-testid={`price-plus-menu-${paneId}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          style={{
            top: Math.max(
              38,
              Math.min(
                Math.max(38, (containerRef.current?.clientHeight ?? 420) - 260),
                plusMenu.y - 24
              )
            ),
            right: Math.max(
              8,
              Math.min((containerRef.current?.clientWidth ?? 380) - 290, plusMenu.rightOffset)
            ),
          }}
          className="absolute z-40 w-[282px] max-w-[calc(100%-16px)] max-h-[calc(100%-46px)] overflow-y-auto overscroll-contain touch-pan-y bg-popover/98 backdrop-blur-md border border-border rounded-lg shadow-2xl py-1 text-xs text-foreground"
        >
          {(() => {
            const isAbove = plusMenu.price >= liveRefPrice;
            const formattedPx = formatPrice(plusMenu.price, priceScale);
            const pairLabel = isCryptocapUsdtD(symbol) ? symbol : `${symbol}.P`;
            const dirText = isAbove ? 'Cross Above ▲' : 'Cross Below ▼';
            const allSelected =
              quickAlertChannels.includes('in_app') &&
              quickAlertChannels.includes('fcm') &&
              quickAlertChannels.includes('telegram');
            const channelSummary = allSelected
              ? 'All platforms'
              : quickAlertChannels
                  .map((c) => (c === 'in_app' ? 'In-App' : c === 'fcm' ? 'Push' : 'Telegram'))
                  .join(' · ');
            return (
              <div className="space-y-1.5 pb-1">
                <button
                  type="button"
                  role="menuitem"
                  data-testid={`plus-menu-instant-alert-${paneId}`}
                  onClick={() => {
                    const cond: AlertConditionType = isAbove ? 'price_above' : 'price_below';
                    void onCreateAlert?.({
                      symbol,
                      timeframe: interval,
                      conditionType: cond,
                      thresholdValue: Number(plusMenu.price.toFixed(priceScale)),
                      channels: [...quickAlertChannels],
                      frequency: 'once',
                    });
                    void triggerHaptic('medium');
                    setPlusMenu(null);
                    updateMobileCrosshair(null);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-accent flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <BellPlus className="w-3.5 h-3.5 text-chart-1 shrink-0" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-foreground">
                        Add alert on {pairLabel} @ {formattedPx}
                      </span>
                      <span className="block text-[10px] text-muted-foreground truncate">
                        {dirText} · {channelSummary}
                      </span>
                    </span>
                  </span>
                  <span className="text-[10px] font-mono-tabular text-muted-foreground shrink-0">Alt+A</span>
                </button>

                <div
                  data-testid={`plus-menu-alert-platforms-${paneId}`}
                  className="px-2.5 flex items-center gap-1"
                >
                  <button
                    type="button"
                    aria-pressed={allSelected}
                    onClick={() => updateQuickAlertChannels(['in_app', 'telegram', 'fcm'])}
                    className={`px-2 py-1 rounded text-[10px] font-semibold border transition-colors cursor-pointer ${
                      allSelected
                        ? 'bg-chart-2/20 border-chart-2/70 text-chart-1'
                        : 'bg-background/60 border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    All
                  </button>
                  {(
                    [
                      { id: 'in_app', label: 'In-App' },
                      { id: 'fcm', label: 'Push' },
                      { id: 'telegram', label: 'Telegram' },
                    ] as const
                  ).map((ch) => {
                    const selected = quickAlertChannels.includes(ch.id);
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          const next = selected
                            ? quickAlertChannels.filter((c) => c !== ch.id)
                            : [...quickAlertChannels, ch.id];
                          if (next.length === 0) return;
                          updateQuickAlertChannels(next);
                        }}
                        className={`flex-1 py-1 rounded text-[10px] font-medium border transition-colors cursor-pointer ${
                          selected
                            ? 'bg-chart-2/15 border-chart-2/55 text-foreground'
                            : 'bg-background/60 border-border text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {ch.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          <div className="my-1 border-t border-[#2a3040]" />

          {onTradeFromDrawing && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const isLimit = plusMenu.price >= liveRefPrice;
                  onTradeFromDrawing({
                    symbol,
                    side: 'Sell',
                    orderType: isLimit ? 'Limit' : 'Stop',
                    entryPrice: Number(plusMenu.price.toFixed(priceScale)),
                    takeProfit: null,
                    stopLoss: null,
                  });
                  setPlusMenu(null);
                  updateMobileCrosshair(null);
                }}
                className="w-full px-3 py-2 text-left hover:bg-[#2a3040] flex items-center gap-2 text-[#f87171] cursor-pointer"
              >
                <span className="truncate">
                  Sell {defaultQuickOrderQty} {isCryptocapUsdtD(symbol) ? symbol : `${symbol}.P`} @{' '}
                  {formatPrice(plusMenu.price, priceScale)}{' '}
                  {plusMenu.price >= liveRefPrice ? 'limit' : 'stop'}
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const isLimit = plusMenu.price <= liveRefPrice;
                  onTradeFromDrawing({
                    symbol,
                    side: 'Buy',
                    orderType: isLimit ? 'Limit' : 'Stop',
                    entryPrice: Number(plusMenu.price.toFixed(priceScale)),
                    takeProfit: null,
                    stopLoss: null,
                  });
                  setPlusMenu(null);
                  updateMobileCrosshair(null);
                }}
                className="w-full px-3 py-2 text-left hover:bg-[#2a3040] flex items-center gap-2 text-[#38bdf8] cursor-pointer"
              >
                <span className="truncate">
                  Buy {defaultQuickOrderQty} {isCryptocapUsdtD(symbol) ? symbol : `${symbol}.P`} @{' '}
                  {formatPrice(plusMenu.price, priceScale)}{' '}
                  {plusMenu.price <= liveRefPrice ? 'limit' : 'stop'}
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onTradeFromDrawing({
                    symbol,
                    side: plusMenu.price <= liveRefPrice ? 'Buy' : 'Sell',
                    orderType: 'Limit',
                    entryPrice: Number(plusMenu.price.toFixed(priceScale)),
                    takeProfit: null,
                    stopLoss: null,
                  });
                  setPlusMenu(null);
                  updateMobileCrosshair(null);
                }}
                className="w-full px-3 py-2 text-left hover:bg-[#2a3040] flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="truncate">
                  Add order on {isCryptocapUsdtD(symbol) ? symbol : `${symbol}.P`} at{' '}
                  {formatPrice(plusMenu.price, priceScale)}...
                </span>
                <span className="text-[10px] font-mono-tabular text-[#787b86] shrink-0">Shift+T</span>
              </button>

              <div className="my-1 border-t border-[#2a3040]" />
            </>
          )}

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const tSec =
                klinesRef.current[klinesRef.current.length - 1]?.time ??
                Math.floor(Date.now() / 1000);
              chartRef.current?.drawings.add('hline', {
                anchors: [
                  {
                    time: tSec * 1000,
                    price: Number(plusMenu.price.toFixed(priceScale)),
                  },
                ],
              });
              void triggerHaptic('light');
              setPlusMenu(null);
              updateMobileCrosshair(null);
            }}
            className="w-full px-3 py-2 text-left hover:bg-[#2a3040] flex items-center justify-between gap-2 cursor-pointer"
          >
            <span className="inline-flex items-center gap-2 min-w-0 truncate">
              <Minus className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" aria-hidden="true" />
              <span className="truncate">
                Draw horizontal line at {formatPrice(plusMenu.price, priceScale)}
              </span>
            </span>
            <span className="text-[10px] font-mono-tabular text-[#787b86] shrink-0">Alt+H</span>
          </button>
        </div>
      )}

      {/* Mobile/Tablet Long-Press Action Menu for ALL Drawings (Templates, Edit Text, Settings, Lock, Duplicate, Delete, etc.) */}
      {positionLongPressMenu && (() => {
        const chart = chartRef.current;
        if (!chart) return null;
        const targetDrawing = chart.drawings
          .all()
          .find((d) => d.id === positionLongPressMenu.drawingId);
        if (!targetDrawing) return null;
        const isPosition = isVelaPositionType(targetDrawing.type);
        const isEditableText = isEditableTextDrawingType(targetDrawing.type);
        const isHLine = targetDrawing.type === 'hline';
        const hlinePrice = isHLine ? targetDrawing.anchors[0]?.price : undefined;
        const targetDrawingType = targetDrawing.type as string;
        const isRectangle =
          targetDrawingType === 'box' ||
          targetDrawingType === 'rect' ||
          targetDrawingType === 'rectangle';
        const rectP0 = isRectangle ? targetDrawing.anchors[0]?.price : undefined;
        const rectP1 = isRectangle ? targetDrawing.anchors[1]?.price : undefined;
        const rectLow =
          Number.isFinite(rectP0) && Number.isFinite(rectP1) && (rectP0 ?? 0) > 0 && (rectP1 ?? 0) > 0
            ? Math.min(rectP0!, rectP1!)
            : undefined;
        const rectHigh =
          Number.isFinite(rectP0) && Number.isFinite(rectP1) && (rectP0 ?? 0) > 0 && (rectP1 ?? 0) > 0
            ? Math.max(rectP0!, rectP1!)
            : undefined;
        const isTrendline =
          targetDrawingType === 'trendline' ||
          targetDrawingType === 'ray' ||
          targetDrawingType === 'extendedline';
        const tlA0 = isTrendline ? targetDrawing.anchors[0] : undefined;
        const tlA1 = isTrendline ? targetDrawing.anchors[1] : undefined;
        const trendlineGeometry: TrendlineAlertGeometry | undefined =
          tlA0 &&
          tlA1 &&
          Number.isFinite(tlA0.time) &&
          Number.isFinite(tlA0.price) &&
          tlA0.price > 0 &&
          Number.isFinite(tlA1.time) &&
          Number.isFinite(tlA1.price) &&
          tlA1.price > 0
            ? (() => {
                const t1Ms = tlA0.time > 1e12 ? Math.round(tlA0.time) : Math.round(tlA0.time * 1000);
                const t2Ms = tlA1.time > 1e12 ? Math.round(tlA1.time) : Math.round(tlA1.time * 1000);
                return t1Ms <= t2Ms
                  ? {
                      t1Ms,
                      p1: tlA0.price,
                      t2Ms,
                      p2: tlA1.price,
                      extendLeft:
                        Boolean((targetDrawing.style as { extendLeft?: boolean } | undefined)?.extendLeft) ||
                        targetDrawingType === 'extendedline',
                      extendRight: true,
                    }
                  : {
                      t1Ms: t2Ms,
                      p1: tlA1.price,
                      t2Ms: t1Ms,
                      p2: tlA0.price,
                      extendLeft:
                        Boolean((targetDrawing.style as { extendLeft?: boolean } | undefined)?.extendLeft) ||
                        targetDrawingType === 'extendedline',
                      extendRight: true,
                    };
              })()
            : undefined;
        const setup = isPosition ? extractVelaPositionSetup(targetDrawing) : null;
        const rrValue =
          setup && Math.abs(setup.entryPrice - setup.stopLoss) > 1e-9
            ? Math.abs(setup.takeProfit - setup.entryPrice) /
              Math.abs(setup.entryPrice - setup.stopLoss)
            : null;
        const isLocked = Boolean(targetDrawing.locked);
        const supportsTemplates = drawingHasStyleSupport(targetDrawing);
        const targetType = targetDrawing.type as DrawingTypeKey;

        // Read union of stored (localStorage + cloud-synced) and in-memory chart templates
        // so NO drawing type (Fib Retracement, Fib Extension, Trendline, Box, Position, etc.) is ever dropped.
        void mobileTemplatesRev;
        const storedTemplatesMap = loadVelaToolTemplates() ?? {};
        let liveTemplatesMap: VelaToolTemplatesMap = storedTemplatesMap;
        try {
          liveTemplatesMap = mergeDrawingTemplatesUnion(
            storedTemplatesMap,
            chart.drawings.toolTemplates()
          );
        } catch {
          liveTemplatesMap = storedTemplatesMap;
        }
        const toolTemplates = supportsTemplates
          ? sortDrawingTemplates(liveTemplatesMap[targetType] ?? [])
          : [];
        const searchQuery = mobileTemplateSearch.trim().toLowerCase();
        const filteredTemplates = searchQuery
          ? toolTemplates.filter((entry) => {
              const labelVal =
                typeof entry.settings.text?.value === 'string'
                  ? entry.settings.text.value.toLowerCase()
                  : '';
              return (
                entry.name.toLowerCase().includes(searchQuery) || labelVal.includes(searchQuery)
              );
            })
          : toolTemplates;

        const commitMobileTemplatesMap = (nextMap: VelaToolTemplatesMap) => {
          const normalized = normalizeVelaToolTemplatesMap(nextMap);
          lastTemplatesSigRef.current = JSON.stringify(normalized);
          saveVelaToolTemplates(normalized);
          suppressTemplatesBroadcastRef.current = true;
          try {
            chart.drawings.setToolTemplates(normalized);
          } catch {
            // Safe guard
          } finally {
            suppressTemplatesBroadcastRef.current = false;
          }
          window.dispatchEvent(
            new CustomEvent('sentinel:vela-templates-updated', {
              detail: { paneId: bridgeIdRef.current, templates: normalized },
            })
          );
          setMobileTemplatesRev((v) => v + 1);
        };

        const handleApplyTemplate = (settings: VelaToolTemplateSettings) => {
          try {
            const patch = buildDrawingPatchFromTemplate(targetDrawing, settings);
            chart.drawings.update(
              targetDrawing.id,
              patch as Parameters<typeof chart.drawings.update>[1]
            );
            getVelaNativeRenderer(chart)?.userDrawings?.render?.();
            void triggerHaptic('light');
          } catch {
            // Safe guard
          }
          setPositionLongPressMenu(null);
        };

        const handleSaveTemplate = () => {
          const trimmed = mobileTemplateNameInput.trim();
          if (!trimmed) return;
          const settings = extractDrawingTemplateSettings(targetDrawing);
          const nextMap = upsertDrawingTemplate(liveTemplatesMap, targetType, trimmed, settings);
          commitMobileTemplatesMap(nextMap);
          setMobileTemplateNameInput('');
          setMobileTemplatesSaving(false);
          void triggerHaptic('light');
        };

        const handleDeleteTemplate = (name: string) => {
          const nextMap = removeDrawingTemplate(liveTemplatesMap, targetType, name);
          commitMobileTemplatesMap(nextMap);
          void triggerHaptic('light');
        };

        const handleApplyDefaultTemplate = () => {
          try {
            const resetPatch = buildDefaultDrawingResetPatch(targetDrawing);
            if (resetPatch) {
              chart.drawings.update(
                targetDrawing.id,
                resetPatch as Parameters<typeof chart.drawings.update>[1]
              );
              getVelaNativeRenderer(chart)?.userDrawings?.render?.();
            }
            void triggerHaptic('light');
          } catch {
            // Safe guard
          }
          setPositionLongPressMenu(null);
        };

        const containerW = containerRef.current?.clientWidth ?? 360;
        const containerH = containerRef.current?.clientHeight ?? 480;
        const menuW = 224;
        const menuH = 380;
        const placement = resolveMobileTemplatesMenuPlacement({
          containerW,
          containerH,
          anchorX: positionLongPressMenu.x,
          anchorY: positionLongPressMenu.y,
          menuW,
          menuH,
          subW: 224,
          templatesOpen: mobileTemplatesOpen && supportsTemplates,
        });
        const isSideFlyout = placement.mode === 'side-right' || placement.mode === 'side-left';

        const runGuarded = (fn: () => void) => {
          if (awaitingLongPressReleaseRef.current || Date.now() < ignorePositionMenuClickUntilRef.current) {
            return;
          }
          fn();
        };

        const handleOpenSettings = () => {
          if (!chart) return;
          setPositionLongPressMenu(null);
          try {
            if (openVelaDrawingSettingsPanel(chart, targetDrawing.id)) {
              return;
            }
            chart.drawings.openSettings(targetDrawing.id);
          } catch {
            // Safe guard
          }
        };

        const handleEditText = () => {
          if (!chart || isLocked) return;
          setPositionLongPressMenu(null);
          void triggerHaptic('light');
          openVelaTextEditor(chart, targetDrawing.id);
        };

        const handleCreateHLineAlert = () => {
          if (!Number.isFinite(hlinePrice) || !hlinePrice || hlinePrice <= 0 || !onCreateAlertRef.current) return;
          setPositionLongPressMenu(null);
          const refPx =
            tickerLastPriceRef.current ??
            klinesRef.current[klinesRef.current.length - 1]?.close ??
            hlinePrice;
          const rect = containerRef.current?.getBoundingClientRect();
          const ps = priceScaleRef.current;
          setAlertDraft({
            x: Math.max(
              12 + toolbarGutterRef.current,
              Math.min((rect?.width || 420) - 272, (rect?.width || 420) / 2 - 130)
            ),
            y: Math.max(48, Math.min((rect?.height || 320) - 295, (rect?.height || 320) / 2 - 100)),
            priceStr: hlinePrice.toFixed(ps),
            conditionType: hlinePrice >= refPx ? 'price_above' : 'price_below',
            frequency: 'once',
            channels: ['in_app', 'telegram', 'fcm'],
            note: '',
            saving: false,
          });
          void triggerHaptic('light');
        };

        const handleCreateRectangleAlert = () => {
          if (
            !Number.isFinite(rectLow) ||
            !Number.isFinite(rectHigh) ||
            !rectLow ||
            !rectHigh ||
            rectLow <= 0 ||
            rectHigh <= 0 ||
            !onCreateAlertRef.current
          ) {
            return;
          }
          setPositionLongPressMenu(null);
          const rect = containerRef.current?.getBoundingClientRect();
          const ps = priceScaleRef.current;
          setAlertDraft({
            x: Math.max(
              12 + toolbarGutterRef.current,
              Math.min((rect?.width || 420) - 310, (rect?.width || 420) / 2 - 148)
            ),
            y: Math.max(44, Math.min((rect?.height || 360) - 360, (rect?.height || 360) / 2 - 150)),
            priceStr: rectLow.toFixed(ps),
            upperPriceStr: rectHigh.toFixed(ps),
            sourceLabel: 'Rectangle',
            conditionType: 'rect_enter',
            frequency: 'once',
            channels: ['in_app', 'telegram', 'fcm'],
            note: '',
            saving: false,
          });
          void triggerHaptic('light');
        };

        const handleCreateTrendlineAlert = () => {
          if (!trendlineGeometry || !onCreateAlertRef.current) return;
          setPositionLongPressMenu(null);
          const rect = containerRef.current?.getBoundingClientRect();
          const ps = priceScaleRef.current;
          setAlertDraft({
            x: Math.max(
              12 + toolbarGutterRef.current,
              Math.min((rect?.width || 420) - 310, (rect?.width || 420) / 2 - 148)
            ),
            y: Math.max(44, Math.min((rect?.height || 360) - 360, (rect?.height || 360) / 2 - 150)),
            priceStr: trendlineGeometry.p1.toFixed(ps),
            upperPriceStr: trendlineGeometry.p2.toFixed(ps),
            trendline: trendlineGeometry,
            sourceLabel: targetDrawingType === 'ray' ? 'Ray' : 'Trendline',
            conditionType: 'trendline_cross',
            frequency: 'once',
            channels: ['in_app', 'telegram', 'fcm'],
            note: '',
            saving: false,
          });
          void triggerHaptic('light');
        };

        const handleSendToTrade = () => {
          if (!chart || !setup || !onTradeFromDrawingRef.current) return;
          setPositionLongPressMenu(null);
          void triggerHaptic('medium');
          try {
            chart.drawings.setTool(null);
            chart.drawings.setMode(null);
          } catch {
            // Safe guard
          }
          const refPx =
            tickerLastPriceRef.current ??
            klinesRef.current[klinesRef.current.length - 1]?.close ??
            0;
          const isLong = setup.side === 'Buy';
          const inferredOrderType: 'Limit' | 'Stop' =
            refPx > 0
              ? isLong
                ? setup.entryPrice > refPx * 1.0002
                  ? 'Stop'
                  : 'Limit'
                : setup.entryPrice < refPx * 0.9998
                  ? 'Stop'
                  : 'Limit'
              : 'Limit';
          const ps = priceScaleRef.current;
          onTradeFromDrawingRef.current?.({
            symbol: symbolRef.current,
            side: setup.side,
            orderType: inferredOrderType,
            entryPrice: Number(setup.entryPrice.toFixed(ps)),
            takeProfit: Number(setup.takeProfit.toFixed(ps)),
            stopLoss: Number(setup.stopLoss.toFixed(ps)),
            sourceDrawingId: targetDrawing.id,
          });
        };

        const headerTitle = isPosition
          ? setup?.side === 'Sell'
            ? 'SHORT'
            : 'LONG'
          : getVelaDrawingDisplayLabel(targetDrawing.type);

        const renderTemplatesDropdownBody = (inlineMode: boolean) => (
          <div
            data-testid="mobile-pos-templates-dropdown"
            onTouchMove={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            className={
              inlineMode
                ? 'mx-1.5 my-1 rounded-lg border border-border bg-background/80 overflow-hidden'
                : 'w-full flex flex-col'
            }
          >
            {!inlineMode && (
              <div className="px-2.5 py-1.5 border-b border-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <LayoutGrid className="w-3 h-3 text-chart-1 shrink-0" aria-hidden="true" />
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-foreground truncate">
                    Templates
                  </span>
                  {toolTemplates.length > 0 && (
                    <span className="font-mono-tabular text-[10px] text-muted-foreground">
                      ({toolTemplates.length})
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  aria-label="Close templates submenu"
                  onClick={() => setMobileTemplatesOpen(false)}
                  className="p-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {toolTemplates.length >= 6 && (
              <div className="px-2 py-1.5 border-b border-border">
                <div className="relative flex items-center">
                  <Search
                    className="w-3 h-3 text-muted-foreground absolute left-2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={mobileTemplateSearch}
                    onChange={(e) => setMobileTemplateSearch(e.target.value)}
                    onKeyDown={(e) => e.stopPropagation()}
                    placeholder={`Filter ${toolTemplates.length} templates...`}
                    data-testid="mobile-pos-templates-search"
                    className="w-full h-7 pl-6 pr-6 rounded-md bg-background border border-input text-[11px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-chart-2"
                  />
                  {mobileTemplateSearch && (
                    <button
                      type="button"
                      aria-label="Clear template filter"
                      onClick={() => setMobileTemplateSearch('')}
                      className="absolute right-1.5 p-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <X className="w-3 h-3" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div
              data-testid="mobile-pos-templates-list"
              className={`${
                inlineMode ? 'max-h-[205px]' : 'max-h-[250px]'
              } overflow-y-auto overscroll-contain touch-pan-y divide-y divide-border/50`}
            >
              {filteredTemplates.length === 0 ? (
                <div className="px-3 py-3 text-[11px] text-muted-foreground text-center">
                  {toolTemplates.length === 0
                    ? 'No saved templates yet'
                    : 'No templates match filter'}
                </div>
              ) : (
                filteredTemplates.map((entry) => {
                  const swatch = extractTemplatePreviewColor(entry.settings);
                  const savedLabel =
                    typeof entry.settings.text?.value === 'string' &&
                    entry.settings.text.value.trim().length > 0
                      ? entry.settings.text.value.trim()
                      : null;
                  return (
                    <div
                      key={entry.name}
                      data-testid={`mobile-pos-template-item-${entry.name}`}
                      className="flex items-center gap-1 pr-1 hover:bg-accent active:bg-accent"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => runGuarded(() => handleApplyTemplate(entry.settings))}
                        className="flex-1 min-w-0 px-2.5 py-2 text-left flex items-center gap-2 cursor-pointer"
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/15"
                          style={{ backgroundColor: swatch ?? '#64748b' }}
                        />
                        <span className="truncate text-[11.5px] font-medium text-foreground">
                          {entry.name}
                        </span>
                        {savedLabel && (
                          <span className="ml-auto shrink-0 max-w-[68px] truncate px-1.5 py-0.5 rounded bg-secondary text-[9.5px] font-mono-tabular text-chart-1">
                            {savedLabel}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete template ${entry.name}`}
                        data-testid={`mobile-pos-template-delete-${entry.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          runGuarded(() => handleDeleteTemplate(entry.name));
                        }}
                        className="p-1.5 rounded text-muted-foreground hover:text-rose-400 hover:bg-rose-500/10 shrink-0 cursor-pointer"
                      >
                        <X className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div className="border-t border-border bg-card/90">
              {mobileTemplatesSaving ? (
                <div className="p-2 space-y-1.5">
                  <input
                    type="text"
                    value={mobileTemplateNameInput}
                    onChange={(e) => setMobileTemplateNameInput(e.target.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter' && mobileTemplateNameInput.trim()) {
                        e.preventDefault();
                        handleSaveTemplate();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setMobileTemplatesSaving(false);
                        setMobileTemplateNameInput('');
                      }
                    }}
                    placeholder="Template name..."
                    maxLength={60}
                    autoFocus
                    data-testid="mobile-pos-template-name-input"
                    className="w-full h-7 px-2 rounded-md bg-background border border-chart-2/60 text-[11.5px] text-foreground placeholder:text-muted-foreground focus:outline-none"
                  />
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileTemplatesSaving(false);
                        setMobileTemplateNameInput('');
                      }}
                      className="px-2 py-1 rounded text-[10.5px] text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!mobileTemplateNameInput.trim()}
                      data-testid="mobile-pos-template-confirm-save"
                      onClick={() => handleSaveTemplate()}
                      className="px-2.5 py-1 rounded bg-primary text-primary-foreground text-[10.5px] font-semibold disabled:opacity-40 cursor-pointer"
                    >
                      Save
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="mobile-pos-template-save-as"
                  onClick={() => runGuarded(() => setMobileTemplatesSaving(true))}
                  className="w-full px-2.5 py-2 text-left text-[11px] font-medium text-chart-1 hover:bg-accent active:bg-accent flex items-center gap-2 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Save Template As...</span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                data-testid="mobile-pos-template-apply-default"
                onClick={() => runGuarded(handleApplyDefaultTemplate)}
                className="w-full px-2.5 py-2 text-left text-[11px] text-muted-foreground hover:text-foreground hover:bg-accent active:bg-accent flex items-center gap-2 border-t border-border cursor-pointer"
              >
                <RotateCcw className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>Apply Default</span>
              </button>
            </div>
          </div>
        );

        return (
          <div
            ref={positionMenuRef}
            role="menu"
            aria-label="Drawing actions"
            data-testid={`mobile-position-longpress-menu-${paneId}`}
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{ left: placement.menuLeft, top: placement.menuTop, width: menuW }}
            className="absolute z-45 max-w-[calc(100%-16px)] select-none"
          >
            <div className="max-h-[calc(100dvh-130px)] overflow-y-auto overscroll-contain touch-pan-y bg-popover/98 backdrop-blur-md border border-border rounded-xl shadow-2xl py-1.5 text-xs text-foreground">
              <div className="px-3 py-1.5 border-b border-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`font-sans text-[11px] font-bold uppercase tracking-wider truncate ${
                      isPosition && setup?.side === 'Sell' ? 'text-rose-400' : 'text-chart-1'
                    }`}
                  >
                    {headerTitle}
                  </span>
                  {rrValue !== null && (
                    <span className="font-mono-tabular text-[10px] text-muted-foreground">
                      · R:R {rrValue.toFixed(2)}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  aria-label="Close drawing menu"
                  onClick={() => runGuarded(() => setPositionLongPressMenu(null))}
                  className="p-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>

              {isEditableText && !isLocked && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="mobile-pos-menu-edit-text"
                  onClick={() => runGuarded(handleEditText)}
                  className="w-full px-3 py-2 text-left hover:bg-accent active:bg-accent flex items-center gap-2.5 text-chart-1 font-medium cursor-pointer"
                >
                  <Type className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Edit Text</span>
                </button>
              )}

              {setup && onTradeFromDrawing && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="mobile-pos-menu-trade"
                  onClick={() => runGuarded(handleSendToTrade)}
                  className="w-full px-3 py-2 text-left hover:bg-accent active:bg-accent flex items-center gap-2.5 text-chart-1 font-medium cursor-pointer"
                >
                  <Briefcase className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Send to Trade Panel</span>
                </button>
              )}

              {isHLine && Number.isFinite(hlinePrice) && (hlinePrice ?? 0) > 0 && onCreateAlert && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="mobile-pos-menu-alert"
                  onClick={() => runGuarded(handleCreateHLineAlert)}
                  className="w-full px-3 py-2 text-left hover:bg-accent active:bg-accent flex items-center gap-2.5 text-chart-1 font-medium cursor-pointer"
                >
                  <Bell className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Create Price Alert</span>
                </button>
              )}

              {isRectangle &&
                Number.isFinite(rectLow) &&
                Number.isFinite(rectHigh) &&
                (rectLow ?? 0) > 0 &&
                (rectHigh ?? 0) > 0 &&
                onCreateAlert && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="mobile-rect-menu-alert"
                    onClick={() => runGuarded(handleCreateRectangleAlert)}
                    className="w-full px-3 py-2 text-left hover:bg-accent active:bg-accent flex items-center gap-2.5 text-chart-1 font-medium cursor-pointer"
                  >
                    <Bell className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Create Rectangle Alert</span>
                  </button>
                )}

              {isTrendline && trendlineGeometry && onCreateAlert && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="mobile-trendline-menu-alert"
                  onClick={() => runGuarded(handleCreateTrendlineAlert)}
                  className="w-full px-3 py-2 text-left hover:bg-accent active:bg-accent flex items-center gap-2.5 text-chart-1 font-medium cursor-pointer"
                >
                  <Bell className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Create Trendline Alert</span>
                </button>
              )}

              {isTrendlineOrthoType(targetDrawingType) && (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={trendlineOrthoLock}
                  data-testid="mobile-trendline-menu-ortho"
                  onClick={() =>
                    runGuarded(() => {
                      trendlineOrthoSupportRef.current?.toggle([targetDrawing.id]);
                      void triggerHaptic('light');
                    })
                  }
                  className={`w-full px-3 py-2 text-left hover:bg-accent active:bg-accent flex items-center justify-between gap-2 cursor-pointer ${
                    trendlineOrthoLock ? 'text-chart-1 font-medium' : ''
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <svg
                      viewBox="0 0 18 18"
                      className={`w-3.5 h-3.5 shrink-0 ${
                        trendlineOrthoLock ? 'text-chart-1' : 'text-muted-foreground'
                      }`}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M4.5 3.5V13.5H14.5" />
                      <path d="M4.5 10.5H7.5V13.5" strokeWidth="1.25" strokeOpacity="0.7" />
                      <circle cx="4.5" cy="3.5" r="1.25" fill="currentColor" stroke="none" />
                      <circle cx="14.5" cy="13.5" r="1.25" fill="currentColor" stroke="none" />
                    </svg>
                    <span className="truncate">Straight H / V</span>
                  </span>
                  <span
                    className={`font-mono-tabular text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                      trendlineOrthoLock
                        ? 'bg-chart-1/20 text-chart-1'
                        : 'bg-secondary text-muted-foreground'
                    }`}
                  >
                    {trendlineOrthoLock ? 'ON' : 'OFF'}
                  </span>
                </button>
              )}

              {supportsTemplates && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    aria-haspopup="menu"
                    aria-expanded={mobileTemplatesOpen}
                    data-testid="mobile-pos-menu-templates"
                    onClick={() =>
                      runGuarded(() => {
                        setMobileTemplatesOpen((prev) => !prev);
                        setMobileTemplatesSaving(false);
                      })
                    }
                    className={`w-full px-3 py-2 text-left hover:bg-accent active:bg-accent flex items-center justify-between gap-2 cursor-pointer ${
                      mobileTemplatesOpen ? 'bg-accent text-chart-1' : ''
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <LayoutGrid
                        className={`w-3.5 h-3.5 shrink-0 ${
                          mobileTemplatesOpen ? 'text-chart-1' : 'text-muted-foreground'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate font-medium">Templates</span>
                    </span>
                    <span className="flex items-center gap-1 shrink-0">
                      {toolTemplates.length > 0 && (
                        <span className="font-mono-tabular text-[10px] px-1.5 py-0.5 rounded bg-secondary text-muted-foreground">
                          {toolTemplates.length}
                        </span>
                      )}
                      {isSideFlyout ? (
                        <ChevronRight
                          className={`w-3.5 h-3.5 transition-transform ${
                            mobileTemplatesOpen ? 'text-chart-1' : 'text-muted-foreground'
                          }`}
                          aria-hidden="true"
                        />
                      ) : (
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${
                            mobileTemplatesOpen ? 'rotate-180 text-chart-1' : 'text-muted-foreground'
                          }`}
                          aria-hidden="true"
                        />
                      )}
                    </span>
                  </button>

                  {mobileTemplatesOpen && !isSideFlyout && renderTemplatesDropdownBody(true)}
                </>
              )}

              <button
                type="button"
                role="menuitem"
                data-testid="mobile-pos-menu-settings"
                onClick={() => runGuarded(handleOpenSettings)}
                className="w-full px-3 py-2 text-left hover:bg-accent active:bg-accent flex items-center gap-2.5 cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                <span>Settings</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="mobile-pos-menu-clone"
                onClick={() =>
                  runGuarded(() => {
                    chart.drawings.clone(targetDrawing.id);
                    setPositionLongPressMenu(null);
                  })
                }
                className="w-full px-3 py-2 text-left hover:bg-accent active:bg-accent flex items-center gap-2.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                <span>Duplicate</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="mobile-pos-menu-lock"
                onClick={() =>
                  runGuarded(() => {
                    chart.drawings.lock(targetDrawing.id, !isLocked);
                    setPositionLongPressMenu(null);
                  })
                }
                className="w-full px-3 py-2 text-left hover:bg-accent active:bg-accent flex items-center gap-2.5 cursor-pointer"
              >
                {isLocked ? (
                  <Unlock className="w-3.5 h-3.5 text-chart-1 shrink-0" aria-hidden="true" />
                ) : (
                  <Lock className="w-3.5 h-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                )}
                <span>{isLocked ? 'Unlock' : 'Lock'}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="mobile-pos-menu-hide"
                onClick={() =>
                  runGuarded(() => {
                    chart.drawings.show(targetDrawing.id, false);
                    setPositionLongPressMenu(null);
                  })
                }
                className="w-full px-3 py-2 text-left hover:bg-accent active:bg-accent flex items-center gap-2.5 cursor-pointer"
              >
                <EyeOff className="w-3.5 h-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                <span>Hide</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="mobile-pos-menu-front"
                onClick={() =>
                  runGuarded(() => {
                    chart.drawings.bringToFront(targetDrawing.id);
                    setPositionLongPressMenu(null);
                  })
                }
                className="w-full px-3 py-2 text-left hover:bg-accent active:bg-accent flex items-center gap-2.5 cursor-pointer"
              >
                <ArrowUpToLine className="w-3.5 h-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                <span>Bring to Front</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="mobile-pos-menu-back"
                onClick={() =>
                  runGuarded(() => {
                    chart.drawings.sendToBack(targetDrawing.id);
                    setPositionLongPressMenu(null);
                  })
                }
                className="w-full px-3 py-2 text-left hover:bg-accent active:bg-accent flex items-center gap-2.5 cursor-pointer"
              >
                <ArrowDownToLine className="w-3.5 h-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                <span>Send to Back</span>
              </button>

              <div className="my-1 border-t border-border" />

              <button
                type="button"
                role="menuitem"
                data-testid="mobile-pos-menu-delete"
                title={isLocked ? 'Delete locked drawing (asks confirmation)' : 'Delete'}
                onClick={() =>
                  runGuarded(() => {
                    setPositionLongPressMenu(null);
                    const executeDelete = () => {
                      try {
                        if (isLocked) chart.drawings.lock(targetDrawing.id, false);
                        chart.drawings.remove(targetDrawing.id);
                        persistChartDrawings();
                        emitDrawingUiState();
                      } catch {
                        // Safe guard
                      }
                      void triggerHaptic('medium');
                    };
                    if (isLocked) {
                      setLockedDeleteConfirm({
                        ids: [targetDrawing.id],
                        count: 1,
                        onConfirm: executeDelete,
                      });
                      return;
                    }
                    executeDelete();
                  })
                }
                className="w-full px-3 py-2 text-left hover:bg-rose-500/15 active:bg-rose-500/20 flex items-center gap-2.5 text-rose-400 font-medium cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isLocked ? 'Delete (Locked)' : 'Delete'}</span>
              </button>
            </div>

            {supportsTemplates && mobileTemplatesOpen && isSideFlyout && (
              <div
                style={{ width: placement.subWidth }}
                className={`absolute top-0 z-50 bg-popover/98 backdrop-blur-md border border-border rounded-xl shadow-2xl overflow-hidden text-xs text-foreground ${
                  placement.mode === 'side-right' ? 'left-full ml-1.5' : 'right-full mr-1.5'
                }`}
              >
                {renderTemplatesDropdownBody(false)}
              </div>
            )}
          </div>
        );
      })()}

      {/* Mobile-only Floating Live Running Trading Session Progress Pill(s) & Popover */}
      {showSessionClock && (isActive || !isMultiPane) && (
        <TradingSessionsWidget
          mode="floating"
          showSessionBoxes={showSessionBoxes}
          onToggleSessionBoxes={() => onToggleSessionBoxes?.()}
          onHideClock={() => onHideSessionClock?.()}
          shiftLeft={isViewingPast}
          rightOffsetPx={isViewingPast ? priceAxisWidthPx + 42 : priceAxisWidthPx + 8}
        />
      )}

      {/* Active Backtest Markers Indicator Pill (1-tap clear on both mobile & desktop) */}
      {backtestOverlay &&
        backtestOverlay.visible &&
        backtestOverlay.symbol === symbol &&
        backtestOverlay.interval === interval &&
        backtestOverlay.trades.length > 0 && (
          <div
            data-testid="backtest-overlay-pill"
            className="absolute bottom-[56px] lg:bottom-[40px] left-2 z-20 inline-flex items-center gap-1.5 h-6 px-2 rounded-md bg-zinc-950/88 backdrop-blur-sm border border-primary/45 text-[10px] font-mono-tabular text-foreground shadow-lg"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
            <span className="truncate max-w-[140px] font-semibold">
              {backtestOverlay.strategyName}
            </span>
            <span className="text-muted-foreground">({backtestOverlay.trades.length})</span>
            {onDismissBacktestOverlay && (
              <button
                type="button"
                aria-label="Hide backtest markers"
                title="Hide backtest markers"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismissBacktestOverlay();
                }}
                className="ml-0.5 inline-flex items-center justify-center w-4 h-4 rounded hover:bg-white/10 text-muted-foreground hover:text-foreground cursor-pointer touch-manipulation"
              >
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            )}
          </div>
        )}

      {/* Floating Bottom-Right "Scroll to Present Candle" Button */}
      {isViewingPast && (paneId === 'pane-0' || isActive) && (
        <button
          type="button"
          data-testid={`scroll-present-${paneId}`}
          onClick={(e) => {
            e.stopPropagation();
            handleScrollToPresent();
          }}
          aria-label="Scroll to present candle"
          title="Scroll to present candle"
          style={{ right: priceAxisWidthPx + 8 }}
          className="absolute bottom-[28px] lg:bottom-[64px] z-20 inline-flex items-center justify-center w-[26px] h-[24px] rounded-[5px] bg-zinc-950/75 backdrop-blur-sm border border-white/15 text-foreground/80 hover:text-foreground hover:bg-zinc-900/90 hover:border-white/25 transition-colors cursor-pointer touch-manipulation"
        >
          <ChevronsRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      )}

      {/* Mobile-only Compact Auto-Scale (A) & Logarithmic Scale (L) Micro-Dock */}
      {chartSettings.scales.scaleModesVisibility !== 'hidden' && (
        <div
          style={{ width: priceAxisWidthPx }}
          className={`lg:hidden absolute bottom-[24px] right-0 z-20 flex items-center justify-center pointer-events-none transition-opacity ${
            chartSettings.scales.scaleModesVisibility === 'hover'
              ? 'opacity-25 hover:opacity-100 active:opacity-100'
              : 'opacity-55 hover:opacity-100 active:opacity-100'
          }`}
        >
          <div className="pointer-events-auto inline-flex items-center gap-[1px] p-[1px] rounded-[4px] bg-zinc-950/55 backdrop-blur-xs border border-white/[0.07]">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleToggleAutoScale();
              }}
              aria-pressed={autoScale}
              aria-label="Toggle auto-scale Y axis"
              className={`w-[19px] h-[16px] rounded-[3px] text-[9px] font-mono-tabular font-semibold leading-none transition-colors cursor-pointer touch-manipulation ${
                autoScale
                  ? 'bg-indigo-500/22 text-indigo-300'
                  : 'bg-transparent text-muted-foreground/65 hover:text-foreground'
              }`}
            >
              A
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleToggleLogScale();
              }}
              aria-pressed={logScale}
              aria-label="Toggle logarithmic price scale"
              className={`w-[19px] h-[16px] rounded-[3px] text-[9px] font-mono-tabular font-semibold leading-none transition-colors cursor-pointer touch-manipulation ${
                logScale
                  ? 'bg-emerald-500/22 text-emerald-300'
                  : 'bg-transparent text-muted-foreground/65 hover:text-foreground'
              }`}
            >
              L
            </button>
          </div>
        </div>
      )}

      {/* Mobile-only Frameless Corner Chart Settings Icon (centered in bottom-right axis cell) */}
      {onOpenChartSettings && (isActive || !isMultiPane) && (
        <button
          type="button"
          data-testid="price-axis-settings-btn-mobile"
          onClick={(e) => {
            e.stopPropagation();
            onOpenChartSettings();
          }}
          aria-label="Open Chart Settings"
          title="Chart Settings"
          style={{ width: priceAxisWidthPx }}
          className="lg:hidden absolute bottom-0 right-0 z-30 h-[22px] inline-flex items-center justify-center bg-transparent text-muted-foreground/55 hover:text-foreground active:text-foreground opacity-70 hover:opacity-100 transition-opacity cursor-pointer touch-manipulation"
        >
          <FuturisticSettingsIcon className="w-3.5 h-3.5" />
        </button>
      )}

      {/* Desktop Bottom Chart Footer Strip */}
      {(isActive || !isMultiPane) && (
        <div
          onClick={(e) => e.stopPropagation()}
          data-testid="desktop-chart-footer"
          style={{
            backgroundColor:
              chartSettings.canvas.bgType === 'gradient'
                ? chartSettings.canvas.bgColorBottom || '#000000'
                : chartSettings.canvas.bgColor || '#000000',
          }}
          className="hidden lg:flex items-center justify-between h-8 shrink-0 px-2.5 select-none z-25"
        >
          <div className="flex items-center gap-2 min-w-0">
            {onOpenGoToDate && (
              <button
                type="button"
                data-testid="goto-date-btn"
                onClick={() => onOpenGoToDate()}
                title="Go to specific date or custom range (Alt+G)"
                aria-label="Go to specific date"
                className="inline-flex items-center gap-1.5 px-2 h-6 rounded-md text-[11px] font-mono-tabular text-muted-foreground hover:text-foreground hover:bg-accent/60 transition-colors cursor-pointer"
              >
                <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Go to</span>
              </button>
            )}
            <span className="text-[11px] font-medium text-muted-foreground/60 tracking-wide">
              Sentinel Chart Terminal
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            {showSessionClock && (
              <TradingSessionsWidget
                mode="inline"
                showSessionBoxes={showSessionBoxes}
                onToggleSessionBoxes={() => onToggleSessionBoxes?.()}
                onHideClock={() => onHideSessionClock?.()}
              />
            )}

            <div ref={tzMenuRef} className="relative">
              <button
                type="button"
                data-testid="timezone-picker-btn"
                onClick={() => setTzPopoverOpen((v) => !v)}
                title="Change chart timezone"
                className="inline-flex items-center gap-1 px-1.5 h-6 rounded-md text-[11.5px] font-mono-tabular font-semibold text-foreground hover:text-primary hover:bg-accent/60 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Clock className="w-3 h-3 text-muted-foreground" aria-hidden="true" />
                <span ref={liveClockTextRef}>
                  {formatLiveClockInTimezone(
                    Date.now(),
                    chartSettings.symbol.timezone,
                    chartSettings.scales.timeHoursFormat
                  )}
                </span>
                <ChevronDown className="w-3 h-3 text-muted-foreground" aria-hidden="true" />
              </button>

              {tzPopoverOpen && (
                <div
                  role="listbox"
                  aria-label="Select chart timezone"
                  className="absolute bottom-8 right-0 z-50 w-60 max-h-64 overflow-y-auto bg-popover text-popover-foreground border border-border rounded-lg shadow-2xl py-1"
                >
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground border-b border-border">
                    Chart Timezone
                  </div>
                  {TIMEZONE_OPTIONS.map((tz) => {
                    const selected = tz.id === chartSettings.symbol.timezone;
                    return (
                      <button
                        key={tz.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => {
                          onChangeTimezone?.(tz.id);
                          setTzPopoverOpen(false);
                        }}
                        className={`w-full px-2.5 py-1.5 text-left text-[11px] flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          selected
                            ? 'bg-primary/15 text-primary font-semibold'
                            : 'text-foreground hover:bg-accent'
                        }`}
                      >
                        <span className="truncate">{tz.label}</span>
                        <span className="text-[10px] text-muted-foreground shrink-0">{tz.utcTag}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {chartSettings.scales.scaleModesVisibility !== 'hidden' && (
              <div className="inline-flex items-center gap-1 pl-1.5 text-[11px] font-mono-tabular">
                <button
                  type="button"
                  onClick={handleTogglePercentScale}
                  aria-pressed={percentScale}
                  aria-label="Toggle percentage price scale"
                  title="Percentage scale"
                  className={`px-1.5 h-6 rounded-md font-semibold transition-colors cursor-pointer ${
                    percentScale
                      ? 'text-primary bg-primary/15'
                      : 'text-muted-foreground hover:text-foreground hover:bg-accent/60'
                  }`}
                >
                  %
                </button>
                <button
                  type="button"
                  onClick={handleToggleLogScale}
                  aria-pressed={logScale}
                  aria-label="Toggle logarithmic price scale"
                  title="Logarithmic scale"
                  className={`px-1.5 h-6 rounded-md font-semibold transition-colors cursor-pointer ${
                    logScale
                      ? 'text-primary bg-primary/15'
                      : 'text-muted-foreground hover:text-foreground hover:bg-accent/60'
                  }`}
                >
                  log
                </button>
                <button
                  type="button"
                  onClick={handleToggleAutoScale}
                  aria-pressed={autoScale}
                  aria-label="Toggle auto-scale Y axis"
                  title={
                    autoScale
                      ? 'Auto-scale ON (click to turn OFF for free vertical pan)'
                      : 'Auto-scale OFF (click to fit Y-axis automatically)'
                  }
                  className={`px-1.5 h-6 rounded-md font-semibold transition-colors cursor-pointer ${
                    autoScale
                      ? 'text-primary bg-primary/15'
                      : 'text-muted-foreground hover:text-foreground hover:bg-accent/60'
                  }`}
                >
                  auto
                </button>
              </div>
            )}

            {onOpenChartSettings && (
              <button
                type="button"
                data-testid="price-axis-settings-btn"
                onClick={() => onOpenChartSettings()}
                aria-label="Open Chart Settings"
                title="Chart Settings (Symbol, Status line, Scales, Canvas, Trading, Alerts, Events)"
                className="w-6 h-6 inline-flex items-center justify-center rounded-md bg-transparent text-muted-foreground/65 hover:text-foreground hover:bg-accent/60 transition-colors cursor-pointer"
              >
                <FuturisticSettingsIcon className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Price Alert Line placement hit layer (only mounted while Price Alert tool is armed) */}
      {priceAlertToolActive && (
        <div
          role="presentation"
          data-testid={`price-alert-hit-layer-${paneId}`}
          onPointerDown={handlePriceAlertPointerDown}
          onPointerMove={handlePriceAlertPointerMove}
          onPointerLeave={() => setAlertHoverGuide(null)}
          className="touch-none absolute inset-0 z-[28] cursor-crosshair"
        />
      )}

      {priceAlertToolActive && !alertDraft && (
        <div className="pointer-events-none absolute top-9 left-1/2 -translate-x-1/2 z-[31] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-popover/95 border border-primary/40 text-[11px] font-medium tracking-wide text-primary shadow-lg backdrop-blur-md whitespace-nowrap">
          <BellPlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Click or tap chart to set Price Alert</span>
        </div>
      )}

      {priceAlertToolActive && alertHoverGuide && !alertDraft && (
        <div
          style={{ top: alertHoverGuide.y }}
          className="pointer-events-none absolute inset-x-0 z-[29] flex items-center"
        >
          <div className="w-full border-t border-dashed border-primary" />
          <span className="absolute right-16 -top-5 bg-primary text-primary-foreground font-mono-tabular text-[10px] font-bold px-1.5 py-0.5 rounded shadow whitespace-nowrap">
            + ALERT {alertHoverGuide.above ? '▲' : '▼'} {formatPrice(alertHoverGuide.price, priceScale)}
          </span>
        </div>
      )}

      {/* Inline Price / Rectangle / Trendline Alert Confirmation Popover */}
      {alertDraft && (() => {
        const isFromTrendline = Boolean(alertDraft.trendline);
        const isFromRectangle = !isFromTrendline && alertDraft.upperPriceStr !== undefined;
        const isFromDrawing = isFromTrendline || isFromRectangle;
        const isZoneCond =
          alertDraft.conditionType === 'rect_enter' ||
          alertDraft.conditionType === 'rect_exit' ||
          alertDraft.conditionType === 'rect_inside' ||
          alertDraft.conditionType === 'rect_outside';
        const pairTitle = isCryptocapUsdtD(symbol) ? symbol : `${symbol}.P`;
        const tfTitle = INTERVAL_LABELS[interval] ?? interval;
        const liveTrendlinePrice =
          isFromTrendline && alertDraft.trendline
            ? evaluateTrendlinePriceAt(
                {
                  ...alertDraft.trendline,
                  p1: Number(alertDraft.priceStr) > 0 ? Number(alertDraft.priceStr) : alertDraft.trendline.p1,
                  p2:
                    Number(alertDraft.upperPriceStr) > 0
                      ? Number(alertDraft.upperPriceStr)
                      : alertDraft.trendline.p2,
                },
                Date.now()
              )
            : null;
        return (
          <div
            role="dialog"
            aria-label={
              isFromTrendline
                ? 'Create Alert on Trendline'
                : isFromRectangle
                  ? 'Create Alert on Rectangle'
                  : 'Set Price Alert on Chart'
            }
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{ left: alertDraft.x, top: alertDraft.y }}
            className={`absolute z-[35] ${
              isFromDrawing ? 'w-[296px]' : 'w-[260px]'
            } max-w-[calc(100%-16px)] bg-popover text-popover-foreground border border-border rounded-lg p-3 shadow-2xl space-y-2.5`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-tight text-foreground truncate">
                <Bell className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {isFromDrawing
                    ? `Create alert on ${pairTitle}, ${tfTitle}`
                    : `Set Price Alert · ${symbol}`}
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setAlertDraft(null);
                  onClosePriceAlertTool?.();
                }}
                aria-label="Cancel price alert"
                className="text-muted-foreground hover:text-foreground hover:bg-accent rounded p-0.5 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            {isFromTrendline ? (
              <div className="space-y-1.5">
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                    <label htmlFor={`chart-alert-cond-${paneId}`}>Condition</label>
                    <span className="text-primary font-medium">
                      {alertDraft.sourceLabel ?? 'Trendline'}
                    </span>
                  </div>
                  <select
                    id={`chart-alert-cond-${paneId}`}
                    data-testid={`trendline-alert-condition-${paneId}`}
                    value={alertDraft.conditionType}
                    onChange={(e) =>
                      setAlertDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              conditionType: e.target.value as typeof prev.conditionType,
                            }
                          : prev
                      )
                    }
                    className="w-full bg-background border border-input rounded-md px-2 py-1.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                  >
                    <option value="trendline_cross">Crossing</option>
                    <option value="trendline_cross_up">Crossing Up</option>
                    <option value="trendline_cross_down">Crossing Down</option>
                    <option value="trendline_above">Greater Than</option>
                    <option value="trendline_below">Less Than</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <div className="space-y-0.5">
                    <label
                      htmlFor={`chart-alert-price-${paneId}`}
                      className="block text-[10px] text-muted-foreground"
                    >
                      Anchor 1 Price
                    </label>
                    <input
                      id={`chart-alert-price-${paneId}`}
                      type="number"
                      step="any"
                      value={alertDraft.priceStr}
                      onChange={(e) =>
                        setAlertDraft((prev) =>
                          prev ? { ...prev, priceStr: e.target.value } : prev
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void commitPriceAlert();
                        if (e.key === 'Escape') {
                          setAlertDraft(null);
                          onClosePriceAlertTool?.();
                        }
                      }}
                      className="w-full bg-background border border-input rounded-md px-2 py-1 text-xs font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                  </div>
                  <div className="space-y-0.5">
                    <label
                      htmlFor={`chart-alert-upper-${paneId}`}
                      className="block text-[10px] text-muted-foreground"
                    >
                      Anchor 2 Price
                    </label>
                    <input
                      id={`chart-alert-upper-${paneId}`}
                      type="number"
                      step="any"
                      value={alertDraft.upperPriceStr ?? ''}
                      onChange={(e) =>
                        setAlertDraft((prev) =>
                          prev ? { ...prev, upperPriceStr: e.target.value } : prev
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void commitPriceAlert();
                        if (e.key === 'Escape') {
                          setAlertDraft(null);
                          onClosePriceAlertTool?.();
                        }
                      }}
                      className="w-full bg-background border border-input rounded-md px-2 py-1 text-xs font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                  </div>
                </div>

                {liveTrendlinePrice !== null && (
                  <div className="flex items-center justify-between text-[10px] px-2 py-1 rounded-md bg-muted/40 border border-border">
                    <span className="text-muted-foreground">Line Level (Now)</span>
                    <span className="font-mono-tabular font-semibold text-primary">
                      {formatPrice(liveTrendlinePrice, priceScale)}
                    </span>
                  </div>
                )}
              </div>
            ) : isFromRectangle ? (
              <div className="space-y-1.5">
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                    <label htmlFor={`chart-alert-cond-${paneId}`}>Condition</label>
                    <span className="text-primary font-medium">
                      {alertDraft.sourceLabel ?? 'Rectangle'}
                    </span>
                  </div>
                  <select
                    id={`chart-alert-cond-${paneId}`}
                    data-testid={`rect-alert-condition-${paneId}`}
                    value={alertDraft.conditionType}
                    onChange={(e) =>
                      setAlertDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              conditionType: e.target.value as typeof prev.conditionType,
                            }
                          : prev
                      )
                    }
                    className="w-full bg-background border border-input rounded-md px-2 py-1.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                  >
                    <option value="rect_enter">Entering rectangle</option>
                    <option value="rect_exit">Exiting rectangle</option>
                    <option value="rect_inside">Inside rectangle</option>
                    <option value="rect_outside">Outside rectangle</option>
                    <option value="price_above">Greater Than (Top)</option>
                    <option value="price_below">Less Than (Bottom)</option>
                  </select>
                </div>

                {isZoneCond ? (
                  <div className="grid grid-cols-2 gap-1.5">
                    <div className="space-y-0.5">
                      <label
                        htmlFor={`chart-alert-price-${paneId}`}
                        className="block text-[10px] text-muted-foreground"
                      >
                        Bottom
                      </label>
                      <input
                        id={`chart-alert-price-${paneId}`}
                        type="number"
                        step="any"
                        value={alertDraft.priceStr}
                        onChange={(e) =>
                          setAlertDraft((prev) =>
                            prev ? { ...prev, priceStr: e.target.value } : prev
                          )
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void commitPriceAlert();
                          if (e.key === 'Escape') {
                            setAlertDraft(null);
                            onClosePriceAlertTool?.();
                          }
                        }}
                        className="w-full bg-background border border-input rounded-md px-2 py-1 text-xs font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                    </div>
                    <div className="space-y-0.5">
                      <label
                        htmlFor={`chart-alert-upper-${paneId}`}
                        className="block text-[10px] text-muted-foreground"
                      >
                        Top
                      </label>
                      <input
                        id={`chart-alert-upper-${paneId}`}
                        type="number"
                        step="any"
                        value={alertDraft.upperPriceStr ?? ''}
                        onChange={(e) =>
                          setAlertDraft((prev) =>
                            prev ? { ...prev, upperPriceStr: e.target.value } : prev
                          )
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void commitPriceAlert();
                          if (e.key === 'Escape') {
                            setAlertDraft(null);
                            onClosePriceAlertTool?.();
                          }
                        }}
                        className="w-full bg-background border border-input rounded-md px-2 py-1 text-xs font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    <label
                      htmlFor={`chart-alert-price-${paneId}`}
                      className="block text-[10px] text-muted-foreground"
                    >
                      {alertDraft.conditionType === 'price_above'
                        ? 'Target Price (Rectangle Top)'
                        : 'Target Price (Rectangle Bottom)'}
                    </label>
                    <input
                      id={`chart-alert-price-${paneId}`}
                      type="number"
                      step="any"
                      value={
                        alertDraft.conditionType === 'price_above'
                          ? (alertDraft.upperPriceStr ?? alertDraft.priceStr)
                          : alertDraft.priceStr
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        setAlertDraft((prev) => {
                          if (!prev) return prev;
                          return prev.conditionType === 'price_above'
                            ? { ...prev, upperPriceStr: val }
                            : { ...prev, priceStr: val };
                        });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void commitPriceAlert();
                        if (e.key === 'Escape') {
                          setAlertDraft(null);
                          onClosePriceAlertTool?.();
                        }
                      }}
                      className="w-full bg-background border border-input rounded-md px-2 py-1 text-xs font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                <div className="space-y-0.5">
                  <label
                    htmlFor={`chart-alert-price-${paneId}`}
                    className="block text-[10px] text-muted-foreground"
                  >
                    Target Price
                  </label>
                  <input
                    id={`chart-alert-price-${paneId}`}
                    type="number"
                    step="any"
                    autoFocus
                    value={alertDraft.priceStr}
                    onChange={(e) =>
                      setAlertDraft((prev) => (prev ? { ...prev, priceStr: e.target.value } : prev))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void commitPriceAlert();
                      if (e.key === 'Escape') {
                        setAlertDraft(null);
                        onClosePriceAlertTool?.();
                      }
                    }}
                    className="w-full bg-background border border-input rounded-md px-2 py-1 text-xs font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                  />
                </div>

                <div className="space-y-0.5">
                  <label
                    htmlFor={`chart-alert-cond-${paneId}`}
                    className="block text-[10px] text-muted-foreground"
                  >
                    Trigger
                  </label>
                  <select
                    id={`chart-alert-cond-${paneId}`}
                    value={alertDraft.conditionType}
                    onChange={(e) =>
                      setAlertDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              conditionType: e.target.value as typeof prev.conditionType,
                            }
                          : prev
                      )
                    }
                    className="w-full bg-background border border-input rounded-md px-1.5 py-1 text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                  >
                    <option value="price_above">Cross Above ▲</option>
                    <option value="price_below">Cross Below ▼</option>
                  </select>
                </div>
              </div>
            )}

            <div className="space-y-0.5">
              <label
                htmlFor={`chart-alert-note-${paneId}`}
                className="block text-[10px] text-muted-foreground"
              >
                Note (optional)
              </label>
              <input
                id={`chart-alert-note-${paneId}`}
                type="text"
                maxLength={180}
                value={alertDraft.note}
                placeholder="e.g. Sweep & reclaim zone"
                onChange={(e) =>
                  setAlertDraft((prev) => (prev ? { ...prev, note: e.target.value } : prev))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void commitPriceAlert();
                  if (e.key === 'Escape') {
                    setAlertDraft(null);
                    onClosePriceAlertTool?.();
                  }
                }}
                className="w-full bg-background border border-input rounded-md px-2 py-1 text-[11px] text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-1 focus:ring-ring"
              />
            </div>

            <div className="grid grid-cols-2 gap-1">
              {(
                [
                  { id: 'once', label: 'Once only' },
                  { id: 'every_time', label: 'Every time' },
                ] as const
              ).map((opt) => {
                const selected = alertDraft.frequency === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`chart-alert-freq-${opt.id}-${paneId}`}
                    aria-pressed={selected}
                    onClick={() =>
                      setAlertDraft((prev) => (prev ? { ...prev, frequency: opt.id } : prev))
                    }
                    className={`py-1 text-[10px] font-semibold rounded-md border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-primary/15 border-primary/50 text-primary'
                        : 'bg-background border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1">
              {(() => {
                const allSelected =
                  alertDraft.channels.includes('in_app') &&
                  alertDraft.channels.includes('telegram') &&
                  alertDraft.channels.includes('fcm');
                return (
                  <button
                    type="button"
                    aria-pressed={allSelected}
                    onClick={() =>
                      setAlertDraft((prev) =>
                        prev ? { ...prev, channels: ['in_app', 'telegram', 'fcm'] } : prev
                      )
                    }
                    className={`px-2 py-1 text-[10px] font-semibold rounded-md border transition-colors cursor-pointer ${
                      allSelected
                        ? 'bg-primary/15 border-primary/50 text-primary'
                        : 'bg-background border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    All
                  </button>
                );
              })()}
              {(
                [
                  { id: 'in_app', label: 'In-App' },
                  { id: 'fcm', label: 'Push' },
                  { id: 'telegram', label: 'Telegram' },
                ] as const
              ).map((ch) => {
                const selected = alertDraft.channels.includes(ch.id);
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() =>
                      setAlertDraft((prev) => {
                        if (!prev) return prev;
                        const next = prev.channels.includes(ch.id)
                          ? prev.channels.filter((c) => c !== ch.id)
                          : [...prev.channels, ch.id];
                        return { ...prev, channels: next.length > 0 ? next : ['in_app'] };
                      })
                    }
                    className={`flex-1 py-1 text-[10px] font-medium rounded-md border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-primary/15 border-primary/50 text-primary'
                        : 'bg-background border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {ch.label}
                  </button>
                );
              })}
            </div>

            {alertDraft.errorMsg && (
              <div
                role="alert"
                className="text-[10.5px] text-destructive bg-destructive/10 border border-destructive/30 rounded-md px-2 py-1"
              >
                {alertDraft.errorMsg}
              </div>
            )}

            <button
              type="button"
              disabled={alertDraft.saving}
              onClick={() => void commitPriceAlert()}
              className="w-full py-1.5 text-xs font-semibold bg-primary text-primary-foreground rounded-md hover:bg-primary/90 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {alertDraft.saving ? 'Syncing Alert...' : 'Create Alert'}
            </button>
          </div>
        );
      })()}

      {loading && klines.length === 0 && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-background/90 text-xs text-muted-foreground">
          Loading {symbol} Bybit perpetual candles...
        </div>
      )}

      {selectedExecutionCluster && !magicHidden && (
        <div
          ref={executionDetailCardRef}
          data-testid={`execution-detail-card-${paneId}`}
          role="dialog"
          aria-label={`${selectedExecutionCluster.side} order execution details`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="absolute left-2 right-2 sm:left-3 sm:right-auto sm:min-w-[330px] sm:max-w-[420px] bottom-8 z-30 flex items-stretch bg-popover/95 backdrop-blur-md border border-border rounded-xl shadow-[0_14px_38px_rgba(0,0,0,0.72)] overflow-hidden select-none"
        >
          {/* Thick Sentinel Buy/Sell left vertical accent bar */}
          <div
            aria-hidden="true"
            className={`w-1 shrink-0 ${
              selectedExecutionCluster.side === 'Buy' ? 'bg-chart-2' : 'bg-rose-500'
            }`}
          />
          <div className="flex-1 min-w-0 px-3.5 py-3">
            {/* Header row: circular badge + Buy/Sell label + Paper/Bybit tag + Close */}
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`w-6 h-6 rounded-full inline-flex items-center justify-center font-mono-tabular text-xs font-bold shrink-0 ${
                    selectedExecutionCluster.side === 'Buy'
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-rose-500 text-white'
                  }`}
                >
                  {selectedExecutionCluster.fills.length}
                </span>
                <span className="font-sans text-[15px] font-bold tracking-wide text-foreground">
                  {selectedExecutionCluster.side}
                </span>
                <span
                  className={`font-sans text-[9.5px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded border ${
                    selectedExecutionCluster.broker === 'bybit'
                      ? 'bg-chart-2/15 border-chart-2/40 text-chart-1'
                      : 'bg-chart-2/12 border-chart-2/35 text-chart-1'
                  }`}
                >
                  {selectedExecutionCluster.broker === 'bybit' ? 'BYBIT' : 'PAPER'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedExecutionCluster(null)}
                aria-label="Close execution details"
                className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            {/* Execution fill rows */}
            <div className="space-y-2 max-h-40 overflow-y-auto overscroll-contain touch-pan-y pr-0.5">
              {selectedExecutionCluster.fills.map((fill, idx) => {
                const hasPnl =
                  typeof fill.pnlUsd === 'number' && Number.isFinite(fill.pnlUsd);
                return (
                  <div
                    key={fill.id}
                    className={`${
                      idx > 0 ? 'pt-2 border-t border-border' : ''
                    } flex flex-col gap-0.5`}
                  >
                    <div className="flex items-baseline justify-between gap-4">
                      <div className="font-mono-tabular text-[13px] font-semibold text-foreground flex items-baseline gap-1.5 min-w-0">
                        {selectedExecutionCluster.fills.length > 1 && (
                          <span className="text-[10px] text-muted-foreground">#{idx + 1}</span>
                        )}
                        <span>{formatExecutionQty(fill.qty)}</span>
                        <span className="text-muted-foreground font-normal">@</span>
                        <span>{formatPrice(fill.price, priceScale)}</span>
                      </div>
                      <span className="font-mono-tabular text-[12px] text-muted-foreground whitespace-nowrap shrink-0">
                        {formatExecutionTimestamp(
                          fill.execTimeMs,
                          chartSettings.symbol.timezone
                        )}
                      </span>
                    </div>
                    {(fill.reason || hasPnl) && (
                      <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono-tabular">
                        <span className="font-sans text-[10px] tracking-wide uppercase text-muted-foreground">
                          {fill.reason === 'take_profit'
                            ? 'Take Profit'
                            : fill.reason === 'stop_loss'
                              ? 'Stop Loss'
                              : fill.reason === 'manual'
                                ? 'Manual Close'
                                : fill.action === 'exit'
                                  ? 'Exit'
                                  : 'Entry'}
                        </span>
                        {hasPnl && (
                          <span
                            className={`font-semibold ${
                              (fill.pnlUsd ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {(fill.pnlUsd ?? 0) >= 0 ? '+' : '-'}$
                            {Math.abs(fill.pnlUsd ?? 0).toFixed(2)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {lockedDeleteConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="locked-delete-confirm-title"
          data-testid="locked-drawing-delete-modal"
          className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4"
          onClick={() => setLockedDeleteConfirm(null)}
        >
          <div
            className="w-full max-w-[300px] rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <h3
                id="locked-delete-confirm-title"
                className="text-sm font-semibold text-foreground"
              >
                Delete locked {lockedDeleteConfirm.count > 1 ? `${lockedDeleteConfirm.count} drawings` : 'drawing'}?
              </h3>
              <p className="text-xs text-muted-foreground leading-relaxed">
                {lockedDeleteConfirm.count > 1
                  ? 'One or more selected drawings are locked. Are you sure you want to delete them?'
                  : 'This drawing is locked. Are you sure you want to delete it?'}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                data-testid="locked-drawing-delete-no"
                onClick={() => setLockedDeleteConfirm(null)}
                className="px-3 py-1.5 rounded-md border border-border bg-secondary/60 hover:bg-secondary text-xs font-medium text-foreground cursor-pointer"
              >
                No
              </button>
              <button
                type="button"
                data-testid="locked-drawing-delete-yes"
                onClick={() => {
                  const confirmFn = lockedDeleteConfirm.onConfirm;
                  setLockedDeleteConfirm(null);
                  confirmFn();
                }}
                className="px-3 py-1.5 rounded-md bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer"
              >
                Yes
              </button>
            </div>
          </div>
        </div>
      )}

      {vbConfig.enabled && volumeBubblesResult.noVolumeData && !magicHidden && (
        <div
          data-testid={`vb-no-volume-warning-${paneId}`}
          className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-4"
        >
          <div className="rounded-lg border border-red-400/70 bg-red-600/90 px-5 py-4 text-center text-white shadow-2xl max-w-sm space-y-1.5">
            <div className="text-sm font-bold tracking-wide">NO VOLUME DATA</div>
            <div className="text-xs leading-relaxed text-white/95">
              This symbol does not provide volume data. Volume Bubbles requires volume to function.
              Switch to a symbol on an exchange that provides volume data.
            </div>
          </div>
        </div>
      )}

      {hoveredVolumeBubble && !magicHidden && (() => {
        const b = hoveredVolumeBubble.bubble;
        const levelTag = b.level === 'big' ? 'BIG' : b.level === 'medium' ? 'MEDIUM' : 'SMALL';
        const sideTag = b.side === 'buy' ? 'BUY' : b.side === 'sell' ? 'SELL' : 'MIXED';
        const vWin = `${b.volWindows.short ? 'S' : '·'} ${b.volWindows.mid ? 'M' : '·'} ${b.volWindows.long ? 'L' : '·'}`;
        const dWin = `${b.deltaWindows.short ? 'S' : '·'} ${b.deltaWindows.mid ? 'M' : '·'} ${b.deltaWindows.long ? 'L' : '·'}`;
        return (
          <div
            data-testid={`vb-hover-tooltip-${paneId}`}
            style={{
              left: Math.max(8, hoveredVolumeBubble.x + 14),
              top: Math.max(8, hoveredVolumeBubble.y - 14),
            }}
            className="pointer-events-none absolute z-30 -translate-y-full rounded-lg border border-white/[0.14] bg-popover/95 backdrop-blur-md px-3 py-2 shadow-xl text-[10.5px] font-mono-tabular space-y-1 min-w-[210px] max-w-[260px]"
          >
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-1">
              <span className="font-bold uppercase tracking-wider" style={{ color: b.color }}>
                {levelTag} {sideTag}
              </span>
              <span className="text-[9.5px] text-muted-foreground">
                {formatExecutionTimestamp(b.timeMs, chartSettings.symbol.timezone)}
              </span>
            </div>
            <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[10.5px]">
              <span className="text-muted-foreground">Volume</span>
              <span className="text-right font-semibold text-foreground">{b.formattedVolume}</span>
              <span className="text-muted-foreground">Delta</span>
              <span className="text-right font-semibold text-foreground">
                {b.deltaAvailable ? b.formattedDelta : 'n/a'}
              </span>
              <span className="text-muted-foreground">Ratio</span>
              <span className="text-right text-foreground">{b.volRatio.toFixed(2)}x</span>
              <span className="text-muted-foreground">Method</span>
              <span className="text-right text-foreground">
                {getVolumeBubbleMethodLabel(vbConfig.detectMethod)}
                {!b.deltaAvailable ? ' → Vol Only' : ''}
              </span>
              <span className="text-muted-foreground">Vol Win</span>
              <span className="text-right text-foreground">[{vWin}]</span>
              <span className="text-muted-foreground">Delta Win</span>
              <span className="text-right text-foreground">[{dWin}]</span>
              <span className="text-muted-foreground">Classify</span>
              <span className="text-right text-foreground">
                {getVolumeBubbleClassifyLabel(vbConfig.classifyMode)}
              </span>
            </div>
            {!b.deltaAvailable && (
              <div className="pt-1 border-t border-white/[0.08] text-[9.5px] text-amber-300/90 leading-snug">
                Delta unavailable for this bar. Using candle direction and volume only.
              </div>
            )}
          </div>
        );
      })()}

      {error && (
        <div
          role="alert"
          style={{ left: leftHudOffsetPx }}
          className="absolute bottom-3 z-30 bg-popover border border-rose-500/50 text-rose-400 text-xs px-3 py-2 rounded"
        >
          {error}
        </div>
      )}
    </div>
  );
});
