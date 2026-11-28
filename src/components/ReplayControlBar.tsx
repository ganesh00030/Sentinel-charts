import { useMemo, useState } from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import type { BybitKline } from '../../shared/types';
import { REPLAY_START_PRESETS, type ReplayStartPreset } from '../chart/replay';
import { formatPrice } from '../lib/format';

interface ReplayControlBarProps {
  symbol: string;
  priceScale: number;
  currentPrice: number | null;
  visibleCount: number;
  totalCount: number;
  klines?: BybitKline[];
  startPreset: ReplayStartPreset;
  playing: boolean;
  speedMs: number;
  equity: number;
  unrealizedPnl: number;
  onTogglePlay: () => void;
  onStepForward: () => void;
  onStepBack: () => void;
  onSeek: (barCount: number) => void;
  onSelectStartPreset: (preset: ReplayStartPreset) => void;
  onChangeSpeed: (ms: number) => void;
  onResetReplay: () => void;
  onOpenTrade: (input: {
    side: 'long' | 'short';
    sizeUsdt: number;
    stopLoss: number | null;
    takeProfit: number | null;
  }) => void;
  onExitReplay: () => void;
}

const SPEEDS = [
  { label: '0.5x', ms: 1600 },
  { label: '1x', ms: 900 },
  { label: '2x', ms: 450 },
  { label: '5x', ms: 180 },
] as const;

