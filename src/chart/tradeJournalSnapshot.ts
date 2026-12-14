import type { BybitInterval, BybitKline } from '../../shared/types';
import { fetchKlines } from '../lib/api';

const INTERVAL_MS: Record<BybitInterval, number> = {
  '1': 60_000,
  '3': 180_000,
  '5': 300_000,
  '15': 900_000,
  '30': 1_800_000,
  '60': 3_600_000,
  '120': 7_200_000,
  '240': 14_400_000,
  '360': 21_600_000,
  '720': 43_200_000,
  D: 86_400_000,
  W: 604_800_000,
  M: 2_592_000_000,
};

const INTERVAL_SHORT_LABEL: Record<BybitInterval, string> = {
  '1': '1m',
  '3': '3m',
  '5': '5m',
  '15': '15m',
  '30': '30m',
  '60': '1H',
  '120': '2H',
  '240': '4H',
  '360': '6H',
  '720': '12H',
  D: '1D',
  W: '1W',
  M: '1M',
};

export interface TradeSnapshotParams {
  symbol: string;
  side: string;
  entryPrice: number;
  exitPrice: number;
  stopLoss?: number | null;
  takeProfit?: number | null;
  pnlUsdt: number;
  pnlPct: number;
  openedAtMs: number;
  closedAtMs: number;
  accountName: string;
  setupType?: string;
  timeframeOverride?: BybitInterval;
}

export function chooseTradeSnapshotInterval(
  openedAtMs: number,
  closedAtMs: number
): BybitInterval {
  const durationMs = Math.max(60_000, closedAtMs - openedAtMs);
  if (durationMs <= 30 * 60_000) return '1';
  if (durationMs <= 3 * 3_600_000) return '5';
  if (durationMs <= 12 * 3_600_000) return '15';
  if (durationMs <= 48 * 3_600_000) return '60';
  if (durationMs <= 10 * 86_400_000) return '240';
  return 'D';
}

function formatSmartPrice(price: number): string {
  if (!Number.isFinite(price)) return '—';
  const abs = Math.abs(price);
  if (abs === 0) return '0.00';
  if (abs >= 10_000) return price.toFixed(1);
  if (abs >= 1_000) return price.toFixed(2);
  if (abs >= 10) return price.toFixed(3);
  if (abs >= 1) return price.toFixed(4);
  if (abs >= 0.01) return price.toFixed(5);
  return price.toFixed(6);
}

