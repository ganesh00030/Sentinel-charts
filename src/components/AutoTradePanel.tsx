import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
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
  formatMatchedEventLabels,
  getArmedPlatforms,
  mapBybitIntervalToSmcTf,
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
}

function GlassSection({
  title,
  icon,
  rightSlot,
  children,
  accentClass = 'from-white/[0.14] via-white/[0.04] to-white/[0.01]',
}: {
  title: string;
  icon: ReactNode;
  rightSlot?: ReactNode;
  children: ReactNode;
  accentClass?: string;
}) {
  return (
    <div className={`rounded-xl bg-gradient-to-br ${accentClass} p-[1px] shadow-[0_6px_24px_-12px_rgba(0,0,0,0.65)]`}>
      <section className="rounded-[11px] bg-card/75 backdrop-blur-xl px-3 py-2.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.06]">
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
    </div>
  );
}

function getBybitEnvLabel(status: BybitTradeStatus | null | undefined): string {
  if (!status?.connected) return 'Offline';
  if (status.environment === 'demo') return 'DEMO';
  if (status.environment === 'testnet' || status.testnet) return 'TESTNET';
  return 'MAINNET';
}

function getBybitAvailableBalance(dashboard: BybitTradeDashboard | null | undefined): number {
  const raw = dashboard?.wallet?.totalAvailableBalance ?? dashboard?.wallet?.totalEquity ?? 0;
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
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
}: AutoTradePanelProps) {
  const [previewSide, setPreviewSide] = useState<'Buy' | 'Sell'>('Buy');
  const [panelTab, setPanelTab] = useState<'strategy' | 'prop_guard'>('strategy');
  const [guardModalOpen, setGuardModalOpen] = useState(false);
  const [logFilter, setLogFilter] = useState<'all' | 'filled' | 'skipped' | 'error'>('all');
  const [expandedLogIds, setExpandedLogIds] = useState<Record<string, boolean>>({});
  const [draft, setDraft] = useState<AutoTradeConfig>(config);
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
    if (!killConfirmOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setKillConfirmOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [killConfirmOpen]);

  const update = (patch: Partial<AutoTradeConfig>) => {
    setJustSaved(false);
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const handleSave = () => {
    onChangeConfig(draft);
    setJustSaved(true);
    void triggerHaptic('light');
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => setJustSaved(false), 2200);
  };

  const handleDiscard = () => {
    setDraft(config);
    setJustSaved(false);
  };

  const armedPlatforms = useMemo(() => getArmedPlatforms(config), [config]);
  const draftArmedPlatforms = useMemo(() => getArmedPlatforms(draft), [draft]);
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
    setJustSaved(true);
    void triggerHaptic('medium');
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => setJustSaved(false), 2000);
    if (killTimerRef.current) clearTimeout(killTimerRef.current);
    killTimerRef.current = setTimeout(() => setJustKilled(false), 2400);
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
    setJustSaved(true);
    void triggerHaptic('medium');
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => setJustSaved(false), 2000);
  };

  const handleToggleAccountArm = (target: AutoTradePlatform) => {
    const cur = draft.armedAccounts ?? { paper: false, bybit_1: false, bybit_2: false };
    const nextArmed = {
      ...cur,
      [target]: !cur[target],
    };
    const next: AutoTradeConfig = {
      ...draft,
      platform: target,
      armedAccounts: nextArmed,
      enabled: nextArmed.paper || nextArmed.bybit_1 || nextArmed.bybit_2,
    };
    setDraft(next);
    onChangeConfig(next);
    setJustSaved(true);
    void triggerHaptic('medium');
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => setJustSaved(false), 1800);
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
    setJustSaved(true);
    void triggerHaptic('light');
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => setJustSaved(false), 1600);
  };

  const selectedPlatformBalance = useMemo(() => {
    if (draft.platform === 'paper') return paperBalanceUsd;
    return getBybitAvailableBalance(bybitDashboards?.[draft.platform]);
  }, [draft.platform, paperBalanceUsd, bybitDashboards]);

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
    const formatPlat = (p: AutoTradePlatform) =>
      p === 'paper'
        ? 'Sentinel Paper (Sim)'
        : `${bybitAccountNames?.[p] ?? DEFAULT_BYBIT_ACCOUNT_NAMES[p]} (${p})`;
    const activePlats = getArmedPlatforms(config);
    const platLabel =
      activePlats.length > 0
        ? activePlats.map(formatPlat).join(' + ')
        : formatPlat(config.platform);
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
      strategyLines.push({ tag: 'Alert Rules', items: ruleLabels });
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
    const pairText =
      config.symbolScope === 'active' ? `${symbol} only` : 'all alert pairs';
    const riskText =
      config.riskMode === 'risk_pct'
        ? `${config.riskValue}% balance`
        : `$${config.riskValue} fixed`;
    const slText =
      config.slMode === 'internal_swing'
        ? `Int. Swing (+${config.swingBufferTicks}t / ${config.swingBufferPct}%)`
        : config.slMode === 'atr'
          ? `${config.atrMultiplier}× ATR(${config.atrPeriod})`
          : `Hybrid (wider of Int. Swing or ${config.atrMultiplier}× ATR(${config.atrPeriod}))`;
    const exitText =
      config.tpMode === 'fixed_only'
        ? `Fixed 1:${config.fixedRrRatio} R:R`
        : config.tpMode === 'trailing_only'
          ? `Trailing SL only (+${config.trailingActivationR}R act, ${config.trailingCallbackValue}${config.trailingCallbackMode === 'atr' ? '×ATR' : 'R'} trail)`
          : `1:${config.fixedRrRatio} R:R + Trail (+${config.trailingActivationR}R act, ${config.trailingCallbackValue}${config.trailingCallbackMode === 'atr' ? '×ATR' : 'R'} cb)`;

    return {
      platLabel,
      routingSummary,
      strategyLines,
      dirText,
      pairText,
      riskText,
      slText,
      exitText,
      timeframesText: config.timeframes.join(', '),
      noSignalsSelected: strategyLines.every((l) => l.items.length === 0),
    };
  }, [config, bybitAccountNames, bybitStatuses, smcRules, symbol]);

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

  return (
    <div
      data-testid="auto-trade-panel"
      className="flex flex-col h-full min-h-0 bg-background/95 text-foreground overflow-hidden"
    >
      {/* Frosted Sticky Header */}
      <div className="shrink-0 px-3 py-2.5 border-b border-white/[0.08] bg-card/70 backdrop-blur-xl flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`w-7 h-7 rounded-lg flex items-center justify-center border shrink-0 transition-colors ${
              config.enabled
                ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300 shadow-[0_0_16px_-4px_rgba(16,185,129,0.55)]'
                : 'bg-white/[0.04] border-white/[0.1] text-muted-foreground'
            }`}
          >
            <Bot className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold tracking-tight truncate">Auto Trade</span>
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  config.enabled ? 'bg-emerald-400 animate-pulse' : 'bg-muted-foreground/50'
                }`}
                aria-hidden="true"
              />
              {isDirty && (
                <span className="text-[9px] font-semibold uppercase tracking-wider text-amber-300 shrink-0">
                  • Unsaved
                </span>
              )}
            </div>
            <div className="text-[10px] text-muted-foreground truncate font-mono-tabular">
              {config.enabled ? 'ARMED · Alert Trigger' : 'PAUSED'} · {activeStrategySummary}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="auto-trade-save-btn"
            onClick={handleSave}
            disabled={!isDirty && !justSaved}
            className={`px-2 py-1.5 rounded-lg text-[10.5px] font-bold flex items-center gap-1 transition-all cursor-pointer border active:scale-95 ${
              isDirty
                ? 'bg-primary/25 text-primary border-primary/50 hover:bg-primary/35 shadow-[0_0_14px_-6px_rgba(99,102,241,0.75)]'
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
              className={`px-2 py-1.5 rounded-lg text-[10.5px] font-bold flex items-center gap-1 transition-all cursor-pointer border active:scale-95 ${
                killConfirmOpen
                  ? 'bg-rose-500/30 text-rose-100 border-rose-400/60 shadow-[0_0_16px_-6px_rgba(244,63,94,0.85)]'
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
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold tracking-wide transition-all cursor-pointer border active:scale-95 ${
              config.enabled
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/45 hover:bg-emerald-500/30 shadow-[0_0_16px_-6px_rgba(16,185,129,0.7)]'
                : 'bg-white/[0.05] text-foreground/85 border-white/[0.12] hover:bg-white/[0.1]'
            }`}
          >
            {armedPlatforms.length > 1
              ? `${armedPlatforms.length} ARMED`
              : config.enabled
                ? 'ARMED'
                : 'ARM'}
          </button>
        </div>
      </div>

      {/* Kill Switch Inline Yes/No Confirmation */}
      {killConfirmOpen && armedPlatforms.length > 0 && (
        <div
          role="alertdialog"
          aria-label="Confirm disarm all platforms"
          data-testid="auto-trade-kill-confirm"
          className="shrink-0 px-3 py-2 border-b border-rose-400/35 bg-rose-950/55 backdrop-blur-xl flex flex-col gap-1.5"
        >
          <div className="flex items-start gap-1.5 text-[10.5px] leading-snug text-rose-100">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-300" aria-hidden="true" />
            <span>
              Disarm all armed platforms (
              <span className="font-mono-tabular font-semibold">
                {armedPlatforms.map((p) => (p === 'paper' ? 'Paper' : p)).join(', ')}
              </span>
              ) across all synced devices?
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              data-testid="auto-trade-kill-yes"
              onClick={handleConfirmKillAll}
              className="py-1.5 px-2 rounded-lg bg-rose-500/30 hover:bg-rose-500/45 border border-rose-400/60 text-rose-50 text-[10.5px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors active:scale-[0.98]"
            >
              <Power className="w-3 h-3" aria-hidden="true" />
              Yes, Disarm All
            </button>
            <button
              type="button"
              data-testid="auto-trade-kill-no"
              onClick={() => setKillConfirmOpen(false)}
              className="py-1.5 px-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.14] text-foreground text-[10.5px] font-semibold cursor-pointer transition-colors active:scale-[0.98]"
            >
              No, Keep Armed
            </button>
          </div>
        </div>
      )}

      {justKilled && !config.enabled && !killConfirmOpen && (
        <div
          data-testid="auto-trade-kill-done"
          className="shrink-0 px-3 py-1 border-b border-emerald-400/25 bg-emerald-500/10 text-[10px] font-semibold text-emerald-200 flex items-center gap-1.5"
        >
          <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>Kill Switch executed — all platforms disarmed &amp; synced.</span>
        </div>
      )}

      {/* Mode Switcher: Auto Trade Strategy vs Multi-Account Prop Guard (Bybit API Only) */}
      <div className="shrink-0 px-3 py-1.5 border-b border-white/[0.06] bg-card/55 backdrop-blur-lg flex items-center gap-1.5">
        <div className="grid grid-cols-2 gap-1 flex-1 bg-black/25 p-0.5 rounded-lg border border-white/[0.07]">
          <button
            type="button"
            data-testid="auto-trade-tab-strategy"
            onClick={() => setPanelTab('strategy')}
            className={`py-1 rounded-md text-[10.5px] font-semibold transition-colors cursor-pointer ${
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
            className={`py-1 rounded-md text-[10.5px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer ${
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

      {panelTab === 'prop_guard' ? (
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-6">
          <PropFirmGuardPanel wide={false} onSelectSymbol={onSelectSymbol} />
        </div>
      ) : (
        <>
      {/* Scrollable Body */}
      <div
        className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${
          compact ? 'px-2.5 py-2.5 space-y-2.5 pb-6' : 'px-3 py-3 space-y-3 pb-8'
        }`}
      >
        {/* 0. Active Armed Summary Description */}
        <GlassSection
          title={config.enabled ? 'Currently Armed' : 'Armed Setup Summary (Paused)'}
          icon={<CheckCircle2 className={`w-3.5 h-3.5 ${config.enabled ? 'text-emerald-400' : 'text-muted-foreground'}`} aria-hidden="true" />}
          accentClass={
            config.enabled
              ? 'from-emerald-400/40 via-cyan-400/15 to-transparent'
              : 'from-white/[0.12] via-white/[0.04] to-transparent'
          }
          rightSlot={
            <span
              className={`text-[9.5px] font-mono-tabular font-semibold uppercase ${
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

            <div className="grid grid-cols-1 gap-0.5 pt-1 border-t border-white/[0.06] text-[10px] font-mono-tabular text-muted-foreground">
              {bothConfigBybitArmed && armedDescription.routingSummary && (
                <div>
                  <span className="text-cyan-300/90">Bybit Routing:</span>{' '}
                  {armedDescription.routingSummary}
                </div>
              )}
              <div>
                <span className="text-foreground/75">Risk:</span>{' '}
                {armedDescription.riskText} · {config.leverage}x · max {config.maxConcurrentPositions} open · {config.cooldownMinutes}m cooldown
              </div>
              <div>
                <span className="text-foreground/75">SL:</span> {armedDescription.slText}
              </div>
              <div>
                <span className="text-foreground/75">Exit:</span> {armedDescription.exitText}
              </div>
            </div>
          </div>
        </GlassSection>

        {/* 1. Independent Accounts (Paper / bybit_1 / bybit_2) */}
        <GlassSection
          title="Accounts (Arm Individually)"
          icon={<Zap className="w-3.5 h-3.5" aria-hidden="true" />}
          accentClass={
            config.enabled
              ? 'from-emerald-400/35 via-white/[0.08] to-cyan-400/15'
              : 'from-white/[0.14] via-white/[0.04] to-white/[0.01]'
          }
          rightSlot={
            <span className="text-[10px] font-mono-tabular text-muted-foreground">
              {draftArmedPlatforms.length}/3 armed
            </span>
          }
        >
          <div className="grid grid-cols-1 gap-1.5">
            {(['paper', ...BYBIT_ACCOUNT_SLOTS] as AutoTradePlatform[]).map((platform) => {
              const isSelected = draft.platform === platform;
              const isArmed = Boolean(draft.armedAccounts?.[platform]);
              const isPaper = platform === 'paper';
              const status = isPaper ? null : bybitStatuses?.[platform] ?? null;
              const bal = isPaper
                ? paperBalanceUsd
                : getBybitAvailableBalance(bybitDashboards?.[platform]);
              const label = isPaper
                ? 'Sentinel Paper'
                : bybitAccountNames?.[platform] ?? DEFAULT_BYBIT_ACCOUNT_NAMES[platform];
              const envText = isPaper ? 'SIM · ISOLATED' : getBybitEnvLabel(status);
              const isConnected = isPaper || Boolean(status?.connected);

              return (
                <div
                  key={platform}
                  data-testid={`auto-trade-platform-${platform}`}
                  onClick={() => update({ platform })}
                  className={`w-full px-2.5 py-2 rounded-lg border text-left flex items-center gap-2 transition-all cursor-pointer ${
                    isArmed
                      ? 'bg-emerald-500/[0.1] border-emerald-400/40 text-foreground shadow-[inset_0_1px_0_0_rgba(16,185,129,0.16)]'
                      : isSelected
                        ? 'bg-primary/15 border-primary/45 text-foreground shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]'
                        : 'bg-white/[0.025] border-white/[0.07] text-muted-foreground hover:bg-white/[0.06] hover:text-foreground'
                  }`}
                >
                  <div className="shrink-0">
                    {isPaper ? (
                      <SentinelBotLogo className="w-4 h-4" />
                    ) : (
                      <BybitLogoIcon className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11.5px] font-semibold truncate">{label}</span>
                      <span
                        className={`text-[8.5px] font-mono-tabular uppercase px-1 py-0.2 rounded border ${
                          isPaper
                            ? 'border-cyan-400/25 text-cyan-300 bg-cyan-500/10'
                            : isConnected
                              ? 'border-emerald-400/25 text-emerald-300 bg-emerald-500/10'
                              : 'border-white/[0.08] text-muted-foreground bg-white/[0.03]'
                        }`}
                      >
                        {envText}
                      </span>
                    </div>
                    <div className="text-[9.5px] font-mono-tabular text-muted-foreground">
                      {isConnected
                        ? `$${bal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        : 'Offline'}
                      {isPaper ? ` · ${paperOpenPositionsCount}/${draft.maxConcurrentPositions} open` : ` · ${platform}`}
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
                    className={`shrink-0 px-2 py-1 rounded-md text-[9.5px] font-bold uppercase tracking-wider border transition-all cursor-pointer active:scale-95 ${
                      isArmed
                        ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200 shadow-[0_0_10px_-4px_rgba(16,185,129,0.8)]'
                        : 'bg-white/[0.04] border-white/[0.12] text-muted-foreground hover:text-foreground hover:bg-white/[0.09]'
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
              className="rounded-lg border border-cyan-400/30 bg-cyan-500/[0.06] p-2 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[9.5px] font-bold uppercase tracking-wider text-cyan-200">
                  Both Bybit Armed · Routing
                </span>
                <span className="text-[8.5px] font-mono-tabular text-cyan-300/85">
                  Same-Ticker Mutex ON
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
                    className={`py-1 px-1 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer ${
                      draft.bybitRoutingMode === opt.id
                        ? 'bg-cyan-500/25 border-cyan-400/50 text-foreground'
                        : 'bg-white/[0.03] border-white/[0.08] text-muted-foreground hover:text-foreground'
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
                      className={`px-2 py-0.5 rounded text-[9.5px] font-mono-tabular border cursor-pointer ${
                        draft.bybitPrimaryAccount === slot
                          ? 'bg-cyan-500/25 border-cyan-400/45 text-cyan-200 font-bold'
                          : 'bg-white/[0.03] border-white/[0.08] text-muted-foreground'
                      }`}
                    >
                      {slot}
                    </button>
                  ))}
                </div>
              )}
              <p className="text-[9px] text-muted-foreground leading-snug">
                {draft.bybitRoutingMode === 'ROTATE_ALTERNATING'
                  ? 'Alternates new tickers between bybit_1 & bybit_2 so they never collide.'
                  : draft.bybitRoutingMode === 'ALLOW_BOTH_COPY'
                    ? 'Copies exact setup params to both enabled accounts; mutex blocks same-ticker conflicts.'
                    : `Sends live Bybit alerts exclusively to ${draft.bybitPrimaryAccount}.`}{' '}
                Paper remains completely isolated.
              </p>
            </div>
          )}

          {selectedBybitOffline && (
            <div className="flex items-start gap-1.5 rounded-lg border border-amber-400/30 bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] text-amber-200/95">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-300" aria-hidden="true" />
              <span>Connect this Bybit account in the Trade panel before arming live auto-execution.</span>
            </div>
          )}
        </GlassSection>

        {/* 2. Closed-Candle Live Setup Preview */}
        <GlassSection
          title={`Live Preview · ${symbol} ${activeTfLabel}`}
          icon={<Activity className="w-3.5 h-3.5" aria-hidden="true" />}
          accentClass={
            previewSide === 'Buy'
              ? 'from-emerald-400/25 via-white/[0.05] to-transparent'
              : 'from-rose-400/25 via-white/[0.05] to-transparent'
          }
          rightSlot={
            <div className="flex items-center gap-0.5 rounded-md bg-white/[0.04] p-0.5 border border-white/[0.08]">
              <button
                type="button"
                onClick={() => setPreviewSide('Buy')}
                className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold cursor-pointer transition-colors ${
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
                className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold cursor-pointer transition-colors ${
                  previewSide === 'Sell'
                    ? 'bg-rose-500/25 text-rose-300'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                SHORT
              </button>
            </div>
          }
        >
          <div className="grid grid-cols-3 gap-1.5 font-mono-tabular text-[10.5px]">
            <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-2 py-1.5">
              <div className="text-[9px] uppercase text-muted-foreground">Entry (Close)</div>
              <div className="font-bold text-foreground mt-0.5">
                {previewSetup.entryPrice > 0 ? formatPrice(previewSetup.entryPrice, previewSetup.priceScale) : '—'}
              </div>
            </div>
            <div className="rounded-lg bg-rose-500/[0.07] border border-rose-400/20 px-2 py-1.5">
              <div className="text-[9px] uppercase text-rose-300/80">Stop Loss</div>
              <div className="font-bold text-rose-300 mt-0.5">
                {previewSetup.stopLoss > 0 ? formatPrice(previewSetup.stopLoss, previewSetup.priceScale) : '—'}
              </div>
            </div>
            <div className="rounded-lg bg-emerald-500/[0.07] border border-emerald-400/20 px-2 py-1.5">
              <div className="text-[9px] uppercase text-emerald-300/80">
                {previewSetup.takeProfit !== null ? `TP ${previewSetup.riskReward ? `${previewSetup.riskReward.toFixed(1)}R` : ''}` : 'TP Runner'}
              </div>
              <div className="font-bold text-emerald-300 mt-0.5">
                {previewSetup.takeProfit !== null
                  ? formatPrice(previewSetup.takeProfit, previewSetup.priceScale)
                  : 'Trailing'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10.5px] font-mono-tabular pt-0.5">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">SL Source</span>
              <span className="text-foreground/90 font-medium truncate max-w-[110px]" title={previewSetup.slSource}>
                {previewSetup.slSource}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">SL Dist</span>
              <span className="text-rose-300 font-medium">{previewSetup.slPct > 0 ? `${previewSetup.slPct.toFixed(2)}%` : '—'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Qty / Risk</span>
              <span className="text-foreground font-medium">
                {previewSetup.qty > 0 ? `${previewSetup.qty} · $${previewSetup.riskUsd.toFixed(2)}` : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Margin</span>
              <span className="text-foreground/90 font-medium">
                {previewSetup.marginUsd > 0 ? `$${previewSetup.marginUsd.toFixed(2)}` : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">ATR({draft.atrPeriod})</span>
              <span className="text-fuchsia-300/90">
                {previewSetup.atrValue !== null ? formatPrice(previewSetup.atrValue, previewSetup.priceScale) : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Int. L / H</span>
              <span className="text-cyan-300/90 truncate max-w-[125px]">
                {previewSetup.internalSwingLow !== null ? formatPrice(previewSetup.internalSwingLow, previewSetup.priceScale) : '—'}
                {' / '}
                {previewSetup.internalSwingHigh !== null ? formatPrice(previewSetup.internalSwingHigh, previewSetup.priceScale) : '—'}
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
              className="w-full py-1.5 px-2.5 rounded-lg bg-primary/20 hover:bg-primary/30 disabled:opacity-40 disabled:cursor-not-allowed border border-primary/40 text-primary text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Play className="w-3 h-3" aria-hidden="true" />
              <span>Execute Paper Test ({previewSide === 'Buy' ? 'LONG' : 'SHORT'})</span>
            </button>
          )}
        </GlassSection>

        {/* 3. Editable Risk Size */}
        <GlassSection
          title="Risk & Position Sizing"
          icon={<Shield className="w-3.5 h-3.5" aria-hidden="true" />}
        >
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-white/[0.03] p-0.5 border border-white/[0.07]">
            <button
              type="button"
              onClick={() => update({ riskMode: 'risk_pct', riskValue: draft.riskMode === 'risk_pct' ? draft.riskValue : 1 })}
              className={`py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                draft.riskMode === 'risk_pct'
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              % of Balance
            </button>
            <button
              type="button"
              onClick={() => update({ riskMode: 'risk_usd', riskValue: draft.riskMode === 'risk_usd' ? draft.riskValue : 50 })}
              className={`py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                draft.riskMode === 'risk_usd'
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Fixed USD ($)
            </button>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-[11px] text-muted-foreground shrink-0">
              {draft.riskMode === 'risk_pct' ? 'Risk %' : 'Risk $'}
            </label>
            <input
              type="number"
              min={draft.riskMode === 'risk_pct' ? 0.05 : 1}
              max={draft.riskMode === 'risk_pct' ? 25 : 100000}
              step={draft.riskMode === 'risk_pct' ? 0.25 : 5}
              data-testid="auto-trade-risk-input"
              value={draft.riskValue}
              onChange={(e) => {
                const next = Number(e.target.value);
                if (Number.isFinite(next) && next >= 0) update({ riskValue: next });
              }}
              className="flex-1 min-w-0 h-8 rounded-lg bg-black/30 border border-white/[0.12] px-2.5 text-xs font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          <div className="flex flex-wrap gap-1">
            {(draft.riskMode === 'risk_pct' ? [0.25, 0.5, 1, 1.5, 2, 3] : [10, 25, 50, 100, 250, 500]).map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => update({ riskValue: val })}
                className={`px-2 py-0.5 rounded text-[10px] font-mono-tabular border cursor-pointer transition-colors ${
                  draft.riskValue === val
                    ? 'bg-primary/20 border-primary/45 text-primary font-semibold'
                    : 'bg-white/[0.025] border-white/[0.08] text-muted-foreground hover:text-foreground'
                }`}
              >
                {draft.riskMode === 'risk_pct' ? `${val}%` : `$${val}`}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-1.5 pt-0.5">
            <label className="space-y-1">
              <span className="text-[10px] text-muted-foreground block">Leverage (x)</span>
              <input
                type="number"
                min={1}
                max={100}
                value={draft.leverage}
                onChange={(e) => update({ leverage: Math.max(1, Math.min(100, Number(e.target.value) || 1)) })}
                className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-muted-foreground block">Max Open</span>
              <input
                type="number"
                min={1}
                max={20}
                value={draft.maxConcurrentPositions}
                onChange={(e) =>
                  update({ maxConcurrentPositions: Math.max(1, Math.min(20, Number(e.target.value) || 1)) })
                }
                className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-muted-foreground block">Cooldown (m)</span>
              <input
                type="number"
                min={0}
                max={1440}
                value={draft.cooldownMinutes}
                onChange={(e) =>
                  update({ cooldownMinutes: Math.max(0, Math.min(1440, Number(e.target.value) || 0)) })
                }
                className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </label>
          </div>
        </GlassSection>

        {/* 4. Strategy Focus (EMA & CSD) */}
        <GlassSection
          title="Strategy & Alert Triggers"
          icon={<Zap className="w-3.5 h-3.5" aria-hidden="true" />}
        >
          <div className="grid grid-cols-2 gap-1">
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
                className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                  draft.strategyFocus === opt.id
                    ? 'bg-primary/20 border-primary/45 text-primary'
                    : 'bg-white/[0.025] border-white/[0.07] text-muted-foreground hover:text-foreground'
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
              <div className="grid grid-cols-2 gap-1">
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
                          : 'bg-white/[0.02] border-white/[0.07] text-muted-foreground hover:text-foreground'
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
              <div className="grid grid-cols-2 gap-1">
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
                          : 'bg-white/[0.02] border-white/[0.07] text-muted-foreground hover:text-foreground'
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
                          : 'bg-white/[0.02] border-white/[0.06] text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <span className="truncate font-medium">{rule.name}</span>
                      <span className="text-[9px] font-mono-tabular shrink-0 opacity-75">
                        {rule.timeframes.slice(0, 3).join('/')}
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
                className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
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
                className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              >
                <option value="all">All Alert Pairs</option>
                <option value="active">Active Pair ({symbol})</option>
              </select>
            </label>
          </div>
        </GlassSection>

        {/* 5. Selected Timeframes */}
        <GlassSection
          title="Timeframes (UTC)"
          icon={<Clock className="w-3.5 h-3.5" aria-hidden="true" />}
          rightSlot={
            <div className="flex items-center gap-1">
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
                  className="text-[9.5px] px-1.5 py-0.5 rounded border border-white/[0.08] bg-white/[0.03] text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          }
        >
          <div className="grid grid-cols-5 gap-1">
            {AUTO_TRADE_TIMEFRAMES.map((tf) => {
              const selected = draft.timeframes.includes(tf);
              return (
                <button
                  key={tf}
                  type="button"
                  data-testid={`auto-trade-tf-${tf}`}
                  onClick={() =>
                    update({ timeframes: toggleInArray(draft.timeframes, tf, true) })
                  }
                  className={`py-1 rounded-md text-[10.5px] font-mono-tabular font-semibold border transition-colors cursor-pointer ${
                    selected
                      ? 'bg-primary/20 border-primary/45 text-primary'
                      : 'bg-white/[0.02] border-white/[0.07] text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {tf}
                </button>
              );
            })}
          </div>
        </GlassSection>

        {/* 6. Entry, SL (ATR / Internal Swing) & Fixed R:R + Trailing SL */}
        <GlassSection
          title="Entry, SL & Exit Rules"
          icon={<SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />}
        >
          {/* Confirmed Candle Close Entry */}
          <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-emerald-500/[0.08] border border-emerald-400/20 text-[10.5px]">
            <span className="text-emerald-200/90 font-medium flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              Entry Trigger
            </span>
            <span className="font-mono-tabular text-emerald-300 font-semibold">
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
                  className={`py-1.5 rounded-lg text-[10.5px] font-semibold border transition-colors cursor-pointer ${
                    draft.slMode === opt.id
                      ? 'bg-rose-500/20 border-rose-400/40 text-rose-200'
                      : 'bg-white/[0.025] border-white/[0.07] text-muted-foreground hover:text-foreground'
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
                    className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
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
                    className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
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
                    className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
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
                    className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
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
                  className={`py-1.5 rounded-lg text-[10.5px] font-semibold border transition-colors cursor-pointer ${
                    draft.tpMode === opt.id
                      ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                      : 'bg-white/[0.025] border-white/[0.07] text-muted-foreground hover:text-foreground'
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
                    className="flex-1 min-w-0 h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
                <div className="flex flex-wrap gap-1">
                  {[1.5, 2, 2.1, 2.5, 3, 4].map((rr) => (
                    <button
                      key={rr}
                      type="button"
                      onClick={() => update({ fixedRrRatio: rr })}
                      className={`px-2 py-0.5 rounded text-[10px] font-mono-tabular border cursor-pointer transition-colors ${
                        draft.fixedRrRatio === rr
                          ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200 font-semibold'
                          : 'bg-white/[0.025] border-white/[0.08] text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      1:{rr}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {draft.tpMode !== 'fixed_only' && (
              <div className="rounded-lg bg-sky-500/[0.06] border border-sky-400/20 p-2 space-y-1.5">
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
                        update({ trailingActivationR: Math.max(0.25, Number(e.target.value) || 1) })
                      }
                      className="w-full h-7 rounded-md bg-black/35 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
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
                      className="w-full h-7 rounded-md bg-black/35 border border-white/[0.12] px-2 text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                    >
                      <option value="r">R Multiple</option>
                      <option value="atr">ATR Multiple</option>
                    </select>
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <label className="space-y-1">
                    <span className="text-[10px] text-sky-200/80 block">
                      Callback ({draft.trailingCallbackMode === 'atr' ? '×ATR' : 'R'})
                    </span>
                    <input
                      type="number"
                      min={0.1}
                      max={10}
                      step={0.1}
                      value={draft.trailingCallbackValue}
                      onChange={(e) =>
                        update({ trailingCallbackValue: Math.max(0.1, Number(e.target.value) || 0.5) })
                      }
                      className="w-full h-7 rounded-md bg-black/35 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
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
                      className="w-full h-7 rounded-md bg-black/35 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                  </label>
                </div>
              </div>
            )}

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
        </GlassSection>

        {/* 7. Recent Execution Log */}
        <GlassSection
          title={`Execution Log (${logStats.filled} filled)`}
          icon={<Clock className="w-3.5 h-3.5" aria-hidden="true" />}
          rightSlot={
            logs.length > 0 ? (
              <button
                type="button"
                onClick={onClearLogs}
                className="text-[10px] text-muted-foreground hover:text-rose-300 flex items-center gap-1 cursor-pointer transition-colors"
                title="Clear auto-trade log"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                Clear
              </button>
            ) : undefined
          }
        >
          {logs.length === 0 ? (
            <div className="text-[10.5px] text-muted-foreground py-3 text-center">
              {config.enabled
                ? 'Listening for confirmed EMA / CSD candle-close alerts...'
                : 'Arm auto-trade to execute on confirmed EMA / CSD alerts.'}
            </div>
          ) : (
            <div className="space-y-2">
              {/* Summary Strip */}
              <div className="grid grid-cols-4 gap-1 rounded-lg bg-black/25 border border-white/[0.06] p-1.5 text-center font-mono-tabular">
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
              <div className="grid grid-cols-4 gap-1">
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
                    className={`py-1 rounded-md text-[9.5px] font-mono-tabular font-semibold border transition-colors cursor-pointer ${
                      logFilter === tab.id
                        ? 'bg-primary/20 border-primary/45 text-foreground'
                        : 'bg-white/[0.025] border-white/[0.06] text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Log Entries */}
              {filteredLogs.length === 0 ? (
                <div className="text-[10.5px] text-muted-foreground py-3 text-center">
                  No {logFilter} log entries yet.
                </div>
              ) : (
                <div className="space-y-2 max-h-96 overflow-y-auto pr-0.5">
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

                    const borderGradient =
                      entry.status === 'filled'
                        ? 'from-emerald-400/35 via-white/[0.08] to-cyan-400/15'
                        : entry.status === 'error'
                          ? 'from-rose-400/40 via-white/[0.06] to-rose-500/10'
                          : 'from-amber-400/25 via-white/[0.07] to-white/[0.02]';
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
                        className={`rounded-xl bg-gradient-to-br ${borderGradient} p-[1px]`}
                      >
                        <div className="rounded-[11px] bg-card/85 backdrop-blur-lg p-2.5 text-[10.5px] space-y-2">
                          {/* Row 1: Identity & Status */}
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                              <span
                                className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold tracking-wider uppercase border ${
                                  isLong
                                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                                    : 'bg-rose-500/15 text-rose-300 border-rose-400/30'
                                }`}
                              >
                                {isLong ? (
                                  <TrendingUp className="w-2.5 h-2.5" aria-hidden="true" />
                                ) : (
                                  <TrendingDown className="w-2.5 h-2.5" aria-hidden="true" />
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
                                {entry.timeframe}
                              </span>
                              <span className="text-[9px] font-mono-tabular px-1 py-0.25 rounded bg-cyan-500/10 text-cyan-200 border border-cyan-400/20">
                                {entry.strategyTag}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-[9px] text-muted-foreground">{platformLabel}</span>
                              <span className={`text-[9.5px] uppercase font-bold ${statusTextColor}`}>
                                {entry.simulated ? 'TEST' : entry.status}
                              </span>
                            </div>
                          </div>

                          {/* Row 2: Why It Triggered Summary */}
                          <div className="rounded-lg bg-black/25 border border-white/[0.06] px-2 py-1.5 space-y-1">
                            <p className="text-[10.5px] leading-snug text-foreground/90">
                              {summaryText}
                            </p>
                            {(entry.ruleName || eventLabels.length > 0) && (
                              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                {entry.ruleName && (
                                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-primary/15 text-primary border border-primary/25 font-medium truncate max-w-full">
                                    Rule: {entry.ruleName}
                                  </span>
                                )}
                                {eventLabels.map((lbl) => (
                                  <span
                                    key={lbl}
                                    className="text-[9px] px-1.5 py-0.5 rounded bg-white/[0.06] text-foreground/80 border border-white/[0.08] font-mono-tabular"
                                  >
                                    {lbl}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* Row 3: Exact Entry / SL / TP Grid */}
                          {hasPrices && (
                            <div className="grid grid-cols-3 gap-1 font-mono-tabular">
                              <div className="rounded-lg bg-white/[0.03] border border-white/[0.07] px-2 py-1">
                                <div className="text-[8.5px] uppercase tracking-wider text-muted-foreground">
                                  Entry
                                </div>
                                <div className="text-[11px] font-bold text-foreground truncate">
                                  {formatPrice(entry.entryPrice, scale)}
                                </div>
                                <div className="text-[8.5px] text-muted-foreground">Close</div>
                              </div>
                              <div className="rounded-lg bg-rose-500/[0.06] border border-rose-400/20 px-2 py-1">
                                <div className="text-[8.5px] uppercase tracking-wider text-rose-300/80">
                                  Stop Loss
                                </div>
                                <div className="text-[11px] font-bold text-rose-300 truncate">
                                  {formatPrice(entry.stopLoss, scale)}
                                </div>
                                <div className="text-[8.5px] text-rose-200/75 truncate">
                                  {slPctValue !== null ? `-${slPctValue.toFixed(2)}%` : entry.slSource ?? '—'}
                                </div>
                              </div>
                              <div className="rounded-lg bg-emerald-500/[0.06] border border-emerald-400/20 px-2 py-1">
                                <div className="text-[8.5px] uppercase tracking-wider text-emerald-300/80">
                                  Take Profit
                                </div>
                                <div className="text-[11px] font-bold text-emerald-300 truncate">
                                  {typeof entry.takeProfit === 'number' && entry.takeProfit > 0
                                    ? formatPrice(entry.takeProfit, scale)
                                    : 'Trailing'}
                                </div>
                                <div className="text-[8.5px] text-emerald-200/75 truncate">
                                  {typeof entry.riskReward === 'number' && entry.riskReward > 0
                                    ? `1:${entry.riskReward.toFixed(2)} R`
                                    : entry.trailingSummary ?? 'Trail only'}
                                </div>
                              </div>
                            </div>
                          )}

                          {/* Row 4: Timing Bar & Expand Toggle */}
                          <div className="flex items-center justify-between gap-2 pt-0.5 border-t border-white/[0.06] font-mono-tabular text-[9.5px] text-muted-foreground">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                              <span title={`Executed at ${formatLogDateTime(entry.timestampMs)}`}>
                                Exec <span className="text-foreground/80">{formatLogDateTime(entry.timestampMs)}</span>
                              </span>
                              {entry.candleCloseMs ? (
                                <span title={`Trigger bar closed at ${formatLogDateTime(entry.candleCloseMs)}`}>
                                  Bar <span className="text-foreground/80">{formatLogTime(entry.candleCloseMs)}</span>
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
                              className="inline-flex items-center gap-0.5 text-[9.5px] text-primary hover:text-primary/80 shrink-0 cursor-pointer"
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
                            <div className="rounded-lg bg-black/30 border border-white/[0.07] p-2 space-y-1.5 text-[9.5px] font-mono-tabular">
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
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </GlassSection>
      </div>

      {/* Sticky Footer Save Bar */}
      {(isDirty || justSaved) && (
        <div className="shrink-0 px-3 py-2 border-t border-white/[0.1] bg-card/85 backdrop-blur-xl flex items-center justify-between gap-2">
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
                className="px-2 py-1 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.08] text-[10.5px] text-muted-foreground hover:text-foreground flex items-center gap-1 cursor-pointer transition-colors"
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
              className="px-3 py-1 rounded-lg bg-primary hover:bg-primary/90 disabled:opacity-40 text-primary-foreground text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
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
