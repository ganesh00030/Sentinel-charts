import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Bell,
  ChevronDown,
  ChevronUp,
  Code2,
  KeyRound,
  Lock,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Share2,
  ShieldAlert,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  BYBIT_ACCOUNT_SLOTS,
  DEFAULT_BYBIT_ACCOUNT_NAMES,
  type AlertLogRecord,
  type BybitAccountSlot,
  type BybitKline,
  type BybitPerpInstrument,
  type BybitPosition,
  type BybitTradeDashboard,
  type BybitTradeStatus,
  type CustomIndicatorScript,
  type PaperAccountState,
  type ReplayClosedTrade,
  type ReplayPosition,
  type TradeBrokerMode,
  type UserProfile,
} from '../../shared/types';
import { DEFAULT_CUSTOM_SCRIPT_CODE, evaluateCustomIndicator } from '../chart/indicators';
import {
  estimateBybitTradeOpenedAt,
  type PnlSnapshotPayload,
} from '../chart/pnlSnapshotComposer';
import { computeUnrealizedPnl } from '../chart/replay';
import { formatPrice, resolveInstrumentPricePrecision } from '../lib/format';
import {
  computeBybitClosedPnlStats,
  computeClosedRecordRoiPct,
  computeLiveBybitPositionPnl,
  computeLiveBybitWalletSummary,
} from '../lib/bybitPnl';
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

export type BottomDrawerTab = 'paper' | 'alerts' | 'replay' | 'alert_logs' | 'scripts';

const BOTTOM_DRAWER_HEIGHT_KEY = 'sentinel_bottom_drawer_height_v1';
const DEFAULT_BOTTOM_DRAWER_HEIGHT = 310;
const MIN_BOTTOM_DRAWER_HEIGHT = 200;
const MAX_BOTTOM_DRAWER_HEIGHT = 580;

interface BottomWorkstationDrawerProps {
  open: boolean;
  activeTab: BottomDrawerTab;
  scripts: CustomIndicatorScript[];
  activeKlines: BybitKline[];
  alertLogs: AlertLogRecord[];
  activeAlertCount?: number;
  alertsPanelNode?: ReactNode;
  paperAccount?: PaperAccountState;
  timezone?: string;
  positions: ReplayPosition[];
  closedTrades: ReplayClosedTrade[];
  currentPricesBySymbol: Record<string, number>;
  replayStats: {
    realizedPnl: number;
    unrealizedPnl: number;
    equity: number;
    winRatePct: number;
    totalTrades: number;
  };
  onChangeTab: (tab: BottomDrawerTab) => void;
  onToggleOpen: () => void;
  onSelectSymbol?: (symbol: string) => void;
  onSaveScript: (script: { id?: string; name: string; sourceCode: string; enabled: boolean }) => void;
  onToggleScript: (id: string) => void;
  onDeleteScript: (id: string) => void;
  activeSymbol?: string;
  onClosePosition: (id: string) => void;
  onCancelPaperOrder?: (orderId: string) => void;
  onCancelAllPaperOrders?: () => void;
  onClosePaperPosition?: (posId: string) => void;
  onCloseAllPaperPositions?: (symbol: string) => void;
  onReversePaperPosition?: (posId: string) => void;
  onUpdatePaperPositionLevels?: (
    posId: string,
    patch: { takeProfit?: number | null; stopLoss?: number | null }
  ) => void;
  onUpdatePaperOrderLevels?: (
    orderId: string,
    patch: { qty?: number; price?: number; takeProfit?: number | null; stopLoss?: number | null }
  ) => void;
  onResetPaperAccount?: () => void;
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
  instrumentsBySymbol?: Map<string, BybitPerpInstrument>;
  onUpdateBybitPositionLevels?: (
    symbol: string,
    patch: { takeProfit?: number | null; stopLoss?: number | null; positionIdx?: number }
  ) => Promise<void> | void;
  onOpenTradePanel?: () => void;
  onOpenAuth?: () => void;
  onSharePnl?: (payload: PnlSnapshotPayload) => void;
}

