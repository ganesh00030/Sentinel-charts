import {
  BYBIT_INTERVALS,
  CRYPTOCAP_USDTD_SYMBOL,
  isCryptocapUsdtD,
  type BybitInterval,
  type BybitKline,
  type BybitLiquidationEvent,
  type BybitPerpInstrument,
  type BybitTicker,
  type BybitTradePrint,
  type OrderbookLevel,
} from '../../shared/types.ts';

const SYMBOL_REGEX = /^(?:CRYPTOCAP:USDT\.D|[A-Z0-9]{2,24})$/;
const INTERVAL_SET = new Set<string>(BYBIT_INTERVALS);

const WS_TOPIC_REGEX =
  /^(?:kline\.(1|3|5|15|30|60|120|240|360|720|D|W|M)\.(?:CRYPTOCAP:USDT\.D|[A-Z0-9]{2,24})|tickers\.(?:CRYPTOCAP:USDT\.D|[A-Z0-9]{2,24})|orderbook\.50\.(?:CRYPTOCAP:USDT\.D|[A-Z0-9]{2,24})|allLiquidation\.(?:CRYPTOCAP:USDT\.D|[A-Z0-9]{2,24})|publicTrade\.(?:CRYPTOCAP:USDT\.D|[A-Z0-9]{2,24}))$/;

export function isValidSymbol(value: unknown): value is string {
  return typeof value === 'string' && SYMBOL_REGEX.test(value);
}

export function normalizeSymbol(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toUpperCase();
  if (isCryptocapUsdtD(trimmed)) return CRYPTOCAP_USDTD_SYMBOL;
  return SYMBOL_REGEX.test(trimmed) ? trimmed : null;
}

export function isValidInterval(value: unknown): value is BybitInterval {
  return typeof value === 'string' && INTERVAL_SET.has(value);
}

export function isValidBybitTopic(topic: unknown): topic is string {
  return typeof topic === 'string' && WS_TOPIC_REGEX.test(topic);
}

export function parseKlineTopic(
  topic: string
): { interval: BybitInterval; symbol: string } | null {
  if (!topic.startsWith('kline.')) return null;
  const parts = topic.split('.');
  if (parts.length < 3) return null;
  const interval = parts[1];
  const symbol = parts.slice(2).join('.');
  if (!isValidInterval(interval) || !isValidSymbol(symbol)) return null;
  return { interval, symbol };
}

export function isCryptocapTopic(topic: string): boolean {
  if (topic === `tickers.${CRYPTOCAP_USDTD_SYMBOL}`) return true;
  if (topic === `orderbook.50.${CRYPTOCAP_USDTD_SYMBOL}`) return true;
  if (topic === `allLiquidation.${CRYPTOCAP_USDTD_SYMBOL}`) return true;
  if (topic === `publicTrade.${CRYPTOCAP_USDTD_SYMBOL}`) return true;
  const parsed = parseKlineTopic(topic);
  return parsed ? parsed.symbol === CRYPTOCAP_USDTD_SYMBOL : false;
}

function toFiniteNumber(value: unknown, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : fallback;
}

export interface RawBybitInstrument {
  symbol?: string;
  contractType?: string;
  status?: string;
  baseCoin?: string;
  quoteCoin?: string;
  settleCoin?: string;
  priceScale?: string | number;
  fundingInterval?: string | number;
  launchTime?: string | number;
  priceFilter?: { tickSize?: string };
  lotSizeFilter?: { minOrderQty?: string; qtyStep?: string };
  leverageFilter?: { maxLeverage?: string };
}

/**
 * Strictly filters Bybit V5 instruments-info rows to active LinearPerpetual contracts
 * settled in USDT or USDC. Spot, inverse, and non-trading contracts are excluded.
 */
export function parseLinearPerpInstruments(rawList: RawBybitInstrument[]): BybitPerpInstrument[] {
  const parsed: BybitPerpInstrument[] = [];

  for (const item of rawList) {
    if (
      item.contractType !== 'LinearPerpetual' ||
      item.status !== 'Trading' ||
      !isValidSymbol(item.symbol)
    ) {
      continue;
    }

    const quoteCoin = String(item.quoteCoin ?? '').toUpperCase();
    const settleCoin = String(item.settleCoin ?? quoteCoin).toUpperCase();
    if (quoteCoin !== 'USDT' && quoteCoin !== 'USDC') {
      continue;
    }

    parsed.push({
      symbol: item.symbol,
      baseCoin: String(item.baseCoin ?? ''),
      quoteCoin,
      settleCoin,
      contractType: 'LinearPerpetual',
      status: 'Trading',
      priceScale: Math.max(0, Math.min(10, Math.trunc(toFiniteNumber(item.priceScale, 2)))),
      tickSize: toFiniteNumber(item.priceFilter?.tickSize, 0.01),
      minOrderQty: toFiniteNumber(item.lotSizeFilter?.minOrderQty, 0.001),
      qtyStep: toFiniteNumber(item.lotSizeFilter?.qtyStep, 0.001),
      maxLeverage: toFiniteNumber(item.leverageFilter?.maxLeverage, 50),
      fundingIntervalMinutes: Math.max(60, Math.trunc(toFiniteNumber(item.fundingInterval, 480))),
      launchTime: Math.trunc(toFiniteNumber(item.launchTime, 0)),
    });
  }

  return parsed.sort((a, b) => a.symbol.localeCompare(b.symbol));
}

