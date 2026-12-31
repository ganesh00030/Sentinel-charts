export type BybitInterval =
  | '1'
  | '3'
  | '5'
  | '15'
  | '30'
  | '60'
  | '120'
  | '240'
  | '360'
  | '720'
  | 'D'
  | 'W'
  | 'M';

export const BYBIT_INTERVALS: readonly BybitInterval[] = [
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
] as const;

export const LEGACY_DEFAULT_WATCHLIST_SYMBOLS: readonly string[] = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
] as const;

export const DEFAULT_WATCHLIST_SYMBOLS: readonly string[] = [
  'OKBUSDT',
  'CLANKERUSDT',
  'XAUUSDT',
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'AAVEUSDT',
  'ARUSDT',
  'AVAXUSDT',
  'AUCTIONUSDT',
  'ATOMUSDT',
  'AXSUSDT',
  'ADAUSDT',
  'BANANAUSDT',
  'BCHUSDT',
  'BSVUSDT',
  'CAKEUSDT',
  'COMPUSDT',
  'CVXUSDT',
  'DASHUSDT',
  'DOTUSDT',
  'DOGEUSDT',
  'ETCUSDT',
  'EGLDUSDT',
  'ENSUSDT',
  'FILUSDT',
  'GMXUSDT',
  'GASUSDT',
  'GRAMUSDT',
  'GRASSUSDT',
  'HYPEUSDT',
  'ILVUSDT',
  'INJUSDT',
  'HBARUSDT',
  'ICPUSDT',
  'KSMUSDT',
  'LINKUSDT',
  'LPTUSDT',
  'LTCUSDT',
  'LITUSDT',
  'MOVRUSDT',
  'METISUSDT',
  'NMRUSDT',
  'NEARUSDT',
  'NEOUSDT',
  'ORDIUSDT',
  'OPUSDT',
  'PENDLEUSDT',
  'QNTUSDT',
  'RENDERUSDT',
  'RIVERUSDT',
  'RPLUSDT',
  'RAYDIUMUSDT',
  'SSVUSDT',
  'SUIUSDT',
  'SHIB1000USDT',
  'TAOUSDT',
  'TRUMPUSDT',
  'TRXUSDT',
  'TRBUSDT',
  '1000TURBOUSDT',
  'TIAUSDT',
  'UNIUSDT',
  'XRPUSDT',
  'XMRUSDT',
  'XVSUSDT',
  'ZECUSDT',
  'ZENUSDT',
  'VVVUSDT',
  'ASTERUSDT',
  'FLUIDUSDT',
  'API3USDT',
  '1000FLOKIUSDT',
  'WLDUSDT',
  'ZROUSDT',
] as const;

export function isLegacyDefaultWatchlistSymbols(
  symbols: readonly string[] | undefined | null
): boolean {
  if (!Array.isArray(symbols) || symbols.length !== LEGACY_DEFAULT_WATCHLIST_SYMBOLS.length) {
    return false;
  }
  const set = new Set(symbols);
  if (set.size !== LEGACY_DEFAULT_WATCHLIST_SYMBOLS.length) return false;
  return LEGACY_DEFAULT_WATCHLIST_SYMBOLS.every((sym) => set.has(sym));
}

export function upgradeDefaultWatchlistSymbolsIfNeeded(symbols: string[]): {
  symbols: string[];
  upgraded: boolean;
} {
  if (isLegacyDefaultWatchlistSymbols(symbols)) {
    return { symbols: [...DEFAULT_WATCHLIST_SYMBOLS], upgraded: true };
  }
  return { symbols, upgraded: false };
}

export interface BybitPerpInstrument {
  symbol: string;
  baseCoin: string;
  quoteCoin: string;
  settleCoin: string;
  contractType: 'LinearPerpetual' | 'IndexCrypto';
  status: 'Trading';
  priceScale: number;
  tickSize: number;
  minOrderQty: number;
  qtyStep: number;
  maxLeverage: number;
  fundingIntervalMinutes: number;
  launchTime: number;
  exchange?: 'BYBIT' | 'CRYPTOCAP';
  fullName?: string;
  instrumentType?: string;
  measure?: 'USD' | 'Percent';
}

export const CRYPTOCAP_USDTD_SYMBOL = 'CRYPTOCAP:USDT.D';

export const CRYPTOCAP_USDTD_INSTRUMENT: BybitPerpInstrument = {
  symbol: CRYPTOCAP_USDTD_SYMBOL,
  baseCoin: 'USDT.D',
  quoteCoin: '%',
  settleCoin: '%',
  contractType: 'IndexCrypto',
  status: 'Trading',
  priceScale: 3,
  tickSize: 0.001,
  minOrderQty: 0,
  qtyStep: 0,
  maxLeverage: 1,
  fundingIntervalMinutes: 0,
  launchTime: 0,
  exchange: 'CRYPTOCAP',
  fullName: 'Market Cap USDT Dominance, %',
  instrumentType: 'Index crypto',
  measure: 'Percent',
};

export function isCryptocapUsdtD(symbol: string | undefined | null): boolean {
  if (!symbol) return false;
  const norm = symbol.trim().toUpperCase();
  return norm === CRYPTOCAP_USDTD_SYMBOL || norm === 'USDT.D' || norm === 'CRYPTOCAP:USDTD';
}

export function formatDisplaySymbol(symbol: string): string {
  return isCryptocapUsdtD(symbol) ? 'USDT.D' : symbol;
}

export interface BybitKline {
  /** Unix timestamp in seconds (Lightweight Charts native format) */
  time: number;
  /** Unix timestamp in milliseconds (Bybit V5 native startTime) */
  startTimeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  turnover: number;
  confirm?: boolean;
}

export interface BybitTicker {
  symbol: string;
  lastPrice: number;
  markPrice: number;
  indexPrice: number;
  price24hPcnt: number;
  prevPrice24h?: number;
  /** Previous UTC Day candle close (or today's 00:00 UTC open if newly listed), used for Day Change & Change % */
  prevDayClose?: number;
  highPrice24h: number;
  lowPrice24h: number;
  volume24h: number;
  turnover24h: number;
  openInterest: number;
  openInterestValue: number;
  fundingRate: number;
  nextFundingTime: number;
  bid1Price: number;
  ask1Price: number;
  updatedAt: number;
}

export interface OrderbookLevel {
  price: number;
  size: number;
}

export interface BybitOrderbookSnapshot {
  symbol: string;
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
  updateId: number;
  timestamp: number;
}

export interface BybitLiquidationEvent {
  symbol: string;
  side: 'Buy' | 'Sell';
  size: number;
  price: number;
  updatedTime: number;
}

export interface BybitTradePrint {
  symbol: string;
  timeMs: number;
  price: number;
  qty: number;
  side: 'Buy' | 'Sell';
  tradeId?: string;
}

export type FootprintMode = 'split' | 'delta' | 'total' | 'cluster' | 'ladder';

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
  tokenVersion?: number;
}

export interface AuthResponse {
  token: string;
  user: UserProfile;
}

export interface WatchlistResponse {
  symbols: string[];
  updatedAt: string;
}

export interface ChartLayoutRecord {
  id: string;
  name: string;
  layoutType: '1x1' | '1x2' | '2x1' | '2x2';
  configJson: string;
  updatedAt: string;
  updatedAtMs?: number;
}

export interface DrawingRecord {
  id: string;
  symbol: string;
  timeframe: string;
  toolType: string;
  payloadJson: string;
  visible: boolean;
  locked: boolean;
  updatedAt: string;
}

