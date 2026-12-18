import type { CoordMapper } from './canvasRenderer';

export type BracketEntityKind = 'position' | 'order';
export type BracketDragLevel = 'entry' | 'tp' | 'sl';

export interface OrderBracketDraft {
  kind: BracketEntityKind;
  id: string;
  side: 'Buy' | 'Sell';
  qty: number;
  baseEntry: number;
  baseTp: number | null;
  baseSl: number | null;
  entryPrice: number;
  takeProfit: number | null;
  stopLoss: number | null;
}

export interface ActiveBracketZoneRenderInput {
  side: 'Buy' | 'Sell';
  entryPrice: number;
  takeProfit: number | null;
  stopLoss: number | null;
  anchorTimeSec?: number | null;
  align: 'left' | 'right';
}

function snapPriceToTick(rawPrice: number, tickSize: number, priceScale: number): number {
  const safeTick = Number.isFinite(tickSize) && tickSize > 0 ? tickSize : Math.pow(10, -priceScale);
  const safeScale = Math.max(0, Math.min(10, Math.round(priceScale)));
  const snapped = Math.max(safeTick, Math.round(rawPrice / safeTick) * safeTick);
  return Number(snapped.toFixed(safeScale));
}

export function createOrderBracketDraft(input: {
  kind: BracketEntityKind;
  id: string;
  side: 'Buy' | 'Sell';
  qty: number;
  entryPrice: number;
  takeProfit: number | null;
  stopLoss: number | null;
}): OrderBracketDraft {
  return {
    kind: input.kind,
    id: input.id,
    side: input.side,
    qty: input.qty,
    baseEntry: input.entryPrice,
    baseTp: input.takeProfit,
    baseSl: input.stopLoss,
    entryPrice: input.entryPrice,
    takeProfit: input.takeProfit,
    stopLoss: input.stopLoss,
  };
}

/**
 * Applies a vertical drag price update to a staged order/position draft:
 * - Dragging `'entry'` (pending order only) moves ONLY `entryPrice`; TP and SL stay fixed.
 * - Dragging `'tp'` moves ONLY `takeProfit` on the profit side of `entryPrice`.
 * - Dragging `'sl'` moves ONLY `stopLoss` on the risk side of `entryPrice`.
 */
export function applyBracketDragPrice(
  draft: OrderBracketDraft,
  level: BracketDragLevel,
  rawPrice: number,
  tickSize: number,
  priceScale: number,
  livePrice?: number
): OrderBracketDraft {
  if (!Number.isFinite(rawPrice) || rawPrice <= 0) return draft;
  const safeTick = Number.isFinite(tickSize) && tickSize > 0 ? tickSize : Math.pow(10, -priceScale);
  const snapped = snapPriceToTick(rawPrice, safeTick, priceScale);

  if (level === 'entry') {
    if (draft.kind !== 'order') return draft;
    let bounded = snapped;
    if (draft.side === 'Buy') {
      if (draft.takeProfit !== null && bounded >= draft.takeProfit) {
        bounded = snapPriceToTick(draft.takeProfit - safeTick, safeTick, priceScale);
      }
      if (draft.stopLoss !== null && bounded <= draft.stopLoss) {
        bounded = snapPriceToTick(draft.stopLoss + safeTick, safeTick, priceScale);
      }
    } else {
      if (draft.takeProfit !== null && bounded <= draft.takeProfit) {
        bounded = snapPriceToTick(draft.takeProfit + safeTick, safeTick, priceScale);
      }
      if (draft.stopLoss !== null && bounded >= draft.stopLoss) {
        bounded = snapPriceToTick(draft.stopLoss - safeTick, safeTick, priceScale);
      }
    }
    if (bounded <= 0 || bounded === draft.entryPrice) return draft;
    return {
      ...draft,
      entryPrice: bounded,
      // Explicitly keep TP and SL untouched unless dragged individually
      takeProfit: draft.takeProfit,
      stopLoss: draft.stopLoss,
    };
  }

  if (level === 'tp') {
    const minValid =
      draft.side === 'Buy'
        ? snapPriceToTick(draft.entryPrice + safeTick, safeTick, priceScale)
        : null;
    const maxValid =
      draft.side === 'Sell'
        ? snapPriceToTick(Math.max(safeTick, draft.entryPrice - safeTick), safeTick, priceScale)
        : null;
    let bounded = snapped;
    if (minValid !== null && bounded < minValid) bounded = minValid;
    if (maxValid !== null && bounded > maxValid) bounded = maxValid;
    if (bounded === draft.takeProfit) return draft;
    return {
      ...draft,
      takeProfit: bounded,
    };
  }

  // level === 'sl'
  const hasLive = typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0;
  const maxValid =
    draft.side === 'Buy'
      ? snapPriceToTick(
          hasLive ? Math.max(draft.entryPrice, livePrice) : Math.max(safeTick, draft.entryPrice),
          safeTick,
          priceScale
        )
      : null;
  const minValid =
    draft.side === 'Sell'
      ? snapPriceToTick(
          hasLive ? Math.min(draft.entryPrice, livePrice) : draft.entryPrice,
          safeTick,
          priceScale
        )
      : null;
  let bounded = snapped;
  if (maxValid !== null && bounded > maxValid) bounded = maxValid;
  if (minValid !== null && bounded < minValid) bounded = minValid;
  if (bounded === draft.stopLoss) return draft;
  return {
    ...draft,
    stopLoss: bounded,
  };
}