function formatCandleTimestamp(timeSec: number): string {
  const ms = timeSec > 1e12 ? timeSec : timeSec * 1000;
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}/${dd} ${hh}:${mi}`;
}

export function ReplayControlBar({
  symbol,
  priceScale,
  currentPrice,
  visibleCount,
  totalCount,
  klines,
  startPreset,
  playing,
  speedMs,
  equity,
  unrealizedPnl,
  onTogglePlay,
  onStepForward,
  onStepBack,
  onSeek,
  onSelectStartPreset,
  onChangeSpeed,
  onResetReplay,
  onOpenTrade,
  onExitReplay,
}: ReplayControlBarProps) {
  const [sizeText, setSizeText] = useState('1000');
  const [slText, setSlText] = useState('');
  const [tpText, setTpText] = useState('');

  const candleOptions = useMemo(() => {
    if (!klines || klines.length < 20) return [];
    const total = klines.length;
    const step = total > 140 ? Math.ceil((total - 20) / 90) : 1;
    const indices = new Set<number>();
    for (let count = 20; count <= total; count += step) {
      indices.add(count);
    }
    indices.add(total);
    // Include last 10 bars individually for fine selection near live market
    for (let c = Math.max(20, total - 10); c <= total; c += 1) {
      indices.add(c);
    }
    if (visibleCount >= 20 && visibleCount <= total) {
      indices.add(visibleCount);
    }
    return Array.from(indices)
      .sort((a, b) => a - b)
      .map((count) => {
        const bar = klines[count - 1];
        return {
          count,
          label: bar
            ? `#${count} · ${formatCandleTimestamp(bar.time)} (${formatPrice(bar.close, priceScale)})`
            : `#${count}`,
        };
      });
  }, [klines, visibleCount, priceScale]);

  const submitTrade = (side: 'long' | 'short') => {
    const sizeUsdt = Number(sizeText);
    if (!Number.isFinite(sizeUsdt) || sizeUsdt < 10) return;
    const stopLoss = slText.trim() ? Number(slText) : null;
    const takeProfit = tpText.trim() ? Number(tpText) : null;
    onOpenTrade({
      side,
      sizeUsdt,
      stopLoss: stopLoss && Number.isFinite(stopLoss) ? stopLoss : null,
      takeProfit: takeProfit && Number.isFinite(takeProfit) ? takeProfit : null,
    });
  };

  return (
    <div
      aria-label="Bar Replay and Paper Trading Controls"
      className="border-b sentinel-bar px-3 py-2 flex flex-wrap items-center justify-between gap-2.5 shrink-0 z-20"
    >
      {/* Left: Playback Transport & Start Candle Selection */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="font-sentinel text-xs font-bold tracking-wider uppercase text-[#f5bf35] px-1.5 py-0.5 rounded bg-[#f5bf35]/12 border border-[#f5bf35]/35">
          Replay · {symbol}
        </span>

        <button
          type="button"
          onClick={onStepBack}
          disabled={visibleCount <= 20}
          aria-label="Step back one candle"
          className="p-1.5 rounded border border-[rgba(110,150,215,0.26)] bg-[#040914] text-[#e6eefc] hover:border-[#00e0ff] disabled:opacity-40 cursor-pointer min-h-[34px] min-w-[34px] inline-flex items-center justify-center"
        >
          <SkipBack className="w-3.5 h-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={playing ? 'Pause bar replay' : 'Play bar replay'}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold rounded sentinel-grad-btn cursor-pointer min-h-[34px]"
        >
          {playing ? (
            <>
              <Pause className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Pause</span>
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Play</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onStepForward}
          disabled={visibleCount >= totalCount}
          aria-label="Step forward one candle"
          className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded border border-[rgba(110,150,215,0.26)] bg-[#040914] text-[#e6eefc] hover:border-[#00e0ff] disabled:opacity-40 cursor-pointer min-h-[34px]"
        >
          <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Step +1</span>
        </button>

        <select
          aria-label="Replay playback speed"
          value={speedMs}
          onChange={(e) => onChangeSpeed(Number(e.target.value))}
          className="bg-[#040914] border border-[rgba(110,150,215,0.26)] rounded px-1.5 py-1.5 text-xs font-mono-tabular text-[#e6eefc] cursor-pointer"
        >
          {SPEEDS.map((s) => (
            <option key={s.label} value={s.ms}>
              {s.label}
            </option>
          ))}
        </select>

        <select
          aria-label="Default starting candle preset"
          title="Default start candle offset"
          value={startPreset}
          onChange={(e) => onSelectStartPreset(e.target.value as ReplayStartPreset)}
          className="bg-[#040914] border border-[rgba(110,150,215,0.26)] rounded px-1.5 py-1.5 text-xs font-mono-tabular text-[#00e0ff] cursor-pointer"
        >
          {REPLAY_START_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              Start: {p.label}
            </option>
          ))}
        </select>

        {candleOptions.length > 0 && (
          <select
            aria-label="Jump to starting candle"
            title="Select starting candle"
            value={visibleCount}
            onChange={(e) => onSeek(Number(e.target.value))}
            className="max-w-[168px] bg-[#040914] border border-[rgba(110,150,215,0.26)] rounded px-1.5 py-1.5 text-xs font-mono-tabular text-[#e6eefc] cursor-pointer"
          >
            {candleOptions.map((opt) => (
              <option key={opt.count} value={opt.count}>
                {opt.label}
              </option>
            ))}
          </select>
        )}

        <div className="flex items-center gap-1.5 ml-0.5">
          <input
            type="range"
            aria-label="Replay bar timeline scrubber"
            min={20}
            max={Math.max(20, totalCount)}
            value={visibleCount}
            onChange={(e) => onSeek(Number(e.target.value))}
            className="w-16 xl:w-20 accent-[#00e0ff] cursor-pointer"
          />
          <span className="text-[11px] font-mono-tabular text-[#93a7c8] whitespace-nowrap">
            {visibleCount}/{totalCount}
          </span>
        </div>

        <button
          type="button"
          onClick={onResetReplay}
          title="Restart replay from selected default start bar"
          aria-label="Reset replay position"
          className="p-1.5 rounded text-[#93a7c8] hover:text-[#00e0ff] cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Right: Paper Trading Order Ticket & Live Equity */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <div className="flex items-center gap-1 bg-[#040914] border border-[rgba(110,150,215,0.26)] rounded px-1.5 py-1 text-xs font-mono-tabular">
          <span className="text-[#64779a]">$</span>
          <input
            type="number"
            min={10}
            step={100}
            value={sizeText}
            onChange={(e) => setSizeText(e.target.value)}
            aria-label="Paper position size in USDT"
            className="w-14 bg-transparent text-[#e6eefc] focus:outline-none"
          />
        </div>

        <input
          type="number"
          step="any"
          value={slText}
          onChange={(e) => setSlText(e.target.value)}
          placeholder="SL"
          aria-label="Stop loss price"
          className="hidden 2xl:block w-16 bg-[#040914] border border-[rgba(110,150,215,0.26)] rounded px-1.5 py-1 text-xs font-mono-tabular text-[#e6eefc] focus:outline-none focus:border-[#ff4d6d]"
        />

        <input
          type="number"
          step="any"
          value={tpText}
          onChange={(e) => setTpText(e.target.value)}
          placeholder="TP"
          aria-label="Take profit price"
          className="hidden 2xl:block w-16 bg-[#040914] border border-[rgba(110,150,215,0.26)] rounded px-1.5 py-1 text-xs font-mono-tabular text-[#e6eefc] focus:outline-none focus:border-[#00ff9d]"
        />

        <button
          type="button"
          onClick={() => submitTrade('long')}
          disabled={currentPrice === null}
          className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-bold rounded bg-[#00ff9d] text-[#04060d] hover:brightness-110 disabled:opacity-40 cursor-pointer min-h-[34px] whitespace-nowrap"
        >
          <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Long</span>
        </button>

        <button
          type="button"
          onClick={() => submitTrade('short')}
          disabled={currentPrice === null}
          className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-bold rounded bg-[#ff4d6d] text-white hover:brightness-110 disabled:opacity-40 cursor-pointer min-h-[34px] whitespace-nowrap"
        >
          <TrendingDown className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Short</span>
        </button>

        <div className="hidden xl:flex items-center gap-1.5 pl-2 border-l border-[rgba(110,150,215,0.22)] text-xs font-mono-tabular">
          <span className="text-[#93a7c8]">
            Eq <strong className="text-[#e6eefc]">${equity.toFixed(2)}</strong>
          </span>
          <span className={unrealizedPnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}>
            {unrealizedPnl >= 0 ? '+' : ''}
            {unrealizedPnl.toFixed(2)}
          </span>
        </div>

        <button
          type="button"
          onClick={onExitReplay}
          aria-label="Exit bar replay mode"
          className="p-1.5 rounded text-[#93a7c8] hover:text-[#ff4d6d] hover:bg-[#162442]/60 cursor-pointer"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