export interface AnalysisNoteRecord {
  id: string;
  symbol: string;
  timeframe: string;
  title: string;
  content: string;
  snapshotDataUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AlertConditionType =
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
  | 'rsi_above'
  | 'rsi_below'
  | 'ema_cross_bull'
  | 'ema_cross_bear'
  | 'candle_close_above'
  | 'candle_close_below'
  | 'smc_bos_bull'
  | 'smc_bos_bear'
  | 'smc_choch_bull'
  | 'smc_choch_bear'
  | 'smc_ob_tap';

export interface TrendlineAlertGeometry {
  t1Ms: number;
  p1: number;
  t2Ms: number;
  p2: number;
  extendLeft?: boolean;
  extendRight?: boolean;
}

export function isTrendlineAlertCondition(conditionType: string): boolean {
  return (
    conditionType === 'trendline_cross' ||
    conditionType === 'trendline_cross_up' ||
    conditionType === 'trendline_cross_down' ||
    conditionType === 'trendline_above' ||
    conditionType === 'trendline_below'
  );
}

export function normalizeTrendlineGeometry(
  raw: unknown
): TrendlineAlertGeometry | null {
  if (!raw || typeof raw !== 'object') return null;
  const g = raw as Record<string, unknown>;
  const t1Ms = Number(g.t1Ms);
  const p1 = Number(g.p1);
  const t2Ms = Number(g.t2Ms);
  const p2 = Number(g.p2);
  if (
    !Number.isFinite(t1Ms) ||
    t1Ms <= 0 ||
    !Number.isFinite(p1) ||
    p1 <= 0 ||
    !Number.isFinite(t2Ms) ||
    t2Ms <= 0 ||
    !Number.isFinite(p2) ||
    p2 <= 0
  ) {
    return null;
  }
  const normalized: TrendlineAlertGeometry =
    t1Ms <= t2Ms
      ? {
          t1Ms,
          p1,
          t2Ms,
          p2,
          extendLeft: Boolean(g.extendLeft),
          extendRight: g.extendRight !== false,
        }
      : {
          t1Ms: t2Ms,
          p1: p2,
          t2Ms: t1Ms,
          p2: p1,
          extendLeft: Boolean(g.extendLeft),
          extendRight: g.extendRight !== false,
        };
  return normalized;
}

export function evaluateTrendlinePriceAt(
  geometry: TrendlineAlertGeometry | null | undefined,
  atMs: number
): number | null {
  if (!geometry || !Number.isFinite(atMs)) return null;
  const { t1Ms, p1, t2Ms, p2, extendLeft = false, extendRight = true } = geometry;
  if (
    !Number.isFinite(t1Ms) ||
    !Number.isFinite(p1) ||
    p1 <= 0 ||
    !Number.isFinite(t2Ms) ||
    !Number.isFinite(p2) ||
    p2 <= 0
  ) {
    return null;
  }
  const startT = t1Ms <= t2Ms ? t1Ms : t2Ms;
  const startP = t1Ms <= t2Ms ? p1 : p2;
  const endT = t1Ms <= t2Ms ? t2Ms : t1Ms;
  const endP = t1Ms <= t2Ms ? p2 : p1;

  if (!extendLeft && atMs < startT) return null;
  if (!extendRight && atMs > endT) return null;

  const dt = endT - startT;
  const price =
    Math.abs(dt) < 1
      ? endP
      : startP + ((endP - startP) * (atMs - startT)) / dt;

  if (!Number.isFinite(price) || price <= 0) return null;
  return price;
}

export type AlertChannel = 'in_app' | 'telegram' | 'fcm';

export const DEFAULT_ALERT_CHANNELS: readonly AlertChannel[] = ['in_app', 'telegram', 'fcm'];

export type AlertTriggerFrequency = 'once' | 'every_time';

export interface AlertRuleRecord {
  id: string;
  userId?: string;
  symbol: string;
  timeframe: string;
  conditionType: AlertConditionType;
  thresholdValue: number;
  thresholdUpper?: number | null;
  trendline?: TrendlineAlertGeometry | null;
  note?: string | null;
  channelsJson: string;
  frequency?: AlertTriggerFrequency;
  active: boolean;
  triggeredCount: number;
  lastTriggeredAt: string | null;
  createdAt: string;
}

export interface AlertLogRecord {
  id: string;
  alertId: string;
  symbol: string;
  triggerPrice: number;
  message: string;
  note?: string | null;
  deliveredChannels: string[];
  /** Explicit server flag indicating whether Push (fcm) delivery was requested by the rule. */
  pushRequested?: boolean;
  triggeredAt: string;
  disarmed?: boolean;
  ruleName?: string;
  ruleIds?: string[];
  eventIds?: string[];
  timeframe?: string;
  direction?: SmcDirection;
  symbols?: string[];
  closeTimeMs?: number;
}

export interface TelegramTopicRecord {
  threadId: number;
  topicName: string;
}

export interface NotificationSettings {
  telegramChatId: string;
  fcmToken: string;
  telegramAutoTopics?: boolean;
  telegramServerConfigured: boolean;
  fcmServerConfigured: boolean;
  webPushConfigured?: boolean;
  webPushSubscriptionCount?: number;
  telegramTopics?: Record<string, TelegramTopicRecord>;
}

export type SmcSentinelTimeframe =
  | '15m'
  | '30m'
  | '1H'
  | '2H'
  | '4H'
  | '6H'
  | '12H'
  | '1D'
  | '1W'
  | 'M';

export type SmcCombineMode = 'all' | 'any';
export type SmcTrendFilter = 'any' | 'strong_65' | 'htf_aligned';
export type SmcDirection = 'bullish' | 'bearish';

export interface SmcSentinelAlertRule {
  id: string;
  name: string;
  enabled: boolean;
  timeframes: SmcSentinelTimeframe[];
  events: string[];
  combine: SmcCombineMode;
  directions: SmcDirection[];
  trendFilter: SmcTrendFilter;
  /** Empty array = all pairs on the Separate Alerts Watchlist */
  symbols: string[];
  channels?: AlertChannel[];
  updatedAt: number;
}

export interface SmcEventConfigPayload {
  rules: SmcSentinelAlertRule[];
  watchlist: string[];
  updatedAt?: string;
}

export interface ReplayPosition {
  id: string;
  symbol: string;
  side: 'long' | 'short';
  entryPrice: number;
  sizeUsdt: number;
  qty: number;
  stopLoss: number | null;
  takeProfit: number | null;
  openedAtTime: number;
}

export interface ReplayClosedTrade {
  id: string;
  symbol: string;
  side: 'long' | 'short';
  entryPrice: number;
  exitPrice: number;
  sizeUsdt: number;
  pnlUsdt: number;
  pnlPct: number;
  reason: 'manual' | 'take_profit' | 'stop_loss';
  openedAtTime: number;
  closedAtTime: number;
}

export type ClientWsMessage =
  | { op: 'subscribe'; topics: string[] }
  | { op: 'unsubscribe'; topics: string[] }
  | { op: 'auth'; token: string }
  | { op: 'ping' };

export type ServerWsMessage =
  | { type: 'pong'; ts: number }
  | { type: 'status'; connected: boolean; subscribedTopics: number; ts: number }
  | { type: 'error'; message: string }
  | { type: 'ticker'; symbol: string; data: Partial<BybitTicker> }
  | { type: 'kline'; symbol: string; interval: BybitInterval; data: BybitKline }
  | {
      type: 'orderbook';
      symbol: string;
      mode: 'snapshot' | 'delta';
      bids: OrderbookLevel[];
      asks: OrderbookLevel[];
      updateId: number;
      ts: number;
    }
  | { type: 'liquidation'; symbol: string; data: BybitLiquidationEvent }
  | { type: 'trade'; symbol: string; data: BybitTradePrint[] }
  | { type: 'alert_triggered'; log: AlertLogRecord }
  | {
      type: 'paper_account_updated';
      state: PaperAccountState;
      updatedAt: number;
      sourceClientId?: string;
    }
  | {
      type: 'workspace_ui_updated';
      layoutType: MultiChartLayoutType;
      configJson: string;
      updatedAt: string;
      updatedAtMs?: number;
      sourceClientId?: string;
    }
  | {
      type: 'drawings_updated';
      drawingsBySymbolJson: string;
      updatedAt: number;
      updatedAtMs?: number;
      sourceClientId?: string;
    }
  | {
      type: 'auto_trade_state_updated';
      configJson: string;
      logsJson: string;
      updatedAt: number;
      sourceClientId?: string;
    };

export type ChartType =
  | 'candles'
  | 'volume_candles'
  | 'footprint'
  | 'hollow'
  | 'bars'
  | 'line'
  | 'area'
  | 'heikin_ashi';

export type DrawingToolType =
  | 'cursor'
  | 'trendline'
  | 'ray'
  | 'hline'
  | 'vline'
  | 'price_alert'
  | 'fib'
  | 'rect'
  | 'long_rr'
  | 'short_rr'
  | 'text'
  | 'measure';

export interface DrawingPoint {
  time: number;
  price: number;
}

export type DrawingLineStyle = 'solid' | 'dashed' | 'dotted';

export interface DrawingLineDefaults {
  color: string;
  lineStyle: DrawingLineStyle;
}

export interface PositionTemplateDefaults {
  accountSize: number;
  riskPct: number;
  profitColor: string;
  stopColor: string;
  activeTemplateId?: string | null;
  activeTemplateName?: string | null;
}

export interface PositionTemplate {
  id: string;
  name: string;
  accountSize: number;
  riskPct: number;
  profitColor: string;
  stopColor: string;
  updatedAt: string;
}

export const DEFAULT_POSITION_TEMPLATES: PositionTemplate[] = [
  {
    id: 'tpl-default-dark',
    name: 'Default Dark (1%)',
    accountSize: 5000,
    riskPct: 1,
    profitColor: '#2962FF',
    stopColor: '#787B86',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl-scalp-half',
    name: 'Scalp 0.5% Risk',
    accountSize: 5000,
    riskPct: 0.5,
    profitColor: '#0EA5E9',
    stopColor: '#64748B',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl-swing-2pct',
    name: 'Swing 2% Risk',
    accountSize: 10000,
    riskPct: 2,
    profitColor: '#10B981',
    stopColor: '#EF4444',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

export interface DrawingDefaultsConfig {
  trendline: DrawingLineDefaults;
  hline: DrawingLineDefaults;
  position?: PositionTemplateDefaults;
}

export const DEFAULT_DRAWING_DEFAULTS: DrawingDefaultsConfig = {
  trendline: {
    color: '#38bdf8',
    lineStyle: 'solid',
  },
  hline: {
    color: '#38bdf8',
    lineStyle: 'solid',
  },
  position: {
    accountSize: 5000,
    riskPct: 1,
    profitColor: '#2962FF',
    stopColor: '#787B86',
    activeTemplateId: 'tpl-default-dark',
    activeTemplateName: 'Default Dark (1%)',
  },
};

export interface ChartDrawing {
  id: string;
  symbol: string;
  timeframe: string;
  toolType: Exclude<DrawingToolType, 'cursor' | 'measure' | 'price_alert'>;
  points: DrawingPoint[];
  color: string;
  lineStyle?: DrawingLineStyle;
  label?: string;
  fibLevels?: number[];
  profitColor?: string;
  stopColor?: string;
  accountSize?: number;
  riskPct?: number;
  visible: boolean;
  locked: boolean;
  updatedAt: string;
}

export type SmcMode = 'historical' | 'present';
export type SmcThemeStyle = 'colored' | 'monochrome';
export type SmcStructureFilter = 'all' | 'bs' | 'ch';
export type SmcLabelSize = 'tiny' | 'small' | 'normal';

export interface SmcConfig {
  enabled: boolean;
  mode?: SmcMode;
  style?: SmcThemeStyle;
  colorCandles?: boolean;
  // Real Time Internal Structure
  showInternalStructure: boolean;
  internalBullFilter?: SmcStructureFilter;
  internalBearFilter?: SmcStructureFilter;
  internalFilterConfluence?: boolean;
  internalLabelSize?: SmcLabelSize;
  // Real Time Swing Structure
  showSwingStructure: boolean;
  swingBullFilter?: SmcStructureFilter;
  swingBearFilter?: SmcStructureFilter;
  swingBullColor?: string;
  swingBearColor?: string;
  swingLabelSize?: SmcLabelSize;
  showSwingLabels?: boolean;
  swingLength?: number;
  showStrongWeak?: boolean;
  showLiquiditySweeps?: boolean;
  // Order Blocks
  showOrderBlocks: boolean;
  showObInvalidation?: boolean;
  internalObCount?: number;
  showSwingOrderBlocks?: boolean;
  swingObCount?: number;
  obFilter?: 'atr' | 'cmr';
  obMitigation?: 'highlow' | 'close';
  obTapMode?: 'hold' | 'touch';
  internalBullObColor?: string;
  internalBearObColor?: string;
  swingBullObColor?: string;
  swingBearObColor?: string;
  // EQH / EQL
  showEqualHL: boolean;
  equalLength?: number;
  equalThreshold?: number;
  equalLabelSize?: SmcLabelSize;
  // Fair Value Gaps
  showFvg?: boolean;
  fvgAutoThreshold?: boolean;
  fvgExtend?: number;
  fvgBullColor?: string;
  fvgBearColor?: string;
  /** Inside fill color for both bullish & bearish FVG boxes (default blue #2962ff) */
  fvgFillColor?: string;
  /** Outline color for bullish FVG boxes (default green #10b981) */
  fvgBullOutlineColor?: string;
  /** Outline color for bearish FVG boxes (default red #f43f5e) */
  fvgBearOutlineColor?: string;
  /** Box opacity percentages (0..100, default 50 = 50% reduced default opacity) */
  obBoxOpacity?: number;
  fvgBoxOpacity?: number;
  oteBoxOpacity?: number;
  // Highs & Lows MTF
  showPeriodLevels: boolean;
  showDailyLevels?: boolean;
  dailyLevelStyle?: DrawingLineStyle;
  dailyLevelColor?: string;
  showWeeklyLevels?: boolean;
  weeklyLevelStyle?: DrawingLineStyle;
  weeklyLevelColor?: string;
  showMonthlyLevels?: boolean;
  monthlyLevelStyle?: DrawingLineStyle;
  monthlyLevelColor?: string;
  // Premium & Discount Zones
  showPremiumDiscountZones?: boolean;
  premiumZoneColor?: string;
  equilibriumZoneColor?: string;
  discountZoneColor?: string;
  // Additional Engine Overlays
  showCisd?: boolean;
  showOteZone?: boolean;
  showThreeDrive?: boolean;
  showHtfCandle?: boolean;
  htfOffsetBars?: number;
  htfWidthBars?: number;
  htfManualTf?: 'auto' | BybitInterval;
  showMtfTable: boolean;
  smcConfigVersion?: number;
  internalLength?: number;
  bullColor: string;
  bearColor: string;
  levelColor: string;
}

export const DEFAULT_SMC_CONFIG: SmcConfig = {
  enabled: false,
  mode: 'historical',
  style: 'colored',
  colorCandles: false,
  showInternalStructure: true,
  internalBullFilter: 'all',
  internalBearFilter: 'all',
  internalFilterConfluence: false,
  internalLabelSize: 'tiny',
  showSwingStructure: true,
  swingBullFilter: 'all',
  swingBearFilter: 'all',
  swingBullColor: '#878b94',
  swingBearColor: '#878b94',
  swingLabelSize: 'small',
  showSwingLabels: true,
  swingLength: 50,
  showStrongWeak: true,
  showLiquiditySweeps: true,
  showOrderBlocks: true,
  showObInvalidation: true,
  internalObCount: 5,
  showSwingOrderBlocks: false,
  swingObCount: 5,
  obFilter: 'atr',
  obMitigation: 'highlow',
  obTapMode: 'hold',
  internalBullObColor: '#3179f5',
  internalBearObColor: '#f77c80',
  swingBullObColor: '#1848cc',
  swingBearObColor: '#b22833',
  showEqualHL: true,
  equalLength: 3,
  equalThreshold: 0.1,
  equalLabelSize: 'tiny',
  showFvg: true,
  fvgAutoThreshold: false,
  fvgExtend: 10,
  fvgBullColor: '#10b981',
  fvgBearColor: '#f43f5e',
  fvgFillColor: '#2962ff',
  fvgBullOutlineColor: '#10b981',
  fvgBearOutlineColor: '#f43f5e',
  obBoxOpacity: 50,
  fvgBoxOpacity: 50,
  oteBoxOpacity: 50,
  showPeriodLevels: true,
  showDailyLevels: true,
  dailyLevelStyle: 'solid',
  dailyLevelColor: '#facc15',
  showWeeklyLevels: true,
  weeklyLevelStyle: 'solid',
  weeklyLevelColor: '#facc15',
  showMonthlyLevels: true,
  monthlyLevelStyle: 'solid',
  monthlyLevelColor: '#facc15',
  showPremiumDiscountZones: false,
  premiumZoneColor: '#F23645',
  equilibriumZoneColor: '#878b94',
  discountZoneColor: '#089981',
  showCisd: false,
  showOteZone: false,
  showThreeDrive: false,
  showHtfCandle: true,
  htfOffsetBars: 30,
  htfWidthBars: 6,
  htfManualTf: 'auto',
  showMtfTable: false,
  smcConfigVersion: 2,
  internalLength: 5,
  bullColor: '#089981',
  bearColor: '#F23645',
  levelColor: '#facc15',
};

export function normalizeSmcConfig(raw?: Partial<SmcConfig> | null): SmcConfig {
  if (!raw) return { ...DEFAULT_SMC_CONFIG };
  const merged: SmcConfig = {
    ...DEFAULT_SMC_CONFIG,
    ...raw,
  };
  if ((raw.smcConfigVersion ?? 1) < 2) {
    merged.showMtfTable = false;
  }
  merged.smcConfigVersion = 2;
  return merged;
}

export type RsiSource = 'close' | 'open' | 'high' | 'low' | 'hl2' | 'hlc3' | 'ohlc4';

export interface RsiConfig {
  /** RSI 1 length (default 14) */
  rsi1Length: number;
  /** RSI 2 length (default 88) */
  rsi2Length: number;
  /** Price source for both RSI lines */
  source: RsiSource;
  /** Single color for RSI 1 (default cyan) */
  rsi1Color: string;
  /** Color for RSI 2 when above crossLevel (default green) */
  rsi2AboveColor: string;
  /** Color for RSI 2 when below crossLevel (default red) */
  rsi2BelowColor: string;
  /** Shared fallback line width (1-8) */
  lineWidth: number;
  /** Independent line thickness for RSI 1 (default 2, range 1-8) */
  rsi1LineWidth?: number;
  /** Independent line thickness for RSI 2 (default 2, range 1-8) */
  rsi2LineWidth?: number;
  /** Upper solid/dotted reference line (default 60, green) */
  upperLevel: number;
  /** Lower solid/dotted reference line (default 40, red) */
  lowerLevel: number;
  /** Show upper & lower (60/40) horizontal level lines on the RSI pane (default true) */
  showLevelLines?: boolean;
  /** Level at which RSI 2 changes between green (above) and red (below) (default 50) */
  crossLevel: number;
  /** Show subtle guide line at crossLevel (50) */
  showCrossLine: boolean;
  /** Show Regular RSI Divergence lines plotted on RSI 1 */
  showDivergence: boolean;
  /** Pivot lookback window for RSI 1 divergence detection (smc.py style) */
  divLookback: number;
  /** Minimum RSI delta threshold between pivots for divergence detection */
  divSensitivity: number;
  /** Show up/down triangle arrows when RSI 1 crosses 60 from 40 or 40 from 60 */
  showCrossSignals: boolean;
  /** Show live RSI1/RSI2 value pill & right-axis value tags (default false = clean "RSI 2.0" label only) */
  showLabels?: boolean;
  /** Internal defaults schema version for migrating legacy saved divSensitivity=2 */
  configVersion?: number;
}

export const DEFAULT_RSI_CONFIG: RsiConfig = {
  rsi1Length: 14,
  rsi2Length: 88,
  source: 'close',
  rsi1Color: '#00e0ff',
  rsi2AboveColor: '#10b981',
  rsi2BelowColor: '#f43f5e',
  lineWidth: 2,
  rsi1LineWidth: 2,
  rsi2LineWidth: 2,
  upperLevel: 60,
  lowerLevel: 40,
  showLevelLines: true,
  crossLevel: 50,
  showCrossLine: true,
  showDivergence: true,
  divLookback: 5,
  divSensitivity: 0,
  showCrossSignals: true,
  showLabels: false,
  configVersion: 2,
};

function clampRsiLineWidth(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val)
    ? Math.max(1, Math.min(8, Number(val)))
    : fallback;
}

export function normalizeRsiConfig(raw?: Partial<RsiConfig> | null): RsiConfig {
  if (!raw) return { ...DEFAULT_RSI_CONFIG };
  const baseWidth = clampRsiLineWidth(raw.lineWidth, DEFAULT_RSI_CONFIG.lineWidth);
  const merged: RsiConfig = {
    ...DEFAULT_RSI_CONFIG,
    ...raw,
    lineWidth: baseWidth,
    rsi1LineWidth: clampRsiLineWidth(raw.rsi1LineWidth, baseWidth),
    rsi2LineWidth: clampRsiLineWidth(raw.rsi2LineWidth, baseWidth),
    showLevelLines: raw.showLevelLines !== false,
  };
  if ((raw.configVersion ?? 1) < 2) {
    merged.divLookback = DEFAULT_RSI_CONFIG.divLookback;
    merged.divSensitivity = DEFAULT_RSI_CONFIG.divSensitivity;
    merged.showDivergence = true;
    merged.showCrossSignals = true;
  }
  merged.configVersion = 2;
  return merged;
}

export interface IndicatorLineStyle {
  color: string;
  lineWidth: number;
}

export interface BollingerStyleConfig {
  upperColor: string;
  middleColor: string;
  lowerColor: string;
  lineWidth: number;
}

export interface MacdStyleConfig {
  macdColor: string;
  signalColor: string;
  histUpColor: string;
  histDownColor: string;
  macdLineWidth: number;
  signalLineWidth: number;
}

export interface IndicatorStylesConfig {
  ema20: IndicatorLineStyle;
  ema50: IndicatorLineStyle;
  ema200: IndicatorLineStyle;
  sma50: IndicatorLineStyle;
  vwap: IndicatorLineStyle;
  bb: BollingerStyleConfig;
  macd: MacdStyleConfig;
  atr: IndicatorLineStyle;
}

export const DEFAULT_INDICATOR_STYLES: IndicatorStylesConfig = {
  ema20: { color: '#38bdf8', lineWidth: 1.5 },
  ema50: { color: '#a855f7', lineWidth: 1.5 },
  ema200: { color: '#ef4444', lineWidth: 2 },
  sma50: { color: '#cbd5e1', lineWidth: 1.5 },
  vwap: { color: '#06b6d4', lineWidth: 1.5 },
  bb: { upperColor: '#60a5fa', middleColor: '#93c5fd', lowerColor: '#60a5fa', lineWidth: 1 },
  macd: {
    macdColor: '#38bdf8',
    signalColor: '#f97316',
    histUpColor: '#10b981',
    histDownColor: '#f43f5e',
    macdLineWidth: 1.5,
    signalLineWidth: 1.5,
  },
  atr: { color: '#e879f9', lineWidth: 1.5 },
};

export function sanitizeHexColor(val: unknown, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed.toLowerCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return fallback;
}

export function clampIndicatorLineWidth(val: unknown, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  const clamped = Math.max(0.5, Math.min(6, val));
  return Math.round(clamped * 4) / 4;
}

export function hexToRgba(hex: string, alpha: number): string {
  const safeAlpha = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1));
  const cleaned = hex.trim().replace('#', '');
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((c) => c + c)
          .join('')
      : cleaned;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return `rgba(0, 0, 0, ${safeAlpha})`;
  }
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
}

