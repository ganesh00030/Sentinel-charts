import type http from 'node:http';
import WebSocket, { WebSocketServer } from 'ws';
import {
  isCryptocapTopic,
  isValidBybitTopic,
  isValidInterval,
  parseKlineTopic,
  parseOrderbookLevels,
  parseTickerDelta,
  parseWsKline,
  parseWsLiquidation,
  parseWsTrades,
  type RawBybitTicker,
} from './parser.ts';
import { verifyAccessToken } from '../auth/authService.ts';
import {
  CRYPTOCAP_USDTD_SYMBOL,
  type BybitInterval,
  type BybitKline,
  type BybitTicker,
  type ClientWsMessage,
  type ServerWsMessage,
} from '../../shared/types.ts';
import type { CryptocapUsdtDFeed } from '../market/cryptocapFeed.ts';

const BYBIT_LINEAR_WS_URL = 'wss://stream.bybit.com/v5/public/linear';
const BYBIT_HEARTBEAT_MS = 20_000;
const BYBIT_STALE_TIMEOUT_MS = 45_000;
const BYBIT_DATA_WATCHDOG_MS = 25_000;
const MAX_TOPICS_PER_CLIENT = 64;
const BYBIT_SUBSCRIBE_CHUNK_SIZE = 10;
const MAX_CLIENT_WS_PAYLOAD_BYTES = 256 * 1024;
const MAX_WS_CONNECTIONS_PER_IP = 30;

function parseDefaultAllowedOrigins(): Set<string> {
  return new Set(
    (process.env.CORS_ORIGINS ?? 'https://localhost,capacitor://localhost')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean)
  );
}

function resolveClientIp(req: http.IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    const first = fwd.split(',')[0]?.trim();
    if (first) return first;
  } else if (Array.isArray(fwd) && fwd[0]?.trim()) {
    const first = fwd[0].split(',')[0]?.trim();
    if (first) return first;
  }
  return req.socket?.remoteAddress ?? 'unknown';
}

export type TickerListener = (symbol: string, delta: Partial<BybitTicker>) => void;
export type KlineListener = (symbol: string, interval: BybitInterval, kline: BybitKline) => void;
export type ReconnectListener = () => void;

export interface DownstreamSink {
  readonly id?: string;
  isOpen(): boolean;
  sendSerialized(serialized: string): void;
  close?: () => void;
}

const SSE_CLIENT_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const SSE_KEEPALIVE_MS = 30_000;

export class BybitWsHub {
  private wss: WebSocketServer | null = null;
  private upstream: WebSocket | null = null;
  private upstreamConnected = false;
  private hasConnectedOnce = false;
  private lastUpstreamActivityAt = 0;
  private lastUpstreamDataAt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectAttempt = 0;
  private disposed = false;
  private upstreamOpTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly upstreamOpQueue: Array<{ op: 'subscribe' | 'unsubscribe'; args: string[] }> = [];

  // Map<topic, Set<DownstreamSink>>
  private readonly topicSubscribers = new Map<string, Set<DownstreamSink>>();
  // Map<DownstreamSink, Set<topic>>
  private readonly clientTopics = new Map<DownstreamSink, Set<string>>();
  // Active WS connection counts by client IP
  private readonly ipConnections = new Map<string, number>();
  private allowedOrigins: Set<string> = parseDefaultAllowedOrigins();
  // Active HTTP SSE sinks indexed by clientId for POST /api/market/stream/control
  private readonly sseClients = new Map<string, DownstreamSink>();
  // Map<serverOwnerId, Set<topic>> for 24/7 server-side alert subscriptions
  private readonly serverPins = new Map<string, Set<string>>();
  // Tracks topics currently subscribed on the active Bybit upstream socket to prevent duplicate subscribe ops
  private readonly upstreamSubscribedTopics = new Set<string>();
  // Authenticated downstream sockets/streams for real-time alert pushes
  private readonly clientUsers = new Map<DownstreamSink, string>();
  private readonly userClients = new Map<string, Set<DownstreamSink>>();

