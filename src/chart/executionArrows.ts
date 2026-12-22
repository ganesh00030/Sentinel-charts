import type {
  BybitExecutionFill,
  BybitKline,
  PaperAccountState,
  TradeExecutionMarker,
} from '../../shared/types';
import {
  dedupePaperExecutions,
  getCanonicalPaperExecutionKey,
} from '../lib/paperTrading';
import type { CoordMapper } from './canvasRenderer';
import {
  computeMarkerFillFlashFrame,
  type MarkerFillFlashEntry,
  type MarkerFillFlashFrame,
} from './fillFlash';

export interface ExecutionArrowFlashOverlay {
  flashesByMarkerId: ReadonlyMap<string, MarkerFillFlashEntry>;
  nowMs: number;
  reducedMotion?: boolean;
}

export interface RenderedExecutionArrowCluster {
  id: string;
  broker: 'paper' | 'bybit';
  symbol: string;
  side: 'Buy' | 'Sell';
  candleTimeSec: number;
  x: number;
  y: number;
  anchorPrice: number;
  fills: TradeExecutionMarker[];
}

export interface ExecutionArrowThemeColors {
  buyColor?: string;
  sellColor?: string;
}

const DEFAULT_BUY_ARROW_COLOR = '#00e0ff';
const DEFAULT_SELL_ARROW_COLOR = '#f43f5e';

/**
 * Derives all Paper trading execution markers for the chart.
 * Uses `account.executions` as primary source and safely backfills any legacy
 * positions/history saved before execution tracking was introduced.
 * Returns `[]` immediately after a Paper account reset.
 */
export function derivePaperExecutionMarkers(
  account: PaperAccountState | null | undefined
): TradeExecutionMarker[] {
  if (!account) return [];

  const seenIds = new Set<string>();
  const explicit = Array.isArray(account.executions) ? account.executions : [];
  const validExplicit: TradeExecutionMarker[] = [];

  for (const m of explicit) {
    if (!m || m.broker !== 'paper' || m.qty <= 0 || m.price <= 0 || m.execTimeMs <= 0) continue;
    validExplicit.push(m);
  }

  const result: TradeExecutionMarker[] = dedupePaperExecutions(
    validExplicit,
    account.history,
    Math.max(validExplicit.length, 1)
  );
  for (const m of result) {
    seenIds.add(m.id);
    if (m.action === 'exit') {
      seenIds.add(getCanonicalPaperExecutionKey(m.id));
    }
  }

  const hasMatchingMarker = (
    idCandidates: string[],
    idPrefixes: string[],
    symbol: string,
    side: 'Buy' | 'Sell',
    action: 'entry' | 'exit',
    execTimeMs: number,
    qty: number
  ): boolean => {
    for (const cid of idCandidates) {
      if (seenIds.has(cid) || seenIds.has(getCanonicalPaperExecutionKey(cid))) return true;
    }
    return result.some((r) => {
      if (idPrefixes.some((pref) => r.id.startsWith(pref))) return true;
      return (
        r.symbol === symbol &&
        r.side === side &&
        r.action === action &&
        Math.abs(r.execTimeMs - execTimeMs) <= 10_000 &&
        Math.abs(r.qty - qty) <= Math.max(1e-6, qty * 0.005)
      );
    });
  };

  // Backfill any open positions or closed history trades not already represented in `executions`
  // (e.g., legacy positions or state synced before executions tracking)
  for (const pos of account.positions ?? []) {
    if (pos.qty <= 0 || pos.entryPrice <= 0 || pos.openedAt <= 0) continue;
    const entryId = `${pos.id}-entry`;
    if (
      hasMatchingMarker(
        [entryId],
        [entryId],
        pos.symbol,
        pos.side,
        'entry',
        pos.openedAt,
        pos.qty
      )
    ) {
      continue;
    }
    seenIds.add(entryId);
    result.push({
      id: entryId,
      broker: 'paper',
      symbol: pos.symbol,
      side: pos.side,
      action: 'entry',
      qty: pos.qty,
      price: pos.entryPrice,
      execTimeMs: pos.openedAt,
    });
  }

  for (const tr of account.history ?? []) {
    if (tr.qty <= 0) continue;
    if (tr.openedAt && tr.openedAt > 0 && tr.entryPrice > 0) {
      const entryId = `${tr.id}-entry`;
      if (
        !hasMatchingMarker(
          [entryId],
          [entryId],
          tr.symbol,
          tr.side,
          'entry',
          tr.openedAt,
          tr.qty
        )
      ) {
        seenIds.add(entryId);
        result.push({
          id: entryId,
          broker: 'paper',
          symbol: tr.symbol,
          side: tr.side,
          action: 'entry',
          qty: tr.qty,
          price: tr.entryPrice,
          execTimeMs: tr.openedAt,
        });
      }
    }
    if (tr.exitPrice > 0 && tr.closedAt > 0) {
      const exitSide: 'Buy' | 'Sell' = tr.side === 'Buy' ? 'Sell' : 'Buy';
      const exitId = `${tr.id}-exit`;
      if (
        !hasMatchingMarker(
          [exitId],
          [`${tr.id}-exit-`],
          tr.symbol,
          exitSide,
          'exit',
          tr.closedAt,
          tr.qty
        )
      ) {
        seenIds.add(exitId);
        result.push({
          id: exitId,
          broker: 'paper',
          symbol: tr.symbol,
          side: exitSide,
          action: 'exit',
          qty: tr.qty,
          price: tr.exitPrice,
          execTimeMs: tr.closedAt,
          reason: tr.reason,
          pnlUsd: tr.pnlUsd,
        });
      }
    }
  }

  result.sort((a, b) => b.execTimeMs - a.execTimeMs);
  return result;
}

