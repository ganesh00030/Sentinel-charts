import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Activity, TrendingDown, TrendingUp } from 'lucide-react';
import type { BybitClosedPnlRecord, BybitPosition } from '../../shared/types';
import {
  computeBybitClosedPnlStats,
  computeLiveBybitPortfolioPnl,
} from '../lib/bybitPnl';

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
  onSelectSymbol?: (symbol: string) => void;
}

const MAX_LIVE_SAMPLES = 120;
const MIN_SAMPLE_INTERVAL_MS = 500;

function formatSignedUsd(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `${safe >= 0 ? '+' : '-'}$${Math.abs(safe).toFixed(2)}`;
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
  onSelectSymbol,
}: BybitPnlChartProps) {
  const gradId = useId().replace(/:/g, '');
  const [samples, setSamples] = useState<LiveSample[]>([]);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const lastSampleTsRef = useRef(0);

  const livePortfolio = useMemo(
    () => computeLiveBybitPortfolioPnl(positions, currentPricesBySymbol, fallbackTotalUpl),
    [positions, currentPricesBySymbol, fallbackTotalUpl]
  );

  const closedStats = useMemo(() => computeBybitClosedPnlStats(closedPnl), [closedPnl]);

  // Append throttled real-time unrealized P&L samples whenever active positions or prices tick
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

  // Periodic heartbeat every 2s so flat markets still draw a moving live timeline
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

  // Reset hover index on mode change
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
        value: s.pnlUsd,
        label: formatClock(s.ts),
        sublabel: 'Open UPL',
      }));
    }
    return closedStats.curve.map((pt) => ({
      ts: pt.ts,
      value: pt.cumulativePnlUsd,
      label: `${pt.symbol} ${pt.side === 'Buy' ? 'LONG' : 'SHORT'} (${formatSignedUsd(pt.tradePnlUsd)})`,
      sublabel: new Date(pt.ts).toLocaleDateString([], { month: 'short', day: 'numeric' }),
    }));
  }, [mode, samples, positions.length, livePortfolio.totalPnlUsd, closedStats.curve]);

  const svgWidth = compact ? 320 : 520;
  const svgHeight = compact ? 92 : 108;
  const padX = 8;
  const padTop = 10;
  const padBottom = 12;
  const plotW = svgWidth - padX * 2;
  const plotH = svgHeight - padTop - padBottom;

  const geometry = useMemo(() => {
    if (seriesPoints.length === 0) return null;
    let minVal = 0;
    let maxVal = 0;
    for (const p of seriesPoints) {
      if (p.value < minVal) minVal = p.value;
      if (p.value > maxVal) maxVal = p.value;
    }
    const rawSpan = maxVal - minVal;
    const padVal = rawSpan > 0 ? rawSpan * 0.16 : Math.max(1, Math.abs(maxVal) * 0.25 || 5);
    const yMin = minVal - padVal;
    const yMax = maxVal + padVal;
    const ySpan = Math.max(1e-6, yMax - yMin);

    const toY = (v: number) => padTop + ((yMax - v) / ySpan) * plotH;
    const zeroY = Math.max(padTop, Math.min(padTop + plotH, toY(0)));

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
    const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${zeroY.toFixed(1)} L${coords[0].x.toFixed(1)},${zeroY.toFixed(1)} Z`;

    return {
      coords,
      linePath,
      areaPath,
      zeroY,
      minVal,
      maxVal,
    };
  }, [seriesPoints, plotW, plotH]);

  const currentVal =
    mode === 'live' ? livePortfolio.totalPnlUsd : closedStats.netPnlUsd;
  const isPositive = currentVal >= 0;
  const strokeColor = isPositive ? '#00ff9d' : '#ff4d6d';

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
        className={`border-b border-[rgba(110,150,215,0.2)] bg-[#060b17] ${
          compact ? 'rounded-xl border p-3' : 'px-3.5 py-3'
        }`}
      >
        <div className="rounded-lg border border-[rgba(110,150,215,0.18)] bg-[#040812] p-3 text-center space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-sentinel font-bold uppercase tracking-wider text-[#cbd5e1]">
            <Activity className="w-3.5 h-3.5 text-[#00e0ff]" aria-hidden="true" />
            <span>
              Live Active Positions P&amp;L{accountLabel ? ` · ${accountLabel}` : ''}
            </span>
          </div>
          <p className="text-xs text-[#64779a]">
            No active positions right now. Open a position to track real-time P&amp;L curve and per-position breakdown here.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid={mode === 'live' ? 'bybit-live-pnl-chart' : 'bybit-closed-pnl-chart'}
      className={`border-b border-[rgba(110,150,215,0.2)] bg-[#060b17] ${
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
        <div className="rounded-lg border border-[rgba(110,150,215,0.18)] bg-[#040812] p-2.5 flex flex-col justify-between min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              {mode === 'live' ? (
                <Activity className="w-3.5 h-3.5 text-[#00e0ff] shrink-0" aria-hidden="true" />
              ) : isPositive ? (
                <TrendingUp className="w-3.5 h-3.5 text-[#00ff9d] shrink-0" aria-hidden="true" />
              ) : (
                <TrendingDown className="w-3.5 h-3.5 text-[#ff4d6d] shrink-0" aria-hidden="true" />
              )}
              <span className="font-sentinel text-[11px] font-bold uppercase tracking-wider text-[#cbd5e1] truncate">
                {mode === 'live' ? 'Live Active Positions P&L' : 'Closed Positions P&L Curve'}
              </span>
              {mode === 'live' && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#00ff9d]/12 text-[9px] font-mono-tabular font-semibold text-[#00ff9d]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#00ff9d] animate-pulse" />
                  LIVE
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 font-mono-tabular text-[11px]">
              {activeHoverCoord ? (
                <span className="text-[#93a7c8] text-[10px] truncate max-w-[200px]">
                  {activeHoverCoord.point.label}:{' '}
                  <strong
                    className={
                      activeHoverCoord.point.value >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                    }
                  >
                    {formatSignedUsd(activeHoverCoord.point.value)}
                  </strong>
                </span>
              ) : (
                <>
                  <span
                    className={`font-bold text-xs ${
                      isPositive ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                    }`}
                  >
                    {formatSignedUsd(currentVal)}
                  </span>
                  {mode === 'live' && livePortfolio.totalMarginUsd > 0 && (
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded ${
                        livePortfolio.totalRoiPct >= 0
                          ? 'bg-[#00ff9d]/12 text-[#00ff9d]'
                          : 'bg-[#ff4d6d]/12 text-[#ff4d6d]'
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
                className="w-full h-[84px] sm:h-[96px] overflow-visible select-none"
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

                {/* Zero Baseline */}
                <line
                  x1={padX}
                  y1={geometry.zeroY}
                  x2={padX + plotW}
                  y2={geometry.zeroY}
                  stroke="rgba(148, 163, 184, 0.35)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <text
                  x={padX + 2}
                  y={Math.max(10, geometry.zeroY - 3)}
                  fill="#64779a"
                  fontSize="9"
                  fontFamily="monospace"
                >
                  $0
                </text>

                {/* Area Fill + Stroke Curve */}
                <path d={geometry.areaPath} fill={`url(#pnl-grad-${gradId})`} />
                <path
                  d={geometry.linePath}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />

                {/* Closed trade dots for clarity */}
                {mode === 'closed' &&
                  geometry.coords.length <= 40 &&
                  geometry.coords.map((c, idx) => (
                    <circle
                      key={idx}
                      cx={c.x}
                      cy={c.y}
                      r={hoverIdx === idx ? 3.5 : 2}
                      fill={c.point.value >= 0 ? '#00ff9d' : '#ff4d6d'}
                    />
                  ))}

                {/* Live pulsing endpoint dot */}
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

                {/* Hover Crosshair */}
                {activeHoverCoord && (
                  <>
                    <line
                      x1={activeHoverCoord.x}
                      y1={padTop}
                      x2={activeHoverCoord.x}
                      y2={padTop + plotH}
                      stroke="rgba(226, 232, 240, 0.35)"
                      strokeWidth="1"
                      strokeDasharray="2 2"
                    />
                    <circle
                      cx={activeHoverCoord.x}
                      cy={activeHoverCoord.y}
                      r="4"
                      fill="#040812"
                      stroke={strokeColor}
                      strokeWidth="2"
                    />
                  </>
                )}
              </svg>
            </div>
          ) : (
            <div className="h-[72px] flex items-center justify-center text-[11px] text-[#64779a]">
              {mode === 'closed'
                ? 'No closed Bybit positions recorded yet.'
                : 'Waiting for live ticks...'}
            </div>
          )}

          {/* Footer KPI Strip */}
          {mode === 'live' ? (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 mt-1 border-t border-[rgba(110,150,215,0.12)] font-mono-tabular text-[10px] text-[#7c90b0]">
              <span>
                Session Peak:{' '}
                <strong className={sessionHigh >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}>
                  {formatSignedUsd(sessionHigh)}
                </strong>
              </span>
              <span>
                Session Low:{' '}
                <strong className={sessionLow >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}>
                  {formatSignedUsd(sessionLow)}
                </strong>
              </span>
              <span>Active: {livePortfolio.items.length}</span>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1.5 mt-1 border-t border-[rgba(110,150,215,0.12)] font-mono-tabular text-[10.5px]">
              <div>
                <span className="text-[#64779a] block text-[9.5px] uppercase">Net Closed P&amp;L</span>
                <strong
                  className={closedStats.netPnlUsd >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}
                >
                  {formatSignedUsd(closedStats.netPnlUsd)}
                </strong>
              </div>
              <div>
                <span className="text-[#64779a] block text-[9.5px] uppercase">Win Rate</span>
                <strong className="text-[#e6eefc]">
                  {closedStats.winRatePct.toFixed(1)}%{' '}
                  <span className="text-[9.5px] text-[#7c90b0]">
                    ({closedStats.wins}W/{closedStats.losses}L)
                  </span>
                </strong>
              </div>
              <div>
                <span className="text-[#64779a] block text-[9.5px] uppercase">Best Trade</span>
                <strong className="text-[#00ff9d]">
                  {closedStats.totalTrades > 0 ? formatSignedUsd(closedStats.bestTradeUsd) : '—'}
                </strong>
              </div>
              <div className="sm:text-right">
                <span className="text-[#64779a] block text-[9.5px] uppercase">Worst Trade</span>
                <strong className="text-[#ff4d6d]">
                  {closedStats.totalTrades > 0 ? formatSignedUsd(closedStats.worstTradeUsd) : '—'}
                </strong>
              </div>
            </div>
          )}
        </div>

        {/* Right / Secondary (Live Mode Only): Per-Position Live P&L Breakdown */}
        {mode === 'live' && livePortfolio.items.length > 0 && (
          <div className="rounded-lg border border-[rgba(110,150,215,0.18)] bg-[#040812] p-2.5 flex flex-col justify-between min-w-0">
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-sentinel text-[10.5px] font-bold uppercase tracking-wider text-[#93a7c8]">
                Position Breakdown
              </span>
              <span className="text-[10px] font-mono-tabular text-[#64779a]">Live Mark P&amp;L</span>
            </div>
            <div className="space-y-1.5 max-h-[104px] overflow-y-auto pr-0.5">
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
                        <span className="font-bold text-[#e6eefc] group-hover:text-[#00e0ff] truncate">
                          {item.symbol}
                        </span>
                        <span
                          className={`text-[9px] font-bold px-1 rounded ${
                            item.side === 'Buy'
                              ? 'bg-[#00ff9d]/12 text-[#00ff9d]'
                              : 'bg-[#ff4d6d]/12 text-[#ff4d6d]'
                          }`}
                        >
                          {item.side === 'Buy' ? 'L' : 'S'} {item.leverage}x
                        </span>
                      </span>
                      <span
                        className={`font-semibold shrink-0 ${
                          posPositive ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                        }`}
                      >
                        {formatSignedUsd(item.pnlUsd)} ({item.roiPct >= 0 ? '+' : ''}
                        {item.roiPct.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#0d1629] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-[width] duration-300 ${
                          posPositive ? 'bg-[#00ff9d]' : 'bg-[#ff4d6d]'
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