  private readonly tickerListeners = new Set<TickerListener>();
  private readonly klineListeners = new Set<KlineListener>();
  private readonly reconnectListeners = new Set<ReconnectListener>();
  private userValidator: ((userId: string, tokenVersion?: number) => boolean) | null = null;
  private silentWatchdogStrikes = 0;
  private cryptocapFeed: CryptocapUsdtDFeed | null = null;
  private cryptocapUnsubscribes: Array<() => void> = [];

  public setUserValidator(
    validator: ((userId: string, tokenVersion?: number) => boolean) | null
  ): void {
    this.userValidator = validator;
  }

  public setAllowedOrigins(origins: Iterable<string>): void {
    this.allowedOrigins = new Set(Array.from(origins, (o) => o.trim()).filter(Boolean));
  }

  public attach(server: http.Server): void {
    this.wss = new WebSocketServer({
      server,
      path: '/ws',
      maxPayload: MAX_CLIENT_WS_PAYLOAD_BYTES,
      verifyClient: ({ origin, req }, callback) => {
        if (typeof origin === 'string' && origin.length > 0) {
          const host = typeof req.headers.host === 'string' ? req.headers.host : '';
          const sameOriginMatch =
            host.length > 0 && (origin === `https://${host}` || origin === `http://${host}`);
          if (!sameOriginMatch && !this.allowedOrigins.has(origin)) {
            callback(false, 403, 'Origin not allowed');
            return;
          }
        }
        const ip = resolveClientIp(req);
        if ((this.ipConnections.get(ip) ?? 0) >= MAX_WS_CONNECTIONS_PER_IP) {
          callback(false, 429, 'Too many WebSocket connections');
          return;
        }
        callback(true);
      },
    });
    this.wss.on('connection', (client, req) => this.handleClientConnection(client, req));
    this.connectUpstream();
  }

  public setCryptocapFeed(feed: CryptocapUsdtDFeed): void {
    for (const unsub of this.cryptocapUnsubscribes) unsub();
    this.cryptocapUnsubscribes = [];
    this.cryptocapFeed = feed;

    this.cryptocapUnsubscribes.push(
      feed.onTicker((delta) => {
        const topic = `tickers.${CRYPTOCAP_USDTD_SYMBOL}`;
        const subscribers = this.topicSubscribers.get(topic);
        if (subscribers && subscribers.size > 0) {
          this.fanOut(subscribers, { type: 'ticker', symbol: CRYPTOCAP_USDTD_SYMBOL, data: delta });
        }
        for (const listener of this.tickerListeners) {
          try {
            listener(CRYPTOCAP_USDTD_SYMBOL, delta);
          } catch {
            // Isolate internal listener errors
          }
        }
      }),
      feed.onKline((interval, kline) => {
        const topic = `kline.${interval}.${CRYPTOCAP_USDTD_SYMBOL}`;
        const subscribers = this.topicSubscribers.get(topic);
        if (subscribers && subscribers.size > 0) {
          this.fanOut(subscribers, {
            type: 'kline',
            symbol: CRYPTOCAP_USDTD_SYMBOL,
            interval,
            data: kline,
          });
        }
        for (const listener of this.klineListeners) {
          try {
            listener(CRYPTOCAP_USDTD_SYMBOL, interval, kline);
          } catch {
            // Isolate internal listener errors
          }
        }
      })
    );

    feed.syncDesiredTopics(this.getAllActiveUpstreamTopics());
  }

  private syncExternalFeeds(): void {
    if (this.cryptocapFeed) {
      this.cryptocapFeed.syncDesiredTopics(this.getAllActiveUpstreamTopics());
    }
  }

  public onTicker(listener: TickerListener): () => void {
    this.tickerListeners.add(listener);
    return () => {
      this.tickerListeners.delete(listener);
    };
  }

  public onKline(listener: KlineListener): () => void {
    this.klineListeners.add(listener);
    return () => {
      this.klineListeners.delete(listener);
    };
  }

