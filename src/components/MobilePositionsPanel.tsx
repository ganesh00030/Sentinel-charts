import { useEffect, useMemo, useRef, useState } from 'react';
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
  onCloseAllPaperPositions: (symbol: string) => void;
  onReversePaperPosition: (posId: string) => void;
  onUpdatePaperPositionLevels: (
    posId: string,
    patch: { takeProfit?: number | null; stopLoss?: number | null }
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
    patch: { takeProfit?: number | null; stopLoss?: number | null; positionIdx?: number }
  ) => Promise<void> | void;
  onOpenAuth?: () => void;
  onSharePnl?: (payload: PnlSnapshotPayload) => void;
}

export function MobilePositionsPanel({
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
      (subTab === 'replay' && nextMode === 'bybit') ||
      ((subTab === 'closed_pnl' || subTab === 'overall_pnl') && nextMode === 'paper')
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
    brokerMode === 'paper' &&
    (replayActive || replayPositions.length > 0 || replayClosedTrades.length > 0);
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
        ] as const)
      : ([
          { id: 'positions', label: `Positions (${paperAccount.positions.length})` },
          { id: 'orders', label: `Orders (${paperAccount.orders.length})` },
          { id: 'history', label: `History (${paperAccount.history.length})` },
          ...(showReplaySubTab
            ? [{ id: 'replay' as const, label: `Replay (${replayPositions.length})` }]
            : []),
        ] as const);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#04060d] text-[#e6eefc]">
      {/* Header & Account Equity Summary */}
      <div className="px-3.5 py-2.5 border-b border-[rgba(110,150,215,0.22)] bg-[#090f1e] shrink-0 space-y-2">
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
                  ? 'border-[#00e0ff]/35 bg-[#00e0ff]/10 text-[#00e0ff]'
                  : 'border-transparent hover:border-[rgba(110,150,215,0.28)] hover:bg-[#040914] text-[#e6eefc]'
              }`}
            >
              {brokerMode === 'bybit' ? (
                <BybitLogoIcon className="w-4 h-4 shrink-0" />
              ) : (
                <Layers className="w-4 h-4 text-[#00e0ff] shrink-0" aria-hidden="true" />
              )}
              <span className="font-sentinel text-xs font-bold tracking-wider uppercase truncate max-w-[140px]">
                {brokerMode === 'bybit' ? activeBybitName : 'Paper Trading'}
              </span>
              {brokerMode === 'bybit' && bybitStatus?.connected && (
                <span className="px-1 py-0.5 rounded bg-[#00e0ff]/15 text-[9px] font-mono-tabular font-bold uppercase text-[#00e0ff]">
                  {bybitEnvBadge}
                </span>
              )}
              {onBrokerModeChange && (
                <ChevronDown
                  className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                    brokerMenuOpen ? 'rotate-180' : ''
                  } ${brokerMode === 'bybit' ? 'text-[#00e0ff]' : 'text-[#93a7c8]'}`}
                  aria-hidden="true"
                />
              )}
            </button>

            {brokerMenuOpen && onBrokerModeChange && (
              <div
                role="menu"
                data-testid="mobile-broker-dropdown-menu"
                className="absolute left-0 top-full mt-1.5 z-50 w-64 rounded-lg bg-[#0d1528] border border-[rgba(110,150,215,0.34)] shadow-2xl overflow-hidden"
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
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md sentinel-grad-btn text-[11px] font-bold cursor-pointer"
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
                    ? 'border-[#ff4d6d] bg-[#ff4d6d]/18 text-[#ff4d6d]'
                    : 'border-[rgba(110,150,215,0.26)] bg-[#040914] text-[#93a7c8]'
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
                  className="inline-flex items-center justify-center p-1.5 rounded border border-[rgba(110,150,215,0.26)] bg-[#040914] text-[#93a7c8] hover:text-[#00e0ff] disabled:opacity-50 cursor-pointer"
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
          <div className="grid grid-cols-3 gap-1.5 bg-[#040914] border border-[rgba(110,150,215,0.18)] rounded-lg px-2.5 py-1.5 font-mono-tabular text-[11px]">
            <div>
              <div className="text-[9.5px] uppercase text-[#64779a]">Balance</div>
              <div className="font-semibold text-[#cbd5e1]">
                ${paperAccount.balanceUsd.toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-[9.5px] uppercase text-[#64779a]">Equity</div>
              <div className="font-bold text-[#e6eefc]">${paperEquity.equity.toFixed(2)}</div>
            </div>
            <div className="text-right">
              <div className="text-[9.5px] uppercase text-[#64779a]">Unrealized</div>
              <div
                className={`font-bold ${
                  paperEquity.unrealizedPnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                }`}
              >
                {paperEquity.unrealizedPnl >= 0 ? '+' : ''}${paperEquity.unrealizedPnl.toFixed(2)}
              </div>
            </div>
          </div>
        ) : (
          <div
            data-testid="mobile-bybit-balance-strip"
            className="grid grid-cols-3 gap-1.5 bg-[#040914] border border-[#00e0ff]/22 rounded-lg px-2.5 py-1.5 font-mono-tabular text-[11px]"
          >
            <div>
              <div className="text-[9.5px] uppercase text-[#64779a]">Wallet</div>
              <div className="font-semibold text-[#cbd5e1]">
                {bybitStatus?.connected && bybitDashboard ? `$${bybitWalletBalance.toFixed(2)}` : '—'}
              </div>
            </div>
            <div>
              <div className="text-[9.5px] uppercase text-[#64779a]">Equity</div>
              <div className="font-bold text-[#e6eefc]">
                {bybitStatus?.connected && bybitDashboard ? `$${bybitEquity.toFixed(2)}` : '—'}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[9.5px] uppercase text-[#64779a]">Unrealized</div>
              <div
                className={`font-bold ${
                  !bybitStatus?.connected || !bybitDashboard
                    ? 'text-[#64779a]'
                    : bybitUnrealizedPnl >= 0
                      ? 'text-[#00ff9d]'
                      : 'text-[#ff4d6d]'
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
          <div className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden min-w-0">
            {subTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  subTab === t.id
                    ? 'bg-[#00e0ff]/16 text-[#00e0ff] ring-1 ring-[#00e0ff]/45'
                    : 'text-[#93a7c8] bg-[#040914] border border-[rgba(110,150,215,0.16)]'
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
                className="rounded-lg border border-[#ff4d6d]/40 bg-[#ff4d6d]/10 px-3 py-2 text-xs text-[#ff4d6d]"
              >
                {bybitError}
              </div>
            )}

            {!user ? (
              <div className="rounded-xl border border-[rgba(110,150,215,0.18)] bg-[#090f1e]/80 p-5 text-center space-y-2.5">
                <Lock className="w-6 h-6 text-[#00e0ff] mx-auto" aria-hidden="true" />
                <div className="text-xs text-[#93a7c8]">
                  Sign in to view and manage your live Bybit V5 positions, orders, and executions.
                </div>
                {onOpenAuth && (
                  <button
                    type="button"
                    onClick={onOpenAuth}
                    className="px-3.5 py-1.5 rounded-lg bg-[#00e0ff] hover:bg-[#38bdf8] text-[#04060d] text-xs font-bold cursor-pointer"
                  >
                    Sign In
                  </button>
                )}
              </div>
            ) : !bybitStatus?.connected ? (
              <div className="rounded-xl border border-[rgba(110,150,215,0.18)] bg-[#090f1e]/80 p-5 text-center space-y-2.5">
                <KeyRound className="w-6 h-6 text-[#00e0ff] mx-auto" aria-hidden="true" />
                <div className="text-xs text-[#93a7c8]">
                  Connect your Bybit V5 API keys in the Trade tab to view live balances, open positions, and orders.
                </div>
                <button
                  type="button"
                  onClick={onOpenTradeTab}
                  className="px-3.5 py-1.5 rounded-lg bg-[#00e0ff] hover:bg-[#38bdf8] text-[#04060d] text-xs font-bold cursor-pointer"
                >
                  Connect Bybit API
                </button>
              </div>
            ) : (
              <>
                {subTab === 'positions' &&
                  (bybitPositions.length === 0 ? (
                    <div className="rounded-xl border border-[rgba(110,150,215,0.18)] bg-[#090f1e]/80 p-5 text-center space-y-2.5">
                      <Wallet className="w-6 h-6 text-[#64779a] mx-auto" aria-hidden="true" />
                      <div className="text-xs text-[#93a7c8]">
                        No open Bybit positions. Open the Trade tab to submit a live order.
                      </div>
                      <button
                        type="button"
                        onClick={onOpenTradeTab}
                        className="px-3.5 py-1.5 rounded-lg bg-[#00e0ff] hover:bg-[#38bdf8] text-[#04060d] text-xs font-bold cursor-pointer"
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
                            className="rounded-xl border border-[#00e0ff]/25 bg-[#090f1e] p-3 font-mono-tabular space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <button
                                  type="button"
                                  onClick={() => onSelectSymbol(pos.symbol)}
                                  className="text-sm font-bold text-[#e6eefc] hover:text-[#00e0ff] cursor-pointer"
                                >
                                  {pos.symbol}
                                </button>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    pos.side === 'Buy'
                                      ? 'bg-[#00ff9d]/14 text-[#00ff9d]'
                                      : 'bg-[#ff4d6d]/14 text-[#ff4d6d]'
                                  }`}
                                >
                                  {pos.side === 'Buy' ? 'LONG' : 'SHORT'} {pos.leverage}x
                                </span>
                              </div>
                              <LivePnlPulseBadge pnlUsd={livePos.pnlUsd} roiPct={livePos.roiPct} size="sm" />
                            </div>

                            <div className="grid grid-cols-3 gap-2 text-[11px]">
                              <div>
                                <span className="block text-[9.5px] text-[#64779a]">Size</span>
                                <span className="text-[#e6eefc]">
                                  {pos.size.toFixed(pos.size >= 100 ? 1 : 4)}
                                </span>
                              </div>
                              <div>
                                <span className="block text-[9.5px] text-[#64779a]">Entry</span>
                                <span className="text-[#cbd5e1]">
                                  {formatPrice(pos.avgPrice, precision)}
                                </span>
                              </div>
                              <div className="text-right">
                                <span className="block text-[9.5px] text-[#64779a]">Mark</span>
                                <span className="text-[#e6eefc]">{formatPrice(mark, precision)}</span>
                              </div>
                            </div>

                            <div className="grid grid-cols-3 gap-2 text-[11px] pt-1 border-t border-[rgba(110,150,215,0.12)]">
                              <div
                                title={`Breakeven price covering entry + exit fees (${formatCommissionRatePct(commissionRatePct)}/side)`}
                              >
                                <span className="block text-[9.5px] text-[#64779a]">BE</span>
                                <span
                                  data-testid={`mobile-bybit-be-${posKey}`}
                                  className="text-[#00e0ff] font-semibold"
                                >
                                  {formatPrice(feeMetrics.breakevenPrice, precision)}
                                </span>
                              </div>
                              <div
                                title={`Entry ${formatCommissionUsd(feeMetrics.entryCommissionUsd)} + Est. Exit ${formatCommissionUsd(feeMetrics.exitCommissionUsd)} @ ${formatCommissionRatePct(commissionRatePct)}/side`}
                              >
                                <span className="block text-[9.5px] text-[#64779a]">
                                  Comm ({formatCommissionRatePct(commissionRatePct)})
                                </span>
                                <span
                                  data-testid={`mobile-bybit-comm-${posKey}`}
                                  className="text-[#cbd5e1]"
                                >
                                  -{formatCommissionUsd(feeMetrics.totalCommissionUsd)}
                                </span>
                              </div>
                              <div className="text-right">
                                <span className="block text-[9.5px] text-[#64779a]">Liq</span>
                                <span className="text-[#93a7c8]">
                                  {pos.liqPrice ? formatPrice(pos.liqPrice, precision) : '—'}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center justify-between text-[11px] pt-1 border-t border-[rgba(110,150,215,0.14)]">
                              <span>
                                TP:{' '}
                                <strong
                                  className={
                                    pos.takeProfit !== null ? 'text-[#00ff9d]' : 'text-[#64779a]'
                                  }
                                >
                                  {pos.takeProfit !== null
                                    ? formatPrice(pos.takeProfit, precision)
                                    : 'Not set'}
                                </strong>
                              </span>
                              <span>
                                SL:{' '}
                                <strong
                                  className={
                                    pos.stopLoss !== null ? 'text-[#ff4d6d]' : 'text-[#64779a]'
                                  }
                                >
                                  {pos.stopLoss !== null
                                    ? formatPrice(pos.stopLoss, precision)
                                    : 'Not set'}
                                </strong>
                              </span>
                            </div>

                            {isEditing && onUpdateBybitPositionLevels && (
                              <div className="pt-2 border-t border-[rgba(110,150,215,0.16)] space-y-2">
                                <div className="grid grid-cols-2 gap-2">
                                  <label className="space-y-0.5">
                                    <span className="block text-[10px] text-[#00ff9d]">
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
                                      className="w-full bg-[#04060d] border border-[rgba(110,150,215,0.3)] focus:border-[#00ff9d] rounded px-2 py-1.5 text-xs text-[#00ff9d] focus:outline-none"
                                    />
                                  </label>
                                  <label className="space-y-0.5">
                                    <span className="block text-[10px] text-[#ff4d6d]">
                                      SL ({pos.side === 'Buy' ? '<' : '>'}{' '}
                                      {formatPrice(pos.avgPrice, precision)})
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
                                      className="w-full bg-[#04060d] border border-[rgba(110,150,215,0.3)] focus:border-[#ff4d6d] rounded px-2 py-1.5 text-xs text-[#ff4d6d] focus:outline-none"
                                    />
                                  </label>
                                </div>
                                {editError && (
                                  <div className="text-[10.5px] text-[#ff4d6d]">{editError}</div>
                                )}
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setEditingTarget(null);
                                      setEditError(null);
                                    }}
                                    className="px-2.5 py-1 rounded border border-[rgba(110,150,215,0.28)] text-xs text-[#93a7c8] cursor-pointer"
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
                                        const nextTp = rawTp === '' ? null : Number(rawTp);
                                        const nextSl = rawSl === '' ? null : Number(rawSl);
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
                                        setSavingBybitKey(posKey);
                                        try {
                                          await onUpdateBybitPositionLevels(pos.symbol, {
                                            takeProfit: nextTp,
                                            stopLoss: nextSl,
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
                                    className="px-3 py-1 rounded bg-[#00e0ff] hover:bg-[#38bdf8] text-[#04060d] text-xs font-bold disabled:opacity-50 cursor-pointer"
                                  >
                                    {isBusy ? 'Saving...' : 'Save TP/SL'}
                                  </button>
                                </div>
                              </div>
                            )}

                            <div className="flex items-center gap-2 pt-1">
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
                                        setEditError(null);
                                      }
                                    }}
                                    className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-md bg-[#00e0ff]/14 text-[#00e0ff] text-[11px] font-semibold cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3" aria-hidden="true" />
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
                                        ? 'bg-[#00e0ff] border-[#00e0ff] text-[#04060d]'
                                        : 'bg-[#00e0ff]/12 border-[#00e0ff]/35 text-[#00e0ff] hover:bg-[#00e0ff] hover:text-[#04060d]'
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
                                  className={`inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-md text-[11px] font-semibold disabled:opacity-50 transition-colors cursor-pointer ${
                                    pendingActionConfirm?.key === `bybit:${posKey}` &&
                                    pendingActionConfirm.action === 'close'
                                      ? 'bg-[#ff4d6d] text-white'
                                      : 'bg-[#ff4d6d]/20 text-[#ff4d6d]'
                                  }`}
                                >
                                  <X className="w-3 h-3" aria-hidden="true" />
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
                                  className="inline-flex items-center justify-center px-2.5 py-1.5 rounded-md bg-[#0c1326] border border-[rgba(110,150,215,0.28)] text-[#93a7c8] hover:text-[#00e0ff] hover:border-[#00e0ff] transition-colors cursor-pointer"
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
                    <div className="rounded-xl border border-[rgba(110,150,215,0.18)] bg-[#090f1e]/80 p-5 text-center text-xs text-[#93a7c8]">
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
                            className="rounded-xl border border-[#00e0ff]/25 bg-[#090f1e] p-3 font-mono-tabular space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <button
                                  type="button"
                                  onClick={() => onSelectSymbol(ord.symbol)}
                                  className="text-sm font-bold text-[#e6eefc] hover:text-[#00e0ff] cursor-pointer"
                                >
                                  {ord.symbol}
                                </button>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    ord.side === 'Buy'
                                      ? 'bg-[#00ff9d]/14 text-[#00ff9d]'
                                      : 'bg-[#ff4d6d]/14 text-[#ff4d6d]'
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
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#00e0ff]/14 text-[#00e0ff] text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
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
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#ff4d6d]/18 text-[#ff4d6d] text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                                  >
                                    <X className="w-3 h-3" aria-hidden="true" />
                                    <span>{isBusy ? 'Canceling...' : 'Cancel'}</span>
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="grid grid-cols-3 gap-2 text-[11px]">
                              <div>
                                <span className="block text-[9.5px] text-[#64779a]">Qty</span>
                                <span>{ord.qty.toFixed(ord.qty >= 100 ? 1 : 4)}</span>
                              </div>
                              <div>
                                <span className="block text-[9.5px] text-[#64779a]">Order Px</span>
                                <span>{formatPrice(ord.price, precision)}</span>
                              </div>
                              <div className="text-right">
                                <span className="block text-[9.5px] text-[#64779a]">Mark</span>
                                <span className="text-[#93a7c8]">
                                  {mark ? formatPrice(mark, precision) : '—'}
                                </span>
                              </div>
                            </div>

                            {isEditingBybitOrder && onAmendBybitOrder && (
                              <div className="pt-2 border-t border-[rgba(110,150,215,0.16)] space-y-2">
                                <label className="block space-y-0.5">
                                  <span className="block text-[10px] text-[#00e0ff]">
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
                                    className="w-full bg-[#04060d] border border-[rgba(110,150,215,0.3)] focus:border-[#00e0ff] rounded px-2 py-1.5 text-xs text-[#e6eefc] focus:outline-none"
                                  />
                                </label>
                                {editError && (
                                  <div className="text-[10.5px] text-[#ff4d6d]">{editError}</div>
                                )}
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setEditingTarget(null);
                                      setEditError(null);
                                    }}
                                    className="px-2.5 py-1 rounded border border-[rgba(110,150,215,0.28)] text-xs text-[#93a7c8] cursor-pointer"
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
                                    className="px-3 py-1 rounded bg-[#00e0ff] hover:bg-[#38bdf8] text-[#04060d] text-xs font-bold disabled:opacity-50 cursor-pointer"
                                  >
                                    {isBusy ? 'Saving...' : 'Save Qty'}
                                  </button>
                                </div>
                              </div>
                            )}

                            <div className="flex items-center justify-between text-[10.5px] pt-1 border-t border-[rgba(110,150,215,0.14)] text-[#93a7c8]">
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
                      <div className="rounded-lg border border-[rgba(110,150,215,0.18)] bg-[#090f1e] p-2">
                        <div className="text-[9px] uppercase text-[#7c90b0]">Open P&amp;L</div>
                        <div
                          className={`text-xs font-bold ${
                            bybitUnrealizedPnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                          }`}
                        >
                          {bybitUnrealizedPnl >= 0 ? '+' : '-'}$
                          {Math.abs(bybitUnrealizedPnl).toFixed(2)}
                        </div>
                      </div>
                      <div className="rounded-lg border border-[rgba(110,150,215,0.18)] bg-[#090f1e] p-2">
                        <div className="text-[9px] uppercase text-[#7c90b0]">Closed</div>
                        <div
                          className={`text-xs font-bold ${
                            bybitClosedStats.netPnlUsd >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                          }`}
                        >
                          {bybitClosedStats.netPnlUsd >= 0 ? '+' : '-'}$
                          {Math.abs(bybitClosedStats.netPnlUsd).toFixed(2)}
                        </div>
                      </div>
                      <div className="rounded-lg border border-[#00e0ff]/35 bg-[#090f1e] p-2">
                        <div className="text-[9px] uppercase text-[#00e0ff]">Overall</div>
                        <div
                          className={`text-xs font-bold ${
                            bybitUnrealizedPnl + bybitClosedStats.netPnlUsd >= 0
                              ? 'text-[#00ff9d]'
                              : 'text-[#ff4d6d]'
                          }`}
                        >
                          {bybitUnrealizedPnl + bybitClosedStats.netPnlUsd >= 0 ? '+' : '-'}$
                          {Math.abs(bybitUnrealizedPnl + bybitClosedStats.netPnlUsd).toFixed(2)}
                        </div>
                      </div>
                    </div>

                    {multiAccountOverallSummary.connectedCount > 1 && (
                      <div className="rounded-xl border border-[#00e0ff]/25 bg-[#090f1e] p-2.5 space-y-1.5 font-mono-tabular">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="font-sentinel font-bold uppercase tracking-wider text-[#00e0ff]">
                            Combined Both Accounts
                          </span>
                          <span
                            className={`font-bold ${
                              multiAccountOverallSummary.combinedOpenPnl >= 0
                                ? 'text-[#00ff9d]'
                                : 'text-[#ff4d6d]'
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
                              className={`text-left rounded-lg border px-2 py-1.5 cursor-pointer ${
                                acc.slot === activeBybitSlot
                                  ? 'border-[#00e0ff]/45 bg-[#00e0ff]/10'
                                  : 'border-[rgba(110,150,215,0.16)] bg-[#040812]'
                              }`}
                            >
                              <div className="text-[10px] font-semibold text-[#e6eefc] truncate">
                                {acc.name}
                              </div>
                              <div
                                className={`text-[11px] font-bold ${
                                  acc.openPnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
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
                      positions={bybitPositions}
                      closedPnl={bybitClosedPnl}
                      currentPricesBySymbol={currentPricesBySymbol}
                      fallbackTotalUpl={bybitDashboard?.wallet.totalPerpUPL ?? 0}
                      onSelectSymbol={onSelectSymbol}
                    />
                    {bybitClosedPnl.length === 0 ? (
                      <div className="rounded-xl border border-[rgba(110,150,215,0.18)] bg-[#090f1e]/80 p-5 text-center text-xs text-[#93a7c8]">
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
                            className="rounded-xl border border-[#00e0ff]/20 bg-[#090f1e] p-2.5 font-mono-tabular flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-[#e6eefc] flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onSelectSymbol(rec.symbol)}
                                  className="hover:text-[#00e0ff] cursor-pointer"
                                >
                                  {rec.symbol}
                                </button>
                                <span
                                  className={`px-1 py-0.5 rounded text-[9.5px] font-bold uppercase ${
                                    rec.side === 'Buy'
                                      ? 'bg-[#00ff9d]/12 text-[#00ff9d]'
                                      : 'bg-[#ff4d6d]/12 text-[#ff4d6d]'
                                  }`}
                                >
                                  {rec.side === 'Buy' ? 'LONG' : 'SHORT'} {rec.leverage}x
                                </span>
                              </div>
                              <div className="text-[10.5px] text-[#93a7c8] mt-0.5">
                                {formatPrice(rec.avgEntryPrice, precision)} →{' '}
                                {formatPrice(rec.avgExitPrice, precision)} · Qty{' '}
                                {rec.qty.toFixed(rec.qty >= 100 ? 1 : 4)}
                              </div>
                              {rec.updatedTime > 0 && (
                                <div className="text-[9.5px] text-[#64779a]">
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
                                    rec.closedPnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                                  }`}
                                >
                                  {rec.closedPnl >= 0 ? '+' : '-'}$
                                  {Math.abs(rec.closedPnl).toFixed(2)}
                                </div>
                                <div
                                  className={`text-[10px] ${
                                    roiPct >= 0 ? 'text-[#00ff9d]/85' : 'text-[#ff4d6d]/85'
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
                                  className="w-8 h-8 inline-flex items-center justify-center rounded-lg bg-[#0c1326] border border-[rgba(110,150,215,0.28)] text-[#93a7c8] hover:text-[#00e0ff] hover:border-[#00e0ff] transition-colors cursor-pointer"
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
                    <div className="rounded-xl border border-[rgba(110,150,215,0.18)] bg-[#090f1e]/80 p-5 text-center text-xs text-[#93a7c8]">
                      Recent Bybit execution fills will appear here.
                    </div>
                  ) : (
                    bybitExecutions.map((fill) => {
                      const precision = fill.execPrice < 1 ? 5 : fill.execPrice < 100 ? 3 : 2;
                      return (
                        <div
                          key={fill.execId}
                          className="rounded-xl border border-[rgba(110,150,215,0.18)] bg-[#090f1e] p-2.5 font-mono-tabular flex items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <div className="font-bold text-[#e6eefc]">
                              {fill.symbol}{' '}
                              <span
                                className={
                                  fill.side === 'Buy' ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                                }
                              >
                                {fill.side.toUpperCase()}
                              </span>
                            </div>
                            <div className="text-[10.5px] text-[#93a7c8]">
                              {fill.execQty.toFixed(fill.execQty >= 100 ? 1 : 4)} @{' '}
                              {formatPrice(fill.execPrice, precision)} · {fill.orderType ?? 'Trade'}
                            </div>
                          </div>
                          <div className="text-right text-[10.5px] text-[#93a7c8]">
                            <div>{new Date(fill.execTime).toLocaleTimeString()}</div>
                            <div
                              className={`text-[10px] font-semibold ${
                                fill.execPnl > 0
                                  ? 'text-[#00ff9d]'
                                  : fill.execPnl < 0
                                    ? 'text-[#ff4d6d]'
                                    : 'text-[#64779a]'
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
                <div className="rounded-xl border border-[rgba(110,150,215,0.18)] bg-[#090f1e]/80 p-5 text-center space-y-2.5">
                  <Wallet className="w-6 h-6 text-[#64779a] mx-auto" aria-hidden="true" />
                  <div className="text-xs text-[#93a7c8]">
                    No open positions yet. Open the Trade tab to place Market, Limit, or Stop orders with live TP/SL lines.
                  </div>
                  <button
                    type="button"
                    onClick={onOpenTradeTab}
                    className="px-3.5 py-1.5 rounded-lg sentinel-grad-btn text-xs font-bold cursor-pointer"
                  >
                    Open Trade Ticket
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <span className="text-[11px] font-mono-tabular text-[#93a7c8]">
                      {activeSymbol}: {activeSymbolPositionsCount} open
                    </span>
                    <button
                      type="button"
                      data-testid="mobile-close-all-positions-btn"
                      disabled={activeSymbolPositionsCount === 0}
                      onClick={() => onCloseAllPaperPositions(activeSymbol)}
                      aria-label={`Close all open ${activeSymbol} positions`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#ff4d6d]/18 border border-[#ff4d6d]/40 text-[#ff4d6d] hover:bg-[#ff4d6d] hover:text-white disabled:opacity-40 disabled:cursor-not-allowed text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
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
                        className="rounded-xl border border-[rgba(110,150,215,0.22)] bg-[#090f1e] p-3 font-mono-tabular space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <button
                              type="button"
                              onClick={() => onSelectSymbol(pos.symbol)}
                              className="text-sm font-bold text-[#e6eefc] hover:text-[#00e0ff] cursor-pointer"
                            >
                              {pos.symbol}
                            </button>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                pos.side === 'Buy'
                                  ? 'bg-[#00ff9d]/14 text-[#00ff9d]'
                                  : 'bg-[#ff4d6d]/14 text-[#ff4d6d]'
                              }`}
                            >
                              {pos.side === 'Buy' ? 'LONG' : 'SHORT'} {pos.leverage}x
                            </span>
                          </div>
                          <LivePnlPulseBadge pnlUsd={pnl} roiPct={pnlPct} size="sm" />
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-[11px]">
                          <div>
                            <span className="block text-[9.5px] text-[#64779a]">Qty</span>
                            <span className="text-[#e6eefc]">
                              {pos.qty.toFixed(pos.qty >= 100 ? 1 : 4)}
                            </span>
                          </div>
                          <div>
                            <span className="block text-[9.5px] text-[#64779a]">Entry</span>
                            <span className="text-[#cbd5e1]">
                              {formatPrice(pos.entryPrice, precision)}
                            </span>
                          </div>
                          <div className="text-right">
                            <span className="block text-[9.5px] text-[#64779a]">Mark</span>
                            <span className="text-[#e6eefc]">{formatPrice(mark, precision)}</span>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-[11px] pt-1 border-t border-[rgba(110,150,215,0.12)]">
                          <div
                            title={`Breakeven price covering entry + exit fees (${formatCommissionRatePct(commissionRatePct)}/side)`}
                          >
                            <span className="block text-[9.5px] text-[#64779a]">BE</span>
                            <span
                              data-testid={`mobile-paper-be-${pos.id}`}
                              className="text-[#00e0ff] font-semibold"
                            >
                              {formatPrice(feeMetrics.breakevenPrice, precision)}
                            </span>
                          </div>
                          <div
                            className="text-right"
                            title={`Entry ${formatCommissionUsd(feeMetrics.entryCommissionUsd)} + Est. Exit ${formatCommissionUsd(feeMetrics.exitCommissionUsd)} @ ${formatCommissionRatePct(commissionRatePct)}/side`}
                          >
                            <span className="block text-[9.5px] text-[#64779a]">
                              Comm ({formatCommissionRatePct(commissionRatePct)})
                            </span>
                            <span
                              data-testid={`mobile-paper-comm-${pos.id}`}
                              className="text-[#cbd5e1]"
                            >
                              -{formatCommissionUsd(feeMetrics.totalCommissionUsd)}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[11px] pt-1 border-t border-[rgba(110,150,215,0.14)]">
                          <span>
                            TP:{' '}
                            <strong
                              className={
                                pos.takeProfit !== null ? 'text-[#00ff9d]' : 'text-[#64779a]'
                              }
                            >
                              {pos.takeProfit !== null
                                ? formatPrice(pos.takeProfit, precision)
                                : 'Not set'}
                            </strong>
                          </span>
                          <span>
                            SL:{' '}
                            <strong
                              className={
                                pos.stopLoss !== null ? 'text-[#ff4d6d]' : 'text-[#64779a]'
                              }
                            >
                              {pos.stopLoss !== null
                                ? formatPrice(pos.stopLoss, precision)
                                : 'Not set'}
                            </strong>
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[10px] text-[#7c90b0] pt-1 border-t border-[rgba(110,150,215,0.1)]">
                          {pos.orderCreatedAt && pos.orderCreatedAt !== pos.openedAt && (
                            <span>
                              Created:{' '}
                              <span className="text-[#93a7c8]">
                                {formatPaperTradeTimestamp(pos.orderCreatedAt, timezone)}
                              </span>
                            </span>
                          )}
                          <span>
                            Entered:{' '}
                            <span className="text-[#cbd5e1]">
                              {formatPaperTradeTimestamp(pos.openedAt, timezone)}
                            </span>
                          </span>
                        </div>

                        {isEditing && (
                          <div className="pt-2 border-t border-[rgba(110,150,215,0.16)] space-y-2">
                            <div className="grid grid-cols-2 gap-2">
                              <label className="space-y-0.5">
                                <span className="block text-[10px] text-[#00ff9d]">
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
                                  className="w-full bg-[#04060d] border border-[rgba(110,150,215,0.3)] focus:border-[#00ff9d] rounded px-2 py-1.5 text-xs text-[#00ff9d] focus:outline-none"
                                />
                              </label>
                              <label className="space-y-0.5">
                                <span className="block text-[10px] text-[#ff4d6d]">
                                  SL ({pos.side === 'Buy' ? '<' : '>'}{' '}
                                  {formatPrice(pos.entryPrice, precision)})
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
                                  className="w-full bg-[#04060d] border border-[rgba(110,150,215,0.3)] focus:border-[#ff4d6d] rounded px-2 py-1.5 text-xs text-[#ff4d6d] focus:outline-none"
                                />
                              </label>
                            </div>
                            {editError && (
                              <div className="text-[10.5px] text-[#ff4d6d]">{editError}</div>
                            )}
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTarget(null);
                                  setEditError(null);
                                }}
                                className="px-2.5 py-1 rounded border border-[rgba(110,150,215,0.28)] text-xs text-[#93a7c8] cursor-pointer"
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
                                  onUpdatePaperPositionLevels(pos.id, {
                                    takeProfit: nextTp,
                                    stopLoss: nextSl,
                                  });
                                  setEditingTarget(null);
                                  setEditError(null);
                                }}
                                className="px-3 py-1 rounded bg-[#00e0ff] text-[#04060d] text-xs font-bold cursor-pointer"
                              >
                                Save TP/SL
                              </button>
                            </div>
                          </div>
                        )}

                        <div className="flex items-center gap-2 pt-1">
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
                                setEditError(null);
                              }
                            }}
                            className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-md bg-[#00e0ff]/14 text-[#00e0ff] text-[11px] font-semibold cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" aria-hidden="true" />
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
                                ? 'bg-[#00e0ff] border-[#00e0ff] text-[#04060d]'
                                : 'bg-[#00e0ff]/12 border-[#00e0ff]/35 text-[#00e0ff] hover:bg-[#00e0ff] hover:text-[#04060d]'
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
                            className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                              pendingActionConfirm?.key === `paper:${pos.id}` &&
                              pendingActionConfirm.action === 'reverse'
                                ? 'bg-[#00e0ff] text-[#04060d]'
                                : 'bg-[#162442] text-[#e6eefc]'
                            }`}
                          >
                            <ArrowLeftRight className="w-3 h-3" aria-hidden="true" />
                            <span>Rev</span>
                          </button>
                          <button
                            type="button"
                            aria-expanded={
                              pendingActionConfirm?.key === `paper:${pos.id}` &&
                              pendingActionConfirm.action === 'close'
                            }
                            onClick={() => toggleActionConfirm(`paper:${pos.id}`, 'close')}
                            className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                              pendingActionConfirm?.key === `paper:${pos.id}` &&
                              pendingActionConfirm.action === 'close'
                                ? 'bg-[#ff4d6d] text-white'
                                : 'bg-[#ff4d6d]/20 text-[#ff4d6d]'
                            }`}
                          >
                            <X className="w-3 h-3" aria-hidden="true" />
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
                              className="inline-flex items-center justify-center px-2.5 py-1.5 rounded-md bg-[#0c1326] border border-[rgba(110,150,215,0.28)] text-[#93a7c8] hover:text-[#00e0ff] hover:border-[#00e0ff] transition-colors cursor-pointer"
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
                <div className="rounded-xl border border-[rgba(110,150,215,0.18)] bg-[#090f1e]/80 p-5 text-center text-xs text-[#93a7c8]">
                  No pending paper orders. Place a Limit or Stop order in the Trade tab.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {paperAccount.orders.length > 1 && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={onCancelAllPaperOrders}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#ff4d6d]/18 text-[#ff4d6d] text-[11px] font-semibold cursor-pointer"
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
                        className="rounded-xl border border-[rgba(110,150,215,0.22)] bg-[#090f1e] p-3 font-mono-tabular space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onSelectSymbol(ord.symbol)}
                              className="text-sm font-bold text-[#e6eefc] hover:text-[#00e0ff] cursor-pointer"
                            >
                              {ord.symbol}
                            </button>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                ord.side === 'Buy'
                                  ? 'bg-[#00ff9d]/14 text-[#00ff9d]'
                                  : 'bg-[#ff4d6d]/14 text-[#ff4d6d]'
                              }`}
                            >
                              {ord.side} {ord.orderType}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => onCancelPaperOrder(ord.id)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#ff4d6d]/18 text-[#ff4d6d] text-[11px] font-semibold cursor-pointer"
                          >
                            <X className="w-3 h-3" aria-hidden="true" />
                            <span>Cancel</span>
                          </button>
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-[11px]">
                          <div>
                            <span className="block text-[9.5px] text-[#64779a]">Qty</span>
                            <span>{ord.qty.toFixed(ord.qty >= 100 ? 1 : 4)}</span>
                          </div>
                          <div>
                            <span className="block text-[9.5px] text-[#64779a]">Order Px</span>
                            <span>{formatPrice(ord.price, precision)}</span>
                          </div>
                          <div className="text-right">
                            <span className="block text-[9.5px] text-[#64779a]">Mark</span>
                            <span className="text-[#93a7c8]">
                              {mark ? formatPrice(mark, precision) : '—'}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[11px] pt-1 border-t border-[rgba(110,150,215,0.14)]">
                          <span>
                            TP:{' '}
                            <strong
                              className={
                                ord.takeProfit !== null ? 'text-[#00ff9d]' : 'text-[#64779a]'
                              }
                            >
                              {ord.takeProfit !== null
                                ? formatPrice(ord.takeProfit, precision)
                                : 'Not set'}
                            </strong>
                          </span>
                          <span>
                            SL:{' '}
                            <strong
                              className={
                                ord.stopLoss !== null ? 'text-[#ff4d6d]' : 'text-[#64779a]'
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
                            className="inline-flex items-center gap-1 text-[#00e0ff] text-[11px] font-semibold cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" aria-hidden="true" />
                            <span>Edit Qty / TP/SL</span>
                          </button>
                        </div>

                        <div className="text-[10px] text-[#7c90b0] pt-1 border-t border-[rgba(110,150,215,0.1)]">
                          Created:{' '}
                          <span className="text-[#cbd5e1]">
                            {formatPaperTradeTimestamp(ord.createdAt, timezone)}
                          </span>
                        </div>

                        {isEditing && (
                          <div className="pt-2 border-t border-[rgba(110,150,215,0.16)] space-y-2">
                            <label className="block space-y-0.5">
                              <span className="block text-[10px] text-[#00e0ff]">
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
                                className="w-full bg-[#04060d] border border-[rgba(110,150,215,0.3)] focus:border-[#00e0ff] rounded px-2 py-1.5 text-xs text-[#e6eefc] focus:outline-none"
                              />
                            </label>
                            <div className="grid grid-cols-2 gap-2">
                              <label className="space-y-0.5">
                                <span className="block text-[10px] text-[#00ff9d]">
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
                                  className="w-full bg-[#04060d] border border-[rgba(110,150,215,0.3)] focus:border-[#00ff9d] rounded px-2 py-1.5 text-xs text-[#00ff9d] focus:outline-none"
                                />
                              </label>
                              <label className="space-y-0.5">
                                <span className="block text-[10px] text-[#ff4d6d]">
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
                                  className="w-full bg-[#04060d] border border-[rgba(110,150,215,0.3)] focus:border-[#ff4d6d] rounded px-2 py-1.5 text-xs text-[#ff4d6d] focus:outline-none"
                                />
                              </label>
                            </div>
                            {editError && (
                              <div className="text-[10.5px] text-[#ff4d6d]">{editError}</div>
                            )}
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTarget(null);
                                  setEditError(null);
                                }}
                                className="px-2.5 py-1 rounded border border-[rgba(110,150,215,0.28)] text-xs text-[#93a7c8] cursor-pointer"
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
                                className="px-3 py-1 rounded bg-[#00e0ff] text-[#04060d] text-xs font-bold cursor-pointer"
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
                <div className="rounded-xl border border-[rgba(110,150,215,0.18)] bg-[#090f1e]/80 p-5 text-center text-xs text-[#93a7c8]">
                  Closed paper trades and TP/SL executions will appear here.
                </div>
              ) : (
                paperAccount.history.map((item) => {
                  const precision = item.entryPrice < 1 ? 5 : item.entryPrice < 100 ? 3 : 2;
                  const lev = item.leverage && item.leverage > 0 ? item.leverage : 1;
                  const notional = item.entryPrice * item.qty;
                  const margin = notional / lev;
                  const roiPct = margin > 0 ? (item.pnlUsd / margin) * 100 : 0;
                  const createdTs = item.orderCreatedAt ?? item.openedAt;
                  const exitLabel = getPaperExitTimingLabel(item.reason);
                  const exitColorClass =
                    item.reason === 'take_profit'
                      ? 'text-[#00ff9d]'
                      : item.reason === 'stop_loss'
                        ? 'text-[#ff4d6d]'
                        : 'text-[#cbd5e1]';
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-[rgba(110,150,215,0.18)] bg-[#090f1e] p-2.5 font-mono-tabular space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-[#e6eefc]">
                            {item.symbol}{' '}
                            <span
                              className={item.side === 'Buy' ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}
                            >
                              {item.side === 'Buy' ? 'LONG' : 'SHORT'}
                            </span>
                            {item.leverage ? (
                              <span className="ml-1 text-[10px] font-normal text-[#64779a]">
                                {item.leverage}x
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[10.5px] text-[#93a7c8]">
                            {formatPrice(item.entryPrice, precision)} →{' '}
                            {formatPrice(item.exitPrice, precision)} ·{' '}
                            <span className="uppercase">{item.reason.replace('_', ' ')}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right">
                            <div
                              className={`font-bold ${
                                item.pnlUsd >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                              }`}
                            >
                              {item.pnlUsd >= 0 ? '+' : ''}${item.pnlUsd.toFixed(2)}
                            </div>
                            <div
                              className={`text-[10px] ${
                                roiPct >= 0 ? 'text-[#00ff9d]/85' : 'text-[#ff4d6d]/85'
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
                              className="w-8 h-8 inline-flex items-center justify-center rounded-lg bg-[#0c1326] border border-[rgba(110,150,215,0.28)] text-[#93a7c8] hover:text-[#00e0ff] hover:border-[#00e0ff] transition-colors cursor-pointer"
                            >
                              <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-[#7c90b0] pt-1 border-t border-[rgba(110,150,215,0.12)]">
                        <span>
                          Created:{' '}
                          <span className="text-[#93a7c8]">
                            {formatPaperTradeTimestamp(createdTs, timezone)}
                          </span>
                        </span>
                        <span>
                          Entered:{' '}
                          <span className="text-[#cbd5e1]">
                            {formatPaperTradeTimestamp(item.openedAt, timezone)}
                          </span>
                        </span>
                        <span className={exitColorClass}>
                          {exitLabel}: {formatPaperTradeTimestamp(item.closedAt, timezone)}
                        </span>
                      </div>
                    </div>
                  );
                })
              ))}

            {subTab === 'replay' && (
              <div className="space-y-2.5">
                {replayPositions.length === 0 ? (
                  <div className="rounded-xl border border-[rgba(110,150,215,0.18)] bg-[#090f1e]/80 p-5 text-center text-xs text-[#93a7c8]">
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
                        className="rounded-xl border border-[rgba(110,150,215,0.22)] bg-[#090f1e] p-3 font-mono-tabular space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold">
                            {pos.symbol}{' '}
                            <span
                              className={pos.side === 'long' ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}
                            >
                              {pos.side.toUpperCase()}
                            </span>
                          </span>
                          <LivePnlPulseBadge pnlUsd={pnlUsdt} roiPct={pnlPct} />
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-[#93a7c8]">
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
                                className="inline-flex items-center justify-center p-1 rounded bg-[#0c1326] border border-[rgba(110,150,215,0.28)] text-[#93a7c8] hover:text-[#00e0ff] hover:border-[#00e0ff] transition-colors cursor-pointer"
                              >
                                <Share2 className="w-3 h-3" aria-hidden="true" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onCloseReplayPosition(pos.id)}
                              className="px-2 py-0.5 rounded bg-[#ff4d6d]/18 text-[#ff4d6d] font-semibold cursor-pointer"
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
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#7c90b0]">
                      Closed Replay Trades ({replayClosedTrades.length})
                    </div>
                    {replayClosedTrades.map((trade) => {
                      const precision = trade.entryPrice < 1 ? 5 : trade.entryPrice < 100 ? 3 : 2;
                      return (
                        <div
                          key={`${trade.id}-${trade.closedAtTime}`}
                          className="rounded-xl border border-[rgba(110,150,215,0.18)] bg-[#090f1e] p-2.5 font-mono-tabular flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-[#e6eefc]">
                              {trade.symbol}{' '}
                              <span
                                className={
                                  trade.side === 'long' ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                                }
                              >
                                {trade.side.toUpperCase()}
                              </span>
                            </div>
                            <div className="text-[10.5px] text-[#93a7c8]">
                              {formatPrice(trade.entryPrice, precision)} →{' '}
                              {formatPrice(trade.exitPrice, precision)} ·{' '}
                              <span className="uppercase">{trade.reason.replace('_', ' ')}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`font-bold ${
                                trade.pnlUsdt >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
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
                                className="w-8 h-8 inline-flex items-center justify-center rounded-lg bg-[#0c1326] border border-[rgba(110,150,215,0.28)] text-[#93a7c8] hover:text-[#00e0ff] hover:border-[#00e0ff] transition-colors cursor-pointer"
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
          </>
        )}
      </div>
    </div>
  );
}
