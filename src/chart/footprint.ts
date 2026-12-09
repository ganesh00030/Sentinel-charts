import type { BybitKline, BybitTradePrint, FootprintMode } from '../../shared/types';

export type { FootprintMode };

export interface FootprintRowLevel {
  price: number;
  buy: number;
  sell: number;
  total: number;
  delta: number;
  cumDelta: number;
  isPoc: boolean;
  inValueArea: boolean;
  buyImbalance: boolean;
  sellImbalance: boolean;
  stackedBuy: boolean;
  stackedSell: boolean;
}

export interface CandleFootprintBar {
  time: number;
  candle: BybitKline;
  isTickExact: boolean;
  tradeCount: number;
  buyVolume: number;
  sellVolume: number;
  delta: number;
  maxDelta: number;
  minDelta: number;
  pocPrice: number | null;
  vahPrice: number | null;
  valPrice: number | null;
  loudestLevel: number;
  loudestDelta: number;
  loudestTotal: number;
  loudestCumDelta: number;
  rows: FootprintRowLevel[];
}

export interface FootprintSlotGeometry {
  slotLeft: number;
  slotWidth: number;
  candleLeft: number;
  candleWidth: number;
  cellsLeft: number;
  cellsWidth: number;
}

export interface TickLevelDeltaPoint {
  time: number;
  buyVolume: number;
  sellVolume: number;
  totalVolume: number;
  delta: number;
  deltaPct: number;
  cumDelta: number;
  maxDelta: number;
  minDelta: number;
  tradeCount: number;
  isTickExact: boolean;
}

interface MinuteTickBucket {
  minuteSec: number;
  buyVolume: number;
  sellVolume: number;
  delta: number;
  maxDelta: number;
  minDelta: number;
  tradeCount: number;
  /** Keyed by quantized tick index: Math.round(price / baseTick) */
  levels: Map<number, { price: number; buy: number; sell: number }>;
}

interface SymbolTickLedger {
  baseTick: number;
  minutes: Map<number, MinuteTickBucket>;
  seenTradeIds: Set<string>;
  seenOrder: string[];
  /** Epoch sec of earliest observed real trade print for this symbol */
  earliestPrintSec: number | null;
  version: number;
}

const MAX_MINUTE_BUCKETS_PER_SYMBOL = 2_880;
const MAX_SEEN_TRADES_PER_SYMBOL = 10_000;
const READABLE_ROW_PX = 15;
const IMBALANCE_RATIO = 2.5;
const IMBALANCE_FLOOR_RATIO = 0.04;
const STACKED_IMBALANCE_MIN = 3;
const VALUE_AREA_SHARE = 0.7;

export class TickFootprintStore {
  private readonly symbols = new Map<string, SymbolTickLedger>();

  private getOrCreateLedger(symbol: string, baseTickHint?: number): SymbolTickLedger {
    const key = symbol.trim().toUpperCase();
    let ledger = this.symbols.get(key);
    const resolvedTick =
      typeof baseTickHint === 'number' && Number.isFinite(baseTickHint) && baseTickHint > 0
        ? baseTickHint
        : 0.01;
    if (!ledger) {
      ledger = {
        baseTick: resolvedTick,
        minutes: new Map(),
        seenTradeIds: new Set(),
        seenOrder: [],
        earliestPrintSec: null,
        version: 0,
      };
      this.symbols.set(key, ledger);
    } else if (
      typeof baseTickHint === 'number' &&
      Number.isFinite(baseTickHint) &&
      baseTickHint > 0 &&
      ledger.minutes.size === 0
    ) {
      ledger.baseTick = baseTickHint;
    }
    return ledger;
  }

  public getVersion(symbol: string): number {
    return this.symbols.get(symbol.trim().toUpperCase())?.version ?? 0;
  }

  public clearSymbol(symbol: string): void {
    this.symbols.delete(symbol.trim().toUpperCase());
  }

