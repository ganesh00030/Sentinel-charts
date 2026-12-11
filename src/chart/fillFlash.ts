import type {
  PaperOrder,
  PaperPosition,
  TradeExecutionMarker,
} from '../../shared/types.ts';
import type { CoordMapper } from './canvasRenderer.ts';

export const ORDER_FILL_FLASH_DURATION_MS = 1_150;
export const EXECUTION_MARKER_FLASH_DURATION_MS = 950;
export const FILL_RECENCY_WINDOW_MS = 120_000;

export type OrderFillBadgeKind = 'limit' | 'stop' | 'tp' | 'sl' | 'market';

export interface OrderFillFlashEntry {
  id: string;
  symbol: string;
  side: 'Buy' | 'Sell';
  price: number;
  qty: number;
  badgeKind: OrderFillBadgeKind;
  anchorTimeSec: number | null;
  startedAtMs: number;
  durationMs: number;
}

export interface MarkerFillFlashEntry {
  markerId: string;
  symbol: string;
  side: 'Buy' | 'Sell';
  action: 'entry' | 'exit';
  reason?: 'manual' | 'take_profit' | 'stop_loss';
  startedAtMs: number;
  durationMs: number;
}

export interface OrderFillFlashFrame {
  active: boolean;
  progress: number;
  springValue: number;
  lineAlpha: number;
  bandHeightPx: number;
  bandAlpha: number;
  sweepProgress: number;
  badgeScale: number;
  badgeAlpha: number;
  badgeOffsetY: number;
}

export interface MarkerFillFlashFrame {
  active: boolean;
  progress: number;
  springValue: number;
  arrowScale: number;
  arrowOffsetY: number;
  haloAlpha: number;
  ringRadiusPx: number;
  ringAlpha: number;
  innerGlowRadiusPx: number;
  innerGlowAlpha: number;
}

/**
 * Evaluates an analytical underdamped spring step response (0 -> 1 with crisp natural overshoot).
 * Stiffness `k` and damping ratio `zeta` (0 < zeta < 1) control bounce frequency & settle speed.
 */
export function evaluateUnderdampedSpring(
  elapsedSec: number,
  stiffness = 380,
  dampingRatio = 0.42
): number {
  if (!Number.isFinite(elapsedSec) || elapsedSec <= 0) return 0;
  const k = Math.max(10, stiffness);
  const zeta = Math.max(0.08, Math.min(0.95, dampingRatio));
  const wn = Math.sqrt(k);
  const wd = wn * Math.sqrt(1 - zeta * zeta);
  const decay = Math.exp(-zeta * wn * elapsedSec);
  const cosTerm = Math.cos(wd * elapsedSec);
  const sinTerm = (zeta / Math.sqrt(1 - zeta * zeta)) * Math.sin(wd * elapsedSec);
  return 1 - decay * (cosTerm + sinTerm);
}

/**
 * Evaluates a damped spring impulse response (0 -> sharp positive peak -> gentle settle to 0).
 */
export function evaluateSpringImpulse(
  elapsedSec: number,
  stiffness = 340,
  dampingRatio = 0.38
): number {
  if (!Number.isFinite(elapsedSec) || elapsedSec <= 0) return 0;
  const wn = Math.sqrt(Math.max(10, stiffness));
  const zeta = Math.max(0.08, Math.min(0.95, dampingRatio));
  const wd = wn * Math.sqrt(1 - zeta * zeta);
  // Normalized so first positive peak is ~1.0
  return Math.exp(-zeta * wn * elapsedSec) * Math.sin(wd * elapsedSec) * 1.48;
}

/**
 * Computes spring-physics animation frame values for a filled open order horizontal flash.
 */
