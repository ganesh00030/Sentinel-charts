import { Clock, Star, X } from 'lucide-react';
import { BYBIT_INTERVALS, type BybitInterval } from '../../shared/types';
import { INTERVAL_LABELS } from '../lib/format';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

interface TimeframePickerModalProps {
  open: boolean;
  activeInterval: BybitInterval;
  favoriteTimeframes: BybitInterval[];
  onSelectInterval: (interval: BybitInterval) => void;
  onToggleFavoriteTimeframe: (interval: BybitInterval) => void;
  onClose: () => void;
}

const GROUPS: ReadonlyArray<{
  label: string;
  items: readonly BybitInterval[];
}> = [
  { label: 'Minutes', items: ['1', '3', '5', '15', '30'] },
  { label: 'Hours', items: ['60', '120', '240', '360', '720'] },
  { label: 'Days / Weeks / Months', items: ['D', 'W', 'M'] },
];

export function TimeframePickerModal({
  open,
  activeInterval,
  favoriteTimeframes,
  onSelectInterval,
  onToggleFavoriteTimeframe,
  onClose,
}: TimeframePickerModalProps) {
  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-label="Select chart timeframe"
        data-testid="timeframe-picker-modal"
        className="w-full sm:max-w-sm p-0 gap-0 bg-popover text-popover-foreground border-t sm:border border-border rounded-t-2xl sm:rounded-xl overflow-hidden shadow-2xl max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:right-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:max-w-full z-[70]"
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5">
          <span className="w-10 h-1 rounded-full bg-muted-foreground/30" aria-hidden="true" />
        </div>

        <div className="px-4 py-3 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Clock className="w-4 h-4 text-chart-2 shrink-0" aria-hidden="true" />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold tracking-wider uppercase text-foreground">
                  All Timeframes
                </h2>
                <Badge
                  variant="secondary"
                  className="font-mono-tabular text-[11px] h-5 px-2 bg-muted text-foreground"
                >
                  {BYBIT_INTERVALS.length}
                </Badge>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Tap star to include in mobile roller ({favoriteTimeframes.length} favorites)
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={onClose}
            aria-label="Close timeframe selector"
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </Button>
        </div>

        <div className="p-4 space-y-4">
          {GROUPS.map((group) => (
            <div key={group.label} className="space-y-2">
              <div className="text-[11px] font-medium tracking-wider uppercase text-muted-foreground">
                {group.label}
              </div>
              <div className="grid grid-cols-5 gap-2">
                {group.items.map((tf) => {
                  const selected = tf === activeInterval;
                  const isFav = favoriteTimeframes.includes(tf);
                  return (
                    <div key={tf} className="relative">
                      <Button
                        type="button"
                        variant={selected ? 'default' : 'outline'}
                        onClick={() => {
                          onSelectInterval(tf);
                          onClose();
                        }}
                        aria-pressed={selected}
                        className={`w-full h-10 rounded-lg text-xs font-mono-tabular font-bold transition-colors ${
                          selected
                            ? 'bg-primary text-primary-foreground border-primary hover:bg-primary/90 shadow-sm'
                            : 'bg-background/60 text-foreground border-border hover:bg-accent'
                        }`}
                      >
                        {INTERVAL_LABELS[tf]}
                      </Button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavoriteTimeframe(tf);
                        }}
                        aria-label={
                          isFav
                            ? `Remove ${INTERVAL_LABELS[tf]} from favorite timeframes`
                            : `Add ${INTERVAL_LABELS[tf]} to favorite timeframes`
                        }
                        title={isFav ? 'Remove from favorites' : 'Add to favorites'}
                        className={`absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full flex items-center justify-center border cursor-pointer transition-colors ${
                          isFav
                            ? 'bg-popover border-chart-2 text-chart-2'
                            : 'bg-popover border-border text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        <Star
                          className="w-2.5 h-2.5"
                          fill={isFav ? 'currentColor' : 'none'}
                          aria-hidden="true"
                        />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
