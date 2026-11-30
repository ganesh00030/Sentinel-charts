import { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Briefcase,
  Layers,
  Pencil,
  RotateCcw,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import type {
  PaperAccountState,
  ReplayClosedTrade,
  ReplayPosition,
} from '../../shared/types';
import { computeUnrealizedPnl } from '../chart/replay';
import { formatPrice } from '../lib/format';
import { computePaperPositionPnl } from '../lib/paperTrading';

interface MobilePositionsPanelProps {
  activeSymbol: string;
  paperAccount: PaperAccountState;
  currentPricesBySymbol: Record<string, number>;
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
    patch: { takeProfit?: number | null; stopLoss?: number | null }
  ) => void;
  onResetPaperAccount: () => void;
  onCloseReplayPosition: (posId: string) => void;
}

export function MobilePositionsPanel({
  activeSymbol,
  paperAccount,
  currentPricesBySymbol,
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
}: MobilePositionsPanelProps) {
  const [subTab, setSubTab] = useState<'positions' | 'orders' | 'history' | 'replay'>('positions');
  const [confirmReset, setConfirmReset] = useState(false);
  const [editingTarget, setEditingTarget] = useState<{
    kind: 'position' | 'order';
    id: string;
  } | null>(null);
  const [tpInput, setTpInput] = useState('');
  const [slInput, setSlInput] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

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

  const showReplaySubTab =
    replayActive || replayPositions.length > 0 || replayClosedTrades.length > 0;
  const activeSymbolPositionsCount = useMemo(
    () => paperAccount.positions.filter((p) => p.symbol === activeSymbol).length,
    [paperAccount.positions, activeSymbol]
  );

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#04060d] text-[#e6eefc]">
      {/* Header & Account Equity Summary */}
      <div className="px-3.5 py-2.5 border-b border-[rgba(110,150,215,0.22)] bg-[#090f1e] shrink-0 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#00e0ff]" aria-hidden="true" />
            <span className="font-sentinel text-xs font-bold tracking-wider uppercase text-[#e6eefc]">
              Trade Positions
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenTradeTab}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md sentinel-grad-btn text-[11px] font-bold cursor-pointer"
            >
              <Briefcase className="w-3 h-3" aria-hidden="true" />
              <span>New Trade</span>
            </button>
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
          </div>
        </div>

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

        {/* Sub-Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {(
            [
              { id: 'positions', label: `Positions (${paperAccount.positions.length})` },
              { id: 'orders', label: `Orders (${paperAccount.orders.length})` },
              { id: 'history', label: `History (${paperAccount.history.length})` },
              ...(showReplaySubTab
                ? [{ id: 'replay' as const, label: `Replay (${replayPositions.length})` }]
                : []),
            ] as const
          ).map((t) => (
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
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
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
              const precision = pos.entryPrice < 1 ? 5 : pos.entryPrice < 100 ? 3 : 2;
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
                    <div
                      className={`text-xs font-bold ${
                        pnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                      }`}
                    >
                      {pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} ({pnlPct >= 0 ? '+' : ''}
                      {pnlPct.toFixed(2)}%)
                    </div>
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
                      <span className="text-[#cbd5e1]">{formatPrice(pos.entryPrice, precision)}</span>
                    </div>
                    <div className="text-right">
                      <span className="block text-[9.5px] text-[#64779a]">Mark</span>
                      <span className="text-[#e6eefc]">{formatPrice(mark, precision)}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] pt-1 border-t border-[rgba(110,150,215,0.14)]">
                    <span>
                      TP:{' '}
                      <strong className={pos.takeProfit !== null ? 'text-[#00ff9d]' : 'text-[#64779a]'}>
                        {pos.takeProfit !== null ? formatPrice(pos.takeProfit, precision) : 'Not set'}
                      </strong>
                    </span>
                    <span>
                      SL:{' '}
                      <strong className={pos.stopLoss !== null ? 'text-[#ff4d6d]' : 'text-[#64779a]'}>
                        {pos.stopLoss !== null ? formatPrice(pos.stopLoss, precision) : 'Not set'}
                      </strong>
                    </span>
                  </div>

                  {isEditing && (
                    <div className="pt-2 border-t border-[rgba(110,150,215,0.16)] space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-0.5">
                          <span className="block text-[10px] text-[#00ff9d]">
                            TP ({pos.side === 'Buy' ? '>' : '<'} {formatPrice(pos.entryPrice, precision)})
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
                            SL ({pos.side === 'Buy' ? '<' : '>'} {formatPrice(pos.entryPrice, precision)})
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
                      {editError && <div className="text-[10.5px] text-[#ff4d6d]">{editError}</div>}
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
                              if (
                                (pos.side === 'Buy' && nextSl >= pos.entryPrice) ||
                                (pos.side === 'Sell' && nextSl <= pos.entryPrice)
                              ) {
                                setEditError(
                                  `SL must be ${pos.side === 'Buy' ? 'below' : 'above'} entry (${formatPrice(pos.entryPrice, precision)}).`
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
                          setTpInput(pos.takeProfit !== null ? pos.takeProfit.toFixed(precision) : '');
                          setSlInput(pos.stopLoss !== null ? pos.stopLoss.toFixed(precision) : '');
                          setEditError(null);
                        }
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-md bg-[#00e0ff]/14 text-[#00e0ff] text-[11px] font-semibold cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" aria-hidden="true" />
                      <span>{pos.takeProfit !== null || pos.stopLoss !== null ? 'Edit TP/SL' : '+ TP/SL'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onReversePaperPosition(pos.id)}
                      className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md bg-[#162442] text-[#e6eefc] text-[11px] font-semibold cursor-pointer"
                    >
                      <ArrowLeftRight className="w-3 h-3" aria-hidden="true" />
                      <span>Rev</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onClosePaperPosition(pos.id)}
                      className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md bg-[#ff4d6d]/20 text-[#ff4d6d] text-[11px] font-semibold cursor-pointer"
                    >
                      <X className="w-3 h-3" aria-hidden="true" />
                      <span>Close</span>
                    </button>
                  </div>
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
                        <strong className={ord.takeProfit !== null ? 'text-[#00ff9d]' : 'text-[#64779a]'}>
                          {ord.takeProfit !== null ? formatPrice(ord.takeProfit, precision) : 'Not set'}
                        </strong>
                      </span>
                      <span>
                        SL:{' '}
                        <strong className={ord.stopLoss !== null ? 'text-[#ff4d6d]' : 'text-[#64779a]'}>
                          {ord.stopLoss !== null ? formatPrice(ord.stopLoss, precision) : 'Not set'}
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
                            setTpInput(ord.takeProfit !== null ? ord.takeProfit.toFixed(precision) : '');
                            setSlInput(ord.stopLoss !== null ? ord.stopLoss.toFixed(precision) : '');
                            setEditError(null);
                          }
                        }}
                        className="inline-flex items-center gap-1 text-[#00e0ff] text-[11px] font-semibold cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" aria-hidden="true" />
                        <span>{ord.takeProfit !== null || ord.stopLoss !== null ? 'Edit TP/SL' : '+ TP/SL'}</span>
                      </button>
                    </div>

                    {isEditing && (
                      <div className="pt-2 border-t border-[rgba(110,150,215,0.16)] space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <label className="space-y-0.5">
                            <span className="block text-[10px] text-[#00ff9d]">
                              TP ({ord.side === 'Buy' ? '>' : '<'} {formatPrice(ord.price, precision)})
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
                              SL ({ord.side === 'Buy' ? '<' : '>'} {formatPrice(ord.price, precision)})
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
                        {editError && <div className="text-[10.5px] text-[#ff4d6d]">{editError}</div>}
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
              return (
                <div
                  key={item.id}
                  className="rounded-xl border border-[rgba(110,150,215,0.18)] bg-[#090f1e] p-2.5 font-mono-tabular flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="font-bold text-[#e6eefc]">
                      {item.symbol}{' '}
                      <span className={item.side === 'Buy' ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}>
                        {item.side === 'Buy' ? 'LONG' : 'SHORT'}
                      </span>
                    </div>
                    <div className="text-[10.5px] text-[#93a7c8]">
                      {formatPrice(item.entryPrice, precision)} → {formatPrice(item.exitPrice, precision)} ·{' '}
                      <span className="uppercase">{item.reason}</span>
                    </div>
                  </div>
                  <div
                    className={`font-bold ${item.pnlUsd >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}`}
                  >
                    {item.pnlUsd >= 0 ? '+' : ''}${item.pnlUsd.toFixed(2)}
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
                        <span className={pos.side === 'long' ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}>
                          {pos.side.toUpperCase()}
                        </span>
                      </span>
                      <span className={pnlUsdt >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}>
                        {pnlUsdt >= 0 ? '+' : ''}${pnlUsdt.toFixed(2)} ({pnlPct.toFixed(2)}%)
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[#93a7c8]">
                      <span>Entry {formatPrice(pos.entryPrice, precision)}</span>
                      <button
                        type="button"
                        onClick={() => onCloseReplayPosition(pos.id)}
                        className="px-2 py-0.5 rounded bg-[#ff4d6d]/18 text-[#ff4d6d] font-semibold cursor-pointer"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
}