  public ingestTrades(
    trades: readonly BybitTradePrint[],
    baseTickHint?: number
  ): number {
    let added = 0;
    for (let i = 0; i < trades.length; i += 1) {
      const t = trades[i];
      if (!t || !Number.isFinite(t.price) || t.price <= 0 || !Number.isFinite(t.qty) || t.qty <= 0) {
        continue;
      }
      const ledger = this.getOrCreateLedger(t.symbol, baseTickHint);
      const dedupeKey = t.tradeId
        ? t.tradeId
        : `${t.timeMs}:${t.side}:${t.price}:${t.qty}`;
      if (ledger.seenTradeIds.has(dedupeKey)) continue;

      ledger.seenTradeIds.add(dedupeKey);
      ledger.seenOrder.push(dedupeKey);
      if (ledger.seenOrder.length > MAX_SEEN_TRADES_PER_SYMBOL) {
        const dropCount = ledger.seenOrder.length - MAX_SEEN_TRADES_PER_SYMBOL;
        const removed = ledger.seenOrder.splice(0, dropCount);
        for (const oldKey of removed) {
          ledger.seenTradeIds.delete(oldKey);
        }
      }

      const tradeSec = Math.floor(t.timeMs / 1000);
      const minuteSec = Math.floor(tradeSec / 60) * 60;
      if (ledger.earliestPrintSec === null || tradeSec < ledger.earliestPrintSec) {
        ledger.earliestPrintSec = tradeSec;
      }

      let bucket = ledger.minutes.get(minuteSec);
      if (!bucket) {
        bucket = {
          minuteSec,
          buyVolume: 0,
          sellVolume: 0,
          delta: 0,
          maxDelta: 0,
          minDelta: 0,
          tradeCount: 0,
          levels: new Map(),
        };
        ledger.minutes.set(minuteSec, bucket);
        if (ledger.minutes.size > MAX_MINUTE_BUCKETS_PER_SYMBOL) {
          const oldestKey = ledger.minutes.keys().next().value;
          if (oldestKey !== undefined) {
            ledger.minutes.delete(oldestKey);
          }
        }
      }

      const tick = ledger.baseTick > 0 ? ledger.baseTick : 0.01;
      const tickIdx = Math.round(t.price / tick);
      const quantizedPrice = Number((tickIdx * tick).toPrecision(12));
      let lvl = bucket.levels.get(tickIdx);
      if (!lvl) {
        lvl = { price: quantizedPrice, buy: 0, sell: 0 };
        bucket.levels.set(tickIdx, lvl);
      }

      if (t.side === 'Buy') {
        lvl.buy += t.qty;
        bucket.buyVolume += t.qty;
        bucket.delta += t.qty;
      } else {
        lvl.sell += t.qty;
        bucket.sellVolume += t.qty;
        bucket.delta -= t.qty;
      }
      if (bucket.delta > bucket.maxDelta) bucket.maxDelta = bucket.delta;
      if (bucket.delta < bucket.minDelta) bucket.minDelta = bucket.delta;
      bucket.tradeCount += 1;
      ledger.version += 1;
      added += 1;
    }
    return added;
  }

  public getAggregatedBarPrints(
    symbol: string,
    barStartSec: number,
    barEndSec: number
  ): {
    hasPrints: boolean;
    buyVolume: number;
    sellVolume: number;
    delta: number;
    maxDelta: number;
    minDelta: number;
    tradeCount: number;
    rawLevels: Array<{ price: number; buy: number; sell: number }>;
  } | null {
    const ledger = this.symbols.get(symbol.trim().toUpperCase());
    if (!ledger || ledger.minutes.size === 0) return null;

    const firstMin = Math.floor(barStartSec / 60) * 60;
    const lastMin = Math.floor(Math.max(barStartSec, barEndSec - 1) / 60) * 60;
    const stepMin = 60;
    const spanMins = Math.round((lastMin - firstMin) / stepMin);

    let buyVolume = 0;
    let sellVolume = 0;
    let runningDelta = 0;
    let maxDelta = 0;
    let minDelta = 0;
    let tradeCount = 0;
    const mergedLevels = new Map<number, { price: number; buy: number; sell: number }>();

    if (spanMins <= 1500) {
      for (let m = firstMin; m <= lastMin; m += stepMin) {
        const b = ledger.minutes.get(m);
        if (!b) continue;
        buyVolume += b.buyVolume;
        sellVolume += b.sellVolume;
        const baseDelta = runningDelta;
        maxDelta = Math.max(maxDelta, baseDelta + b.maxDelta);
        minDelta = Math.min(minDelta, baseDelta + b.minDelta);
        runningDelta += b.delta;
        tradeCount += b.tradeCount;
        for (const [k, v] of b.levels) {
          const existing = mergedLevels.get(k);
          if (existing) {
            existing.buy += v.buy;
            existing.sell += v.sell;
          } else {
            mergedLevels.set(k, { price: v.price, buy: v.buy, sell: v.sell });
          }
        }
      }
    } else {
      const sorted = Array.from(ledger.minutes.values()).sort(
        (a, b) => a.minuteSec - b.minuteSec
      );
      for (const b of sorted) {
        if (b.minuteSec < firstMin || b.minuteSec > lastMin) continue;
        buyVolume += b.buyVolume;
        sellVolume += b.sellVolume;
        const baseDelta = runningDelta;
        maxDelta = Math.max(maxDelta, baseDelta + b.maxDelta);
        minDelta = Math.min(minDelta, baseDelta + b.minDelta);
        runningDelta += b.delta;
        tradeCount += b.tradeCount;
        for (const [k, v] of b.levels) {
          const existing = mergedLevels.get(k);
          if (existing) {
            existing.buy += v.buy;
            existing.sell += v.sell;
          } else {
            mergedLevels.set(k, { price: v.price, buy: v.buy, sell: v.sell });
          }
        }
      }
    }

    if (tradeCount === 0) return null;
    return {
      hasPrints: true,
      buyVolume,
      sellVolume,
      delta: runningDelta,
      maxDelta,
      minDelta,
      tradeCount,
      rawLevels: Array.from(mergedLevels.values()),
    };
  }
}

