import type { BybitInterval, BybitKline } from '../../shared/types';
import { intervalToSeconds } from './intervalParser';

export interface CrosshairSyncEvent {
  sourcePaneId: string;
  sourceSymbol?: string;
  sourceInterval?: BybitInterval;
  time: number | null;
  price: number | null;
}

export interface ResolvedSyncedCrosshair {
  /** True when the target pane should clear any active external crosshair */
  shouldClear: boolean;
  /** True when the broadcast originated from this same pane (no-op) */
  isSelf: boolean;
  /** Target timestamp in milliseconds for chart.renderer.setExternalCrosshair */
  timeMs: number | null;
  /** Target price level for chart.renderer.setExternalCrosshair */
  price: number | null;
  /** Matched candle on the target pane for synchronized OHLCV status line readout */
  matchedCandle: BybitKline | null;
}

/**
 * Resolves how a crosshair movement broadcast from one chart pane should be replicated
 * onto a sibling chart pane in a multi-pane layout (supporting both identical and
 * mixed symbols/timeframes across panes).
 */
export function resolveSyncedCrosshairTarget(params: {
  event: CrosshairSyncEvent | null;
  targetPaneId: string;
  targetSymbol: string;
  targetInterval: BybitInterval;
  targetKlines: readonly BybitKline[];
  syncEnabled: boolean;
}): ResolvedSyncedCrosshair {
  const { event, targetPaneId, targetSymbol, targetInterval, targetKlines, syncEnabled } = params;

  if (!syncEnabled) {
    return {
      shouldClear: true,
      isSelf: false,
      timeMs: null,
      price: null,
      matchedCandle: null,
    };
  }

  if (!event) {
    return {
      shouldClear: true,
      isSelf: false,
      timeMs: null,
      price: null,
      matchedCandle: null,
    };
  }

  if (event.sourcePaneId === targetPaneId) {
    return {
      shouldClear: false,
      isSelf: true,
      timeMs: null,
      price: null,
      matchedCandle: null,
    };
  }

  if (event.time === null || !Number.isFinite(event.time)) {
    return {
      shouldClear: true,
      isSelf: false,
      timeMs: null,
      price: null,
      matchedCandle: null,
    };
  }

  const tfSec = Math.max(60, intervalToSeconds(targetInterval));
  const alignedBucketSec = Math.floor(event.time / tfSec) * tfSec;

  // 1. Try exact timestamp match or timeframe-bucket aligned match
  let matchedCandle: BybitKline | null = null;
  for (let i = targetKlines.length - 1; i >= 0; i -= 1) {
    const c = targetKlines[i];
    if (c.time === event.time || c.time === alignedBucketSec) {
      matchedCandle = c;
      break;
    }
    if (c.time < alignedBucketSec) {
      // If within one bar span of the aligned bucket, snap to it
      if (event.time >= c.time && event.time < c.time + tfSec) {
        matchedCandle = c;
      }
      break;
    }
  }

  const resolvedTimeSec = matchedCandle ? matchedCandle.time : alignedBucketSec;
  const sameSymbol =
    Boolean(event.sourceSymbol) &&
    event.sourceSymbol?.toUpperCase() === targetSymbol.toUpperCase();

  let resolvedPrice: number | null = null;
  if (sameSymbol && event.price !== null && Number.isFinite(event.price)) {
    resolvedPrice = event.price;
  } else if (matchedCandle && Number.isFinite(matchedCandle.close)) {
    resolvedPrice = matchedCandle.close;
  } else if (event.price !== null && Number.isFinite(event.price)) {
    resolvedPrice = event.price;
  }

  return {
    shouldClear: false,
    isSelf: false,
    timeMs: resolvedTimeSec * 1000,
    price: resolvedPrice,
    matchedCandle,
  };
}
