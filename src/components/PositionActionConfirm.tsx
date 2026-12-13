import { Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

export type PositionConfirmActionKind = 'be' | 'reverse' | 'close' | 'cancel';

export interface PendingPositionActionConfirm {
  key: string;
  action: PositionConfirmActionKind;
}

interface PositionActionConfirmSubBarProps {
  action: PositionConfirmActionKind;
  detail?: string;
  busy?: boolean;
  variant?: 'card' | 'inline';
  testIdPrefix?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

const ACTION_COPY: Record<
  PositionConfirmActionKind,
  { title: string; tone: 'primary' | 'danger' }
> = {
  be: { title: 'Confirm BE', tone: 'primary' },
  reverse: { title: 'Confirm Reverse', tone: 'primary' },
  close: { title: 'Confirm Close', tone: 'danger' },
  cancel: { title: 'Confirm Cancel', tone: 'danger' },
};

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
            ? 'bg-destructive/10 border-destructive/40'
            : 'bg-primary/15 border-chart-2/50'
        }`}
      >
        <span
          className={`text-[10px] font-semibold font-mono-tabular whitespace-nowrap ${
            isDanger ? 'text-destructive' : 'text-chart-1'
          }`}
        >
          {title}
          {detail ? ` ${detail}` : ''}?
        </span>
        <Button
          type="button"
          size="xs"
          variant={isDanger ? 'destructive' : 'default'}
          disabled={busy}
          data-testid={`${testIdPrefix}-${action}-yes`}
          onClick={onConfirm}
          className="h-5 px-2 text-[10px] font-bold"
        >
          <Check className="w-2.5 h-2.5" aria-hidden="true" />
          <span>{busy ? '...' : 'Yes'}</span>
        </Button>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busy}
          data-testid={`${testIdPrefix}-${action}-no`}
          onClick={onCancel}
          className="h-5 px-1.5 text-[10px] font-semibold"
        >
          <X className="w-2.5 h-2.5" aria-hidden="true" />
          <span>No</span>
        </Button>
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
          ? 'bg-destructive/10 border-destructive/40'
          : 'bg-primary/15 border-chart-2/45'
      }`}
    >
      <div className="min-w-0">
        <div
          className={`text-[11px] font-bold leading-tight truncate ${
            isDanger ? 'text-destructive' : 'text-chart-1'
          }`}
        >
          {title}?
        </div>
        {detail && (
          <div className="text-[10px] font-mono-tabular text-foreground truncate mt-0.5">
            {detail}
          </div>
        )}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <Button
          type="button"
          size="xs"
          variant={isDanger ? 'destructive' : 'default'}
          disabled={busy}
          data-testid={`${testIdPrefix}-${action}-yes`}
          onClick={onConfirm}
          className="h-7 px-3 text-[11px] font-bold"
        >
          <Check className="w-3 h-3" aria-hidden="true" />
          <span>{busy ? '...' : 'Yes'}</span>
        </Button>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busy}
          data-testid={`${testIdPrefix}-${action}-no`}
          onClick={onCancel}
          className="h-7 px-3 text-[11px] font-semibold"
        >
          <X className="w-3 h-3" aria-hidden="true" />
          <span>No</span>
        </Button>
      </div>
    </div>
  );
}
