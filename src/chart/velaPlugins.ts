import {
  registerNativeIndicator,
  registerRendererLayer,
  stableSeriesId,
  type InputValue,
  type LineLikeSeries,
  type LineStyle,
  type NativeIndicator,
  type NativeIndicatorContext,
  type NativeIndicatorOutput,
  type OHLCV,
  type PriceLine,
  type RendererLayerArgs,
  type RendererLayerInstance,
  type SeriesPoint,
  type SeriesSpec,
  type VisibleRange,
} from '@luxalgo/vela';
import {
  DEFAULT_INDICATOR_STYLES,
  evaluateTrendlinePriceAt,
  hexToRgba,
  isTrendlineAlertCondition,
  type BybitKline,
  type TrendlineAlertGeometry,
} from '../../shared/types';

export type VelaCoords = RendererLayerArgs['coords'];
export type VelaPriceScale = RendererLayerArgs['scale'];
export type VelaPaneBounds = RendererLayerArgs['bounds'];

export interface VelaViewportSnapshot {
  coords: VelaCoords;
  scale: VelaPriceScale;
  bounds: VelaPaneBounds;
  /** Data area CSS width (excluding right price axis). */
  width: number;
  /** Price pane CSS height. */
  height: number;
  /** Computed right price-axis CSS width. */
  rightScaleWidth: number;
  /** Full plot CSS width (including right price axis). */
  plotWidth: number;
  /** Full plot CSS height (all panes + time axis). */
  plotHeight: number;
  barCount: number;
}

export interface VelaGuideLine {
  id?: string;
  price: number;
  color: string;
  width: number;
  lineStyle: LineStyle;
  /** Optional inline label rendered on left or right edge of plot. Omit for clean lines (e.g., Price Alerts). */
  label?: string;
  /** Horizontal alignment for inline label ('left' | 'right'). Defaults to 'right'. */
  align?: 'left' | 'right';
  /** When false, suppresses the full-width horizontal line across the chart canvas. Defaults to true. */
  extendLine?: boolean;
  axisLabelBg?: string;
  axisLabelColor?: string;
  /** Render a canvas pin icon badge + dashed horizontal line for active Price Alerts. */
  pin?: boolean;
  pinDirection?: 'up' | 'down';
  pinText?: string;
  /** Optional upper price bound for zone/rectangle alert shaded band. */
  bandUpperPrice?: number;
  bandFillColor?: string;
  /** Optional diagonal trendline alert geometry rendered in data space. */
  trendline?: TrendlineAlertGeometry;
}

const PRICE_ALERT_CONDITION_SET = new Set([
  'price_above',
  'price_below',
  'rect_enter',
  'rect_exit',
  'rect_inside',
  'rect_outside',
  'trendline_cross',
  'trendline_cross_up',
  'trendline_cross_down',
  'trendline_above',
  'trendline_below',
  'candle_close_above',
  'candle_close_below',
]);

export function buildPriceAlertGuideLines(
  alerts: ReadonlyArray<{
    id: string;
    symbol: string;
    active: boolean;
    conditionType: string;
    thresholdValue: number;
    thresholdUpper?: number | null;
    trendline?: TrendlineAlertGeometry | null;
  }>,
  symbol: string,
  showAlertLines: boolean,
  formatAlertPrice: (price: number) => string
): VelaGuideLine[] {
  if (!showAlertLines) return [];
  const nextLines: VelaGuideLine[] = [];
  const nowMs = Date.now();
  for (const rule of alerts) {
    if (
      rule.symbol !== symbol ||
      !rule.active ||
      !PRICE_ALERT_CONDITION_SET.has(rule.conditionType) ||
      !Number.isFinite(rule.thresholdValue) ||
      rule.thresholdValue <= 0
    ) {
      continue;
    }
    if (isTrendlineAlertCondition(rule.conditionType) && rule.trendline) {
      const nowLevel = evaluateTrendlinePriceAt(rule.trendline, nowMs) ?? rule.thresholdValue;
      if (!Number.isFinite(nowLevel) || nowLevel <= 0) continue;
      const pinDirection: 'up' | 'down' | undefined =
        rule.conditionType === 'trendline_cross_up' || rule.conditionType === 'trendline_above'
          ? 'up'
          : rule.conditionType === 'trendline_cross_down' || rule.conditionType === 'trendline_below'
            ? 'down'
            : undefined;
      nextLines.push({
        id: rule.id,
        price: nowLevel,
        color: '#00e0ff',
        width: 1.5,
        lineStyle: 'dashed',
        extendLine: false,
        trendline: rule.trendline,
        pin: true,
        pinDirection,
        pinText: formatAlertPrice(nowLevel),
      });
      continue;
    }
    const isRect =
      rule.conditionType === 'rect_enter' ||
      rule.conditionType === 'rect_exit' ||
      rule.conditionType === 'rect_inside' ||
      rule.conditionType === 'rect_outside';
    if (isRect) {
      const upperVal =
        typeof rule.thresholdUpper === 'number' &&
        Number.isFinite(rule.thresholdUpper) &&
        rule.thresholdUpper > 0
          ? rule.thresholdUpper
          : rule.thresholdValue;
      const low = Math.min(rule.thresholdValue, upperVal);
      const high = Math.max(rule.thresholdValue, upperVal);
      nextLines.push({
        id: `${rule.id}:low`,
        price: low,
        color: '#00e0ff',
        width: 1.25,
        lineStyle: 'dashed',
        bandUpperPrice: high,
        bandFillColor: 'rgba(0, 224, 255, 0.08)',
      });
      nextLines.push({
        id: `${rule.id}:high`,
        price: high,
        color: '#00e0ff',
        width: 1.25,
        lineStyle: 'dashed',
        pin: true,
        pinDirection:
          rule.conditionType === 'rect_enter' || rule.conditionType === 'rect_inside'
            ? 'up'
            : 'down',
        pinText: `${formatAlertPrice(low)}–${formatAlertPrice(high)}`,
      });
      continue;
    }
    const isUp =
      rule.conditionType === 'price_above' || rule.conditionType === 'candle_close_above';
    nextLines.push({
      id: rule.id,
      price: rule.thresholdValue,
      color: '#00e0ff',
      width: 1.5,
      lineStyle: 'dashed',
      pin: true,
      pinDirection: isUp ? 'up' : 'down',
      pinText: formatAlertPrice(rule.thresholdValue),
    });
  }
  return nextLines;
}

