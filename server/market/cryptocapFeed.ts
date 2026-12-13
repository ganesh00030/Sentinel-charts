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

const LIVE_TICKER_TTL_MS = 1_500;
const HISTORICAL_CACHE_TTL_MS = 60_000;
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
    ...(prevPrice24h !== undefined ? { prevPrice24h } : {}),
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

  // Persistent streaming socket state
  private streamWs: WebSocket | null = null;
  private streamConnected = false;
  private streamHasConnected = false;
  private lastStreamActivityAt = 0;
  private streamBuf = '';
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private scannerFallbackTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;

  private wantTickerStream = false;
  private readonly desiredIntervals = new Set<BybitInterval>();
  private readonly activeChartSessions = new Map<string, BybitInterval>(); // csId -> interval
  private quoteSubscribed = false;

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

    const changed =
      wantTicker !== this.wantTickerStream ||
      nextIntervals.size !== this.desiredIntervals.size ||
      Array.from(nextIntervals).some((iv) => !this.desiredIntervals.has(iv));

    this.wantTickerStream = wantTicker;
    this.desiredIntervals.clear();
    for (const iv of nextIntervals) this.desiredIntervals.add(iv);

    if (!wantTicker && nextIntervals.size === 0) {
      this.teardownStream();
      return;
    }

    if (!this.streamWs || (this.streamWs.readyState !== WebSocket.OPEN && this.streamWs.readyState !== WebSocket.CONNECTING)) {
      this.connectStream();
    } else if (changed && this.streamConnected) {
      this.syncActiveStreamSubscriptions();
    }
  }

  private connectStream(): void {
    if (this.disposed) return;
    if (
      this.streamWs &&
      (this.streamWs.readyState === WebSocket.OPEN ||
        this.streamWs.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    let ws: WebSocket;
    try {
      ws = new WebSocket(TRADINGVIEW_WS_URL, {
        origin: TRADINGVIEW_ORIGIN,
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.streamWs = ws;
    this.streamBuf = '';

    ws.on('open', () => {
      if (this.streamWs !== ws) return;
      this.streamConnected = true;
      this.streamHasConnected = true;
      this.lastStreamActivityAt = Date.now();
      this.reconnectAttempt = 0;
      this.quoteSubscribed = false;
      this.activeChartSessions.clear();

      this.sendStreamPacket(ws, 'set_auth_token', ['unauthorized_user_token']);
      this.syncActiveStreamSubscriptions();
    });

    ws.on('message', (raw) => {
      if (this.streamWs !== ws) return;
      this.lastStreamActivityAt = Date.now();
      this.streamBuf += raw.toString();
      const { frames, remainder } = decodeTradingViewFrames(this.streamBuf);
      this.streamBuf = remainder;
      for (const body of frames) {
        if (body.startsWith('~h~')) {
          try {
            ws.send(`~m~${body.length}~m~${body}`);
          } catch {
            // ignore
          }
          continue;
        }
        this.handleStreamPayload(body);
      }
    });

    ws.on('close', () => {
      if (this.streamWs !== ws) return;
      this.streamWs = null;
      this.streamConnected = false;
      this.quoteSubscribed = false;
      this.activeChartSessions.clear();
      if (!this.disposed && (this.wantTickerStream || this.desiredIntervals.size > 0)) {
        this.scheduleReconnect();
      }
    });

    ws.on('error', () => {
      if (this.streamWs !== ws) return;
      this.streamConnected = false;
    });

    // Keep ticker hydrated periodically while subscribers are active and recover from silent TV socket stalls
    if (!this.scannerFallbackTimer) {
      this.scannerFallbackTimer = setInterval(() => {
        if (!this.wantTickerStream && this.desiredIntervals.size === 0) return;
        const now = Date.now();
        if (
          this.streamWs &&
          this.streamConnected &&
          this.lastStreamActivityAt > 0 &&
          now - this.lastStreamActivityAt > 65_000
        ) {
          const stalledWs = this.streamWs;
          this.streamWs = null;
          this.streamConnected = false;
          this.quoteSubscribed = false;
          this.activeChartSessions.clear();
          safeCloseWebSocket(stalledWs);
          this.scheduleReconnect();
        }
        const streamFresh =
          this.streamConnected &&
          this.lastStreamActivityAt > 0 &&
          now - this.lastStreamActivityAt <= 65_000;
        const staleThresholdMs = streamFresh ? 120_000 : 25_000;
        const stale =
          !this.cachedTicker || now - this.cachedTicker.updatedAt > staleThresholdMs;
        if (stale) {
          void this.getTicker(true).catch(() => {});
        }
      }, 20_000);
      this.scannerFallbackTimer.unref?.();
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer) return;
    if (!this.wantTickerStream && this.desiredIntervals.size === 0) return;
    const delayMs = Math.min(20_000, (this.streamHasConnected ? 1_000 : 1_500) * Math.pow(2, this.reconnectAttempt));
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed && (this.wantTickerStream || this.desiredIntervals.size > 0)) {
        this.connectStream();
      }
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  private teardownStream(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.scannerFallbackTimer) {
      clearInterval(this.scannerFallbackTimer);
      this.scannerFallbackTimer = null;
    }
    if (this.streamWs) {
      const ws = this.streamWs;
      this.streamWs = null;
      safeCloseWebSocket(ws);
    }
    this.streamConnected = false;
    this.quoteSubscribed = false;
    this.activeChartSessions.clear();
  }

  private sendStreamPacket(ws: WebSocket, method: string, params: unknown[]): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(encodeTradingViewPacket(method, params));
    } catch {
      // ignore send errors; close handler reconnects
    }
  }

  private syncActiveStreamSubscriptions(): void {
    const ws = this.streamWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;

    if ((this.wantTickerStream || this.desiredIntervals.size > 0) && !this.quoteSubscribed) {
      const qs = 'qs_cryptocap_usdtd';
      this.sendStreamPacket(ws, 'quote_create_session', [qs]);
      this.sendStreamPacket(ws, 'quote_set_fields', [
        qs,
        'ch',
        'chp',
        'lp',
        'high_price',
        'low_price',
        'open_price',
        'prev_close_price',
        'volume',
      ]);
      this.sendStreamPacket(ws, 'quote_add_symbols', [qs, CRYPTOCAP_USDTD_SYMBOL]);
      this.sendStreamPacket(ws, 'quote_fast_symbols', [qs, CRYPTOCAP_USDTD_SYMBOL]);
      this.quoteSubscribed = true;
    }

    // Remove chart sessions no longer desired
    for (const [csId, iv] of Array.from(this.activeChartSessions.entries())) {
      if (!this.desiredIntervals.has(iv)) {
        this.sendStreamPacket(ws, 'chart_delete_session', [csId]);
        this.activeChartSessions.delete(csId);
      }
    }

    // Add chart sessions newly desired
    const subscribedIntervals = new Set(this.activeChartSessions.values());
    for (const iv of this.desiredIntervals) {
      if (subscribedIntervals.has(iv)) continue;
      const csId = `cs_usdtd_${iv}`;
      const symId = `sym_usdtd_${iv}`;
      this.activeChartSessions.set(csId, iv);
      this.sendStreamPacket(ws, 'chart_create_session', [csId, '']);
      this.sendStreamPacket(ws, 'resolve_symbol', [
        csId,
        symId,
        `={"adjustment":"splits","symbol":"${CRYPTOCAP_USDTD_SYMBOL}"}`,
      ]);
      this.sendStreamPacket(ws, 'create_series', [
        csId,
        'sds_1',
        's1',
        symId,
        toTradingViewInterval(iv),
        300,
      ]);
    }
  }

  private handleStreamPayload(body: string): void {
    let msg: { m?: string; p?: unknown[] };
    try {
      msg = JSON.parse(body) as { m?: string; p?: unknown[] };
    } catch {
      return;
    }
    if (!msg || typeof msg.m !== 'string' || !Array.isArray(msg.p)) return;

    if (msg.m === 'qsd') {
      const payload = msg.p[1] as { n?: string; v?: Record<string, unknown> } | undefined;
      if (!payload || payload.n !== CRYPTOCAP_USDTD_SYMBOL || !payload.v) return;
      const v = payload.v;
      const now = Date.now();
      const prev = this.cachedTicker;
      const delta: Partial<BybitTicker> = {
        symbol: CRYPTOCAP_USDTD_SYMBOL,
        updatedAt: now,
      };
      if (typeof v.lp === 'number' && Number.isFinite(v.lp)) {
        delta.lastPrice = v.lp;
        delta.markPrice = v.lp;
        delta.indexPrice = v.lp;
        delta.bid1Price = v.lp;
        delta.ask1Price = v.lp;
      }
      if (typeof v.chp === 'number' && Number.isFinite(v.chp)) {
        delta.price24hPcnt = v.chp / 100;
      }
      if (typeof v.prev_close_price === 'number' && Number.isFinite(v.prev_close_price)) {
        delta.prevPrice24h = v.prev_close_price;
      }
      if (typeof v.high_price === 'number' && Number.isFinite(v.high_price)) {
        delta.highPrice24h = v.high_price;
      }
      if (typeof v.low_price === 'number' && Number.isFinite(v.low_price)) {
        delta.lowPrice24h = v.low_price;
      }
      if (typeof v.volume === 'number' && Number.isFinite(v.volume)) {
        delta.volume24h = v.volume;
      }

      this.cachedTicker = {
        symbol: CRYPTOCAP_USDTD_SYMBOL,
        lastPrice: prev?.lastPrice ?? 0,
        markPrice: prev?.markPrice ?? 0,
        indexPrice: prev?.indexPrice ?? 0,
        price24hPcnt: prev?.price24hPcnt ?? 0,
        ...(prev?.prevPrice24h !== undefined ? { prevPrice24h: prev.prevPrice24h } : {}),
        highPrice24h: prev?.highPrice24h ?? 0,
        lowPrice24h: prev?.lowPrice24h ?? 0,
        volume24h: prev?.volume24h ?? 0,
        turnover24h: 0,
        openInterest: 0,
        openInterestValue: 0,
        fundingRate: 0,
        nextFundingTime: 0,
        bid1Price: prev?.bid1Price ?? 0,
        ask1Price: prev?.ask1Price ?? 0,
        ...delta,
        updatedAt: now,
      };
      this.emitTicker(delta);
      return;
    }

    if (msg.m === 'timescale_update' || msg.m === 'du') {
      const csId = typeof msg.p[0] === 'string' ? msg.p[0] : '';
      const iv = this.activeChartSessions.get(csId);
      if (!iv) return;
      const obj = msg.p[1] as { sds_1?: { s?: TvRawBarEntry[] } } | undefined;
      const entries = obj?.sds_1?.s;
      if (!Array.isArray(entries) || entries.length === 0) return;
      const bars = parseTradingViewBars(entries);
      if (bars.length === 0) return;

      let map = this.liveSeriesByInterval.get(iv);
      if (!map) {
        map = new Map<number, BybitKline>();
        this.liveSeriesByInterval.set(iv, map);
      }

      const prevLast = this.lastLiveBarByInterval.get(iv);
      for (const bar of bars) {
        map.set(bar.time, bar);
      }
      if (map.size > 1000) {
        const sortedTimes = Array.from(map.keys()).sort((a, b) => a - b);
        for (const oldTime of sortedTimes.slice(0, map.size - 1000)) {
          map.delete(oldTime);
        }
      }

      if (msg.m === 'du') {
        for (const bar of bars) {
          if (prevLast && bar.time > prevLast.time && !prevLast.confirm) {
            const finalizedPrev: BybitKline = { ...prevLast, confirm: true };
            map.set(finalizedPrev.time, finalizedPrev);
            this.emitKline(iv, finalizedPrev);
          }
          const liveBar: BybitKline = { ...bar, confirm: false };
          this.lastLiveBarByInterval.set(iv, liveBar);
          this.emitKline(iv, liveBar);

          // Also keep cachedTicker synchronized with latest live price tick
          if (this.cachedTicker && bar.close > 0) {
            const delta: Partial<BybitTicker> = {
              symbol: CRYPTOCAP_USDTD_SYMBOL,
              lastPrice: bar.close,
              markPrice: bar.close,
              indexPrice: bar.close,
              updatedAt: Date.now(),
            };
            if (this.cachedTicker.prevPrice24h && this.cachedTicker.prevPrice24h > 0) {
              delta.price24hPcnt =
                (bar.close - this.cachedTicker.prevPrice24h) /
                this.cachedTicker.prevPrice24h;
            }
            this.cachedTicker = { ...this.cachedTicker, ...delta };
            this.emitTicker(delta);
          }
        }
      } else {
        const latest = bars[bars.length - 1];
        this.lastLiveBarByInterval.set(iv, { ...latest, confirm: false });
      }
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

    // Fast path for latest bars when streaming session already holds >= limit fresh bars
    if (!options.bypassCache && endMs === undefined) {
      const liveMap = this.liveSeriesByInterval.get(options.interval);
      if (liveMap && liveMap.size >= limit && this.streamConnected) {
        const sorted = Array.from(liveMap.values()).sort((a, b) => a.time - b.time);
        const sliced = sorted.slice(-limit);
        const nextEndMs = sliced.length > 0 && sliced[0].startTimeMs > 1 ? sliced[0].startTimeMs - 1 : null;
        return {
          symbol: CRYPTOCAP_USDTD_SYMBOL,
          interval: options.interval,
          klines: sliced,
          nextEndMs,
          hasMore: sliced.length >= Math.min(limit, 20) && nextEndMs !== null,
        };
      }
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

        // Keep live buffer warm with latest query bars
        if (endMs === undefined && bars.length > 0) {
          let liveMap = this.liveSeriesByInterval.get(options.interval);
          if (!liveMap) {
            liveMap = new Map<number, BybitKline>();
            this.liveSeriesByInterval.set(options.interval, liveMap);
          }
          for (const b of bars) liveMap.set(b.time, b);
        }

        const ttlMs = endMs !== undefined ? HISTORICAL_CACHE_TTL_MS : 1_200;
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
