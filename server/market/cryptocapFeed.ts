import WebSocket from 'ws';
import {
  CRYPTOCAP_USDTD_SYMBOL,
  type BybitInterval,
  type BybitKline,
  type BybitTicker,
} from '../../shared/types.ts';
import { isValidInterval, parseKlineTopic } from '../bybit/parser.ts';

const TRADINGVIEW_WS_URL = 'wss://data.tradingview.com/socket.io/websocket';
const TRADINGVIEW_ORIGIN = 'https://www.tradingview.com';
const TRADINGVIEW_SCAN_URL = 'https://scanner.tradingview.com/global/scan';
const SCANNER_COLUMNS = [
  'name',
  'description',
  'close',
  'open',
  'high',
  'low',
  'change',
  'change_abs',
  'volume',
  'exchange',
  'pricescale',
  'minmov',
  'type',
] as const;

const USDT_D_REFRESH_INTERVAL_MS = 15 * 60_000;
const LIVE_TICKER_TTL_MS = USDT_D_REFRESH_INTERVAL_MS;
const HISTORICAL_CACHE_TTL_MS = USDT_D_REFRESH_INTERVAL_MS;
const WS_QUERY_TIMEOUT_MS = 10_000;

export type CryptocapTickerCallback = (delta: Partial<BybitTicker>) => void;
export type CryptocapKlineCallback = (interval: BybitInterval, kline: BybitKline) => void;

export interface CryptocapKlinesResult {
  symbol: string;
  interval: BybitInterval;
  klines: BybitKline[];
  nextEndMs: number | null;
  hasMore: boolean;
}

export function toTradingViewInterval(interval: BybitInterval): string {
  if (interval === 'D') return '1D';
  if (interval === 'W') return '1W';
  if (interval === 'M') return '1M';
  return interval;
}

export function encodeTradingViewPacket(method: string, params: unknown[]): string {
  const payload = JSON.stringify({ m: method, p: params });
  return `~m~${payload.length}~m~${payload}`;
}

export function decodeTradingViewFrames(chunk: string): {
  frames: string[];
  remainder: string;
} {
  const frames: string[] = [];
  let buf = chunk;
  while (buf.length > 0) {
    if (!buf.startsWith('~m~')) {
      const nextHeader = buf.indexOf('~m~');
      if (nextHeader === -1) {
        buf = '';
        break;
      }
      buf = buf.slice(nextHeader);
    }
    const secondSep = buf.indexOf('~m~', 3);
    if (secondSep === -1) break;
    const len = Number(buf.slice(3, secondSep));
    if (!Number.isFinite(len) || len < 0) {
      buf = buf.slice(secondSep + 3);
      continue;
    }
    const bodyStart = secondSep + 3;
    if (buf.length < bodyStart + len) break;
    const body = buf.slice(bodyStart, bodyStart + len);
    buf = buf.slice(bodyStart + len);
    frames.push(body);
  }
  return { frames, remainder: buf };
}

export interface TvRawBarEntry {
  i?: number;
  v?: unknown[];
}

