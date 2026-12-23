import { memo, useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Target,
  Unlock,
  X,
} from 'lucide-react';
import {
  CFT_LIVE_ACCOUNT_PRESETS,
  type BybitAccountSlot,
  type PropGuardAccountSnapshot,
  type PropGuardRoutingMode,
  type PropGuardStatusResponse,
  type UpdateExchangeAccountGuardInput,
} from '../../shared/types';
import {
  getPropGuardStatus,
  manualUnlockPropGuardAccount,
  releasePropGuardSymbolLock,
  syncPropGuardAccounts,
  updatePropGuardAccountConfig,
  updatePropGuardRouting,
} from '../lib/api';
import { triggerHaptic } from '../lib/nativeBridge';

interface PropFirmGuardPanelProps {
  /** Force side-by-side 2-column layout (e.g. inside modal or wide viewport). */
  wide?: boolean;
  /** Optional callback to navigate to a locked ticker on the chart. */
  onSelectSymbol?: (symbol: string) => void;
  /** Optional close handler when rendered inside a modal. */
  onClose?: () => void;
}

interface AccountDraft {
  label: string;
  isEnabled: boolean;
  startingBalanceUsdt: string;
  dailyDdLimitUsdt: string;
  dailyDdLimitPct: string;
  overallDdFloorUsdt: string;
  profitTargetUsdt: string;
  profitTargetPct: string;
  riskPctOverride: string;
  dailyResetCutoffUtc: string;
  flattenOnBreach: boolean;
}

function snapshotToDraft(snap: PropGuardAccountSnapshot): AccountDraft {
  const c = snap.config;
  return {
    label: c.label,
    isEnabled: c.isEnabled,
    startingBalanceUsdt: String(c.startingBalanceUsdt ?? 10000),
    dailyDdLimitUsdt: c.dailyDdLimitUsdt === null ? '' : String(c.dailyDdLimitUsdt),
    dailyDdLimitPct: c.dailyDdLimitPct === null ? '' : String(c.dailyDdLimitPct),
    overallDdFloorUsdt: c.overallDdFloorUsdt === null ? '' : String(c.overallDdFloorUsdt),
    profitTargetUsdt: c.profitTargetUsdt === null ? '' : String(c.profitTargetUsdt),
    profitTargetPct: c.profitTargetPct === null ? '' : String(c.profitTargetPct),
    riskPctOverride: c.riskPctOverride === null ? '' : String(c.riskPctOverride),
    dailyResetCutoffUtc: c.dailyResetCutoffUtc || '00:00',
    flattenOnBreach: c.flattenOnBreach,
  };
}

function parseNullableNumber(raw: string): number | null | 'invalid' {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return 'invalid';
  return num;
}

