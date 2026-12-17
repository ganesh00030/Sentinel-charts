import { useEffect, useRef, useState } from 'react';
import type { BybitKline } from '../../shared/types';
import {
  computeSmcAnalysis,
  type PeriodLevel,
  type SmcAnalysisResult,
  type SmcEngineOptions,
} from './smc';
import type { SmcWorkerRequest, SmcWorkerResponse } from './smcWorker';

export interface SmcResultEnvelope {
  marketKey: string;
  result: SmcAnalysisResult | null;
}

/**
 * Pure selector that guarantees SMC shapes from a previous symbol/timeframe never render
 * onto a newly switched or empty chart while async worker math is still running.
 */
export function resolveVisibleSmcResult(
  enabled: boolean,
  klineCount: number,
  marketKey: string,
  envelope: SmcResultEnvelope
): SmcAnalysisResult | null {
  if (!enabled || klineCount === 0) return null;
  if (envelope.marketKey !== marketKey) return null;
  return envelope.result;
}

/**
 * Runs heavy SMC indicator math (OB/FVG/Structure/CISD/OTE/RSI Divergence) inside a
 * dedicated Web Worker with in-flight coalescing so rapid Bybit tick bursts drop stale
 * intermediate jobs and keep the charting UI thread locked at 60fps.
 */
export function useSmcWorker(
  enabled: boolean,
  klines: BybitKline[],
  periodLevels: PeriodLevel[],
  options: SmcEngineOptions,
  marketKey = 'default'
): SmcAnalysisResult | null {
  const [envelope, setEnvelope] = useState<SmcResultEnvelope>(() => ({
    marketKey,
    result: null,
  }));
  const workerRef = useRef<Worker | null>(null);
  const workerFailedRef = useRef(false);
  const inFlightRef = useRef(false);
  const requestIdRef = useRef(0);
  const latestAcceptedIdRef = useRef(0);
  const activeMarketKeyRef = useRef(marketKey);
  activeMarketKeyRef.current = marketKey;
  const requestMarketMapRef = useRef<Map<number, string>>(new Map());
  const pendingJobRef = useRef<{ job: SmcWorkerRequest; marketKey: string } | null>(null);

  // Tear down worker when disabled or unmounted
  useEffect(() => {
    if (!enabled) {
      latestAcceptedIdRef.current = ++requestIdRef.current;
      requestMarketMapRef.current.clear();
      setEnvelope((prev) =>
        prev.result === null && prev.marketKey === marketKey ? prev : { marketKey, result: null }
      );
      pendingJobRef.current = null;
      inFlightRef.current = false;
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
      return;
    }

    if (typeof Worker === 'undefined' || workerFailedRef.current) {
      return;
    }

    if (!workerRef.current) {
      try {
        const worker = new Worker(new URL('./smcWorker.ts', import.meta.url), {
          type: 'module',
        });
        worker.onmessage = (event: MessageEvent<SmcWorkerResponse>) => {
          const { requestId, result: nextResult } = event.data;
          const jobMarketKey = requestMarketMapRef.current.get(requestId);
          requestMarketMapRef.current.delete(requestId);
          inFlightRef.current = false;
          if (
            requestId >= latestAcceptedIdRef.current &&
            jobMarketKey === activeMarketKeyRef.current
          ) {
            latestAcceptedIdRef.current = requestId;
            setEnvelope({ marketKey: jobMarketKey, result: nextResult });
          }
          // Immediately flush latest coalesced job if newer market data arrived while busy
          if (pendingJobRef.current) {
            const nextPending = pendingJobRef.current;
            pendingJobRef.current = null;
            if (nextPending.marketKey === activeMarketKeyRef.current) {
              inFlightRef.current = true;
              worker.postMessage(nextPending.job);
            }
          }
        };
        worker.onerror = () => {
          workerFailedRef.current = true;
          inFlightRef.current = false;
          pendingJobRef.current = null;
          requestMarketMapRef.current.clear();
          worker.terminate();
          workerRef.current = null;
        };
        workerRef.current = worker;
      } catch {
        workerFailedRef.current = true;
      }
    }

    return () => {
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
      inFlightRef.current = false;
      pendingJobRef.current = null;
      requestMarketMapRef.current.clear();
    };
  }, [enabled]);

  // Dispatch SMC analysis whenever klines, period levels, marketKey, or smc.py parameters update
  useEffect(() => {
    if (!enabled || klines.length === 0) {
      latestAcceptedIdRef.current = ++requestIdRef.current;
      pendingJobRef.current = null;
      requestMarketMapRef.current.clear();
      setEnvelope((prev) =>
        prev.result === null && prev.marketKey === marketKey ? prev : { marketKey, result: null }
      );
      return;
    }

    // Clear previous market's result immediately before async worker completes
    setEnvelope((prev) =>
      prev.marketKey === marketKey ? prev : { marketKey, result: null }
    );

    const requestId = ++requestIdRef.current;
    requestMarketMapRef.current.set(requestId, marketKey);
    const job: SmcWorkerRequest = {
      requestId,
      klines,
      periodLevels,
      options: {
        mode: options.mode,
        swingLen: options.swingLen,
        internalLen: options.internalLen,
        internalFilterConfluence: options.internalFilterConfluence,
        fvgAuto: options.fvgAuto,
        fvgExtend: options.fvgExtend,
        obCount: options.obCount,
        swingObCount: options.swingObCount,
        obFilter: options.obFilter,
        obMitigation: options.obMitigation,
        obTapMode: options.obTapMode,
        equalLen: options.equalLen,
        equalThreshold: options.equalThreshold,
        rsiLen: options.rsiLen,
      },
    };

    const worker = workerRef.current;
    if (worker && !workerFailedRef.current) {
      if (inFlightRef.current) {
        // Coalesce burst updates: keep only the newest snapshot
        pendingJobRef.current = { job, marketKey };
      } else {
        inFlightRef.current = true;
        worker.postMessage(job);
      }
    } else {
      // Graceful fallback if Web Workers are unavailable
      requestMarketMapRef.current.delete(requestId);
      latestAcceptedIdRef.current = requestId;
      setEnvelope({
        marketKey,
        result: computeSmcAnalysis(klines, periodLevels, job.options),
      });
    }
  }, [
    enabled,
    marketKey,
    klines,
    periodLevels,
    options.mode,
    options.swingLen,
    options.internalLen,
    options.internalFilterConfluence,
    options.fvgAuto,
    options.fvgExtend,
    options.obCount,
    options.swingObCount,
    options.obFilter,
    options.obMitigation,
    options.obTapMode,
    options.equalLen,
    options.equalThreshold,
    options.rsiLen,
  ]);

  return resolveVisibleSmcResult(enabled, klines.length, marketKey, envelope);
}
