import type {
  BybitExecutionFill,
  BybitPerpInstrument,
  ChartSettings,
} from '../../shared/types';
import { formatPrice, resolveInstrumentPricePrecision } from '../lib/format';
import {
  formatSnapshotTimestamp,
  SENTINEL_BRAND_FONT,
  SENTINEL_BRAND_TEXT,
  SENTINEL_HUD_FONT,
  SENTINEL_MONO_FONT,
} from './snapshotComposer';

export type PnlOutcomeType =
  | 'open_profit'
  | 'open_loss'
  | 'open_be'
  | 'closed_profit'
  | 'closed_loss'
  | 'closed_be';

export interface PnlSnapshotPayload {
  /** Symbol ticker, e.g. BTCUSDT */
  symbol: string;
  /** Position direction */
  side: 'long' | 'short';
  /** True for active/open positions, false for closed trade history */
  isOpen: boolean;
  /** Account display name, e.g. "Bybit 1k", "Bybit Demo", "Sentinel Paper", "Bar Replay" */
  accountLabel: string;
  /** Optional account source tag, e.g. "BYBIT LIVE", "BYBIT DEMO", "PAPER", "REPLAY" */
  accountBadge?: string;
  /** Position leverage (e.g. 10 -> "10x") */
  leverage: number;
  /** Entry price */
  entryPrice: number;
  /** Exit price (for closed trades) or current mark/last price (for open positions) */
  exitPrice: number;
  /** Leveraged ROI % (e.g. 42.85 for +42.85%) */
  roiPct: number;
  /** Realized or unrealized PnL in USDT */
  pnlUsd: number;
  /** Optional trade opening timestamp in epoch ms */
  openedAtMs?: number | null;
  /** Optional trade closing / snapshot timestamp in epoch ms */
  closedAtMs?: number | null;
  /** Optional pre-computed duration in ms (overrides closedAtMs - openedAtMs when valid) */
  durationMs?: number | null;
  /** Optional exit reason for closed trades */
  closeReason?: 'manual' | 'take_profit' | 'stop_loss' | string;
}

export interface PnlSnapshotRenderOptions {
  /** Custom Firebase username (never Gmail full name). Empty/null hides username. */
  username?: string | null;
  showUsername?: boolean;
  showAccount?: boolean;
  /** Secondary ROI % line toggle (defaults to true) */
  showRoi?: boolean;
  showDuration?: boolean;
  /** Optional manual duration override text when exchange history lacks open time */
  customDurationText?: string;
  timezone?: string;
  instrument?: BybitPerpInstrument | null;
  precisionSetting?: ChartSettings['symbol']['precision'];
  nowMs?: number;
  brandIcon?: HTMLImageElement | null;
}

export const PNL_SNAPSHOT_SIZE = 1080;

/**
 * Automatically classifies a trade into open/closed profit, loss, or breakeven (BE)
 * strictly from its USDT PnL (with tiny near-zero fee/slippage tolerance for BE exits).
 */
export function classifyPnlOutcome(
  payload: Pick<PnlSnapshotPayload, 'isOpen' | 'roiPct' | 'pnlUsd' | 'entryPrice' | 'exitPrice'>
): PnlOutcomeType {
  const prefix = payload.isOpen ? 'open' : 'closed';
  const safePnl = Number.isFinite(payload.pnlUsd) ? payload.pnlUsd : 0;
  const safeRoi = Number.isFinite(payload.roiPct) ? payload.roiPct : 0;
  const priceMovePct =
    payload.entryPrice > 0 && Number.isFinite(payload.exitPrice)
      ? (Math.abs(payload.exitPrice - payload.entryPrice) / payload.entryPrice) * 100
      : null;

  const isBe =
    Math.abs(safePnl) < 0.005 ||
    (Math.abs(safePnl) <= 0.5 && Math.abs(safeRoi) <= 0.25) ||
    (priceMovePct !== null && priceMovePct <= 0.03 && Math.abs(safePnl) <= 1.0);

  if (isBe) {
    return `${prefix}_be` as PnlOutcomeType;
  }

  return safePnl > 0
    ? (`${prefix}_profit` as PnlOutcomeType)
    : (`${prefix}_loss` as PnlOutcomeType);
}

