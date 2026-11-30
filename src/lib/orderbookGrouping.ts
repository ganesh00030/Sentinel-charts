import type { OrderbookLevel } from '../../shared/types';

/**
 * Computes the number of fractional decimal places represented by a positive tick size.
 * Handles scientific notation (e.g. 1e-5) safely without float drift.
 */
export function getDecimalsForTickSize(tickSize: number, fallbackScale = 2): number {
  if (!Number.isFinite(tickSize) || tickSize <= 0) return Math.max(0, Math.min(8, fallbackScale));
  if (tickSize >= 1) {
    const rounded = Math.round(tickSize);
    if (Math.abs(tickSize - rounded) < 1e-9) return 0;
  }
  const str = tickSize.toExponential();
  const [mantissa, expPart] = str.split('e');
  const exp = Number(expPart ?? 0);
  const dotIdx = mantissa.indexOf('.');
  const mantissaDecimals =
    dotIdx >= 0 ? mantissa.slice(dotIdx + 1).replace(/0+$/, '').length : 0;
  return Math.max(0, Math.min(8, mantissaDecimals - exp));
}

/**
 * Formats a tick size value cleanly for UI controls (e.g., 0.1 -> "0.1", 5 -> "5", 0.0005 -> "0.0005").
 */
export function formatTickSizeLabel(tickSize: number): string {
  const decimals = getDecimalsForTickSize(tickSize, 2);
  return tickSize.toFixed(decimals);
}

/**
 * Returns a clean, ascending list of selectable orderbook grouping tick sizes tailored
 * to the instrument's exchange tick size and price scale (e.g., [0.1, 0.5, 1, 5, 10, 50] for BTCUSDT).
 */
export function getSelectableTickSizes(
  baseTickSize?: number,
  priceScale = 2,
  referencePrice?: number
): number[] {
  const fallbackTick = Math.pow(10, -Math.max(0, Math.min(8, priceScale)));
  const rawBase =
    typeof baseTickSize === 'number' && Number.isFinite(baseTickSize) && baseTickSize > 0
      ? baseTickSize
      : referencePrice && referencePrice >= 1_000
        ? Math.max(fallbackTick, 0.1)
        : fallbackTick;

  // Normalize base tick to clean decimal representation
  const baseDecimals = getDecimalsForTickSize(rawBase, priceScale);
  const cleanBase = Number(rawBase.toFixed(baseDecimals));

  // Build ergonomic multiplier ladder: 1x, 5x, 10x, 50x, 100x, 500x
  const multipliers = [1, 5, 10, 50, 100, 500];
  const candidates = new Set<number>();

  for (const m of multipliers) {
    const step = Number((cleanBase * m).toFixed(Math.max(0, baseDecimals)));
    if (step > 0 && Number.isFinite(step)) {
      candidates.add(step);
    }
  }

  // Ensure standard institutional grouping increments (0.1, 1, 5, 10) are included whenever
  // they are at least the instrument's minimum tick size and sensible relative to price
  const standardSteps = [0.1, 1, 5, 10];
  for (const s of standardSteps) {
    if (s >= cleanBase - 1e-12) {
      if (!referencePrice || referencePrice <= 0 || s <= referencePrice * 0.25) {
        candidates.add(s);
      }
    }
  }

  const sorted = Array.from(candidates).sort((a, b) => a - b);
  if (sorted.length <= 6) return sorted;

  // For high-priced instruments (>= $1000) with ultra-fine base ticks (e.g. 0.01), drop sub-0.1 steps first
  // so 0.1, 1, 5, 10 remain accessible in the 6-step ladder
  if (referencePrice && referencePrice >= 1_000) {
    const highPriceFiltered = sorted.filter((s) => s >= 0.1 - 1e-12);
    if (highPriceFiltered.length >= 4) {
      return highPriceFiltered.slice(0, 6);
    }
  }

  return sorted.slice(0, 6);
}

/**
 * Groups raw orderbook levels into exact tick-size buckets without floating-point drift.
 * - Bids floor DOWN to the nearest tick multiple (sorted descending).
 * - Asks ceil UP to the nearest tick multiple (sorted ascending) so bids/asks never overlap.
 */
export function groupOrderbookLevels(
  levels: readonly OrderbookLevel[],
  tickSize: number,
  side: 'bid' | 'ask',
  maxLevels = 50
): OrderbookLevel[] {
  if (levels.length === 0) return [];
  if (!Number.isFinite(tickSize) || tickSize <= 0) {
    return levels
      .slice()
      .sort((a, b) => (side === 'bid' ? b.price - a.price : a.price - b.price))
      .slice(0, maxLevels);
  }

  const tickDecimals = getDecimalsForTickSize(tickSize, 2);
  // Use integer scale high enough to avoid floating-point modulo errors
  const scalePow = Math.pow(10, Math.min(10, tickDecimals + 4));
  const scaledTick = Math.round(tickSize * scalePow);
  if (scaledTick <= 0) {
    return levels
      .slice()
      .sort((a, b) => (side === 'bid' ? b.price - a.price : a.price - b.price))
      .slice(0, maxLevels);
  }

  const buckets = new Map<number, number>();

  for (const level of levels) {
    if (!Number.isFinite(level.price) || !Number.isFinite(level.size) || level.size <= 0) {
      continue;
    }
    const scaledPrice = Math.round(level.price * scalePow);
    const bucketIdx =
      side === 'bid'
        ? Math.floor(scaledPrice / scaledTick)
        : Math.ceil(scaledPrice / scaledTick);
    const bucketPrice = Number(((bucketIdx * scaledTick) / scalePow).toFixed(tickDecimals));
    buckets.set(bucketPrice, (buckets.get(bucketPrice) ?? 0) + level.size);
  }

  return Array.from(buckets.entries())
    .map(([price, size]) => ({
      price,
      size: Number(size.toFixed(8)),
    }))
    .sort((a, b) => (side === 'bid' ? b.price - a.price : a.price - b.price))
    .slice(0, maxLevels);
}
