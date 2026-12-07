import { BYBIT_INTERVALS, isCryptocapUsdtD, type BybitInterval } from '../../shared/types';

export interface WheelDrumSlot<T> {
  item: T;
  itemIndex: number;
  slotOffset: number;
  delta: number;
  translateY: number;
  scale: number;
  opacity: number;
  rotateX: number;
  isCenter: boolean;
}

/**
 * Strictly filters a selected watchlist's symbols to USDT pairs only,
 * preserving the watchlist's exact sorted order and deduplicating safely.
 */
export function filterWatchlistUsdtPairs(watchlist: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of watchlist) {
    const sym = raw.trim();
    if (!sym || seen.has(sym)) continue;
    if (isCryptocapUsdtD(sym)) continue;
    if (!sym.toUpperCase().endsWith('USDT')) continue;
    seen.add(sym);
    result.push(sym);
  }
  return result;
}

/**
 * Strictly returns ONLY timeframes present in the user's favorites list,
 * ordered canonically according to BYBIT_INTERVALS.
 */
export function filterFavoriteTimeframes(
  favoriteTimeframes: readonly BybitInterval[]
): BybitInterval[] {
  const favSet = new Set(favoriteTimeframes);
  return BYBIT_INTERVALS.filter((tf) => favSet.has(tf));
}

/**
 * Wraps or clamps an integer wheel index depending on loop mode and list size.
 */
export function wrapWheelIndex(index: number, length: number, loop: boolean): number {
  if (length <= 0) return 0;
  if (loop && length >= 3) {
    return ((index % length) + length) % length;
  }
  return Math.max(0, Math.min(length - 1, index));
}

/**
 * Computes up to 7 cylindrical 3D perspective drum slots centered around a continuous fractional index.
 * Matches the ChartsGG-style floating translucent wheel drum with smooth non-linear spacing,
 * progressive scale/opacity falloff, and zero duplicate items visible simultaneously.
 */
export function computeWheelDrumSlots<T>(
  items: readonly T[],
  fractionalIndex: number,
  loop = true,
  maxRadius = 3
): WheelDrumSlot<T>[] {
  const len = items.length;
  if (len === 0) return [];

  const shouldLoop = loop && len >= 3;
  const clampedFraction = shouldLoop
    ? fractionalIndex
    : Math.max(0, Math.min(len - 1, fractionalIndex));

  const baseIndex = Math.round(clampedFraction);
  const fracOffset = clampedFraction - baseIndex;

  // Determine symmetric slot offsets around 0 without showing duplicate items in short circular lists
  let minSlot = -maxRadius;
  let maxSlot = maxRadius;
  if (shouldLoop && len < maxRadius * 2 + 1) {
    const half = Math.floor((len - 1) / 2);
    minSlot = -half;
    maxSlot = len - 1 - half;
  }

  const slots: WheelDrumSlot<T>[] = [];
  for (let slotOffset = minSlot; slotOffset <= maxSlot; slotOffset += 1) {
    const rawIdx = baseIndex + slotOffset;
    if (!shouldLoop && (rawIdx < 0 || rawIdx >= len)) {
      continue;
    }
    const itemIndex = wrapWheelIndex(rawIdx, len, shouldLoop);
    const delta = slotOffset - fracOffset;
    const absDelta = Math.abs(delta);

    // Cylindrical drum projection: smooth non-linear vertical spacing, scale, tilt, and fade
    const angleRad = delta * 0.43;
    const translateY = Math.sin(angleRad) * 66;
    const scale = Math.max(0.48, 1 - absDelta * 0.165);
    const opacity = Math.max(0.18, 1 - absDelta * 0.255);
    const rotateX = -delta * 15;
    const isCenter = absDelta < 0.45;

    slots.push({
      item: items[itemIndex],
      itemIndex,
      slotOffset,
      delta,
      translateY,
      scale,
      opacity,
      rotateX,
      isCenter,
    });
  }

  return slots;
}
