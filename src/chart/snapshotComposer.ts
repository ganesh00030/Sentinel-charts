import type { BybitInterval, BybitPerpInstrument, BybitTicker, ChartSettings } from '../../shared/types';
import {
  formatPercent,
  formatPrice,
  INTERVAL_LABELS,
  resolveInstrumentPricePrecision,
} from '../lib/format';
import { getTimezoneOption } from '../lib/timezones';
import {
  computeTickerDayChange,
  computeTickerDayChangePcnt,
  formatPriceChange,
} from '../lib/watchlistSort';

export interface SentinelSnapshotMetadata {
  symbol: string;
  interval: BybitInterval;
  instrument?: BybitPerpInstrument;
  ticker?: BybitTicker;
  chartSettings: ChartSettings;
  authorName?: string;
  nowMs?: number;
  dpr?: number;
  brandIcon?: HTMLImageElement | null;
}

export interface SnapshotPairSummary {
  symbol: string;
  timeframeLabel: string;
  quoteCoin: string;
  contractLabel: string;
  priceText: string | null;
  changeText: string | null;
  isPositive: boolean | null;
}

export interface SnapshotLayoutMetrics {
  uiScale: number;
  padX: number;
  topMetaHeight: number;
  headerHeight: number;
  footerHeight: number;
  borderWidth: number;
  cardWidth: number;
  cardHeight: number;
  totalWidth: number;
  totalHeight: number;
  twoLineHeader: boolean;
}

export const SENTINEL_BRAND_TEXT = 'SENTINEL CHARTS';
export const SENTINEL_BRAND_FONT = '"Orbitron", "Chakra Petch", "Space Grotesk", sans-serif';
export const SENTINEL_HUD_FONT = '"Chakra Petch", "Space Grotesk", "Plus Jakarta Sans", sans-serif';
export const SENTINEL_MONO_FONT = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';

/**
 * Formats snapshot timestamp in TradingView/Sentinel style: e.g. `Dec 10, 2026 09:37 UTC+5:30`.
 */
export function formatSnapshotTimestamp(nowMs: number, timezoneId = 'UTC'): string {
  const safeMs = Number.isFinite(nowMs) && nowMs > 0 ? nowMs : Date.now();
  const opt = getTimezoneOption(timezoneId);
  const d = new Date(safeMs);
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: opt.id,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    const mon = get('month');
    const day = get('day');
    const year = get('year');
    const rawHour = get('hour');
    const hour = rawHour === '24' ? '00' : rawHour;
    const min = get('minute');
    if (mon && day && year && hour && min) {
      return `${mon} ${day}, ${year} ${hour}:${min} ${opt.utcTag}`;
    }
  } catch {
    // Fallback to UTC ISO string
  }
  const iso = d.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/**
 * Resolves pair, timeframe, quote currency badge (`USDT`), and formatted last price + 24h change
 * for the snapshot card header.
 */
export function buildSnapshotPairSummary(meta: {
  symbol: string;
  interval: BybitInterval;
  instrument?: BybitPerpInstrument;
  ticker?: BybitTicker;
  precisionSetting?: ChartSettings['symbol']['precision'];
}): SnapshotPairSummary {
  const symbol = (meta.symbol || 'BTCUSDT').trim().toUpperCase();
  const timeframeLabel = INTERVAL_LABELS[meta.interval] ?? meta.interval;
  const quoteCoin =
    meta.instrument?.quoteCoin?.trim().toUpperCase() ||
    (symbol.endsWith('USDT') ? 'USDT' : symbol.endsWith('USD') ? 'USD' : 'USDT');
  const contractLabel = `${symbol} Perpetual Contract · ${timeframeLabel} · Bybit`;

  const lastPrice = meta.ticker?.lastPrice;
  if (typeof lastPrice !== 'number' || !Number.isFinite(lastPrice) || lastPrice <= 0) {
    return {
      symbol,
      timeframeLabel,
      quoteCoin,
      contractLabel,
      priceText: null,
      changeText: null,
      isPositive: null,
    };
  }

  const { priceScale } = resolveInstrumentPricePrecision({
    activeInstrument: meta.instrument,
    symbol,
    precisionSetting: meta.precisionSetting,
  });
  const priceText = formatPrice(lastPrice, priceScale);
  const chg24h = computeTickerDayChange(meta.ticker);
  const pcnt = computeTickerDayChangePcnt(meta.ticker);
  const hasChange = typeof chg24h === 'number' && Number.isFinite(chg24h);
  const hasPcnt = typeof pcnt === 'number' && Number.isFinite(pcnt);

  let changeText: string | null = null;
  let isPositive: boolean | null = null;
  if (hasChange || hasPcnt) {
    const absSign = hasChange && chg24h! > 0 ? '+' : '';
    const chgFormatted = hasChange ? `${absSign}${formatPriceChange(chg24h, priceScale)}` : '';
    const pctFormatted = hasPcnt ? `(${formatPercent(pcnt)})` : '';
    changeText = [chgFormatted, pctFormatted].filter(Boolean).join(' ');
    isPositive = (hasChange ? chg24h! : pcnt!) >= 0;
  }

  return {
    symbol,
    timeframeLabel,
    quoteCoin,
    contractLabel,
    priceText,
    changeText,
    isPositive,
  };
}