function formatAxisTimeUtc(sec: number, showDate: boolean): string {
  const d = new Date(sec * 1000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return showDate ? `${mm}/${dd} ${hh}:${min}` : `${hh}:${min}`;
}

function formatUtcStamp(ms: number): string {
  const d = new Date(ms);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min} UTC`;
}

function findNearestBarIndex(klines: BybitKline[], targetSec: number): number {
  if (klines.length === 0) return 0;
  let bestIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < klines.length; i += 1) {
    const diff = Math.abs(klines[i].time - targetSec);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawPriceTag(
  ctx: CanvasRenderingContext2D,
  plotRight: number,
  axisWidth: number,
  y: number,
  text: string,
  bgColor: string,
  textColor = '#ffffff'
) {
  const tagH = 18;
  const clampedY = Math.max(46, Math.min(430, y));
  ctx.fillStyle = bgColor;
  drawRoundedRect(ctx, plotRight + 2, clampedY - tagH / 2, axisWidth - 4, tagH, 3);
  ctx.fill();
  ctx.fillStyle = textColor;
  ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, plotRight + 6, clampedY + 0.5);
}

function renderCandlestickCanvas(
  klines: BybitKline[],
  meta: {
    symbol: string;
    interval: BybitInterval;
    trade?: TradeSnapshotParams;
  }
): string | null {
  if (typeof document === 'undefined' || klines.length === 0) return null;

  const width = 880;
  const height = 480;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const padTop = 48;
  const padBottom = 32;
  const padLeft = 12;
  const axisWidth = 78;
  const plotLeft = padLeft;
  const plotRight = width - axisWidth;
  const plotTop = padTop;
  const plotBottom = height - padBottom;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;

  // Background
  ctx.fillStyle = '#0b0e14';
  ctx.fillRect(0, 0, width, height);

  // Header strip
  ctx.fillStyle = '#0f141e';
  ctx.fillRect(0, 0, width, padTop - 4);
  ctx.strokeStyle = '#1d2433';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, padTop - 4);
  ctx.lineTo(width, padTop - 4);
  ctx.stroke();

  // Compute vertical price range including trade levels
  let minP = Infinity;
  let maxP = -Infinity;
  for (const k of klines) {
    if (k.low < minP) minP = k.low;
    if (k.high > maxP) maxP = k.high;
  }
  const trade = meta.trade;
  if (trade) {
    if (Number.isFinite(trade.entryPrice) && trade.entryPrice > 0) {
      minP = Math.min(minP, trade.entryPrice);
      maxP = Math.max(maxP, trade.entryPrice);
    }
    if (Number.isFinite(trade.exitPrice) && trade.exitPrice > 0) {
      minP = Math.min(minP, trade.exitPrice);
      maxP = Math.max(maxP, trade.exitPrice);
    }
    if (typeof trade.stopLoss === 'number' && Number.isFinite(trade.stopLoss) && trade.stopLoss > 0) {
      minP = Math.min(minP, trade.stopLoss);
      maxP = Math.max(maxP, trade.stopLoss);
    }
    if (
      typeof trade.takeProfit === 'number' &&
      Number.isFinite(trade.takeProfit) &&
      trade.takeProfit > 0
    ) {
      minP = Math.min(minP, trade.takeProfit);
      maxP = Math.max(maxP, trade.takeProfit);
    }
  }
  if (!Number.isFinite(minP) || !Number.isFinite(maxP)) return null;
  const rawRange = maxP - minP;
  const padRange = rawRange > 0 ? rawRange * 0.1 : Math.max(maxP * 0.01, 1e-6);
  const viewMin = minP - padRange;
  const viewMax = maxP + padRange;
  const viewSpan = Math.max(viewMax - viewMin, 1e-9);

  const priceToY = (p: number) => plotTop + ((viewMax - p) / viewSpan) * plotH;
  const count = klines.length;
  const slotW = plotW / Math.max(1, count);
  const indexToX = (idx: number) => plotLeft + (idx + 0.5) * slotW;

  // Grid lines & right axis prices
  const gridSteps = 5;
  ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (let g = 0; g <= gridSteps; g += 1) {
    const frac = g / gridSteps;
    const y = plotTop + frac * plotH;
    const price = viewMax - frac * viewSpan;
    ctx.strokeStyle = '#151b26';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotLeft, Math.round(y) + 0.5);
    ctx.lineTo(plotRight, Math.round(y) + 0.5);
    ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.fillText(formatSmartPrice(price), plotRight + 6, y);
  }

  // Right price axis separator & bottom time separator
  ctx.strokeStyle = '#1e2636';
  ctx.beginPath();
  ctx.moveTo(plotRight + 0.5, plotTop - 4);
  ctx.lineTo(plotRight + 0.5, plotBottom);
  ctx.moveTo(0, plotBottom + 0.5);
  ctx.lineTo(width, plotBottom + 0.5);
  ctx.stroke();

  // Optional shaded trade span behind candles
  let entryIdx = -1;
  let exitIdx = -1;
  if (trade) {
    entryIdx = findNearestBarIndex(klines, Math.floor(trade.openedAtMs / 1000));
    exitIdx = findNearestBarIndex(klines, Math.floor(trade.closedAtMs / 1000));
    const x1 = indexToX(Math.min(entryIdx, exitIdx)) - slotW * 0.45;
    const x2 = indexToX(Math.max(entryIdx, exitIdx)) + slotW * 0.45;
    const isWin = trade.pnlUsdt >= 0;
    ctx.fillStyle = isWin ? 'rgba(16, 185, 129, 0.08)' : 'rgba(244, 63, 94, 0.08)';
    ctx.fillRect(
      Math.max(plotLeft, x1),
      plotTop,
      Math.min(plotRight, x2) - Math.max(plotLeft, x1),
      plotH
    );

    // Highlight entry→exit price box
    const yEntry = priceToY(trade.entryPrice);
    const yExit = priceToY(trade.exitPrice);
    ctx.fillStyle = isWin ? 'rgba(16, 185, 129, 0.14)' : 'rgba(244, 63, 94, 0.14)';
    ctx.fillRect(
      Math.max(plotLeft, x1),
      Math.min(yEntry, yExit),
      Math.max(4, Math.min(plotRight, x2) - Math.max(plotLeft, x1)),
      Math.max(2, Math.abs(yExit - yEntry))
    );
  }

  // Draw candlesticks
  const bodyW = Math.max(2, Math.min(10, slotW * 0.68));
  for (let i = 0; i < count; i += 1) {
    const k = klines[i];
    const x = indexToX(i);
    const isBull = k.close >= k.open;
    const color = isBull ? '#089981' : '#f23645';

    const yH = priceToY(k.high);
    const yL = priceToY(k.low);
    const yO = priceToY(k.open);
    const yC = priceToY(k.close);

    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, yH);
    ctx.lineTo(Math.round(x) + 0.5, yL);
    ctx.stroke();

    const bodyTop = Math.min(yO, yC);
    const bodyHeight = Math.max(1.2, Math.abs(yC - yO));
    ctx.fillStyle = color;
    ctx.fillRect(x - bodyW / 2, bodyTop, bodyW, bodyHeight);
  }

  // Trade level lines, markers & price tags
  if (trade) {
    const isLong = trade.side.toLowerCase() === 'buy' || trade.side.toLowerCase() === 'long';
    const isWin = trade.pnlUsdt >= 0;

    // Optional SL / TP lines
    if (typeof trade.stopLoss === 'number' && Number.isFinite(trade.stopLoss) && trade.stopLoss > 0) {
      const ySl = priceToY(trade.stopLoss);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(244, 63, 94, 0.65)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(plotLeft, ySl);
      ctx.lineTo(plotRight, ySl);
      ctx.stroke();
      ctx.restore();
      drawPriceTag(ctx, plotRight, axisWidth, ySl, formatSmartPrice(trade.stopLoss), '#be123c');
    }

    if (
      typeof trade.takeProfit === 'number' &&
      Number.isFinite(trade.takeProfit) &&
      trade.takeProfit > 0
    ) {
      const yTp = priceToY(trade.takeProfit);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.65)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(plotLeft, yTp);
      ctx.lineTo(plotRight, yTp);
      ctx.stroke();
      ctx.restore();
      drawPriceTag(ctx, plotRight, axisWidth, yTp, formatSmartPrice(trade.takeProfit), '#047857');
    }

    // Entry line
    const yEntry = priceToY(trade.entryPrice);
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(plotLeft, yEntry);
    ctx.lineTo(plotRight, yEntry);
    ctx.stroke();
    ctx.restore();

    // Exit line
    const yExit = priceToY(trade.exitPrice);
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = isWin ? '#10b981' : '#f43f5e';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(plotLeft, yExit);
    ctx.lineTo(plotRight, yExit);
    ctx.stroke();
    ctx.restore();

    // Connecting line between entry & exit point
    const xEntry = indexToX(entryIdx);
    const xExit = indexToX(exitIdx);
    ctx.strokeStyle = isWin ? '#34d399' : '#fb7185';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(xEntry, yEntry);
    ctx.lineTo(xExit, yExit);
    ctx.stroke();

    // Entry triangle marker
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    if (isLong) {
      ctx.moveTo(xEntry, yEntry - 6);
      ctx.lineTo(xEntry - 6, yEntry + 5);
      ctx.lineTo(xEntry + 6, yEntry + 5);
    } else {
      ctx.moveTo(xEntry, yEntry + 6);
      ctx.lineTo(xEntry - 6, yEntry - 5);
      ctx.lineTo(xEntry + 6, yEntry - 5);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#0b0e14';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Entry badge label
    ctx.font = '700 9px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#38bdf8';
    ctx.textAlign = 'center';
    ctx.textBaseline = isLong ? 'top' : 'bottom';
    ctx.fillText('ENTRY', xEntry, isLong ? yEntry + 8 : yEntry - 8);

    // Exit diamond marker
    ctx.fillStyle = isWin ? '#10b981' : '#f43f5e';
    ctx.beginPath();
    ctx.moveTo(xExit, yExit - 6);
    ctx.lineTo(xExit + 6, yExit);
    ctx.lineTo(xExit, yExit + 6);
    ctx.lineTo(xExit - 6, yExit);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#0b0e14';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = isWin ? '#34d399' : '#fb7185';
    ctx.textAlign = 'center';
    ctx.textBaseline = isLong ? 'bottom' : 'top';
    ctx.fillText('EXIT', xExit, isLong ? yExit - 9 : yExit + 9);

    // Price tags on right axis
    drawPriceTag(ctx, plotRight, axisWidth, yEntry, formatSmartPrice(trade.entryPrice), '#0284c7');
    drawPriceTag(
      ctx,
      plotRight,
      axisWidth,
      yExit,
      formatSmartPrice(trade.exitPrice),
      isWin ? '#059669' : '#e11d48'
    );
  } else {
    const lastClose = klines[klines.length - 1].close;
    const yLast = priceToY(lastClose);
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotLeft, yLast);
    ctx.lineTo(plotRight, yLast);
    ctx.stroke();
    ctx.restore();
    drawPriceTag(ctx, plotRight, axisWidth, yLast, formatSmartPrice(lastClose), '#0284c7');
  }

  // Bottom UTC time labels
  const showDate = klines[count - 1].time - klines[0].time > 86_400;
  const labelEvery = Math.max(1, Math.floor(count / 6));
  ctx.fillStyle = '#64748b';
  ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = Math.floor(labelEvery / 2); i < count; i += labelEvery) {
    const x = indexToX(i);
    if (x < plotLeft + 26 || x > plotRight - 26) continue;
    ctx.fillText(formatAxisTimeUtc(klines[i].time, showDate), x, plotBottom + 16);
  }

  // Header text HUD (strictly bound to meta.symbol)
  const tfText = INTERVAL_SHORT_LABEL[meta.interval] ?? meta.interval;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = '#f8fafc';
  const symTitle = `${meta.symbol} · ${tfText}`;
  ctx.fillText(symTitle, 14, 22);

  let cursorX = 14 + ctx.measureText(symTitle).width + 12;

  if (trade) {
    const isLong = trade.side.toLowerCase() === 'buy' || trade.side.toLowerCase() === 'long';
    const isWin = trade.pnlUsdt >= 0;

    // Account badge
    const acctText = trade.accountName.toUpperCase();
    ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    const acctW = ctx.measureText(acctText).width + 14;
    ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
    drawRoundedRect(ctx, cursorX, 12, acctW, 20, 4);
    ctx.fill();
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(acctText, cursorX + 7, 22.5);
    cursorX += acctW + 8;

    // Side badge
    const sideText = isLong ? 'LONG' : 'SHORT';
    const sideW = ctx.measureText(sideText).width + 14;
    ctx.fillStyle = isLong ? 'rgba(16, 185, 129, 0.18)' : 'rgba(244, 63, 94, 0.18)';
    drawRoundedRect(ctx, cursorX, 12, sideW, 20, 4);
    ctx.fill();
    ctx.fillStyle = isLong ? '#34d399' : '#fb7185';
    ctx.fillText(sideText, cursorX + 7, 22.5);
    cursorX += sideW + 8;

    // PnL badge
    const pnlSign = isWin ? '+' : '';
    const pnlText = `${pnlSign}$${trade.pnlUsdt.toFixed(2)} (${pnlSign}${trade.pnlPct.toFixed(2)}%)`;
    const pnlW = ctx.measureText(pnlText).width + 14;
    ctx.fillStyle = isWin ? 'rgba(16, 185, 129, 0.2)' : 'rgba(244, 63, 94, 0.2)';
    drawRoundedRect(ctx, cursorX, 12, pnlW, 20, 4);
    ctx.fill();
    ctx.fillStyle = isWin ? '#34d399' : '#fb7185';
    ctx.fillText(pnlText, cursorX + 7, 22.5);

    // Right-aligned timestamp span
    ctx.textAlign = 'right';
    ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(
      `${formatUtcStamp(trade.openedAtMs)} → ${formatUtcStamp(trade.closedAtMs)}`,
      width - 14,
      22.5
    );
  } else {
    ctx.textAlign = 'right';
    ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(formatUtcStamp(Date.now()), width - 14, 22.5);
  }

  return canvas.toDataURL('image/jpeg', 0.8);
}

/**
 * Fetches real Bybit klines strictly for `params.symbol` covering the full trade
 * `[openedAtMs, closedAtMs]` with pre/post context and renders a standalone dark-mode
 * candlestick chart snapshot. Never touches or switches the user's active chart.
 */
export async function renderTradeJournalSnapshot(params: TradeSnapshotParams): Promise<{
  snapshotDataUrl: string | null;
  interval: BybitInterval;
}> {
  const cleanSymbol = params.symbol.trim().toUpperCase();
  const openedAtMs = Math.min(params.openedAtMs, params.closedAtMs);
  const closedAtMs = Math.max(params.openedAtMs, params.closedAtMs);
  const interval = params.timeframeOverride ?? chooseTradeSnapshotInterval(openedAtMs, closedAtMs);
  const stepMs = INTERVAL_MS[interval] ?? 900_000;

  try {
    const postBars = 10;
    const now = Date.now();
    const desiredEnd = closedAtMs + postBars * stepMs;
    const useEnd = desiredEnd < now - stepMs ? desiredEnd : undefined;

    const res = await fetchKlines({
      symbol: cleanSymbol,
      interval,
      limit: 180,
      end: useEnd,
    });
    const all = (res.klines ?? []).slice().sort((a, b) => a.time - b.time);
    if (all.length === 0) {
      return { snapshotDataUrl: null, interval };
    }

    // Window around the trade: ~24 bars before entry, ~10 bars after exit
    const entrySec = Math.floor(openedAtMs / 1000);
    const exitSec = Math.floor(closedAtMs / 1000);
    const entryIdx = findNearestBarIndex(all, entrySec);
    const exitIdx = findNearestBarIndex(all, exitSec);
    const startIdx = Math.max(0, Math.min(entryIdx, exitIdx) - 24);
    const endIdx = Math.min(all.length - 1, Math.max(entryIdx, exitIdx) + 12);
    const minWindow = 42;
    let sliceStart = startIdx;
    let sliceEnd = endIdx;
    if (sliceEnd - sliceStart + 1 < minWindow) {
      sliceStart = Math.max(0, sliceEnd - minWindow + 1);
    }
    const windowed = all.slice(sliceStart, sliceEnd + 1);

    const snapshotDataUrl = renderCandlestickCanvas(windowed.length >= 6 ? windowed : all.slice(-60), {
      symbol: cleanSymbol,
      interval,
      trade: { ...params, symbol: cleanSymbol, openedAtMs, closedAtMs },
    });
    return { snapshotDataUrl, interval };
  } catch {
    return { snapshotDataUrl: null, interval };
  }
}

/**
 * Renders a standalone candlestick snapshot for any symbol/timeframe without hijacking
 * the user's active chart.
 */
export async function renderSymbolChartSnapshot(
  symbol: string,
  interval: BybitInterval
): Promise<string | null> {
  const cleanSymbol = symbol.trim().toUpperCase();
  try {
    const res = await fetchKlines({
      symbol: cleanSymbol,
      interval,
      limit: 80,
    });
    const klines = (res.klines ?? []).slice().sort((a, b) => a.time - b.time);
    if (klines.length === 0) return null;
    return renderCandlestickCanvas(klines, { symbol: cleanSymbol, interval });
  } catch {
    return null;
  }
}

/**
 * Ensures any captured or uploaded data-URL image fits comfortably inside Firestore
 * and SQLite document size limits by re-encoding oversized images to compressed JPEG.
 */
export async function compressSnapshotDataUrl(
  dataUrl: string | null | undefined,
  maxChars = 420_000
): Promise<string | null> {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  if (!dataUrl.startsWith('data:image/')) return null;
  if (dataUrl.length <= maxChars) return dataUrl;
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return dataUrl.length <= maxChars ? dataUrl : null;
  }

  return new Promise<string | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxW = 1080;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#0b0e14';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        for (const q of [0.78, 0.65, 0.52]) {
          const out = canvas.toDataURL('image/jpeg', q);
          if (out.length <= maxChars) {
            resolve(out);
            return;
          }
        }
        resolve(null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}
