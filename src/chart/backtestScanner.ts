import type { BybitInterval, BybitKline } from '../../shared/types';
import {
  BACKTEST_STRATEGIES,
  runStrategyBacktest,
  type BacktestConfig,
  type BacktestStrategyId,
} from './backtester';

export const SCAN_DEFAULT_TIMEFRAMES: readonly BybitInterval[] = ['15', '60', '240', 'D'];

export type BacktestScanSortKey =
  | 'netPnlUsd'
  | 'profitFactor'
  | 'winRatePct'
  | 'maxDrawdownPct'
  | 'expectancyUsd'
  | 'totalTrades';

export interface BacktestScanRow {
  id: string;
  symbol: string;
  interval: BybitInterval;
  strategyId: BacktestStrategyId;
  strategyName: string;
  partialTpBeEnabled: boolean;
  candlesEvaluated: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsd: number;
  returnPct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  expectancyUsd: number;
  error?: string;
}

export interface BacktestScanProgress {
  completed: number;
  total: number;
  currentLabel: string;
}

export interface BacktestScanParams {
  symbols: readonly string[];
  intervals: readonly BybitInterval[];
  strategyIds: readonly BacktestStrategyId[];
  partialTpBeModes: readonly boolean[];
  baseConfig: Omit<BacktestConfig, 'strategyId' | 'partialTpBeEnabled'>;
  candleLimit?: number;
  concurrency?: number;
  fetchKlinesFn: (params: {
    symbol: string;
    interval: BybitInterval;
    limit: number;
  }) => Promise<{ klines: BybitKline[] }>;
  onProgress?: (progress: BacktestScanProgress) => void;
  signal?: AbortSignal;
}

const STRATEGY_NAME_BY_ID = new Map<BacktestStrategyId, string>(
  BACKTEST_STRATEGIES.map((s) => [s.id, s.name])
);

export function formatScanIntervalLabel(interval: BybitInterval): string {
  switch (interval) {
    case '15':
      return '15m';
    case '60':
      return '1H';
    case '240':
      return '4H';
    case 'D':
      return '1D';
    case 'W':
      return '1W';
    case 'M':
      return '1M';
    default:
      return interval;
  }
}

/**
 * Deduplicates `(symbol, interval)` kline fetches across strategies and Partial+BE modes,
 * bounds concurrency for rate-limit safety, supports cancellation via `AbortSignal`,
 * and continues cleanly if an individual symbol fails to load.
 */
export async function runBatchBacktestScan(
  params: BacktestScanParams
): Promise<BacktestScanRow[]> {
  const symbols = Array.from(
    new Set(params.symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))
  );
  const intervals = Array.from(new Set(params.intervals.filter(Boolean)));
  const strategyIds = Array.from(new Set(params.strategyIds.filter(Boolean)));
  const partialModes = Array.from(
    new Set(params.partialTpBeModes.length > 0 ? params.partialTpBeModes : [true])
  );

  if (symbols.length === 0 || intervals.length === 0 || strategyIds.length === 0) {
    return [];
  }

  const candleLimit = Math.max(100, Math.min(1000, params.candleLimit ?? 500));
  const concurrency = Math.max(1, Math.min(6, params.concurrency ?? 3));

  const tasks: Array<{ symbol: string; interval: BybitInterval }> = [];
  for (const symbol of symbols) {
    for (const interval of intervals) {
      tasks.push({ symbol, interval });
    }
  }

  const klineCache = new Map<string, BybitKline[]>();
  const errorCache = new Map<string, string>();
  let completed = 0;
  let nextIdx = 0;

  const runWorker = async () => {
    while (nextIdx < tasks.length) {
      if (params.signal?.aborted) return;
      const myIdx = nextIdx;
      nextIdx += 1;
      const task = tasks[myIdx];
      const key = `${task.symbol}::${task.interval}`;

      try {
        const res = await params.fetchKlinesFn({
          symbol: task.symbol,
          interval: task.interval,
          limit: candleLimit,
        });
        klineCache.set(key, Array.isArray(res?.klines) ? res.klines : []);
      } catch (err) {
        if (params.signal?.aborted) return;
        errorCache.set(
          key,
          err instanceof Error && err.message ? err.message : 'Failed to load candles'
        );
      } finally {
        completed += 1;
        params.onProgress?.({
          completed,
          total: tasks.length,
          currentLabel: `${task.symbol} · ${formatScanIntervalLabel(task.interval)}`,
        });
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, tasks.length) }, () => runWorker())
  );

  const rows: BacktestScanRow[] = [];
  for (const task of tasks) {
    const key = `${task.symbol}::${task.interval}`;
    const errMsg = errorCache.get(key);
    const klines = klineCache.get(key);
    if (!klines && !errMsg) continue; // Aborted before this task finished

    for (const strategyId of strategyIds) {
      const strategyName = STRATEGY_NAME_BY_ID.get(strategyId) ?? strategyId;
      for (const partialTpBeEnabled of partialModes) {
        const rowId = `${task.symbol}|${task.interval}|${strategyId}|${partialTpBeEnabled ? 'p1' : 'p0'}`;
        if (errMsg || !klines || klines.length < 30) {
          rows.push({
            id: rowId,
            symbol: task.symbol,
            interval: task.interval,
            strategyId,
            strategyName,
            partialTpBeEnabled,
            candlesEvaluated: klines?.length ?? 0,
            totalTrades: 0,
            wins: 0,
            losses: 0,
            winRatePct: 0,
            netPnlUsd: 0,
            returnPct: 0,
            profitFactor: 0,
            maxDrawdownPct: 0,
            expectancyUsd: 0,
            error: errMsg || `Insufficient candles (${klines?.length ?? 0})`,
          });
          continue;
        }

        const summary = runStrategyBacktest(klines, {
          ...params.baseConfig,
          strategyId,
          partialTpBeEnabled,
        });

        rows.push({
          id: rowId,
          symbol: task.symbol,
          interval: task.interval,
          strategyId,
          strategyName,
          partialTpBeEnabled,
          candlesEvaluated: summary.candlesEvaluated,
          totalTrades: summary.totalTrades,
          wins: summary.wins,
          losses: summary.losses,
          winRatePct: summary.winRatePct,
          netPnlUsd: summary.netPnlUsd,
          returnPct: summary.returnPct,
          profitFactor: summary.profitFactor,
          maxDrawdownPct: summary.maxDrawdownPct,
          expectancyUsd: summary.expectancyUsd,
        });
      }
    }
  }

  return sortBacktestScanRows(rows, 'netPnlUsd');
}