export const sharedFootprintStore = new TickFootprintStore();

/**
 * Tradoor `bar_delta` formula (`crates/core/src/indicators/flow.rs`):
 * Determines aggressive Buy vs Sell volume split deterministically from OHLC close location
 * when historical bars predate live WebSocket trade tape capture.
 */
export function estimateOhlcBarDelta(candle: BybitKline): {
  buyVolume: number;
  sellVolume: number;
  delta: number;
  buyShare: number;
} {
  const vol = Math.max(0, Number.isFinite(candle.volume) ? candle.volume : 0);
  if (vol <= 0) {
    return { buyVolume: 0, sellVolume: 0, delta: 0, buyShare: 0.5 };
  }
  const span = candle.high - candle.low;
  const rawShare = span > 0 ? (candle.close - candle.low) / span : 0.5;
  const buyShare = Math.max(0, Math.min(1, rawShare));
  const buyVolume = vol * buyShare;
  const sellVolume = vol - buyVolume;
  return {
    buyVolume,
    sellVolume,
    delta: buyVolume - sellVolume,
    buyShare,
  };
}

/**
 * Formats large trade counts & volumes identically to Tradoor's compact cell notation.
 */
export function formatFootprintCompactNumber(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs < 0.005) return '0';
  if (abs < 10) {
    const rounded = Number(abs.toFixed(2));
    return `${sign}${rounded}`;
  }
  if (abs < 1_000) {
    return `${sign}${Math.round(abs)}`;
  }
  if (abs < 1_000_000) {
    const k = abs / 1_000;
    return `${sign}${k >= 100 ? Math.round(k) : Number(k.toFixed(1))}k`;
  }
  if (abs < 1_000_000_000) {
    const m = abs / 1_000_000;
    return `${sign}${m >= 100 ? Math.round(m) : Number(m.toFixed(1))}m`;
  }
  const b = abs / 1_000_000_000;
  return `${sign}${b >= 100 ? Math.round(b) : Number(b.toFixed(1))}b`;
}

/**
 * Ports Tradoor `crates/render/src/footprint.rs` -> `row_step()`:
 * Selects a screen-wide quantized tick multiplier in `{1, 2, 2.5, 5} * 10^k * grid`
 * such that each footprint row renders at least `minRowPx` tall cleanly without overlapping labels.
 */
export function computeFootprintRowStep(params: {
  baseTick: number;
  referencePrice: number;
  priceToY: (price: number) => number | null;
  minRowPx?: number;
  maxBarsHeightPx?: number;
}): number {
  const grid =
    Number.isFinite(params.baseTick) && params.baseTick > 0
      ? params.baseTick
      : Math.max(1e-6, params.referencePrice * 0.0001);
  const minRowPx = params.minRowPx ?? READABLE_ROW_PX;
  const ref = Number.isFinite(params.referencePrice) && params.referencePrice > 0
    ? params.referencePrice
    : grid * 100;
  const y0 = params.priceToY(ref);
  if (y0 === null || !Number.isFinite(y0)) {
    return grid;
  }

  let chosen = grid;
  for (let exp = 0; exp < 12; exp += 1) {
    const power = Math.pow(10, exp);
    const mults = power >= 10 ? [1, 2, 2.5, 5] : [1, 2, 5];
    for (const m of mults) {
      const candidate = Number((grid * power * m).toPrecision(10));
      const y1 = params.priceToY(ref + candidate);
      if (y1 === null || !Number.isFinite(y1)) continue;
      const pxHeight = Math.abs(y0 - y1);
      chosen = candidate;
      if (pxHeight >= minRowPx) {
        return chosen;
      }
    }
  }
  return chosen;
}

