import { useEffect, useRef } from 'react';
import { triggerHaptic } from '../lib/nativeBridge';

export interface WheelItem<T extends string> {
  value: T;
  label: string;
}

interface VerticalWheelPickerProps<T extends string> {
  ariaLabel: string;
  items: ReadonlyArray<WheelItem<T>>;
  value: T;
  onChange: (next: T) => void;
  onTapActive?: () => void;
  widthClass?: string;
}

const ITEM_HEIGHT = 18;

/**
 * TradingView-style vertical rollable drum picker for mobile USDT pairs & timeframes.
 * Shows faded previous/next items above and below the active centered item.
 * Supports touch swipe-scroll with snap, mouse wheel rolling, and tap-active-to-open-modal.
 */
export function VerticalWheelPicker<T extends string>({
  ariaLabel,
  items,
  value,
  onChange,
  onTapActive,
  widthClass = 'w-28',
}: VerticalWheelPickerProps<T>) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isProgrammaticRef = useRef(false);

  const activeIndex = Math.max(
    0,
    items.findIndex((i) => i.value === value)
  );

  // Keep scroll position aligned when value changes externally (e.g., symbol search or watchlist click)
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const targetTop = activeIndex * ITEM_HEIGHT;
    if (Math.abs(el.scrollTop - targetTop) > 2) {
      isProgrammaticRef.current = true;
      el.scrollTo({ top: targetTop, behavior: 'smooth' });
      const t = setTimeout(() => {
        isProgrammaticRef.current = false;
      }, 220);
      return () => clearTimeout(t);
    }
  }, [activeIndex]);

  const commitIndex = (idx: number) => {
    const clamped = Math.max(0, Math.min(items.length - 1, idx));
    const item = items[clamped];
    if (item && item.value !== value) {
      void triggerHaptic('light');
      onChange(item.value);
    }
  };

  const handleScroll = () => {
    if (isProgrammaticRef.current) return;
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
    settleTimerRef.current = setTimeout(() => {
      const el = scrollerRef.current;
      if (!el) return;
      const idx = Math.round(el.scrollTop / ITEM_HEIGHT);
      commitIndex(idx);
    }, 90);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? 1 : -1;
    const nextIdx = Math.max(0, Math.min(items.length - 1, activeIndex + delta));
    const el = scrollerRef.current;
    if (el) {
      el.scrollTo({ top: nextIdx * ITEM_HEIGHT, behavior: 'smooth' });
    }
    commitIndex(nextIdx);
  };

  return (
    <div
      className={`relative h-[44px] ${widthClass} overflow-hidden select-none shrink-0`}
      aria-label={ariaLabel}
    >
      {/* Top & bottom obsidian-navy fade masks matching the SMC Sentinel HUD bar */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-3.5 bg-gradient-to-b from-[#090f1e] via-[#090f1e]/85 to-transparent z-10"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-3.5 bg-gradient-to-t from-[#090f1e] via-[#090f1e]/85 to-transparent z-10"
      />

      {/* Scrollable snap drum */}
      <div
        ref={scrollerRef}
        role="listbox"
        aria-label={ariaLabel}
        onScroll={handleScroll}
        onWheel={handleWheel}
        className="h-full overflow-y-auto snap-y snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{ paddingTop: 13, paddingBottom: 13 }}
      >
        {items.map((item, idx) => {
          const isSelected = idx === activeIndex;
          return (
            <button
              key={item.value}
              type="button"
              role="option"
              aria-selected={isSelected}
              onClick={() => {
                if (isSelected && onTapActive) {
                  void triggerHaptic('light');
                  onTapActive();
                  return;
                }
                const el = scrollerRef.current;
                if (el) el.scrollTo({ top: idx * ITEM_HEIGHT, behavior: 'smooth' });
                commitIndex(idx);
              }}
              style={{ height: ITEM_HEIGHT }}
              className={`w-full snap-center flex items-center text-left px-1 font-sentinel tracking-wide transition-colors cursor-pointer whitespace-nowrap truncate ${
                isSelected
                  ? 'text-[13px] font-bold text-[#00e0ff]'
                  : 'text-[11px] font-medium text-[#64779a] hover:text-[#93a7c8]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