export function sortBacktestScanRows(
  rows: readonly BacktestScanRow[],
  sortKey: BacktestScanSortKey
): BacktestScanRow[] {
  const copy = [...rows];
  copy.sort((a, b) => {
    const aErr = Boolean(a.error);
    const bErr = Boolean(b.error);
    if (aErr !== bErr) return aErr ? 1 : -1;

    switch (sortKey) {
      case 'maxDrawdownPct':
        // Lower drawdown is better
        return a.maxDrawdownPct - b.maxDrawdownPct || b.netPnlUsd - a.netPnlUsd;
      case 'profitFactor':
        return b.profitFactor - a.profitFactor || b.netPnlUsd - a.netPnlUsd;
      case 'winRatePct':
        return b.winRatePct - a.winRatePct || b.netPnlUsd - a.netPnlUsd;
      case 'expectancyUsd':
        return b.expectancyUsd - a.expectancyUsd || b.netPnlUsd - a.netPnlUsd;
      case 'totalTrades':
        return b.totalTrades - a.totalTrades || b.netPnlUsd - a.netPnlUsd;
      case 'netPnlUsd':
      default:
        return b.netPnlUsd - a.netPnlUsd || b.profitFactor - a.profitFactor;
    }
  });
  return copy;
}

export interface StrategyTimeframeSummary {
  key: string;
  label: string;
  totalPnlUsd: number;
  avgProfitFactor: number;
  totalTrades: number;
  avgWinRatePct: number;
  rowCount: number;
}

/**
 * Aggregates scan rows by `interval` (or `strategyId`) so traders can instantly spot
 * the strongest timeframe or strategy across an entire watchlist.
 */
export function summarizeScanRowsBy(
  rows: readonly BacktestScanRow[],
  groupBy: 'interval' | 'strategyId'
): StrategyTimeframeSummary[] {
  const buckets = new Map<
    string,
    {
      label: string;
      totalPnlUsd: number;
      pfSum: number;
      pfCount: number;
      winRateSum: number;
      totalTrades: number;
      rowCount: number;
    }
  >();

  for (const r of rows) {
    if (r.error) continue;
    const key = groupBy === 'interval' ? r.interval : r.strategyId;
    const label = groupBy === 'interval' ? formatScanIntervalLabel(r.interval) : r.strategyName;
    const existing = buckets.get(key) ?? {
      label,
      totalPnlUsd: 0,
      pfSum: 0,
      pfCount: 0,
      winRateSum: 0,
      totalTrades: 0,
      rowCount: 0,
    };
    existing.totalPnlUsd += r.netPnlUsd;
    existing.totalTrades += r.totalTrades;
    existing.rowCount += 1;
    if (r.totalTrades > 0) {
      existing.pfSum += Math.min(r.profitFactor, 20);
      existing.pfCount += 1;
      existing.winRateSum += r.winRatePct;
    }
    buckets.set(key, existing);
  }

  return Array.from(buckets.entries())
    .map(([key, b]) => ({
      key,
      label: b.label,
      totalPnlUsd: b.totalPnlUsd,
      avgProfitFactor: b.pfCount > 0 ? b.pfSum / b.pfCount : 0,
      totalTrades: b.totalTrades,
      avgWinRatePct: b.pfCount > 0 ? b.winRateSum / b.pfCount : 0,
      rowCount: b.rowCount,
    }))
    .sort((a, b) => b.totalPnlUsd - a.totalPnlUsd);
}
