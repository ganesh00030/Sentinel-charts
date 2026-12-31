import type {
  BybitKline,
  ChartDrawing,
  DrawingDefaultsConfig,
  DrawingLineStyle,
  DrawingPoint,
  DrawingToolType,
  SmcConfig,
  TradeChartPreview,
} from '../../shared/types';
import type { SmcAnalysisResult } from './smc';
import type { LiveHtfCandleState } from './htfCandle';
import {
  computeSmcPulseIntensity,
  type SmcStructurePulseOverlay,
} from './smcPulse';
import { computeVisibleVolumeProfile } from './indicators';
import { formatPrice } from '../lib/format';
import { computeSessionBoxes } from '../lib/sessions';
import {
  buildCandleFootprintBars,
  computeFootprintHeatmapColor,
  computeFootprintRowStep,
  computeFootprintSlot,
  computeTickLevelDeltaSeries,
  formatFootprintCompactNumber,
  sharedFootprintStore,
  type CandleFootprintBar,
  type FootprintMode,
} from './footprint';

let cachedFootprintKey = '';
let cachedFootprintBars: CandleFootprintBar[] = [];

const SENTINEL_HUD_FONT = '"Chakra Petch", "Space Grotesk", "JetBrains Mono", sans-serif';

export function clampSmcBoxOpacity(value: number | undefined, fallback = 50): number {
  const num = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.max(0, Math.min(100, num));
}

export interface ResolvedSmcBoxStyle {
  obScale: number;
  fvgScale: number;
  oteScale: number;
  fvgFillColor: string;
  fvgBullOutlineColor: string;
  fvgBearOutlineColor: string;
}

export function resolveSmcBoxStyle(smcConfig: SmcConfig): ResolvedSmcBoxStyle {
  return {
    obScale: clampSmcBoxOpacity(smcConfig.obBoxOpacity, 50) / 100,
    fvgScale: clampSmcBoxOpacity(smcConfig.fvgBoxOpacity, 50) / 100,
    oteScale: clampSmcBoxOpacity(smcConfig.oteBoxOpacity, 50) / 100,
    fvgFillColor: smcConfig.fvgFillColor || '#2962ff',
    fvgBullOutlineColor: smcConfig.fvgBullOutlineColor || '#10b981',
    fvgBearOutlineColor: smcConfig.fvgBearOutlineColor || '#f43f5e',
  };
}

export interface CoordMapper {
  timeToX: (time: number) => number | null;
  priceToY: (price: number) => number | null;
  width: number;
  height: number;
  priceScale: number;
  tickSize?: number;
  livePrice?: number | null;
}

export interface ActiveDraft {
  tool: Exclude<DrawingToolType, 'cursor' | 'price_alert'>;
  points: DrawingPoint[];
  previewPoint: DrawingPoint | null;
}

export interface SnapIndicator {
  x: number;
  y: number;
  tag: 'O' | 'H' | 'L' | 'C' | 'SH' | 'SL';
  label?: string;
  isLocalPivot?: boolean;
  price: number;
}

export interface VolumeProfileOptions {
  enabled: boolean;
  klines: BybitKline[];
  visibleRange: { fromTime: number; toTime: number } | null;
}

export interface SessionBoxesOptions {
  enabled: boolean;
  klines: BybitKline[];
}

export interface SessionBreaksOptions {
  enabled: boolean;
  color: string;
  klines: BybitKline[];
}

export interface VolumeCandlesOptions {
  enabled: boolean;
  klines: BybitKline[];
  showBody: boolean;
  bodyUpColor: string;
  bodyDownColor: string;
  showBorders: boolean;
  borderUpColor: string;
  borderDownColor: string;
  showWick: boolean;
  wickUpColor: string;
  wickDownColor: string;
  colorBarsOnPrevClose: boolean;
}

export interface FootprintCandlesOptions {
  enabled: boolean;
  symbol: string;
  intervalSec: number;
  klines: BybitKline[];
  mode: FootprintMode;
  showValueArea?: boolean;
  bodyUpColor: string;
  bodyDownColor: string;
}

export interface TickLevelDeltaOptions {
  enabled: boolean;
  symbol: string;
  intervalSec: number;
  klines: BybitKline[];
  hoveredTimeSec?: number | null;
}

export interface MobileCrosshairOverlay {
  x: number;
  y: number;
  color: string;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(59, 130, 246, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function drawZoneMidLine(
  ctx: CanvasRenderingContext2D,
  left: number,
  right: number,
  boxTop: number,
  boxHeight: number,
  midPrice: number,
  priceToY: CoordMapper['priceToY'],
  alpha = 0.42
): void {
  if (right - left < 6 || boxHeight < 5) return;
  const rawMidY = priceToY(midPrice);
  const rawY = rawMidY !== null ? rawMidY : boxTop + boxHeight / 2;
  const midY = Math.round(rawY) + 0.5;
  if (midY <= boxTop + 1 || midY >= boxTop + boxHeight - 1) return;

  ctx.save();
  ctx.strokeStyle = `rgba(226, 232, 240, ${alpha})`;
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 3]);
  ctx.beginPath();
  ctx.moveTo(left + 1, midY);
  ctx.lineTo(right - 1, midY);
  ctx.stroke();
  ctx.restore();
}