/**
 * Computes responsive metrics for wrapping a chart canvas in a Sentinel snapshot frame.
 */
export function resolveSnapshotLayoutMetrics(
  chartWidthPx: number,
  chartHeightPx: number,
  dpr = 1,
  needsTwoLineHeader = false
): SnapshotLayoutMetrics {
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  // Normalize scale relative to the rendered pixel dimensions so mobile portrait and desktop both look crisp
  const inferredScale = Math.max(1, Math.min(3.5, safeDpr));
  const padX = Math.round(14 * inferredScale);
  const topMetaHeight = Math.round(46 * inferredScale);
  const headerHeight = Math.round((needsTwoLineHeader ? 46 : 34) * inferredScale);
  const footerHeight = Math.round(36 * inferredScale);
  const borderWidth = Math.max(1, Math.round(1 * inferredScale));
  const cardWidth = chartWidthPx + borderWidth * 2;
  const cardHeight = headerHeight + chartHeightPx + borderWidth * 2;
  const totalWidth = cardWidth + padX * 2;
  const totalHeight = topMetaHeight + cardHeight + footerHeight;

  return {
    uiScale: inferredScale,
    padX,
    topMetaHeight,
    headerHeight,
    footerHeight,
    borderWidth,
    cardWidth,
    cardHeight,
    totalWidth,
    totalHeight,
    twoLineHeader: needsTwoLineHeader,
  };
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawVectorSentinelMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number
): void {
  ctx.save();
  const grad = ctx.createLinearGradient(x, y, x + size, y + size);
  grad.addColorStop(0, '#00c8ff');
  grad.addColorStop(1, '#7a5cff');

  drawRoundedRectPath(ctx, x, y, size, size, size * 0.24);
  ctx.fillStyle = '#091122';
  ctx.fill();
  ctx.lineWidth = Math.max(1, size * 0.09);
  ctx.strokeStyle = grad;
  ctx.stroke();

  // Inner geometric Sentinel candle + pulse chevron
  const cx = x + size / 2;
  const cy = y + size / 2;
  ctx.strokeStyle = '#00e0ff';
  ctx.lineWidth = Math.max(1.2, size * 0.11);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - size * 0.22, cy + size * 0.14);
  ctx.lineTo(cx - size * 0.04, cy - size * 0.14);
  ctx.lineTo(cx + size * 0.09, cy + size * 0.05);
  ctx.lineTo(cx + size * 0.24, cy - size * 0.2);
  ctx.stroke();
  ctx.restore();
}

/**
 * Composites a Sentinel-themed TradingView-style snapshot card around the raw chart canvas:
 * - Top: `<author> created with Sentinel Charts` + formatted chart-timezone timestamp
 * - Framed Card Header: `<SYMBOL> Perpetual Contract · <TF> · Bybit`, live price & 24h change, and `USDT` badge
 * - Card Body: crisp chart image (candles, SMC, RSI, execution arrows, drawings)
 * - Footer: Sentinel emblem + small `SENTINEL CHARTS` wordmark in Sentinel theme font (`Orbitron`)
 */