function fmtUsd(value: number | null | undefined, signed = false): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const sign = signed ? (value > 0 ? '+' : value < 0 ? '-' : '') : value < 0 ? '-' : '';
  return `${sign}$${Math.abs(value).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function fmtResetUtc(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return `${new Date(ms).toISOString().slice(11, 16)} UTC`;
}

const ROUTING_OPTIONS: Array<{ id: PropGuardRoutingMode; label: string; desc: string }> = [
  {
    id: 'ROTATE_ALTERNATING',
    label: 'Rotate',
    desc: 'Alternates new tickers between bybit_1 & bybit_2 so they never collide.',
  },
  {
    id: 'ALLOW_BOTH_COPY',
    label: 'Copy Both',
    desc: 'Mirrors exact setup params to both enabled accounts; mutex blocks same-ticker conflicts.',
  },
  {
    id: 'PRIMARY_ONLY',
    label: 'Primary Only',
    desc: 'Executes exclusively on your selected primary Bybit account.',
  },
];

function AccountGuardCard({
  snapshot,
  wide,
  onSave,
  onUnlock,
  onReleaseLock,
  onSelectSymbol,
  busy,
}: {
  snapshot: PropGuardAccountSnapshot;
  wide: boolean;
  onSave: (accountId: BybitAccountSlot, patch: UpdateExchangeAccountGuardInput) => Promise<void>;
  onUnlock: (accountId: BybitAccountSlot, reason: string) => Promise<void>;
  onReleaseLock: (symbol: string) => Promise<void>;
  onSelectSymbol?: (symbol: string) => void;
  busy: boolean;
}) {
  const [draft, setDraft] = useState<AccountDraft>(() => snapshotToDraft(snapshot));
  const [showConfig, setShowConfig] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockReason, setUnlockReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [savedFlag, setSavedFlag] = useState(false);

  const serverSig = JSON.stringify(snapshot.config);
  useEffect(() => {
    setDraft(snapshotToDraft(snapshot));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverSig]);

  const { dailyState, metrics, config } = snapshot;
  const preset = CFT_LIVE_ACCOUNT_PRESETS[snapshot.accountId];
  const isLocked = config.isLocked || dailyState.isDailyLocked || dailyState.isOverallLocked;
  const isTargetReached = dailyState.isTargetReached || config.lockReason === 'PROFIT_TARGET_REACHED';
  const isWarn = !isLocked && !isTargetReached && metrics.softWarningTriggered;
  const isLiveNoTarget =
    metrics.effectiveProfitTargetUsdt === null &&
    config.profitTargetUsdt === null &&
    config.profitTargetPct === null;

  const ddBarPct = Math.max(0, Math.min(100, metrics.dailyDdUsedPct));
  const floorPct =
    metrics.overallDdFloorUsdt !== null && config.startingBalanceUsdt > metrics.overallDdFloorUsdt
      ? Math.max(
          0,
          Math.min(
            100,
            ((dailyState.currentEquity - metrics.overallDdFloorUsdt) /
              (config.startingBalanceUsdt - metrics.overallDdFloorUsdt)) *
              100
          )
        )
      : null;

  const borderGradient = isLocked && !isTargetReached
    ? 'from-rose-400/55 via-rose-500/20 to-white/[0.04]'
    : isTargetReached
      ? 'from-emerald-400/55 via-cyan-400/20 to-white/[0.04]'
      : isWarn
        ? 'from-amber-400/50 via-white/[0.1] to-white/[0.03]'
        : snapshot.connected && config.isEnabled
          ? 'from-cyan-400/35 via-white/[0.1] to-emerald-400/15'
          : 'from-white/[0.14] via-white/[0.05] to-white/[0.01]';

  const handleSave = async () => {
    setFormError(null);
    const startBal = Number(draft.startingBalanceUsdt);
    if (!Number.isFinite(startBal) || startBal <= 0) {
      setFormError('Starting balance must be greater than 0.');
      return;
    }
    const dailyUsdt = parseNullableNumber(draft.dailyDdLimitUsdt);
    const dailyPct = parseNullableNumber(draft.dailyDdLimitPct);
    const floorUsdt = parseNullableNumber(draft.overallDdFloorUsdt);
    const targetUsdt = parseNullableNumber(draft.profitTargetUsdt);
    const targetPct = parseNullableNumber(draft.profitTargetPct);
    const riskOvr = parseNullableNumber(draft.riskPctOverride);
    if (
      dailyUsdt === 'invalid' ||
      dailyPct === 'invalid' ||
      floorUsdt === 'invalid' ||
      targetUsdt === 'invalid' ||
      targetPct === 'invalid' ||
      riskOvr === 'invalid'
    ) {
      setFormError('All numeric guard limits must be valid non-negative numbers.');
      return;
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.dailyResetCutoffUtc.trim())) {
      setFormError('Daily reset cutoff must be UTC HH:MM (e.g. 00:00 or 22:00).');
      return;
    }
    try {
      await onSave(snapshot.accountId, {
        label: draft.label.trim() || config.label,
        isEnabled: draft.isEnabled,
        startingBalanceUsdt: startBal,
        dailyDdLimitUsdt: dailyUsdt,
        dailyDdLimitPct: dailyPct,
        overallDdFloorUsdt: floorUsdt,
        profitTargetUsdt: targetUsdt,
        profitTargetPct: targetPct,
        riskPctOverride: riskOvr,
        dailyResetCutoffUtc: draft.dailyResetCutoffUtc.trim(),
        flattenOnBreach: draft.flattenOnBreach,
      });
      setSavedFlag(true);
      void triggerHaptic('light');
      setTimeout(() => setSavedFlag(false), 1800);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save settings');
    }
  };

  const handleToggleEnabled = async () => {
    setFormError(null);
    const next = !config.isEnabled;
    setDraft((prev) => ({ ...prev, isEnabled: next }));
    try {
      await onSave(snapshot.accountId, { isEnabled: next });
      void triggerHaptic('light');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to toggle account');
    }
  };

  const handleUnlockSubmit = async () => {
    setFormError(null);
    if (unlockReason.trim().length < 5) {
      setFormError('Enter an audit reason (at least 5 characters).');
      return;
    }
    try {
      await onUnlock(snapshot.accountId, unlockReason.trim());
      setUnlockReason('');
      setUnlockOpen(false);
      void triggerHaptic('medium');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unlock failed');
    }
  };

  const handleApplyCftPreset = async () => {
    setFormError(null);
    const nextDraft: AccountDraft = {
      ...draft,
      label: preset.label,
      startingBalanceUsdt: String(preset.startingBalanceUsdt),
      dailyDdLimitUsdt: '',
      dailyDdLimitPct: String(preset.dailyDdLimitPct),
      overallDdFloorUsdt: String(preset.overallDdFloorUsdt),
      profitTargetUsdt: '',
      profitTargetPct: '',
      dailyResetCutoffUtc: preset.dailyResetCutoffUtc,
    };
    setDraft(nextDraft);
    try {
      await onSave(snapshot.accountId, {
        label: preset.label,
        startingBalanceUsdt: preset.startingBalanceUsdt,
        dailyDdLimitUsdt: null,
        dailyDdLimitPct: preset.dailyDdLimitPct,
        overallDdFloorUsdt: preset.overallDdFloorUsdt,
        profitTargetUsdt: null,
        profitTargetPct: null,
        dailyResetCutoffUtc: preset.dailyResetCutoffUtc,
      });
      setSavedFlag(true);
      void triggerHaptic('medium');
      setTimeout(() => setSavedFlag(false), 1800);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to apply CFT preset');
    }
  };

  return (
    <div
      data-testid={`prop-guard-card-${snapshot.accountId}`}
      className={`rounded-xl bg-gradient-to-br ${borderGradient} p-[1px] shadow-[0_10px_28px_-14px_rgba(0,0,0,0.75)]`}
    >
      <div className="rounded-[11px] bg-card/80 backdrop-blur-xl p-3 space-y-2.5 h-full flex flex-col">
        {/* Card Header */}
        <div className="flex items-start justify-between gap-2 pb-2 border-b border-white/[0.06]">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-bold text-foreground truncate">{config.label}</span>
              <span className="text-[9px] font-mono-tabular uppercase px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.08] text-muted-foreground">
                {snapshot.accountId}
              </span>
              {snapshot.connected ? (
                <span className="text-[9px] font-mono-tabular uppercase px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/30 text-cyan-200">
                  {snapshot.environment ?? 'DEMO'}
                </span>
              ) : (
                <span className="text-[9px] font-mono-tabular uppercase px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-400/25 text-rose-200">
                  Offline
                </span>
              )}
            </div>
            <div className="text-[9.5px] font-mono-tabular text-muted-foreground mt-0.5">
              {isTargetReached ? (
                <span className="text-emerald-300 font-semibold">TARGET REACHED · Auto-trade paused</span>
              ) : isLocked ? (
                <span className="text-rose-300 font-semibold">
                  LOCKED · {config.lockReason ?? 'DRAWDOWN_LOCK'}
                </span>
              ) : isWarn ? (
                <span className="text-amber-300 font-semibold">
                  WARNING · {metrics.dailyDdUsedPct.toFixed(1)}% daily DD used
                </span>
              ) : config.isEnabled ? (
                <span className="text-emerald-300/90">GUARD ACTIVE · Reset {fmtResetUtc(metrics.nextResetAtIso)}</span>
              ) : (
                <span>ACCOUNT DISABLED</span>
              )}
            </div>
            <div className="text-[9px] font-mono-tabular text-cyan-200/80 mt-0.5 truncate">
              {preset.programName} · {preset.stageLabel} · {preset.profitSplitPct}% Split · {preset.leverage} · {preset.maxDaysTraded}
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleToggleEnabled()}
            data-testid={`prop-guard-toggle-${snapshot.accountId}`}
            className={`px-2 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider border transition-colors cursor-pointer shrink-0 ${
              config.isEnabled
                ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                : 'bg-white/[0.04] border-white/[0.1] text-muted-foreground'
            }`}
          >
            {config.isEnabled ? 'ON' : 'OFF'}
          </button>
        </div>

        {/* Equity & PnL Summary */}
        <div className="grid grid-cols-3 gap-1.5 font-mono-tabular">
          <div className="rounded-lg bg-black/25 border border-white/[0.06] px-2 py-1.5">
            <div className="text-[8.5px] uppercase tracking-wider text-muted-foreground">Equity</div>
            <div className="text-[12px] font-bold text-foreground truncate">
              {snapshot.connected || dailyState.currentEquity > 0 ? fmtUsd(dailyState.currentEquity) : '—'}
            </div>
          </div>
          <div className="rounded-lg bg-black/25 border border-white/[0.06] px-2 py-1.5">
            <div className="text-[8.5px] uppercase tracking-wider text-muted-foreground">Realized</div>
            <div
              className={`text-[11px] font-bold truncate ${
                dailyState.realizedPnl > 0
                  ? 'text-emerald-300'
                  : dailyState.realizedPnl < 0
                    ? 'text-rose-300'
                    : 'text-foreground/80'
              }`}
            >
              {fmtUsd(dailyState.realizedPnl, true)}
            </div>
          </div>
          <div className="rounded-lg bg-black/25 border border-white/[0.06] px-2 py-1.5">
            <div className="text-[8.5px] uppercase tracking-wider text-muted-foreground">Unreal.</div>
            <div
              className={`text-[11px] font-bold truncate ${
                dailyState.unrealizedPnl > 0
                  ? 'text-emerald-300'
                  : dailyState.unrealizedPnl < 0
                    ? 'text-rose-300'
                    : 'text-foreground/80'
              }`}
            >
              {fmtUsd(dailyState.unrealizedPnl, true)}
            </div>
          </div>
        </div>

        {/* Daily Drawdown Progress Bar */}
        <div className="space-y-1 font-mono-tabular">
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-muted-foreground uppercase tracking-wider">Daily Drawdown</span>
            <span
              className={
                dailyState.isDailyLocked
                  ? 'text-rose-300 font-bold'
                  : isWarn
                    ? 'text-amber-300 font-semibold'
                    : 'text-foreground/90'
              }
            >
              {metrics.dailyDdRemainingUsdt !== null
                ? `${fmtUsd(metrics.dailyDdRemainingUsdt)} left`
                : 'No limit'}
            </span>
          </div>
          <div className="h-2 rounded-full bg-white/[0.06] overflow-hidden border border-white/[0.06]">
            <div
              className={`h-full transition-all duration-300 ${
                dailyState.isDailyLocked
                  ? 'bg-rose-500'
                  : isWarn
                    ? 'bg-amber-400'
                    : 'bg-cyan-400'
              }`}
              style={{ width: `${ddBarPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[9px] text-muted-foreground">
            <span>Used: {fmtUsd(metrics.dailyDdUsedUsdt)} ({metrics.dailyDdUsedPct.toFixed(1)}%)</span>
            <span>Limit: {fmtUsd(metrics.effectiveDailyDdLimitUsdt)}</span>
          </div>
        </div>

        {/* Overall Floor & Profit Target */}
        <div className={`grid ${wide ? 'grid-cols-2' : 'grid-cols-1'} gap-2 font-mono-tabular`}>
          <div className="rounded-lg bg-black/25 border border-white/[0.06] p-2 space-y-1">
            <div className="flex items-center justify-between text-[9.5px]">
              <span className="text-muted-foreground flex items-center gap-1">
                <ShieldAlert className="w-3 h-3 text-rose-300" aria-hidden="true" />
                Floor Dist.
              </span>
              <span
                className={`font-bold ${
                  metrics.distanceToFloorUsdt !== null && metrics.distanceToFloorUsdt <= 0
                    ? 'text-rose-300'
                    : 'text-foreground'
                }`}
              >
                {fmtUsd(metrics.distanceToFloorUsdt)}
              </span>
            </div>
            {floorPct !== null && (
              <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                <div
                  className={`h-full ${floorPct < 25 ? 'bg-rose-500' : 'bg-emerald-400/80'}`}
                  style={{ width: `${floorPct}%` }}
                />
              </div>
            )}
            <div className="text-[9px] text-muted-foreground">
              Floor: {fmtUsd(metrics.overallDdFloorUsdt)} ({preset.overallDdPct}% static)
            </div>
          </div>

          <div className="rounded-lg bg-black/25 border border-white/[0.06] p-2 space-y-1">
            <div className="flex items-center justify-between text-[9.5px]">
              <span className="text-muted-foreground flex items-center gap-1">
                <Target className="w-3 h-3 text-emerald-300" aria-hidden="true" />
                {isLiveNoTarget ? 'Stage' : 'Target Dist.'}
              </span>
              <span
                className={`font-bold ${
                  isTargetReached || isLiveNoTarget ? 'text-emerald-300' : 'text-foreground'
                }`}
              >
                {isLiveNoTarget
                  ? 'Live · 80%'
                  : isTargetReached
                    ? 'Reached'
                    : fmtUsd(metrics.distanceToTargetUsdt)}
              </span>
            </div>
            {!isLiveNoTarget && metrics.progressToTargetPct !== null && (
              <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                <div
                  className="h-full bg-emerald-400"
                  style={{ width: `${metrics.progressToTargetPct}%` }}
                />
              </div>
            )}
            <div className="text-[9px] text-muted-foreground">
              {isLiveNoTarget
                ? `No target lock · Base ${fmtUsd(config.startingBalanceUsdt)}`
                : `Target: ${fmtUsd(metrics.effectiveProfitTargetUsdt)}${metrics.progressToTargetPct !== null ? ` (${metrics.progressToTargetPct}%)` : ''}`}
            </div>
          </div>
        </div>

        {/* Active Ticker Mutex Badges */}
        <div className="flex flex-wrap items-center gap-1 text-[9.5px] font-mono-tabular">
          <span className="text-muted-foreground mr-0.5">Locks:</span>
          {snapshot.activeLocks.length === 0 ? (
            <span className="text-muted-foreground/70">None</span>
          ) : (
            snapshot.activeLocks.map((lock) => (
              <span
                key={lock.symbol}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-primary/15 border border-primary/30 text-primary"
              >
                <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                {onSelectSymbol ? (
                  <button
                    type="button"
                    onClick={() => onSelectSymbol(lock.symbol)}
                    className="hover:underline cursor-pointer"
                  >
                    {lock.symbol}
                  </button>
                ) : (
                  lock.symbol
                )}
                <button
                  type="button"
                  onClick={() => void onReleaseLock(lock.symbol)}
                  className="text-muted-foreground hover:text-rose-300 cursor-pointer"
                  title={`Release idle mutex lock on ${lock.symbol}`}
                >
                  <X className="w-2.5 h-2.5" aria-hidden="true" />
                </button>
              </span>
            ))
          )}
          <span className="ml-auto text-[9px] text-muted-foreground">
            {metrics.openPositionsCount} pos · {metrics.pendingEntryOrdersCount} entry
          </span>
        </div>

        {snapshot.lastSyncError && (
          <div className="text-[9.5px] rounded-lg bg-rose-500/10 border border-rose-400/25 px-2 py-1 text-rose-200">
            Sync error: {snapshot.lastSyncError}
          </div>
        )}

        {/* Lock / Manual Unlock Controls */}
        {(isLocked || isTargetReached) && (
          <div className="rounded-lg bg-rose-500/[0.08] border border-rose-400/25 p-2 space-y-1.5">
            {!unlockOpen ? (
              <button
                type="button"
                onClick={() => setUnlockOpen(true)}
                data-testid={`prop-guard-unlock-open-${snapshot.accountId}`}
                className="w-full py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.12] text-[10.5px] font-semibold text-foreground flex items-center justify-center gap-1 cursor-pointer transition-colors"
              >
                <Unlock className="w-3 h-3" aria-hidden="true" />
                Manual Unlock (Audit Required)
              </button>
            ) : (
              <div className="space-y-1.5">
                <input
                  type="text"
                  value={unlockReason}
                  onChange={(e) => setUnlockReason(e.target.value)}
                  placeholder="Audit reason (min 5 chars)..."
                  className="w-full h-7 rounded-md bg-black/40 border border-white/[0.15] px-2 text-[10.5px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleUnlockSubmit()}
                    data-testid={`prop-guard-unlock-confirm-${snapshot.accountId}`}
                    className="flex-1 py-1 rounded-md bg-amber-500/25 hover:bg-amber-500/35 border border-amber-400/40 text-amber-200 text-[10.5px] font-bold cursor-pointer"
                  >
                    Confirm Unlock
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUnlockOpen(false);
                      setUnlockReason('');
                    }}
                    className="px-2 py-1 rounded-md bg-white/[0.04] border border-white/[0.1] text-[10.5px] text-muted-foreground cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Per-Account Editable Inputs */}
        <button
          type="button"
          onClick={() => setShowConfig((v) => !v)}
          data-testid={`prop-guard-edit-toggle-${snapshot.accountId}`}
          className="w-full py-1 rounded-lg bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] text-[10.5px] font-semibold text-foreground/85 cursor-pointer transition-colors"
        >
          {showConfig ? 'Hide Account Rules' : 'Edit Account Rules'}
        </button>

        {showConfig && (
          <div className="space-y-2 pt-1 border-t border-white/[0.06]">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleApplyCftPreset()}
              data-testid={`prop-guard-preset-${snapshot.accountId}`}
              className="w-full py-1 px-2 rounded-md bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-cyan-200 text-[10px] font-semibold cursor-pointer transition-colors"
            >
              Apply {preset.label}: {preset.dailyDdLimitPct}% Daily / {preset.overallDdPct}% Static ({fmtUsd(preset.overallDdFloorUsdt)}) · 00:05 UTC
            </button>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-0.5 col-span-2">
                <span className="text-[9.5px] text-muted-foreground">Account Label</span>
                <input
                  type="text"
                  value={draft.label}
                  onChange={(e) => setDraft((p) => ({ ...p, label: e.target.value }))}
                  className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-muted-foreground">Base Balance (USDT)</span>
                <input
                  type="number"
                  min={1}
                  step="any"
                  value={draft.startingBalanceUsdt}
                  onChange={(e) => setDraft((p) => ({ ...p, startingBalanceUsdt: e.target.value }))}
                  className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-muted-foreground">Daily Reset (UTC)</span>
                <input
                  type="text"
                  placeholder="00:05"
                  value={draft.dailyResetCutoffUtc}
                  onChange={(e) => setDraft((p) => ({ ...p, dailyResetCutoffUtc: e.target.value }))}
                  className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-muted-foreground">Daily DD Limit (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  placeholder="e.g. 5"
                  value={draft.dailyDdLimitPct}
                  onChange={(e) => setDraft((p) => ({ ...p, dailyDdLimitPct: e.target.value }))}
                  className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-muted-foreground">Daily DD Limit (USDT)</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  placeholder="Optional exact"
                  value={draft.dailyDdLimitUsdt}
                  onChange={(e) => setDraft((p) => ({ ...p, dailyDdLimitUsdt: e.target.value }))}
                  className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-muted-foreground">Overall Floor (USDT)</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  placeholder="e.g. 9000"
                  value={draft.overallDdFloorUsdt}
                  onChange={(e) => setDraft((p) => ({ ...p, overallDdFloorUsdt: e.target.value }))}
                  className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-muted-foreground">Risk % Override</span>
                <input
                  type="number"
                  min={0.05}
                  max={25}
                  step={0.05}
                  placeholder="Global Risk %"
                  value={draft.riskPctOverride}
                  onChange={(e) => setDraft((p) => ({ ...p, riskPctOverride: e.target.value }))}
                  className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-muted-foreground">Profit Target (USDT)</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  placeholder="Exact balance"
                  value={draft.profitTargetUsdt}
                  onChange={(e) => setDraft((p) => ({ ...p, profitTargetUsdt: e.target.value }))}
                  className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-muted-foreground">Profit Target (%)</span>
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  placeholder="e.g. 10"
                  value={draft.profitTargetPct}
                  onChange={(e) => setDraft((p) => ({ ...p, profitTargetPct: e.target.value }))}
                  className="w-full h-7 rounded-md bg-black/30 border border-white/[0.12] px-2 text-[11px] font-mono-tabular text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
            </div>

            <label className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground cursor-pointer select-none pt-0.5">
              <span>Flatten open positions on DD breach</span>
              <input
                type="checkbox"
                checked={draft.flattenOnBreach}
                onChange={(e) => setDraft((p) => ({ ...p, flattenOnBreach: e.target.checked }))}
                className="accent-rose-500 w-3.5 h-3.5 cursor-pointer"
              />
            </label>

            {formError && (
              <div className="text-[10px] text-rose-300 bg-rose-500/10 border border-rose-400/25 rounded px-2 py-1">
                {formError}
              </div>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSave()}
              data-testid={`prop-guard-save-${snapshot.accountId}`}
              className={`w-full py-1.5 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                savedFlag
                  ? 'bg-emerald-500/25 border border-emerald-400/40 text-emerald-200'
                  : 'bg-primary hover:bg-primary/90 text-primary-foreground'
              }`}
            >
              {savedFlag ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Saved
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" aria-hidden="true" />
                  Save {snapshot.accountId} Rules
                </>
              )}
            </button>
          </div>
        )}

        <div className="mt-auto pt-1 text-[9px] font-mono-tabular text-muted-foreground flex items-center justify-between">
          <span>
            S-O-D Eq: {dailyState.startOfDayEquity > 0 ? fmtUsd(dailyState.startOfDayEquity) : '—'}
          </span>
          <span>Sync: {fmtTimeShort(snapshot.lastSyncedAt)}</span>
        </div>
      </div>
    </div>
  );
}