export function normalizeIndicatorStyles(
  raw?: Partial<IndicatorStylesConfig> | null
): IndicatorStylesConfig {
  const normalizeLine = (
    input: Partial<IndicatorLineStyle> | undefined,
    def: IndicatorLineStyle
  ): IndicatorLineStyle => ({
    color: sanitizeHexColor(input?.color, def.color),
    lineWidth: clampIndicatorLineWidth(input?.lineWidth, def.lineWidth),
  });

  const bbIn = raw?.bb;
  const macdIn = raw?.macd;

  return {
    ema20: normalizeLine(raw?.ema20, DEFAULT_INDICATOR_STYLES.ema20),
    ema50: normalizeLine(raw?.ema50, DEFAULT_INDICATOR_STYLES.ema50),
    ema200: normalizeLine(raw?.ema200, DEFAULT_INDICATOR_STYLES.ema200),
    sma50: normalizeLine(raw?.sma50, DEFAULT_INDICATOR_STYLES.sma50),
    vwap: normalizeLine(raw?.vwap, DEFAULT_INDICATOR_STYLES.vwap),
    bb: {
      upperColor: sanitizeHexColor(bbIn?.upperColor, DEFAULT_INDICATOR_STYLES.bb.upperColor),
      middleColor: sanitizeHexColor(bbIn?.middleColor, DEFAULT_INDICATOR_STYLES.bb.middleColor),
      lowerColor: sanitizeHexColor(bbIn?.lowerColor, DEFAULT_INDICATOR_STYLES.bb.lowerColor),
      lineWidth: clampIndicatorLineWidth(bbIn?.lineWidth, DEFAULT_INDICATOR_STYLES.bb.lineWidth),
    },
    macd: {
      macdColor: sanitizeHexColor(macdIn?.macdColor, DEFAULT_INDICATOR_STYLES.macd.macdColor),
      signalColor: sanitizeHexColor(macdIn?.signalColor, DEFAULT_INDICATOR_STYLES.macd.signalColor),
      histUpColor: sanitizeHexColor(macdIn?.histUpColor, DEFAULT_INDICATOR_STYLES.macd.histUpColor),
      histDownColor: sanitizeHexColor(macdIn?.histDownColor, DEFAULT_INDICATOR_STYLES.macd.histDownColor),
      macdLineWidth: clampIndicatorLineWidth(
        macdIn?.macdLineWidth,
        DEFAULT_INDICATOR_STYLES.macd.macdLineWidth
      ),
      signalLineWidth: clampIndicatorLineWidth(
        macdIn?.signalLineWidth,
        DEFAULT_INDICATOR_STYLES.macd.signalLineWidth
      ),
    },
    atr: normalizeLine(raw?.atr, DEFAULT_INDICATOR_STYLES.atr),
  };
}