export function BottomWorkstationDrawer({
  open,
  activeTab,
  scripts,
  activeKlines,
  alertLogs,
  activeAlertCount = 0,
  alertsPanelNode,
  paperAccount,
  timezone = 'UTC',
  positions,
  closedTrades,
  currentPricesBySymbol,
  replayStats,
  onChangeTab,
  onToggleOpen,
  onSelectSymbol,
  onSaveScript,
  onToggleScript,
  onDeleteScript,
  activeSymbol = '',
  onClosePosition,
  onCancelPaperOrder,
  onCancelAllPaperOrders,
  onClosePaperPosition,
  onCloseAllPaperPositions,
  onReversePaperPosition,
  onUpdatePaperPositionLevels,
  onUpdatePaperOrderLevels,
  onResetPaperAccount,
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
  instrumentsBySymbol,
  onUpdateBybitPositionLevels,
  onOpenTradePanel,
  onOpenAuth,
  onSharePnl,
}: BottomWorkstationDrawerProps) {
  const [selectedId, setSelectedId] = useState<string | null>(scripts[0]?.id ?? null);
  const [name, setName] = useState(scripts[0]?.name ?? 'EMA 9/21 Midline');
  const [code, setCode] = useState(scripts[0]?.sourceCode ?? DEFAULT_CUSTOM_SCRIPT_CODE);
  const [runFeedback, setRunFeedback] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [paperSubTab, setPaperSubTab] = useState<
    'positions' | 'orders' | 'overall_pnl' | 'closed_pnl' | 'history'
  >('positions');
  const [confirmResetPaper, setConfirmResetPaper] = useState(false);
  const [editingPaperTarget, setEditingPaperTarget] = useState<{
    kind: 'position' | 'order' | 'bybit_position' | 'bybit_order';
    id: string;
  } | null>(null);
  const [paperQtyInput, setPaperQtyInput] = useState('');
  const [paperTpInput, setPaperTpInput] = useState('');
  const [paperSlInput, setPaperSlInput] = useState('');
  const [paperTpSlError, setPaperTpSlError] = useState<string | null>(null);
  const [savingBybitActionKey, setSavingBybitActionKey] = useState<string | null>(null);
  const [brokerMenuOpen, setBrokerMenuOpen] = useState(false);
  const [brokerMenuPos, setBrokerMenuPos] = useState<{ left: number; bottom: number } | null>(null);
  const brokerTriggerRef = useRef<HTMLDivElement | null>(null);
  const brokerMenuRef = useRef<HTMLDivElement | null>(null);
  const [commissionRatePct, setCommissionRatePct] = useCommissionRatePct();
  const [pendingActionConfirm, setPendingActionConfirm] =
    useState<PendingPositionActionConfirm | null>(null);

  const toggleActionConfirm = (key: string, action: PositionConfirmActionKind) => {
    setPendingActionConfirm((prev) =>
      prev && prev.key === key && prev.action === action ? null : { key, action }
    );
  };

  useEffect(() => {
    setPendingActionConfirm(null);
  }, [paperSubTab, brokerMode, activeBybitSlot, activeTab]);

  useEffect(() => {
    if (!pendingActionConfirm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPendingActionConfirm(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingActionConfirm]);

  // Drag-resizable bottom drawer height
  const [drawerHeight, setDrawerHeight] = useState<number>(() => {
    try {
      const raw = Number(window.localStorage.getItem(BOTTOM_DRAWER_HEIGHT_KEY));
      if (Number.isFinite(raw) && raw >= MIN_BOTTOM_DRAWER_HEIGHT && raw <= MAX_BOTTOM_DRAWER_HEIGHT) {
        return raw;
      }
    } catch {
      // ignore
    }
    return DEFAULT_BOTTOM_DRAWER_HEIGHT;
  });
  const [isResizing, setIsResizing] = useState(false);
  const resizeStartRef = useRef<{ startY: number; startHeight: number } | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(BOTTOM_DRAWER_HEIGHT_KEY, String(Math.round(drawerHeight)));
    } catch {
      // ignore
    }
  }, [drawerHeight]);

  useEffect(() => {
    if (!isResizing) return;
    const handleMove = (e: PointerEvent) => {
      if (!resizeStartRef.current) return;
      const dy = resizeStartRef.current.startY - e.clientY;
      const maxAllowed = Math.min(MAX_BOTTOM_DRAWER_HEIGHT, Math.max(260, window.innerHeight - 200));
      const next = Math.max(
        MIN_BOTTOM_DRAWER_HEIGHT,
        Math.min(maxAllowed, resizeStartRef.current.startHeight + dy)
      );
      setDrawerHeight(next);
    };
    const handleUp = () => {
      setIsResizing(false);
      resizeStartRef.current = null;
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [isResizing]);

  const paperEquity = useMemo(() => {
    if (!paperAccount) return { equity: 10000, unrealizedPnl: 0 };
    const unrealizedPnl = paperAccount.positions.reduce((sum, pos) => {
      const mark = currentPricesBySymbol[pos.symbol] ?? pos.entryPrice;
      return sum + computePaperPositionPnl(pos, mark);
    }, 0);
    return {
      equity: paperAccount.balanceUsd + unrealizedPnl,
      unrealizedPnl,
    };
  }, [paperAccount, currentPricesBySymbol]);

  const paperRealizedPnl = useMemo(() => {
    if (!paperAccount) return 0;
    return paperAccount.history.reduce((sum, h) => sum + h.pnlUsd, 0);
  }, [paperAccount]);

  const paperPositionsCount = paperAccount?.positions.length ?? 0;
  const paperOrdersCount = paperAccount?.orders.length ?? 0;
  const paperTotalActive = paperPositionsCount + paperOrdersCount;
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
  const bybitTotalActive = bybitPositions.length + bybitOpenOrders.length;
  const liveBybitWalletSummary = useMemo(
    () => computeLiveBybitWalletSummary(bybitDashboard, currentPricesBySymbol),
    [bybitDashboard, currentPricesBySymbol]
  );
  const bybitClosedStats = useMemo(
    () => computeBybitClosedPnlStats(bybitClosedPnl),
    [bybitClosedPnl]
  );
  const bybitUnrealizedPnl = liveBybitWalletSummary.liveOpenPnl;
  const bybitLiveEquity = liveBybitWalletSummary.liveEquity;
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
        envBadge:
          slotStatus?.environment === 'demo'
            ? 'DEMO'
            : slotStatus?.environment === 'testnet' || slotStatus?.testnet
              ? 'TESTNET'
              : 'MAINNET',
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

  const activeSymbolPositionsCount = useMemo(() => {
    if (!paperAccount || !activeSymbol) return 0;
    return paperAccount.positions.filter((p) => p.symbol === activeSymbol).length;
  }, [paperAccount, activeSymbol]);

  useEffect(() => {
    if (!brokerMenuOpen) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !brokerMenuRef.current?.contains(target) &&
        !brokerTriggerRef.current?.contains(target)
      ) {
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

  const toggleBrokerMenu = () => {
    if (!onBrokerModeChange) return;
    if (brokerMenuOpen) {
      setBrokerMenuOpen(false);
      return;
    }
    const rect = brokerTriggerRef.current?.getBoundingClientRect();
    if (rect) {
      setBrokerMenuPos({
        left: Math.max(8, Math.min(rect.left, window.innerWidth - 268)),
        bottom: Math.max(40, window.innerHeight - rect.top + 6),
      });
    }
    setBrokerMenuOpen(true);
  };

  const selectBrokerFromMenu = (nextMode: TradeBrokerMode, slot?: BybitAccountSlot) => {
    if (nextMode === 'bybit' && slot) {
      onSelectBybitSlot?.(slot);
    }
    onBrokerModeChange?.(nextMode);
    setBrokerMenuOpen(false);
    setEditingPaperTarget(null);
    setPaperTpSlError(null);
    setConfirmResetPaper(false);
    if (nextMode === 'paper' && (paperSubTab === 'closed_pnl' || paperSubTab === 'overall_pnl')) {
      setPaperSubTab('positions');
    }
    if (activeTab !== 'paper') {
      onChangeTab('paper');
    }
    if (!open) {
      onToggleOpen();
    }
  };

  const selectScript = (s: CustomIndicatorScript) => {
    setSelectedId(s.id);
    setName(s.name);
    setCode(s.sourceCode);
    setRunFeedback(null);
    setRunError(null);
  };

  const handleNew = () => {
    setSelectedId(null);
    setName('Custom Indicator');
    setCode(DEFAULT_CUSTOM_SCRIPT_CODE);
    setRunFeedback(null);
    setRunError(null);
  };

  const handleValidateAndApply = () => {
    const res = evaluateCustomIndicator(code, activeKlines);
    if (res.error) {
      setRunError(res.error);
      setRunFeedback(null);
      return;
    }
    setRunError(null);
    setRunFeedback(`Compiled "${res.output?.name}" · ${res.output?.data.length ?? 0} plotted points`);
    onSaveScript({
      id: selectedId ?? undefined,
      name: name.trim() || res.output?.name || 'Custom Script',
      sourceCode: code,
      enabled: true,
    });
  };

  const handleTabClick = (tab: BottomDrawerTab) => {
    if (activeTab === tab && open) {
      onToggleOpen();
    } else {
      onChangeTab(tab);
      if (!open) onToggleOpen();
    }
  };

  return (
    <section
      aria-label="Bottom workstation drawer"
      className="relative border-t sentinel-bar shrink-0 flex flex-col"
    >
      {/* Vertical Top-Edge Resize Handle when Drawer is Open */}
      {open && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize bottom panel height"
          title="Drag to resize panel height (double-click to reset)"
          onPointerDown={(e) => {
            e.preventDefault();
            resizeStartRef.current = { startY: e.clientY, startHeight: drawerHeight };
            setIsResizing(true);
          }}
          onDoubleClick={() => setDrawerHeight(DEFAULT_BOTTOM_DRAWER_HEIGHT)}
          className={`absolute -top-1 left-0 right-0 h-2.5 z-20 cursor-row-resize flex items-center justify-center group ${
            isResizing ? 'bg-[#00e0ff]/20' : ''
          }`}
        >
          <span
            className={`h-[2px] w-14 rounded-full transition-colors ${
              isResizing
                ? 'bg-[#00e0ff]'
                : 'bg-transparent group-hover:bg-[#00e0ff]/75'
            }`}
          />
        </div>
      )}

      {/* Tab Bar */}
      <div className="h-9 px-3 flex items-center justify-between gap-2 shrink-0">
        <div
          role="tablist"
          aria-label="Bottom workstation panels"
          className="flex items-center gap-1 overflow-x-auto no-scrollbar"
        >
          <div
            ref={brokerTriggerRef}
            className={`inline-flex items-center rounded transition-colors whitespace-nowrap ${
              open && activeTab === 'paper'
                ? brokerMode === 'bybit'
                  ? 'bg-[#00e0ff]/12 text-[#00e0ff] ring-1 ring-[#00e0ff]/40'
                  : 'bg-[#00e0ff]/12 text-[#00e0ff] ring-1 ring-[#00e0ff]/35'
                : 'text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/55'
            }`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={open && activeTab === 'paper'}
              onClick={() => handleTabClick('paper')}
              className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              {brokerMode === 'bybit' ? (
                <BybitLogoIcon className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Wallet className="w-3.5 h-3.5 text-[#00e0ff]" aria-hidden="true" />
              )}
              <span>{brokerMode === 'bybit' ? activeBybitName : 'Paper Trading'}</span>
              <span className="font-mono-tabular text-[11px] text-[#64779a]">
                ({brokerMode === 'bybit' ? bybitTotalActive : paperTotalActive})
              </span>
              {brokerMode === 'paper' && paperPositionsCount > 0 && (
                <span
                  className={`font-mono-tabular text-[10.5px] font-semibold ${
                    paperEquity.unrealizedPnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                  }`}
                >
                  {paperEquity.unrealizedPnl >= 0 ? '+' : ''}${paperEquity.unrealizedPnl.toFixed(2)}
                </span>
              )}
              {brokerMode === 'bybit' && bybitStatus?.connected && bybitPositions.length > 0 && (
                <span
                  className={`font-mono-tabular text-[10.5px] font-semibold ${
                    bybitUnrealizedPnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                  }`}
                >
                  {bybitUnrealizedPnl >= 0 ? '+' : ''}${bybitUnrealizedPnl.toFixed(2)}
                </span>
              )}
            </button>
            {onBrokerModeChange && (
              <button
                type="button"
                data-testid="desktop-broker-dropdown-trigger"
                aria-label="Switch trading account"
                aria-haspopup="menu"
                aria-expanded={brokerMenuOpen}
                title="Switch trading account (Paper, Bybit 1k, Bybit 10k)"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleBrokerMenu();
                }}
                className="pr-2 pl-1 py-1 inline-flex items-center justify-center opacity-85 hover:opacity-100 cursor-pointer border-l border-current/20"
              >
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${brokerMenuOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
            )}
          </div>

          {brokerMenuOpen && brokerMenuPos && onBrokerModeChange && (
            <div
              ref={brokerMenuRef}
              role="menu"
              data-testid="desktop-broker-dropdown-menu"
              style={{ left: `${brokerMenuPos.left}px`, bottom: `${brokerMenuPos.bottom}px` }}
              className="fixed z-[90] w-64 rounded-lg bg-[#0d1424] border border-[rgba(110,150,215,0.35)] shadow-2xl overflow-hidden"
            >
              <BrokerAccountDropdownMenu
                brokerMode={brokerMode}
                activeBybitSlot={activeBybitSlot}
                bybitAccountNames={bybitAccountNames}
                bybitStatuses={bybitStatuses}
                bybitDashboards={bybitDashboards}
                testIdPrefix="desktop-broker"
                onSelectPaper={() => selectBrokerFromMenu('paper')}
                onSelectBybitSlot={(slot) => selectBrokerFromMenu('bybit', slot)}
                onRenameBybitAccount={onRenameBybitAccount}
              />
            </div>
          )}

          {alertsPanelNode && (
            <button
              type="button"
              role="tab"
              aria-selected={open && activeTab === 'alerts'}
              onClick={() => handleTabClick('alerts')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                open && activeTab === 'alerts'
                  ? 'bg-[#00e0ff]/12 text-[#00e0ff] ring-1 ring-[#00e0ff]/35'
                  : 'text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/55'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5 text-[#00e0ff]" aria-hidden="true" />
              <span>Alerts</span>
              <span className="font-mono-tabular text-[11px] text-[#64779a]">
                ({activeAlertCount})
              </span>
            </button>
          )}

          <button
            type="button"
            role="tab"
            aria-selected={open && activeTab === 'replay'}
            onClick={() => handleTabClick('replay')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              open && activeTab === 'replay'
                ? 'bg-[#00e0ff]/12 text-[#00e0ff] ring-1 ring-[#00e0ff]/35'
                : 'text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/55'
            }`}
          >
            <Activity className="w-3.5 h-3.5 text-[#00e0ff]" aria-hidden="true" />
            <span>Replay Positions</span>
            <span className="font-mono-tabular text-[11px] text-[#64779a]">({positions.length})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={open && activeTab === 'alert_logs'}
            onClick={() => handleTabClick('alert_logs')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              open && activeTab === 'alert_logs'
                ? 'bg-[#00e0ff]/12 text-[#00e0ff] ring-1 ring-[#00e0ff]/35'
                : 'text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/55'
            }`}
          >
            <Bell className="w-3.5 h-3.5 text-[#00ff9d]" aria-hidden="true" />
            <span>Alert Log</span>
            <span className="font-mono-tabular text-[11px] text-[#64779a]">({alertLogs.length})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={open && activeTab === 'scripts'}
            onClick={() => handleTabClick('scripts')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              open && activeTab === 'scripts'
                ? 'bg-[#00e0ff]/12 text-[#00e0ff] ring-1 ring-[#00e0ff]/35'
                : 'text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/55'
            }`}
          >
            <Code2 className="w-3.5 h-3.5 text-[#8b5cf6]" aria-hidden="true" />
            <span>Script Editor</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleOpen}
          aria-expanded={open}
          aria-label={open ? 'Collapse bottom drawer' : 'Expand bottom drawer'}
          className="text-[#93a7c8] hover:text-[#00e0ff] p-1 cursor-pointer shrink-0"
        >
          {open ? (
            <ChevronDown className="w-4 h-4" aria-hidden="true" />
          ) : (
            <ChevronUp className="w-4 h-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* ==================== TAB: PAPER TRADING (VELA BROKER PANEL) ==================== */}
      {open && activeTab === 'paper' && brokerMode === 'paper' && paperAccount && (
        <div
          style={{ height: `${drawerHeight}px` }}
          className="border-t border-[rgba(110,150,215,0.22)] flex flex-col min-h-0 bg-[#04060d]"
        >
          {/* Broker Account Summary & Sub-Tabs Strip */}
          <div className="px-3.5 py-1.5 border-b border-[rgba(110,150,215,0.22)] bg-[#090f1e]/95 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'positions', label: 'Positions', count: paperAccount.positions.length },
                  { id: 'orders', label: 'Orders', count: paperAccount.orders.length },
                  { id: 'history', label: 'History', count: paperAccount.history.length },
                ] as const
              ).map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => setPaperSubTab(sub.id)}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                    paperSubTab === sub.id
                      ? 'bg-[#00e0ff]/16 text-[#00e0ff] border border-[#00e0ff]/45'
                      : 'text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/60 border border-transparent'
                  }`}
                >
                  {sub.label}{' '}
                  <span className="font-mono-tabular opacity-80">({sub.count})</span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] font-mono-tabular">
              <span className="text-[#93a7c8]">
                Balance <strong className="text-[#e6eefc]">${paperAccount.balanceUsd.toFixed(2)}</strong>
              </span>
              <span className="text-[#93a7c8]">
                Equity <strong className="text-[#e6eefc]">${paperEquity.equity.toFixed(2)}</strong>
              </span>
              <span className="text-[#93a7c8]">
                Open P&amp;L{' '}
                <strong
                  className={
                    paperEquity.unrealizedPnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                  }
                >
                  {paperEquity.unrealizedPnl >= 0 ? '+' : ''}$
                  {paperEquity.unrealizedPnl.toFixed(2)}
                </strong>
              </span>
              <span className="text-[#93a7c8]">
                Realized{' '}
                <strong
                  className={paperRealizedPnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}
                >
                  {paperRealizedPnl >= 0 ? '+' : ''}${paperRealizedPnl.toFixed(2)}
                </strong>
              </span>

              <CommissionRateEditor
                ratePct={commissionRatePct}
                onChange={setCommissionRatePct}
                compact
                testIdPrefix="desktop-paper-commission-rate"
              />

              {paperAccount.orders.length > 0 && onCancelAllPaperOrders && (
                <button
                  type="button"
                  onClick={onCancelAllPaperOrders}
                  className="px-2 py-0.5 rounded bg-[#ff4d6d]/12 border border-[#ff4d6d]/40 text-[#ff4d6d] hover:bg-[#ff4d6d]/22 text-[10.5px] font-semibold cursor-pointer"
                >
                  Cancel All Orders
                </button>
              )}

              {onResetPaperAccount &&
                (confirmResetPaper ? (
                  <span className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        onResetPaperAccount();
                        setConfirmResetPaper(false);
                      }}
                      className="px-2 py-0.5 rounded bg-[#ff4d6d] text-white text-[10.5px] font-bold cursor-pointer"
                    >
                      Confirm Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmResetPaper(false)}
                      className="px-1.5 py-0.5 rounded bg-[#162442] text-[#cbd5e1] text-[10.5px] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmResetPaper(true)}
                    title="Reset paper account to $10,000"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0c1326] border border-[rgba(110,150,215,0.28)] text-[#93a7c8] hover:text-[#e6eefc] hover:border-[#00e0ff]/45 text-[10.5px] cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>Reset $10k</span>
                  </button>
                ))}
            </div>
          </div>

          {/* Paper Trading Table Body */}
          <div className="flex-1 overflow-auto min-h-0">
            {paperSubTab === 'positions' &&
              (paperAccount.positions.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#64779a]">
                  No open paper positions. Open the Trade panel on the right to place a Market, Limit, or Stop paper trade — lines and draggable TP/SL handles will appear directly on the chart.
                </div>
              ) : (
                <div className="flex flex-col">
                  {onCloseAllPaperPositions && activeSymbol && (
                    <div className="px-3.5 py-1.5 border-b border-[rgba(110,150,215,0.16)] bg-[#060a14] flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono-tabular text-[#93a7c8]">
                        Selected Symbol: <strong className="text-[#e6eefc]">{activeSymbol}</strong> ({activeSymbolPositionsCount} open)
                      </span>
                      <button
                        type="button"
                        data-testid="desktop-close-all-positions-btn"
                        disabled={activeSymbolPositionsCount === 0}
                        onClick={() => onCloseAllPaperPositions(activeSymbol)}
                        aria-label={`Close all open ${activeSymbol} positions`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#ff4d6d]/15 border border-[#ff4d6d]/40 text-[#ff4d6d] hover:bg-[#ff4d6d] hover:text-white disabled:opacity-40 disabled:cursor-not-allowed text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <X className="w-3 h-3" aria-hidden="true" />
                        <span>Close All Positions</span>
                      </button>
                    </div>
                  )}
                  <table className="w-full text-left border-collapse text-xs font-mono-tabular">
                  <thead className="sticky top-0 bg-[#090f1e] text-[10.5px] uppercase tracking-wider text-[#7c90b0] border-b border-[rgba(110,150,215,0.18)]">
                    <tr>
                      <th className="py-2 px-3.5">Symbol</th>
                      <th className="py-2 px-2">Side</th>
                      <th className="py-2 px-2 text-right">Qty</th>
                      <th className="py-2 px-2 text-right">Entry</th>
                      <th className="py-2 px-2 text-right">Mark</th>
                      <th className="py-2 px-2 text-right" title="Commission-adjusted Breakeven price">
                        BE
                      </th>
                      <th
                        className="py-2 px-2 text-right"
                        title={`Estimated round-trip commission (${formatCommissionRatePct(commissionRatePct)}/side)`}
                      >
                        Comm
                      </th>
                      <th className="py-2 px-2 text-right">TP</th>
                      <th className="py-2 px-2 text-right">SL</th>
                      <th className="py-2 px-2">Timing</th>
                      <th className="py-2 px-2 text-right">Unrealized P&amp;L</th>
                      <th className="py-2 px-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[rgba(110,150,215,0.12)]">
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
                      const isEditingPos =
                        editingPaperTarget?.kind === 'position' && editingPaperTarget.id === pos.id;
                      return (
                        <tr key={pos.id} className="hover:bg-[#090f1e]/80">
                          <td className="py-2 px-3.5">
                            <button
                              type="button"
                              onClick={() => onSelectSymbol?.(pos.symbol)}
                              className="font-bold text-[#e6eefc] hover:text-[#00e0ff] cursor-pointer"
                            >
                              {pos.symbol}
                            </button>
                            <span className="ml-1.5 text-[10px] text-[#64779a]">{pos.leverage}x</span>
                          </td>
                          <td className="py-2 px-2">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                pos.side === 'Buy'
                                  ? 'bg-[#00ff9d]/12 text-[#00ff9d]'
                                  : 'bg-[#ff4d6d]/12 text-[#ff4d6d]'
                              }`}
                            >
                              {pos.side === 'Buy' ? 'LONG' : 'SHORT'}
                            </span>
                          </td>
                          <td className="py-2 px-2 text-right text-[#e6eefc]">
                            {pos.qty.toFixed(pos.qty >= 100 ? 1 : 4)}
                          </td>
                          <td className="py-2 px-2 text-right text-[#cbd5e1]">
                            {formatPrice(pos.entryPrice, precision)}
                          </td>
                          <td className="py-2 px-2 text-right text-[#e6eefc]">
                            {formatPrice(mark, precision)}
                          </td>
                          <td
                            data-testid={`desktop-paper-be-${pos.id}`}
                            title={`Breakeven price covering entry + exit fees (${formatCommissionRatePct(commissionRatePct)}/side)`}
                            className="py-2 px-2 text-right text-[#00e0ff] font-semibold"
                          >
                            {formatPrice(feeMetrics.breakevenPrice, precision)}
                          </td>
                          <td
                            data-testid={`desktop-paper-comm-${pos.id}`}
                            title={`Entry ${formatCommissionUsd(feeMetrics.entryCommissionUsd)} + Est. Exit ${formatCommissionUsd(feeMetrics.exitCommissionUsd)} @ ${formatCommissionRatePct(commissionRatePct)}/side`}
                            className="py-2 px-2 text-right text-[#93a7c8]"
                          >
                            -{formatCommissionUsd(feeMetrics.totalCommissionUsd)}
                          </td>
                          <td className="py-2 px-2 text-right text-[#00ff9d]">
                            {isEditingPos ? (
                              <input
                                type="number"
                                step="any"
                                value={paperTpInput}
                                onChange={(e) => {
                                  setPaperTpInput(e.target.value);
                                  setPaperTpSlError(null);
                                }}
                                placeholder="TP"
                                aria-label={`Take profit for ${pos.symbol} position`}
                                className="w-24 bg-[#04060d] border border-[#00ff9d]/60 rounded px-1.5 py-0.5 text-right text-[11px] text-[#00ff9d] focus:outline-none"
                              />
                            ) : pos.takeProfit ? (
                              formatPrice(pos.takeProfit, precision)
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2 px-2 text-right text-[#ff4d6d]">
                            {isEditingPos ? (
                              <input
                                type="number"
                                step="any"
                                value={paperSlInput}
                                onChange={(e) => {
                                  setPaperSlInput(e.target.value);
                                  setPaperTpSlError(null);
                                }}
                                placeholder="SL"
                                aria-label={`Stop loss for ${pos.symbol} position`}
                                className="w-24 bg-[#04060d] border border-[#ff4d6d]/60 rounded px-1.5 py-0.5 text-right text-[11px] text-[#ff4d6d] focus:outline-none"
                              />
                            ) : pos.stopLoss ? (
                              formatPrice(pos.stopLoss, precision)
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2 px-2 text-[10.5px] leading-tight whitespace-nowrap text-[#93a7c8]">
                            {pos.orderCreatedAt && pos.orderCreatedAt !== pos.openedAt && (
                              <div>
                                <span className="text-[#64779a]">Created:</span>{' '}
                                {formatPaperTradeTimestamp(pos.orderCreatedAt, timezone)}
                              </div>
                            )}
                            <div>
                              <span className="text-[#64779a]">Entered:</span>{' '}
                              <span className="text-[#cbd5e1]">
                                {formatPaperTradeTimestamp(pos.openedAt, timezone)}
                              </span>
                            </div>
                          </td>
                          <td className="py-2 px-2 text-right">
                            <LivePnlPulseBadge pnlUsd={pnl} roiPct={pnlPct} />
                            {isEditingPos && paperTpSlError && (
                              <div className="text-[10px] text-[#ff4d6d] mt-0.5">{paperTpSlError}</div>
                            )}
                          </td>
                          <td className="py-2 px-3.5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {onUpdatePaperPositionLevels &&
                                (isEditingPos ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const rawTp = paperTpInput.trim();
                                        const rawSl = paperSlInput.trim();
                                        const nextTp = rawTp === '' ? null : Number(rawTp);
                                        const nextSl = rawSl === '' ? null : Number(rawSl);
                                        if (nextTp !== null) {
                                          if (!Number.isFinite(nextTp) || nextTp <= 0) {
                                            setPaperTpSlError('Invalid TP price');
                                            return;
                                          }
                                          if (
                                            (pos.side === 'Buy' && nextTp <= pos.entryPrice) ||
                                            (pos.side === 'Sell' && nextTp >= pos.entryPrice)
                                          ) {
                                            setPaperTpSlError(
                                              `TP must be ${pos.side === 'Buy' ? '>' : '<'} entry`
                                            );
                                            return;
                                          }
                                        }
                                        if (nextSl !== null) {
                                          if (!Number.isFinite(nextSl) || nextSl <= 0) {
                                            setPaperTpSlError('Invalid SL price');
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
                                            setPaperTpSlError(
                                              `SL must be ${pos.side === 'Buy' ? '<' : '>'} ${formatPrice(slRef, precision)}`
                                            );
                                            return;
                                          }
                                        }
                                        onUpdatePaperPositionLevels(pos.id, {
                                          takeProfit: nextTp,
                                          stopLoss: nextSl,
                                        });
                                        setEditingPaperTarget(null);
                                        setPaperTpSlError(null);
                                      }}
                                      className="px-2 py-0.5 rounded bg-[#00e0ff] text-[#04060d] text-[11px] font-bold cursor-pointer"
                                    >
                                      Save
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingPaperTarget(null);
                                        setPaperTpSlError(null);
                                      }}
                                      className="px-1.5 py-0.5 rounded border border-[rgba(110,150,215,0.28)] text-[#93a7c8] text-[11px] cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingPaperTarget({ kind: 'position', id: pos.id });
                                        setPaperTpInput(
                                          pos.takeProfit !== null ? pos.takeProfit.toFixed(precision) : ''
                                        );
                                        setPaperSlInput(
                                          pos.stopLoss !== null ? pos.stopLoss.toFixed(precision) : ''
                                        );
                                        setPaperTpSlError(null);
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#00e0ff]/12 text-[#00e0ff] hover:bg-[#00e0ff] hover:text-[#04060d] text-[11px] font-semibold cursor-pointer"
                                    >
                                      <Pencil className="w-2.5 h-2.5" aria-hidden="true" />
                                      <span>
                                        {pos.takeProfit !== null || pos.stopLoss !== null ? 'TP/SL' : '+TP/SL'}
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
                                      className={`px-2 py-0.5 rounded border disabled:opacity-40 disabled:cursor-not-allowed text-[11px] font-bold transition-colors cursor-pointer ${
                                        pendingActionConfirm?.key === `paper:${pos.id}` &&
                                        pendingActionConfirm.action === 'be'
                                          ? 'bg-[#00e0ff] border-[#00e0ff] text-[#04060d]'
                                          : 'bg-[#00e0ff]/12 border-[#00e0ff]/35 text-[#00e0ff] hover:bg-[#00e0ff] hover:text-[#04060d]'
                                      }`}
                                    >
                                      BE
                                    </button>
                                  </>
                                ))}
                              {onReversePaperPosition && (
                                <button
                                  type="button"
                                  aria-expanded={
                                    pendingActionConfirm?.key === `paper:${pos.id}` &&
                                    pendingActionConfirm.action === 'reverse'
                                  }
                                  onClick={() => toggleActionConfirm(`paper:${pos.id}`, 'reverse')}
                                  title="Reverse position at live price"
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                                    pendingActionConfirm?.key === `paper:${pos.id}` &&
                                    pendingActionConfirm.action === 'reverse'
                                      ? 'bg-[#00e0ff] text-[#04060d]'
                                      : 'bg-[#162442] text-[#00e0ff] hover:bg-[#00e0ff] hover:text-[#04060d]'
                                  }`}
                                >
                                  <ArrowLeftRight className="w-3 h-3" aria-hidden="true" />
                                  <span>Reverse</span>
                                </button>
                              )}
                              {onClosePaperPosition && (
                                <button
                                  type="button"
                                  aria-expanded={
                                    pendingActionConfirm?.key === `paper:${pos.id}` &&
                                    pendingActionConfirm.action === 'close'
                                  }
                                  onClick={() => toggleActionConfirm(`paper:${pos.id}`, 'close')}
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                                    pendingActionConfirm?.key === `paper:${pos.id}` &&
                                    pendingActionConfirm.action === 'close'
                                      ? 'bg-[#ff4d6d] text-white'
                                      : 'bg-[#ff4d6d]/18 text-[#ff4d6d] hover:bg-[#ff4d6d] hover:text-white'
                                  }`}
                                >
                                  <X className="w-3 h-3" aria-hidden="true" />
                                  <span>Close</span>
                                </button>
                              )}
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
                                  className="inline-flex items-center justify-center p-1 rounded bg-[#0c1326] border border-[rgba(110,150,215,0.28)] text-[#93a7c8] hover:text-[#00e0ff] hover:border-[#00e0ff] transition-colors cursor-pointer"
                                >
                                  <Share2 className="w-3 h-3" aria-hidden="true" />
                                </button>
                              )}
                            </div>
                            {pendingActionConfirm?.key === `paper:${pos.id}` && (
                              <div className="mt-1 flex justify-end">
                                <PositionActionConfirmSubBar
                                  variant="inline"
                                  action={pendingActionConfirm.action}
                                  testIdPrefix={`desktop-paper-confirm-${pos.symbol}`}
                                  detail={
                                    pendingActionConfirm.action === 'be'
                                      ? `@ ${formatPrice(bePriceRounded, precision)}`
                                      : pos.symbol
                                  }
                                  onCancel={() => setPendingActionConfirm(null)}
                                  onConfirm={() => {
                                    const action = pendingActionConfirm.action;
                                    setPendingActionConfirm(null);
                                    if (action === 'be' && onUpdatePaperPositionLevels && canSetBeSl) {
                                      onUpdatePaperPositionLevels(pos.id, {
                                        stopLoss: bePriceRounded,
                                      });
                                    } else if (action === 'reverse' && onReversePaperPosition) {
                                      onReversePaperPosition(pos.id);
                                    } else if (action === 'close' && onClosePaperPosition) {
                                      onClosePaperPosition(pos.id);
                                    }
                                  }}
                                />
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
              ))}

            {paperSubTab === 'orders' &&
              (paperAccount.orders.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#64779a]">
                  No pending paper orders. Place a Limit or Stop order in the Trade panel to see draggable order lines on the chart.
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs font-mono-tabular">
                  <thead className="sticky top-0 bg-[#090f1e] text-[10.5px] uppercase tracking-wider text-[#7c90b0] border-b border-[rgba(110,150,215,0.18)]">
                    <tr>
                      <th className="py-2 px-3.5">Symbol</th>
                      <th className="py-2 px-2">Type</th>
                      <th className="py-2 px-2 text-right">Qty</th>
                      <th className="py-2 px-2 text-right">Order Price</th>
                      <th className="py-2 px-2 text-right">Mark</th>
                      <th className="py-2 px-2 text-right">TP</th>
                      <th className="py-2 px-2 text-right">SL</th>
                      <th className="py-2 px-2">Created</th>
                      <th className="py-2 px-3.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[rgba(110,150,215,0.12)]">
                    {paperAccount.orders.map((ord) => {
                      const mark = currentPricesBySymbol[ord.symbol];
                      const precision = ord.price < 1 ? 5 : ord.price < 100 ? 3 : 2;
                      const isEditingOrd =
                        editingPaperTarget?.kind === 'order' && editingPaperTarget.id === ord.id;
                      return (
                        <tr key={ord.id} className="hover:bg-[#090f1e]/80">
                          <td className="py-2 px-3.5">
                            <button
                              type="button"
                              onClick={() => onSelectSymbol?.(ord.symbol)}
                              className="font-bold text-[#e6eefc] hover:text-[#00e0ff] cursor-pointer"
                            >
                              {ord.symbol}
                            </button>
                          </td>
                          <td className="py-2 px-2">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                ord.side === 'Buy'
                                  ? 'bg-[#00ff9d]/12 text-[#00ff9d]'
                                  : 'bg-[#ff4d6d]/12 text-[#ff4d6d]'
                              }`}
                            >
                              {ord.side} {ord.orderType}
                            </span>
                          </td>
                          <td className="py-2 px-2 text-right text-[#e6eefc]">
                            {isEditingOrd ? (
                              <input
                                type="number"
                                step="any"
                                min="0"
                                value={paperQtyInput}
                                onChange={(e) => {
                                  setPaperQtyInput(e.target.value);
                                  setPaperTpSlError(null);
                                }}
                                placeholder="Qty"
                                aria-label={`Order quantity for ${ord.symbol} order`}
                                className="w-24 bg-[#04060d] border border-[#00e0ff]/60 rounded px-1.5 py-0.5 text-right text-[11px] text-[#e6eefc] focus:outline-none"
                              />
                            ) : (
                              <span>{ord.qty.toFixed(ord.qty >= 100 ? 1 : 4)}</span>
                            )}
                          </td>
                          <td className="py-2 px-2 text-right text-[#e6eefc]">
                            {formatPrice(ord.price, precision)}
                          </td>
                          <td className="py-2 px-2 text-right text-[#93a7c8]">
                            {mark ? formatPrice(mark, precision) : '—'}
                          </td>
                          <td className="py-2 px-2 text-right text-[#00ff9d]">
                            {isEditingOrd ? (
                              <input
                                type="number"
                                step="any"
                                value={paperTpInput}
                                onChange={(e) => {
                                  setPaperTpInput(e.target.value);
                                  setPaperTpSlError(null);
                                }}
                                placeholder="TP"
                                aria-label={`Take profit for ${ord.symbol} order`}
                                className="w-24 bg-[#04060d] border border-[#00ff9d]/60 rounded px-1.5 py-0.5 text-right text-[11px] text-[#00ff9d] focus:outline-none"
                              />
                            ) : ord.takeProfit ? (
                              formatPrice(ord.takeProfit, precision)
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2 px-2 text-right text-[#ff4d6d]">
                            {isEditingOrd ? (
                              <input
                                type="number"
                                step="any"
                                value={paperSlInput}
                                onChange={(e) => {
                                  setPaperSlInput(e.target.value);
                                  setPaperTpSlError(null);
                                }}
                                placeholder="SL"
                                aria-label={`Stop loss for ${ord.symbol} order`}
                                className="w-24 bg-[#04060d] border border-[#ff4d6d]/60 rounded px-1.5 py-0.5 text-right text-[11px] text-[#ff4d6d] focus:outline-none"
                              />
                            ) : ord.stopLoss ? (
                              formatPrice(ord.stopLoss, precision)
                            ) : (
                              '—'
                            )}
                            {isEditingOrd && paperTpSlError && (
                              <div className="text-[10px] text-[#ff4d6d] mt-0.5">{paperTpSlError}</div>
                            )}
                          </td>
                          <td className="py-2 px-2 text-[10.5px] whitespace-nowrap text-[#93a7c8]">
                            {formatPaperTradeTimestamp(ord.createdAt, timezone)}
                          </td>
                          <td className="py-2 px-3.5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {onUpdatePaperOrderLevels &&
                                (isEditingOrd ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const rawQty = paperQtyInput.trim();
                                        const nextQty = rawQty === '' ? ord.qty : Number(rawQty);
                                        if (!Number.isFinite(nextQty) || nextQty <= 0) {
                                          setPaperTpSlError('Invalid order quantity');
                                          return;
                                        }
                                        const rawTp = paperTpInput.trim();
                                        const rawSl = paperSlInput.trim();
                                        const nextTp = rawTp === '' ? null : Number(rawTp);
                                        const nextSl = rawSl === '' ? null : Number(rawSl);
                                        if (nextTp !== null) {
                                          if (!Number.isFinite(nextTp) || nextTp <= 0) {
                                            setPaperTpSlError('Invalid TP price');
                                            return;
                                          }
                                          if (
                                            (ord.side === 'Buy' && nextTp <= ord.price) ||
                                            (ord.side === 'Sell' && nextTp >= ord.price)
                                          ) {
                                            setPaperTpSlError(
                                              `TP must be ${ord.side === 'Buy' ? '>' : '<'} order price`
                                            );
                                            return;
                                          }
                                        }
                                        if (nextSl !== null) {
                                          if (!Number.isFinite(nextSl) || nextSl <= 0) {
                                            setPaperTpSlError('Invalid SL price');
                                            return;
                                          }
                                          if (
                                            (ord.side === 'Buy' && nextSl >= ord.price) ||
                                            (ord.side === 'Sell' && nextSl <= ord.price)
                                          ) {
                                            setPaperTpSlError(
                                              `SL must be ${ord.side === 'Buy' ? '<' : '>'} order price`
                                            );
                                            return;
                                          }
                                        }
                                        onUpdatePaperOrderLevels(ord.id, {
                                          qty: nextQty,
                                          takeProfit: nextTp,
                                          stopLoss: nextSl,
                                        });
                                        setEditingPaperTarget(null);
                                        setPaperTpSlError(null);
                                      }}
                                      className="px-2 py-0.5 rounded bg-[#00e0ff] text-[#04060d] text-[11px] font-bold cursor-pointer"
                                    >
                                      Save
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingPaperTarget(null);
                                        setPaperTpSlError(null);
                                      }}
                                      className="px-1.5 py-0.5 rounded border border-[rgba(110,150,215,0.28)] text-[#93a7c8] text-[11px] cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingPaperTarget({ kind: 'order', id: ord.id });
                                      setPaperQtyInput(String(ord.qty));
                                      setPaperTpInput(
                                        ord.takeProfit !== null ? ord.takeProfit.toFixed(precision) : ''
                                      );
                                      setPaperSlInput(
                                        ord.stopLoss !== null ? ord.stopLoss.toFixed(precision) : ''
                                      );
                                      setPaperTpSlError(null);
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#00e0ff]/12 text-[#00e0ff] hover:bg-[#00e0ff] hover:text-[#04060d] text-[11px] font-semibold cursor-pointer"
                                  >
                                    <Pencil className="w-2.5 h-2.5" aria-hidden="true" />
                                    <span>Edit Qty / TP/SL</span>
                                  </button>
                                ))}
                              {onCancelPaperOrder && (
                                <button
                                  type="button"
                                  onClick={() => onCancelPaperOrder(ord.id)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#ff4d6d]/15 text-[#ff4d6d] hover:bg-[#ff4d6d] hover:text-white text-[11px] font-semibold cursor-pointer"
                                >
                                  <X className="w-3 h-3" aria-hidden="true" />
                                  <span>Cancel</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ))}

            {paperSubTab === 'history' &&
              (paperAccount.history.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#64779a]">
                  Closed paper trades and TP/SL executions will be logged here.
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs font-mono-tabular">
                  <thead className="sticky top-0 bg-[#090f1e] text-[10.5px] uppercase tracking-wider text-[#7c90b0] border-b border-[rgba(110,150,215,0.18)]">
                    <tr>
                      <th className="py-2 px-3.5">Symbol</th>
                      <th className="py-2 px-2">Side</th>
                      <th className="py-2 px-2 text-right">Qty</th>
                      <th className="py-2 px-2 text-right">Entry</th>
                      <th className="py-2 px-2 text-right">Exit</th>
                      <th className="py-2 px-2">Reason</th>
                      <th className="py-2 px-2">Timing</th>
                      <th className="py-2 px-3.5 text-right">Realized P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[rgba(110,150,215,0.12)]">
                    {paperAccount.history.map((item) => {
                      const precision = item.entryPrice < 1 ? 5 : item.entryPrice < 100 ? 3 : 2;
                      const lev = item.leverage && item.leverage > 0 ? item.leverage : 1;
                      const notional = item.entryPrice * item.qty;
                      const margin = notional / lev;
                      const pnlPct = margin > 0 ? (item.pnlUsd / margin) * 100 : 0;
                      const createdTs = item.orderCreatedAt ?? item.openedAt;
                      const exitLabel = getPaperExitTimingLabel(item.reason);
                      const exitColorClass =
                        item.reason === 'take_profit'
                          ? 'text-[#00ff9d]'
                          : item.reason === 'stop_loss'
                            ? 'text-[#ff4d6d]'
                            : 'text-[#cbd5e1]';
                      return (
                        <tr key={item.id} className="hover:bg-[#090f1e]/80">
                          <td className="py-2 px-3.5 font-bold text-[#e6eefc]">
                            {item.symbol}
                            {item.leverage ? (
                              <span className="ml-1.5 text-[10px] font-normal text-[#64779a]">
                                {item.leverage}x
                              </span>
                            ) : null}
                          </td>
                          <td className="py-2 px-2">
                            <span
                              className={`text-[10px] font-bold uppercase ${
                                item.side === 'Buy' ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                              }`}
                            >
                              {item.side === 'Buy' ? 'LONG' : 'SHORT'}
                            </span>
                          </td>
                          <td className="py-2 px-2 text-right text-[#cbd5e1]">
                            {item.qty.toFixed(item.qty >= 100 ? 1 : 4)}
                          </td>
                          <td className="py-2 px-2 text-right text-[#93a7c8]">
                            {formatPrice(item.entryPrice, precision)}
                          </td>
                          <td className="py-2 px-2 text-right text-[#e6eefc]">
                            {formatPrice(item.exitPrice, precision)}
                          </td>
                          <td className="py-2 px-2 text-[10.5px] uppercase text-[#7c90b0]">
                            {item.reason.replace('_', ' ')}
                          </td>
                          <td className="py-2 px-2 text-[10.5px] leading-snug whitespace-nowrap text-[#93a7c8]">
                            <div>
                              <span className="text-[#64779a]">Created:</span>{' '}
                              {formatPaperTradeTimestamp(createdTs, timezone)}
                            </div>
                            <div>
                              <span className="text-[#64779a]">Entered:</span>{' '}
                              <span className="text-[#cbd5e1]">
                                {formatPaperTradeTimestamp(item.openedAt, timezone)}
                              </span>
                            </div>
                            <div>
                              <span className={exitColorClass}>{exitLabel}:</span>{' '}
                              <span className={exitColorClass}>
                                {formatPaperTradeTimestamp(item.closedAt, timezone)}
                              </span>
                            </div>
                          </td>
                          <td
                            className={`py-2 px-3.5 text-right font-semibold ${
                              item.pnlUsd >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                            }`}
                          >
                            <div className="inline-flex items-center justify-end gap-2">
                              <span>
                                {item.pnlUsd >= 0 ? '+' : ''}${item.pnlUsd.toFixed(2)} (
                                {pnlPct >= 0 ? '+' : ''}
                                {pnlPct.toFixed(2)}%)
                              </span>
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
                                      roiPct: pnlPct,
                                      pnlUsd: item.pnlUsd,
                                      openedAtMs: item.openedAt ?? null,
                                      closedAtMs: item.closedAt,
                                      closeReason: item.reason,
                                    })
                                  }
                                  className="inline-flex items-center justify-center p-1 rounded bg-[#0c1326] border border-[rgba(110,150,215,0.28)] text-[#93a7c8] hover:text-[#00e0ff] hover:border-[#00e0ff] transition-colors cursor-pointer"
                                >
                                  <Share2 className="w-3 h-3" aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ))}
          </div>
        </div>
      )}

      {/* ==================== TAB: BYBIT TRADING (LIVE / DEMO / TESTNET API — READ-ONLY FUNDS) ==================== */}
      {open && activeTab === 'paper' && brokerMode === 'bybit' && (
        <div
          style={{ height: `${drawerHeight}px` }}
          className="border-t border-[rgba(110,150,215,0.22)] flex flex-col min-h-0 bg-[#04060d]"
        >
          {/* Bybit Read-Only Account Summary & Sub-Tabs Strip (strictly zero fund editing / reset controls) */}
          <div className="px-3.5 py-1.5 border-b border-[rgba(110,150,215,0.22)] bg-[#090f1e]/95 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'positions', label: 'Positions', count: bybitPositions.length },
                  { id: 'orders', label: 'Orders', count: bybitOpenOrders.length },
                  { id: 'overall_pnl', label: 'Overall P&L', count: null },
                  { id: 'closed_pnl', label: 'Closed PnL', count: bybitClosedPnl.length },
                  { id: 'history', label: 'History', count: bybitExecutions.length },
                ] as const
              ).map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  data-testid={`desktop-bybit-subtab-${sub.id}`}
                  onClick={() => setPaperSubTab(sub.id)}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                    paperSubTab === sub.id
                      ? 'bg-[#00e0ff]/16 text-[#00e0ff] border border-[#00e0ff]/45'
                      : 'text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/60 border border-transparent'
                  }`}
                >
                  {sub.label}
                  {sub.count !== null && (
                    <>
                      {' '}
                      <span className="font-mono-tabular opacity-80">({sub.count})</span>
                    </>
                  )}
                </button>
              ))}
              {bybitStatus?.connected && (
                <span className="ml-1 px-1.5 py-0.5 rounded bg-[#162442] text-[9.5px] font-semibold uppercase tracking-wide text-[#cbd5e1]">
                  {activeBybitName} · {bybitEnvBadge}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] font-mono-tabular">
              {bybitStatus?.connected && bybitDashboard && (
                <>
                  <span className="text-[#93a7c8]">
                    Wallet{' '}
                    <strong className="text-[#e6eefc]">
                      ${bybitDashboard.wallet.totalWalletBalance.toFixed(2)}
                    </strong>
                  </span>
                  <span className="text-[#93a7c8]">
                    Equity{' '}
                    <strong className="text-[#e6eefc]">
                      ${bybitLiveEquity.toFixed(2)}
                    </strong>
                  </span>
                  <span className="text-[#93a7c8]">
                    Available{' '}
                    <strong className="text-[#cbd5e1]">
                      ${bybitDashboard.wallet.totalAvailableBalance.toFixed(2)}
                    </strong>
                  </span>
                  <span className="text-[#93a7c8]">
                    Open P&amp;L{' '}
                    <strong
                      className={bybitUnrealizedPnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}
                    >
                      {bybitUnrealizedPnl >= 0 ? '+' : ''}${bybitUnrealizedPnl.toFixed(2)}
                    </strong>
                  </span>
                  {bybitClosedStats.totalTrades > 0 && (
                    <span className="text-[#93a7c8]">
                      Closed P&amp;L{' '}
                      <strong
                        className={
                          bybitClosedStats.netPnlUsd >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                        }
                      >
                        {bybitClosedStats.netPnlUsd >= 0 ? '+' : '-'}$
                        {Math.abs(bybitClosedStats.netPnlUsd).toFixed(2)}
                      </strong>
                    </span>
                  )}
                </>
              )}
              <CommissionRateEditor
                ratePct={commissionRatePct}
                onChange={setCommissionRatePct}
                compact
                testIdPrefix="desktop-bybit-commission-rate"
              />
              {user && bybitStatus?.connected && onRefreshBybit && (
                <button
                  type="button"
                  onClick={onRefreshBybit}
                  disabled={bybitLoading}
                  title="Refresh Bybit positions & wallet"
                  aria-label="Refresh Bybit account"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0c1326] border border-[rgba(110,150,215,0.28)] text-[#93a7c8] hover:text-[#00e0ff] hover:border-[#00e0ff]/45 text-[10.5px] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${bybitLoading ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Refresh</span>
                </button>
              )}
            </div>
          </div>

          {/* Bybit Table Body */}
          <div className="flex-1 overflow-auto min-h-0">
            {!user ? (
              <div className="p-6 text-center space-y-2.5">
                <Lock className="w-5 h-5 text-[#00e0ff] mx-auto" aria-hidden="true" />
                <div className="text-xs text-[#93a7c8]">
                  Sign in to view and manage your live Bybit V5 positions and orders.
                </div>
                {onOpenAuth && (
                  <button
                    type="button"
                    onClick={onOpenAuth}
                    className="px-3.5 py-1.5 rounded bg-[#00e0ff] hover:bg-[#38bdf8] text-[#04060d] text-xs font-semibold cursor-pointer"
                  >
                    Sign In / Create Account
                  </button>
                )}
              </div>
            ) : !bybitStatus?.connected ? (
              <div className="p-6 text-center space-y-2.5">
                <KeyRound className="w-5 h-5 text-[#00e0ff] mx-auto" aria-hidden="true" />
                <div className="text-xs text-[#93a7c8]">
                  Connect your Bybit V5 API Key &amp; Secret (Mainnet, Demo, or Testnet) in the Trade panel to see live positions here.
                </div>
                {bybitError && <div className="text-[11px] text-[#ff4d6d]">{bybitError}</div>}
                {onOpenTradePanel && (
                  <button
                    type="button"
                    onClick={onOpenTradePanel}
                    className="px-3.5 py-1.5 rounded bg-[#00e0ff] hover:bg-[#38bdf8] text-[#04060d] text-xs font-semibold cursor-pointer"
                  >
                    Open Bybit API Setup
                  </button>
                )}
              </div>
            ) : (
              <>
                {bybitError && (
                  <div className="px-3.5 py-1.5 bg-[#ff4d6d]/10 border-b border-[#ff4d6d]/35 text-[11px] text-[#ff4d6d]">
                    {bybitError}
                  </div>
                )}

                {paperSubTab === 'positions' &&
                  (bybitPositions.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[#64779a]">
                      No open Bybit positions on {activeBybitName} ({bybitEnvBadge}).
                    </div>
                  ) : (
                    <div>
                      <table className="w-full text-left border-collapse text-xs font-mono-tabular">
                        <thead className="sticky top-0 bg-[#090f1e] text-[10.5px] uppercase tracking-wider text-[#7c90b0] border-b border-[rgba(110,150,215,0.18)]">
                          <tr>
                            <th className="py-2 px-3.5">Symbol</th>
                            <th className="py-2 px-2">Side</th>
                            <th className="py-2 px-2 text-right">Qty</th>
                            <th className="py-2 px-2 text-right">Entry</th>
                            <th className="py-2 px-2 text-right">Mark</th>
                            <th className="py-2 px-2 text-right" title="Commission-adjusted Breakeven price">
                              BE
                            </th>
                            <th
                              className="py-2 px-2 text-right"
                              title={`Estimated round-trip commission (${formatCommissionRatePct(commissionRatePct)}/side)`}
                            >
                              Comm
                            </th>
                            <th className="py-2 px-2 text-right">Liq</th>
                            <th className="py-2 px-2 text-right">TP</th>
                            <th className="py-2 px-2 text-right">SL</th>
                            <th className="py-2 px-2 text-right">Unrealized P&amp;L</th>
                            <th className="py-2 px-3.5 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[rgba(110,150,215,0.12)]">
                          {bybitPositions.map((pos) => {
                            const posKey = `${pos.symbol}-${pos.side}`;
                            const livePos = computeLiveBybitPositionPnl(
                              pos,
                              currentPricesBySymbol[pos.symbol]
                            );
                            const mark = livePos.markPrice;
                            const inst = instrumentsBySymbol?.get(pos.symbol);
                            const fallbackPrecision =
                              pos.avgPrice < 1 ? 5 : pos.avgPrice < 100 ? 3 : 2;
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
                            const isEditingPos =
                              editingPaperTarget?.kind === 'bybit_position' &&
                              editingPaperTarget.id === posKey;
                            const isBusy = savingBybitActionKey === posKey;
                          return (
                            <tr key={posKey} className="hover:bg-[#090f1e]/80">
                              <td className="py-2 px-3.5">
                                <button
                                  type="button"
                                  onClick={() => onSelectSymbol?.(pos.symbol)}
                                  className="font-bold text-[#e6eefc] hover:text-[#00e0ff] cursor-pointer"
                                >
                                  {pos.symbol}
                                </button>
                                <span className="ml-1.5 text-[10px] text-[#64779a]">
                                  {pos.leverage}x
                                </span>
                              </td>
                              <td className="py-2 px-2">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    pos.side === 'Buy'
                                      ? 'bg-[#00ff9d]/12 text-[#00ff9d]'
                                      : 'bg-[#ff4d6d]/12 text-[#ff4d6d]'
                                  }`}
                                >
                                  {pos.side === 'Buy' ? 'LONG' : 'SHORT'}
                                </span>
                              </td>
                              <td className="py-2 px-2 text-right text-[#e6eefc]">
                                {pos.size.toFixed(pos.size >= 100 ? 1 : 4)}
                              </td>
                              <td className="py-2 px-2 text-right text-[#cbd5e1]">
                                {formatPrice(pos.avgPrice, precision)}
                              </td>
                              <td className="py-2 px-2 text-right text-[#e6eefc]">
                                {formatPrice(mark, precision)}
                              </td>
                              <td
                                data-testid={`desktop-bybit-be-${posKey}`}
                                title={`Breakeven price covering entry + exit fees (${formatCommissionRatePct(commissionRatePct)}/side)`}
                                className="py-2 px-2 text-right text-[#00e0ff] font-semibold"
                              >
                                {formatPrice(feeMetrics.breakevenPrice, precision)}
                              </td>
                              <td
                                data-testid={`desktop-bybit-comm-${posKey}`}
                                title={`Entry ${formatCommissionUsd(feeMetrics.entryCommissionUsd)} + Est. Exit ${formatCommissionUsd(feeMetrics.exitCommissionUsd)} @ ${formatCommissionRatePct(commissionRatePct)}/side`}
                                className="py-2 px-2 text-right text-[#93a7c8]"
                              >
                                -{formatCommissionUsd(feeMetrics.totalCommissionUsd)}
                              </td>
                              <td className="py-2 px-2 text-right text-[#93a7c8]">
                                {pos.liqPrice ? formatPrice(pos.liqPrice, precision) : '—'}
                              </td>
                              <td className="py-2 px-2 text-right text-[#00ff9d]">
                                {isEditingPos ? (
                                  <input
                                    type="number"
                                    step="any"
                                    value={paperTpInput}
                                    onChange={(e) => {
                                      setPaperTpInput(e.target.value);
                                      setPaperTpSlError(null);
                                    }}
                                    placeholder="TP"
                                    aria-label={`Bybit take profit for ${pos.symbol}`}
                                    className="w-24 bg-[#04060d] border border-[#00ff9d]/60 rounded px-1.5 py-0.5 text-right text-[11px] text-[#00ff9d] focus:outline-none"
                                  />
                                ) : pos.takeProfit ? (
                                  formatPrice(pos.takeProfit, precision)
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="py-2 px-2 text-right text-[#ff4d6d]">
                                {isEditingPos ? (
                                  <input
                                    type="number"
                                    step="any"
                                    value={paperSlInput}
                                    onChange={(e) => {
                                      setPaperSlInput(e.target.value);
                                      setPaperTpSlError(null);
                                    }}
                                    placeholder="SL"
                                    aria-label={`Bybit stop loss for ${pos.symbol}`}
                                    className="w-24 bg-[#04060d] border border-[#ff4d6d]/60 rounded px-1.5 py-0.5 text-right text-[11px] text-[#ff4d6d] focus:outline-none"
                                  />
                                ) : pos.stopLoss ? (
                                  formatPrice(pos.stopLoss, precision)
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="py-2 px-2 text-right">
                                <LivePnlPulseBadge pnlUsd={livePos.pnlUsd} roiPct={livePos.roiPct} />
                                {isEditingPos && paperTpSlError && (
                                  <div className="text-[10px] text-[#ff4d6d] mt-0.5">
                                    {paperTpSlError}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-3.5 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  {onUpdateBybitPositionLevels &&
                                    (isEditingPos ? (
                                      <>
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={async () => {
                                            const rawTp = paperTpInput.trim();
                                            const rawSl = paperSlInput.trim();
                                            const nextTp = rawTp === '' ? null : Number(rawTp);
                                            const nextSl = rawSl === '' ? null : Number(rawSl);
                                            if (
                                              nextTp !== null &&
                                              (!Number.isFinite(nextTp) || nextTp <= 0)
                                            ) {
                                              setPaperTpSlError('Invalid TP price');
                                              return;
                                            }
                                            if (
                                              nextSl !== null &&
                                              (!Number.isFinite(nextSl) || nextSl <= 0)
                                            ) {
                                              setPaperTpSlError('Invalid SL price');
                                              return;
                                            }
                                            setSavingBybitActionKey(posKey);
                                            try {
                                              await onUpdateBybitPositionLevels(pos.symbol, {
                                                takeProfit: nextTp,
                                                stopLoss: nextSl,
                                                ...(typeof pos.positionIdx === 'number'
                                                  ? { positionIdx: pos.positionIdx }
                                                  : {}),
                                              });
                                              setEditingPaperTarget(null);
                                              setPaperTpSlError(null);
                                            } catch (err) {
                                              setPaperTpSlError(
                                                err instanceof Error
                                                  ? err.message
                                                  : 'Failed to update TP/SL'
                                              );
                                            } finally {
                                              setSavingBybitActionKey(null);
                                            }
                                          }}
                                          className="px-2 py-0.5 rounded bg-[#00e0ff] hover:bg-[#38bdf8] text-[#04060d] text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                        >
                                          Save
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingPaperTarget(null);
                                            setPaperTpSlError(null);
                                          }}
                                          className="px-1.5 py-0.5 rounded border border-[rgba(110,150,215,0.28)] text-[#93a7c8] text-[11px] cursor-pointer"
                                        >
                                          Cancel
                                        </button>
                                      </>
                                    ) : (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingPaperTarget({
                                              kind: 'bybit_position',
                                              id: posKey,
                                            });
                                            setPaperTpInput(
                                              pos.takeProfit !== null
                                                ? pos.takeProfit.toFixed(precision)
                                                : ''
                                            );
                                            setPaperSlInput(
                                              pos.stopLoss !== null
                                                ? pos.stopLoss.toFixed(precision)
                                                : ''
                                            );
                                            setPaperTpSlError(null);
                                          }}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#00e0ff]/12 text-[#00e0ff] hover:bg-[#00e0ff] hover:text-[#04060d] text-[11px] font-semibold cursor-pointer"
                                        >
                                          <Pencil className="w-2.5 h-2.5" aria-hidden="true" />
                                          <span>
                                            {pos.takeProfit !== null || pos.stopLoss !== null
                                              ? 'TP/SL'
                                              : '+TP/SL'}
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
                                          onClick={() =>
                                            toggleActionConfirm(`bybit:${posKey}`, 'be')
                                          }
                                          className={`px-2 py-0.5 rounded border disabled:opacity-40 disabled:cursor-not-allowed text-[11px] font-bold transition-colors cursor-pointer ${
                                            pendingActionConfirm?.key === `bybit:${posKey}` &&
                                            pendingActionConfirm.action === 'be'
                                              ? 'bg-[#00e0ff] border-[#00e0ff] text-[#04060d]'
                                              : 'bg-[#00e0ff]/12 border-[#00e0ff]/35 text-[#00e0ff] hover:bg-[#00e0ff] hover:text-[#04060d]'
                                          }`}
                                        >
                                          BE
                                        </button>
                                      </>
                                    ))}
                                  {onCloseBybitPosition && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      aria-expanded={
                                        pendingActionConfirm?.key === `bybit:${posKey}` &&
                                        pendingActionConfirm.action === 'close'
                                      }
                                      onClick={() =>
                                        toggleActionConfirm(`bybit:${posKey}`, 'close')
                                      }
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                                        pendingActionConfirm?.key === `bybit:${posKey}` &&
                                        pendingActionConfirm.action === 'close'
                                          ? 'bg-[#ff4d6d] text-white'
                                          : 'bg-[#ff4d6d]/18 text-[#ff4d6d] hover:bg-[#ff4d6d] hover:text-white'
                                      }`}
                                    >
                                      <X className="w-3 h-3" aria-hidden="true" />
                                      <span>Close</span>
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
                                      className="inline-flex items-center justify-center p-1 rounded bg-[#0c1326] border border-[rgba(110,150,215,0.28)] text-[#93a7c8] hover:text-[#00e0ff] hover:border-[#00e0ff] transition-colors cursor-pointer"
                                    >
                                      <Share2 className="w-3 h-3" aria-hidden="true" />
                                    </button>
                                  )}
                                </div>
                                {pendingActionConfirm?.key === `bybit:${posKey}` && (
                                  <div className="mt-1 flex justify-end">
                                    <PositionActionConfirmSubBar
                                      variant="inline"
                                      action={pendingActionConfirm.action}
                                      busy={isBusy}
                                      testIdPrefix={`desktop-bybit-confirm-${pos.symbol}`}
                                      detail={
                                        pendingActionConfirm.action === 'be'
                                          ? `@ ${formatPrice(bePriceRounded, precision)}`
                                          : pos.symbol
                                      }
                                      onCancel={() => setPendingActionConfirm(null)}
                                      onConfirm={() => {
                                        const action = pendingActionConfirm.action;
                                        setPendingActionConfirm(null);
                                        if (
                                          action === 'be' &&
                                          onUpdateBybitPositionLevels &&
                                          canSetBeSl
                                        ) {
                                          void (async () => {
                                            setSavingBybitActionKey(posKey);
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
                                              setSavingBybitActionKey(null);
                                            }
                                          })();
                                        } else if (action === 'close' && onCloseBybitPosition) {
                                          void (async () => {
                                            setSavingBybitActionKey(posKey);
                                            try {
                                              await onCloseBybitPosition(pos);
                                            } finally {
                                              setSavingBybitActionKey(null);
                                            }
                                          })();
                                        }
                                      }}
                                    />
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                        </tbody>
                      </table>
                    </div>
                  ))}

                {paperSubTab === 'overall_pnl' && (
                  <div data-testid="desktop-bybit-overall-pnl-panel" className="divide-y divide-[rgba(110,150,215,0.16)]">
                    {/* Overall P&L Summary Strip */}
                    <div className="px-3.5 py-2.5 bg-[#060b17] space-y-2">
                      <div className="grid grid-cols-3 gap-2 font-mono-tabular">
                        <div className="rounded-lg border border-[rgba(110,150,215,0.18)] bg-[#040812] px-3 py-2">
                          <div className="text-[10px] uppercase tracking-wider text-[#7c90b0]">
                            {activeBybitName} Open P&amp;L
                          </div>
                          <div
                            className={`text-sm font-bold ${
                              bybitUnrealizedPnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                            }`}
                          >
                            {bybitUnrealizedPnl >= 0 ? '+' : '-'}$
                            {Math.abs(bybitUnrealizedPnl).toFixed(2)}
                          </div>
                        </div>
                        <div className="rounded-lg border border-[rgba(110,150,215,0.18)] bg-[#040812] px-3 py-2">
                          <div className="text-[10px] uppercase tracking-wider text-[#7c90b0]">
                            {activeBybitName} Closed P&amp;L
                          </div>
                          <div
                            className={`text-sm font-bold ${
                              bybitClosedStats.netPnlUsd >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                            }`}
                          >
                            {bybitClosedStats.netPnlUsd >= 0 ? '+' : '-'}$
                            {Math.abs(bybitClosedStats.netPnlUsd).toFixed(2)}
                          </div>
                        </div>
                        <div className="rounded-lg border border-[#00e0ff]/30 bg-[#040812] px-3 py-2">
                          <div className="text-[10px] uppercase tracking-wider text-[#00e0ff]">
                            {activeBybitName} Overall P&amp;L
                          </div>
                          <div
                            className={`text-sm font-bold ${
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
                        <div className="grid grid-cols-3 gap-2 font-mono-tabular">
                          {multiAccountOverallSummary.accounts.map((acc) => (
                            <button
                              key={acc.slot}
                              type="button"
                              onClick={() => onSelectBybitSlot?.(acc.slot)}
                              className={`text-left rounded-lg border px-2.5 py-1.5 transition-colors cursor-pointer ${
                                acc.slot === activeBybitSlot
                                  ? 'border-[#00e0ff]/45 bg-[#00e0ff]/10'
                                  : 'border-[rgba(110,150,215,0.16)] bg-[#040812] hover:border-[#00e0ff]/30'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1 text-[10px] text-[#93a7c8]">
                                <span className="font-semibold text-[#e6eefc] truncate">
                                  {acc.name}
                                </span>
                                <span className="text-[9px] text-[#7c90b0]">
                                  {acc.openPositionsCount} pos
                                </span>
                              </div>
                              <div
                                className={`text-xs font-bold ${
                                  acc.openPnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                                }`}
                              >
                                {acc.openPnl >= 0 ? '+' : '-'}${Math.abs(acc.openPnl).toFixed(2)}
                              </div>
                            </button>
                          ))}
                          <div className="rounded-lg border border-[#00e0ff]/35 bg-[#081226] px-2.5 py-1.5">
                            <div className="flex items-center justify-between text-[10px] text-[#00e0ff]">
                              <span className="font-semibold">Combined Both</span>
                              <span className="text-[9px] text-[#93a7c8]">
                                ${multiAccountOverallSummary.combinedEquity.toFixed(0)} eq
                              </span>
                            </div>
                            <div
                              className={`text-xs font-bold ${
                                multiAccountOverallSummary.combinedOpenPnl >= 0
                                  ? 'text-[#00ff9d]'
                                  : 'text-[#ff4d6d]'
                              }`}
                            >
                              {multiAccountOverallSummary.combinedOpenPnl >= 0 ? '+' : '-'}$
                              {Math.abs(multiAccountOverallSummary.combinedOpenPnl).toFixed(2)} live
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    <BybitPnlChart
                      mode="live"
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

                {paperSubTab === 'closed_pnl' && (
                  <div>
                    <BybitPnlChart
                      mode="closed"
                      positions={bybitPositions}
                      closedPnl={bybitClosedPnl}
                      currentPricesBySymbol={currentPricesBySymbol}
                      fallbackTotalUpl={bybitDashboard?.wallet.totalPerpUPL ?? 0}
                      onSelectSymbol={onSelectSymbol}
                    />
                    {bybitClosedPnl.length === 0 ? (
                      <div className="p-6 text-center text-xs text-[#64779a]">
                        No closed Bybit positions recorded on {bybitEnvBadge} yet.
                      </div>
                    ) : (
                      <table className="w-full text-left border-collapse text-xs font-mono-tabular">
                        <thead className="sticky top-0 bg-[#090f1e] text-[10.5px] uppercase tracking-wider text-[#7c90b0] border-b border-[rgba(110,150,215,0.18)]">
                          <tr>
                            <th className="py-2 px-3.5">Symbol</th>
                            <th className="py-2 px-2">Side</th>
                            <th className="py-2 px-2 text-right">Qty</th>
                            <th className="py-2 px-2 text-right">Avg Entry</th>
                            <th className="py-2 px-2 text-right">Avg Exit</th>
                            <th className="py-2 px-2 text-right">Closed Time</th>
                            <th className="py-2 px-3.5 text-right">Closed P&amp;L</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[rgba(110,150,215,0.12)]">
                          {bybitClosedPnl.map((rec) => {
                            const precision =
                              rec.avgEntryPrice < 1 ? 5 : rec.avgEntryPrice < 100 ? 3 : 2;
                            const roiPct = computeClosedRecordRoiPct(rec);
                            return (
                              <tr key={rec.id} className="hover:bg-[#090f1e]/80">
                                <td className="py-2 px-3.5">
                                  <button
                                    type="button"
                                    onClick={() => onSelectSymbol?.(rec.symbol)}
                                    className="font-bold text-[#e6eefc] hover:text-[#00e0ff] cursor-pointer"
                                  >
                                    {rec.symbol}
                                  </button>
                                  <span className="ml-1.5 text-[10px] text-[#64779a]">
                                    {rec.leverage}x
                                  </span>
                                </td>
                                <td className="py-2 px-2">
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                      rec.side === 'Buy'
                                        ? 'bg-[#00ff9d]/12 text-[#00ff9d]'
                                        : 'bg-[#ff4d6d]/12 text-[#ff4d6d]'
                                    }`}
                                  >
                                    {rec.side === 'Buy' ? 'LONG' : 'SHORT'}
                                  </span>
                                </td>
                                <td className="py-2 px-2 text-right text-[#cbd5e1]">
                                  {rec.qty.toFixed(rec.qty >= 100 ? 1 : 4)}
                                </td>
                                <td className="py-2 px-2 text-right text-[#93a7c8]">
                                  {formatPrice(rec.avgEntryPrice, precision)}
                                </td>
                                <td className="py-2 px-2 text-right text-[#e6eefc]">
                                  {formatPrice(rec.avgExitPrice, precision)}
                                </td>
                                <td className="py-2 px-2 text-right text-[10.5px] text-[#7c90b0]">
                                  {rec.updatedTime
                                    ? new Date(rec.updatedTime).toLocaleString([], {
                                        month: 'short',
                                        day: 'numeric',
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      })
                                    : '—'}
                                </td>
                                <td
                                  className={`py-2 px-3.5 text-right font-semibold ${
                                    rec.closedPnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                                  }`}
                                >
                                  <div className="inline-flex items-center justify-end gap-2">
                                    <span>
                                      {rec.closedPnl >= 0 ? '+' : '-'}$
                                      {Math.abs(rec.closedPnl).toFixed(2)}{' '}
                                      <span className="text-[10px] opacity-85">
                                        ({roiPct >= 0 ? '+' : ''}
                                        {roiPct.toFixed(1)}%)
                                      </span>
                                    </span>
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
                                        className="inline-flex items-center justify-center p-1 rounded bg-[#0c1326] border border-[rgba(110,150,215,0.28)] text-[#93a7c8] hover:text-[#00e0ff] hover:border-[#00e0ff] transition-colors cursor-pointer"
                                      >
                                        <Share2 className="w-3 h-3" aria-hidden="true" />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}

                {paperSubTab === 'orders' &&
                  (bybitOpenOrders.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[#64779a]">
                      No open Bybit orders on {bybitEnvBadge}.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-xs font-mono-tabular">
                      <thead className="sticky top-0 bg-[#090f1e] text-[10.5px] uppercase tracking-wider text-[#7c90b0] border-b border-[rgba(110,150,215,0.18)]">
                        <tr>
                          <th className="py-2 px-3.5">Symbol</th>
                          <th className="py-2 px-2">Type</th>
                          <th className="py-2 px-2 text-right">Qty</th>
                          <th className="py-2 px-2 text-right">Order Price</th>
                          <th className="py-2 px-2 text-right">Mark</th>
                          <th className="py-2 px-2 text-right">TP</th>
                          <th className="py-2 px-2 text-right">SL</th>
                          <th className="py-2 px-2">Status</th>
                          <th className="py-2 px-3.5 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[rgba(110,150,215,0.12)]">
                        {bybitOpenOrders.map((ord) => {
                          const mark = currentPricesBySymbol[ord.symbol];
                          const precision = ord.price < 0.01 ? 6 : ord.price < 1 ? 5 : ord.price < 100 ? 3 : 2;
                          const isBusy = savingBybitActionKey === ord.orderId;
                          const isEditingBybitOrd =
                            editingPaperTarget?.kind === 'bybit_order' &&
                            editingPaperTarget.id === ord.orderId;
                          return (
                            <tr key={ord.orderId} className="hover:bg-[#090f1e]/80">
                              <td className="py-2 px-3.5">
                                <button
                                  type="button"
                                  onClick={() => onSelectSymbol?.(ord.symbol)}
                                  className="font-bold text-[#e6eefc] hover:text-[#00e0ff] cursor-pointer"
                                >
                                  {ord.symbol}
                                </button>
                              </td>
                              <td className="py-2 px-2">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    ord.side === 'Buy'
                                      ? 'bg-[#00ff9d]/12 text-[#00ff9d]'
                                      : 'bg-[#ff4d6d]/12 text-[#ff4d6d]'
                                  }`}
                                >
                                  {ord.side} {ord.orderType}
                                </span>
                              </td>
                              <td className="py-2 px-2 text-right text-[#e6eefc]">
                                {isEditingBybitOrd ? (
                                  <input
                                    type="number"
                                    step="any"
                                    min="0"
                                    value={paperQtyInput}
                                    onChange={(e) => {
                                      setPaperQtyInput(e.target.value);
                                      setPaperTpSlError(null);
                                    }}
                                    placeholder="Qty"
                                    aria-label={`Bybit order quantity for ${ord.symbol}`}
                                    className="w-24 bg-[#04060d] border border-[#00e0ff]/60 rounded px-1.5 py-0.5 text-right text-[11px] text-[#e6eefc] focus:outline-none"
                                  />
                                ) : (
                                  <span>{ord.qty.toFixed(ord.qty >= 100 ? 1 : 4)}</span>
                                )}
                                {isEditingBybitOrd && paperTpSlError && (
                                  <div className="text-[10px] text-[#ff4d6d] mt-0.5">
                                    {paperTpSlError}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-2 text-right text-[#e6eefc]">
                                {formatPrice(ord.price, precision)}
                              </td>
                              <td className="py-2 px-2 text-right text-[#93a7c8]">
                                {mark ? formatPrice(mark, precision) : '—'}
                              </td>
                              <td className="py-2 px-2 text-right text-[#00ff9d]">
                                {ord.takeProfit ? formatPrice(ord.takeProfit, precision) : '—'}
                              </td>
                              <td className="py-2 px-2 text-right text-[#00e0ff]">
                                {ord.stopLoss ? formatPrice(ord.stopLoss, precision) : '—'}
                              </td>
                              <td className="py-2 px-2 text-[10.5px] text-[#93a7c8]">
                                {ord.orderStatus}
                              </td>
                              <td className="py-2 px-3.5 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  {onAmendBybitOrder &&
                                    (isEditingBybitOrd ? (
                                      <>
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={async () => {
                                            const rawQty = paperQtyInput.trim();
                                            const nextQty = Number(rawQty);
                                            if (!Number.isFinite(nextQty) || nextQty <= 0) {
                                              setPaperTpSlError('Invalid order quantity');
                                              return;
                                            }
                                            setSavingBybitActionKey(ord.orderId);
                                            try {
                                              await onAmendBybitOrder(ord.symbol, ord.orderId, {
                                                qty: nextQty,
                                              });
                                              setEditingPaperTarget(null);
                                              setPaperTpSlError(null);
                                            } catch (err) {
                                              setPaperTpSlError(
                                                err instanceof Error
                                                  ? err.message
                                                  : 'Failed to amend order quantity'
                                              );
                                            } finally {
                                              setSavingBybitActionKey(null);
                                            }
                                          }}
                                          className="px-2 py-0.5 rounded bg-[#00e0ff] hover:bg-[#38bdf8] text-[#04060d] text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                        >
                                          Save
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingPaperTarget(null);
                                            setPaperTpSlError(null);
                                          }}
                                          className="px-1.5 py-0.5 rounded border border-[rgba(110,150,215,0.28)] text-[#93a7c8] text-[11px] cursor-pointer"
                                        >
                                          Cancel
                                        </button>
                                      </>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => {
                                          setEditingPaperTarget({
                                            kind: 'bybit_order',
                                            id: ord.orderId,
                                          });
                                          setPaperQtyInput(String(ord.qty));
                                          setPaperTpSlError(null);
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#00e0ff]/12 text-[#00e0ff] hover:bg-[#00e0ff] hover:text-[#04060d] text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                      >
                                        <Pencil className="w-2.5 h-2.5" aria-hidden="true" />
                                        <span>Edit Qty</span>
                                      </button>
                                    ))}
                                  {onCancelBybitOrder && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={async () => {
                                        setSavingBybitActionKey(ord.orderId);
                                        try {
                                          await onCancelBybitOrder(ord.symbol, ord.orderId);
                                        } finally {
                                          setSavingBybitActionKey(null);
                                        }
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#ff4d6d]/15 text-[#ff4d6d] hover:bg-[#ff4d6d] hover:text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                    >
                                      <X className="w-3 h-3" aria-hidden="true" />
                                      <span>Cancel</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ))}

                {paperSubTab === 'history' &&
                  (bybitExecutions.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[#64779a]">
                      Recent Bybit executions on {bybitEnvBadge} will appear here.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-xs font-mono-tabular">
                      <thead className="sticky top-0 bg-[#090f1e] text-[10.5px] uppercase tracking-wider text-[#7c90b0] border-b border-[rgba(110,150,215,0.18)]">
                        <tr>
                          <th className="py-2 px-3.5">Symbol</th>
                          <th className="py-2 px-2">Side</th>
                          <th className="py-2 px-2">Type</th>
                          <th className="py-2 px-2 text-right">Qty</th>
                          <th className="py-2 px-2 text-right">Fill Price</th>
                          <th className="py-2 px-2 text-right">Exec P&amp;L</th>
                          <th className="py-2 px-3.5 text-right">Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[rgba(110,150,215,0.12)]">
                        {bybitExecutions.map((fill) => {
                          const precision =
                            fill.execPrice < 1 ? 5 : fill.execPrice < 100 ? 3 : 2;
                          return (
                            <tr key={fill.execId} className="hover:bg-[#090f1e]/80">
                              <td className="py-2 px-3.5 font-bold text-[#e6eefc]">
                                {fill.symbol}
                              </td>
                              <td className="py-2 px-2">
                                <span
                                  className={`text-[10px] font-bold uppercase ${
                                    fill.side === 'Buy' ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                                  }`}
                                >
                                  {fill.side === 'Buy' ? 'BUY' : 'SELL'}
                                </span>
                              </td>
                              <td className="py-2 px-2 text-[10.5px] text-[#93a7c8]">
                                {fill.orderType ?? fill.execType ?? 'Trade'}
                              </td>
                              <td className="py-2 px-2 text-right text-[#cbd5e1]">
                                {fill.execQty.toFixed(fill.execQty >= 100 ? 1 : 4)}
                              </td>
                              <td className="py-2 px-2 text-right text-[#e6eefc]">
                                {formatPrice(fill.execPrice, precision)}
                              </td>
                              <td
                                className={`py-2 px-2 text-right font-semibold ${
                                  fill.execPnl > 0
                                    ? 'text-[#00ff9d]'
                                    : fill.execPnl < 0
                                      ? 'text-[#ff4d6d]'
                                      : 'text-[#64779a]'
                                }`}
                              >
                                {fill.execPnl === 0
                                  ? '—'
                                  : `${fill.execPnl > 0 ? '+' : ''}$${fill.execPnl.toFixed(2)}`}
                              </td>
                              <td className="py-2 px-3.5 text-right text-[#7c90b0]">
                                {new Date(fill.execTime).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                  second: '2-digit',
                                })}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ))}
              </>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB: HORIZONTAL ALERTS PANEL ==================== */}
      {open && activeTab === 'alerts' && alertsPanelNode && (
        <div
          style={{ height: `${drawerHeight}px` }}
          className="border-t border-[rgba(110,150,215,0.22)] flex flex-col min-h-0 overflow-hidden bg-[#04060d]"
        >
          {alertsPanelNode}
        </div>
      )}

      {/* ==================== TAB: REPLAY POSITIONS ==================== */}
      {open && activeTab === 'replay' && (
        <div
          style={{ height: `${drawerHeight}px` }}
          className="border-t border-[rgba(110,150,215,0.22)] flex flex-col min-h-0 bg-[#04060d]"
        >
          {/* Paper Account Summary Strip */}
          <div className="px-3 py-1.5 border-b border-[rgba(110,150,215,0.22)] bg-[#090f1e]/90 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-mono-tabular">
            <span className="text-[#93a7c8]">
              Equity <strong className="text-[#e6eefc]">${replayStats.equity.toFixed(2)}</strong>
            </span>
            <span className="text-[#93a7c8]">
              Unrealized{' '}
              <strong className={replayStats.unrealizedPnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}>
                {replayStats.unrealizedPnl >= 0 ? '+' : ''}${replayStats.unrealizedPnl.toFixed(2)}
              </strong>
            </span>
            <span className="text-[#93a7c8]">
              Realized{' '}
              <strong className={replayStats.realizedPnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}>
                {replayStats.realizedPnl >= 0 ? '+' : ''}${replayStats.realizedPnl.toFixed(2)}
              </strong>
            </span>
            <span className="text-[#93a7c8]">
              Win Rate <strong className="text-[#e6eefc]">{replayStats.winRatePct.toFixed(0)}%</strong> ({replayStats.totalTrades})
            </span>
          </div>

          <div className="flex-1 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[rgba(110,150,215,0.22)] min-h-0 overflow-hidden">
            {/* Open Positions */}
            <div className="overflow-y-auto p-2.5">
              <div className="font-sentinel text-[11px] font-bold uppercase tracking-wider text-[#93a7c8] mb-1.5">
                Open Replay Positions ({positions.length})
              </div>
              {positions.length === 0 ? (
                <div className="text-xs text-[#64779a] py-4">
                  No open replay positions. Activate Replay mode to simulate Long/Short perpetual entries.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {positions.map((pos) => {
                    const mark = currentPricesBySymbol[pos.symbol] ?? pos.entryPrice;
                    const { pnlUsdt, pnlPct } = computeUnrealizedPnl(pos, mark);
                    return (
                      <div
                        key={pos.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded sentinel-card text-xs font-mono-tabular"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`font-sentinel font-bold uppercase ${
                              pos.side === 'long' ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                            }`}
                          >
                            {pos.side}
                          </span>
                          <span className="text-[#e6eefc] font-semibold">{pos.symbol}</span>
                          <span className="text-[#93a7c8]">${pos.sizeUsdt}</span>
                          <span className="text-[#64779a]">@{formatPrice(pos.entryPrice, 2)}</span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <LivePnlPulseBadge pnlUsd={pnlUsdt} roiPct={pnlPct} />
                          {onSharePnl && (
                            <button
                              type="button"
                              title="Share PnL Snapshot"
                              aria-label={`Share PnL snapshot for replay ${pos.symbol} position`}
                              onClick={() => {
                                const latestBarSec = activeKlines[activeKlines.length - 1]?.time ?? 0;
                                const durMs =
                                  latestBarSec > pos.openedAtTime
                                    ? (latestBarSec - pos.openedAtTime) * 1000
                                    : null;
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
                                  durationMs: durMs,
                                  openedAtMs: pos.openedAtTime * 1000,
                                });
                              }}
                              className="inline-flex items-center justify-center p-1 rounded bg-[#0c1326] border border-[rgba(110,150,215,0.28)] text-[#93a7c8] hover:text-[#00e0ff] hover:border-[#00e0ff] transition-colors cursor-pointer"
                            >
                              <Share2 className="w-3 h-3" aria-hidden="true" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onClosePosition(pos.id)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded bg-[#162442] text-[#e6eefc] hover:bg-[#ff4d6d] hover:text-white cursor-pointer"
                          >
                            <X className="w-3 h-3" aria-hidden="true" />
                            <span>Close</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Closed Trade Ledger */}
            <div className="overflow-y-auto p-2.5">
              <div className="font-sentinel text-[11px] font-bold uppercase tracking-wider text-[#93a7c8] mb-1.5">
                Closed Trade Ledger ({closedTrades.length})
              </div>
              {closedTrades.length === 0 ? (
                <div className="text-xs text-[#64779a] py-4">
                  Closed replay trades and SL/TP executions will appear here.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {closedTrades.map((trade) => (
                    <div
                      key={`${trade.id}-${trade.closedAtTime}`}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded sentinel-card text-xs font-mono-tabular"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`font-sentinel font-bold uppercase ${
                            trade.side === 'long' ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                          }`}
                        >
                          {trade.side}
                        </span>
                        <span className="text-[#e6eefc]">{trade.symbol}</span>
                        <span className="text-[#64779a] uppercase text-[10px]">{trade.reason.replace('_', ' ')}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className={trade.pnlUsdt >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}>
                          {trade.pnlUsdt >= 0 ? '+' : ''}${trade.pnlUsdt.toFixed(2)} ({trade.pnlPct >= 0 ? '+' : ''}
                          {trade.pnlPct.toFixed(2)}%)
                        </span>
                        {onSharePnl && (
                          <button
                            type="button"
                            title="Share PnL Snapshot"
                            aria-label={`Share PnL snapshot for closed replay ${trade.symbol} trade`}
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
                            className="inline-flex items-center justify-center p-1 rounded bg-[#0c1326] border border-[rgba(110,150,215,0.28)] text-[#93a7c8] hover:text-[#00e0ff] hover:border-[#00e0ff] transition-colors cursor-pointer"
                          >
                            <Share2 className="w-3 h-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB: ALERT LOG ==================== */}
      {open && activeTab === 'alert_logs' && (
        <div
          style={{ height: `${drawerHeight}px` }}
          className="border-t border-[rgba(110,150,215,0.22)] overflow-y-auto bg-[#04060d] divide-y divide-[rgba(110,150,215,0.14)]"
        >
          {alertLogs.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#64779a]">
              No triggered alerts yet. Create an SMC Sentinel or Price alert and click Play to test live delivery.
            </div>
          ) : (
            alertLogs.map((log) => (
              <div
                key={log.id}
                className="px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-[#090f1e]/80"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-sentinel font-bold tracking-wide text-[#00e0ff] shrink-0">
                    {log.symbol}
                  </span>
                  <span className="text-[#e6eefc] truncate">{log.message}</span>
                </div>
                <div className="flex items-center gap-3 text-[11px] font-mono-tabular text-[#93a7c8] shrink-0">
                  <span>@{formatPrice(log.triggerPrice, 2)}</span>
                  <span className="text-[#64779a]">{log.deliveredChannels.join(', ')}</span>
                  <span>
                    {new Date(log.triggeredAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* ==================== TAB: SCRIPT EDITOR ==================== */}
      {open && activeTab === 'scripts' && (
        <div
          style={{ height: `${drawerHeight}px` }}
          className="border-t border-[rgba(110,150,215,0.22)] grid grid-cols-1 md:grid-cols-[220px_1fr] min-h-0"
        >
          <div className="border-b md:border-b-0 md:border-r border-[rgba(110,150,215,0.22)] flex flex-col min-h-0 bg-[#090f1e]/90">
            <div className="px-3 py-2 border-b border-[rgba(110,150,215,0.22)] flex items-center justify-between">
              <span className="text-[11px] font-medium text-[#93a7c8]">Saved Scripts</span>
              <button
                type="button"
                onClick={handleNew}
                aria-label="Create new indicator script"
                className="inline-flex items-center gap-1 text-[11px] text-[#00e0ff] hover:underline cursor-pointer"
              >
                <Plus className="w-3 h-3" aria-hidden="true" />
                <span>New</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[rgba(110,150,215,0.14)]">
              {scripts.map((s) => (
                <div
                  key={s.id}
                  className={`px-3 py-2 flex items-center justify-between gap-2 text-xs ${
                    selectedId === s.id ? 'bg-[#00e0ff]/12' : 'hover:bg-[#162442]/45'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => selectScript(s)}
                    className="flex-1 text-left truncate text-[#e6eefc] cursor-pointer"
                  >
                    {s.name}
                  </button>
                  <input
                    type="checkbox"
                    checked={s.enabled}
                    onChange={() => onToggleScript(s.id)}
                    aria-label={`Toggle ${s.name} on chart`}
                    className="accent-[#00e0ff] cursor-pointer"
                  />
                  <button
                    type="button"
                    onClick={() => onDeleteScript(s.id)}
                    aria-label={`Delete ${s.name}`}
                    className="text-[#93a7c8] hover:text-[#ff4d6d] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col min-h-0 bg-[#04060d]">
            <div className="px-3 py-1.5 border-b border-[rgba(110,150,215,0.22)] flex flex-wrap items-center justify-between gap-2">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-label="Indicator script name"
                className="bg-[#040914] border border-[rgba(110,150,215,0.26)] rounded px-2.5 py-1 text-xs text-[#e6eefc] w-52 focus:outline-none focus:border-[#00e0ff]"
              />

              <div className="flex items-center gap-2">
                {runError && (
                  <span className="text-[11px] text-[#ff4d6d]" role="alert">
                    {runError}
                  </span>
                )}
                {runFeedback && (
                  <span className="text-[11px] text-[#00ff9d]" role="status">
                    {runFeedback}
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleValidateAndApply}
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded sentinel-grad-btn cursor-pointer"
                >
                  <Play className="w-3 h-3" aria-hidden="true" />
                  <span>Save & Plot</span>
                </button>
              </div>
            </div>

            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              spellCheck={false}
              aria-label="Custom JavaScript indicator source code"
              className="flex-1 w-full bg-[#04060d] text-[#e6eefc] font-mono-tabular text-xs p-3 resize-none focus:outline-none"
            />
          </div>
        </div>
      )}
    </section>
  );
}