export function computeOrderFillFlashFrame(
  entry: OrderFillFlashEntry,
  nowMs: number,
  reducedMotion = false
): OrderFillFlashFrame {
  const duration = Math.max(250, entry.durationMs);
  const elapsedMs = nowMs - entry.startedAtMs;
  if (elapsedMs < 0 || elapsedMs >= duration) {
    return {
      active: false,
      progress: 1,
      springValue: 1,
      lineAlpha: 0,
      bandHeightPx: 0,
      bandAlpha: 0,
      sweepProgress: 1,
      badgeScale: 1,
      badgeAlpha: 0,
      badgeOffsetY: 0,
    };
  }

  const progress = elapsedMs / duration;
  const tSec = elapsedMs / 1000;
  const attack = Math.min(1, elapsedMs / 48);
  const fadeOut = Math.pow(1 - progress, 1.45);

  if (reducedMotion) {
    const gentleAlpha = attack * fadeOut;
    return {
      active: true,
      progress,
      springValue: 1,
      lineAlpha: gentleAlpha * 0.65,
      bandHeightPx: 8,
      bandAlpha: gentleAlpha * 0.12,
      sweepProgress: Math.min(1, progress * 1.6),
      badgeScale: 1,
      badgeAlpha: gentleAlpha * 0.85,
      badgeOffsetY: 0,
    };
  }

  const springValue = evaluateUnderdampedSpring(tSec, 360, 0.44);
  const impulse = Math.max(0, evaluateSpringImpulse(tSec, 300, 0.45));
  const lineAlpha = Math.max(0, Math.min(0.92, attack * fadeOut * (0.78 + 0.22 * impulse)));
  const bandHeightPx = Math.max(2, 16 * Math.pow(1 - progress, 1.35) + 4 * impulse);
  const bandAlpha = Math.max(0, Math.min(0.22, attack * Math.pow(1 - progress, 1.6) * 0.2));
  const sweepProgress = Math.max(0, Math.min(1, evaluateUnderdampedSpring(tSec, 110, 0.82)));

  // Badge springs in cleanly, holds briefly, and dissolves smoothly in the final 35%
  const badgeFade = progress < 0.62 ? 1 : Math.max(0, 1 - (progress - 0.62) / 0.38);
  const badgeScale = Math.max(0.76, Math.min(1.16, 0.78 + 0.22 * springValue));
  const badgeAlpha = Math.max(0, Math.min(0.95, attack * badgeFade * 0.94));
  const badgeOffsetY = -5 * progress - 2.5 * impulse;

  return {
    active: true,
    progress,
    springValue,
    lineAlpha,
    bandHeightPx,
    bandAlpha,
    sweepProgress,
    badgeScale,
    badgeAlpha,
    badgeOffsetY,
  };
}

/**
 * Computes spring-physics animation frame values for a newly filled execution arrow marker.
 */
export function computeMarkerFillFlashFrame(
  entry: MarkerFillFlashEntry,
  nowMs: number,
  reducedMotion = false
): MarkerFillFlashFrame {
  const duration = Math.max(250, entry.durationMs);
  const elapsedMs = nowMs - entry.startedAtMs;
  if (elapsedMs < 0 || elapsedMs >= duration) {
    return {
      active: false,
      progress: 1,
      springValue: 1,
      arrowScale: 1,
      arrowOffsetY: 0,
      haloAlpha: 0,
      ringRadiusPx: 0,
      ringAlpha: 0,
      innerGlowRadiusPx: 0,
      innerGlowAlpha: 0,
    };
  }

  const progress = elapsedMs / duration;
  const tSec = elapsedMs / 1000;
  const attack = Math.min(1, elapsedMs / 40);
  const decay = Math.pow(1 - progress, 1.5);

  if (reducedMotion) {
    return {
      active: true,
      progress,
      springValue: 1,
      arrowScale: 1,
      arrowOffsetY: 0,
      haloAlpha: attack * decay * 0.45,
      ringRadiusPx: 14,
      ringAlpha: attack * decay * 0.32,
      innerGlowRadiusPx: 10,
      innerGlowAlpha: attack * decay * 0.18,
    };
  }

  const springValue = evaluateUnderdampedSpring(tSec, 420, 0.4);
  const impulse = evaluateSpringImpulse(tSec, 380, 0.38);

  // Subtle snappy pop: 0.62 -> ~1.22 peak -> ~0.96 -> 1.00
  const arrowScale = Math.max(0.62, Math.min(1.34, 0.62 + 0.38 * springValue + 0.24 * impulse));
  const dirSign = entry.side === 'Buy' ? -1 : 1; // Buy kicks subtly upward, Sell kicks subtly downward
  const arrowOffsetY = dirSign * 3.8 * impulse;

  const ringSpring = Math.max(0, Math.min(1.12, evaluateUnderdampedSpring(tSec, 150, 0.68)));
  const ringRadiusPx = 6 + 18 * ringSpring;
  const ringAlpha = Math.max(0, Math.min(0.68, attack * Math.pow(1 - progress, 1.35) * 0.68));

  const innerGlowRadiusPx = 5 + 10 * ringSpring;
  const innerGlowAlpha = Math.max(0, Math.min(0.26, attack * Math.pow(1 - progress, 1.6) * 0.25));
  const haloAlpha = Math.max(0, Math.min(0.55, attack * decay * 0.52));

  return {
    active: true,
    progress,
    springValue,
    arrowScale,
    arrowOffsetY,
    haloAlpha,
    ringRadiusPx,
    ringAlpha,
    innerGlowRadiusPx,
    innerGlowAlpha,
  };
}