export type VolumeBubbleDetectMethod =
  | 'volume_only'
  | 'delta_only'
  | 'volume_and_delta'
  | 'volume_or_delta';

export type VolumeBubbleClassifyMode = 'candle' | 'delta' | 'both';

export type VolumeBubbleConsensusMode = 'any' | 'majority' | 'all';

export type VolumeBubbleColorPreset =
  | 'classic'
  | 'aqua'
  | 'cosmic'
  | 'cyber'
  | 'neon'
  | 'custom';

export type VolumeBubbleLabelContent =
  | 'volume'
  | 'delta'
  | 'ratio'
  | 'vol_delta'
  | 'vol_ratio';

export interface VolumeBubbleColorSet {
  buyColor: string;
  buyTransparency: number;
  sellColor: string;
  sellTransparency: number;
  mixColor: string;
  mixTransparency: number;
}

export const VOLUME_BUBBLE_COLOR_PRESETS: Record<
  Exclude<VolumeBubbleColorPreset, 'custom'>,
  VolumeBubbleColorSet
> = {
  classic: {
    buyColor: '#00ff00',
    buyTransparency: 40,
    sellColor: '#ff0000',
    sellTransparency: 20,
    mixColor: '#ffd600',
    mixTransparency: 30,
  },
  aqua: {
    buyColor: '#00bfff',
    buyTransparency: 40,
    sellColor: '#ff8c00',
    sellTransparency: 20,
    mixColor: '#9932cc',
    mixTransparency: 30,
  },
  cosmic: {
    buyColor: '#49ffce',
    buyTransparency: 40,
    sellColor: '#9932cc',
    sellTransparency: 20,
    mixColor: '#ffd600',
    mixTransparency: 30,
  },
  cyber: {
    buyColor: '#00cccc',
    buyTransparency: 20,
    sellColor: '#ff6600',
    sellTransparency: 40,
    mixColor: '#ffd600',
    mixTransparency: 30,
  },
  neon: {
    buyColor: '#ffff00',
    buyTransparency: 40,
    sellColor: '#ff00ff',
    sellTransparency: 20,
    mixColor: '#9932cc',
    mixTransparency: 30,
  },
};

export interface VolumeBubblesConfig {
  enabled: boolean;
  detectMethod: VolumeBubbleDetectMethod;
  classifyMode: VolumeBubbleClassifyMode;
  useCustomTF: boolean;
  customTF: BybitInterval;
  smallPct: number;
  mediumPct: number;
  bigPct: number;
  consensusMode: VolumeBubbleConsensusMode;
  shortLen: number;
  midLen: number;
  longLen: number;
  showSmall: boolean;
  showMedium: boolean;
  showBig: boolean;
  colorPreset: VolumeBubbleColorPreset;
  buyColor: string;
  buyTransparency: number;
  sellColor: string;
  sellTransparency: number;
  mixColor: string;
  mixTransparency: number;
  showLabels: boolean;
  labelContent: VolumeBubbleLabelContent;
}

export const DEFAULT_VOLUME_BUBBLES_CONFIG: VolumeBubblesConfig = {
  enabled: false,
  detectMethod: 'volume_or_delta',
  classifyMode: 'both',
  useCustomTF: false,
  customTF: '1',
  smallPct: 75,
  mediumPct: 90,
  bigPct: 97,
  consensusMode: 'majority',
  shortLen: 20,
  midLen: 50,
  longLen: 100,
  showSmall: true,
  showMedium: true,
  showBig: true,
  colorPreset: 'custom',
  buyColor: '#00ffaa',
  buyTransparency: 40,
  sellColor: '#ff0000',
  sellTransparency: 20,
  mixColor: '#ffd600',
  mixTransparency: 30,
  showLabels: true,
  labelContent: 'volume',
};

const VALID_VB_INTERVALS = new Set<BybitInterval>([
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

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function clampPct(val: unknown, fallback: number, min = 0, max = 100): number {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function resolveVolumeBubbleColors(cfg: VolumeBubblesConfig): VolumeBubbleColorSet {
  if (cfg.colorPreset !== 'custom') {
    return VOLUME_BUBBLE_COLOR_PRESETS[cfg.colorPreset];
  }
  return {
    buyColor: cfg.buyColor,
    buyTransparency: cfg.buyTransparency,
    sellColor: cfg.sellColor,
    sellTransparency: cfg.sellTransparency,
    mixColor: cfg.mixColor,
    mixTransparency: cfg.mixTransparency,
  };
}

export function normalizeVolumeBubblesConfig(
  raw?: Partial<VolumeBubblesConfig> | null
): VolumeBubblesConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_VOLUME_BUBBLES_CONFIG };
  }
  const detectMethod: VolumeBubbleDetectMethod =
    raw.detectMethod === 'volume_only' ||
    raw.detectMethod === 'delta_only' ||
    raw.detectMethod === 'volume_and_delta' ||
    raw.detectMethod === 'volume_or_delta'
      ? raw.detectMethod
      : DEFAULT_VOLUME_BUBBLES_CONFIG.detectMethod;
  const classifyMode: VolumeBubbleClassifyMode =
    raw.classifyMode === 'candle' || raw.classifyMode === 'delta' || raw.classifyMode === 'both'
      ? raw.classifyMode
      : DEFAULT_VOLUME_BUBBLES_CONFIG.classifyMode;
  const consensusMode: VolumeBubbleConsensusMode =
    raw.consensusMode === 'any' ||
    raw.consensusMode === 'majority' ||
    raw.consensusMode === 'all'
      ? raw.consensusMode
      : DEFAULT_VOLUME_BUBBLES_CONFIG.consensusMode;
  const colorPreset: VolumeBubbleColorPreset =
    raw.colorPreset === 'classic' ||
    raw.colorPreset === 'aqua' ||
    raw.colorPreset === 'cosmic' ||
    raw.colorPreset === 'cyber' ||
    raw.colorPreset === 'neon' ||
    raw.colorPreset === 'custom'
      ? raw.colorPreset
      : DEFAULT_VOLUME_BUBBLES_CONFIG.colorPreset;
  const labelContent: VolumeBubbleLabelContent =
    raw.labelContent === 'volume' ||
    raw.labelContent === 'delta' ||
    raw.labelContent === 'ratio' ||
    raw.labelContent === 'vol_delta' ||
    raw.labelContent === 'vol_ratio'
      ? raw.labelContent
      : DEFAULT_VOLUME_BUBBLES_CONFIG.labelContent;
  const customTF: BybitInterval =
    typeof raw.customTF === 'string' && VALID_VB_INTERVALS.has(raw.customTF as BybitInterval)
      ? (raw.customTF as BybitInterval)
      : DEFAULT_VOLUME_BUBBLES_CONFIG.customTF;

  return {
    enabled: Boolean(raw.enabled),
    detectMethod,
    classifyMode,
    useCustomTF: Boolean(raw.useCustomTF),
    customTF,
    smallPct: clampPct(raw.smallPct, DEFAULT_VOLUME_BUBBLES_CONFIG.smallPct, 1, 100),
    mediumPct: clampPct(raw.mediumPct, DEFAULT_VOLUME_BUBBLES_CONFIG.mediumPct, 1, 100),
    bigPct: clampPct(raw.bigPct, DEFAULT_VOLUME_BUBBLES_CONFIG.bigPct, 1, 100),
    consensusMode,
    shortLen: clampInt(raw.shortLen, DEFAULT_VOLUME_BUBBLES_CONFIG.shortLen, 2, 500),
    midLen: clampInt(raw.midLen, DEFAULT_VOLUME_BUBBLES_CONFIG.midLen, 2, 500),
    longLen: clampInt(raw.longLen, DEFAULT_VOLUME_BUBBLES_CONFIG.longLen, 2, 1000),
    showSmall:
      typeof raw.showSmall === 'boolean'
        ? raw.showSmall
        : DEFAULT_VOLUME_BUBBLES_CONFIG.showSmall,
    showMedium:
      typeof raw.showMedium === 'boolean'
        ? raw.showMedium
        : DEFAULT_VOLUME_BUBBLES_CONFIG.showMedium,
    showBig:
      typeof raw.showBig === 'boolean' ? raw.showBig : DEFAULT_VOLUME_BUBBLES_CONFIG.showBig,
    colorPreset,
    buyColor: sanitizeHexColor(raw.buyColor, DEFAULT_VOLUME_BUBBLES_CONFIG.buyColor),
    buyTransparency: clampInt(
      raw.buyTransparency,
      DEFAULT_VOLUME_BUBBLES_CONFIG.buyTransparency,
      0,
      95
    ),
    sellColor: sanitizeHexColor(raw.sellColor, DEFAULT_VOLUME_BUBBLES_CONFIG.sellColor),
    sellTransparency: clampInt(
      raw.sellTransparency,
      DEFAULT_VOLUME_BUBBLES_CONFIG.sellTransparency,
      0,
      95
    ),
    mixColor: sanitizeHexColor(raw.mixColor, DEFAULT_VOLUME_BUBBLES_CONFIG.mixColor),
    mixTransparency: clampInt(
      raw.mixTransparency,
      DEFAULT_VOLUME_BUBBLES_CONFIG.mixTransparency,
      0,
      95
    ),
    showLabels:
      typeof raw.showLabels === 'boolean'
        ? raw.showLabels
        : DEFAULT_VOLUME_BUBBLES_CONFIG.showLabels,
    labelContent,
  };
}

export interface PeriodLevelsConfig {
  enabled: boolean;
  showDaily: boolean;
  dailyColor: string;
  dailyStyle: DrawingLineStyle;
  showWeekly: boolean;
  weeklyColor: string;
  weeklyStyle: DrawingLineStyle;
  showMonthly: boolean;
  monthlyColor: string;
  monthlyStyle: DrawingLineStyle;
}

export const DEFAULT_PERIOD_LEVELS_CONFIG: PeriodLevelsConfig = {
  enabled: false,
  showDaily: true,
  dailyColor: '#facc15',
  dailyStyle: 'solid',
  showWeekly: true,
  weeklyColor: '#38bdf8',
  weeklyStyle: 'solid',
  showMonthly: true,
  monthlyColor: '#c084fc',
  monthlyStyle: 'solid',
};

function sanitizePeriodLineStyle(raw: unknown, fallback: DrawingLineStyle): DrawingLineStyle {
  return raw === 'dashed' || raw === 'dotted' || raw === 'solid' ? raw : fallback;
}

