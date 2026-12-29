import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  CalendarClock,
  Check,
  Copy,
  Download,
  FlaskConical,
  Globe,
  KeyRound,
  Lock,
  OctagonX,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DeskAiAgentResponse,
  DeskCounterfactualOutcome,
  DeskEmergencyMode,
  DeskFilterField,
  DeskFilterOperator,
  DeskFilterTestResult,
  DeskStatusSnapshot,
  DeskTradeGrade,
  MarketMoodSnapshot,
  MultiVenueSymbolSnapshot,
  StopVsLiqCheckResult,
} from '../../shared/deskTypes';
import { deskApi } from '../lib/deskApi';
import { Button } from '@/components/ui/button';

type DeskTab = 'risk' | 'review' | 'shadow' | 'venues' | 'ai_mcp';

interface DeskCommandPanelProps {
  open: boolean;
  onClose: () => void;
  activeSymbol: string;
  currentPrice?: number;
  authenticated: boolean;
}

const GRADE_STYLE: Record<DeskTradeGrade, string> = {
  A: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  B: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  C: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  D: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
};

function fmtFunding(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(4)}%`;
}

function fmtUsdCompact(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(0)}K`;
  return `$${v.toFixed(0)}`;
}

export function DeskCommandPanel({
  open,
  onClose,
  activeSymbol,
  currentPrice = 0,
  authenticated,
}: DeskCommandPanelProps) {
  const [tab, setTab] = useState<DeskTab>('risk');
  const [status, setStatus] = useState<DeskStatusSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Stop/Flat/Kill confirmation state
  const [confirmMode, setConfirmMode] = useState<DeskEmergencyMode | null>(null);
  const [emergencyBusy, setEmergencyBusy] = useState(false);

  // Risk rules draft
  const [riskDraft, setRiskDraft] = useState({
    riskPerTradePct: 1,
    maxLeverage: 10,
    liqSafetyBufferPct: 0.35,
    dailyLossLimitPct: 3,
    maxOpenPositions: 3,
    losingStreakTrigger: 4,
    losingStreakThrottleFactor: 0.5,
    losingStreakThrottleTrades: 10,
    macroBlackoutEnabled: true,
    antiLooseningEnabled: true,
    blockSlWidening: true,
    blockAddToLoser: true,
    maxRuleChangesPerWeek: 3,
    overrideReason: '',
  });

  // Liq gate calculator
  const [liqInput, setLiqInput] = useState({
    side: 'Buy' as 'Buy' | 'Sell',
    entryPrice: currentPrice > 0 ? String(currentPrice) : '100',
    stopLoss: currentPrice > 0 ? String(Number((currentPrice * 0.98).toFixed(4))) : '98',
    leverage: '10',
    accountBalanceUsd: '1000',
    riskPct: '1',
  });
  const [liqResult, setLiqResult] = useState<StopVsLiqCheckResult | null>(null);

  // Quick Journal Log form
  const [journalDraft, setJournalDraft] = useState({
    symbol: activeSymbol,
    side: 'Buy' as 'Buy' | 'Sell',
    entryPrice: '',
    exitPrice: '',
    pnlUsd: '',
    rMultiple: '',
    closingRule: 'tp',
    platform: 'paper' as 'paper' | 'bybit_1' | 'bybit_2' | 'shadow',
  });

  // Blocked signal draft
  const [blockDraft, setBlockDraft] = useState({
    symbol: activeSymbol,
    side: 'Buy' as 'Buy' | 'Sell',
    reasonCode: 'LIQ_GATE',
    reasonDetail: 'Stop beyond liquidation buffer',
  });

  // Shadow & Filter tester
  const [shadowLabel, setShadowLabel] = useState('Candidate Strategy');
  const [shadowConfigJson, setShadowConfigJson] = useState('{"fixedRrRatio":2.5,"trailingActivationR":2}');
  const [filterRule, setFilterRule] = useState<{
    field: DeskFilterField;
    operator: DeskFilterOperator;
    value: string;
  }>({ field: 'fundingRate', operator: '>', value: '0.0006' });
  const [filterResult, setFilterResult] = useState<DeskFilterTestResult | null>(null);

  // Multi-venue & Mood
  const [venueSymbol, setVenueSymbol] = useState(activeSymbol);
  const [multiVenue, setMultiVenue] = useState<MultiVenueSymbolSnapshot | null>(null);
  const [mood, setMood] = useState<MarketMoodSnapshot | null>(null);
  const [venuesLoading, setVenuesLoading] = useState(false);

  // Google AI Desk Agent + MCP tokens
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiUseSearch, setAiUseSearch] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState<DeskAiAgentResponse | null>(null);
  const [tokenLabel, setTokenLabel] = useState('Google AI MCP Client');
  const [newRawToken, setNewRawToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 4000);
  };

  const loadStatus = useCallback(async () => {
    if (!authenticated) return;
    setLoading(true);
    setError(null);
    try {
      const snap = await deskApi.getStatus();
      setStatus(snap);
      setRiskDraft((prev) => ({
        ...prev,
        riskPerTradePct: snap.rules.riskPerTradePct,
        maxLeverage: snap.rules.maxLeverage,
        liqSafetyBufferPct: snap.rules.liqSafetyBufferPct,
        dailyLossLimitPct: snap.rules.dailyLossLimitPct,
        maxOpenPositions: snap.rules.maxOpenPositions,
        losingStreakTrigger: snap.rules.losingStreakTrigger,
        losingStreakThrottleFactor: snap.rules.losingStreakThrottleFactor,
        losingStreakThrottleTrades: snap.rules.losingStreakThrottleTrades,
        macroBlackoutEnabled: snap.rules.macroBlackoutEnabled,
        antiLooseningEnabled: snap.rules.antiLooseningEnabled,
        blockSlWidening: snap.rules.blockSlWidening,
        blockAddToLoser: snap.rules.blockAddToLoser,
        maxRuleChangesPerWeek: snap.rules.maxRuleChangesPerWeek,
      }));
      setShadowLabel(snap.shadow.candidateLabel);
      setShadowConfigJson(snap.shadow.candidateConfigJson || '{}');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Desk Hub');
    } finally {
      setLoading(false);
    }
  }, [authenticated]);

  const loadVenues = useCallback(
    async (sym: string, force = false) => {
      if (!authenticated) return;
      setVenuesLoading(true);
      try {
        const [mv, md] = await Promise.all([
          deskApi.getMultiVenue(sym, force),
          deskApi.getMood(force),
        ]);
        setMultiVenue(mv);
        setMood(md);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load venue data');
      } finally {
        setVenuesLoading(false);
      }
    },
    [authenticated]
  );

  useEffect(() => {
    if (!open) return;
    setVenueSymbol(activeSymbol);
    if (currentPrice > 0) {
      setLiqInput((p) => ({
        ...p,
        entryPrice: String(currentPrice),
        stopLoss: String(Number((currentPrice * (p.side === 'Buy' ? 0.98 : 1.02)).toFixed(4))),
      }));
    }
    void loadStatus();
  }, [open, activeSymbol, currentPrice, loadStatus]);

  useEffect(() => {
    if (open && tab === 'venues' && !multiVenue) {
      void loadVenues(venueSymbol);
    }
  }, [open, tab, multiVenue, venueSymbol, loadVenues]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const copyText = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
  };

  const handleEmergency = async (mode: DeskEmergencyMode) => {
    setEmergencyBusy(true);
    setError(null);
    try {
      const res = await deskApi.triggerEmergency(mode);
      setConfirmMode(null);
      flashNotice(res.summary);
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Emergency action failed');
    } finally {
      setEmergencyBusy(false);
    }
  };

  const handleSaveRules = async () => {
    setError(null);
    try {
      await deskApi.updateRules({
        ...riskDraft,
        overrideReason: riskDraft.overrideReason.trim() || undefined,
      });
      setRiskDraft((p) => ({ ...p, overrideReason: '' }));
      flashNotice('Desk rules saved & logged.');
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save rules');
    }
  };

  const handleCheckLiq = async () => {
    setError(null);
    try {
      const res = await deskApi.checkLiqGate({
        side: liqInput.side,
        entryPrice: Number(liqInput.entryPrice),
        stopLoss: Number(liqInput.stopLoss),
        leverage: Number(liqInput.leverage),
        accountBalanceUsd: Number(liqInput.accountBalanceUsd),
        riskPct: Number(liqInput.riskPct),
      });
      setLiqResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Liq gate check failed');
    }
  };

  const handleAskAi = async (overridePrompt?: string) => {
    const prompt = (overridePrompt ?? aiPrompt).trim();
    if (!prompt) return;
    setAiBusy(true);
    setError(null);
    try {
      const res = await deskApi.askGoogleAiAgent(prompt, aiUseSearch);
      setAiResult(res);
      if (!overridePrompt) setAiPrompt('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google AI Desk Agent failed');
    } finally {
      setAiBusy(false);
    }
  };

  const mcpEndpointUrl = `${window.location.origin}/api/mcp`;
  const mcpConfigSnippet = JSON.stringify(
    {
      mcpServers: {
        sentinel: {
          url: mcpEndpointUrl,
          transport: 'streamable-http',
          headers: { Authorization: `Bearer ${newRawToken ?? '<YOUR_SNT_MCP_TOKEN>'}` },
        },
      },
    },
    null,
    2
  );

  const emMode = status?.rules.emergencyMode ?? 'active';

  return (
    <div
      data-testid="desk-command-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-xl border border-border bg-[#0b0e14] text-foreground shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-border bg-[#0f141d]">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldAlert className="w-4 h-4 text-sky-400 shrink-0" />
            <h2 className="text-sm font-semibold tracking-tight truncate">
              Sentinel Desk Command Hub
            </h2>
            <span
              className={`px-2 py-0.5 rounded text-[10px] font-mono-tabular font-bold uppercase border ${
                emMode === 'active'
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : emMode === 'stop'
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                    : 'border-rose-500/50 bg-rose-500/20 text-rose-300'
              }`}
            >
              {emMode}
            </span>
            {status?.losingStreak.isThrottled && (
              <span className="px-2 py-0.5 rounded text-[10px] font-mono-tabular font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                SIZE ×{status.losingStreak.activeMultiplier} ({status.losingStreak.throttleRemainingTrades} left)
              </span>
            )}
            {status?.macroStatus.active && (
              <span className="px-2 py-0.5 rounded text-[10px] font-mono-tabular font-semibold bg-rose-500/20 text-rose-300 border border-rose-500/40">
                MACRO BLACKOUT
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => void loadStatus()}
              title="Refresh Desk"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </Button>
            <Button type="button" variant="ghost" size="icon-sm" onClick={onClose} title="Close">
              <X className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {/* Tab Bar */}
        <div className="flex items-center gap-1 px-4 py-2 border-b border-border bg-[#0d1118] overflow-x-auto">
          {(
            [
              { id: 'risk', label: 'Risk Brakes', icon: ShieldCheck },
              { id: 'review', label: 'Brief & Journal', icon: Activity },
              { id: 'shadow', label: 'Shadow & Filter', icon: FlaskConical },
              { id: 'venues', label: 'Multi-Venue', icon: Globe },
              { id: 'ai_mcp', label: 'Google AI & MCP', icon: Sparkles },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                    : 'text-muted-foreground hover:text-foreground hover:bg-white/5 border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Banners */}
        {(error || notice) && (
          <div className="px-4 pt-2 space-y-1">
            {error && (
              <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300">
                {error}
              </div>
            )}
            {notice && (
              <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-300">
                {notice}
              </div>
            )}
          </div>
        )}

        {/* Body */}
        {!authenticated ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            Sign in to access Sentinel Desk risk brakes, journal, tear sheet, and Google AI MCP tools.
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
            {/* ── TAB 1: RISK BRAKES ───────────────────────────────────────── */}
            {tab === 'risk' && (
              <div className="space-y-4">
                {/* 3-State Emergency Commands */}
                <div className="rounded-lg border border-border bg-card/50 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-foreground">
                        Emergency Desk Controls
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        STOP pauses new entries · FLAT closes all open orders & positions · KILL flattens & disarms auto-trade
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={emergencyBusy}
                      onClick={() => void handleEmergency('active')}
                      className="border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/15"
                    >
                      <PlayCircle className="w-3.5 h-3.5 mr-1.5" /> ACTIVE
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={emergencyBusy}
                      onClick={() => setConfirmMode('stop')}
                      className="border-amber-500/40 text-amber-300 hover:bg-amber-500/15"
                    >
                      <PauseCircle className="w-3.5 h-3.5 mr-1.5" /> STOP
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={emergencyBusy}
                      onClick={() => setConfirmMode('flat')}
                      className="border-orange-500/40 text-orange-300 hover:bg-orange-500/15"
                    >
                      <ShieldAlert className="w-3.5 h-3.5 mr-1.5" /> FLAT
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      disabled={emergencyBusy}
                      onClick={() => setConfirmMode('kill')}
                    >
                      <OctagonX className="w-3.5 h-3.5 mr-1.5" /> KILL
                    </Button>
                  </div>
                  {confirmMode && (
                    <div className="flex items-center justify-between gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2">
                      <span className="text-[11px] text-rose-200">
                        Confirm <b>{confirmMode.toUpperCase()}</b>?{' '}
                        {confirmMode === 'kill'
                          ? 'This will close all positions, cancel all orders, and disarm auto-trade.'
                          : confirmMode === 'flat'
                            ? 'This will cancel open orders and close open positions across Paper & connected Bybit accounts.'
                            : 'This will halt new entries while keeping existing stop losses intact.'}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          type="button"
                          size="xs"
                          variant="destructive"
                          disabled={emergencyBusy}
                          onClick={() => void handleEmergency(confirmMode)}
                        >
                          Confirm
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => setConfirmMode(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Stop-vs-Liquidation Gate */}
                <div className="rounded-lg border border-border bg-card/50 p-3 space-y-2.5">
                  <div className="text-xs font-semibold">Stop-vs-Liquidation Gate</div>
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                    <select
                      value={liqInput.side}
                      onChange={(e) => setLiqInput((p) => ({ ...p, side: e.target.value as 'Buy' | 'Sell' }))}
                      className="h-8 rounded border border-border bg-black/40 px-2 text-xs"
                    >
                      <option value="Buy">Long</option>
                      <option value="Sell">Short</option>
                    </select>
                    <input
                      placeholder="Entry"
                      value={liqInput.entryPrice}
                      onChange={(e) => setLiqInput((p) => ({ ...p, entryPrice: e.target.value }))}
                      className="h-8 rounded border border-border bg-black/40 px-2 text-xs font-mono-tabular"
                    />
                    <input
                      placeholder="Stop Loss"
                      value={liqInput.stopLoss}
                      onChange={(e) => setLiqInput((p) => ({ ...p, stopLoss: e.target.value }))}
                      className="h-8 rounded border border-border bg-black/40 px-2 text-xs font-mono-tabular"
                    />
                    <input
                      placeholder="Lev (x)"
                      value={liqInput.leverage}
                      onChange={(e) => setLiqInput((p) => ({ ...p, leverage: e.target.value }))}
                      className="h-8 rounded border border-border bg-black/40 px-2 text-xs font-mono-tabular"
                    />
                    <input
                      placeholder="Balance $"
                      value={liqInput.accountBalanceUsd}
                      onChange={(e) => setLiqInput((p) => ({ ...p, accountBalanceUsd: e.target.value }))}
                      className="h-8 rounded border border-border bg-black/40 px-2 text-xs font-mono-tabular"
                    />
                    <Button type="button" size="sm" onClick={() => void handleCheckLiq()}>
                      Check Gate
                    </Button>
                  </div>
                  {liqResult && (
                    <div
                      className={`rounded-md border px-3 py-2 font-mono-tabular text-[11px] ${
                        liqResult.allowed
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                          : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                      }`}
                    >
                      <div className="font-semibold">{liqResult.reason}</div>
                      <div className="mt-1 flex flex-wrap gap-3 text-foreground/85">
                        <span>Est. Liq: {liqResult.estimatedLiquidationPrice}</span>
                        <span>Safe Max Lev: {liqResult.recommendedMaxLeverage}x</span>
                        {liqResult.suggestedQty !== null && <span>Size: {liqResult.suggestedQty}</span>}
                        {liqResult.riskUsd !== null && <span>Risk: ${liqResult.riskUsd}</span>}
                      </div>
                    </div>
                  )}
                </div>

                {/* Risk Rules, Streak Throttle, Macro Blackout, Anti-Loosening */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  <div className="rounded-lg border border-border bg-card/50 p-3 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-sky-400" /> Desk Rules & Anti-Loosening Lock
                      </span>
                      <span className="text-[10px] font-mono-tabular text-muted-foreground">
                        Weekly changes: {status?.ruleChangesThisWeek ?? 0}/{riskDraft.maxRuleChangesPerWeek}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          ['riskPerTradePct', 'Risk / Trade (%)', 0.1],
                          ['maxLeverage', 'Max Leverage (x)', 1],
                          ['liqSafetyBufferPct', 'Liq Buffer (%)', 0.05],
                          ['dailyLossLimitPct', 'Daily Loss Cap (%)', 0.25],
                          ['maxOpenPositions', 'Max Open Pos', 1],
                          ['losingStreakTrigger', 'Loss Streak Trigger', 1],
                          ['losingStreakThrottleFactor', 'Throttle Factor', 0.1],
                          ['losingStreakThrottleTrades', 'Throttle Trades', 1],
                        ] as const
                      ).map(([key, label, step]) => (
                        <label key={key} className="space-y-1">
                          <span className="text-[10px] text-muted-foreground block">{label}</span>
                          <input
                            type="number"
                            step={step}
                            value={riskDraft[key]}
                            onChange={(e) =>
                              setRiskDraft((p) => ({ ...p, [key]: Number(e.target.value) }))
                            }
                            className="w-full h-7 rounded border border-border bg-black/40 px-2 font-mono-tabular text-xs"
                          />
                        </label>
                      ))}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 pt-1">
                      {(
                        [
                          ['macroBlackoutEnabled', 'Macro Blackout'],
                          ['antiLooseningEnabled', 'Anti-Loosening Lock'],
                          ['blockSlWidening', 'Block SL Widening'],
                          ['blockAddToLoser', 'Block Add-to-Loser'],
                        ] as const
                      ).map(([key, label]) => (
                        <label key={key} className="flex items-center gap-2 text-[11px] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={riskDraft[key]}
                            onChange={(e) =>
                              setRiskDraft((p) => ({ ...p, [key]: e.target.checked }))
                            }
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <input
                        placeholder="Override reason (required only if loosening rules)"
                        value={riskDraft.overrideReason}
                        onChange={(e) =>
                          setRiskDraft((p) => ({ ...p, overrideReason: e.target.value }))
                        }
                        className="flex-1 h-8 rounded border border-border bg-black/40 px-2 text-[11px]"
                      />
                      <Button type="button" size="sm" onClick={() => void handleSaveRules()}>
                        Save Rules
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {/* Losing Streak Card */}
                    <div className="rounded-lg border border-border bg-card/50 p-3 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold">Losing-Streak Auto-Throttle</div>
                        <div className="text-[11px] font-mono-tabular text-muted-foreground mt-0.5">
                          Current streak: <b className="text-foreground">{status?.losingStreak.consecutiveLosses ?? 0}</b> losses ·
                          Multiplier: <b className="text-foreground">×{status?.losingStreak.activeMultiplier ?? 1}</b> ·
                          Remaining: <b className="text-foreground">{status?.losingStreak.throttleRemainingTrades ?? 0}</b> trades
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={async () => {
                          await deskApi.resetLosingStreak();
                          flashNotice('Losing streak counter reset.');
                          await loadStatus();
                        }}
                      >
                        Reset
                      </Button>
                    </div>

                    {/* Macro Calendar Card */}
                    <div className="rounded-lg border border-border bg-card/50 p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold flex items-center gap-1.5">
                          <CalendarClock className="w-3.5 h-3.5 text-amber-400" /> Macro Blackout Calendar (UTC)
                        </span>
                        <span className="text-[10px] font-mono-tabular text-amber-300">
                          {status?.macroStatus.active
                            ? `ACTIVE · ${status.macroStatus.minutesRemainingInBlackout}m left`
                            : status?.macroStatus.nextEvent
                              ? `Next in ${status.macroStatus.minutesUntilNext}m`
                              : 'Clear'}
                        </span>
                      </div>
                      <div className="space-y-1 max-h-36 overflow-y-auto">
                        {(status?.rules.macroEvents ?? []).map((ev) => (
                          <div
                            key={ev.id}
                            className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-black/30 border border-white/5 text-[11px]"
                          >
                            <span className="truncate">{ev.label}</span>
                            <span className="font-mono-tabular text-muted-foreground shrink-0">
                              {ev.timestampUtcIso.slice(0, 16).replace('T', ' ')} (±{ev.windowBeforeMin}/{ev.windowAfterMin}m)
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ── TAB 2: BRIEF, JOURNAL, COUNTERFACTUALS & TEAR SHEET ──────── */}
            {tab === 'review' && status && (
              <div className="space-y-4">
                {/* 10-Line Morning Brief */}
                <div className="rounded-lg border border-border bg-card/50 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">10-Line Morning Brief</span>
                    <Button
                      type="button"
                      size="xs"
                      onClick={async () => {
                        try {
                          await deskApi.sendMorningBriefTelegram();
                          flashNotice('Morning Brief sent to Telegram (Desk Brief topic).');
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Telegram send failed');
                        }
                      }}
                    >
                      <Send className="w-3 h-3 mr-1" /> Send to Telegram
                    </Button>
                  </div>
                  <pre className="whitespace-pre-wrap font-mono-tabular text-[11px] leading-relaxed bg-black/40 border border-white/5 rounded p-2.5 text-foreground/90">
                    {status.morningBrief.text}
                  </pre>
                </div>

                {/* Weekly Tear Sheet */}
                <div className="rounded-lg border border-border bg-card/50 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-semibold">
                      Tear Sheet (Last {status.weeklyTearSheet.periodDays} Days)
                    </span>
                    <div className="flex items-center gap-1.5">
                      {(['html', 'csv', 'json'] as const).map((fmt) => (
                        <Button
                          key={fmt}
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() => void deskApi.downloadTearSheet(fmt, 30)}
                        >
                          <Download className="w-3 h-3 mr-1" /> {fmt.toUpperCase()}
                        </Button>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono-tabular">
                    <div className="rounded bg-black/35 border border-white/5 p-2">
                      <div className="text-[10px] text-muted-foreground">WIN RATE</div>
                      <div className="text-sm font-bold">{status.weeklyTearSheet.winRatePct}%</div>
                    </div>
                    <div className="rounded bg-black/35 border border-white/5 p-2">
                      <div className="text-[10px] text-muted-foreground">PROFIT FACTOR</div>
                      <div className="text-sm font-bold">{status.weeklyTearSheet.profitFactor}</div>
                    </div>
                    <div className="rounded bg-black/35 border border-white/5 p-2">
                      <div className="text-[10px] text-muted-foreground">EXPECTANCY</div>
                      <div className="text-sm font-bold">
                        {status.weeklyTearSheet.expectancyR >= 0 ? '+' : ''}
                        {status.weeklyTearSheet.expectancyR}R
                      </div>
                    </div>
                    <div className="rounded bg-black/35 border border-white/5 p-2">
                      <div className="text-[10px] text-muted-foreground">WORST STREAK</div>
                      <div className="text-sm font-bold text-rose-300">
                        {status.weeklyTearSheet.worstLosingStreak} losses
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] font-mono-tabular text-muted-foreground">
                    <span>Max DD: -{status.weeklyTearSheet.maxDrawdownR}R (-${status.weeklyTearSheet.maxDrawdownUsd})</span>
                    <span>· Fees: -${status.weeklyTearSheet.totalFeesUsd}</span>
                    <span>· Funding: ${status.weeklyTearSheet.totalFundingUsd}</span>
                    <span>· Blocked Saved: +{status.weeklyTearSheet.blockedSummary.rSaved}R / Missed: -{status.weeklyTearSheet.blockedSummary.rLost}R</span>
                  </div>
                </div>

                {/* Trade Journal with A-D Grading */}
                <div className="rounded-lg border border-border bg-card/50 p-3 space-y-2.5">
                  <div className="font-semibold">Trade Journal & Grading (A–D)</div>
                  <div className="grid grid-cols-2 sm:grid-cols-7 gap-1.5">
                    <input
                      placeholder="Symbol"
                      value={journalDraft.symbol}
                      onChange={(e) => setJournalDraft((p) => ({ ...p, symbol: e.target.value.toUpperCase() }))}
                      className="h-7 rounded border border-border bg-black/40 px-2 font-mono-tabular"
                    />
                    <select
                      value={journalDraft.side}
                      onChange={(e) => setJournalDraft((p) => ({ ...p, side: e.target.value as 'Buy' | 'Sell' }))}
                      className="h-7 rounded border border-border bg-black/40 px-2"
                    >
                      <option value="Buy">Long</option>
                      <option value="Sell">Short</option>
                    </select>
                    <input
                      placeholder="Entry"
                      value={journalDraft.entryPrice}
                      onChange={(e) => setJournalDraft((p) => ({ ...p, entryPrice: e.target.value }))}
                      className="h-7 rounded border border-border bg-black/40 px-2 font-mono-tabular"
                    />
                    <input
                      placeholder="Exit"
                      value={journalDraft.exitPrice}
                      onChange={(e) => setJournalDraft((p) => ({ ...p, exitPrice: e.target.value }))}
                      className="h-7 rounded border border-border bg-black/40 px-2 font-mono-tabular"
                    />
                    <input
                      placeholder="PnL $"
                      value={journalDraft.pnlUsd}
                      onChange={(e) => setJournalDraft((p) => ({ ...p, pnlUsd: e.target.value }))}
                      className="h-7 rounded border border-border bg-black/40 px-2 font-mono-tabular"
                    />
                    <input
                      placeholder="R (e.g. -1)"
                      value={journalDraft.rMultiple}
                      onChange={(e) => setJournalDraft((p) => ({ ...p, rMultiple: e.target.value }))}
                      className="h-7 rounded border border-border bg-black/40 px-2 font-mono-tabular"
                    />
                    <Button
                      type="button"
                      size="xs"
                      onClick={async () => {
                        await deskApi.addJournalEntry({
                          symbol: journalDraft.symbol,
                          side: journalDraft.side,
                          entryPrice: Number(journalDraft.entryPrice),
                          exitPrice: Number(journalDraft.exitPrice),
                          pnlUsd: Number(journalDraft.pnlUsd),
                          rMultiple: Number(journalDraft.rMultiple),
                          closingRule: journalDraft.closingRule,
                          platform: journalDraft.platform,
                        });
                        setJournalDraft((p) => ({ ...p, entryPrice: '', exitPrice: '', pnlUsd: '', rMultiple: '' }));
                        flashNotice('Trade logged to journal.');
                        await loadStatus();
                      }}
                    >
                      Log Trade
                    </Button>
                  </div>
                  <div className="max-h-48 overflow-y-auto space-y-1">
                    {status.journal.length === 0 ? (
                      <div className="text-[11px] text-muted-foreground py-2">No journal entries yet.</div>
                    ) : (
                      status.journal.slice(0, 25).map((t) => (
                        <div
                          key={t.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-black/30 border border-white/5 font-mono-tabular text-[11px]"
                        >
                          <div className="flex items-center gap-2 min-w-0 truncate">
                            <span className="font-semibold">{t.symbol}</span>
                            <span className={t.side === 'Buy' ? 'text-emerald-400' : 'text-rose-400'}>
                              {t.side === 'Buy' ? 'L' : 'S'}
                            </span>
                            <span className={t.pnlUsd >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                              {t.pnlUsd >= 0 ? '+' : ''}${t.pnlUsd.toFixed(2)} ({t.rMultiple >= 0 ? '+' : ''}{t.rMultiple.toFixed(2)}R)
                            </span>
                            {t.isShadow && (
                              <span className="px-1 rounded bg-purple-500/20 text-purple-300 text-[9px]">SHADOW</span>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {(['A', 'B', 'C', 'D'] as DeskTradeGrade[]).map((g) => (
                              <button
                                key={g}
                                type="button"
                                onClick={async () => {
                                  await deskApi.gradeJournalEntry(t.id, t.grade === g ? null : g);
                                  await loadStatus();
                                }}
                                className={`w-5 h-5 rounded text-[10px] font-bold border cursor-pointer ${
                                  t.grade === g ? GRADE_STYLE[g] : 'border-white/10 text-muted-foreground hover:bg-white/10'
                                }`}
                              >
                                {g}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Blocked-Signal Counterfactual Tracker */}
                <div className="rounded-lg border border-border bg-card/50 p-3 space-y-2.5">
                  <div className="font-semibold">Blocked-Signal Counterfactual Tracker</div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                    <input
                      value={blockDraft.symbol}
                      onChange={(e) => setBlockDraft((p) => ({ ...p, symbol: e.target.value.toUpperCase() }))}
                      className="h-7 rounded border border-border bg-black/40 px-2 font-mono-tabular"
                    />
                    <select
                      value={blockDraft.side}
                      onChange={(e) => setBlockDraft((p) => ({ ...p, side: e.target.value as 'Buy' | 'Sell' }))}
                      className="h-7 rounded border border-border bg-black/40 px-2"
                    >
                      <option value="Buy">Long</option>
                      <option value="Sell">Short</option>
                    </select>
                    <input
                      value={blockDraft.reasonCode}
                      onChange={(e) => setBlockDraft((p) => ({ ...p, reasonCode: e.target.value }))}
                      placeholder="Reason code"
                      className="h-7 rounded border border-border bg-black/40 px-2 font-mono-tabular"
                    />
                    <input
                      value={blockDraft.reasonDetail}
                      onChange={(e) => setBlockDraft((p) => ({ ...p, reasonDetail: e.target.value }))}
                      placeholder="Detail"
                      className="h-7 rounded border border-border bg-black/40 px-2"
                    />
                    <Button
                      type="button"
                      size="xs"
                      onClick={async () => {
                        await deskApi.addBlockedSignal({ ...blockDraft, timeframe: '15m' });
                        flashNotice('Blocked setup logged.');
                        await loadStatus();
                      }}
                    >
                      Log Block
                    </Button>
                  </div>
                  <div className="max-h-40 overflow-y-auto space-y-1">
                    {status.blockedSignals.slice(0, 15).map((b) => (
                      <div
                        key={b.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-black/30 border border-white/5 text-[11px]"
                      >
                        <div className="truncate font-mono-tabular">
                          <b>{b.symbol}</b> {b.side === 'Buy' ? 'L' : 'S'} · <span className="text-amber-300">{b.reasonCode}</span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {(['would_lose', 'would_win', 'scratch'] as DeskCounterfactualOutcome[]).map((out) => (
                            <button
                              key={out}
                              type="button"
                              onClick={async () => {
                                const rVal = out === 'would_lose' ? -1 : out === 'would_win' ? 2 : 0;
                                await deskApi.resolveBlockedSignal(b.id, out, rVal);
                                await loadStatus();
                              }}
                              className={`px-1.5 py-0.5 rounded text-[10px] border cursor-pointer ${
                                b.counterfactualOutcome === out
                                  ? out === 'would_lose'
                                    ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                                    : out === 'would_win'
                                      ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                                      : 'bg-white/15 border-white/30'
                                  : 'border-white/10 text-muted-foreground hover:bg-white/10'
                              }`}
                            >
                              {out === 'would_lose' ? 'Saved' : out === 'would_win' ? 'Missed' : 'Flat'}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* ── TAB 3: SHADOW STRATEGY & RULE FILTER TESTER ──────────────── */}
            {tab === 'shadow' && status && (
              <div className="space-y-4">
                <div className="rounded-lg border border-border bg-card/50 p-3 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-semibold">Shadow / Dual-Run Strategy Comparison</div>
                      <div className="text-[11px] text-muted-foreground">
                        Run a candidate strategy beside live rules for {status.shadow.daysRequired} days before promoting.
                        Elapsed: {status.shadow.liveDaysElapsed}d
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={async () => {
                          await deskApi.updateShadow({
                            enabled: !status.shadow.enabled,
                            candidateLabel: shadowLabel,
                            candidateConfigJson: shadowConfigJson,
                          });
                          await loadStatus();
                        }}
                      >
                        {status.shadow.enabled ? 'Disable Shadow' : 'Enable Shadow'}
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        disabled={!status.shadow.enabled}
                        onClick={async () => {
                          const r = await deskApi.promoteShadow();
                          flashNotice(`Promoted "${r.promotedLabel}" to active rules.`);
                          await loadStatus();
                        }}
                      >
                        Promote → Live
                      </Button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      value={shadowLabel}
                      onChange={(e) => setShadowLabel(e.target.value)}
                      placeholder="Candidate label"
                      className="h-8 rounded border border-border bg-black/40 px-2 text-xs"
                    />
                    <input
                      value={shadowConfigJson}
                      onChange={(e) => setShadowConfigJson(e.target.value)}
                      placeholder='{"fixedRrRatio":2.5}'
                      className="h-8 rounded border border-border bg-black/40 px-2 font-mono-tabular text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3 font-mono-tabular">
                    {(
                      [
                        ['LIVE', status.shadow.liveStats],
                        ['SHADOW', status.shadow.shadowStats],
                      ] as const
                    ).map(([label, stats]) => (
                      <div key={label} className="rounded bg-black/35 border border-white/10 p-2.5 space-y-1">
                        <div className="text-[10px] font-bold text-sky-300">{label}</div>
                        <div>Trades: {stats.trades} · WR: {stats.winRatePct}%</div>
                        <div>Avg R: {stats.avgR >= 0 ? '+' : ''}{stats.avgR}R · Total: {stats.totalR >= 0 ? '+' : ''}{stats.totalR}R</div>
                        <div>Max DD: -{stats.maxDrawdownR}R</div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Proposed Rule Filter Tester */}
                <div className="rounded-lg border border-border bg-card/50 p-3 space-y-2.5">
                  <div className="font-semibold">Proposed Rule Filter Tester</div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <select
                      value={filterRule.field}
                      onChange={(e) => setFilterRule((p) => ({ ...p, field: e.target.value as DeskFilterField }))}
                      className="h-8 rounded border border-border bg-black/40 px-2 text-xs"
                    >
                      <option value="fundingRate">fundingRate</option>
                      <option value="rsi">rsi</option>
                      <option value="absSlippageBps">absSlippageBps</option>
                      <option value="leverage">leverage</option>
                      <option value="session">session</option>
                      <option value="side">side</option>
                      <option value="timeframe">timeframe</option>
                      <option value="mtfBiasAligned">mtfBiasAligned</option>
                    </select>
                    <select
                      value={filterRule.operator}
                      onChange={(e) => setFilterRule((p) => ({ ...p, operator: e.target.value as DeskFilterOperator }))}
                      className="h-8 rounded border border-border bg-black/40 px-2 font-mono-tabular text-xs"
                    >
                      {['>', '>=', '<', '<=', '==', '!='].map((op) => (
                        <option key={op} value={op}>{op}</option>
                      ))}
                    </select>
                    <input
                      value={filterRule.value}
                      onChange={(e) => setFilterRule((p) => ({ ...p, value: e.target.value }))}
                      placeholder="Value"
                      className="h-8 rounded border border-border bg-black/40 px-2 font-mono-tabular text-xs"
                    />
                    <Button
                      type="button"
                      size="sm"
                      onClick={async () => {
                        const res = await deskApi.testFilter(filterRule);
                        setFilterResult(res);
                      }}
                    >
                      Test Filter
                    </Button>
                  </div>
                  {filterResult && (
                    <div
                      className={`rounded-md border px-3 py-2 font-mono-tabular text-[11px] ${
                        filterResult.verdict === 'add_it'
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                          : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                      }`}
                    >
                      {filterResult.summary}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ── TAB 4: MULTI-VENUE PERPS & MARKET MOOD ───────────────────── */}
            {tab === 'venues' && (
              <div className="space-y-4">
                <div className="flex items-center gap-2">
                  <input
                    value={venueSymbol}
                    onChange={(e) => setVenueSymbol(e.target.value.toUpperCase())}
                    className="h-8 w-36 rounded border border-border bg-black/40 px-2 font-mono-tabular text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={venuesLoading}
                    onClick={() => void loadVenues(venueSymbol, true)}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 mr-1 ${venuesLoading ? 'animate-spin' : ''}`} />
                    Fetch Live
                  </Button>
                  {mood && (
                    <div className="ml-auto px-2.5 py-1 rounded border border-border bg-card/70 font-mono-tabular text-[11px]">
                      Fear & Greed: <b>{mood.fearGreedValue ?? '—'}</b> ({mood.fearGreedLabel})
                    </div>
                  )}
                </div>

                {multiVenue && (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono-tabular">
                      <div className="rounded bg-card/50 border border-border p-2">
                        <div className="text-[10px] text-muted-foreground">FLUSH REGIME</div>
                        <div
                          className={`text-sm font-bold ${
                            multiVenue.flushRegime === 'FLUSH'
                              ? 'text-rose-400'
                              : multiVenue.flushRegime === 'ELEVATED'
                                ? 'text-amber-300'
                                : 'text-emerald-400'
                          }`}
                        >
                          {multiVenue.flushRegime}
                        </div>
                      </div>
                      <div className="rounded bg-card/50 border border-border p-2">
                        <div className="text-[10px] text-muted-foreground">CROWDING</div>
                        <div className="text-sm font-bold uppercase">{multiVenue.crowdingSignal.replace('_', ' ')}</div>
                      </div>
                      <div className="rounded bg-card/50 border border-border p-2">
                        <div className="text-[10px] text-muted-foreground">FUNDING SPREAD</div>
                        <div className="text-sm font-bold">{multiVenue.fundingSpreadBps ?? '—'} bps</div>
                      </div>
                      <div className="rounded bg-card/50 border border-border p-2">
                        <div className="text-[10px] text-muted-foreground">EXTREME FLAG</div>
                        <div className="text-sm font-bold">
                          {multiVenue.extremeFundingWarning ? '⚠️ HIGH' : 'Normal'}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-lg border border-border overflow-hidden">
                      <table className="w-full text-xs font-mono-tabular">
                        <thead className="bg-[#0f141d] text-[10px] text-muted-foreground uppercase">
                          <tr>
                            <th className="px-3 py-2 text-left">Venue</th>
                            <th className="px-3 py-2 text-right">Mark</th>
                            <th className="px-3 py-2 text-right">Funding (8h)</th>
                            <th className="px-3 py-2 text-right">Open Interest</th>
                            <th className="px-3 py-2 text-right">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {multiVenue.venues.map((v) => (
                            <tr key={v.venue} className="border-t border-border/60">
                              <td className="px-3 py-2 uppercase font-semibold">{v.venue}</td>
                              <td className="px-3 py-2 text-right">{v.markPrice ?? '—'}</td>
                              <td className="px-3 py-2 text-right">{fmtFunding(v.fundingRate)}</td>
                              <td className="px-3 py-2 text-right">{fmtUsdCompact(v.openInterestUsd)}</td>
                              <td className="px-3 py-2 text-right text-[10px]">
                                {v.available ? (
                                  <span className="text-emerald-400">LIVE</span>
                                ) : (
                                  <span className="text-muted-foreground">{v.error ?? 'N/A'}</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* ── TAB 5: GOOGLE AI DESK OPERATOR & MCP SERVER ──────────────── */}
            {tab === 'ai_mcp' && (
              <div className="space-y-4">
                <div className="rounded-lg border border-sky-500/30 bg-sky-500/[0.04] p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold flex items-center gap-1.5 text-sky-200">
                      <Bot className="w-4 h-4" /> Google AI Desk Operator (MCP Tool Calling)
                    </div>
                    <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={aiUseSearch}
                        onChange={(e) => setAiUseSearch(e.target.checked)}
                      />
                      Live Web Search
                    </label>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {[
                      'Run my morning brief with any macro blackout warnings.',
                      `Check ${activeSymbol} funding and OI across Bybit, OKX, and Binance plus Market Mood.`,
                      `Run a liquidation gate check for ${activeSymbol} Long at ${currentPrice || 100} with 2% stop at 20x.`,
                      'Review my tear sheet and suggest the single highest-impact rule check.',
                    ].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={aiBusy}
                        onClick={() => void handleAskAi(preset)}
                        className="px-2 py-1 rounded border border-sky-500/30 bg-black/30 hover:bg-sky-500/15 text-[10.5px] text-sky-100 cursor-pointer"
                      >
                        {preset.length > 52 ? `${preset.slice(0, 52)}…` : preset}
                      </button>
                    ))}
                  </div>

                  <div className="flex gap-2">
                    <input
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && void handleAskAi()}
                      placeholder="Ask Google AI to inspect your Sentinel MCP tools..."
                      className="flex-1 h-8 rounded border border-border bg-black/50 px-2.5 text-xs"
                    />
                    <Button type="button" size="sm" disabled={aiBusy} onClick={() => void handleAskAi()}>
                      <Sparkles className={`w-3.5 h-3.5 mr-1 ${aiBusy ? 'animate-spin' : ''}`} />
                      {aiBusy ? 'Running…' : 'Ask AI'}
                    </Button>
                  </div>

                  {aiResult && (
                    <div className="space-y-2 rounded-md border border-border bg-black/45 p-3">
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono-tabular">
                        <span className="text-sky-300 font-semibold">{aiResult.model}</span>
                        {aiResult.toolTrace.map((t, i) => (
                          <span
                            key={`${t.tool}-${i}`}
                            className={`px-1.5 py-0.5 rounded border ${
                              t.ok
                                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                                : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                            }`}
                          >
                            {t.tool}: {t.summary}
                          </span>
                        ))}
                      </div>
                      <div className="whitespace-pre-wrap text-xs leading-relaxed text-foreground/95">
                        {aiResult.answer}
                      </div>
                      {aiResult.citations.length > 0 && (
                        <div className="pt-1 border-t border-white/10 flex flex-wrap gap-2 text-[10px]">
                          {aiResult.citations.map((c) => (
                            <a
                              key={c.url}
                              href={c.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-sky-400 hover:underline truncate max-w-xs"
                            >
                              {c.title ?? c.url}
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Read-Only MCP Server & Token Manager */}
                <div className="rounded-lg border border-border bg-card/50 p-3 space-y-2.5">
                  <div className="font-semibold flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                    Read-Only MCP Server Endpoint (<code>/api/mcp</code>)
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Create a revocable read-only Bearer token to connect external MCP clients. Tokens are hashed on the server and never expose trading keys.
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={tokenLabel}
                      onChange={(e) => setTokenLabel(e.target.value)}
                      placeholder="Token label"
                      className="flex-1 h-8 rounded border border-border bg-black/40 px-2 text-xs"
                    />
                    <Button
                      type="button"
                      size="sm"
                      onClick={async () => {
                        const created = await deskApi.createMcpToken(tokenLabel);
                        setNewRawToken(created.rawToken);
                        flashNotice('MCP token created — copy it now (shown only once).');
                        await loadStatus();
                      }}
                    >
                      Generate Token
                    </Button>
                  </div>
                  {newRawToken && (
                    <div className="flex items-center justify-between gap-2 rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 font-mono-tabular text-[11px]">
                      <span className="truncate text-amber-200">{newRawToken}</span>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => copyText('token', newRawToken)}
                      >
                        {copiedKey === 'token' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      </Button>
                    </div>
                  )}
                  <div className="relative">
                    <pre className="rounded bg-black/45 border border-white/10 p-2.5 font-mono-tabular text-[10.5px] overflow-x-auto">
                      {mcpConfigSnippet}
                    </pre>
                    <button
                      type="button"
                      onClick={() => copyText('cfg', mcpConfigSnippet)}
                      className="absolute top-2 right-2 px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-[10px] cursor-pointer"
                    >
                      {copiedKey === 'cfg' ? 'Copied' : 'Copy JSON'}
                    </button>
                  </div>
                  {(status?.mcpTokens ?? []).length > 0 && (
                    <div className="space-y-1">
                      {(status?.mcpTokens ?? []).map((tk) => (
                        <div
                          key={tk.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-black/30 border border-white/5 text-[11px] font-mono-tabular"
                        >
                          <div className="truncate">
                            <span className="font-semibold">{tk.label}</span> · {tk.prefix}…
                            {tk.revokedAt && (
                              <span className="ml-2 text-rose-400">REVOKED</span>
                            )}
                          </div>
                          {!tk.revokedAt && (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              onClick={async () => {
                                await deskApi.revokeMcpToken(tk.id);
                                await loadStatus();
                              }}
                            >
                              <Trash2 className="w-3 h-3 text-rose-400" />
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
