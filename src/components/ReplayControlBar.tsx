import { memo, useMemo, useState } from 'react';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/components/ui/input-group';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Separator } from '@/components/ui/separator';
import { Slider } from '@/components/ui/slider';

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

export const ReplayControlBar = memo(function ReplayControlBar({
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
      className="border-b border-border bg-card px-3 py-2 flex flex-wrap items-center justify-between gap-2.5 shrink-0 z-20"
    >
      {/* Left: Playback Transport & Start Candle Selection */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <Badge variant="default" className="font-sentinel text-[11px] uppercase tracking-wider">
          Replay · {symbol}
        </Badge>

        <ButtonGroup>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            onClick={onStepBack}
            disabled={visibleCount <= 20}
            aria-label="Step back one candle"
          >
            <SkipBack className="size-3.5" aria-hidden="true" />
          </Button>

          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={onTogglePlay}
            aria-label={playing ? 'Pause bar replay' : 'Play bar replay'}
          >
            {playing ? (
              <>
                <Pause className="size-3.5" aria-hidden="true" />
                <span>Pause</span>
              </>
            ) : (
              <>
                <Play className="size-3.5" aria-hidden="true" />
                <span>Play</span>
              </>
            )}
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onStepForward}
            disabled={visibleCount >= totalCount}
            aria-label="Step forward one candle"
          >
            <SkipForward className="size-3.5" aria-hidden="true" />
            <span>Step +1</span>
          </Button>
        </ButtonGroup>

        <NativeSelect
          size="sm"
          aria-label="Replay playback speed"
          value={String(speedMs)}
          onChange={(e) => onChangeSpeed(Number(e.target.value))}
          className="font-mono-tabular text-xs"
        >
          {SPEEDS.map((s) => (
            <NativeSelectOption key={s.label} value={String(s.ms)}>
              {s.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>

        <NativeSelect
          size="sm"
          aria-label="Default starting candle preset"
          title="Default start candle offset"
          value={startPreset}
          onChange={(e) => onSelectStartPreset(e.target.value as ReplayStartPreset)}
          className="font-mono-tabular text-xs"
        >
          {REPLAY_START_PRESETS.map((p) => (
            <NativeSelectOption key={p.id} value={p.id}>
              Start: {p.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>

        {candleOptions.length > 0 && (
          <NativeSelect
            size="sm"
            aria-label="Jump to starting candle"
            title="Select starting candle"
            value={String(visibleCount)}
            onChange={(e) => onSeek(Number(e.target.value))}
            className="max-w-[172px] font-mono-tabular text-xs"
          >
            {candleOptions.map((opt) => (
              <NativeSelectOption key={opt.count} value={String(opt.count)}>
                {opt.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}

        <div className="flex items-center gap-2 ml-1 w-32 sm:w-36">
          <Slider
            aria-label="Replay bar timeline scrubber"
            min={20}
            max={Math.max(20, totalCount)}
            value={[visibleCount]}
            onValueChange={(val) => {
              const next = Array.isArray(val) ? val[0] : val;
              if (typeof next === 'number') onSeek(next);
            }}
            className="flex-1"
          />
          <span className="text-[11px] font-mono-tabular text-muted-foreground whitespace-nowrap">
            {visibleCount}/{totalCount}
          </span>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onResetReplay}
          title="Restart replay from selected default start bar"
          aria-label="Reset replay position"
        >
          <RotateCcw className="size-3.5" aria-hidden="true" />
        </Button>
      </div>

      {/* Right: Paper Trading Order Ticket & Live Equity */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <InputGroup className="w-24 h-7">
          <InputGroupAddon align="inline-start">
            <InputGroupText>$</InputGroupText>
          </InputGroupAddon>
          <InputGroupInput
            type="number"
            min={10}
            step={100}
            value={sizeText}
            onChange={(e) => setSizeText(e.target.value)}
            aria-label="Paper position size in USDT"
            className="font-mono-tabular text-xs"
          />
        </InputGroup>

        <Input
          type="number"
          step="any"
          value={slText}
          onChange={(e) => setSlText(e.target.value)}
          placeholder="SL"
          aria-label="Stop loss price"
          className="hidden 2xl:block w-16 h-7 font-mono-tabular text-xs"
        />

        <Input
          type="number"
          step="any"
          value={tpText}
          onChange={(e) => setTpText(e.target.value)}
          placeholder="TP"
          aria-label="Take profit price"
          className="hidden 2xl:block w-16 h-7 font-mono-tabular text-xs"
        />

        <Button
          type="button"
          size="sm"
          onClick={() => submitTrade('long')}
          disabled={currentPrice === null}
          className="bg-emerald-600 hover:bg-emerald-700 text-white"
        >
          <TrendingUp className="size-3.5" aria-hidden="true" />
          <span>Long</span>
        </Button>

        <Button
          type="button"
          size="sm"
          variant="destructive"
          onClick={() => submitTrade('short')}
          disabled={currentPrice === null}
        >
          <TrendingDown className="size-3.5" aria-hidden="true" />
          <span>Short</span>
        </Button>

        <Separator orientation="vertical" className="hidden xl:block h-5 mx-0.5" />

        <div className="hidden xl:flex items-center gap-1.5 text-xs font-mono-tabular">
          <span className="text-muted-foreground">
            Eq <strong className="text-foreground">${equity.toFixed(2)}</strong>
          </span>
          <span className={unrealizedPnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
            {unrealizedPnl >= 0 ? '+' : ''}
            {unrealizedPnl.toFixed(2)}
          </span>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onExitReplay}
          aria-label="Exit bar replay mode"
          className="hover:text-destructive"
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
});