  public onUpstreamReconnect(listener: ReconnectListener): () => void {
    this.reconnectListeners.add(listener);
    return () => {
      this.reconnectListeners.delete(listener);
    };
  }

  /**
   * Pin a set of Bybit V5 Linear topics on behalf of a server-side worker (e.g., AlertWorker)
   * so streams stay live 24/7 even when zero browser tabs are connected.
   */
  public pinServerTopics(ownerId: string, nextTopics: string[]): void {
    const validNext = new Set(nextTopics.filter((t) => isValidBybitTopic(t)));
    const prev = this.serverPins.get(ownerId) ?? new Set<string>();

    const toSubscribe: string[] = [];
    const toUnsubscribe: string[] = [];

    for (const topic of validNext) {
      if (!prev.has(topic) && !this.isTopicActiveUpstream(topic)) {
        toSubscribe.push(topic);
      }
    }

    this.serverPins.set(ownerId, validNext);

    for (const topic of prev) {
      if (!validNext.has(topic) && !this.isTopicActiveUpstream(topic)) {
        toUnsubscribe.push(topic);
      }
    }

    if (toSubscribe.length > 0) {
      this.sendUpstreamOp('subscribe', toSubscribe);
    }
    if (toUnsubscribe.length > 0) {
      this.sendUpstreamOp('unsubscribe', toUnsubscribe);
    }
    this.syncExternalFeeds();
  }

  public sendToUser(userId: string, payload: ServerWsMessage): number {
    const sockets = this.userClients.get(userId);
    if (!sockets || sockets.size === 0) return 0;
    const serialized = JSON.stringify(payload);
    let delivered = 0;
    for (const client of sockets) {
      if (client.isOpen()) {
        client.sendSerialized(serialized);
        delivered += 1;
      }
    }
    return delivered;
  }

  private getAllActiveUpstreamTopics(): string[] {
    const all = new Set<string>(this.topicSubscribers.keys());
    for (const pinSet of this.serverPins.values()) {
      for (const topic of pinSet) {
        all.add(topic);
      }
    }
    return Array.from(all);
  }

  private isTopicActiveUpstream(topic: string): boolean {
    const subs = this.topicSubscribers.get(topic);
    if (subs && subs.size > 0) return true;
    for (const pinSet of this.serverPins.values()) {
      if (pinSet.has(topic)) return true;
    }
    return false;
  }

  public getStatus(): {
    upstreamConnected: boolean;
    activeClients: number;
    subscribedTopics: string[];
  } {
    return {
      upstreamConnected: this.upstreamConnected,
      activeClients: this.clientTopics.size,
      subscribedTopics: this.getAllActiveUpstreamTopics(),
    };
  }

  /**
   * Attaches a Server-Sent Events (SSE) HTTP response as a first-class downstream client.
   * Ensures real-time streaming works seamlessly through reverse proxies / iframes where
   * WebSocket upgrades are blocked or redirected.
   */
  public attachSseClient(
    res: http.ServerResponse,
    options: { clientId: string; initialTopics?: string[]; authToken?: string }
  ): () => void {
    const clientId = options.clientId.trim();
    const prev = this.sseClients.get(clientId);
    if (prev) {
      this.cleanupClient(prev);
      prev.close?.();
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    const sink: DownstreamSink = {
      id: clientId,
      isOpen: () => !closed && !res.writableEnded && !res.destroyed,
      sendSerialized: (serialized: string) => {
        if (closed || res.writableEnded || res.destroyed) return;
        try {
          res.write(`data: ${serialized}\n\n`);
        } catch {
          cleanup();
        }
      },
      close: () => {
        if (!closed) {
          closed = true;
          try {
            res.end();
          } catch {
            // ignore end errors
          }
        }
      },
    };

    const keepalive = setInterval(() => {
      if (!sink.isOpen()) {
        cleanup();
        return;
      }
      try {
        res.write(': ping\n\n');
      } catch {
        cleanup();
      }
    }, SSE_KEEPALIVE_MS);
    keepalive.unref?.();

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(keepalive);
      if (this.sseClients.get(clientId) === sink) {
        this.sseClients.delete(clientId);
      }
      this.cleanupClient(sink);
    };

    this.sseClients.set(clientId, sink);
    this.clientTopics.set(sink, new Set());

    // Initial comment flushes proxy buffers immediately, followed by status frame
    try {
      res.write(': connected\n\n');
    } catch {
      cleanup();
      return cleanup;
    }

    this.sendToClient(sink, {
      type: 'status',
      connected: this.upstreamConnected,
      subscribedTopics: this.getAllActiveUpstreamTopics().length,
      ts: Date.now(),
    });

    if (options.authToken) {
      this.authenticateClient(sink, options.authToken);
    }
    if (Array.isArray(options.initialTopics) && options.initialTopics.length > 0) {
      this.subscribeClient(sink, options.initialTopics);
    }

    return cleanup;
  }

