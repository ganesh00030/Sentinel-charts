import {
  evaluateTrendlinePriceAt,
  isTrendlineAlertCondition,
  type AlertConditionType,
  type BybitKline,
  type TrendlineAlertGeometry,
} from '../../shared/types.ts';
import { computeEMA, computeRSI } from '../../src/chart/indicators.ts';
import { computeSmcAnalysis } from '../../src/chart/smc.ts';

export interface AlertEvaluationResult {
  triggered: boolean;
  triggerPrice: number;
  message: string;
}

export function isRectangleCondition(conditionType: AlertConditionType): boolean {
  return (
    conditionType === 'rect_enter' ||
    conditionType === 'rect_exit' ||
    conditionType === 'rect_inside' ||
    conditionType === 'rect_outside'
  );
}

function formatTrendlineLevel(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (Math.abs(n) >= 1000) return String(Number(n.toFixed(2)));
  if (Math.abs(n) >= 1) return String(Number(n.toFixed(4)));
  return Number(n.toPrecision(6)).toString();
}

export function evaluatePriceAlert(
  conditionType: AlertConditionType,
  thresholdValue: number,
  symbol: string,
  prevPrice: number | null,
  currentPrice: number,
  thresholdUpper?: number | null,
  trendline?: TrendlineAlertGeometry | null,
  prevTimeMs?: number | null,
  currentTimeMs: number = Date.now()
): AlertEvaluationResult | null {
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) return null;

  if (conditionType === 'price_above') {
    const crossed =
      prevPrice !== null
        ? prevPrice < thresholdValue && currentPrice >= thresholdValue
        : currentPrice >= thresholdValue;
    if (crossed) {
      return {
        triggered: true,
        triggerPrice: currentPrice,
        message: `${symbol} crossed above ${thresholdValue} (Last: ${currentPrice})`,
      };
    }
  }

  if (conditionType === 'price_below') {
    const crossed =
      prevPrice !== null
        ? prevPrice > thresholdValue && currentPrice <= thresholdValue
        : currentPrice <= thresholdValue;
    if (crossed) {
      return {
        triggered: true,
        triggerPrice: currentPrice,
        message: `${symbol} crossed below ${thresholdValue} (Last: ${currentPrice})`,
      };
    }
  }

  if (isRectangleCondition(conditionType)) {
    const upperRaw =
      typeof thresholdUpper === 'number' && Number.isFinite(thresholdUpper) && thresholdUpper > 0
        ? thresholdUpper
        : thresholdValue;
    if (!Number.isFinite(thresholdValue) || thresholdValue <= 0 || upperRaw <= 0) return null;
    const low = Math.min(thresholdValue, upperRaw);
    const high = Math.max(thresholdValue, upperRaw);
    const isInside = (p: number) => p >= low && p <= high;
    const nowInside = isInside(currentPrice);
    const wasInside = prevPrice !== null ? isInside(prevPrice) : null;

    if (conditionType === 'rect_enter') {
      if (wasInside === false && nowInside) {
        return {
          triggered: true,
          triggerPrice: currentPrice,
          message: `${symbol} entered rectangle ${low}–${high} (Last: ${currentPrice})`,
        };
      }
      return null;
    }

    if (conditionType === 'rect_exit') {
      if (wasInside === true && !nowInside) {
        return {
          triggered: true,
          triggerPrice: currentPrice,
          message: `${symbol} exited rectangle ${low}–${high} (Last: ${currentPrice})`,
        };
      }
      return null;
    }

    if (conditionType === 'rect_inside') {
      if (nowInside) {
        return {
          triggered: true,
          triggerPrice: currentPrice,
          message: `${symbol} inside rectangle ${low}–${high} (Last: ${currentPrice})`,
        };
      }
      return null;
    }

    if (conditionType === 'rect_outside') {
      if (!nowInside) {
        return {
          triggered: true,
          triggerPrice: currentPrice,
          message: `${symbol} outside rectangle ${low}–${high} (Last: ${currentPrice})`,
        };
      }
      return null;
    }
  }

  if (isTrendlineAlertCondition(conditionType)) {
    if (!trendline) return null;
    const currLinePrice = evaluateTrendlinePriceAt(trendline, currentTimeMs);
    if (currLinePrice === null || currLinePrice <= 0) return null;
    const lineLabel = formatTrendlineLevel(currLinePrice);
    const prevLinePrice =
      typeof prevTimeMs === 'number' && Number.isFinite(prevTimeMs)
        ? evaluateTrendlinePriceAt(trendline, prevTimeMs)
        : currLinePrice;

    if (conditionType === 'trendline_cross_up') {
      if (
        prevPrice !== null &&
        prevLinePrice !== null &&
        prevPrice < prevLinePrice &&
        currentPrice >= currLinePrice
      ) {
        return {
          triggered: true,
          triggerPrice: currentPrice,
          message: `${symbol} crossed above trendline ${lineLabel} (Last: ${currentPrice})`,
        };
      }
      return null;
    }

    if (conditionType === 'trendline_cross_down') {
      if (
        prevPrice !== null &&
        prevLinePrice !== null &&
        prevPrice > prevLinePrice &&
        currentPrice <= currLinePrice
      ) {
        return {
          triggered: true,
          triggerPrice: currentPrice,
          message: `${symbol} crossed below trendline ${lineLabel} (Last: ${currentPrice})`,
        };
      }
      return null;
    }

    if (conditionType === 'trendline_cross') {
      if (
        prevPrice !== null &&
        prevLinePrice !== null &&
        ((prevPrice < prevLinePrice && currentPrice >= currLinePrice) ||
          (prevPrice > prevLinePrice && currentPrice <= currLinePrice))
      ) {
        const dirWord = currentPrice >= currLinePrice ? 'crossed above' : 'crossed below';
        return {
          triggered: true,
          triggerPrice: currentPrice,
          message: `${symbol} ${dirWord} trendline ${lineLabel} (Last: ${currentPrice})`,
        };
      }
      return null;
    }

    if (conditionType === 'trendline_above') {
      if (currentPrice > currLinePrice) {
        return {
          triggered: true,
          triggerPrice: currentPrice,
          message: `${symbol} above trendline ${lineLabel} (Last: ${currentPrice})`,
        };
      }
      return null;
    }

    if (conditionType === 'trendline_below') {
      if (currentPrice < currLinePrice) {
        return {
          triggered: true,
          triggerPrice: currentPrice,
          message: `${symbol} below trendline ${lineLabel} (Last: ${currentPrice})`,
        };
      }
      return null;
    }
  }

  return null;
}

