import type { BybitKline } from '../../shared/types.ts';

export type SmartSnapTag = 'O' | 'H' | 'L' | 'C' | 'SH' | 'SL';

export interface SmartMagnetSnap {
  time: number;
  price: number;
  x: number;
  y: number;
  tag: SmartSnapTag;
  label: string;
  isLocalPivot: boolean;
}

export interface SmartMagnetQuery {
  cursorX: number;
  cursorY: number;
  cursorTime: number;
  cursorPrice: number;
  klines: BybitKline[];
  timeToX: (time: number) => number | null;
  priceToY: (price: number) => number | null;
  /** Maximum 2D pixel distance to engage smart magnet snapping (default: 46px) */
  maxPixelRadius?: number;
  /** Number of bars left/right of nearest candle to scan for local Highs/Lows (default: 3) */
  barWindow?: number;
}

/**
 * Smart Magnet snapping for SMC structure drawing:
 * - Scans the cursor's candle neighborhood (±barWindow) for exact Local Swing Highs (SH),
 *   Local Swing Lows (SL), and candle Open / High / Low / Close levels.
 * - Uses 2D pixel distance with gentle priority weighting (0.72x) toward local High/Low swing
 *   pivots so BOS/CHoCH trendlines, horizontal levels, and Fibs lock cleanly onto wick extremes
 *   while still snapping accurately to candle Open/Close bodies when hovering near them.
 */
export function findSmartMagnetSnap(query: SmartMagnetQuery): SmartMagnetSnap | null {
  const {
    cursorX,
    cursorY,
    cursorTime,
    klines,
    timeToX,
    priceToY,
    maxPixelRadius = 46,
    barWindow = 3,
  } = query;

  const n = klines.length;
  if (n === 0) return null;

  // Binary search nearest candle index by timestamp
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (klines[mid].time < cursorTime) lo = mid + 1;
    else hi = mid;
  }
  let nearestIdx = lo;
  if (
    nearestIdx > 0 &&
    Math.abs(klines[nearestIdx - 1].time - cursorTime) <
      Math.abs(klines[nearestIdx].time - cursorTime)
  ) {
    nearestIdx -= 1;
  }

  const startIdx = Math.max(0, nearestIdx - barWindow);
  const endIdx = Math.min(n - 1, nearestIdx + barWindow);

  let bestSnap: SmartMagnetSnap | null = null;
  let bestScore = Infinity;

  for (let i = startIdx; i <= endIdx; i += 1) {
    const k = klines[i];
    const sx = timeToX(k.time);
    if (sx === null || !Number.isFinite(sx)) continue;

    const dx = sx - cursorX;
    if (Math.abs(dx) > maxPixelRadius * 1.4) continue;

    // Detect local swing High / Low (higher than immediate neighbors on both sides)
    const isLocalHigh =
      i > 0 &&
      i < n - 1 &&
      k.high >= klines[i - 1].high &&
      k.high >= klines[i + 1].high &&
      (k.high > klines[i - 1].high || k.high > klines[i + 1].high);
    const isLocalLow =
      i > 0 &&
      i < n - 1 &&
      k.low <= klines[i - 1].low &&
      k.low <= klines[i + 1].low &&
      (k.low < klines[i - 1].low || k.low < klines[i + 1].low);

    // For candles other than the nearest bar, consider local pivots (and extremes) so drawing
    // smoothly grabs nearby swing highs/lows without feeling sticky on distant candle bodies.
    const candidates: Array<{
      tag: SmartSnapTag;
      label: string;
      price: number;
      isLocalPivot: boolean;
      weight: number;
    }> = [];

    if (i === nearestIdx) {
      candidates.push(
        {
          tag: isLocalHigh ? 'SH' : 'H',
          label: isLocalHigh ? 'LOCAL HIGH' : 'HIGH',
          price: k.high,
          isLocalPivot: isLocalHigh,
          weight: isLocalHigh ? 0.72 : 0.92,
        },
        {
          tag: isLocalLow ? 'SL' : 'L',
          label: isLocalLow ? 'LOCAL LOW' : 'LOW',
          price: k.low,
          isLocalPivot: isLocalLow,
          weight: isLocalLow ? 0.72 : 0.92,
        },
        {
          tag: 'O',
          label: 'OPEN',
          price: k.open,
          isLocalPivot: false,
          weight: 1.0,
        },
        {
          tag: 'C',
          label: 'CLOSE',
          price: k.close,
          isLocalPivot: false,
          weight: 1.0,
        }
      );
    } else {
      if (isLocalHigh) {
        candidates.push({
          tag: 'SH',
          label: 'LOCAL HIGH',
          price: k.high,
          isLocalPivot: true,
          weight: 0.74,
        });
      }
      if (isLocalLow) {
        candidates.push({
          tag: 'SL',
          label: 'LOCAL LOW',
          price: k.low,
          isLocalPivot: true,
          weight: 0.74,
        });
      }
    }

    for (const cand of candidates) {
      const sy = priceToY(cand.price);
      if (sy === null || !Number.isFinite(sy)) continue;
      const dist = Math.hypot(dx, sy - cursorY);
      const effectiveRadius = cand.isLocalPivot ? maxPixelRadius : maxPixelRadius * 0.92;
      if (dist > effectiveRadius) continue;

      const score = dist * cand.weight;
      if (score < bestScore) {
        bestScore = score;
        bestSnap = {
          time: k.time,
          price: cand.price,
          x: sx,
          y: sy,
          tag: cand.tag,
          label: cand.label,
          isLocalPivot: cand.isLocalPivot,
        };
      }
    }
  }

  return bestSnap;
}