/**
 * Normalizes standalone PD/PW/PM Period Levels config and migrates legacy SMC fields
 * when `raw` has not yet been persisted separately.
 */
export function normalizePeriodLevelsConfig(
  raw?: Partial<PeriodLevelsConfig> | null,
  legacySmc?: Partial<SmcConfig> | null
): PeriodLevelsConfig {
  if (raw && typeof raw === 'object') {
    return {
      enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_PERIOD_LEVELS_CONFIG.enabled,
      showDaily: typeof raw.showDaily === 'boolean' ? raw.showDaily : DEFAULT_PERIOD_LEVELS_CONFIG.showDaily,
      dailyColor: sanitizeHexColor(raw.dailyColor, DEFAULT_PERIOD_LEVELS_CONFIG.dailyColor),
      dailyStyle: sanitizePeriodLineStyle(raw.dailyStyle, DEFAULT_PERIOD_LEVELS_CONFIG.dailyStyle),
      showWeekly: typeof raw.showWeekly === 'boolean' ? raw.showWeekly : DEFAULT_PERIOD_LEVELS_CONFIG.showWeekly,
      weeklyColor: sanitizeHexColor(raw.weeklyColor, DEFAULT_PERIOD_LEVELS_CONFIG.weeklyColor),
      weeklyStyle: sanitizePeriodLineStyle(raw.weeklyStyle, DEFAULT_PERIOD_LEVELS_CONFIG.weeklyStyle),
      showMonthly: typeof raw.showMonthly === 'boolean' ? raw.showMonthly : DEFAULT_PERIOD_LEVELS_CONFIG.showMonthly,
      monthlyColor: sanitizeHexColor(raw.monthlyColor, DEFAULT_PERIOD_LEVELS_CONFIG.monthlyColor),
      monthlyStyle: sanitizePeriodLineStyle(raw.monthlyStyle, DEFAULT_PERIOD_LEVELS_CONFIG.monthlyStyle),
    };
  }
  if (legacySmc && typeof legacySmc === 'object') {
    const legacyFallbackColor = sanitizeHexColor(
      legacySmc.levelColor,
      DEFAULT_PERIOD_LEVELS_CONFIG.dailyColor
    );
    return {
      enabled: Boolean(legacySmc.enabled && legacySmc.showPeriodLevels),
      showDaily: legacySmc.showDailyLevels !== false,
      dailyColor: sanitizeHexColor(legacySmc.dailyLevelColor, legacyFallbackColor),
      dailyStyle: sanitizePeriodLineStyle(legacySmc.dailyLevelStyle, DEFAULT_PERIOD_LEVELS_CONFIG.dailyStyle),
      showWeekly: legacySmc.showWeeklyLevels !== false,
      weeklyColor: sanitizeHexColor(legacySmc.weeklyLevelColor, legacyFallbackColor),
      weeklyStyle: sanitizePeriodLineStyle(legacySmc.weeklyLevelStyle, DEFAULT_PERIOD_LEVELS_CONFIG.weeklyStyle),
      showMonthly: legacySmc.showMonthlyLevels !== false,
      monthlyColor: sanitizeHexColor(legacySmc.monthlyLevelColor, legacyFallbackColor),
      monthlyStyle: sanitizePeriodLineStyle(legacySmc.monthlyLevelStyle, DEFAULT_PERIOD_LEVELS_CONFIG.monthlyStyle),
    };
  }
  return { ...DEFAULT_PERIOD_LEVELS_CONFIG };
}

export interface IndicatorSettings {
  ema20: boolean;
  ema50: boolean;
  ema200: boolean;
  sma50: boolean;
  vwap: boolean;
  bb: boolean;
  volume: boolean;
  volumeProfile: boolean;
  tickLevel?: boolean;
  rsi: boolean;
  rsiConfig?: RsiConfig;
  macd: boolean;
  atr: boolean;
  styles?: IndicatorStylesConfig;
  smc: SmcConfig;
  periodLevels?: PeriodLevelsConfig;
  volumeBubbles?: VolumeBubblesConfig;
}

export interface CandleStyleConfig {
  upColor: string;
  downColor: string;
}

export interface CustomIndicatorScript {
  id: string;
  name: string;
  sourceCode: string;
  enabled: boolean;
  updatedAt: string;
}

export type MultiChartLayoutType = '1x1' | '1x2' | '2x1' | '2x2';

export interface ChartPaneConfig {
  id: string;
  symbol: string;
  interval: BybitInterval;
  chartType: ChartType;
}

export interface LayoutSyncConfig {
  crosshair: boolean;
  symbol: boolean;
  timeframe: boolean;
}

export type BybitAccountEnvironment = 'mainnet' | 'demo' | 'testnet';

export type BybitAccountSlot = 'bybit_1' | 'bybit_2';

export const BYBIT_ACCOUNT_SLOTS: readonly BybitAccountSlot[] = ['bybit_1', 'bybit_2'] as const;

export const DEFAULT_BYBIT_ACCOUNT_NAMES: Record<BybitAccountSlot, string> = {
  bybit_1: 'Bybit 1k',
  bybit_2: 'Bybit 10k',
};

export function normalizeBybitAccountSlot(raw: unknown): BybitAccountSlot {
  return raw === 'bybit_2' ? 'bybit_2' : 'bybit_1';
}

export function sanitizeBybitAccountName(raw: unknown, slot: BybitAccountSlot): string {
  if (typeof raw !== 'string') return DEFAULT_BYBIT_ACCOUNT_NAMES[slot];
  const cleaned = raw.replace(/\s+/g, ' ').trim().slice(0, 32);
  return cleaned.length > 0 ? cleaned : DEFAULT_BYBIT_ACCOUNT_NAMES[slot];
}

export interface BybitTradeStatus {
  connected: boolean;
  source: 'user' | 'server_env' | 'none';
  testnet: boolean;
  environment?: BybitAccountEnvironment;
  apiKeyMask: string | null;
  updatedAt: string | null;
  accountSlot?: BybitAccountSlot;
  accountName?: string;
  warnings?: string[];
}

export interface BybitWalletSummary {
  totalEquity: number;
  totalAvailableBalance: number;
  totalWalletBalance: number;
  totalPerpUPL: number;
  accountIMRate: number;
  accountMMRate: number;
}

export interface BybitPosition {
  symbol: string;
  side: 'Buy' | 'Sell' | 'None';
  positionIdx?: number;
  size: number;
  avgPrice: number;
  markPrice: number;
  liqPrice: number | null;
  leverage: number;
  unrealisedPnl: number;
  positionValue: number;
  takeProfit: number | null;
  stopLoss: number | null;
  createdTime?: number;
  updatedTime?: number;
}

export interface BybitOpenOrder {
  orderId: string;
  orderLinkId?: string;
  symbol: string;
  side: 'Buy' | 'Sell';
  orderType: 'Market' | 'Limit' | 'Stop';
  stopOrderType?: string;
  qty: number;
  price: number;
  leavesQty: number;
  reduceOnly: boolean;
  closeOnTrigger?: boolean;
  takeProfit?: number | null;
  stopLoss?: number | null;
  orderStatus: string;
  createdTime: number;
}

export interface BybitExecutionFill {
  execId: string;
  orderId: string;
  symbol: string;
  side: 'Buy' | 'Sell';
  execQty: number;
  execPrice: number;
  execTime: number;
  closedSize: number;
  execPnl: number;
  orderType?: 'Market' | 'Limit';
  execType?: string;
  stopOrderType?: string;
  createType?: string;
}

export type OrderFillAccountSlot = 'paper' | BybitAccountSlot;

export interface OrderFillNotificationInput {
  accountSlot: OrderFillAccountSlot;
  accountName: string;
  orderId: string;
  symbol: string;
  side: 'Buy' | 'Sell';
  orderType: 'Limit' | 'Stop';
  fillPrice: number;
  qty: number;
  execTimeMs?: number;
}

export interface BybitClosedPnlRecord {
  id: string;
  orderId: string;
  symbol: string;
  /** Position direction that was closed ('Buy' = LONG, 'Sell' = SHORT) */
  side: 'Buy' | 'Sell';
  qty: number;
  avgEntryPrice: number;
  avgExitPrice: number;
  closedPnl: number;
  leverage: number;
  orderType: string;
  execType: string;
  createdTime: number;
  updatedTime: number;
}

export interface BybitTradeDashboard {
  testnet: boolean;
  environment?: BybitAccountEnvironment;
  accountSlot?: BybitAccountSlot;
  wallet: BybitWalletSummary;
  positions: BybitPosition[];
  openOrders: BybitOpenOrder[];
  executions?: BybitExecutionFill[];
  closedPnl?: BybitClosedPnlRecord[];
  historySkipped?: boolean;
  updatedAt: string;
}

export interface PlaceBybitOrderRequest {
  symbol: string;
  side: 'Buy' | 'Sell';
  orderType: 'Market' | 'Limit' | 'Stop';
  qty: number;
  price?: number;
  triggerPrice?: number;
  triggerDirection?: 1 | 2;
  triggerBy?: 'LastPrice' | 'MarkPrice' | 'IndexPrice';
  takeProfit?: number;
  stopLoss?: number;
  reduceOnly?: boolean;
  postOnly?: boolean;
  timeInForce?: 'GTC' | 'IOC' | 'FOK' | 'PostOnly';
  positionIdx?: number;
  accountSlot?: BybitAccountSlot;
  orderLinkId?: string;
}

export interface AiChartBotRequest {
  prompt: string;
  symbol: string;
  interval: BybitInterval;
  ticker?: Partial<BybitTicker>;
  indicators: IndicatorSettings;
  recentCandles: Array<{
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>;
  smcSummary?: {
    bias: string;
    orderBlocksCount: number;
    lastBreak?: string;
  };
}

export interface AiChartBotResponse {
  analysis: string;
  bias: 'Bullish' | 'Bearish' | 'Neutral';
  keyLevels: Array<{ label: string; price: number }>;
  indicatorPatch?: Partial<Omit<IndicatorSettings, 'smc'>> & {
    smcEnabled?: boolean;
  };
  customScript?: {
    name: string;
    sourceCode: string;
  };
  suggestedAlerts?: Array<{
    conditionType: 'price_above' | 'price_below' | 'candle_close_above' | 'candle_close_below';
    thresholdValue: number;
    rationale: string;
  }>;
  model: string;
}

export interface IndicatorPreset {
  id: string;
  name: string;
  indicators: IndicatorSettings;
  candleStyle: CandleStyleConfig;
  isDefault?: boolean;
  updatedAt: string;
}

export interface WatchlistSection {
  id: string;
  name: string;
  symbols: string[];
  collapsed?: boolean;
}

export interface WatchlistCollection {
  id: string;
  label: string;
  isRedFlag?: boolean;
  symbols: string[];
  sections?: WatchlistSection[];
}

export interface TradingSessionSettings {
  showClock: boolean;
  showSessionBoxes: boolean;
}

export const DEFAULT_WATCHLIST_COLLECTIONS: WatchlistCollection[] = [
  {
    id: 'red',
    label: 'Red',
    isRedFlag: true,
    symbols: ['BTCUSDT', 'SOLUSDT'],
  },
  {
    id: 'list-1',
    label: '1',
    symbols: [...DEFAULT_WATCHLIST_SYMBOLS],
  },
  {
    id: 'list-2',
    label: '2',
    symbols: ['XRPUSDT', 'DOGEUSDT', 'SUIUSDT', 'AVAXUSDT'],
  },
  {
    id: 'list-3',
    label: '3',
    symbols: ['LINKUSDT', 'ADAUSDT', 'NEARUSDT', 'APTUSDT'],
  },
];

function sameSymbolSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  const setA = new Set(a);
  if (setA.size !== b.length) return false;
  return b.every((s) => setA.has(s));
}