/**
 * Computes Tradoor slot geometry (`crates/render/src/footprint.rs` -> `slot()`):
 * Reserves a slim OHLC candle bar on the left when slot width >= 24px and expands footprint
 * cells to fill the rest of the column cleanly.
 */
export function computeFootprintSlot(
  barCenterX: number,
  barSpacingPx: number
): FootprintSlotGeometry {
  const slotWidth = Math.max(2, Math.floor(barSpacingPx * 0.86));
  const slotLeft = Math.round(barCenterX - slotWidth / 2);
  if (slotWidth < 24) {
    return {
      slotLeft,
      slotWidth,
      candleLeft: slotLeft,
      candleWidth: 0,
      cellsLeft: slotLeft,
      cellsWidth: slotWidth,
    };
  }
  const candleWidth = Math.max(3, Math.min(9, Math.round(slotWidth * 0.1)));
  const gap = 2;
  const cellsLeft = slotLeft + candleWidth + gap;
  return {
    slotLeft,
    slotWidth,
    candleLeft: slotLeft,
    candleWidth,
    cellsLeft,
    cellsWidth: Math.max(4, slotWidth - candleWidth - gap),
  };
}

/**
 * Groups raw price levels onto one screen-wide quantized grid (`rowStep`),
 * identifies POC + 70% Value Area (`computeFootprintValueArea`), and tags
 * diagonal 2.5x imbalances + 3+ consecutive stacked imbalance rails (`crates/render/src/footprint.rs`).
 */