  public handleSseControl(clientId: string, msg: ClientWsMessage): boolean {
    if (!SSE_CLIENT_ID_RE.test(clientId)) return false;
    const sink = this.sseClients.get(clientId);
    if (!sink || !sink.isOpen()) return false;
    this.processClientMessage(sink, msg);
    return true;
  }

  private handleClientConnection(client: WebSocket, req?: http.IncomingMessage): void {
    const ip = req ? resolveClientIp(req) : null;
    let ipReleased = false;
    if (ip) {
      this.ipConnections.set(ip, (this.ipConnections.get(ip) ?? 0) + 1);
    }
    const releaseIp = () => {
      if (!ip || ipReleased) return;
      ipReleased = true;
      const next = (this.ipConnections.get(ip) ?? 1) - 1;
      if (next <= 0) {
        this.ipConnections.delete(ip);
      } else {
        this.ipConnections.set(ip, next);
      }
    };

    const sink: DownstreamSink = {
      isOpen: () => client.readyState === WebSocket.OPEN,
      sendSerialized: (serialized: string) => {
        if (client.readyState === WebSocket.OPEN) {
          try {
            client.send(serialized);
          } catch {
            // ignore write errors; close handler cleans up
          }
        }
      },
      close: () => {
        try {
          client.close();
        } catch {
          // ignore
        }
      },
    };

    this.clientTopics.set(sink, new Set());
    this.sendToClient(sink, {
      type: 'status',
      connected: this.upstreamConnected,
      subscribedTopics: this.getAllActiveUpstreamTopics().length,
      ts: Date.now(),
    });

    client.on('message', (raw) => {
      try {
        const parsed = JSON.parse(raw.toString()) as ClientWsMessage;
        this.processClientMessage(sink, parsed);
      } catch {
        this.sendToClient(sink, { type: 'error', message: 'Malformed JSON message' });
      }
    });

    client.on('close', () => {
      releaseIp();
      this.cleanupClient(sink);
    });
    client.on('error', () => {
      releaseIp();
      this.cleanupClient(sink);
    });
  }

  private processClientMessage(client: DownstreamSink, parsed: ClientWsMessage): void {
    if (!parsed || typeof parsed !== 'object' || typeof parsed.op !== 'string') {
      this.sendToClient(client, { type: 'error', message: 'Invalid WebSocket payload' });
      return;
    }

    if (parsed.op === 'ping') {
      this.sendToClient(client, { type: 'pong', ts: Date.now() });
      return;
    }

    if (parsed.op === 'auth' && typeof parsed.token === 'string') {
      this.authenticateClient(client, parsed.token);
      return;
    }

    if (parsed.op === 'subscribe' && Array.isArray(parsed.topics)) {
      this.subscribeClient(client, parsed.topics);
      return;
    }

    if (parsed.op === 'unsubscribe' && Array.isArray(parsed.topics)) {
      this.unsubscribeClient(client, parsed.topics);
    }
  }

