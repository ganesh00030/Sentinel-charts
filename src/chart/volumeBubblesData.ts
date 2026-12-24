import { useEffect, useRef, useState } from 'react';
import type { BybitInterval, BybitKline, VolumeBubblesConfig } from '../../shared/types';
import { fetchKlines } from '../lib/api';
import {
  getVolumeBubbleIntervalMinutes,
  resolveVolumeBubbleLtfInterval,
} from './volumeBubbles';

export const VOLUME_BUBBLES_LTF_LIMIT = 1000;
const VOLUME_BUBBLES_INCREMENTAL_BUFFER_BARS = 5;
const VOLUME_BUBBLES_MIN_INCREMENTAL_LIMIT = 3;
const VOLUME_BUBBLES_DIRECT_THROTTLE_MS = 30_000;
const VOLUME_BUBBLES_PROXY_THROTTLE_MS = 60_000;

export interface VolumeBubblesDataSnapshot {
  scopeKey: string;
  ltfInterval: BybitInterval | null;
  ltfKlines: BybitKline[];
  loading: boolean;
}

export type FetchKlinesFn = (params: {
  symbol: string;
  interval: BybitInterval;
  limit?: number;
}) => Promise<{ klines: BybitKline[]; source?: 'direct' | 'proxy' }>;

export interface VolumeBubblesDataSyncParams {
  symbol: string;
  chartInterval: BybitInterval;
  chartKlines: readonly BybitKline[];
  config: VolumeBubblesConfig;
  replayActive?: boolean;
}

const EMPTY_SNAPSHOT: VolumeBubblesDataSnapshot = {
  scopeKey: '',
  ltfInterval: null,
  ltfKlines: [],
  loading: false,
};

function mergeLtfKlines(
  existing: readonly BybitKline[],
  incoming: readonly BybitKline[],
  maxBars = VOLUME_BUBBLES_LTF_LIMIT
): BybitKline[] {
  if (incoming.length === 0) return [...existing];
  if (existing.length === 0) {
    return incoming.length > maxBars ? incoming.slice(-maxBars) : [...incoming];
  }
  const byTime = new Map<number, BybitKline>();
  for (const bar of existing) byTime.set(bar.time, bar);
  for (const bar of incoming) byTime.set(bar.time, bar);
  const merged = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  return merged.length > maxBars ? merged.slice(-maxBars) : merged;
}

/**
 * Bandwidth-safe LTF kline fetcher for Volume Bubbles delta calculation.
 * - Zero network requests when disabled, in replay mode, hidden tab, or when no lower timeframe exists ('1').
 * - Fetches 1,000 LTF bars on activation/symbol/timeframe change, then performs small incremental
 *   merges on bar rollover or throttled live updates (>= 30s direct, >= 60s when proxied via Render).
 * - Discards stale async responses via monotonic request sequence numbers.
 */
export class VolumeBubblesLtfDataController {
  private readonly fetchFn: FetchKlinesFn;
  private readonly nowMs: () => number;
  private readonly onUpdate?: (snapshot: VolumeBubblesDataSnapshot) => void;

  private snapshot: VolumeBubblesDataSnapshot = { ...EMPTY_SNAPSHOT };
  private requestSeq = 0;
  private inFlightScopeKey = '';
  private lastFetchAtMs = 0;
  private lastFetchSource: 'direct' | 'proxy' = 'direct';
  private lastChartBarTime = 0;
  private lastChartLen = 0;
  private lastChartClose = Number.NaN;
  private disposed = false;

  constructor(options?: {
    fetchKlines?: FetchKlinesFn;
    nowMs?: () => number;
    onUpdate?: (snapshot: VolumeBubblesDataSnapshot) => void;
  }) {
    this.fetchFn = options?.fetchKlines ?? fetchKlines;
    this.nowMs = options?.nowMs ?? (() => Date.now());
    this.onUpdate = options?.onUpdate;
  }

  public getSnapshot(): VolumeBubblesDataSnapshot {
    return this.snapshot;
  }

  public dispose(): void {
    this.disposed = true;
    this.requestSeq += 1;
    this.inFlightScopeKey = '';
  }

  private emit(next: VolumeBubblesDataSnapshot): void {
    this.snapshot = next;
    this.onUpdate?.(next);
  }

