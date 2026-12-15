import { useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown } from 'lucide-react';
import {
  DEFAULT_BYBIT_ACCOUNT_NAMES,
  isCryptocapUsdtD,
  type AlertRuleRecord,
  type BybitAccountSlot,
  type BybitTicker,
  type BybitTradeDashboard,
  type BybitTradeStatus,
  type PaperAccountState,
  type TradeBrokerMode,
} from '../../shared/types';
import type { WsStreamHealth } from '../lib/wsClient';
import { computeLiveBybitWalletSummary } from '../lib/bybitPnl';
import { computePaperPortfolioUnrealizedPnl } from '../lib/paperTrading';
import { formatFundingRate, formatPercent, formatPrice } from '../lib/format';
import { computeTickerDayChangePcnt } from '../lib/watchlistSort';
import { BrokerAccountDropdownMenu } from './BrokerAccountDropdownMenu';
import { BybitLogoIcon, SentinelBotLogo } from './SentinelLogoIcon';

interface RightSidebarStatusBadgeProps {
  brokerMode: TradeBrokerMode;
  bybitStatus: BybitTradeStatus | null;
  streamHealth: WsStreamHealth;
}

export function RightSidebarStatusBadge({
  brokerMode,
  bybitStatus,
  streamHealth,
}: RightSidebarStatusBadgeProps) {
  let label = 'LIVE';
  let tone: 'emerald' | 'sky' | 'amber' | 'rose' = 'emerald';
  let pulse = false;
  let title = 'Live Bybit market stream connected';

  if (brokerMode === 'bybit') {
    if (!bybitStatus?.connected) {
      label = 'NO API';
      tone = 'amber';
      title = 'Bybit slot selected — API keys not connected';
    } else if (!streamHealth.connected) {
      label = streamHealth.state === 'disconnected' ? 'OFF' : 'SYNC';
      tone = streamHealth.state === 'disconnected' ? 'rose' : 'amber';
      title = 'Bybit API connected — syncing live stream';
    } else if (bybitStatus.environment === 'demo') {
      label = 'DEMO';
      tone = 'sky';
      pulse = true;
      title = 'Bybit Demo account connected · Live stream';
    } else if (bybitStatus.environment === 'testnet' || bybitStatus.testnet) {
      label = 'TEST';
      tone = 'amber';
      pulse = true;
      title = 'Bybit Testnet connected · Live stream';
    } else {
      label = 'LIVE';
      tone = 'emerald';
      pulse = true;
      title = 'Bybit Mainnet connected · Live stream';
    }
  } else if (streamHealth.connected) {
    label = 'LIVE';
    tone = 'emerald';
    pulse = true;
    title = 'Paper Trading · Live Bybit feed connected';
  } else if (streamHealth.state === 'reconnecting' || streamHealth.state === 'stalled') {
    label = 'SYNC';
    tone = 'amber';
    title = 'Reconnecting to Bybit feed';
  } else {
    label = 'OFF';
    tone = 'rose';
    title = 'Bybit feed offline';
  }

  const toneClasses =
    tone === 'emerald'
      ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300'
      : tone === 'sky'
        ? 'border-sky-400/35 bg-sky-400/12 text-sky-300'
        : tone === 'amber'
          ? 'border-amber-400/35 bg-amber-400/12 text-amber-300'
          : 'border-rose-500/35 bg-rose-500/12 text-rose-300';

  const dotColor =
    tone === 'emerald'
      ? 'bg-emerald-400'
      : tone === 'sky'
        ? 'bg-sky-400'
        : tone === 'amber'
          ? 'bg-amber-400'
          : 'bg-rose-400';

  return (
    <span
      data-testid="sidebar-header-status-badge"
      title={title}
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[9px] font-mono-tabular font-bold tracking-wider uppercase leading-none shrink-0 ${toneClasses}`}
    >
      <span className="relative flex size-1.5 shrink-0" aria-hidden="true">
        {pulse && (
          <span
            className={`absolute inset-0 rounded-full opacity-75 animate-ping ${dotColor}`}
          />
        )}
        <span className={`relative inline-flex size-1.5 rounded-full ${dotColor}`} />
      </span>
      <span>{label}</span>
    </span>
  );
}

interface RightSidebarAccountSwitcherProps {
  open: boolean;
  onToggleOpen: () => void;
  onClose: () => void;
  brokerMode: TradeBrokerMode;
  activeBybitSlot: BybitAccountSlot;
  bybitAccountNames: Record<BybitAccountSlot, string>;
  bybitStatuses: Record<BybitAccountSlot, BybitTradeStatus | null>;
  bybitDashboards: Record<BybitAccountSlot, BybitTradeDashboard | null>;
  onSelectPaper: () => void;
  onSelectBybitSlot: (slot: BybitAccountSlot) => void;
  onRenameBybitAccount: (slot: BybitAccountSlot, nextName: string) => void;
}

export function RightSidebarAccountSwitcher({
  open,
  onToggleOpen,
  onClose,
  brokerMode,
  activeBybitSlot,
  bybitAccountNames,
  bybitStatuses,
  bybitDashboards,
  onSelectPaper,
  onSelectBybitSlot,
  onRenameBybitAccount,
}: RightSidebarAccountSwitcherProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  const activeBybitName =
    bybitAccountNames[activeBybitSlot] ??
    bybitStatuses[activeBybitSlot]?.accountName ??
    DEFAULT_BYBIT_ACCOUNT_NAMES[activeBybitSlot];
  const activeLabel = brokerMode === 'paper' ? 'Paper' : activeBybitName;

  return (
    <div
      ref={containerRef}
      className="relative shrink-0"
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        data-testid="sidebar-header-account-trigger"
        aria-expanded={open}
        aria-haspopup="menu"
        title="Switch Bybit account slot or Paper mode"
        onClick={onToggleOpen}
        className={`inline-flex items-center gap-1 h-6 px-1.5 rounded-md border text-[10.5px] font-medium transition-colors cursor-pointer shrink-0 ${
          open
            ? 'border-chart-1/60 bg-primary/15 text-foreground'
            : 'border-border/70 bg-background/60 text-foreground hover:border-chart-1/45 hover:bg-accent/70'
        }`}
      >
        {brokerMode === 'paper' ? (
          <SentinelBotLogo className="size-3.5 shrink-0" />
        ) : (
          <BybitLogoIcon className="size-3.5 shrink-0" />
        )}
        <span className="max-w-[66px] truncate leading-none">{activeLabel}</span>
        <ChevronDown
          className={`size-3 text-muted-foreground shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            data-testid="sidebar-header-account-menu"
            initial={{ opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.97 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="absolute right-0 top-full mt-1.5 z-50 w-64 rounded-lg border border-border bg-popover/95 backdrop-blur-md text-popover-foreground shadow-2xl overflow-hidden origin-top-right"
          >
            <BrokerAccountDropdownMenu
              brokerMode={brokerMode}
              activeBybitSlot={activeBybitSlot}
              bybitAccountNames={bybitAccountNames}
              bybitStatuses={bybitStatuses}
              bybitDashboards={bybitDashboards}
              testIdPrefix="sidebar-header-broker"
              onSelectPaper={() => {
                onSelectPaper();
                onClose();
              }}
              onSelectBybitSlot={(slot) => {
                onSelectBybitSlot(slot);
                onClose();
              }}
              onRenameBybitAccount={onRenameBybitAccount}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

interface RightSidebarStatsDrawerProps {
  expanded: boolean;
  brokerMode: TradeBrokerMode;
  activeBybitSlot: BybitAccountSlot;
  bybitAccountNames: Record<BybitAccountSlot, string>;
  bybitStatus: BybitTradeStatus | null;
  bybitDashboard: BybitTradeDashboard | null;
  paperAccount: PaperAccountState;
  activeSymbol: string;
  activePriceScale: number;
  ticker: BybitTicker | undefined;
  currentPricesBySymbol: Record<string, number>;
  alerts: readonly AlertRuleRecord[];
}

function formatSignedUsd(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const sign = safe > 0 ? '+' : safe < 0 ? '-' : '';
  return `${sign}$${Math.abs(safe).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function RightSidebarStatsDrawer({
  expanded,
  brokerMode,
  activeBybitSlot,
  bybitAccountNames,
  bybitStatus,
  bybitDashboard,
  paperAccount,
  activeSymbol,
  activePriceScale,
  ticker,
  currentPricesBySymbol,
  alerts,
}: RightSidebarStatsDrawerProps) {
  const bybitSummary = useMemo(
    () => computeLiveBybitWalletSummary(bybitDashboard, currentPricesBySymbol),
    [bybitDashboard, currentPricesBySymbol]
  );

  const paperUnrealizedPnl = useMemo(
    () =>
      computePaperPortfolioUnrealizedPnl(
        paperAccount.positions,
        currentPricesBySymbol,
        activeSymbol,
        ticker?.lastPrice
      ),
    [paperAccount.positions, currentPricesBySymbol, activeSymbol, ticker?.lastPrice]
  );

  const activeAlertsCount = useMemo(
    () => alerts.filter((a) => a.active).length,
    [alerts]
  );

  const dayPct = computeTickerDayChangePcnt(ticker);
  const isBybit = brokerMode === 'bybit';
  const hasBybitDash = isBybit && Boolean(bybitStatus?.connected && bybitDashboard);

  const equityUsd = isBybit
    ? bybitSummary.liveEquity
    : paperAccount.balanceUsd + paperUnrealizedPnl;
  const subBalanceLabel = isBybit
    ? hasBybitDash
      ? `Avail $${bybitSummary.availableBalance.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`
      : bybitStatus?.connected
        ? 'Syncing wallet…'
        : 'API not connected'
    : `Bal $${paperAccount.balanceUsd.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;

  const openPnl = isBybit ? bybitSummary.liveOpenPnl : paperUnrealizedPnl;
  const openPositionsCount = isBybit
    ? (bybitDashboard?.positions.filter((p) => p.side !== 'None' && p.size > 0).length ?? 0)
    : paperAccount.positions.length;
  const openOrdersCount = isBybit
    ? (bybitDashboard?.openOrders.length ?? 0)
    : paperAccount.orders.length;

  const slotTitle = isBybit
    ? bybitAccountNames[activeBybitSlot] ?? DEFAULT_BYBIT_ACCOUNT_NAMES[activeBybitSlot]
    : 'Paper Trading';

  const isUsdtD = isCryptocapUsdtD(activeSymbol);

  return (
    <AnimatePresence initial={false}>
      {expanded && (
        <motion.div
          data-testid="sidebar-header-stats-drawer"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="overflow-hidden border-b border-border/80 bg-sidebar/55 backdrop-blur-md shrink-0"
        >
          <div className="px-3 py-2.5 space-y-2">
            <div className="grid grid-cols-2 gap-1.5">
              <div className="rounded-md border border-border/60 bg-background/45 px-2 py-1.5 min-w-0">
                <div className="flex items-center justify-between gap-1 text-[9.5px] uppercase tracking-wider text-muted-foreground">
                  <span>Equity</span>
                  <span className="truncate text-[9px] text-chart-1 font-semibold">{slotTitle}</span>
                </div>
                <div className="text-xs font-semibold font-mono-tabular text-foreground truncate mt-0.5">
                  {isBybit && !hasBybitDash
                    ? '—'
                    : `$${equityUsd.toLocaleString('en-US', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}`}
                </div>
                <div className="text-[9.5px] font-mono-tabular text-muted-foreground truncate">
                  {subBalanceLabel}
                </div>
              </div>

              <div className="rounded-md border border-border/60 bg-background/45 px-2 py-1.5 min-w-0">
                <div className="text-[9.5px] uppercase tracking-wider text-muted-foreground">
                  Open P&amp;L
                </div>
                <div
                  className={`text-xs font-semibold font-mono-tabular truncate mt-0.5 ${
                    isBybit && !hasBybitDash
                      ? 'text-muted-foreground'
                      : openPnl > 0
                        ? 'text-emerald-400'
                        : openPnl < 0
                          ? 'text-rose-400'
                          : 'text-foreground'
                  }`}
                >
                  {isBybit && !hasBybitDash ? '—' : formatSignedUsd(openPnl)}
                </div>
                <div className="text-[9.5px] font-mono-tabular text-muted-foreground truncate">
                  {openPositionsCount} pos · {openOrdersCount} ord · {activeAlertsCount} alerts
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 px-2 py-1 rounded-md border border-border/50 bg-background/35 text-[10.5px] font-mono-tabular">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-sans font-semibold text-foreground truncate">
                  {activeSymbol}
                </span>
                <span className="text-foreground">
                  {ticker?.lastPrice !== undefined
                    ? `${formatPrice(ticker.lastPrice, activePriceScale)}${isUsdtD ? '%' : ''}`
                    : '—'}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={
                    dayPct === undefined
                      ? 'text-muted-foreground'
                      : dayPct >= 0
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                  }
                >
                  {formatPercent(dayPct)}
                </span>
                {!isUsdtD && ticker?.fundingRate !== undefined && (
                  <span className="text-[10px] text-muted-foreground">
                    FR {formatFundingRate(ticker.fundingRate)}
                  </span>
                )}
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
