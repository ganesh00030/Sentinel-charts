import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Maximize2,
  Play,
  Power,
  RotateCcw,
  Save,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
  Zap,
} from 'lucide-react';
import { PropFirmGuardPanel } from './PropFirmGuardPanel';
import {
  BYBIT_ACCOUNT_SLOTS,
  DEFAULT_BYBIT_ACCOUNT_NAMES,
  type BybitAccountSlot,
  type BybitInterval,
  type BybitKline,
  type BybitPerpInstrument,
  type BybitTradeDashboard,
  type BybitTradeStatus,
  type SmcSentinelAlertRule,
  type SmcSentinelTimeframe,
} from '../../shared/types';
import {
  AUTO_TRADE_TIMEFRAMES,
  CSD_STRATEGY_EVENTS,
  EMA_STRATEGY_EVENTS,
  buildAutoTradeLogSummary,
  computeAutoTradeSetup,
  computeLimitFillDistancePct,
  formatMatchedEventLabels,
  getAccountRiskConfig,
  getArmedPlatforms,
  mapBybitIntervalToSmcTf,
  type AutoTradeAccountRiskConfig,
  type AutoTradeArmedAccounts,
  type AutoTradeBybitRoutingMode,
  type AutoTradeComputedSetup,
  type AutoTradeConfig,
  type AutoTradeExecutionLog,
  type AutoTradePlatform,
  type AutoTradeSlMode,
  type AutoTradeStrategyFocus,
  type AutoTradeTpMode,
} from '../lib/autoTradeEngine';
import { updatePropGuardRouting } from '../lib/api';
import { formatPrice } from '../lib/format';
import { triggerHaptic } from '../lib/nativeBridge';
import { BybitLogoIcon, SentinelBotLogo } from './SentinelLogoIcon';

interface AutoTradePanelProps {
  symbol: string;
  interval: BybitInterval;
  klines: BybitKline[];
  instrument?: BybitPerpInstrument | null;
  livePrice?: number;
  config: AutoTradeConfig;
  onChangeConfig: (next: AutoTradeConfig) => void;
  logs: AutoTradeExecutionLog[];
  onClearLogs: () => void;
  smcRules: SmcSentinelAlertRule[];
  paperBalanceUsd: number;
  paperOpenPositionsCount: number;
  bybitAccountNames?: Record<BybitAccountSlot, string>;
  bybitStatuses?: Partial<Record<BybitAccountSlot, BybitTradeStatus | null>>;
  bybitDashboards?: Partial<Record<BybitAccountSlot, BybitTradeDashboard | null>>;
  instrumentsBySymbol?: Map<string, BybitPerpInstrument>;
  onSelectSymbol?: (symbol: string) => void;
  onExecuteManualPaperTest?: (setup: AutoTradeComputedSetup) => void;
  compact?: boolean;
  fullscreenDesktop?: boolean;
  syncStatus?: 'idle' | 'syncing' | 'synced' | 'retrying';
  onClose?: () => void;
}

type ArmPresetId = 'off' | 'paper' | 'bybit_1' | 'bybit_2' | 'both_bybit' | 'all';

const ALL_PLATFORMS: readonly AutoTradePlatform[] = ['paper', ...BYBIT_ACCOUNT_SLOTS];

function SurfaceCard({
  title,
  icon,
  rightSlot,
  children,
  className = '',
  accentBorder = 'border-white/[0.08]',
}: {
  title: string;
  icon: ReactNode;
  rightSlot?: ReactNode;
  children: ReactNode;
  className?: string;
  accentBorder?: string;
}) {
  return (
    <section
      className={`rounded-xl bg-[#111722] border ${accentBorder} px-3.5 py-3 space-y-2.5 ${className}`}
    >
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-primary shrink-0">{icon}</span>
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-foreground/90 truncate">
            {title}
          </h3>
        </div>
        {rightSlot}
      </div>
      {children}
    </section>
  );
}

function getBybitEnvLabel(status: BybitTradeStatus | null | undefined): string {
  if (!status?.connected) return 'Offline';
  if (status.environment === 'demo') return 'Demo';
  if (status.environment === 'testnet' || status.testnet) return 'Testnet';
  return 'Mainnet';
}

