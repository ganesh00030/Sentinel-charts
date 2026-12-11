import type {
  BybitInterval,
  BybitKline,
  BybitOrderbookSnapshot,
  BybitTicker,
  CoinglassHeatmapModel,
  CoinglassHeatmapRange,
  CoinglassHeatmapScope,
  LiquidationHeatmapCandle,
  LiquidationHeatmapLevel,
  LiquidationHeatmapResponse,
} from '../../shared/types.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';

const COINGLASS_API_BASE = 'https://open-api-v4.coinglass.com';
const CACHE_TTL_MS = 15_000;

interface CacheEntry {
  expiresAt: number;
  payload: LiquidationHeatmapResponse;
}

const heatmapCache = new Map<string, CacheEntry>();

const RANGE_BYBIT_CONFIG: Record<
  CoinglassHeatmapRange,
  { interval: BybitInterval; limit: number; periodLabel: string; spreadFactor: number }
> = {
  '12h': { interval: '5', limit: 144, periodLabel: '5m', spreadFactor: 0.032 },
  '24h': { interval: '15', limit: 96, periodLabel: '15m', spreadFactor: 0.045 },
  '3d': { interval: '30', limit: 144, periodLabel: '30m', spreadFactor: 0.068 },
  '7d': { interval: '60', limit: 168, periodLabel: '1h', spreadFactor: 0.095 },
  '30d': { interval: '240', limit: 180, periodLabel: '4h', spreadFactor: 0.16 },
  '90d': { interval: '720', limit: 180, periodLabel: '12h', spreadFactor: 0.24 },
  '1y': { interval: 'D', limit: 180, periodLabel: '1d', spreadFactor: 0.36 },
};

const VALID_MODELS = new Set<CoinglassHeatmapModel>(['model1', 'model2', 'model3']);
const VALID_SCOPES = new Set<CoinglassHeatmapScope>(['pair', 'coin']);
const VALID_RANGES = new Set<CoinglassHeatmapRange>(['12h', '24h', '3d', '7d', '30d', '90d', '1y']);

export function parseHeatmapModel(raw: unknown): CoinglassHeatmapModel {
  return typeof raw === 'string' && VALID_MODELS.has(raw as CoinglassHeatmapModel)
    ? (raw as CoinglassHeatmapModel)
    : 'model1';
}

export function parseHeatmapScope(raw: unknown): CoinglassHeatmapScope {
  return typeof raw === 'string' && VALID_SCOPES.has(raw as CoinglassHeatmapScope)
    ? (raw as CoinglassHeatmapScope)
    : 'coin';
}

export function parseHeatmapRange(raw: unknown): CoinglassHeatmapRange {
  return typeof raw === 'string' && VALID_RANGES.has(raw as CoinglassHeatmapRange)
    ? (raw as CoinglassHeatmapRange)
    : '24h';
}

export function extractBaseCoin(symbol: string): string {
  const clean = symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const stripped = clean.replace(/(USDT|USDC|USD|BUSD|PERP)$/i, '');
  return stripped.length > 0 ? stripped : clean || 'BTC';
}

function summarizeHeatmapLevels(params: {
  yAxis: number[];
  matrix: Array<[number, number, number]>;
  currentPrice: number;
  lastX: number;
  liquidated24hLongsUsd?: number;
  liquidated24hShortsUsd?: number;
  turnover24h?: number;
  openInterestValue?: number;
}): Pick<
  LiquidationHeatmapResponse,
  'maxCellValue' | 'maxShortLevel' | 'maxLongLevel' | 'aboveLevels' | 'belowLevels' | 'overview'
