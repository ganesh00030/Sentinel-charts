import { memo, useEffect, useMemo, useState } from 'react';
import { Layers } from 'lucide-react';
import {
  CRYPTOCAP_USDTD_INSTRUMENT,
  isCryptocapUsdtD,
  type BybitTicker,
  type OrderbookLevel,
} from '../../shared/types';
import { formatPercent, formatPrice, formatQty } from '../lib/format';
import {
  formatTickSizeLabel,
  getDecimalsForTickSize,
  getSelectableTickSizes,
  groupOrderbookLevels,
} from '../lib/orderbookGrouping';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Progress } from '@/components/ui/progress';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Toggle } from '@/components/ui/toggle';

interface OrderbookAndLiqPanelProps {
  symbol: string;
  priceScale: number;
  tickSize?: number;
  ticker?: BybitTicker;
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
}

export const OrderbookAndLiqPanel = memo(function OrderbookAndLiqPanel({
  symbol,
  priceScale,
  tickSize,
  ticker,
  bids,
  asks,
}: OrderbookAndLiqPanelProps) {
  const referencePrice = ticker?.lastPrice ?? bids[0]?.price ?? asks[0]?.price;
  const priceMagnitude =
    referencePrice !== undefined && Number.isFinite(referencePrice) && referencePrice > 0
      ? Math.pow(10, Math.floor(Math.log10(referencePrice)))
      : 0;
  const tickSizeOptions = useMemo(
    () =>
      getSelectableTickSizes(
        tickSize,
        priceScale,
        priceMagnitude > 0 ? priceMagnitude * 5 : undefined
      ),
    [tickSize, priceScale, priceMagnitude]
  );

  const [groupingEnabled, setGroupingEnabled] = useState(false);
  const [selectedTickSize, setSelectedTickSize] = useState<number>(() => {
    const initial = getSelectableTickSizes(
      tickSize,
      priceScale,
      priceMagnitude > 0 ? priceMagnitude * 5 : undefined
    );
    return initial[Math.min(1, initial.length - 1)] ?? initial[0] ?? 0.1;
  });

  useEffect(() => {
    setSelectedTickSize((prev) => {
      if (tickSizeOptions.some((opt) => Math.abs(opt - prev) < 1e-12)) {
        return prev;
      }
      return tickSizeOptions[Math.min(1, tickSizeOptions.length - 1)] ?? tickSizeOptions[0] ?? 0.1;
    });
  }, [symbol, tickSizeOptions]);

  const effectivePriceScale = groupingEnabled
    ? getDecimalsForTickSize(selectedTickSize, priceScale)
    : priceScale;

  const displayAsks = useMemo(() => {
    const source = groupingEnabled
      ? groupOrderbookLevels(asks, selectedTickSize, 'ask', 10)
      : asks.slice(0, 10);
    return source.slice(0, 10).reverse();
  }, [asks, groupingEnabled, selectedTickSize]);

  const displayBids = useMemo(() => {
    const source = groupingEnabled
      ? groupOrderbookLevels(bids, selectedTickSize, 'bid', 10)
      : bids.slice(0, 10);
    return source.slice(0, 10);
  }, [bids, groupingEnabled, selectedTickSize]);

  const maxDepth = Math.max(
    1,
    ...displayAsks.map((l) => l.size),
    ...displayBids.map((l) => l.size)
  );

  const totalBidVol = displayBids.reduce((acc, l) => acc + l.size, 0);
  const totalAskVol = displayAsks.reduce((acc, l) => acc + l.size, 0);
  const bidRatioPct =
    totalBidVol + totalAskVol > 0
      ? Math.round((totalBidVol / (totalBidVol + totalAskVol)) * 100)
      : 50;

  const bestAsk = asks[0]?.price;
  const bestBid = bids[0]?.price;
  const spread =
    bestAsk !== undefined && bestBid !== undefined ? bestAsk - bestBid : undefined;
  const spreadBps =
    spread !== undefined && bestBid ? (spread / bestBid) * 10_000 : undefined;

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
                {CRYPTOCAP_USDTD_INSTRUMENT.symbol}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Last</div>
              <div className="font-mono-tabular font-semibold text-foreground mt-0.5">
                {ticker?.lastPrice !== undefined
                  ? `${formatPrice(ticker.lastPrice, 3)}% (${formatPercent(ticker.price24hPcnt)})`
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Type</div>
              <div className="text-foreground/90 mt-0.5">{CRYPTOCAP_USDTD_INSTRUMENT.instrumentType}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Point value</div>
              <div className="font-mono-tabular text-foreground/90 mt-0.5">1</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Listed exchange</div>
              <div className="text-foreground/90 mt-0.5">CRYPTOCAP</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Exchange</div>
              <div className="text-foreground/90 mt-0.5">CRYPTOCAP</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Measure</div>
              <div className="text-foreground/90 mt-0.5">Percent</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Pip size</div>
              <div className="font-mono-tabular text-foreground/90 mt-0.5">0.001</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Tick size</div>
              <div className="font-mono-tabular text-foreground/90 mt-0.5">0.001%</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Timezone</div>
              <div className="text-foreground/90 mt-0.5">UTC · All sessions</div>
            </div>
          </CardContent>
          <CardFooter className="text-[11px] text-muted-foreground">
            Index feeds do not carry an exchange orderbook; dominance price &amp; candles stream live in UTC.
          </CardFooter>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Card size="sm" aria-label="Live Orderbook Depth" className="gap-0 py-0 overflow-hidden">
        <CardHeader className="px-3.5 py-2.5 border-b border-border space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <CardTitle className="font-sentinel text-xs font-bold tracking-wider uppercase whitespace-nowrap">
                {groupingEnabled ? 'Orderbook' : 'Orderbook (50)'}
              </CardTitle>
              {groupingEnabled && (
                <Badge
                  data-testid="orderbook-grouped-badge"
                  variant="secondary"
                  className="text-[10px] h-4 px-1.5 font-mono-tabular text-emerald-500"
                >
                  {formatTickSizeLabel(selectedTickSize)}
                </Badge>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <Toggle
                size="sm"
                variant="outline"
                data-testid="orderbook-group-toggle"
                pressed={groupingEnabled}
                onPressedChange={setGroupingEnabled}
                aria-label={
                  groupingEnabled
                    ? 'Disable orderbook tick size grouping'
                    : 'Enable orderbook tick size grouping'
                }
                className="h-7 px-2 text-[10px] font-semibold gap-1"
              >
                <Layers className="size-3" aria-hidden="true" />
                <span>Group</span>
              </Toggle>

              <NativeSelect
                size="sm"
                data-testid="orderbook-tick-select"
                aria-label="Orderbook grouping tick size"
                value={String(selectedTickSize)}
                onChange={(e) => {
                  const nextTick = Number(e.target.value);
                  if (Number.isFinite(nextTick) && nextTick > 0) {
                    setSelectedTickSize(nextTick);
                    if (!groupingEnabled) setGroupingEnabled(true);
                  }
                }}
                className="w-20 font-mono-tabular text-[11px]"
              >
                {tickSizeOptions.map((step) => (
                  <NativeSelectOption key={step} value={String(step)}>
                    {formatTickSizeLabel(step)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          </div>

          {groupingEnabled && (
            <div
              role="group"
              aria-label="Quick tick size presets"
              className="flex items-center gap-1 flex-wrap"
            >
              <span className="text-[10px] text-muted-foreground mr-1">Tick:</span>
              {tickSizeOptions.map((step) => {
                const isActive = Math.abs(step - selectedTickSize) < 1e-12;
                return (
                  <Button
                    key={step}
                    type="button"
                    size="xs"
                    variant={isActive ? 'default' : 'outline'}
                    data-testid={`orderbook-tick-option-${formatTickSizeLabel(step)}`}
                    onClick={() => setSelectedTickSize(step)}
                    className="h-5 px-1.5 text-[10px] font-mono-tabular"
                  >
                    {formatTickSizeLabel(step)}
                  </Button>
                );
              })}
            </div>
          )}
        </CardHeader>

        <CardContent className="p-0">
          <Table className="text-xs font-mono-tabular">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="h-7 px-3.5 text-[11px]">Price</TableHead>
                <TableHead className="h-7 px-3.5 text-right text-[11px]">Size</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {displayAsks.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={2} className="p-3 space-y-1.5">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Skeleton key={i} className="h-4 w-full" />
                    ))}
                  </TableCell>
                </TableRow>
              ) : (
                displayAsks.map((level) => {
                  const widthPct = Math.min(100, (level.size / maxDepth) * 100);
                  return (
                    <TableRow
                      key={`ask-${level.price}`}
                      className="border-0 hover:bg-muted/40 relative"
                      style={{
                        backgroundImage: `linear-gradient(to left, rgba(244, 63, 94, 0.14) ${widthPct}%, transparent ${widthPct}%)`,
                      }}
                    >
                      <TableCell className="py-1 px-3.5 text-rose-500">
                        {formatPrice(level.price, effectivePriceScale)}
                      </TableCell>
                      <TableCell className="py-1 px-3.5 text-right text-foreground">
                        {formatQty(level.size)}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>

          <div className="px-3.5 py-2 bg-muted/40 border-y border-border space-y-1.5">
            <div className="flex items-center justify-between text-xs font-mono-tabular">
              <span className="text-muted-foreground">Spread</span>
              <span className="text-foreground font-medium">
                {spread !== undefined
                  ? `${formatPrice(spread, priceScale)} (${spreadBps?.toFixed(2)} bps)`
                  : '—'}
              </span>
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] font-mono-tabular">
                <span className="text-emerald-500">Bid {bidRatioPct}%</span>
                <span className="text-rose-500">Ask {100 - bidRatioPct}%</span>
              </div>
              <Progress
                value={bidRatioPct}
                className="[&_[data-slot=progress-track]]:bg-rose-500/35 [&_[data-slot=progress-indicator]]:bg-emerald-500"
              />
            </div>
          </div>

          <Table className="text-xs font-mono-tabular">
            <TableBody>
              {displayBids.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={2} className="p-3 space-y-1.5">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Skeleton key={i} className="h-4 w-full" />
                    ))}
                  </TableCell>
                </TableRow>
              ) : (
                displayBids.map((level) => {
                  const widthPct = Math.min(100, (level.size / maxDepth) * 100);
                  return (
                    <TableRow
                      key={`bid-${level.price}`}
                      className="border-0 hover:bg-muted/40 relative"
                      style={{
                        backgroundImage: `linear-gradient(to left, rgba(16, 185, 129, 0.14) ${widthPct}%, transparent ${widthPct}%)`,
                      }}
                    >
                      <TableCell className="py-1 px-3.5 text-emerald-500">
                        {formatPrice(level.price, effectivePriceScale)}
                      </TableCell>
                      <TableCell className="py-1 px-3.5 text-right text-foreground">
                        {formatQty(level.size)}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
});