export function resolveOutcomeStatusLabel(
  outcome: PnlOutcomeType,
  closeReason?: string
): string {
  if (outcome === 'closed_profit') {
    if (closeReason === 'take_profit') return 'CLOSED IN PROFIT · TAKE PROFIT';
    return 'CLOSED IN PROFIT';
  }
  if (outcome === 'closed_loss') {
    if (closeReason === 'stop_loss') return 'CLOSED IN LOSS · STOP LOSS';
    return 'CLOSED IN LOSS';
  }
  if (outcome === 'closed_be') {
    return 'CLOSED AT BREAKEVEN (BE)';
  }
  if (outcome === 'open_be') {
    return 'IN POSITION · BREAKEVEN';
  }
  return 'IN POSITION · LIVE';
}

export function resolveAutoTagline(outcome: PnlOutcomeType): string {
  switch (outcome) {
    case 'closed_profit':
      return 'TARGET SECURED · EXECUTION LOCKED';
    case 'closed_loss':
      return 'RISK MANAGED · STOP HONORED';
    case 'closed_be':
      return 'CAPITAL PROTECTED · BE EXIT';
    case 'open_profit':
    case 'open_loss':
    case 'open_be':
    default:
      return 'LIVE POSITION · MANAGING RISK';
  }
}

/**
 * Formats trade duration into crisp trading-terminal units:
 * e.g. "42s", "14m 20s", "3h 18m", "2d 5h", "14d 3h".
 */
export function formatTradeDuration(durationMs: number | null | undefined): string | null {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) {
    return null;
  }
  const totalSec = Math.floor(durationMs / 1000);
  if (totalSec < 1) return '< 1s';
  if (totalSec < 60) return `${totalSec}s`;

  const days = Math.floor(totalSec / 86_400);
  const hours = Math.floor((totalSec % 86_400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;

  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return seconds > 0 && minutes < 15 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

/**
 * Formats an entry or exit timestamp compactly for the PnL snapshot detail cell,
 * e.g. "11 Dec · 14:22" in the user's configured chart timezone.
 */
export function formatTradeCellTimestamp(
  tsMs: number | null | undefined,
  timezone = 'UTC'
): string | null {
  if (typeof tsMs !== 'number' || !Number.isFinite(tsMs) || tsMs <= 0) {
    return null;
  }
  const d = new Date(tsMs);
  if (Number.isNaN(d.getTime())) return null;

  const formatWithTz = (tz: string) => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: tz,
    }).formatToParts(d);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    const hour = get('hour') === '24' ? '00' : get('hour');
    return `${get('day')} ${get('month')} · ${hour}:${get('minute')}`;
  };

  try {
    return formatWithTz(timezone || 'UTC');
  } catch {
    return formatWithTz('UTC');
  }
}

/**
 * Resolves trade duration in milliseconds from payload timestamps.
 */
export function resolveTradeDurationMs(
  payload: Pick<PnlSnapshotPayload, 'isOpen' | 'openedAtMs' | 'closedAtMs' | 'durationMs'>,
  nowMs = Date.now()
): number | null {
  if (
    typeof payload.durationMs === 'number' &&
    Number.isFinite(payload.durationMs) &&
    payload.durationMs >= 0
  ) {
    return payload.durationMs;
  }
  const start = payload.openedAtMs;
  if (typeof start !== 'number' || !Number.isFinite(start) || start <= 0) {
    return null;
  }
  const end = payload.isOpen
    ? nowMs
    : typeof payload.closedAtMs === 'number' && Number.isFinite(payload.closedAtMs) && payload.closedAtMs > 0
      ? payload.closedAtMs
      : nowMs;
  if (end < start) return null;
  return end - start;
}

/**
 * Estimates when a Bybit position was opened by scanning recent execution fills
 * on the same symbol prior to `endTimeMs`, falling back to `fallbackOpenedAtMs`.
 */