export function removeBracketDraftLevel(
  draft: OrderBracketDraft,
  level: 'tp' | 'sl'
): OrderBracketDraft {
  if (level === 'tp') {
    if (draft.takeProfit === null) return draft;
    return { ...draft, takeProfit: null };
  }
  if (draft.stopLoss === null) return draft;
  return { ...draft, stopLoss: null };
}

function sameOptionalPrice(a: number | null, b: number | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return Math.abs(a - b) < 1e-9;
}

export function hasBracketDraftChanges(draft: OrderBracketDraft | null): boolean {
  if (!draft) return false;
  return (
    Math.abs(draft.entryPrice - draft.baseEntry) >= 1e-9 ||
    !sameOptionalPrice(draft.takeProfit, draft.baseTp) ||
    !sameOptionalPrice(draft.stopLoss, draft.baseSl)
  );
}

/**
 * Signed USDT profit/loss at `targetPrice` relative to `entryPrice`.
 * Positive = profit, Negative = loss/risk.
 */
export function computeBracketLevelUsdt(
  side: 'Buy' | 'Sell',
  qty: number,
  entryPrice: number,
  targetPrice: number
): number {
  if (
    !Number.isFinite(qty) ||
    qty <= 0 ||
    !Number.isFinite(entryPrice) ||
    !Number.isFinite(targetPrice)
  ) {
    return 0;
  }
  const diff = side === 'Buy' ? targetPrice - entryPrice : entryPrice - targetPrice;
  return diff * qty;
}

export function formatSignedUsdt(value: number): string {
  if (!Number.isFinite(value)) return '0.00 USDT';
  const sign = value >= 0 ? '+' : '-';
  return `${sign}${Math.abs(value).toFixed(2)} USDT`;
}

export function formatSignedUsdtParts(value: number): { amount: string; unit: 'USDT' } {
  if (!Number.isFinite(value)) return { amount: '0.00', unit: 'USDT' };
  const sign = value >= 0 ? '+' : '-';
  return {
    amount: `${sign}${Math.abs(value).toFixed(2)}`,
    unit: 'USDT',
  };
}

export interface BracketPriceAxisTagSpec {
  level: BracketDragLevel;
  price: number;
  bgColor: string;
  textColor: string;
}

/**
 * Resolves right-price-axis level badges for the currently clicked or actively dragged
 * order/position bracket (Entry, TP, SL). Returns an empty array when no bracket is
 * selected, staged, or being dragged.
 */