export interface VelaRsiOverlayState {
  topPx: number;
  heightPx: number;
  rightScaleWidth: number;
  rsi1Val: number | null;
  rsi1Y: number | null;
  rsi2Val: number | null;
  rsi2Y: number | null;
  rsi2Color: string;
}

export interface VelaRsiBridgeData {
  rsi1: ReadonlyArray<{ time: number; value: number }>;
  rsi2: ReadonlyArray<{ time: number; value: number }>;
  rsi1CrossSignals: ReadonlyArray<{
    time: number;
    direction: 'up' | 'down';
    level?: number;
  }>;
  divergences: ReadonlyArray<{
    startTime: number;
    endTime: number;
    startRsi: number;
    endRsi: number;
    kind: 'bullish' | 'bearish';
  }>;
  cfg: {
    upperLevel: number;
    lowerLevel: number;
    showLevelLines: boolean;
    crossLevel: number;
    showCrossLevel: boolean;
    rsi1Color: string;
    rsi2AboveColor: string;
    rsi2BelowColor: string;
    lineWidth?: number;
    rsi1LineWidth?: number;
    rsi2LineWidth?: number;
  };
}

export interface VelaIndicatorBridgeData {
  ema20: ReadonlyArray<{ time: number; value: number }>;
  ema50: ReadonlyArray<{ time: number; value: number }>;
  ema200: ReadonlyArray<{ time: number; value: number }>;
  sma50: ReadonlyArray<{ time: number; value: number }>;
  vwap: ReadonlyArray<{ time: number; value: number }>;
  bb: {
    upper: ReadonlyArray<{ time: number; value: number }>;
    middle: ReadonlyArray<{ time: number; value: number }>;
    lower: ReadonlyArray<{ time: number; value: number }>;
  };
  macd: {
    macd: ReadonlyArray<{ time: number; value: number }>;
    signal: ReadonlyArray<{ time: number; value: number }>;
    histogram: ReadonlyArray<{ time: number; value: number; color?: string }>;
  };
  atr: ReadonlyArray<{ time: number; value: number }>;
  customScripts: ReadonlyArray<{
    id: string;
    title: string;
    color: string;
    lineWidth: number;
    points: ReadonlyArray<{ time: number; value: number }>;
  }>;
}

export interface VelaOverlayBridge {
  viewport: VelaViewportSnapshot | null;
  rsiPaneTopPx: number | null;
  showVolume: () => boolean;
  getVolumeColors: () => { up: string; down: string };
  renderOverlay: (ctx: CanvasRenderingContext2D, vp: VelaViewportSnapshot) => void;
  getGuideLines: () => readonly VelaGuideLine[];
  onAfterOverlayRender: (vp: VelaViewportSnapshot) => void;
  getIndicatorData: () => VelaIndicatorBridgeData;
  getRsiData: () => VelaRsiBridgeData | null;
  onRsiRender: (state: VelaRsiOverlayState) => void;
}

const bridges = new Map<string, VelaOverlayBridge>();

export function registerVelaBridge(id: string, bridge: VelaOverlayBridge): void {
  bridges.set(id, bridge);
}

export function unregisterVelaBridge(id: string): void {
  bridges.delete(id);
}

export function getVelaBridge(id: string): VelaOverlayBridge | undefined {
  return bridges.get(id);
}

const NO_AXIS_DISPLAY = {
  pane: true,
  priceScale: false,
  legend: false,
  dataWindow: false,
} as const;

/**
 * Align an array of Sentinel epoch-second indicator points 1:1 with Vela's bars array.
 * Warmup or missing bars emit `{ time: bar.time, value: null }` so Vela draws exact bar indices.
 */
export function toAlignedSeriesPoints(
  bars: readonly OHLCV[],
  points: ReadonlyArray<{ time: number; value: number; color?: string }>
): SeriesPoint[] {
  const n = bars.length;
  if (n === 0) return [];
  const lookup = new Map<number, { value: number; color?: string }>();
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (Number.isFinite(p.value)) {
      lookup.set(Math.round(p.time), { value: p.value, color: p.color });
    }
  }
  const out = new Array<SeriesPoint>(n);
  for (let i = 0; i < n; i++) {
    const bar = bars[i];
    const sec = Math.round(bar.time / 1000);
    const hit = lookup.get(sec);
    if (hit !== undefined) {
      out[i] =
        hit.color !== undefined
          ? { time: bar.time, value: hit.value, color: hit.color }
          : { time: bar.time, value: hit.value };
    } else {
      out[i] = { time: bar.time, value: null };
    }
  }
  return out;
}

/**
 * Map a Sentinel epoch-second timestamp to CSS X coordinate via Vela's CoordinateSystem,
 * supporting future/past whitespace timestamps via linear bar-step extrapolation.
 */
export function mapEpochSecToX(
  coords: VelaCoords,
  sec: number,
  klines: readonly BybitKline[]
): number | null {
  if (!Number.isFinite(sec) || klines.length < 2 || coords.barCount < 2) return null;
  const ms = sec * 1000;
  const firstSec = klines[0].time;
  const lastSec = klines[klines.length - 1].time;
  if (sec > lastSec || sec < firstSec) {
    const barSec = Math.max(
      1,
      Math.round(
        (klines[klines.length - 1].time - klines[klines.length - 2].time) ||
          coords.barInterval / 1000 ||
          60
      )
    );
    if (sec > lastSec) {
      const logical = klines.length - 1 + (sec - lastSec) / barSec;
      const x = coords.logicalToX(logical);
      return Number.isFinite(x) ? x : null;
    } else {
      const logical = (sec - firstSec) / barSec;
      const x = coords.logicalToX(logical);
      return Number.isFinite(x) ? x : null;
    }
  }
  const x = coords.timeToX(ms);
  return Number.isFinite(x) ? x : null;
}

