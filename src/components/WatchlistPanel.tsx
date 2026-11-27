import { useMemo, useState } from 'react';
import { Bookmark, Menu, Plus, Search, Trash2, X } from 'lucide-react';
import type {
  BybitPerpInstrument,
  BybitTicker,
  WatchlistCollection,
} from '../../shared/types';
import { formatFundingRate, formatPercent, formatPrice } from '../lib/format';

interface WatchlistPanelProps {
  watchlists: WatchlistCollection[];
  activeWatchlistId: string;
  watchlist: string[];
  activeSymbol: string;
  instruments: BybitPerpInstrument[];
  instrumentsBySymbol: Map<string, BybitPerpInstrument>;
  tickers: Record<string, BybitTicker>;
  syncNotice: string | null;
  onSelectWatchlist: (id: string) => void;
  onCreateWatchlist: (label?: string) => void;
  onRenameWatchlist: (id: string, label: string) => void;
  onDeleteWatchlist: (id: string) => void;
  onToggleRedFlagSymbol: (symbol: string) => void;
  onSelectSymbol: (symbol: string) => void;
  onAddSymbol: (symbol: string) => void;
  onRemoveSymbol: (symbol: string) => void;
}

export function WatchlistPanel({
  watchlists,
  activeWatchlistId,
  watchlist,
  activeSymbol,
  instruments,
  instrumentsBySymbol,
  tickers,
  syncNotice,
  onSelectWatchlist,
  onCreateWatchlist,
  onRenameWatchlist,
  onDeleteWatchlist,
  onToggleRedFlagSymbol,
  onSelectSymbol,
  onAddSymbol,
  onRemoveSymbol,
}: WatchlistPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [manageOpen, setManageOpen] = useState(false);
  const [newListName, setNewListName] = useState('');

  const watchlistSet = useMemo(() => new Set(watchlist), [watchlist]);
  const redFlagSet = useMemo(() => {
    const red = watchlists.find((w) => w.isRedFlag || w.id === 'red');
    return new Set(red?.symbols ?? []);
  }, [watchlists]);

  const activeList = useMemo(
    () => watchlists.find((w) => w.id === activeWatchlistId) ?? watchlists[0],
    [watchlists, activeWatchlistId]
  );

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toUpperCase();
    if (!q) return [];
    return instruments
      .filter((inst) => inst.symbol.includes(q) || inst.baseCoin.includes(q))
      .slice(0, 35);
  }, [instruments, searchQuery]);

  const isSearching = searchQuery.trim().length > 0;

  return (
    <div
      aria-label="Bybit Perpetual Watchlist"
      className="w-full flex-1 flex flex-col min-h-0 bg-[#11161f]"
    >
      <div className="p-3.5 sm:p-4 border-b border-[#1f2736] space-y-2.5">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-sentinel text-sm font-bold tracking-wider uppercase text-[#e6edf3] truncate">
            {activeList?.isRedFlag
              ? 'Red Flagged List'
              : `Watchlist ${activeList?.label ?? '1'}`}
          </h2>
          <span className="text-xs text-[#8b96a8] font-mono-tabular shrink-0">
            {watchlist.length} / {instruments.length > 0 ? instruments.length : '...'}
          </span>
        </div>

        {/* Search Bybit Linear Perpetuals */}
        <div className="relative">
          <Search
            className="w-3.5 h-3.5 text-[#8b96a8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search Bybit perps (e.g. SUI, XRP)"
            aria-label="Search Bybit linear perpetual contracts"
            className="w-full bg-[#0b0e14] border border-[#242e40] rounded-md pl-8 pr-8 py-2 text-xs text-[#e6edf3] placeholder:text-[#647084] focus:outline-none focus:border-[#10b981]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear contract search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8b96a8] hover:text-[#e6edf3] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Multiple Watchlists Selector Bar (Red Flag, 1, 2, 3, +) — Optimized for Desktop & Mobile */}
        <div
          role="tablist"
          aria-label="Multiple watchlists"
          data-testid="multi-watchlist-bar"
          className="flex items-center gap-1.5 px-1.5 py-1 bg-[#07090e] rounded-lg border border-[#1f2736]"
        >
          <button
            type="button"
            onClick={() => setManageOpen((v) => !v)}
            aria-expanded={manageOpen}
            aria-label="Manage watchlists"
            title="Manage watchlists"
            className={`w-7 h-7 rounded-md inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              manageOpen
                ? 'bg-[#1c2434] text-[#10b981]'
                : 'text-[#8b96a8] hover:text-[#f1f5f9] hover:bg-[#141a25]'
            }`}
          >
            <Menu className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <span className="h-4 w-px bg-[#1f2736] shrink-0" aria-hidden="true" />

          <div className="flex-1 flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {watchlists.map((list) => {
              const selected = list.id === activeWatchlistId;
              if (list.isRedFlag) {
                return (
                  <button
                    key={list.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-label="Red flagged watchlist"
                    title={`Red Flagged (${list.symbols.length})`}
                    onClick={() => onSelectWatchlist(list.id)}
                    className={`h-7 px-2.5 rounded-full inline-flex items-center justify-center gap-1 shrink-0 transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#2a1820] ring-1 ring-[#f43f5e]/70 text-[#f43f5e]'
                        : 'text-[#f43f5e]/85 hover:bg-[#171d2a]'
                    }`}
                  >
                    <Bookmark
                      className="w-3.5 h-3.5 fill-current"
                      aria-hidden="true"
                    />
                  </button>
                );
              }
              return (
                <button
                  key={list.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => onSelectWatchlist(list.id)}
                  className={`h-7 min-w-[30px] px-2.5 rounded-full text-xs font-semibold shrink-0 transition-colors cursor-pointer whitespace-nowrap ${
                    selected
                      ? 'bg-[#252d3d] text-[#f1f5f9]'
                      : 'text-[#8b96a8] hover:text-[#e6edf3] hover:bg-[#141a25]'
                  }`}
                >
                  {list.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            data-testid="add-watchlist-btn"
            onClick={() => onCreateWatchlist()}
            aria-label="Create new watchlist"
            title="Create new watchlist"
            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-[#8b96a8] hover:text-[#10b981] hover:bg-[#141a25] shrink-0 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Inline Manage Watchlists Drawer */}
        {manageOpen && (
          <div className="bg-[#0b0e14] border border-[#242e40] rounded-lg p-2.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-[#8b96a8]">
              <span className="font-semibold text-[#e6edf3]">Manage Watchlists</span>
              <button
                type="button"
                onClick={() => setManageOpen(false)}
                className="text-[#8b96a8] hover:text-[#f1f5f9] cursor-pointer"
              >
                Done
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newListName.trim()) {
                    onCreateWatchlist(newListName.trim());
                    setNewListName('');
                  }
                }}
                placeholder="New list label (e.g. 4, Alts)"
                aria-label="New watchlist label"
                className="flex-1 bg-[#11161f] border border-[#242e40] rounded px-2 py-1 text-xs text-[#e6edf3] placeholder:text-[#647084] focus:outline-none focus:border-[#10b981]"
              />
              <button
                type="button"
                onClick={() => {
                  onCreateWatchlist(newListName.trim() || undefined);
                  setNewListName('');
                }}
                className="px-2.5 py-1 rounded bg-[#10b981] text-[#07090e] text-xs font-semibold cursor-pointer"
              >
                Add
              </button>
            </div>

            <div className="space-y-1 max-h-36 overflow-y-auto">
              {watchlists.map((w) => (
                <div
                  key={w.id}
                  className="flex items-center justify-between gap-2 text-xs px-2 py-1 rounded bg-[#11161f]"
                >
                  {w.isRedFlag ? (
                    <span className="inline-flex items-center gap-1.5 text-[#f43f5e] font-medium">
                      <Bookmark className="w-3 h-3 fill-current" aria-hidden="true" />
                      <span>Red Flagged ({w.symbols.length})</span>
                    </span>
                  ) : (
                    <input
                      type="text"
                      value={w.label}
                      onChange={(e) => onRenameWatchlist(w.id, e.target.value)}
                      aria-label={`Rename watchlist ${w.label}`}
                      className="bg-transparent text-[#e6edf3] text-xs font-medium w-28 focus:outline-none focus:bg-[#07090e] rounded px-1"
                    />
                  )}

                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-mono-tabular text-[#64748b]">
                      {w.symbols.length} pairs
                    </span>
                    {!w.isRedFlag && watchlists.filter((x) => !x.isRedFlag).length > 1 && (
                      <button
                        type="button"
                        onClick={() => onDeleteWatchlist(w.id)}
                        aria-label={`Delete watchlist ${w.label}`}
                        className="text-[#64748b] hover:text-[#f43f5e] cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {syncNotice && (
          <p className="text-[11px] text-[#8b96a8]" role="status">
            {syncNotice}
          </p>
        )}
      </div>

      {isSearching ? (
        <div className="flex-1 overflow-y-auto divide-y divide-[#1a2230]">
          <div className="px-4 py-2 text-[11px] text-[#8b96a8] bg-[#0e131b] flex items-center justify-between">
            <span>Bybit Linear Perpetual matches</span>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-[#10b981] hover:underline cursor-pointer"
            >
              Done
            </button>
          </div>
          {searchResults.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#8b96a8]">
              No active Bybit Linear Perpetual contracts match "{searchQuery}".
            </div>
          ) : (
            searchResults.map((inst) => {
              const inList = watchlistSet.has(inst.symbol);
              return (
                <div
                  key={inst.symbol}
                  className="px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-[#161d2a] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectSymbol(inst.symbol);
                      if (!inList) onAddSymbol(inst.symbol);
                      setSearchQuery('');
                    }}
                    className="text-left flex-1 min-w-0 cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-[#e6edf3] truncate">
                      {inst.symbol}
                    </div>
                    <div className="text-[11px] text-[#8b96a8]">
                      {inst.baseCoin}/{inst.quoteCoin} · Max {inst.maxLeverage}x
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => (inList ? onRemoveSymbol(inst.symbol) : onAddSymbol(inst.symbol))}
                    aria-label={
                      inList
                        ? `Remove ${inst.symbol} from watchlist`
                        : `Add ${inst.symbol} to watchlist`
                    }
                    disabled={inList && watchlist.length <= 1 && !activeList?.isRedFlag}
                    className={`p-1.5 rounded border text-xs transition-colors cursor-pointer disabled:opacity-40 ${
                      inList
                        ? 'border-[#2a3447] text-[#8b96a8] hover:text-[#ef4444] hover:border-[#ef4444]/40'
                        : 'border-[#10b981]/40 text-[#10b981] hover:bg-[#10b981]/10'
                    }`}
                  >
                    {inList ? (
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
      ) : (
        <div className="flex-1 overflow-y-auto">
          <div className="grid grid-cols-[1fr_auto_auto] gap-2 px-4 py-2 text-[11px] font-medium text-[#8b96a8] border-b border-[#1a2230]">
            <span>Contract</span>
            <span className="text-right">Last / 24h</span>
            <span className="text-right w-14">Funding</span>
          </div>

          {watchlist.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#8b96a8]">
              No contracts in this watchlist yet. Search above or tap the red flag icon on any pair.
            </div>
          ) : (
            <div className="divide-y divide-[#18202e]">
              {watchlist.map((symbol) => {
                const ticker = tickers[symbol];
                const inst = instrumentsBySymbol.get(symbol);
                const priceScale = inst?.priceScale ?? 2;
                const isSelected = symbol === activeSymbol;
                const pct = ticker?.price24hPcnt ?? 0;
                const isUp = pct >= 0;
                const isFlagged = redFlagSet.has(symbol);

                return (
                  <div
                    key={symbol}
                    className={`group flex items-center gap-1.5 px-3 py-2.5 transition-colors ${
                      isSelected ? 'bg-[#172030]' : 'hover:bg-[#141a25]'
                    }`}
                  >
                    {/* Quick Red Flag toggle */}
                    <button
                      type="button"
                      onClick={() => onToggleRedFlagSymbol(symbol)}
                      aria-label={
                        isFlagged
                          ? `Remove ${symbol} from Red flagged list`
                          : `Flag ${symbol} to Red list`
                      }
                      title={isFlagged ? 'Remove from Red list' : 'Flag to Red list'}
                      className={`p-1 rounded transition-colors cursor-pointer shrink-0 ${
                        isFlagged
                          ? 'text-[#f43f5e]'
                          : 'text-[#334155] opacity-60 group-hover:opacity-100 hover:text-[#f43f5e]'
                      }`}
                    >
                      <Bookmark
                        className={`w-3 h-3 ${isFlagged ? 'fill-current' : ''}`}
                        aria-hidden="true"
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelectSymbol(symbol)}
                      aria-current={isSelected ? 'true' : undefined}
                      className="flex-1 grid grid-cols-[1fr_auto_auto] items-center gap-2 text-left min-w-0 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="font-sentinel text-xs font-bold tracking-wide text-[#e6edf3] truncate">
                          {symbol}
                        </div>
                        <div className="text-[11px] text-[#8b96a8] truncate">
                          {inst ? `Perp · ${inst.maxLeverage}x` : 'Perp'}
                        </div>
                      </div>

                      <div className="text-right">
                        <div className="text-xs font-medium text-[#e6edf3] font-mono-tabular">
                          {formatPrice(ticker?.lastPrice, priceScale)}
                        </div>
                        <div
                          className={`text-[11px] font-mono-tabular ${
                            isUp ? 'text-[#22c55e]' : 'text-[#ef4444]'
                          }`}
                        >
                          {formatPercent(ticker?.price24hPcnt)}
                        </div>
                      </div>

                      <div
                        className={`text-right w-14 text-[11px] font-mono-tabular ${
                          (ticker?.fundingRate ?? 0) >= 0 ? 'text-[#d97706]' : 'text-[#22c55e]'
                        }`}
                      >
                        {formatFundingRate(ticker?.fundingRate)}
                      </div>
                    </button>

                    {(watchlist.length > 1 || activeList?.isRedFlag) && (
                      <button
                        type="button"
                        onClick={() => onRemoveSymbol(symbol)}
                        aria-label={`Remove ${symbol} from watchlist`}
                        className="opacity-60 group-hover:opacity-100 p-1 text-[#8b96a8] hover:text-[#ef4444] transition-opacity cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
