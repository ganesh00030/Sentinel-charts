import type {
  AlertLogRecord,
  BybitAccountSlot,
  BybitInterval,
  BybitKline,
  BybitPerpInstrument,
  PaperTrailingStopConfig,
  SmcDirection,
  SmcSentinelAlertRule,
  SmcSentinelTimeframe,
} from '../../shared/types.ts';
import { computeATR } from '../chart/indicators.ts';
import {
  computeSmcAnalysis,
  extractLatestStructureExtremes,
  type FairValueGap,
  type StructureBreak,
} from '../chart/smc.ts';
import { deriveDecimalsFromTickSize } from './format.ts';

export type AutoTradePlatform = 'paper' | BybitAccountSlot;
export type AutoTradeBybitRoutingMode = 'ROTATE_ALTERNATING' | 'ALLOW_BOTH_COPY' | 'PRIMARY_ONLY';
export interface AutoTradeArmedAccounts {
  paper: boolean;
  bybit_1: boolean;
  bybit_2: boolean;
}
export interface AutoTradeAccountRiskConfig {
  riskMode: AutoTradeRiskMode;
  riskValue: number;
  leverage: number;
  maxConcurrentPositions: number;
  cooldownMinutes: number;
}
export type AutoTradeStrategyFocus = 'ema_csd' | 'ema' | 'csd' | 'rules';
export type AutoTradeRiskMode = 'risk_pct' | 'risk_usd';
export type AutoTradeSlMode = 'internal_swing' | 'atr' | 'hybrid';
export type AutoTradeTpMode = 'fixed_and_trailing' | 'fixed_only' | 'trailing_only';
export type AutoTradeTrailingCallbackMode = 'r' | 'atr';
export type AutoTradeDirectionFilter = 'both' | 'long' | 'short';
export type AutoTradeSymbolScope = 'all' | 'active';
export type AutoTradeStrategyTag = 'EMA' | 'CSD' | 'EMA+CSD' | 'RULE';

export const AUTO_TRADE_CONFIG_STORAGE_KEY = 'sentinel_auto_trade_config_v1';
export const AUTO_TRADE_LOGS_STORAGE_KEY = 'sentinel_auto_trade_logs_v1';
export const AUTO_TRADE_DEDUP_STORAGE_KEY = 'sentinel_auto_trade_dedup_v1';
export const AUTO_TRADE_UPDATED_AT_KEY = 'sentinel_auto_trade_updated_ms_v1';
/** Default Bybit perpetual round-trip taker fee rate (0.055% entry + 0.055% exit). */
export const DEFAULT_AUTO_TRADE_FEE_RATE = 0.0011;
const MAX_AUTO_TRADE_LOGS = 50;
const MAX_DEDUP_KEYS = 250;

export const EMA_STRATEGY_EVENTS = [
  { id: 'ema_rsi_trend', label: 'EMA 20/50/200 + RSI', shortLabel: 'EMA+RSI' },
  { id: 'ema_bull', label: 'EMA 20/200 Bull Cross', shortLabel: 'EMA Bull' },
  { id: 'ema_bear', label: 'EMA 20/200 Bear Cross', shortLabel: 'EMA Bear' },
  { id: 'ema_cross_up', label: 'EMA200 Cross Up', shortLabel: 'EMA200 ↑' },
  { id: 'ema_cross_down', label: 'EMA200 Cross Down', shortLabel: 'EMA200 ↓' },
  { id: 'ema_touch', label: 'EMA200 Touch', shortLabel: 'EMA200 Tap' },
  { id: 'ema_above_200', label: 'Price Above EMA 200', shortLabel: 'Above EMA200' },
  { id: 'ema_below_200', label: 'Price Below EMA 200', shortLabel: 'Below EMA200' },
  { id: 'ema_above_20_50', label: 'Price Above EMA 20 + EMA 50', shortLabel: 'Above EMA20+50' },
  { id: 'ema_below_20_50', label: 'Price Below EMA 20 + EMA 50', shortLabel: 'Below EMA20+50' },
] as const;

export const CSD_STRATEGY_EVENTS = [
  { id: 'cisd', label: 'CISD (State of Delivery)', shortLabel: 'CISD' },
  { id: 'cisd_after_sweep', label: 'CISD + Liquidity Sweep', shortLabel: 'CISD+Sweep' },
  { id: 'internal_ob_tap_cisd', label: 'OB Tap + CISD', shortLabel: 'OB+CISD' },
  { id: 'fib_zone_reversal', label: 'Fib 62–79 Rev (CH/CSD)', shortLabel: 'Fib Rev' },
] as const;

export const EMA_EVENT_ID_SET = new Set<string>(EMA_STRATEGY_EVENTS.map((e) => e.id));
export const CSD_EVENT_ID_SET = new Set<string>(CSD_STRATEGY_EVENTS.map((e) => e.id));

const EVENT_SHORT_LABEL_MAP = new Map<string, string>([
  ...EMA_STRATEGY_EVENTS.map((e): [string, string] => [e.id, e.shortLabel]),
  ...CSD_STRATEGY_EVENTS.map((e): [string, string] => [e.id, e.shortLabel]),
  ['internal_choch', 'Int. CHoCH'],
  ['internal_bos_first', 'Int. 1st BOS'],
  ['rsi_div_structure_rsi', 'RSI Div+BOS'],
]);

export function formatMatchedEventLabels(eventIds?: string[]): string[] {
  if (!Array.isArray(eventIds) || eventIds.length === 0) return [];
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const raw of eventIds) {
    const id = raw.trim().toLowerCase();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    labels.push(EVENT_SHORT_LABEL_MAP.get(id) ?? raw.replace(/_/g, ' '));
  }
  return labels;
}

export function buildAutoTradeLogSummary(params: {
  status: AutoTradeExecutionLog['status'];
  strategyTag: AutoTradeStrategyTag;
  side: 'Buy' | 'Sell';
  timeframe: SmcSentinelTimeframe;
  orderType?: 'Market' | 'Limit';
  entrySource?: string;
  ruleName?: string;
  matchedEvents?: string[];
  slSource?: string;
  reason?: string;
  simulated?: boolean;
}): string {
  const dirLabel = params.side === 'Buy' ? 'Bullish Long' : 'Bearish Short';
  const eventLabels = formatMatchedEventLabels(params.matchedEvents);
  const triggerParts: string[] = [];
  if (params.ruleName?.trim()) triggerParts.push(`"${params.ruleName.trim()}"`);
  if (eventLabels.length > 0) triggerParts.push(eventLabels.join(' + '));
  const triggerDesc = triggerParts.length > 0 ? triggerParts.join(' · ') : `${params.strategyTag} signal`;
  const entryDesc =
    params.orderType === 'Limit'
      ? `Limit${params.entrySource ? ` @ ${params.entrySource}` : ''}`
      : 'entry';

  if (params.simulated) {
    return `Manual ${params.timeframe} ${dirLabel} paper test on last closed candle${params.slSource ? ` · SL via ${params.slSource}` : ''}.`;
  }
  if (params.status === 'filled') {
    return `${params.timeframe} candle close confirmed ${triggerDesc} → ${dirLabel} ${entryDesc}${params.slSource ? `, SL via ${params.slSource}` : ''}.`;
  }
  if (params.status === 'skipped') {
    return `${params.timeframe} ${triggerDesc} (${dirLabel}) skipped: ${params.reason || 'rule filter'}.`;
  }
  return `${params.timeframe} ${triggerDesc} (${dirLabel}) failed: ${params.reason || 'execution error'}.`;
}

export const AUTO_TRADE_TIMEFRAMES: readonly SmcSentinelTimeframe[] = [
  '15m',
  '30m',
  '1H',
  '2H',
  '4H',
  '6H',
  '12H',
  '1D',
  '1W',
  'M',
] as const;

export const SMC_TF_TO_BYBIT_INTERVAL: Record<SmcSentinelTimeframe, BybitInterval> = {
  '15m': '15',
  '30m': '30',
  '1H': '60',
  '2H': '120',
  '4H': '240',
  '6H': '360',
  '12H': '720',
  '1D': 'D',
  '1W': 'W',
  M: 'M',
};

const INTERVAL_DURATION_MS: Record<BybitInterval, number> = {
  '1': 60_000,
  '3': 180_000,
  '5': 300_000,
  '15': 900_000,
  '30': 1_800_000,
  '60': 3_600_000,
  '120': 7_200_000,
  '240': 14_400_000,
  '360': 21_600_000,
  '720': 43_200_000,
  D: 86_400_000,
  W: 604_800_000,
  M: 2_592_000_000,
};

export interface AutoTradeConfig {
  enabled: boolean;
  platform: AutoTradePlatform;
  /** Individual arm switches keeping Paper, bybit_1, and bybit_2 completely independent. */
  armedAccounts: AutoTradeArmedAccounts;
  /** Routing rule used when BOTH bybit_1 and bybit_2 are armed simultaneously. */
  bybitRoutingMode: AutoTradeBybitRoutingMode;
  /** Target slot when bybitRoutingMode === 'PRIMARY_ONLY'. */
  bybitPrimaryAccount: BybitAccountSlot;
  strategyFocus: AutoTradeStrategyFocus;
  enabledEmaEvents: string[];
  enabledCsdEvents: string[];
  selectedRuleIds: string[];
  directionFilter: AutoTradeDirectionFilter;
  symbolScope: AutoTradeSymbolScope;
  timeframes: SmcSentinelTimeframe[];
  entryMode: 'candle_close';
  /** Number of closed candles before an unfilled auto-trade Limit order expires (default 6). */
  limitExpiryBars: number;
  cancelLimitOnTpHit: boolean;
  cancelLimitOnOppositeBreak: boolean;
  /** Auto-move SL to breakeven (+ fee buffer) once profit hits breakevenTriggerR. */
  breakevenEnabled: boolean;
  breakevenTriggerR: number;
  breakevenFeeBufferPct: number;
  riskMode: AutoTradeRiskMode;
  riskValue: number;
  leverage: number;
  maxConcurrentPositions: number;
  cooldownMinutes: number;
  /** Independent risk & position sizing per account (paper, bybit_1, bybit_2). */
  accountRisks: Record<AutoTradePlatform, AutoTradeAccountRiskConfig>;
  slMode: AutoTradeSlMode;
  swingBufferTicks: number;
  swingBufferPct: number;
  atrPeriod: number;
  atrMultiplier: number;
  tpMode: AutoTradeTpMode;
  fixedRrRatio: number;
  trailingActivationR: number;
  trailingCallbackMode: AutoTradeTrailingCallbackMode;
  trailingCallbackValue: number;
  trailingStepR: number;
  ignoreTestAlerts: boolean;
}