/**
 * Bybit V5 /v5/market/kline returns newest-first string tuples:
 * [startTimeMs, open, high, low, close, volume, turnover].
 * Normalizes and sorts strictly ascending by timestamp for charting & scroll-back pagination.
 */
export function parseRestKlines(rawList: string[][]): BybitKline[] {
  const byTime = new Map<number, BybitKline>();

  for (const row of rawList) {
    if (!Array.isArray(row) || row.length < 7) continue;
    const startTimeMs = Math.trunc(toFiniteNumber(row[0], NaN));
    if (!Number.isFinite(startTimeMs) || startTimeMs <= 0) continue;

    const time = Math.floor(startTimeMs / 1000);
    byTime.set(time, {
      time,
      startTimeMs,
      open: toFiniteNumber(row[1]),
      high: toFiniteNumber(row[2]),
      low: toFiniteNumber(row[3]),
      close: toFiniteNumber(row[4]),
      volume: toFiniteNumber(row[5]),
      turnover: toFiniteNumber(row[6]),
    });
  }

  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

/**
 * Computes the next scroll-back `end` millisecond timestamp for Bybit V5 kline pagination.
 */
export function computeNextScrollBackEndMs(klines: BybitKline[]): number | null {
  if (klines.length === 0) return null;
  const earliest = klines[0].startTimeMs;
  return earliest > 1 ? earliest - 1 : null;
}

export interface RawBybitTicker {
  symbol?: string;
  lastPrice?: string;
  markPrice?: string;
  indexPrice?: string;
  price24hPcnt?: string;
  prevPrice24h?: string;
  highPrice24h?: string;
  lowPrice24h?: string;
  volume24h?: string;
  turnover24h?: string;
  openInterest?: string;
  openInterestValue?: string;
  fundingRate?: string;
  nextFundingTime?: string;
  bid1Price?: string;
  ask1Price?: string;
}

export function parseFullTicker(raw: RawBybitTicker, now = Date.now()): BybitTicker | null {
  if (!isValidSymbol(raw.symbol)) return null;
  return {
    symbol: raw.symbol,
    lastPrice: toFiniteNumber(raw.lastPrice),
    markPrice: toFiniteNumber(raw.markPrice),
    indexPrice: toFiniteNumber(raw.indexPrice),
    price24hPcnt: toFiniteNumber(raw.price24hPcnt),
    ...(raw.prevPrice24h !== undefined ? { prevPrice24h: toFiniteNumber(raw.prevPrice24h) } : {}),
    highPrice24h: toFiniteNumber(raw.highPrice24h),
    lowPrice24h: toFiniteNumber(raw.lowPrice24h),
    volume24h: toFiniteNumber(raw.volume24h),
    turnover24h: toFiniteNumber(raw.turnover24h),
    openInterest: toFiniteNumber(raw.openInterest),
    openInterestValue: toFiniteNumber(raw.openInterestValue),
    fundingRate: toFiniteNumber(raw.fundingRate),
    nextFundingTime: Math.trunc(toFiniteNumber(raw.nextFundingTime)),
    bid1Price: toFiniteNumber(raw.bid1Price),
    ask1Price: toFiniteNumber(raw.ask1Price),
    updatedAt: now,
  };
}

/**
 * Parses Bybit V5 WebSocket ticker deltas (which only include fields that changed).
 */
export function parseTickerDelta(raw: RawBybitTicker, now = Date.now()): Partial<BybitTicker> {
  const delta: Partial<BybitTicker> = { updatedAt: now };
  if (raw.symbol && isValidSymbol(raw.symbol)) delta.symbol = raw.symbol;
  if (raw.lastPrice !== undefined) delta.lastPrice = toFiniteNumber(raw.lastPrice);
  if (raw.markPrice !== undefined) delta.markPrice = toFiniteNumber(raw.markPrice);
  if (raw.indexPrice !== undefined) delta.indexPrice = toFiniteNumber(raw.indexPrice);
  if (raw.price24hPcnt !== undefined) delta.price24hPcnt = toFiniteNumber(raw.price24hPcnt);
  if (raw.prevPrice24h !== undefined) delta.prevPrice24h = toFiniteNumber(raw.prevPrice24h);
  if (raw.highPrice24h !== undefined) delta.highPrice24h = toFiniteNumber(raw.highPrice24h);
  if (raw.lowPrice24h !== undefined) delta.lowPrice24h = toFiniteNumber(raw.lowPrice24h);
  if (raw.volume24h !== undefined) delta.volume24h = toFiniteNumber(raw.volume24h);
  if (raw.turnover24h !== undefined) delta.turnover24h = toFiniteNumber(raw.turnover24h);
  if (raw.openInterest !== undefined) delta.openInterest = toFiniteNumber(raw.openInterest);
  if (raw.openInterestValue !== undefined) delta.openInterestValue = toFiniteNumber(raw.openInterestValue);
  if (raw.fundingRate !== undefined) delta.fundingRate = toFiniteNumber(raw.fundingRate);
  if (raw.nextFundingTime !== undefined) delta.nextFundingTime = Math.trunc(toFiniteNumber(raw.nextFundingTime));
  if (raw.bid1Price !== undefined) delta.bid1Price = toFiniteNumber(raw.bid1Price);
  if (raw.ask1Price !== undefined) delta.ask1Price = toFiniteNumber(raw.ask1Price);
  return delta;
}

export function parseOrderbookLevels(rawLevels: unknown): OrderbookLevel[] {
  if (!Array.isArray(rawLevels)) return [];
  const levels: OrderbookLevel[] = [];
  for (const row of rawLevels) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const price = toFiniteNumber(row[0], NaN);
    const size = toFiniteNumber(row[1], NaN);
    if (Number.isFinite(price) && Number.isFinite(size)) {
      levels.push({ price, size });
    }
  }
  return levels;
}