const KNOWN_NON_PRIMARY_STARTER_SETS: ReadonlyArray<readonly string[]> = [
  ['BTCUSDT', 'SOLUSDT'],
  ['XRPUSDT', 'DOGEUSDT', 'SUIUSDT', 'AVAXUSDT'],
  ['LINKUSDT', 'ADAUSDT', 'NEARUSDT', 'APTUSDT'],
];

export function upgradeDefaultWatchlistCollectionsIfNeeded(
  collections: WatchlistCollection[]
): {
  collections: WatchlistCollection[];
  upgraded: boolean;
} {
  let upgraded = false;
  const siblingSymbolLists = collections
    .filter((c) => c.id !== 'list-1' && Array.isArray(c.symbols) && c.symbols.length > 0)
    .map((c) => c.symbols);

  const next: WatchlistCollection[] = collections.map((col, idx) => {
    const rawCol = col as WatchlistCollection & { name?: string };
    const rawLabel =
      typeof col.label === 'string' && col.label.trim().length > 0
        ? col.label
        : typeof rawCol.name === 'string' && rawCol.name.trim().length > 0
          ? rawCol.name.trim()
          : '';
    let nextLabel = rawLabel;
    if (!nextLabel) {
      nextLabel = col.isRedFlag || col.id === 'red' ? 'Red' : col.id === 'list-1' ? '1' : String(idx + 1);
      upgraded = true;
    } else if (nextLabel !== col.label) {
      upgraded = true;
    }

    const baseSymbols = Array.isArray(col.symbols) ? col.symbols : [];
    if (!Array.isArray(col.symbols)) {
      upgraded = true;
    }

    if (col.id === 'list-1') {
      const overwrittenBySmallSibling =
        baseSymbols.length > 0 &&
        baseSymbols.length <= 12 &&
        (siblingSymbolLists.some((sib) => sameSymbolSet(baseSymbols, sib)) ||
          KNOWN_NON_PRIMARY_STARTER_SETS.some((starter) => sameSymbolSet(baseSymbols, starter)));

      if (baseSymbols.length === 0 || overwrittenBySmallSibling) {
        upgraded = true;
        return { ...col, label: nextLabel, symbols: [...DEFAULT_WATCHLIST_SYMBOLS] };
      }
      const res = upgradeDefaultWatchlistSymbolsIfNeeded(baseSymbols);
      if (res.upgraded) {
        upgraded = true;
        return { ...col, label: nextLabel, symbols: res.symbols };
      }
    }

    if (nextLabel !== col.label || !Array.isArray(col.symbols)) {
      return { ...col, label: nextLabel, symbols: baseSymbols };
    }
    return col;
  });

  const hasDefaultList1 = next.some((col) => col.id === 'list-1');
  if (!hasDefaultList1) {
    const defaultList1: WatchlistCollection = {
      id: 'list-1',
      label: '1',
      symbols: [...DEFAULT_WATCHLIST_SYMBOLS],
    };
    const redIdx = next.findIndex((col) => Boolean(col.isRedFlag) || col.id === 'red');
    if (redIdx >= 0) {
      next.splice(redIdx + 1, 0, defaultList1);
    } else {
      next.unshift(defaultList1);
    }
    upgraded = true;
  }

  return { collections: upgraded ? next : collections, upgraded };
}

export type TradeSizingMode =
  | 'units'
  | 'usd_margin'
  | 'pct_balance'
  | 'risk_usd'
  | 'risk_pct_balance';

export interface TradeSetupDraft {
  symbol: string;
  side: 'Buy' | 'Sell';
  orderType: 'Market' | 'Limit' | 'Stop';
  entryPrice: number;
  takeProfit: number | null;
  stopLoss: number | null;
  sourceDrawingId?: string;
  nonce: number;
}

export interface TradeChartPreview {
  symbol: string;
  side: 'Buy' | 'Sell';
  orderType: 'Market' | 'Limit' | 'Stop';
  entryPrice: number;
  takeProfit: number | null;
  stopLoss: number | null;
  qty: number;
  riskUsd: number | null;
  rewardUsd: number | null;
  riskReward: number | null;
  sourceDrawingId?: string;
}

export type TradeBrokerMode = 'paper' | 'bybit';

export interface PaperTrailingStopConfig {
  callbackDist: number;
  activationPrice?: number;
  stepSize?: number;
  activated?: boolean;
}

export interface PaperPosition {
  id: string;
  symbol: string;
  side: 'Buy' | 'Sell';
  qty: number;
  initialQty?: number;
  lastQty?: number;
  entryPrice: number;
  entrySource?: string;
  leverage: number;
  takeProfit: number | null;
  stopLoss: number | null;
  trailingStop?: PaperTrailingStopConfig;
  initialRiskDist?: number;
  breakevenTriggerPrice?: number;
  breakevenStopPrice?: number;
  breakevenApplied?: boolean;
  orderCreatedAt?: number;
  openedAt: number;
  /** Timestamp (ms) when stopLoss was last modified (e.g., moved to BE) so past candles never false-trigger it */
  stopLossUpdatedAt?: number;
  /** Timestamp (ms) when takeProfit was last modified so past candles never false-trigger it */
  takeProfitUpdatedAt?: number;
}

export interface PaperOrder {
  id: string;
  symbol: string;
  side: 'Buy' | 'Sell';
  orderType: 'Limit' | 'Stop';
  qty: number;
  price: number;
  leverage: number;
  takeProfit: number | null;
  stopLoss: number | null;
  trailingStop?: PaperTrailingStopConfig;
  postOnly?: boolean;
  reduceOnly?: boolean;
  ocoGroupId?: string;
  createdAt: number;
  expiresAtMs?: number;
  entrySource?: string;
  timeframe?: SmcSentinelTimeframe;
  cancelOnTpHit?: boolean;
  cancelOnOppositeBreak?: boolean;
  isAutoTrade?: boolean;
  strategyTag?: string;
  initialRiskDist?: number;
  breakevenTriggerPrice?: number;
  breakevenStopPrice?: number;
}

export interface TradeExecutionMarker {
  id: string;
  broker: TradeBrokerMode;
  symbol: string;
  side: 'Buy' | 'Sell';
  action: 'entry' | 'exit';
  qty: number;
  price: number;
  execTimeMs: number;
  orderType?: 'Market' | 'Limit' | 'Stop';
  reason?: 'manual' | 'take_profit' | 'stop_loss';
  pnlUsd?: number;
  sourceDrawingId?: string;
}

export interface PaperClosedTrade {
  id: string;
  symbol: string;
  side: 'Buy' | 'Sell';
  qty: number;
  entryPrice: number;
  exitPrice: number;
  leverage?: number;
  pnlUsd: number;
  reason: 'manual' | 'take_profit' | 'stop_loss';
  partial?: boolean;
  orderCreatedAt?: number;
  openedAt?: number;
  closedAt: number;
}

export interface PaperAccountState {
  balanceUsd: number;
  startingBalanceUsd: number;
  positions: PaperPosition[];
  orders: PaperOrder[];
  history: PaperClosedTrade[];
  executions?: TradeExecutionMarker[];
  /** Bounded map of explicitly cancelled orderId -> cancelledAtMs so stale snapshots never resurrect cancelled orders */
  cancelledOrderIds?: Record<string, number>;
  /** Epoch timestamp (ms) of the most recent explicit account reset. Snapshots with a lower resetAt can never resurrect pre-reset positions, orders, history, or executions. */
  resetAt?: number;
  updatedAt?: number;
}

export interface GoToDateRequest {
  mode: 'date' | 'range';
  targetTimeSec: number;
  fromTimeSec?: number;
  toTimeSec?: number;
  nonce: number;
}

export interface ChartAlertSettings {
  showAlertLines: boolean;
  onlyActiveAlerts: boolean;
  autoHideToasts: boolean;
}

export interface ChartSettings {
  symbol: {
    colorBarsOnPrevClose: boolean;
    showBody: boolean;
    bodyUpColor: string;
    bodyDownColor: string;
    showBorders: boolean;
    borderUpColor: string;
    borderDownColor: string;
    showWick: boolean;
    wickUpColor: string;
    wickDownColor: string;
    precision: 'default' | '0' | '1' | '2' | '3' | '4' | '5' | '6';
    timezone: string;
  };
  statusLine: {
    showLogo: boolean;
    showTitle: boolean;
    showOpenMarketStatus: boolean;
    showOhlc: boolean;
    showBarChange: boolean;
    showVolume: boolean;
    showBuySellButtons: boolean;
    showIndicatorTitles: boolean;
    showIndicatorValues: boolean;
    bgOpacity: number;
  };
  scales: {
    scaleModesVisibility: 'always' | 'hover' | 'hidden';
    showCountdown: boolean;
    showSymbolLastLine: boolean;
    showPrevDayClose: boolean;
    showHighLow: boolean;
    showBidAsk: boolean;
    dayOfWeekOnLabels: boolean;
    timeHoursFormat: '12h' | '24h';
  };
  canvas: {
    bgType: 'solid' | 'gradient';
    bgColor: string;
    bgColorBottom: string;
    showVertGrid: boolean;
    vertGridColor: string;
    showHorzGrid: boolean;
    horzGridColor: string;
    paneSeparatorColor: string;
    crosshairColor: string;
    crosshairStyle: 'dashed' | 'dotted' | 'solid';
    showWatermark: boolean;
    scaleTextColor: string;
    scaleFontSize: number;
    scaleLineColor: string;
    marginTopPct: number;
    marginBottomPct: number;
    rightOffsetBars: number;
  };
  trading: {
    showBuySellButtons: boolean;
    showPositionsAndOrders: boolean;
    showOrderPreviewLines: boolean;
    pnlDisplayMode: 'money' | 'percent';
    extendedPriceLines: boolean;
    orderPositionAlignment: 'left' | 'right';
  };
  alerts: ChartAlertSettings;
  events: {
    showSessionBreaks: boolean;
    sessionBreaksColor: string;
    showSessionClock: boolean;
    showSessionBoxes: boolean;
  };
  colorDefaultsVersion?: number;
}

export const CURRENT_CHART_COLOR_DEFAULTS_VERSION = 2;

export const DEFAULT_CANDLE_STYLE: CandleStyleConfig = {
  upColor: '#ffffff',
  downColor: '#5a96ff',
};