/**
 * Evaluates a price, rectangle, or trendline alert against a 1-minute (or custom-interval) candle.
 * Enforces strict post-creation guards so historical wicks from before the alert was armed never
 * cause false triggers:
 *  - Candles closing at or before `ruleCreatedAtMs` are ignored.
 *  - Candles straddling `ruleCreatedAtMs` (`startTimeMs < ruleCreatedAtMs < closeTimeMs`) only check
 *    their confirmed `close` price (never intra-bar `high`/`low`).
 *  - Candles opened strictly at or after `ruleCreatedAtMs` evaluate full `[low, high]` wick touch.
 */
export function evaluatePriceAlertOnCandle(params: {
  conditionType: AlertConditionType;
  thresholdValue: number;
  symbol: string;
  bar: BybitKline;
  prevBarClose?: number | null;
  ruleCreatedAtMs: number;
  thresholdUpper?: number | null;
  trendline?: TrendlineAlertGeometry | null;
  intervalSec?: number;
  nowMs?: number;
}): AlertEvaluationResult | null {
  const {
    conditionType,
    thresholdValue,
    symbol,
    bar,
    prevBarClose = null,
    ruleCreatedAtMs,
    thresholdUpper,
    trendline,
    intervalSec = 60,
    nowMs = Date.now(),
  } = params;

  const startTimeMs =
    typeof bar.startTimeMs === 'number' && Number.isFinite(bar.startTimeMs) && bar.startTimeMs > 0
      ? bar.startTimeMs
      : bar.time * 1000;
  const closeTimeMs = startTimeMs + intervalSec * 1000;

  if (
    !Number.isFinite(bar.high) ||
    !Number.isFinite(bar.low) ||
    !Number.isFinite(bar.close) ||
    !Number.isFinite(bar.open) ||
    bar.high <= 0 ||
    bar.low <= 0 ||
    bar.close <= 0
  ) {
    return null;
  }

  // Entire bar finished before the alert was created
  if (closeTimeMs <= ruleCreatedAtMs) return null;

  const fullBarAfterCreation = startTimeMs >= ruleCreatedAtMs;
  const barConfirmedClosed = Boolean(bar.confirm) || nowMs >= closeTimeMs;

  if (!fullBarAfterCreation) {
    if (!barConfirmedClosed) return null;
    if (conditionType === 'price_above' && bar.close >= thresholdValue) {
      return {
        triggered: true,
        triggerPrice: bar.close,
        message: `${symbol} crossed above ${thresholdValue} (Close: ${bar.close})`,
      };
    }
    if (conditionType === 'price_below' && bar.close <= thresholdValue) {
      return {
        triggered: true,
        triggerPrice: bar.close,
        message: `${symbol} crossed below ${thresholdValue} (Close: ${bar.close})`,
      };
    }
    if (isRectangleCondition(conditionType)) {
      const upperRaw =
        typeof thresholdUpper === 'number' && Number.isFinite(thresholdUpper) && thresholdUpper > 0
          ? thresholdUpper
          : thresholdValue;
      if (!Number.isFinite(thresholdValue) || thresholdValue <= 0 || upperRaw <= 0) return null;
      const low = Math.min(thresholdValue, upperRaw);
      const high = Math.max(thresholdValue, upperRaw);
      const inside = bar.close >= low && bar.close <= high;
      if (conditionType === 'rect_inside' && inside) {
        return {
          triggered: true,
          triggerPrice: bar.close,
          message: `${symbol} inside rectangle ${low}–${high} (Close: ${bar.close})`,
        };
      }
      if (conditionType === 'rect_outside' && !inside) {
        return {
          triggered: true,
          triggerPrice: bar.close,
          message: `${symbol} outside rectangle ${low}–${high} (Close: ${bar.close})`,
        };
      }
    }
    if (isTrendlineAlertCondition(conditionType) && trendline) {
      const lineClose = evaluateTrendlinePriceAt(trendline, closeTimeMs);
      if (lineClose !== null && lineClose > 0) {
        const lineLabel = formatTrendlineLevel(lineClose);
        if (conditionType === 'trendline_above' && bar.close > lineClose) {
          return {
            triggered: true,
            triggerPrice: bar.close,
            message: `${symbol} above trendline ${lineLabel} (Close: ${bar.close})`,
          };
        }
        if (conditionType === 'trendline_below' && bar.close < lineClose) {
          return {
            triggered: true,
            triggerPrice: bar.close,
            message: `${symbol} below trendline ${lineLabel} (Close: ${bar.close})`,
          };
        }
      }
    }
    return null;
  }

  // Full bar strictly opened at or after rule creation: safe to check intra-bar high/low wicks
  if (conditionType === 'price_above') {
    if (bar.high >= thresholdValue) {
      return {
        triggered: true,
        triggerPrice: bar.high,
        message: `${symbol} crossed above ${thresholdValue} (High: ${bar.high})`,
      };
    }
    return null;
  }

  if (conditionType === 'price_below') {
    if (bar.low <= thresholdValue) {
      return {
        triggered: true,
        triggerPrice: bar.low,
        message: `${symbol} crossed below ${thresholdValue} (Low: ${bar.low})`,
      };
    }
    return null;
  }

  if (isRectangleCondition(conditionType)) {
    const upperRaw =
      typeof thresholdUpper === 'number' && Number.isFinite(thresholdUpper) && thresholdUpper > 0
        ? thresholdUpper
        : thresholdValue;
    if (!Number.isFinite(thresholdValue) || thresholdValue <= 0 || upperRaw <= 0) return null;
    const low = Math.min(thresholdValue, upperRaw);
    const high = Math.max(thresholdValue, upperRaw);
    const isInside = (p: number) => p >= low && p <= high;
    const refBefore = prevBarClose !== null && Number.isFinite(prevBarClose) ? prevBarClose : bar.open;
    const barOverlaps = bar.low <= high && bar.high >= low;
    const barExits = bar.low < low || bar.high > high;

    if (conditionType === 'rect_enter' && !isInside(refBefore) && barOverlaps) {
      const triggerPx = refBefore > high ? high : low;
      return {
        triggered: true,
        triggerPrice: triggerPx,
        message: `${symbol} entered rectangle ${low}–${high} (Last: ${bar.close})`,
      };
    }
    if (conditionType === 'rect_exit' && isInside(refBefore) && barExits) {
      const triggerPx = bar.high > high ? bar.high : bar.low;
      return {
        triggered: true,
        triggerPrice: triggerPx,
        message: `${symbol} exited rectangle ${low}–${high} (Last: ${bar.close})`,
      };
    }
    if (conditionType === 'rect_inside' && barOverlaps) {
      return {
        triggered: true,
        triggerPrice: bar.close,
        message: `${symbol} inside rectangle ${low}–${high} (Last: ${bar.close})`,
      };
    }
    if (conditionType === 'rect_outside' && barExits) {
      const triggerPx = bar.high > high ? bar.high : bar.low;
      return {
        triggered: true,
        triggerPrice: triggerPx,
        message: `${symbol} outside rectangle ${low}–${high} (Last: ${bar.close})`,
      };
    }
    return null;
  }

  if (isTrendlineAlertCondition(conditionType)) {
    if (!trendline) return null;
    const lineStart = evaluateTrendlinePriceAt(trendline, startTimeMs);
    const lineEnd = evaluateTrendlinePriceAt(trendline, closeTimeMs);
    if (lineStart === null || lineEnd === null || lineStart <= 0 || lineEnd <= 0) return null;
    const lineLabel = formatTrendlineLevel(lineEnd);
    const refBefore = prevBarClose !== null && Number.isFinite(prevBarClose) ? prevBarClose : bar.open;
    const refLine = lineStart;
    const crossedUp = refBefore < refLine && bar.high >= lineEnd;
    const crossedDown = refBefore > refLine && bar.low <= lineEnd;

    if (conditionType === 'trendline_cross_up' && crossedUp) {
      return {
        triggered: true,
        triggerPrice: bar.high,
        message: `${symbol} crossed above trendline ${lineLabel} (High: ${bar.high})`,
      };
    }
    if (conditionType === 'trendline_cross_down' && crossedDown) {
      return {
        triggered: true,
        triggerPrice: bar.low,
        message: `${symbol} crossed below trendline ${lineLabel} (Low: ${bar.low})`,
      };
    }
    if (conditionType === 'trendline_cross' && (crossedUp || crossedDown)) {
      const dirWord = crossedUp ? 'crossed above' : 'crossed below';
      const triggerPx = crossedUp ? bar.high : bar.low;
      return {
        triggered: true,
        triggerPrice: triggerPx,
        message: `${symbol} ${dirWord} trendline ${lineLabel} (Last: ${bar.close})`,
      };
    }
    if (conditionType === 'trendline_above' && bar.high > lineEnd) {
      return {
        triggered: true,
        triggerPrice: bar.high,
        message: `${symbol} above trendline ${lineLabel} (High: ${bar.high})`,
      };
    }
    if (conditionType === 'trendline_below' && bar.low < lineEnd) {
      return {
        triggered: true,
        triggerPrice: bar.low,
        message: `${symbol} below trendline ${lineLabel} (Low: ${bar.low})`,
      };
    }
  }

  return null;
}