export interface AutoTradeExecutionLog {
  id: string;
  timestampMs: number;
  status: 'filled' | 'skipped' | 'error';
  platform: AutoTradePlatform;
  strategyTag: AutoTradeStrategyTag;
  symbol: string;
  timeframe: SmcSentinelTimeframe;
  side: 'Buy' | 'Sell';
  orderType?: 'Market' | 'Limit';
  entryPrice?: number;
  entrySource?: string;
  expiresAtMs?: number | null;
  breakevenTriggerPrice?: number | null;
  breakevenStopPrice?: number | null;
  stopLoss?: number;
  takeProfit?: number | null;
  priceScale?: number;
  tickSize?: number;
  slSource?: string;
  slDist?: number;
  slPct?: number;
  atrValue?: number | null;
  internalSwingLow?: number | null;
  internalSwingHigh?: number | null;
  qty?: number;
  notionalUsd?: number;
  marginUsd?: number;
  leverage?: number;
  riskUsd?: number;
  rewardUsd?: number | null;
  riskReward?: number | null;
  trailingSummary?: string;
  trailingActivationPrice?: number | null;
  trailingCallbackDist?: number | null;
  candleCloseMs?: number;
  alertTriggeredAtMs?: number;
  latencyMs?: number;
  matchedEvents?: string[];
  ruleName?: string;
  alertMessage?: string;
  summary?: string;
  reason: string;
  orderId?: string;
  simulated?: boolean;
}

export interface AutoTradeAlertMatch {
  matched: boolean;
  strategyTag: AutoTradeStrategyTag | null;
  matchedEvents: string[];
  side: 'Buy' | 'Sell' | null;
  symbols: string[];
  timeframe: SmcSentinelTimeframe | null;
  reason?: string;
}

export interface AutoTradeComputedSetup {
  valid: boolean;
  error?: string;
  symbol: string;
  interval: BybitInterval;
  side: 'Buy' | 'Sell';
  orderType: 'Market' | 'Limit';
  entryPrice: number;
  entrySource?: string;
  stopLoss: number;
  takeProfit: number | null;
  slSource: string;
  slDist: number;
  slPct: number;
  atrValue: number | null;
  internalSwingLow: number | null;
  internalSwingHigh: number | null;
  confirmedInternalSwingLow: number | null;
  confirmedInternalSwingHigh: number | null;
  qty: number;
  leverage: number;
  notionalUsd: number;
  marginUsd: number;
  riskUsd: number;
  estimatedFeesUsd?: number;
  rewardUsd: number | null;
  riskReward: number | null;
  trailingStop: PaperTrailingStopConfig | null;
  trailingSummary: string | null;
  breakevenTriggerPrice: number | null;
  breakevenStopPrice: number | null;
  expiresAtMs: number | null;
  candleTimeSec: number;
  candleCloseMs: number;
  priceScale: number;
  tickSize: number;
}

export function getArmedPlatforms(config: Pick<AutoTradeConfig, 'enabled' | 'platform' | 'armedAccounts'>): AutoTradePlatform[] {
  const armed = config.armedAccounts;
  const list: AutoTradePlatform[] = [];
  if (armed) {
    if (armed.paper) list.push('paper');
    if (armed.bybit_1) list.push('bybit_1');
    if (armed.bybit_2) list.push('bybit_2');
    return list;
  }
  return config.enabled ? [config.platform] : [];
}

export function getAccountRiskConfig(
  config: Pick<
    AutoTradeConfig,
    'riskMode' | 'riskValue' | 'leverage' | 'maxConcurrentPositions' | 'cooldownMinutes' | 'accountRisks'
  >,
  platform: AutoTradePlatform
): AutoTradeAccountRiskConfig {
  const custom = config.accountRisks?.[platform];
  if (custom) return custom;
  return {
    riskMode: config.riskMode,
    riskValue: config.riskValue,
    leverage: config.leverage,
    maxConcurrentPositions: config.maxConcurrentPositions,
    cooldownMinutes: config.cooldownMinutes,
  };
}

export function createDefaultAutoTradeConfig(): AutoTradeConfig {
  const paperRisk: AutoTradeAccountRiskConfig = {
    riskMode: 'risk_usd',
    riskValue: 50,
    leverage: 20,
    maxConcurrentPositions: 5,
    cooldownMinutes: 15,
  };
  const bybit1Risk: AutoTradeAccountRiskConfig = {
    riskMode: 'risk_usd',
    riskValue: 5,
    leverage: 20,
    maxConcurrentPositions: 3,
    cooldownMinutes: 15,
  };
  const bybit2Risk: AutoTradeAccountRiskConfig = {
    riskMode: 'risk_usd',
    riskValue: 50,
    leverage: 20,
    maxConcurrentPositions: 5,
    cooldownMinutes: 15,
  };
  return {
    enabled: false,
    platform: 'paper',
    armedAccounts: {
      paper: false,
      bybit_1: false,
      bybit_2: false,
    },
    bybitRoutingMode: 'ROTATE_ALTERNATING',
    bybitPrimaryAccount: 'bybit_1',
    strategyFocus: 'ema_csd',
    enabledEmaEvents: ['ema_rsi_trend', 'ema_bull', 'ema_bear'],
    enabledCsdEvents: ['cisd', 'cisd_after_sweep', 'internal_ob_tap_cisd', 'fib_zone_reversal'],
    selectedRuleIds: [],
    directionFilter: 'both',
    symbolScope: 'all',
    timeframes: ['15m', '1H', '4H'],
    entryMode: 'candle_close',
    limitExpiryBars: 6,
    cancelLimitOnTpHit: true,
    cancelLimitOnOppositeBreak: true,
    breakevenEnabled: true,
    breakevenTriggerR: 1,
    breakevenFeeBufferPct: 0.11,
    riskMode: paperRisk.riskMode,
    riskValue: paperRisk.riskValue,
    leverage: paperRisk.leverage,
    maxConcurrentPositions: paperRisk.maxConcurrentPositions,
    cooldownMinutes: paperRisk.cooldownMinutes,
    accountRisks: {
      paper: paperRisk,
      bybit_1: bybit1Risk,
      bybit_2: bybit2Risk,
    },
    slMode: 'internal_swing',
    swingBufferTicks: 5,
    swingBufferPct: 0.08,
    atrPeriod: 14,
    atrMultiplier: 1.5,
    tpMode: 'fixed_and_trailing',
    fixedRrRatio: 2,
    trailingActivationR: 2,
    trailingCallbackMode: 'r',
    trailingCallbackValue: 1,
    trailingStepR: 0.25,
    ignoreTestAlerts: true,
  };
}

