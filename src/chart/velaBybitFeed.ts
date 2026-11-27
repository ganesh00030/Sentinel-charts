import type { BybitInterval, BybitKline } from '../../shared/types';
import type {
  BarRange,
  MarketConfig,
  MarketDataFeed,
  OHLCV,
  SymbolInfo,
} from '@luxalgo/vela';

type Unsubscribe = () => void;

/**
 * Convert a Sentinel Bybit V5 interval string ('1'..'720', 'D', 'W', 'M')
 * into Vela's canonical timeframe string ('1'..'720', '1D', '1W', '1M').
 */
export function toVelaTimeframe(interval: BybitInterval): string {
  if (interval === 'D') return '1D';
  if (interval === 'W') return '1W';
  if (interval === 'M') return '1M';
  return interval;
}

/**
 * Convert a single Sentinel BybitKline (epoch seconds + startTimeMs)
 * into a Vela OHLCV bar (epoch milliseconds).
 */
export function klineToOhlcv(k: BybitKline): OHLCV {
  const time =
    Number.isFinite(k.startTimeMs) && k.startTimeMs > 0
      ? Math.round(k.startTimeMs)
      : Math.round(k.time * 1000);
  return {
    time,
    open: k.open,
    high: k.high,
    low: k.low,
    close: k.close,
    volume: Number.isFinite(k.volume) ? k.volume : 0,
  };
}

/**
 * Convert a BybitKline array into ascending, timestamp-deduplicated Vela OHLCV bars.
 */
export function klinesToOhlcv(klines: readonly BybitKline[]): OHLCV[] {
  if (klines.length === 0) return [];
  const byTime = new Map<number, OHLCV>();
  let ordered = true;
  let prevTime = -Infinity;
  for (let i = 0; i < klines.length; i++) {
    const bar = klineToOhlcv(klines[i]);
    if (!Number.isFinite(bar.time)) continue;
    if (bar.time <= prevTime) ordered = false;
    prevTime = bar.time;
    byTime.set(bar.time, bar);
  }
  const out = Array.from(byTime.values());
  if (!ordered) {
    out.sort((a, b) => a.time - b.time);
  }
  return out;
}

/**
 * Custom Vela MarketDataFeed backed exclusively by Sentinel's Bybit V5 data pipeline
 * (REST klines, offline cache, WebSocket live ticks, Replay slicing, infinite scroll-back).
 * Never fetches from Vela's built-in exchange providers.
 */
export class SentinelBybitFeed implements MarketDataFeed {
  private snapshot: OHLCV[] = [];
  private tickSize: number;
  private symbol: string;
  private readonly listeners = new Set<(bar: OHLCV) => void>();

  constructor(initial?: { symbol?: string; tickSize?: number }) {
    this.symbol = initial?.symbol ?? 'BTCUSDT';
    this.tickSize =
      initial?.tickSize && initial.tickSize > 0 ? initial.tickSize : 0.01;
  }

  /** Replace the backing bar snapshot from Sentinel's Bybit klines state. */
  setSnapshot(
    klines: readonly BybitKline[],
    tickSize?: number,
    symbol?: string
  ): void {
    this.snapshot = klinesToOhlcv(klines);
    if (tickSize !== undefined && Number.isFinite(tickSize) && tickSize > 0) {
      this.tickSize = tickSize;
    }
    if (symbol) {
      this.symbol = symbol;
    }
  }

  /** Update tick size used for price axis precision (mintick / pricescale). */
  setTickSize(tickSize: number): void {
    if (Number.isFinite(tickSize) && tickSize > 0) {
      this.tickSize = tickSize;
    }
  }

  /** Read-only view of the current snapshot. */
  getSnapshot(): readonly OHLCV[] {
    return this.snapshot;
  }

  /**
   * Push a live forming-bar tick or newly opened bar from Bybit V5 WebSocket.
   * Updates the internal snapshot in-place and notifies Vela's active subscriber.
   */
  pushBar(kline: BybitKline): void {
    const bar = klineToOhlcv(kline);
    const len = this.snapshot.length;
    if (len === 0) {
      this.snapshot.push(bar);
    } else {
      const last = this.snapshot[len - 1];
      if (bar.time === last.time) {
        this.snapshot[len - 1] = bar;
      } else if (bar.time > last.time) {
        this.snapshot.push(bar);
      } else {
        // Out-of-order historical bar patch
        const idx = this.snapshot.findIndex((b) => b.time === bar.time);
        if (idx >= 0) {
          this.snapshot[idx] = bar;
        }
      }
    }
    for (const cb of this.listeners) {
      cb(bar);
    }
  }

  async load(_cfg: MarketConfig): Promise<OHLCV[]> {
    return this.snapshot.slice();
  }

  async loadRange(_cfg: MarketConfig, range: BarRange): Promise<OHLCV[]> {
    const from = range.from ?? -Infinity;
    const to = range.to ?? Infinity;
    let filtered = this.snapshot.filter((b) => b.time >= from && b.time <= to);
    if (
      range.limit !== undefined &&
      range.limit > 0 &&
      filtered.length > range.limit
    ) {
      filtered = filtered.slice(filtered.length - range.limit);
    }
    return filtered;
  }

  subscribe(_cfg: MarketConfig, onBar: (bar: OHLCV) => void): Unsubscribe {
    this.listeners.add(onBar);
    return () => {
      this.listeners.delete(onBar);
    };
  }

  symbolInfo(cfg: MarketConfig): SymbolInfo {
    const pricescale =
      this.tickSize > 0 && Number.isFinite(this.tickSize)
        ? Math.max(1, Math.round(1 / this.tickSize))
        : 100;
    return {
      ticker: cfg.symbol ?? this.symbol,
      timezone: 'Etc/UTC',
      session: '24x7',
      ohlc: true,
      volume: true,
      pricescale,
      minmov: 1,
    };
  }

  destroy(): void {
    this.listeners.clear();
  }
}

export function createSentinelBybitFeed(initial?: {
  symbol?: string;
  tickSize?: number;
}): SentinelBybitFeed {
  return new SentinelBybitFeed(initial);
}