export const DEFAULT_CHART_SETTINGS: ChartSettings = {
  colorDefaultsVersion: CURRENT_CHART_COLOR_DEFAULTS_VERSION,
  symbol: {
    colorBarsOnPrevClose: false,
    showBody: true,
    bodyUpColor: '#ffffff',
    bodyDownColor: '#5a96ff',
    showBorders: true,
    borderUpColor: '#ffffff',
    borderDownColor: '#5a96ff',
    showWick: true,
    wickUpColor: '#ffffff',
    wickDownColor: '#5a96ff',
    precision: 'default',
    timezone: 'Asia/Kolkata',
  },
  statusLine: {
    showLogo: true,
    showTitle: true,
    showOpenMarketStatus: true,
    showOhlc: true,
    showBarChange: true,
    showVolume: false,
    showBuySellButtons: false,
    showIndicatorTitles: true,
    showIndicatorValues: true,
    bgOpacity: 85,
  },
  scales: {
    scaleModesVisibility: 'always',
    showCountdown: true,
    showSymbolLastLine: true,
    showPrevDayClose: false,
    showHighLow: false,
    showBidAsk: false,
    dayOfWeekOnLabels: false,
    timeHoursFormat: '12h',
  },
  canvas: {
    bgType: 'solid',
    bgColor: '#000000',
    bgColorBottom: '#000000',
    showVertGrid: false,
    vertGridColor: '#0c1529',
    showHorzGrid: false,
    horzGridColor: '#0c1529',
    paneSeparatorColor: '#1b2b4a',
    crosshairColor: '#00a8cc',
    crosshairStyle: 'dashed',
    showWatermark: false,
    scaleTextColor: '#93a7c8',
    scaleFontSize: 11,
    scaleLineColor: '#1b2b4a',
    marginTopPct: 8,
    marginBottomPct: 16,
    rightOffsetBars: 8,
  },
  trading: {
    showBuySellButtons: false,
    showPositionsAndOrders: true,
    showOrderPreviewLines: true,
    pnlDisplayMode: 'money',
    extendedPriceLines: false,
    orderPositionAlignment: 'left',
  },
  alerts: {
    showAlertLines: true,
    onlyActiveAlerts: true,
    autoHideToasts: true,
  },
  events: {
    showSessionBreaks: false,
    sessionBreaksColor: '#38bdf8',
    showSessionClock: true,
    showSessionBoxes: false,
  },
};

const LEGACY_UP_CANDLE_HEX = new Set(['#00ff9d', '#10b981']);
const LEGACY_DOWN_CANDLE_HEX = new Set(['#ff4d6d', '#f43f5e']);

