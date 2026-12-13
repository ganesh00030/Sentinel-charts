import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { computeWheelDrumSlots, wrapWheelIndex } from '../lib/mobileWheel';
import { triggerScrollTickHaptic } from '../lib/nativeBridge';

export interface WheelItem<T extends string> {
  value: T;
  /** Compact label rendered in the bottom roller bar trigger (e.g. "BTCUSDT", "4H") */
  label: string;
  /** Expanded label rendered inside the floating 3D scroll drum (e.g. "BNBUSDT", "4 hours") */
  overlayLabel?: string;
}

interface VerticalWheelPickerProps<T extends string> {
  ariaLabel: string;
  items: ReadonlyArray<WheelItem<T>>;
  value: T;
  onChange: (next: T) => void;
  onTapActive?: () => void;
  widthClass?: string;
  /** Visual variant for the bottom trigger tile and floating 3D drum */
  variant?: 'pair' | 'timeframe';
  /** Fallback display label in the bottom bar when current value is outside the filtered wheel list */
  triggerLabel?: string;
  /** Wrap around smoothly when list has at least 3 items */
  loop?: boolean;
}

const DRAG_ACTIVATION_PX = 6;
const PIXELS_PER_STEP = 26;
const WHEEL_STEP_PX = 24;
const RELEASE_DISMISS_MS = 160;
const WHEEL_IDLE_DISMISS_MS = 520;
const POST_DRAG_CLICK_SUPPRESS_MS = 400;

/**
 * Mobile touch-scrub + wheel 3D drum picker.
 * Renders a compact SENTINEL-themed bottom-bar trigger that spawns a centered floating
 * frosted-glass 3D cylindrical scroll drum over the chart while dragging/scrolling,
 * and opens the full search/picker modal on short tap.
 */