/**
 * Converts Bybit V5 `/v5/execution/list` fills into `TradeExecutionMarker[]`.
 */
export function mapBybitExecutionsToMarkers(
  fills: readonly BybitExecutionFill[] | null | undefined
): TradeExecutionMarker[] {
  if (!Array.isArray(fills) || fills.length === 0) return [];
  return fills
    .filter((f) => f && f.symbol && f.execQty > 0 && f.execPrice > 0 && f.execTime > 0)
    .map((f): TradeExecutionMarker => ({
      id: `bybit-${f.execId || f.orderId}-${f.execTime}`,
      broker: 'bybit',
      symbol: f.symbol,
      side: f.side,
      action: f.closedSize > 0 ? 'exit' : 'entry',
      qty: f.execQty,
      price: f.execPrice,
      execTimeMs: f.execTime,
      orderType: f.orderType,
      pnlUsd: f.closedSize > 0 && Number.isFinite(f.execPnl) ? f.execPnl : undefined,
    }));
}

/**
 * Merges incoming Bybit execution fills with existing locally recorded markers,
 * deduplicating fills that match by ID or by close timestamp/side/symbol/qty.
 */
export function mergeBybitExecutionMarkers(
  existing: readonly TradeExecutionMarker[],
  incoming: readonly TradeExecutionMarker[],
  maxItems = 200
): TradeExecutionMarker[] {
  const result: TradeExecutionMarker[] = [];
  const seenIds = new Set<string>();

  const isDuplicateFill = (candidate: TradeExecutionMarker): boolean => {
    if (seenIds.has(candidate.id)) return true;
    return result.some(
      (r) =>
        r.symbol === candidate.symbol &&
        r.side === candidate.side &&
        Math.abs(r.execTimeMs - candidate.execTimeMs) <= 4_000 &&
        Math.abs(r.qty - candidate.qty) <= Math.max(1e-6, candidate.qty * 0.002)
    );
  };

  for (const item of [...incoming, ...existing]) {
    if (!item || item.broker !== 'bybit' || item.qty <= 0 || item.price <= 0) continue;
    if (isDuplicateFill(item)) continue;
    seenIds.add(item.id);
    result.push(item);
  }

  result.sort((a, b) => b.execTimeMs - a.execTimeMs);
  return result.slice(0, maxItems);
}