export function finalizeFootprintRows(
  rawLevels: ReadonlyArray<{ price: number; buy: number; sell: number }>,
  rowStep: number
): {
  rows: FootprintRowLevel[];
  pocPrice: number | null;
  vahPrice: number | null;
  valPrice: number | null;
  loudestLevel: number;
  loudestDelta: number;
  loudestTotal: number;
  loudestCumDelta: number;
} {
  if (rawLevels.length === 0 || !Number.isFinite(rowStep) || rowStep <= 0) {
    return {
      rows: [],
      pocPrice: null,
      vahPrice: null,
      valPrice: null,
      loudestLevel: 0,
      loudestDelta: 0,
      loudestTotal: 0,
      loudestCumDelta: 0,
    };
  }

  const bucketMap = new Map<number, { price: number; buy: number; sell: number }>();
  for (let i = 0; i < rawLevels.length; i += 1) {
    const lvl = rawLevels[i];
    if (!Number.isFinite(lvl.price)) continue;
    const gridIdx = Math.floor(lvl.price / rowStep + 1e-9);
    const snappedPrice = Number((gridIdx * rowStep).toPrecision(12));
    const cur = bucketMap.get(gridIdx);
    if (cur) {
      cur.buy += Math.max(0, lvl.buy);
      cur.sell += Math.max(0, lvl.sell);
    } else {
      bucketMap.set(gridIdx, {
        price: snappedPrice,
        buy: Math.max(0, lvl.buy),
        sell: Math.max(0, lvl.sell),
      });
    }
  }

  const sortedEntries = Array.from(bucketMap.entries()).sort((a, b) => a[0] - b[0]);
  if (sortedEntries.length === 0) {
    return {
      rows: [],
      pocPrice: null,
      vahPrice: null,
      valPrice: null,
      loudestLevel: 0,
      loudestDelta: 0,
      loudestTotal: 0,
      loudestCumDelta: 0,
    };
  }

  let totalVol = 0;
  let loudestLevel = 0;
  let loudestDelta = 0;
  let loudestTotal = 0;
  let pocIdx = 0;
  let pocTotal = -1;

  for (let i = 0; i < sortedEntries.length; i += 1) {
    const { buy, sell } = sortedEntries[i][1];
    const rowTotal = buy + sell;
    const rowDeltaAbs = Math.abs(buy - sell);
    totalVol += rowTotal;
    if (buy > loudestLevel) loudestLevel = buy;
    if (sell > loudestLevel) loudestLevel = sell;
    if (rowDeltaAbs > loudestDelta) loudestDelta = rowDeltaAbs;
    if (rowTotal > loudestTotal) loudestTotal = rowTotal;
    if (rowTotal > pocTotal) {
      pocTotal = rowTotal;
      pocIdx = i;
    }
  }

  // Value Area (70% volume expansion outward from POC)
  let vaLow = pocIdx;
  let vaHigh = pocIdx;
  let heldVol = sortedEntries[pocIdx][1].buy + sortedEntries[pocIdx][1].sell;
  const targetVol = totalVol * VALUE_AREA_SHARE;
  while (heldVol < targetVol && (vaLow > 0 || vaHigh + 1 < sortedEntries.length)) {
    const belowVol =
      vaLow > 0
        ? sortedEntries[vaLow - 1][1].buy + sortedEntries[vaLow - 1][1].sell
        : -1;
    const aboveVol =
      vaHigh + 1 < sortedEntries.length
        ? sortedEntries[vaHigh + 1][1].buy + sortedEntries[vaHigh + 1][1].sell
        : -1;
    if (aboveVol >= belowVol && aboveVol >= 0) {
      vaHigh += 1;
      heldVol += aboveVol;
    } else if (belowVol >= 0) {
      vaLow -= 1;
      heldVol += belowVol;
    } else {
      break;
    }
  }

  // Diagonal 2.5x Imbalance & Running Ladder Cumulative Delta (bottom -> top)
  const floorVol = loudestLevel * IMBALANCE_FLOOR_RATIO;
  let runningCumDelta = 0;
  let loudestCumDelta = 0;
  const rows: FootprintRowLevel[] = sortedEntries.map(([gridIdx, v], i) => {
    const delta = v.buy - v.sell;
    runningCumDelta += delta;
    if (Math.abs(runningCumDelta) > loudestCumDelta) {
      loudestCumDelta = Math.abs(runningCumDelta);
    }

    const prevEntry = i > 0 ? sortedEntries[i - 1] : null;
    const nextEntry = i + 1 < sortedEntries.length ? sortedEntries[i + 1] : null;
    const buyImbalance =
      prevEntry !== null &&
      prevEntry[0] === gridIdx - 1 &&
      v.buy >= floorVol &&
      v.buy >= IMBALANCE_RATIO * prevEntry[1].sell;
    const sellImbalance =
      nextEntry !== null &&
      nextEntry[0] === gridIdx + 1 &&
      v.sell >= floorVol &&
      v.sell >= IMBALANCE_RATIO * nextEntry[1].buy;

    return {
      price: v.price,
      buy: v.buy,
      sell: v.sell,
      total: v.buy + v.sell,
      delta,
      cumDelta: runningCumDelta,
      isPoc: i === pocIdx,
      inValueArea: i >= vaLow && i <= vaHigh,
      buyImbalance,
      sellImbalance,
      stackedBuy: false,
      stackedSell: false,
    };
  });

  // Stacked Imbalances (>= 3 adjacent rows on same side)
  const markStacked = (field: 'buyImbalance' | 'sellImbalance', target: 'stackedBuy' | 'stackedSell') => {
    let runStart = -1;
    for (let i = 0; i <= rows.length; i += 1) {
      const hit = i < rows.length && rows[i][field];
      const adjacentToPrev =
        hit &&
        runStart !== -1 &&
        i > 0 &&
        sortedEntries[i][0] === sortedEntries[i - 1][0] + 1;
      if (hit && runStart === -1) {
        runStart = i;
      } else if (!hit || !adjacentToPrev) {
        if (runStart !== -1 && i - runStart >= STACKED_IMBALANCE_MIN) {
          for (let k = runStart; k < i; k += 1) {
            rows[k][target] = true;
          }
        }
        runStart = hit ? i : -1;
      }
    }
  };
  markStacked('buyImbalance', 'stackedBuy');
  markStacked('sellImbalance', 'stackedSell');

  return {
    rows,
    pocPrice: rows[pocIdx]?.price ?? null,
    vahPrice: rows[vaHigh]?.price ?? null,
    valPrice: rows[vaLow]?.price ?? null,
    loudestLevel,
    loudestDelta,
    loudestTotal,
    loudestCumDelta,
  };
}