export function resolveActiveBracketAxisTags(input: {
  selectedEntityKey: string | null;
  draggingEntityKey: string | null;
  draft: OrderBracketDraft | null;
  positions: ReadonlyArray<{
    id: string;
    side: 'Buy' | 'Sell';
    entryPrice: number;
    takeProfit: number | null;
    stopLoss: number | null;
  }>;
  orders: ReadonlyArray<{
    id: string;
    side: 'Buy' | 'Sell';
    price: number;
    takeProfit: number | null;
    stopLoss: number | null;
  }>;
}): BracketPriceAxisTagSpec[] {
  const { selectedEntityKey, draggingEntityKey, draft, positions, orders } = input;
  const draftKey = draft ? `${draft.kind}:${draft.id}` : null;
  const targetKey = draggingEntityKey ?? draftKey ?? selectedEntityKey;
  if (!targetKey) return [];

  let side: 'Buy' | 'Sell' | null = null;
  let entryPrice: number | null = null;
  let takeProfit: number | null = null;
  let stopLoss: number | null = null;

  if (draft && draftKey === targetKey) {
    side = draft.side;
    entryPrice = draft.entryPrice;
    takeProfit = draft.takeProfit;
    stopLoss = draft.stopLoss;
  } else if (targetKey.startsWith('position:')) {
    const id = targetKey.slice('position:'.length);
    const pos = positions.find((p) => p.id === id);
    if (pos) {
      side = pos.side;
      entryPrice = pos.entryPrice;
      takeProfit = pos.takeProfit;
      stopLoss = pos.stopLoss;
    }
  } else if (targetKey.startsWith('order:')) {
    const id = targetKey.slice('order:'.length);
    const ord = orders.find((o) => o.id === id);
    if (ord) {
      side = ord.side;
      entryPrice = ord.price;
      takeProfit = ord.takeProfit;
      stopLoss = ord.stopLoss;
    }
  }

  if (!side || entryPrice === null || !Number.isFinite(entryPrice) || entryPrice <= 0) {
    return [];
  }

  const tags: BracketPriceAxisTagSpec[] = [
    {
      level: 'entry',
      price: entryPrice,
      bgColor: side === 'Buy' ? '#2563eb' : '#f43f5e',
      textColor: '#ffffff',
    },
  ];

  if (takeProfit !== null && Number.isFinite(takeProfit) && takeProfit > 0) {
    tags.push({
      level: 'tp',
      price: takeProfit,
      bgColor: '#10b981',
      textColor: '#04060d',
    });
  }

  if (stopLoss !== null && Number.isFinite(stopLoss) && stopLoss > 0) {
    tags.push({
      level: 'sl',
      price: stopLoss,
      bgColor: '#00e0ff',
      textColor: '#04060d',
    });
  }

  return tags;
}

/**
 * Renders the TradingView/Sentinel-style translucent TP/SL staging zones and crisp
 * vertical bracket spine strictly while an order or position is actively being edited/dragged.
 */