/**
 * Resolves the UTC candle bar corresponding to `execTimeMs`.
 * Returns null if the execution occurred strictly before the loaded klines window.
 */
function findExecutionCandle(
  klines: readonly BybitKline[],
  execTimeSec: number,
  intervalSec: number
): BybitKline | null {
  if (klines.length === 0) return null;
  const first = klines[0];
  const last = klines[klines.length - 1];
  const safeInterval = Math.max(60, intervalSec);

  if (execTimeSec < first.time) return null;
  if (execTimeSec >= last.time) {
    // Allow fills on the currently forming bar or slightly ahead of last bar open
    return execTimeSec <= last.time + Math.max(safeInterval * 2, 300) ? last : null;
  }

  // Binary search for the rightmost candle with candle.time <= execTimeSec
  let lo = 0;
  let hi = klines.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (klines[mid].time <= execTimeSec) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return klines[best] ?? null;
}

/**
 * Groups execution markers by `(candleTimeSec, side)` and maps them to pixel coordinates
 * below the candle low (`Buy ↑`) or above the candle high (`Sell ↓`).
 */
export function clusterExecutionArrows(
  markers: readonly TradeExecutionMarker[],
  symbol: string,
  klines: readonly BybitKline[],
  mapper: Pick<CoordMapper, 'width' | 'height' | 'timeToX' | 'priceToY'>,
  intervalSec: number
): RenderedExecutionArrowCluster[] {
  if (!markers || markers.length === 0 || klines.length === 0) return [];
  if (mapper.width <= 0 || mapper.height <= 0) return [];

  const buckets = new Map<
    string,
    {
      candle: BybitKline;
      side: 'Buy' | 'Sell';
      broker: 'paper' | 'bybit';
      fills: TradeExecutionMarker[];
    }
  >();

  const paperInput: TradeExecutionMarker[] = [];
  const otherInput: TradeExecutionMarker[] = [];
  for (const m of markers) {
    if (!m || m.symbol !== symbol || m.qty <= 0 || m.price <= 0) continue;
    if (m.broker === 'paper' && typeof m.id === 'string' && m.id) {
      paperInput.push(m);
    } else {
      otherInput.push(m);
    }
  }
  const dedupedMarkers =
    paperInput.length > 0
      ? [
          ...dedupePaperExecutions(paperInput, undefined, paperInput.length),
          ...otherInput,
        ]
      : otherInput;

  for (const m of dedupedMarkers) {
    const execSec = Math.floor(m.execTimeMs / 1000);
    const candle = findExecutionCandle(klines, execSec, intervalSec);
    if (!candle) continue;

    const key = `${m.broker}:${candle.time}:${m.side}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.fills.push(m);
    } else {
      buckets.set(key, {
        candle,
        side: m.side,
        broker: m.broker,
        fills: [m],
      });
    }
  }

  const clusters: RenderedExecutionArrowCluster[] = [];
  const WICK_GAP_PX = 14;

  for (const [key, bucket] of buckets.entries()) {
    const xRaw = mapper.timeToX(bucket.candle.time);
    if (xRaw === null || !Number.isFinite(xRaw) || xRaw < -24 || xRaw > mapper.width + 24) {
      continue;
    }
    const anchorPrice = bucket.side === 'Buy' ? bucket.candle.low : bucket.candle.high;
    const yRaw = mapper.priceToY(anchorPrice);
    if (yRaw === null || !Number.isFinite(yRaw)) continue;

    const rawCenterY = bucket.side === 'Buy' ? yRaw + WICK_GAP_PX : yRaw - WICK_GAP_PX;
    const clampedY = Math.max(14, Math.min(mapper.height - 14, rawCenterY));

    // Order fills oldest -> newest inside a cluster so badge #1 is the first fill on that candle
    const sortedFills = [...bucket.fills].sort((a, b) => a.execTimeMs - b.execTimeMs);

    clusters.push({
      id: key,
      broker: bucket.broker,
      symbol,
      side: bucket.side,
      candleTimeSec: bucket.candle.time,
      x: Math.round(xRaw) + 0.5,
      y: Math.round(clampedY) + 0.5,
      anchorPrice,
      fills: sortedFills,
    });
  }

  clusters.sort((a, b) => a.candleTimeSec - b.candleTimeSec);
  return clusters;
}

/**
 * Hit-tests a pointer `(x, y)` against rendered Buy/Sell execution arrows.
 */
export function hitTestExecutionArrow(
  clusters: readonly RenderedExecutionArrowCluster[],
  x: number,
  y: number,
  tolerancePx = 20
): RenderedExecutionArrowCluster | null {
  if (!clusters || clusters.length === 0) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

  let best: RenderedExecutionArrowCluster | null = null;
  let bestDist = tolerancePx;

  for (const c of clusters) {
    const d = Math.hypot(x - c.x, y - c.y);
    if (d <= bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

/**
 * Renders crisp TradingView/Sentinel-style Buy (`↑`) and Sell (`↓`) execution arrows
 * onto the chart overlay canvas.
 */
export function renderExecutionArrows(
  ctx: CanvasRenderingContext2D,
  clusters: readonly RenderedExecutionArrowCluster[],
  selectedClusterId: string | null = null,
  theme?: ExecutionArrowThemeColors,
  flashOverlay?: ExecutionArrowFlashOverlay | null
): void {
  if (!clusters || clusters.length === 0) return;

  const buyColor = theme?.buyColor || DEFAULT_BUY_ARROW_COLOR;
  const sellColor = theme?.sellColor || DEFAULT_SELL_ARROW_COLOR;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const c of clusters) {
    const isBuy = c.side === 'Buy';
    const isSelected = selectedClusterId === c.id;
    const color = isBuy ? buyColor : sellColor;
    const rgb = isBuy ? '0, 224, 255' : '244, 63, 94';
    const cx = c.x;
    const cy = c.y;

    // Resolve freshest active spring-physics fill flash for any fill inside this cluster
    let flashFrame: MarkerFillFlashFrame | null = null;
    if (flashOverlay && flashOverlay.flashesByMarkerId.size > 0) {
      let latestEntry: MarkerFillFlashEntry | null = null;
      for (const fill of c.fills) {
        const entry = flashOverlay.flashesByMarkerId.get(fill.id);
        if (entry && (!latestEntry || entry.startedAtMs > latestEntry.startedAtMs)) {
          latestEntry = entry;
        }
      }
      if (latestEntry) {
        const computed = computeMarkerFillFlashFrame(
          latestEntry,
          flashOverlay.nowMs,
          Boolean(flashOverlay.reducedMotion)
        );
        if (computed.active) {
          flashFrame = computed;
        }
      }
    }

    // Subtle spring-physics radial glow + expanding shockwave ring when newly filled
    if (flashFrame) {
      ctx.save();
      if (flashFrame.innerGlowAlpha > 0.005 && flashFrame.innerGlowRadiusPx > 1) {
        const glowGrad = ctx.createRadialGradient(
          cx,
          cy,
          1,
          cx,
          cy,
          flashFrame.innerGlowRadiusPx
        );
        glowGrad.addColorStop(0, `rgba(${rgb}, ${flashFrame.innerGlowAlpha.toFixed(4)})`);
        glowGrad.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = glowGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, flashFrame.innerGlowRadiusPx, 0, Math.PI * 2);
        ctx.fill();
      }
      if (flashFrame.ringAlpha > 0.005 && flashFrame.ringRadiusPx > 2) {
        ctx.beginPath();
        ctx.arc(cx, cy, flashFrame.ringRadiusPx, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${rgb}, ${flashFrame.ringAlpha.toFixed(4)})`;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      ctx.restore();
    }

    // Selection glow ring when the user has clicked this arrow
    if (isSelected) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, 13, 0, Math.PI * 2);
      ctx.fillStyle = isBuy ? 'rgba(0, 224, 255, 0.16)' : 'rgba(244, 63, 94, 0.18)';
      ctx.fill();
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = color;
      ctx.stroke();
      ctx.restore();
    }

    // Crisp vector arrow geometry (stem + chevron head), matching TradingView execution style
    const halfLen = 6.5;
    const headSpread = 5;
    const headDepth = 5;

    ctx.save();
    if (flashFrame) {
      ctx.translate(cx, cy + flashFrame.arrowOffsetY);
      ctx.scale(flashFrame.arrowScale, flashFrame.arrowScale);
    } else {
      ctx.translate(cx, cy);
    }

    const tipY = isBuy ? -halfLen : halfLen;
    const tailY = isBuy ? halfLen : -halfLen;
    const wingY = isBuy ? tipY + headDepth : tipY - headDepth;

    const strokeArrowPath = () => {
      ctx.beginPath();
      // Vertical stem
      ctx.moveTo(0, tailY);
      ctx.lineTo(0, tipY);
      // Chevron wings
      ctx.moveTo(-headSpread, wingY);
      ctx.lineTo(0, tipY);
      ctx.lineTo(headSpread, wingY);
      ctx.stroke();
    };

    // High-contrast dark outline so arrows stay razor sharp over candles and Long/Short boxes
    ctx.strokeStyle = 'rgba(4, 6, 13, 0.92)';
    ctx.lineWidth = 4.6;
    strokeArrowPath();

    // Subtle luminous highlight bloom during peak fill flash
    if (flashFrame && flashFrame.haloAlpha > 0.02) {
      ctx.strokeStyle = `rgba(${rgb}, ${(flashFrame.haloAlpha * 0.65).toFixed(4)})`;
      ctx.lineWidth = 5.4;
      strokeArrowPath();
    }

    // Primary Sentinel-themed arrow stroke
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    strokeArrowPath();

    // Crisp inner specular accent flash at impact
    if (flashFrame && flashFrame.haloAlpha > 0.08) {
      ctx.strokeStyle = `rgba(255, 255, 255, ${(flashFrame.haloAlpha * 0.55).toFixed(4)})`;
      ctx.lineWidth = 1.1;
      strokeArrowPath();
    }
    ctx.restore();

    // Compact numeric badge if multiple executions occurred on the same candle & side
    if (c.fills.length > 1) {
      const badgeX = cx + 8;
      const badgeY = isBuy ? cy + 5 : cy - 5;
      ctx.save();
      ctx.beginPath();
      ctx.arc(badgeX, badgeY, 6, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#04060d';
      ctx.stroke();
      ctx.fillStyle = isBuy ? '#04060d' : '#ffffff';
      ctx.font = '700 8.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(c.fills.length), badgeX, badgeY + 0.5);
      ctx.restore();
    }
  }

  ctx.restore();
}