/**
 * Prunes expired order & marker flashes and returns how many active flashes remain.
 */
export function pruneExpiredFillFlashes(
  orderFlashes: Map<string, OrderFillFlashEntry>,
  markerFlashes: Map<string, MarkerFillFlashEntry>,
  nowMs: number
): number {
  for (const [id, entry] of orderFlashes.entries()) {
    if (nowMs >= entry.startedAtMs + entry.durationMs || nowMs < entry.startedAtMs - 1000) {
      orderFlashes.delete(id);
    }
  }
  for (const [id, entry] of markerFlashes.entries()) {
    if (nowMs >= entry.startedAtMs + entry.durationMs || nowMs < entry.startedAtMs - 1000) {
      markerFlashes.delete(id);
    }
  }
  return orderFlashes.size + markerFlashes.size;
}

function pricesMatchWithinTolerance(a: number, b: number, maxRelDiff = 0.03): boolean {
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return false;
  return Math.abs(a - b) / Math.max(a, b) <= maxRelDiff;
}

/**
 * Pure detector that compares previous vs current open orders, positions, and execution markers
 * to emit spring-physics flash events strictly for live fills (never for cancelled orders or
 * historical markers loaded on mount/symbol switch).
 */
export function detectFilledOrderAndMarkerEvents(params: {
  symbol: string;
  prevOrders: readonly PaperOrder[];
  currentOrders: readonly PaperOrder[];
  prevPositions: readonly PaperPosition[];
  currentPositions: readonly PaperPosition[];
  prevExecutionIds: ReadonlySet<string>;
  currentExecutions: readonly TradeExecutionMarker[];
  nowWallMs: number;
  nowPerfMs: number;
}): {
  orderFlashes: OrderFillFlashEntry[];
  markerFlashes: MarkerFillFlashEntry[];
} {
  const {
    symbol,
    prevOrders,
    currentOrders,
    prevPositions,
    currentPositions,
    prevExecutionIds,
    currentExecutions,
    nowWallMs,
    nowPerfMs,
  } = params;

  const orderFlashes: OrderFillFlashEntry[] = [];
  const markerFlashes: MarkerFillFlashEntry[] = [];

  // 1. Identify newly arrived live execution markers for this symbol
  const newMarkers: TradeExecutionMarker[] = [];
  for (const m of currentExecutions) {
    if (!m || m.symbol !== symbol || m.qty <= 0 || m.price <= 0) continue;
    if (prevExecutionIds.has(m.id)) continue;
    if (nowWallMs - m.execTimeMs > FILL_RECENCY_WINDOW_MS) continue;
    newMarkers.push(m);
    markerFlashes.push({
      markerId: m.id,
      symbol,
      side: m.side,
      action: m.action,
      reason: m.reason,
      startedAtMs: nowPerfMs,
      durationMs: EXECUTION_MARKER_FLASH_DURATION_MS,
    });
  }

  // 2. Identify newly opened or increased positions for this symbol
  const prevPosById = new Map(prevPositions.map((p) => [p.id, p]));
  const addedOrIncreasedPositions = currentPositions.filter((p) => {
    if (p.symbol !== symbol) return false;
    const prev = prevPosById.get(p.id);
    return !prev || p.qty > prev.qty + 1e-9;
  });

  // 3. Check disappeared open orders — only flash if matched by a new fill or new position (not a cancel)
  const currentOrderIds = new Set(currentOrders.filter((o) => o.symbol === symbol).map((o) => o.id));
  const consumedMarkerIds = new Set<string>();

  for (const ord of prevOrders) {
    if (ord.symbol !== symbol) continue;
    if (currentOrderIds.has(ord.id)) continue;

    const matchingMarker = newMarkers.find(
      (m) =>
        !consumedMarkerIds.has(m.id) &&
        m.side === ord.side &&
        m.reason !== 'take_profit' &&
        m.reason !== 'stop_loss' &&
        pricesMatchWithinTolerance(m.price, ord.price, ord.orderType === 'Stop' ? 0.04 : 0.02) &&
        m.execTimeMs >= ord.createdAt - 5_000
    );

    const matchingPosition = !matchingMarker
      ? addedOrIncreasedPositions.find(
          (pos) =>
            pos.side === ord.side &&
            pricesMatchWithinTolerance(pos.entryPrice, ord.price, ord.orderType === 'Stop' ? 0.04 : 0.02)
        )
      : undefined;

    if (matchingMarker || matchingPosition) {
      if (matchingMarker) consumedMarkerIds.add(matchingMarker.id);
      const fillPrice = matchingMarker?.price ?? matchingPosition?.entryPrice ?? ord.price;
      const anchorTimeSec = matchingMarker
        ? Math.floor(matchingMarker.execTimeMs / 1000)
        : matchingPosition
          ? Math.floor(matchingPosition.openedAt / 1000)
          : null;
      orderFlashes.push({
        id: `ord-fill-${ord.id}`,
        symbol,
        side: ord.side,
        price: fillPrice,
        qty: matchingMarker?.qty ?? ord.qty,
        badgeKind: ord.orderType === 'Stop' ? 'stop' : 'limit',
        anchorTimeSec,
        startedAtMs: nowPerfMs,
        durationMs: ORDER_FILL_FLASH_DURATION_MS,
      });
    }
  }

  // 4. Emit horizontal level flash for TP / SL fills (and Limit/Stop fills that bypassed prevOrders)
  for (const m of newMarkers) {
    if (consumedMarkerIds.has(m.id)) continue;
    if (
      m.reason === 'take_profit' ||
      m.reason === 'stop_loss' ||
      m.orderType === 'Limit' ||
      m.orderType === 'Stop'
    ) {
      const badgeKind: OrderFillBadgeKind =
        m.reason === 'take_profit'
          ? 'tp'
          : m.reason === 'stop_loss'
            ? 'sl'
            : m.orderType === 'Stop'
              ? 'stop'
              : 'limit';
      orderFlashes.push({
        id: `exec-line-${m.id}`,
        symbol,
        side: m.side,
        price: m.price,
        qty: m.qty,
        badgeKind,
        anchorTimeSec: Math.floor(m.execTimeMs / 1000),
        startedAtMs: nowPerfMs,
        durationMs: ORDER_FILL_FLASH_DURATION_MS,
      });
    }
  }

  return { orderFlashes, markerFlashes };
}

