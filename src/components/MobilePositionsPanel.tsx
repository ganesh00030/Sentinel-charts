import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Briefcase,
  ChevronDown,
  KeyRound,
  Layers,
  Lock,
  Pencil,
  RefreshCw,
  RotateCcw,
  Share2,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  BYBIT_ACCOUNT_SLOTS,
  DEFAULT_BYBIT_ACCOUNT_NAMES,
  type BybitAccountSlot,
  type BybitPerpInstrument,
  type BybitPosition,
  type BybitTradeDashboard,
  type BybitTradeStatus,
  type PaperAccountState,
  type PaperTrailingStopConfig,
  type ReplayClosedTrade,
  type ReplayPosition,
  type TradeBrokerMode,
  type UserProfile,
} from '../../shared/types';
import {
  estimateBybitTradeOpenedAt,
  type PnlSnapshotPayload,
} from '../chart/pnlSnapshotComposer';
import { computeUnrealizedPnl } from '../chart/replay';
import {
  computeBybitClosedPnlStats,
  computeClosedRecordRoiPct,
  computeLiveBybitPositionPnl,
  computeLiveBybitWalletSummary,
  getBybitBaseBalanceUsd,
} from '../lib/bybitPnl';
import { formatPrice, resolveInstrumentPricePrecision } from '../lib/format';
import {
  computePaperPositionPnl,
  formatPaperTradeTimestamp,
  getPaperExitTimingLabel,
} from '../lib/paperTrading';
import {
  computePositionCommissionAndBreakeven,
  formatCommissionRatePct,
  formatCommissionUsd,
  roundBreakevenPriceToTick,
} from '../lib/positionFees';
import { BrokerAccountDropdownMenu } from './BrokerAccountDropdownMenu';
import { PaperPnlStatsPanel } from './PaperPnlStatsPanel';
import { BybitPnlChart } from './BybitPnlChart';
import { CommissionRateEditor, useCommissionRatePct } from './CommissionRateEditor';
import { LivePnlPulseBadge } from './LivePnlPulseBadge';
import {
  PositionActionConfirmSubBar,
  type PendingPositionActionConfirm,
  type PositionConfirmActionKind,
} from './PositionActionConfirm';
import { BybitLogoIcon } from './SentinelLogoIcon';

interface MobilePositionsPanelProps {
  activeSymbol: string;
  paperAccount: PaperAccountState;
  currentPricesBySymbol: Record<string, number>;
  instrumentsBySymbol?: Map<string, BybitPerpInstrument>;
  timezone?: string;
  replayActive: boolean;
  replayPositions: ReplayPosition[];
  replayClosedTrades: ReplayClosedTrade[];
  onSelectSymbol: (symbol: string) => void;
  onOpenTradeTab: () => void;
  onClosePaperPosition: (posId: string) => void;
  onScaleOutPaperPosition?: (posId: string, pct: 25 | 50 | 75) => void;
  onCloseAllPaperPositions: (symbol: string) => void;
  onReversePaperPosition: (posId: string) => void;
  onUpdatePaperPositionLevels: (
    posId: string,
    patch: {
      takeProfit?: number | null;
      stopLoss?: number | null;
      trailingStop?: PaperTrailingStopConfig | null;
    }
  ) => void;
  onCancelPaperOrder: (orderId: string) => void;
  onCancelAllPaperOrders: () => void;
  onUpdatePaperOrderLevels: (
    orderId: string,
    patch: { qty?: number; price?: number; takeProfit?: number | null; stopLoss?: number | null }
  ) => void;
  onResetPaperAccount: () => void;
  onCloseReplayPosition: (posId: string) => void;
  brokerMode?: TradeBrokerMode;
  onBrokerModeChange?: (mode: TradeBrokerMode) => void;
  activeBybitSlot?: BybitAccountSlot;
  bybitAccountNames?: Record<BybitAccountSlot, string>;
  bybitStatuses?: Partial<Record<BybitAccountSlot, BybitTradeStatus | null>>;
  bybitDashboards?: Partial<Record<BybitAccountSlot, BybitTradeDashboard | null>>;
  onSelectBybitSlot?: (slot: BybitAccountSlot) => void;
  onRenameBybitAccount?: (slot: BybitAccountSlot, nextName: string) => void;
  user?: UserProfile | null;
  bybitStatus?: BybitTradeStatus | null;
  bybitDashboard?: BybitTradeDashboard | null;
  bybitLoading?: boolean;
  bybitError?: string | null;
  onRefreshBybit?: () => void;
  onCloseBybitPosition?: (pos: BybitPosition) => Promise<void> | void;
  onCancelBybitOrder?: (symbol: string, orderId: string) => Promise<void> | void;
  onAmendBybitOrder?: (
    symbol: string,
    orderId: string,
    patch: { qty?: number; price?: number; takeProfit?: number | null; stopLoss?: number | null }
  ) => Promise<void> | void;
  onUpdateBybitPositionLevels?: (
    symbol: string,
    patch: {
      takeProfit?: number | null;
      stopLoss?: number | null;
      trailingStop?: number | null;
      activePrice?: number | null;
      positionIdx?: number;
    }
  ) => Promise<void> | void;
  onOpenAuth?: () => void;
  onSharePnl?: (payload: PnlSnapshotPayload) => void;
}