export function VerticalWheelPicker<T extends string>({
  ariaLabel,
  items,
  value,
  onChange,
  onTapActive,
  widthClass,
  variant = 'pair',
  triggerLabel,
  loop = true,
}: VerticalWheelPickerProps<T>) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const latestItemsRef = useRef(items);
  latestItemsRef.current = items;
  const latestValueRef = useRef(value);
  latestValueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Freeze wheel item list while actively scrubbing so live ticker sorting never jumps under finger
  const isInteractingRef = useRef(false);
  const [renderedItems, setRenderedItems] = useState<ReadonlyArray<WheelItem<T>>>(items);
  useEffect(() => {
    if (!isInteractingRef.current) {
      setRenderedItems(items);
    }
  }, [items]);

  const activeIdx = useMemo(() => {
    const found = renderedItems.findIndex((i) => i.value === value);
    return found >= 0 ? found : 0;
  }, [renderedItems, value]);

  const [overlayOpen, setOverlayOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [fractionalIndex, setFractionalIndex] = useState<number>(activeIdx);

  const overlayOpenRef = useRef(overlayOpen);
  overlayOpenRef.current = overlayOpen;
  const renderedItemsRef = useRef(renderedItems);
  renderedItemsRef.current = renderedItems;

  const currentFractionRef = useRef<number>(activeIdx);

  // Sync fractional index when external value changes while idle
  useEffect(() => {
    if (!isInteractingRef.current && !overlayOpen) {
      currentFractionRef.current = activeIdx;
      setFractionalIndex(activeIdx);
    }
  }, [activeIdx, overlayOpen]);

  const pointerIdRef = useRef<number | null>(null);
  const dragStartYRef = useRef(0);
  const dragStartIndexRef = useRef(0);
  const didDragRef = useRef(false);
  const suppressNextClickRef = useRef(false);
  const suppressClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastDetentRef = useRef(activeIdx);
  const pendingFractionRef = useRef<number | null>(null);
  const wheelAccumRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const windowListenersCleanupRef = useRef<(() => void) | null>(null);

  const clearSuppressClickTimer = useCallback(() => {
    if (suppressClickTimerRef.current !== null) {
      clearTimeout(suppressClickTimerRef.current);
      suppressClickTimerRef.current = null;
    }
  }, []);

  const clearDismissTimer = useCallback(() => {
    if (dismissTimerRef.current !== null) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
  }, []);

  const finishInteractionLater = useCallback(
    (delayMs: number) => {
      clearDismissTimer();
      dismissTimerRef.current = setTimeout(() => {
        dismissTimerRef.current = null;
        isInteractingRef.current = false;
        wheelAccumRef.current = 0;
        setOverlayOpen(false);
        setIsDragging(false);
        setRenderedItems(latestItemsRef.current);
      }, delayMs);
    },
    [clearDismissTimer]
  );

  useEffect(() => {
    return () => {
      windowListenersCleanupRef.current?.();
      windowListenersCleanupRef.current = null;
      clearDismissTimer();
      clearSuppressClickTimer();
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, [clearDismissTimer, clearSuppressClickTimer]);

  const shouldLoop = loop && renderedItems.length >= 3;

  const commitSnappedIndex = useCallback(
    (rawIdx: number, sourceList: ReadonlyArray<WheelItem<T>>) => {
      if (sourceList.length === 0) return;
      const wrapped = wrapWheelIndex(rawIdx, sourceList.length, loop && sourceList.length >= 3);
      const chosen = sourceList[wrapped];
      if (chosen && chosen.value !== latestValueRef.current) {
        onChangeRef.current(chosen.value);
      }
    },
    [loop]
  );

  // Non-passive wheel & touchmove listeners so rolling never scrolls background containers or triggers browser pan
  useEffect(() => {
    const el = triggerRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      const list = isInteractingRef.current ? renderedItemsRef.current : latestItemsRef.current;
      if (list.length === 0) return;
      e.preventDefault();
      e.stopPropagation();

      clearDismissTimer();
      if (!isInteractingRef.current) {
        isInteractingRef.current = true;
        setRenderedItems(list);
      }

      // Accumulate small trackpad deltas while stepping 1-for-1 on discrete mouse-wheel notches
      const rawDelta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (rawDelta === 0) return;
      wheelAccumRef.current += rawDelta;

      let steps = 0;
      if (Math.abs(rawDelta) >= WHEEL_STEP_PX) {
        steps = rawDelta > 0 ? 1 : -1;
        wheelAccumRef.current = 0;
      } else if (Math.abs(wheelAccumRef.current) >= WHEEL_STEP_PX) {
        steps = wheelAccumRef.current > 0 ? 1 : -1;
        wheelAccumRef.current = 0;
      }

      const canLoop = loop && list.length >= 3;
      const isCurrentlyOpen = overlayOpenRef.current;
      const currentStart = isCurrentlyOpen
        ? lastDetentRef.current
        : Math.max(
            0,
            list.findIndex((i) => i.value === latestValueRef.current)
          );

      if (steps !== 0) {
        const nextRaw = currentStart + steps;
        const nextIdx = wrapWheelIndex(nextRaw, list.length, canLoop);
        if (nextIdx !== lastDetentRef.current || !isCurrentlyOpen) {
          if (nextIdx !== lastDetentRef.current) {
            void triggerScrollTickHaptic();
          }
          lastDetentRef.current = nextIdx;
          currentFractionRef.current = nextIdx;
          setFractionalIndex(nextIdx);
          setOverlayOpen(true);
          commitSnappedIndex(nextIdx, list);
        } else {
          setOverlayOpen(true);
        }
      } else if (!isCurrentlyOpen) {
        lastDetentRef.current = currentStart;
        currentFractionRef.current = currentStart;
        setFractionalIndex(currentStart);
        setOverlayOpen(true);
      }

      finishInteractionLater(WHEEL_IDLE_DISMISS_MS);
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (pointerIdRef.current !== null || didDragRef.current) {
        if (e.cancelable) {
          e.preventDefault();
        }
      }
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    el.addEventListener('touchmove', handleTouchMove, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
      el.removeEventListener('touchmove', handleTouchMove);
    };
  }, [clearDismissTimer, commitSnappedIndex, finishInteractionLater, loop]);

  const applyPointerMove = useCallback(
    (clientY: number, pointerId: number) => {
      if (pointerIdRef.current !== pointerId) return;
      const deltaY = dragStartYRef.current - clientY; // Drag finger UP -> advance forward through list

      if (!didDragRef.current) {
        if (Math.abs(deltaY) < DRAG_ACTIVATION_PX) return;
        didDragRef.current = true;
        isInteractingRef.current = true;
        setRenderedItems(latestItemsRef.current);
        setIsDragging(true);
        setOverlayOpen(true);
        const btn = triggerRef.current;
        if (btn) {
          try {
            if (!btn.hasPointerCapture(pointerId)) {
              btn.setPointerCapture(pointerId);
            }
          } catch {
            // Ignore synthetic pointer capture rejections in non-browser tests
          }
        }
      }

      const list = renderedItemsRef.current.length > 0 ? renderedItemsRef.current : latestItemsRef.current;
      if (list.length === 0) return;

      const rawFraction = dragStartIndexRef.current + deltaY / PIXELS_PER_STEP;
      const canLoop = loop && list.length >= 3;
      const nextFraction = canLoop
        ? rawFraction
        : Math.max(0, Math.min(list.length - 1, rawFraction));

      currentFractionRef.current = nextFraction;

      const roundedDetent = wrapWheelIndex(Math.round(nextFraction), list.length, canLoop);
      if (roundedDetent !== lastDetentRef.current) {
        lastDetentRef.current = roundedDetent;
        void triggerScrollTickHaptic();
      }

      pendingFractionRef.current = nextFraction;
      if (rafRef.current === null) {
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          if (pendingFractionRef.current !== null) {
            setFractionalIndex(pendingFractionRef.current);
            pendingFractionRef.current = null;
          }
        });
      }
    },
    [loop]
  );

  const finishPointerDrag = useCallback(
    (pointerId: number, cancelled: boolean) => {
      if (pointerIdRef.current !== pointerId) return;
      pointerIdRef.current = null;

      windowListenersCleanupRef.current?.();
      windowListenersCleanupRef.current = null;

      const btn = triggerRef.current;
      if (btn) {
        try {
          if (btn.hasPointerCapture(pointerId)) {
            btn.releasePointerCapture(pointerId);
          }
        } catch {
          // Ignore if pointer already released
        }
      }

      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }

      if (!didDragRef.current) {
        // Short taps fire cleanly via onClick so newly opened modals never receive a trailing ghost click.
        return;
      }

      // Suppress any trailing click emitted right after finishing a vertical scrub drag
      suppressNextClickRef.current = true;
      clearSuppressClickTimer();
      suppressClickTimerRef.current = setTimeout(() => {
        suppressNextClickRef.current = false;
        suppressClickTimerRef.current = null;
      }, POST_DRAG_CLICK_SUPPRESS_MS);

      const finalFraction = pendingFractionRef.current ?? currentFractionRef.current;
      pendingFractionRef.current = null;
      const list = renderedItemsRef.current.length > 0 ? renderedItemsRef.current : latestItemsRef.current;
      const canLoop = loop && list.length >= 3;
      const snapped = wrapWheelIndex(Math.round(finalFraction), list.length, canLoop);

      currentFractionRef.current = snapped;
      setFractionalIndex(snapped);
      setIsDragging(false);

      if (!cancelled) {
        commitSnappedIndex(snapped, list);
      }
      finishInteractionLater(RELEASE_DISMISS_MS);
    },
    [clearSuppressClickTimer, commitSnappedIndex, finishInteractionLater, loop]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    clearDismissTimer();
    clearSuppressClickTimer();
    windowListenersCleanupRef.current?.();
    windowListenersCleanupRef.current = null;
    suppressNextClickRef.current = false;

    const list = latestItemsRef.current;
    const foundIdx = list.findIndex((i) => i.value === value);
    const startIdx = foundIdx >= 0 ? foundIdx : 0;

    pointerIdRef.current = e.pointerId;
    dragStartYRef.current = e.clientY;
    dragStartIndexRef.current = startIdx;
    currentFractionRef.current = startIdx;
    lastDetentRef.current = startIdx;
    didDragRef.current = false;

    const onWindowPointerMove = (ev: PointerEvent) => {
      applyPointerMove(ev.clientY, ev.pointerId);
    };
    const onWindowPointerUp = (ev: PointerEvent) => {
      finishPointerDrag(ev.pointerId, false);
    };
    const onWindowPointerCancel = (ev: PointerEvent) => {
      finishPointerDrag(ev.pointerId, true);
    };

    window.addEventListener('pointermove', onWindowPointerMove, { passive: true });
    window.addEventListener('pointerup', onWindowPointerUp, { passive: true });
    window.addEventListener('pointercancel', onWindowPointerCancel, { passive: true });
    windowListenersCleanupRef.current = () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    applyPointerMove(e.clientY, e.pointerId);
  };

  const releaseDrag = (e: React.PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    finishPointerDrag(e.pointerId, cancelled);
  };

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      clearSuppressClickTimer();
      e.preventDefault();
      return;
    }
    if (onTapActive) {
      onTapActive();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      if (onTapActive) {
        e.preventDefault();
        onTapActive();
      }
      return;
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const list = latestItemsRef.current;
    if (list.length === 0) return;

    clearDismissTimer();
    isInteractingRef.current = true;
    setRenderedItems(list);

    const step = e.key === 'ArrowDown' ? 1 : -1;
    const canLoop = loop && list.length >= 3;
    const base = overlayOpenRef.current
      ? lastDetentRef.current
      : Math.max(
          0,
          list.findIndex((i) => i.value === value)
        );
    const nextIdx = wrapWheelIndex(base + step, list.length, canLoop);

    lastDetentRef.current = nextIdx;
    currentFractionRef.current = nextIdx;
    setFractionalIndex(nextIdx);
    setOverlayOpen(true);
    void triggerScrollTickHaptic();
    commitSnappedIndex(nextIdx, list);
    finishInteractionLater(WHEEL_IDLE_DISMISS_MS);
  };

  const drumSlots = useMemo(
    () => (overlayOpen ? computeWheelDrumSlots(renderedItems, fractionalIndex, shouldLoop, 3) : []),
    [overlayOpen, renderedItems, fractionalIndex, shouldLoop]
  );

  // Live preview item shown in bottom trigger while actively scrubbing
  const previewItem = useMemo(() => {
    if (renderedItems.length === 0) return null;
    if (overlayOpen) {
      const idx = wrapWheelIndex(Math.round(fractionalIndex), renderedItems.length, shouldLoop);
      return renderedItems[idx] ?? null;
    }
    return renderedItems.find((i) => i.value === value) ?? null;
  }, [renderedItems, overlayOpen, fractionalIndex, shouldLoop, value]);

  const displayedLabel = previewItem?.label ?? triggerLabel ?? value;

  const isPair = variant === 'pair';
  const defaultWidth = isPair ? 'min-w-[76px] max-w-[98px]' : 'w-[48px]';

  const floatingOverlay =
    overlayOpen && drumSlots.length > 0 && typeof document !== 'undefined'
      ? createPortal(
          <div
            data-testid={isPair ? 'mobile-pair-wheel-overlay' : 'mobile-timeframe-wheel-overlay'}
            aria-hidden="true"
            className="fixed inset-0 z-[80] pointer-events-none flex items-center justify-center select-none"
          >
            <div
              className={`relative h-[176px] ${
                isPair ? 'w-[168px]' : 'w-[158px]'
              } rounded-[16px] bg-popover/35 backdrop-blur-xl border border-chart-2/30 shadow-[0_18px_46px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.14),inset_0_-1px_0_rgba(129,140,248,0.14)] overflow-hidden`}
              style={{ perspective: '420px' }}
            >
              {/* Soft inner glass sheen */}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-white/[0.06] via-transparent to-chart-2/[0.06]" />

              {/* Vertically masked 3D slot container so edges fade cleanly without dark opaque bars */}
              <div
                className="relative h-full w-full"
                style={{
                  maskImage:
                    'linear-gradient(to bottom, transparent 0%, black 18%, black 82%, transparent 100%)',
                  WebkitMaskImage:
                    'linear-gradient(to bottom, transparent 0%, black 18%, black 82%, transparent 100%)',
                }}
              >
                {drumSlots.map((slot) => {
                  const rowLabel = slot.item.overlayLabel ?? slot.item.label;
                  return (
                    <div
                      key={`${slot.slotOffset}-${slot.item.value}`}
                      className="absolute left-5 right-3.5 top-1/2 flex items-center will-change-transform"
                      style={{
                        transform: `translate3d(0, calc(-50% + ${slot.translateY.toFixed(1)}px), 0) rotateX(${slot.rotateX.toFixed(1)}deg) scale(${slot.scale.toFixed(3)})`,
                        transformOrigin: 'left center',
                        opacity: Number(slot.opacity.toFixed(3)),
                        transition: isDragging
                          ? 'none'
                          : 'transform 120ms ease-out, opacity 120ms ease-out',
                      }}
                    >
                      <span
                        className={`truncate font-sans tracking-wide leading-none text-[17px] ${
                          slot.isCenter
                            ? 'font-bold text-chart-1 drop-shadow-[0_0_10px_rgba(129,140,248,0.45)]'
                            : 'font-medium text-foreground'
                        }`}
                      >
                        {rowLabel}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="spinbutton"
        aria-label={ariaLabel}
        aria-valuetext={previewItem?.overlayLabel ?? displayedLabel}
        data-testid={isPair ? 'mobile-pair-wheel-trigger' : 'mobile-timeframe-wheel-trigger'}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => releaseDrag(e, false)}
        onPointerCancel={(e) => releaseDrag(e, true)}
        onClick={handleClick}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={handleKeyDown}
        style={{ touchAction: 'none' }}
        className={`relative h-[28px] ${widthClass ?? defaultWidth} shrink-0 rounded-md touch-none select-none cursor-ns-resize flex items-center justify-center transition-colors ${
          isPair
            ? overlayOpen
              ? 'bg-chart-2/18 ring-1 ring-chart-2/45 px-1.5 text-chart-1'
              : 'bg-transparent hover:bg-accent/70 px-1 text-foreground'
            : overlayOpen
              ? 'bg-chart-2/20 ring-1 ring-chart-2/50 px-1.5 text-chart-1'
              : 'bg-secondary/80 hover:bg-accent px-1.5 text-chart-1'
        }`}
      >
        <span
          className={`truncate leading-none font-sans ${
            isPair
              ? 'text-[12px] font-bold tracking-wide'
              : 'text-[12px] font-bold font-mono-tabular tracking-tight'
          }`}
        >
          {displayedLabel}
        </span>

        {/* Subtle SENTINEL indigo bottom indicator bar */}
        {(!isPair || overlayOpen) && (
          <span
            aria-hidden="true"
            className={`absolute bottom-[2px] left-1/2 -translate-x-1/2 h-[2px] rounded-full transition-all ${
              overlayOpen
                ? 'w-4 bg-chart-1 shadow-[0_0_8px_rgba(129,140,248,0.65)]'
                : 'w-3 bg-chart-2/75'
            }`}
          />
        )}
      </button>
      {floatingOverlay}
    </>
  );
}