  private authenticateClient(client: DownstreamSink, token: string): void {
    this.detachClientUser(client);
    const trimmed = token.trim();
    if (!trimmed) return;
    const claims = verifyAccessToken(trimmed);
    if (!claims || (this.userValidator && !this.userValidator(claims.sub, claims.tv))) {
      this.sendToClient(client, { type: 'error', message: 'Invalid WebSocket auth token' });
      return;
    }
    this.clientUsers.set(client, claims.sub);
    let set = this.userClients.get(claims.sub);
    if (!set) {
      set = new Set();
      this.userClients.set(claims.sub, set);
    }
    set.add(client);
  }

  private detachClientUser(client: DownstreamSink): void {
    const prevUserId = this.clientUsers.get(client);
    if (!prevUserId) return;
    this.clientUsers.delete(client);
    const set = this.userClients.get(prevUserId);
    if (set) {
      set.delete(client);
      if (set.size === 0) {
        this.userClients.delete(prevUserId);
      }
    }
  }

  private subscribeClient(client: DownstreamSink, topics: unknown[]): void {
    const owned = this.clientTopics.get(client);
    if (!owned) return;

    const toSubscribeUpstream: string[] = [];
    for (const candidate of topics) {
      if (!isValidBybitTopic(candidate)) continue;
      if (owned.size >= MAX_TOPICS_PER_CLIENT && !owned.has(candidate)) {
        this.sendToClient(client, {
          type: 'error',
          message: `Topic limit (${MAX_TOPICS_PER_CLIENT}) reached`,
        });
        break;
      }

      const wasActiveUpstream =
        this.isTopicActiveUpstream(candidate) && this.upstreamSubscribedTopics.has(candidate);
      owned.add(candidate);
      let subs = this.topicSubscribers.get(candidate);
      if (!subs) {
        subs = new Set();
        this.topicSubscribers.set(candidate, subs);
      }
      subs.add(client);
      if (!wasActiveUpstream) {
        toSubscribeUpstream.push(candidate);
      }
    }

    if (toSubscribeUpstream.length > 0) {
      this.sendUpstreamOp('subscribe', toSubscribeUpstream, true);
    }
    this.syncExternalFeeds();
  }

  private unsubscribeClient(client: DownstreamSink, topics: unknown[]): void {
    const owned = this.clientTopics.get(client);
    if (!owned) return;

    const toUnsubscribeUpstream: string[] = [];
    for (const candidate of topics) {
      if (typeof candidate !== 'string' || !owned.has(candidate)) continue;
      owned.delete(candidate);
      const subs = this.topicSubscribers.get(candidate);
      if (subs) {
        subs.delete(client);
        if (subs.size === 0) {
          this.topicSubscribers.delete(candidate);
          if (!this.isTopicActiveUpstream(candidate)) {
            toUnsubscribeUpstream.push(candidate);
          }
        }
      }
    }

    if (toUnsubscribeUpstream.length > 0) {
      this.sendUpstreamOp('unsubscribe', toUnsubscribeUpstream);
    }
    this.syncExternalFeeds();
  }

  private cleanupClient(client: DownstreamSink): void {
    this.detachClientUser(client);
    const owned = this.clientTopics.get(client);
    if (!owned) return;
    const topics = Array.from(owned);
    this.unsubscribeClient(client, topics);
    this.clientTopics.delete(client);
  }