export const MobilePositionsPanel = memo(function MobilePositionsPanel({
  activeSymbol,
  paperAccount,
  currentPricesBySymbol,
  instrumentsBySymbol,
  timezone = 'UTC',
  replayActive,
  replayPositions,
  replayClosedTrades,
  onSelectSymbol,
  onOpenTradeTab,
  onClosePaperPosition,
  onScaleOutPaperPosition,
  onCloseAllPaperPositions,
  onReversePaperPosition,
  onUpdatePaperPositionLevels,
  onCancelPaperOrder,
  onCancelAllPaperOrders,
  onUpdatePaperOrderLevels,
  onResetPaperAccount,
  onCloseReplayPosition,
  brokerMode = 'paper',
  onBrokerModeChange,
  activeBybitSlot = 'bybit_1',
  bybitAccountNames,
  bybitStatuses,
  bybitDashboards,
  onSelectBybitSlot,
  onRenameBybitAccount,
  user = null,
  bybitStatus = null,
  bybitDashboard = null,
  bybitLoading = false,
  bybitError = null,
  onRefreshBybit,
  onCloseBybitPosition,
  onCancelBybitOrder,
  onAmendBybitOrder,
  onUpdateBybitPositionLevels,
  onOpenAuth,
  onSharePnl,
}: MobilePositionsPanelProps) {
  const [subTab, setSubTab] = useState<
    'positions' | 'orders' | 'overall_pnl' | 'closed_pnl' | 'history' | 'replay'
  >('positions');
  const [confirmReset, setConfirmReset] = useState(false);
  const [editingTarget, setEditingTarget] = useState<{
    kind: 'position' | 'order' | 'bybit_position' | 'bybit_order';
    id: string;
  } | null>(null);
  const [qtyInput, setQtyInput] = useState('');
  const [tpInput, setTpInput] = useState('');
  const [slInput, setSlInput] = useState('');
  const [trailDistInput, setTrailDistInput] = useState('');
  const [trailActInput, setTrailActInput] = useState('');
  const [trailStepInput, setTrailStepInput] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [savingBybitKey, setSavingBybitKey] = useState<string | null>(null);
  const [pendingActionConfirm, setPendingActionConfirm] =
    useState<PendingPositionActionConfirm | null>(null);
  const [brokerMenuOpen, setBrokerMenuOpen] = useState(false);
  const brokerMenuRef = useRef<HTMLDivElement | null>(null);
  const [commissionRatePct, setCommissionRatePct] = useCommissionRatePct();

  const toggleActionConfirm = (key: string, action: PositionConfirmActionKind) => {
    setPendingActionConfirm((prev) =>
      prev && prev.key === key && prev.action === action ? null : { key, action }
    );
  };

  useEffect(() => {
    setPendingActionConfirm(null);
  }, [subTab, brokerMode, activeBybitSlot]);

  useEffect(() => {
    if (!brokerMenuOpen) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (target && !brokerMenuRef.current?.contains(target)) {
        setBrokerMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBrokerMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [brokerMenuOpen]);

  const handleSelectBrokerMode = (nextMode: TradeBrokerMode, slot?: BybitAccountSlot) => {
    if (nextMode === 'bybit' && slot) {
      onSelectBybitSlot?.(slot);
    }
    onBrokerModeChange?.(nextMode);
    setBrokerMenuOpen(false);
    setEditingTarget(null);
    setEditError(null);
    setConfirmReset(false);
    if (
      (subTab === 'replay' && nextMode === 'bybit' && replayPositions.length === 0) ||
      (subTab === 'closed_pnl' && nextMode === 'paper')
    ) {
      setSubTab('positions');
    }
  };

  const paperEquity = useMemo(() => {
    const unrealizedPnl = paperAccount.positions.reduce((sum, pos) => {
      const mark = currentPricesBySymbol[pos.symbol] ?? pos.entryPrice;
      return sum + computePaperPositionPnl(pos, mark);
    }, 0);
    return {
      equity: paperAccount.balanceUsd + unrealizedPnl,
      unrealizedPnl,
    };
  }, [paperAccount.balanceUsd, paperAccount.positions, currentPricesBySymbol]);

  const bybitPositions = useMemo(
    () => bybitDashboard?.positions ?? [],
    [bybitDashboard?.positions]
  );
  const bybitOpenOrders = bybitDashboard?.openOrders ?? [];
  const bybitExecutions = bybitDashboard?.executions ?? [];
  const bybitClosedPnl = useMemo(
    () => bybitDashboard?.closedPnl ?? [],
    [bybitDashboard?.closedPnl]
  );
  const liveBybitWalletSummary = useMemo(
    () => computeLiveBybitWalletSummary(bybitDashboard, currentPricesBySymbol),
    [bybitDashboard, currentPricesBySymbol]
  );
  const bybitWalletBalance = liveBybitWalletSummary.walletBalance;
  const bybitEquity = liveBybitWalletSummary.liveEquity;
  const bybitUnrealizedPnl = liveBybitWalletSummary.liveOpenPnl;
  const bybitClosedStats = useMemo(
    () => computeBybitClosedPnlStats(bybitClosedPnl),
    [bybitClosedPnl]
  );
  const activeBybitName =
    bybitAccountNames?.[activeBybitSlot] ??
    bybitStatus?.accountName ??
    DEFAULT_BYBIT_ACCOUNT_NAMES[activeBybitSlot];
  const bybitEnvBadge =
    bybitStatus?.environment === 'demo'
      ? 'DEMO'
      : bybitStatus?.environment === 'testnet' || bybitStatus?.testnet
        ? 'TESTNET'
        : 'MAINNET';

  const multiAccountOverallSummary = useMemo(() => {
    const accounts = BYBIT_ACCOUNT_SLOTS.map((slot) => {
      const slotStatus =
        bybitStatuses?.[slot] ?? (slot === activeBybitSlot ? bybitStatus : null);
      const slotDash =
        bybitDashboards?.[slot] ?? (slot === activeBybitSlot ? bybitDashboard : null);
      const wallet = computeLiveBybitWalletSummary(slotDash, currentPricesBySymbol);
      const closed = computeBybitClosedPnlStats(slotDash?.closedPnl ?? []);
      return {
        slot,
        name:
          bybitAccountNames?.[slot] ??
          slotStatus?.accountName ??
          DEFAULT_BYBIT_ACCOUNT_NAMES[slot],
        connected: Boolean(slotStatus?.connected),
        openPositionsCount: slotDash?.positions.length ?? 0,
        equity: wallet.liveEquity,
        openPnl: wallet.liveOpenPnl,
        closedPnl: closed.netPnlUsd,
        overallPnl: wallet.liveOpenPnl + closed.netPnlUsd,
      };
    });
    const connectedAccounts = accounts.filter((a) => a.connected);
    const combinedOpenPnl = connectedAccounts.reduce((s, a) => s + a.openPnl, 0);
    const combinedClosedPnl = connectedAccounts.reduce((s, a) => s + a.closedPnl, 0);
    const combinedEquity = connectedAccounts.reduce((s, a) => s + a.equity, 0);
    return {
      accounts,
      connectedCount: connectedAccounts.length,
      combinedOpenPnl,
      combinedClosedPnl,
      combinedOverallPnl: combinedOpenPnl + combinedClosedPnl,
      combinedEquity,
    };
  }, [
    bybitStatuses,
    bybitDashboards,
    activeBybitSlot,
    bybitStatus,
    bybitDashboard,
    bybitAccountNames,
    currentPricesBySymbol,
  ]);

  const showReplaySubTab =
    replayPositions.length > 0 ||
    (brokerMode === 'paper' && (replayActive || replayClosedTrades.length > 0));
  const activeSymbolPositionsCount = useMemo(
    () => paperAccount.positions.filter((p) => p.symbol === activeSymbol).length,
    [paperAccount.positions, activeSymbol]
  );

  const subTabs =
    brokerMode === 'bybit'
      ? ([
          { id: 'positions', label: `Positions (${bybitPositions.length})` },
          { id: 'orders', label: `Orders (${bybitOpenOrders.length})` },
          { id: 'overall_pnl', label: 'Overall P&L' },
          { id: 'closed_pnl', label: `Closed PnL (${bybitClosedPnl.length})` },
          { id: 'history', label: `History (${bybitExecutions.length})` },
          ...(showReplaySubTab
            ? [{ id: 'replay' as const, label: `Replay (${replayPositions.length})` }]
            : []),
        ] as const)
      : ([
          { id: 'positions', label: `Positions (${paperAccount.positions.length})` },
          { id: 'orders', label: `Orders (${paperAccount.orders.length})` },
          { id: 'history', label: `History (${paperAccount.history.length})` },
          { id: 'overall_pnl', label: 'P&L' },
          ...(showReplaySubTab
            ? [{ id: 'replay' as const, label: `Replay (${replayPositions.length})` }]
            : []),
        ] as const);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-background text-foreground">
      {/* Header & Account Equity Summary */}
      <div className="px-3.5 py-2.5 border-b border-border bg-card shrink-0 space-y-2">
        <div className="flex items-center justify-between gap-2">
          {/* Broker Switcher Dropdown on Trade Positions */}
          <div className="relative min-w-0" ref={brokerMenuRef}>
            <button
              type="button"
              data-testid="mobile-broker-dropdown-trigger"
              aria-haspopup="menu"
              aria-expanded={brokerMenuOpen}
              onClick={() => {
                if (onBrokerModeChange) setBrokerMenuOpen((v) => !v);
              }}
              className={`inline-flex items-center gap-1.5 px-2 py-1 -ml-1 rounded-md border transition-colors cursor-pointer ${
                brokerMode === 'bybit'
                  ? 'border-primary/40 bg-primary/10 text-primary'
                  : 'border-transparent hover:border-border hover:bg-muted text-foreground'
              }`}
            >
              {brokerMode === 'bybit' ? (
                <BybitLogoIcon className="w-4 h-4 shrink-0" />
              ) : (
                <Layers className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
              )}
              <span className="font-sentinel text-xs font-bold tracking-wider uppercase truncate max-w-[140px]">
                {brokerMode === 'bybit' ? activeBybitName : 'Paper Trading'}
              </span>
              {brokerMode === 'bybit' && bybitStatus?.connected && (
                <span className="px-1 py-0.5 rounded bg-primary/15 text-[9px] font-mono-tabular font-bold uppercase text-primary">
                  {bybitEnvBadge}
                </span>
              )}
              {onBrokerModeChange && (
                <ChevronDown
                  className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                    brokerMenuOpen ? 'rotate-180' : ''
                  } ${brokerMode === 'bybit' ? 'text-primary' : 'text-muted-foreground'}`}
                  aria-hidden="true"
                />
              )}
            </button>

            {brokerMenuOpen && onBrokerModeChange && (
              <div
                role="menu"
                data-testid="mobile-broker-dropdown-menu"
                className="absolute left-0 top-full mt-1.5 z-50 w-64 rounded-lg bg-popover border border-border shadow-2xl overflow-hidden"
              >
                <BrokerAccountDropdownMenu
                  brokerMode={brokerMode}
                  activeBybitSlot={activeBybitSlot}
                  bybitAccountNames={bybitAccountNames}
                  bybitStatuses={bybitStatuses}
                  bybitDashboards={bybitDashboards}
                  testIdPrefix="mobile-broker"
                  onSelectPaper={() => handleSelectBrokerMode('paper')}
                  onSelectBybitSlot={(slot) => handleSelectBrokerMode('bybit', slot)}
                  onRenameBybitAccount={onRenameBybitAccount}
                />
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenTradeTab}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 text-[11px] font-bold cursor-pointer transition-colors"
            >
              <Briefcase className="w-3 h-3" aria-hidden="true" />
              <span>New Trade</span>
            </button>
            {brokerMode === 'paper' ? (
              <button
                type="button"
                onClick={() => {
                  if (!confirmReset) {
                    setConfirmReset(true);
                    window.setTimeout(() => setConfirmReset(false), 3000);
                    return;
                  }
                  onResetPaperAccount();
                  setConfirmReset(false);
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[10.5px] font-medium cursor-pointer ${
                  confirmReset
                    ? 'border-destructive bg-destructive/15 text-destructive'
                    : 'border-border bg-muted/50 text-muted-foreground hover:text-foreground'
                }`}
                title="Reset paper account to $10,000"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span>{confirmReset ? 'Confirm?' : '$10k'}</span>
              </button>
            ) : (
              user &&
              bybitStatus?.connected &&
              onRefreshBybit && (
                <button
                  type="button"
                  onClick={onRefreshBybit}
                  disabled={bybitLoading}
                  aria-label="Refresh Bybit account"
                  title="Refresh Bybit positions & balance"
                  className="inline-flex items-center justify-center p-1.5 rounded border border-border bg-muted/50 text-muted-foreground hover:text-primary disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${bybitLoading ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              )
            )}
          </div>
        </div>

        {/* Account Balance / Equity / Unrealized Strip (strictly read-only in Bybit mode) */}
        {brokerMode === 'paper' ? (
          <div className="grid grid-cols-3 gap-1.5 bg-muted/40 border border-border rounded-lg px-2.5 py-1.5 font-mono-tabular text-[11px]">
            <div>
              <div className="text-[9.5px] uppercase text-muted-foreground">Balance</div>
              <div className="font-semibold text-foreground">
                ${paperAccount.balanceUsd.toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-[9.5px] uppercase text-muted-foreground">Equity</div>
              <div className="font-bold text-foreground">${paperEquity.equity.toFixed(2)}</div>
            </div>
            <div className="text-right">
              <div className="text-[9.5px] uppercase text-muted-foreground">Unrealized</div>
              <div
                className={`font-bold ${
                  paperEquity.unrealizedPnl >= 0 ? 'text-emerald-500' : 'text-destructive'
                }`}
              >
                {paperEquity.unrealizedPnl >= 0 ? '+' : ''}${paperEquity.unrealizedPnl.toFixed(2)}
              </div>
            </div>
          </div>
        ) : (
          <div
            data-testid="mobile-bybit-balance-strip"
            className="grid grid-cols-3 gap-1.5 bg-muted/40 border border-primary/25 rounded-lg px-2.5 py-1.5 font-mono-tabular text-[11px]"
          >
            <div>
              <div className="text-[9.5px] uppercase text-muted-foreground">Wallet</div>
              <div className="font-semibold text-foreground">
                {bybitStatus?.connected && bybitDashboard ? `$${bybitWalletBalance.toFixed(2)}` : '—'}
              </div>
            </div>
            <div>
              <div className="text-[9.5px] uppercase text-muted-foreground">Equity</div>
              <div className="font-bold text-foreground">
                {bybitStatus?.connected && bybitDashboard ? `$${bybitEquity.toFixed(2)}` : '—'}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[9.5px] uppercase text-muted-foreground">Unrealized</div>
              <div
                className={`font-bold ${
                  !bybitStatus?.connected || !bybitDashboard
                    ? 'text-muted-foreground'
                    : bybitUnrealizedPnl >= 0
                      ? 'text-emerald-500'
                      : 'text-destructive'
                }`}
              >
                {bybitStatus?.connected && bybitDashboard
                  ? `${bybitUnrealizedPnl >= 0 ? '+' : ''}$${bybitUnrealizedPnl.toFixed(2)}`
                  : '—'}
              </div>
            </div>
          </div>
        )}

        {/* Sub-Tabs + Editable Commission Rate */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0">
            {subTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  subTab === t.id
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground bg-muted/50 border border-border hover:text-foreground'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {subTab === 'positions' && (
            <CommissionRateEditor
              ratePct={commissionRatePct}
              onChange={setCommissionRatePct}
              compact
              testIdPrefix="mobile-commission-rate"
            />
          )}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {brokerMode === 'bybit' ? (
          <>
            {bybitError && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {bybitError}
              </div>
            )}

            {!user ? (
              <div className="rounded-xl border border-border bg-card p-5 text-center space-y-2.5">
                <Lock className="w-6 h-6 text-primary mx-auto" aria-hidden="true" />
                <div className="text-xs text-muted-foreground">
                  Sign in to view and manage your live Bybit V5 positions, orders, and executions.
                </div>
                {onOpenAuth && (
                  <button
                    type="button"
                    onClick={onOpenAuth}
                    className="px-3.5 py-1.5 rounded-md bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold cursor-pointer transition-colors"
                  >
                    Sign In
                  </button>
                )}
              </div>
            ) : !bybitStatus?.connected ? (
              <div className="rounded-xl border border-border bg-card p-5 text-center space-y-2.5">
                <KeyRound className="w-6 h-6 text-primary mx-auto" aria-hidden="true" />
                <div className="text-xs text-muted-foreground">
                  Connect your Bybit V5 API keys in the Trade tab to view live balances, open positions, and orders.
                </div>
                <button
                  type="button"
                  onClick={onOpenTradeTab}
                  className="px-3.5 py-1.5 rounded-md bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold cursor-pointer transition-colors"
                >
                  Connect Bybit API
                </button>
              </div>
            ) : (
              <>
                {subTab === 'positions' &&
                  (bybitPositions.length === 0 ? (
                    <div className="rounded-xl border border-border bg-card p-5 text-center space-y-2.5">
                      <Wallet className="w-6 h-6 text-muted-foreground mx-auto" aria-hidden="true" />
                      <div className="text-xs text-muted-foreground">
                        No open Bybit positions. Open the Trade tab to submit a live order.
                      </div>
                      <button
                        type="button"
                        onClick={onOpenTradeTab}
                        className="px-3.5 py-1.5 rounded-md bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold cursor-pointer transition-colors"
                      >
                        Open Trade Ticket
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {bybitPositions.map((pos) => {
                        const posKey = `${pos.symbol}-${pos.side}`;
                        const livePos = computeLiveBybitPositionPnl(
                          pos,
                          currentPricesBySymbol[pos.symbol]
                        );
                        const mark = livePos.markPrice;
                        const inst = instrumentsBySymbol?.get(pos.symbol);
                        const fallbackPrecision = pos.avgPrice < 1 ? 5 : pos.avgPrice < 100 ? 3 : 2;
                        const { priceScale: precision, tickSize } = inst
                          ? resolveInstrumentPricePrecision({
                              activeInstrument: inst,
                              symbol: pos.symbol,
                            })
                          : {
                              priceScale: fallbackPrecision,
                              tickSize: Math.pow(10, -fallbackPrecision),
                            };
                        const posSide: 'Buy' | 'Sell' = pos.side === 'Buy' ? 'Buy' : 'Sell';
                        const feeMetrics = computePositionCommissionAndBreakeven({
                          side: posSide,
                          entryPrice: pos.avgPrice,
                          qty: pos.size,
                          markPrice: mark,
                          commissionRatePct,
                        });
                        const bePriceRounded = roundBreakevenPriceToTick(
                          feeMetrics.breakevenPrice,
                          posSide,
                          tickSize,
                          precision
                        );
                        const canSetBeSl =
                          posSide === 'Buy' ? mark > bePriceRounded : mark < bePriceRounded;
                        const isEditing =
                          editingTarget?.kind === 'bybit_position' && editingTarget.id === posKey;
                        const isBusy = savingBybitKey === posKey;
                        return (
                          <div
                            key={posKey}
                            className="rounded-xl border border-border bg-card p-3 font-mono-tabular space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <button
                                  type="button"
                                  onClick={() => onSelectSymbol(pos.symbol)}
                                  className="text-sm font-bold text-foreground hover:text-primary transition-colors cursor-pointer"
                                >
                                  {pos.symbol}
                                </button>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    pos.side === 'Buy'
                                      ? 'bg-emerald-500/15 text-emerald-400'
                                      : 'bg-rose-500/15 text-rose-400'
                                  }`}
                                >
                                  {pos.side === 'Buy' ? 'LONG' : 'SHORT'} {pos.leverage}x
                                </span>
                              </div>
                              <LivePnlPulseBadge pnlUsd={livePos.pnlUsd} roiPct={livePos.roiPct} size="sm" />
                            </div>

                            <div className="grid grid-cols-3 gap-2 text-[11px]">
                              <div>
                                <span className="block text-[9.5px] text-muted-foreground">Size</span>
                                <span className="text-foreground">
                                  {pos.size.toFixed(pos.size >= 100 ? 1 : 4)}
                                </span>
                              </div>
                              <div>
                                <span className="block text-[9.5px] text-muted-foreground">Entry</span>
                                <span className="text-foreground/90">
                                  {formatPrice(pos.avgPrice, precision)}
                                </span>
                              </div>
                              <div className="text-right">
                                <span className="block text-[9.5px] text-muted-foreground">Mark</span>
                                <span className="text-foreground">{formatPrice(mark, precision)}</span>
                              </div>
                            </div>

                            <div className="grid grid-cols-3 gap-2 text-[11px] pt-1.5 border-t border-border/70">
                              <div
                                title={`Breakeven price covering entry + exit fees (${formatCommissionRatePct(commissionRatePct)}/side)`}
                              >
                                <span className="block text-[9.5px] text-muted-foreground">BE</span>
                                <span
                                  data-testid={`mobile-bybit-be-${posKey}`}
                                  className="text-primary font-semibold"
                                >
                                  {formatPrice(feeMetrics.breakevenPrice, precision)}
                                </span>
                              </div>
                              <div
                                title={`Entry ${formatCommissionUsd(feeMetrics.entryCommissionUsd)} + Est. Exit ${formatCommissionUsd(feeMetrics.exitCommissionUsd)} @ ${formatCommissionRatePct(commissionRatePct)}/side`}
                              >
                                <span className="block text-[9.5px] text-muted-foreground">
                                  Comm ({formatCommissionRatePct(commissionRatePct)})
                                </span>
                                <span
                                  data-testid={`mobile-bybit-comm-${posKey}`}
                                  className="text-foreground/90"
                                >
                                  -{formatCommissionUsd(feeMetrics.totalCommissionUsd)}
                                </span>
                              </div>
                              <div className="text-right">
                                <span className="block text-[9.5px] text-muted-foreground">Liq</span>
                                <span className="text-muted-foreground">
                                  {pos.liqPrice ? formatPrice(pos.liqPrice, precision) : '—'}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center justify-between text-[11px] pt-1.5 border-t border-border/70">
                              <span className="text-muted-foreground">
                                TP:{' '}
                                <strong
                                  className={
                                    pos.takeProfit !== null ? 'text-emerald-400' : 'text-muted-foreground'
                                  }
                                >
                                  {pos.takeProfit !== null
                                    ? formatPrice(pos.takeProfit, precision)
                                    : 'Not set'}
                                </strong>
                              </span>
                              <span className="text-muted-foreground">
                                SL:{' '}
                                <strong
                                  className={
                                    pos.stopLoss !== null ? 'text-rose-400' : 'text-muted-foreground'
                                  }
                                >
                                  {pos.stopLoss !== null
                                    ? formatPrice(pos.stopLoss, precision)
                                    : 'Not set'}
                                </strong>
                              </span>
                            </div>

                            {isEditing && onUpdateBybitPositionLevels && (
                              <div className="pt-2 border-t border-border space-y-2">
                                <div className="grid grid-cols-2 gap-2">
                                  <label className="space-y-0.5">
                                    <span className="block text-[10px] text-emerald-400">
                                      TP ({pos.side === 'Buy' ? '>' : '<'}{' '}
                                      {formatPrice(pos.avgPrice, precision)})
                                    </span>
                                    <input
                                      type="number"
                                      step="any"
                                      value={tpInput}
                                      onChange={(e) => {
                                        setTpInput(e.target.value);
                                        setEditError(null);
                                      }}
                                      placeholder="None"
                                      className="w-full bg-background border border-input focus:border-emerald-500 rounded-md px-2 py-1.5 text-xs text-emerald-400 placeholder:text-muted-foreground/60 focus:outline-none"
                                    />
                                  </label>
                                  <label className="space-y-0.5">
                                    <span className="block text-[10px] text-rose-400">
                                      SL ({pos.side === 'Buy' ? '<' : '>'}{' '}
                                      {formatPrice(
                                        pos.side === 'Buy'
                                          ? Math.max(pos.avgPrice, mark)
                                          : Math.min(pos.avgPrice, mark),
                                        precision
                                      )})
                                    </span>
                                    <input
                                      type="number"
                                      step="any"
                                      value={slInput}
                                      onChange={(e) => {
                                        setSlInput(e.target.value);
                                        setEditError(null);
                                      }}
                                      placeholder="None"
                                      className="w-full bg-background border border-input focus:border-rose-500 rounded-md px-2 py-1.5 text-xs text-rose-400 placeholder:text-muted-foreground/60 focus:outline-none"
                                    />
                                  </label>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  <label className="space-y-0.5">
                                    <span className="block text-[10px] text-muted-foreground">
                                      Trailing Dist (opt)
                                    </span>
                                    <input
                                      type="number"
                                      step="any"
                                      value={trailDistInput}
                                      onChange={(e) => {
                                        setTrailDistInput(e.target.value);
                                        setEditError(null);
                                      }}
                                      placeholder="Off (0)"
                                      className="w-full bg-background border border-input focus:border-primary rounded-md px-2 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
                                    />
                                  </label>
                                  <label className="space-y-0.5">
                                    <span className="block text-[10px] text-muted-foreground">
                                      Trail Activation (opt)
                                    </span>
                                    <input
                                      type="number"
                                      step="any"
                                      value={trailActInput}
                                      onChange={(e) => {
                                        setTrailActInput(e.target.value);
                                        setEditError(null);
                                      }}
                                      placeholder="Immediate"
                                      className="w-full bg-background border border-input focus:border-primary rounded-md px-2 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
                                    />
                                  </label>
                                </div>
                                {editError && (
                                  <div className="text-[10.5px] text-destructive">{editError}</div>
                                )}
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setEditingTarget(null);
                                      setEditError(null);
                                    }}
                                    className="px-2.5 py-1 rounded-md border border-border bg-secondary/50 hover:bg-accent text-xs text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      void (async () => {
                                        const rawTp = tpInput.trim();
                                        const rawSl = slInput.trim();
                                        const rawTrail = trailDistInput.trim();
                                        const rawAct = trailActInput.trim();
                                        const nextTp = rawTp === '' ? null : Number(rawTp);
                                        const nextSl = rawSl === '' ? null : Number(rawSl);
                                        const nextTrail =
                                          rawTrail === '' ? undefined : Number(rawTrail);
                                        const nextAct = rawAct === '' ? undefined : Number(rawAct);
                                        if (nextTp !== null) {
                                          if (!Number.isFinite(nextTp) || nextTp <= 0) {
                                            setEditError('Enter a valid Take Profit price.');
                                            return;
                                          }
                                          if (
                                            (pos.side === 'Buy' && nextTp <= pos.avgPrice) ||
                                            (pos.side === 'Sell' && nextTp >= pos.avgPrice)
                                          ) {
                                            setEditError(
                                              `TP must be ${pos.side === 'Buy' ? 'above' : 'below'} entry (${formatPrice(pos.avgPrice, precision)}).`
                                            );
                                            return;
                                          }
                                        }
                                        if (nextSl !== null) {
                                          if (!Number.isFinite(nextSl) || nextSl <= 0) {
                                            setEditError('Enter a valid Stop Loss price.');
                                            return;
                                          }
                                          const slRef =
                                            pos.side === 'Buy'
                                              ? Math.max(pos.avgPrice, mark)
                                              : Math.min(pos.avgPrice, mark);
                                          if (
                                            (pos.side === 'Buy' && nextSl >= slRef) ||
                                            (pos.side === 'Sell' && nextSl <= slRef)
                                          ) {
                                            setEditError(
                                              `SL must be ${pos.side === 'Buy' ? 'below' : 'above'} ${formatPrice(slRef, precision)}.`
                                            );
                                            return;
                                          }
                                        }
                                        if (
                                          nextTrail !== undefined &&
                                          (!Number.isFinite(nextTrail) || nextTrail < 0)
                                        ) {
                                          setEditError('Enter a valid Trailing Stop distance.');
                                          return;
                                        }
                                        if (
                                          nextAct !== undefined &&
                                          (!Number.isFinite(nextAct) || nextAct <= 0)
                                        ) {
                                          setEditError('Enter a valid Activation price.');
                                          return;
                                        }
                                        setSavingBybitKey(posKey);
                                        try {
                                          await onUpdateBybitPositionLevels(pos.symbol, {
                                            takeProfit: nextTp,
                                            stopLoss: nextSl,
                                            ...(nextTrail !== undefined
                                              ? { trailingStop: nextTrail }
                                              : {}),
                                            ...(nextAct !== undefined
                                              ? { activePrice: nextAct }
                                              : {}),
                                            ...(typeof pos.positionIdx === 'number'
                                              ? { positionIdx: pos.positionIdx }
                                              : {}),
                                          });
                                          setEditingTarget(null);
                                          setEditError(null);
                                        } catch (err) {
                                          setEditError(
                                            err instanceof Error
                                              ? err.message
                                              : 'Failed to update Bybit TP/SL'
                                          );
                                        } finally {
                                          setSavingBybitKey(null);
                                        }
                                      })();
                                    }}
                                    className="px-3 py-1 rounded-md bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold disabled:opacity-50 cursor-pointer transition-colors"
                                  >
                                    {isBusy ? 'Saving...' : 'Save TP/SL'}
                                  </button>
                                </div>
                              </div>
                            )}

                            <div className="flex items-center gap-1.5 pt-1">
                              {onUpdateBybitPositionLevels && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isEditing) {
                                        setEditingTarget(null);
                                        setEditError(null);
                                      } else {
                                        setEditingTarget({ kind: 'bybit_position', id: posKey });
                                        setTpInput(
                                          pos.takeProfit !== null
                                            ? pos.takeProfit.toFixed(precision)
                                            : ''
                                        );
                                        setSlInput(
                                          pos.stopLoss !== null
                                            ? pos.stopLoss.toFixed(precision)
                                            : ''
                                        );
                                        setTrailDistInput('');
                                        setTrailActInput('');
                                        setTrailStepInput('');
                                        setEditError(null);
                                      }
                                    }}
                                    className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-md border border-border bg-secondary hover:bg-accent text-secondary-foreground text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3 shrink-0" aria-hidden="true" />
                                    <span>
                                      {pos.takeProfit !== null || pos.stopLoss !== null
                                        ? 'Edit TP/SL'
                                        : '+ TP/SL'}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy || !canSetBeSl}
                                    aria-expanded={
                                      pendingActionConfirm?.key === `bybit:${posKey}` &&
                                      pendingActionConfirm.action === 'be'
                                    }
                                    title={
                                      canSetBeSl
                                        ? `Move SL to Breakeven (${formatPrice(bePriceRounded, precision)})`
                                        : `Price must move past BE (${formatPrice(bePriceRounded, precision)}) to set Breakeven SL`
                                    }
                                    onClick={() => toggleActionConfirm(`bybit:${posKey}`, 'be')}
                                    className={`inline-flex items-center justify-center px-2.5 py-1.5 rounded-md border disabled:opacity-40 disabled:cursor-not-allowed text-[11px] font-bold transition-colors cursor-pointer ${
                                      pendingActionConfirm?.key === `bybit:${posKey}` &&
                                      pendingActionConfirm.action === 'be'
                                        ? 'bg-primary border-primary text-primary-foreground'
                                        : 'bg-primary/15 border-primary/30 text-primary hover:bg-primary hover:text-primary-foreground'
                                    }`}
                                  >
                                    BE
                                  </button>
                                </>
                              )}
                              {onCloseBybitPosition && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  aria-expanded={
                                    pendingActionConfirm?.key === `bybit:${posKey}` &&
                                    pendingActionConfirm.action === 'close'
                                  }
                                  onClick={() => toggleActionConfirm(`bybit:${posKey}`, 'close')}
                                  className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md border text-[11px] font-semibold whitespace-nowrap disabled:opacity-50 transition-colors cursor-pointer ${
                                    pendingActionConfirm?.key === `bybit:${posKey}` &&
                                    pendingActionConfirm.action === 'close'
                                      ? 'bg-destructive border-destructive text-destructive-foreground'
                                      : 'bg-destructive/15 border-destructive/30 text-destructive hover:bg-destructive hover:text-destructive-foreground'
                                  }`}
                                >
                                  <X className="w-3 h-3 shrink-0" aria-hidden="true" />
                                  <span>{isBusy ? 'Closing...' : 'Close Mkt'}</span>
                                </button>
                              )}
                              {onSharePnl && (
                                <button
                                  type="button"
                                  title="Share PnL Snapshot"
                                  aria-label={`Share PnL snapshot for ${pos.symbol}`}
                                  onClick={() => {
                                    const openedAtMs = estimateBybitTradeOpenedAt({
                                      symbol: pos.symbol,
                                      positionSide: pos.side === 'Buy' ? 'Buy' : 'Sell',
                                      endTimeMs: Date.now(),
                                      executions: bybitDashboard?.executions,
                                      fallbackOpenedAtMs: pos.createdTime ?? pos.updatedTime ?? null,
                                    });
                                    onSharePnl({
                                      symbol: pos.symbol,
                                      side: pos.side === 'Buy' ? 'long' : 'short',
                                      isOpen: true,
                                      accountLabel: activeBybitName,
                                      accountBadge: bybitEnvBadge,
                                      leverage: pos.leverage,
                                      entryPrice: pos.avgPrice,
                                      exitPrice: mark,
                                      roiPct: livePos.roiPct,
                                      pnlUsd: livePos.pnlUsd,
                                      openedAtMs,
                                    });
                                  }}
                                  className="inline-flex items-center justify-center px-2 py-1.5 rounded-md bg-muted/60 border border-border text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer"
                                >
                                  <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              )}
                            </div>

                            {pendingActionConfirm?.key === `bybit:${posKey}` && (
                              <PositionActionConfirmSubBar
                                variant="card"
                                action={pendingActionConfirm.action}
                                busy={isBusy}
                                testIdPrefix={`mobile-bybit-confirm-${pos.symbol}`}
                                detail={
                                  pendingActionConfirm.action === 'be'
                                    ? `Set ${pos.symbol} SL to BE @ ${formatPrice(bePriceRounded, precision)}`
                                    : `Market close ${pos.symbol} (${pos.size})`
                                }
                                onCancel={() => setPendingActionConfirm(null)}
                                onConfirm={() => {
                                  const action = pendingActionConfirm.action;
                                  setPendingActionConfirm(null);
                                  if (action === 'be' && onUpdateBybitPositionLevels && canSetBeSl) {
                                    void (async () => {
                                      setSavingBybitKey(posKey);
                                      try {
                                        await onUpdateBybitPositionLevels(pos.symbol, {
                                          stopLoss: bePriceRounded,
                                          ...(typeof pos.positionIdx === 'number'
                                            ? { positionIdx: pos.positionIdx }
                                            : {}),
                                        });
                                      } catch {
                                        // Handled via parent bybitError banner
                                      } finally {
                                        setSavingBybitKey(null);
                                      }
                                    })();
                                  } else if (action === 'close' && onCloseBybitPosition) {
                                    void (async () => {
                                      setSavingBybitKey(posKey);
                                      try {
                                        await onCloseBybitPosition(pos);
                                      } finally {
                                        setSavingBybitKey(null);
                                      }
                                    })();
                                  }
                                }}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}

                {subTab === 'orders' &&
                  (bybitOpenOrders.length === 0 ? (
                    <div className="rounded-xl border border-border bg-card p-5 text-center text-xs text-muted-foreground">
                      No open Bybit orders. Place a Limit or Conditional order in the Trade tab.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {bybitOpenOrders.map((ord) => {
                        const mark = currentPricesBySymbol[ord.symbol];
                        const precision = ord.price < 1 ? 5 : ord.price < 100 ? 3 : 2;
                        const isBusy = savingBybitKey === ord.orderId;
                        const isEditingBybitOrder =
                          editingTarget?.kind === 'bybit_order' && editingTarget.id === ord.orderId;
                        return (
                          <div
                            key={ord.orderId}
                            className="rounded-xl border border-border bg-card p-3 font-mono-tabular space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <button
                                  type="button"
                                  onClick={() => onSelectSymbol(ord.symbol)}
                                  className="text-sm font-bold text-foreground hover:text-primary transition-colors cursor-pointer"
                                >
                                  {ord.symbol}
                                </button>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    ord.side === 'Buy'
                                      ? 'bg-emerald-500/15 text-emerald-400'
                                      : 'bg-rose-500/15 text-rose-400'
                                  }`}
                                >
                                  {ord.side} {ord.orderType}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                {onAmendBybitOrder && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      if (isEditingBybitOrder) {
                                        setEditingTarget(null);
                                        setEditError(null);
                                      } else {
                                        setEditingTarget({ kind: 'bybit_order', id: ord.orderId });
                                        setQtyInput(String(ord.qty));
                                        setEditError(null);
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-border bg-secondary hover:bg-accent text-secondary-foreground text-[11px] font-semibold disabled:opacity-50 transition-colors cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3" aria-hidden="true" />
                                    <span>Edit Qty</span>
                                  </button>
                                )}
                                {onCancelBybitOrder && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      void (async () => {
                                        setSavingBybitKey(ord.orderId);
                                        try {
                                          await onCancelBybitOrder(ord.symbol, ord.orderId);
                                        } finally {
                                          setSavingBybitKey(null);
                                        }
                                      })();
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-destructive/30 bg-destructive/15 text-destructive hover:bg-destructive hover:text-destructive-foreground text-[11px] font-semibold disabled:opacity-50 transition-colors cursor-pointer"
                                  >
                                    <X className="w-3 h-3" aria-hidden="true" />
                                    <span>{isBusy ? 'Canceling...' : 'Cancel'}</span>
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="grid grid-cols-3 gap-2 text-[11px]">
                              <div>
                                <span className="block text-[9.5px] text-muted-foreground">Qty</span>
                                <span className="text-foreground">{ord.qty.toFixed(ord.qty >= 100 ? 1 : 4)}</span>
                              </div>
                              <div>
                                <span className="block text-[9.5px] text-muted-foreground">Order Px</span>
                                <span className="text-foreground">{formatPrice(ord.price, precision)}</span>
                              </div>
                              <div className="text-right">
                                <span className="block text-[9.5px] text-muted-foreground">Mark</span>
                                <span className="text-muted-foreground">
                                  {mark ? formatPrice(mark, precision) : '—'}
                                </span>
                              </div>
                            </div>

                            {isEditingBybitOrder && onAmendBybitOrder && (
                              <div className="pt-2 border-t border-border space-y-2">
                                <label className="block space-y-0.5">
                                  <span className="block text-[10px] text-primary">
                                    Order Quantity (Qty)
                                  </span>
                                  <input
                                    type="number"
                                    step="any"
                                    min="0"
                                    value={qtyInput}
                                    onChange={(e) => {
                                      setQtyInput(e.target.value);
                                      setEditError(null);
                                    }}
                                    placeholder="Order quantity"
                                    className="w-full bg-background border border-input focus:border-primary rounded-md px-2 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
                                  />
                                </label>
                                {editError && (
                                  <div className="text-[10.5px] text-destructive">{editError}</div>
                                )}
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setEditingTarget(null);
                                      setEditError(null);
                                    }}
                                    className="px-2.5 py-1 rounded-md border border-border bg-secondary/50 hover:bg-accent text-xs text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      void (async () => {
                                        const nextQty = Number(qtyInput.trim());
                                        if (!Number.isFinite(nextQty) || nextQty <= 0) {
                                          setEditError('Enter a valid positive order quantity.');
                                          return;
                                        }
                                        setSavingBybitKey(ord.orderId);
                                        try {
                                          await onAmendBybitOrder(ord.symbol, ord.orderId, {
                                            qty: nextQty,
                                          });
                                          setEditingTarget(null);
                                          setEditError(null);
                                        } catch (err) {
                                          setEditError(
                                            err instanceof Error
                                              ? err.message
                                              : 'Failed to amend order quantity'
                                          );
                                        } finally {
                                          setSavingBybitKey(null);
                                        }
                                      })();
                                    }}
                                    className="px-3 py-1 rounded-md bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold disabled:opacity-50 cursor-pointer transition-colors"
                                  >
                                    {isBusy ? 'Saving...' : 'Save Qty'}
                                  </button>
                                </div>
                              </div>
                            )}

                            <div className="flex items-center justify-between text-[10.5px] pt-1.5 border-t border-border/70 text-muted-foreground">
                              <span>Status: {ord.orderStatus}</span>
                              <span>{ord.reduceOnly ? 'Reduce Only' : 'Standard'}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ))}

                {subTab === 'overall_pnl' && (
                  <div data-testid="mobile-bybit-overall-pnl-panel" className="space-y-2.5">
                    <div className="grid grid-cols-3 gap-1.5 font-mono-tabular">
                      <div className="rounded-lg border border-border bg-card p-2">
                        <div className="text-[9px] uppercase text-muted-foreground">Open P&amp;L</div>
                        <div
                          className={`text-xs font-bold ${
                            bybitUnrealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {bybitUnrealizedPnl >= 0 ? '+' : '-'}$
                          {Math.abs(bybitUnrealizedPnl).toFixed(2)}
                        </div>
                      </div>
                      <div className="rounded-lg border border-border bg-card p-2">
                        <div className="text-[9px] uppercase text-muted-foreground">Closed</div>
                        <div
                          className={`text-xs font-bold ${
                            bybitClosedStats.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {bybitClosedStats.netPnlUsd >= 0 ? '+' : '-'}$
                          {Math.abs(bybitClosedStats.netPnlUsd).toFixed(2)}
                        </div>
                      </div>
                      <div className="rounded-lg border border-primary/35 bg-card p-2">
                        <div className="text-[9px] uppercase text-primary">Overall</div>
                        <div
                          className={`text-xs font-bold ${
                            bybitUnrealizedPnl + bybitClosedStats.netPnlUsd >= 0
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {bybitUnrealizedPnl + bybitClosedStats.netPnlUsd >= 0 ? '+' : '-'}$
                          {Math.abs(bybitUnrealizedPnl + bybitClosedStats.netPnlUsd).toFixed(2)}
                        </div>
                      </div>
                    </div>

                    {multiAccountOverallSummary.connectedCount > 1 && (
                      <div className="rounded-xl border border-border bg-card p-2.5 space-y-1.5 font-mono-tabular">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="font-sentinel font-bold uppercase tracking-wider text-primary">
                            Combined Both Accounts
                          </span>
                          <span
                            className={`font-bold ${
                              multiAccountOverallSummary.combinedOpenPnl >= 0
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                            }`}
                          >
                            {multiAccountOverallSummary.combinedOpenPnl >= 0 ? '+' : '-'}$
                            {Math.abs(multiAccountOverallSummary.combinedOpenPnl).toFixed(2)} live
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {multiAccountOverallSummary.accounts.map((acc) => (
                            <button
                              key={acc.slot}
                              type="button"
                              onClick={() => onSelectBybitSlot?.(acc.slot)}
                              className={`text-left rounded-lg border px-2 py-1.5 cursor-pointer transition-colors ${
                                acc.slot === activeBybitSlot
                                  ? 'border-primary/45 bg-primary/10'
                                  : 'border-border bg-muted/40 hover:bg-accent/50'
                              }`}
                            >
                              <div className="text-[10px] font-semibold text-foreground truncate">
                                {acc.name}
                              </div>
                              <div
                                className={`text-[11px] font-bold ${
                                  acc.openPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                                }`}
                              >
                                {acc.openPnl >= 0 ? '+' : '-'}${Math.abs(acc.openPnl).toFixed(2)}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <BybitPnlChart
                      mode="live"
                      compact
                      showEmptyState
                      accountLabel={activeBybitName}
                      baseBalanceUsd={getBybitBaseBalanceUsd(activeBybitSlot)}
                      positions={bybitPositions}
                      closedPnl={bybitClosedPnl}
                      currentPricesBySymbol={currentPricesBySymbol}
                      fallbackTotalUpl={bybitDashboard?.wallet.totalPerpUPL ?? 0}
                      onSelectSymbol={onSelectSymbol}
                    />
                  </div>
                )}

                {subTab === 'closed_pnl' && (
                  <div className="space-y-2.5">
                    <BybitPnlChart
                      mode="closed"
                      compact
                      accountLabel={activeBybitName}
                      baseBalanceUsd={getBybitBaseBalanceUsd(activeBybitSlot)}
                      positions={bybitPositions}
                      closedPnl={bybitClosedPnl}
                      currentPricesBySymbol={currentPricesBySymbol}
                      fallbackTotalUpl={bybitDashboard?.wallet.totalPerpUPL ?? 0}
                      onSelectSymbol={onSelectSymbol}
                    />
                    {bybitClosedPnl.length === 0 ? (
                      <div className="rounded-xl border border-border bg-card p-5 text-center text-xs text-muted-foreground">
                        Closed Bybit positions and realized P&amp;L will appear here.
                      </div>
                    ) : (
                      bybitClosedPnl.map((rec) => {
                        const precision =
                          rec.avgEntryPrice < 1 ? 5 : rec.avgEntryPrice < 100 ? 3 : 2;
                        const roiPct = computeClosedRecordRoiPct(rec);
                        return (
                          <div
                            key={rec.id}
                            className="rounded-xl border border-border bg-card p-2.5 font-mono-tabular flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-foreground flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onSelectSymbol(rec.symbol)}
                                  className="hover:text-primary transition-colors cursor-pointer"
                                >
                                  {rec.symbol}
                                </button>
                                <span
                                  className={`px-1 py-0.5 rounded text-[9.5px] font-bold uppercase ${
                                    rec.side === 'Buy'
                                      ? 'bg-emerald-500/15 text-emerald-400'
                                      : 'bg-rose-500/15 text-rose-400'
                                  }`}
                                >
                                  {rec.side === 'Buy' ? 'LONG' : 'SHORT'} {rec.leverage}x
                                </span>
                              </div>
                              <div className="text-[10.5px] text-muted-foreground mt-0.5">
                                {formatPrice(rec.avgEntryPrice, precision)} →{' '}
                                {formatPrice(rec.avgExitPrice, precision)} · Qty{' '}
                                {rec.qty.toFixed(rec.qty >= 100 ? 1 : 4)}
                              </div>
                              {rec.updatedTime > 0 && (
                                <div className="text-[9.5px] text-muted-foreground/80">
                                  {new Date(rec.updatedTime).toLocaleString([], {
                                    month: 'short',
                                    day: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <div className="text-right">
                                <div
                                  className={`font-bold ${
                                    rec.closedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                                  }`}
                                >
                                  {rec.closedPnl >= 0 ? '+' : '-'}$
                                  {Math.abs(rec.closedPnl).toFixed(2)}
                                </div>
                                <div
                                  className={`text-[10px] ${
                                    roiPct >= 0 ? 'text-emerald-400/85' : 'text-rose-400/85'
                                  }`}
                                >
                                  {roiPct >= 0 ? '+' : ''}
                                  {roiPct.toFixed(1)}%
                                </div>
                              </div>
                              {onSharePnl && (
                                <button
                                  type="button"
                                  title="Share PnL Snapshot"
                                  aria-label={`Share PnL snapshot for closed ${rec.symbol} trade`}
                                  onClick={() => {
                                    const closedMs = rec.updatedTime || rec.createdTime || Date.now();
                                    const fallbackStart =
                                      rec.createdTime > 0 &&
                                      rec.updatedTime > rec.createdTime &&
                                      rec.updatedTime - rec.createdTime >= 1000
                                        ? rec.createdTime
                                        : null;
                                    const openedAtMs = estimateBybitTradeOpenedAt({
                                      symbol: rec.symbol,
                                      positionSide: rec.side,
                                      endTimeMs: closedMs,
                                      executions: bybitDashboard?.executions,
                                      fallbackOpenedAtMs: fallbackStart,
                                    });
                                    onSharePnl({
                                      symbol: rec.symbol,
                                      side: rec.side === 'Buy' ? 'long' : 'short',
                                      isOpen: false,
                                      accountLabel: activeBybitName,
                                      accountBadge: bybitEnvBadge,
                                      leverage: rec.leverage,
                                      entryPrice: rec.avgEntryPrice,
                                      exitPrice: rec.avgExitPrice,
                                      roiPct,
                                      pnlUsd: rec.closedPnl,
                                      openedAtMs,
                                      closedAtMs: closedMs,
                                    });
                                  }}
                                  className="w-8 h-8 inline-flex items-center justify-center rounded-md bg-muted/60 border border-border text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer"
                                >
                                  <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {subTab === 'history' &&
                  (bybitExecutions.length === 0 ? (
                    <div className="rounded-xl border border-border bg-card p-5 text-center text-xs text-muted-foreground">
                      Recent Bybit execution fills will appear here.
                    </div>
                  ) : (
                    bybitExecutions.map((fill) => {
                      const precision = fill.execPrice < 1 ? 5 : fill.execPrice < 100 ? 3 : 2;
                      return (
                        <div
                          key={fill.execId}
                          className="rounded-xl border border-border bg-card p-2.5 font-mono-tabular flex items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <div className="font-bold text-foreground">
                              {fill.symbol}{' '}
                              <span
                                className={
                                  fill.side === 'Buy' ? 'text-emerald-400' : 'text-rose-400'
                                }
                              >
                                {fill.side.toUpperCase()}
                              </span>
                            </div>
                            <div className="text-[10.5px] text-muted-foreground">
                              {fill.execQty.toFixed(fill.execQty >= 100 ? 1 : 4)} @{' '}
                              {formatPrice(fill.execPrice, precision)} · {fill.orderType ?? 'Trade'}
                            </div>
                          </div>
                          <div className="text-right text-[10.5px] text-muted-foreground">
                            <div>{new Date(fill.execTime).toLocaleTimeString()}</div>
                            <div
                              className={`text-[10px] font-semibold ${
                                fill.execPnl > 0
                                  ? 'text-emerald-400'
                                  : fill.execPnl < 0
                                    ? 'text-rose-400'
                                    : 'text-muted-foreground'
                              }`}
                            >
                              {fill.execPnl !== 0
                                ? `${fill.execPnl > 0 ? '+' : ''}$${fill.execPnl.toFixed(2)}`
                                : 'Fill'}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  ))}
              </>
            )}
          </>
        ) : (
          <>
            {subTab === 'positions' &&
              (paperAccount.positions.length === 0 ? (
                <div className="rounded-xl border border-border bg-card p-5 text-center space-y-2.5">
                  <Wallet className="w-6 h-6 text-muted-foreground mx-auto" aria-hidden="true" />
                  <div className="text-xs text-muted-foreground">
                    No open positions yet. Open the Trade tab to place Market, Limit, or Stop orders with live TP/SL lines.
                  </div>
                  <button
                    type="button"
                    onClick={onOpenTradeTab}
                    className="px-3.5 py-1.5 rounded-md bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold cursor-pointer transition-colors"
                  >
                    Open Trade Ticket
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 px-0.5">
                    <span className="text-[11px] font-mono-tabular text-muted-foreground">
                      {activeSymbol}: {activeSymbolPositionsCount} open
                    </span>
                    <button
                      type="button"
                      data-testid="mobile-close-all-positions-btn"
                      disabled={activeSymbolPositionsCount === 0}
                      onClick={() => onCloseAllPaperPositions(activeSymbol)}
                      aria-label={`Close all open ${activeSymbol} positions`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-destructive/15 border border-destructive/35 text-destructive hover:bg-destructive hover:text-destructive-foreground disabled:opacity-40 disabled:cursor-not-allowed text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <X className="w-3 h-3" aria-hidden="true" />
                      <span>Close All Positions</span>
                    </button>
                  </div>
                  {paperAccount.positions.map((pos) => {
                    const mark = currentPricesBySymbol[pos.symbol] ?? pos.entryPrice;
                    const pnl = computePaperPositionPnl(pos, mark);
                    const notional = pos.entryPrice * pos.qty;
                    const margin = notional / Math.max(1, pos.leverage);
                    const pnlPct = margin > 0 ? (pnl / margin) * 100 : 0;
                    const inst = instrumentsBySymbol?.get(pos.symbol);
                    const fallbackPrecision = pos.entryPrice < 1 ? 5 : pos.entryPrice < 100 ? 3 : 2;
                    const { priceScale: precision, tickSize } = inst
                      ? resolveInstrumentPricePrecision({
                          activeInstrument: inst,
                          symbol: pos.symbol,
                        })
                      : {
                          priceScale: fallbackPrecision,
                          tickSize: Math.pow(10, -fallbackPrecision),
                        };
                    const feeMetrics = computePositionCommissionAndBreakeven({
                      side: pos.side,
                      entryPrice: pos.entryPrice,
                      qty: pos.qty,
                      markPrice: mark,
                      commissionRatePct,
                    });
                    const bePriceRounded = roundBreakevenPriceToTick(
                      feeMetrics.breakevenPrice,
                      pos.side,
                      tickSize,
                      precision
                    );
                    const canSetBeSl =
                      pos.side === 'Buy' ? mark > bePriceRounded : mark < bePriceRounded;
                    const isEditing =
                      editingTarget?.kind === 'position' && editingTarget.id === pos.id;
                    return (
                      <div
                        key={pos.id}
                        className="rounded-xl border border-border bg-card p-3 font-mono-tabular space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <button
                              type="button"
                              onClick={() => onSelectSymbol(pos.symbol)}
                              className="text-sm font-bold text-foreground hover:text-primary transition-colors cursor-pointer"
                            >
                              {pos.symbol}
                            </button>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                pos.side === 'Buy'
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : 'bg-rose-500/15 text-rose-400'
                              }`}
                            >
                              {pos.side === 'Buy' ? 'LONG' : 'SHORT'} {pos.leverage}x
                            </span>
                          </div>
                          <LivePnlPulseBadge pnlUsd={pnl} roiPct={pnlPct} size="sm" />
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-[11px]">
                          <div>
                            <span className="block text-[9.5px] text-muted-foreground">Qty</span>
                            <span className="text-foreground">
                              {pos.qty.toFixed(pos.qty >= 100 ? 1 : 4)}
                            </span>
                          </div>
                          <div>
                            <span className="block text-[9.5px] text-muted-foreground">Entry</span>
                            <span className="text-foreground/90">
                              {formatPrice(pos.entryPrice, precision)}
                            </span>
                          </div>
                          <div className="text-right">
                            <span className="block text-[9.5px] text-muted-foreground">Mark</span>
                            <span className="text-foreground">{formatPrice(mark, precision)}</span>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-[11px] pt-1.5 border-t border-border/70">
                          <div
                            title={`Breakeven price covering entry + exit fees (${formatCommissionRatePct(commissionRatePct)}/side)`}
                          >
                            <span className="block text-[9.5px] text-muted-foreground">BE</span>
                            <span
                              data-testid={`mobile-paper-be-${pos.id}`}
                              className="text-primary font-semibold"
                            >
                              {formatPrice(feeMetrics.breakevenPrice, precision)}
                            </span>
                          </div>
                          <div
                            className="text-right"
                            title={`Entry ${formatCommissionUsd(feeMetrics.entryCommissionUsd)} + Est. Exit ${formatCommissionUsd(feeMetrics.exitCommissionUsd)} @ ${formatCommissionRatePct(commissionRatePct)}/side`}
                          >
                            <span className="block text-[9.5px] text-muted-foreground">
                              Comm ({formatCommissionRatePct(commissionRatePct)})
                            </span>
                            <span
                              data-testid={`mobile-paper-comm-${pos.id}`}
                              className="text-foreground/90"
                            >
                              -{formatCommissionUsd(feeMetrics.totalCommissionUsd)}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[11px] pt-1.5 border-t border-border/70">
                          <span className="text-muted-foreground">
                            TP:{' '}
                            <strong
                              className={
                                pos.takeProfit !== null ? 'text-emerald-400' : 'text-muted-foreground'
                              }
                            >
                              {pos.takeProfit !== null
                                ? formatPrice(pos.takeProfit, precision)
                                : 'Not set'}
                            </strong>
                          </span>
                          <span className="text-muted-foreground">
                            SL:{' '}
                            <strong
                              className={
                                pos.stopLoss !== null ? 'text-rose-400' : 'text-muted-foreground'
                              }
                            >
                              {pos.stopLoss !== null
                                ? formatPrice(pos.stopLoss, precision)
                                : 'Not set'}
                            </strong>
                            {pos.trailingStop && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-primary/15 text-primary text-[9.5px] font-semibold">
                                Trail {pos.trailingStop.callbackDist}
                              </span>
                            )}
                          </span>
                        </div>

                        {onScaleOutPaperPosition && (
                          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border/60">
                            <span className="text-[10px] text-muted-foreground">Scale Out</span>
                            <div className="flex items-center gap-1.5">
                              {([25, 50, 75] as const).map((pct) => (
                                <button
                                  key={pct}
                                  type="button"
                                  data-testid={`mobile-scaleout-${pos.id}-${pct}`}
                                  onClick={() => onScaleOutPaperPosition(pos.id, pct)}
                                  className="px-2 py-0.5 rounded border border-border bg-secondary/70 hover:bg-accent text-[10.5px] font-semibold text-foreground cursor-pointer transition-colors"
                                >
                                  {pct}%
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[10px] text-muted-foreground pt-1.5 border-t border-border/60">
                          {pos.orderCreatedAt && pos.orderCreatedAt !== pos.openedAt && (
                            <span>
                              Created:{' '}
                              <span className="text-foreground/80">
                                {formatPaperTradeTimestamp(pos.orderCreatedAt, timezone)}
                              </span>
                            </span>
                          )}
                          <span>
                            Entered:{' '}
                            <span className="text-foreground/90">
                              {formatPaperTradeTimestamp(pos.openedAt, timezone)}
                            </span>
                          </span>
                        </div>

                        {isEditing && (
                          <div className="pt-2 border-t border-border space-y-2">
                            <div className="grid grid-cols-2 gap-2">
                              <label className="space-y-0.5">
                                <span className="block text-[10px] text-emerald-400">
                                  TP ({pos.side === 'Buy' ? '>' : '<'}{' '}
                                  {formatPrice(pos.entryPrice, precision)})
                                </span>
                                <input
                                  type="number"
                                  step="any"
                                  value={tpInput}
                                  onChange={(e) => {
                                    setTpInput(e.target.value);
                                    setEditError(null);
                                  }}
                                  placeholder="None"
                                  className="w-full bg-background border border-input focus:border-emerald-500 rounded-md px-2 py-1.5 text-xs text-emerald-400 placeholder:text-muted-foreground/60 focus:outline-none"
                                />
                              </label>
                              <label className="space-y-0.5">
                                <span className="block text-[10px] text-rose-400">
                                  SL ({pos.side === 'Buy' ? '<' : '>'}{' '}
                                  {formatPrice(
                                    pos.side === 'Buy'
                                      ? Math.max(pos.entryPrice, mark)
                                      : Math.min(pos.entryPrice, mark),
                                    precision
                                  )})
                                </span>
                                <input
                                  type="number"
                                  step="any"
                                  value={slInput}
                                  onChange={(e) => {
                                    setSlInput(e.target.value);
                                    setEditError(null);
                                  }}
                                  placeholder="None"
                                  className="w-full bg-background border border-input focus:border-rose-500 rounded-md px-2 py-1.5 text-xs text-rose-400 placeholder:text-muted-foreground/60 focus:outline-none"
                                />
                              </label>
                            </div>
                            <div className="grid grid-cols-3 gap-1.5">
                              <label className="space-y-0.5">
                                <span className="block text-[9.5px] text-muted-foreground">Trail Dist</span>
                                <input
                                  type="number"
                                  step="any"
                                  value={trailDistInput}
                                  onChange={(e) => {
                                    setTrailDistInput(e.target.value);
                                    setEditError(null);
                                  }}
                                  placeholder="Off"
                                  className="w-full bg-background border border-input focus:border-primary rounded-md px-2 py-1 text-[11px] text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
                                />
                              </label>
                              <label className="space-y-0.5">
                                <span className="block text-[9.5px] text-muted-foreground">Activation</span>
                                <input
                                  type="number"
                                  step="any"
                                  value={trailActInput}
                                  onChange={(e) => {
                                    setTrailActInput(e.target.value);
                                    setEditError(null);
                                  }}
                                  placeholder="Now"
                                  className="w-full bg-background border border-input focus:border-primary rounded-md px-2 py-1 text-[11px] text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
                                />
                              </label>
                              <label className="space-y-0.5">
                                <span className="block text-[9.5px] text-muted-foreground">Step Size</span>
                                <input
                                  type="number"
                                  step="any"
                                  value={trailStepInput}
                                  onChange={(e) => {
                                    setTrailStepInput(e.target.value);
                                    setEditError(null);
                                  }}
                                  placeholder="Smooth"
                                  className="w-full bg-background border border-input focus:border-primary rounded-md px-2 py-1 text-[11px] text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
                                />
                              </label>
                            </div>
                            {editError && (
                              <div className="text-[10.5px] text-destructive">{editError}</div>
                            )}
                            <div className="flex items-center justify-end gap-2">
                              {pos.trailingStop && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTrailDistInput('');
                                    setTrailActInput('');
                                    setTrailStepInput('');
                                  }}
                                  className="mr-auto px-2 py-1 rounded-md border border-border text-[10.5px] text-muted-foreground hover:text-foreground cursor-pointer"
                                >
                                  Clear Trail
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTarget(null);
                                  setEditError(null);
                                }}
                                className="px-2.5 py-1 rounded-md border border-border bg-secondary/50 hover:bg-accent text-xs text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const rawTp = tpInput.trim();
                                  const rawSl = slInput.trim();
                                  const nextTp = rawTp === '' ? null : Number(rawTp);
                                  const nextSl = rawSl === '' ? null : Number(rawSl);
                                  if (nextTp !== null) {
                                    if (!Number.isFinite(nextTp) || nextTp <= 0) {
                                      setEditError('Enter a valid Take Profit price.');
                                      return;
                                    }
                                    if (
                                      (pos.side === 'Buy' && nextTp <= pos.entryPrice) ||
                                      (pos.side === 'Sell' && nextTp >= pos.entryPrice)
                                    ) {
                                      setEditError(
                                        `TP must be ${pos.side === 'Buy' ? 'above' : 'below'} entry (${formatPrice(pos.entryPrice, precision)}).`
                                      );
                                      return;
                                    }
                                  }
                                  if (nextSl !== null) {
                                    if (!Number.isFinite(nextSl) || nextSl <= 0) {
                                      setEditError('Enter a valid Stop Loss price.');
                                      return;
                                    }
                                    const slRef =
                                      pos.side === 'Buy'
                                        ? Math.max(pos.entryPrice, mark)
                                        : Math.min(pos.entryPrice, mark);
                                    if (
                                      (pos.side === 'Buy' && nextSl >= slRef) ||
                                      (pos.side === 'Sell' && nextSl <= slRef)
                                    ) {
                                      setEditError(
                                        `SL must be ${pos.side === 'Buy' ? 'below' : 'above'} ${formatPrice(slRef, precision)}.`
                                      );
                                      return;
                                    }
                                  }
                                  let nextTrailing: PaperTrailingStopConfig | null = null;
                                  if (trailDistInput.trim() !== '') {
                                    const dist = Number(trailDistInput);
                                    if (!Number.isFinite(dist) || dist <= 0) {
                                      setEditError('Enter a valid Trailing SL distance.');
                                      return;
                                    }
                                    const act = trailActInput.trim() ? Number(trailActInput) : undefined;
                                    if (act !== undefined && (!Number.isFinite(act) || act <= 0)) {
                                      setEditError('Enter a valid Trailing activation price.');
                                      return;
                                    }
                                    const stp = trailStepInput.trim() ? Number(trailStepInput) : undefined;
                                    if (stp !== undefined && (!Number.isFinite(stp) || stp <= 0)) {
                                      setEditError('Enter a valid Trailing step size.');
                                      return;
                                    }
                                    nextTrailing = {
                                      callbackDist: dist,
                                      ...(act !== undefined ? { activationPrice: act } : {}),
                                      ...(stp !== undefined ? { stepSize: stp } : {}),
                                    };
                                  }
                                  onUpdatePaperPositionLevels(pos.id, {
                                    takeProfit: nextTp,
                                    stopLoss: nextSl,
                                    trailingStop: nextTrailing,
                                  });
                                  setEditingTarget(null);
                                  setEditError(null);
                                }}
                                className="px-3 py-1 rounded-md bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold cursor-pointer transition-colors"
                              >
                                Save TP/SL
                              </button>
                            </div>
                          </div>
                        )}

                        <div className="flex items-center gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              if (isEditing) {
                                setEditingTarget(null);
                                setEditError(null);
                              } else {
                                setEditingTarget({ kind: 'position', id: pos.id });
                                setTpInput(
                                  pos.takeProfit !== null ? pos.takeProfit.toFixed(precision) : ''
                                );
                                setSlInput(
                                  pos.stopLoss !== null ? pos.stopLoss.toFixed(precision) : ''
                                );
                                setTrailDistInput(
                                  pos.trailingStop ? String(pos.trailingStop.callbackDist) : ''
                                );
                                setTrailActInput(
                                  pos.trailingStop?.activationPrice !== undefined
                                    ? String(pos.trailingStop.activationPrice)
                                    : ''
                                );
                                setTrailStepInput(
                                  pos.trailingStop?.stepSize !== undefined
                                    ? String(pos.trailingStop.stepSize)
                                    : ''
                                );
                                setEditError(null);
                              }
                            }}
                            className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-md border border-border bg-secondary hover:bg-accent text-secondary-foreground text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>
                              {pos.takeProfit !== null || pos.stopLoss !== null
                                ? 'Edit TP/SL'
                                : '+ TP/SL'}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={!canSetBeSl}
                            aria-expanded={
                              pendingActionConfirm?.key === `paper:${pos.id}` &&
                              pendingActionConfirm.action === 'be'
                            }
                            title={
                              canSetBeSl
                                ? `Move SL to Breakeven (${formatPrice(bePriceRounded, precision)})`
                                : `Price must move past BE (${formatPrice(bePriceRounded, precision)}) to set Breakeven SL`
                            }
                            onClick={() => toggleActionConfirm(`paper:${pos.id}`, 'be')}
                            className={`inline-flex items-center justify-center px-2.5 py-1.5 rounded-md border disabled:opacity-40 disabled:cursor-not-allowed text-[11px] font-bold transition-colors cursor-pointer ${
                              pendingActionConfirm?.key === `paper:${pos.id}` &&
                              pendingActionConfirm.action === 'be'
                                ? 'bg-primary border-primary text-primary-foreground'
                                : 'bg-primary/15 border-primary/30 text-primary hover:bg-primary hover:text-primary-foreground'
                            }`}
                          >
                            BE
                          </button>
                          <button
                            type="button"
                            aria-expanded={
                              pendingActionConfirm?.key === `paper:${pos.id}` &&
                              pendingActionConfirm.action === 'reverse'
                            }
                            onClick={() => toggleActionConfirm(`paper:${pos.id}`, 'reverse')}
                            className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md border text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                              pendingActionConfirm?.key === `paper:${pos.id}` &&
                              pendingActionConfirm.action === 'reverse'
                                ? 'bg-primary border-primary text-primary-foreground'
                                : 'bg-secondary border-border text-secondary-foreground hover:bg-accent'
                            }`}
                          >
                            <ArrowLeftRight className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>Rev</span>
                          </button>
                          <button
                            type="button"
                            aria-expanded={
                              pendingActionConfirm?.key === `paper:${pos.id}` &&
                              pendingActionConfirm.action === 'close'
                            }
                            onClick={() => toggleActionConfirm(`paper:${pos.id}`, 'close')}
                            className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md border text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                              pendingActionConfirm?.key === `paper:${pos.id}` &&
                              pendingActionConfirm.action === 'close'
                                ? 'bg-destructive border-destructive text-destructive-foreground'
                                : 'bg-destructive/15 border-destructive/30 text-destructive hover:bg-destructive hover:text-destructive-foreground'
                            }`}
                          >
                            <X className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>Close</span>
                          </button>
                          {onSharePnl && (
                            <button
                              type="button"
                              title="Share PnL Snapshot"
                              aria-label={`Share PnL snapshot for ${pos.symbol}`}
                              onClick={() =>
                                onSharePnl({
                                  symbol: pos.symbol,
                                  side: pos.side === 'Buy' ? 'long' : 'short',
                                  isOpen: true,
                                  accountLabel: 'Sentinel Paper',
                                  accountBadge: 'PAPER',
                                  leverage: pos.leverage,
                                  entryPrice: pos.entryPrice,
                                  exitPrice: mark,
                                  roiPct: pnlPct,
                                  pnlUsd: pnl,
                                  openedAtMs: pos.openedAt,
                                })
                              }
                              className="inline-flex items-center justify-center px-2 py-1.5 rounded-md bg-muted/60 border border-border text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer"
                            >
                              <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>

                        {pendingActionConfirm?.key === `paper:${pos.id}` && (
                          <PositionActionConfirmSubBar
                            variant="card"
                            action={pendingActionConfirm.action}
                            testIdPrefix={`mobile-paper-confirm-${pos.symbol}`}
                            detail={
                              pendingActionConfirm.action === 'be'
                                ? `Set ${pos.symbol} SL to BE @ ${formatPrice(bePriceRounded, precision)}`
                                : pendingActionConfirm.action === 'reverse'
                                  ? `Flip ${pos.symbol} ${pos.side === 'Buy' ? 'LONG → SHORT' : 'SHORT → LONG'} at market`
                                  : `Close ${pos.symbol} (${pos.qty}) at market`
                            }
                            onCancel={() => setPendingActionConfirm(null)}
                            onConfirm={() => {
                              const action = pendingActionConfirm.action;
                              setPendingActionConfirm(null);
                              if (action === 'be' && canSetBeSl) {
                                onUpdatePaperPositionLevels(pos.id, {
                                  stopLoss: bePriceRounded,
                                });
                              } else if (action === 'reverse') {
                                onReversePaperPosition(pos.id);
                              } else if (action === 'close') {
                                onClosePaperPosition(pos.id);
                              }
                            }}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}

            {subTab === 'orders' &&
              (paperAccount.orders.length === 0 ? (
                <div className="rounded-xl border border-border bg-card p-5 text-center text-xs text-muted-foreground">
                  No pending paper orders. Place a Limit or Stop order in the Trade tab.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {paperAccount.orders.length > 1 && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={onCancelAllPaperOrders}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-destructive/35 bg-destructive/15 text-destructive hover:bg-destructive hover:text-destructive-foreground text-[11px] font-semibold transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                        <span>Cancel All Orders</span>
                      </button>
                    </div>
                  )}
                  {paperAccount.orders.map((ord) => {
                    const mark = currentPricesBySymbol[ord.symbol];
                    const precision = ord.price < 1 ? 5 : ord.price < 100 ? 3 : 2;
                    const isEditing =
                      editingTarget?.kind === 'order' && editingTarget.id === ord.id;
                    return (
                      <div
                        key={ord.id}
                        className="rounded-xl border border-border bg-card p-3 font-mono-tabular space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onSelectSymbol(ord.symbol)}
                              className="text-sm font-bold text-foreground hover:text-primary transition-colors cursor-pointer"
                            >
                              {ord.symbol}
                            </button>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                ord.side === 'Buy'
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : 'bg-rose-500/15 text-rose-400'
                              }`}
                            >
                              {ord.side} {ord.orderType}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => onCancelPaperOrder(ord.id)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-destructive/30 bg-destructive/15 text-destructive hover:bg-destructive hover:text-destructive-foreground text-[11px] font-semibold transition-colors cursor-pointer"
                          >
                            <X className="w-3 h-3" aria-hidden="true" />
                            <span>Cancel</span>
                          </button>
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-[11px]">
                          <div>
                            <span className="block text-[9.5px] text-muted-foreground">Qty</span>
                            <span className="text-foreground">{ord.qty.toFixed(ord.qty >= 100 ? 1 : 4)}</span>
                          </div>
                          <div>
                            <span className="block text-[9.5px] text-muted-foreground">Order Px</span>
                            <span className="text-foreground">{formatPrice(ord.price, precision)}</span>
                          </div>
                          <div className="text-right">
                            <span className="block text-[9.5px] text-muted-foreground">Mark</span>
                            <span className="text-muted-foreground">
                              {mark ? formatPrice(mark, precision) : '—'}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[11px] pt-1.5 border-t border-border/70">
                          <span className="text-muted-foreground">
                            TP:{' '}
                            <strong
                              className={
                                ord.takeProfit !== null ? 'text-emerald-400' : 'text-muted-foreground'
                              }
                            >
                              {ord.takeProfit !== null
                                ? formatPrice(ord.takeProfit, precision)
                                : 'Not set'}
                            </strong>
                          </span>
                          <span className="text-muted-foreground">
                            SL:{' '}
                            <strong
                              className={
                                ord.stopLoss !== null ? 'text-rose-400' : 'text-muted-foreground'
                              }
                            >
                              {ord.stopLoss !== null
                                ? formatPrice(ord.stopLoss, precision)
                                : 'Not set'}
                            </strong>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              if (isEditing) {
                                setEditingTarget(null);
                                setEditError(null);
                              } else {
                                setEditingTarget({ kind: 'order', id: ord.id });
                                setQtyInput(String(ord.qty));
                                setTpInput(
                                  ord.takeProfit !== null ? ord.takeProfit.toFixed(precision) : ''
                                );
                                setSlInput(
                                  ord.stopLoss !== null ? ord.stopLoss.toFixed(precision) : ''
                                );
                                setEditError(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 text-primary hover:underline text-[11px] font-semibold cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" aria-hidden="true" />
                            <span>Edit Qty / TP/SL</span>
                          </button>
                        </div>

                        <div className="text-[10px] text-muted-foreground pt-1.5 border-t border-border/60">
                          Created:{' '}
                          <span className="text-foreground/90">
                            {formatPaperTradeTimestamp(ord.createdAt, timezone)}
                          </span>
                        </div>

                        {isEditing && (
                          <div className="pt-2 border-t border-border space-y-2">
                            <label className="block space-y-0.5">
                              <span className="block text-[10px] text-primary">
                                Order Quantity (Qty)
                              </span>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                value={qtyInput}
                                onChange={(e) => {
                                  setQtyInput(e.target.value);
                                  setEditError(null);
                                }}
                                placeholder="Order quantity"
                                className="w-full bg-background border border-input focus:border-primary rounded-md px-2 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
                              />
                            </label>
                            <div className="grid grid-cols-2 gap-2">
                              <label className="space-y-0.5">
                                <span className="block text-[10px] text-emerald-400">
                                  TP ({ord.side === 'Buy' ? '>' : '<'}{' '}
                                  {formatPrice(ord.price, precision)})
                                </span>
                                <input
                                  type="number"
                                  step="any"
                                  value={tpInput}
                                  onChange={(e) => {
                                    setTpInput(e.target.value);
                                    setEditError(null);
                                  }}
                                  placeholder="None"
                                  className="w-full bg-background border border-input focus:border-emerald-500 rounded-md px-2 py-1.5 text-xs text-emerald-400 placeholder:text-muted-foreground/60 focus:outline-none"
                                />
                              </label>
                              <label className="space-y-0.5">
                                <span className="block text-[10px] text-rose-400">
                                  SL ({ord.side === 'Buy' ? '<' : '>'}{' '}
                                  {formatPrice(ord.price, precision)})
                                </span>
                                <input
                                  type="number"
                                  step="any"
                                  value={slInput}
                                  onChange={(e) => {
                                    setSlInput(e.target.value);
                                    setEditError(null);
                                  }}
                                  placeholder="None"
                                  className="w-full bg-background border border-input focus:border-rose-500 rounded-md px-2 py-1.5 text-xs text-rose-400 placeholder:text-muted-foreground/60 focus:outline-none"
                                />
                              </label>
                            </div>
                            {editError && (
                              <div className="text-[10.5px] text-destructive">{editError}</div>
                            )}
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTarget(null);
                                  setEditError(null);
                                }}
                                className="px-2.5 py-1 rounded-md border border-border bg-secondary/50 hover:bg-accent text-xs text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const rawQty = qtyInput.trim();
                                  const nextQty = rawQty === '' ? ord.qty : Number(rawQty);
                                  if (!Number.isFinite(nextQty) || nextQty <= 0) {
                                    setEditError('Enter a valid positive order quantity.');
                                    return;
                                  }
                                  const rawTp = tpInput.trim();
                                  const rawSl = slInput.trim();
                                  const nextTp = rawTp === '' ? null : Number(rawTp);
                                  const nextSl = rawSl === '' ? null : Number(rawSl);
                                  if (nextTp !== null) {
                                    if (!Number.isFinite(nextTp) || nextTp <= 0) {
                                      setEditError('Enter a valid Take Profit price.');
                                      return;
                                    }
                                    if (
                                      (ord.side === 'Buy' && nextTp <= ord.price) ||
                                      (ord.side === 'Sell' && nextTp >= ord.price)
                                    ) {
                                      setEditError(
                                        `TP must be ${ord.side === 'Buy' ? 'above' : 'below'} order price (${formatPrice(ord.price, precision)}).`
                                      );
                                      return;
                                    }
                                  }
                                  if (nextSl !== null) {
                                    if (!Number.isFinite(nextSl) || nextSl <= 0) {
                                      setEditError('Enter a valid Stop Loss price.');
                                      return;
                                    }
                                    if (
                                      (ord.side === 'Buy' && nextSl >= ord.price) ||
                                      (ord.side === 'Sell' && nextSl <= ord.price)
                                    ) {
                                      setEditError(
                                        `SL must be ${ord.side === 'Buy' ? 'below' : 'above'} order price (${formatPrice(ord.price, precision)}).`
                                      );
                                      return;
                                    }
                                  }
                                  onUpdatePaperOrderLevels(ord.id, {
                                    qty: nextQty,
                                    takeProfit: nextTp,
                                    stopLoss: nextSl,
                                  });
                                  setEditingTarget(null);
                                  setEditError(null);
                                }}
                                className="px-3 py-1 rounded-md bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold cursor-pointer transition-colors"
                              >
                                Save Order
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}

            {subTab === 'history' &&
              (paperAccount.history.length === 0 ? (
                <div className="rounded-xl border border-border bg-card p-5 text-center text-xs text-muted-foreground">
                  Closed paper trades and TP/SL executions will appear here.
                </div>
              ) : (
                <>
                  <PaperPnlStatsPanel
                    history={paperAccount.history}
                    unrealizedPnlUsd={paperEquity.unrealizedPnl}
                    startingBalanceUsd={paperAccount.startingBalanceUsd}
                    openPositionsCount={paperAccount.positions.length}
                    variant="mini"
                    testId="mobile-paper-history-mini-stats"
                  />
                  {paperAccount.history.map((item) => {
                  const precision = item.entryPrice < 1 ? 5 : item.entryPrice < 100 ? 3 : 2;
                  const lev = item.leverage && item.leverage > 0 ? item.leverage : 1;
                  const notional = item.entryPrice * item.qty;
                  const margin = notional / lev;
                  const roiPct = margin > 0 ? (item.pnlUsd / margin) * 100 : 0;
                  const createdTs = item.orderCreatedAt ?? item.openedAt;
                  const exitLabel = getPaperExitTimingLabel(item.reason);
                  const exitColorClass =
                    item.reason === 'take_profit'
                      ? 'text-emerald-400'
                      : item.reason === 'stop_loss'
                        ? 'text-rose-400'
                        : 'text-foreground/90';
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-border bg-card p-2.5 font-mono-tabular space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-foreground">
                            {item.symbol}{' '}
                            <span
                              className={item.side === 'Buy' ? 'text-emerald-400' : 'text-rose-400'}
                            >
                              {item.side === 'Buy' ? 'LONG' : 'SHORT'}
                            </span>
                            {item.leverage ? (
                              <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                                {item.leverage}x
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[10.5px] text-muted-foreground">
                            {formatPrice(item.entryPrice, precision)} →{' '}
                            {formatPrice(item.exitPrice, precision)} ·{' '}
                            <span className="uppercase">{item.reason.replace('_', ' ')}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right">
                            <div
                              className={`font-bold ${
                                item.pnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {item.pnlUsd >= 0 ? '+' : ''}${item.pnlUsd.toFixed(2)}
                            </div>
                            <div
                              className={`text-[10px] ${
                                roiPct >= 0 ? 'text-emerald-400/85' : 'text-rose-400/85'
                              }`}
                            >
                              {roiPct >= 0 ? '+' : ''}
                              {roiPct.toFixed(1)}%
                            </div>
                          </div>
                          {onSharePnl && (
                            <button
                              type="button"
                              title="Share PnL Snapshot"
                              aria-label={`Share PnL snapshot for closed ${item.symbol} trade`}
                              onClick={() =>
                                onSharePnl({
                                  symbol: item.symbol,
                                  side: item.side === 'Buy' ? 'long' : 'short',
                                  isOpen: false,
                                  accountLabel: 'Sentinel Paper',
                                  accountBadge: 'PAPER',
                                  leverage: lev,
                                  entryPrice: item.entryPrice,
                                  exitPrice: item.exitPrice,
                                  roiPct,
                                  pnlUsd: item.pnlUsd,
                                  openedAtMs: item.openedAt ?? null,
                                  closedAtMs: item.closedAt,
                                  closeReason: item.reason,
                                })
                              }
                              className="w-8 h-8 inline-flex items-center justify-center rounded-md bg-muted/60 border border-border text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer"
                            >
                              <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-muted-foreground pt-1.5 border-t border-border/60">
                        <span>
                          Created:{' '}
                          <span className="text-foreground/80">
                            {formatPaperTradeTimestamp(createdTs, timezone)}
                          </span>
                        </span>
                        <span>
                          Entered:{' '}
                          <span className="text-foreground/90">
                            {formatPaperTradeTimestamp(item.openedAt, timezone)}
                          </span>
                        </span>
                        <span className={exitColorClass}>
                          {exitLabel}: {formatPaperTradeTimestamp(item.closedAt, timezone)}
                        </span>
                      </div>
                    </div>
                  );
                })}
                </>
              ))}

            {subTab === 'overall_pnl' && (
              <PaperPnlStatsPanel
                history={paperAccount.history}
                unrealizedPnlUsd={paperEquity.unrealizedPnl}
                startingBalanceUsd={paperAccount.startingBalanceUsd}
                openPositionsCount={paperAccount.positions.length}
                variant="compact"
                testId="mobile-paper-pnl-stats-panel"
              />
            )}

          </>
        )}

        {subTab === 'replay' && (
              <div className="space-y-2.5">
                {replayPositions.length === 0 ? (
                  <div className="rounded-xl border border-border bg-card p-5 text-center text-xs text-muted-foreground">
                    No open Bar Replay positions.
                  </div>
                ) : (
                  replayPositions.map((pos) => {
                    const mark = currentPricesBySymbol[pos.symbol] ?? pos.entryPrice;
                    const { pnlUsdt, pnlPct } = computeUnrealizedPnl(pos, mark);
                    const precision = pos.entryPrice < 1 ? 5 : pos.entryPrice < 100 ? 3 : 2;
                    return (
                      <div
                        key={pos.id}
                        className="rounded-xl border border-border bg-card p-3 font-mono-tabular space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-foreground">
                            {pos.symbol}{' '}
                            <span
                              className={pos.side === 'long' ? 'text-emerald-400' : 'text-rose-400'}
                            >
                              {pos.side.toUpperCase()}
                            </span>
                          </span>
                          <LivePnlPulseBadge pnlUsd={pnlUsdt} roiPct={pnlPct} />
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                          <span>Entry {formatPrice(pos.entryPrice, precision)}</span>
                          <div className="flex items-center gap-1.5">
                            {onSharePnl && (
                              <button
                                type="button"
                                title="Share PnL Snapshot"
                                aria-label={`Share PnL snapshot for replay ${pos.symbol}`}
                                onClick={() =>
                                  onSharePnl({
                                    symbol: pos.symbol,
                                    side: pos.side,
                                    isOpen: true,
                                    accountLabel: 'Bar Replay',
                                    accountBadge: 'REPLAY',
                                    leverage: 1,
                                    entryPrice: pos.entryPrice,
                                    exitPrice: mark,
                                    roiPct: pnlPct,
                                    pnlUsd: pnlUsdt,
                                    openedAtMs: pos.openedAtTime * 1000,
                                  })
                                }
                                className="inline-flex items-center justify-center p-1 rounded-md bg-muted/60 border border-border text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer"
                              >
                                <Share2 className="w-3 h-3" aria-hidden="true" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onCloseReplayPosition(pos.id)}
                              className="px-2 py-0.5 rounded-md border border-destructive/30 bg-destructive/15 text-destructive hover:bg-destructive hover:text-destructive-foreground font-semibold transition-colors cursor-pointer"
                            >
                              Close
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}

                {replayClosedTrades.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Closed Replay Trades ({replayClosedTrades.length})
                    </div>
                    {replayClosedTrades.map((trade) => {
                      const precision = trade.entryPrice < 1 ? 5 : trade.entryPrice < 100 ? 3 : 2;
                      return (
                        <div
                          key={`${trade.id}-${trade.closedAtTime}`}
                          className="rounded-xl border border-border bg-card p-2.5 font-mono-tabular flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-foreground">
                              {trade.symbol}{' '}
                              <span
                                className={
                                  trade.side === 'long' ? 'text-emerald-400' : 'text-rose-400'
                                }
                              >
                                {trade.side.toUpperCase()}
                              </span>
                            </div>
                            <div className="text-[10.5px] text-muted-foreground">
                              {formatPrice(trade.entryPrice, precision)} →{' '}
                              {formatPrice(trade.exitPrice, precision)} ·{' '}
                              <span className="uppercase">{trade.reason.replace('_', ' ')}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`font-bold ${
                                trade.pnlUsdt >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {trade.pnlUsdt >= 0 ? '+' : ''}${trade.pnlUsdt.toFixed(2)} (
                              {trade.pnlPct >= 0 ? '+' : ''}
                              {trade.pnlPct.toFixed(1)}%)
                            </span>
                            {onSharePnl && (
                              <button
                                type="button"
                                title="Share PnL Snapshot"
                                aria-label={`Share PnL snapshot for closed replay ${trade.symbol}`}
                                onClick={() =>
                                  onSharePnl({
                                    symbol: trade.symbol,
                                    side: trade.side,
                                    isOpen: false,
                                    accountLabel: 'Bar Replay',
                                    accountBadge: 'REPLAY',
                                    leverage: 1,
                                    entryPrice: trade.entryPrice,
                                    exitPrice: trade.exitPrice,
                                    roiPct: trade.pnlPct,
                                    pnlUsd: trade.pnlUsdt,
                                    openedAtMs: trade.openedAtTime * 1000,
                                    closedAtMs: trade.closedAtTime * 1000,
                                    closeReason: trade.reason,
                                  })
                                }
                                className="w-8 h-8 inline-flex items-center justify-center rounded-md bg-muted/60 border border-border text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer"
                              >
                                <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
      </div>
    </div>
  );
});