export function estimateBybitTradeOpenedAt(params: {
  symbol: string;
  positionSide: 'Buy' | 'Sell';
  endTimeMs: number;
  executions?: readonly BybitExecutionFill[];
  fallbackOpenedAtMs?: number | null;
}): number | null {
  const { symbol, positionSide, endTimeMs, executions, fallbackOpenedAtMs } = params;
  const cleanSymbol = symbol.trim().toUpperCase();

  if (Array.isArray(executions) && executions.length > 0) {
    const closingSide: 'Buy' | 'Sell' = positionSide === 'Buy' ? 'Sell' : 'Buy';
    const relevant = executions
      .filter(
        (f) =>
          f.symbol.trim().toUpperCase() === cleanSymbol &&
          Number.isFinite(f.execTime) &&
          f.execTime > 0 &&
          f.execTime <= endTimeMs + 2_000
      )
      .sort((a, b) => b.execTime - a.execTime);

    let earliestOpenFill: number | null = null;
    for (const fill of relevant) {
      const isOpeningFill = fill.side === positionSide && fill.closedSize <= 0;
      const isPriorClosingFill =
        fill.side === closingSide && fill.closedSize > 0 && fill.execTime < endTimeMs - 2_000;

      if (isPriorClosingFill && earliestOpenFill !== null) {
        break;
      }
      if (isOpeningFill && fill.execTime <= endTimeMs) {
        earliestOpenFill = fill.execTime;
      }
    }

    if (earliestOpenFill !== null && earliestOpenFill > 0 && earliestOpenFill <= endTimeMs) {
      return earliestOpenFill;
    }
  }

  if (
    typeof fallbackOpenedAtMs === 'number' &&
    Number.isFinite(fallbackOpenedAtMs) &&
    fallbackOpenedAtMs > 0 &&
    fallbackOpenedAtMs <= endTimeMs
  ) {
    return fallbackOpenedAtMs;
  }

  return null;
}

export function formatSignedRoi(roiPct: number, isBe = false): string {
  if (!Number.isFinite(roiPct)) return '0.00%';
  if (isBe && Math.abs(roiPct) < 0.005) return '0.00%';
  const sign = roiPct > 0 ? '+' : roiPct < 0 ? '-' : '';
  return `${sign}${Math.abs(roiPct).toFixed(2)}%`;
}

export function formatSignedPnlAmount(pnlUsd: number, isBe = false): string {
  if (!Number.isFinite(pnlUsd)) return '$0.00';
  if (isBe && Math.abs(pnlUsd) < 0.005) return '$0.00';
  const sign = pnlUsd > 0 ? '+' : pnlUsd < 0 ? '-' : '';
  const absFormatted = Math.abs(pnlUsd).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}$${absFormatted}`;
}

export function formatSignedPnlUsd(pnlUsd: number, isBe = false): string {
  return `${formatSignedPnlAmount(pnlUsd, isBe)} USDT`;
}

export function formatLeverageLabel(leverage: number): string {
  if (!Number.isFinite(leverage) || leverage <= 0) return '1x';
  const rounded = Math.round(leverage * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}x` : `${rounded.toFixed(1)}x`;
}

interface OutcomePalette {
  accent: string;
  accentRgb: string;
  accentGlow: string;
  heroColor: string;
  tagText: string;
}

function getOutcomePalette(outcome: PnlOutcomeType): OutcomePalette {
  if (outcome === 'closed_profit' || outcome === 'open_profit') {
    return {
      accent: '#00ff9d',
      accentRgb: '0, 255, 157',
      accentGlow: 'rgba(0, 255, 157, 0.24)',
      heroColor: '#00ff9d',
      tagText: '#7dffcd',
    };
  }
  if (outcome === 'closed_loss' || outcome === 'open_loss') {
    return {
      accent: '#ff4d6d',
      accentRgb: '255, 77, 109',
      accentGlow: 'rgba(255, 77, 109, 0.24)',
      heroColor: '#ff5c7a',
      tagText: '#ff9eb0',
    };
  }
  return {
    accent: '#00e0ff',
    accentRgb: '0, 224, 255',
    accentGlow: 'rgba(0, 224, 255, 0.20)',
    heroColor: '#e6eefc',
    tagText: '#7eeeff',
  };
}