function clampFinite(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function normalizeAutoTradeConfig(raw: unknown): AutoTradeConfig {
  const def = createDefaultAutoTradeConfig();
  if (!raw || typeof raw !== 'object') return def;
  const src = raw as Partial<AutoTradeConfig>;

  const platform: AutoTradePlatform =
    src.platform === 'bybit_1' || src.platform === 'bybit_2' || src.platform === 'paper'
      ? src.platform
      : def.platform;

  const rawArmed =
    src.armedAccounts && typeof src.armedAccounts === 'object'
      ? (src.armedAccounts as Partial<AutoTradeArmedAccounts>)
      : null;
  const explicitDisarm = src.enabled === false;
  const armedAccounts: AutoTradeArmedAccounts = explicitDisarm
    ? {
        paper: false,
        bybit_1: false,
        bybit_2: false,
      }
    : rawArmed
      ? {
          paper: Boolean(rawArmed.paper),
          bybit_1: Boolean(rawArmed.bybit_1),
          bybit_2: Boolean(rawArmed.bybit_2),
        }
      : {
          // Backward-compat migration from single legacy enabled/platform switch
          paper: Boolean(src.enabled) && platform === 'paper',
          bybit_1: Boolean(src.enabled) && platform === 'bybit_1',
          bybit_2: Boolean(src.enabled) && platform === 'bybit_2',
        };
  const anyArmed = armedAccounts.paper || armedAccounts.bybit_1 || armedAccounts.bybit_2;

  const bybitRoutingMode: AutoTradeBybitRoutingMode =
    src.bybitRoutingMode === 'ALLOW_BOTH_COPY' ||
    src.bybitRoutingMode === 'PRIMARY_ONLY' ||
    src.bybitRoutingMode === 'ROTATE_ALTERNATING'
      ? src.bybitRoutingMode
      : def.bybitRoutingMode;

  const bybitPrimaryAccount: BybitAccountSlot =
    src.bybitPrimaryAccount === 'bybit_2' ? 'bybit_2' : 'bybit_1';

  const strategyFocus: AutoTradeStrategyFocus =
    src.strategyFocus === 'ema' ||
    src.strategyFocus === 'csd' ||
    src.strategyFocus === 'rules' ||
    src.strategyFocus === 'ema_csd'
      ? src.strategyFocus
      : def.strategyFocus;

  const directionFilter: AutoTradeDirectionFilter =
    src.directionFilter === 'long' || src.directionFilter === 'short' || src.directionFilter === 'both'
      ? src.directionFilter
      : def.directionFilter;

  const symbolScope: AutoTradeSymbolScope =
    src.symbolScope === 'active' || src.symbolScope === 'all' ? src.symbolScope : def.symbolScope;

  const riskMode: AutoTradeRiskMode =
    src.riskMode === 'risk_usd' || src.riskMode === 'risk_pct' ? src.riskMode : def.riskMode;

  const slMode: AutoTradeSlMode =
    src.slMode === 'atr' || src.slMode === 'hybrid' || src.slMode === 'internal_swing'
      ? src.slMode
      : def.slMode;

  const tpMode: AutoTradeTpMode =
    src.tpMode === 'fixed_only' ||
    src.tpMode === 'trailing_only' ||
    src.tpMode === 'fixed_and_trailing'
      ? src.tpMode
      : def.tpMode;

  const trailingCallbackMode: AutoTradeTrailingCallbackMode =
    src.trailingCallbackMode === 'atr' || src.trailingCallbackMode === 'r'
      ? src.trailingCallbackMode
      : def.trailingCallbackMode;

  const validTfSet = new Set<string>(AUTO_TRADE_TIMEFRAMES);
  const rawTfs = Array.isArray(src.timeframes)
    ? src.timeframes.filter((t): t is SmcSentinelTimeframe => typeof t === 'string' && validTfSet.has(t))
    : def.timeframes;

  const enabledEmaEvents = Array.isArray(src.enabledEmaEvents)
    ? src.enabledEmaEvents.filter((id): id is string => typeof id === 'string' && EMA_EVENT_ID_SET.has(id))
    : def.enabledEmaEvents;

  const enabledCsdEvents = Array.isArray(src.enabledCsdEvents)
    ? src.enabledCsdEvents.filter((id): id is string => typeof id === 'string' && CSD_EVENT_ID_SET.has(id))
    : def.enabledCsdEvents;

  const selectedRuleIds = Array.isArray(src.selectedRuleIds)
    ? src.selectedRuleIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : def.selectedRuleIds;

  const hasFiniteField = (val: unknown): boolean =>
    (typeof val === 'number' && Number.isFinite(val)) ||
    (typeof val === 'string' && val.trim() !== '' && Number.isFinite(Number(val)));

  const normalizeAccountRisk = (
    rawAcc: unknown,
    fallback: AutoTradeAccountRiskConfig
  ): AutoTradeAccountRiskConfig => {
    const rec =
      rawAcc && typeof rawAcc === 'object'
        ? (rawAcc as Partial<AutoTradeAccountRiskConfig>)
        : {};
    const rm: AutoTradeRiskMode =
      rec.riskMode === 'risk_usd' || rec.riskMode === 'risk_pct'
        ? rec.riskMode
        : fallback.riskMode;
    return {
      riskMode: rm,
      riskValue: clampFinite(rec.riskValue, fallback.riskValue, 0.05, rm === 'risk_pct' ? 25 : 100_000),
      leverage: Math.round(clampFinite(rec.leverage, fallback.leverage, 1, 100)),
      maxConcurrentPositions: Math.round(
        clampFinite(rec.maxConcurrentPositions, fallback.maxConcurrentPositions, 1, 20)
      ),
      cooldownMinutes: Math.round(
        clampFinite(rec.cooldownMinutes, fallback.cooldownMinutes, 0, 1440)
      ),
    };
  };

  const rawAccountRisks =
    src.accountRisks && typeof src.accountRisks === 'object'
      ? (src.accountRisks as Partial<Record<AutoTradePlatform, unknown>>)
      : null;

  const inheritLegacyTopLevel = !rawAccountRisks;
  const hasLegacyRiskMode =
    inheritLegacyTopLevel && (src.riskMode === 'risk_usd' || src.riskMode === 'risk_pct');
  const hasLegacyRiskValue = inheritLegacyTopLevel && hasFiniteField(src.riskValue);
  const hasLegacyLeverage = inheritLegacyTopLevel && hasFiniteField(src.leverage);
  const hasLegacyMaxPositions = inheritLegacyTopLevel && hasFiniteField(src.maxConcurrentPositions);
  const hasLegacyCooldown = inheritLegacyTopLevel && hasFiniteField(src.cooldownMinutes);

  const buildAccountFallback = (slot: AutoTradePlatform): AutoTradeAccountRiskConfig => {
    const slotDef = def.accountRisks[slot];
    const rm: AutoTradeRiskMode = hasLegacyRiskMode
      ? (src.riskMode as AutoTradeRiskMode)
      : slotDef.riskMode;
    return {
      riskMode: rm,
      riskValue: hasLegacyRiskValue
        ? clampFinite(src.riskValue, slotDef.riskValue, 0.05, rm === 'risk_pct' ? 25 : 100_000)
        : slotDef.riskValue,
      leverage: hasLegacyLeverage
        ? Math.round(clampFinite(src.leverage, slotDef.leverage, 1, 100))
        : slotDef.leverage,
      maxConcurrentPositions: hasLegacyMaxPositions
        ? Math.round(clampFinite(src.maxConcurrentPositions, slotDef.maxConcurrentPositions, 1, 20))
        : slotDef.maxConcurrentPositions,
      cooldownMinutes: hasLegacyCooldown
        ? Math.round(clampFinite(src.cooldownMinutes, slotDef.cooldownMinutes, 0, 1440))
        : slotDef.cooldownMinutes,
    };
  };

  const accountRisks: Record<AutoTradePlatform, AutoTradeAccountRiskConfig> = {
    paper: normalizeAccountRisk(rawAccountRisks?.paper, buildAccountFallback('paper')),
    bybit_1: normalizeAccountRisk(rawAccountRisks?.bybit_1, buildAccountFallback('bybit_1')),
    bybit_2: normalizeAccountRisk(rawAccountRisks?.bybit_2, buildAccountFallback('bybit_2')),
  };
  const activeRisk = accountRisks[platform];

  return {
    enabled: anyArmed,
    platform,
    armedAccounts,
    bybitRoutingMode,
    bybitPrimaryAccount,
    strategyFocus,
    enabledEmaEvents: Array.from(new Set(enabledEmaEvents)),
    enabledCsdEvents: Array.from(new Set(enabledCsdEvents)),
    selectedRuleIds: Array.from(new Set(selectedRuleIds)),
    directionFilter,
    symbolScope,
    timeframes: rawTfs.length > 0 ? Array.from(new Set(rawTfs)) : [...def.timeframes],
    entryMode: 'candle_close',
    limitExpiryBars: Math.round(clampFinite(src.limitExpiryBars, def.limitExpiryBars, 1, 50)),
    cancelLimitOnTpHit:
      typeof src.cancelLimitOnTpHit === 'boolean'
        ? src.cancelLimitOnTpHit
        : def.cancelLimitOnTpHit,
    cancelLimitOnOppositeBreak:
      typeof src.cancelLimitOnOppositeBreak === 'boolean'
        ? src.cancelLimitOnOppositeBreak
        : def.cancelLimitOnOppositeBreak,
    breakevenEnabled:
      typeof src.breakevenEnabled === 'boolean' ? src.breakevenEnabled : def.breakevenEnabled,
    breakevenTriggerR: clampFinite(src.breakevenTriggerR, def.breakevenTriggerR, 0.25, 5),
    breakevenFeeBufferPct: clampFinite(
      src.breakevenFeeBufferPct,
      def.breakevenFeeBufferPct,
      0,
      1
    ),
    riskMode: activeRisk.riskMode,
    riskValue: activeRisk.riskValue,
    leverage: activeRisk.leverage,
    maxConcurrentPositions: activeRisk.maxConcurrentPositions,
    cooldownMinutes: activeRisk.cooldownMinutes,
    accountRisks,
    slMode,
    swingBufferTicks: Math.round(clampFinite(src.swingBufferTicks, def.swingBufferTicks, 0, 500)),
    swingBufferPct: clampFinite(src.swingBufferPct, def.swingBufferPct, 0, 5),
    atrPeriod: Math.round(clampFinite(src.atrPeriod, def.atrPeriod, 5, 50)),
    atrMultiplier: clampFinite(src.atrMultiplier, def.atrMultiplier, 0.25, 10),
    tpMode,
    fixedRrRatio: clampFinite(src.fixedRrRatio, def.fixedRrRatio, 0.5, 20),
    trailingActivationR: clampFinite(src.trailingActivationR, def.trailingActivationR, 0.25, 10),
    trailingCallbackMode,
    trailingCallbackValue: clampFinite(src.trailingCallbackValue, def.trailingCallbackValue, 0.1, 10),
    trailingStepR: clampFinite(src.trailingStepR, def.trailingStepR, 0, 2),
    ignoreTestAlerts: typeof src.ignoreTestAlerts === 'boolean' ? src.ignoreTestAlerts : def.ignoreTestAlerts,
  };
}

export function loadAutoTradeConfig(): AutoTradeConfig {
  if (typeof window === 'undefined') return createDefaultAutoTradeConfig();
  try {
    const raw = window.localStorage.getItem(AUTO_TRADE_CONFIG_STORAGE_KEY);
    if (!raw) return createDefaultAutoTradeConfig();
    return normalizeAutoTradeConfig(JSON.parse(raw));
  } catch {
    return createDefaultAutoTradeConfig();
  }
}

export function saveAutoTradeConfig(config: AutoTradeConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      AUTO_TRADE_CONFIG_STORAGE_KEY,
      JSON.stringify(normalizeAutoTradeConfig(config))
    );
  } catch {
    // ignore quota errors
  }
}

export function loadAutoTradeLogs(): AutoTradeExecutionLog[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(AUTO_TRADE_LOGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_AUTO_TRADE_LOGS) : [];
  } catch {
    return [];
  }
}

export function saveAutoTradeLogs(logs: AutoTradeExecutionLog[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      AUTO_TRADE_LOGS_STORAGE_KEY,
      JSON.stringify(logs.slice(0, MAX_AUTO_TRADE_LOGS))
    );
  } catch {
    // ignore quota errors
  }
}

export function appendAutoTradeLog(
  logs: AutoTradeExecutionLog[],
  entry: AutoTradeExecutionLog
): AutoTradeExecutionLog[] {
  return [entry, ...logs].slice(0, MAX_AUTO_TRADE_LOGS);
}

export function loadAutoTradeUpdatedAtMs(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = Number(window.localStorage.getItem(AUTO_TRADE_UPDATED_AT_KEY));
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
  } catch {
    return 0;
  }
}

export function saveAutoTradeUpdatedAtMs(updatedAtMs: number): void {
  if (typeof window === 'undefined') return;
  try {
    if (Number.isFinite(updatedAtMs) && updatedAtMs > 0) {
      window.localStorage.setItem(AUTO_TRADE_UPDATED_AT_KEY, String(Math.round(updatedAtMs)));
    }
  } catch {
    // ignore quota errors
  }
}

export function mergeAutoTradeLogs(
  local: AutoTradeExecutionLog[],
  remote: AutoTradeExecutionLog[]
): AutoTradeExecutionLog[] {
  const byId = new Map<string, AutoTradeExecutionLog>();
  for (const item of [...local, ...remote]) {
    if (!item || typeof item.id !== 'string' || !item.id) continue;
    if (!byId.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0))
    .slice(0, MAX_AUTO_TRADE_LOGS);
}