  public async sync(params: VolumeBubblesDataSyncParams): Promise<VolumeBubblesDataSnapshot> {
    if (this.disposed) return this.snapshot;

    const normSymbol = params.symbol.trim().toUpperCase();
    const ltfInterval = resolveVolumeBubbleLtfInterval(params.chartInterval, params.config);
    const enabled = Boolean(params.config.enabled) && !params.replayActive;

    // Skip LTF fetch only if disabled, replay active, missing symbol, or no sub-TF available.
    if (!enabled || !normSymbol || !ltfInterval) {
      this.requestSeq += 1;
      this.inFlightScopeKey = '';
      this.lastFetchAtMs = 0;
      this.lastFetchSource = 'direct';
      this.lastChartBarTime = 0;
      this.lastChartLen = 0;
      this.lastChartClose = Number.NaN;
      if (
        this.snapshot.scopeKey !== '' ||
        this.snapshot.ltfKlines.length > 0 ||
        this.snapshot.ltfInterval !== ltfInterval ||
        this.snapshot.loading
      ) {
        this.emit({ ...EMPTY_SNAPSHOT, ltfInterval });
      }
      return this.snapshot;
    }

    const scopeKey = `${normSymbol}|${params.chartInterval}|${ltfInterval}`;
    const lastBar =
      params.chartKlines.length > 0 ? params.chartKlines[params.chartKlines.length - 1] : null;
    const barTime = lastBar?.time ?? 0;
    const barClose = lastBar?.close ?? Number.NaN;
    const barLen = params.chartKlines.length;

    const scopeChanged = scopeKey !== this.snapshot.scopeKey;
    if (
      !scopeChanged &&
      typeof document !== 'undefined' &&
      document.visibilityState === 'hidden'
    ) {
      return this.snapshot;
    }

    const rolledOver =
      !scopeChanged && this.lastChartBarTime > 0 && barTime > this.lastChartBarTime;
    const liveChanged =
      !scopeChanged &&
      (barLen !== this.lastChartLen ||
        (Number.isFinite(barClose) && barClose !== this.lastChartClose));

    const ltfDurationMs = getVolumeBubbleIntervalMinutes(ltfInterval) * 60_000;
    const baseThrottleMs =
      this.lastFetchSource === 'proxy'
        ? VOLUME_BUBBLES_PROXY_THROTTLE_MS
        : VOLUME_BUBBLES_DIRECT_THROTTLE_MS;
    const minThrottleMs = Math.min(baseThrottleMs, ltfDurationMs);
    const now = this.nowMs();
    const throttleElapsed =
      this.lastFetchAtMs === 0 || now - this.lastFetchAtMs >= minThrottleMs;

    const shouldFetch = scopeChanged || rolledOver || (liveChanged && throttleElapsed);
    if (!shouldFetch) {
      return this.snapshot;
    }
    if (this.inFlightScopeKey === scopeKey && !rolledOver) {
      return this.snapshot;
    }

    const existingLtf = scopeChanged ? [] : this.snapshot.ltfKlines;
    let requestLimit = VOLUME_BUBBLES_LTF_LIMIT;
    if (!scopeChanged && existingLtf.length > 0 && ltfDurationMs > 0) {
      const lastLtfBar = existingLtf[existingLtf.length - 1];
      const elapsedLtfMs = Math.max(0, now - lastLtfBar.time * 1000);
      const elapsedBars = Math.ceil(elapsedLtfMs / ltfDurationMs);
      requestLimit = Math.max(
        VOLUME_BUBBLES_MIN_INCREMENTAL_LIMIT,
        Math.min(VOLUME_BUBBLES_LTF_LIMIT, elapsedBars + VOLUME_BUBBLES_INCREMENTAL_BUFFER_BARS)
      );
    }

    const seq = ++this.requestSeq;
    this.inFlightScopeKey = scopeKey;
    this.lastFetchAtMs = now;
    this.lastChartBarTime = barTime;
    this.lastChartLen = barLen;
    this.lastChartClose = barClose;

    if (scopeChanged) {
      this.emit({
        scopeKey,
        ltfInterval,
        ltfKlines: [],
        loading: true,
      });
    } else if (!this.snapshot.loading) {
      this.emit({
        ...this.snapshot,
        loading: true,
      });
    }

    const ltfRes = await this.fetchFn({
      symbol: normSymbol,
      interval: ltfInterval,
      limit: requestLimit,
    }).catch(() => null);

    if (this.disposed || seq !== this.requestSeq) {
      return this.snapshot;
    }
    this.inFlightScopeKey = '';
    if (ltfRes?.source === 'proxy' || ltfRes?.source === 'direct') {
      this.lastFetchSource = ltfRes.source;
    }

    const incomingKlines = Array.isArray(ltfRes?.klines) ? ltfRes.klines : [];
    const nextLtfKlines = scopeChanged
      ? incomingKlines
      : requestLimit < VOLUME_BUBBLES_LTF_LIMIT
        ? mergeLtfKlines(this.snapshot.ltfKlines, incomingKlines)
        : incomingKlines.length > 0
          ? incomingKlines
          : this.snapshot.ltfKlines;

    this.emit({
      scopeKey,
      ltfInterval,
      ltfKlines: nextLtfKlines,
      loading: false,
    });
    return this.snapshot;
  }
}

export function useVolumeBubblesData(
  params: VolumeBubblesDataSyncParams
): VolumeBubblesDataSnapshot {
  const [snapshot, setSnapshot] = useState<VolumeBubblesDataSnapshot>(() => ({
    ...EMPTY_SNAPSHOT,
    ltfInterval: resolveVolumeBubbleLtfInterval(params.chartInterval, params.config),
  }));

  const controllerRef = useRef<VolumeBubblesLtfDataController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new VolumeBubblesLtfDataController({
      onUpdate: (next) => setSnapshot(next),
    });
  }

  useEffect(() => {
    const controller = controllerRef.current;
    return () => {
      controller?.dispose();
    };
  }, []);

  const lastBar =
    params.chartKlines.length > 0 ? params.chartKlines[params.chartKlines.length - 1] : null;
  const lastBarTime = lastBar?.time ?? 0;
  const lastBarClose = lastBar?.close ?? 0;
  const klinesLen = params.chartKlines.length;

  useEffect(() => {
    void controllerRef.current?.sync(params);
    // Sync only on market/enablement/LTF-config/bar-update changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    params.symbol,
    params.chartInterval,
    params.replayActive,
    params.config.enabled,
    params.config.useCustomTF,
    params.config.customTF,
    klinesLen,
    lastBarTime,
    lastBarClose,
  ]);

  return snapshot;
}
