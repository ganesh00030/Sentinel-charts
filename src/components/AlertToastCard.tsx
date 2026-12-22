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
  telegram: 'TG',
  webhook: 'Hook',
};

function formatChannelName(channel: string): string {
  return CHANNEL_LABELS[channel] ?? channel.replace(/_/g, ' ');
}

function cleanDisplayTitle(raw: string): string {
  return raw
    .replace(/^#\s*/, '')
    .replace(/:\s*$/, '')
    .replace(/\s*\[TEST\]\s*/gi, ' ')
    .trim();
}

function formatCompactTime(toast: AlertLogRecord): string {
  const ms = toast.closeTimeMs ?? Date.parse(toast.triggeredAt);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  }
  return d.toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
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
  const compactTime = formatCompactTime(toast);
  const channelText =
    toast.deliveredChannels.length > 0
      ? toast.deliveredChannels.map(formatChannelName).join(', ')
      : '';
  const metaSummary = [compactTime, channelText].filter(Boolean).join(' · ');

  const isBullish = view.kind === 'bullish';
  const isBearish = view.kind === 'bearish';
  const isPriceAlert = view.kind === 'price';

  const borderGradient = isBullish
    ? 'from-emerald-400/50 via-emerald-500/20 to-white/[0.06]'
    : isBearish
      ? 'from-destructive/55 via-destructive/22 to-white/[0.06]'
      : 'from-chart-1/55 via-chart-2/24 to-white/[0.06]';

  const topSheen = isBullish
    ? 'from-transparent via-emerald-400/65 to-transparent'
    : isBearish
      ? 'from-transparent via-destructive/70 to-transparent'
      : 'from-transparent via-chart-1/70 to-transparent';

  const iconWellClass = isBullish
    ? 'bg-emerald-500/14 text-emerald-400 ring-emerald-500/25'
    : isBearish
      ? 'bg-destructive/14 text-destructive ring-destructive/25'
      : 'bg-chart-2/18 text-chart-1 ring-chart-1/25';

  const titleColorClass = isBullish
    ? 'text-emerald-400'
    : isBearish
      ? 'text-destructive'
      : 'text-chart-1';

  const progressBarClass = isBullish
    ? 'bg-emerald-400/75'
    : isBearish
      ? 'bg-destructive/80'
      : 'bg-chart-1/80';

  const kindLabel = isBullish ? 'Bullish signal' : isBearish ? 'Bearish signal' : 'Price alert';
  const Icon = isBullish ? TrendingUp : isBearish ? TrendingDown : isPriceAlert ? Crosshair : Bell;

  const isSingleNonPricePair = view.kind !== 'price' && view.pairs.length === 1;
  const isMultiNonPricePair = view.kind !== 'price' && view.pairs.length > 1;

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
      initial={{ opacity: 0, x: 32, y: 14, scale: 0.96 }}
      animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
      exit={{
        opacity: 0,
        x: 52,
        y: 6,
        scale: 0.95,
        transition: {
          type: 'spring',
          stiffness: 380,
          damping: 34,
          mass: 0.65,
          opacity: { duration: 0.16, ease: [0.32, 0.72, 0, 1] },
        },
      }}
      transition={{
        type: 'spring',
        stiffness: 360,
        damping: 31,
        mass: 0.74,
        layout: { type: 'spring', stiffness: 380, damping: 32, mass: 0.68 },
        opacity: { duration: 0.2, ease: [0.22, 1, 0.36, 1] },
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
        className={`p-px rounded-[13px] bg-gradient-to-b shadow-[0_14px_34px_-12px_rgba(0,0,0,0.82)] transition-colors ${borderGradient}`}
      >
        <div className="relative overflow-hidden rounded-[12px] bg-popover/78 backdrop-blur-2xl text-popover-foreground">
          {/* Subtle top-edge highlight */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-4 top-0 h-px bg-gradient-to-r ${topSheen}`}
          />

          <div className="px-2.5 pt-2 pb-2 space-y-1">
            {/* Compact header row: icon + title + actions */}
            <div className="flex items-center gap-2 min-w-0">
              <div
                aria-hidden="true"
                title={kindLabel}
                className={`size-6 shrink-0 rounded-md ring-1 ring-inset flex items-center justify-center ${iconWellClass}`}
              >
                <Icon className="size-3.5" />
              </div>

              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <span
                  className={`text-[12px] font-semibold leading-tight tracking-[-0.01em] truncate ${titleColorClass}`}
                >
                  {displayTitle}
                </span>
                {view.isTest && (
                  <span className="shrink-0 text-[9.5px] font-mono-tabular font-semibold uppercase tracking-wide text-muted-foreground/90">
                    TEST
                  </span>
                )}
              </div>

              <div className="flex items-center shrink-0 -mr-0.5">
                <Button
                  variant={filterOpen ? 'secondary' : 'ghost'}
                  size="icon-xs"
                  data-testid={`toast-filter-toggle-${toast.id}`}
                  aria-expanded={filterOpen}
                  aria-label="Filter or mute alert"
                  onClick={() => onToggleFilter(toast.id)}
                  className={`size-6 rounded-md transition-colors ${
                    filterOpen
                      ? 'text-chart-1 bg-white/[0.1]'
                      : 'text-muted-foreground/85 hover:text-foreground hover:bg-white/[0.08]'
                  }`}
                >
                  <Filter className="size-3" aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => onDismiss(toast.id)}
                  aria-label="Dismiss alert toast"
                  className="size-6 rounded-md text-muted-foreground/85 hover:text-foreground hover:bg-white/[0.08] transition-colors"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>

            {/* Single-pair ultra-compact combined row: Pair · TF ›   12:46 am · In-app, TG */}
            {isSingleNonPricePair && (
              <div className="flex items-center justify-between gap-2 min-w-0 pl-0.5 font-mono-tabular">
                <button
                  type="button"
                  onClick={() => onSelectSymbol(view.pairs[0])}
                  className="group inline-flex items-center gap-1 min-w-0 py-0.5 -mx-1 px-1 rounded-md text-left text-[11.5px] hover:bg-white/[0.07] active:scale-[0.98] transition-all cursor-pointer"
                >
                  <span className="font-semibold text-foreground group-hover:text-chart-1 truncate transition-colors">
                    {isCryptocapUsdtD(view.pairs[0]) ? view.pairs[0] : `${view.pairs[0]}.P`}
                  </span>
                  {view.tfShort && (
                    <span className="text-[10.5px] text-muted-foreground shrink-0">
                      · {view.tfShort}
                    </span>
                  )}
                  <ChevronRight
                    aria-hidden="true"
                    className="size-3 shrink-0 text-muted-foreground/60 group-hover:text-chart-1 group-hover:translate-x-0.5 transition-all"
                  />
                </button>

                {metaSummary && (
                  <span className="text-[10px] text-muted-foreground/80 truncate shrink-0">
                    {metaSummary}
                  </span>
                )}
              </div>
            )}

            {/* Multi-pair compact 2-column grid */}
            {isMultiNonPricePair && (
              <div className="grid grid-cols-2 gap-x-1.5 gap-y-0.5 pl-0.5 font-mono-tabular">
                {view.pairs.slice(0, 6).map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => onSelectSymbol(sym)}
                    className="group flex items-center justify-between gap-1 min-w-0 px-1.5 py-0.5 rounded-md text-left text-[11px] hover:bg-white/[0.07] active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <span className="truncate font-semibold text-foreground group-hover:text-chart-1 transition-colors">
                      {isCryptocapUsdtD(sym) ? sym : `${sym}.P`}
                    </span>
                    <ChevronRight
                      aria-hidden="true"
                      className="size-3 shrink-0 text-muted-foreground/55 group-hover:text-chart-1 transition-colors"
                    />
                  </button>
                ))}
                {view.pairs.length > 6 && (
                  <div className="col-span-2 px-1.5 text-[10px] text-muted-foreground">
                    +{view.pairs.length - 6} more pairs
                  </div>
                )}
              </div>
            )}

            {/* Detail line for price alerts / order fills / no-pair messages */}
            {view.detailLine && (
              <div className="pl-0.5 text-[11px] font-mono-tabular text-foreground/85 leading-snug line-clamp-2 break-words">
                {view.detailLine}
              </div>
            )}

            {/* Optional note */}
            {view.note && (
              <div className="rounded-md bg-black/25 border border-white/[0.07] px-2 py-1 text-[10.5px] text-foreground/90 leading-snug line-clamp-2 break-words">
                <span className="font-medium text-muted-foreground mr-1">Note:</span>
                {view.note}
              </div>
            )}

            {/* Separate 1-line footer only when NOT already combined with single pair */}
            {!isSingleNonPricePair && metaSummary && (
              <div className="pl-0.5 text-[10px] font-mono-tabular text-muted-foreground/80 truncate">
                {metaSummary}
              </div>
            )}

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
                  <div className="pt-2 mt-1 border-t border-white/[0.08] space-y-1.5">
                    <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-muted-foreground flex items-center gap-1.5">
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
                          className="whitespace-nowrap shrink-0 h-6 px-2 text-[10.5px] rounded-md border-white/[0.14] bg-white/[0.03] hover:border-chart-1/50 hover:text-chart-1"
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
                          className="whitespace-nowrap shrink-0 h-6 px-2 text-[10.5px] rounded-md hover:text-foreground"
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
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-white/[0.04]"
          >
            <div
              className={`sentinel-toast-progress h-full w-full origin-left ${progressBarClass}`}
              style={{
                animationDuration: `${dismissDurationMs}ms`,
                animationPlayState: isPaused ? 'paused' : 'running',
              }}
            />
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
