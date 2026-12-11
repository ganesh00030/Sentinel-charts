import type {
  BybitInterval,
  BybitKline,
  BybitLiquidationEvent,
  BybitTicker,
  BybitTradePrint,
  ClientWsMessage,
  OrderbookLevel,
  ServerWsMessage,
} from '../../shared/types';
import { resolveApiUrl, resolveWsUrl } from './nativeBridge';

export type WsStreamState = 'connected' | 'stalled' | 'reconnecting' | 'disconnected';
export type WsStreamTransport = 'ws' | 'sse' | 'direct-bybit';

export interface WsStreamHealth {
  state: WsStreamState;
  /** Active streaming transport ('ws' backend socket, 'sse' HTTP stream, or 'direct-bybit' public WS) */
  transport?: WsStreamTransport;
  /** True when both client transport and Bybit upstream stream are connected */
  connected: boolean;
  /** True when technically connected (stream open) but not receiving market data updates */
  stalled: boolean;
  /** Current exponential backoff retry attempt (0 when connected) */
  reconnectAttempt: number;
  /** Milliseconds until next scheduled reconnect attempt (null when connected) */
  nextRetryDelayMs: number | null;
  /** Epoch ms of last received market data update (kline, ticker, orderbook, liquidation) */
  lastDataAt: number;
  /** Epoch ms of last received heartbeat (pong, status, or market data) */
  lastHeartbeatAt: number;
  /** Round-trip ping->pong latency in ms */
  latencyMs: number | null;
  /** Monotonic heartbeat counter incremented on incoming data/pong frames */
  heartbeatSeq: number;
}

type MessageListener = (msg: ServerWsMessage) => void;
type ConnectionListener = (connected: boolean) => void;
type HealthListener = (health: WsStreamHealth) => void;
type AuthErrorListener = () => void;

export const BYBIT_PUBLIC_LINEAR_WS_URL = 'wss://stream.bybit.com/v5/public/linear';
export const WS_BASE_RETRY_MS = 1_000;
export const WS_MAX_RETRY_MS = 30_000;
export const WS_JITTER_MAX_MS = 400;
export const WS_FAILOVER_FAST_DELAY_MS = 250;
export const WS_HANDSHAKE_TIMEOUT_MS = 6_000;
export const WS_HEARTBEAT_PING_MS = 15_000;
export const WS_PONG_TIMEOUT_MS = 10_000;
export const WS_STALLED_STREAM_MS = 12_000;
export const WS_STALLED_FORCE_RECONNECT_MS = 28_000;
export const WS_WATCHDOG_INTERVAL_MS = 1_000;
const BYBIT_PUBLIC_SUB_CHUNK_SIZE = 10;

const VALID_BYBIT_INTERVALS = new Set<string>([
  '1',
  '3',
  '5',
  '15',
  '30',
  '60',
  '120',
  '240',
  '360',
  '720',
  'D',
  'W',
  'M',
]);

/**
 * Selects the next stream transport on disconnect or handshake failure:
 * - Handshake failure (`failedWithoutOpen=true`, e.g. proxy blocking/redirecting `/ws`):
 *   immediately rotates `ws -> sse -> direct-bybit -> sse` so streams go LIVE in <1s
 *   instead of looping forever on a blocked WebSocket endpoint.
 * - Mid-stream drop after a working session (`failedWithoutOpen=false`):
 *   retries the working transport once, then rotates on repeated failures.
 */
export function selectNextStreamTransport(
  current: WsStreamTransport,
  failedWithoutOpen: boolean,
  consecutiveFailures: number
): WsStreamTransport {
  if (!failedWithoutOpen && consecutiveFailures <= 1) {
    return current;
  }
  if (current === 'ws') return 'sse';
  if (current === 'sse') return 'direct-bybit';
  // After direct-bybit fails, alternate back through sse (and occasionally ws)
  return consecutiveFailures % 3 === 0 ? 'ws' : 'sse';
}

function toFiniteNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function parseDirectOrderbookLevels(raw: unknown): OrderbookLevel[] {
  if (!Array.isArray(raw)) return [];
  const levels: OrderbookLevel[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const price = Number(row[0]);
    const size = Number(row[1]);
    if (Number.isFinite(price) && price > 0 && Number.isFinite(size) && size >= 0) {
      levels.push({ price, size });
    }
  }
  return levels;
}

/**
 * Converts a raw Bybit V5 Public Linear WebSocket JSON frame into Sentinel's normalized
 * `ServerWsMessage[]` format for direct-browser failover when backend WS/SSE is unavailable.
 */
