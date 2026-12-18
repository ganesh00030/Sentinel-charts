import type { BybitInterval, BybitKline } from '../../shared/types';
import type { BacktestTradeRecord } from './backtester';
import type { CoordMapper } from './canvasRenderer';

export interface BacktestChartOverlayState {
  symbol: string;
  interval: BybitInterval;
  strategyId: string;
  strategyName: string;
  trades: readonly BacktestTradeRecord[];
  selectedTradeId: string | null;
  visible: boolean;
}

export interface RenderedBacktestTradeGeometry {
  trade: BacktestTradeRecord;
  isSelected: boolean;
  entryX: number;
  entryY: number;
  exitX: number;
  exitY: number;
  slY: number | null;
  tpY: number | null;
  entryCandleTimeSec: number;
  exitCandleTimeSec: number;
}

const BUY_ENTRY_COLOR = '#00e0ff';
const SELL_ENTRY_COLOR = '#f43f5e';
const TP_COLOR = '#10b981';
const SL_COLOR = '#f43f5e';
const BE_COLOR = '#f59e0b';
const TRAIL_COLOR = '#38bdf8';

function resolveExitColor(reason: BacktestTradeRecord['reason'], netPnlUsd: number): string {
  switch (reason) {
    case 'take_profit':
      return TP_COLOR;
    case 'stop_loss':
      return SL_COLOR;
    case 'breakeven':
      return BE_COLOR;
    case 'trailing_stop':
      return netPnlUsd >= 0 ? TRAIL_COLOR : SL_COLOR;
    case 'end_of_data':
    default:
      return netPnlUsd >= 0 ? TP_COLOR : SL_COLOR;
  }
}

function resolveExitTag(trade: BacktestTradeRecord): string {
  const base =
    trade.reason === 'take_profit'
      ? 'TP'
      : trade.reason === 'stop_loss'
        ? 'SL'
        : trade.reason === 'breakeven'
          ? 'BE'
          : trade.reason === 'trailing_stop'
            ? 'TRL'
            : 'EOD';
  const rSign = trade.rMultiple >= 0 ? '+' : '';
  return `${base} ${rSign}${trade.rMultiple.toFixed(1)}R`;
}

/**
 * Binary-searches the rightmost candle whose open time is `<= targetTimeSec`.
 * Returns null if strictly outside the loaded kline range (with a small grace window on the right).
 */
export function findBacktestCandle(
  klines: readonly BybitKline[],
  targetTimeSec: number,
  intervalSec: number
): BybitKline | null {
  if (klines.length === 0 || !Number.isFinite(targetTimeSec)) return null;
  const first = klines[0];
  const last = klines[klines.length - 1];
  const safeInterval = Math.max(60, intervalSec);

  if (targetTimeSec < first.time - safeInterval) return null;
  if (targetTimeSec >= last.time) {
    return targetTimeSec <= last.time + safeInterval * 2 ? last : null;
  }

  let lo = 0;
  let hi = klines.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (klines[mid].time <= targetTimeSec) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return klines[best] ?? null;
}

/**
 * Computes screen-space geometries for visible backtest trades (entry, exit, SL/TP span, connector).
 * Skips trades completely outside the horizontal viewport for fast 60fps pan/zoom.
 */
export function computeBacktestTradeGeometries(
  trades: readonly BacktestTradeRecord[],
  klines: readonly BybitKline[],
  mapper: Pick<CoordMapper, 'width' | 'height' | 'timeToX' | 'priceToY'>,
  intervalSec: number,
  selectedTradeId: string | null = null
): RenderedBacktestTradeGeometry[] {
  if (!trades || trades.length === 0 || klines.length === 0) return [];
  if (mapper.width <= 0 || mapper.height <= 0) return [];

  const out: RenderedBacktestTradeGeometry[] = [];
  const offscreenPad = 48;

  for (const trade of trades) {
    if (!trade || trade.entryPrice <= 0 || trade.exitPrice <= 0) continue;
    const entryCandle = findBacktestCandle(klines, trade.entryTimeSec, intervalSec);
    const exitCandle = findBacktestCandle(klines, trade.exitTimeSec, intervalSec);
    if (!entryCandle && !exitCandle) continue;

    const eTime = entryCandle ? entryCandle.time : exitCandle!.time;
    const xTime = exitCandle ? exitCandle.time : entryCandle!.time;
    const entryXRaw = mapper.timeToX(eTime);
    const exitXRaw = mapper.timeToX(xTime);
    if (
      entryXRaw === null ||
      exitXRaw === null ||
      !Number.isFinite(entryXRaw) ||
      !Number.isFinite(exitXRaw)
    ) {
      continue;
    }

    const minX = Math.min(entryXRaw, exitXRaw);
    const maxX = Math.max(entryXRaw, exitXRaw);
    if (maxX < -offscreenPad || minX > mapper.width + offscreenPad) {
      continue;
    }

    const entryYRaw = mapper.priceToY(trade.entryPrice);
    const exitYRaw = mapper.priceToY(trade.exitPrice);
    if (
      entryYRaw === null ||
      exitYRaw === null ||
      !Number.isFinite(entryYRaw) ||
      !Number.isFinite(exitYRaw)
    ) {
      continue;
    }

    const slYRaw = trade.stopLoss > 0 ? mapper.priceToY(trade.stopLoss) : null;
    const tpYRaw = trade.takeProfit > 0 ? mapper.priceToY(trade.takeProfit) : null;

    out.push({
      trade,
      isSelected: Boolean(selectedTradeId && trade.id === selectedTradeId),
      entryX: Math.round(entryXRaw) + 0.5,
      entryY: Math.round(entryYRaw) + 0.5,
      exitX: Math.round(exitXRaw) + 0.5,
      exitY: Math.round(exitYRaw) + 0.5,
      slY: slYRaw !== null && Number.isFinite(slYRaw) ? Math.round(slYRaw) + 0.5 : null,
      tpY: tpYRaw !== null && Number.isFinite(tpYRaw) ? Math.round(tpYRaw) + 0.5 : null,
      entryCandleTimeSec: eTime,
      exitCandleTimeSec: xTime,
    });
  }

  return out;
}

