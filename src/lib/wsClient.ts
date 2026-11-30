import type { ClientWsMessage, ServerWsMessage } from '../../shared/types';
import { resolveWsUrl } from './nativeBridge';

type MessageListener = (msg: ServerWsMessage) => void;
type ConnectionListener = (connected: boolean) => void;

export class PerpWsClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private attempt = 0;
  private disposed = false;
  private authToken: string | null = null;

  private readonly activeTopics = new Set<string>();
  private readonly topicRefCounts = new Map<string, number>();
  private readonly messageListeners = new Set<MessageListener>();
  private readonly connectionListeners = new Set<ConnectionListener>();
  private connected = false;

  public connect(): void {
    if (this.disposed) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const url = resolveWsUrl();
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.attempt = 0;
      this.setConnected(true);
      this.startPing();
      if (this.authToken) {
        this.send({ op: 'auth', token: this.authToken });
      }
      if (this.activeTopics.size > 0) {
        this.send({ op: 'subscribe', topics: Array.from(this.activeTopics) });
      }
    };

    ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(String(event.data)) as ServerWsMessage;
        for (const listener of this.messageListeners) {
          listener(parsed);
        }
      } catch {
        // Ignore malformed server frame
      }
    };

    ws.onclose = () => {
      this.stopPing();
      this.setConnected(false);
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      this.setConnected(false);
    };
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

  private setConnected(next: boolean): void {
    if (this.connected === next) return;
    this.connected = next;
    for (const listener of this.connectionListeners) {
      listener(next);
    }
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.send({ op: 'ping' });
      }
    }, 25_000);
  }

  private stopPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer) return;
    const delay = Math.min(15_000, 1000 * Math.pow(2, this.attempt));
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private send(msg: ClientWsMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.stopPing();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.ws?.close();
    this.ws = null;
  }
}