/**
 * Generates coherent, non-zero-sum OHLC-estimated price levels for historical bars
 * when live trade tape has not recorded that candle yet (`isTickExact = false`).
 */
export function synthesizeOhlcFootprintLevels(
  candle: BybitKline,
  rowStep: number
): {
  rawLevels: Array<{ price: number; buy: number; sell: number }>;
  buyVolume: number;
  sellVolume: number;
  delta: number;
} {
  const est = estimateOhlcBarDelta(candle);
  if (candle.volume <= 0 || !Number.isFinite(rowStep) || rowStep <= 0) {
    return {
      rawLevels: [],
      buyVolume: est.buyVolume,
      sellVolume: est.sellVolume,
      delta: est.delta,
    };
  }

  const lowIdx = Math.floor(candle.low / rowStep + 1e-9);
  const highIdx = Math.max(lowIdx, Math.floor(candle.high / rowStep + 1e-9));
  const rowCount = Math.min(180, highIdx - lowIdx + 1);
  const effectiveLowIdx = highIdx - rowCount + 1;

  const bodyLow = Math.min(candle.open, candle.close);
  const bodyHigh = Math.max(candle.open, candle.close);
  const isBull = candle.close >= candle.open;

  const weights: number[] = [];
  const positions: number[] = [];
  let weightSum = 0;

  for (let idx = effectiveLowIdx; idx <= highIdx; idx += 1) {
    const pLow = idx * rowStep;
    const pMid = pLow + rowStep * 0.5;
    const inBody = pMid >= bodyLow - rowStep * 0.25 && pMid <= bodyHigh + rowStep * 0.25;
    // Slight bell profile inside body matching Tradoor TPO/Volume cluster density
    const t = rowCount > 1 ? (idx - effectiveLowIdx) / (rowCount - 1) : 0.5;
    const centerBell = 1 - Math.abs(t - 0.5) * 0.4;
    const w = (inBody ? 2.6 : 1.0) * centerBell;
    weights.push(w);
    positions.push(t);
    weightSum += w;
  }

  const rawLevels: Array<{ price: number; buy: number; sell: number }> = [];
  for (let i = 0; i < weights.length; i += 1) {
    const idx = effectiveLowIdx + i;
    const price = Number((idx * rowStep).toPrecision(12));
    const rowTotal = (candle.volume * weights[i]) / Math.max(1e-9, weightSum);
    // Modulate local row buy ratio gently along bar height while preserving bar delta
    const posTilt = (positions[i] - 0.5) * (isBull ? 0.28 : -0.28);
    const localBuyShare = Math.max(0.08, Math.min(0.92, est.buyShare + posTilt));
    const buy = rowTotal * localBuyShare;
    const sell = Math.max(0, rowTotal - buy);
    rawLevels.push({ price, buy, sell });
  }

  // Normalize exact buy/sell sum to match OHLC estimate cleanly
  const curBuy = rawLevels.reduce((acc, r) => acc + r.buy, 0);
  const curSell = rawLevels.reduce((acc, r) => acc + r.sell, 0);
  if (curBuy > 0 && curSell > 0 && est.buyVolume > 0 && est.sellVolume > 0) {
    const buyScale = est.buyVolume / curBuy;
    const sellScale = est.sellVolume / curSell;
    for (const r of rawLevels) {
      r.buy *= buyScale;
      r.sell *= sellScale;
    }
  }

  return {
    rawLevels,
    buyVolume: est.buyVolume,
    sellVolume: est.sellVolume,
    delta: est.delta,
  };
}

/**
 * Builds complete footprint bars for a slice of visible klines using real Bybit
 * `publicTrade` prints whenever available (`isTickExact = true`) and OHLC close-location
 * synthesis (`isTickExact = false`) for historical bars prior to print coverage.
 */