export function parseDirectBybitWsFrame(rawText: string, nowMs = Date.now()): ServerWsMessage[] {
  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return [];
  }

  if (msg.op === 'pong' || msg.op === 'ping' || msg.ret_msg === 'pong') {
    return [{ type: 'pong', ts: nowMs }];
  }

  const topic = typeof msg.topic === 'string' ? msg.topic : '';
  if (!topic) return [];
  const ts = typeof msg.ts === 'number' && Number.isFinite(msg.ts) ? msg.ts : nowMs;

  if (topic.startsWith('tickers.')) {
    const symbol = topic.slice('tickers.'.length);
    const d = msg.data as Record<string, unknown> | undefined;
    if (!symbol || !d || typeof d !== 'object') return [];
    if (typeof d.symbol === 'string' && d.symbol && d.symbol !== symbol) return [];
    const delta: Partial<BybitTicker> = { symbol, updatedAt: ts };
    const lastPrice = toFiniteNumber(d.lastPrice);
    if (lastPrice !== undefined) delta.lastPrice = lastPrice;
    const markPrice = toFiniteNumber(d.markPrice);
    if (markPrice !== undefined) delta.markPrice = markPrice;
    const indexPrice = toFiniteNumber(d.indexPrice);
    if (indexPrice !== undefined) delta.indexPrice = indexPrice;
    const prevPrice24h = toFiniteNumber(d.prevPrice24h);
    if (prevPrice24h !== undefined) delta.prevPrice24h = prevPrice24h;
    const price24hPcnt = toFiniteNumber(d.price24hPcnt);
    if (price24hPcnt !== undefined) delta.price24hPcnt = price24hPcnt;
    const highPrice24h = toFiniteNumber(d.highPrice24h);
    if (highPrice24h !== undefined) delta.highPrice24h = highPrice24h;
    const lowPrice24h = toFiniteNumber(d.lowPrice24h);
    if (lowPrice24h !== undefined) delta.lowPrice24h = lowPrice24h;
    const volume24h = toFiniteNumber(d.volume24h);
    if (volume24h !== undefined) delta.volume24h = volume24h;
    const turnover24h = toFiniteNumber(d.turnover24h);
    if (turnover24h !== undefined) delta.turnover24h = turnover24h;
    const openInterest = toFiniteNumber(d.openInterest);
    if (openInterest !== undefined) delta.openInterest = openInterest;
    const openInterestValue = toFiniteNumber(d.openInterestValue);
    if (openInterestValue !== undefined) delta.openInterestValue = openInterestValue;
    const fundingRate = toFiniteNumber(d.fundingRate);
    if (fundingRate !== undefined) delta.fundingRate = fundingRate;
    const nextFundingTime = toFiniteNumber(d.nextFundingTime);
    if (nextFundingTime !== undefined) delta.nextFundingTime = nextFundingTime;
    const bid1Price = toFiniteNumber(d.bid1Price);
    if (bid1Price !== undefined) delta.bid1Price = bid1Price;
    const ask1Price = toFiniteNumber(d.ask1Price);
    if (ask1Price !== undefined) delta.ask1Price = ask1Price;
    return [{ type: 'ticker', symbol, data: delta }];
  }

  if (topic.startsWith('kline.')) {
    const parts = topic.split('.');
    if (parts.length < 3) return [];
    const interval = parts[1];
    const symbol = parts.slice(2).join('.');
    if (!symbol || !VALID_BYBIT_INTERVALS.has(interval)) return [];
    const list = Array.isArray(msg.data) ? msg.data : [];
    const out: ServerWsMessage[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const k = item as Record<string, unknown>;
      const startMs = Number(k.start);
      const open = Number(k.open);
      const high = Number(k.high);
      const low = Number(k.low);
      const close = Number(k.close);
      const volume = Number(k.volume ?? 0);
      const turnover = Number(k.turnover ?? 0);
      if (
        !Number.isFinite(startMs) ||
        !Number.isFinite(open) ||
        !Number.isFinite(high) ||
        !Number.isFinite(low) ||
        !Number.isFinite(close)
      ) {
        continue;
      }
      const kline: BybitKline = {
        startTimeMs: startMs,
        time: Math.floor(startMs / 1000),
        open,
        high,
        low,
        close,
        volume: Number.isFinite(volume) ? volume : 0,
        turnover: Number.isFinite(turnover) ? turnover : 0,
        confirm: Boolean(k.confirm),
      };
      out.push({
        type: 'kline',
        symbol,
        interval: interval as BybitInterval,
        data: kline,
      });
    }
    return out;
  }

  if (topic.startsWith('orderbook.50.')) {
    const symbol = topic.slice('orderbook.50.'.length);
    const data = msg.data as { b?: unknown; a?: unknown; u?: number } | undefined;
    if (!symbol || !data || typeof data !== 'object') return [];
    return [
      {
        type: 'orderbook',
        symbol,
        mode: msg.type === 'snapshot' ? 'snapshot' : 'delta',
        bids: parseDirectOrderbookLevels(data.b),
        asks: parseDirectOrderbookLevels(data.a),
        updateId: Number(data.u ?? 0),
        ts,
      },
    ];
  }

  if (topic.startsWith('allLiquidation.')) {
    const symbol = topic.slice('allLiquidation.'.length);
    const list = Array.isArray(msg.data) ? msg.data : msg.data ? [msg.data] : [];
    const out: ServerWsMessage[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const row = item as Record<string, unknown>;
      const side = row.S === 'Buy' || row.side === 'Buy' ? 'Buy' : 'Sell';
      const size = Number(row.v ?? row.size);
      const price = Number(row.p ?? row.price);
      const updatedTime = Number(row.T ?? row.updatedTime ?? ts);
      if (!Number.isFinite(size) || !Number.isFinite(price)) continue;
      const ev: BybitLiquidationEvent = {
        symbol: typeof row.s === 'string' && row.s ? row.s : symbol,
        side,
        size,
        price,
        updatedTime: Number.isFinite(updatedTime) ? updatedTime : ts,
      };
      out.push({ type: 'liquidation', symbol, data: ev });
    }
    return out;
  }

  if (topic.startsWith('publicTrade.')) {
    const symbol = topic.slice('publicTrade.'.length);
    const list = Array.isArray(msg.data) ? msg.data : msg.data ? [msg.data] : [];
    const trades: BybitTradePrint[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const row = item as Record<string, unknown>;
      const side =
        row.S === 'Buy' || row.side === 'Buy'
          ? 'Buy'
          : row.S === 'Sell' || row.side === 'Sell'
            ? 'Sell'
            : null;
      if (!side) continue;
      const price = Number(row.p ?? row.price);
      const qty = Number(row.v ?? row.size);
      const timeMs = Number(row.T ?? row.time ?? ts);
      if (
        !Number.isFinite(price) ||
        price <= 0 ||
        !Number.isFinite(qty) ||
        qty <= 0 ||
        !Number.isFinite(timeMs) ||
        timeMs <= 0
      ) {
        continue;
      }
      const tradeId = typeof row.i === 'string' && row.i ? row.i : undefined;
      trades.push({
        symbol: typeof row.s === 'string' && row.s ? row.s : symbol,
        timeMs: Math.trunc(timeMs),
        price,
        qty,
        side,
        ...(tradeId ? { tradeId } : {}),
      });
    }
    return trades.length > 0 ? [{ type: 'trade', symbol, data: trades }] : [];
  }

  return [];
}

/**
 * Computes exponential backoff delay in milliseconds:
 * `min(maxMs, baseMs * 2^attempt) + jitterMs`
 */
