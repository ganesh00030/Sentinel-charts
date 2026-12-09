import { useEffect, useRef, useState } from 'react';

export interface PnlPulseEvaluation {
  tone: 'green' | 'red';
  favorableTick: boolean;
  adverseTick: boolean;
  pulseClass: string;
}

const PNL_TICK_EPSILON = 1e-8;

/**
 * Pure deterministic helper to evaluate live Unrealized PnL badge glow state
 * when mark/last price ticks.
 * - `favorableTick` is true when live unrealized PnL increases (`currentPnl > prevPnl + eps`),
 *   meaning price ticked upward for a Long or downward for a Short.
 * - `adverseTick` is true when live unrealized PnL decreases (`currentPnl < prevPnl - eps`).
 * - `tone` reflects whether current unrealized PnL is non-negative ('green') or negative ('red').
 */
export function evaluateLivePnlPulse(
  prevPnlUsd: number | null | undefined,
  currentPnlUsd: number,
  tickPulseActive = false
): PnlPulseEvaluation {
  const safeCurrent = Number.isFinite(currentPnlUsd) ? currentPnlUsd : 0;
  const tone: 'green' | 'red' = safeCurrent >= 0 ? 'green' : 'red';
  const hasPrev = typeof prevPnlUsd === 'number' && Number.isFinite(prevPnlUsd);
  const delta = hasPrev ? safeCurrent - prevPnlUsd : 0;
  const favorableTick = hasPrev && delta > PNL_TICK_EPSILON;
  const adverseTick = hasPrev && delta < -PNL_TICK_EPSILON;

  let pulseClass =
    tone === 'green'
      ? 'sentinel-pnl-badge sentinel-pnl-badge-green'
      : 'sentinel-pnl-badge sentinel-pnl-badge-red';

  if (tickPulseActive || favorableTick) {
    pulseClass =
      tone === 'green'
        ? 'sentinel-pnl-badge sentinel-pnl-badge-tick-green'
        : 'sentinel-pnl-badge sentinel-pnl-badge-tick-red';
  } else if (adverseTick && tone === 'red') {
    pulseClass = 'sentinel-pnl-badge sentinel-pnl-badge-tick-red';
  }

  return {
    tone,
    favorableTick,
    adverseTick,
    pulseClass,
  };
}

interface LivePnlPulseBadgeProps {
  pnlUsd: number;
  roiPct?: number | null;
  size?: 'xs' | 'sm';
  showRoi?: boolean;
  className?: string;
}

export function LivePnlPulseBadge({
  pnlUsd,
  roiPct,
  size = 'xs',
  showRoi = true,
  className = '',
}: LivePnlPulseBadgeProps) {
  const safePnl = Number.isFinite(pnlUsd) ? pnlUsd : 0;
  const prevPnlRef = useRef<number | null>(null);
  const [pulseSeq, setPulseSeq] = useState(0);
  const [tickPulseTone, setTickPulseTone] = useState<'green' | 'red' | null>(null);

  useEffect(() => {
    const prev = prevPnlRef.current;
    prevPnlRef.current = safePnl;
    if (prev === null) return;

    const delta = safePnl - prev;
    if (Math.abs(delta) <= PNL_TICK_EPSILON) return;

    const favorable = delta > PNL_TICK_EPSILON;
    // Trigger subtle pulsing glow burst when price ticks favorably (or deepens red on adverse tick)
    if (favorable || safePnl < 0) {
      const nextTone: 'green' | 'red' = safePnl >= 0 ? 'green' : 'red';
      setTickPulseTone(nextTone);
      setPulseSeq((s) => s + 1);
      const timer = window.setTimeout(() => {
        setTickPulseTone(null);
      }, 900);
      return () => window.clearTimeout(timer);
    }
  }, [safePnl]);

  const tone: 'green' | 'red' = safePnl >= 0 ? 'green' : 'red';
  const activeTickClass =
    tickPulseTone === 'green'
      ? 'sentinel-pnl-badge-tick-green'
      : tickPulseTone === 'red'
        ? 'sentinel-pnl-badge-tick-red'
        : tone === 'green'
          ? 'sentinel-pnl-badge-green'
          : 'sentinel-pnl-badge-red';

  const sizeClass =
    size === 'sm'
      ? 'text-[12px] font-bold px-2 py-0.5'
      : 'text-[11px] font-bold px-1.5 py-0.5';

  const formattedPnl = `${safePnl >= 0 ? '+' : '-'}$${Math.abs(safePnl).toFixed(2)}`;
  const hasRoi = typeof roiPct === 'number' && Number.isFinite(roiPct);
  const formattedRoi = hasRoi ? `(${roiPct >= 0 ? '+' : ''}${roiPct.toFixed(2)}%)` : null;

  return (
    <span
      key={pulseSeq > 0 && tickPulseTone ? `${tone}-${pulseSeq}` : tone}
      className={`sentinel-pnl-badge font-mono tabular-nums ${sizeClass} ${activeTickClass} ${className}`}
      data-pnl-tone={tone}
      data-pnl-tick-active={tickPulseTone ? 'true' : 'false'}
    >
      <span>{formattedPnl}</span>
      {showRoi && formattedRoi && (
        <span className="text-[10px] font-semibold opacity-90">{formattedRoi}</span>
      )}
    </span>
  );
}