export function buildCandleFootprintBars(params: {
  symbol: string;
  klines: readonly BybitKline[];
  intervalSec: number;
  rowStep: number;
  store?: TickFootprintStore;
}): CandleFootprintBar[] {
  const { symbol, klines, intervalSec, rowStep } = params;
  const store = params.store ?? sharedFootprintStore;
  const stepSec = Math.max(60, Math.round(intervalSec));

  return klines.map((candle) => {
    const live = store.getAggregatedBarPrints(symbol, candle.time, candle.time + stepSec);
    if (live && live.hasPrints && live.rawLevels.length > 0) {
      const finalized = finalizeFootprintRows(live.rawLevels, rowStep);
      return {
        time: candle.time,
        candle,
        isTickExact: true,
        tradeCount: live.tradeCount,
        buyVolume: live.buyVolume,
        sellVolume: live.sellVolume,
        delta: live.delta,
        maxDelta: live.maxDelta,
        minDelta: live.minDelta,
        ...finalized,
      };
    }

    const est = synthesizeOhlcFootprintLevels(candle, rowStep);
    const finalized = finalizeFootprintRows(est.rawLevels, rowStep);
    return {
      time: candle.time,
      candle,
      isTickExact: false,
      tradeCount: 0,
      buyVolume: est.buyVolume,
      sellVolume: est.sellVolume,
      delta: est.delta,
      maxDelta: Math.max(0, est.delta),
      minDelta: Math.min(0, est.delta),
      ...finalized,
    };
  });
}

/**
 * Computes per-bar Aggressive Buy vs Aggressive Sell volume, net Delta, intrabar MaxΔ/MinΔ,
 * and running Cumulative Delta (CVD) for the Tick-Level sub-graph directly below each candle.
 */
export function computeTickLevelDeltaSeries(params: {
  symbol: string;
  klines: readonly BybitKline[];
  intervalSec: number;
  store?: TickFootprintStore;
}): TickLevelDeltaPoint[] {
  const { symbol, klines, intervalSec } = params;
  const store = params.store ?? sharedFootprintStore;
  const stepSec = Math.max(60, Math.round(intervalSec));
  let cumDelta = 0;

  return klines.map((candle) => {
    const live = store.getAggregatedBarPrints(symbol, candle.time, candle.time + stepSec);
    if (live && live.hasPrints) {
      const totalVolume = live.buyVolume + live.sellVolume;
      const deltaPct = totalVolume > 0 ? (live.delta / totalVolume) * 100 : 0;
      cumDelta += live.delta;
      return {
        time: candle.time,
        buyVolume: live.buyVolume,
        sellVolume: live.sellVolume,
        totalVolume,
        delta: live.delta,
        deltaPct,
        cumDelta,
        maxDelta: live.maxDelta,
        minDelta: live.minDelta,
        tradeCount: live.tradeCount,
        isTickExact: true,
      };
    }

    const est = estimateOhlcBarDelta(candle);
    const totalVolume = est.buyVolume + est.sellVolume;
    const deltaPct = totalVolume > 0 ? (est.delta / totalVolume) * 100 : 0;
    cumDelta += est.delta;
    return {
      time: candle.time,
      buyVolume: est.buyVolume,
      sellVolume: est.sellVolume,
      totalVolume,
      delta: est.delta,
      deltaPct,
      cumDelta,
      maxDelta: Math.max(0, est.delta),
      minDelta: Math.min(0, est.delta),
      tradeCount: 0,
      isTickExact: false,
    };
  });
}

export type FootprintHeatmapSide = 'buy' | 'sell' | 'total';

export interface FootprintHeatmapColorInput {
  /** Normalized volume ratio in [0, 1] (0 = lowest volume, 1 = peak volume) */
  intensity: number;
  /** Directional or total volume palette */
  side: FootprintHeatmapSide;
  /** Whether the level is a diagonal 2.5x imbalance */
  isImbalance?: boolean;
}

export interface FootprintHeatmapColorResult {
  fill: string;
  trackFill: string;
  textColor: string;
  level: number;
  alpha: number;
  saturation: number;
}

interface HeatmapHslStop {
  t: number;
  h: number;
  s: number;
  l: number;
  a: number;
}

const BUY_HEATMAP_STOPS: readonly HeatmapHslStop[] = [
  { t: 0.0, h: 170, s: 24, l: 16, a: 0.24 },
  { t: 0.35, h: 164, s: 58, l: 28, a: 0.5 },
  { t: 0.7, h: 158, s: 84, l: 42, a: 0.78 },
  { t: 1.0, h: 154, s: 100, l: 50, a: 0.94 },
];

const SELL_HEATMAP_STOPS: readonly HeatmapHslStop[] = [
  { t: 0.0, h: 342, s: 24, l: 17, a: 0.24 },
  { t: 0.35, h: 346, s: 58, l: 32, a: 0.5 },
  { t: 0.7, h: 349, s: 84, l: 48, a: 0.78 },
  { t: 1.0, h: 352, s: 100, l: 58, a: 0.94 },
];

