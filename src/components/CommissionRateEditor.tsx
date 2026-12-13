import { useEffect, useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import {
  COMMISSION_PRESETS_PCT,
  COMMISSION_RATE_EVENT,
  COMMISSION_RATE_STORAGE_KEY,
  formatCommissionRatePct,
  loadCommissionRatePct,
  sanitizeCommissionRatePct,
  saveCommissionRatePct,
} from '../lib/positionFees';

export function useCommissionRatePct(): [number, (nextPct: number) => void] {
  const [ratePct, setRatePct] = useState<number>(() => loadCommissionRatePct());

  useEffect(() => {
    const onCustomEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<number>).detail;
      if (typeof detail === 'number' && Number.isFinite(detail)) {
        setRatePct(sanitizeCommissionRatePct(detail));
      }
    };
    const onStorage = (evt: StorageEvent) => {
      if (evt.key === COMMISSION_RATE_STORAGE_KEY) {
        setRatePct(loadCommissionRatePct());
      }
    };
    window.addEventListener(COMMISSION_RATE_EVENT, onCustomEvent);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(COMMISSION_RATE_EVENT, onCustomEvent);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const updateRate = (nextPct: number) => {
    const saved = saveCommissionRatePct(nextPct);
    setRatePct(saved);
  };

  return [ratePct, updateRate];
}

interface CommissionRateEditorProps {
  ratePct: number;
  onChange: (nextPct: number) => void;
  compact?: boolean;
  testIdPrefix?: string;
}

export function CommissionRateEditor({
  ratePct,
  onChange,
  compact = false,
  testIdPrefix = 'commission-rate',
}: CommissionRateEditorProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(ratePct));

  useEffect(() => {
    if (!editing) {
      setDraft(String(ratePct));
    }
  }, [ratePct, editing]);

  const commitDraft = () => {
    const raw = draft.trim();
    const parsed = raw === '' ? 0 : Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) {
      onChange(sanitizeCommissionRatePct(parsed));
    }
    setEditing(false);
  };

  if (!editing) {
    return (
      <button
        type="button"
        data-testid={`${testIdPrefix}-trigger`}
        onClick={() => {
          setDraft(String(ratePct));
          setEditing(true);
        }}
        title="Edit per-side commission % used to calculate position fees & Breakeven (BE)"
        aria-label={`Commission rate ${formatCommissionRatePct(ratePct)}. Click to edit.`}
        className={`inline-flex items-center gap-1 rounded-md border border-border bg-card hover:border-chart-2/60 text-muted-foreground hover:text-chart-1 font-mono-tabular transition-colors cursor-pointer shrink-0 ${
          compact ? 'px-2 py-0.5 text-[10.5px]' : 'px-2 py-1 text-[11px]'
        }`}
      >
        <span className="text-muted-foreground">Comm</span>
        <strong className="text-chart-1">{formatCommissionRatePct(ratePct)}</strong>
        <Pencil className="w-2.5 h-2.5 opacity-80" aria-hidden="true" />
      </button>
    );
  }

  return (
    <div
      data-testid={`${testIdPrefix}-editor`}
      className="inline-flex flex-wrap items-center gap-1 rounded-md border border-chart-2/60 bg-background px-1.5 py-0.5 font-mono-tabular"
    >
      <span className="text-[10px] text-muted-foreground">Comm</span>
      <input
        type="number"
        step="0.005"
        min="0"
        max="2"
        autoFocus
        data-testid={`${testIdPrefix}-input`}
        aria-label="Commission rate percent per side"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commitDraft();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setEditing(false);
          }
        }}
        className="w-14 bg-card border border-input focus:border-chart-2 rounded px-1 py-0.5 text-right text-[11px] text-chart-1 focus:outline-none"
      />
      <span className="text-[10px] text-muted-foreground">%</span>
      <div className="inline-flex items-center gap-0.5">
        {COMMISSION_PRESETS_PCT.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => {
              onChange(preset);
              setEditing(false);
            }}
            className={`px-1 py-0.5 rounded text-[9.5px] cursor-pointer transition-colors ${
              Math.abs(ratePct - preset) < 1e-6
                ? 'bg-primary/25 text-chart-1'
                : 'bg-muted text-muted-foreground hover:text-foreground'
            }`}
          >
            {preset}%
          </button>
        ))}
      </div>
      <button
        type="button"
        data-testid={`${testIdPrefix}-save`}
        onClick={commitDraft}
        aria-label="Save commission rate"
        className="p-0.5 rounded bg-primary text-primary-foreground hover:bg-primary/90 cursor-pointer"
      >
        <Check className="w-3 h-3" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={() => setEditing(false)}
        aria-label="Cancel editing commission rate"
        className="p-0.5 rounded text-muted-foreground hover:text-foreground cursor-pointer"
      >
        <X className="w-3 h-3" aria-hidden="true" />
      </button>
    </div>
  );
}