  private connectUpstream(): void {
    if (this.disposed) return;
    if (this.upstream && (this.upstream.readyState === WebSocket.OPEN || this.upstream.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const ws = new WebSocket(BYBIT_LINEAR_WS_URL);
    this.upstream = ws;

    ws.on('open', () => {
      const isReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;
      this.upstreamConnected = true;
      this.lastUpstreamActivityAt = Date.now();
      this.lastUpstreamDataAt = Date.now();
      this.silentWatchdogStrikes = 0;
      this.reconnectAttempt = 0;
      this.upstreamSubscribedTopics.clear();
      this.startHeartbeat();

      // Re-subscribe browser client topics first (high priority), then background server-pinned topics
      const clientActiveTopics = Array.from(this.topicSubscribers.keys());
      if (clientActiveTopics.length > 0) {
        this.sendUpstreamOp('subscribe', clientActiveTopics, true);
      }
      const activeTopics = this.getAllActiveUpstreamTopics();
      const remainingPinned = activeTopics.filter((t) => !this.topicSubscribers.has(t));
      if (remainingPinned.length > 0) {
        this.sendUpstreamOp('subscribe', remainingPinned);
      }
      this.broadcastStatus();
      if (isReconnect) {
        for (const listener of this.reconnectListeners) {
          try {
            listener();
          } catch {
            // Isolate internal reconnect listener errors
          }
        }
      }
    });

    ws.on('message', (raw) => {
      this.lastUpstreamActivityAt = Date.now();
      this.handleUpstreamMessage(raw.toString());
    });

    ws.on('pong', () => {
      this.lastUpstreamActivityAt = Date.now();
    });

    ws.on('close', () => {
      this.upstreamConnected = false;
      this.upstreamSubscribedTopics.clear();
      this.stopHeartbeat();
      if (this.upstreamOpTimer) {
        clearTimeout(this.upstreamOpTimer);
        this.upstreamOpTimer = null;
      }
      this.upstreamOpQueue.length = 0;
      this.broadcastStatus();
      this.scheduleReconnect();
    });

    ws.on('error', () => {
      this.upstreamConnected = false;
    });
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (!this.upstream || this.upstream.readyState !== WebSocket.OPEN) return;
      const now = Date.now();
      // Terminate silently half-open zombie sockets so reconnect & close reconciliation fire immediately
      if (
        this.lastUpstreamActivityAt > 0 &&
        now - this.lastUpstreamActivityAt > BYBIT_STALE_TIMEOUT_MS
      ) {
        console.warn('[BybitWsHub] Upstream socket stale (no pong/data for >45s) — terminating to reconnect');
        this.upstreamConnected = false;
        try {
          this.upstream.terminate();
        } catch {
          // ignore terminate errors
        }
        return;
      }
      // Monitor BOTH browser client topics and 24/7 background serverPins (alert/paper workers).
      // Exclude CRYPTOCAP:USDT.D topics which stream over TradingView WS rather than Bybit WS.
      const activeBybitTopics = this.getAllActiveUpstreamTopics().filter((t) => !isCryptocapTopic(t));
      if (
        activeBybitTopics.length > 0 &&
        this.lastUpstreamDataAt > 0 &&
        now - this.lastUpstreamDataAt > BYBIT_DATA_WATCHDOG_MS
      ) {
        this.silentWatchdogStrikes += 1;
        if (this.silentWatchdogStrikes >= 2) {
          console.warn(
            '[BybitWsHub] Upstream produced zero market data across consecutive watchdog windows — terminating to force reconnect & reconciliation'
          );
          this.silentWatchdogStrikes = 0;
          this.upstreamConnected = false;
          try {
            this.upstream.terminate();
          } catch {
            // ignore terminate errors
          }
          return;
        }
        this.lastUpstreamDataAt = now;
        const clientActiveBybit = activeBybitTopics.filter((t) => this.topicSubscribers.has(t));
        const serverPinnedBybit = activeBybitTopics.filter((t) => !this.topicSubscribers.has(t));
        if (clientActiveBybit.length > 0) {
          this.sendUpstreamOp('subscribe', clientActiveBybit, true, true);
        }
        if (serverPinnedBybit.length > 0) {
          this.sendUpstreamOp('subscribe', serverPinnedBybit, false, true);
        }
      }
      try {
        this.upstream.send(JSON.stringify({ op: 'ping' }));
      } catch {
        // ignore send errors; close handler will reconnect
      }
    }, BYBIT_HEARTBEAT_MS);
    this.heartbeatTimer.unref?.();
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer) return;
    const delayMs = Math.min(20_000, 1000 * Math.pow(2, this.reconnectAttempt));
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectUpstream();
    }, delayMs);
  }

  private sendUpstreamOp(
    op: 'subscribe' | 'unsubscribe',
    topics: string[],
    priority = false,
    forceResubscribe = false
  ): void {
    if (!this.upstream || this.upstream.readyState !== WebSocket.OPEN || topics.length === 0) return;

    const filtered: string[] = [];
    const seen = new Set<string>();
    for (const t of topics) {
      if (isCryptocapTopic(t)) continue;
      if (seen.has(t)) continue;
      seen.add(t);
      if (op === 'subscribe') {
        if (forceResubscribe || !this.upstreamSubscribedTopics.has(t)) {
          this.upstreamSubscribedTopics.add(t);
          filtered.push(t);
        }
      } else {
        if (this.upstreamSubscribedTopics.has(t) && !this.isTopicActiveUpstream(t)) {
          this.upstreamSubscribedTopics.delete(t);
          filtered.push(t);
        }
      }
    }

    if (filtered.length === 0) return;

    const chunks: string[][] = [];
    for (let i = 0; i < filtered.length; i += BYBIT_SUBSCRIBE_CHUNK_SIZE) {
      chunks.push(filtered.slice(i, i + BYBIT_SUBSCRIBE_CHUNK_SIZE));
    }

    // Send small priority bursts synchronously so browser chart/ticker subscriptions take effect immediately
    if (chunks.length <= 4 && (this.upstreamOpQueue.length === 0 || priority)) {
      for (const chunk of chunks) {
        try {
          if (this.upstream && this.upstream.readyState === WebSocket.OPEN) {
            this.upstream.send(JSON.stringify({ op, args: chunk }));
          }
        } catch {
          // ignore send errors; close handler reconnects
        }
      }
      return;
    }

    if (priority) {
      for (let i = chunks.length - 1; i >= 0; i -= 1) {
        this.upstreamOpQueue.unshift({ op, args: chunks[i] });
      }
    } else {
      for (const chunk of chunks) {
        this.upstreamOpQueue.push({ op, args: chunk });
      }
    }
    this.flushUpstreamOpQueue();
  }

  private flushUpstreamOpQueue(): void {
    if (this.upstreamOpTimer || this.disposed) return;
    if (!this.upstream || this.upstream.readyState !== WebSocket.OPEN) {
      this.upstreamOpQueue.length = 0;
      return;
    }
    const next = this.upstreamOpQueue.shift();
    if (!next) return;
    try {
      this.upstream.send(JSON.stringify({ op: next.op, args: next.args }));
    } catch {
      this.upstreamOpQueue.length = 0;
      return;
    }
    if (this.upstreamOpQueue.length > 0) {
      this.upstreamOpTimer = setTimeout(() => {
        this.upstreamOpTimer = null;
        this.flushUpstreamOpQueue();
      }, 55);
    }
  }

  private handleUpstreamMessage(rawText: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.op === 'pong' || msg.op === 'ping' || msg.ret_msg === 'pong') {
      return;
    }

    if ((msg.op === 'subscribe' || msg.op === 'unsubscribe') && msg.success === false) {
      const retMsg = typeof msg.ret_msg === 'string' ? msg.ret_msg : '';
      if (retMsg.includes('already subscribed')) {
        return;
      }
      console.warn('[BybitWsHub] Upstream op rejected:', msg.op, retMsg || rawText.slice(0, 200));
      return;
    }

    const topic = typeof msg.topic === 'string' ? msg.topic : '';
    if (!topic) return;

    this.lastUpstreamDataAt = Date.now();
    this.silentWatchdogStrikes = 0;
    const subscribers = this.topicSubscribers.get(topic);
    const hasClientSubs = Boolean(subscribers && subscribers.size > 0);
    const now = typeof msg.ts === 'number' ? msg.ts : Date.now();

    if (topic.startsWith('tickers.')) {
      const symbol = topic.slice('tickers.'.length);
      const data = msg.data as RawBybitTicker | undefined;
      if (!data) return;
      if (typeof data.symbol === 'string' && data.symbol && data.symbol !== symbol) return;
      const delta = parseTickerDelta({ ...data, symbol }, now);
      if (hasClientSubs && subscribers) {
        this.fanOut(subscribers, { type: 'ticker', symbol, data: delta });
      }
      for (const listener of this.tickerListeners) {
        try {
          listener(symbol, delta);
        } catch {
          // Isolate internal listener errors from WS fan-out
        }
      }
      return;
    }

    if (topic.startsWith('kline.')) {
      const parsedTopic = parseKlineTopic(topic);
      if (!parsedTopic) return;
      const { interval, symbol } = parsedTopic;
      if (!isValidInterval(interval)) return;
      const list = Array.isArray(msg.data) ? msg.data : [];
      for (const item of list) {
        const parsed = parseWsKline(item as Record<string, unknown>);
        if (parsed) {
          if (hasClientSubs && subscribers) {
            this.fanOut(subscribers, { type: 'kline', symbol, interval, data: parsed });
          }
          for (const listener of this.klineListeners) {
            try {
              listener(symbol, interval, parsed);
            } catch {
              // Isolate internal listener errors
            }
          }
        }
      }
      return;
    }

    if (!hasClientSubs || !subscribers) return;

    if (topic.startsWith('orderbook.50.')) {
      const symbol = topic.slice('orderbook.50.'.length);
      const mode = msg.type === 'snapshot' ? 'snapshot' : 'delta';
      const data = msg.data as { b?: unknown; a?: unknown; u?: number } | undefined;
      if (!data) return;
      this.fanOut(subscribers, {
        type: 'orderbook',
        symbol,
        mode,
        bids: parseOrderbookLevels(data.b),
        asks: parseOrderbookLevels(data.a),
        updateId: Number(data.u ?? 0),
        ts: now,
      });
      return;
    }

    if (topic.startsWith('allLiquidation.')) {
      const symbol = topic.slice('allLiquidation.'.length);
      const list = Array.isArray(msg.data) ? msg.data : msg.data ? [msg.data] : [];
      for (const item of list) {
        const parsed = parseWsLiquidation(item as Record<string, unknown>);
        if (parsed) {
          this.fanOut(subscribers, { type: 'liquidation', symbol, data: parsed });
        }
      }
      return;
    }

    if (topic.startsWith('publicTrade.')) {
      const symbol = topic.slice('publicTrade.'.length);
      const trades = parseWsTrades(msg.data, symbol);
      if (trades.length > 0) {
        this.fanOut(subscribers, { type: 'trade', symbol, data: trades });
      }
    }
  }

  private fanOut(clients: Set<DownstreamSink>, payload: ServerWsMessage): void {
    const serialized = JSON.stringify(payload);
    for (const client of clients) {
      if (client.isOpen()) {
        client.sendSerialized(serialized);
      }
    }
  }

  private broadcastStatus(): void {
    const payload: ServerWsMessage = {
      type: 'status',
      connected: this.upstreamConnected,
      subscribedTopics: this.getAllActiveUpstreamTopics().length,
      ts: Date.now(),
    };
    const serialized = JSON.stringify(payload);
    for (const client of this.clientTopics.keys()) {
      if (client.isOpen()) {
        client.sendSerialized(serialized);
      }
    }
  }

  private sendToClient(client: DownstreamSink, payload: ServerWsMessage): void {
    if (client.isOpen()) {
      client.sendSerialized(JSON.stringify(payload));
    }
  }

  public close(): void {
    this.disposed = true;
    this.stopHeartbeat();
    for (const unsub of this.cryptocapUnsubscribes) unsub();
    this.cryptocapUnsubscribes = [];
    this.cryptocapFeed = null;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.upstreamOpTimer) clearTimeout(this.upstreamOpTimer);
    this.upstreamOpQueue.length = 0;
    for (const sink of this.sseClients.values()) {
      sink.close?.();
    }
    this.sseClients.clear();
    if (this.upstream) {
      const ws = this.upstream;
      this.upstream = null;
      try {
        ws.on('error', () => {});
        if (ws.readyState === WebSocket.CONNECTING) {
          ws.terminate();
        } else if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      } catch {
        // ignore
      }
    }
    this.wss?.close();
  }
}