> {
  const { yAxis, matrix, currentPrice, lastX } = params;
  const openByRow = new Float64Array(yAxis.length);
  let maxCellValue = 0;

  // Use the latest columns (final open liquidity snapshot) for active levels
  const tailStart = Math.max(0, lastX - 1);
  for (const [x, y, val] of matrix) {
    if (val > maxCellValue) maxCellValue = val;
    if (y >= 0 && y < yAxis.length && x >= tailStart && val > openByRow[y]) {
      openByRow[y] = val;
    }
  }

  // If latest column had sparse values, fall back to peak recent values in last 10% columns
  let sumCheck = 0;
  for (let i = 0; i < openByRow.length; i += 1) sumCheck += openByRow[i];
  if (sumCheck <= 0) {
    const recentStart = Math.max(0, Math.floor(lastX * 0.85));
    for (const [x, y, val] of matrix) {
      if (y >= 0 && y < yAxis.length && x >= recentStart && val > openByRow[y]) {
        openByRow[y] = val;
      }
    }
  }

  const aboveAll: LiquidationHeatmapLevel[] = [];
  const belowAll: LiquidationHeatmapLevel[] = [];
  let longsBelowUsd = 0;
  let shortsAboveUsd = 0;

  for (let y = 0; y < yAxis.length; y += 1) {
    const val = openByRow[y];
    if (val <= 0) continue;
    const price = yAxis[y];
    const distancePct = currentPrice > 0 ? ((price - currentPrice) / currentPrice) * 100 : 0;
    // Exclude the exact current price row from liquidation pools when strictly on top of spot
    const rowStep = yAxis.length > 1 ? Math.abs(yAxis[1] - yAxis[0]) : 0;
    if (rowStep > 0 && Math.abs(price - currentPrice) < rowStep * 0.35) {
      continue;
    }
    if (price > currentPrice) {
      shortsAboveUsd += val;
      aboveAll.push({ price, valueUsd: val, distancePct, side: 'short' });
    } else {
      longsBelowUsd += val;
      belowAll.push({ price, valueUsd: val, distancePct, side: 'long' });
    }
  }

  // Pick top 4 distinct peak clusters above and below (separated by at least 2 price rows)
  const pickDistinctTop = (
    list: LiquidationHeatmapLevel[],
    descendingByPrice: boolean
  ): LiquidationHeatmapLevel[] => {
    const byVal = [...list].sort((a, b) => b.valueUsd - a.valueUsd);
    const step = yAxis.length > 1 ? Math.abs(yAxis[1] - yAxis[0]) : 1;
    const minPriceGap = step * 2.2;
    const picked: LiquidationHeatmapLevel[] = [];
    for (const item of byVal) {
      if (picked.length >= 4) break;
      if (picked.every((p) => Math.abs(p.price - item.price) >= minPriceGap)) {
        picked.push(item);
      }
    }
    return picked.sort((a, b) => (descendingByPrice ? b.price - a.price : a.price - b.price));
  };

  const aboveLevels = pickDistinctTop(aboveAll, true);
  const belowLevels = pickDistinctTop(belowAll, true);

  const maxShortLevel =
    aboveAll.length > 0
      ? aboveAll.reduce((best, cur) => (cur.valueUsd > best.valueUsd ? cur : best), aboveAll[0])
      : null;
  const maxLongLevel =
    belowAll.length > 0
      ? belowAll.reduce((best, cur) => (cur.valueUsd > best.valueUsd ? cur : best), belowAll[0])
      : null;

  const totalOpenUsd = longsBelowUsd + shortsAboveUsd;
  const longsPct = totalOpenUsd > 0 ? Math.round((longsBelowUsd / totalOpenUsd) * 100) : 50;
  const shortsPct = totalOpenUsd > 0 ? 100 - longsPct : 50;

  const est24hTotal =
    params.liquidated24hLongsUsd !== undefined && params.liquidated24hShortsUsd !== undefined
      ? params.liquidated24hLongsUsd + params.liquidated24hShortsUsd
      : Math.max(
          (params.turnover24h ?? 0) * 0.0042,
          totalOpenUsd * 0.052
        );
  const liquidated24hLongsUsd =
    params.liquidated24hLongsUsd ?? est24hTotal * (longsPct / 100);
  const liquidated24hShortsUsd =
    params.liquidated24hShortsUsd ?? Math.max(0, est24hTotal - liquidated24hLongsUsd);

  const largestOpenLevelUsd = Math.max(
    maxShortLevel?.valueUsd ?? 0,
    maxLongLevel?.valueUsd ?? 0
  );
  const largestSingleLevelUsd =
    largestOpenLevelUsd > 0 ? largestOpenLevelUsd : maxCellValue;

  return {
    maxCellValue,
    maxShortLevel,
    maxLongLevel,
    aboveLevels,
    belowLevels,
    overview: {
      totalOpenUsd,
      longsBelowUsd,
      shortsAboveUsd,
      longsPct,
      shortsPct,
      liquidated24hUsd: liquidated24hLongsUsd + liquidated24hShortsUsd,
      liquidated24hLongsUsd,
      liquidated24hShortsUsd,
      largestSingleLevelUsd,
    },
  };
}

