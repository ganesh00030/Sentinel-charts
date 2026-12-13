import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { isCryptocapUsdtD, type BybitPerpInstrument } from '../../shared/types';
import { rankAndFilterInstruments, type SymbolExchangeFilter } from '../lib/symbolSearch';
import {
  RedListContextMenu,
  RedTagFlagIcon,
  useLongPressRedListMenu,
} from './RedTagFlagIcon';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ScrollArea } from '@/components/ui/scroll-area';

interface SymbolSearchModalProps {
  open: boolean;
  initialQuery?: string;
  instruments: BybitPerpInstrument[];
  instrumentsLoading?: boolean;
  onRetryLoadInstruments?: () => void;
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
  instrumentsLoading = false,
  onRetryLoadInstruments,
  watchlist,
  redFlagSymbols = [],
  onSelectSymbol,
  onAddToWatchlist,
  onRemoveFromWatchlist,
  onToggleRedFlagSymbol,
  onClose,
}: SymbolSearchModalProps) {
  const [query, setQuery] = useState(initialQuery);
  const [exchangeFilter, setExchangeFilter] = useState<SymbolExchangeFilter>('all');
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
      if (instruments.length <= 1 && onRetryLoadInstruments) {
        onRetryLoadInstruments();
      }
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
  }, [open, initialQuery, closeRedListMenu, instruments.length, onRetryLoadInstruments]);

  const hasTypedQuery = query.trim().length > 0;
  const filtered = useMemo(
    () =>
      hasTypedQuery
        ? rankAndFilterInstruments(instruments, query, {
            exchangeFilter,
            limit: 80,
            watchlist,
          })
        : [],
    [hasTypedQuery, instruments, query, exchangeFilter, watchlist]
  );

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent
        showCloseButton={false}
        data-testid="symbol-search-modal"
        className="w-full sm:max-w-xl p-0 gap-0 rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl overflow-hidden flex flex-col max-h-[82dvh] sm:max-h-[78vh] z-[70]"
      >
        <DialogHeader className="px-4 py-3.5 border-b border-border flex flex-row items-center justify-between gap-3 space-y-0 shrink-0">
          <div className="flex items-center gap-2.5">
            <DialogTitle className="text-sm font-semibold text-foreground">
              Symbol Search
            </DialogTitle>
            {instrumentsLoading && (
              <RefreshCw
                className="w-3.5 h-3.5 text-chart-2 animate-spin"
                aria-label="Loading USDT pairs"
              />
            )}
          </div>
          <div className="flex items-center gap-2">
            {hasTypedQuery && (
              <Badge
                variant="outline"
                className="font-mono-tabular text-[11px] bg-muted/60 text-foreground border-border px-2.5 py-0.5"
              >
                {filtered.length} {filtered.length === 1 ? 'pair' : 'pairs'}
              </Badge>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={onClose}
              aria-label="Close symbol search"
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </Button>
          </div>
        </DialogHeader>

        <div className="p-3.5 border-b border-border space-y-2.5 shrink-0">
          <div className="relative flex-1">
            <Search
              className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <Input
              ref={inputRef}
              type="text"
              autoFocus
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="characters"
              spellCheck={false}
              enterKeyHint="search"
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
              className="h-9 bg-background/70 border-input pl-9 pr-9 text-sm text-foreground placeholder:text-muted-foreground"
            />
            {query && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                aria-label="Clear symbol search"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </Button>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <Tabs
              value={exchangeFilter}
              onValueChange={(val) => setExchangeFilter(val as SymbolExchangeFilter)}
            >
              <TabsList aria-label="Filter by exchange" className="h-8 bg-muted/80 p-0.5">
                <TabsTrigger value="all" className="text-[11px] font-semibold px-3 h-7">
                  All
                </TabsTrigger>
                <TabsTrigger value="bybit" className="text-[11px] font-semibold px-3 h-7">
                  Bybit
                </TabsTrigger>
                <TabsTrigger value="cryptocap" className="text-[11px] font-semibold px-3 h-7">
                  CRYPTOCAP
                </TabsTrigger>
              </TabsList>
            </Tabs>

            {instruments.length <= 1 && onRetryLoadInstruments && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={onRetryLoadInstruments}
                disabled={instrumentsLoading}
                className="text-[11px] font-medium text-chart-1 border-border"
              >
                <RefreshCw
                  className={`w-3 h-3 ${instrumentsLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{instrumentsLoading ? 'Loading pairs...' : 'Reload all pairs'}</span>
              </Button>
            )}
          </div>
        </div>

        {hasTypedQuery && (
          <div className="px-4 py-2 text-xs font-medium text-muted-foreground shrink-0 border-b border-border/50">
            Markets
          </div>
        )}

        <ScrollArea className="flex-1 min-h-0">
          <div className="p-2 divide-y divide-border/50">
            {!hasTypedQuery ? (
              <div className="p-8 text-center space-y-2.5">
                <div className="text-xs text-muted-foreground">
                  {instrumentsLoading
                    ? 'Loading Bybit USDT perpetual pairs...'
                    : exchangeFilter === 'cryptocap'
                      ? 'Type USDT.D or CRYPTOCAP to search dominance index.'
                      : 'Type a ticker symbol to search (e.g. BTC, ETH, SOL, USDT.D).'}
                </div>
                {!instrumentsLoading && instruments.length <= 1 && onRetryLoadInstruments && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={onRetryLoadInstruments}
                    className="text-xs font-semibold"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Retry loading Bybit pairs</span>
                  </Button>
                )}
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-8 text-center space-y-2.5">
                <div className="text-xs text-muted-foreground">
                  {instrumentsLoading
                    ? 'Loading Bybit USDT perpetual pairs...'
                    : `No active contracts or CRYPTOCAP:USDT.D match "${query}".`}
                </div>
                {!instrumentsLoading && instruments.length <= 1 && onRetryLoadInstruments && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={onRetryLoadInstruments}
                    className="text-xs font-semibold"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Retry loading Bybit pairs</span>
                  </Button>
                )}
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
                    className="px-2.5 py-2.5 rounded-lg flex items-center justify-between gap-3 hover:bg-accent/70 transition-colors select-none"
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
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                          {isRedFlagged && (
                            <RedTagFlagIcon className="w-3 h-3 text-destructive shrink-0" />
                          )}
                          <span>{inst.symbol}</span>
                          {isCryptocap && (
                            <Badge
                              variant="outline"
                              className="px-1.5 py-0 text-[10px] border-chart-2/50 text-chart-1 bg-chart-2/15"
                            >
                              CRYPTOCAP
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground truncate">
                          {isCryptocap
                            ? `${inst.instrumentType ?? 'Index crypto'} · ${inst.fullName ?? 'Market Cap USDT Dominance, %'}`
                            : `Bybit Perpetual · ${inst.baseCoin}`}
                        </div>
                      </div>
                      <div className="text-right text-[11px] font-mono-tabular text-muted-foreground shrink-0">
                        <div>{isCryptocap ? 'Measure %' : `Max ${inst.maxLeverage}x`}</div>
                        <div>{isCryptocap ? `Tick ${inst.tickSize}%` : `Tick ${inst.tickSize}`}</div>
                      </div>
                    </button>

                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (inWatchlist) {
                          onRemoveFromWatchlist(inst.symbol);
                        } else {
                          onAddToWatchlist(inst.symbol);
                        }
                      }}
                      disabled={inWatchlist && watchlist.length <= 1}
                      aria-label={
                        inWatchlist
                          ? `Remove ${inst.symbol} from watchlist`
                          : `Add ${inst.symbol} to watchlist`
                      }
                      className={
                        inWatchlist
                          ? 'text-muted-foreground hover:text-destructive border-border'
                          : 'text-muted-foreground hover:text-foreground border-border'
                      }
                    >
                      {inWatchlist ? (
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </Button>
                  </div>
                );
              })
            )}
          </div>
        </ScrollArea>

        {onToggleRedFlagSymbol && (
          <RedListContextMenu
            menu={redListMenu}
            isRedFlagged={redListMenu ? redFlagSet.has(redListMenu.symbol) : false}
            onToggleRedFlag={onToggleRedFlagSymbol}
            onClose={closeRedListMenu}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