export function loadExecutedDedupKeys(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(AUTO_TRADE_DEDUP_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((s) => typeof s === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

export function saveExecutedDedupKeys(keys: Set<string>): void {
  if (typeof window === 'undefined') return;
  try {
    const arr = Array.from(keys).slice(-MAX_DEDUP_KEYS);
    window.localStorage.setItem(AUTO_TRADE_DEDUP_STORAGE_KEY, JSON.stringify(arr));
  } catch {
    // ignore quota errors
  }
}

export function normalizeAlertTimeframe(raw: string | undefined | null): SmcSentinelTimeframe | null {
  if (!raw) return null;
  const s = raw.trim();
  // Distinguish 1-minute ('1m') from 1-month ('1M') before case-folding.
  if (s === '1m') return null;
  const upper = s.toUpperCase();
  const map: Record<string, SmcSentinelTimeframe> = {
    '15': '15m',
    '15M': '15m',
    '30': '30m',
    '30M': '30m',
    '60': '1H',
    '1H': '1H',
    '120': '2H',
    '2H': '2H',
    '240': '4H',
    '4H': '4H',
    '360': '6H',
    '6H': '6H',
    '720': '12H',
    '12H': '12H',
    D: '1D',
    '1D': '1D',
    W: '1W',
    '1W': '1W',
    M: 'M',
    '1M': 'M',
  };
  return map[upper] ?? null;
}

export function mapTimeframeToBybitInterval(tf: SmcSentinelTimeframe): BybitInterval {
  return SMC_TF_TO_BYBIT_INTERVAL[tf] ?? '15';
}

export function mapBybitIntervalToSmcTf(interval: BybitInterval): SmcSentinelTimeframe | null {
  const entry = (Object.entries(SMC_TF_TO_BYBIT_INTERVAL) as Array<[SmcSentinelTimeframe, BybitInterval]>).find(
    ([, v]) => v === interval
  );
  return entry ? entry[0] : null;
}

export function getCandleCloseMs(openTimeSec: number, interval: BybitInterval): number {
  const openMs = Math.round(openTimeSec * 1000);
  if (interval === 'M') {
    const dt = new Date(openMs);
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth();
    return Date.UTC(m === 11 ? y + 1 : y, m === 11 ? 0 : m + 1, 1, 0, 0, 0, 0);
  }
  return openMs + (INTERVAL_DURATION_MS[interval] ?? 900_000);
}

/**
 * Strictly excludes the live unclosed forming candle so entries, ATR, and internal swing
 * high/low calculations never repaint on intrabar wicks.
 */
export function getClosedKlines(
  klines: BybitKline[],
  interval: BybitInterval,
  nowMs = Date.now()
): BybitKline[] {
  if (!Array.isArray(klines) || klines.length === 0) return [];
  const sorted = [...klines].sort((a, b) => a.time - b.time);
  const closed = sorted.filter((k) => getCandleCloseMs(k.time, interval) <= nowMs + 1_000);
  return closed;
}

export const MAX_FRESH_PAPER_TICK_AGE_MS = 15_000;

export function areKlinesFresh(
  klines: BybitKline[] | undefined,
  interval: BybitInterval,
  nowMs = Date.now()
): boolean {
  if (!Array.isArray(klines) || klines.length === 0) return false;
  let latestBar = klines[0];
  for (let i = 1; i < klines.length; i += 1) {
    if (klines[i].time > latestBar.time) {
      latestBar = klines[i];
    }
  }
  if (!latestBar || !Number.isFinite(latestBar.close) || latestBar.close <= 0) return false;
  const openMs =
    typeof latestBar.startTimeMs === 'number' && Number.isFinite(latestBar.startTimeMs)
      ? latestBar.startTimeMs
      : latestBar.time * 1000;
  if (!Number.isFinite(openMs) || openMs <= 0) return false;
  const intervalMs = INTERVAL_DURATION_MS[interval] ?? 900_000;
  return openMs <= nowMs + 60_000 && nowMs - openMs <= intervalMs * 2;
}

/**
 * Resolves a fresh fill price for paper auto-trades without ever reading stale
 * localStorage ticker caches. Prefers a recent live WS/REST sample, then a fresh
 * forming kline close, and finally the candle-close setup entry price.
 */
export function resolveFreshPaperFillPrice(params: {
  liveSample?: { price: number; receivedAtMs: number } | null;
  klines?: BybitKline[];
  interval: BybitInterval;
  setupEntryPrice: number;
  nowMs?: number;
  maxSampleAgeMs?: number;
}): number {
  const nowMs = params.nowMs ?? Date.now();
  const maxSampleAgeMs = params.maxSampleAgeMs ?? MAX_FRESH_PAPER_TICK_AGE_MS;
  const sample = params.liveSample;
  if (
    sample &&
    typeof sample.price === 'number' &&
    Number.isFinite(sample.price) &&
    sample.price > 0 &&
    typeof sample.receivedAtMs === 'number' &&
    Number.isFinite(sample.receivedAtMs) &&
    sample.receivedAtMs > 0 &&
    sample.receivedAtMs <= nowMs + 5_000 &&
    nowMs - sample.receivedAtMs <= maxSampleAgeMs
  ) {
    return sample.price;
  }

  if (areKlinesFresh(params.klines, params.interval, nowMs)) {
    const bars = params.klines!;
    let latestBar = bars[0];
    for (let i = 1; i < bars.length; i += 1) {
      if (bars[i].time > latestBar.time) {
        latestBar = bars[i];
      }
    }
    if (latestBar && Number.isFinite(latestBar.close) && latestBar.close > 0) {
      return latestBar.close;
    }
  }

  return Number.isFinite(params.setupEntryPrice) && params.setupEntryPrice > 0
    ? params.setupEntryPrice
    : 0;
}

/**
 * Ensures an auto-trade / test market fill never enters with a missing or already-crossed
 * protective stop loss or take profit bracket.
 */
export function isPaperFillBracketValid(params: {
  side: 'Buy' | 'Sell';
  fillPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
}): boolean {
  const { side, fillPrice, stopLoss, takeProfit } = params;
  if (!Number.isFinite(fillPrice) || fillPrice <= 0) return false;
  if (
    stopLoss === null ||
    !Number.isFinite(stopLoss) ||
    stopLoss <= 0 ||
    (side === 'Buy' ? stopLoss >= fillPrice : stopLoss <= fillPrice)
  ) {
    return false;
  }
  if (
    takeProfit !== null &&
    (!Number.isFinite(takeProfit) ||
      takeProfit <= 0 ||
      (side === 'Buy' ? takeProfit <= fillPrice : takeProfit >= fillPrice))
  ) {
    return false;
  }
  return true;
}

export function quantizePriceToTick(
  price: number,
  tickSize: number,
  mode: 'round' | 'floor' | 'ceil' = 'round'
): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  const safeTick = Number.isFinite(tickSize) && tickSize > 0 ? tickSize : 0.01;
  const decimals = deriveDecimalsFromTickSize(safeTick) ?? 2;
  const scaled = price / safeTick;
  const stepped =
    mode === 'floor'
      ? Math.floor(scaled + 1e-9)
      : mode === 'ceil'
        ? Math.ceil(scaled - 1e-9)
        : Math.round(scaled);
  return Number((stepped * safeTick).toFixed(Math.min(8, decimals)));
}

export function quantizeQtyToStep(qty: number, qtyStep: number, minOrderQty = 0): number {
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  const safeStep = Number.isFinite(qtyStep) && qtyStep > 0 ? qtyStep : 0.001;
  const decimals = Math.max(0, deriveDecimalsFromTickSize(safeStep) ?? 4);
  const floored = Math.floor(qty / safeStep + 1e-9) * safeStep;
  const rounded = Number(floored.toFixed(Math.min(8, decimals)));
  if (minOrderQty > 0 && rounded < minOrderQty) return 0;
  return rounded;
}

function inferDirectionFromAlert(log: AlertLogRecord): SmcDirection | null {
  if (log.direction === 'bullish' || log.direction === 'bearish') return log.direction;
  const hay = `${log.ruleName ?? ''} ${log.message ?? ''}`.toLowerCase();
  const hasBull = /\b(bull|bullish|long|cross up|ema200 up|rsi up)\b/.test(hay);
  const hasBear = /\b(bear|bearish|short|cross down|ema200 down|rsi down)\b/.test(hay);
  if (hasBull && !hasBear) return 'bullish';
  if (hasBear && !hasBull) return 'bearish';
  return null;
}

function inferEventsFromAlertText(log: AlertLogRecord): string[] {
  const events: string[] = [];
  if (Array.isArray(log.eventIds)) {
    for (const id of log.eventIds) {
      if (typeof id === 'string' && id.trim()) events.push(id.trim().toLowerCase());
    }
  }
  if (events.length > 0) return Array.from(new Set(events));

  const hay = `${log.ruleName ?? ''} ${log.message ?? ''}`.toLowerCase();
  if (hay.includes('cisd') && hay.includes('sweep')) events.push('cisd_after_sweep');
  else if (hay.includes('ob tap') && (hay.includes('cisd') || hay.includes('csd'))) events.push('internal_ob_tap_cisd');
  else if (hay.includes('fib') && (hay.includes('rev') || hay.includes('csd') || hay.includes('cisd'))) events.push('fib_zone_reversal');
  else if (hay.includes('cisd') || hay.includes('csd')) events.push('cisd');

  if (hay.includes('ema 20/50/200') || (hay.includes('ema') && hay.includes('rsi'))) events.push('ema_rsi_trend');
  else if (hay.includes('ema bull') || hay.includes('ema 20/200 bull')) events.push('ema_bull');
  else if (hay.includes('ema bear') || hay.includes('ema 20/200 bear')) events.push('ema_bear');
  else if (hay.includes('ema200 cross up') || hay.includes('ema cross up')) events.push('ema_cross_up');
  else if (hay.includes('ema200 cross down') || hay.includes('ema cross down')) events.push('ema_cross_down');
  else if (hay.includes('ema200 touch') || hay.includes('ema touch')) events.push('ema_touch');
  else if (hay.includes('price above ema 200') || hay.includes('above ema200')) events.push('ema_above_200');
  else if (hay.includes('price below ema 200') || hay.includes('below ema200')) events.push('ema_below_200');
  else if (hay.includes('price above ema 20 + ema 50') || hay.includes('above ema 20+50')) events.push('ema_above_20_50');
  else if (hay.includes('price below ema 20 + ema 50') || hay.includes('below ema 20+50')) events.push('ema_below_20_50');

  if (/\binternal\s+choch\b/.test(hay)) events.push('internal_choch');
  if (/\binternal\s+(?:1st|first)\s+bos\b|\b1st\s+bos\b/.test(hay)) events.push('internal_bos_first');

  return Array.from(new Set(events));
}

export function matchAlertToAutoTrade(
  log: AlertLogRecord,
  config: AutoTradeConfig,
  smcRules: SmcSentinelAlertRule[] = [],
  activeSymbol?: string
): AutoTradeAlertMatch {
  const empty = (reason: string): AutoTradeAlertMatch => ({
    matched: false,
    strategyTag: null,
    matchedEvents: [],
    side: null,
    symbols: [],
    timeframe: null,
    reason,
  });

  if (!config.enabled) return empty('Auto-trade is paused');
  if (config.ignoreTestAlerts && log.message?.startsWith('[TEST]')) {
    return empty('Test alert ignored');
  }

  const tf = normalizeAlertTimeframe(log.timeframe);
  if (!tf) return empty('Alert missing timeframe');
  if (!config.timeframes.includes(tf)) {
    return empty(`Timeframe ${tf} not selected`);
  }

  const dir = inferDirectionFromAlert(log);
  if (!dir) return empty('Neutral or ambiguous direction');
  const side: 'Buy' | 'Sell' = dir === 'bullish' ? 'Buy' : 'Sell';
  if (config.directionFilter === 'long' && side !== 'Buy') {
    return empty('Short signal filtered (Long only)');
  }
  if (config.directionFilter === 'short' && side !== 'Sell') {
    return empty('Long signal filtered (Short only)');
  }

  const rawSymbols =
    Array.isArray(log.symbols) && log.symbols.length > 0
      ? log.symbols
      : log.symbol
        ? [log.symbol]
        : [];
  const symbols = Array.from(
    new Set(rawSymbols.map((s) => s.trim().toUpperCase()).filter(Boolean))
  );
  const scopedSymbols =
    config.symbolScope === 'active' && activeSymbol
      ? symbols.filter((s) => s === activeSymbol.trim().toUpperCase())
      : symbols;

  if (scopedSymbols.length === 0) {
    return empty(
      config.symbolScope === 'active'
        ? `Pair not matching active chart (${activeSymbol ?? ''})`
        : 'No symbol in alert'
    );
  }

  const detectedEvents = inferEventsFromAlertText(log);
  const emaHit = detectedEvents.filter(
    (id) => EMA_EVENT_ID_SET.has(id) && config.enabledEmaEvents.includes(id)
  );
  const csdHit = detectedEvents.filter(
    (id) => CSD_EVENT_ID_SET.has(id) && config.enabledCsdEvents.includes(id)
  );

  if (config.strategyFocus === 'rules') {
    const selectedSet = new Set(config.selectedRuleIds);
    const ruleIds = Array.isArray(log.ruleIds) ? log.ruleIds : [];
    const matchedById = ruleIds.some((id) => selectedSet.has(id)) || selectedSet.has(log.alertId);
    const matchedByName =
      !matchedById &&
      Boolean(log.ruleName) &&
      smcRules.some(
        (r) =>
          selectedSet.has(r.id) &&
          r.name.trim().toLowerCase() === (log.ruleName ?? '').trim().toLowerCase()
      );
    if (!matchedById && !matchedByName) {
      return empty('Alert rule not selected in strategy rules');
    }
    const tag: AutoTradeStrategyTag =
      emaHit.length > 0 && csdHit.length > 0
        ? 'EMA+CSD'
        : emaHit.length > 0
          ? 'EMA'
          : csdHit.length > 0
            ? 'CSD'
            : 'RULE';
    return {
      matched: true,
      strategyTag: tag,
      matchedEvents: detectedEvents,
      side,
      symbols: scopedSymbols,
      timeframe: tf,
    };
  }

  const wantEma = config.strategyFocus === 'ema_csd' || config.strategyFocus === 'ema';
  const wantCsd = config.strategyFocus === 'ema_csd' || config.strategyFocus === 'csd';
  const matchedEma = wantEma ? emaHit : [];
  const matchedCsd = wantCsd ? csdHit : [];

  if (matchedEma.length === 0 && matchedCsd.length === 0) {
    const focusLabel =
      config.strategyFocus === 'ema' ? 'EMA' : config.strategyFocus === 'csd' ? 'CSD' : 'EMA/CSD';
    return empty(`Signal does not match active ${focusLabel} strategy events`);
  }

  const strategyTag: AutoTradeStrategyTag =
    matchedEma.length > 0 && matchedCsd.length > 0
      ? 'EMA+CSD'
      : matchedEma.length > 0
        ? 'EMA'
        : 'CSD';

  return {
    matched: true,
    strategyTag,
    matchedEvents: [...matchedEma, ...matchedCsd],
    side,
    symbols: scopedSymbols,
    timeframe: tf,
  };
}

export function buildAutoTradeDedupKey(params: {
  symbol: string;
  timeframe: SmcSentinelTimeframe;
  side: 'Buy' | 'Sell';
  closeTimeMs: number;
}): string {
  return `${params.symbol.toUpperCase()}|${params.timeframe}|${params.side}|${Math.round(params.closeTimeMs)}`;
}

export interface InternalStructureLimitEntry {
  orderType: 'Limit';
  entryPrice: number;
  entrySource: string;
  structureBreak: StructureBreak;
  fvg: FairValueGap | null;
}

export function isInternalStructureLimitEvent(matchedEvents?: readonly string[]): boolean {
  if (!Array.isArray(matchedEvents) || matchedEvents.length === 0) return false;
  for (const raw of matchedEvents) {
    const id = raw.trim().toLowerCase();
    if (id === 'internal_choch' || id === 'internal_bos_first') return true;
  }
  return false;
}

/**
 * Resolves a non-repainting Limit entry price strictly from closed candles for
 * internal CHoCH / internal 1st BOS auto-trades:
 * - Priority 1: nearest unmitigated FVG inside the internal swing leg
 *   (Long -> FVG top, Short -> FVG bottom/low).
 * - Priority 2: exact CHoCH / 1st BOS horizontal line price.
 */
export function resolveInternalStructureLimitEntry(params: {
  rawClosed: BybitKline[];
  side: 'Buy' | 'Sell';
  matchedEvents?: readonly string[];
  tickSize: number;
}): InternalStructureLimitEntry | null {
  const { rawClosed, side, matchedEvents, tickSize } = params;
  if (!isInternalStructureLimitEvent(matchedEvents) || rawClosed.length < 10) return null;

  const normalized = new Set(
    (matchedEvents ?? []).map((id) => id.trim().toLowerCase()).filter(Boolean)
  );
  const wantChoch = normalized.has('internal_choch');
  const wantFirstBos = normalized.has('internal_bos_first');
  const isLong = side === 'Buy';
  const targetDir: 'bull' | 'bear' = isLong ? 'bull' : 'bear';

  const analysis = computeSmcAnalysis(rawClosed, [], {
    mode: 'historical',
    swingLen: 50,
    internalLen: 5,
    fvgAuto: false,
  });

  const matchingBreaks = analysis.structureBreaks.filter((brk) => {
    if (brk.tier !== 'internal' || brk.direction !== targetDir) return false;
    if (wantChoch && brk.kind === 'CHoCH') return true;
    if (wantFirstBos && brk.kind === 'BOS' && brk.isFirstBos === true) return true;
    return false;
  });
  if (matchingBreaks.length === 0) return null;

  const lastClosed = rawClosed[rawClosed.length - 1];
  const minBreakBarIdx = Math.max(0, rawClosed.length - 5);

  const findBarIdxAtOrAfter = (timeSec: number): number => {
    for (let i = 0; i < rawClosed.length; i += 1) {
      if (rawClosed[i].time >= timeSec) return i;
    }
    return rawClosed.length - 1;
  };
  const findBarIdxAtOrBefore = (timeSec: number): number => {
    for (let i = rawClosed.length - 1; i >= 0; i -= 1) {
      if (rawClosed[i].time <= timeSec) return i;
    }
    return 0;
  };

  let chosenBreak: StructureBreak | null = null;
  for (let i = matchingBreaks.length - 1; i >= 0; i -= 1) {
    const brk = matchingBreaks[i];
    if (brk.endTime === lastClosed.time) {
      chosenBreak = brk;
      break;
    }
  }
  if (!chosenBreak) {
    for (let i = matchingBreaks.length - 1; i >= 0; i -= 1) {
      const brk = matchingBreaks[i];
      const brkIdx = findBarIdxAtOrBefore(brk.endTime);
      if (brkIdx >= minBreakBarIdx) {
        chosenBreak = brk;
        break;
      }
    }
  }
  if (!chosenBreak) return null;

  const pivotIdx = Math.min(findBarIdxAtOrAfter(chosenBreak.startTime), rawClosed.length - 1);
  const breakIdx = Math.max(pivotIdx, findBarIdxAtOrBefore(chosenBreak.endTime));

  let originIdx = pivotIdx;
  for (let i = pivotIdx + 1; i <= breakIdx; i += 1) {
    if (isLong) {
      if (rawClosed[i].low <= rawClosed[originIdx].low) originIdx = i;
    } else if (rawClosed[i].high >= rawClosed[originIdx].high) {
      originIdx = i;
    }
  }
  const originTime = rawClosed[originIdx].time;

  const swingFvgs = analysis.fvgs.filter(
    (fvg) =>
      fvg.mitigatedTime === null &&
      fvg.direction === targetDir &&
      fvg.startTime >= originTime &&
      fvg.startTime <= chosenBreak.endTime &&
      Number.isFinite(fvg.bottom) &&
      Number.isFinite(fvg.top) &&
      fvg.bottom > 0 &&
      fvg.top > fvg.bottom
  );

  if (swingFvgs.length > 0) {
    const chosenFvg = swingFvgs.reduce((best, cur) =>
      isLong ? (cur.top > best.top ? cur : best) : cur.bottom < best.bottom ? cur : best
    );
    const rawEntry = isLong ? chosenFvg.top : chosenFvg.bottom;
    const entryPrice = quantizePriceToTick(rawEntry, tickSize, isLong ? 'floor' : 'ceil');
    if (Number.isFinite(entryPrice) && entryPrice > 0) {
      return {
        orderType: 'Limit',
        entryPrice,
        entrySource: isLong ? 'FVG Top (Int. Swing)' : 'FVG Low (Int. Swing)',
        structureBreak: chosenBreak,
        fvg: chosenFvg,
      };
    }
  }

  const lineEntry = quantizePriceToTick(chosenBreak.price, tickSize, isLong ? 'floor' : 'ceil');
  if (!Number.isFinite(lineEntry) || lineEntry <= 0) return null;
  return {
    orderType: 'Limit',
    entryPrice: lineEntry,
    entrySource: chosenBreak.kind === 'CHoCH' ? 'Int. CHoCH Line' : 'Int. 1st BOS Line',
    structureBreak: chosenBreak,
    fvg: null,
  };
}

export function computeAutoTradeSetup(params: {
  symbol: string;
  interval: BybitInterval;
  klines: BybitKline[];
  side: 'Buy' | 'Sell';
  config: AutoTradeConfig;
  platform?: AutoTradePlatform;
  matchedEvents?: string[];
  accountBalanceUsd: number;
  availableMarginUsd?: number;
  roundTripFeeRate?: number;
  instrument?: Pick<BybitPerpInstrument, 'priceScale' | 'tickSize' | 'qtyStep' | 'minOrderQty' | 'maxLeverage'> | null;
  nowMs?: number;
  fallbackEntryPrice?: number;
}): AutoTradeComputedSetup {
  const {
    symbol,
    interval,
    klines,
    side,
    config,
    platform,
    matchedEvents,
    accountBalanceUsd,
    availableMarginUsd,
    roundTripFeeRate,
    instrument,
    nowMs = Date.now(),
    fallbackEntryPrice,
  } = params;

  const isLong = side === 'Buy';
  const rawClosed = getClosedKlines(klines, interval, nowMs);
  const priceScale = instrument?.priceScale ?? (fallbackEntryPrice && fallbackEntryPrice < 1 ? 5 : fallbackEntryPrice && fallbackEntryPrice < 100 ? 3 : 2);
  const tickSize =
    instrument?.tickSize && instrument.tickSize > 0
      ? instrument.tickSize
      : Math.pow(10, -priceScale);
  const qtyStep = instrument?.qtyStep && instrument.qtyStep > 0 ? instrument.qtyStep : 0.001;
  const minOrderQty = instrument?.minOrderQty && instrument.minOrderQty > 0 ? instrument.minOrderQty : qtyStep;
  const maxLev = instrument?.maxLeverage && instrument.maxLeverage > 0 ? instrument.maxLeverage : 100;
  const activeRiskCfg = platform ? getAccountRiskConfig(config, platform) : config;
  const effLeverage = Math.max(1, Math.min(activeRiskCfg.leverage, maxLev));

  const emptyErr = (error: string): AutoTradeComputedSetup => ({
    valid: false,
    error,
    symbol,
    interval,
    side,
    orderType: 'Market',
    entryPrice: fallbackEntryPrice ?? 0,
    entrySource: 'Candle Close',
    stopLoss: 0,
    takeProfit: null,
    slSource: '—',
    slDist: 0,
    slPct: 0,
    atrValue: null,
    internalSwingLow: null,
    internalSwingHigh: null,
    confirmedInternalSwingLow: null,
    confirmedInternalSwingHigh: null,
    qty: 0,
    leverage: effLeverage,
    notionalUsd: 0,
    marginUsd: 0,
    riskUsd: 0,
    estimatedFeesUsd: 0,
    rewardUsd: null,
    riskReward: null,
    trailingStop: null,
    trailingSummary: null,
    breakevenTriggerPrice: null,
    breakevenStopPrice: null,
    expiresAtMs: null,
    candleTimeSec: 0,
    candleCloseMs: 0,
    priceScale,
    tickSize,
  });

  if (rawClosed.length < 20) {
    return emptyErr(`Need at least 20 closed candles (${rawClosed.length} available)`);
  }

  const lastClosed = rawClosed[rawClosed.length - 1];
  const limitEntry = resolveInternalStructureLimitEntry({
    rawClosed,
    side,
    matchedEvents,
    tickSize,
  });
  const orderType: 'Market' | 'Limit' = limitEntry ? limitEntry.orderType : 'Market';
  const entrySource = limitEntry ? limitEntry.entrySource : 'Candle Close';
  const entryPrice = limitEntry
    ? limitEntry.entryPrice
    : quantizePriceToTick(lastClosed.close, tickSize, 'round');
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
    return emptyErr('Invalid closed candle close price');
  }

  // ATR on strictly closed bars
  const atrSeries = computeATR(rawClosed, config.atrPeriod);
  const atrRaw = atrSeries.length > 0 ? atrSeries[atrSeries.length - 1].value : null;
  const atrValue = atrRaw !== null && Number.isFinite(atrRaw) && atrRaw > 0 ? atrRaw : null;

  // Non-repainting internal swing high / low on strictly closed bars
  const extremes = extractLatestStructureExtremes(rawClosed, { swingLen: 50, internalLen: 5 });
  const intSwingLow = extremes.internalSwingLow ?? extremes.confirmedInternalSwingLow;
  const intSwingHigh = extremes.internalSwingHigh ?? extremes.confirmedInternalSwingHigh;

  const bufferFromTicks = config.swingBufferTicks * tickSize;
  const bufferFromPct = entryPrice * (config.swingBufferPct / 100);
  const swingBuffer = Math.max(bufferFromTicks, bufferFromPct);

  let swingSlRaw: number | null = null;
  if (isLong && intSwingLow !== null && intSwingLow < entryPrice) {
    swingSlRaw = intSwingLow - swingBuffer;
  } else if (!isLong && intSwingHigh !== null && intSwingHigh > entryPrice) {
    swingSlRaw = intSwingHigh + swingBuffer;
  }

  // Fallback to recent 5 closed candles low/high if structural swing is broken/on wrong side
  let fallbackBarSwing = false;
  if (swingSlRaw === null && (config.slMode === 'internal_swing' || config.slMode === 'hybrid')) {
    const lookback = rawClosed.slice(-5);
    const localExtreme = isLong
      ? Math.min(...lookback.map((c) => c.low))
      : Math.max(...lookback.map((c) => c.high));
    const candidate = isLong ? localExtreme - swingBuffer : localExtreme + swingBuffer;
    if ((isLong && candidate < entryPrice) || (!isLong && candidate > entryPrice)) {
      swingSlRaw = candidate;
      fallbackBarSwing = true;
    }
  }

  const atrSlDist = atrValue !== null ? atrValue * config.atrMultiplier : null;
  const atrSlRaw =
    atrSlDist !== null ? (isLong ? entryPrice - atrSlDist : entryPrice + atrSlDist) : null;

  let chosenSlRaw: number | null = null;
  let slSource = '—';

  if (config.slMode === 'atr') {
    if (atrSlRaw !== null && atrSlRaw > 0) {
      chosenSlRaw = atrSlRaw;
      slSource = `${config.atrMultiplier}× ATR(${config.atrPeriod})`;
    } else if (swingSlRaw !== null && swingSlRaw > 0) {
      chosenSlRaw = swingSlRaw;
      slSource = fallbackBarSwing ? '5-Bar Low/High (ATR n/a)' : 'Int. Swing (ATR n/a)';
    }
  } else if (config.slMode === 'internal_swing') {
    if (swingSlRaw !== null && swingSlRaw > 0) {
      chosenSlRaw = swingSlRaw;
      slSource = fallbackBarSwing
        ? `5-Bar ${isLong ? 'Low' : 'High'} + buf`
        : `Int. Swing ${isLong ? 'Low' : 'High'} + buf`;
    } else if (atrSlRaw !== null && atrSlRaw > 0) {
      chosenSlRaw = atrSlRaw;
      slSource = `${config.atrMultiplier}× ATR (Swing n/a)`;
    }
  } else {
    // hybrid: pick whichever SL is wider (more breathing room)
    if (swingSlRaw !== null && atrSlRaw !== null && swingSlRaw > 0 && atrSlRaw > 0) {
      const swingDist = Math.abs(entryPrice - swingSlRaw);
      const atrDist = Math.abs(entryPrice - atrSlRaw);
      if (atrDist >= swingDist) {
        chosenSlRaw = atrSlRaw;
        slSource = `Hybrid · ${config.atrMultiplier}× ATR`;
      } else {
        chosenSlRaw = swingSlRaw;
        slSource = `Hybrid · Int. ${isLong ? 'Low' : 'High'}`;
      }
    } else if (swingSlRaw !== null && swingSlRaw > 0) {
      chosenSlRaw = swingSlRaw;
      slSource = `Hybrid · Int. ${isLong ? 'Low' : 'High'}`;
    } else if (atrSlRaw !== null && atrSlRaw > 0) {
      chosenSlRaw = atrSlRaw;
      slSource = `Hybrid · ${config.atrMultiplier}× ATR`;
    }
  }

  if (chosenSlRaw === null || chosenSlRaw <= 0) {
    return emptyErr('Unable to compute valid protective Stop Loss');
  }

  const stopLoss = quantizePriceToTick(chosenSlRaw, tickSize, isLong ? 'floor' : 'ceil');
  if ((isLong && stopLoss >= entryPrice) || (!isLong && stopLoss <= entryPrice) || stopLoss <= 0) {
    return emptyErr('Computed Stop Loss is too close to entry after tick rounding');
  }

  const slDist = Math.abs(entryPrice - stopLoss);
  const slPct = (slDist / entryPrice) * 100;
  if (slPct < 0.02) {
    return emptyErr(`Stop Loss distance too tight (${slPct.toFixed(3)}%)`);
  }

  // Take Profit (Fixed R:R)
  const useFixedTp = config.tpMode === 'fixed_only' || config.tpMode === 'fixed_and_trailing';
  const rawTp = useFixedTp
    ? isLong
      ? entryPrice + slDist * config.fixedRrRatio
      : entryPrice - slDist * config.fixedRrRatio
    : null;
  const takeProfit =
    rawTp !== null && rawTp > 0
      ? quantizePriceToTick(rawTp, tickSize, isLong ? 'ceil' : 'floor')
      : null;

  // Trailing Stop Loss config (compatible with PaperTrailingStopConfig)
  const useTrailing = config.tpMode === 'trailing_only' || config.tpMode === 'fixed_and_trailing';
  let trailingStop: PaperTrailingStopConfig | null = null;
  let trailingSummary: string | null = null;

  if (useTrailing) {
    const rawCallbackDist =
      config.trailingCallbackMode === 'atr' && atrValue !== null
        ? atrValue * config.trailingCallbackValue
        : slDist * config.trailingCallbackValue;
    const callbackDist = Math.max(tickSize, quantizePriceToTick(rawCallbackDist, tickSize, 'round'));
    const rawActivation = isLong
      ? entryPrice + slDist * config.trailingActivationR
      : entryPrice - slDist * config.trailingActivationR;
    const activationPrice = quantizePriceToTick(rawActivation, tickSize, isLong ? 'ceil' : 'floor');
    const stepSize =
      config.trailingStepR > 0
        ? Math.max(tickSize, quantizePriceToTick(slDist * config.trailingStepR, tickSize, 'round'))
        : undefined;

    trailingStop = {
      callbackDist,
      activationPrice,
      ...(stepSize ? { stepSize } : {}),
      activated: false,
    };
    const cbUnit = config.trailingCallbackMode === 'atr' ? 'ATR' : 'R';
    trailingSummary = `Act +${config.trailingActivationR}R · Trail ${config.trailingCallbackValue}${cbUnit}`;
  }

  // Risk-first position sizing (accounts for estimated round-trip taker fees so tight SLs never overrun risk budget)
  const safeBalance = Number.isFinite(accountBalanceUsd) && accountBalanceUsd > 0 ? accountBalanceUsd : 0;
  const safeAvailableMargin =
    typeof availableMarginUsd === 'number' &&
    Number.isFinite(availableMarginUsd) &&
    availableMarginUsd >= 0
      ? availableMarginUsd
      : safeBalance;
  const feeRate =
    typeof roundTripFeeRate === 'number' &&
    Number.isFinite(roundTripFeeRate) &&
    roundTripFeeRate >= 0
      ? roundTripFeeRate
      : DEFAULT_AUTO_TRADE_FEE_RATE;
  const targetRiskUsd =
    activeRiskCfg.riskMode === 'risk_pct'
      ? (safeBalance * Math.max(0, activeRiskCfg.riskValue)) / 100
      : Math.max(0, activeRiskCfg.riskValue);
  const feePerUnit = entryPrice * feeRate;
  const effectiveSlDist = slDist + feePerUnit;
  const rawUnits = safeBalance > 0 && targetRiskUsd > 0 && effectiveSlDist > 0 ? targetRiskUsd / effectiveSlDist : 0;

  const qty = quantizeQtyToStep(rawUnits, qtyStep, minOrderQty);
  const notionalUsd = qty * entryPrice;
  const marginUsd = effLeverage > 0 ? notionalUsd / effLeverage : notionalUsd;
  const riskUsd = qty * slDist;
  const estimatedFeesUsd = qty * feePerUnit;
  const rewardUsd = takeProfit !== null ? qty * Math.abs(takeProfit - entryPrice) : null;
  const riskReward = takeProfit !== null && slDist > 0 ? Math.abs(takeProfit - entryPrice) / slDist : null;

  // Auto-breakeven at breakevenTriggerR (+ round-trip fee buffer)
  let breakevenTriggerPrice: number | null = null;
  let breakevenStopPrice: number | null = null;
  if (config.breakevenEnabled && slDist > 0) {
    const triggerR = Math.max(0.25, config.breakevenTriggerR || 1);
    const feeBufPct = Math.max(0, config.breakevenFeeBufferPct ?? 0.11);
    const feeBufDist = entryPrice * (feeBufPct / 100);
    const rawTrigger = isLong ? entryPrice + slDist * triggerR : entryPrice - slDist * triggerR;
    const rawBeStop = isLong ? entryPrice + feeBufDist : entryPrice - feeBufDist;
    const qTrig = quantizePriceToTick(rawTrigger, tickSize, isLong ? 'ceil' : 'floor');
    const qBeStop = quantizePriceToTick(rawBeStop, tickSize, isLong ? 'ceil' : 'floor');
    if (
      qTrig > 0 &&
      qBeStop > 0 &&
      (isLong ? qTrig > qBeStop && qBeStop >= entryPrice : qTrig < qBeStop && qBeStop <= entryPrice)
    ) {
      breakevenTriggerPrice = qTrig;
      breakevenStopPrice = qBeStop;
    }
  }

  const candleCloseMs = getCandleCloseMs(lastClosed.time, interval);
  const tfMs = INTERVAL_DURATION_MS[interval] ?? 900_000;
  const expiresAtMs =
    orderType === 'Limit'
      ? Math.max(nowMs, candleCloseMs) + Math.max(1, Math.round(config.limitExpiryBars || 6)) * tfMs
      : null;

  const baseResult: AutoTradeComputedSetup = {
    valid: true,
    symbol,
    interval,
    side,
    orderType,
    entryPrice,
    entrySource,
    stopLoss,
    takeProfit,
    slSource,
    slDist,
    slPct,
    atrValue,
    internalSwingLow: intSwingLow,
    internalSwingHigh: intSwingHigh,
    confirmedInternalSwingLow: extremes.confirmedInternalSwingLow,
    confirmedInternalSwingHigh: extremes.confirmedInternalSwingHigh,
    qty,
    leverage: effLeverage,
    notionalUsd,
    marginUsd,
    riskUsd,
    estimatedFeesUsd,
    rewardUsd,
    riskReward,
    trailingStop,
    trailingSummary,
    breakevenTriggerPrice,
    breakevenStopPrice,
    expiresAtMs,
    candleTimeSec: lastClosed.time,
    candleCloseMs,
    priceScale,
    tickSize,
  };

  if (safeBalance <= 0) {
    return { ...baseResult, valid: false, error: 'Account balance is $0.00' };
  }
  if (qty <= 0) {
    return { ...baseResult, valid: false, error: `Size below min order qty (${minOrderQty})` };
  }
  if (marginUsd > safeAvailableMargin * 0.99) {
    return {
      ...baseResult,
      valid: false,
      error: `Required margin ($${marginUsd.toFixed(2)}) exceeds available margin ($${safeAvailableMargin.toFixed(2)})`,
    };
  }

  return baseResult;
}

export interface AutoTradePositionDrawing {
  id: string;
  type: 'longposition' | 'shortposition';
  paneId: 'price';
  anchors: Array<{ time: number; price: number }>;
  style: {
    lineColor: string;
    lineWidth: number;
    lineStyle: 'solid';
  };
  text?: {
    value: string;
    size: 'small' | 'normal';
    hAlign: 'left' | 'center' | 'right';
    vAlign: 'top' | 'middle' | 'bottom';
  };
  locked: boolean;
  visible: boolean;
  zIndex: number;
  createdAt: number;
  props: {
    accountBalance: number;
    riskPercent: number;
    profitColor: string;
    lossColor: string;
  };
}

export function getSmcTimeframeDurationMs(tf: SmcSentinelTimeframe): number {
  const interval = mapTimeframeToBybitInterval(tf);
  return INTERVAL_DURATION_MS[interval] ?? 900_000;
}

/**
 * Builds a deterministic Vela Long/Short Position drawing spanning exactly
 * `candlesWidth` candles (default 10) of the timeframe whose alert triggered the trade.
 * Vela anchor timestamps are in milliseconds and ordered [entry, stop, target].
 */
export const AUTO_TRADE_BACKFILLED_DRAWINGS_KEY = 'sentinel_auto_trade_backfilled_drawings_v1';

export function buildAutoTradePositionDrawing(params: {
  symbol: string;
  timeframe: SmcSentinelTimeframe;
  side: 'Buy' | 'Sell';
  entryPrice: number;
  stopLoss: number;
  takeProfit: number | null;
  candleTimeSec?: number;
  candleCloseMs?: number;
  candlesWidth?: number;
  accountBalanceUsd?: number;
  riskPercent?: number;
  label?: string;
  zIndex?: number;
  createdAtMs?: number;
  platform?: AutoTradePlatform;
}): AutoTradePositionDrawing | null {
  const cleanSymbol = params.symbol.trim().toUpperCase();
  const entry = params.entryPrice;
  const rawStop = params.stopLoss;
  if (
    !cleanSymbol ||
    !Number.isFinite(entry) ||
    entry <= 0 ||
    !Number.isFinite(rawStop) ||
    rawStop <= 0
  ) {
    return null;
  }

  const tfDurationMs = getSmcTimeframeDurationMs(params.timeframe);
  const candlesWidth =
    typeof params.candlesWidth === 'number' && Number.isFinite(params.candlesWidth) && params.candlesWidth > 0
      ? Math.round(params.candlesWidth)
      : 10;
  const createdAt =
    typeof params.createdAtMs === 'number' && Number.isFinite(params.createdAtMs) && params.createdAtMs > 0
      ? Math.round(params.createdAtMs)
      : Date.now();

  const rawStartMs =
    typeof params.candleTimeSec === 'number' && Number.isFinite(params.candleTimeSec) && params.candleTimeSec > 0
      ? Math.round(params.candleTimeSec * 1000)
      : typeof params.candleCloseMs === 'number' && Number.isFinite(params.candleCloseMs) && params.candleCloseMs > 0
        ? Math.round(params.candleCloseMs - tfDurationMs)
        : createdAt;
  const startTimeMs = rawStartMs;
  const endTimeMs = startTimeMs + candlesWidth * tfDurationMs;

  const isLong = params.side === 'Buy';
  const minGap = Math.max(Math.abs(entry) * 0.0002, 1e-8);
  const stopPrice = isLong
    ? Math.min(rawStop, entry - minGap)
    : Math.max(rawStop, entry + minGap);
  const riskDist = Math.max(Math.abs(entry - stopPrice), minGap);
  const fallbackTarget = isLong ? entry + riskDist * 2 : entry - riskDist * 2;
  const rawTarget =
    typeof params.takeProfit === 'number' && Number.isFinite(params.takeProfit) && params.takeProfit > 0
      ? params.takeProfit
      : fallbackTarget;
  const targetPrice = isLong
    ? Math.max(rawTarget, entry + minGap)
    : Math.min(rawTarget, entry - minGap);

  const safeBalance =
    typeof params.accountBalanceUsd === 'number' &&
    Number.isFinite(params.accountBalanceUsd) &&
    params.accountBalanceUsd > 0
      ? Number(params.accountBalanceUsd.toFixed(2))
      : 10_000;
  const safeRiskPct =
    typeof params.riskPercent === 'number' &&
    Number.isFinite(params.riskPercent) &&
    params.riskPercent > 0
      ? Number(params.riskPercent.toFixed(2))
      : 1;

  const baseId = `auto-pos-${cleanSymbol}-${params.timeframe}-${isLong ? 'long' : 'short'}-${Math.round(startTimeMs)}`;
  const id = params.platform ? `${baseId}-${params.platform}` : baseId;

  return {
    id,
    type: isLong ? 'longposition' : 'shortposition',
    paneId: 'price',
    anchors: [
      { time: startTimeMs, price: entry },
      { time: endTimeMs, price: stopPrice },
      { time: endTimeMs, price: targetPrice },
    ],
    style: {
      lineColor: isLong ? '#10b981' : '#f43f5e',
      lineWidth: 2,
      lineStyle: 'solid',
    },
    ...(params.label?.trim()
      ? {
          text: {
            value: params.label.trim(),
            size: 'small' as const,
            hAlign: 'left' as const,
            vAlign: 'top' as const,
          },
        }
      : {}),
    locked: false,
    visible: true,
    zIndex:
      typeof params.zIndex === 'number' && Number.isFinite(params.zIndex)
        ? params.zIndex
        : 100,
    createdAt,
    props: {
      accountBalance: safeBalance,
      riskPercent: safeRiskPct,
      profitColor: '#2962FF',
      lossColor: '#787B86',
    },
  };
}

const AUTO_POS_PLATFORM_SUFFIX_RE = /-(paper|bybit_1|bybit_2)$/;

/**
 * Strips any legacy platform suffix (`-paper`, `-bybit_1`, `-bybit_2`) from an `auto-pos-*`
 * drawing ID so duplicate boxes created by multi-account auto-trades share one canonical key.
 */
export function getAutoTradePositionDrawingBaseId(id: string): string | null {
  if (typeof id !== 'string' || !id.startsWith('auto-pos-')) return null;
  return id.replace(AUTO_POS_PLATFORM_SUFFIX_RE, '');
}

/**
 * Collapses duplicate auto-trade position drawings that share the same setup base ID
 * (`auto-pos-<SYMBOL>-<TF>-<side>-<candleStartMs>`) down to one drawing while leaving
 * all manual drawings untouched. Preference order: canonical un-suffixed > bybit_1 > bybit_2 > paper.
 */
export function dedupeAutoTradePositionDrawings<
  T extends { id?: unknown } | null | undefined,
>(drawings: readonly T[]): { drawings: T[]; removedCount: number } {
  const rank = (id: string): number => {
    if (!AUTO_POS_PLATFORM_SUFFIX_RE.test(id)) return 4;
    if (id.endsWith('-bybit_1')) return 3;
    if (id.endsWith('-bybit_2')) return 2;
    return 1;
  };
  const chosenIndexByBase = new Map<string, number>();
  const dropIndices = new Set<number>();

  for (let i = 0; i < drawings.length; i++) {
    const d = drawings[i];
    if (!d || typeof d.id !== 'string') continue;
    const baseId = getAutoTradePositionDrawingBaseId(d.id);
    if (!baseId) continue;

    const prevIdx = chosenIndexByBase.get(baseId);
    if (prevIdx === undefined) {
      chosenIndexByBase.set(baseId, i);
      continue;
    }
    const prevId = String((drawings[prevIdx] as { id?: unknown })?.id ?? '');
    if (rank(d.id) > rank(prevId)) {
      dropIndices.add(prevIdx);
      chosenIndexByBase.set(baseId, i);
    } else {
      dropIndices.add(i);
    }
  }

  if (dropIndices.size === 0) {
    return { drawings: drawings as T[], removedCount: 0 };
  }
  return {
    drawings: drawings.filter((_, idx) => !dropIndices.has(idx)),
    removedCount: dropIndices.size,
  };
}

/**
 * Checks whether an existing symbol drawings list already contains an auto-trade
 * position box for the same setup (symbol + timeframe + side + candle), across
 * canonical un-suffixed IDs and legacy `-paper`/`-bybit_1`/`-bybit_2` IDs.
 */
export function hasMatchingAutoTradePositionDrawing(
  existingDrawings: ReadonlyArray<{ id?: unknown; text?: { value?: unknown } } | null | undefined>,
  targetId: string,
  _platform?: AutoTradePlatform
): boolean {
  const targetBaseId = getAutoTradePositionDrawingBaseId(targetId) ?? targetId;

  for (const d of existingDrawings) {
    if (!d || typeof d.id !== 'string') continue;
    if (d.id === targetId || d.id === targetBaseId) return true;
    const existingBaseId = getAutoTradePositionDrawingBaseId(d.id);
    if (existingBaseId && existingBaseId === targetBaseId) return true;
  }
  return false;
}

export function loadBackfilledAutoTradeDrawingIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(AUTO_TRADE_BACKFILLED_DRAWINGS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === 'string' && item.length > 0));
  } catch {
    return new Set();
  }
}