/**
 * Hit-tests a pointer `(x, y)` against rendered backtest entry/exit markers.
 */
export function hitTestBacktestTrade(
  geometries: readonly RenderedBacktestTradeGeometry[],
  x: number,
  y: number,
  tolerancePx = 18
): RenderedBacktestTradeGeometry | null {
  if (!geometries || geometries.length === 0) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

  let best: RenderedBacktestTradeGeometry | null = null;
  let bestDist = tolerancePx;

  for (const g of geometries) {
    const dEntry = Math.hypot(x - g.entryX, y - g.entryY);
    const dExit = Math.hypot(x - g.exitX, y - g.exitY);
    const d = Math.min(dEntry, dExit);
    if (d <= bestDist) {
      bestDist = d;
      best = g;
    }
  }
  return best;
}

function drawRoundedPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  bgColor: string,
  borderColor: string,
  textColor: string,
  alignRight = false
): void {
  ctx.save();
  ctx.font = '700 9.5px "JetBrains Mono", monospace';
  const metrics = ctx.measureText(text);
  const padX = 5;
  const h = 15;
  const w = Math.ceil(metrics.width + padX * 2);
  const left = alignRight ? x - w : x;
  const top = y - h / 2;
  const r = 3;

  ctx.beginPath();
  ctx.moveTo(left + r, top);
  ctx.lineTo(left + w - r, top);
  ctx.quadraticCurveTo(left + w, top, left + w, top + r);
  ctx.lineTo(left + w, top + h - r);
  ctx.quadraticCurveTo(left + w, top + h, left + w - r, top + h);
  ctx.lineTo(left + r, top + h);
  ctx.quadraticCurveTo(left, top + h, left, top + h - r);
  ctx.lineTo(left, top + r);
  ctx.quadraticCurveTo(left, top, left + r, top);
  ctx.closePath();

  ctx.fillStyle = bgColor;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = borderColor;
  ctx.stroke();

  ctx.fillStyle = textColor;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, left + padX, y + 0.5);
  ctx.restore();
}

/**
 * Renders backtest trade Entry/Exit markers, SL/TP horizontal spans, connector lines,
 * and R-multiple tags on the chart's 60fps overlay canvas.
 */