export function computeExponentialBackoffMs(
  attempt: number,
  baseMs = WS_BASE_RETRY_MS,
  maxMs = WS_MAX_RETRY_MS,
  jitterRatio = Math.random()
): number {
  const safeAttempt = Math.max(0, Math.min(20, Math.floor(attempt)));
  const expDelay = Math.min(maxMs, baseMs * Math.pow(2, safeAttempt));
  const clampedJitter = Math.max(0, Math.min(1, Number.isFinite(jitterRatio) ? jitterRatio : 0));
  const jitter = Math.round(clampedJitter * WS_JITTER_MAX_MS);
  return Math.min(maxMs, expDelay + jitter);
}

/**
 * Evaluates whether an open WebSocket/SSE stream is healthy, stalled (connected but not
 * receiving market data updates), or timed out waiting for a heartbeat pong.
 */
export function evaluateStreamStallState(input: {
  socketOpen: boolean;
  upstreamConnected: boolean;
  activeTopicCount: number;
  nowMs: number;
  connectedAtMs: number;
  lastDataAtMs: number;
  lastPingSentAtMs: number;
  lastPongReceivedAtMs: number;
  stalledThresholdMs?: number;
  forceReconnectThresholdMs?: number;
  pongTimeoutMs?: number;
}): {
  stalled: boolean;
  shouldResubscribe: boolean;
  shouldForceReconnect: boolean;
} {
  const stalledThreshold = input.stalledThresholdMs ?? WS_STALLED_STREAM_MS;
  const forceReconnectThreshold = input.forceReconnectThresholdMs ?? WS_STALLED_FORCE_RECONNECT_MS;
  const pongTimeout = input.pongTimeoutMs ?? WS_PONG_TIMEOUT_MS;

  if (!input.socketOpen) {
    return { stalled: false, shouldResubscribe: false, shouldForceReconnect: false };
  }

  // 1. Check if an in-flight heartbeat ping timed out without any pong or message
  if (
    input.lastPingSentAtMs > 0 &&
    input.lastPongReceivedAtMs < input.lastPingSentAtMs &&
    input.nowMs - input.lastPingSentAtMs > pongTimeout
  ) {
    return { stalled: true, shouldResubscribe: false, shouldForceReconnect: true };
  }

  // 2. If topics are subscribed, verify market data updates are actively flowing
  if (input.activeTopicCount > 0) {
    const referenceMs = Math.max(input.connectedAtMs, input.lastDataAtMs);
    const silenceMs = referenceMs > 0 ? input.nowMs - referenceMs : 0;
    if (silenceMs >= forceReconnectThreshold) {
      return { stalled: true, shouldResubscribe: false, shouldForceReconnect: true };
    }
    if (silenceMs >= stalledThreshold) {
      return { stalled: true, shouldResubscribe: true, shouldForceReconnect: false };
    }
  }

  return {
    stalled: !input.upstreamConnected,
    shouldResubscribe: false,
    shouldForceReconnect: false,
  };
}

