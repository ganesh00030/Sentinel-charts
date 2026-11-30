import { useEffect, useMemo, useRef, useState } from 'react';
import { Layers } from 'lucide-react';
import type { BybitLiquidationEvent, BybitTicker, OrderbookLevel } from '../../shared/types';
import {
  formatCompactNumber,
  formatFundingRate,
  formatPrice,
  formatQty,
} from '../lib/format';
import { computeMarketSentiment } from '../lib/sentiment';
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
  liquidations: BybitLiquidationEvent[];
}

interface HeatmapSnapshot {
  ts: number;
  midPrice: number;
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
}

const MAX_HEATMAP_FRAMES = 48;
const HEATMAP_BINS = 28;

export function OrderbookAndLiqPanel({
  symbol,
  priceScale,
  tickSize,
  ticker,
  bids,
  asks,
  liquidations,
}: OrderbookAndLiqPanelProps) {
  const heatmapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawHeatmapRef = useRef<() => void>(() => {});
  const heatmapHistoryRef = useRef<{ symbol: string; frames: HeatmapSnapshot[] }>({
    symbol,
    frames: [],
  });
  const lastCaptureAtRef = useRef<number>(0);

  const referencePrice = ticker?.lastPrice ?? bids[0]?.price ?? asks[0]?.price;
  const priceMagnitude =
    referencePrice !== undefined && Number.isFinite(referencePrice) && referencePrice > 0
      ? Math.pow(10, Math.floor(Math.log10(referencePrice)))
      : 0;
  const tickSizeOptions = useMemo(
    () => getSelectableTickSizes(tickSize, priceScale, priceMagnitude > 0 ? priceMagnitude * 5 : undefined),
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

  const sentiment = useMemo(
    () => computeMarketSentiment(bids, asks, ticker),
    [bids, asks, ticker]
  );

  const peakBookWall = useMemo(() => {
    let maxBid = 0;
    let maxAsk = 0;
    for (const b of bids) if (b.size > maxBid) maxBid = b.size;
    for (const a of asks) if (a.size > maxAsk) maxAsk = a.size;
    return { maxBid, maxAsk };
  }, [bids, asks]);

  // Capture rolling depth snapshots and paint the real-time Orderbook Heatmap canvas
  useEffect(() => {
    if (heatmapHistoryRef.current.symbol !== symbol) {
      heatmapHistoryRef.current = { symbol, frames: [] };
      lastCaptureAtRef.current = 0;
    }

    const now = Date.now();
    if ((bids.length > 0 || asks.length > 0) && (now - lastCaptureAtRef.current >= 240 || heatmapHistoryRef.current.frames.length === 0)) {
      const midPrice =
        bestBid !== undefined && bestAsk !== undefined
          ? (bestBid + bestAsk) / 2
          : (ticker?.lastPrice ?? bids[0]?.price ?? asks[0]?.price ?? 0);
      if (midPrice > 0) {
        const nextFrames = [
          ...heatmapHistoryRef.current.frames,
          {
            ts: now,
            midPrice,
            bids: bids.slice(0, 40),
            asks: asks.slice(0, 40),
          },
        ].slice(-MAX_HEATMAP_FRAMES);
        heatmapHistoryRef.current = { symbol, frames: nextFrames };
        lastCaptureAtRef.current = now;
      }
    }

    const canvas = heatmapCanvasRef.current;
    if (!canvas) return;
    const drawHeatmap = () => {
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(220, Math.floor(rect.width || canvas.clientWidth || 300));
      const height = Math.max(150, Math.floor(rect.height || canvas.clientHeight || 176));
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Background
      ctx.fillStyle = '#090d14';
      ctx.fillRect(0, 0, width, height);

      const frames = heatmapHistoryRef.current.frames;
      if (frames.length === 0) {
        ctx.fillStyle = '#64748b';
        ctx.font = '600 11px "Chakra Petch", "JetBrains Mono", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`Waiting for ${symbol} depth snapshots...`, width / 2, height / 2);
        ctx.restore();
        return;
      }

      const latest = frames[frames.length - 1];
      let minPrice = Infinity;
      let maxPrice = -Infinity;
      for (const b of latest.bids) {
        if (b.price < minPrice) minPrice = b.price;
        if (b.price > maxPrice) maxPrice = b.price;
      }
      for (const a of latest.asks) {
        if (a.price < minPrice) minPrice = a.price;
        if (a.price > maxPrice) maxPrice = a.price;
      }
      if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice) || maxPrice <= minPrice) {
        const mid = latest.midPrice || 1;
        minPrice = mid * 0.996;
        maxPrice = mid * 1.004;
      }

      // Pad bounds slightly around live top-40 depth
      const pad = Math.max((maxPrice - minPrice) * 0.06, latest.midPrice * 0.0005);
      minPrice -= pad;
      maxPrice += pad;
      const priceSpan = maxPrice - minPrice;

      const axisW = 62;
      const profileW = Math.max(28, Math.round(width * 0.14));
      const plotW = Math.max(80, width - axisW - profileW);
      const binH = height / HEATMAP_BINS;

      // Aggregate each frame into price bins and find global max bucket volume
      let globalMaxVol = 1e-9;
      const binnedFrames = frames.map((frame) => {
        const bidBins = new Float64Array(HEATMAP_BINS);
        const askBins = new Float64Array(HEATMAP_BINS);
        for (const b of frame.bids) {
          if (b.price < minPrice || b.price > maxPrice) continue;
          const idx = Math.min(
            HEATMAP_BINS - 1,
            Math.max(0, Math.floor(((maxPrice - b.price) / priceSpan) * HEATMAP_BINS))
          );
          bidBins[idx] += b.size;
          if (bidBins[idx] > globalMaxVol) globalMaxVol = bidBins[idx];
        }
        for (const a of frame.asks) {
          if (a.price < minPrice || a.price > maxPrice) continue;
          const idx = Math.min(
            HEATMAP_BINS - 1,
            Math.max(0, Math.floor(((maxPrice - a.price) / priceSpan) * HEATMAP_BINS))
          );
          askBins[idx] += a.size;
          if (askBins[idx] > globalMaxVol) globalMaxVol = askBins[idx];
        }
        return { bidBins, askBins, midPrice: frame.midPrice };
      });

      // Draw subtle horizontal price grid
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.55)';
      ctx.lineWidth = 1;
      for (let g = 1; g <= 4; g += 1) {
        const gy = Math.round((height * g) / 5) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(width - axisW, gy);
        ctx.stroke();
      }

      // Draw time-depth intensity columns
      const colW = plotW / MAX_HEATMAP_FRAMES;
      const startCol = MAX_HEATMAP_FRAMES - binnedFrames.length;
      for (let f = 0; f < binnedFrames.length; f += 1) {
        const x = (startCol + f) * colW;
        const { bidBins, askBins } = binnedFrames[f];
        for (let b = 0; b < HEATMAP_BINS; b += 1) {
          const y = b * binH;
          const bv = bidBins[b];
          const av = askBins[b];
          if (bv > 0) {
            const norm = Math.pow(Math.min(1, bv / globalMaxVol), 0.65);
            if (norm > 0.03) {
              ctx.fillStyle =
                norm > 0.72
                  ? `rgba(0, 224, 255, ${(0.25 + norm * 0.68).toFixed(3)})`
                  : `rgba(16, 185, 129, ${(0.1 + norm * 0.68).toFixed(3)})`;
              ctx.fillRect(x, y, Math.ceil(colW) + 0.5, Math.ceil(binH));
            }
          }
          if (av > 0) {
            const norm = Math.pow(Math.min(1, av / globalMaxVol), 0.65);
            if (norm > 0.03) {
              ctx.fillStyle =
                norm > 0.72
                  ? `rgba(245, 158, 11, ${(0.25 + norm * 0.68).toFixed(3)})`
                  : `rgba(244, 63, 94, ${(0.1 + norm * 0.68).toFixed(3)})`;
              ctx.fillRect(x, y, Math.ceil(colW) + 0.5, Math.ceil(binH));
            }
          }
        }
      }

      // Draw live rightmost orderbook depth histogram strip
      const latestBins = binnedFrames[binnedFrames.length - 1];
      ctx.fillStyle = 'rgba(13, 18, 28, 0.85)';
      ctx.fillRect(plotW, 0, profileW, height);
      for (let b = 0; b < HEATMAP_BINS; b += 1) {
        const y = b * binH;
        const bv = latestBins.bidBins[b];
        const av = latestBins.askBins[b];
        if (bv > 0) {
          const bw = Math.max(2, (bv / globalMaxVol) * (profileW - 3));
          ctx.fillStyle = 'rgba(16, 185, 129, 0.78)';
          ctx.fillRect(plotW + profileW - bw, y + 0.5, bw, Math.max(1.5, binH - 1));
        }
        if (av > 0) {
          const aw = Math.max(2, (av / globalMaxVol) * (profileW - 3));
          ctx.fillStyle = 'rgba(244, 63, 94, 0.78)';
          ctx.fillRect(plotW + profileW - aw, y + 0.5, aw, Math.max(1.5, binH - 1));
        }
      }

      // Overlay continuous mid-price trace
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let f = 0; f < binnedFrames.length; f += 1) {
        const cx = (startCol + f + 0.5) * colW;
        const cy = Math.max(
          2,
          Math.min(height - 2, ((maxPrice - binnedFrames[f].midPrice) / priceSpan) * height)
        );
        if (f === 0) ctx.moveTo(cx, cy);
        else ctx.lineTo(cx, cy);
      }
      ctx.stroke();

      // Divider + price axis labels on right
      ctx.fillStyle = '#0b0f17';
      ctx.fillRect(width - axisW, 0, axisW, height);
      ctx.strokeStyle = '#1f2736';
      ctx.beginPath();
      ctx.moveTo(width - axisW + 0.5, 0);
      ctx.lineTo(width - axisW + 0.5, height);
      ctx.stroke();

      ctx.font = '500 9.5px "JetBrains Mono", monospace';
      ctx.fillStyle = '#8b96a8';
      ctx.textAlign = 'right';
      for (let t = 0; t <= 4; t += 1) {
        const frac = t / 4;
        const p = maxPrice - frac * priceSpan;
        const y = Math.max(10, Math.min(height - 4, frac * height + (t === 0 ? 10 : t === 4 ? -3 : 3)));
        ctx.fillText(formatPrice(p, priceScale), width - 5, y);
      }

      // Highlight live mid price pill on axis
      const midY = Math.max(
        9,
        Math.min(height - 9, ((maxPrice - latest.midPrice) / priceSpan) * height)
      );
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(width - axisW + 2, midY - 7, axisW - 4, 14);
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(formatPrice(latest.midPrice, priceScale), width - 5, midY + 3.5);

      ctx.restore();
    };

    drawHeatmapRef.current = drawHeatmap;
    drawHeatmap();
  }, [symbol, bids, asks, bestBid, bestAsk, ticker?.lastPrice, priceScale]);

  // Mount ResizeObserver once for the heatmap canvas (avoids disconnect/reconnect churn on live ticks)
  useEffect(() => {
    const canvas = heatmapCanvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      drawHeatmapRef.current();
    });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="space-y-4">
      {/* Market Sentiment Widget (Long/Short Ratio from Open Interest & Orderbook Imbalance) */}
      <section
        data-testid="market-sentiment-widget"
        aria-label="Market Sentiment Long Short Ratio"
        className="bg-[#11161f] border border-[#1f2736] rounded-lg p-3.5 space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-sentinel text-xs font-bold tracking-wider uppercase text-[#f1f5f9]">
              Market Sentiment · {symbol}
            </h2>
            <p className="text-[10px] text-[#8b96a8]">
              Open Interest &amp; Top-25 Orderbook Imbalance
            </p>
          </div>
          <span
            className={`px-2 py-0.5 rounded text-[10px] font-mono-tabular font-bold ${
              sentiment.longPct >= 53.5
                ? 'bg-[#10b981]/15 text-[#10b981]'
                : sentiment.longPct <= 46.5
                  ? 'bg-[#f43f5e]/15 text-[#f43f5e]'
                  : 'bg-[#1e293b] text-[#cbd5e1]'
            }`}
          >
            {sentiment.regime}
          </span>
        </div>

        <div className="flex items-baseline justify-between font-mono-tabular text-xs">
          <span className="text-[#10b981] font-bold">Long {sentiment.longPct.toFixed(1)}%</span>
          <span className="text-[11px] text-[#cbd5e1]">
            L/S Ratio <strong>{sentiment.longShortRatio.toFixed(2)}</strong>
          </span>
          <span className="text-[#f43f5e] font-bold">Short {sentiment.shortPct.toFixed(1)}%</span>
        </div>

        <div className="h-2.5 w-full rounded-full overflow-hidden bg-[#1e293b] flex">
          <div
            className="h-full bg-[#10b981] transition-all duration-300"
            style={{ width: `${sentiment.longPct}%` }}
          />
          <div
            className="h-full bg-[#f43f5e] transition-all duration-300"
            style={{ width: `${sentiment.shortPct}%` }}
          />
        </div>

        <div className="grid grid-cols-3 gap-2 pt-1 text-[10px] font-mono-tabular">
          <div className="bg-[#0b0e14] border border-[#1a2230] rounded px-2 py-1.5">
            <div className="text-[#64748b]">Book Bid %</div>
            <div className="text-[#e6edf3] font-semibold mt-0.5">
              {sentiment.orderbookBidSharePct.toFixed(1)}%
            </div>
          </div>
          <div className="bg-[#0b0e14] border border-[#1a2230] rounded px-2 py-1.5">
            <div className="text-[#64748b]">Open Int.</div>
            <div className="text-[#e6edf3] font-semibold mt-0.5">
              {sentiment.openInterestValue > 0
                ? `$${formatCompactNumber(sentiment.openInterestValue)}`
                : '—'}
            </div>
          </div>
          <div className="bg-[#0b0e14] border border-[#1a2230] rounded px-2 py-1.5">
            <div className="text-[#64748b]">Funding</div>
            <div
              className={`font-semibold mt-0.5 ${
                sentiment.fundingRate >= 0 ? 'text-[#f59e0b]' : 'text-[#10b981]'
              }`}
            >
              {formatFundingRate(sentiment.fundingRate)}
            </div>
          </div>
        </div>
      </section>

      {/* Real-Time Canvas Orderbook Heatmap */}
      <section
        data-testid="orderbook-heatmap-section"
        aria-label="Orderbook Liquidity Heatmap"
        className="bg-[#11161f] border border-[#1f2736] rounded-lg overflow-hidden"
      >
        <div className="px-3.5 py-2.5 border-b border-[#1f2736] flex items-center justify-between gap-2">
          <div>
            <h2 className="font-sentinel text-xs font-bold tracking-wider uppercase text-[#e6edf3]">
              Orderbook Heatmap · {symbol}
            </h2>
            <p className="text-[10px] text-[#8b96a8]">
              Live bid/ask resting liquidity intensity &amp; depth profile
            </p>
          </div>
          <div className="flex items-center gap-2 text-[10px] font-mono-tabular">
            <span className="text-[#10b981]">
              Bid Max {formatQty(peakBookWall.maxBid)}
            </span>
            <span className="text-[#334155]">·</span>
            <span className="text-[#f43f5e]">
              Ask Max {formatQty(peakBookWall.maxAsk)}
            </span>
          </div>
        </div>
        <div className="p-2 bg-[#090d14]">
          <canvas
            ref={heatmapCanvasRef}
            data-testid="orderbook-heatmap-canvas"
            aria-label={`Real-time orderbook depth heatmap for ${symbol}`}
            className="w-full h-[176px] block rounded"
          />
          <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono-tabular text-[#8b96a8] px-0.5">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-2 h-2 rounded-sm bg-[#10b981]" aria-hidden="true" />
              <span>Bid Support</span>
              <span className="inline-block w-2 h-2 rounded-sm bg-[#00e0ff] ml-1" aria-hidden="true" />
              <span>Bid Wall</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-2 h-2 rounded-sm bg-[#f43f5e]" aria-hidden="true" />
              <span>Ask Supply</span>
              <span className="inline-block w-2 h-2 rounded-sm bg-[#f59e0b] ml-1" aria-hidden="true" />
              <span>Ask Wall</span>
            </span>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4">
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

        <section
          aria-label="Live Liquidations Stream"
          className="bg-[#11161f] border border-[#1f2736] rounded-lg flex flex-col overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-[#1f2736] flex items-baseline justify-between gap-2">
            <h2 className="font-sentinel text-xs font-bold tracking-wider uppercase text-[#e6edf3]">
              Live Liquidations
            </h2>
            <span className="text-xs text-[#8b96a8] font-mono-tabular">
              allLiquidation.{symbol}
            </span>
          </div>

          <div className="grid grid-cols-[1fr_auto_auto_auto] gap-3 px-4 py-2 text-[11px] text-[#8b96a8] border-b border-[#1a2230]">
            <span>Time</span>
            <span>Side</span>
            <span className="text-right">Price</span>
            <span className="text-right">Size</span>
          </div>

          <div className="flex-1 overflow-y-auto max-h-[300px] divide-y divide-[#18202e]">
            {liquidations.length === 0 ? (
              <div className="p-8 text-center space-y-1.5">
                <p className="text-xs font-medium text-[#e6edf3]">
                  Listening for live {symbol} liquidations
                </p>
                <p className="text-xs text-[#8b96a8]">
                  Forced perpetual liquidation fills stream here in real time from Bybit V5.
                </p>
              </div>
            ) : (
              liquidations.map((liq, idx) => {
                const timeStr = new Date(liq.updatedTime).toLocaleTimeString('en-US', {
                  hour12: false,
                });
                const isShortLiq = liq.side === 'Buy';
                return (
                  <div
                    key={`${liq.updatedTime}-${liq.price}-${idx}`}
                    className="grid grid-cols-[1fr_auto_auto_auto] gap-3 px-4 py-2 text-xs font-mono-tabular"
                  >
                    <span className="text-[#8b96a8]">{timeStr}</span>
                    <span className={isShortLiq ? 'text-[#22c55e]' : 'text-[#ef4444]'}>
                      {isShortLiq ? 'Short Liq' : 'Long Liq'}
                    </span>
                    <span className="text-right text-[#e6edf3]">
                      {formatPrice(liq.price, priceScale)}
                    </span>
                    <span className="text-right text-[#c9d1d9]">{formatQty(liq.size)}</span>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