export function renderBacktestTradeMarkers(
  ctx: CanvasRenderingContext2D,
  geometries: readonly RenderedBacktestTradeGeometry[],
  viewportWidth: number,
  viewportHeight: number
): void {
  if (!geometries || geometries.length === 0) return;

  // Draw unselected trades first, selected trade last so its SL/TP box sits cleanly on top
  const ordered = geometries.some((g) => g.isSelected)
    ? [
        ...geometries.filter((g) => !g.isSelected),
        ...geometries.filter((g) => g.isSelected),
      ]
    : geometries;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const g of ordered) {
    const { trade, isSelected, entryX, entryY, exitX, exitY, slY, tpY } = g;
    const isBuy = trade.side === 'Buy';
    const entryColor = isBuy ? BUY_ENTRY_COLOR : SELL_ENTRY_COLOR;
    const exitColor = resolveExitColor(trade.reason, trade.netPnlUsd);
    const spanRight = Math.max(exitX, entryX + 22);
    const alpha = isSelected ? 1 : 0.72;

    // 1. Subtle shaded risk/reward zone for the selected trade only (keeps chart uncluttered)
    if (isSelected && slY !== null && tpY !== null) {
      const boxW = Math.max(12, spanRight - entryX);
      // TP reward zone
      ctx.save();
      ctx.fillStyle = 'rgba(16, 185, 129, 0.10)';
      ctx.fillRect(entryX, Math.min(entryY, tpY), boxW, Math.abs(tpY - entryY));
      // SL risk zone
      ctx.fillStyle = 'rgba(244, 63, 94, 0.10)';
      ctx.fillRect(entryX, Math.min(entryY, slY), boxW, Math.abs(slY - entryY));
      ctx.restore();
    }

    // 2. Bounded SL / TP dashed level lines from entry bar to exit bar
    ctx.save();
    ctx.globalAlpha = isSelected ? 0.95 : 0.42;
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = isSelected ? 1.5 : 1;

    if (slY !== null && slY >= -20 && slY <= viewportHeight + 20) {
      ctx.beginPath();
      ctx.moveTo(entryX, slY);
      ctx.lineTo(spanRight, slY);
      ctx.strokeStyle = SL_COLOR;
      ctx.stroke();
    }
    if (tpY !== null && tpY >= -20 && tpY <= viewportHeight + 20) {
      ctx.beginPath();
      ctx.moveTo(entryX, tpY);
      ctx.lineTo(spanRight, tpY);
      ctx.strokeStyle = TP_COLOR;
      ctx.stroke();
    }
    ctx.restore();

    // 3. Entry → Exit dashed diagonal connector line
    ctx.save();
    ctx.globalAlpha = isSelected ? 0.9 : 0.48;
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = isSelected ? 1.7 : 1.1;
    ctx.strokeStyle = exitColor;
    ctx.beginPath();
    ctx.moveTo(entryX, entryY);
    ctx.lineTo(exitX, exitY);
    ctx.stroke();
    ctx.restore();

    // 4. Entry marker (hollow-outlined triangle pointing in trade direction)
    ctx.save();
    ctx.globalAlpha = alpha;
    const triSize = isSelected ? 6.5 : 5;
    ctx.beginPath();
    if (isBuy) {
      ctx.moveTo(entryX, entryY - triSize);
      ctx.lineTo(entryX - triSize * 0.9, entryY + triSize * 0.75);
      ctx.lineTo(entryX + triSize * 0.9, entryY + triSize * 0.75);
    } else {
      ctx.moveTo(entryX, entryY + triSize);
      ctx.lineTo(entryX - triSize * 0.9, entryY - triSize * 0.75);
      ctx.lineTo(entryX + triSize * 0.9, entryY - triSize * 0.75);
    }
    ctx.closePath();
    ctx.fillStyle = entryColor;
    ctx.fill();
    ctx.lineWidth = isSelected ? 2 : 1.4;
    ctx.strokeStyle = '#04060d';
    ctx.stroke();
    ctx.restore();

    // 5. Exit marker (crisp diamond colored by TP/SL/BE/TRAIL)
    ctx.save();
    ctx.globalAlpha = alpha;
    const dSize = isSelected ? 5.5 : 4.2;
    ctx.beginPath();
    ctx.moveTo(exitX, exitY - dSize);
    ctx.lineTo(exitX + dSize, exitY);
    ctx.lineTo(exitX, exitY + dSize);
    ctx.lineTo(exitX - dSize, exitY);
    ctx.closePath();
    ctx.fillStyle = exitColor;
    ctx.fill();
    ctx.lineWidth = isSelected ? 2 : 1.3;
    ctx.strokeStyle = '#04060d';
    ctx.stroke();
    ctx.restore();

    // 6. Compact R-multiple exit tag (always on selected trade; on unselected when not crowded)
    if (isSelected || geometries.length <= 28) {
      const label = resolveExitTag(trade);
      const preferLeft = exitX + 68 > viewportWidth;
      const tagX = preferLeft ? exitX - 8 : exitX + 8;
      const tagY = Math.max(14, Math.min(viewportHeight - 14, exitY - (isBuy ? 12 : -12)));
      drawRoundedPill(
        ctx,
        tagX,
        tagY,
        label,
        isSelected ? 'rgba(9, 13, 24, 0.96)' : 'rgba(9, 13, 24, 0.78)',
        exitColor,
        isSelected ? '#ffffff' : exitColor,
        preferLeft
      );
    }

    // 7. Extra SL / TP endpoint labels for the selected trade
    if (isSelected) {
      if (tpY !== null && tpY >= 14 && tpY <= viewportHeight - 14) {
        drawRoundedPill(
          ctx,
          Math.min(viewportWidth - 8, spanRight + 4),
          tpY,
          'TP',
          'rgba(16, 185, 129, 0.18)',
          TP_COLOR,
          '#6ee7b7',
          spanRight + 32 > viewportWidth
        );
      }
      if (slY !== null && slY >= 14 && slY <= viewportHeight - 14) {
        drawRoundedPill(
          ctx,
          Math.min(viewportWidth - 8, spanRight + 4),
          slY,
          'SL',
          'rgba(244, 63, 94, 0.18)',
          SL_COLOR,
          '#fda4af',
          spanRight + 32 > viewportWidth
        );
      }
    }
  }

  ctx.restore();
}
