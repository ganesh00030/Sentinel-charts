import { useEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import type { BybitInterval } from '../../shared/types';
import { parseQuickIntervalInput } from '../lib/intervalParser';

interface IntervalQuickInputModalProps {
  open: boolean;
  initialValue: string;
  onCommitInterval: (interval: BybitInterval) => void;
  onClose: () => void;
}

/**
 * TradingView-style "Change interval" floating modal triggered when typing digits (0-9)
 * on the desktop home chart view.
 */
export function IntervalQuickInputModal({
  open,
  initialValue,
  onCommitInterval,
  onClose,
}: IntervalQuickInputModalProps) {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setValue(initialValue);
      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    }
  }, [open, initialValue]);

  if (!open) return null;

  const parsed = parseQuickIntervalInput(value);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (parsed) {
      onCommitInterval(parsed.interval);
      onClose();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="change-interval-title"
      data-testid="interval-quick-modal"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-[270px] bg-[#14171f] border border-[#2a2e39] rounded-xl shadow-2xl px-6 py-5 text-center space-y-3"
      >
        <div className="inline-flex items-center justify-center gap-1.5">
          <h2
            id="change-interval-title"
            className="text-base font-bold text-[#e2e8f0] tracking-tight"
          >
            Change interval
          </h2>
          <span
            title="Supported: 1, 3, 5, 15, 30, 60 (1h), 120 (2h), 240 (4h), 360 (6h), 720 (12h), 1D, 1W, 1M"
            className="text-[#787b86] hover:text-[#cbd5e1] cursor-help"
          >
            <Info className="w-4 h-4" aria-hidden="true" />
          </span>
        </div>

        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              onClose();
            }
          }}
          aria-label="Enter chart timeframe interval"
          placeholder="15, 60, 4h, 1D..."
          className="w-full bg-[#0d1017] border-2 border-[#2962ff] rounded-lg px-3 py-2 text-center font-mono-tabular text-base font-semibold text-[#f8fafc] focus:outline-none"
        />

        <div className="min-h-[18px] text-xs font-medium">
          {parsed ? (
            <span className="text-[#94a3b8]">{parsed.displayLabel}</span>
          ) : (
            <span className="text-[#f43f5e]">
              Try 1, 3, 5, 15, 30, 60, 240, 1D, 1W, 1M
            </span>
          )}
        </div>
      </form>
    </div>
  );
}
