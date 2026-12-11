import { Check, X } from 'lucide-react';

export type PositionConfirmActionKind = 'be' | 'reverse' | 'close' | 'cancel';

export interface PendingPositionActionConfirm {
  key: string;
  action: PositionConfirmActionKind;
}

interface PositionActionConfirmSubBarProps {
  action: PositionConfirmActionKind;
  /** Short target label (e.g. "SL @ 50,486.82", "BTCUSDT", or "Close Mkt") */
  detail?: string;
  busy?: boolean;
  variant?: 'card' | 'inline';
  testIdPrefix?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

const ACTION_COPY: Record<
  PositionConfirmActionKind,
  { title: string; tone: 'cyan' | 'danger' }
> = {
  be: { title: 'Confirm BE', tone: 'cyan' },
  reverse: { title: 'Confirm Reverse', tone: 'cyan' },
  close: { title: 'Confirm Close', tone: 'danger' },
  cancel: { title: 'Confirm Cancel', tone: 'danger' },
};

/**
 * Inline Yes/No confirmation sub-buttons for sensitive position actions (BE, Reverse, Close).
 * Renders as a touch-friendly sub-bar beneath mobile position cards or compact inline pills in desktop tables.
 */
export function PositionActionConfirmSubBar({
  action,
  detail,
  busy = false,
  variant = 'card',
  testIdPrefix = 'position-action-confirm',
  onConfirm,
  onCancel,
}: PositionActionConfirmSubBarProps) {
  const { title, tone } = ACTION_COPY[action];
  const isDanger = tone === 'danger';

  if (variant === 'inline') {
    return (
      <div
        role="group"
        aria-label={`${title}${detail ? ` ${detail}` : ''}`}
        data-testid={`${testIdPrefix}-${action}`}
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border ${
          isDanger
            ? 'bg-[#ff4d6d]/10 border-[#ff4d6d]/40'
            : 'bg-[#00e0ff]/10 border-[#00e0ff]/40'
        }`}
      >
        <span
          className={`text-[10px] font-semibold font-mono-tabular whitespace-nowrap ${
            isDanger ? 'text-[#ff8da1]' : 'text-[#7ceeff]'
          }`}
        >
          {title}
          {detail ? ` ${detail}` : ''}?
        </span>
        <button
          type="button"
          disabled={busy}
          data-testid={`${testIdPrefix}-${action}-yes`}
          onClick={onConfirm}
          className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
            isDanger
              ? 'bg-[#ff4d6d] text-white hover:bg-[#ff3358]'
              : 'bg-[#00e0ff] text-[#04060d] hover:bg-[#38e8ff]'
          }`}
        >
          <Check className="w-2.5 h-2.5" aria-hidden="true" />
          <span>{busy ? '...' : 'Yes'}</span>
        </button>
        <button
          type="button"
          disabled={busy}
          data-testid={`${testIdPrefix}-${action}-no`}
          onClick={onCancel}
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#142038] border border-[rgba(110,150,215,0.28)] text-[#cbd5e1] hover:text-white text-[10px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
        >
          <X className="w-2.5 h-2.5" aria-hidden="true" />
          <span>No</span>
        </button>
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label={`${title}${detail ? ` ${detail}` : ''}`}
      data-testid={`${testIdPrefix}-${action}`}
      className={`mt-1.5 px-2.5 py-2 rounded-lg border flex items-center justify-between gap-2 ${
        isDanger
          ? 'bg-[#ff4d6d]/10 border-[#ff4d6d]/38'
          : 'bg-[#00e0ff]/8 border-[#00e0ff]/35'
      }`}
    >
      <div className="min-w-0">
        <div
          className={`text-[11px] font-bold leading-tight truncate ${
            isDanger ? 'text-[#ff8da1]' : 'text-[#00e0ff]'
          }`}
        >
          {title}?
        </div>
        {detail && (
          <div className="text-[10px] font-mono-tabular text-[#cbd5e1] truncate mt-0.5">
            {detail}
          </div>
        )}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          disabled={busy}
          data-testid={`${testIdPrefix}-${action}-yes`}
          onClick={onConfirm}
          className={`inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
            isDanger
              ? 'bg-[#ff4d6d] text-white hover:bg-[#ff3358]'
              : 'bg-[#00e0ff] text-[#04060d] hover:bg-[#38e8ff]'
          }`}
        >
          <Check className="w-3 h-3" aria-hidden="true" />
          <span>{busy ? '...' : 'Yes'}</span>
        </button>
        <button
          type="button"
          disabled={busy}
          data-testid={`${testIdPrefix}-${action}-no`}
          onClick={onCancel}
          className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-md bg-[#121c33] border border-[rgba(110,150,215,0.28)] text-[#cbd5e1] hover:text-white text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
        >
          <X className="w-3 h-3" aria-hidden="true" />
          <span>No</span>
        </button>
      </div>
    </div>
  );
}
