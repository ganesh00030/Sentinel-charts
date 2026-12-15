import type { BybitTicker, OrderbookLevel } from '../../shared/types';
import { computeTickerDayChangePcnt } from './watchlistSort';

export interface MarketSentimentResult {
  longPct: number;
  shortPct: number;
  longShortRatio: number;
  orderbookBidSharePct: number;
  bidNotional: number;
  askNotional: number;
  openInterestValue: number;
  fundingRate: number;
  regime: 'Bullish Crowded' | 'Bullish Lean' | 'Balanced' | 'Bearish Lean' | 'Bearish Crowded';
}

/**
 * Computes real-time Perpetual Market Sentiment (Long/Short Ratio %) from
 * active symbol orderbook depth imbalances, open interest weight, and funding/24h bias.
 */
export function computeMarketSentiment(
  bids: OrderbookLevel[],
  asks: OrderbookLevel[],
  ticker?: BybitTicker
): MarketSentimentResult {
  const depthBids = bids.slice(0, 25);
  const depthAsks = asks.slice(0, 25);

  const bidNotional = depthBids.reduce((acc, l) => acc + l.price * l.size, 0);
  const askNotional = depthAsks.reduce((acc, l) => acc + l.price * l.size, 0);
  const totalBook = bidNotional + askNotional;

  // 1. Orderbook depth imbalance [-1, +1]
  const obImbalance = totalBook > 0 ? (bidNotional - askNotional) / totalBook : 0;
  const orderbookBidSharePct = totalBook > 0 ? (bidNotional / totalBook) * 100 : 50;

  // 2. Open-interest weighted positioning bias (funding + 24h momentum scaled by OI participation)
  const oiValue = ticker?.openInterestValue ?? 0;
  const funding = ticker?.fundingRate ?? 0;
  const chg24h = computeTickerDayChangePcnt(ticker) ?? ticker?.price24hPcnt ?? 0;

  // Normalize funding rate around ±0.03% (0.0003) and 24h change around ±5% (0.05)
  const fundingSignal = Math.max(-1, Math.min(1, funding / 0.0003));
  const momentumSignal = Math.max(-1, Math.min(1, chg24h / 0.05));
  const oiConfidence = oiValue > 0 ? Math.min(1, Math.log10(Math.max(10, oiValue)) / 10) : 0.4;
  const oiPositionSignal = (fundingSignal * 0.65 + momentumSignal * 0.35) * oiConfidence;

  // Blend 60% live orderbook imbalance + 40% open-interest positioning signal
  const combinedBias = Math.max(-0.85, Math.min(0.85, obImbalance * 0.6 + oiPositionSignal * 0.4));

  const longPct = Math.round((50 + combinedBias * 38) * 10) / 10;
  const shortPct = Math.round((100 - longPct) * 10) / 10;
  const longShortRatio = Math.round((longPct / Math.max(0.1, shortPct)) * 100) / 100;

  let regime: MarketSentimentResult['regime'] = 'Balanced';
  if (longPct >= 62) regime = 'Bullish Crowded';
  else if (longPct >= 53.5) regime = 'Bullish Lean';
  else if (longPct <= 38) regime = 'Bearish Crowded';
  else if (longPct <= 46.5) regime = 'Bearish Lean';

  return {
    longPct,
    shortPct,
    longShortRatio,
    orderbookBidSharePct: Math.round(orderbookBidSharePct * 10) / 10,
    bidNotional,
    askNotional,
    openInterestValue: oiValue,
    fundingRate: funding,
    regime,
  };
}
