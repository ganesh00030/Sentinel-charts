import { useEffect, useMemo, useState } from 'react';
import { Layers } from 'lucide-react';
import type { BybitTicker, OrderbookLevel } from '../../shared/types';
import { formatPrice, formatQty } from '../lib/format';
import {
  formatTickSizeLabel,
  getDecimalsForTickSize,
  getSelectableTickSizes,
  groupOrderbookLevels,
} from '../lib/orderbookGrouping';

interface OrderbookAndLiqPanelProps {
  symbol: string;
  priceScale: number;
  tickSize?: number;
  ticker?: BybitTicker;
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
}

export function OrderbookAndLiqPanel({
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

  // Reset selected tick size cleanly when switching instruments if current choice is out of range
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

  const bestAsk = asks[0]?.price;
  const bestBid = bids[0]?.price;
  const spread =
    bestAsk !== undefined && bestBid !== undefined ? bestAsk - bestBid : undefined;
  const spreadBps =
    spread !== undefined && bestBid ? (spread / bestBid) * 10_000 : undefined;

  return (
    <div className="space-y-4">
      <section
        aria-label="Live Orderbook Depth"
        className="bg-[#11161f] border border-[#1f2736] rounded-lg overflow-hidden"
      >
        <div className="px-3.5 py-2.5 border-b border-[#1f2736] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="font-sentinel text-xs font-bold tracking-wider uppercase text-[#e6edf3] whitespace-nowrap">
                {groupingEnabled ? 'Orderbook' : 'Orderbook (50)'}
              </h2>
              {groupingEnabled && (
                <span
                  data-testid="orderbook-grouped-badge"
                  className="px-1.5 py-0.5 rounded bg-[#10b981]/15 text-[#10b981] text-[10px] font-mono-tabular font-semibold whitespace-nowrap"
                >
                  {formatTickSizeLabel(selectedTickSize)}
                </span>
              )}
            </div>

            {/* Grouping Toggle + Selectable Tick Size */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="orderbook-group-toggle"
                onClick={() => setGroupingEnabled((v) => !v)}
                aria-pressed={groupingEnabled}
                aria-label={
                  groupingEnabled
                    ? 'Disable orderbook tick size grouping'
                    : 'Enable orderbook tick size grouping'
                }
                title={
                  groupingEnabled
                    ? `Grouping ON (${formatTickSizeLabel(selectedTickSize)} tick buckets) — Click to view raw levels`
                    : 'Group orderbook levels by tick size for cleaner depth analysis'
                }
                className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[10px] font-semibold tracking-wide transition-colors cursor-pointer whitespace-nowrap ${
                  groupingEnabled
                    ? 'bg-[#10b981]/15 border-[#10b981]/50 text-[#10b981] hover:bg-[#10b981]/25'
                    : 'bg-[#0b0e14] border-[#1f2736] text-[#8b96a8] hover:text-[#e6edf3] hover:border-[#334155]'
                }`}
              >
                <Layers className="w-3 h-3" aria-hidden="true" />
                <span>Group</span>
              </button>

              <select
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
                className={`h-[26px] px-1.5 rounded border text-[11px] font-mono-tabular transition-colors cursor-pointer focus:outline-none focus:border-[#10b981] ${
                  groupingEnabled
                    ? 'bg-[#0b0e14] border-[#10b981]/45 text-[#e6edf3]'
                    : 'bg-[#0b0e14] border-[#1f2736] text-[#8b96a8] hover:text-[#e6edf3]'
                }`}
              >
                {tickSizeOptions.map((step) => (
                  <option key={step} value={String(step)} className="bg-[#0b0e14] text-[#e6edf3]">
                    {formatTickSizeLabel(step)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {groupingEnabled && (
            <div
              role="group"
              aria-label="Quick tick size presets"
              className="flex items-center gap-1 flex-wrap"
            >
              <span className="text-[10px] text-[#64748b] mr-1">Tick:</span>
              {tickSizeOptions.map((step) => {
                const isActive = Math.abs(step - selectedTickSize) < 1e-12;
                return (
                  <button
                    key={step}
                    type="button"
                    data-testid={`orderbook-tick-option-${formatTickSizeLabel(step)}`}
                    onClick={() => setSelectedTickSize(step)}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tabular transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#10b981] text-[#07090e] font-bold'
                        : 'bg-[#0b0e14] text-[#8b96a8] hover:text-[#f1f5f9] border border-[#1a2230]'
                    }`}
                  >
                    {formatTickSizeLabel(step)}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 px-4 py-2 text-[11px] text-[#8b96a8] border-b border-[#1a2230]">
          <span>Price</span>
          <span className="text-right">Size</span>
        </div>

        <div className="px-4 py-2 space-y-0.5 font-mono-tabular text-xs">
          {displayAsks.length === 0 ? (
            <div className="py-6 text-center text-[#8b96a8]">Loading orderbook asks...</div>
          ) : (
            displayAsks.map((level) => {
              const widthPct = Math.min(100, (level.size / maxDepth) * 100);
              return (
                <div
                  key={`ask-${level.price}`}
                  className="relative grid grid-cols-2 py-1 px-1.5 rounded overflow-hidden"
                >
                  <div
                    className="absolute inset-y-0 right-0 bg-[#ef4444]/12 pointer-events-none"
                    style={{ width: `${widthPct}%` }}
                  />
                  <span className="relative text-[#ef4444]">
                    {formatPrice(level.price, effectivePriceScale)}
                  </span>
                  <span className="relative text-right text-[#c9d1d9]">
                    {formatQty(level.size)}
                  </span>
                </div>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 bg-[#0e131b] border-y border-[#1a2230] flex items-center justify-between text-xs font-mono-tabular">
          <span className="text-[#8b96a8]">Spread</span>
          <span className="text-[#e6edf3]">
            {spread !== undefined
              ? `${formatPrice(spread, priceScale)} (${spreadBps?.toFixed(2)} bps)`
              : '—'}
          </span>
        </div>

        <div className="px-4 py-2 space-y-0.5 font-mono-tabular text-xs">
          {displayBids.length === 0 ? (
            <div className="py-6 text-center text-[#8b96a8]">Loading orderbook bids...</div>
          ) : (
            displayBids.map((level) => {
              const widthPct = Math.min(100, (level.size / maxDepth) * 100);
              return (
                <div
                  key={`bid-${level.price}`}
                  className="relative grid grid-cols-2 py-1 px-1.5 rounded overflow-hidden"
                >
                  <div
                    className="absolute inset-y-0 right-0 bg-[#22c55e]/12 pointer-events-none"
                    style={{ width: `${widthPct}%` }}
                  />
                  <span className="relative text-[#22c55e]">
                    {formatPrice(level.price, effectivePriceScale)}
                  </span>
                  <span className="relative text-right text-[#c9d1d9]">
                    {formatQty(level.size)}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}

