import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Activity, TrendingDown, TrendingUp } from 'lucide-react';
import type { BybitClosedPnlRecord, BybitPosition } from '../../shared/types';
import {
  computeBybitClosedPnlStats,
  computeLiveBybitPortfolioPnl,
} from '../lib/bybitPnl';
import { Badge } from '@/components/ui/badge';

interface LiveSample {
  ts: number;
  pnlUsd: number;
}

interface BybitPnlChartProps {
  mode: 'live' | 'closed';
  positions: readonly BybitPosition[];
  closedPnl: readonly BybitClosedPnlRecord[];
  currentPricesBySymbol: Record<string, number>;
  fallbackTotalUpl?: number;
  compact?: boolean;
  showEmptyState?: boolean;
  accountLabel?: string;
  baseBalanceUsd?: number;
  onSelectSymbol?: (symbol: string) => void;
}

const MAX_LIVE_SAMPLES = 120;
const MIN_SAMPLE_INTERVAL_MS = 500;

function formatSignedUsd(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `${safe >= 0 ? '+' : '-'}$${Math.abs(safe).toFixed(2)}`;
}

function formatUnsignedUsd(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `$${safe.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatClock(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

export function BybitPnlChart({
  mode,
  positions,
  closedPnl,
  currentPricesBySymbol,
  fallbackTotalUpl = 0,
  compact = false,
  showEmptyState = false,
  accountLabel,
  baseBalanceUsd = 10_000,
  onSelectSymbol,
}: BybitPnlChartProps) {
  const safeBaseBalance =
    Number.isFinite(baseBalanceUsd) && baseBalanceUsd > 0 ? baseBalanceUsd : 10_000;
  const gradId = useId().replace(/:/g, '');
  const [samples, setSamples] = useState<LiveSample[]>([]);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const lastSampleTsRef = useRef(0);

  const livePortfolio = useMemo(
    () => computeLiveBybitPortfolioPnl(positions, currentPricesBySymbol, fallbackTotalUpl),
    [positions, currentPricesBySymbol, fallbackTotalUpl]
  );

  const closedStats = useMemo(() => computeBybitClosedPnlStats(closedPnl), [closedPnl]);

  useEffect(() => {
    if (positions.length === 0) {
      setSamples((prev) => (prev.length === 0 ? prev : []));
      lastSampleTsRef.current = 0;
      return;
    }

    const now = Date.now();
    const pnlUsd = livePortfolio.totalPnlUsd;

    setSamples((prev) => {
      if (prev.length === 0) {
        lastSampleTsRef.current = now;
        return [{ ts: now, pnlUsd }];
      }
      const last = prev[prev.length - 1];
      const elapsed = now - lastSampleTsRef.current;
      const changed = Math.abs(pnlUsd - last.pnlUsd) >= 0.005;
      if (elapsed < MIN_SAMPLE_INTERVAL_MS) {
        if (!changed) return prev;
        const next = prev.slice();
        next[next.length - 1] = { ts: now, pnlUsd };
        return next;
      }
      lastSampleTsRef.current = now;
      const appended = [...prev, { ts: now, pnlUsd }];
      return appended.length > MAX_LIVE_SAMPLES
        ? appended.slice(appended.length - MAX_LIVE_SAMPLES)
        : appended;
    });
  }, [positions.length, livePortfolio.totalPnlUsd]);

  useEffect(() => {
    if (mode !== 'live' || positions.length === 0) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const now = Date.now();
      lastSampleTsRef.current = now;
      setSamples((prev) => {
        const latestVal = prev.length > 0 ? prev[prev.length - 1].pnlUsd : livePortfolio.totalPnlUsd;
        const next = [...prev, { ts: now, pnlUsd: latestVal }];
        return next.length > MAX_LIVE_SAMPLES
          ? next.slice(next.length - MAX_LIVE_SAMPLES)
          : next;
      });
    }, 2000);
    return () => window.clearInterval(timer);
  }, [mode, positions.length, livePortfolio.totalPnlUsd]);

  useEffect(() => {
    setHoverIdx(null);
  }, [mode]);

  const seriesPoints = useMemo(() => {
    if (mode === 'live') {
      const base =
        samples.length > 0
          ? samples
          : positions.length > 0
            ? [{ ts: Date.now(), pnlUsd: livePortfolio.totalPnlUsd }]
            : [];
      return base.map((s) => ({
        ts: s.ts,
        value: safeBaseBalance + s.pnlUsd,
        pnlUsd: s.pnlUsd,
        label: formatClock(s.ts),
        sublabel: 'Open UPL',
      }));
    }
    if (closedStats.curve.length === 0) return [];
    const firstTs = closedStats.curve[0].ts;
    return [
      {
        ts: firstTs,
        value: safeBaseBalance,
        pnlUsd: 0,
        label: 'Start',
        sublabel: 'Base',
      },
      ...closedStats.curve.map((pt) => ({
        ts: pt.ts,
        value: safeBaseBalance + pt.cumulativePnlUsd,
        pnlUsd: pt.cumulativePnlUsd,
        label: `${pt.symbol} ${pt.side === 'Buy' ? 'LONG' : 'SHORT'} (${formatSignedUsd(pt.tradePnlUsd)})`,
        sublabel: new Date(pt.ts).toLocaleDateString([], { month: 'short', day: 'numeric' }),
      })),
    ];
  }, [mode, samples, positions.length, livePortfolio.totalPnlUsd, closedStats.curve, safeBaseBalance]);

  const svgWidth = compact ? 320 : 520;
  const svgHeight = compact ? 92 : 108;
  const padX = 8;
  const padTop = 10;
  const padBottom = 12;
  const plotW = svgWidth - padX * 2;
  const plotH = svgHeight - padTop - padBottom;

  const geometry = useMemo(() => {
    if (seriesPoints.length === 0) return null;
    let minVal = safeBaseBalance;
    let maxVal = safeBaseBalance;
    for (const p of seriesPoints) {
      if (p.value < minVal) minVal = p.value;
      if (p.value > maxVal) maxVal = p.value;
    }
    const rawSpan = maxVal - minVal;
    const padVal =
      rawSpan > 0 ? rawSpan * 0.16 : Math.max(5, safeBaseBalance * 0.005);
    const yMin = minVal - padVal;
    const yMax = maxVal + padVal;
    const ySpan = Math.max(1e-6, yMax - yMin);

    const toY = (v: number) => padTop + ((yMax - v) / ySpan) * plotH;
    const baseY = Math.max(padTop, Math.min(padTop + plotH, toY(safeBaseBalance)));

    const coords =
      seriesPoints.length === 1
        ? [
            { x: padX, y: toY(seriesPoints[0].value), point: seriesPoints[0] },
            { x: padX + plotW, y: toY(seriesPoints[0].value), point: seriesPoints[0] },
          ]
        : seriesPoints.map((pt, i) => ({
            x: padX + (i / Math.max(1, seriesPoints.length - 1)) * plotW,
            y: toY(pt.value),
            point: pt,
          }));

    const linePath = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(' ');
    const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${baseY.toFixed(1)} L${coords[0].x.toFixed(1)},${baseY.toFixed(1)} Z`;

    return {
      coords,
      linePath,
      areaPath,
      baseY,
      minVal,
      maxVal,
    };
  }, [seriesPoints, plotW, plotH, safeBaseBalance]);

  const currentVal =
    mode === 'live' ? livePortfolio.totalPnlUsd : closedStats.netPnlUsd;
  const isPositive = currentVal >= 0;
  const strokeColor = isPositive ? '#10b981' : '#f43f5e';

  const activeHoverCoord =
    geometry && hoverIdx !== null && hoverIdx >= 0 && hoverIdx < geometry.coords.length
      ? geometry.coords[hoverIdx]
      : null;

  const sessionHigh = useMemo(() => {
    if (samples.length === 0) return livePortfolio.totalPnlUsd;
    return samples.reduce((m, s) => (s.pnlUsd > m ? s.pnlUsd : m), -Infinity);
  }, [samples, livePortfolio.totalPnlUsd]);

  const sessionLow = useMemo(() => {
    if (samples.length === 0) return livePortfolio.totalPnlUsd;
    return samples.reduce((m, s) => (s.pnlUsd < m ? s.pnlUsd : m), Infinity);
  }, [samples, livePortfolio.totalPnlUsd]);

  const maxAbsPositionPnl = useMemo(() => {
    let m = 0;
    for (const item of livePortfolio.items) {
      const a = Math.abs(item.pnlUsd);
      if (a > m) m = a;
    }
    return Math.max(m, 0.01);
  }, [livePortfolio.items]);

  if (mode === 'live' && positions.length === 0) {
    if (!showEmptyState) {
      return null;
    }
    return (
      <div
        data-testid="bybit-live-pnl-chart"
        className={`border-b border-border bg-card/40 ${
          compact ? 'rounded-xl border p-3' : 'px-3.5 py-3'
        }`}
      >
        <div className="rounded-lg border border-border bg-background/70 p-3 text-center space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-foreground">
            <Activity className="w-3.5 h-3.5 text-chart-2" aria-hidden="true" />
            <span>
              Live Active Positions P&amp;L{accountLabel ? ` · ${accountLabel}` : ''}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            No active positions right now. Open a position to track real-time P&amp;L curve and per-position breakdown here.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid={mode === 'live' ? 'bybit-live-pnl-chart' : 'bybit-closed-pnl-chart'}
      className={`border-b border-border bg-card/40 ${
        compact ? 'rounded-xl border p-2.5 space-y-2' : 'px-3.5 py-2.5'
      }`}
    >
      <div
        className={
          compact
            ? 'space-y-2'
            : mode === 'live'
              ? 'grid grid-cols-[minmax(0,1.45fr)_minmax(220px,1fr)] gap-3 items-stretch'
              : 'space-y-2'
        }
      >
        {/* Left / Main: Real-time or Cumulative P&L Chart */}
        <div className="rounded-lg border border-border bg-background/70 p-2.5 flex flex-col justify-between min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              {mode === 'live' ? (
                <Activity className="w-3.5 h-3.5 text-chart-2 shrink-0" aria-hidden="true" />
              ) : isPositive ? (
                <TrendingUp className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
              ) : (
                <TrendingDown className="w-3.5 h-3.5 text-rose-400 shrink-0" aria-hidden="true" />
              )}
              <span className="text-[11px] font-semibold uppercase tracking-wider text-foreground truncate">
                {mode === 'live' ? 'Live Active Positions P&L' : 'Closed Positions P&L Curve'}
              </span>
              {mode === 'live' && (
                <Badge
                  variant="outline"
                  className="inline-flex items-center gap-1 px-1.5 py-0 h-4 bg-emerald-500/12 border-emerald-500/40 text-[9px] font-mono-tabular font-semibold text-emerald-400"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  LIVE
                </Badge>
              )}
            </div>

            <div className="flex items-center gap-2 font-mono-tabular text-[11px]">
              {activeHoverCoord ? (
                <span className="text-muted-foreground text-[10px] truncate max-w-[260px]">
                  {activeHoverCoord.point.label}:{' '}
                  <strong className="text-foreground">
                    {formatUnsignedUsd(activeHoverCoord.point.value)}
                  </strong>{' '}
                  <strong
                    className={
                      activeHoverCoord.point.pnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }
                  >
                    ({formatSignedUsd(activeHoverCoord.point.pnlUsd)})
                  </strong>
                </span>
              ) : (
                <>
                  <span
                    className={`font-bold text-xs ${
                      isPositive ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatSignedUsd(currentVal)}
                  </span>
                  {mode === 'live' && livePortfolio.totalMarginUsd > 0 && (
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded ${
                        livePortfolio.totalRoiPct >= 0
                          ? 'bg-emerald-500/12 text-emerald-400'
                          : 'bg-rose-500/12 text-rose-400'
                      }`}
                    >
                      {livePortfolio.totalRoiPct >= 0 ? '+' : ''}
                      {livePortfolio.totalRoiPct.toFixed(2)}% ROI
                    </span>
                  )}
                </>
              )}
            </div>
          </div>

          {geometry ? (
            <div className="relative w-full">
              <svg
                viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                className="w-full h-[84px] sm:h-[96px] overflow-visible select-none touch-none"
                role="img"
                aria-label={
                  mode === 'live'
                    ? `Real-time Bybit active positions profit and loss chart, currently ${formatSignedUsd(currentVal)}`
                    : `Bybit closed positions cumulative profit and loss chart, net ${formatSignedUsd(currentVal)}`
                }
                onPointerMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  if (rect.width <= 0 || geometry.coords.length === 0) return;
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  const idx = Math.round(ratio * (geometry.coords.length - 1));
                  setHoverIdx(idx);
                }}
                onPointerLeave={() => setHoverIdx(null)}
              >
                <defs>
                  <linearGradient id={`pnl-grad-${gradId}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={strokeColor} stopOpacity="0.32" />
                    <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
                  </linearGradient>
                </defs>

                <line
                  x1={padX}
                  y1={geometry.baseY}
                  x2={padX + plotW}
                  y2={geometry.baseY}
                  stroke="rgba(161, 161, 170, 0.35)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <text
                  x={padX + 2}
                  y={Math.max(10, geometry.baseY - 3)}
                  fill="#a1a1aa"
                  fontSize="9"
                  fontFamily="monospace"
                >
                  {formatUnsignedUsd(safeBaseBalance)}
                </text>

                <path d={geometry.areaPath} fill={`url(#pnl-grad-${gradId})`} />
                <path
                  d={geometry.linePath}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />

                {mode === 'closed' &&
                  geometry.coords.length <= 40 &&
                  geometry.coords.map((c, idx) => (
                    <circle
                      key={idx}
                      cx={c.x}
                      cy={c.y}
                      r={hoverIdx === idx ? 3.5 : 2}
                      fill={c.point.pnlUsd >= 0 ? '#10b981' : '#f43f5e'}
                    />
                  ))}

                {mode === 'live' && geometry.coords.length > 0 && (
                  <>
                    <circle
                      cx={geometry.coords[geometry.coords.length - 1].x}
                      cy={geometry.coords[geometry.coords.length - 1].y}
                      r="5"
                      fill={strokeColor}
                      opacity="0.25"
                    />
                    <circle
                      cx={geometry.coords[geometry.coords.length - 1].x}
                      cy={geometry.coords[geometry.coords.length - 1].y}
                      r="2.75"
                      fill={strokeColor}
                    />
                  </>
                )}

                {activeHoverCoord && (
                  <>
                    <line
                      x1={activeHoverCoord.x}
                      y1={padTop}
                      x2={activeHoverCoord.x}
                      y2={padTop + plotH}
                      stroke="rgba(228, 228, 231, 0.35)"
                      strokeWidth="1"
                      strokeDasharray="2 2"
                    />
                    <circle
                      cx={activeHoverCoord.x}
                      cy={activeHoverCoord.y}
                      r="4"
                      fill="#18181b"
                      stroke={strokeColor}
                      strokeWidth="2"
                    />
                  </>
                )}
              </svg>
            </div>
          ) : (
            <div className="h-[72px] flex items-center justify-center text-[11px] text-muted-foreground">
              {mode === 'closed'
                ? 'No closed Bybit positions recorded yet.'
                : 'Waiting for live ticks...'}
            </div>
          )}

          {/* Footer KPI Strip */}
          {mode === 'live' ? (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 mt-1 border-t border-border font-mono-tabular text-[10px] text-muted-foreground">
              <span>
                Session Peak:{' '}
                <strong className={sessionHigh >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {formatSignedUsd(sessionHigh)}
                </strong>
              </span>
              <span>
                Session Low:{' '}
                <strong className={sessionLow >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {formatSignedUsd(sessionLow)}
                </strong>
              </span>
              <span>Active: {livePortfolio.items.length}</span>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1.5 mt-1 border-t border-border font-mono-tabular text-[10.5px]">
              <div>
                <span className="text-muted-foreground block text-[9.5px] uppercase">Net Closed P&amp;L</span>
                <strong
                  className={closedStats.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}
                >
                  {formatSignedUsd(closedStats.netPnlUsd)}
                </strong>
              </div>
              <div>
                <span className="text-muted-foreground block text-[9.5px] uppercase">Win Rate</span>
                <strong className="text-foreground">
                  {closedStats.winRatePct.toFixed(1)}%{' '}
                  <span className="text-[9.5px] text-muted-foreground">
                    ({closedStats.wins}W/{closedStats.losses}L)
                  </span>
                </strong>
              </div>
              <div>
                <span className="text-muted-foreground block text-[9.5px] uppercase">Best Trade</span>
                <strong className="text-emerald-400">
                  {closedStats.totalTrades > 0 ? formatSignedUsd(closedStats.bestTradeUsd) : '—'}
                </strong>
              </div>
              <div className="sm:text-right">
                <span className="text-muted-foreground block text-[9.5px] uppercase">Worst Trade</span>
                <strong className="text-rose-400">
                  {closedStats.totalTrades > 0 ? formatSignedUsd(closedStats.worstTradeUsd) : '—'}
                </strong>
              </div>
            </div>
          )}
        </div>

        {/* Right / Secondary (Live Mode Only): Per-Position Live P&L Breakdown */}
        {mode === 'live' && livePortfolio.items.length > 0 && (
          <div className="rounded-lg border border-border bg-background/70 p-2.5 flex flex-col justify-between min-w-0">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
                Position Breakdown
              </span>
              <span className="text-[10px] font-mono-tabular text-muted-foreground">Live Mark P&amp;L</span>
            </div>
            <div className="space-y-1.5 max-h-[104px] overflow-y-auto overscroll-contain pr-0.5">
              {livePortfolio.items.map((item) => {
                const widthPct = Math.max(
                  6,
                  Math.min(100, (Math.abs(item.pnlUsd) / maxAbsPositionPnl) * 100)
                );
                const posPositive = item.pnlUsd >= 0;
                return (
                  <button
                    key={`${item.symbol}-${item.side}`}
                    type="button"
                    onClick={() => onSelectSymbol?.(item.symbol)}
                    className="w-full text-left group cursor-pointer space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono-tabular">
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span className="font-bold text-foreground group-hover:text-chart-1 truncate">
                          {item.symbol}
                        </span>
                        <span
                          className={`text-[9px] font-bold px-1 rounded ${
                            item.side === 'Buy'
                              ? 'bg-emerald-500/12 text-emerald-400'
                              : 'bg-rose-500/12 text-rose-400'
                          }`}
                        >
                          {item.side === 'Buy' ? 'L' : 'S'} {item.leverage}x
                        </span>
                      </span>
                      <span
                        className={`font-semibold shrink-0 ${
                          posPositive ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {formatSignedUsd(item.pnlUsd)} ({item.roiPct >= 0 ? '+' : ''}
                        {item.roiPct.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-[width] duration-300 ${
                          posPositive ? 'bg-emerald-400' : 'bg-rose-400'
                        }`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