function createStreamClientId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `sse_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
    }
  } catch {
    // fallback
  }
  return `sse_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export class PerpWsClient {
  private ws: WebSocket | null = null;
  private sseAbort: AbortController | null = null;
  private sseClientId: string | null = null;
  private sseOpen = false;
  private sseConnecting = false;
  // Direct browser -> Bybit V5 Public WS keeps 100% of market ticks/orderbook/klines off backend bandwidth;
  // falls back cleanly to Render SSE/WS if direct Bybit WS is blocked.
  private transport: WsStreamTransport = 'direct-bybit';
  private transportOpened = false;
  private consecutiveFailures = 0;

  // Lightweight secondary Render channel strictly for authenticated user pushes (alerts/paper sync)
  // and CRYPTOCAP:USDT.D topics when direct-bybit handles Bybit market streams.
  private sidecarWs: WebSocket | null = null;
  private sidecarSseAbort: AbortController | null = null;
  private sidecarSseClientId: string | null = null;
  private sidecarMode: 'ws' | 'sse' = 'ws';
  private sidecarOpen = false;
  private sidecarConnecting = false;
  private sidecarReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private sidecarPingTimer: ReturnType<typeof setInterval> | null = null;
  private sidecarWakeCheckTimer: ReturnType<typeof setTimeout> | null = null;
  private sidecarLastActivityAt = 0;
  private sidecarAttempt = 0;
  private readonly sidecarTopics = new Set<string>();

  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private attempt = 0;
  private nextRetryDelayMs: number | null = null;
  private disposed = false;
  private authToken: string | null = null;

  private readonly activeTopics = new Set<string>();
  private readonly topicRefCounts = new Map<string, number>();
  private readonly messageListeners = new Set<MessageListener>();
  private readonly connectionListeners = new Set<ConnectionListener>();
  private readonly healthListeners = new Set<HealthListener>();
  private readonly authErrorListeners = new Set<AuthErrorListener>();
  private lastAuthErrorNotifyAt = 0;

  private connected = false;
  private upstreamConnected = true;
  private stalled = false;
  private connectedAt = 0;
  private lastDataAt = 0;
  private lastHeartbeatAt = 0;
  private lastPingSentAt = 0;
  private lastPongReceivedAt = 0;
  private lastResubscribePulseAt = 0;
  private lastHealthEmitAt = 0;
  private latencyMs: number | null = null;
  private heartbeatSeq = 0;
  private lifecycleBound = false;

  private readonly handleOnline = () => {
    if (this.disposed) return;
    if (!this.isTransportOpen()) {
      this.reconnectNow();
    } else {
      this.sendHeartbeatPing();
      this.resubscribeAll();
    }
    this.wakeSidecarOnResume();
  };

  private readonly handleVisibilityChange = () => {
    if (this.disposed || typeof document === 'undefined') return;
    if (document.visibilityState === 'visible') {
      if (!this.isTransportOpen()) {
        this.reconnectNow();
      } else {
        this.sendHeartbeatPing();
        const now = Date.now();
        if (this.activeTopics.size > 0 && now - this.lastDataAt > 6_000) {
          this.resubscribeAll();
        }
      }
      this.wakeSidecarOnResume();
    }
  };

  private wakeSidecarOnResume(): void {
    if (!this.needsSidecarBackend()) {
      this.syncSidecarTransport();
      return;
    }
    if (this.sidecarReconnectTimer) {
      clearTimeout(this.sidecarReconnectTimer);
      this.sidecarReconnectTimer = null;
    }
    if (!this.sidecarOpen && !this.sidecarConnecting) {
      this.syncSidecarTransport();
      return;
    }
    if (this.sidecarMode === 'ws' && this.sidecarWs?.readyState !== WebSocket.OPEN && !this.sidecarConnecting) {
      this.teardownSidecar();
      this.syncSidecarTransport();
      return;
    }
    if (this.sidecarOpen) {
      const probeAt = Date.now();
      this.sendSidecar({ op: 'ping' });
      if (this.sidecarWakeCheckTimer) {
        clearTimeout(this.sidecarWakeCheckTimer);
      }
      this.sidecarWakeCheckTimer = setTimeout(() => {
        this.sidecarWakeCheckTimer = null;
        if (this.disposed || !this.needsSidecarBackend()) return;
        if (this.sidecarOpen && this.sidecarLastActivityAt < probeAt) {
          this.teardownSidecar();
          this.syncSidecarTransport();
        }
      }, 4_000);
    }
  }

  private isTransportOpen(): boolean {
    if (this.transport === 'sse') return this.sseOpen;
    return this.ws?.readyState === WebSocket.OPEN;
  }

  private isTransportConnecting(): boolean {
    if (this.transport === 'sse') return this.sseConnecting;
    return this.ws?.readyState === WebSocket.CONNECTING;
  }

  public connect(): void {
    if (this.disposed) return;
    this.bindLifecycleListeners();
    this.syncSidecarTransport();
    if (this.isTransportOpen() || this.isTransportConnecting()) {
      return;
    }

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.clearHandshakeTimer();
    this.transportOpened = false;

    if (this.transport === 'sse') {
      void this.connectSseTransport();
      return;
    }

    if (this.transport === 'direct-bybit') {
      this.connectDirectBybitTransport();
      return;
    }

    this.connectBackendWsTransport();
  }

  private clearHandshakeTimer(): void {
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
  }

  private connectBackendWsTransport(): void {
    let ws: WebSocket;
    try {
      const url = resolveWsUrl();
      ws = new WebSocket(url);
    } catch {
      this.scheduleReconnect(true);
      return;
    }
    this.ws = ws;

    this.handshakeTimer = setTimeout(() => {
      if (this.ws === ws && ws.readyState === WebSocket.CONNECTING) {
        this.forceCycleSocket(true);
      }
    }, WS_HANDSHAKE_TIMEOUT_MS);

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.clearHandshakeTimer();
      this.markTransportOpened();

      if (this.authToken) {
        this.send({ op: 'auth', token: this.authToken });
      }
      if (this.activeTopics.size > 0) {
        this.send({ op: 'subscribe', topics: Array.from(this.activeTopics) });
      }
      this.emitHealth();
    };

    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      try {
        const parsed = JSON.parse(String(event.data)) as ServerWsMessage;
        this.handleServerMessage(parsed);
      } catch {
        // Ignore malformed server frame
      }
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.clearHandshakeTimer();
      this.ws = null;
      this.stopPingAndWatchdog();
      this.stalled = false;
      this.setConnected(false);
      this.scheduleReconnect(!this.transportOpened);
    };

    ws.onerror = () => {
      if (this.ws !== ws) return;
      this.setConnected(false);
      this.emitHealth();
    };
  }

  private async connectSseTransport(): Promise<void> {
    if (this.disposed) return;
    const clientId = createStreamClientId();
    const abort = new AbortController();
    this.sseAbort = abort;
    this.sseClientId = clientId;
    this.sseConnecting = true;
    this.sseOpen = false;
    this.emitHealth();

    const params = new URLSearchParams({ clientId });
    if (this.activeTopics.size > 0) {
      params.set('topics', Array.from(this.activeTopics).slice(0, 64).join(','));
    }

    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
    };
    if (this.authToken) {
      headers.Authorization = `Bearer ${this.authToken}`;
    }

    const url = resolveApiUrl(`/api/market/stream?${params.toString()}`);

    this.handshakeTimer = setTimeout(() => {
      if (this.sseAbort === abort && !this.sseOpen) {
        try {
          abort.abort();
        } catch {
          // ignore
        }
      }
    }, WS_HANDSHAKE_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers,
        credentials: 'same-origin',
        cache: 'no-store',
        signal: abort.signal,
      });

      if (this.sseAbort !== abort || this.disposed) return;
      this.clearHandshakeTimer();

      const contentType = response.headers.get('content-type') ?? '';
      if (!response.ok || !contentType.includes('text/event-stream') || !response.body) {
        if (response.status === 401 || response.status === 403) {
          this.notifyAuthError();
        }
        this.sseConnecting = false;
        this.sseAbort = null;
        this.sseClientId = null;
        this.scheduleReconnect(true);
        return;
      }

      this.sseConnecting = false;
      this.sseOpen = true;
      this.markTransportOpened();
      this.emitHealth();

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!this.disposed && this.sseAbort === abort) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;
        buffer += decoder.decode(value, { stream: true });

        let splitIdx = buffer.indexOf('\n\n');
        while (splitIdx !== -1) {
          const rawEvent = buffer.slice(0, splitIdx);
          buffer = buffer.slice(splitIdx + 2);
          splitIdx = buffer.indexOf('\n\n');

          const trimmed = rawEvent.trim();
          if (!trimmed) continue;
          if (trimmed.startsWith(':')) {
            // SSE comment keepalive (`: ping` / `: connected`)
            const now = Date.now();
            this.lastHeartbeatAt = now;
            this.lastPongReceivedAt = now;
            continue;
          }

          const dataLines: string[] = [];
          for (const line of trimmed.split('\n')) {
            if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trimStart());
            }
          }
          if (dataLines.length > 0) {
            try {
              const parsed = JSON.parse(dataLines.join('\n')) as ServerWsMessage;
              this.handleServerMessage(parsed);
            } catch {
              // Ignore malformed SSE event payload
            }
          }
        }
      }
    } catch {
      // Stream aborted or network failure; handled below
    } finally {
      if (this.sseAbort === abort) {
        this.clearHandshakeTimer();
        this.sseAbort = null;
        this.sseClientId = null;
        this.sseConnecting = false;
        this.sseOpen = false;
        this.stopPingAndWatchdog();
        this.stalled = false;
        this.setConnected(false);
        if (!this.disposed) {
          this.scheduleReconnect(!this.transportOpened);
        }
      }
    }
  }

  private connectDirectBybitTransport(): void {
    let ws: WebSocket;
    try {
      ws = new WebSocket(BYBIT_PUBLIC_LINEAR_WS_URL);
    } catch {
      this.scheduleReconnect(true);
      return;
    }
    this.ws = ws;

    this.handshakeTimer = setTimeout(() => {
      if (this.ws === ws && ws.readyState === WebSocket.CONNECTING) {
        this.forceCycleSocket(true);
      }
    }, WS_HANDSHAKE_TIMEOUT_MS);

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.clearHandshakeTimer();
      this.markTransportOpened();
      if (this.activeTopics.size > 0) {
        this.sendDirectBybitOp('subscribe', Array.from(this.activeTopics));
      }
      this.emitHealth();
    };

    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      const frames = parseDirectBybitWsFrame(String(event.data));
      for (const frame of frames) {
        this.handleServerMessage(frame);
      }
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.clearHandshakeTimer();
      this.ws = null;
      this.stopPingAndWatchdog();
      this.stalled = false;
      this.setConnected(false);
      this.scheduleReconnect(!this.transportOpened);
    };

    ws.onerror = () => {
      if (this.ws !== ws) return;
      this.setConnected(false);
      this.emitHealth();
    };
  }

  private markTransportOpened(): void {
    const now = Date.now();
    this.transportOpened = true;
    this.consecutiveFailures = 0;
    this.attempt = 0;
    this.nextRetryDelayMs = null;
    this.connectedAt = now;
    this.lastHeartbeatAt = now;
    this.lastPongReceivedAt = now;
    this.lastPingSentAt = 0;
    if (this.lastDataAt === 0) {
      this.lastDataAt = now;
    }
    this.stalled = false;
    this.upstreamConnected = true;
    this.setConnected(true);
    this.startPingAndWatchdog();
  }

  private handleServerMessage(parsed: ServerWsMessage): void {
    const now = Date.now();
    this.lastHeartbeatAt = now;
    this.lastPongReceivedAt = now;
    this.heartbeatSeq = (this.heartbeatSeq + 1) % 1_000_000;

    if (parsed.type === 'pong') {
      if (this.lastPingSentAt > 0) {
        this.latencyMs = Math.max(1, now - this.lastPingSentAt);
      }
      this.emitHealth();
      return;
    }

    if (parsed.type === 'status') {
      this.upstreamConnected = parsed.connected;
      this.stalled = !parsed.connected;
      this.setConnected(parsed.connected);
      this.emitHealth();
    } else if (
      parsed.type === 'kline' ||
      parsed.type === 'ticker' ||
      parsed.type === 'orderbook' ||
      parsed.type === 'liquidation' ||
      parsed.type === 'trade'
    ) {
      this.lastDataAt = now;
      this.upstreamConnected = true;
      const recovered = this.stalled || !this.connected;
      if (recovered) {
        this.stalled = false;
        this.setConnected(true);
      }
      if (recovered || now - this.lastHealthEmitAt >= 1_000) {
        this.emitHealth();
      }
    }

    if (
      parsed.type === 'error' &&
      typeof parsed.message === 'string' &&
      /auth|token/i.test(parsed.message)
    ) {
      this.notifyAuthError();
    }

    for (const listener of this.messageListeners) {
      listener(parsed);
    }
  }

  /**
   * Immediately resets exponential backoff and forces a fresh connection (trying primary WS first
   * with instant automatic failover to SSE / direct Bybit if WS is blocked).
   */
  public reconnectNow(): void {
    if (this.disposed) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.attempt = 0;
    this.consecutiveFailures = 0;
    this.nextRetryDelayMs = null;
    this.transport = 'direct-bybit';
    this.forceCycleSocket(false);
    this.syncSidecarTransport();
  }

  /**
   * Re-sends `{ op: 'subscribe' }` for given topics (or all active topics) to heal stalled streams.
   */
  public resubscribe(topics?: string[]): void {
    if (!this.isTransportOpen()) return;
    const list =
      topics && topics.length > 0
        ? topics.filter((t) => this.activeTopics.has(t))
        : Array.from(this.activeTopics);
    if (list.length > 0) {
      this.send({ op: 'subscribe', topics: list });
    }
  }

  public resubscribeAll(): void {
    this.resubscribe();
  }

  public authenticate(token: string | null): void {
    this.authToken = token;
    if (this.isTransportOpen() && this.transport !== 'direct-bybit') {
      this.send({ op: 'auth', token: token ?? '' });
    }
    if (this.sidecarOpen) {
      this.sendSidecar({ op: 'auth', token: token ?? '' });
    }
    this.syncSidecarTransport();
  }

  public subscribe(topics: string[]): void {
    const added: string[] = [];
    const addedSidecar: string[] = [];
    for (const topic of topics) {
      const nextCount = (this.topicRefCounts.get(topic) ?? 0) + 1;
      this.topicRefCounts.set(topic, nextCount);
      if (!this.activeTopics.has(topic)) {
        this.activeTopics.add(topic);
        added.push(topic);
        if (topic.includes('CRYPTOCAP:USDT.D')) {
          this.sidecarTopics.add(topic);
          addedSidecar.push(topic);
        }
      }
    }
    if (added.length > 0 && this.isTransportOpen()) {
      this.send({ op: 'subscribe', topics: added });
    }
    if (addedSidecar.length > 0) {
      if (this.sidecarOpen) {
        this.sendSidecar({ op: 'subscribe', topics: addedSidecar });
      }
      this.syncSidecarTransport();
    }
  }

  public unsubscribe(topics: string[]): void {
    const removed: string[] = [];
    const removedSidecar: string[] = [];
    for (const topic of topics) {
      const prevCount = this.topicRefCounts.get(topic) ?? 0;
      if (prevCount <= 1) {
        this.topicRefCounts.delete(topic);
        if (this.activeTopics.delete(topic)) {
          removed.push(topic);
        }
        if (this.sidecarTopics.delete(topic)) {
          removedSidecar.push(topic);
        }
      } else {
        this.topicRefCounts.set(topic, prevCount - 1);
      }
    }
    if (removed.length > 0 && this.isTransportOpen()) {
      this.send({ op: 'unsubscribe', topics: removed });
    }
    if (removedSidecar.length > 0) {
      if (this.sidecarOpen) {
        this.sendSidecar({ op: 'unsubscribe', topics: removedSidecar });
      }
      this.syncSidecarTransport();
    }
  }

  public onMessage(listener: MessageListener): () => void {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }

  public onConnectionChange(listener: ConnectionListener): () => void {
    this.connectionListeners.add(listener);
    listener(this.connected);
    return () => {
      this.connectionListeners.delete(listener);
    };
  }

  public onHealthChange(listener: HealthListener): () => void {
    this.healthListeners.add(listener);
    listener(this.getHealth());
    return () => {
      this.healthListeners.delete(listener);
    };
  }

  public onAuthError(listener: AuthErrorListener): () => void {
    this.authErrorListeners.add(listener);
    return () => {
      this.authErrorListeners.delete(listener);
    };
  }

  private notifyAuthError(): void {
    const now = Date.now();
    if (now - this.lastAuthErrorNotifyAt < 15_000) return;
    this.lastAuthErrorNotifyAt = now;
    for (const listener of this.authErrorListeners) {
      try {
        listener();
      } catch {
        // Isolate listener error
      }
    }
  }

  public getHealth(): WsStreamHealth {
    const socketOpen = this.isTransportOpen();
    let state: WsStreamState = 'disconnected';
    if (socketOpen && this.connected && !this.stalled) {
      state = 'connected';
    } else if (socketOpen && this.stalled) {
      state = 'stalled';
    } else if (
      this.reconnectTimer !== null ||
      this.isTransportConnecting() ||
      this.attempt > 0
    ) {
      state = 'reconnecting';
    }
    return {
      state,
      transport: this.transport,
      connected: Boolean(socketOpen && this.connected && !this.stalled),
      stalled: Boolean(socketOpen && this.stalled),
      reconnectAttempt: this.attempt,
      nextRetryDelayMs: this.nextRetryDelayMs,
      lastDataAt: this.lastDataAt,
      lastHeartbeatAt: this.lastHeartbeatAt,
      latencyMs: this.latencyMs,
      heartbeatSeq: this.heartbeatSeq,
    };
  }

  private setConnected(next: boolean): void {
    if (this.connected === next) return;
    this.connected = next;
    for (const listener of this.connectionListeners) {
      listener(next);
    }
  }

  private emitHealth(): void {
    this.lastHealthEmitAt = Date.now();
    const snapshot = this.getHealth();
    for (const listener of this.healthListeners) {
      listener(snapshot);
    }
  }

  private sendHeartbeatPing(): void {
    if (!this.isTransportOpen()) return;
    this.lastPingSentAt = Date.now();
    if (this.transport === 'direct-bybit') {
      if (this.ws?.readyState === WebSocket.OPEN) {
        try {
          this.ws.send(JSON.stringify({ op: 'ping' }));
        } catch {
          // handled by watchdog
        }
      }
      return;
    }
    this.send({ op: 'ping' });
  }

  private startPingAndWatchdog(): void {
    this.stopPingAndWatchdog();
    this.pingTimer = setInterval(() => {
      this.sendHeartbeatPing();
    }, WS_HEARTBEAT_PING_MS);

    this.watchdogTimer = setInterval(() => {
      this.checkStreamHealth();
    }, WS_WATCHDOG_INTERVAL_MS);
  }

  private stopPingAndWatchdog(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private checkStreamHealth(): void {
    if (this.disposed) return;
    const socketOpen = this.isTransportOpen();
    if (!socketOpen) return;

    const now = Date.now();
    const bybitTopicCount =
      this.transport === 'direct-bybit'
        ? Array.from(this.activeTopics).filter((t) => !t.includes('CRYPTOCAP:USDT.D')).length
        : this.activeTopics.size;

    const evaluation = evaluateStreamStallState({
      socketOpen,
      upstreamConnected: this.upstreamConnected,
      activeTopicCount: bybitTopicCount,
      nowMs: now,
      connectedAtMs: this.connectedAt,
      lastDataAtMs: this.lastDataAt,
      lastPingSentAtMs: this.lastPingSentAt,
      lastPongReceivedAtMs: this.lastPongReceivedAt,
    });

    if (evaluation.shouldForceReconnect) {
      this.stalled = true;
      this.setConnected(false);
      this.emitHealth();
      this.forceCycleSocket(true);
      return;
    }

    if (evaluation.stalled !== this.stalled) {
      this.stalled = evaluation.stalled;
      this.emitHealth();
    }

    if (evaluation.shouldResubscribe && now - this.lastResubscribePulseAt >= 6_000) {
      this.lastResubscribePulseAt = now;
      this.sendHeartbeatPing();
      this.resubscribeAll();
    }
  }

  private forceCycleSocket(failedWithoutOpen = false): void {
    this.clearHandshakeTimer();
    this.stopPingAndWatchdog();

    const currentWs = this.ws;
    this.ws = null;
    if (currentWs) {
      try {
        currentWs.onclose = null;
        currentWs.onerror = null;
        currentWs.onmessage = null;
        currentWs.onopen = null;
        currentWs.close();
      } catch {
        // ignore close errors
      }
    }

    const currentSse = this.sseAbort;
    this.sseAbort = null;
    this.sseClientId = null;
    this.sseConnecting = false;
    this.sseOpen = false;
    if (currentSse) {
      try {
        currentSse.abort();
      } catch {
        // ignore abort errors
      }
    }

    this.setConnected(false);
    this.scheduleReconnect(failedWithoutOpen);
  }

  private scheduleReconnect(failedWithoutOpen = false): void {
    if (this.disposed || this.reconnectTimer) return;

    this.consecutiveFailures += 1;
    const prevTransport = this.transport;
    const nextTransport = selectNextStreamTransport(
      prevTransport,
      failedWithoutOpen,
      this.consecutiveFailures
    );
    const switchingTransport = nextTransport !== prevTransport;
    this.transport = nextTransport;

    // Close sidecar if main transport already connected to Render backend (/ws or /sse)
    this.syncSidecarTransport();

    // Fast failover across transports (ws -> sse -> direct-bybit) in 250ms before counting full backoff retries
    const isInitialFailoverHop = switchingTransport && this.consecutiveFailures <= 2;
    let delay: number;
    if (isInitialFailoverHop) {
      delay = WS_FAILOVER_FAST_DELAY_MS;
    } else {
      delay = computeExponentialBackoffMs(this.attempt);
      this.attempt += 1;
    }

    this.nextRetryDelayMs = delay;
    this.emitHealth();

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.nextRetryDelayMs = null;
      this.connect();
    }, delay);
  }

  private needsSidecarBackend(): boolean {
    if (this.disposed || this.transport !== 'direct-bybit') return false;
    return Boolean(this.authToken) || this.sidecarTopics.size > 0;
  }

  private syncSidecarTransport(): void {
    if (!this.needsSidecarBackend()) {
      this.teardownSidecar();
      return;
    }
    if (this.sidecarOpen || this.sidecarConnecting || this.sidecarReconnectTimer) {
      return;
    }
    if (this.sidecarMode === 'sse') {
      void this.connectSidecarSse();
    } else {
      this.connectSidecarWs();
    }
  }

  private connectSidecarWs(): void {
    let ws: WebSocket;
    try {
      ws = new WebSocket(resolveWsUrl());
    } catch {
      this.scheduleSidecarReconnect(true);
      return;
    }
    this.sidecarWs = ws;
    this.sidecarConnecting = true;
    this.sidecarOpen = false;
    let opened = false;

    const handshakeTimer = setTimeout(() => {
      if (this.sidecarWs === ws && ws.readyState === WebSocket.CONNECTING) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    }, WS_HANDSHAKE_TIMEOUT_MS);

    ws.onopen = () => {
      clearTimeout(handshakeTimer);
      if (this.sidecarWs !== ws || this.disposed) return;
      opened = true;
      this.sidecarConnecting = false;
      this.sidecarOpen = true;
      this.sidecarLastActivityAt = Date.now();
      this.sidecarAttempt = 0;
      if (this.authToken) {
        this.sendSidecar({ op: 'auth', token: this.authToken });
      }
      if (this.sidecarTopics.size > 0) {
        this.sendSidecar({ op: 'subscribe', topics: Array.from(this.sidecarTopics) });
      }
      this.startSidecarPing();
    };

    ws.onmessage = (event) => {
      if (this.sidecarWs !== ws) return;
      try {
        const parsed = JSON.parse(String(event.data)) as ServerWsMessage;
        this.handleSidecarMessage(parsed);
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onclose = () => {
      clearTimeout(handshakeTimer);
      if (this.sidecarWs !== ws) return;
      this.sidecarWs = null;
      this.sidecarConnecting = false;
      this.sidecarOpen = false;
      this.stopSidecarPing();
      this.scheduleSidecarReconnect(!opened);
    };

    ws.onerror = () => {
      // onclose handles reconnect
    };
  }

  private async connectSidecarSse(): Promise<void> {
    if (this.disposed) return;
    const clientId = createStreamClientId();
    const abort = new AbortController();
    this.sidecarSseAbort = abort;
    this.sidecarSseClientId = clientId;
    this.sidecarConnecting = true;
    this.sidecarOpen = false;
    let opened = false;

    const params = new URLSearchParams({ clientId });
    if (this.sidecarTopics.size > 0) {
      params.set('topics', Array.from(this.sidecarTopics).slice(0, 64).join(','));
    } else if (this.authToken) {
      params.set('requireAuth', '1');
    }
    const headers: Record<string, string> = { Accept: 'text/event-stream' };
    if (this.authToken) {
      headers.Authorization = `Bearer ${this.authToken}`;
    }

    try {
      const response = await fetch(resolveApiUrl(`/api/market/stream?${params.toString()}`), {
        method: 'GET',
        headers,
        credentials: 'same-origin',
        cache: 'no-store',
        signal: abort.signal,
      });
      if (this.sidecarSseAbort !== abort || this.disposed) return;
      const contentType = response.headers.get('content-type') ?? '';
      if (!response.ok || !contentType.includes('text/event-stream') || !response.body) {
        if (response.status === 401 || response.status === 403) {
          this.notifyAuthError();
        }
        this.sidecarConnecting = false;
        this.sidecarSseAbort = null;
        this.sidecarSseClientId = null;
        this.scheduleSidecarReconnect(true);
        return;
      }

      opened = true;
      this.sidecarConnecting = false;
      this.sidecarOpen = true;
      this.sidecarLastActivityAt = Date.now();
      this.sidecarAttempt = 0;
      this.startSidecarPing();

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (!this.disposed && this.sidecarSseAbort === abort) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;
        buffer += decoder.decode(value, { stream: true });
        let splitIdx = buffer.indexOf('\n\n');
        while (splitIdx !== -1) {
          const rawEvent = buffer.slice(0, splitIdx);
          buffer = buffer.slice(splitIdx + 2);
          splitIdx = buffer.indexOf('\n\n');
          const trimmed = rawEvent.trim();
          if (!trimmed) continue;
          if (trimmed.startsWith(':')) {
            this.sidecarLastActivityAt = Date.now();
            continue;
          }
          const dataLines: string[] = [];
          for (const line of trimmed.split('\n')) {
            if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
          }
          if (dataLines.length > 0) {
            try {
              const parsed = JSON.parse(dataLines.join('\n')) as ServerWsMessage;
              this.handleSidecarMessage(parsed);
            } catch {
              // Ignore malformed SSE event payload
            }
          }
        }
      }
    } catch {
      // handled in finally
    } finally {
      if (this.sidecarSseAbort === abort) {
        this.sidecarSseAbort = null;
        this.sidecarSseClientId = null;
        this.sidecarConnecting = false;
        this.sidecarOpen = false;
        this.stopSidecarPing();
        this.scheduleSidecarReconnect(!opened);
      }
    }
  }

  private handleSidecarMessage(parsed: ServerWsMessage): void {
    this.sidecarLastActivityAt = Date.now();
    if (parsed.type === 'pong' || parsed.type === 'status') return;
    if (
      parsed.type === 'error' &&
      typeof parsed.message === 'string' &&
      /auth|token/i.test(parsed.message)
    ) {
      this.notifyAuthError();
      return;
    }
    if (parsed.type === 'kline' || parsed.type === 'ticker') {
      this.lastDataAt = Date.now();
    }
    for (const listener of this.messageListeners) {
      listener(parsed);
    }
  }

  private sendSidecar(msg: ClientWsMessage): void {
    if (!this.sidecarOpen) return;
    if (this.sidecarMode === 'sse') {
      if (!this.sidecarSseClientId) return;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (this.authToken) {
        headers.Authorization = `Bearer ${this.authToken}`;
      }
      void fetch(resolveApiUrl('/api/market/stream/control'), {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({ clientId: this.sidecarSseClientId, ...msg }),
      }).catch(() => {});
      return;
    }
    if (this.sidecarWs?.readyState === WebSocket.OPEN) {
      try {
        this.sidecarWs.send(JSON.stringify(msg));
      } catch {
        // ignore
      }
    }
  }

  private startSidecarPing(): void {
    this.stopSidecarPing();
    this.sidecarPingTimer = setInterval(() => {
      if (!this.sidecarOpen) return;
      const now = Date.now();
      if (this.sidecarLastActivityAt > 0 && now - this.sidecarLastActivityAt > 75_000) {
        this.teardownSidecar();
        this.syncSidecarTransport();
        return;
      }
      this.sendSidecar({ op: 'ping' });
    }, 30_000);
  }

  private stopSidecarPing(): void {
    if (this.sidecarPingTimer) {
      clearInterval(this.sidecarPingTimer);
      this.sidecarPingTimer = null;
    }
  }

  private scheduleSidecarReconnect(failedWithoutOpen: boolean): void {
    if (!this.needsSidecarBackend() || this.sidecarReconnectTimer) return;
    if (failedWithoutOpen && this.sidecarMode === 'ws') {
      this.sidecarMode = 'sse';
    } else if (failedWithoutOpen && this.sidecarMode === 'sse') {
      this.sidecarMode = 'ws';
    }
    const delay = computeExponentialBackoffMs(this.sidecarAttempt, 2_000, 30_000);
    this.sidecarAttempt += 1;
    this.sidecarReconnectTimer = setTimeout(() => {
      this.sidecarReconnectTimer = null;
      this.syncSidecarTransport();
    }, delay);
  }

  private teardownSidecar(): void {
    this.stopSidecarPing();
    if (this.sidecarWakeCheckTimer) {
      clearTimeout(this.sidecarWakeCheckTimer);
      this.sidecarWakeCheckTimer = null;
    }
    if (this.sidecarReconnectTimer) {
      clearTimeout(this.sidecarReconnectTimer);
      this.sidecarReconnectTimer = null;
    }
    if (this.sidecarWs) {
      try {
        this.sidecarWs.onclose = null;
        this.sidecarWs.onerror = null;
        this.sidecarWs.onmessage = null;
        this.sidecarWs.close();
      } catch {
        // ignore
      }
      this.sidecarWs = null;
    }
    if (this.sidecarSseAbort) {
      try {
        this.sidecarSseAbort.abort();
      } catch {
        // ignore
      }
      this.sidecarSseAbort = null;
    }
    this.sidecarSseClientId = null;
    this.sidecarConnecting = false;
    this.sidecarOpen = false;
    this.sidecarAttempt = 0;
  }

  private bindLifecycleListeners(): void {
    if (this.lifecycleBound || typeof window === 'undefined') return;
    this.lifecycleBound = true;
    window.addEventListener('online', this.handleOnline);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
  }

  private unbindLifecycleListeners(): void {
    if (!this.lifecycleBound || typeof window === 'undefined') return;
    this.lifecycleBound = false;
    window.removeEventListener('online', this.handleOnline);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
  }

  private sendDirectBybitOp(op: 'subscribe' | 'unsubscribe', topics: string[]): void {
    const bybitOnly = topics.filter((t) => !t.includes('CRYPTOCAP:USDT.D'));
    if (this.ws?.readyState !== WebSocket.OPEN || bybitOnly.length === 0) return;
    for (let i = 0; i < bybitOnly.length; i += BYBIT_PUBLIC_SUB_CHUNK_SIZE) {
      const chunk = bybitOnly.slice(i, i + BYBIT_PUBLIC_SUB_CHUNK_SIZE);
      try {
        this.ws.send(JSON.stringify({ op, args: chunk }));
      } catch {
        // ignore; watchdog handles dropped socket
      }
    }
  }

  private send(msg: ClientWsMessage): void {
    if (this.transport === 'direct-bybit') {
      if (msg.op === 'subscribe' || msg.op === 'unsubscribe') {
        this.sendDirectBybitOp(msg.op, msg.topics);
      } else if (msg.op === 'ping' && this.ws?.readyState === WebSocket.OPEN) {
        try {
          this.ws.send(JSON.stringify({ op: 'ping' }));
        } catch {
          // ignore
        }
      }
      return;
    }

    if (this.transport === 'sse') {
      if (!this.sseOpen || !this.sseClientId) return;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (this.authToken) {
        headers.Authorization = `Bearer ${this.authToken}`;
      }
      void fetch(resolveApiUrl('/api/market/stream/control'), {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({ clientId: this.sseClientId, ...msg }),
      }).catch(() => {
        // Control failure handled by SSE reader/watchdog
      });
      return;
    }

    if (this.ws?.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(msg));
      } catch {
        // Socket write failed; watchdog/onclose will cycle connection
      }
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.teardownSidecar();
    this.unbindLifecycleListeners();
    this.clearHandshakeTimer();
    this.stopPingAndWatchdog();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.sseAbort) {
      try {
        this.sseAbort.abort();
      } catch {
        // ignore
      }
      this.sseAbort = null;
      this.sseClientId = null;
      this.sseOpen = false;
      this.sseConnecting = false;
    }
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
