import type { AlertConditionType, BybitKline } from '../../shared/types.ts';
import { computeEMA, computeRSI } from '../../src/chart/indicators.ts';
import { computeSmcAnalysis } from '../../src/chart/smc.ts';

export interface AlertEvaluationResult {
  triggered: boolean;
  triggerPrice: number;
  message: string;
}

export function evaluatePriceAlert(
  conditionType: AlertConditionType,
  thresholdValue: number,
  symbol: string,
  prevPrice: number | null,
  currentPrice: number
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