export function parseWsKline(raw: {
  start?: number | string;
  open?: string | number;
  high?: string | number;
  low?: string | number;
  close?: string | number;
  volume?: string | number;
  turnover?: string | number;
  confirm?: boolean;
}): BybitKline | null {
  const startTimeMs = Math.trunc(toFiniteNumber(raw.start, NaN));
  if (!Number.isFinite(startTimeMs) || startTimeMs <= 0) return null;
  return {
    time: Math.floor(startTimeMs / 1000),
    startTimeMs,
    open: toFiniteNumber(raw.open),
    high: toFiniteNumber(raw.high),
    low: toFiniteNumber(raw.low),
    close: toFiniteNumber(raw.close),
    volume: toFiniteNumber(raw.volume),
    turnover: toFiniteNumber(raw.turnover),
    confirm: Boolean(raw.confirm),
  };
}

export function parseWsLiquidation(raw: {
  s?: string;
  S?: string;
  v?: string | number;
  p?: string | number;
  T?: number | string;
}): BybitLiquidationEvent | null {
  if (!isValidSymbol(raw.s)) return null;
  const side = raw.S === 'Buy' ? 'Buy' : raw.S === 'Sell' ? 'Sell' : null;
  if (!side) return null;
  return {
    symbol: raw.s,
    side,
    size: toFiniteNumber(raw.v),
    price: toFiniteNumber(raw.p),
    updatedTime: Math.trunc(toFiniteNumber(raw.T, Date.now())),
  };
}

export function parseWsTrades(
  rawList: unknown,
  fallbackSymbol?: string
): BybitTradePrint[] {
  const list = Array.isArray(rawList) ? rawList : rawList ? [rawList] : [];
  const out: BybitTradePrint[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const sym = isValidSymbol(row.s) ? row.s : fallbackSymbol;
    if (!sym || !isValidSymbol(sym)) continue;
    const side = row.S === 'Buy' || row.side === 'Buy'
      ? 'Buy'
      : row.S === 'Sell' || row.side === 'Sell'
        ? 'Sell'
        : null;
    if (!side) continue;
    const price = toFiniteNumber(row.p ?? row.price, NaN);
    const qty = toFiniteNumber(row.v ?? row.size, NaN);
    const timeMs = Math.trunc(toFiniteNumber(row.T ?? row.time, NaN));
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(timeMs) || timeMs <= 0) {
      continue;
    }
    const tradeId = typeof row.i === 'string' && row.i ? row.i : undefined;
    out.push({ symbol: sym, timeMs, price, qty, side, ...(tradeId ? { tradeId } : {}) });
  }
  return out;
}

export function parseRestRecentTrades(
  rawList: unknown,
  fallbackSymbol?: string
): BybitTradePrint[] {
  const list = Array.isArray(rawList) ? rawList : [];
  const out: BybitTradePrint[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const sym = isValidSymbol(row.symbol) ? row.symbol : fallbackSymbol;
    if (!sym || !isValidSymbol(sym)) continue;
    const side = row.side === 'Buy' ? 'Buy' : row.side === 'Sell' ? 'Sell' : null;
    if (!side) continue;
    const price = toFiniteNumber(row.price, NaN);
    const qty = toFiniteNumber(row.size, NaN);
    const timeMs = Math.trunc(toFiniteNumber(row.time, NaN));
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(timeMs) || timeMs <= 0) {
      continue;
    }
    const tradeId = typeof row.execId === 'string' && row.execId ? row.execId : undefined;
    out.push({ symbol: sym, timeMs, price, qty, side, ...(tradeId ? { tradeId } : {}) });
  }
  out.sort((a, b) => a.timeMs - b.timeMs);
  return out;
}
