import {
  computeNextScrollBackEndMs,
  isValidInterval,
  normalizeSymbol,
  parseFullTicker,
  parseLinearPerpInstruments,
  parseOrderbookLevels,
  parseRestKlines,
  type RawBybitInstrument,
  type RawBybitTicker,
} from './parser.ts';
import type {
  BybitInterval,
  BybitKline,
  BybitOrderbookSnapshot,
  BybitPerpInstrument,
  BybitTicker,
} from '../../shared/types.ts';

const BYBIT_REST_BASE = 'https://api.bybit.com';
const INSTRUMENTS_TTL_MS = 5 * 60 * 1000;
const TICKERS_TTL_MS = 2_000;

interface BybitEnvelope<T> {
  retCode: number;
  retMsg: string;
  result: T;
  time: number;
}

export class BybitRestClient {
  private instrumentsCache: { data: BybitPerpInstrument[]; fetchedAt: number } | null = null;
  private instrumentsBySymbol = new Map<string, BybitPerpInstrument>();
  private tickersCache: { data: Map<string, BybitTicker>; fetchedAt: number } | null = null;

  private async fetchJson<T>(pathWithQuery: string): Promise<BybitEnvelope<T>> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await fetch(`${BYBIT_REST_BASE}${pathWithQuery}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Bybit REST HTTP ${response.status} on ${pathWithQuery}`);
      }

      const json = (await response.json()) as BybitEnvelope<T>;
      if (json.retCode !== 0) {
        throw new Error(`Bybit V5 error (${json.retCode}): ${json.retMsg}`);
      }
      return json;
    } finally {
      clearTimeout(timeout);
    }
  }

  public async getLinearPerpInstruments(forceRefresh = false): Promise<BybitPerpInstrument[]> {
    const now = Date.now();
    if (
      !forceRefresh &&
      this.instrumentsCache &&
      now - this.instrumentsCache.fetchedAt < INSTRUMENTS_TTL_MS
    ) {
      return this.instrumentsCache.data;
    }

    const collected: RawBybitInstrument[] = [];
    let cursor = '';
    let pages = 0;

    while (pages < 5) {
      pages += 1;
      const params = new URLSearchParams({ category: 'linear', limit: '1000' });
      if (cursor) params.set('cursor', cursor);

      const envelope = await this.fetchJson<{
        list?: RawBybitInstrument[];
        nextPageCursor?: string;
      }>(`/v5/market/instruments-info?${params.toString()}`);

      const list = envelope.result?.list ?? [];
      collected.push(...list);

      const nextCursor = envelope.result?.nextPageCursor ?? '';
      if (!nextCursor || nextCursor === cursor) break;
      cursor = nextCursor;
    }

    const parsed = parseLinearPerpInstruments(collected);
    this.instrumentsCache = { data: parsed, fetchedAt: now };
    this.instrumentsBySymbol.clear();
    for (const item of parsed) {
      this.instrumentsBySymbol.set(item.symbol, item);
    }
    return parsed;
  }

  public async isKnownLinearPerp(symbol: string): Promise<boolean> {
    const norm = normalizeSymbol(symbol);
    if (!norm) return false;
    await this.getLinearPerpInstruments();
    return this.instrumentsBySymbol.has(norm);
  }

  public async getKlines(options: {
    symbol: string;
    interval: BybitInterval;
    limit?: number;
    start?: number;
    end?: number;
  }): Promise<{
    symbol: string;
    interval: BybitInterval;
    klines: BybitKline[];
    nextEndMs: number | null;
    hasMore: boolean;
  }> {
    const symbol = normalizeSymbol(options.symbol);
    if (!symbol) {
      throw new Error('Invalid symbol parameter');
    }
    if (!isValidInterval(options.interval)) {
      throw new Error('Invalid interval parameter');
    }

    const limit = Math.max(1, Math.min(1000, Math.trunc(options.limit ?? 200)));
    const params = new URLSearchParams({
      category: 'linear',
      symbol,
      interval: options.interval,
      limit: String(limit),
    });

    if (options.start !== undefined && Number.isFinite(options.start) && options.start > 0) {
      params.set('start', String(Math.trunc(options.start)));
    }
    if (options.end !== undefined && Number.isFinite(options.end) && options.end > 0) {
      params.set('end', String(Math.trunc(options.end)));
    }

    const envelope = await this.fetchJson<{ list?: string[][] }>(
      `/v5/market/kline?${params.toString()}`
    );

    const klines = parseRestKlines(envelope.result?.list ?? []);
    const nextEndMs = computeNextScrollBackEndMs(klines);
    return {
      symbol,
      interval: options.interval,
      klines,
      nextEndMs,
      hasMore: klines.length >= limit && nextEndMs !== null,
    };
  }

  public async getTickers(symbols?: string[]): Promise<BybitTicker[]> {
    const now = Date.now();
    const validInstruments = await this.getLinearPerpInstruments();
    const validSet = new Set(validInstruments.map((i) => i.symbol));

    if (!this.tickersCache || now - this.tickersCache.fetchedAt >= TICKERS_TTL_MS) {
      const envelope = await this.fetchJson<{ list?: RawBybitTicker[] }>(
        '/v5/market/tickers?category=linear'
      );
      const map = new Map<string, BybitTicker>();
      for (const raw of envelope.result?.list ?? []) {
        const parsed = parseFullTicker(raw, now);
        if (parsed && validSet.has(parsed.symbol)) {
          map.set(parsed.symbol, parsed);
        }
      }
      this.tickersCache = { data: map, fetchedAt: now };
    }

    if (symbols && symbols.length > 0) {
      const result: BybitTicker[] = [];
      for (const sym of symbols) {
        const norm = normalizeSymbol(sym);
        if (!norm) continue;
        const found = this.tickersCache.data.get(norm);
        if (found) result.push(found);
      }
      return result;
    }

    return Array.from(this.tickersCache.data.values());
  }

  public async getOrderbook(symbol: string, limit = 50): Promise<BybitOrderbookSnapshot> {
    const norm = normalizeSymbol(symbol);
    if (!norm) throw new Error('Invalid symbol parameter');
    const clampedLimit = Math.max(1, Math.min(200, Math.trunc(limit)));

    const params = new URLSearchParams({
      category: 'linear',
      symbol: norm,
      limit: String(clampedLimit),
    });

    const envelope = await this.fetchJson<{
      s?: string;
      b?: unknown;
      a?: unknown;
      u?: number;
      ts?: number;
    }>(`/v5/market/orderbook?${params.toString()}`);

    return {
      symbol: norm,
      bids: parseOrderbookLevels(envelope.result?.b),
      asks: parseOrderbookLevels(envelope.result?.a),
      updateId: Number(envelope.result?.u ?? 0),
      timestamp: Number(envelope.result?.ts ?? Date.now()),
    };
  }
}
