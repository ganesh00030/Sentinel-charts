import { useEffect, useRef, useState } from 'react';
import type { BybitKline } from '../../shared/types';
import {
  computeSmcAnalysis,
  type PeriodLevel,
  type SmcAnalysisResult,
  type SmcEngineOptions,
} from './smc';
import type { SmcWorkerRequest, SmcWorkerResponse } from './smcWorker';

/**
 * Runs heavy SMC indicator math (OB/FVG/Structure/CISD/OTE/RSI Divergence) inside a
 * dedicated Web Worker with in-flight coalescing so rapid Bybit tick bursts drop stale
 * intermediate jobs and keep the charting UI thread locked at 60fps.
 */
export function useSmcWorker(
  enabled: boolean,
  klines: BybitKline[],
  periodLevels: PeriodLevel[],
  options: SmcEngineOptions
): SmcAnalysisResult | null {
  const [result, setResult] = useState<SmcAnalysisResult | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerFailedRef = useRef(false);
  const inFlightRef = useRef(false);
  const requestIdRef = useRef(0);
  const latestAcceptedIdRef = useRef(0);
  const pendingJobRef = useRef<SmcWorkerRequest | null>(null);

  // Tear down worker when disabled or unmounted
  useEffect(() => {
    if (!enabled) {
      setResult((prev) => (prev === null ? prev : null));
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
          inFlightRef.current = false;
          if (requestId >= latestAcceptedIdRef.current) {
            latestAcceptedIdRef.current = requestId;
            setResult(nextResult);
          }
          // Immediately flush latest coalesced job if newer market data arrived while busy
          if (pendingJobRef.current) {
            const nextJob = pendingJobRef.current;
            pendingJobRef.current = null;
            inFlightRef.current = true;
            worker.postMessage(nextJob);
          }
        };
        worker.onerror = () => {
          workerFailedRef.current = true;
          inFlightRef.current = false;
          pendingJobRef.current = null;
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
    };
  }, [enabled]);

  // Dispatch SMC analysis whenever klines, period levels, or smc.py parameters update
  useEffect(() => {
    if (!enabled || klines.length === 0) {
      setResult((prev) => (prev === null ? prev : null));
      return;
    }

    const requestId = ++requestIdRef.current;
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
        pendingJobRef.current = job;
      } else {
        inFlightRef.current = true;
        worker.postMessage(job);
      }
    } else {
      // Graceful fallback if Web Workers are unavailable
      latestAcceptedIdRef.current = requestId;
      setResult(computeSmcAnalysis(klines, periodLevels, job.options));
    }
  }, [
    enabled,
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

  return result;
}