function getBybitAvailableBalance(dashboard: BybitTradeDashboard | null | undefined): number {
  const raw = dashboard?.wallet?.totalAvailableBalance ?? dashboard?.wallet?.totalEquity ?? 0;
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

function formatMoney(value: number): string {
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatRiskSummaryShort(risk: AutoTradeAccountRiskConfig): string {
  const riskPart = risk.riskMode === 'risk_usd' ? `$${risk.riskValue}` : `${risk.riskValue}%`;
  return `${riskPart} · ${risk.leverage}x · ${risk.maxConcurrentPositions} max`;
}

function getActiveArmPreset(armed: AutoTradeArmedAccounts | undefined): ArmPresetId | null {
  const p = Boolean(armed?.paper);
  const b1 = Boolean(armed?.bybit_1);
  const b2 = Boolean(armed?.bybit_2);
  if (!p && !b1 && !b2) return 'off';
  if (p && !b1 && !b2) return 'paper';
  if (!p && b1 && !b2) return 'bybit_1';
  if (!p && !b1 && b2) return 'bybit_2';
  if (!p && b1 && b2) return 'both_bybit';
  if (p && b1 && b2) return 'all';
  return null;
}

function formatLogTime(tsMs: number): string {
  try {
    return new Date(tsMs).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return '';
  }
}

function formatLogDateTime(tsMs: number): string {
  try {
    const dt = new Date(tsMs);
    const day = dt.toLocaleDateString([], { month: 'short', day: 'numeric' });
    const time = dt.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    return `${day} ${time}`;
  } catch {
    return '';
  }
}

function formatLogLatency(ms?: number): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `+${Math.round(ms)}ms`;
  if (ms < 60_000) return `+${(ms / 1000).toFixed(1)}s`;
  return `+${Math.round(ms / 1000)}s`;
}

function inferLogPriceScale(
  entry: AutoTradeExecutionLog,
  instrumentsBySymbol?: Map<string, BybitPerpInstrument>
): number {
  if (typeof entry.priceScale === 'number' && Number.isFinite(entry.priceScale) && entry.priceScale >= 0) {
    return entry.priceScale;
  }
  const inst = instrumentsBySymbol?.get(entry.symbol);
  if (inst && Number.isFinite(inst.priceScale)) return inst.priceScale;
  const ref = entry.entryPrice ?? entry.stopLoss ?? entry.takeProfit ?? 0;
  if (ref > 0 && ref < 0.01) return 6;
  if (ref > 0 && ref < 1) return 5;
  if (ref > 0 && ref < 100) return 3;
  return 2;
}

function formatQtyCompact(qty?: number): string {
  if (typeof qty !== 'number' || !Number.isFinite(qty) || qty <= 0) return '—';
  if (qty >= 1000) return qty.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (qty >= 1) return qty.toLocaleString(undefined, { maximumFractionDigits: 4 });
  return qty.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

export const AutoTradePanel = memo(function AutoTradePanel({
  symbol,
  interval,
  klines,
  instrument,
  livePrice,
  config,
  onChangeConfig,
  logs,
  onClearLogs,
  smcRules,
  paperBalanceUsd,
  paperOpenPositionsCount,
  bybitAccountNames,
  bybitStatuses,
  bybitDashboards,
  instrumentsBySymbol,
  onSelectSymbol,
  onExecuteManualPaperTest,
  compact = false,
  fullscreenDesktop = false,
  syncStatus = 'idle',
  onClose,
}: AutoTradePanelProps) {
  const [previewSide, setPreviewSide] = useState<'Buy' | 'Sell'>('Buy');
  const [panelTab, setPanelTab] = useState<'strategy' | 'prop_guard'>('strategy');
  const [guardModalOpen, setGuardModalOpen] = useState(false);
  const [logFilter, setLogFilter] = useState<'all' | 'filled' | 'skipped' | 'error'>('all');
  const [expandedLogIds, setExpandedLogIds] = useState<Record<string, boolean>>({});
  const [draft, setDraft] = useState<AutoTradeConfig>(config);
  const [compactRiskTab, setCompactRiskTab] = useState<AutoTradePlatform>(config.platform);
  const [justSaved, setJustSaved] = useState(false);
  const [killConfirmOpen, setKillConfirmOpen] = useState(false);
  const [justKilled, setJustKilled] = useState(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const killTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedSig = useMemo(() => JSON.stringify(config), [config]);
  const draftSig = useMemo(() => JSON.stringify(draft), [draft]);
  const isDirty = savedSig !== draftSig;

  useEffect(() => {
    setDraft(config);
    if (!config.enabled) {
      setKillConfirmOpen(false);
    }
  }, [savedSig, config.enabled]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (killTimerRef.current) clearTimeout(killTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (killConfirmOpen) {
        setKillConfirmOpen(false);
        return;
      }
      if (guardModalOpen) {
        setGuardModalOpen(false);
        return;
      }
      if (fullscreenDesktop && onClose) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [killConfirmOpen, guardModalOpen, fullscreenDesktop, onClose]);

  const flashSaved = (ms = 2000) => {
    setJustSaved(true);
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => setJustSaved(false), ms);
  };

  const getAccountLabel = (platform: AutoTradePlatform): string => {
    if (platform === 'paper') return 'Sentinel Paper';
    return bybitAccountNames?.[platform] ?? DEFAULT_BYBIT_ACCOUNT_NAMES[platform];
  };

  const getAccountShortLabel = (platform: AutoTradePlatform): string => {
    if (platform === 'paper') return 'Paper';
    const raw = bybitAccountNames?.[platform] ?? DEFAULT_BYBIT_ACCOUNT_NAMES[platform];
    return raw.length > 14 ? platform : raw;
  };

  const getAccountBalance = (platform: AutoTradePlatform): number => {
    if (platform === 'paper') return paperBalanceUsd;
    return getBybitAvailableBalance(bybitDashboards?.[platform]);
  };

  const getAccountOpenCount = (platform: AutoTradePlatform): number => {
    if (platform === 'paper') return paperOpenPositionsCount;
    return bybitDashboards?.[platform]?.positions?.length ?? 0;
  };

  const update = (patch: Partial<AutoTradeConfig>) => {
    setJustSaved(false);
    setDraft((prev) => {
      if (patch.platform && patch.platform !== prev.platform) {
        const risk = getAccountRiskConfig(prev, patch.platform);
        return {
          ...prev,
          ...patch,
          riskMode: risk.riskMode,
          riskValue: risk.riskValue,
          leverage: risk.leverage,
          maxConcurrentPositions: risk.maxConcurrentPositions,
          cooldownMinutes: risk.cooldownMinutes,
        };
      }
      return { ...prev, ...patch };
    });
  };

  const updateAccountRisk = (
    platform: AutoTradePlatform,
    patch: Partial<AutoTradeAccountRiskConfig>
  ) => {
    setJustSaved(false);
    setDraft((prev) => {
      const current = getAccountRiskConfig(prev, platform);
      const nextRisk: AutoTradeAccountRiskConfig = { ...current, ...patch };
      const nextAccountRisks: Record<AutoTradePlatform, AutoTradeAccountRiskConfig> = {
        paper: getAccountRiskConfig(prev, 'paper'),
        bybit_1: getAccountRiskConfig(prev, 'bybit_1'),
        bybit_2: getAccountRiskConfig(prev, 'bybit_2'),
        [platform]: nextRisk,
      };
      const isSelected = prev.platform === platform;
      return {
        ...prev,
        accountRisks: nextAccountRisks,
        ...(isSelected
          ? {
              riskMode: nextRisk.riskMode,
              riskValue: nextRisk.riskValue,
              leverage: nextRisk.leverage,
              maxConcurrentPositions: nextRisk.maxConcurrentPositions,
              cooldownMinutes: nextRisk.cooldownMinutes,
            }
          : {}),
      };
    });
  };

  const selectPlatform = (platform: AutoTradePlatform) => {
    setCompactRiskTab(platform);
    update({ platform });
  };

  const handleSave = () => {
    onChangeConfig(draft);
    flashSaved(2200);
    void triggerHaptic('light');
  };

  const handleDiscard = () => {
    setDraft(config);
    setJustSaved(false);
  };

  const armedPlatforms = useMemo(() => getArmedPlatforms(config), [config]);
  const draftArmedPlatforms = useMemo(() => getArmedPlatforms(draft), [draft]);
  const activePreset = useMemo(() => getActiveArmPreset(draft.armedAccounts), [draft.armedAccounts]);
  const bothDraftBybitArmed = Boolean(draft.armedAccounts?.bybit_1 && draft.armedAccounts?.bybit_2);
  const bothConfigBybitArmed = Boolean(config.armedAccounts?.bybit_1 && config.armedAccounts?.bybit_2);

  const handleConfirmKillAll = () => {
    const nextArmed = { paper: false, bybit_1: false, bybit_2: false };
    const next: AutoTradeConfig = {
      ...draft,
      armedAccounts: nextArmed,
      enabled: false,
    };
    setDraft(next);
    onChangeConfig(next);
    setKillConfirmOpen(false);
    setJustKilled(true);
    flashSaved(2000);
    void triggerHaptic('medium');
    if (killTimerRef.current) clearTimeout(killTimerRef.current);
    killTimerRef.current = setTimeout(() => setJustKilled(false), 2400);
  };

  const applyArmPreset = (preset: ArmPresetId) => {
    if (preset === 'off') {
      if (armedPlatforms.length > 0) {
        setKillConfirmOpen(true);
        void triggerHaptic('light');
      } else if (draftArmedPlatforms.length > 0) {
        const next: AutoTradeConfig = {
          ...draft,
          armedAccounts: { paper: false, bybit_1: false, bybit_2: false },
          enabled: false,
        };
        setDraft(next);
      }
      return;
    }

    const nextArmed: AutoTradeArmedAccounts = {
      paper: preset === 'paper' || preset === 'all',
      bybit_1: preset === 'bybit_1' || preset === 'both_bybit' || preset === 'all',
      bybit_2: preset === 'bybit_2' || preset === 'both_bybit' || preset === 'all',
    };
    const nextPlatform: AutoTradePlatform =
      nextArmed[draft.platform]
        ? draft.platform
        : nextArmed.bybit_2 && preset === 'bybit_2'
          ? 'bybit_2'
          : nextArmed.bybit_1
            ? 'bybit_1'
            : 'paper';
    const nextRisk = getAccountRiskConfig(draft, nextPlatform);
    const next: AutoTradeConfig = {
      ...draft,
      platform: nextPlatform,
      armedAccounts: nextArmed,
      enabled: true,
      riskMode: nextRisk.riskMode,
      riskValue: nextRisk.riskValue,
      leverage: nextRisk.leverage,
      maxConcurrentPositions: nextRisk.maxConcurrentPositions,
      cooldownMinutes: nextRisk.cooldownMinutes,
    };
    setCompactRiskTab(nextPlatform);
    setDraft(next);
    onChangeConfig(next);
    setKillConfirmOpen(false);
    setJustKilled(false);
    flashSaved(1800);
    void triggerHaptic('medium');
  };

  const handleToggleArm = () => {
    const anyArmed = armedPlatforms.length > 0;
    if (anyArmed) {
      setKillConfirmOpen((prev) => !prev);
      void triggerHaptic('light');
      return;
    }
    const nextArmed = {
      paper: draft.platform === 'paper',
      bybit_1: draft.platform === 'bybit_1',
      bybit_2: draft.platform === 'bybit_2',
    };
    const next: AutoTradeConfig = {
      ...draft,
      armedAccounts: nextArmed,
      enabled: true,
    };
    setDraft(next);
    onChangeConfig(next);
    setJustKilled(false);
    flashSaved(2000);
    void triggerHaptic('medium');
  };

  const handleToggleAccountArm = (target: AutoTradePlatform) => {
    const cur = draft.armedAccounts ?? { paper: false, bybit_1: false, bybit_2: false };
    const nextArmed = {
      ...cur,
      [target]: !cur[target],
    };
    const nextRisk = getAccountRiskConfig(draft, target);
    const next: AutoTradeConfig = {
      ...draft,
      platform: target,
      armedAccounts: nextArmed,
      enabled: nextArmed.paper || nextArmed.bybit_1 || nextArmed.bybit_2,
      riskMode: nextRisk.riskMode,
      riskValue: nextRisk.riskValue,
      leverage: nextRisk.leverage,
      maxConcurrentPositions: nextRisk.maxConcurrentPositions,
      cooldownMinutes: nextRisk.cooldownMinutes,
    };
    setCompactRiskTab(target);
    setDraft(next);
    onChangeConfig(next);
    flashSaved(1800);
    void triggerHaptic('medium');
  };

  const handleChangeBybitRouting = (
    bybitRoutingMode: AutoTradeBybitRoutingMode,
    bybitPrimaryAccount: BybitAccountSlot = draft.bybitPrimaryAccount
  ) => {
    const next: AutoTradeConfig = {
      ...draft,
      bybitRoutingMode,
      bybitPrimaryAccount,
    };
    setDraft(next);
    onChangeConfig(next);
    void updatePropGuardRouting(bybitRoutingMode, bybitPrimaryAccount).catch(() => {});
    flashSaved(1600);
    void triggerHaptic('light');
  };

  const selectedPlatformBalance = useMemo(
    () => getAccountBalance(draft.platform),
    [draft.platform, paperBalanceUsd, bybitDashboards]
  );

  const selectedAccountRisk = useMemo(
    () => getAccountRiskConfig(draft, draft.platform),
    [draft]
  );

  const selectedBybitStatus =
    draft.platform === 'paper' ? null : bybitStatuses?.[draft.platform] ?? null;
  const selectedBybitOffline =
    draft.platform !== 'paper' && !selectedBybitStatus?.connected;

  const activeTfLabel = mapBybitIntervalToSmcTf(interval) ?? `${interval}m`;

  const previewSetup = useMemo(
    () =>
      computeAutoTradeSetup({
        symbol,
        interval,
        klines,
        side: previewSide,
        config: draft,
        platform: draft.platform,
        accountBalanceUsd: selectedPlatformBalance > 0 ? selectedPlatformBalance : 10_000,
        instrument,
        fallbackEntryPrice: livePrice,
      }),
    [symbol, interval, klines, previewSide, draft, selectedPlatformBalance, instrument, livePrice]
  );

  const toggleInArray = <T extends string>(arr: T[], value: T, keepAtLeastOne = false): T[] => {
    if (arr.includes(value)) {
      if (keepAtLeastOne && arr.length <= 1) return arr;
      return arr.filter((v) => v !== value);
    }
    return [...arr, value];
  };

  const highlightedSmcRules = useMemo(() => {
    return [...smcRules].sort((a, b) => {
      const aFocus =
        a.events.some((e) => e.includes('ema') || e.includes('cisd')) ||
        /\b(ema|csd|cisd)\b/i.test(a.name);
      const bFocus =
        b.events.some((e) => e.includes('ema') || e.includes('cisd')) ||
        /\b(ema|csd|cisd)\b/i.test(b.name);
      if (aFocus !== bFocus) return aFocus ? -1 : 1;
      if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [smcRules]);

  const activeStrategySummary = useMemo(() => {
    if (config.strategyFocus === 'ema') return `EMA (${config.enabledEmaEvents.length})`;
    if (config.strategyFocus === 'csd') return `CSD (${config.enabledCsdEvents.length})`;
    if (config.strategyFocus === 'rules') return `Rules (${config.selectedRuleIds.length})`;
    return `EMA+CSD (${config.enabledEmaEvents.length + config.enabledCsdEvents.length})`;
  }, [config]);

  const armedDescription = useMemo(() => {
    const activePlats = getArmedPlatforms(config);
    const platLabel =
      activePlats.length > 0
        ? activePlats.map((p) => getAccountLabel(p)).join(' + ')
        : getAccountLabel(config.platform);
    const routingSummary =
      config.armedAccounts?.bybit_1 && config.armedAccounts?.bybit_2
        ? config.bybitRoutingMode === 'ALLOW_BOTH_COPY'
          ? 'Copy Both (Mutex ON)'
          : config.bybitRoutingMode === 'PRIMARY_ONLY'
            ? `Primary Only (${config.bybitPrimaryAccount})`
            : 'Rotate Alternating (Mutex ON)'
        : null;

    const csdLabels = CSD_STRATEGY_EVENTS.filter((e) => config.enabledCsdEvents.includes(e.id)).map(
      (e) => e.shortLabel
    );
    const emaLabels = EMA_STRATEGY_EVENTS.filter((e) => config.enabledEmaEvents.includes(e.id)).map(
      (e) => e.shortLabel
    );
    const ruleLabels = smcRules
      .filter((r) => config.selectedRuleIds.includes(r.id))
      .map((r) => r.name);

    const strategyLines: Array<{ tag: string; items: string[] }> = [];
    if (config.strategyFocus === 'rules') {
      strategyLines.push({ tag: 'Rules', items: ruleLabels });
    } else {
      if (config.strategyFocus === 'ema_csd' || config.strategyFocus === 'csd') {
        strategyLines.push({ tag: 'CSD', items: csdLabels });
      }
      if (config.strategyFocus === 'ema_csd' || config.strategyFocus === 'ema') {
        strategyLines.push({ tag: 'EMA', items: emaLabels });
      }
    }

    const dirText =
      config.directionFilter === 'both'
        ? 'Long & Short'
        : config.directionFilter === 'long'
          ? 'Long only'
          : 'Short only';
    const pairText = config.symbolScope === 'active' ? `${symbol} only` : 'all alert pairs';
    const riskTargets = activePlats.length > 0 ? activePlats : ALL_PLATFORMS;
    const perAccountRiskLines = riskTargets.map((plat) => ({
      plat,
      label: getAccountShortLabel(plat),
      summary: formatRiskSummaryShort(getAccountRiskConfig(config, plat)),
    }));
    const slText =
      config.slMode === 'internal_swing'
        ? `Int. Swing (+${config.swingBufferTicks}t / ${config.swingBufferPct}%)`
        : config.slMode === 'atr'
          ? `${config.atrMultiplier}× ATR(${config.atrPeriod})`
          : `Hybrid (Int. Swing / ${config.atrMultiplier}× ATR(${config.atrPeriod}))`;
    const exitText =
      config.tpMode === 'fixed_only'
        ? `Fixed 1:${config.fixedRrRatio} R:R`
        : config.tpMode === 'trailing_only'
          ? `Trailing SL (+${config.trailingActivationR}R act, ${config.trailingCallbackValue}${config.trailingCallbackMode === 'atr' ? '×ATR' : 'R'} trail)`
          : `1:${config.fixedRrRatio} R:R + Trail (+${config.trailingActivationR}R act, ${config.trailingCallbackValue}${config.trailingCallbackMode === 'atr' ? '×ATR' : 'R'} cb)`;

    return {
      platLabel,
      routingSummary,
      strategyLines,
      dirText,
      pairText,
      perAccountRiskLines,
      slText,
      exitText,
      timeframesText: config.timeframes.join(', '),
      noSignalsSelected: strategyLines.every((l) => l.items.length === 0),
    };
  }, [config, bybitAccountNames, smcRules, symbol]);

  const logStats = useMemo(() => {
    let filled = 0;
    let skipped = 0;
    let error = 0;
    let riskSum = 0;
    let rrSum = 0;
    let rrCount = 0;
    for (const l of logs) {
      if (l.status === 'filled') {
        filled += 1;
        if (typeof l.riskUsd === 'number' && Number.isFinite(l.riskUsd)) riskSum += l.riskUsd;
        if (typeof l.riskReward === 'number' && Number.isFinite(l.riskReward) && l.riskReward > 0) {
          rrSum += l.riskReward;
          rrCount += 1;
        }
      } else if (l.status === 'skipped') {
        skipped += 1;
      } else if (l.status === 'error') {
        error += 1;
      }
    }
    return {
      filled,
      skipped,
      error,
      totalRiskUsd: riskSum,
      avgRr: rrCount > 0 ? rrSum / rrCount : null,
    };
  }, [logs]);

  const filteredLogs = useMemo(
    () => (logFilter === 'all' ? logs : logs.filter((l) => l.status === logFilter)),
    [logs, logFilter]
  );

  const toggleLogExpanded = (id: string) => {
    setExpandedLogIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderAccountRiskEditor = (platform: AutoTradePlatform, showHeader: boolean) => {
    const risk = getAccountRiskConfig(draft, platform);
    const bal = getAccountBalance(platform);
    const isPaper = platform === 'paper';
    const status = isPaper ? null : bybitStatuses?.[platform] ?? null;
    const isConnected = isPaper || Boolean(status?.connected);
    const isArmed = Boolean(draft.armedAccounts?.[platform]);
    const isSelected = draft.platform === platform;
    const openCount = getAccountOpenCount(platform);
    const label = getAccountLabel(platform);

    const equivText =
      bal > 0
        ? risk.riskMode === 'risk_usd'
          ? `${((risk.riskValue / bal) * 100).toFixed(2)}% of ${formatMoney(bal)}`
          : `${formatMoney((bal * risk.riskValue) / 100)} of ${formatMoney(bal)}`
        : isConnected
          ? 'Syncing balance'
          : 'Offline · connect API to size';

    const presetVals =
      risk.riskMode === 'risk_pct' ? [0.25, 0.5, 1, 1.5, 2, 3] : [5, 10, 25, 50, 100, 250, 500];

    return (
      <div
        key={platform}
        data-testid={`auto-trade-risk-card-${platform}`}
        onClick={() => {
          if (draft.platform !== platform) selectPlatform(platform);
        }}
        className={`rounded-lg border p-2.5 space-y-2 transition-colors ${
          isArmed
            ? 'bg-emerald-500/[0.04] border-emerald-400/30'
            : isSelected
              ? 'bg-white/[0.03] border-primary/40'
              : 'bg-black/20 border-white/[0.07] hover:border-white/[0.12]'
        }`}
      >
        {showHeader && (
          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.06]">
            <div className="flex items-center gap-2 min-w-0">
              {isPaper ? (
                <SentinelBotLogo className="w-4 h-4 shrink-0" />
              ) : (
                <BybitLogoIcon className="w-4 h-4 shrink-0" />
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11.5px] font-semibold text-foreground truncate">
                    {label}
                  </span>
                  {isArmed && (
                    <span className="text-[9.5px] font-semibold uppercase tracking-wider text-emerald-300">
                      Armed
                    </span>
                  )}
                </div>
                <div className="text-[10px] font-mono-tabular text-muted-foreground truncate">
                  {isConnected ? formatMoney(bal) : 'Offline'} · {openCount}/{risk.maxConcurrentPositions} open
                  {!isPaper ? ` · ${platform}` : ' · Sim'}
                </div>
              </div>
            </div>
            <div className="text-right font-mono-tabular shrink-0">
              <div className="text-[11.5px] font-bold text-foreground">
                {risk.riskMode === 'risk_usd' ? `$${risk.riskValue}` : `${risk.riskValue}%`}
              </div>
              <div className="text-[9.5px] text-muted-foreground whitespace-nowrap">{equivText}</div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-md bg-black/35 p-0.5 border border-white/[0.08] shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                updateAccountRisk(platform, {
                  riskMode: 'risk_pct',
                  riskValue: risk.riskMode === 'risk_pct' ? risk.riskValue : 1,
                });
              }}
              className={`px-2 py-1 rounded text-[10px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                risk.riskMode === 'risk_pct'
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              % Bal
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                updateAccountRisk(platform, {
                  riskMode: 'risk_usd',
                  riskValue: risk.riskMode === 'risk_usd' ? risk.riskValue : platform === 'bybit_1' ? 5 : 50,
                });
              }}
              className={`px-2 py-1 rounded text-[10px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                risk.riskMode === 'risk_usd'
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Fixed $
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-1 min-w-[110px]">
            <label className="text-[10px] text-muted-foreground shrink-0">
              {risk.riskMode === 'risk_pct' ? 'Risk %' : 'Risk $'}
            </label>
            <input
              type="number"
              min={risk.riskMode === 'risk_pct' ? 0.05 : 1}
              max={risk.riskMode === 'risk_pct' ? 25 : 100000}
              step={risk.riskMode === 'risk_pct' ? 0.25 : platform === 'bybit_1' ? 1 : 5}
              data-testid={
                platform === (fullscreenDesktop ? draft.platform : compactRiskTab)
                  ? 'auto-trade-risk-input'
                  : `auto-trade-risk-input-${platform}`
              }
              value={risk.riskValue}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => {
                const next = Number(e.target.value);
                if (Number.isFinite(next) && next >= 0) {
                  updateAccountRisk(platform, { riskValue: next });
                }
              }}
              className="flex-1 min-w-0 h-7 rounded-md bg-black/40 border border-white/[0.12] px-2 text-[11.5px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          {!showHeader && (
            <span className="text-[9.5px] font-mono-tabular text-muted-foreground whitespace-nowrap">
              {equivText}
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-1">
          {presetVals.map((val) => (
            <button
              key={val}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                updateAccountRisk(platform, { riskValue: val });
              }}
              className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono-tabular border cursor-pointer transition-colors whitespace-nowrap ${
                risk.riskValue === val
                  ? 'bg-primary/20 border-primary/45 text-primary font-semibold'
                  : 'bg-white/[0.02] border-white/[0.08] text-muted-foreground hover:text-foreground'
              }`}
            >
              {risk.riskMode === 'risk_pct' ? `${val}%` : `$${val}`}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 gap-1.5 pt-0.5">
          <label className="space-y-0.5">
            <span className="text-[9.5px] text-muted-foreground block">Leverage (x)</span>
            <input
              type="number"
              min={1}
              max={100}
              value={risk.leverage}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) =>
                updateAccountRisk(platform, {
                  leverage: Math.max(1, Math.min(100, Number(e.target.value) || 1)),
                })
              }
              className="w-full h-7 rounded-md bg-black/40 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </label>
          <label className="space-y-0.5">
            <span className="text-[9.5px] text-muted-foreground block">Max Open</span>
            <input
              type="number"
              min={1}
              max={20}
              value={risk.maxConcurrentPositions}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) =>
                updateAccountRisk(platform, {
                  maxConcurrentPositions: Math.max(1, Math.min(20, Number(e.target.value) || 1)),
                })
              }
              className="w-full h-7 rounded-md bg-black/40 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </label>
          <label className="space-y-0.5">
            <span className="text-[9.5px] text-muted-foreground block">Cooldown (m)</span>
            <input
              type="number"
              min={0}
              max={1440}
              value={risk.cooldownMinutes}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) =>
                updateAccountRisk(platform, {
                  cooldownMinutes: Math.max(0, Math.min(1440, Number(e.target.value) || 0)),
                })
              }
              className="w-full h-7 rounded-md bg-black/40 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </label>
        </div>
      </div>
    );
  };

  const accountsSection = (
    <SurfaceCard
      title="Accounts & Quick Arm"
      icon={<Zap className="w-3.5 h-3.5" aria-hidden="true" />}
      accentBorder={config.enabled ? 'border-emerald-400/25' : 'border-white/[0.08]'}
      rightSlot={
        <span className="text-[10px] font-mono-tabular text-muted-foreground whitespace-nowrap">
          {draftArmedPlatforms.length}/3 armed
        </span>
      }
    >
      {/* One-click arming presets */}
      <div className="space-y-1">
        <div className="text-[9.5px] uppercase tracking-wider text-muted-foreground">
          Quick Arm Presets
        </div>
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              { id: 'off', label: 'Off' },
              { id: 'paper', label: 'Paper' },
              { id: 'bybit_1', label: getAccountShortLabel('bybit_1') },
              { id: 'bybit_2', label: getAccountShortLabel('bybit_2') },
              { id: 'both_bybit', label: 'Both Bybit' },
              { id: 'all', label: 'All 3' },
            ] as Array<{ id: ArmPresetId; label: string }>
          ).map((preset) => {
            const isCurrent = activePreset === preset.id;
            const isOff = preset.id === 'off';
            return (
              <button
                key={preset.id}
                type="button"
                data-testid={`auto-trade-preset-${preset.id}`}
                onClick={() => applyArmPreset(preset.id)}
                className={`py-1.5 px-2 rounded-md text-[10.5px] font-semibold border transition-colors cursor-pointer whitespace-nowrap truncate ${
                  isCurrent
                    ? isOff
                      ? 'bg-white/[0.1] border-white/[0.2] text-foreground'
                      : 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200'
                    : isOff
                      ? 'bg-black/25 border-white/[0.07] text-muted-foreground hover:text-rose-200 hover:border-rose-400/35'
                      : 'bg-black/25 border-white/[0.07] text-muted-foreground hover:text-foreground hover:bg-white/[0.05]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Individual account cards */}
      <div className="space-y-1.5 pt-0.5">
        {ALL_PLATFORMS.map((platform) => {
          const isSelected = draft.platform === platform;
          const isArmed = Boolean(draft.armedAccounts?.[platform]);
          const isPaper = platform === 'paper';
          const status = isPaper ? null : bybitStatuses?.[platform] ?? null;
          const bal = getAccountBalance(platform);
          const openCount = getAccountOpenCount(platform);
          const risk = getAccountRiskConfig(draft, platform);
          const label = getAccountLabel(platform);
          const envText = isPaper ? 'Sim' : getBybitEnvLabel(status);
          const isConnected = isPaper || Boolean(status?.connected);

          return (
            <div
              key={platform}
              data-testid={`auto-trade-platform-${platform}`}
              onClick={() => selectPlatform(platform)}
              className={`w-full px-2.5 py-2 rounded-lg border text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                isArmed
                  ? 'bg-emerald-500/[0.08] border-emerald-400/40 text-foreground'
                  : isSelected
                    ? 'bg-primary/10 border-primary/40 text-foreground'
                    : 'bg-black/20 border-white/[0.07] text-muted-foreground hover:bg-white/[0.04] hover:text-foreground'
              }`}
            >
              <div className="shrink-0">
                {isPaper ? (
                  <SentinelBotLogo className="w-4 h-4" />
                ) : (
                  <BybitLogoIcon className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[11.5px] font-semibold text-foreground truncate">{label}</span>
                  <span
                    className={`text-[9.5px] font-mono-tabular whitespace-nowrap ${
                      isPaper
                        ? 'text-cyan-300/90'
                        : isConnected
                          ? 'text-emerald-300/90'
                          : 'text-muted-foreground'
                    }`}
                  >
                    · {envText}
                  </span>
                </div>
                <div className="text-[10px] font-mono-tabular text-muted-foreground truncate">
                  {isConnected ? formatMoney(bal) : 'Offline'} · {openCount}/{risk.maxConcurrentPositions} open
                  {!isPaper ? ` · ${platform}` : ''}
                </div>
                <div className="text-[10px] font-mono-tabular text-foreground/80 truncate">
                  Risk: {formatRiskSummaryShort(risk)}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isArmed}
                data-testid={`auto-trade-arm-${platform}`}
                onClick={(e) => {
                  e.stopPropagation();
                  handleToggleAccountArm(platform);
                }}
                className={`shrink-0 px-2.5 py-1 rounded-md text-[9.5px] font-bold uppercase tracking-wider border transition-colors cursor-pointer whitespace-nowrap active:scale-95 ${
                  isArmed
                    ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                    : 'bg-white/[0.04] border-white/[0.12] text-muted-foreground hover:text-foreground hover:bg-white/[0.08]'
                }`}
              >
                {isArmed ? 'ARMED' : 'ARM'}
              </button>
            </div>
          );
        })}
      </div>

      {/* Bybit Routing Options: shown whenever BOTH bybit_1 and bybit_2 are armed */}
      {bothDraftBybitArmed && (
        <div
          data-testid="auto-trade-bybit-routing"
          className="rounded-lg border border-cyan-400/30 bg-cyan-500/[0.06] p-2.5 space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[9.5px] font-bold uppercase tracking-wider text-cyan-200">
              Both Bybit Armed · Routing
            </span>
            <span className="text-[9px] font-mono-tabular text-cyan-300/90 whitespace-nowrap">
              Mutex ON
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                { id: 'ROTATE_ALTERNATING', label: 'Rotate' },
                { id: 'ALLOW_BOTH_COPY', label: 'Copy Both' },
                { id: 'PRIMARY_ONLY', label: 'Primary' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`auto-trade-routing-${opt.id}`}
                onClick={() => handleChangeBybitRouting(opt.id)}
                className={`py-1 px-1 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                  draft.bybitRoutingMode === opt.id
                    ? 'bg-cyan-500/25 border-cyan-400/50 text-foreground'
                    : 'bg-black/25 border-white/[0.08] text-muted-foreground hover:text-foreground'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {draft.bybitRoutingMode === 'PRIMARY_ONLY' && (
            <div className="flex items-center gap-1.5">
              <span className="text-[9.5px] text-muted-foreground">Primary slot:</span>
              {BYBIT_ACCOUNT_SLOTS.map((slot) => (
                <button
                  key={slot}
                  type="button"
                  onClick={() => handleChangeBybitRouting('PRIMARY_ONLY', slot)}
                  className={`px-2 py-0.5 rounded text-[9.5px] font-mono-tabular border cursor-pointer whitespace-nowrap ${
                    draft.bybitPrimaryAccount === slot
                      ? 'bg-cyan-500/25 border-cyan-400/45 text-cyan-200 font-bold'
                      : 'bg-black/25 border-white/[0.08] text-muted-foreground'
                  }`}
                >
                  {slot}
                </button>
              ))}
            </div>
          )}
          <p className="text-[9.5px] text-muted-foreground leading-snug">
            {draft.bybitRoutingMode === 'ROTATE_ALTERNATING'
              ? 'Alternates new tickers between bybit_1 & bybit_2 so they never collide.'
              : draft.bybitRoutingMode === 'ALLOW_BOTH_COPY'
                ? 'Copies exact setup params to both enabled accounts; mutex blocks same-ticker conflicts.'
                : `Sends live Bybit alerts exclusively to ${draft.bybitPrimaryAccount}.`}{' '}
            Paper stays isolated.
          </p>
        </div>
      )}

      {selectedBybitOffline && (
        <div className="flex items-start gap-1.5 rounded-lg border border-amber-400/30 bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] text-amber-200/95">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-300" aria-hidden="true" />
          <span>Connect this Bybit account in the Trade panel before arming live auto-execution.</span>
        </div>
      )}
    </SurfaceCard>
  );

  const livePreviewSection = (
    <SurfaceCard
      title={`Live Preview · ${symbol} ${activeTfLabel}`}
      icon={<Activity className="w-3.5 h-3.5" aria-hidden="true" />}
      accentBorder={previewSide === 'Buy' ? 'border-emerald-400/20' : 'border-rose-400/20'}
      rightSlot={
        <div className="flex items-center gap-1 shrink-0">
          <span className="text-[9.5px] font-mono-tabular text-muted-foreground mr-1 hidden sm:inline">
            {getAccountShortLabel(draft.platform)}
          </span>
          <div className="flex items-center gap-0.5 rounded-md bg-black/35 p-0.5 border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setPreviewSide('Buy')}
              className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold cursor-pointer transition-colors whitespace-nowrap ${
                previewSide === 'Buy'
                  ? 'bg-emerald-500/25 text-emerald-300'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              LONG
            </button>
            <button
              type="button"
              onClick={() => setPreviewSide('Sell')}
              className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold cursor-pointer transition-colors whitespace-nowrap ${
                previewSide === 'Sell'
                  ? 'bg-rose-500/25 text-rose-300'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              SHORT
            </button>
          </div>
        </div>
      }
    >
      <div className="grid grid-cols-3 gap-1.5 font-mono-tabular text-[10.5px]">
        <div className="rounded-lg bg-black/25 border border-white/[0.06] px-2 py-1.5">
          <div className="text-[9px] uppercase text-muted-foreground">Entry</div>
          <div className="font-bold text-foreground mt-0.5">
            {previewSetup.entryPrice > 0 ? formatPrice(previewSetup.entryPrice, previewSetup.priceScale) : '—'}
          </div>
        </div>
        <div className="rounded-lg bg-rose-500/[0.06] border border-rose-400/20 px-2 py-1.5">
          <div className="text-[9px] uppercase text-rose-300/80">Stop Loss</div>
          <div className="font-bold text-rose-300 mt-0.5">
            {previewSetup.stopLoss > 0 ? formatPrice(previewSetup.stopLoss, previewSetup.priceScale) : '—'}
          </div>
        </div>
        <div className="rounded-lg bg-emerald-500/[0.06] border border-emerald-400/20 px-2 py-1.5">
          <div className="text-[9px] uppercase text-emerald-300/80">
            {previewSetup.takeProfit !== null
              ? `TP ${previewSetup.riskReward ? `${previewSetup.riskReward.toFixed(1)}R` : ''}`
              : 'TP Runner'}
          </div>
          <div className="font-bold text-emerald-300 mt-0.5">
            {previewSetup.takeProfit !== null
              ? formatPrice(previewSetup.takeProfit, previewSetup.priceScale)
              : 'Trailing'}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10.5px] font-mono-tabular pt-0.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">SL Source</span>
          <span className="text-foreground/90 font-medium truncate" title={previewSetup.slSource}>
            {previewSetup.slSource}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">SL Dist</span>
          <span className="text-rose-300 font-medium">
            {previewSetup.slPct > 0 ? `${previewSetup.slPct.toFixed(2)}%` : '—'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Qty / Risk</span>
          <span className="text-foreground font-medium">
            {previewSetup.qty > 0 ? `${previewSetup.qty} · $${previewSetup.riskUsd.toFixed(2)}` : '—'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Margin</span>
          <span className="text-foreground/90 font-medium">
            {previewSetup.marginUsd > 0 ? `$${previewSetup.marginUsd.toFixed(2)}` : '—'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Lev / Mode</span>
          <span className="text-foreground/90 font-medium">
            {selectedAccountRisk.leverage}x · {selectedAccountRisk.riskMode === 'risk_usd' ? `$${selectedAccountRisk.riskValue}` : `${selectedAccountRisk.riskValue}%`}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">ATR({draft.atrPeriod})</span>
          <span className="text-fuchsia-300/90">
            {previewSetup.atrValue !== null ? formatPrice(previewSetup.atrValue, previewSetup.priceScale) : '—'}
          </span>
        </div>
      </div>

      {previewSetup.trailingSummary && (
        <div className="text-[10px] font-mono-tabular text-sky-300/90 bg-sky-500/10 border border-sky-400/20 rounded-md px-2 py-1 flex items-center justify-between">
          <span>Trailing SL</span>
          <span>{previewSetup.trailingSummary}</span>
        </div>
      )}

      {!previewSetup.valid && previewSetup.error && (
        <div className="text-[10.5px] text-amber-300 bg-amber-500/10 border border-amber-400/25 rounded-md px-2 py-1">
          {previewSetup.error}
        </div>
      )}

      {draft.platform === 'paper' && onExecuteManualPaperTest && (
        <button
          type="button"
          data-testid="auto-trade-paper-test-btn"
          disabled={!previewSetup.valid}
          onClick={() => onExecuteManualPaperTest(previewSetup)}
          className="w-full py-1.5 px-2.5 rounded-lg bg-primary/20 hover:bg-primary/30 disabled:opacity-40 disabled:cursor-not-allowed border border-primary/40 text-primary text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Play className="w-3 h-3" aria-hidden="true" />
          <span>Execute Paper Test ({previewSide === 'Buy' ? 'LONG' : 'SHORT'})</span>
        </button>
      )}
    </SurfaceCard>
  );

  const armedSummarySection = (
    <SurfaceCard
      title={config.enabled ? 'Currently Armed' : 'Setup Summary (Paused)'}
      icon={
        <CheckCircle2
          className={`w-3.5 h-3.5 ${config.enabled ? 'text-emerald-400' : 'text-muted-foreground'}`}
          aria-hidden="true"
        />
      }
      accentBorder={config.enabled ? 'border-emerald-400/25' : 'border-white/[0.08]'}
      rightSlot={
        <span
          className={`text-[9.5px] font-mono-tabular font-semibold uppercase whitespace-nowrap ${
            config.enabled ? 'text-emerald-300' : 'text-muted-foreground'
          }`}
        >
          {config.enabled ? 'LIVE' : 'STANDBY'}
        </span>
      }
    >
      <div data-testid="auto-trade-armed-summary" className="space-y-1.5 text-[10.5px] leading-snug">
        <p className="text-foreground/90">
          {config.enabled ? 'Listening on ' : 'Will execute on '}
          <span className="font-semibold text-foreground">{armedDescription.platLabel}</span>
          {' for '}
          <span className="font-mono-tabular text-cyan-200">{armedDescription.timeframesText}</span>
          {' · '}
          <span className="text-foreground/90">{armedDescription.dirText}</span>
          {' · '}
          <span className="text-muted-foreground">{armedDescription.pairText}</span>.
        </p>

        {armedDescription.noSignalsSelected ? (
          <div className="flex items-center gap-1.5 rounded-md border border-amber-400/30 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-200">
            <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>No strategy signals or alert rules are selected.</span>
          </div>
        ) : (
          <div className="space-y-1 pt-0.5">
            {armedDescription.strategyLines.map((line) => (
              <div key={line.tag} className="flex items-start gap-1.5">
                <span className="shrink-0 text-[9.5px] font-bold uppercase tracking-wider text-cyan-300/90 mt-[1px] min-w-[34px]">
                  {line.tag}
                </span>
                <span className="text-foreground/85 font-mono-tabular text-[10px]">
                  {line.items.length > 0 ? line.items.join(', ') : 'None selected'}
                </span>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-0.5 pt-1.5 border-t border-white/[0.06] text-[10px] font-mono-tabular text-muted-foreground">
          {bothConfigBybitArmed && armedDescription.routingSummary && (
            <div>
              <span className="text-cyan-300/90">Routing:</span> {armedDescription.routingSummary}
            </div>
          )}
          {armedDescription.perAccountRiskLines.map((line) => (
            <div key={line.plat}>
              <span className="text-foreground/80">{line.label}:</span> {line.summary}
            </div>
          ))}
          <div>
            <span className="text-foreground/80">SL:</span> {armedDescription.slText}
          </div>
          <div>
            <span className="text-foreground/80">Exit:</span> {armedDescription.exitText}
          </div>
        </div>
      </div>
    </SurfaceCard>
  );

  const riskSection = (
    <SurfaceCard
      title="Risk & Position Sizing (Per Account)"
      icon={<Shield className="w-3.5 h-3.5" aria-hidden="true" />}
      rightSlot={
        <span className="text-[9.5px] font-mono-tabular text-muted-foreground whitespace-nowrap">
          Independent
        </span>
      }
    >
      {fullscreenDesktop ? (
        <div className="space-y-2">
          {ALL_PLATFORMS.map((plat) => renderAccountRiskEditor(plat, true))}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-black/30 p-0.5 border border-white/[0.08]">
            {ALL_PLATFORMS.map((plat) => {
              const active = compactRiskTab === plat;
              const isArmed = Boolean(draft.armedAccounts?.[plat]);
              const r = getAccountRiskConfig(draft, plat);
              return (
                <button
                  key={plat}
                  type="button"
                  data-testid={`auto-trade-risk-tab-${plat}`}
                  onClick={() => selectPlatform(plat)}
                  className={`py-1.5 px-1 rounded-md text-[10px] font-semibold transition-colors cursor-pointer truncate ${
                    active
                      ? 'bg-primary/25 text-foreground border border-primary/45'
                      : 'text-muted-foreground hover:text-foreground border border-transparent'
                  }`}
                >
                  <span className="block truncate">{getAccountShortLabel(plat)}</span>
                  <span
                    className={`block font-mono-tabular text-[9px] font-normal ${
                      isArmed ? 'text-emerald-300' : 'text-muted-foreground'
                    }`}
                  >
                    {r.riskMode === 'risk_usd' ? `$${r.riskValue}` : `${r.riskValue}%`} · {r.leverage}x
                  </span>
                </button>
              );
            })}
          </div>
          {renderAccountRiskEditor(compactRiskTab, false)}
        </div>
      )}
    </SurfaceCard>
  );

  const strategySection = (
    <SurfaceCard
      title="Strategy & Alert Triggers"
      icon={<Zap className="w-3.5 h-3.5" aria-hidden="true" />}
    >
      <div className={fullscreenDesktop ? 'grid grid-cols-4 gap-1' : 'grid grid-cols-2 gap-1'}>
        {(
          [
            { id: 'ema_csd', label: 'EMA & CSD' },
            { id: 'ema', label: 'EMA Only' },
            { id: 'csd', label: 'CSD Only' },
            { id: 'rules', label: 'Alert Rules' },
          ] as Array<{ id: AutoTradeStrategyFocus; label: string }>
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            data-testid={`auto-trade-strategy-${opt.id}`}
            onClick={() => update({ strategyFocus: opt.id })}
            className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
              draft.strategyFocus === opt.id
                ? 'bg-primary/20 border-primary/45 text-primary'
                : 'bg-black/20 border-white/[0.07] text-muted-foreground hover:text-foreground'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {(draft.strategyFocus === 'ema_csd' || draft.strategyFocus === 'csd') && (
        <div className="space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300/90">
            CSD / CISD Signals
          </div>
          <div className={fullscreenDesktop ? 'grid grid-cols-4 gap-1' : 'grid grid-cols-2 gap-1'}>
            {CSD_STRATEGY_EVENTS.map((ev) => {
              const active = draft.enabledCsdEvents.includes(ev.id);
              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() =>
                    update({ enabledCsdEvents: toggleInArray(draft.enabledCsdEvents, ev.id) })
                  }
                  className={`px-2 py-1.5 rounded-md border text-[10.5px] font-medium text-left truncate transition-colors cursor-pointer ${
                    active
                      ? 'bg-cyan-500/15 border-cyan-400/40 text-cyan-200'
                      : 'bg-black/20 border-white/[0.07] text-muted-foreground hover:text-foreground'
                  }`}
                  title={ev.label}
                >
                  {ev.shortLabel}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {(draft.strategyFocus === 'ema_csd' || draft.strategyFocus === 'ema') && (
        <div className="space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-300/90">
            EMA Signals
          </div>
          <div className={fullscreenDesktop ? 'grid grid-cols-3 gap-1' : 'grid grid-cols-2 gap-1'}>
            {EMA_STRATEGY_EVENTS.map((ev) => {
              const active = draft.enabledEmaEvents.includes(ev.id);
              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() =>
                    update({ enabledEmaEvents: toggleInArray(draft.enabledEmaEvents, ev.id) })
                  }
                  className={`px-2 py-1.5 rounded-md border text-[10.5px] font-medium text-left truncate transition-colors cursor-pointer ${
                    active
                      ? 'bg-sky-500/15 border-sky-400/40 text-sky-200'
                      : 'bg-black/20 border-white/[0.07] text-muted-foreground hover:text-foreground'
                  }`}
                  title={ev.label}
                >
                  {ev.shortLabel}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {draft.strategyFocus === 'rules' && (
        <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
          {highlightedSmcRules.length === 0 ? (
            <div className="text-[10.5px] text-muted-foreground py-2 text-center">
              No saved alert rules found.
            </div>
          ) : (
            highlightedSmcRules.map((rule) => {
              const selected = draft.selectedRuleIds.includes(rule.id);
              return (
                <button
                  key={rule.id}
                  type="button"
                  onClick={() =>
                    update({ selectedRuleIds: toggleInArray(draft.selectedRuleIds, rule.id) })
                  }
                  className={`w-full px-2 py-1.5 rounded-md border text-left flex items-center justify-between gap-2 text-[10.5px] transition-colors cursor-pointer ${
                    selected
                      ? 'bg-primary/15 border-primary/40 text-foreground'
                      : 'bg-black/20 border-white/[0.06] text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <span className="truncate font-medium min-w-0">{rule.name}</span>
                  <span className="text-[9px] font-mono-tabular shrink-0 opacity-75 text-right max-w-[55%] break-words">
                    {rule.timeframes.join('/')}
                  </span>
                </button>
              );
            })
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-white/[0.06]">
        <label className="space-y-1">
          <span className="text-[10px] text-muted-foreground block">Direction</span>
          <select
            value={draft.directionFilter}
            onChange={(e) =>
              update({ directionFilter: e.target.value as AutoTradeConfig['directionFilter'] })
            }
            className="w-full h-7 rounded-md bg-black/35 border border-white/[0.12] px-2 text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          >
            <option value="both">Long &amp; Short</option>
            <option value="long">Long Only</option>
            <option value="short">Short Only</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-[10px] text-muted-foreground block">Pairs</span>
          <select
            value={draft.symbolScope}
            onChange={(e) =>
              update({ symbolScope: e.target.value as AutoTradeConfig['symbolScope'] })
            }
            className="w-full h-7 rounded-md bg-black/35 border border-white/[0.12] px-2 text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          >
            <option value="all">All Alert Pairs</option>
            <option value="active">Active Pair ({symbol})</option>
          </select>
        </label>
      </div>
    </SurfaceCard>
  );

  const timeframesSection = (
    <SurfaceCard
      title="Timeframes (UTC)"
      icon={<Clock className="w-3.5 h-3.5" aria-hidden="true" />}
      rightSlot={
        <div className="flex items-center gap-1 shrink-0">
          {(
            [
              { label: '15m/1H', tfs: ['15m', '1H'] as SmcSentinelTimeframe[] },
              { label: '1H/4H', tfs: ['1H', '4H'] as SmcSentinelTimeframe[] },
              { label: 'Swing', tfs: ['4H', '1D'] as SmcSentinelTimeframe[] },
            ] as const
          ).map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => update({ timeframes: [...preset.tfs] })}
              className="text-[9.5px] px-1.5 py-0.5 rounded border border-white/[0.08] bg-black/25 text-muted-foreground hover:text-foreground cursor-pointer whitespace-nowrap"
            >
              {preset.label}
            </button>
          ))}
        </div>
      }
    >
      <div className={fullscreenDesktop ? 'grid grid-cols-10 gap-1' : 'grid grid-cols-5 gap-1'}>
        {AUTO_TRADE_TIMEFRAMES.map((tf) => {
          const selected = draft.timeframes.includes(tf);
          return (
            <button
              key={tf}
              type="button"
              data-testid={`auto-trade-tf-${tf}`}
              onClick={() => update({ timeframes: toggleInArray(draft.timeframes, tf, true) })}
              className={`py-1 rounded-md text-[10.5px] font-mono-tabular font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                selected
                  ? 'bg-primary/20 border-primary/45 text-primary'
                  : 'bg-black/20 border-white/[0.07] text-muted-foreground hover:text-foreground'
              }`}
            >
              {tf}
            </button>
          );
        })}
      </div>
    </SurfaceCard>
  );

  const entryExitSection = (
    <SurfaceCard
      title="Entry, SL & Exit Rules"
      icon={<SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />}
    >
      <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-emerald-500/[0.07] border border-emerald-400/20 text-[10.5px]">
        <span className="text-emerald-200/90 font-medium flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
          Entry Trigger
        </span>
        <span className="font-mono-tabular text-emerald-300 font-semibold whitespace-nowrap">
          Candle Close Only
        </span>
      </div>

      {/* SL Mode */}
      <div className="space-y-1.5">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          Stop Loss Calculation
        </div>
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              { id: 'internal_swing', label: 'Int. Swing' },
              { id: 'atr', label: 'ATR' },
              { id: 'hybrid', label: 'Hybrid' },
            ] as Array<{ id: AutoTradeSlMode; label: string }>
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-testid={`auto-trade-sl-${opt.id}`}
              onClick={() => update({ slMode: opt.id })}
              className={`py-1.5 rounded-lg text-[10.5px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                draft.slMode === opt.id
                  ? 'bg-rose-500/20 border-rose-400/40 text-rose-200'
                  : 'bg-black/20 border-white/[0.07] text-muted-foreground hover:text-foreground'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {(draft.slMode === 'internal_swing' || draft.slMode === 'hybrid') && (
          <div className="grid grid-cols-2 gap-1.5 pt-0.5">
            <label className="space-y-1">
              <span className="text-[10px] text-muted-foreground block">Swing Buffer (ticks)</span>
              <input
                type="number"
                min={0}
                max={500}
                value={draft.swingBufferTicks}
                onChange={(e) => update({ swingBufferTicks: Math.max(0, Number(e.target.value) || 0) })}
                className="w-full h-7 rounded-md bg-black/35 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-muted-foreground block">Min Buffer (%)</span>
              <input
                type="number"
                min={0}
                max={5}
                step={0.02}
                value={draft.swingBufferPct}
                onChange={(e) => update({ swingBufferPct: Math.max(0, Number(e.target.value) || 0) })}
                className="w-full h-7 rounded-md bg-black/35 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </label>
          </div>
        )}

        {(draft.slMode === 'atr' || draft.slMode === 'hybrid') && (
          <div className="grid grid-cols-2 gap-1.5 pt-0.5">
            <label className="space-y-1">
              <span className="text-[10px] text-muted-foreground block">ATR Period</span>
              <input
                type="number"
                min={5}
                max={50}
                value={draft.atrPeriod}
                onChange={(e) => update({ atrPeriod: Math.max(5, Math.min(50, Number(e.target.value) || 14)) })}
                className="w-full h-7 rounded-md bg-black/35 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-muted-foreground block">ATR Multiplier</span>
              <input
                type="number"
                min={0.25}
                max={10}
                step={0.25}
                value={draft.atrMultiplier}
                onChange={(e) =>
                  update({ atrMultiplier: Math.max(0.25, Math.min(10, Number(e.target.value) || 1.5)) })
                }
                className="w-full h-7 rounded-md bg-black/35 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </label>
          </div>
        )}
      </div>

      {/* TP & Trailing Stop Loss Mode */}
      <div className="space-y-1.5 pt-1.5 border-t border-white/[0.06]">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          Take Profit &amp; Trailing Stop
        </div>
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              { id: 'fixed_and_trailing', label: 'R:R + Trail' },
              { id: 'fixed_only', label: 'Fixed R:R' },
              { id: 'trailing_only', label: 'Trail Only' },
            ] as Array<{ id: AutoTradeTpMode; label: string }>
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-testid={`auto-trade-tp-${opt.id}`}
              onClick={() => update({ tpMode: opt.id })}
              className={`py-1.5 rounded-lg text-[10.5px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                draft.tpMode === opt.id
                  ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                  : 'bg-black/20 border-white/[0.07] text-muted-foreground hover:text-foreground'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {draft.tpMode !== 'trailing_only' && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="text-[10.5px] text-muted-foreground shrink-0">Fixed Ratio (R:R)</span>
              <input
                type="number"
                min={0.5}
                max={20}
                step={0.1}
                data-testid="auto-trade-rr-input"
                value={draft.fixedRrRatio}
                onChange={(e) =>
                  update({ fixedRrRatio: Math.max(0.5, Math.min(20, Number(e.target.value) || 2)) })
                }
                className="flex-1 min-w-0 h-7 rounded-md bg-black/35 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              {[1.5, 2, 2.1, 2.5, 3, 4].map((rr) => (
                <button
                  key={rr}
                  type="button"
                  onClick={() => update({ fixedRrRatio: rr })}
                  className={`px-2 py-0.5 rounded text-[10px] font-mono-tabular border cursor-pointer transition-colors whitespace-nowrap ${
                    draft.fixedRrRatio === rr
                      ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200 font-semibold'
                      : 'bg-black/20 border-white/[0.08] text-muted-foreground hover:text-foreground'
                  }`}
                >
                  1:{rr}
                </button>
              ))}
            </div>
          </div>
        )}

        {draft.tpMode !== 'fixed_only' && (
          <div className="rounded-lg bg-sky-500/[0.05] border border-sky-400/20 p-2 space-y-1.5">
            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-1">
                <span className="text-[10px] text-sky-200/80 block">Activate at (+R)</span>
                <input
                  type="number"
                  min={0.25}
                  max={10}
                  step={0.25}
                  value={draft.trailingActivationR}
                  onChange={(e) =>
                    update({ trailingActivationR: Math.max(0.25, Number(e.target.value) || 2) })
                  }
                  className="w-full h-7 rounded-md bg-black/40 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-sky-200/80 block">Trail Unit</span>
                <select
                  value={draft.trailingCallbackMode}
                  onChange={(e) =>
                    update({
                      trailingCallbackMode: e.target.value as AutoTradeConfig['trailingCallbackMode'],
                    })
                  }
                  className="w-full h-7 rounded-md bg-black/40 border border-white/[0.12] px-2 text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                >
                  <option value="r">R Multiple</option>
                  <option value="atr">ATR Multiple</option>
                </select>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-1">
                <span className="text-[10px] text-sky-200/80 block">
                  Trail Dist ({draft.trailingCallbackMode === 'atr' ? '×ATR' : 'R · 1R = SL'})
                </span>
                <input
                  type="number"
                  min={0.1}
                  max={10}
                  step={0.1}
                  value={draft.trailingCallbackValue}
                  onChange={(e) =>
                    update({ trailingCallbackValue: Math.max(0.1, Number(e.target.value) || 1) })
                  }
                  className="w-full h-7 rounded-md bg-black/40 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-sky-200/80 block">Step Size (R)</span>
                <input
                  type="number"
                  min={0}
                  max={2}
                  step={0.05}
                  value={draft.trailingStepR}
                  onChange={(e) =>
                    update({ trailingStepR: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full h-7 rounded-md bg-black/40 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
            </div>
          </div>
        )}

        {/* Auto-Breakeven Protection */}
        <div className="rounded-lg bg-emerald-500/[0.04] border border-emerald-400/20 p-2 space-y-1.5">
          <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
            <span className="text-[10.5px] font-semibold text-emerald-200">
              Auto-Breakeven (+ Fees)
            </span>
            <input
              type="checkbox"
              checked={draft.breakevenEnabled ?? true}
              onChange={(e) => update({ breakevenEnabled: e.target.checked })}
              className="accent-emerald-400 w-3.5 h-3.5 cursor-pointer"
            />
          </label>
          {(draft.breakevenEnabled ?? true) && (
            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-1">
                <span className="text-[10px] text-emerald-200/80 block">Trigger at (+R)</span>
                <input
                  type="number"
                  min={0.25}
                  max={5}
                  step={0.25}
                  value={draft.breakevenTriggerR ?? 1}
                  onChange={(e) =>
                    update({
                      breakevenTriggerR: Math.max(0.25, Math.min(5, Number(e.target.value) || 1)),
                    })
                  }
                  className="w-full h-7 rounded-md bg-black/40 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-emerald-200/80 block">Fee Buffer (%)</span>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  value={draft.breakevenFeeBufferPct ?? 0.11}
                  onChange={(e) =>
                    update({
                      breakevenFeeBufferPct: Math.max(0, Math.min(1, Number(e.target.value) || 0)),
                    })
                  }
                  className="w-full h-7 rounded-md bg-black/40 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
            </div>
          )}
        </div>

        {/* Unfilled Limit Order Lifecycle */}
        <div className="rounded-lg bg-violet-500/[0.04] border border-violet-400/20 p-2 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold text-violet-200">
              Limit Expiry &amp; Auto-Cancel
            </span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={1}
                max={50}
                step={1}
                value={draft.limitExpiryBars ?? 6}
                onChange={(e) =>
                  update({
                    limitExpiryBars: Math.max(1, Math.min(50, Math.round(Number(e.target.value) || 6))),
                  })
                }
                className="w-14 h-6 rounded-md bg-black/40 border border-white/[0.12] px-1.5 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <span className="text-[10px] text-muted-foreground">bars</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[10px]">
            <label className="flex items-center gap-1.5 cursor-pointer select-none text-violet-100/85">
              <input
                type="checkbox"
                checked={draft.cancelLimitOnTpHit ?? true}
                onChange={(e) => update({ cancelLimitOnTpHit: e.target.checked })}
                className="accent-violet-400 w-3 h-3 cursor-pointer"
              />
              Cancel on TP hit
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer select-none text-violet-100/85">
              <input
                type="checkbox"
                checked={draft.cancelLimitOnOppositeBreak ?? true}
                onChange={(e) => update({ cancelLimitOnOppositeBreak: e.target.checked })}
                className="accent-violet-400 w-3 h-3 cursor-pointer"
              />
              Cancel on opp. break
            </label>
          </div>
        </div>

        <label className="flex items-center justify-between gap-2 pt-1 cursor-pointer select-none">
          <span className="text-[10.5px] text-muted-foreground">Ignore [TEST] alerts</span>
          <input
            type="checkbox"
            checked={draft.ignoreTestAlerts}
            onChange={(e) => update({ ignoreTestAlerts: e.target.checked })}
            className="accent-primary w-3.5 h-3.5 cursor-pointer"
          />
        </label>
      </div>
    </SurfaceCard>
  );

  const executionLogSection = (
    <section
      className={`rounded-xl bg-[#111722] border border-white/[0.08] px-3.5 py-3 flex flex-col min-h-0 ${
        fullscreenDesktop ? 'h-full overflow-hidden' : 'space-y-2.5'
      }`}
    >
      <div className="shrink-0 flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-primary shrink-0">
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-foreground/90 truncate">
            Execution Log ({logStats.filled} filled)
          </h3>
        </div>
        {logs.length > 0 && (
          <button
            type="button"
            onClick={onClearLogs}
            className="text-[10px] text-muted-foreground hover:text-rose-300 flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0"
            title="Clear auto-trade log"
          >
            <Trash2 className="w-3 h-3" aria-hidden="true" />
            Clear
          </button>
        )}
      </div>

      {logs.length === 0 ? (
        <div className="text-[10.5px] text-muted-foreground py-6 text-center">
          {config.enabled
            ? 'Listening for confirmed EMA / CSD candle-close alerts...'
            : 'Arm auto-trade to execute on confirmed EMA / CSD alerts.'}
        </div>
      ) : (
        <div className={`flex flex-col min-h-0 gap-2 ${fullscreenDesktop ? 'flex-1 pt-2.5' : ''}`}>
          {/* Summary Strip */}
          <div className="shrink-0 grid grid-cols-4 gap-1 rounded-lg bg-black/25 border border-white/[0.06] p-1.5 text-center font-mono-tabular">
            <div>
              <div className="text-[9px] uppercase tracking-wider text-muted-foreground">Filled</div>
              <div className="text-[11px] font-bold text-emerald-300">{logStats.filled}</div>
            </div>
            <div>
              <div className="text-[9px] uppercase tracking-wider text-muted-foreground">Skip</div>
              <div className="text-[11px] font-bold text-amber-300">{logStats.skipped}</div>
            </div>
            <div>
              <div className="text-[9px] uppercase tracking-wider text-muted-foreground">Err</div>
              <div className="text-[11px] font-bold text-rose-300">{logStats.error}</div>
            </div>
            <div>
              <div className="text-[9px] uppercase tracking-wider text-muted-foreground">Avg R:R</div>
              <div className="text-[11px] font-bold text-cyan-200">
                {logStats.avgRr !== null ? `1:${logStats.avgRr.toFixed(1)}` : '—'}
              </div>
            </div>
          </div>

          {/* Filter Tabs */}
          <div className="shrink-0 grid grid-cols-4 gap-1">
            {(
              [
                { id: 'all', label: `All ${logs.length}` },
                { id: 'filled', label: `Fill ${logStats.filled}` },
                { id: 'skipped', label: `Skip ${logStats.skipped}` },
                { id: 'error', label: `Err ${logStats.error}` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                data-testid={`auto-trade-log-filter-${tab.id}`}
                onClick={() => setLogFilter(tab.id)}
                className={`py-1 rounded-md text-[9.5px] font-mono-tabular font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                  logFilter === tab.id
                    ? 'bg-primary/20 border-primary/45 text-foreground'
                    : 'bg-black/20 border-white/[0.06] text-muted-foreground hover:text-foreground'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Log Entries */}
          {filteredLogs.length === 0 ? (
            <div className="text-[10.5px] text-muted-foreground py-4 text-center">
              No {logFilter} log entries yet.
            </div>
          ) : (
            <div
              className={`space-y-2 pr-0.5 overflow-y-auto overscroll-contain ${
                fullscreenDesktop ? 'flex-1 min-h-0' : 'max-h-96'
              }`}
            >
              {filteredLogs.map((entry) => {
                const isLong = entry.side === 'Buy';
                const isExpanded = Boolean(expandedLogIds[entry.id]);
                const scale = inferLogPriceScale(entry, instrumentsBySymbol);
                const eventLabels = formatMatchedEventLabels(entry.matchedEvents);
                const platformLabel =
                  entry.platform === 'paper'
                    ? 'Paper'
                    : bybitAccountNames?.[entry.platform] ??
                      DEFAULT_BYBIT_ACCOUNT_NAMES[entry.platform];
                const latencyLabel = formatLogLatency(entry.latencyMs);
                const summaryText =
                  entry.summary ||
                  buildAutoTradeLogSummary({
                    status: entry.status,
                    strategyTag: entry.strategyTag,
                    side: entry.side,
                    timeframe: entry.timeframe,
                    ruleName: entry.ruleName,
                    matchedEvents: entry.matchedEvents,
                    slSource: entry.slSource,
                    reason: entry.reason,
                    simulated: entry.simulated,
                  });
                const slPctValue =
                  typeof entry.slPct === 'number' && Number.isFinite(entry.slPct)
                    ? entry.slPct
                    : entry.entryPrice && entry.stopLoss
                      ? (Math.abs(entry.entryPrice - entry.stopLoss) / entry.entryPrice) * 100
                      : null;

                const borderClass =
                  entry.status === 'filled'
                    ? 'border-emerald-400/25'
                    : entry.status === 'error'
                      ? 'border-rose-400/30'
                      : 'border-amber-400/20';
                const statusTextColor =
                  entry.status === 'filled'
                    ? 'text-emerald-300'
                    : entry.status === 'error'
                      ? 'text-rose-300'
                      : 'text-amber-300';
                const hasPrices =
                  typeof entry.entryPrice === 'number' &&
                  entry.entryPrice > 0 &&
                  typeof entry.stopLoss === 'number' &&
                  entry.stopLoss > 0;

                return (
                  <div
                    key={entry.id}
                    data-testid="auto-trade-log-entry"
                    className={`rounded-lg bg-[#0C1119] border ${borderClass} p-2.5 text-[10.5px] space-y-2`}
                  >
                    {/* Row 1: Identity & Status */}
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-0.5 text-[9.5px] font-bold tracking-wider uppercase ${
                            isLong ? 'text-emerald-300' : 'text-rose-300'
                          }`}
                        >
                          {isLong ? (
                            <TrendingUp className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <TrendingDown className="w-3 h-3" aria-hidden="true" />
                          )}
                          {isLong ? 'Long' : 'Short'}
                        </span>
                        {onSelectSymbol ? (
                          <button
                            type="button"
                            onClick={() => onSelectSymbol(entry.symbol)}
                            className="font-bold font-mono-tabular text-foreground hover:text-primary transition-colors cursor-pointer truncate"
                            title={`Open ${entry.symbol} chart`}
                          >
                            {entry.symbol}
                          </button>
                        ) : (
                          <span className="font-bold font-mono-tabular text-foreground truncate">
                            {entry.symbol}
                          </span>
                        )}
                        <span className="text-[9.5px] font-mono-tabular text-muted-foreground">
                          · {entry.timeframe} · {entry.strategyTag}
                        </span>
                        {entry.orderType === 'Limit' ? (
                          <span className="px-1.5 py-0.2 rounded bg-violet-500/20 border border-violet-400/35 text-[8.5px] font-bold font-mono-tabular uppercase text-violet-200">
                            LIMIT
                          </span>
                        ) : (
                          <span className="text-[8.5px] font-mono-tabular uppercase text-muted-foreground/80">
                            MKT
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 font-mono-tabular">
                        <span className="text-[9.5px] text-muted-foreground">{platformLabel}</span>
                        <span className={`text-[9.5px] uppercase font-bold ${statusTextColor}`}>
                          {entry.simulated ? 'TEST' : entry.status}
                        </span>
                      </div>
                    </div>

                    {/* Row 2: Why It Triggered Summary */}
                    <p className="text-[10.5px] leading-snug text-foreground/90">
                      {summaryText}
                    </p>
                    {(entry.ruleName || eventLabels.length > 0) && (
                      <div className="text-[9.5px] font-mono-tabular text-muted-foreground">
                        {[entry.ruleName ? `Rule: ${entry.ruleName}` : null, ...eventLabels]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    )}

                    {/* Row 3: Exact Entry / SL / TP Grid */}
                    {hasPrices && (
                      <div className="grid grid-cols-3 gap-1 font-mono-tabular">
                        <div className="rounded-md bg-white/[0.03] border border-white/[0.06] px-2 py-1">
                          <div className="text-[8.5px] uppercase tracking-wider text-muted-foreground">
                            Entry
                          </div>
                          <div className="text-[11px] font-bold text-foreground truncate">
                            {formatPrice(entry.entryPrice, scale)}
                          </div>
                          <div className="text-[8.5px] text-muted-foreground truncate">
                            {(() => {
                              const srcLabel =
                                entry.entrySource ||
                                (entry.orderType === 'Limit' ? 'Limit' : 'Close');
                              if (
                                entry.orderType === 'Limit' &&
                                entry.symbol === symbol &&
                                typeof livePrice === 'number' &&
                                livePrice > 0 &&
                                typeof entry.entryPrice === 'number'
                              ) {
                                const dist = computeLimitFillDistancePct({
                                  side: entry.side,
                                  entryPrice: entry.entryPrice,
                                  livePrice,
                                });
                                if (dist !== null) {
                                  return `${srcLabel} · ${dist >= 0 ? `${dist.toFixed(2)}% away` : 'Crossed'}`;
                                }
                              }
                              return srcLabel;
                            })()}
                          </div>
                        </div>
                        <div className="rounded-md bg-rose-500/[0.06] border border-rose-400/20 px-2 py-1">
                          <div className="text-[8.5px] uppercase tracking-wider text-rose-300/80">
                            SL
                          </div>
                          <div className="text-[11px] font-bold text-rose-300 truncate">
                            {formatPrice(entry.stopLoss, scale)}
                          </div>
                          <div className="text-[8.5px] text-rose-200/75 truncate">
                            {slPctValue !== null ? `-${slPctValue.toFixed(2)}%` : entry.slSource ?? '—'}
                          </div>
                        </div>
                        <div className="rounded-md bg-emerald-500/[0.06] border border-emerald-400/20 px-2 py-1">
                          <div className="text-[8.5px] uppercase tracking-wider text-emerald-300/80">
                            TP
                          </div>
                          <div className="text-[11px] font-bold text-emerald-300 truncate">
                            {typeof entry.takeProfit === 'number' && entry.takeProfit > 0
                              ? formatPrice(entry.takeProfit, scale)
                              : 'Trailing'}
                          </div>
                          <div className="text-[8.5px] text-emerald-200/75 truncate">
                            {typeof entry.riskReward === 'number' && entry.riskReward > 0
                              ? `1:${entry.riskReward.toFixed(2)} R`
                              : entry.trailingSummary ?? 'Trail'}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Row 4: Timing Bar & Expand Toggle */}
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06] font-mono-tabular text-[9.5px] text-muted-foreground">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                        <span title={`Executed at ${formatLogDateTime(entry.timestampMs)}`}>
                          {formatLogDateTime(entry.timestampMs)}
                        </span>
                        {entry.candleCloseMs ? (
                          <span title={`Trigger bar closed at ${formatLogDateTime(entry.candleCloseMs)}`}>
                            Bar {formatLogTime(entry.candleCloseMs)}
                          </span>
                        ) : null}
                        {latencyLabel && (
                          <span
                            className="text-cyan-300/90"
                            title="Delay between alert trigger and order execution"
                          >
                            {latencyLabel}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleLogExpanded(entry.id)}
                        className="inline-flex items-center gap-0.5 text-[9.5px] text-primary hover:text-primary/80 shrink-0 cursor-pointer whitespace-nowrap"
                      >
                        {isExpanded ? 'Less' : 'Details'}
                        {isExpanded ? (
                          <ChevronUp className="w-3 h-3" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="w-3 h-3" aria-hidden="true" />
                        )}
                      </button>
                    </div>

                    {/* Expandable Details */}
                    {isExpanded && (
                      <div className="rounded-md bg-black/35 border border-white/[0.06] p-2 space-y-1.5 text-[9.5px] font-mono-tabular">
                        <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                          <div className="flex justify-between gap-1">
                            <span className="text-muted-foreground">Qty</span>
                            <span className="text-foreground">{formatQtyCompact(entry.qty)}</span>
                          </div>
                          <div className="flex justify-between gap-1">
                            <span className="text-muted-foreground">Risk</span>
                            <span className="text-rose-200">
                              {typeof entry.riskUsd === 'number' ? `$${entry.riskUsd.toFixed(2)}` : '—'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-1">
                            <span className="text-muted-foreground">Est. Reward</span>
                            <span className="text-emerald-200">
                              {typeof entry.rewardUsd === 'number' ? `$${entry.rewardUsd.toFixed(2)}` : 'Trail'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-1">
                            <span className="text-muted-foreground">Lev</span>
                            <span className="text-foreground">
                              {entry.leverage ? `${entry.leverage}×` : '—'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-1">
                            <span className="text-muted-foreground">Notional</span>
                            <span className="text-foreground">
                              {typeof entry.notionalUsd === 'number'
                                ? `$${entry.notionalUsd.toFixed(2)}`
                                : '—'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-1">
                            <span className="text-muted-foreground">Margin</span>
                            <span className="text-foreground">
                              {typeof entry.marginUsd === 'number'
                                ? `$${entry.marginUsd.toFixed(2)}`
                                : '—'}
                            </span>
                          </div>
                          {entry.slSource && (
                            <div className="col-span-2 flex justify-between gap-2">
                              <span className="text-muted-foreground">SL Rule</span>
                              <span className="text-foreground/90 text-right">{entry.slSource}</span>
                            </div>
                          )}
                          {typeof entry.atrValue === 'number' && entry.atrValue > 0 && (
                            <div className="flex justify-between gap-1">
                              <span className="text-muted-foreground">ATR</span>
                              <span className="text-foreground">
                                {formatPrice(entry.atrValue, scale)}
                              </span>
                            </div>
                          )}
                          {typeof entry.internalSwingLow === 'number' && entry.internalSwingLow > 0 && (
                            <div className="flex justify-between gap-1">
                              <span className="text-muted-foreground">Int. Low</span>
                              <span className="text-foreground">
                                {formatPrice(entry.internalSwingLow, scale)}
                              </span>
                            </div>
                          )}
                          {typeof entry.internalSwingHigh === 'number' && entry.internalSwingHigh > 0 && (
                            <div className="flex justify-between gap-1">
                              <span className="text-muted-foreground">Int. High</span>
                              <span className="text-foreground">
                                {formatPrice(entry.internalSwingHigh, scale)}
                              </span>
                            </div>
                          )}
                          {entry.trailingSummary && (
                            <div className="col-span-2 flex justify-between gap-2">
                              <span className="text-muted-foreground">Trailing</span>
                              <span className="text-sky-200 text-right">
                                {entry.trailingSummary}
                                {typeof entry.trailingActivationPrice === 'number' &&
                                entry.trailingActivationPrice > 0
                                  ? ` @ ${formatPrice(entry.trailingActivationPrice, scale)}`
                                  : ''}
                              </span>
                            </div>
                          )}
                          {entry.alertTriggeredAtMs && (
                            <div className="col-span-2 flex justify-between gap-2">
                              <span className="text-muted-foreground">Alert Fired</span>
                              <span className="text-foreground/90">
                                {formatLogDateTime(entry.alertTriggeredAtMs)}
                              </span>
                            </div>
                          )}
                          {entry.orderId && (
                            <div className="col-span-2 flex justify-between gap-2">
                              <span className="text-muted-foreground shrink-0">Order ID</span>
                              <span className="text-foreground/80 truncate select-all">
                                {entry.orderId}
                              </span>
                            </div>
                          )}
                        </div>
                        {entry.alertMessage && (
                          <div className="pt-1 border-t border-white/[0.06] text-[9.5px] font-sans text-muted-foreground break-words">
                            <span className="text-foreground/70 font-medium">Alert: </span>
                            {entry.alertMessage}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );

  const statusLine = config.enabled
    ? `${armedPlatforms.length}/3 armed · ${activeStrategySummary}`
    : `Paused · ${activeStrategySummary}`;

  return (
    <div
      data-testid="auto-trade-panel"
      className={`flex flex-col h-full min-h-0 text-foreground overflow-hidden ${
        fullscreenDesktop ? 'bg-[#0B0E14]' : 'bg-background/95'
      }`}
    >
      {/* Top Bar */}
      <header
        className={`shrink-0 border-b border-white/[0.08] flex items-center justify-between gap-3 ${
          fullscreenDesktop ? 'h-14 px-5 bg-[#0F141D]' : 'px-3 py-2.5 bg-card/75 backdrop-blur-xl'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          {fullscreenDesktop && onClose && (
            <button
              type="button"
              data-testid="auto-trade-back-btn"
              onClick={onClose}
              className="px-2.5 py-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.09] text-[11px] font-medium text-foreground flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
              title="Back to Chart (Esc)"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Chart</span>
            </button>
          )}
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-7 h-7 rounded-lg flex items-center justify-center border shrink-0 transition-colors ${
                config.enabled
                  ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                  : 'bg-white/[0.04] border-white/[0.1] text-muted-foreground'
              }`}
            >
              <Bot className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold tracking-tight truncate whitespace-nowrap">
                  Auto Trade
                </span>
                {isDirty && (
                  <span className="text-[9.5px] font-semibold uppercase tracking-wider text-amber-300 shrink-0 whitespace-nowrap">
                    · Unsaved
                  </span>
                )}
              </div>
              <div className="text-[10px] text-muted-foreground truncate font-mono-tabular">
                {statusLine}
              </div>
            </div>
          </div>

          {fullscreenDesktop && (
            <div className="hidden md:flex items-center gap-1 ml-2 bg-black/35 p-0.5 rounded-lg border border-white/[0.08] shrink-0">
              <button
                type="button"
                data-testid="auto-trade-tab-strategy"
                onClick={() => setPanelTab('strategy')}
                className={`px-3 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  panelTab === 'strategy'
                    ? 'bg-primary/25 text-foreground border border-primary/40'
                    : 'text-muted-foreground hover:text-foreground border border-transparent'
                }`}
              >
                Strategy &amp; Logs
              </button>
              <button
                type="button"
                data-testid="auto-trade-tab-prop-guard"
                onClick={() => setPanelTab('prop_guard')}
                className={`px-3 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  panelTab === 'prop_guard'
                    ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                    : 'text-muted-foreground hover:text-foreground border border-transparent'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                Prop Guard (CFT)
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="auto-trade-save-btn"
            onClick={handleSave}
            disabled={!isDirty && !justSaved}
            className={`px-2.5 py-1.5 rounded-lg text-[10.5px] font-bold flex items-center gap-1 transition-colors cursor-pointer border whitespace-nowrap shrink-0 active:scale-95 ${
              isDirty
                ? 'bg-primary/25 text-primary border-primary/50 hover:bg-primary/35'
                : justSaved
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                  : 'bg-white/[0.04] text-muted-foreground border-white/[0.08] cursor-default opacity-70'
            }`}
            title="Save auto-trade settings"
          >
            {justSaved && !isDirty ? (
              <Check className="w-3 h-3" aria-hidden="true" />
            ) : (
              <Save className="w-3 h-3" aria-hidden="true" />
            )}
            <span>{justSaved && !isDirty ? 'Saved' : 'Save'}</span>
          </button>

          {armedPlatforms.length > 0 && (
            <button
              type="button"
              data-testid="auto-trade-kill-switch-btn"
              onClick={() => {
                setKillConfirmOpen((prev) => !prev);
                void triggerHaptic('light');
              }}
              title="Kill Switch: disarm Paper, bybit_1, and bybit_2 on all synced devices"
              className={`px-2.5 py-1.5 rounded-lg text-[10.5px] font-bold flex items-center gap-1 transition-colors cursor-pointer border whitespace-nowrap shrink-0 active:scale-95 ${
                killConfirmOpen
                  ? 'bg-rose-500/30 text-rose-100 border-rose-400/60'
                  : 'bg-rose-500/15 text-rose-300 border-rose-400/40 hover:bg-rose-500/25'
              }`}
            >
              <Power className="w-3 h-3" aria-hidden="true" />
              <span>Kill</span>
            </button>
          )}

          <button
            type="button"
            role="switch"
            aria-checked={config.enabled}
            data-testid="auto-trade-arm-toggle"
            onClick={handleToggleArm}
            title={
              armedPlatforms.length > 0
                ? 'Open Kill Switch confirmation to disarm all armed accounts'
                : `Arm ${draft.platform}`
            }
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold tracking-wide transition-colors cursor-pointer border whitespace-nowrap shrink-0 active:scale-95 ${
              config.enabled
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/45 hover:bg-emerald-500/30'
                : 'bg-white/[0.05] text-foreground/85 border-white/[0.12] hover:bg-white/[0.1]'
            }`}
          >
            {armedPlatforms.length > 1
              ? `${armedPlatforms.length} ARMED`
              : config.enabled
                ? 'ARMED'
                : 'ARM'}
          </button>

          {fullscreenDesktop && onClose && (
            <button
              type="button"
              data-testid="auto-trade-close-btn"
              onClick={onClose}
              title="Close Auto Trade (Esc)"
              className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.1] text-muted-foreground hover:text-foreground cursor-pointer transition-colors shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      {/* Kill Switch Inline Yes/No Confirmation */}
      {killConfirmOpen && armedPlatforms.length > 0 && (
        <div
          role="alertdialog"
          aria-label="Confirm disarm all platforms"
          data-testid="auto-trade-kill-confirm"
          className={`shrink-0 border-b border-rose-400/35 bg-rose-950/60 flex gap-2 ${
            fullscreenDesktop
              ? 'px-5 py-2.5 flex-row items-center justify-between'
              : 'px-3 py-2 flex-col'
          }`}
        >
          <div className="flex items-start gap-2 text-[11px] leading-snug text-rose-100">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-300" aria-hidden="true" />
            <span>
              Disarm all armed platforms (
              <span className="font-mono-tabular font-semibold">
                {armedPlatforms.map((p) => (p === 'paper' ? 'Paper' : p)).join(', ')}
              </span>
              ) across all synced devices?
            </span>
          </div>
          <div className={`flex items-center gap-1.5 shrink-0 ${fullscreenDesktop ? '' : 'grid grid-cols-2'}`}>
            <button
              type="button"
              data-testid="auto-trade-kill-yes"
              onClick={handleConfirmKillAll}
              className="py-1.5 px-3 rounded-lg bg-rose-500/30 hover:bg-rose-500/45 border border-rose-400/60 text-rose-50 text-[10.5px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap active:scale-[0.98]"
            >
              <Power className="w-3 h-3" aria-hidden="true" />
              Yes, Disarm All
            </button>
            <button
              type="button"
              data-testid="auto-trade-kill-no"
              onClick={() => setKillConfirmOpen(false)}
              className="py-1.5 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.14] text-foreground text-[10.5px] font-semibold cursor-pointer transition-colors whitespace-nowrap active:scale-[0.98]"
            >
              No, Keep Armed
            </button>
          </div>
        </div>
      )}

      {justKilled && !config.enabled && !killConfirmOpen && (
        <div
          data-testid="auto-trade-kill-done"
          className={`shrink-0 px-4 py-1.5 border-b text-[10.5px] font-semibold flex items-center gap-1.5 ${
            syncStatus === 'retrying'
              ? 'border-amber-400/30 bg-amber-500/10 text-amber-200'
              : syncStatus === 'synced'
                ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-200'
                : 'border-sky-400/25 bg-sky-500/10 text-sky-200'
          }`}
        >
          {syncStatus === 'retrying' ? (
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>
            {syncStatus === 'synced'
              ? 'Kill Switch executed — all platforms disarmed & synced.'
              : syncStatus === 'retrying'
                ? 'Kill Switch saved locally — cloud sync pending, will retry on reconnect.'
                : 'Kill Switch executed — disarmed locally, syncing to devices...'}
          </span>
        </div>
      )}

      {/* Mode Switcher for mobile / narrow side panel (or md-below on fullscreen) */}
      {!fullscreenDesktop && (
        <div className="shrink-0 px-3 py-1.5 border-b border-white/[0.06] bg-card/55 backdrop-blur-lg flex items-center gap-1.5">
          <div className="grid grid-cols-2 gap-1 flex-1 bg-black/25 p-0.5 rounded-lg border border-white/[0.07]">
            <button
              type="button"
              data-testid="auto-trade-tab-strategy"
              onClick={() => setPanelTab('strategy')}
              className={`py-1 rounded-md text-[10.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                panelTab === 'strategy'
                  ? 'bg-primary/25 text-foreground border border-primary/40'
                  : 'text-muted-foreground hover:text-foreground border border-transparent'
              }`}
            >
              Strategy &amp; Logs
            </button>
            <button
              type="button"
              data-testid="auto-trade-tab-prop-guard"
              onClick={() => setPanelTab('prop_guard')}
              className={`py-1 rounded-md text-[10.5px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                panelTab === 'prop_guard'
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                  : 'text-muted-foreground hover:text-foreground border border-transparent'
              }`}
            >
              <ShieldCheck className="w-3 h-3" aria-hidden="true" />
              Prop Guard (CFT)
            </button>
          </div>
          {panelTab === 'prop_guard' && !compact && (
            <button
              type="button"
              onClick={() => setGuardModalOpen(true)}
              title="Open side-by-side dual-account view"
              className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.1] text-muted-foreground hover:text-foreground cursor-pointer transition-colors shrink-0"
            >
              <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {panelTab === 'prop_guard' ? (
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-8">
          <div className={fullscreenDesktop ? 'max-w-[1440px] mx-auto px-6 py-5' : ''}>
            <PropFirmGuardPanel wide={fullscreenDesktop} onSelectSymbol={onSelectSymbol} />
          </div>
        </div>
      ) : (
        <>
          {fullscreenDesktop ? (
            <div className="flex-1 min-h-0 overflow-hidden">
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 max-w-[1680px] w-full mx-auto px-5 py-4 h-full min-h-0">
                {/* Left Column: Accounts + Quick Arm + Live Preview + Armed Summary */}
                <div className="xl:col-span-4 min-h-0 overflow-y-auto overscroll-contain space-y-3.5 pr-1 pb-6">
                  {accountsSection}
                  {livePreviewSection}
                  {armedSummarySection}
                </div>

                {/* Center Column: Independent Per-Account Risk + Strategy + TFs + Entry/SL/TP */}
                <div className="xl:col-span-5 min-h-0 overflow-y-auto overscroll-contain space-y-3.5 pr-1 pb-6">
                  {riskSection}
                  {strategySection}
                  {timeframesSection}
                  {entryExitSection}
                </div>

                {/* Right Column: Full-height Execution Log */}
                <div className="xl:col-span-3 min-h-0 flex flex-col overflow-hidden pb-2">
                  {executionLogSection}
                </div>
              </div>
            </div>
          ) : (
            <div
              className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${
                compact ? 'px-2.5 py-2.5 space-y-2.5 pb-6' : 'px-3 py-3 space-y-3 pb-8'
              }`}
            >
              {armedSummarySection}
              {accountsSection}
              {livePreviewSection}
              {riskSection}
              {strategySection}
              {timeframesSection}
              {entryExitSection}
              {executionLogSection}
            </div>
          )}

          {/* Sticky Footer Save Bar */}
          {(isDirty || justSaved) && (
            <div
              className={`shrink-0 border-t border-white/[0.1] bg-[#0F141D] flex items-center justify-between gap-2 ${
                fullscreenDesktop ? 'px-5 py-2.5' : 'px-3 py-2'
              }`}
            >
              <div className="text-[10.5px] font-medium truncate">
                {isDirty ? (
                  <span className="text-amber-300">Unsaved changes</span>
                ) : (
                  <span className="text-emerald-300 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Auto-trade settings saved
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {isDirty && (
                  <button
                    type="button"
                    onClick={handleDiscard}
                    className="px-2.5 py-1 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.08] text-[10.5px] text-muted-foreground hover:text-foreground flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    Reset
                  </button>
                )}
                <button
                  type="button"
                  data-testid="auto-trade-footer-save-btn"
                  onClick={handleSave}
                  disabled={!isDirty}
                  className="px-3 py-1 rounded-lg bg-primary hover:bg-primary/90 disabled:opacity-40 text-primary-foreground text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <Save className="w-3 h-3" aria-hidden="true" />
                  Save Settings
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Spacious Side-by-Side Dual-Account Prop Guard Modal */}
      {guardModalOpen && (
        <div
          className="fixed inset-0 z-[120] bg-black/70 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setGuardModalOpen(false)}
        >
          <div
            className="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-2xl border border-white/[0.12] bg-background/95 backdrop-blur-2xl shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <PropFirmGuardPanel
              wide
              onSelectSymbol={(sym) => {
                onSelectSymbol?.(sym);
                setGuardModalOpen(false);
              }}
              onClose={() => setGuardModalOpen(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
});
