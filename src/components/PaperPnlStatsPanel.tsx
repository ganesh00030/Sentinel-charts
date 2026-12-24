import { memo, useId, useMemo, useState } from 'react';
import type { PaperClosedTrade } from '../../shared/types';
import {
  computePaperPerformanceStats,
  formatProfitFactor,
  formatSignedUsd,
  formatUnsignedUsd,
  type PaperPnlCurvePoint,
} from '../lib/paperStats';

interface PaperPnlStatsPanelProps {
  history: ReadonlyArray<PaperClosedTrade>;
  unrealizedPnlUsd: number;
  startingBalanceUsd: number;
  openPositionsCount?: number;
  variant?: 'full' | 'compact' | 'mini';
  testId?: string;
}

function formatHoverDate(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function buildCurveGeometry(
  curve: ReadonlyArray<PaperPnlCurvePoint>,
  baseBalanceUsd: number,
  width: number,
  height: number,
  padX: number,
  padTop: number,
  padBottom: number
) {
  const safeBase = Number.isFinite(baseBalanceUsd) && baseBalanceUsd > 0 ? baseBalanceUsd : 10_000;
  const values = curve.map((p) => p.equityUsd);
  const rawMin = Math.min(safeBase, ...values);
  const rawMax = Math.max(safeBase, ...values);
  const span = rawMax - rawMin;
  const padding = span > 0 ? span * 0.14 : Math.max(50, safeBase * 0.005);
  const minVal = rawMin - padding;
  const maxVal = rawMax + padding;
  const range = Math.max(1e-6, maxVal - minVal);
  const plotW = Math.max(1, width - padX * 2);
  const plotH = Math.max(1, height - padTop - padBottom);

  const mapX = (i: number) =>
    curve.length <= 1 ? padX + plotW : padX + (i / (curve.length - 1)) * plotW;
  const mapY = (val: number) => padTop + ((maxVal - val) / range) * plotH;

  const points = curve.map((p, i) => ({
    ...p,
    x: mapX(i),
    y: mapY(p.equityUsd),
  }));

  const baseY = mapY(safeBase);
  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
    .join(' ');

  const areaPath =
    points.length > 1
      ? `${linePath} L ${points[points.length - 1].x.toFixed(2)} ${baseY.toFixed(2)} L ${points[0].x.toFixed(2)} ${baseY.toFixed(2)} Z`
      : '';

  return {
    points,
    linePath,
    areaPath,
    baseY,
    rawMin,
    rawMax,
    baseBalanceUsd: safeBase,
  };
}

export const PaperPnlStatsPanel = memo(function PaperPnlStatsPanel({
  history,
  unrealizedPnlUsd,
  startingBalanceUsd,
  openPositionsCount = 0,
  variant = 'full',
  testId = 'paper-pnl-stats-panel',
}: PaperPnlStatsPanelProps) {
  const gradId = useId().replace(/:/g, '');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const stats = useMemo(
    () =>
      computePaperPerformanceStats(
        history,
        unrealizedPnlUsd,
        startingBalanceUsd,
        openPositionsCount > 0
      ),
    [history, unrealizedPnlUsd, startingBalanceUsd, openPositionsCount]
  );

  const isPositive = stats.overallPnlUsd >= 0;
  const strokeColor = isPositive ? '#34d399' : '#fb7185';
  const accentText = isPositive ? 'text-emerald-400' : 'text-rose-400';
  const borderGradient = isPositive
    ? 'from-emerald-400/32 via-white/[0.08] to-white/[0.02]'
    : 'from-rose-400/35 via-white/[0.08] to-white/[0.02]';

  // ==================== MINI VARIANT (TradePanel & History header) ====================
  if (variant === 'mini') {
    const geom = buildCurveGeometry(stats.curve, stats.startingBalanceUsd, 220, 44, 2, 4, 4);
    const hasCurve = stats.curve.length > 1;
    const lastPt = geom.points[geom.points.length - 1];

    return (
      <div
        data-testid={testId}
        className={`p-px rounded-xl bg-gradient-to-b ${borderGradient}`}
      >
        <div className="relative rounded-[11px] bg-popover/74 backdrop-blur-xl px-2.5 py-2 space-y-2 overflow-hidden">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-4 top-0 h-px bg-gradient-to-r from-transparent via-white/[0.14] to-transparent"
          />

          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[9.5px] uppercase tracking-[0.08em] text-muted-foreground">
                Overall P&amp;L
              </div>
              <div className={`text-xs font-bold font-mono-tabular ${accentText}`}>
                {formatSignedUsd(stats.overallPnlUsd)}
                {stats.overallRoiPct !== null && (
                  <span className="ml-1 text-[10px] font-medium opacity-85">
                    ({stats.overallRoiPct >= 0 ? '+' : ''}
                    {stats.overallRoiPct.toFixed(2)}%)
                  </span>
                )}
              </div>
            </div>

            <svg
              viewBox="0 0 220 44"
              className="w-28 h-10 shrink-0 overflow-visible"
              aria-label="Paper trading cumulative P&L sparkline"
              role="img"
            >
              <defs>
                <linearGradient id={`mini-area-${gradId}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
                  <stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
                </linearGradient>
              </defs>
              <line
                x1="2"
                x2="218"
                y1={geom.baseY}
                y2={geom.baseY}
                stroke="rgba(255,255,255,0.12)"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              {hasCurve && (
                <>
                  <path d={geom.areaPath} fill={`url(#mini-area-${gradId})`} />
                  <path
                    d={geom.linePath}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {lastPt && (
                    <circle cx={lastPt.x} cy={lastPt.y} r="2.6" fill={strokeColor} />
                  )}
                </>
              )}
            </svg>
          </div>

          <div className="grid grid-cols-5 gap-1.5 pt-1.5 border-t border-white/[0.06] font-mono-tabular text-[10px]">
            <div className="min-w-0">
              <div className="text-[9px] text-muted-foreground uppercase">Win %</div>
              <div className="font-semibold text-foreground truncate">
                {stats.winRatePct !== null ? `${stats.winRatePct.toFixed(0)}%` : '—'}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[9px] text-muted-foreground uppercase">PF</div>
              <div className="font-semibold text-foreground truncate">
                {formatProfitFactor(stats.profitFactor)}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[9px] text-muted-foreground uppercase">Wins</div>
              <div className="font-semibold text-emerald-400 truncate">
                +{Math.round(stats.grossProfitUsd)}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[9px] text-muted-foreground uppercase">Loss</div>
              <div className="font-semibold text-rose-400 truncate">
                -{Math.round(stats.grossLossUsd)}
              </div>
            </div>
            <div className="min-w-0 text-right">
              <div className="text-[9px] text-muted-foreground uppercase">DD</div>
              <div className="font-semibold text-rose-400 truncate">
                {stats.maxDrawdownPct > 0 ? `-${stats.maxDrawdownPct.toFixed(1)}%` : '0%'}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==================== FULL & COMPACT VARIANTS (Drawer & Mobile P&L tab) ====================
  const isCompact = variant === 'compact';
  const chartW = isCompact ? 340 : 680;
  const chartH = isCompact ? 112 : 128;
  const geom = buildCurveGeometry(stats.curve, stats.startingBalanceUsd, chartW, chartH, 8, 12, 12);
  const hasCurve = stats.curve.length > 1;
  const activePoint =
    hoverIdx !== null && geom.points[hoverIdx]
      ? geom.points[hoverIdx]
      : geom.points[geom.points.length - 1];

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (geom.points.length <= 1) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const idx = Math.round(relX * (geom.points.length - 1));
    setHoverIdx(Math.max(0, Math.min(geom.points.length - 1, idx)));
  };

  return (
    <div data-testid={testId} className="space-y-2.5">
      {/* Minimal Glassmorphic PnL Curve Card */}
      <div className={`p-px rounded-2xl bg-gradient-to-b ${borderGradient}`}>
        <div className="relative rounded-[15px] bg-popover/72 backdrop-blur-xl p-3 space-y-2 overflow-hidden">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-white/[0.14] to-transparent"
          />

          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <div className="flex items-baseline gap-2 min-w-0 font-mono-tabular">
              <span className="text-[10.5px] font-sans font-semibold uppercase tracking-[0.09em] text-muted-foreground">
                Overall P&amp;L
              </span>
              <span className={`text-base sm:text-lg font-bold tracking-tight ${accentText}`}>
                {formatSignedUsd(stats.overallPnlUsd)}
              </span>
              {stats.overallRoiPct !== null && (
                <span className={`text-[11px] font-medium ${accentText} opacity-85`}>
                  {stats.overallRoiPct >= 0 ? '+' : ''}
                  {stats.overallRoiPct.toFixed(2)}%
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 text-[10.5px] font-mono-tabular text-muted-foreground">
              {hoverIdx !== null && activePoint ? (
                <span className="text-foreground/90">
                  {activePoint.label}
                  {activePoint.symbol ? ` · ${activePoint.symbol}` : ''}
                  {' · '}
                  <strong className="text-foreground">
                    {formatUnsignedUsd(activePoint.equityUsd)}
                  </strong>{' '}
                  <strong
                    className={
                      activePoint.cumulativePnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }
                  >
                    ({formatSignedUsd(activePoint.cumulativePnlUsd)})
                  </strong>
                  {activePoint.closedAt > 0 && !activePoint.isLive && (
                    <span className="hidden sm:inline text-muted-foreground ml-1.5">
                      ({formatHoverDate(activePoint.closedAt)})
                    </span>
                  )}
                </span>
              ) : (
                <>
                  <span>
                    Realized{' '}
                    <strong className={stats.realizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                      {formatSignedUsd(stats.realizedPnlUsd)}
                    </strong>
                  </span>
                  <span>
                    Open{' '}
                    <strong className={stats.unrealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                      {formatSignedUsd(stats.unrealizedPnlUsd)}
                    </strong>
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="relative">
            <svg
              viewBox={`0 0 ${chartW} ${chartH}`}
              preserveAspectRatio="none"
              onPointerMove={handleSvgPointerMove}
              onPointerLeave={() => setHoverIdx(null)}
              className="w-full h-[108px] sm:h-[124px] block touch-pan-y cursor-crosshair select-none"
              role="img"
              aria-label="Paper trading equity curve"
            >
              <defs>
                <linearGradient id={`pnl-area-${gradId}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={strokeColor} stopOpacity="0.26" />
                  <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
                </linearGradient>
              </defs>

              {/* Base balance reference line */}
              <line
                x1="8"
                x2={chartW - 8}
                y1={geom.baseY}
                y2={geom.baseY}
                stroke="rgba(255,255,255,0.14)"
                strokeDasharray="4 4"
                strokeWidth="1"
              />

              {hasCurve && (
                <>
                  <path d={geom.areaPath} fill={`url(#pnl-area-${gradId})`} />
                  <path
                    d={geom.linePath}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />

                  {/* Hover vertical guide + dot */}
                  {activePoint && hoverIdx !== null && (
                    <line
                      x1={activePoint.x}
                      x2={activePoint.x}
                      y1="6"
                      y2={chartH - 6}
                      stroke="rgba(255,255,255,0.22)"
                      strokeDasharray="3 3"
                      strokeWidth="1"
                    />
                  )}
                  {activePoint && (
                    <>
                      <circle
                        cx={activePoint.x}
                        cy={activePoint.y}
                        r="5.5"
                        fill={activePoint.cumulativePnlUsd >= 0 ? '#34d399' : '#fb7185'}
                        opacity="0.22"
                      />
                      <circle
                        cx={activePoint.x}
                        cy={activePoint.y}
                        r="3"
                        fill={activePoint.cumulativePnlUsd >= 0 ? '#34d399' : '#fb7185'}
                      />
                    </>
                  )}
                </>
              )}
            </svg>

            {!hasCurve && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <span className="text-[11px] text-muted-foreground/85 bg-popover/80 px-2.5 py-1 rounded-md border border-white/[0.08]">
                  Close a paper trade to plot your P&amp;L curve
                </span>
              </div>
            )}

            {hasCurve && (
              <>
                <div
                  style={{ top: `${Math.max(2, Math.min(86, (geom.baseY / chartH) * 100))}%` }}
                  className="pointer-events-none absolute right-2 -translate-y-full pb-0.5 text-[9.5px] font-mono-tabular text-muted-foreground/75"
                >
                  {formatUnsignedUsd(geom.baseBalanceUsd)} base
                </div>
                <div className="pointer-events-none absolute left-1.5 top-0 bottom-0 flex flex-col justify-between py-1 text-[9.5px] font-mono-tabular text-muted-foreground/70">
                  <span>{formatUnsignedUsd(geom.rawMax)}</span>
                  <span>{formatUnsignedUsd(geom.rawMin)}</span>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 6-Metric Glass KPI Grid */}
      <div
        className={`grid gap-2 font-mono-tabular ${
          isCompact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6'
        }`}
      >
        <div className="p-px rounded-xl bg-gradient-to-b from-white/[0.12] via-white/[0.04] to-white/[0.015]">
          <div className="rounded-[11px] bg-popover/68 backdrop-blur-md px-3 py-2 h-full">
            <div className="text-[9.5px] font-sans uppercase tracking-[0.08em] text-muted-foreground">
              Overall P&amp;L
            </div>
            <div className={`text-[13px] font-bold mt-0.5 ${accentText}`}>
              {formatSignedUsd(stats.overallPnlUsd)}
            </div>
            <div className="text-[10px] text-muted-foreground mt-0.5">
              {stats.totalTrades} closed
            </div>
          </div>
        </div>

        <div className="p-px rounded-xl bg-gradient-to-b from-white/[0.12] via-white/[0.04] to-white/[0.015]">
          <div className="rounded-[11px] bg-popover/68 backdrop-blur-md px-3 py-2 h-full">
            <div className="text-[9.5px] font-sans uppercase tracking-[0.08em] text-muted-foreground">
              Win Rate
            </div>
            <div className="text-[13px] font-bold text-foreground mt-0.5">
              {stats.winRatePct !== null ? `${stats.winRatePct.toFixed(1)}%` : '—'}
            </div>
            <div className="text-[10px] text-muted-foreground mt-0.5">
              {stats.winCount}W / {stats.lossCount}L
              {stats.breakevenCount > 0 ? ` / ${stats.breakevenCount}BE` : ''}
            </div>
          </div>
        </div>

        <div className="p-px rounded-xl bg-gradient-to-b from-white/[0.12] via-white/[0.04] to-white/[0.015]">
          <div className="rounded-[11px] bg-popover/68 backdrop-blur-md px-3 py-2 h-full">
            <div className="text-[9.5px] font-sans uppercase tracking-[0.08em] text-muted-foreground">
              Profit Factor
            </div>
            <div
              className={`text-[13px] font-bold mt-0.5 ${
                stats.profitFactor === null
                  ? 'text-foreground'
                  : stats.profitFactor >= 1
                    ? 'text-emerald-400'
                    : 'text-rose-400'
              }`}
            >
              {formatProfitFactor(stats.profitFactor)}
            </div>
            <div className="text-[10px] text-muted-foreground mt-0.5">
              Gross W / L
            </div>
          </div>
        </div>

        <div className="p-px rounded-xl bg-gradient-to-b from-emerald-400/20 via-white/[0.04] to-white/[0.015]">
          <div className="rounded-[11px] bg-popover/68 backdrop-blur-md px-3 py-2 h-full">
            <div className="text-[9.5px] font-sans uppercase tracking-[0.08em] text-muted-foreground">
              Total Wins
            </div>
            <div className="text-[13px] font-bold text-emerald-400 mt-0.5">
              +{formatUnsignedUsd(stats.grossProfitUsd)}
            </div>
            <div className="text-[10px] text-muted-foreground mt-0.5">
              {stats.winCount} {stats.winCount === 1 ? 'win' : 'wins'}
            </div>
          </div>
        </div>

        <div className="p-px rounded-xl bg-gradient-to-b from-rose-400/20 via-white/[0.04] to-white/[0.015]">
          <div className="rounded-[11px] bg-popover/68 backdrop-blur-md px-3 py-2 h-full">
            <div className="text-[9.5px] font-sans uppercase tracking-[0.08em] text-muted-foreground">
              Total Loss
            </div>
            <div className="text-[13px] font-bold text-rose-400 mt-0.5">
              -{formatUnsignedUsd(stats.grossLossUsd)}
            </div>
            <div className="text-[10px] text-muted-foreground mt-0.5">
              {stats.lossCount} {stats.lossCount === 1 ? 'loss' : 'losses'}
            </div>
          </div>
        </div>

        <div className="p-px rounded-xl bg-gradient-to-b from-rose-400/20 via-white/[0.04] to-white/[0.015]">
          <div className="rounded-[11px] bg-popover/68 backdrop-blur-md px-3 py-2 h-full">
            <div className="text-[9.5px] font-sans uppercase tracking-[0.08em] text-muted-foreground">
              Max Drawdown
            </div>
            <div className="text-[13px] font-bold text-rose-400 mt-0.5">
              -{formatUnsignedUsd(stats.maxDrawdownUsd)}
            </div>
            <div className="text-[10px] text-muted-foreground mt-0.5">
              -{stats.maxDrawdownPct.toFixed(2)}% peak
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
