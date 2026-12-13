import { useEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import type { BybitInterval } from '../../shared/types';
import { parseQuickIntervalInput } from '../lib/intervalParser';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

interface IntervalQuickInputModalProps {
  open: boolean;
  initialValue: string;
  onCommitInterval: (interval: BybitInterval) => void;
  onClose: () => void;
}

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

  const parsed = parseQuickIntervalInput(value);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (parsed) {
      onCommitInterval(parsed.interval);
      onClose();
    }
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-labelledby="change-interval-title"
        data-testid="interval-quick-modal"
        className="w-[280px] sm:max-w-[280px] bg-popover text-popover-foreground border border-border rounded-xl shadow-2xl px-6 py-5 gap-0"
      >
        <form onSubmit={handleSubmit} className="text-center space-y-3">
          <div className="inline-flex items-center justify-center gap-1.5">
            <h2
              id="change-interval-title"
              className="text-base font-bold text-foreground tracking-tight"
            >
              Change interval
            </h2>
            <span
              title="Supported: 1, 3, 5, 15, 30, 60 (1h), 120 (2h), 240 (4h), 360 (6h), 720 (12h), 1D, 1W, 1M"
              className="text-muted-foreground hover:text-foreground cursor-help"
            >
              <Info className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>

          <Input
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
            className="h-10 bg-background border-2 border-chart-2 rounded-lg px-3 py-2 text-center font-mono-tabular text-base font-semibold text-foreground"
          />

          <div className="min-h-[18px] text-xs font-medium">
            {parsed ? (
              <span className="text-muted-foreground">{parsed.displayLabel}</span>
            ) : (
              <span className="text-destructive">
                Try 1, 3, 5, 15, 30, 60, 240, 1D, 1W, 1M
              </span>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