export function evaluateCandleAlert(
  conditionType: AlertConditionType,
  thresholdValue: number,
  symbol: string,
  timeframe: string,
  klines: BybitKline[],
  isConfirmedClose: boolean
): AlertEvaluationResult | null {
  if (klines.length < 2) return null;
  const latest = klines[klines.length - 1];

  if (conditionType === 'candle_close_above') {
    if (isConfirmedClose && latest.close >= thresholdValue) {
      return {
        triggered: true,
        triggerPrice: latest.close,
        message: `${symbol} (${timeframe}) candle closed above ${thresholdValue} at ${latest.close}`,
      };
    }
    return null;
  }

  if (conditionType === 'candle_close_below') {
    if (isConfirmedClose && latest.close <= thresholdValue) {
      return {
        triggered: true,
        triggerPrice: latest.close,
        message: `${symbol} (${timeframe}) candle closed below ${thresholdValue} at ${latest.close}`,
      };
    }
    return null;
  }

  if (conditionType === 'rsi_above' || conditionType === 'rsi_below') {
    const rsi = computeRSI(klines, 14);
    if (rsi.length === 0) return null;
    const val = rsi[rsi.length - 1].value;
    if (conditionType === 'rsi_above' && val >= thresholdValue) {
      return {
        triggered: true,
        triggerPrice: latest.close,
        message: `${symbol} (${timeframe}) RSI-14 reached ${val.toFixed(1)} (>= ${thresholdValue})`,
      };
    }
    if (conditionType === 'rsi_below' && val <= thresholdValue) {
      return {
        triggered: true,
        triggerPrice: latest.close,
        message: `${symbol} (${timeframe}) RSI-14 dropped to ${val.toFixed(1)} (<= ${thresholdValue})`,
      };
    }
    return null;
  }

  if (conditionType === 'ema_cross_bull' || conditionType === 'ema_cross_bear') {
    const ema20 = computeEMA(klines, 20);
    const ema50 = computeEMA(klines, 50);
    if (ema20.length < 2 || ema50.length < 2) return null;

    const e20Prev = ema20[ema20.length - 2].value;
    const e20Curr = ema20[ema20.length - 1].value;
    const e50Prev = ema50[ema50.length - 2].value;
    const e50Curr = ema50[ema50.length - 1].value;

    if (conditionType === 'ema_cross_bull' && e20Prev <= e50Prev && e20Curr > e50Curr) {
      return {
        triggered: true,
        triggerPrice: latest.close,
        message: `${symbol} (${timeframe}) Bullish EMA 20/50 Cross at ${latest.close}`,
      };
    }
    if (conditionType === 'ema_cross_bear' && e20Prev >= e50Prev && e20Curr < e50Curr) {
      return {
        triggered: true,
        triggerPrice: latest.close,
        message: `${symbol} (${timeframe}) Bearish EMA 20/50 Cross at ${latest.close}`,
      };
    }
    return null;
  }

  // Smart Money Concepts (SMC) Structural Alerts
  if (
    conditionType === 'smc_bos_bull' ||
    conditionType === 'smc_bos_bear' ||
    conditionType === 'smc_choch_bull' ||
    conditionType === 'smc_choch_bear' ||
    conditionType === 'smc_ob_tap'
  ) {
    const smc = computeSmcAnalysis(klines);
    const latestBreaks = smc.structureBreaks.filter((b) => b.endTime === latest.time);

    if (conditionType === 'smc_bos_bull') {
      const hit = latestBreaks.find((b) => b.kind === 'BOS' && b.direction === 'bull');
      if (hit) {
        return {
          triggered: true,
          triggerPrice: latest.close,
          message: `${symbol} (${timeframe}) SMC Bullish BOS confirmed above ${hit.price}`,
        };
      }
    }
    if (conditionType === 'smc_bos_bear') {
      const hit = latestBreaks.find((b) => b.kind === 'BOS' && b.direction === 'bear');
      if (hit) {
        return {
          triggered: true,
          triggerPrice: latest.close,
          message: `${symbol} (${timeframe}) SMC Bearish BOS confirmed below ${hit.price}`,
        };
      }
    }
    if (conditionType === 'smc_choch_bull') {
      const hit = latestBreaks.find((b) => b.kind === 'CHoCH' && b.direction === 'bull');
      if (hit) {
        return {
          triggered: true,
          triggerPrice: latest.close,
          message: `${symbol} (${timeframe}) SMC Bullish CHoCH reversal above ${hit.price}`,
        };
      }
    }
    if (conditionType === 'smc_choch_bear') {
      const hit = latestBreaks.find((b) => b.kind === 'CHoCH' && b.direction === 'bear');
      if (hit) {
        return {
          triggered: true,
          triggerPrice: latest.close,
          message: `${symbol} (${timeframe}) SMC Bearish CHoCH reversal below ${hit.price}`,
        };
      }
    }
    if (conditionType === 'smc_ob_tap') {
      const tapped = smc.orderBlocks.find(
        (ob) =>
          (ob.mitigatedTime === null || ob.mitigatedTime === latest.time) &&
          latest.low <= ob.top &&
          latest.high >= ob.bottom
      );
      if (tapped) {
        return {
          triggered: true,
          triggerPrice: latest.close,
          message: `${symbol} (${timeframe}) tapped ${tapped.direction === 'bull' ? 'Bullish' : 'Bearish'} Order Block (${tapped.bottom}–${tapped.top})`,
        };
      }
    }
  }

  return null;
}