// Thermal Inferno-inspired ramp: cool desaturated indigo -> violet -> crimson -> vivid saturated molten amber-orange
const TOTAL_HEATMAP_STOPS: readonly HeatmapHslStop[] = [
  { t: 0.0, h: 232, s: 26, l: 18, a: 0.24 },
  { t: 0.35, h: 286, s: 60, l: 34, a: 0.52 },
  { t: 0.7, h: 346, s: 86, l: 48, a: 0.8 },
  { t: 1.0, h: 388, s: 100, l: 56, a: 0.95 },
];

function hslToRgb(hDeg: number, sPct: number, lPct: number): { r: number; g: number; b: number } {
  const h = ((hDeg % 360) + 360) % 360;
  const s = Math.max(0, Math.min(1, sPct / 100));
  const l = Math.max(0, Math.min(1, lPct / 100));
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (h < 60) {
    rp = c;
    gp = x;
  } else if (h < 120) {
    rp = x;
    gp = c;
  } else if (h < 180) {
    gp = c;
    bp = x;
  } else if (h < 240) {
    gp = x;
    bp = c;
  } else if (h < 300) {
    rp = x;
    bp = c;
  } else {
    rp = c;
    bp = x;
  }
  return {
    r: Math.round((rp + m) * 255),
    g: Math.round((gp + m) * 255),
    b: Math.round((bp + m) * 255),
  };
}

function sampleHeatmapRamp(stops: readonly HeatmapHslStop[], t: number): {
  r: number;
  g: number;
  b: number;
  a: number;
  s: number;
} {
  const clamped = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i += 1) {
    const s0 = stops[i];
    const s1 = stops[i + 1];
    if (clamped <= s1.t || i === stops.length - 2) {
      const span = Math.max(1e-6, s1.t - s0.t);
      const u = Math.max(0, Math.min(1, (clamped - s0.t) / span));
      const h = s0.h + (s1.h - s0.h) * u;
      const s = s0.s + (s1.s - s0.s) * u;
      const l = s0.l + (s1.l - s0.l) * u;
      const a = s0.a + (s1.a - s0.a) * u;
      const rgb = hslToRgb(h, s, l);
      return { ...rgb, a, s: s / 100 };
    }
  }
  const last = stops[stops.length - 1];
  const rgb = hslToRgb(last.h, last.s, last.l);
  return { ...rgb, a: last.a, s: last.s / 100 };
}

/**
 * Maps a normalized footprint volume intensity `[0, 1]` to a multi-stop HSL heat-map gradient
 * where low-volume levels appear muted/desaturated and peak-volume areas glow saturated,
 * with automatic foreground text contrast switching at luminous peaks.
 */
export function computeFootprintHeatmapColor(
  input: FootprintHeatmapColorInput
): FootprintHeatmapColorResult {
  const raw = Number.isFinite(input.intensity) ? Math.max(0, Math.min(1, input.intensity)) : 0;
  const level = raw > 0 ? Math.pow(raw, 0.72) : 0;
  const stops =
    input.side === 'buy'
      ? BUY_HEATMAP_STOPS
      : input.side === 'sell'
        ? SELL_HEATMAP_STOPS
        : TOTAL_HEATMAP_STOPS;

  const { r, g, b, a, s } = sampleHeatmapRamp(stops, level);
  const alpha = Number(a.toFixed(3));
  const trackAlpha = Number(Math.max(0.1, a * 0.28).toFixed(3));
  const saturation = Number(s.toFixed(4));

  // Perceived relative luminance composited over Sentinel dark canvas (#04060d)
  const compR = r * a + 4 * (1 - a);
  const compG = g * a + 6 * (1 - a);
  const compB = b * a + 13 * (1 - a);
  const luminance = (0.299 * compR + 0.587 * compG + 0.114 * compB) / 255;

  let textColor: string;
  if (luminance >= 0.56) {
    textColor = '#04060d';
  } else if (input.isImbalance) {
    textColor = input.side === 'buy' ? '#a7f3d0' : input.side === 'sell' ? '#fecdd3' : '#cffafe';
  } else if (level < 0.16) {
    textColor = '#cbd5e1';
  } else {
    textColor = '#f8fafc';
  }

  return {
    fill: `rgba(${r}, ${g}, ${b}, ${alpha})`,
    trackFill: `rgba(${r}, ${g}, ${b}, ${trackAlpha})`,
    textColor,
    level,
    alpha,
    saturation,
  };
}