function getFlashAccentPalette(
  side: 'Buy' | 'Sell',
  badgeKind: OrderFillBadgeKind
): { rgb: string; hex: string; label: string } {
  if (badgeKind === 'tp') {
    return { rgb: '16, 185, 129', hex: '#10b981', label: 'TP FILLED' };
  }
  if (badgeKind === 'sl') {
    return { rgb: '244, 63, 94', hex: '#f43f5e', label: 'SL FILLED' };
  }
  if (side === 'Buy') {
    return {
      rgb: '0, 224, 255',
      hex: '#00e0ff',
      label: badgeKind === 'stop' ? 'BUY STOP FILLED' : 'BUY FILLED',
    };
  }
  return {
    rgb: '244, 63, 94',
    hex: '#f43f5e',
    label: badgeKind === 'stop' ? 'SELL STOP FILLED' : 'SELL FILLED',
  };
}

/**
 * Renders subtle spring-physics horizontal fill flashes & dissolving FILLED badges onto the chart canvas.
 */
export function renderOrderFillFlashes(
  ctx: CanvasRenderingContext2D,
  mapper: Pick<CoordMapper, 'width' | 'height' | 'timeToX' | 'priceToY'>,
  flashes: ReadonlyMap<string, OrderFillFlashEntry>,
  nowMs: number,
  formatPriceFn: (price: number) => string,
  reducedMotion = false
): void {
  if (!flashes || flashes.size === 0 || mapper.width <= 0 || mapper.height <= 0) return;

  ctx.save();
  for (const entry of flashes.values()) {
    const frame = computeOrderFillFlashFrame(entry, nowMs, reducedMotion);
    if (!frame.active) continue;

    const yRaw = mapper.priceToY(entry.price);
    if (yRaw === null || !Number.isFinite(yRaw) || yRaw < -24 || yRaw > mapper.height + 24) {
      continue;
    }
    const y = Math.round(yRaw) + 0.5;
    const palette = getFlashAccentPalette(entry.side, entry.badgeKind);

    let anchorX = mapper.width * 0.72;
    if (entry.anchorTimeSec !== null) {
      const mapped = mapper.timeToX(entry.anchorTimeSec);
      if (mapped !== null && Number.isFinite(mapped)) {
        anchorX = Math.max(24, Math.min(mapper.width - 24, mapped));
      }
    }

    // 1. Soft vertical luminous wash band centered on the fill price
    if (frame.bandAlpha > 0.004 && frame.bandHeightPx > 1) {
      const halfH = frame.bandHeightPx * 0.5;
      const grad = ctx.createLinearGradient(0, y - halfH, 0, y + halfH);
      grad.addColorStop(0, `rgba(${palette.rgb}, 0)`);
      grad.addColorStop(0.5, `rgba(${palette.rgb}, ${frame.bandAlpha.toFixed(4)})`);
      grad.addColorStop(1, `rgba(${palette.rgb}, 0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, y - halfH, mapper.width, frame.bandHeightPx);
    }

    // 2. Expanding horizontal light beam along the exact filled order price
    if (frame.lineAlpha > 0.01) {
      const maxSpan = Math.max(anchorX, mapper.width - anchorX) + 32;
      const span = Math.max(28, maxSpan * frame.sweepProgress);
      const x1 = Math.max(0, anchorX - span);
      const x2 = Math.min(mapper.width, anchorX + span);

      const lineGrad = ctx.createLinearGradient(x1, y, x2, y);
      const edgeAlpha = (frame.lineAlpha * 0.22).toFixed(4);
      const midAlpha = (frame.lineAlpha * 0.92).toFixed(4);
      const anchorStop = Math.max(0.05, Math.min(0.95, (anchorX - x1) / Math.max(1, x2 - x1)));
      lineGrad.addColorStop(0, `rgba(${palette.rgb}, ${edgeAlpha})`);
      lineGrad.addColorStop(anchorStop, `rgba(${palette.rgb}, ${midAlpha})`);
      lineGrad.addColorStop(1, `rgba(${palette.rgb}, ${edgeAlpha})`);

      ctx.strokeStyle = lineGrad;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
      ctx.stroke();

      // Subtle anchor spark dot at fill intersection
      ctx.beginPath();
      ctx.arc(anchorX, y, 2.5 + 2.5 * (1 - frame.progress), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${palette.rgb}, ${(frame.lineAlpha * 0.85).toFixed(4)})`;
      ctx.fill();
    }

    // 3. Compact spring-pop FILLED pill near the fill intersection (dissolves cleanly)
    if (frame.badgeAlpha > 0.02) {
      const pillText = `${palette.label} · ${formatPriceFn(entry.price)}`;
      ctx.save();
      ctx.font = '700 9.5px "JetBrains Mono", ui-monospace, monospace';
      const textW = ctx.measureText(pillText).width;
      const pillW = textW + 14;
      const pillH = 18;
      const clampedX = Math.max(
        pillW * 0.5 + 8,
        Math.min(mapper.width - pillW * 0.5 - 8, anchorX)
      );
      const baseY = Math.max(16, Math.min(mapper.height - 16, y - 15));

      ctx.globalAlpha = frame.badgeAlpha;
      ctx.translate(clampedX, baseY + frame.badgeOffsetY);
      ctx.scale(frame.badgeScale, frame.badgeScale);

      ctx.fillStyle = 'rgba(7, 11, 20, 0.9)';
      ctx.strokeStyle = `rgba(${palette.rgb}, 0.72)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(-pillW * 0.5, -pillH * 0.5, pillW, pillH, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = palette.hex;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pillText, 0, 0.5);
      ctx.restore();
    }
  }
  ctx.restore();
}
