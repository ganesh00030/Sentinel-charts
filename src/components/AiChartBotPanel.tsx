import { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  BellPlus,
  Bot,
  Check,
  Code2,
  ListChecks,
  Lock,
  RotateCcw,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AiChartBotResponse,
  AiTradeAccountOption,
  AiTradeRuleDraft,
  AiTradeRuleRecord,
  AiTradeSlAnchor,
  AiTradeSmcTrigger,
  AlertConditionType,
  BybitInterval,
  BybitKline,
  BybitTicker,
  IndicatorSettings,
  TradeAutomationAccount,
} from '../../shared/types';
import { askAiChartBot } from '../lib/api';
import { formatPrice, INTERVAL_LABELS } from '../lib/format';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface AiChartBotPanelProps {
  open: boolean;
  symbol: string;
  interval: BybitInterval;
  priceScale: number;
  ticker?: BybitTicker;
  indicators: IndicatorSettings;
  klines: BybitKline[];
  accountOptions?: AiTradeAccountOption[];
  defaultAccount?: TradeAutomationAccount;
  defaultRiskUsd?: number;
  hasAuthenticatedSession?: boolean;
  aiTradeRules?: AiTradeRuleRecord[];
  onApplyIndicatorPatch: (
    patch: Partial<Omit<IndicatorSettings, 'smc'>> & { smcEnabled?: boolean }
  ) => void;
  onInstallCustomScript: (script: { name: string; sourceCode: string }) => void;
  onCreateAlert: (input: {
    symbol: string;
    timeframe: BybitInterval;
    conditionType: AlertConditionType;
    thresholdValue: number;
    channels: string[];
    frequency?: 'once' | 'every_time';
  }) => Promise<void> | void;
  onCreateAiTradeRule?: (draft: AiTradeRuleDraft) => Promise<void> | void;
  onCancelAiTradeRule?: (ruleId: string) => Promise<void> | void;
  onDeleteAiTradeRule?: (ruleId: string) => Promise<void> | void;
  onRefreshAiTradeRules?: () => Promise<void> | void;
  onOpenAuth?: () => void;
  onClose: () => void;
}

const INTERVAL_CHOICES: BybitInterval[] = [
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
];

const SMC_TRIGGER_OPTIONS: Array<{ value: AiTradeSmcTrigger; label: string }> = [
  { value: 'internal_choch', label: 'Internal CHoCH' },
  { value: 'internal_bos', label: 'Internal BOS' },
  { value: 'internal_bos_first', label: 'Internal 1st BOS' },
  { value: 'swing_choch', label: 'Swing CHoCH' },
  { value: 'swing_bos', label: 'Swing BOS' },
  { value: 'swing_bos_first', label: 'Swing 1st BOS' },
  { value: 'cisd', label: 'CISD' },
  { value: 'cisd_after_sweep', label: 'CISD after Liquidity Sweep' },
];

const SL_ANCHOR_OPTIONS: Array<{ value: AiTradeSlAnchor; label: string }> = [
  { value: 'swing_low', label: 'Swing Low' },
  { value: 'swing_high', label: 'Swing High' },
  { value: 'internal_swing_low', label: 'Internal Swing Low' },
  { value: 'internal_swing_high', label: 'Internal Swing High' },
  { value: 'fixed_price', label: 'Fixed SL Price' },
];

const QUICK_PROMPTS = [
  'Analyze SMC structure, key liquidity levels & order blocks right now',
  'Enable Price Heatmap, VWAP, and RSI 14 for intraday scalping',
  'On Paper 15m, if candle closes below recent support close position by market',
  'On Paper 15m, tap support then on internal CHoCH or 1st BOS enter Long, SL internal swing low, TP 1:2.1, $50 risk',
] as const;

function statusBadgeMeta(status: AiTradeRuleRecord['status']): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'waiting_tap':
      return {
        label: 'Waiting Tap',
        className: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
      };
    case 'waiting_trigger':
      return {
        label: 'Waiting Trigger',
        className: 'bg-sky-500/15 text-sky-300 border-sky-500/40',
      };
    case 'executing':
      return {
        label: 'Executing',
        className: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/40',
      };
    case 'executed':
      return {
        label: 'Executed',
        className: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40',
      };
    case 'failed':
      return {
        label: 'Failed',
        className: 'bg-rose-500/15 text-rose-400 border-rose-500/40',
      };
    case 'cancelled':
      return {
        label: 'Cancelled',
        className: 'bg-muted text-muted-foreground border-border',
      };
  }
}

