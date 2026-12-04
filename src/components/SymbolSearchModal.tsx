import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, Trash2, X } from 'lucide-react';
import { isCryptocapUsdtD, type BybitPerpInstrument } from '../../shared/types';
import {
  RedListContextMenu,
  RedTagFlagIcon,
  useLongPressRedListMenu,
} from './RedTagFlagIcon';

interface SymbolSearchModalProps {
  open: boolean;
  initialQuery?: string;
  instruments: BybitPerpInstrument[];
  watchlist: string[];
  redFlagSymbols?: string[];
  onSelectSymbol: (symbol: string) => void;
  onAddToWatchlist: (symbol: string) => void;
  onRemoveFromWatchlist: (symbol: string) => void;
  onToggleRedFlagSymbol?: (symbol: string) => void;
  onClose: () => void;
}

export function SymbolSearchModal({
  open,
  initialQuery = '',
  instruments,
  watchlist,
  redFlagSymbols = [],
  onSelectSymbol,
  onAddToWatchlist,
  onRemoveFromWatchlist,
  onToggleRedFlagSymbol,
  onClose,
}: SymbolSearchModalProps) {
  const [query, setQuery] = useState(initialQuery);
  const [exchangeFilter, setExchangeFilter] = useState<'all' | 'bybit' | 'cryptocap'>('all');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const watchlistSet = useMemo(() => new Set(watchlist), [watchlist]);
  const redFlagSet = useMemo(() => new Set(redFlagSymbols), [redFlagSymbols]);
  const {
    menu: redListMenu,
    closeMenu: closeRedListMenu,
    shouldSuppressClick,
    getRowPressProps,
  } = useLongPressRedListMenu();

  useEffect(() => {
    if (open) {
      setQuery(initialQuery);
      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    } else {
      closeRedListMenu();
    }
  }, [open, initialQuery, closeRedListMenu]);

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    return instruments
      .filter((inst) => {
        const isCryptocap = inst.exchange === 'CRYPTOCAP' || isCryptocapUsdtD(inst.symbol);
        if (exchangeFilter === 'cryptocap') {
          if (!isCryptocap) return false;
        } else if (exchangeFilter === 'bybit') {
          if (isCryptocap || inst.quoteCoin !== 'USDT') return false;
        } else {
          if (!isCryptocap && inst.quoteCoin !== 'USDT') return false;
        }
        if (!q) return true;
        return (
          inst.symbol.includes(q) ||
          inst.baseCoin.includes(q) ||
          Boolean(inst.fullName && inst.fullName.toUpperCase().includes(q))
        );
      })
      .slice(0, 80);
  }, [instruments, query, exchangeFilter]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="symbol-search-title"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center pt-16 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-[#11161f] border border-[#242e40] rounded-lg overflow-hidden shadow-2xl flex flex-col max-h-[75vh]"
      >
        <div className="px-4 py-3 border-b border-[#1f2736] flex items-center justify-between gap-3">
          <h2 id="symbol-search-title" className="text-sm font-semibold text-[#e6edf3]">
            Symbol Search
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close symbol search"
            className="text-[#8b96a8] hover:text-[#e6edf3] p-1 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-3 border-b border-[#1f2736] space-y-2.5">
          <div className="relative flex-1">
            <Search
              className="w-4 h-4 text-[#8b96a8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') onClose();
                if (e.key === 'Enter' && filtered[0]) {
                  onSelectSymbol(filtered[0].symbol);
                  onClose();
                }
              }}
              placeholder="Search Bybit perps or CRYPTOCAP:USDT.D (BTC, ETH, USDT.D...)"
              aria-label="Search Bybit perpetual contracts and CRYPTOCAP:USDT.D"
              className="w-full bg-[#0b0e14] border border-[#242e40] rounded pl-9 pr-3 py-2 text-sm text-[#e6edf3] focus:outline-none focus:border-[#3b82f6]"
            />
          </div>

          <div role="tablist" aria-label="Filter by exchange" className="flex items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'bybit', label: 'Bybit' },
                { id: 'cryptocap', label: 'CRYPTOCAP' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={exchangeFilter === tab.id}
                onClick={() => setExchangeFilter(tab.id)}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                  exchangeFilter === tab.id
                    ? 'bg-[#252d3d] text-[#f1f5f9] border border-[#3b82f6]/50'
                    : 'bg-[#0b0e14] text-[#8b96a8] border border-[#1f2736] hover:text-[#e6edf3]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#18202e]">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#8b96a8]">
              No active contracts or CRYPTOCAP:USDT.D match "{query}".
            </div>
          ) : (
            filtered.map((inst) => {
              const inWatchlist = watchlistSet.has(inst.symbol);
              const isRedFlagged = redFlagSet.has(inst.symbol);
              const isCryptocap = inst.exchange === 'CRYPTOCAP' || isCryptocapUsdtD(inst.symbol);
              return (
                <div
                  key={inst.symbol}
                  data-testid={`symbol-search-row-${inst.symbol}`}
                  {...(onToggleRedFlagSymbol ? getRowPressProps(inst.symbol) : {})}
                  className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-[#161e2e] transition-colors select-none"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (shouldSuppressClick(inst.symbol)) return;
                      onSelectSymbol(inst.symbol);
                      onClose();
                    }}
                    className="flex-1 text-left min-w-0 cursor-pointer flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-[#e6edf3]">
                        {isRedFlagged && (
                          <RedTagFlagIcon className="w-3 h-3 text-[#ff4d57] shrink-0" />
                        )}
                        <span>{inst.symbol}</span>
                        {isCryptocap && (
                          <span className="px-1.5 py-0.5 rounded bg-[#0ea5e9]/15 border border-[#0ea5e9]/35 text-[#38bdf8] text-[10px] font-semibold">
                            CRYPTOCAP
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#8b96a8] truncate">
                        {isCryptocap
                          ? `${inst.instrumentType ?? 'Index crypto'} · ${inst.fullName ?? 'Market Cap USDT Dominance, %'}`
                          : `Bybit Perpetual · ${inst.baseCoin}`}
                      </div>
                    </div>
                    <div className="text-right text-[11px] font-mono-tabular text-[#8b96a8] shrink-0">
                      <div>{isCryptocap ? 'Measure %' : `Max ${inst.maxLeverage}x`}</div>
                      <div>{isCryptocap ? `Tick ${inst.tickSize}%` : `Tick ${inst.tickSize}`}</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      inWatchlist
                        ? onRemoveFromWatchlist(inst.symbol)
                        : onAddToWatchlist(inst.symbol)
                    }
                    disabled={inWatchlist && watchlist.length <= 1}
                    aria-label={
                      inWatchlist
                        ? `Remove ${inst.symbol} from watchlist`
                        : `Add ${inst.symbol} to watchlist`
                    }
                    className={`p-1.5 rounded border cursor-pointer disabled:opacity-40 ${
                      inWatchlist
                        ? 'border-[#242e40] text-[#8b96a8] hover:text-[#ef4444]'
                        : 'border-[#3b82f6]/40 text-[#3b82f6] hover:bg-[#3b82f6]/10'
                    }`}
                  >
                    {inWatchlist ? (
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
      {onToggleRedFlagSymbol && (
        <RedListContextMenu
          menu={redListMenu}
          isRedFlagged={redListMenu ? redFlagSet.has(redListMenu.symbol) : false}
          onToggleRedFlag={onToggleRedFlagSymbol}
          onClose={closeRedListMenu}
        />
      )}
    </div>
  );
}