function drawRoundedRect(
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

function drawSentinelEmblem(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  brandIcon?: HTMLImageElement | null
): void {
  if (brandIcon && brandIcon.complete && brandIcon.naturalWidth > 0) {
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    drawRoundedRect(ctx, x, y, size, size, size * 0.22);
    ctx.clip();
    ctx.drawImage(brandIcon, x, y, size, size);
    ctx.restore();

    ctx.save();
    drawRoundedRect(ctx, x, y, size, size, size * 0.22);
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(0, 224, 255, 0.35)';
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.save();
  const grad = ctx.createLinearGradient(x, y, x + size, y + size);
  grad.addColorStop(0, '#00c8ff');
  grad.addColorStop(1, '#7a5cff');

  drawRoundedRect(ctx, x, y, size, size, size * 0.24);
  ctx.fillStyle = '#091122';
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, size * 0.08);
  ctx.strokeStyle = grad;
  ctx.stroke();

  const cx = x + size / 2;
  const cy = y + size / 2;
  ctx.strokeStyle = '#00e0ff';
  ctx.lineWidth = Math.max(2, size * 0.1);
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
 * Draws the fixed Sentinel Obsidian backdrop with a full-bleed background graph line
 * spanning behind the foreground metrics so zero space is wasted.
 */
function drawObsidianBackgroundGraph(
  ctx: CanvasRenderingContext2D,
  outcome: PnlOutcomeType,
  palette: OutcomePalette,
  cardX: number,
  cardY: number,
  cardW: number,
  cardH: number
): void {
  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 28);
  ctx.clip();

  // Subtle Obsidian radial ambience
  const radial = ctx.createRadialGradient(
    cardX + cardW * 0.78,
    cardY + cardH * 0.36,
    20,
    cardX + cardW * 0.78,
    cardY + cardH * 0.36,
    480
  );
  radial.addColorStop(0, `rgba(${palette.accentRgb}, 0.10)`);
  radial.addColorStop(0.55, 'rgba(0, 200, 255, 0.04)');
  radial.addColorStop(1, 'rgba(4, 6, 13, 0)');
  ctx.fillStyle = radial;
  ctx.fillRect(cardX, cardY, cardW, cardH);

  const isProfit = outcome === 'closed_profit' || outcome === 'open_profit';
  const isLoss = outcome === 'closed_loss' || outcome === 'open_loss';

  const bandTop = cardY + cardH * 0.28;
  const bandBottom = cardY + cardH * 0.76;
  const bandH = bandBottom - bandTop;

  // Faint horizontal reference lines
  ctx.strokeStyle = 'rgba(110, 150, 215, 0.06)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 3; i += 1) {
    const ly = bandTop + (bandH / 3) * i;
    ctx.beginPath();
    ctx.moveTo(cardX, ly);
    ctx.lineTo(cardX + cardW, ly);
    ctx.stroke();
  }

  let rawPoints: Array<[number, number]>;
  if (isProfit) {
    rawPoints = [
      [-0.01, 0.88],
      [0.08, 0.82],
      [0.17, 0.86],
      [0.27, 0.68],
      [0.36, 0.74],
      [0.48, 0.52],
      [0.58, 0.57],
      [0.70, 0.34],
      [0.80, 0.40],
      [0.91, 0.16],
      [1.01, 0.08],
    ];
  } else if (isLoss) {
    rawPoints = [
      [-0.01, 0.20],
      [0.09, 0.28],
      [0.19, 0.22],
      [0.30, 0.40],
      [0.41, 0.35],
      [0.53, 0.56],
      [0.64, 0.50],
      [0.76, 0.70],
      [0.87, 0.66],
      [0.95, 0.80],
      [1.01, 0.80],
    ];
  } else {
    rawPoints = [
      [-0.01, 0.52],
      [0.10, 0.38],
      [0.22, 0.64],
      [0.35, 0.42],
      [0.48, 0.59],
      [0.60, 0.46],
      [0.72, 0.56],
      [0.83, 0.50],
      [0.92, 0.53],
      [1.01, 0.52],
    ];
  }

  const pts: Array<[number, number]> = rawPoints.map(([xr, yr]) => [
    cardX + cardW * xr,
    bandTop + bandH * yr,
  ]);

  if (isLoss || !isProfit) {
    const refY = isLoss ? bandTop + bandH * 0.80 : bandTop + bandH * 0.52;
    ctx.save();
    ctx.setLineDash([8, 8]);
    ctx.strokeStyle = `rgba(${palette.accentRgb}, 0.24)`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cardX, refY);
    ctx.lineTo(cardX + cardW, refY);
    ctx.stroke();
    ctx.restore();
  }

  const traceSmoothCurve = () => {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i += 1) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2;
      const my = (pts[i][1] + pts[i + 1][1]) / 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0], last[1]);
  };

  // Translucent area wash beneath curve
  traceSmoothCurve();
  ctx.lineTo(cardX + cardW + 4, cardY + cardH);
  ctx.lineTo(cardX - 4, cardY + cardH);
  ctx.closePath();

  const areaGrad = ctx.createLinearGradient(0, bandTop, 0, cardY + cardH);
  areaGrad.addColorStop(0, `rgba(${palette.accentRgb}, 0.12)`);
  areaGrad.addColorStop(0.55, `rgba(${palette.accentRgb}, 0.03)`);
  areaGrad.addColorStop(1, 'rgba(4, 6, 13, 0)');
  ctx.fillStyle = areaGrad;
  ctx.fill();

  // Main background graph line
  ctx.save();
  traceSmoothCurve();
  ctx.strokeStyle = `rgba(${palette.accentRgb}, 0.28)`;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = `rgba(${palette.accentRgb}, 0.35)`;
  ctx.shadowBlur = 14;
  ctx.stroke();
  ctx.restore();

  // Subtle harmonic echo line
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1] + 22);
  for (let i = 1; i < pts.length - 1; i += 1) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2 + 22;
    ctx.quadraticCurveTo(pts[i][0], pts[i][1] + 22, mx, my);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last[0], last[1] + 22);
  ctx.strokeStyle = 'rgba(0, 224, 255, 0.08)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