/**
 * Formats an execution quantity cleanly without trailing zeroes (e.g., `16129`, `0.25`, `1.5`).
 */
export function formatExecutionQty(qty: number): string {
  if (!Number.isFinite(qty) || qty <= 0) return '0';
  if (Math.abs(qty - Math.round(qty)) < 1e-8) {
    return String(Math.round(qty));
  }
  const fixed = qty >= 100 ? qty.toFixed(2) : qty >= 1 ? qty.toFixed(4) : qty.toFixed(6);
  return fixed.replace(/\.?0+$/, '');
}

/**
 * Formats execution timestamp in TradingView style (`Fri, Nov 27, 03:41`) using the chart's timezone.
 */
export function formatExecutionTimestamp(execTimeMs: number, timezone = 'UTC'): string {
  if (!Number.isFinite(execTimeMs) || execTimeMs <= 0) return '--';
  const d = new Date(execTimeMs);
  const safeTz = timezone && timezone !== 'Local' ? timezone : undefined;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: safeTz,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    const wd = get('weekday');
    const mon = get('month');
    const day = get('day');
    const hr = get('hour') === '24' ? '00' : get('hour');
    const min = get('minute');
    if (wd && mon && day && hr && min) {
      return `${wd}, ${mon} ${day}, ${hr}:${min}`;
    }
  } catch {
    // Fallback to UTC
  }
  const iso = d.toISOString();
  return `${iso.slice(5, 10)} ${iso.slice(11, 16)} UTC`;
}
