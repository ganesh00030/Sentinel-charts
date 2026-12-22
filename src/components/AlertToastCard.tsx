import { useState } from 'react';
import { AnimatePresence, motion, useMotionValue, useTransform } from 'motion/react';
import {
  Bell,
  BellOff,
  ChevronRight,
  Crosshair,
  Filter,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { isCryptocapUsdtD, type AlertLogRecord } from '../../shared/types';
import { formatAlertEventLabel, formatAlertToastDisplay } from '../lib/alertToastFilters';

export const ALERT_TOAST_DISMISS_MS = 9000;

interface AlertToastCardProps {
  toast: AlertLogRecord;
  filterOpen: boolean;
  dismissDurationMs?: number;
  onSelectSymbol: (symbol: string) => void;
  onToggleFilter: (toastId: string) => void;
  onDismiss: (toastId: string) => void;
  onMuteRule: (ruleIds: string[], label?: string) => void;
  onMuteEvent: (eventId: string) => void;
  onPauseTimer: (toastId: string) => void;
  onResumeTimer: (toastId: string) => void;
}

const CHANNEL_LABELS: Record<string, string> = {
  in_app: 'In-app',
  fcm: 'Push',
  web_push: 'Web push',
  telegram: 'Telegram',
  webhook: 'Webhook',
};

function formatChannelName(channel: string): string {
  return CHANNEL_LABELS[channel] ?? channel.replace(/_/g, ' ');
}

function cleanDisplayTitle(raw: string): string {
  return raw.replace(/^#\s*/, '').replace(/:\s*$/, '');
}

export function AlertToastCard({
  toast,
  filterOpen,
  dismissDurationMs = ALERT_TOAST_DISMISS_MS,
  onSelectSymbol,
  onToggleFilter,
  onDismiss,
  onMuteRule,
  onMuteEvent,
  onPauseTimer,
  onResumeTimer,
}: AlertToastCardProps) {
  const [hovered, setHovered] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);

  const dragX = useMotionValue(0);
  const dragOpacity = useTransform(dragX, [0, 148], [1, 0.22]);

  const view = formatAlertToastDisplay(toast);
  const displayTitle = cleanDisplayTitle(view.headerTitle);
  const isPaused = hovered || dragging || filterOpen || focusWithin;

  const isBullish = view.kind === 'bullish';
  const isBearish = view.kind === 'bearish';
  const isPriceAlert = view.kind === 'price';

  const surfaceTone = isBullish
    ? 'border-emerald-500/25 shadow-[0_18px_42px_-12px_rgba(0,0,0,0.75),0_1px_0_0_rgba(16,185,129,0.14)_inset]'
    : isBearish
      ? 'border-destructive/30 shadow-[0_18px_42px_-12px_rgba(0,0,0,0.75),0_1px_0_0_rgba(244,63,94,0.14)_inset]'
      : 'border-chart-2/35 shadow-[0_18px_42px_-12px_rgba(0,0,0,0.75),0_1px_0_0_rgba(129,140,248,0.16)_inset]';

  const topSheen = isBullish
    ? 'from-transparent via-emerald-400/55 to-transparent'
    : isBearish
      ? 'from-transparent via-destructive/60 to-transparent'
      : 'from-transparent via-chart-1/60 to-transparent';

  const iconWellClass = isBullish
    ? 'bg-emerald-500/12 text-emerald-400 ring-emerald-500/25'
    : isBearish
      ? 'bg-destructive/12 text-destructive ring-destructive/25'
      : 'bg-chart-2/15 text-chart-1 ring-chart-1/25';

  const titleColorClass = isBullish
    ? 'text-emerald-400'
    : isBearish
      ? 'text-destructive'
      : 'text-chart-1';

  const progressBarClass = isBullish
    ? 'bg-emerald-400/70'
    : isBearish
      ? 'bg-destructive/75'
      : 'bg-chart-1/75';

  const kindLabel = isBullish ? 'Bullish signal' : isBearish ? 'Bearish signal' : 'Price alert';
  const Icon = isBullish ? TrendingUp : isBearish ? TrendingDown : isPriceAlert ? Crosshair : Bell;

  const updatePauseState = (nextHovered: boolean, nextDragging: boolean, nextFocus: boolean) => {
    const shouldPause = nextHovered || nextDragging || nextFocus || filterOpen;
    if (shouldPause) {
      onPauseTimer(toast.id);
    } else {
      onResumeTimer(toast.id);
    }
  };

  return (
    <motion.div
      layout="position"
      drag="x"
      dragDirectionLock
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={{ left: 0.05, right: 0.55 }}
      style={{ x: dragX }}
      whileDrag={{ scale: 0.985 }}
      onDragStart={() => {
        setDragging(true);
        updatePauseState(hovered, true, focusWithin);
      }}
      onDragEnd={(_event, info) => {
        setDragging(false);
        if (info.offset.x > 88 || info.velocity.x > 480) {
          onDismiss(toast.id);
          return;
        }
        updatePauseState(hovered, false, focusWithin);
      }}
      initial={{ opacity: 0, x: 36, y: 18, scale: 0.96 }}
      animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
      exit={{
        opacity: 0,
        x: 56,
        y: 8,
        scale: 0.95,
        transition: {
          type: 'spring',
          stiffness: 380,
          damping: 34,
          mass: 0.65,
          opacity: { duration: 0.18, ease: [0.32, 0.72, 0, 1] },
        },
      }}
      transition={{
        type: 'spring',
        stiffness: 340,
        damping: 30,
        mass: 0.78,
        layout: { type: 'spring', stiffness: 360, damping: 32, mass: 0.72 },
        opacity: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
      }}
      onMouseEnter={() => {
        setHovered(true);
        updatePauseState(true, dragging, focusWithin);
      }}
      onMouseLeave={() => {
        setHovered(false);
        updatePauseState(false, dragging, focusWithin);
      }}
      onFocusCapture={() => {
        setFocusWithin(true);
        updatePauseState(hovered, dragging, true);
      }}
      onBlurCapture={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setFocusWithin(false);
        updatePauseState(hovered, dragging, false);
      }}
      role="status"
      data-testid={`alert-toast-${toast.id}`}
      className="pointer-events-auto origin-bottom-right will-change-transform select-none touch-pan-y"
    >
      <motion.div
        style={{ opacity: dragOpacity }}
        className={`relative overflow-hidden rounded-[14px] border bg-popover/95 backdrop-blur-xl text-popover-foreground transition-colors ${surfaceTone}`}
      >
        {/* Subtle top-edge directional highlight */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-4 top-0 h-px bg-gradient-to-r ${topSheen}`}
        />

        <div className="p-3 space-y-2">
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              {/* Semantic icon well */}
              <div
                aria-hidden="true"
                title={kindLabel}
                className={`mt-0.5 size-8 shrink-0 rounded-lg ring-1 ring-inset flex items-center justify-center ${iconWellClass}`}
              >
                <Icon className="size-4" />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className={`text-[12.5px] font-semibold leading-snug tracking-[-0.01em] break-words ${titleColorClass}`}>
                    {displayTitle}
                  </span>
                </div>

                {/* Jump-to-chart pair rows */}
                {view.pairs.length > 0 && view.kind !== 'price' && (
                  <div className="mt-1.5 -mx-1.5 space-y-0.5 font-mono-tabular">
                    {view.pairs.slice(0, 6).map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => onSelectSymbol(sym)}
                        className="group flex items-center justify-between gap-2 w-full min-h-[28px] px-1.5 py-1 rounded-md text-left text-[12px] text-foreground hover:bg-accent/75 active:scale-[0.99] transition-all cursor-pointer"
                      >
                        <span className="flex items-center gap-1.5 min-w-0 truncate">
                          <span className="font-semibold text-foreground group-hover:text-chart-1 transition-colors">
                            {isCryptocapUsdtD(sym) ? sym : `${sym}.P`}
                          </span>
                          {view.tfShort && (
                            <span className="text-[11px] text-muted-foreground">
                              · {view.tfShort}
                            </span>
                          )}
                        </span>
                        <ChevronRight
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-muted-foreground/55 group-hover:text-chart-1 group-hover:translate-x-0.5 transition-all"
                        />
                      </button>
                    ))}
                    {view.pairs.length > 6 && (
                      <div className="px-1.5 pt-0.5 text-[10.5px] text-muted-foreground">
                        +{view.pairs.length - 6} more pairs
                      </div>
                    )}
                  </div>
                )}

                {view.detailLine && (
                  <div className="text-[11.5px] font-mono-tabular text-foreground/85 mt-1 leading-relaxed break-words">
                    {view.detailLine}
                  </div>
                )}

                {view.note && (
                  <div className="mt-2 rounded-lg bg-background/55 border border-border/75 px-2.5 py-1.5 text-[11px] text-foreground/90 leading-snug break-words">
                    <span className="font-medium text-muted-foreground mr-1">Note:</span>
                    {view.note}
                  </div>
                )}

                {/* Quiet unboxed inline metadata footer */}
                <div className="mt-2 flex items-center gap-1.5 flex-wrap text-[10.5px] font-mono-tabular text-muted-foreground/85">
                  <span>{view.timeFooter}</span>
                  {toast.deliveredChannels.length > 0 && (
                    <span>· {toast.deliveredChannels.map(formatChannelName).join(', ')}</span>
                  )}
                </div>
              </div>
            </div>

            {/* Compact action buttons */}
            <div className="flex items-center gap-0.5 shrink-0 -mr-1 -mt-0.5">
              <Button
                variant={filterOpen ? 'secondary' : 'ghost'}
                size="icon-xs"
                data-testid={`toast-filter-toggle-${toast.id}`}
                aria-expanded={filterOpen}
                aria-label="Filter or mute alert"
                onClick={() => onToggleFilter(toast.id)}
                className={`size-7 rounded-md transition-colors ${
                  filterOpen
                    ? 'text-chart-1 bg-accent'
                    : 'text-muted-foreground hover:text-foreground hover:bg-accent/70'
                }`}
              >
                <Filter className="size-3.5" aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => onDismiss(toast.id)}
                aria-label="Dismiss alert toast"
                className="size-7 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent/70 transition-colors"
              >
                <X className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>

          <AnimatePresence initial={false}>
            {filterOpen && (
              <motion.div
                key={`toast-filter-${toast.id}`}
                data-testid={`toast-filter-menu-${toast.id}`}
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{
                  height: { type: 'spring', stiffness: 360, damping: 32, mass: 0.7 },
                  opacity: { duration: 0.16, ease: [0.22, 1, 0.36, 1] },
                }}
                className="overflow-hidden"
              >
                <div className="pt-2.5 mt-0.5 border-t border-border/80 space-y-2">
                  <div className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground flex items-center gap-1.5">
                    <BellOff className="size-3 text-chart-1" aria-hidden="true" />
                    <span>Mute future toasts</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {view.ruleIds.length > 0 && (
                      <Button
                        variant="outline"
                        size="xs"
                        data-testid={`toast-mute-rule-${toast.id}`}
                        onClick={() => onMuteRule(view.ruleIds, view.ruleDisplayName)}
                        className="whitespace-nowrap shrink-0 h-7 px-2.5 text-[11px] rounded-md border-border/90 hover:border-chart-1/50 hover:text-chart-1"
                      >
                        Mute rule: {view.ruleDisplayName}
                      </Button>
                    )}
                    {view.eventIds.map((evId) => (
                      <Button
                        key={evId}
                        variant="secondary"
                        size="xs"
                        data-testid={`toast-mute-event-${evId}`}
                        onClick={() => onMuteEvent(evId)}
                        className="whitespace-nowrap shrink-0 h-7 px-2.5 text-[11px] rounded-md hover:text-foreground"
                      >
                        Mute {formatAlertEventLabel(evId)}
                      </Button>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* GPU compositor-only auto-dismiss countdown hairline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-foreground/[0.04]"
        >
          <div
            className={`sentinel-toast-progress h-full w-full origin-left ${progressBarClass}`}
            style={{
              animationDuration: `${dismissDurationMs}ms`,
              animationPlayState: isPaused ? 'paused' : 'running',
            }}
          />
        </div>
      </motion.div>
    </motion.div>
  );
}
