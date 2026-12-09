import { useEffect, useRef } from 'react';
import { Clock, Star, X } from 'lucide-react';
import { BYBIT_INTERVALS, type BybitInterval } from '../../shared/types';
import { INTERVAL_LABELS } from '../lib/format';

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
  const backdropPointerDownRef = useRef(false);

  useEffect(() => {
    backdropPointerDownRef.current = false;
  }, [open]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Select chart timeframe"
      data-testid="timeframe-picker-modal"
      onPointerDown={(e) => {
        backdropPointerDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const shouldClose = e.target === e.currentTarget && backdropPointerDownRef.current;
        backdropPointerDownRef.current = false;
        if (shouldClose) onClose();
      }}
      className="fixed inset-0 z-[70] bg-black/75 flex items-end sm:items-center justify-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-sm bg-[#0d1118] border-t sm:border border-[#1e293b] rounded-t-2xl sm:rounded-xl overflow-hidden shadow-2xl"
      >
        <div className="px-4 py-3 border-b border-[#1a2232] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#10b981]" aria-hidden="true" />
            <div>
              <h2 className="font-sentinel text-sm font-bold tracking-wider uppercase text-[#f1f5f9]">
                All Timeframes ({BYBIT_INTERVALS.length})
              </h2>
              <p className="text-[10px] text-[#64748b]">
                Tap star to include in mobile roller ({favoriteTimeframes.length} favorites)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close timeframe selector"
            className="p-1 text-[#8b96a8] hover:text-[#f1f5f9] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {GROUPS.map((group) => (
            <div key={group.label} className="space-y-2">
              <div className="text-[10px] font-semibold tracking-wider uppercase text-[#64748b]">
                {group.label}
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {group.items.map((tf) => {
                  const selected = tf === activeInterval;
                  const isFav = favoriteTimeframes.includes(tf);
                  return (
                    <div key={tf} className="relative">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectInterval(tf);
                          onClose();
                        }}
                        aria-pressed={selected}
                        className={`w-full py-2.5 rounded-lg text-xs font-mono-tabular font-bold border transition-colors cursor-pointer ${
                          selected
                            ? 'bg-[#10b981] text-[#07090e] border-[#10b981]'
                            : 'bg-[#07090e] text-[#cbd5e1] border-[#1e293b] hover:border-[#10b981]/60 hover:text-[#f1f5f9]'
                        }`}
                      >
                        {INTERVAL_LABELS[tf]}
                      </button>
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
                        className={`absolute -top-1 -right-1 w-4 h-4 rounded-full flex items-center justify-center border cursor-pointer transition-colors ${
                          isFav
                            ? 'bg-[#0d1118] border-[#00e0ff]/70 text-[#00e0ff]'
                            : 'bg-[#0d1118] border-[#1e293b] text-[#475569] hover:text-[#cbd5e1]'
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
      </div>
    </div>
  );
}
