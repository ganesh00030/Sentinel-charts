import { useEffect, useState } from 'react';
import type { BybitPerpInstrument, BybitTicker } from '../../shared/types';
import {
  formatCompactUsd,
  formatFundingCountdown,
  formatFundingRate,
  formatPercent,
  formatPrice,
  formatQty,
} from '../lib/format';
import type { WsStreamHealth } from '../lib/wsClient';

interface ContractOverviewProps {
  symbol: string;
  instrument: BybitPerpInstrument | undefined;
  ticker: BybitTicker | undefined;
  streamConnected: boolean;
  streamHealth?: WsStreamHealth;
  onReconnectStream?: () => void;
}

export function ContractOverview({
  symbol,
  instrument,
  ticker,
  streamConnected,
  streamHealth,
  onReconnectStream,
}: ContractOverviewProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const priceScale = instrument?.priceScale ?? 2;
  const pct = ticker?.price24hPcnt ?? 0;
  const isUp = pct >= 0;
  const effState = streamHealth?.state ?? (streamConnected ? 'connected' : 'reconnecting');
  const isLive = effState === 'connected' && streamConnected;
  const isStalled = effState === 'stalled';

  return (
    <section
      aria-label="Active contract telemetry"
      className="border-b border-[#1f2736] bg-[#11161f] px-6 py-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-4 pb-4 border-b border-[#1a2230]">
        <div className="space-y-1">
          <div className="flex items-baseline gap-3 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-[#e6edf3]">{symbol}</h1>
            <span className="text-xl font-semibold font-mono-tabular text-[#e6edf3]">
              {formatPrice(ticker?.lastPrice, priceScale)}
            </span>
            <span
              className={`text-sm font-medium font-mono-tabular ${
                isUp ? 'text-[#22c55e]' : 'text-[#ef4444]'
              }`}
            >
              {formatPercent(ticker?.price24hPcnt)}
            </span>
          </div>

          <p className="text-xs text-[#8b96a8]">
            Bybit V5 Linear Perpetual
            <span aria-hidden="true"> · </span>
            {instrument
              ? `${instrument.baseCoin}/${instrument.quoteCoin} · Max ${instrument.maxLeverage}x · Tick ${instrument.tickSize}`
              : 'USDT Linear Contract'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onReconnectStream?.()}
          className="flex items-center gap-2 text-xs text-[#8b96a8] hover:text-[#e6edf3] transition-colors cursor-pointer"
          title={
            isStalled
              ? 'Stream connected but data updates stalled — click to resync'
              : 'Click to resync Bybit WebSocket stream'
          }
        >
          <span
            className={`inline-block w-2 h-2 rounded-full ${
              isLive ? 'bg-[#22c55e]' : isStalled ? 'bg-[#00e0ff]' : 'bg-[#ef4444]'
            }`}
            aria-hidden="true"
          />
          <span className="font-medium text-[#e6edf3]">
            {isLive
              ? 'Bybit Stream Live'
              : isStalled
                ? 'Stream Stalled (Tap to Resync)'
                : streamHealth?.reconnectAttempt
                  ? `Reconnecting (#${streamHealth.reconnectAttempt})`
                  : 'Reconnecting Stream'}
          </span>
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-x-6 gap-y-3 pt-4">
        <div>
          <div className="text-[11px] text-[#8b96a8]">Mark Price</div>
          <div className="text-sm font-medium font-mono-tabular text-[#e6edf3] mt-0.5">
            {formatPrice(ticker?.markPrice, priceScale)}
          </div>
        </div>

        <div>
          <div className="text-[11px] text-[#8b96a8]">Index Price</div>
          <div className="text-sm font-medium font-mono-tabular text-[#e6edf3] mt-0.5">
            {formatPrice(ticker?.indexPrice, priceScale)}
          </div>
        </div>

        <div>
          <div className="text-[11px] text-[#8b96a8]">Funding / Countdown</div>
          <div className="text-sm font-medium font-mono-tabular mt-0.5 flex items-baseline gap-2">
            <span
              className={
                (ticker?.fundingRate ?? 0) >= 0 ? 'text-[#00e0ff]' : 'text-[#22c55e]'
              }
            >
              {formatFundingRate(ticker?.fundingRate)}
            </span>
            <span className="text-xs text-[#8b96a8]">
              {formatFundingCountdown(ticker?.nextFundingTime, nowMs)}
            </span>
          </div>
        </div>

        <div>
          <div className="text-[11px] text-[#8b96a8]">Open Interest</div>
          <div className="text-sm font-medium font-mono-tabular text-[#e6edf3] mt-0.5">
            {formatCompactUsd(ticker?.openInterestValue)}
            <span className="text-xs text-[#8b96a8] ml-1.5">
              ({formatQty(ticker?.openInterest)})
            </span>
          </div>
        </div>

        <div>
          <div className="text-[11px] text-[#8b96a8]">24h Turnover</div>
          <div className="text-sm font-medium font-mono-tabular text-[#e6edf3] mt-0.5">
            {formatCompactUsd(ticker?.turnover24h)}
          </div>
        </div>

        <div>
          <div className="text-[11px] text-[#8b96a8]">24h High / Low</div>
          <div className="text-xs font-medium font-mono-tabular text-[#e6edf3] mt-1 whitespace-nowrap">
            {formatPrice(ticker?.highPrice24h, priceScale)}
            <span className="text-[#8b96a8] mx-1">/</span>
            {formatPrice(ticker?.lowPrice24h, priceScale)}
          </div>
        </div>
      </div>
    </section>
  );
}