/**
 * Renders a crisp 1:1 square (1080x1080) Sentinel Obsidian PnL Snapshot PNG.
 * Outcome type & visuals are determined automatically from USDT PnL, with a full-bleed
 * background graph line and clean non-duplicated info bar (Entry, Exit/Mark, Duration).
 */
export function composePnlSnapshotCanvas(
  payload: PnlSnapshotPayload,
  options: PnlSnapshotRenderOptions = {}
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;

  const width = PNL_SNAPSHOT_SIZE;
  const height = PNL_SNAPSHOT_SIZE;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const outcome = classifyPnlOutcome(payload);
  const palette = getOutcomePalette(outcome);
  const nowMs = options.nowMs ?? Date.now();
  const isBe = outcome === 'closed_be' || outcome === 'open_be';

  const { priceScale } = resolveInstrumentPricePrecision({
    activeInstrument: options.instrument ?? undefined,
    symbol: payload.symbol,
    precisionSetting: options.precisionSetting,
  });

  const entryText = formatPrice(payload.entryPrice, priceScale);
  const exitText = formatPrice(payload.exitPrice, priceScale);
  const roiText = formatSignedRoi(payload.roiPct, isBe);
  const pnlAmountText = formatSignedPnlAmount(payload.pnlUsd, isBe);
  const leverageText = formatLeverageLabel(payload.leverage);
  const sideLabel = payload.side === 'long' ? 'LONG' : 'SHORT';
  const sideColor = payload.side === 'long' ? '#00ff9d' : '#ff4d6d';

  const durationMs = resolveTradeDurationMs(payload, nowMs);
  const computedDurationText = formatTradeDuration(durationMs);
  const customDuration = options.customDurationText?.trim() || '';
  const durationText = customDuration || computedDurationText || '—';

  const showUsername = options.showUsername !== false;
  const showAccount = options.showAccount !== false;
  const showRoi = options.showRoi !== false;
  const showDuration = options.showDuration !== false;
  const cleanUsername = showUsername ? (options.username?.trim() || '') : '';
  const cleanAccount = showAccount ? (payload.accountLabel?.trim() || '') : '';
  const bannerText = resolveAutoTagline(outcome);

  const resolvedTz = options.timezone ?? 'UTC';
  const entryTimeText = formatTradeCellTimestamp(payload.openedAtMs, resolvedTz);
  const exitTimeText = payload.isOpen
    ? 'In Pos'
    : formatTradeCellTimestamp(payload.closedAtMs, resolvedTz);

  const displayTsMs =
    !payload.isOpen && payload.closedAtMs && payload.closedAtMs > 0
      ? payload.closedAtMs
      : nowMs;
  const timestampText = formatSnapshotTimestamp(displayTsMs, resolvedTz);

  // 1. Outer deep obsidian canvas backdrop
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, '#04060d');
  bgGrad.addColorStop(0.5, '#060a16');
  bgGrad.addColorStop(1, '#040710');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // 2. Main Square Sentinel Obsidian Card Frame
  const pad = 28;
  const cardX = pad;
  const cardY = pad;
  const cardW = width - pad * 2;
  const cardH = height - pad * 2;

  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 28);
  const cardGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
  cardGrad.addColorStop(0, '#0a1122');
  cardGrad.addColorStop(0.55, '#080e1c');
  cardGrad.addColorStop(1, '#050913');
  ctx.fillStyle = cardGrad;
  ctx.fill();

  // Full-bleed background graph line behind all content
  drawObsidianBackgroundGraph(ctx, outcome, palette, cardX, cardY, cardW, cardH);

  // Top Sentinel gradient hairline
  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 28);
  ctx.clip();
  const topLineGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY);
  topLineGrad.addColorStop(0, '#00c8ff');
  topLineGrad.addColorStop(0.45, palette.accent);
  topLineGrad.addColorStop(1, '#7a5cff');
  ctx.fillStyle = topLineGrad;
  ctx.fillRect(cardX, cardY, cardW, 5);
  ctx.restore();

  // Outer card border
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 28);
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = 'rgba(100, 145, 215, 0.28)';
  ctx.stroke();

  const innerX = cardX + 54;
  const innerRight = cardX + cardW - 54;
  const innerW = innerRight - innerX;

  // 3. HEADER BAR: Sentinel Brand (Left) + Username & Account (Right)
  const headerY = cardY + 48;
  const emblemSize = 52;
  drawSentinelEmblem(ctx, innerX, headerY, emblemSize, options.brandIcon);

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = `700 23px ${SENTINEL_BRAND_FONT}`;
  const brandGrad = ctx.createLinearGradient(innerX + 64, headerY, innerX + 370, headerY + emblemSize);
  brandGrad.addColorStop(0, '#e6eefc');
  brandGrad.addColorStop(0.55, '#00e0ff');
  brandGrad.addColorStop(1, '#9d85ff');
  ctx.fillStyle = brandGrad;
  ctx.fillText(SENTINEL_BRAND_TEXT, innerX + emblemSize + 16, headerY + 18);

  ctx.font = `600 13px ${SENTINEL_HUD_FONT}`;
  ctx.fillStyle = '#7087aa';
  ctx.fillText('PERPETUAL FUTURES TERMINAL', innerX + emblemSize + 17, headerY + 41);

  // Right-aligned metadata: Username + Account
  ctx.textAlign = 'right';
  if (cleanUsername) {
    ctx.font = `700 21px ${SENTINEL_HUD_FONT}`;
    ctx.fillStyle = '#f1f5f9';
    ctx.fillText(
      cleanUsername.startsWith('@') ? cleanUsername : `@${cleanUsername}`,
      innerRight,
      cleanAccount ? headerY + 14 : headerY + emblemSize / 2
    );
  }
  if (cleanAccount) {
    const accY = cleanUsername ? headerY + 39 : headerY + emblemSize / 2;
    const badgePart = payload.accountBadge ? ` · ${payload.accountBadge.toUpperCase()}` : '';
    ctx.font = `600 16px ${SENTINEL_MONO_FONT}`;
    ctx.fillStyle = '#93a7c8';
    ctx.fillText(`${cleanAccount}${badgePart}`, innerRight, accY);
  }

  // Divider under header
  const dividerY = headerY + emblemSize + 30;
  ctx.strokeStyle = 'rgba(110, 150, 215, 0.16)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(innerX, dividerY);
  ctx.lineTo(innerRight, dividerY);
  ctx.stroke();

  // 4. AUTO OUTCOME STATUS + AUTO TAGLINE ROW
  const statusY = dividerY + 36;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  ctx.beginPath();
  ctx.arc(innerX + 6, statusY, 5.5, 0, Math.PI * 2);
  ctx.fillStyle = palette.accent;
  ctx.fill();

  ctx.font = `700 16px ${SENTINEL_HUD_FONT}`;
  ctx.fillStyle = palette.tagText;
  ctx.fillText(resolveOutcomeStatusLabel(outcome, payload.closeReason), innerX + 22, statusY);

  ctx.textAlign = 'right';
  ctx.font = `600 14px ${SENTINEL_HUD_FONT}`;
  ctx.fillStyle = '#8ea4c8';
  ctx.fillText(bannerText, innerRight, statusY);

  // 5. CONTRACT IDENTITY LINE: Ticker + Side + Leverage (single clean occurrence, no USDT PERP label)
  const tickerRowY = statusY + 74;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  const cleanSymbol = (payload.symbol || 'BTCUSDT').trim().toUpperCase();
  const symFontSize = cleanSymbol.length > 10 ? 50 : 60;
  ctx.font = `800 ${symFontSize}px ${SENTINEL_HUD_FONT}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(cleanSymbol, innerX, tickerRowY);
  const symbolW = ctx.measureText(cleanSymbol).width;

  const sepX = innerX + symbolW + 24;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(sepX, tickerRowY - 22);
  ctx.lineTo(sepX, tickerRowY + 22);
  ctx.stroke();

  const sideX = sepX + 24;
  ctx.font = `800 34px ${SENTINEL_HUD_FONT}`;
  ctx.fillStyle = sideColor;
  ctx.fillText(sideLabel, sideX, tickerRowY + 1);
  const sideW = ctx.measureText(sideLabel).width;

  ctx.font = `700 32px ${SENTINEL_MONO_FONT}`;
  ctx.fillStyle = '#00e0ff';
  ctx.fillText(leverageText, sideX + sideW + 18, tickerRowY + 1);

  // 6. CENTER HERO METRIC: Primary USDT PnL + Secondary ROI % over Background Graph Line
  const heroCenterY = cardY + cardH * 0.50;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  ctx.font = `600 16px ${SENTINEL_HUD_FONT}`;
  ctx.fillStyle = '#8fa6cc';
  ctx.fillText(payload.isOpen ? 'UNREALIZED PNL' : 'REALIZED PNL', innerX, heroCenterY - 84);

  // Dynamically fit giant primary USDT amount + USDT unit within innerW so long figures never clip
  let heroFontSize = pnlAmountText.length > 11 ? 98 : pnlAmountText.length > 9 ? 114 : 132;
  let unitFontSize = Math.round(heroFontSize * 0.34);
  let amountW = 0;
  let unitW = 0;
  const unitGap = 18;
  while (true) {
    ctx.font = `800 ${heroFontSize}px ${SENTINEL_MONO_FONT}`;
    amountW = ctx.measureText(pnlAmountText).width;
    unitFontSize = Math.round(heroFontSize * 0.34);
    ctx.font = `700 ${unitFontSize}px ${SENTINEL_HUD_FONT}`;
    unitW = ctx.measureText('USDT').width;
    if (amountW + unitGap + unitW <= innerW || heroFontSize <= 60) break;
    heroFontSize -= 6;
  }

  ctx.save();
  ctx.textBaseline = 'alphabetic';
  const heroBaselineY = heroCenterY + Math.round(heroFontSize * 0.34);
  ctx.font = `800 ${heroFontSize}px ${SENTINEL_MONO_FONT}`;
  ctx.fillStyle = palette.heroColor;
  ctx.shadowColor = palette.accentGlow;
  ctx.shadowBlur = 28;
  ctx.fillText(pnlAmountText, innerX, heroBaselineY);

  ctx.shadowBlur = 0;
  ctx.font = `700 ${unitFontSize}px ${SENTINEL_HUD_FONT}`;
  ctx.fillStyle = isBe ? '#94a8cb' : palette.tagText;
  ctx.fillText('USDT', innerX + amountW + unitGap, heroBaselineY - 4);
  ctx.restore();

  if (showRoi) {
    const roiY = heroCenterY + 102;
    ctx.textBaseline = 'middle';
    ctx.font = `600 15px ${SENTINEL_HUD_FONT}`;
    ctx.fillStyle = '#8fa6cc';
    ctx.fillText(payload.isOpen ? 'UNREALIZED ROI' : 'REALIZED ROI', innerX, roiY);

    ctx.font = `700 46px ${SENTINEL_MONO_FONT}`;
    ctx.fillStyle = isBe ? '#e2ecff' : palette.heroColor;
    ctx.fillText(roiText, innerX + 168, roiY - 1);
  }

  // 7. CLEAN INFO BOX: Entry Price (+ Entry Time) | Exit/Mark Price (+ Exit Time / In Pos) | Duration
  const infoTopY = cardY + cardH - 246;
  const infoH = 152;
  drawRoundedRect(ctx, innerX, infoTopY, innerW, infoH, 20);
  ctx.fillStyle = 'rgba(6, 10, 22, 0.84)';
  ctx.fill();
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = 'rgba(110, 150, 215, 0.22)';
  ctx.stroke();

  interface DetailCell {
    label: string;
    value: string;
    valueColor: string;
    subValue?: string | null;
    subColor?: string;
    subLiveDot?: boolean;
  }

  const cells: DetailCell[] = [
    {
      label: 'ENTRY PRICE',
      value: `${entryText} USDT`,
      valueColor: '#f8fafc',
      subValue: entryTimeText ?? '—',
      subColor: '#8ea4c8',
    },
    {
      label: payload.isOpen ? 'MARK PRICE' : 'EXIT PRICE',
      value: `${exitText} USDT`,
      valueColor: '#f8fafc',
      subValue: payload.isOpen ? 'In Pos' : (exitTimeText ?? '—'),
      subColor: payload.isOpen ? '#00e0ff' : '#8ea4c8',
      subLiveDot: payload.isOpen,
    },
  ];

  if (showDuration) {
    cells.push({
      label: 'DURATION',
      value: durationText,
      valueColor: '#00e0ff',
      subValue: payload.isOpen ? 'Live Hold' : 'Hold Time',
      subColor: '#6f85a8',
    });
  }

  const cellW = innerW / cells.length;
  cells.forEach((cell, idx) => {
    const cx = innerX + idx * cellW;
    if (idx > 0) {
      ctx.strokeStyle = 'rgba(110, 150, 215, 0.16)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cx, infoTopY + 22);
      ctx.lineTo(cx, infoTopY + infoH - 22);
      ctx.stroke();
    }

    const tx = cx + 28;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `600 14px ${SENTINEL_HUD_FONT}`;
    ctx.fillStyle = '#7f95b8';
    ctx.fillText(cell.label, tx, infoTopY + 34);

    const isThreeCols = cells.length === 3;
    const valFontSize = isThreeCols
      ? cell.value.length > 16
        ? 23
        : cell.value.length > 13
          ? 27
          : 31
      : cell.value.length > 18
        ? 28
        : 36;
    ctx.font = `700 ${valFontSize}px ${SENTINEL_MONO_FONT}`;
    ctx.fillStyle = cell.valueColor;
    ctx.fillText(cell.value, tx, infoTopY + 76);

    if (cell.subValue) {
      const subY = infoTopY + 118;
      if (cell.subLiveDot) {
        ctx.beginPath();
        ctx.arc(tx + 4, subY, 4, 0, Math.PI * 2);
        ctx.fillStyle = '#00ff9d';
        ctx.fill();
        ctx.font = `600 16px ${SENTINEL_HUD_FONT}`;
        ctx.fillStyle = cell.subColor ?? '#00e0ff';
        ctx.fillText(cell.subValue, tx + 16, subY);
      } else {
        ctx.font = `500 16px ${SENTINEL_MONO_FONT}`;
        ctx.fillStyle = cell.subColor ?? '#8ea4c8';
        ctx.fillText(cell.subValue, tx, subY);
      }
    }
  });

  // 8. FOOTER: Timestamp + Brand Attribution
  const footerY = cardY + cardH - 46;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `500 16px ${SENTINEL_MONO_FONT}`;
  ctx.fillStyle = '#6f85a8';
  ctx.fillText(timestampText, innerX, footerY);

  ctx.textAlign = 'right';
  ctx.font = `600 15px ${SENTINEL_HUD_FONT}`;
  ctx.fillStyle = '#889ec2';
  const footerAttribution = cleanUsername
    ? `Shared by ${cleanUsername} · Sentinel Charts`
    : 'Captured with Sentinel Charts';
  ctx.fillText(footerAttribution, innerRight, footerY);

  return canvas;
}