export function renderActiveBracketZones(
  ctx: CanvasRenderingContext2D,
  mapper: Pick<CoordMapper, 'width' | 'height' | 'timeToX' | 'priceToY'>,
  zone: ActiveBracketZoneRenderInput | null
): void {
  if (!zone) return;
  const { width, height, timeToX, priceToY } = mapper;
  if (width <= 0 || height <= 0) return;

  const yEntry = priceToY(zone.entryPrice);
  if (yEntry === null || !Number.isFinite(yEntry)) return;

  const yTp =
    zone.takeProfit !== null && Number.isFinite(zone.takeProfit)
      ? priceToY(zone.takeProfit)
      : null;
  const ySl =
    zone.stopLoss !== null && Number.isFinite(zone.stopLoss)
      ? priceToY(zone.stopLoss)
      : null;

  const accentColor = zone.side === 'Buy' ? '#2563eb' : '#f43f5e';
  const tpColor = '#10b981';
  const slColor = '#00e0ff';

  // Anchor spine to execution/order bar X if visible, else clean right-of-pill offset
  let spineX: number | null =
    zone.anchorTimeSec != null ? timeToX(zone.anchorTimeSec) : null;
  if (spineX === null || !Number.isFinite(spineX) || spineX < 40 || spineX > width - 20) {
    spineX = zone.align === 'left' ? Math.min(width - 40, Math.max(210, width * 0.56)) : Math.max(40, width * 0.44);
  }
  const crispSpineX = Math.round(spineX) + 0.5;
  const crispEntryY = Math.round(yEntry) + 0.5;

  ctx.save();

  // 1. Translucent TP Profit Zone + subtle local dash-dot level line
  if (yTp !== null && Number.isFinite(yTp)) {
    const top = Math.min(yEntry, yTp);
    const zoneH = Math.abs(yTp - yEntry);
    if (top < height && top + zoneH > 0) {
      ctx.fillStyle = 'rgba(16, 185, 129, 0.11)';
      ctx.fillRect(0, Math.max(0, top), width, Math.min(height, top + zoneH) - Math.max(0, top));
    }
    const crispTpY = Math.round(yTp) + 0.5;
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.72)';
    ctx.lineWidth = 1;
    ctx.setLineDash([7, 3, 2, 3]);
    ctx.beginPath();
    ctx.moveTo(0, crispTpY);
    ctx.lineTo(crispSpineX, crispTpY);
    ctx.stroke();
  }

  // 2. Translucent SL Risk Zone + subtle local dash-dot level line
  if (ySl !== null && Number.isFinite(ySl)) {
    const top = Math.min(yEntry, ySl);
    const zoneH = Math.abs(ySl - yEntry);
    if (top < height && top + zoneH > 0) {
      ctx.fillStyle = 'rgba(0, 224, 255, 0.12)';
      ctx.fillRect(0, Math.max(0, top), width, Math.min(height, top + zoneH) - Math.max(0, top));
    }
    const crispSlY = Math.round(ySl) + 0.5;
    ctx.strokeStyle = 'rgba(0, 224, 255, 0.78)';
    ctx.lineWidth = 1;
    ctx.setLineDash([7, 3, 2, 3]);
    ctx.beginPath();
    ctx.moveTo(0, crispSlY);
    ctx.lineTo(crispSpineX, crispSlY);
    ctx.stroke();
  }

  // 3. Entry local connector line (left edge -> anchor node)
  ctx.setLineDash([]);
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(0, crispEntryY);
  ctx.lineTo(crispSpineX, crispEntryY);
  ctx.stroke();

  // 4. Vertical bracket spine linking Entry <-> TP / SL with crisp circular nodes
  const yEnds: number[] = [crispEntryY];
  if (yTp !== null && Number.isFinite(yTp)) yEnds.push(Math.round(yTp) + 0.5);
  if (ySl !== null && Number.isFinite(ySl)) yEnds.push(Math.round(ySl) + 0.5);
  if (yEnds.length > 1) {
    const minY = Math.min(...yEnds);
    const maxY = Math.max(...yEnds);
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(crispSpineX, minY);
    ctx.lineTo(crispSpineX, maxY);
    ctx.stroke();
  }

  // Entry filled dot
  ctx.beginPath();
  ctx.arc(crispSpineX, crispEntryY, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = accentColor;
  ctx.fill();
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = '#04060d';
  ctx.stroke();

  // TP hollow circle node
  if (yTp !== null && Number.isFinite(yTp)) {
    const crispTpY = Math.round(yTp) + 0.5;
    ctx.beginPath();
    ctx.arc(crispSpineX, crispTpY, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#04060d';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = tpColor;
    ctx.stroke();
  }

  // SL hollow circle node
  if (ySl !== null && Number.isFinite(ySl)) {
    const crispSlY = Math.round(ySl) + 0.5;
    ctx.beginPath();
    ctx.arc(crispSpineX, crispSlY, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#04060d';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = slColor;
    ctx.stroke();
  }

  ctx.restore();
}