function drawVolumeHistogramOnCanvas(
  ctx: CanvasRenderingContext2D,
  vp: VelaViewportSnapshot,
  bars: readonly OHLCV[],
  upColor: string,
  downColor: string
): void {
  if (bars.length === 0 || vp.width <= 0 || vp.height <= 0) return;
  const vis = vp.coords.visibleLogicalRange();
  const fromIdx = Math.max(0, Math.floor(vis.from) - 1);
  const toIdx = Math.min(bars.length - 1, Math.ceil(vis.to) + 1);
  if (fromIdx > toIdx) return;

  let maxVol = 0;
  for (let i = fromIdx; i <= toIdx; i++) {
    const v = bars[i].volume ?? 0;
    if (v > maxVol) maxVol = v;
  }
  if (maxVol <= 0) return;

  const maxBarHeight = Math.max(8, vp.height * 0.16);
  const pitch = vp.coords.bodySpacing();
  const barW = Math.max(1, Math.min(28, pitch * 0.72));

  ctx.save();
  for (let i = fromIdx; i <= toIdx; i++) {
    const b = bars[i];
    const v = b.volume ?? 0;
    if (v <= 0) continue;
    const x = vp.coords.logicalToX(i);
    if (!Number.isFinite(x) || x + barW < 0 || x - barW > vp.width) continue;
    const h = Math.max(1, (v / maxVol) * maxBarHeight);
    ctx.fillStyle = b.close >= b.open ? upColor : downColor;
    ctx.fillRect(x - barW / 2, vp.height - h, barW, h);
  }
  ctx.restore();
}

function drawAlertPinBadge(
  ctx: CanvasRenderingContext2D,
  vp: VelaViewportSnapshot,
  crispY: number,
  color: string,
  direction?: 'up' | 'down',
  pinText?: string
): void {
  const dirGlyph = direction === 'up' ? '▲' : direction === 'down' ? '▼' : '';
  const textLabel = pinText ? `${dirGlyph ? `${dirGlyph} ` : ''}${pinText}` : dirGlyph;
  ctx.font = '600 10px "JetBrains Mono", "Inter", monospace';
  const textW = textLabel ? ctx.measureText(textLabel).width : 0;
  const pinIconW = 12;
  const gap = textLabel ? 4 : 0;
  const padX = 6;
  const pillW = Math.ceil(padX * 2 + pinIconW + gap + textW);
  const pillH = 18;
  // Sit cleanly just left of the interactive `>` alert trigger button at vp.width - 24
  const px = Math.max(4, Math.min(vp.width - pillW - 4, vp.width - pillW - 28));
  const py = Math.max(2, Math.min(vp.height - pillH - 2, Math.round(crispY - pillH / 2)));

  ctx.save();
  ctx.setLineDash([]);
  // Rounded dark pill background with amber accent border
  ctx.beginPath();
  ctx.roundRect(px, py, pillW, pillH, 4);
  ctx.fillStyle = 'rgba(11, 14, 20, 0.94)';
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();

  // Crisp vector map-pin icon inside the pill
  const pinCx = px + padX + 5;
  const pinCy = py + pillH / 2 - 1.5;
  ctx.beginPath();
  ctx.arc(pinCx, pinCy, 3.6, Math.PI * 0.85, Math.PI * 2.15);
  ctx.lineTo(pinCx, py + pillH / 2 + 5.2);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(pinCx, pinCy, 1.35, 0, Math.PI * 2);
  ctx.fillStyle = '#07090e';
  ctx.fill();

  if (textLabel) {
    ctx.fillStyle = '#cffafe';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(textLabel, px + padX + pinIconW + gap, py + pillH / 2 + 0.5);
  }
  ctx.restore();
}

function mapEpochMsToCanvasX(
  coords: VelaCoords,
  ms: number,
  bars: readonly OHLCV[]
): number | null {
  if (!Number.isFinite(ms) || bars.length < 2 || coords.barCount < 2) return null;
  const firstMs = bars[0].time;
  const lastMs = bars[bars.length - 1].time;
  const barMs = Math.max(
    1000,
    Math.round(bars[bars.length - 1].time - bars[bars.length - 2].time) ||
      coords.barInterval ||
      60_000
  );
  if (ms > lastMs) {
    const logical = bars.length - 1 + (ms - lastMs) / barMs;
    const x = coords.logicalToX(logical);
    return Number.isFinite(x) ? x : null;
  }
  if (ms < firstMs) {
    const logical = (ms - firstMs) / barMs;
    const x = coords.logicalToX(logical);
    return Number.isFinite(x) ? x : null;
  }
  const x = coords.timeToX(ms);
  return Number.isFinite(x) ? x : null;
}