export function AiChartBotPanel({
  open,
  symbol,
  interval,
  priceScale,
  ticker,
  indicators,
  klines,
  accountOptions,
  defaultAccount = 'paper',
  defaultRiskUsd = 50,
  hasAuthenticatedSession = false,
  aiTradeRules = [],
  onApplyIndicatorPatch,
  onInstallCustomScript,
  onCreateAlert,
  onCreateAiTradeRule,
  onCancelAiTradeRule,
  onDeleteAiTradeRule,
  onRefreshAiTradeRules,
  onOpenAuth,
  onClose,
}: AiChartBotPanelProps) {
  const resolvedAccountOptions = useMemo<AiTradeAccountOption[]>(
    () =>
      accountOptions && accountOptions.length > 0
        ? accountOptions
        : [
            { account: 'paper', label: 'Paper', connected: true },
            { account: 'bybit_1', label: 'Bybit 1', connected: false },
            { account: 'bybit_2', label: 'Bybit 2', connected: false },
          ],
    [accountOptions]
  );

  const [activeTab, setActiveTab] = useState<'assistant' | 'rules'>('assistant');
  const [prompt, setPrompt] = useState('');
  const [lastPrompt, setLastPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AiChartBotResponse | null>(null);
  const [editableTradeRules, setEditableTradeRules] = useState<AiTradeRuleDraft[]>([]);
  const [numericInputText, setNumericInputText] = useState<Record<string, string>>({});
  const [ruleArmBusy, setRuleArmBusy] = useState<Record<number, boolean>>({});
  const [ruleArmError, setRuleArmError] = useState<Record<number, string>>({});
  const [ruleManageBusy, setRuleManageBusy] = useState<Record<string, boolean>>({});
  const [ruleManageError, setRuleManageError] = useState<string | null>(null);
  const [refreshingRules, setRefreshingRules] = useState(false);
  const [appliedState, setAppliedState] = useState<{
    indicators?: boolean;
    script?: boolean;
    alerts: Record<number, boolean>;
    tradeRules: Record<number, boolean>;
  }>({ alerts: {}, tradeRules: {} });

  useEffect(() => {
    if (!result?.suggestedTradeRules) {
      setEditableTradeRules([]);
      setNumericInputText({});
      return;
    }
    setEditableTradeRules(
      result.suggestedTradeRules.map((draft) => ({
        ...draft,
        account: draft.account || defaultAccount,
        riskUsd:
          typeof draft.riskUsd === 'number' && Number.isFinite(draft.riskUsd) && draft.riskUsd > 0
            ? draft.riskUsd
            : defaultRiskUsd,
      }))
    );
    setNumericInputText({});
    setRuleArmError({});
    setRuleArmBusy({});
  }, [result, defaultAccount, defaultRiskUsd]);

  const activeRuleCount = useMemo(
    () =>
      aiTradeRules.filter(
        (r) => r.status === 'waiting_tap' || r.status === 'waiting_trigger' || r.status === 'executing'
      ).length,
    [aiTradeRules]
  );

  const runPrompt = async (text: string) => {
    const cleaned = text.trim();
    if (!cleaned) return;
    setActiveTab('assistant');
    setLastPrompt(cleaned);
    setLoading(true);
    setError(null);
    setAppliedState({ alerts: {}, tradeRules: {} });
    setRuleArmError({});
    try {
      const response = await askAiChartBot({
        prompt: cleaned,
        symbol,
        interval,
        ticker,
        indicators,
        accountOptions: resolvedAccountOptions,
        defaultAccount,
        defaultRiskUsd,
        recentCandles: klines.slice(-40).map((c) => ({
          time: c.time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volume: c.volume,
        })),
      });
      setResult(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI Chart Bot request failed');
    } finally {
      setLoading(false);
    }
  };

  const getNumericFieldValue = (idx: number, field: string, numericVal: number | null | undefined): string => {
    const key = `${idx}:${field}`;
    if (key in numericInputText) {
      return numericInputText[key];
    }
    return typeof numericVal === 'number' && Number.isFinite(numericVal) && numericVal > 0
      ? String(numericVal)
      : '';
  };

  const handleNumericFieldChange = (
    idx: number,
    field: 'exitLevel' | 'tapPrice' | 'triggerPrice' | 'fixedSlPrice' | 'riskUsd' | 'rrRatio',
    raw: string
  ) => {
    const key = `${idx}:${field}`;
    setNumericInputText((prev) => ({ ...prev, [key]: raw }));
    const trimmed = raw.trim();
    const parsed = trimmed === '' ? 0 : Number(trimmed);
    if (Number.isFinite(parsed) && parsed >= 0) {
      patchDraft(idx, { [field]: parsed } as Partial<AiTradeRuleDraft>);
    }
  };

  const patchDraft = (idx: number, patch: Partial<AiTradeRuleDraft>) => {
    setEditableTradeRules((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, ...patch } : item))
    );
    setRuleArmError((prev) => {
      if (!prev[idx]) return prev;
      const next = { ...prev };
      delete next[idx];
      return next;
    });
  };

  const handleArmTradeRule = async (idx: number) => {
    const draft = editableTradeRules[idx];
    if (!draft || !onCreateAiTradeRule) return;
    if (!hasAuthenticatedSession) {
      setRuleArmError((prev) => ({
        ...prev,
        [idx]: 'Sign in to arm 24/7 server-side AI trade rules.',
      }));
      return;
    }
    const chosenAccount = resolvedAccountOptions.find((a) => a.account === draft.account);
    if (chosenAccount && !chosenAccount.connected) {
      setRuleArmError((prev) => ({
        ...prev,
        [idx]: `${chosenAccount.label} is not connected yet. Connect Bybit API keys or switch to Paper.`,
      }));
      return;
    }

    setRuleArmBusy((prev) => ({ ...prev, [idx]: true }));
    setRuleArmError((prev) => {
      const next = { ...prev };
      delete next[idx];
      return next;
    });
    try {
      await onCreateAiTradeRule({
        ...draft,
        accountLabel: chosenAccount?.label ?? draft.accountLabel,
      });
      setAppliedState((prev) => ({
        ...prev,
        tradeRules: { ...prev.tradeRules, [idx]: true },
      }));
    } catch (err) {
      setRuleArmError((prev) => ({
        ...prev,
        [idx]: err instanceof Error ? err.message : 'Failed to arm AI trade rule',
      }));
    } finally {
      setRuleArmBusy((prev) => ({ ...prev, [idx]: false }));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-label="Sentinel AI Chart Bot"
        className="w-full max-w-none sm:max-w-2xl max-h-[88dvh] top-auto bottom-0 translate-y-0 sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2 bg-popover border-t sm:border border-border rounded-t-2xl sm:rounded-xl p-0 gap-0 overflow-hidden flex flex-col shadow-2xl"
      >
        {/* Mobile grab handle */}
        <div className="sm:hidden flex justify-center pt-2 pb-1 bg-card/50 shrink-0">
          <div className="w-9 h-1 rounded-full bg-muted-foreground/30" />
        </div>

        <DialogHeader className="px-4 py-3 border-b border-border flex-row items-center justify-between gap-2 space-y-0 bg-card/50">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-sm font-semibold tracking-wide text-foreground truncate">
                Sentinel AI Chart &amp; Trade Bot
              </DialogTitle>
              <p className="text-[10px] font-mono-tabular text-muted-foreground truncate mt-0.5">
                {symbol} · {INTERVAL_LABELS[interval]} · SMC Analysis, Conditional Orders &amp; Risk USD Sizing
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close AI Chart Bot"
            className="text-muted-foreground hover:text-foreground shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </Button>
        </DialogHeader>

        {/* Subheader Tabs */}
        <div className="px-4 py-2 border-b border-border bg-card/30 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('assistant')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'assistant'
                ? 'bg-primary text-primary-foreground'
                : 'bg-background/70 text-muted-foreground hover:text-foreground border border-border'
            }`}
          >
            AI Assistant
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('rules')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'rules'
                ? 'bg-primary text-primary-foreground'
                : 'bg-background/70 text-muted-foreground hover:text-foreground border border-border'
            }`}
          >
            <ListChecks className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Armed Rules</span>
            <span className="font-mono-tabular text-[10px] px-1.5 py-0.2 rounded bg-background/40 border border-border/60">
              {activeRuleCount}/{aiTradeRules.length}
            </span>
          </button>
        </div>

        <div className="p-4 overflow-y-auto overscroll-contain touch-pan-y space-y-4 flex-1">
          {activeTab === 'assistant' ? (
            <>
              {/* Quick Action Chips */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setPrompt(q);
                      void runPrompt(q);
                    }}
                    className="text-left px-2.5 py-2 rounded-lg bg-background/70 border border-border hover:border-chart-2/60 text-[11px] text-foreground transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3 text-chart-2 inline mr-1.5" aria-hidden="true" />
                    {q}
                  </button>
                ))}
              </div>

              {error && (
                <div
                  role="alert"
                  className="text-xs text-destructive bg-destructive/10 border border-destructive/40 rounded-lg p-3 flex items-start justify-between gap-3"
                >
                  <p className="leading-relaxed break-words">{error}</p>
                  {lastPrompt && (
                    <Button
                      type="button"
                      variant="destructive"
                      size="xs"
                      disabled={loading}
                      onClick={() => void runPrompt(lastPrompt)}
                      className="shrink-0 gap-1"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      <span>Retry</span>
                    </Button>
                  )}
                </div>
              )}

              {loading && (
                <div className="bg-background/70 border border-border rounded-lg p-4 text-xs text-chart-1 font-mono-tabular">
                  Analyzing {symbol} {INTERVAL_LABELS[interval]} Bybit perpetual orderflow &amp; structure...
                </div>
              )}

              {result && !loading && (
                <div className="space-y-3">
                  {/* Bias + Analysis */}
                  <div className="bg-background/70 border border-border rounded-lg p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold tracking-wider uppercase text-muted-foreground">
                        Technical Assessment
                      </span>
                      <Badge
                        variant="outline"
                        className={`font-mono-tabular text-[11px] font-bold ${
                          result.bias === 'Bullish'
                            ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                            : result.bias === 'Bearish'
                              ? 'bg-rose-500/15 text-rose-400 border-rose-500/40'
                              : 'bg-muted text-foreground border-border'
                        }`}
                      >
                        {result.bias.toUpperCase()}
                      </Badge>
                    </div>
                    <p className="text-xs text-foreground leading-relaxed whitespace-pre-wrap">
                      {result.analysis}
                    </p>

                    {result.keyLevels.length > 0 && (
                      <div className="pt-2 border-t border-border flex flex-wrap gap-1.5">
                        {result.keyLevels.map((lvl, i) => (
                          <span
                            key={`${lvl.label}-${i}`}
                            className="px-2 py-1 rounded bg-card border border-border text-[10px] font-mono-tabular text-muted-foreground"
                          >
                            {lvl.label}:{' '}
                            <strong className="text-chart-1">
                              {formatPrice(lvl.price, priceScale)}
                            </strong>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Editable Conditional Trade Automation Drafts */}
                  {editableTradeRules.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold tracking-wider uppercase text-emerald-400">
                          Conditional Trade Automation Preview (Review Before Arming)
                        </span>
                        {!hasAuthenticatedSession && onOpenAuth && (
                          <button
                            type="button"
                            onClick={onOpenAuth}
                            className="text-[11px] font-semibold text-amber-300 hover:text-amber-200 flex items-center gap-1 cursor-pointer"
                          >
                            <Lock className="w-3 h-3" aria-hidden="true" />
                            <span>Sign in to arm</span>
                          </button>
                        )}
                      </div>

                      {editableTradeRules.map((draft, idx) => {
                        const isArmed = Boolean(appliedState.tradeRules[idx]);
                        const isBusy = Boolean(ruleArmBusy[idx]);
                        const armErr = ruleArmError[idx];
                        const isEntry = draft.kind === 'conditional_entry';
                        const acctOpt = resolvedAccountOptions.find(
                          (o) => o.account === draft.account
                        );

                        return (
                          <div
                            key={`${draft.symbol}-${draft.kind}-${idx}`}
                            className="bg-background/80 border border-emerald-500/40 rounded-lg p-3 space-y-2.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <Badge
                                  variant="outline"
                                  className="text-[10px] font-mono-tabular border-border bg-card text-foreground"
                                >
                                  {draft.symbol}
                                </Badge>
                                <Badge
                                  variant="outline"
                                  className={`text-[10px] font-mono-tabular ${
                                    isEntry
                                      ? draft.side === 'Sell'
                                        ? 'bg-rose-500/15 text-rose-400 border-rose-500/40'
                                        : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                                      : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                                  }`}
                                >
                                  {isEntry
                                    ? `${draft.side === 'Sell' ? 'SHORT' : 'LONG'} · ${
                                        draft.entryMode === 'price_then_smc'
                                          ? 'Tap + SMC Close'
                                          : 'Tap + Price Reach'
                                      }`
                                    : 'MARKET EXIT ON CLOSE'}
                                </Badge>
                              </div>
                              <Button
                                type="button"
                                size="xs"
                                disabled={isArmed || isBusy || !onCreateAiTradeRule}
                                onClick={() => void handleArmTradeRule(idx)}
                                className="bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 hover:bg-emerald-500/30 text-xs font-semibold gap-1 shrink-0"
                              >
                                {isArmed ? (
                                  <>
                                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>Armed 24/7</span>
                                  </>
                                ) : (
                                  <span>{isBusy ? 'Arming...' : 'Confirm & Arm Rule'}</span>
                                )}
                              </Button>
                            </div>

                            <p className="text-[11px] text-muted-foreground leading-snug">
                              {draft.rationale}
                            </p>

                            {/* Editable Control Grid */}
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                              <label className="space-y-1">
                                <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                                  Account
                                </span>
                                <select
                                  disabled={isArmed}
                                  value={draft.account}
                                  onChange={(e) => {
                                    const nextAcc = e.target.value as TradeAutomationAccount;
                                    const opt = resolvedAccountOptions.find(
                                      (o) => o.account === nextAcc
                                    );
                                    patchDraft(idx, {
                                      account: nextAcc,
                                      accountLabel: opt?.label ?? nextAcc,
                                    });
                                  }}
                                  className="w-full h-8 rounded bg-card border border-border px-2 text-xs text-foreground"
                                >
                                  {resolvedAccountOptions.map((opt) => (
                                    <option key={opt.account} value={opt.account}>
                                      {opt.label}
                                      {!opt.connected ? ' (Disconnected)' : ''}
                                    </option>
                                  ))}
                                </select>
                              </label>

                              <label className="space-y-1">
                                <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                                  Timeframe
                                </span>
                                <select
                                  disabled={isArmed}
                                  value={draft.timeframe}
                                  onChange={(e) =>
                                    patchDraft(idx, { timeframe: e.target.value as BybitInterval })
                                  }
                                  className="w-full h-8 rounded bg-card border border-border px-2 text-xs font-mono-tabular text-foreground"
                                >
                                  {INTERVAL_CHOICES.map((tf) => (
                                    <option key={tf} value={tf}>
                                      {INTERVAL_LABELS[tf] ?? tf}
                                    </option>
                                  ))}
                                </select>
                              </label>

                              {isEntry ? (
                                <label className="space-y-1">
                                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                                    Side
                                  </span>
                                  <select
                                    disabled={isArmed}
                                    value={draft.side === 'Sell' ? 'Sell' : 'Buy'}
                                    onChange={(e) =>
                                      patchDraft(idx, {
                                        side: e.target.value === 'Sell' ? 'Sell' : 'Buy',
                                      })
                                    }
                                    className="w-full h-8 rounded bg-card border border-border px-2 text-xs text-foreground"
                                  >
                                    <option value="Buy">Long (Buy)</option>
                                    <option value="Sell">Short (Sell)</option>
                                  </select>
                                </label>
                              ) : (
                                <label className="space-y-1">
                                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                                    Close Filter
                                  </span>
                                  <select
                                    disabled={isArmed}
                                    value={draft.side ?? 'any'}
                                    onChange={(e) =>
                                      patchDraft(idx, {
                                        side:
                                          e.target.value === 'Buy' || e.target.value === 'Sell'
                                            ? e.target.value
                                            : null,
                                      })
                                    }
                                    className="w-full h-8 rounded bg-card border border-border px-2 text-xs text-foreground"
                                  >
                                    <option value="any">Any Open Position</option>
                                    <option value="Buy">Long Only</option>
                                    <option value="Sell">Short Only</option>
                                  </select>
                                </label>
                              )}

                              {!isEntry ? (
                                <>
                                  <label className="space-y-1">
                                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                                      Candle Close
                                    </span>
                                    <select
                                      disabled={isArmed}
                                      value={draft.exitCondition ?? 'candle_close_below'}
                                      onChange={(e) =>
                                        patchDraft(idx, {
                                          exitCondition:
                                            e.target.value === 'candle_close_above'
                                              ? 'candle_close_above'
                                              : 'candle_close_below',
                                        })
                                      }
                                      className="w-full h-8 rounded bg-card border border-border px-2 text-xs text-foreground"
                                    >
                                      <option value="candle_close_below">Close Below</option>
                                      <option value="candle_close_above">Close Above</option>
                                    </select>
                                  </label>

                                  <label className="space-y-1">
                                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                                      Exit Level
                                    </span>
                                    <Input
                                      type="text"
                                      inputMode="decimal"
                                      disabled={isArmed}
                                      value={getNumericFieldValue(idx, 'exitLevel', draft.exitLevel)}
                                      onChange={(e) =>
                                        handleNumericFieldChange(idx, 'exitLevel', e.target.value)
                                      }
                                      className="h-8 text-xs font-mono-tabular bg-card"
                                    />
                                  </label>
                                </>
                              ) : (
                                <>
                                  <label className="space-y-1">
                                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                                      Trigger Type
                                    </span>
                                    <select
                                      disabled={isArmed}
                                      value={draft.entryMode ?? 'price_then_smc'}
                                      onChange={(e) => {
                                        const nextMode =
                                          e.target.value === 'price_then_price'
                                            ? 'price_then_price'
                                            : 'price_then_smc';
                                        patchDraft(idx, {
                                          entryMode: nextMode,
                                          ...(nextMode === 'price_then_smc'
                                            ? { smcEvent: draft.smcEvent ?? 'internal_choch' }
                                            : {}),
                                        });
                                      }}
                                      className="w-full h-8 rounded bg-card border border-border px-2 text-xs text-foreground"
                                    >
                                      <option value="price_then_smc">Tap + SMC Close</option>
                                      <option value="price_then_price">Tap + Price Reach</option>
                                    </select>
                                  </label>

                                  <label className="space-y-1">
                                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                                      1. Tap Level
                                    </span>
                                    <Input
                                      type="text"
                                      inputMode="decimal"
                                      disabled={isArmed}
                                      value={getNumericFieldValue(idx, 'tapPrice', draft.tapPrice)}
                                      onChange={(e) =>
                                        handleNumericFieldChange(idx, 'tapPrice', e.target.value)
                                      }
                                      className="h-8 text-xs font-mono-tabular bg-card"
                                    />
                                  </label>

                                  {draft.entryMode === 'price_then_price' ? (
                                    <label className="space-y-1">
                                      <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                                        2. Reach Trigger
                                      </span>
                                      <Input
                                        type="text"
                                        inputMode="decimal"
                                        disabled={isArmed}
                                        value={getNumericFieldValue(idx, 'triggerPrice', draft.triggerPrice)}
                                        onChange={(e) =>
                                          handleNumericFieldChange(idx, 'triggerPrice', e.target.value)
                                        }
                                        className="h-8 text-xs font-mono-tabular bg-card"
                                      />
                                    </label>
                                  ) : (
                                    <label className="space-y-1">
                                      <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                                        2. Closed Structure
                                      </span>
                                      <select
                                        disabled={isArmed}
                                        value={draft.smcEvent ?? 'internal_choch'}
                                        onChange={(e) =>
                                          patchDraft(idx, {
                                            smcEvent: e.target.value as AiTradeSmcTrigger,
                                          })
                                        }
                                        className="w-full h-8 rounded bg-card border border-border px-2 text-xs text-foreground"
                                      >
                                        {SMC_TRIGGER_OPTIONS.map((opt) => (
                                          <option key={opt.value} value={opt.value}>
                                            {opt.label}
                                          </option>
                                        ))}
                                      </select>
                                    </label>
                                  )}

                                  <label className="space-y-1">
                                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                                      Stop Loss Anchor
                                    </span>
                                    <select
                                      disabled={isArmed}
                                      value={draft.slAnchor ?? 'swing_low'}
                                      onChange={(e) =>
                                        patchDraft(idx, {
                                          slAnchor: e.target.value as AiTradeSlAnchor,
                                        })
                                      }
                                      className="w-full h-8 rounded bg-card border border-border px-2 text-xs text-foreground"
                                    >
                                      {SL_ANCHOR_OPTIONS.map((opt) => (
                                        <option key={opt.value} value={opt.value}>
                                          {opt.label}
                                        </option>
                                      ))}
                                    </select>
                                  </label>

                                  {draft.slAnchor === 'fixed_price' && (
                                    <label className="space-y-1">
                                      <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                                        Fixed SL Price
                                      </span>
                                      <Input
                                        type="text"
                                        inputMode="decimal"
                                        disabled={isArmed}
                                        value={getNumericFieldValue(idx, 'fixedSlPrice', draft.fixedSlPrice)}
                                        onChange={(e) =>
                                          handleNumericFieldChange(idx, 'fixedSlPrice', e.target.value)
                                        }
                                        className="h-8 text-xs font-mono-tabular bg-card"
                                      />
                                    </label>
                                  )}

                                  <label className="space-y-1">
                                    <span className="text-[10px] uppercase tracking-wider text-emerald-400 block">
                                      Risk USD ($)
                                    </span>
                                    <Input
                                      type="text"
                                      inputMode="decimal"
                                      disabled={isArmed}
                                      value={getNumericFieldValue(idx, 'riskUsd', draft.riskUsd)}
                                      onChange={(e) =>
                                        handleNumericFieldChange(idx, 'riskUsd', e.target.value)
                                      }
                                      className="h-8 text-xs font-mono-tabular bg-card border-emerald-500/40"
                                    />
                                  </label>

                                  <label className="space-y-1">
                                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                                      TP Ratio (1 : X)
                                    </span>
                                    <Input
                                      type="text"
                                      inputMode="decimal"
                                      disabled={isArmed}
                                      value={getNumericFieldValue(idx, 'rrRatio', draft.rrRatio ?? 2)}
                                      onChange={(e) =>
                                        handleNumericFieldChange(idx, 'rrRatio', e.target.value)
                                      }
                                      className="h-8 text-xs font-mono-tabular bg-card"
                                    />
                                  </label>
                                </>
                              )}
                            </div>

                            {acctOpt && !acctOpt.connected && (
                              <div className="text-[11px] text-amber-300 flex items-center gap-1.5 pt-0.5">
                                <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>
                                  {acctOpt.label} API credentials are not connected. Connect in Trade Panel or select Paper.
                                </span>
                              </div>
                            )}

                            {armErr && (
                              <div className="text-[11px] text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded px-2.5 py-1.5">
                                {armErr}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* 1-Click Indicator Edits */}
                  {result.indicatorPatch && Object.keys(result.indicatorPatch).length > 0 && (
                    <div className="bg-background/70 border border-emerald-500/40 rounded-lg p-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                          <SlidersHorizontal
                            className="w-3.5 h-3.5 text-emerald-400"
                            aria-hidden="true"
                          />
                          <span>Suggested Indicator Edit</span>
                        </div>
                        <div className="text-[11px] font-mono-tabular text-muted-foreground mt-0.5 truncate">
                          {Object.entries(result.indicatorPatch)
                            .map(([k, v]) => `${k}: ${v ? 'ON' : 'OFF'}`)
                            .join(' · ')}
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        disabled={appliedState.indicators}
                        onClick={() => {
                          onApplyIndicatorPatch(result.indicatorPatch!);
                          setAppliedState((prev) => ({ ...prev, indicators: true }));
                        }}
                        className="bg-emerald-500/15 border border-emerald-500/45 text-emerald-400 hover:bg-emerald-500/25 hover:text-emerald-300 text-xs font-semibold shrink-0 gap-1"
                      >
                        {appliedState.indicators ? (
                          <>
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Applied</span>
                          </>
                        ) : (
                          <span>Apply</span>
                        )}
                      </Button>
                    </div>
                  )}

                  {/* 1-Click Custom JS Indicator Install */}
                  {result.customScript && (
                    <div className="bg-background/70 border border-chart-2/40 rounded-lg p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                          <Code2 className="w-3.5 h-3.5 text-chart-2" aria-hidden="true" />
                          <span>Custom Script: {result.customScript.name}</span>
                        </div>
                        <Button
                          type="button"
                          size="xs"
                          disabled={appliedState.script}
                          onClick={() => {
                            onInstallCustomScript(result.customScript!);
                            setAppliedState((prev) => ({ ...prev, script: true }));
                          }}
                          className="bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold"
                        >
                          {appliedState.script ? 'Installed & Enabled' : 'Install on Chart'}
                        </Button>
                      </div>
                      <pre className="text-[10px] font-mono-tabular text-muted-foreground bg-card p-2 rounded overflow-x-auto max-h-32">
                        {result.customScript.sourceCode}
                      </pre>
                    </div>
                  )}

                  {/* 1-Click Suggested Price Alerts */}
                  {result.suggestedAlerts && result.suggestedAlerts.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold tracking-wider uppercase text-chart-1">
                        Suggested Price Alerts
                      </div>
                      {result.suggestedAlerts.map((al, idx) => (
                        <div
                          key={`${al.thresholdValue}-${idx}`}
                          className="bg-background/70 border border-border rounded-lg p-2.5 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-mono-tabular text-foreground">
                              {al.conditionType.replace(/_/g, ' ').toUpperCase()} @{' '}
                              <strong className="text-chart-1">
                                {formatPrice(al.thresholdValue, priceScale)}
                              </strong>
                            </div>
                            <div className="text-[11px] text-muted-foreground">{al.rationale}</div>
                          </div>
                          <Button
                            type="button"
                            size="xs"
                            disabled={appliedState.alerts[idx]}
                            onClick={async () => {
                              await onCreateAlert({
                                symbol,
                                timeframe: interval,
                                conditionType: al.conditionType,
                                thresholdValue: al.thresholdValue,
                                channels: ['in_app', 'telegram', 'fcm'],
                                frequency: 'once',
                              });
                              setAppliedState((prev) => ({
                                ...prev,
                                alerts: { ...prev.alerts, [idx]: true },
                              }));
                            }}
                            className="bg-emerald-500/15 border border-emerald-500/45 text-emerald-400 hover:bg-emerald-500/25 hover:text-emerald-300 text-[11px] font-semibold shrink-0 gap-1"
                          >
                            <BellPlus className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{appliedState.alerts[idx] ? 'Synced' : 'Add Alert'}</span>
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-2.5">
              {!hasAuthenticatedSession && (
                <div className="bg-amber-500/10 border border-amber-500/35 rounded-lg p-3 flex items-center justify-between gap-2">
                  <span className="text-xs text-amber-200">
                    Sign in to sync and run 24/7 conditional trade rules across Desktop &amp; Mobile.
                  </span>
                  {onOpenAuth && (
                    <Button type="button" size="xs" onClick={onOpenAuth}>
                      Sign In
                    </Button>
                  )}
                </div>
              )}

              {hasAuthenticatedSession && onRefreshAiTradeRules && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    24/7 server-monitored conditional orders
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={refreshingRules}
                    onClick={async () => {
                      setRefreshingRules(true);
                      setRuleManageError(null);
                      try {
                        await onRefreshAiTradeRules();
                      } catch (err) {
                        setRuleManageError(
                          err instanceof Error ? err.message : 'Failed to refresh AI trade rules'
                        );
                      } finally {
                        setRefreshingRules(false);
                      }
                    }}
                    className="h-7 px-2 text-[11px] text-muted-foreground hover:text-foreground gap-1"
                  >
                    <RotateCcw
                      className={`w-3 h-3 ${refreshingRules ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{refreshingRules ? 'Syncing...' : 'Refresh'}</span>
                  </Button>
                </div>
              )}

              {ruleManageError && (
                <div className="text-[11px] text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded px-2.5 py-1.5 flex items-center justify-between gap-2">
                  <span>{ruleManageError}</span>
                  <button
                    type="button"
                    onClick={() => setRuleManageError(null)}
                    className="text-rose-300 hover:text-rose-200 text-[10px] underline shrink-0 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {aiTradeRules.length === 0 ? (
                <div className="bg-background/60 border border-border rounded-lg p-6 text-center space-y-1.5">
                  <p className="text-xs font-semibold text-foreground">No AI Trade Rules armed yet</p>
                  <p className="text-[11px] text-muted-foreground">
                    Ask Sentinel AI to close on a candle close or enter after a price tap + structure confirmation with Risk USD sizing.
                  </p>
                </div>
              ) : (
                aiTradeRules.map((rule) => {
                  const badge = statusBadgeMeta(rule.status);
                  const isActive =
                    rule.status === 'waiting_tap' || rule.status === 'waiting_trigger';
                  const canRearm = rule.status === 'failed' || rule.status === 'cancelled';
                  const isBusy = Boolean(ruleManageBusy[rule.id]);

                  return (
                    <div
                      key={rule.id}
                      className="bg-background/80 border border-border rounded-lg p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <Badge
                            variant="outline"
                            className="text-[10px] font-mono-tabular bg-card border-border"
                          >
                            {rule.accountLabel}
                          </Badge>
                          <span className="text-xs font-bold font-mono-tabular text-foreground">
                            {rule.symbol} · {INTERVAL_LABELS[rule.timeframe] ?? rule.timeframe}
                          </span>
                          <Badge variant="outline" className={`text-[10px] ${badge.className}`}>
                            {badge.label}
                          </Badge>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {canRearm && onCreateAiTradeRule && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              disabled={isBusy}
                              onClick={async () => {
                                setRuleManageBusy((p) => ({ ...p, [rule.id]: true }));
                                setRuleManageError(null);
                                try {
                                  await onCreateAiTradeRule({
                                    account: rule.account,
                                    accountLabel: rule.accountLabel,
                                    symbol: rule.symbol,
                                    timeframe: rule.timeframe,
                                    kind: rule.kind,
                                    side: rule.side,
                                    entryMode: rule.entryMode,
                                    exitCondition: rule.exitCondition,
                                    exitLevel: rule.exitLevel,
                                    tapPrice: rule.tapPrice,
                                    triggerPrice: rule.triggerPrice,
                                    smcEvent: rule.smcEvent,
                                    slAnchor: rule.slAnchor,
                                    fixedSlPrice: rule.fixedSlPrice,
                                    riskUsd: rule.riskUsd,
                                    rrRatio: rule.rrRatio,
                                    leverage: rule.leverage,
                                    rationale: rule.rationale,
                                  });
                                } catch (err) {
                                  setRuleManageError(
                                    err instanceof Error ? err.message : 'Failed to re-arm rule'
                                  );
                                } finally {
                                  setRuleManageBusy((p) => ({ ...p, [rule.id]: false }));
                                }
                              }}
                              className="h-7 px-2 text-[11px] text-emerald-400 hover:text-emerald-300 gap-1"
                            >
                              <RotateCcw className="w-3 h-3" aria-hidden="true" />
                              <span>Re-arm</span>
                            </Button>
                          )}
                          {isActive && onCancelAiTradeRule && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              disabled={isBusy}
                              onClick={async () => {
                                setRuleManageBusy((p) => ({ ...p, [rule.id]: true }));
                                setRuleManageError(null);
                                try {
                                  await onCancelAiTradeRule(rule.id);
                                } catch (err) {
                                  setRuleManageError(
                                    err instanceof Error ? err.message : 'Failed to cancel rule'
                                  );
                                } finally {
                                  setRuleManageBusy((p) => ({ ...p, [rule.id]: false }));
                                }
                              }}
                              className="h-7 px-2 text-[11px] text-amber-300 hover:text-amber-200 gap-1"
                            >
                              <Ban className="w-3 h-3" aria-hidden="true" />
                              <span>Cancel</span>
                            </Button>
                          )}
                          {onDeleteAiTradeRule && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              disabled={isBusy}
                              aria-label="Delete rule"
                              onClick={async () => {
                                setRuleManageBusy((p) => ({ ...p, [rule.id]: true }));
                                setRuleManageError(null);
                                try {
                                  await onDeleteAiTradeRule(rule.id);
                                } catch (err) {
                                  setRuleManageError(
                                    err instanceof Error ? err.message : 'Failed to delete rule'
                                  );
                                } finally {
                                  setRuleManageBusy((p) => ({ ...p, [rule.id]: false }));
                                }
                              }}
                              className="h-7 w-7 text-muted-foreground hover:text-rose-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      </div>

                      <div className="text-[11px] font-mono-tabular text-foreground">
                        {rule.kind === 'conditional_exit' ? (
                          <span>
                            Market Exit if candle closes{' '}
                            {rule.exitCondition === 'candle_close_above' ? 'ABOVE' : 'BELOW'}{' '}
                            <strong className="text-chart-1">{rule.exitLevel}</strong>
                            {rule.side ? ` (${rule.side === 'Buy' ? 'Long' : 'Short'})` : ''}
                          </span>
                        ) : (
                          <span>
                            {rule.side === 'Sell' ? 'SHORT' : 'LONG'} · Tap{' '}
                            <strong className="text-chart-1">{rule.tapPrice}</strong> →{' '}
                            {rule.entryMode === 'price_then_smc' ? (
                              <strong>
                                {SMC_TRIGGER_OPTIONS.find((s) => s.value === rule.smcEvent)?.label ??
                                  rule.smcEvent}
                              </strong>
                            ) : (
                              <strong>Reach {rule.triggerPrice}</strong>
                            )}{' '}
                            · SL{' '}
                            {rule.slAnchor === 'fixed_price'
                              ? rule.fixedSlPrice
                              : rule.slAnchor?.replace(/_/g, ' ')}{' '}
                            · TP 1:{rule.rrRatio ?? 2} ·{' '}
                            <span className="text-emerald-400">Risk ${rule.riskUsd}</span>
                          </span>
                        )}
                      </div>

                      {rule.tappedAtMs && (
                        <div className="text-[10px] font-mono-tabular text-sky-300">
                          Step 1 Complete: Tapped @ {rule.tappedPrice ?? rule.tapPrice}
                        </div>
                      )}

                      {rule.status === 'executed' && rule.executedEntryPrice && (
                        <div className="text-[10px] font-mono-tabular text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded px-2 py-1">
                          Filled @ {rule.executedEntryPrice} · Qty {rule.executedQty}
                          {rule.executedSl ? ` · SL ${rule.executedSl}` : ''}
                          {rule.executedTp ? ` · TP ${rule.executedTp}` : ''}
                        </div>
                      )}

                      {rule.status === 'failed' && rule.errorMessage && (
                        <div className="text-[10px] text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded px-2 py-1">
                          {rule.errorMessage}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runPrompt(prompt);
          }}
          className="p-3 border-t border-border bg-card/50 flex items-center gap-2 shrink-0"
        >
          <Input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Command AI Bot (e.g. Bybit 1k 15m tap X & internal CHoCH SL internal swing low 1:2.1 $50 risk)..."
            className="flex-1 h-9 bg-background border-input text-xs text-foreground"
          />
          <Button
            type="submit"
            disabled={loading || !prompt.trim()}
            className="h-9 px-3.5 bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold gap-1.5"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Ask</span>
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