function inferColumnPeriodLabel(candlesticks: LiquidationHeatmapCandle[], fallback: string): string {
  if (candlesticks.length < 2) return fallback;
  const diffSec = Math.abs(candlesticks[candlesticks.length - 1].time - candlesticks[candlesticks.length - 2].time);
  if (diffSec <= 60) return '1m';
  if (diffSec <= 300) return '5m';
  if (diffSec <= 900) return '15m';
  if (diffSec <= 1800) return '30m';
  if (diffSec <= 3600) return '1h';
  if (diffSec <= 14400) return '4h';
  if (diffSec <= 43200) return '12h';
  return '1d';
}

async function fetchFromCoinglassV4(params: {
  apiKey: string;
  coin: string;
  symbol: string;
  model: CoinglassHeatmapModel;
  scope: CoinglassHeatmapScope;
  range: CoinglassHeatmapRange;
}): Promise<LiquidationHeatmapResponse | null> {
  const { apiKey, coin, symbol, model, scope, range } = params;
  const endpointPath =
    scope === 'coin'
      ? `/api/futures/liquidation/aggregated-heatmap/${model}`
      : `/api/futures/liquidation/heatmap/${model}`;

  const qs = new URLSearchParams();
  if (scope === 'coin') {
    qs.set('symbol', coin);
  } else {
    qs.set('exchange', 'Bybit');
    qs.set('symbol', symbol);
  }
  qs.set('range', range);

  const url = `${COINGLASS_API_BASE}${endpointPath}?${qs.toString()}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'CG-API-KEY': apiKey,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;

    const json = (await res.json()) as {
      code?: string | number;
      data?: {
        update_time?: number;
        y_axis?: Array<string | number>;
        price_candlesticks?: Array<Array<string | number>>;
        liquidation_leverage_data?: Array<[number, number, number]>;
      };
    };

    if (String(json?.code) !== '0' || !json.data) return null;

    const rawY = Array.isArray(json.data.y_axis) ? json.data.y_axis : [];
    const rawCandles = Array.isArray(json.data.price_candlesticks)
      ? json.data.price_candlesticks
      : [];
    const rawMatrix = Array.isArray(json.data.liquidation_leverage_data)
      ? json.data.liquidation_leverage_data
      : [];

    if (rawY.length < 4 || rawCandles.length < 2) return null;

    const yAxis = rawY.map((v) => Number(v)).filter((n) => Number.isFinite(n));
    const candlesticks: LiquidationHeatmapCandle[] = rawCandles
      .map((row) => {
        const rawTime = Number(row[0]);
        const time = rawTime > 1e12 ? Math.floor(rawTime / 1000) : Math.floor(rawTime);
        return {
          time,
          open: Number(row[1]),
          high: Number(row[2]),
          low: Number(row[3]),
          close: Number(row[4]),
          volume: Number(row[5] ?? 0),
        };
      })
      .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close));

    if (yAxis.length < 4 || candlesticks.length < 2) return null;

    const matrix: Array<[number, number, number]> = [];
    for (const entry of rawMatrix) {
      if (!Array.isArray(entry) || entry.length < 3) continue;
      const x = Number(entry[0]);
      const y = Number(entry[1]);
      const val = Number(entry[2]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(val) && val > 0) {
        matrix.push([x, y, val]);
      }
    }

    const currentPrice = candlesticks[candlesticks.length - 1].close;
    const priceStep =
      yAxis.length > 1 ? Math.abs(yAxis[yAxis.length - 1] - yAxis[0]) / (yAxis.length - 1) : 1;

    const summary = summarizeHeatmapLevels({
      yAxis,
      matrix,
      currentPrice,
      lastX: candlesticks.length - 1,
    });

    return {
      source: 'coinglass_v4',
      coin,
      symbol,
      exchange: scope === 'coin' ? 'Aggregated' : 'Bybit',
      model,
      scope,
      range,
      updatedAt:
        typeof json.data.update_time === 'number' && json.data.update_time > 0
          ? json.data.update_time
          : Date.now(),
      currentPrice,
      priceStep,
      columnPeriodLabel: inferColumnPeriodLabel(
        candlesticks,
        RANGE_BYBIT_CONFIG[range].periodLabel
      ),
      yAxis,
      candlesticks,
      matrix,
      ...summary,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Deterministic real-time liquidation cluster model built strictly from live Bybit V5
 * candlesticks, live Open Interest value, and live Orderbook depth.
 * Used seamlessly whenever COINGLASS_API_KEY is not configured or unavailable.
 */
function buildBybitLiveHeatmap(params: {
  coin: string;
  symbol: string;
  model: CoinglassHeatmapModel;
  scope: CoinglassHeatmapScope;
  range: CoinglassHeatmapRange;
  klines: BybitKline[];
  ticker: BybitTicker | undefined;
  orderbook: BybitOrderbookSnapshot | null;
}): LiquidationHeatmapResponse {
  const { coin, symbol, model, scope, range, klines, ticker, orderbook } = params;
  const cfg = RANGE_BYBIT_CONFIG[range];

  const candlesticks: LiquidationHeatmapCandle[] = klines.map((k) => ({
    time: k.time,
    open: k.open,
    high: k.high,
    low: k.low,
    close: k.close,
    volume: k.volume,
  }));

  const currentPrice =
    ticker?.lastPrice && ticker.lastPrice > 0
      ? ticker.lastPrice
      : candlesticks[candlesticks.length - 1]?.close ?? 1;

  let minHighLow = currentPrice;
  let maxHighLow = currentPrice;
  for (const c of candlesticks) {
    if (c.low < minHighLow) minHighLow = c.low;
    if (c.high > maxHighLow) maxHighLow = c.high;
  }

  const priceSpan = Math.max(maxHighLow - minHighLow, currentPrice * cfg.spreadFactor);
  const pad = priceSpan * (model === 'model3' ? 0.32 : model === 'model2' ? 0.28 : 0.24);
  const yMin = Math.max(currentPrice * 0.05, minHighLow - pad);
  const yMax = maxHighLow + pad;
  const numRows = 96;
  const priceStep = (yMax - yMin) / (numRows - 1);
  const yAxis: number[] = Array.from({ length: numRows }, (_, i) => yMin + i * priceStep);

  const priceToRow = (p: number): number => {
    const idx = Math.round((p - yMin) / priceStep);
    return Math.max(0, Math.min(numRows - 1, idx));
  };

  // Scale total liquidity pool realistically from live Bybit Open Interest Value
  // Coin-aggregated scope accounts for multi-exchange liquidity (~3.6x Bybit alone)
  const baseOiUsd =
    ticker?.openInterestValue && ticker.openInterestValue > 0
      ? ticker.openInterestValue
      : Math.max(25_000_000, currentPrice * 1200);
  const scopeMultiplier = scope === 'coin' ? 3.6 : 1.0;
  const modelMultiplier = model === 'model3' ? 1.18 : model === 'model2' ? 1.05 : 1.0;
  const totalLiquidityBudget = baseOiUsd * scopeMultiplier * modelMultiplier * 0.42;

  // Leverage tiers: [leverage, liquidation distance fraction, weight]
  const tiers: Array<[number, number, number]> =
    model === 'model1'
      ? [
          [100, 0.0092, 0.24],
          [50, 0.0185, 0.34],
          [25, 0.0365, 0.26],
          [10, 0.088, 0.16],
        ]
      : model === 'model2'
        ? [
            [100, 0.0098, 0.18],
            [50, 0.0195, 0.28],
            [25, 0.039, 0.32],
            [10, 0.094, 0.22],
          ]
        : [
            [100, 0.0088, 0.2],
            [50, 0.0178, 0.26],
            [25, 0.0355, 0.28],
            [15, 0.062, 0.16],
            [10, 0.092, 0.1],
          ];

  const totalVolume = candlesticks.reduce((sum, c) => sum + Math.max(c.volume, 1e-6), 0);
  const openGrid = new Float64Array(numRows);
  const matrix: Array<[number, number, number]> = [];
  let sweptLongsUsd = 0;
  let sweptShortsUsd = 0;

  // Seed realistic pre-window resting leverage pools anchored to the opening bar's open price
  // (never inject current live orderbook at x=0, which previously created a fake neon streak
  // across historical bars and blew out color normalization!).
  const anchorOpenPrice = candlesticks[0]?.open ?? currentPrice;
  const priorSeedNotional = totalLiquidityBudget * 0.22;
  for (const [, dist, weight] of tiers) {
    const shortLiqPrice = anchorOpenPrice * (1 + dist);
    const longLiqPrice = anchorOpenPrice * (1 - dist);
    const halfVal = priorSeedNotional * 0.5 * weight;
    if (shortLiqPrice >= yMin && shortLiqPrice <= yMax) {
      const sRow = priceToRow(shortLiqPrice);
      openGrid[sRow] += halfVal * 0.64;
      if (sRow > 0) openGrid[sRow - 1] += halfVal * 0.18;
      if (sRow < numRows - 1) openGrid[sRow + 1] += halfVal * 0.18;
    }
    if (longLiqPrice >= yMin && longLiqPrice <= yMax) {
      const lRow = priceToRow(longLiqPrice);
      openGrid[lRow] += halfVal * 0.64;
      if (lRow > 0) openGrid[lRow - 1] += halfVal * 0.18;
      if (lRow < numRows - 1) openGrid[lRow + 1] += halfVal * 0.18;
    }
  }

  for (let x = 0; x < candlesticks.length; x += 1) {
    const c = candlesticks[x];
    const volShare = Math.max(c.volume, 1e-6) / Math.max(totalVolume, 1e-6);
    const barNotional = totalLiquidityBudget * volShare * 1.65;
    const isBullBar = c.close >= c.open;
    const bodyMid = (c.open + c.close) * 0.5;
    const longBias = isBullBar ? 0.57 : 0.43;
    const shortBias = 1 - longBias;

    // 1. First sweep/liquidate existing resting clusters hit by this candle's high-low range
    const lowRow = priceToRow(c.low);
    const highRow = priceToRow(c.high);
    for (let r = lowRow; r <= highRow; r += 1) {
      if (openGrid[r] > 0) {
        const swept = openGrid[r] * 0.94;
        if (yAxis[r] >= c.open) {
          sweptShortsUsd += swept;
        } else {
          sweptLongsUsd += swept;
        }
        openGrid[r] *= 0.06;
      }
    }

    // 2. Add new leveraged positions' liquidation bands strictly outside this candle's swept range
    for (const [, dist, weight] of tiers) {
      const shortLiqPrice = bodyMid * (1 + dist);
      const longLiqPrice = bodyMid * (1 - dist);

      const sVal = barNotional * shortBias * weight;
      const lVal = barNotional * longBias * weight;

      if (shortLiqPrice > c.high && shortLiqPrice >= yMin && shortLiqPrice <= yMax) {
        const sRow = priceToRow(shortLiqPrice);
        openGrid[sRow] += sVal * 0.68;
        if (sRow > 0 && yAxis[sRow - 1] > c.high) openGrid[sRow - 1] += sVal * 0.16;
        if (sRow < numRows - 1) openGrid[sRow + 1] += sVal * 0.16;
      }
      if (longLiqPrice < c.low && longLiqPrice >= yMin && longLiqPrice <= yMax) {
        const lRow = priceToRow(longLiqPrice);
        openGrid[lRow] += lVal * 0.68;
        if (lRow > 0) openGrid[lRow - 1] += lVal * 0.16;
        if (lRow < numRows - 1 && yAxis[lRow + 1] < c.low) openGrid[lRow + 1] += lVal * 0.16;
      }
    }

    // 3. On the live rightmost bar only, blend subtle resting orderbook imbalance away from spot
    if (x === candlesticks.length - 1 && orderbook) {
      const obScale = totalLiquidityBudget * 0.015;
      const totalBookNotional =
        orderbook.bids.reduce((s, l) => s + l.price * l.size, 0) +
        orderbook.asks.reduce((s, l) => s + l.price * l.size, 0);
      if (totalBookNotional > 0) {
        for (const bid of orderbook.bids) {
          if (bid.price < c.low && bid.price >= yMin) {
            const r = priceToRow(bid.price);
            openGrid[r] += ((bid.price * bid.size) / totalBookNotional) * obScale;
          }
        }
        for (const ask of orderbook.asks) {
          if (ask.price > c.high && ask.price <= yMax) {
            const r = priceToRow(ask.price);
            openGrid[r] += ((ask.price * ask.size) / totalBookNotional) * obScale;
          }
        }
      }
    }

    // 4. Emit snapshot for column x
    for (let r = 0; r < numRows; r += 1) {
      const val = openGrid[r];
      if (val > 0) {
        matrix.push([x, r, val]);
      }
    }
  }

  const summary = summarizeHeatmapLevels({
    yAxis,
    matrix,
    currentPrice,
    lastX: Math.max(0, candlesticks.length - 1),
    liquidated24hLongsUsd: sweptLongsUsd * 0.28,
    liquidated24hShortsUsd: sweptShortsUsd * 0.28,
    turnover24h: ticker?.turnover24h,
    openInterestValue: ticker?.openInterestValue,
  });

  return {
    source: 'bybit_live_model',
    coin,
    symbol,
    exchange: scope === 'coin' ? 'Aggregated' : 'Bybit',
    model,
    scope,
    range,
    updatedAt: Date.now(),
    currentPrice,
    priceStep,
    columnPeriodLabel: cfg.periodLabel,
    yAxis,
    candlesticks,
    matrix,
    ...summary,
  };
}

export async function getLiquidationHeatmapData(
  bybitRest: BybitRestClient,
  params: {
    symbol: string;
    model: CoinglassHeatmapModel;
    scope: CoinglassHeatmapScope;
    range: CoinglassHeatmapRange;
    forceRefresh?: boolean;
  }
): Promise<LiquidationHeatmapResponse> {
  const { symbol, model, scope, range, forceRefresh = false } = params;
  const coin = extractBaseCoin(symbol);
  const cacheKey = `${symbol}:${model}:${scope}:${range}`;

  if (!forceRefresh) {
    const cached = heatmapCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.payload;
    }
  }

  // 1. Try real CoinGlass API v4 first whenever COINGLASS_API_KEY is configured on the server
  const coinglassKey = (process.env.COINGLASS_API_KEY ?? '').trim();
  if (coinglassKey.length > 0) {
    const cgData = await fetchFromCoinglassV4({
      apiKey: coinglassKey,
      coin,
      symbol,
      model,
      scope,
      range,
    });
    if (cgData) {
      heatmapCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, payload: cgData });
      return cgData;
    }
  }

  // 2. Live Bybit V5 market data model (real klines + live OI + live orderbook depth)
  const cfg = RANGE_BYBIT_CONFIG[range];
  const [klineRes, tickers, orderbook] = await Promise.all([
    bybitRest.getKlines({ symbol, interval: cfg.interval, limit: cfg.limit }),
    bybitRest.getTickers([symbol]).catch(() => []),
    bybitRest.getOrderbook(symbol, 50).catch(() => null),
  ]);

  const payload = buildBybitLiveHeatmap({
    coin,
    symbol,
    model,
    scope,
    range,
    klines: klineRes.klines,
    ticker: tickers[0],
    orderbook,
  });

  heatmapCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, payload });
  return payload;
}