export function saveBackfilledAutoTradeDrawingIds(ids: ReadonlySet<string>): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = Array.from(ids).slice(-400);
    window.localStorage.setItem(AUTO_TRADE_BACKFILLED_DRAWINGS_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Deterministically builds missing Vela Long/Short position drawings from synced filled
 * auto-trade logs (covering paper, bybit_1, and bybit_2). Respects per-symbol deletion
 * tombstones and caller-supplied seen/reconciled IDs so intentional deletions are preserved.
 */
export function buildMissingAutoTradeDrawingsFromLogs(params: {
  logs: readonly AutoTradeExecutionLog[];
  existingBySymbol: Record<
    string,
    {
      drawings?: ReadonlyArray<{ id?: unknown; zIndex?: unknown; text?: { value?: unknown } } | null | undefined>;
      deletedAtMs?: number;
    }
  >;
  reconciledIds?: ReadonlySet<string>;
  fallbackAccountBalanceUsd?: Partial<Record<AutoTradePlatform, number>>;
}): {
  additionsBySymbol: Record<string, AutoTradePositionDrawing[]>;
  seenIds: string[];
} {
  const additionsBySymbol: Record<string, AutoTradePositionDrawing[]> = {};
  const seenIds: string[] = [];
  const nextZBySymbol = new Map<string, number>();

  for (const log of params.logs) {
    if (!log || log.status !== 'filled') continue;
    const cleanSym = typeof log.symbol === 'string' ? log.symbol.trim().toUpperCase() : '';
    if (!cleanSym) continue;
    if (
      typeof log.entryPrice !== 'number' ||
      !Number.isFinite(log.entryPrice) ||
      log.entryPrice <= 0 ||
      typeof log.stopLoss !== 'number' ||
      !Number.isFinite(log.stopLoss) ||
      log.stopLoss <= 0
    ) {
      continue;
    }

    const platform: AutoTradePlatform =
      log.platform === 'bybit_1' || log.platform === 'bybit_2' ? log.platform : 'paper';
    const existingEntry = params.existingBySymbol[cleanSym];
    const tombstoneMs =
      typeof existingEntry?.deletedAtMs === 'number' && Number.isFinite(existingEntry.deletedAtMs)
        ? existingEntry.deletedAtMs
        : 0;
    const logTs =
      typeof log.timestampMs === 'number' && Number.isFinite(log.timestampMs)
        ? log.timestampMs
        : 0;

    if (tombstoneMs > 0 && logTs > 0 && tombstoneMs >= logTs) {
      continue;
    }

    const existingDrawings = Array.isArray(existingEntry?.drawings) ? existingEntry.drawings : [];
    const pendingForSymbol = additionsBySymbol[cleanSym] ?? [];
    const combinedExisting =
      pendingForSymbol.length > 0 ? [...existingDrawings, ...pendingForSymbol] : existingDrawings;

    const existingMaxZ = nextZBySymbol.get(cleanSym);
    const maxZ: number =
      existingMaxZ !== undefined
        ? existingMaxZ
        : existingDrawings.reduce(
            (acc, d) =>
              typeof d?.zIndex === 'number' && Number.isFinite(d.zIndex)
                ? Math.max(acc, d.zIndex)
                : acc,
            0
          );

    const fallbackBal =
      params.fallbackAccountBalanceUsd?.[platform] ?? (platform === 'bybit_1' ? 1_000 : 10_000);
    const riskPct =
      typeof log.riskUsd === 'number' &&
      Number.isFinite(log.riskUsd) &&
      log.riskUsd > 0 &&
      fallbackBal > 0
        ? Math.max(0.05, Math.min(25, (log.riskUsd / fallbackBal) * 100))
        : 1;

    const drawing = buildAutoTradePositionDrawing({
      symbol: cleanSym,
      timeframe: log.timeframe,
      side: log.side,
      entryPrice: log.entryPrice,
      stopLoss: log.stopLoss,
      takeProfit: typeof log.takeProfit === 'number' ? log.takeProfit : null,
      candleCloseMs: log.candleCloseMs,
      candlesWidth: 10,
      accountBalanceUsd: fallbackBal,
      riskPercent: riskPct,
      label: `AUTO ${log.timeframe} ${log.side === 'Buy' ? 'LONG' : 'SHORT'}`,
      zIndex: maxZ + 1,
      createdAtMs: logTs || Date.now(),
    });
    if (!drawing) continue;

    if (
      params.reconciledIds &&
      (params.reconciledIds.has(drawing.id) ||
        params.reconciledIds.has(`${drawing.id}-paper`) ||
        params.reconciledIds.has(`${drawing.id}-bybit_1`) ||
        params.reconciledIds.has(`${drawing.id}-bybit_2`))
    ) {
      continue;
    }
    if (hasMatchingAutoTradePositionDrawing(combinedExisting, drawing.id)) {
      seenIds.push(drawing.id);
      continue;
    }

    nextZBySymbol.set(cleanSym, maxZ + 1);
    pendingForSymbol.push(drawing);
    additionsBySymbol[cleanSym] = pendingForSymbol;
    seenIds.push(drawing.id);
  }

  return { additionsBySymbol, seenIds };
}

/**
 * Signed distance from current price to a resting Limit entry price in percent.
 * Positive means price still needs to retrace toward the Limit order to fill.
 */
export function computeLimitFillDistancePct(params: {
  side: 'Buy' | 'Sell';
  entryPrice: number;
  livePrice: number;
}): number | null {
  const { side, entryPrice, livePrice } = params;
  if (
    !Number.isFinite(entryPrice) ||
    entryPrice <= 0 ||
    !Number.isFinite(livePrice) ||
    livePrice <= 0
  ) {
    return null;
  }
  const rawPct =
    side === 'Buy'
      ? ((livePrice - entryPrice) / livePrice) * 100
      : ((entryPrice - livePrice) / livePrice) * 100;
  return Number.isFinite(rawPct) ? rawPct : null;
}

export type LimitCancellationReason =
  | 'expired'
  | 'tp_hit_before_fill'
  | 'opposite_structure_break';

/**
 * Evaluates whether an unfilled auto-trade Limit order should be cancelled:
 * - Expired past `expiresAtMs`
 * - Target (`takeProfit`) reached before fill
 * - Opposite internal CHoCH or BOS confirmed on a closed candle after order placement
 */
export function evaluatePendingStructureLimitCancellation(params: {
  side: 'Buy' | 'Sell';
  entryPrice: number;
  takeProfit: number | null;
  createdAtMs: number;
  expiresAtMs?: number | null;
  cancelOnTpHit?: boolean;
  cancelOnOppositeBreak?: boolean;
  livePrice?: number;
  klines?: BybitKline[];
  interval?: BybitInterval;
  nowMs?: number;
}): { cancel: boolean; reason: LimitCancellationReason | null } {
  const nowMs = params.nowMs ?? Date.now();
  if (
    typeof params.expiresAtMs === 'number' &&
    Number.isFinite(params.expiresAtMs) &&
    params.expiresAtMs > 0 &&
    nowMs >= params.expiresAtMs
  ) {
    return { cancel: true, reason: 'expired' };
  }

  if (
    params.cancelOnTpHit !== false &&
    typeof params.takeProfit === 'number' &&
    Number.isFinite(params.takeProfit) &&
    params.takeProfit > 0 &&
    typeof params.livePrice === 'number' &&
    Number.isFinite(params.livePrice) &&
    params.livePrice > 0
  ) {
    const hitTpBeforeFill =
      params.side === 'Buy'
        ? params.livePrice >= params.takeProfit
        : params.livePrice <= params.takeProfit;
    if (hitTpBeforeFill) {
      return { cancel: true, reason: 'tp_hit_before_fill' };
    }
  }

  if (
    params.cancelOnOppositeBreak !== false &&
    Array.isArray(params.klines) &&
    params.klines.length >= 20 &&
    params.interval
  ) {
    const closed = getClosedKlines(params.klines, params.interval, nowMs);
    if (closed.length >= 20) {
      const oppDir: 'bull' | 'bear' = params.side === 'Buy' ? 'bear' : 'bull';
      const createdAtSec = Math.floor(params.createdAtMs / 1000);
      const analysis = computeSmcAnalysis(closed, [], {
        mode: 'historical',
        swingLen: 50,
        internalLen: 5,
        fvgAuto: false,
      });
      const hasOppBreak = analysis.structureBreaks.some(
        (brk) =>
          brk.tier === 'internal' &&
          brk.direction === oppDir &&
          brk.endTime > createdAtSec
      );
      if (hasOppBreak) {
        return { cancel: true, reason: 'opposite_structure_break' };
      }
    }
  }

  return { cancel: false, reason: null };
}