function drawGuideLinesOnCanvas(
  ctx: CanvasRenderingContext2D,
  vp: VelaViewportSnapshot,
  lines: readonly VelaGuideLine[],
  bars: readonly OHLCV[]
): void {
  if (lines.length === 0) return;
  ctx.save();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!Number.isFinite(line.price)) continue;
    const rawY = vp.coords.priceToY(line.price, vp.scale, vp.bounds);
    if (!Number.isFinite(rawY)) continue;
    const y = rawY - vp.bounds.top;

    if (line.trendline) {
      const x1 = mapEpochMsToCanvasX(vp.coords, line.trendline.t1Ms, bars);
      const x2 = mapEpochMsToCanvasX(vp.coords, line.trendline.t2Ms, bars);
      const ry1 = vp.coords.priceToY(line.trendline.p1, vp.scale, vp.bounds);
      const ry2 = vp.coords.priceToY(line.trendline.p2, vp.scale, vp.bounds);
      if (
        x1 !== null &&
        x2 !== null &&
        Number.isFinite(ry1) &&
        Number.isFinite(ry2)
      ) {
        const y1 = ry1 - vp.bounds.top;
        const y2 = ry2 - vp.bounds.top;
        const dx = x2 - x1;
        const dy = y2 - y1;
        let drawX1 = x1;
        let drawY1 = y1;
        let drawX2 = x2;
        let drawY2 = y2;
        if (Math.abs(dx) > 1e-4) {
          const slope = dy / dx;
          if (line.trendline.extendLeft) {
            drawX1 = 0;
            drawY1 = y1 + slope * (0 - x1);
          }
          if (line.trendline.extendRight !== false) {
            drawX2 = vp.width;
            drawY2 = y1 + slope * (vp.width - x1);
          }
        }
        ctx.save();
        ctx.strokeStyle = line.color;
        ctx.lineWidth = Math.max(1, line.width);
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(drawX1, drawY1);
        ctx.lineTo(drawX2, drawY2);
        ctx.stroke();

        // Subtle anchor point markers along the trendline
        ctx.setLineDash([]);
        ctx.fillStyle = line.color;
        for (const [ax, ay] of [
          [x1, y1],
          [x2, y2],
        ]) {
          if (ax >= -6 && ax <= vp.width + 6 && ay >= -6 && ay <= vp.height + 6) {
            ctx.beginPath();
            ctx.arc(ax, ay, 2.75, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }
      if (line.pin && y >= -2 && y <= vp.height + 2) {
        drawAlertPinBadge(
          ctx,
          vp,
          Math.round(y) + 0.5,
          line.color,
          line.pinDirection,
          line.pinText
        );
      }
      continue;
    }

    if (
      typeof line.bandUpperPrice === 'number' &&
      Number.isFinite(line.bandUpperPrice) &&
      line.bandFillColor
    ) {
      const rawUpperY = vp.coords.priceToY(line.bandUpperPrice, vp.scale, vp.bounds);
      if (Number.isFinite(rawUpperY)) {
        const upperY = rawUpperY - vp.bounds.top;
        const bandTop = Math.max(0, Math.min(y, upperY));
        const bandBot = Math.min(vp.height, Math.max(y, upperY));
        if (bandBot > bandTop) {
          ctx.save();
          ctx.fillStyle = line.bandFillColor;
          ctx.fillRect(0, bandTop, vp.width, bandBot - bandTop);
          ctx.restore();
        }
      }
    }

    if (y < -2 || y > vp.height + 2) continue;

    const crispY = Math.round(y) + 0.5;
    ctx.save();
    ctx.strokeStyle = line.color;
    ctx.lineWidth = Math.max(1, line.width);
    if (line.lineStyle === 'dashed') {
      ctx.setLineDash([6, 4]);
    } else if (line.lineStyle === 'dotted') {
      ctx.setLineDash([2, 3]);
    } else {
      ctx.setLineDash([]);
    }
    if (line.extendLine !== false) {
      ctx.beginPath();
      ctx.moveTo(0, crispY);
      ctx.lineTo(vp.width, crispY);
      ctx.stroke();
    }

    if (line.pin) {
      drawAlertPinBadge(ctx, vp, crispY, line.color, line.pinDirection, line.pinText);
    }

    if (line.label) {
      ctx.setLineDash([]);
      ctx.font = '600 9px "JetBrains Mono", "Inter", monospace';
      const padX = 5;
      const textW = ctx.measureText(line.label).width;
      const pillW = textW + padX * 2;
      const pillH = 15;
      const px =
        line.align === 'left'
          ? 8
          : Math.max(4, vp.width - pillW - 4);
      const py = Math.max(2, Math.min(vp.height - pillH - 2, crispY - pillH / 2));
      ctx.fillStyle = line.axisLabelBg ?? line.color;
      ctx.fillRect(px, py, pillW, pillH);
      ctx.fillStyle = line.axisLabelColor ?? '#ffffff';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillText(line.label, px + pillW / 2, py + pillH / 2 + 0.5);
    }
    ctx.restore();
  }
  ctx.restore();
}

function createOverlayLayerInstance(): RendererLayerInstance {
  let canvas: HTMLCanvasElement | null = null;
  return {
    mount(c: HTMLCanvasElement) {
      canvas = c;
    },
    render(args: RendererLayerArgs) {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = args.coords.dpr || window.devicePixelRatio || 1;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const payload = args.data as { bridgeId?: string } | undefined;
      if (!payload?.bridgeId) return;
      const bridge = bridges.get(payload.bridgeId);
      if (!bridge) return;

      const plotWidth = canvas.width / dpr;
      const plotHeight = canvas.height / dpr;
      const width = Math.max(1, Math.floor(args.coords.width));
      const height = Math.max(1, Math.floor(args.bounds.height));
      const rightScaleWidth = Math.max(38, Math.round(plotWidth - width));

      const vp: VelaViewportSnapshot = {
        coords: args.coords,
        scale: args.scale,
        bounds: args.bounds,
        width,
        height,
        rightScaleWidth,
        plotWidth,
        plotHeight,
        barCount: args.bars.length,
      };
      bridge.viewport = vp;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.beginPath();
      ctx.rect(0, args.bounds.top, width, height);
      ctx.clip();
      ctx.translate(0, args.bounds.top);

      const hasBars = args.bars.length >= 2 && args.coords.barCount >= 2;

      if (hasBars && bridge.showVolume()) {
        const volColors = bridge.getVolumeColors();
        drawVolumeHistogramOnCanvas(ctx, vp, args.bars, volColors.up, volColors.down);
      }

      bridge.renderOverlay(ctx, vp);

      const guideLines = hasBars ? bridge.getGuideLines() : [];
      if (guideLines.length > 0) {
        drawGuideLinesOnCanvas(ctx, vp, guideLines, args.bars);
      }

      ctx.restore();

      bridge.onAfterOverlayRender(vp);
    },
    destroy() {
      canvas = null;
    },
  };
}

export function computeRsiCrossMarkerY(
  rawY: number,
  boundsTop: number,
  height: number,
  halfH = 5.2,
  edgePad = 7
): number | null {
  if (
    !Number.isFinite(rawY) ||
    !Number.isFinite(boundsTop) ||
    !Number.isFinite(height) ||
    height < 16
  ) {
    return null;
  }
  const bottom = boundsTop + height;
  // Skip markers outside visible pane bounds instead of clamping them onto the top/bottom edge
  if (rawY < boundsTop - halfH || rawY > bottom + halfH) {
    return null;
  }
  const minY = boundsTop + edgePad;
  const maxY = bottom - edgePad;
  return maxY < minY ? (boundsTop + bottom) / 2 : Math.max(minY, Math.min(maxY, rawY));
}

function createDualRsiLayerInstance(): RendererLayerInstance {
  let canvas: HTMLCanvasElement | null = null;
  return {
    mount(c: HTMLCanvasElement) {
      canvas = c;
    },
    render(args: RendererLayerArgs) {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = args.coords.dpr || window.devicePixelRatio || 1;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const payload = args.data as { bridgeId?: string } | undefined;
      if (!payload?.bridgeId) return;
      const bridge = bridges.get(payload.bridgeId);
      if (!bridge) return;

      const plotWidth = canvas.width / dpr;
      const width = Math.max(1, Math.floor(args.coords.width));
      const height = Math.max(0, Math.floor(args.bounds.height));
      const rightScaleWidth = Math.max(38, Math.round(plotWidth - width));

      const rsiData = bridge.getRsiData();
      if (!rsiData || args.bars.length < 2 || args.coords.barCount < 2 || height < 16) {
        bridge.rsiPaneTopPx = null;
        bridge.onRsiRender({
          topPx: args.bounds.top,
          heightPx: 0,
          rightScaleWidth,
          rsi1Val: null,
          rsi1Y: null,
          rsi2Val: null,
          rsi2Y: null,
          rsi2Color: '#10b981',
        });
        return;
      }

      bridge.rsiPaneTopPx = args.bounds.top;

      // Paint Regular-only divergence trend segments & 60/40 cross triangles directly inside RSI study pane
      if (
        (rsiData.divergences.length > 0 || rsiData.rsi1CrossSignals.length > 0) &&
        width > 0 &&
        height > 0
      ) {
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.beginPath();
        ctx.rect(0, args.bounds.top, width, height);
        ctx.clip();

        // 1. Regular-only RSI divergence lines (matches TradingView official RSI divergence style)
        ctx.lineCap = 'round';
        for (let i = 0; i < rsiData.divergences.length; i++) {
          const d = rsiData.divergences[i];
          const x1 = args.coords.timeToX(d.startTime * 1000);
          const x2 = args.coords.timeToX(d.endTime * 1000);
          const y1 = args.coords.priceToY(d.startRsi, args.scale, args.bounds);
          const y2 = args.coords.priceToY(d.endRsi, args.scale, args.bounds);
          if (
            !Number.isFinite(x1) ||
            !Number.isFinite(x2) ||
            !Number.isFinite(y1) ||
            !Number.isFinite(y2)
          ) {
            continue;
          }
          ctx.strokeStyle = d.kind === 'bullish' ? '#22c55e' : '#ef4444';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }

        // 2. RSI 1 60/40 1st-Cross Triangle Arrows (TradingView solid blue ▲ at 60 & red ▼ at 40)
        const halfW = 6;
        const halfH = 5.2;
        for (let i = 0; i < rsiData.rsi1CrossSignals.length; i++) {
          const sig = rsiData.rsi1CrossSignals[i];
          const x = args.coords.timeToX(sig.time * 1000);
          const levelValue =
            typeof sig.level === 'number' && Number.isFinite(sig.level)
              ? sig.level
              : sig.direction === 'up'
                ? rsiData.cfg.upperLevel
                : rsiData.cfg.lowerLevel;
          const rawY = args.coords.priceToY(levelValue, args.scale, args.bounds);
          if (!Number.isFinite(x)) continue;
          if (x < -halfW || x > width + halfW) continue;

          const cy = computeRsiCrossMarkerY(rawY, args.bounds.top, height, halfH, 7);
          if (cy === null) continue;
          ctx.beginPath();
          if (sig.direction === 'up') {
            ctx.moveTo(x, cy - halfH);
            ctx.lineTo(x + halfW, cy + halfH);
            ctx.lineTo(x - halfW, cy + halfH);
          } else {
            ctx.moveTo(x, cy + halfH);
            ctx.lineTo(x + halfW, cy - halfH);
            ctx.lineTo(x - halfW, cy - halfH);
          }
          ctx.closePath();
          ctx.fillStyle = sig.direction === 'up' ? '#2962ff' : '#f23645';
          ctx.fill();
        }
        ctx.restore();
      }

      const lastRsi1 =
        rsiData.rsi1.length > 0 ? rsiData.rsi1[rsiData.rsi1.length - 1].value : null;
      const lastRsi2 =
        rsiData.rsi2.length > 0 ? rsiData.rsi2[rsiData.rsi2.length - 1].value : null;

      const rsi1Y =
        lastRsi1 !== null && Number.isFinite(lastRsi1)
          ? args.coords.priceToY(lastRsi1, args.scale, args.bounds)
          : null;
      const rsi2Y =
        lastRsi2 !== null && Number.isFinite(lastRsi2)
          ? args.coords.priceToY(lastRsi2, args.scale, args.bounds)
          : null;

      const rsi2Color =
        lastRsi2 !== null && lastRsi2 >= rsiData.cfg.crossLevel
          ? rsiData.cfg.rsi2AboveColor
          : rsiData.cfg.rsi2BelowColor;

      bridge.onRsiRender({
        topPx: args.bounds.top,
        heightPx: height,
        rightScaleWidth,
        rsi1Val: lastRsi1,
        rsi1Y: rsi1Y !== null && Number.isFinite(rsi1Y) ? rsi1Y : null,
        rsi2Val: lastRsi2,
        rsi2Y: rsi2Y !== null && Number.isFinite(rsi2Y) ? rsi2Y : null,
        rsi2Color,
      });
    },
    destroy() {
      canvas = null;
    },
  };
}

function makeBridgeNativeIndicator(
  compute: (
    ctx: NativeIndicatorContext,
    inputs: Record<string, InputValue>,
    bridge: VelaOverlayBridge
  ) => { output?: NativeIndicatorOutput; pushData?: unknown }
): NativeIndicator {
  let ctxRef: NativeIndicatorContext | null = null;
  let currentInputs: Record<string, InputValue> = {};
  let suspended = false;

  const run = () => {
    if (!ctxRef || suspended) return;
    const bridgeId = String(currentInputs.bridgeId ?? '');
    if (!bridgeId) return;
    const bridge = bridges.get(bridgeId);
    if (!bridge) return;
    const res = compute(ctxRef, currentInputs, bridge);
    if (res.output) {
      ctxRef.emit(res.output);
    }
    if (res.pushData !== undefined) {
      ctxRef.pushData(res.pushData);
    }
  };

  return {
    start(ctx, inputs) {
      ctxRef = ctx;
      currentInputs = { ...inputs };
      suspended = false;
      run();
    },
    onBars() {
      run();
    },
    onViewport(_range: VisibleRange) {
      // Viewport repaints happen natively inside RendererLayerInstance.render()
    },
    setInputs(inputs) {
      currentInputs = { ...inputs };
      run();
    },
    suspend() {
      suspended = true;
    },
    resume() {
      suspended = false;
      run();
    },
    stop() {
      if (ctxRef) {
        ctxRef.pushData(undefined);
      }
      ctxRef = null;
    },
  };
}

export function buildDualRsiPriceLines(
  instanceId: string,
  cfg: Pick<
    VelaRsiBridgeData['cfg'],
    'upperLevel' | 'lowerLevel' | 'showLevelLines' | 'crossLevel' | 'showCrossLevel'
  >
): PriceLine[] {
  const priceLines: PriceLine[] = [];
  if (cfg.showLevelLines !== false) {
    priceLines.push(
      {
        id: `${instanceId}-upper`,
        paneId: '',
        price: cfg.upperLevel,
        color: '#10b981',
        lineStyle: 'solid',
        width: 1,
      },
      {
        id: `${instanceId}-lower`,
        paneId: '',
        price: cfg.lowerLevel,
        color: '#f43f5e',
        lineStyle: 'solid',
        width: 1,
      }
    );
  }
  if (cfg.showCrossLevel) {
    priceLines.push({
      id: `${instanceId}-cross`,
      paneId: '',
      price: cfg.crossLevel,
      color: 'rgba(148, 163, 184, 0.35)',
      lineStyle: 'dotted',
      width: 1,
    });
  }
  return priceLines;
}

export function buildDualRsiLineWidths(
  cfg: Pick<VelaRsiBridgeData['cfg'], 'lineWidth' | 'rsi1LineWidth' | 'rsi2LineWidth'>
): { rsi1Width: number; rsi2Width: number } {
  const base =
    typeof cfg.lineWidth === 'number' && Number.isFinite(cfg.lineWidth)
      ? Math.max(1, Math.min(8, cfg.lineWidth))
      : 2;
  const rsi1Width =
    typeof cfg.rsi1LineWidth === 'number' && Number.isFinite(cfg.rsi1LineWidth)
      ? Math.max(1, Math.min(8, cfg.rsi1LineWidth))
      : base;
  const rsi2Width =
    typeof cfg.rsi2LineWidth === 'number' && Number.isFinite(cfg.rsi2LineWidth)
      ? Math.max(1, Math.min(8, cfg.rsi2LineWidth))
      : base;
  return { rsi1Width, rsi2Width };
}

let registered = false;

/**
 * Idempotently register all Sentinel Vela renderer layers and native indicator types.
 * Safe to call multiple times (e.g., HMR / tests / multiple panes).
 */
export function registerSentinelVelaPlugins(): void {
  if (registered) return;
  registered = true;

  // 1. Primary Sentinel Overlay Layer + Native Indicator (SMC, Drawings, Volume Profile, Heatmap, Sessions, Volume, Guide Lines)
  registerRendererLayer({
    id: 'sentinel.overlay',
    placement: 'above-data',
    repaintOnCursor: true,
    create: createOverlayLayerInstance,
  });

  registerNativeIndicator({
    type: 'sentinel.overlay',
    title: 'Sentinel Overlay',
    paneHint: 'price',
    overlay: true,
    legend: false,
    multiInstance: true,
    catalog: false,
    inputsSchema: () => [],
    defaultInputs: () => ({ bridgeId: '', version: 0 }),
    create: () =>
      makeBridgeNativeIndicator((_ctx, inputs) => ({
        output: { series: [] },
        pushData: {
          bridgeId: String(inputs.bridgeId ?? ''),
          version: Number(inputs.version ?? 0),
        },
      })),
  });

  // 2. Dual RSI Study Pane Layer + Native Indicator (RSI1 14, per-point colored RSI2 88, 1st-cross markers, Regular-only divergences, no 60/40 or rsi1/rsi2 labels)
  registerRendererLayer({
    id: 'sentinel.dual-rsi',
    placement: 'above-data',
    repaintOnCursor: false,
    create: createDualRsiLayerInstance,
  });

  registerNativeIndicator({
    type: 'sentinel.dual-rsi',
    title: 'RSI',
    shortTitle: 'RSI',
    paneHint: 'new',
    overlay: false,
    legend: true,
    multiInstance: true,
    catalog: false,
    inputsSchema: () => [],
    defaultInputs: () => ({ bridgeId: '', version: 0 }),
    create: () =>
      makeBridgeNativeIndicator((ctx, inputs, bridge) => {
        const bars = ctx.bars();
        const rsi = bridge.getRsiData();
        if (!rsi || bars.length === 0) {
          return {
            output: { series: [], priceLines: [] },
            pushData: {
              bridgeId: String(inputs.bridgeId ?? ''),
              version: Number(inputs.version ?? 0),
            },
          };
        }

        const rsi1Points = toAlignedSeriesPoints(bars, rsi.rsi1);
        const rsi2Colored = rsi.rsi2.map((p) => ({
          time: p.time,
          value: p.value,
          color:
            p.value >= rsi.cfg.crossLevel
              ? rsi.cfg.rsi2AboveColor
              : rsi.cfg.rsi2BelowColor,
        }));
        const rsi2Points = toAlignedSeriesPoints(bars, rsi2Colored);

        const { rsi1Width, rsi2Width } = buildDualRsiLineWidths(rsi.cfg);

        const rsi1Series: LineLikeSeries = {
          id: stableSeriesId({
            instanceId: ctx.id,
            kind: 'line',
            title: 'rsi1',
            ordinal: 0,
          }),
          title: 'rsi1',
          paneId: '',
          kind: 'line',
          points: rsi1Points,
          style: {
            color: rsi.cfg.rsi1Color,
            width: rsi1Width,
            lineStyle: 'solid',
          },
          display: NO_AXIS_DISPLAY,
        };

        const rsi2Series: LineLikeSeries = {
          id: stableSeriesId({
            instanceId: ctx.id,
            kind: 'line',
            title: 'rsi2',
            ordinal: 1,
          }),
          title: 'rsi2',
          paneId: '',
          kind: 'line',
          points: rsi2Points,
          style: {
            color: rsi.cfg.rsi2AboveColor,
            width: rsi2Width,
            lineStyle: 'solid',
          },
          display: NO_AXIS_DISPLAY,
        };

        const series: SeriesSpec[] = [rsi1Series, rsi2Series];

        const priceLines = buildDualRsiPriceLines(ctx.id, rsi.cfg);

        return {
          output: {
            series,
            priceLines,
            priceAxisLabel: false,
          },
          pushData: {
            bridgeId: String(inputs.bridgeId ?? ''),
            version: Number(inputs.version ?? 0),
          },
        };
      }),
  });

  // 3. Price-Pane Overlay Indicators: EMA (20/50/200), SMA (50), VWAP, Bollinger Bands, Custom Scripts
  registerNativeIndicator({
    type: 'sentinel.ema',
    title: 'EMA',
    paneHint: 'price',
    overlay: true,
    legend: false,
    multiInstance: true,
    catalog: false,
    inputsSchema: () => [],
    defaultInputs: () => ({
      bridgeId: '',
      key: 'ema20',
      color: '#38bdf8',
      width: 1.5,
      version: 0,
    }),
    create: () =>
      makeBridgeNativeIndicator((ctx, inputs, bridge) => {
        const bars = ctx.bars();
        const data = bridge.getIndicatorData();
        const key = String(inputs.key ?? 'ema20') as 'ema20' | 'ema50' | 'ema200';
        const pts = data[key] ?? [];
        const line: LineLikeSeries = {
          id: stableSeriesId({
            instanceId: ctx.id,
            kind: 'line',
            title: key,
            ordinal: 0,
          }),
          title: key,
          paneId: '',
          kind: 'line',
          points: toAlignedSeriesPoints(bars, pts),
          style: {
            color: String(inputs.color ?? '#38bdf8'),
            width: Number(inputs.width ?? 1.5),
            lineStyle: 'solid',
          },
          display: NO_AXIS_DISPLAY,
        };
        return { output: { series: [line], priceAxisLabel: false } };
      }),
  });

  registerNativeIndicator({
    type: 'sentinel.sma',
    title: 'SMA',
    paneHint: 'price',
    overlay: true,
    legend: false,
    multiInstance: true,
    catalog: false,
    inputsSchema: () => [],
    defaultInputs: () => ({
      bridgeId: '',
      color: '#a78bfa',
      width: 1.5,
      version: 0,
    }),
    create: () =>
      makeBridgeNativeIndicator((ctx, inputs, bridge) => {
        const bars = ctx.bars();
        const pts = bridge.getIndicatorData().sma50;
        const line: LineLikeSeries = {
          id: stableSeriesId({
            instanceId: ctx.id,
            kind: 'line',
            title: 'sma50',
            ordinal: 0,
          }),
          title: 'sma50',
          paneId: '',
          kind: 'line',
          points: toAlignedSeriesPoints(bars, pts),
          style: {
            color: String(inputs.color ?? '#a78bfa'),
            width: Number(inputs.width ?? 1.5),
            lineStyle: 'solid',
          },
          display: NO_AXIS_DISPLAY,
        };
        return { output: { series: [line], priceAxisLabel: false } };
      }),
  });

  registerNativeIndicator({
    type: 'sentinel.vwap',
    title: 'VWAP',
    paneHint: 'price',
    overlay: true,
    legend: false,
    multiInstance: true,
    catalog: false,
    inputsSchema: () => [],
    defaultInputs: () => ({
      bridgeId: '',
      color: '#f472b6',
      width: 1.5,
      version: 0,
    }),
    create: () =>
      makeBridgeNativeIndicator((ctx, inputs, bridge) => {
        const bars = ctx.bars();
        const pts = bridge.getIndicatorData().vwap;
        const line: LineLikeSeries = {
          id: stableSeriesId({
            instanceId: ctx.id,
            kind: 'line',
            title: 'vwap',
            ordinal: 0,
          }),
          title: 'vwap',
          paneId: '',
          kind: 'line',
          points: toAlignedSeriesPoints(bars, pts),
          style: {
            color: String(inputs.color ?? '#f472b6'),
            width: Number(inputs.width ?? 1.5),
            lineStyle: 'solid',
          },
          display: NO_AXIS_DISPLAY,
        };
        return { output: { series: [line], priceAxisLabel: false } };
      }),
  });

  registerNativeIndicator({
    type: 'sentinel.bb',
    title: 'BB',
    shortTitle: 'BB',
    paneHint: 'price',
    overlay: true,
    legend: false,
    multiInstance: true,
    catalog: false,
    inputsSchema: () => [],
    defaultInputs: () => ({
      bridgeId: '',
      upperColor: DEFAULT_INDICATOR_STYLES.bb.upperColor,
      middleColor: DEFAULT_INDICATOR_STYLES.bb.middleColor,
      lowerColor: DEFAULT_INDICATOR_STYLES.bb.lowerColor,
      width: DEFAULT_INDICATOR_STYLES.bb.lineWidth,
      version: 0,
    }),
    create: () =>
      makeBridgeNativeIndicator((ctx, inputs, bridge) => {
        const bars = ctx.bars();
        const bb = bridge.getIndicatorData().bb;
        const upperColor = String(inputs.upperColor ?? DEFAULT_INDICATOR_STYLES.bb.upperColor);
        const middleColor = String(inputs.middleColor ?? DEFAULT_INDICATOR_STYLES.bb.middleColor);
        const lowerColor = String(inputs.lowerColor ?? DEFAULT_INDICATOR_STYLES.bb.lowerColor);
        const width = Number(inputs.width ?? DEFAULT_INDICATOR_STYLES.bb.lineWidth);
        const upperId = stableSeriesId({
          instanceId: ctx.id,
          kind: 'line',
          title: 'bb-upper',
          ordinal: 0,
        });
        const midId = stableSeriesId({
          instanceId: ctx.id,
          kind: 'line',
          title: 'bb-mid',
          ordinal: 1,
        });
        const lowerId = stableSeriesId({
          instanceId: ctx.id,
          kind: 'line',
          title: 'bb-lower',
          ordinal: 2,
        });
        const series: LineLikeSeries[] = [
          {
            id: upperId,
            title: 'bb-upper',
            paneId: '',
            kind: 'line',
            points: toAlignedSeriesPoints(bars, bb.upper),
            style: { color: upperColor, width, lineStyle: 'solid' },
            display: NO_AXIS_DISPLAY,
          },
          {
            id: midId,
            title: 'bb-mid',
            paneId: '',
            kind: 'line',
            points: toAlignedSeriesPoints(bars, bb.middle),
            style: { color: middleColor, width, lineStyle: 'dashed' },
            display: NO_AXIS_DISPLAY,
          },
          {
            id: lowerId,
            title: 'bb-lower',
            paneId: '',
            kind: 'line',
            points: toAlignedSeriesPoints(bars, bb.lower),
            style: { color: lowerColor, width, lineStyle: 'solid' },
            display: NO_AXIS_DISPLAY,
          },
        ];
        return {
          output: {
            series,
            fills: [
              {
                id: `${ctx.id}-bb-fill`,
                paneId: '',
                fromSeriesId: upperId,
                toSeriesId: lowerId,
                color: hexToRgba(upperColor, 0.08),
              },
            ],
            priceAxisLabel: false,
          },
        };
      }),
  });

  registerNativeIndicator({
    type: 'sentinel.custom',
    title: 'Custom Indicators',
    paneHint: 'price',
    overlay: true,
    legend: false,
    multiInstance: true,
    catalog: false,
    inputsSchema: () => [],
    defaultInputs: () => ({ bridgeId: '', version: 0 }),
    create: () =>
      makeBridgeNativeIndicator((ctx, _inputs, bridge) => {
        const bars = ctx.bars();
        const scripts = bridge.getIndicatorData().customScripts;
        const series: LineLikeSeries[] = scripts.map((s, idx) => ({
          id: stableSeriesId({
            instanceId: ctx.id,
            kind: 'line',
            title: s.id,
            ordinal: idx,
          }),
          title: s.title,
          paneId: '',
          kind: 'line',
          points: toAlignedSeriesPoints(bars, s.points),
          style: {
            color: s.color,
            width: s.lineWidth,
            lineStyle: 'solid',
          },
          display: NO_AXIS_DISPLAY,
        }));
        return { output: { series, priceAxisLabel: false } };
      }),
  });

  // 4. Study-Pane Indicators: MACD & ATR
  registerNativeIndicator({
    type: 'sentinel.macd',
    title: 'MACD',
    shortTitle: 'MACD',
    paneHint: 'new',
    overlay: false,
    legend: true,
    multiInstance: true,
    catalog: false,
    inputsSchema: () => [],
    defaultInputs: () => ({
      bridgeId: '',
      macdColor: DEFAULT_INDICATOR_STYLES.macd.macdColor,
      signalColor: DEFAULT_INDICATOR_STYLES.macd.signalColor,
      macdWidth: DEFAULT_INDICATOR_STYLES.macd.macdLineWidth,
      signalWidth: DEFAULT_INDICATOR_STYLES.macd.signalLineWidth,
      histUpColor: DEFAULT_INDICATOR_STYLES.macd.histUpColor,
      histDownColor: DEFAULT_INDICATOR_STYLES.macd.histDownColor,
      version: 0,
    }),
    create: () =>
      makeBridgeNativeIndicator((ctx, inputs, bridge) => {
        const bars = ctx.bars();
        const macd = bridge.getIndicatorData().macd;
        const macdColor = String(inputs.macdColor ?? DEFAULT_INDICATOR_STYLES.macd.macdColor);
        const signalColor = String(inputs.signalColor ?? DEFAULT_INDICATOR_STYLES.macd.signalColor);
        const macdWidth = Number(inputs.macdWidth ?? DEFAULT_INDICATOR_STYLES.macd.macdLineWidth);
        const signalWidth = Number(
          inputs.signalWidth ?? DEFAULT_INDICATOR_STYLES.macd.signalLineWidth
        );
        const histUpColor = String(inputs.histUpColor ?? DEFAULT_INDICATOR_STYLES.macd.histUpColor);
        const series: LineLikeSeries[] = [
          {
            id: stableSeriesId({
              instanceId: ctx.id,
              kind: 'histogram',
              title: 'macd-hist',
              ordinal: 0,
            }),
            title: 'macd-hist',
            paneId: '',
            kind: 'histogram',
            points: toAlignedSeriesPoints(bars, macd.histogram),
            style: { color: histUpColor, width: 2, lineStyle: 'solid', base: 0 },
            display: NO_AXIS_DISPLAY,
          },
          {
            id: stableSeriesId({
              instanceId: ctx.id,
              kind: 'line',
              title: 'macd-line',
              ordinal: 1,
            }),
            title: 'macd-line',
            paneId: '',
            kind: 'line',
            points: toAlignedSeriesPoints(bars, macd.macd),
            style: { color: macdColor, width: macdWidth, lineStyle: 'solid' },
            display: NO_AXIS_DISPLAY,
          },
          {
            id: stableSeriesId({
              instanceId: ctx.id,
              kind: 'line',
              title: 'macd-signal',
              ordinal: 2,
            }),
            title: 'macd-signal',
            paneId: '',
            kind: 'line',
            points: toAlignedSeriesPoints(bars, macd.signal),
            style: { color: signalColor, width: signalWidth, lineStyle: 'solid' },
            display: NO_AXIS_DISPLAY,
          },
        ];
        return { output: { series, priceAxisLabel: false } };
      }),
  });

  registerNativeIndicator({
    type: 'sentinel.atr',
    title: 'ATR',
    shortTitle: 'ATR',
    paneHint: 'new',
    overlay: false,
    legend: true,
    multiInstance: true,
    catalog: false,
    inputsSchema: () => [],
    defaultInputs: () => ({
      bridgeId: '',
      color: DEFAULT_INDICATOR_STYLES.atr.color,
      width: DEFAULT_INDICATOR_STYLES.atr.lineWidth,
      version: 0,
    }),
    create: () =>
      makeBridgeNativeIndicator((ctx, inputs, bridge) => {
        const bars = ctx.bars();
        const atr = bridge.getIndicatorData().atr;
        const color = String(inputs.color ?? DEFAULT_INDICATOR_STYLES.atr.color);
        const width = Number(inputs.width ?? DEFAULT_INDICATOR_STYLES.atr.lineWidth);
        const series: LineLikeSeries[] = [
          {
            id: stableSeriesId({
              instanceId: ctx.id,
              kind: 'line',
              title: 'atr14',
              ordinal: 0,
            }),
            title: 'atr14',
            paneId: '',
            kind: 'line',
            points: toAlignedSeriesPoints(bars, atr),
            style: { color, width, lineStyle: 'solid' },
            display: NO_AXIS_DISPLAY,
          },
        ];
        return { output: { series, priceAxisLabel: false } };
      }),
  });
}