export function composeSentinelSnapshotCanvas(
  chartCanvas: HTMLCanvasElement,
  meta: SentinelSnapshotMetadata
): HTMLCanvasElement | null {
  if (!chartCanvas || chartCanvas.width <= 0 || chartCanvas.height <= 0) {
    return null;
  }

  const dpr = meta.dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  const summary = buildSnapshotPairSummary({
    symbol: meta.symbol,
    interval: meta.interval,
    instrument: meta.instrument,
    ticker: meta.ticker,
    precisionSetting: meta.chartSettings.symbol.precision,
  });

  // Measure header line width first using an offscreen probe context so narrow phones cleanly wrap onto 2 lines
  const probeCanvas = document.createElement('canvas');
  const probeCtx = probeCanvas.getContext('2d');
  if (!probeCtx) return null;

  const baseMetrics = resolveSnapshotLayoutMetrics(chartCanvas.width, chartCanvas.height, dpr, false);
  const s = baseMetrics.uiScale;

  const headerContractFont = `600 ${Math.round(11.5 * s)}px ${SENTINEL_HUD_FONT}`;
  const headerPriceFont = `600 ${Math.round(11 * s)}px ${SENTINEL_MONO_FONT}`;
  const headerChangeFont = `500 ${Math.round(10.5 * s)}px ${SENTINEL_MONO_FONT}`;
  const badgeFont = `700 ${Math.round(10 * s)}px ${SENTINEL_MONO_FONT}`;

  probeCtx.font = badgeFont;
  const badgePaddingX = Math.round(8 * s);
  const badgeWidth = Math.ceil(probeCtx.measureText(summary.quoteCoin).width) + badgePaddingX * 2;

  probeCtx.font = headerContractFont;
  const contractWidth = probeCtx.measureText(summary.contractLabel).width;
  probeCtx.font = headerPriceFont;
  const priceWidth = summary.priceText ? probeCtx.measureText(summary.priceText).width + Math.round(9 * s) : 0;
  probeCtx.font = headerChangeFont;
  const changeWidth = summary.changeText
    ? probeCtx.measureText(summary.changeText).width + Math.round(7 * s)
    : 0;

  const innerHeaderWidth = chartCanvas.width - Math.round(24 * s);
  const availableLeftWidth = innerHeaderWidth - badgeWidth - Math.round(12 * s);
  const needsTwoLines =
    Boolean(summary.priceText || summary.changeText) &&
    contractWidth + priceWidth + changeWidth > availableLeftWidth;

  const metrics = resolveSnapshotLayoutMetrics(
    chartCanvas.width,
    chartCanvas.height,
    dpr,
    needsTwoLines
  );

  const out = document.createElement('canvas');
  out.width = metrics.totalWidth;
  out.height = metrics.totalHeight;
  const ctx = out.getContext('2d');
  if (!ctx) return null;

  // 1. Sentinel Obsidian Backdrop + Subtle Top Gradient Hairline
  const bgGrad = ctx.createLinearGradient(0, 0, 0, out.height);
  bgGrad.addColorStop(0, '#070b16');
  bgGrad.addColorStop(0.28, '#04060d');
  bgGrad.addColorStop(1, '#04060d');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, out.width, out.height);

  const topAccent = ctx.createLinearGradient(0, 0, out.width, 0);
  topAccent.addColorStop(0, 'rgba(0, 200, 255, 0.85)');
  topAccent.addColorStop(0.55, 'rgba(122, 92, 255, 0.72)');
  topAccent.addColorStop(1, 'rgba(0, 224, 255, 0.25)');
  ctx.fillStyle = topAccent;
  ctx.fillRect(0, 0, out.width, Math.max(2, Math.round(2 * s)));

  const cardX = metrics.padX;
  const cardY = metrics.topMetaHeight;

  // 2. Top Username + Timestamp Header (above the bordered chart frame)
  // Uses custom Firebase username when configured; never falls back to Gmail full name.
  const author = meta.authorName?.trim() || '';
  const line1Y = Math.round(18 * s);
  const line2Y = Math.round(35 * s);

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  let cursorX = cardX;
  if (author) {
    const createdPrefix = `${author} `;
    ctx.font = `600 ${Math.round(11 * s)}px ${SENTINEL_HUD_FONT}`;
    ctx.fillStyle = '#e6eefc';
    ctx.fillText(createdPrefix, cursorX, line1Y);
    cursorX += ctx.measureText(createdPrefix).width;

    const createdMid = 'created with ';
    ctx.font = `500 ${Math.round(11 * s)}px ${SENTINEL_HUD_FONT}`;
    ctx.fillStyle = '#93a7c8';
    ctx.fillText(createdMid, cursorX, line1Y);
    cursorX += ctx.measureText(createdMid).width;
  } else {
    const createdMid = 'Created with ';
    ctx.font = `500 ${Math.round(11 * s)}px ${SENTINEL_HUD_FONT}`;
    ctx.fillStyle = '#93a7c8';
    ctx.fillText(createdMid, cursorX, line1Y);
    cursorX += ctx.measureText(createdMid).width;
  }

  ctx.font = `700 ${Math.round(10.5 * s)}px ${SENTINEL_BRAND_FONT}`;
  ctx.fillStyle = '#00e0ff';
  ctx.fillText('Sentinel Charts', cursorX, line1Y);

  const timestampText = formatSnapshotTimestamp(
    meta.nowMs ?? Date.now(),
    meta.chartSettings.symbol.timezone || 'UTC'
  );
  ctx.font = `500 ${Math.round(10.5 * s)}px ${SENTINEL_MONO_FONT}`;
  ctx.fillStyle = '#93a7c8';
  ctx.fillText(timestampText, cardX, line2Y);
  ctx.restore();

  // 3. Framed Chart Card Container (Sentinel dark card + rounded border)
  const cardRadius = Math.round(6 * s);
  const innerX = cardX + metrics.borderWidth;
  const innerY = cardY + metrics.borderWidth;
  const chartY = innerY + metrics.headerHeight;

  ctx.save();
  drawRoundedRectPath(ctx, cardX, cardY, metrics.cardWidth, metrics.cardHeight, cardRadius);
  ctx.clip();

  // Header strip inside card
  ctx.fillStyle = '#090f1e';
  ctx.fillRect(innerX, innerY, chartCanvas.width, metrics.headerHeight);

  // Subtle top cyan sheen inside card header
  const cardTopSheen = ctx.createLinearGradient(innerX, innerY, innerX + chartCanvas.width, innerY);
  cardTopSheen.addColorStop(0, 'rgba(0, 224, 255, 0.12)');
  cardTopSheen.addColorStop(0.5, 'rgba(139, 92, 246, 0.08)');
  cardTopSheen.addColorStop(1, 'rgba(0, 224, 255, 0.03)');
  ctx.fillStyle = cardTopSheen;
  ctx.fillRect(innerX, innerY, chartCanvas.width, Math.max(2, Math.round(2 * s)));

  // Chart body backdrop + captured chart image
  const canvasCfg = meta.chartSettings.canvas;
  if (canvasCfg.bgType === 'gradient') {
    const cGrad = ctx.createLinearGradient(0, chartY, 0, chartY + chartCanvas.height);
    cGrad.addColorStop(0, canvasCfg.bgColor || '#04060d');
    cGrad.addColorStop(1, canvasCfg.bgColorBottom || '#04060d');
    ctx.fillStyle = cGrad;
  } else {
    ctx.fillStyle = canvasCfg.bgColor || '#000000';
  }
  ctx.fillRect(innerX, chartY, chartCanvas.width, chartCanvas.height);
  ctx.drawImage(chartCanvas, innerX, chartY);

  // Divider line between card header & chart canvas
  ctx.fillStyle = 'rgba(110, 150, 215, 0.22)';
  ctx.fillRect(innerX, chartY - Math.max(1, Math.round(s)), chartCanvas.width, Math.max(1, Math.round(s)));

  // Card header text: USDT Pair + Timeframe + Price/Change on left, USDT pill on right
  const headerPadX = Math.round(11 * s);
  const badgeHeight = Math.round(20 * s);
  const badgeX = innerX + chartCanvas.width - headerPadX - badgeWidth;
  const badgeY = innerY + Math.round((metrics.headerHeight - badgeHeight) / 2);

  ctx.save();
  drawRoundedRectPath(ctx, badgeX, badgeY, badgeWidth, badgeHeight, Math.round(4 * s));
  ctx.fillStyle = '#0c1326';
  ctx.fill();
  ctx.lineWidth = Math.max(1, Math.round(s));
  ctx.strokeStyle = 'rgba(0, 224, 255, 0.42)';
  ctx.stroke();

  ctx.font = badgeFont;
  ctx.fillStyle = '#e6eefc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(summary.quoteCoin, badgeX + badgeWidth / 2, badgeY + badgeHeight / 2 + 0.5 * s);
  ctx.restore();

  // Left text inside card header
  ctx.save();
  ctx.beginPath();
  ctx.rect(innerX + headerPadX, innerY, Math.max(40, badgeX - (innerX + headerPadX) - Math.round(8 * s)), metrics.headerHeight);
  ctx.clip();

  const textLeftX = innerX + headerPadX;
  const accentDotSize = Math.round(6 * s);
  const row1Y = needsTwoLines
    ? innerY + Math.round(14.5 * s)
    : innerY + Math.round(metrics.headerHeight / 2);
  const row2Y = innerY + Math.round(32.5 * s);

  // Small cyan Sentinel indicator dot beside the symbol name
  ctx.beginPath();
  ctx.arc(textLeftX + accentDotSize / 2, row1Y, accentDotSize / 2, 0, Math.PI * 2);
  ctx.fillStyle = '#00e0ff';
  ctx.fill();

  let hx = textLeftX + accentDotSize + Math.round(6 * s);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  // Highlight `<SYMBOL>` slightly brighter, followed by ` Perpetual Contract · <TF> · Bybit`
  const symbolPart = `${summary.symbol} `;
  const restPart = `Perpetual Contract · ${summary.timeframeLabel} · Bybit`;

  ctx.font = `700 ${Math.round(11.5 * s)}px ${SENTINEL_HUD_FONT}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(symbolPart, hx, row1Y);
  hx += ctx.measureText(symbolPart).width;

  ctx.font = `500 ${Math.round(11 * s)}px ${SENTINEL_HUD_FONT}`;
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText(restPart, hx, row1Y);
  hx += ctx.measureText(restPart).width;

  if (summary.priceText) {
    const priceX = needsTwoLines ? textLeftX + accentDotSize + Math.round(6 * s) : hx + Math.round(9 * s);
    const priceY = needsTwoLines ? row2Y : row1Y;
    const priceColor =
      summary.isPositive === true ? '#00ff9d' : summary.isPositive === false ? '#ff4d6d' : '#00e0ff';

    ctx.font = headerPriceFont;
    ctx.fillStyle = priceColor;
    ctx.fillText(summary.priceText, priceX, priceY);

    if (summary.changeText) {
      const chgX = priceX + ctx.measureText(summary.priceText).width + Math.round(7 * s);
      ctx.font = headerChangeFont;
      ctx.fillStyle = priceColor;
      ctx.fillText(summary.changeText, chgX, priceY);
    }
  }
  ctx.restore();
  ctx.restore(); // End card clip

  // Outer card border stroke
  ctx.save();
  drawRoundedRectPath(
    ctx,
    cardX + metrics.borderWidth / 2,
    cardY + metrics.borderWidth / 2,
    metrics.cardWidth - metrics.borderWidth,
    metrics.cardHeight - metrics.borderWidth,
    cardRadius
  );
  ctx.lineWidth = metrics.borderWidth;
  ctx.strokeStyle = 'rgba(110, 150, 215, 0.36)';
  ctx.stroke();
  ctx.restore();

  // 4. Bottom Footer: Sentinel Emblem + Small `SENTINEL CHARTS` in Sentinel Theme Font (`Orbitron`)
  const footerCenterY = cardY + metrics.cardHeight + Math.round(metrics.footerHeight / 2);
  const iconSize = Math.round(16 * s);
  const iconY = Math.round(footerCenterY - iconSize / 2);

  if (
    meta.brandIcon &&
    meta.brandIcon.complete &&
    meta.brandIcon.naturalWidth > 0 &&
    meta.brandIcon.naturalHeight > 0
  ) {
    ctx.save();
    drawRoundedRectPath(ctx, cardX, iconY, iconSize, iconSize, Math.round(3.5 * s));
    ctx.clip();
    ctx.drawImage(meta.brandIcon, cardX, iconY, iconSize, iconSize);
    ctx.restore();
  } else {
    drawVectorSentinelMark(ctx, cardX, iconY, iconSize);
  }

  ctx.save();
  const brandX = cardX + iconSize + Math.round(7 * s);
  ctx.font = `700 ${Math.round(11 * s)}px ${SENTINEL_BRAND_FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e6eefc';
  const sentinelPart = 'SENTINEL ';
  ctx.fillText(sentinelPart, brandX, footerCenterY + 0.5 * s);
  const chartsX = brandX + ctx.measureText(sentinelPart).width;
  ctx.fillStyle = '#00e0ff';
  ctx.fillText('CHARTS', chartsX, footerCenterY + 0.5 * s);

  if (chartCanvas.width >= Math.round(310 * s)) {
    ctx.font = `500 ${Math.round(9 * s)}px ${SENTINEL_MONO_FONT}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#64779a';
    ctx.fillText('BYBIT LINEAR PERP', cardX + metrics.cardWidth, footerCenterY + 0.5 * s);
  }
  ctx.restore();

  return out;
}