function renderVolumeProfile(
  ctx: CanvasRenderingContext2D,
  mapper: CoordMapper,
  opts: VolumeProfileOptions
): void {
  const profile = computeVisibleVolumeProfile(opts.klines, opts.visibleRange, 42, 0.7);
  if (!profile) return;

  const { width, height, priceScale, priceToY } = mapper;
  const maxBarW = Math.min(132, Math.max(52, width * 0.2));

  ctx.save();

  for (const bin of profile.bins) {
    if (bin.totalVolume <= 0) continue;
    const yTop = priceToY(bin.priceHigh);
    const yBot = priceToY(bin.priceLow);
    if (yTop === null || yBot === null) continue;
    if (yBot < 0 || yTop > height) continue;

    const bandTop = Math.min(yTop, yBot);
    const bandH = Math.max(1.5, Math.abs(yBot - yTop));
    const totalW = Math.max(2, bin.intensity * maxBarW);
    const buyShare = bin.totalVolume > 0 ? bin.buyVolume / bin.totalVolume : 0.5;
    const buyW = totalW * buyShare;
    const sellW = totalW - buyW;
    const barLeft = width - totalW;
    const barY = bandTop + 0.5;
    const barH = Math.max(1, bandH - 1);

    // Split Buy (lighter silver-grey) & Sell (deeper charcoal-grey) histogram in multiple shades of grey
    const buyAlpha = bin.isPoc ? 0.9 : bin.isHvn ? 0.72 : bin.inValueArea ? 0.48 : 0.24;
    const sellAlpha = bin.isPoc ? 0.88 : bin.isHvn ? 0.68 : bin.inValueArea ? 0.44 : 0.22;

    if (buyW > 0.3) {
      ctx.fillStyle = bin.isPoc
        ? `rgba(229, 231, 235, ${buyAlpha})`
        : bin.inValueArea
          ? `rgba(192, 198, 208, ${buyAlpha})`
          : `rgba(128, 136, 148, ${buyAlpha})`;
      ctx.fillRect(barLeft, barY, buyW, barH);
    }
    if (sellW > 0.3) {
      ctx.fillStyle = bin.isPoc
        ? `rgba(166, 173, 184, ${sellAlpha})`
        : bin.inValueArea
          ? `rgba(132, 140, 152, ${sellAlpha})`
          : `rgba(82, 89, 100, ${sellAlpha})`;
      ctx.fillRect(barLeft + buyW, barY, sellW, barH);
    }

    // Crisp silver-grey rim on High-Volume Nodes (HVN) so high-volume clusters stand out cleanly
    if (bin.isHvn) {
      ctx.fillStyle = bin.isPoc ? '#f3f4f6' : '#c4cad4';
      ctx.fillRect(barLeft, barY, 2, barH);
    }
  }

  // Value Area High (VAH) & Value Area Low (VAL) subtle dotted grey guides extending from right edge
  const vahY = priceToY(profile.vah);
  const valY = priceToY(profile.val);
  ctx.font = `600 8.5px ${SENTINEL_HUD_FONT}`;
  for (const va of [
    { y: vahY, label: 'VAH' },
    { y: valY, label: 'VAL' },
  ]) {
    if (va.y === null || va.y < 10 || va.y > height - 10) continue;
    const lineY = Math.round(va.y) + 0.5;
    ctx.strokeStyle = 'rgba(156, 163, 175, 0.44)';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(Math.max(0, width - maxBarW - 18), lineY);
    ctx.lineTo(width, lineY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(209, 213, 219, 0.82)';
    ctx.fillText(va.label, Math.max(4, width - maxBarW - 24), va.y - 2);
  }

  // Highlight Point of Control (POC — Peak High-Volume Node) in bright silver-grey
  const pocY = priceToY(profile.pocPrice);
  if (pocY !== null && pocY >= 10 && pocY <= height - 10) {
    const yLine = Math.round(pocY) + 0.5;
    ctx.strokeStyle = 'rgba(229, 231, 235, 0.8)';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(0, yLine);
    ctx.lineTo(width, yLine);
    ctx.stroke();
    ctx.setLineDash([]);

    const label = `POC ${formatPrice(profile.pocPrice, priceScale)}`;
    const tw = ctx.measureText(label).width;
    const bx = width - tw - 12;
    const by = pocY - 13;
    ctx.fillStyle = 'rgba(209, 213, 219, 0.94)';
    ctx.fillRect(bx, by, tw + 8, 12);
    ctx.fillStyle = '#0b0e14';
    ctx.fillText(label, bx + 4, pocY - 3.5);
  }

  // Mark secondary High-Volume Nodes (HVN) peaks on right edge in medium grey without colliding with POC
  const placedYs: number[] = pocY !== null ? [pocY] : [];
  const secondaryHvns = profile.bins
    .filter((b) => b.isHvn && !b.isPoc)
    .sort((a, b) => b.totalVolume - a.totalVolume)
    .slice(0, 4);

  for (const hvn of secondaryHvns) {
    const hy = priceToY(hvn.midPrice);
    if (hy === null || hy < 12 || hy > height - 12) continue;
    if (placedYs.some((py) => Math.abs(py - hy) < 15)) continue;
    placedYs.push(hy);

    const hvnLineY = Math.round(hy) + 0.5;
    ctx.strokeStyle = 'rgba(156, 163, 175, 0.36)';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(Math.max(0, width - maxBarW - 26), hvnLineY);
    ctx.lineTo(width, hvnLineY);
    ctx.stroke();
    ctx.setLineDash([]);

    const tag = 'HVN';
    const tw = ctx.measureText(tag).width;
    const tx = width - tw - 8;
    ctx.fillStyle = 'rgba(17, 20, 26, 0.88)';
    ctx.strokeStyle = 'rgba(156, 163, 175, 0.55)';
    ctx.lineWidth = 1;
    ctx.fillRect(tx - 3, hy - 11, tw + 6, 10.5);
    ctx.strokeRect(tx - 2.5, hy - 10.5, tw + 5, 9.5);
    ctx.fillStyle = '#d1d5db';
    ctx.fillText(tag, tx, hy - 3);
  }

  ctx.restore();
}

function renderSessionBoxes(
  ctx: CanvasRenderingContext2D,
  mapper: CoordMapper,
  klines: BybitKline[]
): void {
  const boxes = computeSessionBoxes(klines);
  if (boxes.length === 0) return;

  const { width, height, priceScale, timeToX, priceToY } = mapper;
  ctx.save();

  // Track used right-edge Y positions so right-extending session H/L tags never collide
  const usedLabelYs: number[] = [];
  const canPlaceLabelAt = (y: number) => {
    if (y < 12 || y > height - 10) return false;
    for (const prevY of usedLabelYs) {
      if (Math.abs(prevY - y) < 13) return false;
    }
    usedLabelYs.push(y);
    return true;
  };

  for (const box of boxes) {
    const x1 = timeToX(box.firstCandleTime);
    const x2 = timeToX(box.endTime) ?? timeToX(box.lastCandleTime);
    const yHigh = priceToY(box.high);
    const yLow = priceToY(box.low);
    if (x1 === null || x2 === null || yHigh === null || yLow === null) continue;

    if (Math.max(x1, x2) < -4 || Math.min(x1, x2) > width + 4) continue;

    const rawLeft = Math.min(x1, x2);
    const rawRight = Math.max(x1, x2);
    const left = Math.max(0, rawLeft);
    const right = Math.min(width, rawRight);
    const boxW = Math.max(2, right - left);

    const top = Math.min(yHigh, yLow);
    const bottom = Math.max(yHigh, yLow);
    const boxH = Math.max(2, bottom - top);
    if (bottom < 0 || top > height) continue;

    // Translucent fill bounded strictly to session High–Low range
    ctx.fillStyle = box.fillRgba;
    ctx.fillRect(left, top, boxW, boxH);

    // Crisp 1px session outline
    ctx.strokeStyle = box.borderRgba;
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.strokeRect(
      Math.round(left) + 0.5,
      Math.round(top) + 0.5,
      Math.max(1, Math.round(boxW) - 1),
      Math.max(1, Math.round(boxH) - 1)
    );

    // Header label directly above top-left corner: e.g. "ASIA 2.13%", "LONDON 3.85%", "NEW YORK 5.63%"
    if (boxW >= 26 && top > 11 && top < height) {
      ctx.font = `700 10px ${SENTINEL_HUD_FONT}`;
      ctx.fillStyle = box.color;
      ctx.fillText(`${box.chartLabel} ${box.rangePct.toFixed(2)}%`, left + 2, top - 4);
    }

    // Dotted right-extending High / Low price reference lines for the most recent box of each session
    if (box.isLatestForSession && rawRight < width - 8) {
      const startX = Math.max(0, rawRight);
      const levels: Array<{ y: number; tag: string }> = [
        { y: top, tag: `${box.shortName} H ${formatPrice(box.high, priceScale)}` },
        { y: bottom, tag: `${box.shortName} L ${formatPrice(box.low, priceScale)}` },
      ];

      ctx.font = `600 9.5px ${SENTINEL_HUD_FONT}`;
      for (const lvl of levels) {
        if (!canPlaceLabelAt(lvl.y)) continue;
        const tw = ctx.measureText(lvl.tag).width;
        const labelX = Math.max(startX + 4, width - tw - 6);

        ctx.strokeStyle = hexToRgba(box.color, 0.55);
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(startX, Math.round(lvl.y) + 0.5);
        ctx.lineTo(labelX - 4, Math.round(lvl.y) + 0.5);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = 'rgba(4, 6, 13, 0.78)';
        ctx.fillRect(labelX - 2, lvl.y - 7, tw + 5, 13);
        ctx.fillStyle = box.color;
        ctx.fillText(lvl.tag, labelX, lvl.y + 3);
      }
    }
  }

  ctx.restore();
}

function renderSessionBreaks(
  ctx: CanvasRenderingContext2D,
  mapper: CoordMapper,
  klines: BybitKline[],
  color: string
): void {
  if (klines.length < 2) return;

  // UTC daily session dividers only apply to intraday timeframes (< 1D / 86400s per bar)
  const sampleCount = Math.min(klines.length - 1, 10);
  let minStepSec = Infinity;
  for (let i = 1; i <= sampleCount; i += 1) {
    const dt = klines[i].time - klines[i - 1].time;
    if (dt > 0 && dt < minStepSec) minStepSec = dt;
  }
  if (!Number.isFinite(minStepSec) || minStepSec >= 86400) return;

  const { width, height, timeToX } = mapper;
  ctx.save();
  ctx.strokeStyle = hexToRgba(color || '#38bdf8', 0.35);
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 4]);

  let prevDay = Math.floor(klines[0].time / 86400);
  for (let i = 1; i < klines.length; i += 1) {
    const day = Math.floor(klines[i].time / 86400);
    if (day !== prevDay) {
      prevDay = day;
      const x = timeToX(klines[i].time);
      if (x !== null && x >= 0 && x <= width) {
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, 0);
        ctx.lineTo(Math.round(x) + 0.5, height);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

function renderTradePreviewOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CoordMapper,
  preview: TradeChartPreview
): void {
  const { width, height, priceToY } = mapper;
  const yEntry = priceToY(preview.entryPrice);
  if (yEntry === null || !Number.isFinite(yEntry)) return;

  // Draw right-aligned shaded risk/reward zones so the chart clearly connects to the Trade Panel
  const boxWidth = Math.min(260, Math.max(110, width * 0.28));
  const left = Math.max(8, width - boxWidth);

  ctx.save();
  ctx.font = '600 10px "JetBrains Mono", monospace';

  if (preview.takeProfit !== null && preview.takeProfit > 0) {
    const yTp = priceToY(preview.takeProfit);
    if (yTp !== null && Number.isFinite(yTp)) {
      const top = Math.min(yEntry, yTp);
      const h = Math.abs(yTp - yEntry);
      if (top < height && top + h > 0) {
        ctx.fillStyle = 'rgba(16, 185, 129, 0.12)';
        ctx.fillRect(left, top, boxWidth, h);
        ctx.strokeStyle = 'rgba(16, 185, 129, 0.5)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(left, Math.round(yTp) + 0.5);
        ctx.lineTo(width, Math.round(yTp) + 0.5);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  if (preview.stopLoss !== null && preview.stopLoss > 0) {
    const ySl = priceToY(preview.stopLoss);
    if (ySl !== null && Number.isFinite(ySl)) {
      const top = Math.min(yEntry, ySl);
      const h = Math.abs(ySl - yEntry);
      if (top < height && top + h > 0) {
        ctx.fillStyle = 'rgba(244, 63, 94, 0.12)';
        ctx.fillRect(left, top, boxWidth, h);
        ctx.strokeStyle = 'rgba(0, 224, 255, 0.55)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(left, Math.round(ySl) + 0.5);
        ctx.lineTo(width, Math.round(ySl) + 0.5);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  // Subtle R:R / Risk HUD pill pinned left of price axis at Entry level
  if (yEntry > 14 && yEntry < height - 14) {
    const rrText = preview.riskReward !== null ? ` · R:R ${preview.riskReward.toFixed(2)}` : '';
    const riskText =
      preview.riskUsd !== null && preview.riskUsd > 0 ? ` · -$${preview.riskUsd.toFixed(1)}` : '';
    const badge = `${preview.side === 'Buy' ? 'LONG' : 'SHORT'} ${preview.orderType.toUpperCase()}${rrText}${riskText}`;
    const tw = ctx.measureText(badge).width;
    const bx = Math.max(8, left + 6);
    const by = yEntry - 18;
    ctx.fillStyle = 'rgba(11, 15, 23, 0.9)';
    ctx.strokeStyle = preview.side === 'Buy' ? '#2962ff' : '#f43f5e';
    ctx.lineWidth = 1;
    ctx.fillRect(bx, by, tw + 12, 16);
    ctx.strokeRect(bx + 0.5, by + 0.5, tw + 11, 15);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(badge, bx + 6, by + 11);
  }

  ctx.restore();
}

function renderFootprintCandles(
  ctx: CanvasRenderingContext2D,
  mapper: CoordMapper,
  opts: FootprintCandlesOptions
): void {
  const { width, height, priceScale, timeToX, priceToY } = mapper;
  const klines = opts.klines;
  if (klines.length === 0) return;

  const visible: Array<{ candle: BybitKline; x: number }> = [];
  for (let i = 0; i < klines.length; i += 1) {
    const c = klines[i];
    const x = timeToX(c.time);
    if (x === null || x < -48 || x > width + 48) continue;
    visible.push({ candle: c, x });
  }
  if (visible.length === 0) return;

  let barSpacing = 12;
  if (visible.length >= 2) {
    let minDx = Infinity;
    for (let i = 1; i < visible.length; i += 1) {
      const dx = Math.abs(visible[i].x - visible[i - 1].x);
      if (dx > 0.5 && dx < minDx) minDx = dx;
    }
    if (Number.isFinite(minDx)) barSpacing = minDx;
  }

  const refPrice = visible[visible.length - 1].candle.close || mapper.livePrice || 1;
  const inferredTick =
    mapper.tickSize && mapper.tickSize > 0
      ? mapper.tickSize
      : Math.pow(10, -Math.max(0, Math.min(8, priceScale)));
  const rowStep = computeFootprintRowStep({
    baseTick: inferredTick,
    referencePrice: refPrice,
    priceToY,
    minRowPx: 14,
  });

  const firstVisibleCandle = visible[0].candle;
  const lastVisibleCandle = visible[visible.length - 1].candle;
  const fpCacheKey = `${opts.symbol}|${opts.intervalSec}|${rowStep}|${sharedFootprintStore.getVersion(opts.symbol)}|${visible.length}|${firstVisibleCandle.time}|${lastVisibleCandle.time}|${lastVisibleCandle.close}|${lastVisibleCandle.high}|${lastVisibleCandle.low}|${lastVisibleCandle.volume}`;
  let fpBars: CandleFootprintBar[];
  if (fpCacheKey === cachedFootprintKey) {
    fpBars = cachedFootprintBars;
  } else {
    fpBars = buildCandleFootprintBars({
      symbol: opts.symbol,
      klines: visible.map((v) => v.candle),
      intervalSec: opts.intervalSec,
      rowStep,
    });
    cachedFootprintKey = fpCacheKey;
    cachedFootprintBars = fpBars;
  }

  // Compute screen-wide peaks so high-volume institutional candles glow more saturated than quiet bars
  let screenMaxSide = 0;
  let screenMaxTotal = 0;
  let screenMaxDelta = 0;
  let screenMaxCumDelta = 0;
  for (let i = 0; i < fpBars.length; i += 1) {
    const b = fpBars[i];
    if (b.loudestLevel > screenMaxSide) screenMaxSide = b.loudestLevel;
    if (b.loudestTotal > screenMaxTotal) screenMaxTotal = b.loudestTotal;
    if (b.loudestDelta > screenMaxDelta) screenMaxDelta = b.loudestDelta;
    if (b.loudestCumDelta > screenMaxCumDelta) screenMaxCumDelta = b.loudestCumDelta;
  }
  const blendIntensity = (val: number, localMax: number, screenMax: number): number => {
    const localRatio = localMax > 0 ? Math.min(1, val / localMax) : 0;
    const screenRatio = screenMax > 0 ? Math.min(1, val / screenMax) : localRatio;
    return Math.max(0, Math.min(1, localRatio * 0.68 + screenRatio * 0.32));
  };

  const upColor = opts.bodyUpColor || '#10b981';
  const downColor = opts.bodyDownColor || '#f43f5e';
  const showVa = opts.showValueArea !== false;

  ctx.save();
  ctx.font = '600 9px "JetBrains Mono", monospace';
  ctx.textBaseline = 'middle';

  for (let idx = 0; idx < fpBars.length; idx += 1) {
    const bar = fpBars[idx];
    const c = bar.candle;
    const xCenter = visible[idx].x;
    const slot = computeFootprintSlot(xCenter, barSpacing);

    const yOpen = priceToY(c.open);
    const yClose = priceToY(c.close);
    const yHigh = priceToY(c.high);
    const yLow = priceToY(c.low);
    if (yOpen === null || yClose === null || yHigh === null || yLow === null) continue;
    if (Math.max(yLow, yHigh) < -20 || Math.min(yLow, yHigh) > height + 20) continue;

    const isBull = c.close >= c.open;
    const candleTone = isBull ? upColor : downColor;

    // 1. Slim Tradoor-style OHLC candle on left of slot (or crisp full candle when zoomed out)
    if (slot.candleWidth > 0) {
      const wickX = Math.round(slot.candleLeft + slot.candleWidth / 2) + 0.5;
      ctx.strokeStyle = candleTone;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(wickX, yHigh);
      ctx.lineTo(wickX, yLow);
      ctx.stroke();

      const bodyTop = Math.min(yOpen, yClose);
      const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
      ctx.fillStyle = hexToRgba(candleTone, 0.88);
      ctx.fillRect(slot.candleLeft, bodyTop, slot.candleWidth, bodyH);
    } else {
      // Zoomed out fallback: heat-map saturated candlestick scaled by visible volume
      const cw = Math.max(2, Math.min(14, slot.slotWidth));
      const wickX = Math.round(xCenter) + 0.5;
      ctx.strokeStyle = candleTone;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(wickX, yHigh);
      ctx.lineTo(wickX, yLow);
      ctx.stroke();

      const bodyTop = Math.min(yOpen, yClose);
      const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
      const barIntensity =
        screenMaxTotal > 0 ? Math.min(1, bar.loudestTotal / screenMaxTotal) : 0.5;
      const heat = computeFootprintHeatmapColor({
        intensity: barIntensity,
        side: bar.delta >= 0 ? 'buy' : 'sell',
      });
      ctx.fillStyle = heat.fill;
      ctx.fillRect(xCenter - cw / 2, bodyTop, cw, bodyH);
      continue;
    }

    // 2. Value Area (70%) subtle bracket behind footprint cells
    if (showVa && bar.vahPrice !== null && bar.valPrice !== null) {
      const yVaTop = priceToY(bar.vahPrice + rowStep);
      const yVaBot = priceToY(bar.valPrice);
      if (yVaTop !== null && yVaBot !== null) {
        const vaTop = Math.min(yVaTop, yVaBot);
        const vaH = Math.max(2, Math.abs(yVaBot - yVaTop));
        ctx.fillStyle = 'rgba(148, 163, 184, 0.05)';
        ctx.fillRect(slot.cellsLeft, vaTop, slot.cellsWidth, vaH);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
        ctx.fillRect(slot.cellsLeft - 1, vaTop, 1.5, vaH);
      }
    }

    // 3. Footprint Price Rows with Heat-Map Gradient Volume Saturation
    const isSplit = opts.mode === 'split';
    const halfGap = 1;
    const halfW = Math.max(4, Math.floor((slot.cellsWidth - halfGap) / 2));
    const singleW = slot.cellsWidth;

    for (let rIdx = 0; rIdx < bar.rows.length; rIdx += 1) {
      const row = bar.rows[rIdx];
      const yRowTop = priceToY(row.price + rowStep);
      const yRowBot = priceToY(row.price);
      if (yRowTop === null || yRowBot === null) continue;
      const top = Math.min(yRowTop, yRowBot);
      const rawH = Math.abs(yRowBot - yRowTop);
      if (top + rawH < 0 || top > height) continue;
      const cellH = Math.max(1.5, rawH - 1);
      const showLabel = cellH >= 10.5 && (isSplit ? halfW >= 22 : singleW >= 26);

      if (isSplit) {
        const sellIntensity = blendIntensity(row.sell, bar.loudestLevel, screenMaxSide);
        const buyIntensity = blendIntensity(row.buy, bar.loudestLevel, screenMaxSide);
        const sellHeat = computeFootprintHeatmapColor({
          intensity: sellIntensity,
          side: 'sell',
          isImbalance: row.sellImbalance,
        });
        const buyHeat = computeFootprintHeatmapColor({
          intensity: buyIntensity,
          side: 'buy',
          isImbalance: row.buyImbalance,
        });

        const leftX = slot.cellsLeft;
        const rightX = slot.cellsLeft + halfW + halfGap;

        if (row.sell > 0) {
          ctx.fillStyle = sellHeat.fill;
          ctx.fillRect(leftX, top, halfW, cellH);
        }
        if (row.buy > 0) {
          ctx.fillStyle = buyHeat.fill;
          ctx.fillRect(rightX, top, halfW, cellH);
        }

        // Stacked Imbalance Rails (3+ consecutive diagonal 2.5x imbalances)
        if (row.stackedSell) {
          ctx.fillStyle = '#fb7185';
          ctx.fillRect(leftX, top, 2, cellH);
        }
        if (row.stackedBuy) {
          ctx.fillStyle = '#34d399';
          ctx.fillRect(rightX + halfW - 2, top, 2, cellH);
        }

        if (showLabel) {
          if (row.sell > 0) {
            ctx.fillStyle = sellHeat.textColor;
            ctx.textAlign = 'right';
            ctx.fillText(formatFootprintCompactNumber(row.sell), leftX + halfW - 2, top + cellH / 2);
          }
          if (row.buy > 0) {
            ctx.fillStyle = buyHeat.textColor;
            ctx.textAlign = 'left';
            ctx.fillText(formatFootprintCompactNumber(row.buy), rightX + 2, top + cellH / 2);
          }
        }
      } else if (opts.mode === 'delta' || opts.mode === 'ladder') {
        const val = opts.mode === 'ladder' ? row.cumDelta : row.delta;
        const localMax = opts.mode === 'ladder' ? bar.loudestCumDelta : bar.loudestDelta;
        const screenMax = opts.mode === 'ladder' ? screenMaxCumDelta : screenMaxDelta;
        const intensity = blendIntensity(Math.abs(val), localMax, screenMax);
        const heat = computeFootprintHeatmapColor({
          intensity,
          side: val >= 0 ? 'buy' : 'sell',
        });
        ctx.fillStyle = heat.fill;
        ctx.fillRect(slot.cellsLeft, top, singleW, cellH);

        if (showLabel) {
          ctx.fillStyle = heat.textColor;
          ctx.textAlign = 'center';
          ctx.fillText(
            `${val > 0 ? '+' : ''}${formatFootprintCompactNumber(val)}`,
            slot.cellsLeft + singleW / 2,
            top + cellH / 2
          );
        }
      } else if (opts.mode === 'cluster') {
        const localRatio = bar.loudestTotal > 0 ? Math.min(1, row.total / bar.loudestTotal) : 0;
        const intensity = blendIntensity(row.total, bar.loudestTotal, screenMaxTotal);
        const barW = Math.max(2, singleW * localRatio);
        const dominantBull = row.buy >= row.sell;
        const heat = computeFootprintHeatmapColor({
          intensity,
          side: dominantBull ? 'buy' : 'sell',
        });
        ctx.fillStyle = heat.trackFill;
        ctx.fillRect(slot.cellsLeft, top, singleW, cellH);
        ctx.fillStyle = heat.fill;
        ctx.fillRect(slot.cellsLeft, top, barW, cellH);

        if (showLabel) {
          ctx.fillStyle = localRatio >= 0.55 ? heat.textColor : '#f8fafc';
          ctx.textAlign = 'center';
          ctx.fillText(
            formatFootprintCompactNumber(row.total),
            slot.cellsLeft + singleW / 2,
            top + cellH / 2
          );
        }
      } else {
        // 'total' — thermal heat-map gradient (slate-indigo -> cyan -> amber -> molten orange)
        const intensity = blendIntensity(row.total, bar.loudestTotal, screenMaxTotal);
        const heat = computeFootprintHeatmapColor({
          intensity,
          side: 'total',
        });
        ctx.fillStyle = heat.fill;
        ctx.fillRect(slot.cellsLeft, top, singleW, cellH);

        if (showLabel) {
          ctx.fillStyle = heat.textColor;
          ctx.textAlign = 'center';
          ctx.fillText(
            formatFootprintCompactNumber(row.total),
            slot.cellsLeft + singleW / 2,
            top + cellH / 2
          );
        }
      }

      // Cyan POC outline on highest-volume level inside candle
      if (row.isPoc) {
        ctx.strokeStyle = '#00e0ff';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(
          slot.cellsLeft + 0.5,
          top + 0.5,
          Math.max(2, slot.cellsWidth - 1),
          Math.max(1.5, cellH - 1)
        );
      }
    }

    // 4. Per-candle Delta Footer badge directly below bar low
    if (slot.cellsWidth >= 26 && yLow + 14 < height - 10) {
      const deltaStr = `${bar.delta >= 0 ? '+' : ''}${formatFootprintCompactNumber(bar.delta)}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = bar.delta >= 0 ? '#34d399' : '#fb7185';
      ctx.fillText(deltaStr, slot.cellsLeft + slot.cellsWidth / 2, yLow + 9);
      if (bar.isTickExact) {
        ctx.fillStyle = '#00e0ff';
        ctx.beginPath();
        ctx.arc(slot.candleLeft + slot.candleWidth / 2, yLow + 9, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  ctx.restore();
}

function renderTickLevelDeltaSubgraph(
  ctx: CanvasRenderingContext2D,
  mapper: CoordMapper,
  opts: TickLevelDeltaOptions
): void {
  const { width, height, timeToX } = mapper;
  const klines = opts.klines;
  if (klines.length === 0 || height < 150) return;

  const bandH = Math.min(96, Math.max(68, Math.round(height * 0.22)));
  const bandTop = height - bandH;
  const plotTop = bandTop + 18;
  const plotBot = height - 8;
  const plotH = Math.max(24, plotBot - plotTop);
  const zeroY = Math.round(plotTop + plotH / 2) + 0.5;
  const halfH = Math.max(10, plotH / 2 - 2);

  const series = computeTickLevelDeltaSeries({
    symbol: opts.symbol,
    klines,
    intervalSec: opts.intervalSec,
  });

  const visible: Array<{ x: number; pt: (typeof series)[number] }> = [];
  let maxAbsDelta = 0;
  let maxBuySellSide = 0;
  let minCvd = Infinity;
  let maxCvd = -Infinity;

  for (let i = 0; i < series.length; i += 1) {
    const pt = series[i];
    const x = timeToX(pt.time);
    if (x === null || x < -32 || x > width + 32) continue;
    visible.push({ x, pt });
    const peakExcursion = Math.max(Math.abs(pt.delta), Math.abs(pt.maxDelta), Math.abs(pt.minDelta));
    if (peakExcursion > maxAbsDelta) maxAbsDelta = peakExcursion;
    if (pt.buyVolume > maxBuySellSide) maxBuySellSide = pt.buyVolume;
    if (pt.sellVolume > maxBuySellSide) maxBuySellSide = pt.sellVolume;
    if (pt.cumDelta < minCvd) minCvd = pt.cumDelta;
    if (pt.cumDelta > maxCvd) maxCvd = pt.cumDelta;
  }
  if (visible.length === 0) return;

  let barSpacing = 10;
  if (visible.length >= 2) {
    let minDx = Infinity;
    for (let i = 1; i < visible.length; i += 1) {
      const dx = Math.abs(visible[i].x - visible[i - 1].x);
      if (dx > 0.5 && dx < minDx) minDx = dx;
    }
    if (Number.isFinite(minDx)) barSpacing = minDx;
  }
  const colW = Math.max(2, Math.min(28, barSpacing * 0.68));
  const scaleDenom = Math.max(1e-9, maxAbsDelta, maxBuySellSide * 0.45);

  ctx.save();
  // Translucent backdrop directly below candles cleanly separating Tick-Level sub-graph
  ctx.fillStyle = 'rgba(7, 9, 14, 0.80)';
  ctx.fillRect(0, bandTop, width, bandH);
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.65)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, Math.round(bandTop) + 0.5);
  ctx.lineTo(width, Math.round(bandTop) + 0.5);
  ctx.stroke();

  // Zero-delta horizontal axis
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.35)';
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(0, zeroY);
  ctx.lineTo(width, zeroY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Render Buy/Sell background capsules, Net Delta bars & intrabar MaxΔ/MinΔ footprint wicks
  const showBarText = colW >= 24;
  ctx.font = '600 8.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';

  for (let i = 0; i < visible.length; i += 1) {
    const { x, pt } = visible[i];
    const left = x - colW / 2;

    // 1) Faint footprint capsule: Aggressive Buy above zero, Aggressive Sell below zero
    if (maxBuySellSide > 0) {
      const buyH = Math.min(halfH, (pt.buyVolume / maxBuySellSide) * halfH * 0.92);
      const sellH = Math.min(halfH, (pt.sellVolume / maxBuySellSide) * halfH * 0.92);
      if (buyH > 0.5) {
        ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
        ctx.fillRect(left, zeroY - buyH, colW, buyH);
      }
      if (sellH > 0.5) {
        ctx.fillStyle = 'rgba(244, 63, 94, 0.16)';
        ctx.fillRect(left, zeroY, colW, sellH);
      }
    }

    // 2) Intrabar MaxΔ / MinΔ footprint excursion wick
    const yMax = zeroY - Math.min(halfH, (Math.max(0, pt.maxDelta) / scaleDenom) * halfH);
    const yMin = zeroY + Math.min(halfH, (Math.max(0, -pt.minDelta) / scaleDenom) * halfH);
    const xCenter = Math.round(x) + 0.5;
    if (yMin - yMax > 1.5) {
      ctx.strokeStyle = pt.delta >= 0 ? 'rgba(52, 211, 153, 0.55)' : 'rgba(251, 113, 133, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(xCenter, yMax);
      ctx.lineTo(xCenter, yMin);
      ctx.stroke();
    }

    // 3) Solid Net Delta column aligned directly under candle center
    const deltaMag = Math.min(halfH, (Math.abs(pt.delta) / scaleDenom) * halfH);
    const innerW = Math.max(1.5, colW * 0.64);
    const innerLeft = x - innerW / 2;
    if (pt.delta >= 0) {
      ctx.fillStyle = pt.isTickExact ? 'rgba(16, 185, 129, 0.95)' : 'rgba(16, 185, 129, 0.72)';
      ctx.fillRect(innerLeft, zeroY - Math.max(1, deltaMag), innerW, Math.max(1, deltaMag));
    } else {
      ctx.fillStyle = pt.isTickExact ? 'rgba(244, 63, 94, 0.95)' : 'rgba(244, 63, 94, 0.72)';
      ctx.fillRect(innerLeft, zeroY, innerW, Math.max(1, deltaMag));
    }

    if (pt.isTickExact && colW >= 4) {
      ctx.fillStyle = '#00e0ff';
      ctx.fillRect(x - 1, bandTop + 14, 2, 2);
    }

    if (showBarText) {
      ctx.fillStyle = pt.delta >= 0 ? '#6ee7b7' : '#fda4af';
      const label = `${pt.delta >= 0 ? '+' : ''}${formatFootprintCompactNumber(pt.delta)}`;
      ctx.textBaseline = pt.delta >= 0 ? 'bottom' : 'top';
      const labelY =
        pt.delta >= 0
          ? Math.max(plotTop + 7, zeroY - deltaMag - 1)
          : Math.min(plotBot - 7, zeroY + deltaMag + 1);
      ctx.fillText(label, x, labelY);
    }
  }

  // 4) Smooth CVD (Cumulative Delta) Line across visible columns
  const cvdSpan = maxCvd - minCvd;
  if (visible.length >= 2 && Number.isFinite(cvdSpan) && cvdSpan > 1e-9) {
    ctx.strokeStyle = 'rgba(0, 224, 255, 0.85)';
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    for (let i = 0; i < visible.length; i += 1) {
      const { x, pt } = visible[i];
      const norm = (pt.cumDelta - minCvd) / cvdSpan;
      const y = plotBot - norm * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // 5) Crisp Header Readout inside Sub-Graph (active hovered candle or latest bar)
  const focusItem =
    opts.hoveredTimeSec !== null && opts.hoveredTimeSec !== undefined
      ? visible.find((v) => v.pt.time === opts.hoveredTimeSec)?.pt ??
        visible[visible.length - 1].pt
      : visible[visible.length - 1].pt;

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const hdrY = bandTop + 9;
  const tagText = 'TICK-LEVEL Δ';
  ctx.font = `700 9.5px ${SENTINEL_HUD_FONT}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(tagText, 10, hdrY);
  let cursorX = 10 + ctx.measureText(tagText).width + 8;

  ctx.font = '600 9.5px "JetBrains Mono", monospace';
  const buyTxt = `B:${formatFootprintCompactNumber(focusItem.buyVolume)}`;
  const sellTxt = `S:${formatFootprintCompactNumber(focusItem.sellVolume)}`;
  const netTxt = `Δ:${focusItem.delta >= 0 ? '+' : ''}${formatFootprintCompactNumber(focusItem.delta)}`;
  const cvdTxt = `CVD:${focusItem.cumDelta >= 0 ? '+' : ''}${formatFootprintCompactNumber(focusItem.cumDelta)}`;

  ctx.fillStyle = '#10b981';
  ctx.fillText(buyTxt, cursorX, hdrY);
  cursorX += ctx.measureText(buyTxt).width + 7;

  ctx.fillStyle = '#f43f5e';
  ctx.fillText(sellTxt, cursorX, hdrY);
  cursorX += ctx.measureText(sellTxt).width + 7;

  ctx.fillStyle = focusItem.delta >= 0 ? '#34d399' : '#fb7185';
  ctx.fillText(netTxt, cursorX, hdrY);
  cursorX += ctx.measureText(netTxt).width + 7;

  ctx.fillStyle = '#00e0ff';
  ctx.fillText(cvdTxt, cursorX, hdrY);
  cursorX += ctx.measureText(cvdTxt).width + 8;

  const srcBadge = focusItem.isTickExact ? 'LIVE TICK' : 'OHLC EST';
  ctx.font = `700 8.5px ${SENTINEL_HUD_FONT}`;
  ctx.fillStyle = focusItem.isTickExact ? '#00e0ff' : '#64748b';
  if (cursorX + 44 < width - 8) {
    ctx.fillText(srcBadge, cursorX, hdrY);
  }

  ctx.restore();
}

function renderVolumeCandles(
  ctx: CanvasRenderingContext2D,
  mapper: CoordMapper,
  opts: VolumeCandlesOptions
): void {
  const { width, height, timeToX, priceToY } = mapper;
  const klines = opts.klines;
  if (klines.length === 0) return;

  // Collect visible candles and measure bar spacing & max visible volume
  const visible: Array<{ candle: BybitKline; x: number; prevClose: number | null }> = [];
  let maxVol = 0;
  for (let i = 0; i < klines.length; i += 1) {
    const c = klines[i];
    const x = timeToX(c.time);
    if (x === null || x < -30 || x > width + 30) continue;
    if (c.volume > maxVol) maxVol = c.volume;
    visible.push({
      candle: c,
      x,
      prevClose: i > 0 ? klines[i - 1].close : null,
    });
  }
  if (visible.length === 0) return;

  let barSpacing = 10;
  if (visible.length >= 2) {
    let minDx = Infinity;
    for (let i = 1; i < visible.length; i += 1) {
      const dx = Math.abs(visible[i].x - visible[i - 1].x);
      if (dx > 0.5 && dx < minDx) minDx = dx;
    }
    if (Number.isFinite(minDx)) barSpacing = minDx;
  }

  const maxBodyW = Math.max(2, Math.min(42, barSpacing * 0.92));
  const minBodyW = Math.max(1.5, Math.min(maxBodyW, barSpacing * 0.18));

  ctx.save();
  for (const item of visible) {
    const c = item.candle;
    const yOpen = priceToY(c.open);
    const yClose = priceToY(c.close);
    const yHigh = priceToY(c.high);
    const yLow = priceToY(c.low);
    if (yOpen === null || yClose === null || yHigh === null || yLow === null) continue;
    if (Math.max(yLow, yHigh) < 0 || Math.min(yLow, yHigh) > height) continue;

    const isUp = opts.colorBarsOnPrevClose && item.prevClose !== null
      ? c.close >= item.prevClose
      : c.close >= c.open;

    const volRatio = maxVol > 0 ? Math.max(0, Math.min(1, c.volume / maxVol)) : 0.5;
    // Sqrt normalization gives readable visual contrast between low-vol & peak-vol candles
    const bodyW = minBodyW + (maxBodyW - minBodyW) * Math.sqrt(volRatio);
    const bodyTop = Math.min(yOpen, yClose);
    const bodyH = Math.max(1.2, Math.abs(yClose - yOpen));
    const xCenter = Math.round(item.x) + 0.5;
    const xLeft = item.x - bodyW / 2;

    if (opts.showWick) {
      ctx.strokeStyle = isUp ? opts.wickUpColor : opts.wickDownColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(xCenter, yHigh);
      ctx.lineTo(xCenter, yLow);
      ctx.stroke();
    }

    if (opts.showBody) {
      ctx.fillStyle = isUp ? opts.bodyUpColor : opts.bodyDownColor;
      ctx.fillRect(xLeft, bodyTop, bodyW, bodyH);
    }

    if (opts.showBorders) {
      ctx.strokeStyle = isUp ? opts.borderUpColor : opts.borderDownColor;
      ctx.lineWidth = 1;
      ctx.strokeRect(xLeft + 0.5, bodyTop + 0.5, Math.max(1, bodyW - 1), Math.max(1, bodyH - 1));
    }
  }
  ctx.restore();
}

function renderMobileCrosshair(
  ctx: CanvasRenderingContext2D,
  mapper: CoordMapper,
  crosshair: MobileCrosshairOverlay
): void {
  const { width, height } = mapper;
  const cx = Math.max(0, Math.min(width, crosshair.x));
  const cy = Math.max(0, Math.min(height, crosshair.y));
  ctx.save();
  ctx.strokeStyle = crosshair.color || '#64748b';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(Math.round(cx) + 0.5, 0);
  ctx.lineTo(Math.round(cx) + 0.5, height);
  ctx.moveTo(0, Math.round(cy) + 0.5);
  ctx.lineTo(width, Math.round(cy) + 0.5);
  ctx.stroke();
  ctx.setLineDash([]);

  // Crisp center reticle
  ctx.fillStyle = '#10b981';
  ctx.beginPath();
  ctx.arc(cx, cy, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export interface HtfCandleOverlayOptions {
  enabled: boolean;
  state: LiveHtfCandleState | null;
  klines: readonly BybitKline[];
  offsetBars?: number;
  widthBars?: number;
}

interface LabelRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function rectsOverlap(a: LabelRect, b: LabelRect, pad = 2): boolean {
  return (
    a.x1 - pad < b.x2 &&
    a.x2 + pad > b.x1 &&
    a.y1 - pad < b.y2 &&
    a.y2 + pad > b.y1
  );
}

function hasLabelCollision(occupied: readonly LabelRect[], candidate: LabelRect, pad = 2): boolean {
  for (let i = 0; i < occupied.length; i += 1) {
    if (rectsOverlap(occupied[i], candidate, pad)) return true;
  }
  return false;
}

const DEFAULT_HTF_OFFSET_BARS = 30;
const DEFAULT_HTF_WIDTH_BARS = 6;
const HTF_PROJ_EXTEND_BARS = 2;

function renderHtfCandleWidget(
  ctx: CanvasRenderingContext2D,
  mapper: CoordMapper,
  opts: HtfCandleOverlayOptions,
  occupiedLabels: LabelRect[]
): void {
  const state = opts.state;
  if (!opts.enabled || !state) return;
  const { width, height, priceScale, timeToX, priceToY } = mapper;
  if (width < 120 || height < 80) return;

  const yOpen = priceToY(state.open);
  const yHigh = priceToY(state.high);
  const yLow = priceToY(state.low);
  const yClose = priceToY(state.close);
  if (yOpen === null || yHigh === null || yLow === null || yClose === null) return;

  const klines = opts.klines;
  if (klines.length === 0) return;
  const lastCandle = klines[klines.length - 1];
  const lastX = timeToX(lastCandle.time);
  if (lastX === null || !Number.isFinite(lastX)) return;

  // Measure exact chart bar step from recent adjacent candles (matches Pine Script bar_index spacing)
  let barStep = 0;
  let stepSamples = 0;
  const sampleStart = Math.max(1, klines.length - 10);
  for (let i = klines.length - 1; i >= sampleStart; i -= 1) {
    const xCurr = timeToX(klines[i].time);
    const xPrev = timeToX(klines[i - 1].time);
    if (xCurr !== null && xPrev !== null && Number.isFinite(xCurr) && Number.isFinite(xPrev)) {
      const diff = xCurr - xPrev;
      if (diff > 0) {
        barStep += diff;
        stepSamples += 1;
      }
    }
  }
  barStep = stepSamples > 0 ? barStep / stepSamples : 8;

  const offsetBars =
    typeof opts.offsetBars === 'number' && Number.isFinite(opts.offsetBars)
      ? Math.max(5, Math.min(80, Math.round(opts.offsetBars)))
      : DEFAULT_HTF_OFFSET_BARS;
  const widthBars =
    typeof opts.widthBars === 'number' && Number.isFinite(opts.widthBars)
      ? Math.max(2, Math.min(16, Math.round(opts.widthBars)))
      : DEFAULT_HTF_WIDTH_BARS;

  // Exact SMC 3.1 Pine Script geometry: rightX = bar_index + offset, leftX = rightX - width, proj = rightX + 2
  const bodyRight = lastX + barStep * offsetBars;
  const bodyLeft = bodyRight - barStep * widthBars;
  const bodyW = Math.max(2, bodyRight - bodyLeft);
  const midX = Math.round((bodyLeft + bodyRight) / 2) + 0.5;
  const projEndX = bodyRight + barStep * HTF_PROJ_EXTEND_BARS;
  const labelX = projEndX + 4;

  const isCompact = width < 480;
  const lineColor = '#9ca3af';
  const bullColor = '#00f2ff';
  const bearColor = '#f23645';

  ctx.save();

  // 1. Open Projection Line (draws up to viewport edge even if HTF body is panned offscreen right)
  const rawOpenX = timeToX(state.openAnchorTimeSec);
  const openStartX =
    rawOpenX !== null && Number.isFinite(rawOpenX)
      ? Math.max(0, rawOpenX)
      : state.openAnchorTimeSec < lastCandle.time
        ? 0
        : null;
  if (openStartX !== null && openStartX < bodyLeft - 1 && openStartX < width && yOpen >= 0 && yOpen <= height) {
    const yO = Math.round(yOpen) + 0.5;
    ctx.strokeStyle = 'rgba(156, 163, 175, 0.65)';
    ctx.lineWidth = 1;
    ctx.setLineDash([1.5, 3]);
    ctx.beginPath();
    ctx.moveTo(openStartX, yO);
    ctx.lineTo(Math.min(bodyLeft, width), yO);
    ctx.stroke();
  }

  // Skip body/wick/labels when scrolled completely off-canvas (never clamp back over live candles)
  if (bodyLeft > width + 16 || labelX < -80) {
    ctx.restore();
    return;
  }

  const hStr = formatPrice(state.high, priceScale);
  const lStr = formatPrice(state.low, priceScale);

  // 2. Vertical Wick Line
  ctx.setLineDash([]);
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(midX, yHigh);
  ctx.lineTo(midX, yLow);
  ctx.stroke();

  // 3. Body Box
  const bodyTop = Math.min(yOpen, yClose);
  const bodyHeight = Math.max(2, Math.abs(yClose - yOpen));
  ctx.fillStyle = state.isBull ? bullColor : bearColor;
  ctx.fillRect(bodyLeft, bodyTop, bodyW, bodyHeight);
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = 1;
  ctx.strokeRect(bodyLeft + 0.5, bodyTop + 0.5, Math.max(1, bodyW - 1), Math.max(1, bodyHeight - 1));

  // 4. High / Low Dotted Projection Lines
  const yH = Math.round(yHigh) + 0.5;
  const yL = Math.round(yLow) + 0.5;
  ctx.strokeStyle = 'rgba(156, 163, 175, 0.78)';
  ctx.lineWidth = 1;
  ctx.setLineDash([1.5, 2.5]);
  ctx.beginPath();
  ctx.moveTo(midX, yH);
  ctx.lineTo(projEndX, yH);
  ctx.moveTo(midX, yL);
  ctx.lineTo(projEndX, yL);
  ctx.stroke();

  // 5. High / Low Price Labels (register bounding boxes so Period/Strong-Weak labels never collide)
  ctx.setLineDash([]);
  ctx.font = `500 ${isCompact ? 9 : 10}px "JetBrains Mono", monospace`;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = lineColor;
  const tooClose = Math.abs(yLow - yHigh) < 12;
  if (yHigh >= 6 && yHigh <= height - 6) {
    const drawY = tooClose ? yHigh - 6 : yHigh;
    const tw = ctx.measureText(hStr).width;
    ctx.fillText(hStr, labelX, drawY);
    occupiedLabels.push({ x1: labelX - 2, y1: drawY - 7, x2: labelX + tw + 2, y2: drawY + 7 });
  }
  if (yLow >= 6 && yLow <= height - 6) {
    const drawY = tooClose ? yLow + 6 : yLow;
    const tw = ctx.measureText(lStr).width;
    ctx.fillText(lStr, labelX, drawY);
    occupiedLabels.push({ x1: labelX - 2, y1: drawY - 7, x2: labelX + tw + 2, y2: drawY + 7 });
  }

  ctx.restore();
}

export interface PeriodLevelsOverlayOptions {
  enabled: boolean;
  levels: ReadonlyArray<SmcAnalysisResult['periodLevels'][number]>;
  klines?: BybitKline[];
  showDaily: boolean;
  dailyColor: string;
  dailyStyle: 'solid' | 'dashed' | 'dotted';
  showWeekly: boolean;
  weeklyColor: string;
  weeklyStyle: 'solid' | 'dashed' | 'dotted';
  showMonthly: boolean;
  monthlyColor: string;
  monthlyStyle: 'solid' | 'dashed' | 'dotted';
}

export function renderChartOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CoordMapper,
  smc: SmcAnalysisResult | null,
  smcConfig: SmcConfig,
  drawings: ChartDrawing[],
  selectedDrawingId: string | null,
  draft: ActiveDraft | null,
  _reservedOverlay?: unknown,
  snapIndicator?: SnapIndicator | null,
  sessionBoxes?: SessionBoxesOptions,
  sessionBreaks?: SessionBreaksOptions,
  tradePreview?: TradeChartPreview | null,
  volumeCandles?: VolumeCandlesOptions,
  mobileCrosshair?: MobileCrosshairOverlay | null,
  drawingDefaults?: DrawingDefaultsConfig,
  volumeProfile?: VolumeProfileOptions,
  smcPulse?: SmcStructurePulseOverlay | null,
  footprintCandles?: FootprintCandlesOptions,
  tickLevelDelta?: TickLevelDeltaOptions,
  htfCandle?: HtfCandleOverlayOptions,
  periodLevelsOverlay?: PeriodLevelsOverlayOptions
): void {
  const { width, height, priceScale, timeToX, priceToY } = mapper;
  ctx.clearRect(0, 0, width, height);

  // 0a. Render UTC Trading Session Boxes (behind candles, SMC & drawings)
  if (sessionBoxes?.enabled && sessionBoxes.klines.length > 1) {
    renderSessionBoxes(ctx, mapper, sessionBoxes.klines);
  }

  // 0a-2. Render Vertical Session Breaks (UTC 00:00 boundaries)
  if (sessionBreaks?.enabled && sessionBreaks.klines.length > 1) {
    renderSessionBreaks(ctx, mapper, sessionBreaks.klines, sessionBreaks.color);
  }

  // 0b-1. Render Visible-Range Volume Profile Histogram & HVN on right axis
  if (volumeProfile?.enabled && volumeProfile.klines.length > 0) {
    renderVolumeProfile(ctx, mapper, volumeProfile);
  }

  // 0b-2. Render Volume-Proportional Candles when Volume Candles chart style is active
  if (volumeCandles?.enabled && volumeCandles.klines.length > 0) {
    renderVolumeCandles(ctx, mapper, volumeCandles);
  }

  // 0b-3. Render Footprint Orderflow Candles when Footprint chart style is active
  if (footprintCandles?.enabled && footprintCandles.klines.length > 0) {
    renderFootprintCandles(ctx, mapper, footprintCandles);
  }

  // 0b-4. Render Tick-Level Delta Sub-Graph directly below each candle
  if (tickLevelDelta?.enabled && tickLevelDelta.klines.length > 0) {
    renderTickLevelDeltaSubgraph(ctx, mapper, tickLevelDelta);
  }

  // 0c. Render Trade Panel Entry/TP/SL Shaded Preview Zone
  if (tradePreview) {
    renderTradePreviewOverlay(ctx, mapper, tradePreview);
  }

  // Per-frame collision registry so HTF, Period, Strong/Weak, Swing, and BOS/CH labels never overlap
  const occupiedLabels: LabelRect[] = [];
  if (smc && smcConfig.enabled && smcConfig.showMtfTable) {
    if (width < 480) {
      occupiedLabels.push({ x1: width - 72, y1: 0, x2: width, y2: 76 });
    } else {
      occupiedLabels.push({ x1: width - 180, y1: 24, x2: width, y2: 88 });
    }
  }

  // 0d. Render HTF Candle Projection Widget (right whitespace of live candles)
  if (htfCandle?.enabled && htfCandle.state) {
    renderHtfCandleWidget(ctx, mapper, htfCandle, occupiedLabels);
  }

  // 0e. Standalone Period High/Low Reference Levels (PDH/PDL, PWH/PWL, PMH/PML) — independent of SMC
  if (periodLevelsOverlay?.enabled && periodLevelsOverlay.levels.length > 0) {
    const anchorKlines =
      periodLevelsOverlay.klines ??
      sessionBoxes?.klines ??
      sessionBreaks?.klines ??
      volumeProfile?.klines ??
      [];
    ctx.save();
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';

    type ResolvedLevelDraw = {
      label: string;
      price: number;
      y: number;
      xStart: number;
      color: string;
      style: 'solid' | 'dashed' | 'dotted';
    };

    const drawList: ResolvedLevelDraw[] = [];
    for (const lvl of periodLevelsOverlay.levels) {
      const isDaily = lvl.label === 'PDH' || lvl.label === 'PDL';
      const isWeekly = lvl.label === 'PWH' || lvl.label === 'PWL';
      const isMonthly = lvl.label === 'PMH' || lvl.label === 'PML';
      if (isDaily && !periodLevelsOverlay.showDaily) continue;
      if (isWeekly && !periodLevelsOverlay.showWeekly) continue;
      if (isMonthly && !periodLevelsOverlay.showMonthly) continue;

      const y = priceToY(lvl.price);
      if (y === null || y < 6 || y > height - 6) continue;

      const isHigh = lvl.label === 'PDH' || lvl.label === 'PWH' || lvl.label === 'PMH';
      let anchorTime: number | undefined = lvl.startTime;

      if (lvl.startTime !== undefined && lvl.endTime !== undefined && anchorKlines.length > 0) {
        let bestTime: number | null = null;
        let bestExtreme = isHigh ? -Infinity : Infinity;
        for (let i = 0; i < anchorKlines.length; i++) {
          const c = anchorKlines[i];
          if (c.time < lvl.startTime) continue;
          if (c.time >= lvl.endTime) break;
          if (isHigh) {
            if (c.high > bestExtreme) {
              bestExtreme = c.high;
              bestTime = c.time;
            }
          } else {
            if (c.low < bestExtreme) {
              bestExtreme = c.low;
              bestTime = c.time;
            }
          }
        }
        if (bestTime !== null) {
          anchorTime = bestTime;
        }
      }

      let xStart = 0;
      if (anchorTime !== undefined) {
        const rawX = timeToX(anchorTime);
        if (rawX !== null) {
          if (rawX >= width) continue;
          xStart = Math.max(0, rawX);
        } else if (anchorKlines.length > 0) {
          const firstT = anchorKlines[0].time;
          const lastT = anchorKlines[anchorKlines.length - 1].time;
          if (anchorTime > lastT) continue;
          xStart = anchorTime < firstT ? 0 : 0;
        }
      }

      const levelColor = isDaily
        ? periodLevelsOverlay.dailyColor
        : isWeekly
          ? periodLevelsOverlay.weeklyColor
          : periodLevelsOverlay.monthlyColor;
      const levelStyle = isDaily
        ? periodLevelsOverlay.dailyStyle
        : isWeekly
          ? periodLevelsOverlay.weeklyStyle
          : periodLevelsOverlay.monthlyStyle;

      drawList.push({
        label: lvl.label,
        price: lvl.price,
        y,
        xStart,
        color: levelColor || '#facc15',
        style: levelStyle ?? 'solid',
      });
    }

    // Draw each horizontal line starting from its exact wick candle
    const labelGroups: Array<{ y: number; labels: string[]; color: string }> = [];
    for (const item of drawList) {
      const yCrisp = Math.round(item.y) + 0.5;
      const lineEnd = Math.max(item.xStart + 4, width - 46);
      ctx.strokeStyle = hexToRgba(item.color, 0.88);
      ctx.lineWidth = 1;
      if (item.style === 'dashed') {
        ctx.setLineDash([4, 4]);
      } else if (item.style === 'dotted') {
        ctx.setLineDash([1.5, 3]);
      } else {
        ctx.setLineDash([]);
      }
      ctx.beginPath();
      ctx.moveTo(item.xStart, yCrisp);
      ctx.lineTo(lineEnd, yCrisp);
      ctx.stroke();

      // Merge labels that sit on virtually identical Y coordinates to avoid overlap
      const existing = labelGroups.find((g) => Math.abs(g.y - item.y) <= 10);
      if (existing) {
        if (!existing.labels.includes(item.label)) {
          existing.labels.push(item.label);
        }
      } else {
        labelGroups.push({ y: item.y, labels: [item.label], color: item.color });
      }
    }

    ctx.setLineDash([]);
    for (const group of labelGroups) {
      const text = group.labels.join(' · ');
      const tw = ctx.measureText(text).width;
      const baseX = Math.max(4, width - Math.max(40, tw + 8));
      const shifts = [0, -13, 13, -26, 26];
      let placedX = baseX;
      let placedY = group.y;
      let rect: LabelRect = { x1: baseX - 3, y1: group.y - 7, x2: baseX + tw + 3, y2: group.y + 7 };

      for (const dy of shifts) {
        const cy = Math.max(9, Math.min(height - 9, group.y + dy));
        const candidate: LabelRect = { x1: baseX - 3, y1: cy - 7, x2: baseX + tw + 3, y2: cy + 7 };
        if (!hasLabelCollision(occupiedLabels, candidate, 2)) {
          placedY = cy;
          rect = candidate;
          break;
        }
      }
      // If still colliding at the right edge (e.g. near HTF price label), slide left
      if (hasLabelCollision(occupiedLabels, rect, 2)) {
        const altX = Math.max(4, width - tw - 110);
        const altRect: LabelRect = { x1: altX - 3, y1: group.y - 7, x2: altX + tw + 3, y2: group.y + 7 };
        if (!hasLabelCollision(occupiedLabels, altRect, 2)) {
          placedX = altX;
          placedY = group.y;
          rect = altRect;
        }
      }

      occupiedLabels.push(rect);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
      ctx.fillRect(placedX - 3, placedY - 7, tw + 6, 14);
      ctx.fillStyle = group.color;
      ctx.fillText(text, placedX, placedY);
    }
    ctx.restore();
  }

  // 1. Render Smart Money Concepts (SMC) Overlay
  if (smc && smcConfig.enabled) {
    const smcBoxStyle = resolveSmcBoxStyle(smcConfig);

    // Order Blocks — clean borderless translucent fills matching reference layout (no outline or midline)
    if (smcConfig.showOrderBlocks) {
      const obScale = smcBoxStyle.obScale;
      if (smcConfig.showObInvalidation !== false && smc.invalidatedOrderBlocks?.length > 0) {
        ctx.save();
        for (const ob of smc.invalidatedOrderBlocks) {
          if (ob.tier === 'swing' && !smcConfig.showSwingOrderBlocks) continue;
          const x1 = timeToX(ob.startTime);
          const x2 = timeToX(ob.endTime);
          const yTop = priceToY(ob.top);
          const yBot = priceToY(ob.bottom);
          if (x1 === null || x2 === null || yTop === null || yBot === null) continue;
          if (x2 <= 2 || x1 >= width) continue;

          const left = Math.max(0, x1);
          const right = Math.min(width, x2);
          if (right - left < 3) continue;

          const boxTop = Math.min(yTop, yBot);
          const boxHeight = Math.max(4, Math.abs(yBot - yTop));
          if (boxTop + boxHeight < 0 || boxTop > height) continue;

          const baseColor = ob.direction === 'bull' ? smcConfig.bullColor : smcConfig.bearColor;
          ctx.fillStyle = hexToRgba(baseColor, 0.08 * obScale);
          ctx.fillRect(left, boxTop, right - left, boxHeight);
        }
        ctx.restore();
      }

      ctx.save();
      for (const ob of smc.orderBlocks) {
        if (ob.mitigatedTime !== null) continue;
        const x1 = timeToX(ob.startTime);
        const x2 = timeToX(ob.endTime);
        const yTop = priceToY(ob.top);
        const yBot = priceToY(ob.bottom);
        if (x1 === null || x2 === null || yTop === null || yBot === null) continue;

        // Skip blocks entirely outside the horizontal or vertical viewport BEFORE clamping
        if (x2 <= 2 || x1 >= width) continue;

        const left = Math.max(0, x1);
        const right = Math.min(width, x2);
        if (right - left < 3) continue;

        const boxTop = Math.min(yTop, yBot);
        const boxHeight = Math.max(4, Math.abs(yBot - yTop));
        if (boxTop + boxHeight < 0 || boxTop > height) continue;

        const baseColor = ob.direction === 'bull' ? smcConfig.bullColor : smcConfig.bearColor;
        ctx.fillStyle = hexToRgba(baseColor, 0.22 * obScale);
        ctx.fillRect(left, boxTop, right - left, boxHeight);
      }
      ctx.restore();
    }

    // Fair Value Gaps (FVG from smc.py — blue inside, green bullish outline / red bearish outline, scaled by fvgBoxOpacity, no text labels)
    if (smcConfig.showFvg !== false && smc.fvgs && smc.fvgs.length > 0) {
      const fvgScale = smcBoxStyle.fvgScale;
      ctx.save();
      for (const fvg of smc.fvgs) {
        const x1 = timeToX(fvg.startTime);
        const x2 = timeToX(fvg.endTime);
        const yTop = priceToY(fvg.top);
        const yBot = priceToY(fvg.bottom);
        if (x1 === null || x2 === null || yTop === null || yBot === null) continue;
        if (x2 <= 2 || x1 >= width) continue;

        const left = Math.max(0, x1);
        const right = Math.min(width, x2);
        if (right - left < 3) continue;

        const boxTop = Math.min(yTop, yBot);
        const boxHeight = Math.max(3, Math.abs(yBot - yTop));
        if (boxTop + boxHeight < 0 || boxTop > height) continue;

        const fvgOutlineColor =
          fvg.direction === 'bull'
            ? smcBoxStyle.fvgBullOutlineColor
            : smcBoxStyle.fvgBearOutlineColor;
        const fvgInsideColor = smcBoxStyle.fvgFillColor;

        ctx.fillStyle = hexToRgba(fvgInsideColor, (fvg.mitigatedTime ? 0.05 : 0.11) * fvgScale);
        ctx.strokeStyle = hexToRgba(fvgOutlineColor, (fvg.mitigatedTime ? 0.28 : 0.62) * fvgScale);
        ctx.lineWidth = 1;
        ctx.setLineDash(fvg.mitigatedTime ? [2, 2] : []);
        ctx.fillRect(left, boxTop, right - left, boxHeight);
        ctx.strokeRect(left + 0.5, boxTop + 0.5, right - left - 1, boxHeight - 1);
        ctx.setLineDash([]);
        drawZoneMidLine(
          ctx,
          left,
          right,
          boxTop,
          boxHeight,
          (fvg.top + fvg.bottom) / 2,
          priceToY,
          (fvg.mitigatedTime ? 0.22 : 0.42) * fvgScale
        );
      }
      ctx.restore();
    }

    // Active Optimal Trade Entry (OTE 61.8%–79% zone from smc.py, scaled by oteBoxOpacity)
    if (smcConfig.showOteZone && smc.oteZone) {
      const oteScale = smcBoxStyle.oteScale;
      const ote = smc.oteZone;
      const x1 = timeToX(ote.startTime);
      const yTop = priceToY(ote.top);
      const yBot = priceToY(ote.bottom);
      if (x1 !== null && yTop !== null && yBot !== null && x1 < width) {
        const left = Math.max(0, x1);
        const right = width;
        const boxTop = Math.min(yTop, yBot);
        const boxHeight = Math.max(4, Math.abs(yBot - yTop));
        if (boxTop + boxHeight >= 0 && boxTop <= height && right - left >= 6) {
          const oteColor = ote.direction === 'bull' ? '#00e0ff' : '#c084fc';
          ctx.save();
          ctx.fillStyle = hexToRgba(oteColor, 0.11 * oteScale);
          ctx.strokeStyle = hexToRgba(oteColor, 0.52 * oteScale);
          ctx.lineWidth = 1;
          ctx.setLineDash([5, 3]);
          ctx.fillRect(left, boxTop, right - left, boxHeight);
          ctx.strokeRect(left + 0.5, boxTop + 0.5, right - left - 1, boxHeight - 1);
          ctx.setLineDash([]);
          drawZoneMidLine(ctx, left, right, boxTop, boxHeight, (ote.top + ote.bottom) / 2, priceToY, 0.45 * oteScale);
          ctx.font = `600 9.5px ${SENTINEL_HUD_FONT}`;
          const tag = `OTE 61.8–79% (${ote.direction === 'bull' ? 'Bull' : 'Bear'})`;
          const tw = ctx.measureText(tag).width;
          if (right - left >= tw + 10) {
            ctx.fillStyle = hexToRgba(oteColor, 0.92);
            ctx.fillText(tag, right - tw - 8, boxTop + 11);
          }
          ctx.restore();
        }
      }
    }

    // Swing & Internal Market Structure (CH / BS / 1st BS)
    // Internal: dashed bull/bear colored line + CH/BS; Swing: solid white line + white CH/BS
    ctx.save();
    for (const brk of smc.structureBreaks) {
      if (brk.tier === 'swing' && !smcConfig.showSwingStructure) continue;
      if (brk.tier === 'internal' && !smcConfig.showInternalStructure) continue;

      const x1 = timeToX(brk.startTime);
      const x2 = timeToX(brk.endTime);
      const y = priceToY(brk.price);
      if (x1 === null || x2 === null || y === null) continue;
      if (x2 < 0 || x1 > width || y < 0 || y > height) continue;

      const isSwing = brk.tier === 'swing';
      const baseColor = isSwing
        ? '#ffffff'
        : brk.direction === 'bull'
          ? smcConfig.bullColor
          : smcConfig.bearColor;

      const pulseEntry = smcPulse?.pulsesByBreakId.get(brk.id);
      const pulse =
        pulseEntry && smcPulse ? computeSmcPulseIntensity(pulseEntry, smcPulse.nowMs) : null;
      const intensity = pulse?.active ? pulse.intensity : 0;

      const baseLineAlpha = isSwing ? 0.92 : 0.72;
      const lineAlpha = intensity > 0.01 ? Math.min(1, baseLineAlpha + (1 - baseLineAlpha) * intensity) : baseLineAlpha;
      const lineColor = hexToRgba(baseColor, lineAlpha);
      const textColor = isSwing
        ? '#ffffff'
        : brk.direction === 'bull'
          ? smcConfig.bullColor
          : smcConfig.bearColor;
      const baseLineWidth = isSwing ? 1.25 : 1;
      const lineY = Math.round(y) + 0.5;

      // Subtle under-glow stroke along the structure break line during HTF pulse
      if (intensity > 0.01) {
        ctx.save();
        ctx.strokeStyle = hexToRgba(baseColor, 0.26 * intensity);
        ctx.lineWidth = baseLineWidth + 2.8 * intensity;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(x1, lineY);
        ctx.lineTo(x2, lineY);
        ctx.stroke();

        // Subtle expanding confirmation ripple at break endpoint (x2, y)
        if (x2 >= 0 && x2 <= width) {
          const rippleAlpha = 0.48 * (1 - pulse!.ripple) * intensity;
          if (rippleAlpha > 0.02) {
            ctx.strokeStyle = hexToRgba(baseColor, rippleAlpha);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(x2, lineY, 2.2 + pulse!.ripple * 5.8, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      ctx.strokeStyle = lineColor;
      ctx.lineWidth = baseLineWidth + 0.55 * intensity;
      ctx.setLineDash(isSwing ? [] : [4, 3]);
      ctx.beginPath();
      ctx.moveTo(x1, lineY);
      ctx.lineTo(x2, lineY);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.font = isSwing
        ? `700 10px ${SENTINEL_HUD_FONT}`
        : `600 9px ${SENTINEL_HUD_FONT}`;
      const midX = (x1 + x2) / 2;
      const tag = brk.kind === 'CHoCH' ? 'CH' : brk.isFirstBos ? '1st BS' : 'BS';
      const tw = ctx.measureText(tag).width;
      const textY = brk.direction === 'bull' ? y - 4 : y + 10;

      const tagRect: LabelRect = {
        x1: midX - tw / 2 - 2,
        y1: textY - 9,
        x2: midX + tw / 2 + 2,
        y2: textY + 2,
      };
      if (intensity <= 0.01 && hasLabelCollision(occupiedLabels, tagRect, 1)) {
        continue;
      }
      occupiedLabels.push(tagRect);

      if (intensity > 0.01) {
        const pillW = tw + 8;
        const pillH = isSwing ? 13 : 12;
        const pillX = midX - pillW / 2;
        const pillY = brk.direction === 'bull' ? y - 13.5 : y + 1.5;
        ctx.save();
        ctx.fillStyle = hexToRgba(baseColor, 0.16 * intensity);
        ctx.strokeStyle = hexToRgba(baseColor, 0.42 * intensity);
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(pillX, pillY, pillW, pillH, 3);
        } else {
          ctx.rect(pillX, pillY, pillW, pillH);
        }
        ctx.fill();
        ctx.stroke();
        ctx.shadowColor = hexToRgba(baseColor, 0.62 * intensity);
        ctx.shadowBlur = 7 * intensity;
        ctx.fillStyle = textColor;
        ctx.fillText(tag, midX - tw / 2, textY);
        ctx.restore();
      } else {
        ctx.fillStyle = textColor;
        ctx.fillText(tag, midX - tw / 2, textY);
      }
    }
    ctx.restore();

    // CISD (Change in State of Delivery from smc.py)
    if (smcConfig.showCisd && smc.cisdLevels && smc.cisdLevels.length > 0) {
      ctx.save();
      ctx.font = `600 8.5px ${SENTINEL_HUD_FONT}`;
      for (const cisd of smc.cisdLevels) {
        const x1 = timeToX(cisd.startTime);
        const x2 = timeToX(cisd.time);
        const y = priceToY(cisd.price);
        if (x1 === null || x2 === null || y === null) continue;
        if (x2 < 0 || x1 > width || y < 4 || y > height - 4) continue;

        const color = cisd.direction === 'bull' ? '#38bdf8' : '#fb7185';
        const segRight = Math.min(width, Math.max(x2 + 24, x1 + 36));
        ctx.strokeStyle = hexToRgba(color, 0.8);
        ctx.lineWidth = 1.1;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.moveTo(Math.max(0, x1), Math.round(y) + 0.5);
        ctx.lineTo(segRight, Math.round(y) + 0.5);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = color;
        ctx.fillText('CD', Math.max(2, x2 + 2), cisd.direction === 'bull' ? y - 3 : y + 9);
      }
      ctx.restore();
    }

    // 3-Drive Pattern + Wilder RSI Divergence markers (smc.py)
    if (smcConfig.showThreeDrive && smc.threeDrives && smc.threeDrives.length > 0) {
      ctx.save();
      ctx.font = `700 9px ${SENTINEL_HUD_FONT}`;
      for (const td of smc.threeDrives) {
        const x = timeToX(td.time);
        const y = priceToY(td.price);
        if (x === null || y === null) continue;
        if (x < 0 || x > width || y < 8 || y > height - 8) continue;

        const color = td.direction === 'bull' ? smcConfig.bullColor : smcConfig.bearColor;
        const label = td.hasRsiDivergence ? '3D+RSI' : '3D';
        const tw = ctx.measureText(label).width;
        const offsetY = td.direction === 'bull' ? y + 14 : y - 14;
        const bx = Math.max(2, Math.min(width - tw - 10, x - tw / 2 - 4));
        const by = offsetY - 9;

        ctx.fillStyle = 'rgba(7, 9, 14, 0.9)';
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.fillRect(bx, by, tw + 8, 13);
        ctx.strokeRect(bx + 0.5, by + 0.5, tw + 7, 12);
        ctx.fillStyle = color;
        ctx.fillText(label, bx + 4, offsetY);
      }
      ctx.restore();
    }

    // Equal Highs / Equal Lows (EQH / EQL — candle-anchored start/end wicks matching LuxAlgo SMC)
    if (smcConfig.showEqualHL) {
      const eqColor = '#cbd5e1';
      ctx.save();
      ctx.font = `600 7px ${SENTINEL_HUD_FONT}`;
      ctx.strokeStyle = eqColor;
      ctx.fillStyle = eqColor;
      ctx.lineWidth = 1;
      for (const eq of smc.equalLevels) {
        const x1 = timeToX(eq.startTime);
        const x2 = timeToX(eq.endTime);
        const y1 = priceToY(eq.startPrice ?? eq.price);
        const y2 = priceToY(eq.endPrice ?? eq.price);
        if (x1 === null || x2 === null || y1 === null || y2 === null) continue;
        if (x2 < 0 || x1 > width || Math.max(y1, y2) < 0 || Math.min(y1, y2) > height) continue;

        const isFlat = Math.abs(y1 - y2) < 0.5;
        const drawY1 = isFlat ? Math.round((y1 + y2) * 0.5) + 0.5 : y1;
        const drawY2 = isFlat ? drawY1 : y2;

        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(x1, drawY1);
        ctx.lineTo(x2, drawY2);
        ctx.stroke();

        ctx.setLineDash([]);
        const tw = ctx.measureText(eq.kind).width;
        const midX = (x1 + x2) / 2;
        const midY = (drawY1 + drawY2) / 2;
        ctx.fillText(eq.kind, midX - tw / 2, eq.kind === 'EQH' ? midY - 3 : midY + 8);
      }
      ctx.restore();
    }

    // Swing Structure Labels (HH, HL, LH, LL) in tiny font size
    if (
      smcConfig.showSwingLabels !== false &&
      smc.swingLabels &&
      smc.swingLabels.length > 0
    ) {
      ctx.save();
      ctx.font = `700 8px ${SENTINEL_HUD_FONT}`;
      for (const lbl of smc.swingLabels) {
        const x = timeToX(lbl.time);
        const y = priceToY(lbl.price);
        if (x === null || y === null) continue;
        if (x < 2 || x > width - 2 || y < 6 || y > height - 6) continue;

        const isBullTag = lbl.tag === 'HH' || lbl.tag === 'HL';
        const color = isBullTag ? smcConfig.bullColor : smcConfig.bearColor;
        const tw = ctx.measureText(lbl.tag).width;
        const tx = Math.max(2, Math.min(width - tw - 2, x - tw / 2));
        const ty = lbl.direction === 'high' ? Math.max(9, y - 5) : Math.min(height - 3, y + 10);
        const swingRect: LabelRect = { x1: tx - 2, y1: ty - 7.5, x2: tx + tw + 2, y2: ty + 2 };
        if (hasLabelCollision(occupiedLabels, swingRect, 1)) continue;
        occupiedLabels.push(swingRect);

        ctx.fillStyle = 'rgba(7, 9, 14, 0.72)';
        ctx.fillRect(tx - 2, ty - 7.5, tw + 4, 9.5);
        ctx.fillStyle = hexToRgba(color, 0.95);
        ctx.fillText(lbl.tag, tx, ty);
      }
      ctx.restore();
    }

    // Strong High / Weak High / Strong Low / Weak Low lines ending strictly on present candle
    if (
      smcConfig.showStrongWeak !== false &&
      smc.strongWeakLevels &&
      smc.strongWeakLevels.length > 0
    ) {
      ctx.save();
      ctx.font = `600 8.5px ${SENTINEL_HUD_FONT}`;
      for (const sw of smc.strongWeakLevels) {
        const x1 = timeToX(sw.startTime);
        const x2 = timeToX(sw.endTime);
        const y = priceToY(sw.price);
        if (x1 === null || x2 === null || y === null) continue;
        if (x2 < 2 || x1 > width || y < 6 || y > height - 6) continue;

        const left = Math.max(0, x1);
        const right = Math.min(width, x2);
        if (right - left < 4) continue;

        const isStrong = sw.strength === 'strong';
        const lineColor = '#d4dae3';
        const labelColor = '#e5e7eb';

        ctx.strokeStyle = hexToRgba(lineColor, isStrong ? 0.92 : 0.72);
        ctx.lineWidth = isStrong ? 1.3 : 1;
        ctx.setLineDash(isStrong ? [] : [4, 3]);
        ctx.beginPath();
        ctx.moveTo(left, Math.round(y) + 0.5);
        ctx.lineTo(right, Math.round(y) + 0.5);
        ctx.stroke();
        ctx.setLineDash([]);

        const tw = ctx.measureText(sw.label).width;
        let labelX = Math.max(left + 2, right - tw - 4);
        let labelY = sw.side === 'high' ? Math.max(10, y - 3) : Math.min(height - 3, y + 10);
        let swRect: LabelRect = { x1: labelX - 2, y1: labelY - 8, x2: labelX + tw + 2, y2: labelY + 2 };
        if (hasLabelCollision(occupiedLabels, swRect, 2)) {
          const altY = sw.side === 'high' ? Math.min(height - 3, y + 10) : Math.max(10, y - 3);
          const altRect: LabelRect = { x1: labelX - 2, y1: altY - 8, x2: labelX + tw + 2, y2: altY + 2 };
          if (!hasLabelCollision(occupiedLabels, altRect, 2)) {
            labelY = altY;
            swRect = altRect;
          } else {
            const leftX = Math.max(2, Math.min(labelX, left + 2));
            const leftRect: LabelRect = { x1: leftX - 2, y1: labelY - 8, x2: leftX + tw + 2, y2: labelY + 2 };
            if (!hasLabelCollision(occupiedLabels, leftRect, 2)) {
              labelX = leftX;
              swRect = leftRect;
            }
          }
        }
        occupiedLabels.push(swRect);
        ctx.fillStyle = 'rgba(7, 9, 14, 0.86)';
        ctx.fillRect(labelX - 2, labelY - 8, tw + 4, 10);
        ctx.fillStyle = hexToRgba(labelColor, isStrong ? 0.98 : 0.86);
        ctx.fillText(sw.label, labelX, labelY);
      }
      ctx.restore();
    }

    // Liquidity Sweeps (LS): long-wick raid of local H/L with immediate reversal close
    if (
      smcConfig.showLiquiditySweeps !== false &&
      smc.liquiditySweeps &&
      smc.liquiditySweeps.length > 0
    ) {
      ctx.save();
      ctx.font = `700 8.5px ${SENTINEL_HUD_FONT}`;
      for (const ls of smc.liquiditySweeps) {
        const x1 = timeToX(ls.pivotTime);
        const x2 = timeToX(ls.sweepTime);
        const y = priceToY(ls.price);
        const yExt = priceToY(ls.sweepExtreme);
        if (x1 === null || x2 === null || y === null) continue;
        if (x2 < -12 || x1 > width + 12 || y < 4 || y > height - 4) continue;

        const isBull = ls.direction === 'bull';
        // Distinct color-coded dashed sweep levels: electric cyan for bullish SSL sweep, vivid magenta for bearish BSL sweep
        const sweepColor = isBull ? '#00e0ff' : '#e879f9';
        const left = Math.max(0, x1);
        const right = Math.min(width, x2 + 4);
        const yLine = Math.round(y) + 0.5;

        if (right > left) {
          ctx.strokeStyle = hexToRgba(sweepColor, 0.9);
          ctx.lineWidth = 1.35;
          ctx.setLineDash([5, 3]);
          ctx.beginPath();
          ctx.moveTo(left, yLine);
          ctx.lineTo(right, yLine);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Sweep wick marker dot at the swept extreme
        if (x2 >= 0 && x2 <= width && yExt !== null) {
          ctx.strokeStyle = hexToRgba(sweepColor, 0.55);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x2, yLine);
          ctx.lineTo(x2, yExt);
          ctx.stroke();

          ctx.fillStyle = sweepColor;
          ctx.beginPath();
          ctx.arc(x2, yExt, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }

        const label = 'LS';
        const tw = ctx.measureText(label).width;
        const bx = Math.max(2, Math.min(width - tw - 8, x2 - tw / 2 - 3));
        const by = isBull
          ? Math.min(height - 13, (yExt ?? y) + 3)
          : Math.max(2, (yExt ?? y) - 14);
        ctx.fillStyle = 'rgba(7, 9, 14, 0.9)';
        ctx.strokeStyle = hexToRgba(sweepColor, 0.75);
        ctx.lineWidth = 1;
        ctx.fillRect(bx, by, tw + 6, 11);
        ctx.strokeRect(bx + 0.5, by + 0.5, tw + 5, 10);
        ctx.fillStyle = sweepColor;
        ctx.fillText(label, bx + 3, by + 8.5);
      }
      ctx.restore();
    }
  }

  // 2. Render Persisted Drawings
  for (const drawing of drawings) {
    if (!drawing.visible) continue;
    drawSingleObject(ctx, mapper, drawing, drawing.id === selectedDrawingId);
  }

  // 3. Render Live Draft / Measure Tool
  if (draft && draft.points.length > 0) {
    const p1 = draft.points[0];
    const p2 = draft.previewPoint ?? draft.points[1] ?? p1;

    if (draft.tool === 'measure') {
      drawMeasureOverlay(ctx, mapper, p1, p2);
    } else {
      const isRrDraft = draft.tool === 'long_rr' || draft.tool === 'short_rr';
      const posDefaults = drawingDefaults?.position;
      const draftColor =
        draft.tool === 'trendline'
          ? (drawingDefaults?.trendline.color ?? '#38bdf8')
          : draft.tool === 'hline'
            ? (drawingDefaults?.hline.color ?? '#38bdf8')
            : isRrDraft
              ? (posDefaults?.profitColor ?? '#2962FF')
              : draft.tool === 'fib'
                ? '#00e0ff'
                : '#38bdf8';
      const draftLineStyle: DrawingLineStyle | undefined =
        draft.tool === 'trendline'
          ? (drawingDefaults?.trendline.lineStyle ?? 'solid')
          : draft.tool === 'hline'
            ? (drawingDefaults?.hline.lineStyle ?? 'solid')
            : undefined;
      let draftPoints: DrawingPoint[] =
        draft.tool === 'hline' || draft.tool === 'vline' || draft.tool === 'text' ? [p1] : [p1, p2];
      if (isRrDraft) {
        const isLong = draft.tool === 'long_rr';
        const minDelta = Math.max(1e-8, (mapper.tickSize ?? Math.pow(10, -priceScale)) * 5);
        const rawDist = Math.abs(p2.price - p1.price);
        const dist = rawDist > minDelta ? rawDist : Math.max(minDelta * 4, p1.price * 0.008);
        const tpPrice = isLong
          ? p2.price > p1.price + minDelta
            ? p2.price
            : p1.price + dist
          : p2.price < p1.price - minDelta
            ? p2.price
            : Math.max(minDelta, p1.price - dist);
        const slPrice = isLong
          ? Math.max(minDelta, p1.price - dist * 0.5)
          : p1.price + dist * 0.5;
        draftPoints = [
          p1,
          { time: p2.time, price: tpPrice },
          { time: p1.time, price: slPrice },
        ];
      }
      const previewDrawing: ChartDrawing = {
        id: '__draft__',
        symbol: '',
        timeframe: '',
        toolType: draft.tool,
        points: draftPoints,
        color: draftColor,
        lineStyle: draftLineStyle,
        fibLevels: [0, 0.236, 0.382, 0.5, 0.62, 0.71, 0.786, 1],
        profitColor: isRrDraft ? (posDefaults?.profitColor ?? '#2962FF') : undefined,
        stopColor: isRrDraft ? (posDefaults?.stopColor ?? '#787B86') : undefined,
        accountSize: isRrDraft ? (posDefaults?.accountSize ?? 5000) : undefined,
        riskPct: isRrDraft ? (posDefaults?.riskPct ?? 1) : undefined,
        label: draft.tool === 'text' ? 'Note' : undefined,
        visible: true,
        locked: false,
        updatedAt: '',
      };
      drawSingleObject(ctx, mapper, previewDrawing, true);
    }
  }

  // 4. Render Smart Magnet Glowing Ring Snap Reticle
  if (snapIndicator) {
    const isPivot = Boolean(snapIndicator.isLocalPivot);
    const ringColor = isPivot ? '#00e0ff' : '#10b981';
    const haloColor = isPivot ? 'rgba(0, 224, 255, 0.22)' : 'rgba(16, 185, 129, 0.22)';
    const textColor = isPivot ? '#67e8f9' : '#6ee7b7';

    ctx.save();
    // Outer translucent glow halo
    ctx.fillStyle = haloColor;
    ctx.beginPath();
    ctx.arc(snapIndicator.x, snapIndicator.y, isPivot ? 13 : 11, 0, Math.PI * 2);
    ctx.fill();

    // Glowing crisp ring
    ctx.shadowColor = ringColor;
    ctx.shadowBlur = 12;
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(snapIndicator.x, snapIndicator.y, isPivot ? 8.5 : 7.5, 0, Math.PI * 2);
    ctx.stroke();

    // Bright center anchor dot
    ctx.shadowBlur = 6;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(snapIndicator.x, snapIndicator.y, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    const tagText = snapIndicator.label ?? snapIndicator.tag;
    const badge = `${tagText} ${formatPrice(snapIndicator.price, priceScale)}`;
    ctx.font = `700 9.5px ${SENTINEL_HUD_FONT}`;
    const tw = ctx.measureText(badge).width;
    const bx = Math.min(width - tw - 12, snapIndicator.x + 13);
    const by = Math.max(18, snapIndicator.y - 11);
    ctx.fillStyle = 'rgba(7, 9, 14, 0.94)';
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = 1;
    ctx.fillRect(bx, by - 12, tw + 8, 15);
    ctx.strokeRect(bx + 0.5, by - 11.5, tw + 7, 14);
    ctx.fillStyle = textColor;
    ctx.fillText(badge, bx + 4, by - 2);
    ctx.restore();
  }

  // 5. Render Brand Signature Hologram in Bottom-Left of Main Candle Pane (clear of bottom-right controls)
  if (width >= 140 && height >= 48) {
    ctx.save();
    ctx.font = `600 10px ${SENTINEL_HUD_FONT}`;
    ctx.fillStyle = 'rgba(186, 200, 224, 0.72)';
    ctx.shadowColor = 'rgba(129, 140, 248, 0.25)';
    ctx.shadowBlur = 4;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('® Gani Trades', 10, height - 10);
    ctx.restore();
  }

  // 6. Render Mobile Long-Press Crosshair Lines
  if (mobileCrosshair) {
    renderMobileCrosshair(ctx, mapper, mobileCrosshair);
  }
}

function drawAnchor(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  ctx.save();
  ctx.fillStyle = '#07090e';
  ctx.strokeStyle = color || '#2962FF';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawRoundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawPositionSquareHandle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  borderColor = '#2962FF'
): void {
  ctx.save();
  const size = 13;
  const half = size / 2;
  ctx.fillStyle = '#07090e';
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 2.5;
  drawRoundRectPath(ctx, x - half, y - half, size, size, 3.5);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawPositionCircleHandle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  borderColor = '#2962FF'
): void {
  ctx.save();
  ctx.fillStyle = '#07090e';
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(x, y, 6.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function formatCompactBalance(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Number(value.toFixed(2));
  if (Math.abs(rounded - Math.round(rounded)) < 1e-6) {
    return String(Math.round(rounded));
  }
  return rounded.toFixed(2);
}

function formatPositionQty(qty: number): string {
  if (!Number.isFinite(qty) || qty <= 0) return '0';
  if (qty >= 1000) return qty.toFixed(3);
  if (qty >= 10) return qty.toFixed(3);
  if (qty >= 1) return qty.toFixed(3);
  return qty.toFixed(4);
}

function drawSingleObject(
  ctx: CanvasRenderingContext2D,
  mapper: CoordMapper,
  drawing: ChartDrawing,
  isSelected: boolean
): void {
  const { width, height, priceScale, timeToX, priceToY } = mapper;
  const pts = drawing.points;
  if (pts.length === 0) return;

  ctx.save();
  const color = drawing.color || '#3b82f6';
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = isSelected ? 2 : 1.5;
  ctx.font = '500 11px "JetBrains Mono", monospace';

  if (drawing.toolType === 'hline') {
    const y = priceToY(pts[0].price);
    if (y === null) {
      ctx.restore();
      return;
    }
    ctx.setLineDash(
      drawing.lineStyle === 'dashed'
        ? [6, 4]
        : drawing.lineStyle === 'dotted'
          ? [2, 3]
          : []
    );
    ctx.beginPath();
    ctx.moveTo(0, Math.round(y) + 0.5);
    ctx.lineTo(width, Math.round(y) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);

    const text = `${drawing.label ? `${drawing.label} · ` : ''}${formatPrice(pts[0].price, priceScale)}`;
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = color;
    ctx.fillRect(width - tw - 14, y - 16, tw + 10, 16);
    ctx.fillStyle = '#0b0e14';
    ctx.fillText(text, width - tw - 9, y - 4);
    if (isSelected) {
      const hx = timeToX(pts[0].time) ?? width * 0.5;
      drawAnchor(ctx, Math.max(12, Math.min(width - 12, hx)), y, color);
    }
    ctx.restore();
    return;
  }

  if (drawing.toolType === 'vline') {
    const x = timeToX(pts[0].time);
    if (x === null) {
      ctx.restore();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, 0);
    ctx.lineTo(Math.round(x) + 0.5, height);
    ctx.stroke();
    if (isSelected) drawAnchor(ctx, x, height * 0.5, color);
    ctx.restore();
    return;
  }

  if (drawing.toolType === 'text') {
    const x = timeToX(pts[0].time);
    const y = priceToY(pts[0].price);
    if (x === null || y === null) {
      ctx.restore();
      return;
    }
    const text = drawing.label?.trim() || 'Chart Note';
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = 'rgba(17, 22, 31, 0.92)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.fillRect(x, y - 22, tw + 14, 22);
    ctx.strokeRect(x + 0.5, y - 21.5, tw + 13, 21);
    ctx.fillStyle = '#e6edf3';
    ctx.fillText(text, x + 7, y - 7);
    if (isSelected) drawAnchor(ctx, x, y, color);
    ctx.restore();
    return;
  }

  if (pts.length < 2) {
    ctx.restore();
    return;
  }

  const x1 = timeToX(pts[0].time);
  const y1 = priceToY(pts[0].price);
  const x2 = timeToX(pts[1].time);
  const y2 = priceToY(pts[1].price);
  if (x1 === null || y1 === null || x2 === null || y2 === null) {
    ctx.restore();
    return;
  }

  if (drawing.toolType === 'trendline') {
    ctx.setLineDash(
      drawing.lineStyle === 'dashed'
        ? [6, 4]
        : drawing.lineStyle === 'dotted'
          ? [2, 3]
          : []
    );
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);
    if (isSelected) {
      drawAnchor(ctx, x1, y1, color);
      drawAnchor(ctx, x2, y2, color);
    }
  } else if (drawing.toolType === 'ray') {
    const dx = x2 - x1;
    const dy = y2 - y1;
    let endX = x2;
    let endY = y2;
    if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
      const scale = (Math.max(width, height) * 3) / Math.hypot(dx, dy);
      endX = x1 + dx * scale;
      endY = y1 + dy * scale;
    }
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(endX, endY);
    ctx.stroke();
    if (isSelected) {
      drawAnchor(ctx, x1, y1, color);
      drawAnchor(ctx, x2, y2, color);
    }
  } else if (drawing.toolType === 'rect') {
    const left = Math.min(x1, x2);
    const top = Math.min(y1, y2);
    const w = Math.abs(x2 - x1);
    const h = Math.abs(y2 - y1);
    ctx.fillStyle = hexToRgba(color, 0.14);
    ctx.fillRect(left, top, w, h);
    ctx.strokeRect(left + 0.5, top + 0.5, w, h);
    if (drawing.label) {
      ctx.fillStyle = color;
      ctx.fillText(drawing.label, left + 6, top + 14);
    }
    if (isSelected) {
      drawAnchor(ctx, x1, y1, color);
      drawAnchor(ctx, x2, y2, color);
    }
  } else if (drawing.toolType === 'fib') {
    const levels =
      drawing.fibLevels && drawing.fibLevels.length > 0
        ? drawing.fibLevels
        : [0, 0.236, 0.382, 0.5, 0.62, 0.71, 0.786, 1];
    const left = Math.min(x1, x2);
    const right = Math.max(x1, x2);
    const diff = pts[0].price - pts[1].price;

    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = hexToRgba(color, 0.5);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);

    const goldenHighlight = new Set([0.5, 0.62, 0.71]);
    for (let i = 0; i < levels.length; i += 1) {
      const lv = levels[i];
      const levelPrice = pts[1].price + diff * lv;
      const ly = priceToY(levelPrice);
      if (ly === null) continue;

      const isKey = goldenHighlight.has(lv);
      const lineColor = isKey ? '#00e0ff' : color;

      if (i > 0) {
        const prevPrice = pts[1].price + diff * levels[i - 1];
        const prevY = priceToY(prevPrice);
        if (prevY !== null) {
          ctx.fillStyle = hexToRgba(lineColor, isKey ? 0.11 : 0.05);
          ctx.fillRect(left, Math.min(prevY, ly), Math.max(40, right - left), Math.abs(ly - prevY));
        }
      }

      ctx.strokeStyle = hexToRgba(lineColor, isKey ? 0.9 : 0.65);
      ctx.lineWidth = isKey ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(left, Math.round(ly) + 0.5);
      ctx.lineTo(Math.max(right, left + 80), Math.round(ly) + 0.5);
      ctx.stroke();

      ctx.fillStyle = lineColor;
      ctx.fillText(`${lv} (${formatPrice(levelPrice, priceScale)})`, left + 4, ly - 3);
    }
    if (isSelected) {
      drawAnchor(ctx, x1, y1, color);
      drawAnchor(ctx, x2, y2, color);
    }
  } else if (drawing.toolType === 'long_rr' || drawing.toolType === 'short_rr') {
    const isLong = drawing.toolType === 'long_rr';
    const entry = pts[0].price;
    const target = pts[1].price;
    const stop =
      pts[2]?.price ??
      (isLong
        ? entry - Math.abs(target - entry) * 0.5
        : entry + Math.abs(entry - target) * 0.5);

    const yEntry = priceToY(entry);
    const yTarget = priceToY(target);
    const yStop = priceToY(stop);
    if (yEntry === null || yTarget === null || yStop === null) {
      ctx.restore();
      return;
    }

    const xLeft = Math.min(x1, x2);
    const boxW = Math.max(48, Math.abs(x2 - x1));
    const xRight = xLeft + boxW;
    const centerX = xLeft + boxW / 2;

    const profitHex = drawing.profitColor || '#2962FF';
    const stopHex = drawing.stopColor || '#787B86';

    const targetTop = Math.min(yEntry, yTarget);
    const targetH = Math.max(1, Math.abs(yTarget - yEntry));
    const stopTop = Math.min(yEntry, yStop);
    const stopH = Math.max(1, Math.abs(yStop - yEntry));

    // Profit / Target Zone (dark translucent navy-blue)
    ctx.fillStyle = hexToRgba(profitHex, 0.16);
    ctx.fillRect(xLeft, targetTop, boxW, targetH);

    // Risk / Stop Zone (dark translucent charcoal-grey)
    ctx.fillStyle = hexToRgba(stopHex, 0.18);
    ctx.fillRect(xLeft, stopTop, boxW, stopH);

    // Subtle dashed diagonal connector inside position
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(xLeft, yEntry);
    ctx.lineTo(xRight, yTarget);
    ctx.stroke();
    ctx.restore();

    // Thin, crisp horizontal Entry divider line
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.72)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(xLeft, Math.round(yEntry) + 0.5);
    ctx.lineTo(xRight, Math.round(yEntry) + 0.5);
    ctx.stroke();

    // Position math (matches exact TradingView layout)
    const accountSize = drawing.accountSize && drawing.accountSize > 0 ? drawing.accountSize : 5000;
    const riskPctSetting = drawing.riskPct && drawing.riskPct > 0 ? drawing.riskPct : 1;
    const riskUsd = accountSize * (riskPctSetting / 100);

    const rewardDist = Math.abs(target - entry);
    const riskDist = Math.max(1e-9, Math.abs(entry - stop));
    const rr = rewardDist / riskDist;
    const rewardPct = (rewardDist / Math.max(1e-9, entry)) * 100;
    const riskPct = (riskDist / Math.max(1e-9, entry)) * 100;

    const tick = Math.max(1e-9, mapper.tickSize ?? Math.pow(10, -priceScale));
    const targetTicks = Math.round(rewardDist / tick);
    const stopTicks = Math.round(riskDist / tick);

    const qty = riskUsd / riskDist;
    const profitUsd = qty * rewardDist;
    const targetBalance = accountSize + profitUsd;
    const stopBalance = Math.max(0, accountSize - riskUsd);

    const livePx =
      mapper.livePrice !== null && mapper.livePrice !== undefined && Number.isFinite(mapper.livePrice)
        ? mapper.livePrice
        : null;
    const openDelta = livePx !== null ? (isLong ? livePx - entry : entry - livePx) : 0;
    const openDeltaStr = `${openDelta < 0 ? '-' : ''}${formatPrice(Math.abs(openDelta), priceScale)}`;

    // 1. Target Badge (above Target zone for Long, below Target zone for Short)
    const targetText = `${formatPrice(rewardDist, priceScale)} (${rewardPct.toFixed(3)}%) ${targetTicks} ${formatCompactBalance(targetBalance)}`;
    ctx.font = '600 11px "Inter", "JetBrains Mono", sans-serif';
    const targetTextW = ctx.measureText(targetText).width;
    const targetPillW = targetTextW + 16;
    const targetPillH = 22;
    const targetPillX = Math.max(4, Math.min(width - targetPillW - 4, centerX - targetPillW / 2));
    const targetPillY = isLong
      ? Math.max(4, Math.min(height - targetPillH - 4, yTarget - targetPillH - 12))
      : Math.max(4, Math.min(height - targetPillH - 4, yTarget + 12));

    ctx.fillStyle = profitHex;
    drawRoundRectPath(ctx, targetPillX, targetPillY, targetPillW, targetPillH, 4);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(targetText, targetPillX + targetPillW / 2, targetPillY + targetPillH / 2 + 0.5);

    // 2. Stop Badge (below Stop zone for Long, above Stop zone for Short)
    const stopText = `${formatPrice(riskDist, priceScale)} (${riskPct.toFixed(3)}%) ${stopTicks} ${formatCompactBalance(stopBalance)}`;
    const stopTextW = ctx.measureText(stopText).width;
    const stopPillW = stopTextW + 16;
    const stopPillH = 22;
    const stopPillX = Math.max(4, Math.min(width - stopPillW - 4, centerX - stopPillW / 2));
    const stopPillY = isLong
      ? Math.max(4, Math.min(height - stopPillH - 4, yStop + 12))
      : Math.max(4, Math.min(height - stopPillH - 4, yStop - stopPillH - 12));

    ctx.fillStyle = stopHex;
    drawRoundRectPath(ctx, stopPillX, stopPillY, stopPillW, stopPillH, 4);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(stopText, stopPillX + stopPillW / 2, stopPillY + stopPillH / 2 + 0.5);

    // 3. Center Entry / R:R Badge (centered on/just above Entry line)
    const line1 = `${openDeltaStr} ~ ${formatPositionQty(qty)}`;
    const line2 = rr.toFixed(2);
    const line1W = ctx.measureText(line1).width;
    const line2W = ctx.measureText(line2).width;
    const entryBoxW = Math.max(line1W, line2W) + 20;
    const entryBoxH = 38;
    const entryBoxX = Math.max(4, Math.min(width - entryBoxW - 4, centerX - entryBoxW / 2));
    const entryBoxY = isLong
      ? Math.max(4, Math.min(height - entryBoxH - 4, yEntry - entryBoxH - 8))
      : Math.max(4, Math.min(height - entryBoxH - 4, yEntry + 8));

    ctx.fillStyle = profitHex;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1;
    drawRoundRectPath(ctx, entryBoxX, entryBoxY, entryBoxW, entryBoxH, 5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.fillText(line1, entryBoxX + entryBoxW / 2, entryBoxY + 12);
    ctx.fillText(line2, entryBoxX + entryBoxW / 2, entryBoxY + 27);

    // Reset text alignment for subsequent drawings
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // 4. Four hollow #2962FF handles when selected (matching reference image)
    if (isSelected) {
      drawPositionSquareHandle(ctx, xLeft, yTarget, '#2962FF');
      drawPositionSquareHandle(ctx, xLeft, yStop, '#2962FF');
      drawPositionCircleHandle(ctx, xLeft, yEntry, '#2962FF');
      drawPositionSquareHandle(ctx, xRight, yEntry, '#2962FF');
    }
  }

  ctx.restore();
}

function drawMeasureOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CoordMapper,
  p1: DrawingPoint,
  p2: DrawingPoint
): void {
  const { timeToX, priceToY, priceScale } = mapper;
  const x1 = timeToX(p1.time);
  const y1 = priceToY(p1.price);
  const x2 = timeToX(p2.time);
  const y2 = priceToY(p2.price);
  if (x1 === null || y1 === null || x2 === null || y2 === null) return;

  const delta = p2.price - p1.price;
  const pct = p1.price !== 0 ? (delta / p1.price) * 100 : 0;
  const durationMin = Math.round(Math.abs(p2.time - p1.time) / 60);
  const positive = delta >= 0;
  const accent = positive ? '#22c55e' : '#ef4444';

  ctx.save();
  ctx.fillStyle = hexToRgba(accent, 0.14);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1;
  ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
  ctx.strokeRect(
    Math.min(x1, x2) + 0.5,
    Math.min(y1, y2) + 0.5,
    Math.abs(x2 - x1),
    Math.abs(y2 - y1)
  );

  const label = `${positive ? '+' : ''}${formatPrice(delta, priceScale)} (${positive ? '+' : ''}${pct.toFixed(2)}%) · ${durationMin}m`;
  ctx.font = '600 11px "JetBrains Mono", monospace';
  const tw = ctx.measureText(label).width;
  const cx = (x1 + x2) / 2 - tw / 2;
  const cy = Math.min(y1, y2) - 8;

  ctx.fillStyle = accent;
  ctx.fillRect(cx - 6, cy - 14, tw + 12, 18);
  ctx.fillStyle = '#0b0e14';
  ctx.fillText(label, cx, cy - 1);
  ctx.restore();
}
