import type { ClientWsMessage, ServerWsMessage } from '../../shared/types';
import { resolveWsUrl } from './nativeBridge';

export type WsStreamState = 'connected' | 'stalled' | 'reconnecting' | 'disconnected';

export interface WsStreamHealth {
  state: WsStreamState;
  /** True when both client WS and Bybit upstream WS are connected */
  connected: boolean;
  /** True when technically connected (socket open) but not receiving market data updates */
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

export const WS_BASE_RETRY_MS = 1_000;
export const WS_MAX_RETRY_MS = 30_000;
export const WS_JITTER_MAX_MS = 400;
export const WS_HEARTBEAT_PING_MS = 15_000;
export const WS_PONG_TIMEOUT_MS = 10_000;
export const WS_STALLED_STREAM_MS = 12_000;
export const WS_STALLED_FORCE_RECONNECT_MS = 28_000;
export const WS_WATCHDOG_INTERVAL_MS = 1_500;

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
 * Evaluates whether an open WebSocket stream is healthy, stalled (connected but not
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

export class PerpWsClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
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
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.reconnectNow();
    } else {
      this.sendHeartbeatPing();
      this.resubscribeAll();
    }
  };

  private readonly handleVisibilityChange = () => {
    if (this.disposed || typeof document === 'undefined') return;
    if (document.visibilityState === 'visible') {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        this.reconnectNow();
      } else {
        this.sendHeartbeatPing();
        const now = Date.now();
        if (this.activeTopics.size > 0 && now - this.lastDataAt > 6_000) {
          this.resubscribeAll();
        }
      }
    }
  };

  public connect(): void {
    if (this.disposed) return;
    this.bindLifecycleListeners();
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    let ws: WebSocket;
    try {
      const url = resolveWsUrl();
      ws = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      const now = Date.now();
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
          parsed.type === 'liquidation'
        ) {
          this.lastDataAt = now;
          this.upstreamConnected = true;
          const recovered = this.stalled || !this.connected;
          if (recovered) {
            this.stalled = false;
            this.setConnected(true);
          }
          if (recovered || now - this.lastHealthEmitAt >= 1_500) {
            this.emitHealth();
          }
        }

        for (const listener of this.messageListeners) {
          listener(parsed);
        }
      } catch {
        // Ignore malformed server frame
      }
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.stopPingAndWatchdog();
      this.stalled = false;
      this.setConnected(false);
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      if (this.ws !== ws) return;
      this.setConnected(false);
      this.emitHealth();
    };
  }

  /**
   * Immediately resets exponential backoff and forces a fresh WebSocket connection.
   */
  public reconnectNow(): void {
    if (this.disposed) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.attempt = 0;
    this.nextRetryDelayMs = null;
    this.forceCycleSocket();
  }

  /**
   * Re-sends `{ op: 'subscribe' }` for given topics (or all active topics) to heal stalled streams.
   */
  public resubscribe(topics?: string[]): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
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
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.send({ op: 'auth', token: token ?? '' });
    }
  }

  public subscribe(topics: string[]): void {
    const added: string[] = [];
    for (const topic of topics) {
      const nextCount = (this.topicRefCounts.get(topic) ?? 0) + 1;
      this.topicRefCounts.set(topic, nextCount);
      if (!this.activeTopics.has(topic)) {
        this.activeTopics.add(topic);
        added.push(topic);
      }
    }
    if (added.length > 0 && this.ws?.readyState === WebSocket.OPEN) {
      this.send({ op: 'subscribe', topics: added });
    }
  }

  public unsubscribe(topics: string[]): void {
    const removed: string[] = [];
    for (const topic of topics) {
      const prevCount = this.topicRefCounts.get(topic) ?? 0;
      if (prevCount <= 1) {
        this.topicRefCounts.delete(topic);
        if (this.activeTopics.delete(topic)) {
          removed.push(topic);
        }
      } else {
        this.topicRefCounts.set(topic, prevCount - 1);
      }
    }
    if (removed.length > 0 && this.ws?.readyState === WebSocket.OPEN) {
      this.send({ op: 'unsubscribe', topics: removed });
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

  public getHealth(): WsStreamHealth {
    const socketOpen = this.ws?.readyState === WebSocket.OPEN;
    let state: WsStreamState = 'disconnected';
    if (socketOpen && this.connected && !this.stalled) {
      state = 'connected';
    } else if (socketOpen && this.stalled) {
      state = 'stalled';
    } else if (this.reconnectTimer !== null || this.ws?.readyState === WebSocket.CONNECTING || this.attempt > 0) {
      state = 'reconnecting';
    }
    return {
      state,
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
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.lastPingSentAt = Date.now();
      this.send({ op: 'ping' });
    }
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
    const socketOpen = this.ws?.readyState === WebSocket.OPEN;
    if (!socketOpen) return;

    const now = Date.now();
    const evaluation = evaluateStreamStallState({
      socketOpen,
      upstreamConnected: this.upstreamConnected,
      activeTopicCount: this.activeTopics.size,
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
      this.forceCycleSocket();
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

  private forceCycleSocket(): void {
    this.stopPingAndWatchdog();
    const current = this.ws;
    this.ws = null;
    if (current) {
      try {
        current.onclose = null;
        current.onerror = null;
        current.onmessage = null;
        current.onopen = null;
        current.close();
      } catch {
        // ignore close errors
      }
    }
    this.setConnected(false);
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer) return;
    const delay = computeExponentialBackoffMs(this.attempt);
    this.attempt += 1;
    this.nextRetryDelayMs = delay;
    this.emitHealth();

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.nextRetryDelayMs = null;
      this.connect();
    }, delay);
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

  private send(msg: ClientWsMessage): void {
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
    this.unbindLifecycleListeners();
    this.stopPingAndWatchdog();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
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
