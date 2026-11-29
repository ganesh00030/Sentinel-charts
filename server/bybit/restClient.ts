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

const PRIMARY_BYBIT_REST_BASE =
  process.env.BYBIT_REST_BASE?.trim().replace(/\/+$/, '') || 'https://api.bybit.com';
const BYBIT_REST_HOSTS = Array.from(
  new Set([PRIMARY_BYBIT_REST_BASE, 'https://api.bybit.com', 'https://api.bytick.com'])
);

const INSTRUMENTS_TTL_MS = 15 * 60 * 1000;
const TICKERS_TTL_MS = 5_000;
const ORDERBOOK_TTL_MS = 3_000;
const HISTORICAL_KLINES_TTL_MS = 5 * 60 * 1000;
const MAX_KLINES_CACHE_ENTRIES = 300;
const MAX_CONCURRENT_REQUESTS = 3;
const MIN_REQUEST_GAP_MS = 65;
const MAX_RETRY_ATTEMPTS = 4;

const LINEAR_PERP_FALLBACK_RE = /^[A-Z0-9]{2,20}(USDT|USDC|PERP)$/;

interface BybitEnvelope<T> {
  retCode: number;
  retMsg: string;
  result: T;
  time: number;
}

export interface KlinesPageResult {
  symbol: string;
  interval: BybitInterval;
  klines: BybitKline[];
  nextEndMs: number | null;
  hasMore: boolean;
}

export class BybitRateLimitError extends Error {
  public readonly retryAfterMs: number;

  constructor(message: string, retryAfterMs = 2500) {
    super(message);
    this.name = 'BybitRateLimitError';
    this.retryAfterMs = retryAfterMs;
  }
}