export function parseTradingViewBars(entries: readonly TvRawBarEntry[]): BybitKline[] {
  const byTime = new Map<number, BybitKline>();
  for (const entry of entries) {
    const v = entry?.v;
    if (!Array.isArray(v) || v.length < 5) continue;
    const timeSec = Math.trunc(Number(v[0]));
    const open = Number(v[1]);
    const high = Number(v[2]);
    const low = Number(v[3]);
    const close = Number(v[4]);
    const volume = v.length >= 6 && Number.isFinite(Number(v[5])) ? Number(v[5]) : 0;
    if (
      !Number.isFinite(timeSec) ||
      timeSec <= 0 ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close)
    ) {
      continue;
    }
    byTime.set(timeSec, {
      time: timeSec,
      startTimeMs: timeSec * 1000,
      open,
      high,
      low,
      close,
      volume,
      turnover: 0,
    });
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

export function scannerRowToTicker(row: unknown[], now = Date.now()): BybitTicker | null {
  if (!Array.isArray(row) || row.length < 9) return null;
  const close = Number(row[2]);
  if (!Number.isFinite(close) || close <= 0) return null;
  const high = Number.isFinite(Number(row[4])) ? Number(row[4]) : close;
  const low = Number.isFinite(Number(row[5])) ? Number(row[5]) : close;
  const changePct = Number.isFinite(Number(row[6])) ? Number(row[6]) / 100 : 0;
  const changeAbs = Number.isFinite(Number(row[7])) ? Number(row[7]) : undefined;
  const prevPrice24h =
    changeAbs !== undefined && Number.isFinite(close - changeAbs) && close - changeAbs > 0
      ? close - changeAbs
      : 1 + changePct > 0
        ? close / (1 + changePct)
        : undefined;
  const volume = Number.isFinite(Number(row[8])) ? Number(row[8]) : 0;

  return {
    symbol: CRYPTOCAP_USDTD_SYMBOL,
    lastPrice: close,
    markPrice: close,
    indexPrice: close,
    price24hPcnt: changePct,
    ...(prevPrice24h !== undefined ? { prevPrice24h, prevDayClose: prevPrice24h } : {}),
    highPrice24h: high,
    lowPrice24h: low,
    volume24h: volume,
    turnover24h: 0,
    openInterest: 0,
    openInterestValue: 0,
    fundingRate: 0,
    nextFundingTime: 0,
    bid1Price: close,
    ask1Price: close,
    updatedAt: now,
  };
}

export function safeCloseWebSocket(ws: WebSocket | null | undefined): void {
  if (!ws) return;
  try {
    ws.removeAllListeners();
    // Always keep an error handler attached: `ws` emits an async 'error' event
    // when closed or terminated while still in WebSocket.CONNECTING state.
    ws.on('error', () => {});
    if (ws.readyState === WebSocket.CONNECTING) {
      ws.terminate();
    } else if (ws.readyState === WebSocket.OPEN) {
      ws.close();
    }
  } catch {
    // ignore socket teardown errors
  }
}

export class CryptocapUsdtDFeed {
  private readonly tickerListeners = new Set<CryptocapTickerCallback>();
  private readonly klineListeners = new Set<CryptocapKlineCallback>();

  private cachedTicker: BybitTicker | null = null;
  private tickerInFlight: Promise<BybitTicker | null> | null = null;

  private readonly liveSeriesByInterval = new Map<BybitInterval, Map<number, BybitKline>>();
  private readonly lastLiveBarByInterval = new Map<BybitInterval, BybitKline>();

  // Cache for paginated / initial historical kline pages
  private readonly historyCache = new Map<
    string,
    { data: CryptocapKlinesResult; fetchedAt: number; ttlMs: number }
  >();
  private readonly historyInFlight = new Map<string, Promise<CryptocapKlinesResult>>();

  // 15-minute scheduled refresh state (no persistent WebSocket streaming)
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshInFlight = false;
  private disposed = false;

  private wantTickerStream = false;
  private readonly desiredIntervals = new Set<BybitInterval>();

  public onTicker(cb: CryptocapTickerCallback): () => void {
    this.tickerListeners.add(cb);
    return () => {
      this.tickerListeners.delete(cb);
    };
  }

  public onKline(cb: CryptocapKlineCallback): () => void {
    this.klineListeners.add(cb);
    return () => {
      this.klineListeners.delete(cb);
    };
  }

  private emitTicker(ticker: Partial<BybitTicker>): void {
    for (const cb of this.tickerListeners) {
      try {
        cb({ ...ticker, symbol: CRYPTOCAP_USDTD_SYMBOL });
      } catch {
        // Isolate listener error
      }
    }
  }

  private emitKline(interval: BybitInterval, kline: BybitKline): void {
    for (const cb of this.klineListeners) {
      try {
        cb(interval, kline);
      } catch {
        // Isolate listener error
      }
    }
  }

  /**
   * Called by BybitWsHub whenever downstream clients or AlertWorker pin/subscribe/unsubscribe topics.
   * Updates CRYPTOCAP:USDT.D strictly every 15 minutes (no persistent TradingView WebSocket stream).
   */
  public syncDesiredTopics(topics: readonly string[]): void {
    let wantTicker = false;
    const nextIntervals = new Set<BybitInterval>();

    for (const topic of topics) {
      if (topic === `tickers.${CRYPTOCAP_USDTD_SYMBOL}`) {
        wantTicker = true;
      } else {
        const parsed = parseKlineTopic(topic);
        if (parsed && parsed.symbol === CRYPTOCAP_USDTD_SYMBOL && isValidInterval(parsed.interval)) {
          nextIntervals.add(parsed.interval);
        }
      }
    }

    const hadInterest = this.wantTickerStream || this.desiredIntervals.size > 0;
    const addedIntervals = Array.from(nextIntervals).filter((iv) => !this.desiredIntervals.has(iv));

    this.wantTickerStream = wantTicker;
    this.desiredIntervals.clear();
    for (const iv of nextIntervals) this.desiredIntervals.add(iv);

    if (!wantTicker && nextIntervals.size === 0) {
      this.teardownStream();
      return;
    }

    if (!this.refreshTimer) {
      this.scheduleNext15mRefresh();
    }

    // Hydrate once on fresh subscribe (or if cache is older than 15m); subsequent updates run strictly every 15m
    const now = Date.now();
    const tickerStale = !this.cachedTicker || now - this.cachedTicker.updatedAt >= USDT_D_REFRESH_INTERVAL_MS;
    if ((!hadInterest && tickerStale) || addedIntervals.length > 0) {
      void this.refreshSubscribedSnapshot(false).catch(() => {});
    } else if (this.cachedTicker && wantTicker && !hadInterest) {
      this.emitTicker(this.cachedTicker);
    }
  }

  private scheduleNext15mRefresh(): void {
    if (this.disposed) return;
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    if (!this.wantTickerStream && this.desiredIntervals.size === 0) return;

    const now = Date.now();
    const elapsedInBucket = now % USDT_D_REFRESH_INTERVAL_MS;
    const delayMs = Math.max(5_000, USDT_D_REFRESH_INTERVAL_MS - elapsedInBucket + 3_000);

    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      if (this.disposed || (!this.wantTickerStream && this.desiredIntervals.size === 0)) return;
      void this.refreshSubscribedSnapshot(true)
        .catch(() => {})
        .finally(() => {
          this.scheduleNext15mRefresh();
        });
    }, delayMs);
    this.refreshTimer.unref?.();
  }

  private async refreshSubscribedSnapshot(forceRefresh: boolean): Promise<void> {
    if (this.disposed || this.refreshInFlight) return;
    if (!this.wantTickerStream && this.desiredIntervals.size === 0) return;

    this.refreshInFlight = true;
    try {
      const ticker = await this.getTicker(forceRefresh);
      if (ticker && (this.wantTickerStream || this.desiredIntervals.size > 0)) {
        this.emitTicker(ticker);
      }

      const intervals = Array.from(this.desiredIntervals);
      for (const iv of intervals) {
        if (this.disposed || !this.desiredIntervals.has(iv)) continue;
        try {
          const page = await this.getKlines({
            interval: iv,
            limit: 50,
            bypassCache: forceRefresh,
          });
          if (page.klines.length === 0) continue;

          const latest = page.klines[page.klines.length - 1];
          const prevBar = page.klines.length >= 2 ? page.klines[page.klines.length - 2] : null;
          const prevTracked = this.lastLiveBarByInterval.get(iv);

          if (prevTracked && latest.time > prevTracked.time) {
            const finalizedPrev: BybitKline = {
              ...(prevBar && prevBar.time === prevTracked.time ? prevBar : prevTracked),
              confirm: true,
            };
            this.emitKline(iv, finalizedPrev);
          }

          const liveBar: BybitKline = { ...latest, confirm: false };
          this.lastLiveBarByInterval.set(iv, liveBar);
          this.emitKline(iv, liveBar);
        } catch {
          // Keep last cached bars until next 15m tick
        }
      }
    } finally {
      this.refreshInFlight = false;
    }
  }

  private teardownStream(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  public async getTicker(forceRefresh = false): Promise<BybitTicker | null> {
    const now = Date.now();
    if (!forceRefresh && this.cachedTicker && now - this.cachedTicker.updatedAt < LIVE_TICKER_TTL_MS) {
      return this.cachedTicker;
    }
    if (this.tickerInFlight) return this.tickerInFlight;

    const flight = (async (): Promise<BybitTicker | null> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7_000);
      try {
        const res = await fetch(TRADINGVIEW_SCAN_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbols: { tickers: [CRYPTOCAP_USDTD_SYMBOL] },
            columns: [...SCANNER_COLUMNS],
          }),
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`TradingView scanner HTTP ${res.status}`);
        }
        const json = (await res.json()) as { data?: Array<{ d?: unknown[] }> };
        const row = json?.data?.[0]?.d;
        const parsed = row ? scannerRowToTicker(row, Date.now()) : null;
        if (parsed) {
          this.cachedTicker = parsed;
          return parsed;
        }
        return this.cachedTicker;
      } catch {
        return this.cachedTicker;
      } finally {
        clearTimeout(timer);
        this.tickerInFlight = null;
      }
    })();

    this.tickerInFlight = flight;
    return flight;
  }

  public async getKlines(options: {
    interval: BybitInterval;
    limit?: number;
    end?: number;
    bypassCache?: boolean;
  }): Promise<CryptocapKlinesResult> {
    if (!isValidInterval(options.interval)) {
      throw new Error('Invalid interval parameter');
    }

    const limit = Math.max(1, Math.min(1000, Math.trunc(options.limit ?? 200)));
    const endMs =
      options.end !== undefined && Number.isFinite(options.end) && options.end > 0
        ? Math.trunc(options.end)
        : undefined;

    const cacheKey = `${options.interval}:${limit}:${endMs ?? 'latest'}`;
    const cached = this.historyCache.get(cacheKey);
    const now = Date.now();
    if (!options.bypassCache && cached && now - cached.fetchedAt < cached.ttlMs) {
      return cached.data;
    }

    const existingFlight = this.historyInFlight.get(cacheKey);
    if (existingFlight) return existingFlight;

    const promise = (async (): Promise<CryptocapKlinesResult> => {
      try {
        const bars = await this.fetchBarsFromTradingViewWs(options.interval, limit, endMs);
        let filtered = bars;
        if (endMs !== undefined) {
          filtered = bars.filter((b) => b.startTimeMs <= endMs);
        }
        const klines = filtered.slice(-limit);
        const earliest = klines[0]?.startTimeMs;
        const nextEndMs = earliest && earliest > 1 ? earliest - 1 : null;
        const hasMore =
          klines.length >= Math.min(limit, 20) &&
          nextEndMs !== null &&
          (endMs === undefined || bars.length > klines.length || klines.length >= limit);

        const page: CryptocapKlinesResult = {
          symbol: CRYPTOCAP_USDTD_SYMBOL,
          interval: options.interval,
          klines,
          nextEndMs,
          hasMore,
        };

        // Keep latest bar cache warm
        if (endMs === undefined && bars.length > 0) {
          let liveMap = this.liveSeriesByInterval.get(options.interval);
          if (!liveMap) {
            liveMap = new Map<number, BybitKline>();
            this.liveSeriesByInterval.set(options.interval, liveMap);
          }
          for (const b of bars) liveMap.set(b.time, b);
        }

        const ttlMs = HISTORICAL_CACHE_TTL_MS;
        this.historyCache.set(cacheKey, { data: page, fetchedAt: Date.now(), ttlMs });
        if (this.historyCache.size > 150) {
          const oldest = this.historyCache.keys().next().value;
          if (oldest !== undefined) this.historyCache.delete(oldest);
        }
        return page;
      } catch (err) {
        if (!options.bypassCache && cached && cached.data.klines.length > 0) {
          return cached.data;
        }
        throw err;
      } finally {
        this.historyInFlight.delete(cacheKey);
      }
    })();

    this.historyInFlight.set(cacheKey, promise);
    return promise;
  }

  private async fetchBarsFromTradingViewWs(
    interval: BybitInterval,
    limit: number,
    endMs?: number
  ): Promise<BybitKline[]> {
    const tf = toTradingViewInterval(interval);
    // Estimate bar offset if paginating into historical data before `endMs`
    const ivSec =
      interval === 'D'
        ? 86_400
        : interval === 'W'
          ? 604_800
          : interval === 'M'
            ? 2_592_000
            : Math.max(60, Number(interval) * 60);
    const barsBackFromNow =
      endMs !== undefined && endMs < Date.now()
        ? Math.ceil((Date.now() - endMs) / 1000 / ivSec) + limit + 40
        : limit;
    const requestedBars = Math.max(limit, Math.min(5_000, barsBackFromNow));

    return new Promise<BybitKline[]>((resolve, reject) => {
      let settled = false;
      let buf = '';
      const barMap = new Map<number, BybitKline>();
      let moreRequestsDone = 0;

      const ws = new WebSocket(TRADINGVIEW_WS_URL, {
        origin: TRADINGVIEW_ORIGIN,
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });

      const cleanup = () => {
        clearTimeout(timer);
        safeCloseWebSocket(ws);
      };

      const finishOk = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(Array.from(barMap.values()).sort((a, b) => a.time - b.time));
      };

      const finishErr = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const timer = setTimeout(() => {
        if (barMap.size > 0) {
          finishOk();
        } else {
          finishErr(new Error(`Timed out loading ${CRYPTOCAP_USDTD_SYMBOL} (${interval})`));
        }
      }, WS_QUERY_TIMEOUT_MS);

      const cs = `cs_q_${Date.now().toString(36)}`;
      const send = (method: string, params: unknown[]) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(encodeTradingViewPacket(method, params));
        }
      };

      ws.on('open', () => {
        send('set_auth_token', ['unauthorized_user_token']);
        send('chart_create_session', [cs, '']);
        send('resolve_symbol', [
          cs,
          'sym_1',
          `={"adjustment":"splits","symbol":"${CRYPTOCAP_USDTD_SYMBOL}"}`,
        ]);
        send('create_series', [cs, 'sds_1', 's1', 'sym_1', tf, Math.min(requestedBars, 2_000)]);
      });

      ws.on('message', (data) => {
        buf += data.toString();
        const { frames, remainder } = decodeTradingViewFrames(buf);
        buf = remainder;
        for (const body of frames) {
          if (body.startsWith('~h~')) {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(`~m~${body.length}~m~${body}`);
            }
            continue;
          }
          let msg: { m?: string; p?: unknown[] };
          try {
            msg = JSON.parse(body) as { m?: string; p?: unknown[] };
          } catch {
            continue;
          }
          if (!msg || typeof msg.m !== 'string' || !Array.isArray(msg.p)) continue;

          if (msg.m === 'timescale_update') {
            const seriesObj = msg.p[1] as { sds_1?: { s?: TvRawBarEntry[] } } | undefined;
            const entries = seriesObj?.sds_1?.s;
            if (Array.isArray(entries)) {
              for (const b of parseTradingViewBars(entries)) {
                barMap.set(b.time, b);
              }
            }
          } else if (msg.m === 'series_completed') {
            if (endMs !== undefined && moreRequestsDone < 3) {
              const sorted = Array.from(barMap.values()).sort((a, b) => a.time - b.time);
              const countBeforeEnd = sorted.filter((b) => b.startTimeMs <= endMs).length;
              if (countBeforeEnd < limit && sorted.length > 0) {
                moreRequestsDone += 1;
                send('request_more_data', [cs, 'sds_1', Math.max(limit * 2, 400)]);
                continue;
              }
            }
            finishOk();
          } else if (msg.m === 'symbol_error' || msg.m === 'series_error') {
            finishErr(new Error(`TradingView feed error: ${JSON.stringify(msg.p)}`));
          }
        }
      });

      ws.on('error', (err) => {
        if (barMap.size > 0) {
          finishOk();
        } else {
          finishErr(err instanceof Error ? err : new Error('TradingView WebSocket error'));
        }
      });
    });
  }

  public dispose(): void {
    this.disposed = true;
    this.teardownStream();
    this.tickerListeners.clear();
    this.klineListeners.clear();
  }
}