function normHex(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function upgradeLegacyCandleStyle(
  raw?: Partial<CandleStyleConfig> | null,
  colorDefaultsVersion?: number
): CandleStyleConfig {
  if (!raw) return { ...DEFAULT_CANDLE_STYLE };
  const up = typeof raw.upColor === 'string' && raw.upColor.trim() ? raw.upColor : DEFAULT_CANDLE_STYLE.upColor;
  const down =
    typeof raw.downColor === 'string' && raw.downColor.trim() ? raw.downColor : DEFAULT_CANDLE_STYLE.downColor;
  if (
    (colorDefaultsVersion ?? 0) < CURRENT_CHART_COLOR_DEFAULTS_VERSION &&
    LEGACY_UP_CANDLE_HEX.has(normHex(up)) &&
    LEGACY_DOWN_CANDLE_HEX.has(normHex(down))
  ) {
    return { ...DEFAULT_CANDLE_STYLE };
  }
  return { upColor: up, downColor: down };
}

export function mergeChartSettings(raw?: Partial<ChartSettings> | null): ChartSettings {
  if (!raw) return DEFAULT_CHART_SETTINGS;
  const rawTrading = raw.trading;
  const hasExplicitAlignment =
    rawTrading?.orderPositionAlignment === 'left' ||
    rawTrading?.orderPositionAlignment === 'right';
  const mergedTrading = {
    ...DEFAULT_CHART_SETTINGS.trading,
    ...(rawTrading ?? {}),
    ...(hasExplicitAlignment
      ? {}
      : {
          orderPositionAlignment: 'left' as const,
          extendedPriceLines: false,
        }),
  };

  const mergedSymbol = { ...DEFAULT_CHART_SETTINGS.symbol, ...(raw.symbol ?? {}) };
  const mergedCanvas = { ...DEFAULT_CHART_SETTINGS.canvas, ...(raw.canvas ?? {}) };
  const needsColorMigration =
    (raw.colorDefaultsVersion ?? 0) < CURRENT_CHART_COLOR_DEFAULTS_VERSION;

  if (needsColorMigration) {
    const rawSym = raw.symbol;
    if (
      rawSym &&
      LEGACY_UP_CANDLE_HEX.has(normHex(rawSym.bodyUpColor)) &&
      LEGACY_DOWN_CANDLE_HEX.has(normHex(rawSym.bodyDownColor)) &&
      (!rawSym.borderUpColor || LEGACY_UP_CANDLE_HEX.has(normHex(rawSym.borderUpColor))) &&
      (!rawSym.borderDownColor || LEGACY_DOWN_CANDLE_HEX.has(normHex(rawSym.borderDownColor))) &&
      (!rawSym.wickUpColor || LEGACY_UP_CANDLE_HEX.has(normHex(rawSym.wickUpColor))) &&
      (!rawSym.wickDownColor || LEGACY_DOWN_CANDLE_HEX.has(normHex(rawSym.wickDownColor)))
    ) {
      mergedSymbol.bodyUpColor = DEFAULT_CHART_SETTINGS.symbol.bodyUpColor;
      mergedSymbol.bodyDownColor = DEFAULT_CHART_SETTINGS.symbol.bodyDownColor;
      mergedSymbol.borderUpColor = DEFAULT_CHART_SETTINGS.symbol.borderUpColor;
      mergedSymbol.borderDownColor = DEFAULT_CHART_SETTINGS.symbol.borderDownColor;
      mergedSymbol.wickUpColor = DEFAULT_CHART_SETTINGS.symbol.wickUpColor;
      mergedSymbol.wickDownColor = DEFAULT_CHART_SETTINGS.symbol.wickDownColor;
    }

    const rawCanvas = raw.canvas;
    if (
      rawCanvas &&
      normHex(rawCanvas.bgColor) === '#04060d' &&
      (!rawCanvas.bgColorBottom || normHex(rawCanvas.bgColorBottom) === '#070d1c')
    ) {
      mergedCanvas.bgType = DEFAULT_CHART_SETTINGS.canvas.bgType;
      mergedCanvas.bgColor = DEFAULT_CHART_SETTINGS.canvas.bgColor;
      mergedCanvas.bgColorBottom = DEFAULT_CHART_SETTINGS.canvas.bgColorBottom;
      if (
        rawCanvas.showVertGrid === true &&
        rawCanvas.showHorzGrid === true &&
        (!rawCanvas.vertGridColor || normHex(rawCanvas.vertGridColor) === '#0c1529') &&
        (!rawCanvas.horzGridColor || normHex(rawCanvas.horzGridColor) === '#0c1529')
      ) {
        mergedCanvas.showVertGrid = false;
        mergedCanvas.showHorzGrid = false;
      }
    }
  }

  const rawAlerts = raw.alerts as Partial<ChartAlertSettings> | undefined;
  const mergedAlerts: ChartAlertSettings = {
    ...DEFAULT_CHART_SETTINGS.alerts,
    ...(rawAlerts ?? {}),
  };

  return {
    colorDefaultsVersion: CURRENT_CHART_COLOR_DEFAULTS_VERSION,
    symbol: mergedSymbol,
    statusLine: { ...DEFAULT_CHART_SETTINGS.statusLine, ...(raw.statusLine ?? {}) },
    scales: { ...DEFAULT_CHART_SETTINGS.scales, ...(raw.scales ?? {}) },
    canvas: mergedCanvas,
    trading: mergedTrading,
    alerts: mergedAlerts,
    events: { ...DEFAULT_CHART_SETTINGS.events, ...(raw.events ?? {}) },
  };
}

export interface WorkspaceBackupPayload {
  version: 1;
  exportedAt: string;
  brand: 'SENTINEL CHART TERMINAL' | 'SENTINEL CHARTS' | 'SENTINEL CHART';
  layoutType: MultiChartLayoutType;
  panes: ChartPaneConfig[];
  syncConfig: LayoutSyncConfig;
  indicators: IndicatorSettings;
  candleStyle: CandleStyleConfig;
  watchlist: string[];
  watchlists?: WatchlistCollection[];
  activeWatchlistId?: string;
  indicatorPresets?: IndicatorPreset[];
  hiddenIndicatorKeys?: string[];
  sessionSettings?: TradingSessionSettings;
  chartSettings?: ChartSettings;
  drawingDefaults?: DrawingDefaultsConfig;
  positionTemplates?: PositionTemplate[];
  favoriteTools: DrawingToolType[];
  customScripts: CustomIndicatorScript[];
  drawings: ChartDrawing[];
}

// ============================================================================
// Automated SMC Trade Execution Module (OMS, Risk, Circuit Breakers, Audit Log)
// ============================================================================

export type AutoTradeExecutionMode = 'paper' | BybitAccountSlot;
export type AutoTradeTpMode = 'fixed_rr' | 'opposing_swing' | 'trailing_only';
export type AutoTradeOrderStatus =
  | 'pending'
  | 'open'
  | 'partially_filled'
  | 'filled'
  | 'cancelled'
  | 'rejected';

export type AutoTradeAuditEventType =
  | 'entry_filled'
  | 'order_rejected'
  | 'sl_tp_hit'
  | 'circuit_breaker'
  | 'kill_switch'
  | 'skipped'
  | 'cancelled';

export interface AutoTradeSettings {
  enabled: boolean;
  executionMode: AutoTradeExecutionMode;
  riskPct: number;
  atrPeriod: number;
  atrMultiplier: number;
  tpMode: AutoTradeTpMode;
  fixedRrRatio: number;
  breakevenTriggerR: number;
  trailingEnabled: boolean;
  trailingActivationR: number;
  trailingCallbackR: number;
  paperFeeBps: number;
  paperSlippageBps: number;
  leverage: number;
  maxConcurrentPositions: number;
  maxLeverageCap: number;
  maxSlippageBps: number;
  maxSpreadBps: number;
  dailyDrawdownLimitPct: number;
  maxConsecutiveLosses: number;
  circuitBreakerPaused: boolean;
  circuitBreakerReason: string | null;
  circuitBreakerPausedAt: string | null;
  allowedEvents: string[];
  allowedTimeframes: SmcSentinelTimeframe[];
  cooldownMinutes: number;
  ignoreTestAlerts: boolean;
  updatedAt: string;
}

export interface AutoTradeWatchlistOverride {
  symbol: string;
  enabled: boolean;
  riskPctOverride: number | null;
  updatedAt: string;
}

export interface AutoTradeOrderRecord {
  id: string;
  userId: string;
  smcEventId: string;
  idempotencyKey: string;
  symbol: string;
  side: 'Buy' | 'Sell';
  timeframe: string;
  mode: AutoTradeExecutionMode;
  status: AutoTradeOrderStatus;
  brokerOrderId: string | null;
  entryPrice: number;
  actualFillPrice: number | null;
  slippageBps: number | null;
  stopLoss: number;
  takeProfit: number | null;
  qty: number;
  filledQty: number;
  riskPct: number;
  riskUsd: number;
  atrValue: number | null;
  internalSwingPrice: number | null;
  opposingSwingPrice: number | null;
  feesUsd: number;
  realizedPnlUsd: number | null;
  brokerResponseJson: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AutoTradeAuditLog {
  id: string;
  userId: string;
  smcEventId: string;
  orderId: string | null;
  symbol: string;
  side: 'Buy' | 'Sell' | null;
  timeframe: string | null;
  mode: AutoTradeExecutionMode;
  eventType: AutoTradeAuditEventType;
  internalSwingPrice: number | null;
  atrValue: number | null;
  atrMultiplier: number | null;
  riskPctApplied: number | null;
  entryPrice: number | null;
  actualFillPrice: number | null;
  slippageBps: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  qty: number | null;
  brokerResponseJson: string | null;
  message: string;
  createdAt: string;
}

export interface AutoTradeCircuitBreakerState {
  paused: boolean;
  reason: string | null;
  pausedAt: string | null;
  dailyRealizedPnlUsd: number;
  dailyDrawdownPct: number;
  consecutiveLosses: number;
  openOrdersCount: number;
}

export interface AutoTradeStateResponse {
  settings: AutoTradeSettings;
  alertsWatchlist: string[];
  watchlistOverrides: Record<string, AutoTradeWatchlistOverride>;
  circuitBreaker: AutoTradeCircuitBreakerState;
  orders: AutoTradeOrderRecord[];
  logs: AutoTradeAuditLog[];
}

// ---------------------------------------------------------------------------
// Multi-Account Prop-Firm Drawdown & Execution Guard (bybit_1 & bybit_2 only)
// Completely excludes PAPER mode trades from all drawdown/floor/target logic.
// ---------------------------------------------------------------------------

export type PropGuardRoutingMode =
  | 'ALLOW_BOTH_COPY'
  | 'ROTATE_ALTERNATING'
  | 'PRIMARY_ONLY';

export type PropGuardLockReason =
  | 'DAILY_DD_LIMIT'
  | 'OVERALL_DD_FLOOR'
  | 'PROFIT_TARGET_REACHED';

export type PropGuardAuditAction =
  | 'SKIPPED_CROSS_ACCOUNT_TICKER_CONFLICT'
  | 'SKIPPED_REVERSAL_COOLDOWN'
  | 'SKIPPED_ACCOUNT_LOCKED'
  | 'SKIPPED_TARGET_REACHED'
  | 'SKIPPED_ACCOUNT_DISABLED'
  | 'SKIPPED_ACCOUNT_OFFLINE'
  | 'SKIPPED_INVALID_SETUP'
  | 'DAILY_DD_SOFT_WARNING'
  | 'DAILY_DD_LOCKED'
  | 'OVERALL_FLOOR_LOCKED'
  | 'PROFIT_TARGET_REACHED'
  | 'PENDING_ORDERS_CANCELLED'
  | 'FLATTEN_ON_BREACH_EXECUTED'
  | 'MANUAL_UNLOCK'
  | 'LOCK_RELEASED'
  | 'ORDER_ROUTED'
  | 'ORDER_SUBMITTED'
  | 'ORDER_FAILED'
  | 'CONFIG_UPDATED'
  | 'ROUTING_UPDATED';

export interface ExchangeAccountGuardConfig {
  accountId: BybitAccountSlot;
  label: string;
  isEnabled: boolean;
  startingBalanceUsdt: number;
  dailyDdLimitUsdt: number | null;
  dailyDdLimitPct: number | null;
  overallDdFloorUsdt: number | null;
  profitTargetUsdt: number | null;
  profitTargetPct: number | null;
  riskPctOverride: number | null;
  dailyResetCutoffUtc: string; // "HH:MM" UTC matching CFT daily reset window
  routingMode: PropGuardRoutingMode;
  primaryAccountId: BybitAccountSlot;
  flattenOnBreach: boolean;
  isLocked: boolean;
  lockReason: string | null;
  updatedAt: string;
}

export interface UpdateExchangeAccountGuardInput {
  label?: string;
  isEnabled?: boolean;
  startingBalanceUsdt?: number;
  dailyDdLimitUsdt?: number | null;
  dailyDdLimitPct?: number | null;
  overallDdFloorUsdt?: number | null;
  profitTargetUsdt?: number | null;
  profitTargetPct?: number | null;
  riskPctOverride?: number | null;
  dailyResetCutoffUtc?: string;
  routingMode?: PropGuardRoutingMode;
  primaryAccountId?: BybitAccountSlot;
  flattenOnBreach?: boolean;
}

export interface AccountDailyStateRecord {
  accountId: BybitAccountSlot;
  tradingDate: string; // YYYY-MM-DD anchored to UTC reset cutoff
  startOfDayEquity: number;
  currentEquity: number;
  realizedPnl: number;
  unrealizedPnl: number;
  dailyDdUsedUsdt: number;
  isDailyLocked: boolean;
  isOverallLocked: boolean;
  isTargetReached: boolean;
  softWarningSentAt: string | null;
  lockedAt: string | null;
  updatedAt: string;
}

export interface SymbolExecutionLockRecord {
  symbol: string;
  ownerAccountId: BybitAccountSlot;
  smcEventId: string | null;
  lockedAt: string;
}

export interface ExecutionAuditLogRecord {
  id: string;
  accountId: BybitAccountSlot | 'system';
  symbol: string | null;
  side: 'Buy' | 'Sell' | null;
  smcEventId: string | null;
  action: PropGuardAuditAction;
  reason: string;
  detailsJson: string | null;
  createdAt: string;
}

export interface PropGuardComputedMetrics {
  effectiveDailyDdLimitUsdt: number | null;
  dailyDdUsedUsdt: number;
  dailyDdUsedPct: number;
  dailyDdRemainingUsdt: number | null;
  softWarningTriggered: boolean;
  overallDdFloorUsdt: number | null;
  distanceToFloorUsdt: number | null;
  effectiveProfitTargetUsdt: number | null;
  distanceToTargetUsdt: number | null;
  progressToTargetPct: number | null;
  nextResetAtIso: string;
  openPositionsCount: number;
  pendingEntryOrdersCount: number;
  activeSymbols: string[];
}

export interface PropGuardAccountSnapshot {
  accountId: BybitAccountSlot;
  connected: boolean;
  environment: BybitAccountEnvironment | null;
  apiKeyMask: string | null;
  accountName: string;
  config: ExchangeAccountGuardConfig;
  dailyState: AccountDailyStateRecord;
  metrics: PropGuardComputedMetrics;
  activeLocks: SymbolExecutionLockRecord[];
  lastSyncError: string | null;
  lastSyncedAt: string | null;
}

export interface PropGuardStatusResponse {
  paperExcluded: true;
  routingMode: PropGuardRoutingMode;
  primaryAccountId: BybitAccountSlot;
  lastRotatedAccountId: BybitAccountSlot | null;
  accounts: Record<BybitAccountSlot, PropGuardAccountSnapshot>;
  symbolLocks: SymbolExecutionLockRecord[];
  auditLogs: ExecutionAuditLogRecord[];
  serverTimeIso: string;
}

export interface PropGuardAccountRiskOverride {
  riskMode: 'risk_pct' | 'risk_usd';
  riskValue: number;
  leverage?: number;
}

export interface PropGuardCopyTradeRequest {
  symbol: string;
  side: 'Buy' | 'Sell';
  orderType: 'Market' | 'Limit';
  entryPrice: number;
  stopLoss: number;
  takeProfit?: number | null;
  trailingStopDist?: number | null;
  trailingActivationPrice?: number | null;
  globalRiskPct: number;
  accountRiskOverrides?: Partial<Record<BybitAccountSlot, PropGuardAccountRiskOverride>>;
  leverage?: number;
  allowedAccountIds?: BybitAccountSlot[];
  smcEventId?: string;
  timeframe?: string;
  ruleName?: string;
}

export interface PropGuardCopyTradeAccountResult {
  accountId: BybitAccountSlot;
  status: 'filled' | 'skipped' | 'error';
  orderId?: string;
  orderLinkId?: string;
  qty?: number;
  riskPctApplied?: number;
  riskUsd?: number;
  equityUsed?: number;
  reason: string;
  auditAction?: PropGuardAuditAction;
}

export interface PropGuardCopyTradeResponse {
  symbol: string;
  side: 'Buy' | 'Sell';
  routingMode: PropGuardRoutingMode;
  smcEventId: string;
  results: PropGuardCopyTradeAccountResult[];
  symbolLocks: SymbolExecutionLockRecord[];
}

export interface CftLiveAccountPreset {
  accountId: BybitAccountSlot;
  label: string;
  programName: string;
  stageLabel: string;
  profitSplitPct: number;
  leverage: string;
  minDaysTraded: number;
  maxDaysTraded: string;
  startingBalanceUsdt: number;
  dailyDdLimitPct: number;
  dailyDdLimitUsdt: number | null;
  overallDdPct: number;
  overallDdFloorUsdt: number;
  profitTargetUsdt: number | null;
  profitTargetPct: number | null;
  dailyResetCutoffUtc: string;
}

/**
 * Verified Crypto Fund Trader (cryptofundtrader.com) Live Stage rules:
 * - Daily loss limit resets daily at 00:05 UTC (12:05 AM UTC) evaluated on live equity.
 * - Both accounts are Live Stage (80% profit split, 0 min days, indefinite duration, up to 1:100 leverage, no profit-target lock).
 * - bybit_1: 2-Phase Live Stage ($1,000 base) -> 5% daily max loss, 10% static overall max loss ($900 floor).
 * - bybit_2: 1-Phase Classic Live Stage ($10,000 base) -> 3% daily max loss, 6% static overall max loss ($9,400 floor).
 */
export const CFT_LIVE_ACCOUNT_PRESETS: Record<BybitAccountSlot, CftLiveAccountPreset> = {
  bybit_1: {
    accountId: 'bybit_1',
    label: 'CFT 2-Phase Live ($1k)',
    programName: '2 Phases',
    stageLabel: 'Live Stage',
    profitSplitPct: 80,
    leverage: 'Up to 1:100',
    minDaysTraded: 0,
    maxDaysTraded: 'Indefinite',
    startingBalanceUsdt: 1000,
    dailyDdLimitPct: 5,
    dailyDdLimitUsdt: null,
    overallDdPct: 10,
    overallDdFloorUsdt: 900,
    profitTargetUsdt: null,
    profitTargetPct: null,
    dailyResetCutoffUtc: '00:05',
  },
  bybit_2: {
    accountId: 'bybit_2',
    label: 'CFT 1-Phase Classic Live ($10k)',
    programName: '1 Phase · Classic',
    stageLabel: 'Live Stage',
    profitSplitPct: 80,
    leverage: 'Up to 1:100',
    minDaysTraded: 0,
    maxDaysTraded: 'Indefinite',
    startingBalanceUsdt: 10000,
    dailyDdLimitPct: 3,
    dailyDdLimitUsdt: null,
    overallDdPct: 6,
    overallDdFloorUsdt: 9400,
    profitTargetUsdt: null,
    profitTargetPct: null,
    dailyResetCutoffUtc: '00:05',
  },
};

