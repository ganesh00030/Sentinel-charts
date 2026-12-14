import { memo } from 'react';
import {
  CRYPTOCAP_USDTD_INSTRUMENT,
  isCryptocapUsdtD,
  type BybitTicker,
} from '../../shared/types';
import { formatPercent, formatPrice, formatQty } from '../lib/format';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

interface OrderbookAndLiqPanelProps {
  symbol: string;
  priceScale: number;
  ticker?: BybitTicker;
}

export const OrderbookAndLiqPanel = memo(function OrderbookAndLiqPanel({
  symbol,
  priceScale,
  ticker,
}: OrderbookAndLiqPanelProps) {
  if (isCryptocapUsdtD(symbol)) {
    return (
      <div className="space-y-4">
        <Card size="sm" aria-label="Symbol info">
          <CardHeader className="border-b border-border pb-3">
            <CardTitle className="font-sentinel text-xs font-bold tracking-wider uppercase">
              Symbol Info
            </CardTitle>
            <CardDescription className="text-[11px]">
              {CRYPTOCAP_USDTD_INSTRUMENT.fullName}
            </CardDescription>
            <CardAction>
              <Badge variant="secondary" className="text-[10px]">
                CRYPTOCAP
              </Badge>
            </CardAction>
          </CardHeader>

          <CardContent className="p-4 grid grid-cols-2 gap-3 text-xs">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Symbol</div>
              <div className="font-semibold text-foreground mt-0.5">
                {CRYPTOCAP_USDTD_INSTRUMENT.baseCoin}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Type</div>
              <div className="font-semibold text-foreground mt-0.5">Dominance Index (%)</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Last</div>
              <div className="font-mono-tabular font-semibold text-foreground mt-0.5">
                {ticker?.lastPrice ? `${formatPrice(ticker.lastPrice, priceScale)}%` : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">24h Change</div>
              <div
                className={`font-mono-tabular font-semibold mt-0.5 ${
                  (ticker?.price24hPcnt ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {ticker ? formatPercent(ticker.price24hPcnt * 100) : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">24h High</div>
              <div className="font-mono-tabular text-foreground mt-0.5">
                {ticker?.highPrice24h ? `${formatPrice(ticker.highPrice24h, priceScale)}%` : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">24h Low</div>
              <div className="font-mono-tabular text-foreground mt-0.5">
                {ticker?.lowPrice24h ? `${formatPrice(ticker.lowPrice24h, priceScale)}%` : '--'}
              </div>
            </div>
          </CardContent>

          <CardFooter className="border-t border-border bg-muted/20 text-[11px] text-muted-foreground">
            USDT.D is a market-cap dominance index refreshed every 15 minutes — orderbook depth is disabled.
          </CardFooter>
        </Card>
      </div>
    );
  }

  const bestBid = ticker?.bid1Price && ticker.bid1Price > 0 ? ticker.bid1Price : undefined;
  const bestAsk = ticker?.ask1Price && ticker.ask1Price > 0 ? ticker.ask1Price : undefined;
  const spread =
    bestAsk !== undefined && bestBid !== undefined && bestAsk >= bestBid
      ? bestAsk - bestBid
      : undefined;
  const spreadBps =
    spread !== undefined && bestBid && bestBid > 0 ? (spread / bestBid) * 10_000 : undefined;

  return (
    <div className="space-y-3">
      <Card size="sm" aria-label="Lightweight Top-of-Book and Market Summary">
        <CardHeader className="border-b border-border pb-3">
          <CardTitle className="font-sentinel text-xs font-bold tracking-wider uppercase">
            Top of Book
          </CardTitle>
          <CardDescription className="text-[11px] font-mono-tabular">
            {symbol} · Lightweight Ticker BBO
          </CardDescription>
          <CardAction>
            <Badge variant="outline" className="text-[10px] font-mono-tabular">
              Low Bandwidth
            </Badge>
          </CardAction>
        </CardHeader>

        <CardContent className="p-3.5 space-y-3">
          {/* Best Bid / Best Ask / Spread */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-emerald-300/80">Best Bid</div>
              <div className="font-mono-tabular text-sm font-bold text-emerald-400 mt-0.5">
                {bestBid !== undefined ? formatPrice(bestBid, priceScale) : '--'}
              </div>
            </div>
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-rose-300/80">Best Ask</div>
              <div className="font-mono-tabular text-sm font-bold text-rose-400 mt-0.5">
                {bestAsk !== undefined ? formatPrice(bestAsk, priceScale) : '--'}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-md border border-border bg-muted/25 px-3 py-2 text-xs">
            <span className="text-muted-foreground">Last / Spread</span>
            <span className="font-mono-tabular font-semibold text-foreground">
              {ticker?.lastPrice ? formatPrice(ticker.lastPrice, priceScale) : '--'}
              {spread !== undefined && (
                <span className="text-[11px] text-muted-foreground ml-1.5">
                  ({formatPrice(spread, priceScale)}
                  {spreadBps !== undefined ? ` / ${spreadBps.toFixed(2)} bps` : ''})
                </span>
              )}
            </span>
          </div>

          {/* Lightweight 24h Market Stats from existing ticker */}
          <div className="grid grid-cols-2 gap-3 pt-1 text-xs">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">24h Change</div>
              <div
                className={`font-mono-tabular font-semibold mt-0.5 ${
                  (ticker?.price24hPcnt ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {ticker ? formatPercent(ticker.price24hPcnt * 100) : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">24h Volume</div>
              <div className="font-mono-tabular text-foreground mt-0.5">
                {ticker?.volume24h ? formatQty(ticker.volume24h) : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">24h High</div>
              <div className="font-mono-tabular text-foreground mt-0.5">
                {ticker?.highPrice24h ? formatPrice(ticker.highPrice24h, priceScale) : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">24h Low</div>
              <div className="font-mono-tabular text-foreground mt-0.5">
                {ticker?.lowPrice24h ? formatPrice(ticker.lowPrice24h, priceScale) : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Open Interest</div>
              <div className="font-mono-tabular text-foreground mt-0.5">
                {ticker?.openInterestValue ? `$${formatQty(ticker.openInterestValue)}` : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">24h Turnover</div>
              <div className="font-mono-tabular text-foreground mt-0.5">
                {ticker?.turnover24h ? `$${formatQty(ticker.turnover24h)}` : '--'}
              </div>
            </div>
          </div>
        </CardContent>

        <CardFooter className="border-t border-border bg-muted/20 text-[11px] text-muted-foreground">
          Heavy 50-level L2 orderbook depth streaming is disabled to conserve bandwidth.
        </CardFooter>
      </Card>
    </div>
  );
});