function getLatestKlineTtlMs(interval: BybitInterval): number {
  switch (interval) {
    case '1':
    case '3':
    case '5':
      return 8_000;
    case '15':
    case '30':
      return 15_000;
    case '60':
    case '120':
    case '240':
      return 30_000;
    case '360':
    case '720':
    case 'D':
    case 'W':
    case 'M':
      return 60_000;
    default:
      return 15_000;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRateLimitMessage(msg: string): boolean {
  return msg.includes('(10006)') || msg.toLowerCase().includes('too many visits') || msg.includes('HTTP 429');
}

export class BybitRestClient {
  private instrumentsCache: { data: BybitPerpInstrument[]; fetchedAt: number } | null = null;
  private instrumentsBySymbol = new Map<string, BybitPerpInstrument>();
  private instrumentsInFlight: Promise<BybitPerpInstrument[]> | null = null;

  private tickersCache: { data: Map<string, BybitTicker>; fetchedAt: number } | null = null;
  private tickersInFlight: Promise<Map<string, BybitTicker>> | null = null;

  private readonly klinesCache = new Map<
    string,
    { data: KlinesPageResult; fetchedAt: number; ttlMs: number }
  >();
  private readonly klinesInFlight = new Map<string, Promise<KlinesPageResult>>();

  private readonly orderbookCache = new Map<
    string,
    { data: BybitOrderbookSnapshot; fetchedAt: number }
  >();
  private readonly orderbookInFlight = new Map<string, Promise<BybitOrderbookSnapshot>>();

  private activeRequests = 0;
  private lastRequestStartAt = 0;
  private readonly waitQueue: Array<() => void> = [];
  private preferredHostIdx = 0;
  private cooldownUntilMs = 0;

  private async acquireSlot(): Promise<void> {
    while (this.activeRequests >= MAX_CONCURRENT_REQUESTS) {
      await new Promise<void>((resolve) => this.waitQueue.push(resolve));
    }
    this.activeRequests += 1;

    const now = Date.now();
    const waitForGap = Math.max(0, this.lastRequestStartAt + MIN_REQUEST_GAP_MS - now);
    const waitForCooldown = Math.max(0, this.cooldownUntilMs - now);
    const delayMs = Math.max(waitForGap, waitForCooldown);
    if (delayMs > 0) {
      await sleep(Math.min(delayMs, 3_000));
    }
    this.lastRequestStartAt = Date.now();
  }

  private releaseSlot(): void {
    this.activeRequests = Math.max(0, this.activeRequests - 1);
    const next = this.waitQueue.shift();
    if (next) next();
  }

  private async fetchJsonOnce<T>(baseUrl: string, pathWithQuery: string): Promise<BybitEnvelope<T>> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await fetch(`${baseUrl}${pathWithQuery}`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'SentinelCharts/1.0',
        },
        signal: controller.signal,
      });

      const resetHeader = response.headers.get('x-bapi-limit-reset-timestamp');
      const retryAfterHeader = response.headers.get('retry-after');
      let headerWaitMs = 0;
      if (resetHeader) {
        const resetTs = Number(resetHeader);
        if (Number.isFinite(resetTs) && resetTs > Date.now()) {
          headerWaitMs = Math.min(3_000, Math.max(250, resetTs - Date.now() + 120));
        }
      } else if (retryAfterHeader) {
        const secs = Number(retryAfterHeader);
        if (Number.isFinite(secs) && secs > 0) {
          headerWaitMs = Math.min(3_000, secs * 1000);
        }
      }

      if (response.status === 429 || response.status === 403) {
        throw new BybitRateLimitError(
          `Bybit REST HTTP ${response.status} on ${pathWithQuery}`,
          headerWaitMs || 1500
        );
      }

      if (!response.ok) {
        throw new Error(`Bybit REST HTTP ${response.status} on ${pathWithQuery}`);
      }

      const json = (await response.json()) as BybitEnvelope<T>;
      if (json.retCode === 10006) {
        throw new BybitRateLimitError(
          `Bybit V5 error (${json.retCode}): ${json.retMsg}`,
          headerWaitMs || 1500
        );
      }
      if (json.retCode !== 0) {
        throw new Error(`Bybit V5 error (${json.retCode}): ${json.retMsg}`);
      }
      return json;
    } finally {
      clearTimeout(timeout);
    }
  }

  private async fetchJson<T>(pathWithQuery: string): Promise<BybitEnvelope<T>> {
    let lastError: unknown = null;

    for (let attempt = 0; attempt < MAX_RETRY_ATTEMPTS; attempt += 1) {
      const hostIdx = (this.preferredHostIdx + attempt) % BYBIT_REST_HOSTS.length;
      const baseUrl = BYBIT_REST_HOSTS[hostIdx];

      await this.acquireSlot();
      try {
        const result = await this.fetchJsonOnce<T>(baseUrl, pathWithQuery);
        this.preferredHostIdx = hostIdx;
        return result;
      } catch (err) {
        lastError = err;
        const isRateLimited =
          err instanceof BybitRateLimitError ||
          (err instanceof Error && isRateLimitMessage(err.message));

        if (isRateLimited) {
          const baseBackoff =
            err instanceof BybitRateLimitError ? err.retryAfterMs : 900 * (attempt + 1);
          const jitter = Math.floor(Math.random() * 250);
          const backoffMs = Math.min(2_800, Math.round(baseBackoff * (1 + attempt * 0.45) + jitter));
          this.cooldownUntilMs = Math.max(this.cooldownUntilMs, Date.now() + Math.min(backoffMs, 1500));
          // Rotate preferred host so subsequent requests avoid the rate-limited edge host
          this.preferredHostIdx = (hostIdx + 1) % BYBIT_REST_HOSTS.length;
          if (attempt < MAX_RETRY_ATTEMPTS - 1) {
            await sleep(backoffMs);
            continue;
          }
        } else if (attempt < 1) {
          // Single retry on transient network/abort error using alternate host
          await sleep(300);
          continue;
        }
        break;
      } finally {
        this.releaseSlot();
      }
    }

    throw lastError instanceof Error ? lastError : new Error('Bybit REST request failed');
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

    if (this.instrumentsInFlight) {
      return this.instrumentsInFlight;
    }

    const promise = (async () => {
      try {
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
        this.instrumentsCache = { data: parsed, fetchedAt: Date.now() };
        this.instrumentsBySymbol.clear();
        for (const item of parsed) {
          this.instrumentsBySymbol.set(item.symbol, item);
        }
        return parsed;
      } catch (err) {
        if (this.instrumentsCache && this.instrumentsCache.data.length > 0) {
          return this.instrumentsCache.data;
        }
        throw err;
      } finally {
        this.instrumentsInFlight = null;
      }
    })();

    this.instrumentsInFlight = promise;
    return promise;
  }

  public async isKnownLinearPerp(symbol: string): Promise<boolean> {
    const norm = normalizeSymbol(symbol);
    if (!norm) return false;
    if (this.instrumentsBySymbol.has(norm)) return true;

    try {
      await this.getLinearPerpInstruments();
      return this.instrumentsBySymbol.has(norm);
    } catch {
      // Never block klines when instruments-info is temporarily rate-limited on a shared IP
      return LINEAR_PERP_FALLBACK_RE.test(norm);
    }
  }

  private trimKlinesCache(): void {
    while (this.klinesCache.size > MAX_KLINES_CACHE_ENTRIES) {
      const oldestKey = this.klinesCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.klinesCache.delete(oldestKey);
    }
  }

  public async getKlines(options: {
    symbol: string;
    interval: BybitInterval;
    limit?: number;
    start?: number;
    end?: number;
    bypassCache?: boolean;
  }): Promise<KlinesPageResult> {
    const symbol = normalizeSymbol(options.symbol);
    if (!symbol) {
      throw new Error('Invalid symbol parameter');
    }
    if (!isValidInterval(options.interval)) {
      throw new Error('Invalid interval parameter');
    }

    const limit = Math.max(1, Math.min(1000, Math.trunc(options.limit ?? 200)));
    const startVal =
      options.start !== undefined && Number.isFinite(options.start) && options.start > 0
        ? Math.trunc(options.start)
        : undefined;
    const endVal =
      options.end !== undefined && Number.isFinite(options.end) && options.end > 0
        ? Math.trunc(options.end)
        : undefined;

    const cacheKey = `${symbol}:${options.interval}:${limit}:${startVal ?? ''}:${endVal ?? ''}`;
    const inFlightKey = options.bypassCache ? `${cacheKey}:fresh` : cacheKey;
    const now = Date.now();
    const cached = this.klinesCache.get(cacheKey);
    if (!options.bypassCache && cached && now - cached.fetchedAt < cached.ttlMs) {
      return cached.data;
    }

    const existingFlight = this.klinesInFlight.get(inFlightKey);
    if (existingFlight) {
      return existingFlight;
    }

    const params = new URLSearchParams({
      category: 'linear',
      symbol,
      interval: options.interval,
      limit: String(limit),
    });

    if (startVal !== undefined) {
      params.set('start', String(startVal));
    }
    if (endVal !== undefined) {
      params.set('end', String(endVal));
    }

    const ttlMs =
      endVal !== undefined || startVal !== undefined
        ? HISTORICAL_KLINES_TTL_MS
        : getLatestKlineTtlMs(options.interval);

    const promise = (async () => {
      try {
        const envelope = await this.fetchJson<{ list?: string[][] }>(
          `/v5/market/kline?${params.toString()}`
        );

        const klines = parseRestKlines(envelope.result?.list ?? []);
        const nextEndMs = computeNextScrollBackEndMs(klines);
        const page: KlinesPageResult = {
          symbol,
          interval: options.interval,
          klines,
          nextEndMs,
          hasMore: klines.length >= limit && nextEndMs !== null,
        };

        this.klinesCache.set(cacheKey, { data: page, fetchedAt: Date.now(), ttlMs });
        this.trimKlinesCache();
        return page;
      } catch (err) {
        // Stale-while-error fallback prevents blank charts during Bybit 10006 bursts
        if (!options.bypassCache && cached && cached.data.klines.length > 0) {
          return cached.data;
        }
        throw err;
      } finally {
        this.klinesInFlight.delete(inFlightKey);
      }
    })();

    this.klinesInFlight.set(inFlightKey, promise);
    return promise;
  }

  public async getTickers(symbols?: string[]): Promise<BybitTicker[]> {
    const now = Date.now();

    let tickerMap: Map<string, BybitTicker>;
    if (this.tickersCache && now - this.tickersCache.fetchedAt < TICKERS_TTL_MS) {
      tickerMap = this.tickersCache.data;
    } else if (this.tickersInFlight) {
      tickerMap = await this.tickersInFlight;
    } else {
      const flight = (async () => {
        try {
          let validSet: Set<string> | null = null;
          try {
            const validInstruments = await this.getLinearPerpInstruments();
            if (validInstruments.length > 0) {
              validSet = new Set(validInstruments.map((i) => i.symbol));
            }
          } catch {
            validSet = null;
          }

          const envelope = await this.fetchJson<{ list?: RawBybitTicker[] }>(
            '/v5/market/tickers?category=linear'
          );
          const map = new Map<string, BybitTicker>();
          const fetchedAt = Date.now();
          for (const raw of envelope.result?.list ?? []) {
            const parsed = parseFullTicker(raw, fetchedAt);
            if (parsed && (!validSet || validSet.has(parsed.symbol))) {
              map.set(parsed.symbol, parsed);
            }
          }
          this.tickersCache = { data: map, fetchedAt };
          return map;
        } catch (err) {
          if (this.tickersCache && this.tickersCache.data.size > 0) {
            return this.tickersCache.data;
          }
          throw err;
        } finally {
          this.tickersInFlight = null;
        }
      })();
      this.tickersInFlight = flight;
      tickerMap = await flight;
    }

    if (symbols && symbols.length > 0) {
      const result: BybitTicker[] = [];
      for (const sym of symbols) {
        const norm = normalizeSymbol(sym);
        if (!norm) continue;
        const found = tickerMap.get(norm);
        if (found) result.push(found);
      }
      return result;
    }

    return Array.from(tickerMap.values());
  }

  public async getOrderbook(symbol: string, limit = 50): Promise<BybitOrderbookSnapshot> {
    const norm = normalizeSymbol(symbol);
    if (!norm) throw new Error('Invalid symbol parameter');
    const clampedLimit = Math.max(1, Math.min(200, Math.trunc(limit)));

    const cacheKey = `${norm}:${clampedLimit}`;
    const now = Date.now();
    const cached = this.orderbookCache.get(cacheKey);
    if (cached && now - cached.fetchedAt < ORDERBOOK_TTL_MS) {
      return cached.data;
    }

    const existingFlight = this.orderbookInFlight.get(cacheKey);
    if (existingFlight) {
      return existingFlight;
    }

    const params = new URLSearchParams({
      category: 'linear',
      symbol: norm,
      limit: String(clampedLimit),
    });

    const promise = (async () => {
      try {
        const envelope = await this.fetchJson<{
          s?: string;
          b?: unknown;
          a?: unknown;
          u?: number;
          ts?: number;
        }>(`/v5/market/orderbook?${params.toString()}`);

        const snap: BybitOrderbookSnapshot = {
          symbol: norm,
          bids: parseOrderbookLevels(envelope.result?.b),
          asks: parseOrderbookLevels(envelope.result?.a),
          updateId: Number(envelope.result?.u ?? 0),
          timestamp: Number(envelope.result?.ts ?? Date.now()),
        };

        this.orderbookCache.set(cacheKey, { data: snap, fetchedAt: Date.now() });
        return snap;
      } catch (err) {
        if (cached) {
          return cached.data;
        }
        throw err;
      } finally {
        this.orderbookInFlight.delete(cacheKey);
      }
    })();

    this.orderbookInFlight.set(cacheKey, promise);
    return promise;
  }
}
