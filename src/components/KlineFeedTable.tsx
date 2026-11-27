import { History, RefreshCw } from 'lucide-react';
import { BYBIT_INTERVALS, type BybitInterval, type BybitKline } from '../../shared/types';
import {
  formatCandleTime,
  formatCompactUsd,
  formatPrice,
  formatQty,
  INTERVAL_LABELS,
  QUICK_INTERVALS,
} from '../lib/format';

interface KlineFeedTableProps {
  symbol: string;
  interval: BybitInterval;
  priceScale: number;
  klines: BybitKline[];
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  error: string | null;
  onChangeInterval: (interval: BybitInterval) => void;
  onLoadEarlier: () => void;
  onRefresh: () => void;
}

export function KlineFeedTable({
  symbol,
  interval,
  priceScale,
  klines,
  loading,
  loadingMore,
  hasMore,
  error,
  onChangeInterval,
  onLoadEarlier,
  onRefresh,
}: KlineFeedTableProps) {
  const newestFirst = [...klines].reverse();

  return (
    <section
      aria-label="Bybit V5 Historical and Live Klines"
      className="bg-[#11161f] border border-[#1f2736] rounded-lg flex flex-col overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-[#1f2736] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <h2 className="text-sm font-semibold text-[#e6edf3]">
            {symbol} Candles ({INTERVAL_LABELS[interval]})
          </h2>
          <span className="text-xs text-[#8b96a8] font-mono-tabular">
            {klines.length} loaded · REST + live kline.{interval}.{symbol}
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div
            role="group"
            aria-label="Quick timeframe selector"
            className="flex items-center gap-0.5 p-0.5 bg-[#0b0e14] border border-[#1f2736] rounded-md"
          >
            {QUICK_INTERVALS.map((tf) => {
              const active = tf === interval;
              return (
                <button
                  key={tf}
                  type="button"
                  onClick={() => onChangeInterval(tf)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#3b82f6] text-white'
                      : 'text-[#8b96a8] hover:text-[#e6edf3]'
                  }`}
                >
                  {INTERVAL_LABELS[tf]}
                </button>
              );
            })}
          </div>

          <select
            aria-label="Custom Bybit interval"
            value={interval}
            onChange={(e) => onChangeInterval(e.target.value as BybitInterval)}
            className="bg-[#0b0e14] border border-[#242e40] rounded-md px-2.5 py-1.5 text-xs text-[#e6edf3] focus:outline-none focus:border-[#3b82f6] cursor-pointer"
          >
            {BYBIT_INTERVALS.map((tf) => (
              <option key={tf} value={tf}>
                {INTERVAL_LABELS[tf]}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onLoadEarlier}
            disabled={!hasMore || loadingMore || loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#e6edf3] bg-[#161c28] border border-[#263145] rounded-md hover:bg-[#1e2638] disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
          >
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{loadingMore ? 'Loading History...' : 'Load Earlier Candles'}</span>
          </button>

          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh klines"
            className="p-1.5 text-[#8b96a8] hover:text-[#e6edf3] bg-[#0b0e14] border border-[#242e40] rounded-md transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        </div>
      </div>

      {error ? (
        <div className="p-6 text-xs text-[#ef4444]" role="alert">
          {error}
        </div>
      ) : loading && klines.length === 0 ? (
        <div className="p-4 space-y-2">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="h-8 bg-[#161c28] rounded animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-[#0e131b] border-b border-[#1f2736] text-[11px] font-medium text-[#8b96a8]">
              <tr>
                <th className="py-2.5 px-4">Open Time</th>
                <th className="py-2.5 px-3 text-right">Open</th>
                <th className="py-2.5 px-3 text-right">High</th>
                <th className="py-2.5 px-3 text-right">Low</th>
                <th className="py-2.5 px-3 text-right">Close</th>
                <th className="py-2.5 px-3 text-right">Volume</th>
                <th className="py-2.5 px-3 text-right">Turnover</th>
                <th className="py-2.5 px-4 text-right">State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#18202e] text-xs font-mono-tabular">
              {newestFirst.slice(0, 120).map((candle, idx) => {
                const bullish = candle.close >= candle.open;
                const stateText =
                  idx === 0
                    ? candle.confirm
                      ? 'Closed'
                      : 'Live'
                    : 'Closed';

                return (
                  <tr key={candle.time} className="hover:bg-[#151c29] transition-colors">
                    <td className="py-2 px-4 text-[#8b96a8] whitespace-nowrap">
                      {formatCandleTime(candle.time)}
                    </td>
                    <td className="py-2 px-3 text-right text-[#e6edf3]">
                      {formatPrice(candle.open, priceScale)}
                    </td>
                    <td className="py-2 px-3 text-right text-[#e6edf3]">
                      {formatPrice(candle.high, priceScale)}
                    </td>
                    <td className="py-2 px-3 text-right text-[#e6edf3]">
                      {formatPrice(candle.low, priceScale)}
                    </td>
                    <td
                      className={`py-2 px-3 text-right font-medium ${
                        bullish ? 'text-[#22c55e]' : 'text-[#ef4444]'
                      }`}
                    >
                      {formatPrice(candle.close, priceScale)}
                    </td>
                    <td className="py-2 px-3 text-right text-[#c9d1d9]">
                      {formatQty(candle.volume)}
                    </td>
                    <td className="py-2 px-3 text-right text-[#8b96a8]">
                      {formatCompactUsd(candle.turnover)}
                    </td>
                    <td
                      className={`py-2 px-4 text-right text-[11px] ${
                        stateText === 'Live' ? 'text-[#3b82f6] font-medium' : 'text-[#8b96a8]'
                      }`}
                    >
                      {stateText}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