export const PropFirmGuardPanel = memo(function PropFirmGuardPanel({
  wide = false,
  onSelectSymbol,
  onClose,
}: PropFirmGuardPanelProps) {
  const [status, setStatus] = useState<PropGuardStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const next = await getPropGuardStatus();
      setStatus(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Prop Guard status');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      await loadStatus();
      if (!active) return;
      // Immediately fetch live Bybit API equity, positions, orders & realized PnL
      setSyncing(true);
      try {
        const synced = await syncPropGuardAccounts();
        if (active) setStatus(synced);
      } catch {
        // Keep cached snapshot if offline or keys missing
      } finally {
        if (active) setSyncing(false);
      }
    })();
    const id = setInterval(() => {
      void loadStatus();
    }, 15_000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [loadStatus]);

  const handleSync = async () => {
    setSyncing(true);
    setError(null);
    try {
      const next = await syncPropGuardAccounts();
      setStatus(next);
      void triggerHaptic('light');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveAccount = async (
    accountId: BybitAccountSlot,
    patch: UpdateExchangeAccountGuardInput
  ) => {
    setBusy(true);
    try {
      const next = await updatePropGuardAccountConfig(accountId, patch);
      setStatus(next);
    } finally {
      setBusy(false);
    }
  };

  const handleRoutingChange = async (
    routingMode: PropGuardRoutingMode,
    primaryAccountId: BybitAccountSlot
  ) => {
    setBusy(true);
    setError(null);
    try {
      const next = await updatePropGuardRouting(routingMode, primaryAccountId);
      setStatus(next);
      void triggerHaptic('light');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update routing mode');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (accountId: BybitAccountSlot, reason: string) => {
    setBusy(true);
    try {
      const next = await manualUnlockPropGuardAccount(accountId, reason);
      setStatus(next);
    } finally {
      setBusy(false);
    }
  };

  const handleReleaseLock = async (symbol: string) => {
    setBusy(true);
    setError(null);
    try {
      const next = await releasePropGuardSymbolLock(symbol);
      setStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not release lock');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="prop-firm-guard-panel" className="space-y-3 p-3">
      {/* Header Banner */}
      <div className="rounded-xl bg-gradient-to-br from-cyan-400/25 via-white/[0.06] to-emerald-400/15 p-[1px]">
        <div className="rounded-[11px] bg-card/80 backdrop-blur-xl px-3 py-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-cyan-300 shrink-0" aria-hidden="true" />
              <h3 className="text-xs font-bold text-foreground truncate">
                Prop-Firm Guard (CFT · Bybit API)
              </h3>
            </div>
            <p className="text-[9.5px] text-muted-foreground mt-0.5">
              Applies strictly to <span className="font-mono-tabular text-foreground/85">bybit_1</span> &amp;{' '}
              <span className="font-mono-tabular text-foreground/85">bybit_2</span>.{' '}
              <span className="text-emerald-300 font-semibold">PAPER excluded</span>.
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleSync()}
              data-testid="prop-guard-sync-btn"
              className="px-2 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-cyan-200 text-[10.5px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
            >
              <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
              Sync
            </button>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="p-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-muted-foreground hover:text-foreground cursor-pointer"
                aria-label="Close prop guard modal"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-lg bg-rose-500/10 border border-rose-400/30 px-2.5 py-1.5 text-[10.5px] text-rose-200 flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {loading && !status ? (
        <div className="text-[11px] text-muted-foreground py-6 text-center">
          Loading multi-account prop-firm guard state...
        </div>
      ) : status ? (
        <>
          {/* Shared Execution Routing Selector */}
          <div className="rounded-xl bg-gradient-to-br from-white/[0.14] via-white/[0.04] to-white/[0.01] p-[1px]">
            <div className="rounded-[11px] bg-card/75 backdrop-blur-xl p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Execution Routing &amp; Anti-Collision
                </span>
                <span className="text-[9px] font-mono-tabular text-cyan-200 flex items-center gap-1">
                  <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                  Same-Ticker Mutex ON
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {ROUTING_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={busy}
                    data-testid={`prop-guard-routing-${opt.id}`}
                    onClick={() => void handleRoutingChange(opt.id, status.primaryAccountId)}
                    className={`py-1.5 px-1 rounded-lg text-[10px] font-semibold border transition-colors cursor-pointer ${
                      status.routingMode === opt.id
                        ? 'bg-primary/25 border-primary/50 text-foreground'
                        : 'bg-white/[0.025] border-white/[0.08] text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {status.routingMode === 'PRIMARY_ONLY' && (
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-muted-foreground">Primary:</span>
                  {(['bybit_1', 'bybit_2'] as const).map((slot) => (
                    <button
                      key={slot}
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRoutingChange('PRIMARY_ONLY', slot)}
                      className={`px-2 py-0.5 rounded text-[10px] font-mono-tabular border cursor-pointer ${
                        status.primaryAccountId === slot
                          ? 'bg-cyan-500/20 border-cyan-400/40 text-cyan-200 font-bold'
                          : 'bg-white/[0.03] border-white/[0.08] text-muted-foreground'
                      }`}
                    >
                      {slot}
                    </button>
                  ))}
                </div>
              )}
              <p className="text-[9.5px] text-muted-foreground leading-snug">
                {ROUTING_OPTIONS.find((o) => o.id === status.routingMode)?.desc}
              </p>
            </div>
          </div>

          {/* Dual Side-by-Side Account Cards */}
          <div className={`grid gap-2.5 ${wide ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
            <AccountGuardCard
              snapshot={status.accounts.bybit_1}
              wide={wide}
              busy={busy}
              onSave={handleSaveAccount}
              onUnlock={handleUnlock}
              onReleaseLock={handleReleaseLock}
              onSelectSymbol={onSelectSymbol}
            />
            <AccountGuardCard
              snapshot={status.accounts.bybit_2}
              wide={wide}
              busy={busy}
              onSave={handleSaveAccount}
              onUnlock={handleUnlock}
              onReleaseLock={handleReleaseLock}
              onSelectSymbol={onSelectSymbol}
            />
          </div>

          {/* Audit Log */}
          <div className="rounded-xl bg-gradient-to-br from-white/[0.12] via-white/[0.04] to-white/[0.01] p-[1px]">
            <div className="rounded-[11px] bg-card/75 backdrop-blur-xl p-2.5 space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Prop Guard Audit Log ({status.auditLogs.length})
              </div>
              {status.auditLogs.length === 0 ? (
                <div className="text-[10px] text-muted-foreground py-2 text-center">
                  No prop-guard events recorded yet.
                </div>
              ) : (
                <div className="max-h-52 overflow-y-auto space-y-1 pr-0.5 font-mono-tabular">
                  {status.auditLogs.slice(0, 30).map((log) => {
                    const color =
                      log.action.includes('CONFLICT') || log.action.includes('WARN')
                        ? 'text-amber-300 border-amber-400/25 bg-amber-500/[0.06]'
                        : log.action.includes('LOCKED') || log.action.includes('FAILED')
                          ? 'text-rose-300 border-rose-400/25 bg-rose-500/[0.06]'
                          : log.action.includes('TARGET') || log.action.includes('SUBMITTED')
                            ? 'text-emerald-300 border-emerald-400/25 bg-emerald-500/[0.06]'
                            : 'text-foreground/80 border-white/[0.08] bg-white/[0.02]';
                    return (
                      <div key={log.id} className={`rounded-md border px-2 py-1 text-[9.5px] ${color}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold truncate">{log.action}</span>
                          <span className="text-[8.5px] text-muted-foreground shrink-0">
                            {log.accountId} · {fmtTimeShort(log.createdAt)}
                          </span>
                        </div>
                        <div className="text-[9.5px] font-sans text-foreground/80 leading-snug mt-0.5">
                          {log.reason}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
});
