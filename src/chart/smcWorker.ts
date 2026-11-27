/**
 * Dedicated Web Worker for Smart Money Concepts (SMC) calculations.
 * Offloads OB, FVG, Market Structure, CISD, OTE, 3-Drive, and RSI Divergence math
 * off the UI main thread so high-volatility market bursts never block chart rendering.
 */

import type { BybitKline } from '../../shared/types';
import {
  computeSmcAnalysis,
  type PeriodLevel,
  type SmcAnalysisResult,
  type SmcEngineOptions,
} from './smc';

export interface SmcWorkerRequest {
  requestId: number;
  klines: BybitKline[];
  periodLevels: PeriodLevel[];
  options: SmcEngineOptions;
}

export interface SmcWorkerResponse {
  requestId: number;
  result: SmcAnalysisResult;
}

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<SmcWorkerRequest>) => void) | null;
  postMessage: (message: SmcWorkerResponse) => void;
};

workerScope.onmessage = (event: MessageEvent<SmcWorkerRequest>) => {
  const { requestId, klines, periodLevels, options } = event.data;
  const result = computeSmcAnalysis(klines, periodLevels, options);
  workerScope.postMessage({ requestId, result });
};
