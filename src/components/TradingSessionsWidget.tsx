import { useEffect, useId, useRef, useState } from 'react';
import {
  formatSessionDuration,
  getTradingSessionsSnapshot,
  type TradingSessionStatus,
} from '../lib/sessions';
import { Switch } from '@/components/ui/switch';

interface TradingSessionsWidgetProps {
  showSessionBoxes: boolean;
  onToggleSessionBoxes: () => void;
  onHideClock: () => void;
  shiftLeft?: boolean;
  rightOffsetPx?: number;
  mode?: 'inline' | 'floating';
}

function SessionFlagIcon({
  flag,
  size = 15,
  uid,
}: {
  flag: 'JP' | 'GB' | 'US';
  size?: number;
  uid: string;
}) {
  if (flag === 'JP') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="rounded-full shrink-0 ring-1 ring-white/15"
      >
        <circle cx="12" cy="12" r="12" fill="#f8fafc" />
        <circle cx="12" cy="12" r="5.5" fill="#dc2626" />
      </svg>
    );
  }
  if (flag === 'GB') {
    const clipId = `${uid}-gb`;
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="rounded-full shrink-0 ring-1 ring-white/15"
      >
        <defs>
          <clipPath id={clipId}>
            <circle cx="12" cy="12" r="12" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          <rect width="24" height="24" fill="#1e3a8a" />
          <path d="M0 0L24 24M24 0L0 24" stroke="#ffffff" strokeWidth="4.2" />
          <path d="M0 0L24 24M24 0L0 24" stroke="#dc2626" strokeWidth="1.8" />
          <path d="M12 0V24M0 12H24" stroke="#ffffff" strokeWidth="6" />
          <path d="M12 0V24M0 12H24" stroke="#dc2626" strokeWidth="3.2" />
        </g>
      </svg>
    );
  }
  const clipId = `${uid}-us`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="rounded-full shrink-0 ring-1 ring-white/15"
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx="12" cy="12" r="12" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <rect width="24" height="24" fill="#ffffff" />
        <rect y="0" width="24" height="2.4" fill="#dc2626" />
        <rect y="4.8" width="24" height="2.4" fill="#dc2626" />
        <rect y="9.6" width="24" height="2.4" fill="#dc2626" />
        <rect y="14.4" width="24" height="2.4" fill="#dc2626" />
        <rect y="19.2" width="24" height="2.4" fill="#dc2626" />
        <rect x="0" y="0" width="12" height="12" fill="#1d4ed8" />
        <circle cx="3.2" cy="3.2" r="0.9" fill="#ffffff" />
        <circle cx="6.2" cy="3.2" r="0.9" fill="#ffffff" />
        <circle cx="9.2" cy="3.2" r="0.9" fill="#ffffff" />
        <circle cx="4.7" cy="6.2" r="0.9" fill="#ffffff" />
        <circle cx="7.7" cy="6.2" r="0.9" fill="#ffffff" />
        <circle cx="3.2" cy="9.2" r="0.9" fill="#ffffff" />
        <circle cx="6.2" cy="9.2" r="0.9" fill="#ffffff" />
        <circle cx="9.2" cy="9.2" r="0.9" fill="#ffffff" />
      </g>
    </svg>
  );
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(
  cx: number,
  cy: number,
  r: number,
  startHour: number,
  endHour: number
): string {
  const startNorm = ((startHour % 24) + 24) % 24;
  const endNorm = ((endHour % 24) + 24) % 24;
  const spanHours = ((endNorm - startNorm) % 24 + 24) % 24 || 24;
  const startAngle = (startNorm / 24) * 360;
  const endAngle = ((startNorm + spanHours) / 24) * 360;
  const start = polarToCartesian(cx, cy, r, startAngle);
  const end = polarToCartesian(cx, cy, r, endAngle);
  const largeArcFlag = spanHours * 15 <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function SessionClockDial({
  istClockLabel,
  istMinutesOfDay,
  sessions,
  activeIds,
}: {
  istClockLabel: string;
  istMinutesOfDay: number;
  sessions: TradingSessionStatus[];
  activeIds: Set<string>;
}) {
  const cx = 64;
  const cy = 64;
  const needleAngle = (istMinutesOfDay / 1440) * 360;
  const needleTip = polarToCartesian(cx, cy, 55, needleAngle);
  const needleBase = polarToCartesian(cx, cy, 26, needleAngle);

  const ringRadii: Record<string, number> = {
    asia: 53,
    london: 46,
    new_york: 39,
  };

  return (
    <svg
      width="88"
      height="88"
      viewBox="0 0 128 128"
      aria-label={`UTC+5:30 24-hour trading sessions clock showing ${istClockLabel} UTC+5:30`}
      className="w-[86px] h-[86px] sm:w-[96px] sm:h-[96px] shrink-0"
    >
      <circle cx={cx} cy={cy} r="53" fill="none" stroke="currentColor" strokeOpacity="0.14" strokeWidth="4" />
      <circle cx={cx} cy={cy} r="46" fill="none" stroke="currentColor" strokeOpacity="0.12" strokeWidth="4" />
      <circle cx={cx} cy={cy} r="39" fill="none" stroke="currentColor" strokeOpacity="0.1" strokeWidth="4" />

      {[0, 6, 12, 18].map((hr) => {
        const angle = (hr / 24) * 360;
        const p1 = polarToCartesian(cx, cy, 58, angle);
        const p2 = polarToCartesian(cx, cy, 62, angle);
        return (
          <line
            key={hr}
            x1={p1.x}
            y1={p1.y}
            x2={p2.x}
            y2={p2.y}
            stroke="#71717a"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        );
      })}

      {sessions.map((s) => {
        const isActive = activeIds.has(s.id);
        return (
          <path
            key={s.id}
            d={describeArc(cx, cy, ringRadii[s.id], s.istStartHour, s.istEndHour)}
            fill="none"
            stroke={s.color}
            strokeWidth={isActive ? '5' : '4'}
            strokeLinecap="round"
            opacity={isActive ? 1 : 0.42}
          />
        );
      })}

      <line
        x1={needleBase.x}
        y1={needleBase.y}
        x2={needleTip.x}
        y2={needleTip.y}
        stroke="#f4f4f5"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx={needleTip.x} cy={needleTip.y} r="2.6" fill="#f4f4f5" />

      <text
        x={cx}
        y={cy - 1}
        textAnchor="middle"
        fill="#fafafa"
        fontSize="14"
        fontWeight="700"
        fontFamily="monospace"
      >
        {istClockLabel}
      </text>
      <text
        x={cx}
        y={cy + 13}
        textAnchor="middle"
        fill="#a1a1aa"
        fontSize="8.5"
        fontWeight="600"
        fontFamily="monospace"
        letterSpacing="0.5"
      >
        UTC+5:30
      </text>
    </svg>
  );
}

export function TradingSessionsWidget({
  showSessionBoxes,
  onToggleSessionBoxes,
  onHideClock,
  shiftLeft = false,
  rightOffsetPx,
  mode = 'floating',
}: TradingSessionsWidgetProps) {
  const [open, setOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const containerRef = useRef<HTMLDivElement | null>(null);
  const baseUid = useId().replace(/:/g, '');

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        e.target instanceof Node &&
        containerRef.current &&
        !containerRef.current.contains(e.target)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const snap = getTradingSessionsSnapshot(nowMs);
  const activeIds = new Set(snap.activeSessions.map((s) => s.id));
  const isInline = mode === 'inline';

  return (
    <div
      ref={containerRef}
      onClick={(e) => e.stopPropagation()}
      style={!isInline && rightOffsetPx !== undefined ? { right: rightOffsetPx } : undefined}
      className={
        isInline
          ? 'relative inline-flex items-center gap-1.5 z-30'
          : `lg:hidden absolute bottom-[31px] z-30 inline-flex items-center gap-1 transition-all ${
              rightOffsetPx === undefined ? (shiftLeft ? 'right-[114px]' : 'right-[72px]') : ''
            }`
      }
    >
      {/* Trading Sessions Details Popover */}
      {open && (
        <div
          role="dialog"
          aria-label="Trading sessions details"
          data-testid="trading-sessions-popover"
          style={
            !isInline
              ? {
                  right: -Math.max(0, (rightOffsetPx ?? (shiftLeft ? 114 : 72)) - 8),
                }
              : undefined
          }
          className="absolute bottom-7 right-0 w-[258px] sm:w-[292px] max-w-[calc(100vw-16px)] bg-popover/98 backdrop-blur-md border border-border rounded-lg shadow-2xl p-2.5 text-foreground select-none"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-semibold tracking-wide text-foreground">
              Trading sessions
            </span>
            <span className="text-[10px] font-mono-tabular text-muted-foreground">
              {snap.displayOffsetLabel}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <SessionClockDial
              istClockLabel={snap.istClockLabel}
              istMinutesOfDay={snap.istMinutesOfDay}
              sessions={snap.sessions}
              activeIds={activeIds}
            />

            <div className="flex-1 min-w-0 space-y-1.5">
              {snap.sessions.map((s) => (
                <div key={s.id} className="space-y-0.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1 min-w-0">
                      <SessionFlagIcon flag={s.flag} size={12} uid={`${baseUid}-row-${s.id}`} />
                      <span
                        className={`text-[11px] truncate ${
                          s.active ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground'
                        }`}
                      >
                        {s.name}
                      </span>
                      <span
                        data-testid={`session-tz-badge-${s.id}`}
                        className="px-1 py-[0.5px] rounded bg-muted text-[8px] font-mono-tabular text-muted-foreground uppercase shrink-0"
                      >
                        {s.tzAbbr}
                      </span>
                    </div>
                    <span
                      className="text-[10px] font-mono-tabular whitespace-nowrap shrink-0"
                      style={{ color: s.active ? s.color : '#a1a1aa' }}
                    >
                      {s.active
                        ? `${formatSessionDuration(s.minutesRemaining)} left`
                        : `in ${formatSessionDuration(s.minutesUntilOpen)}`}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[9px] font-mono-tabular text-muted-foreground pl-4">
                    <span>{s.timeWindowLabel}</span>
                    {s.active && (
                      <span style={{ color: s.color }} className="font-semibold">
                        {Math.round(s.progressPct)}%
                      </span>
                    )}
                  </div>

                  {s.active && (
                    <div className="ml-4 h-[2px] rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${Math.max(4, Math.min(100, s.progressPct))}%`,
                          backgroundColor: s.color,
                        }}
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <p className="mt-2 pt-2 border-t border-border text-[10px] leading-snug text-muted-foreground">
            {snap.summaryText}
          </p>

          <div className="mt-2 pt-2 border-t border-border flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-[10px] text-foreground cursor-pointer select-none">
              <Switch
                size="sm"
                aria-label="Session boxes on chart"
                checked={showSessionBoxes}
                onCheckedChange={() => onToggleSessionBoxes()}
              />
              <span>Session boxes on chart</span>
            </label>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onHideClock();
              }}
              className="text-[10px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            >
              Hide clock
            </button>
          </div>
        </div>
      )}

      {/* Session Progress Micro-Bars */}
      {snap.pillSessions.map((pill) => (
        <button
          key={pill.id}
          type="button"
          data-testid={`trading-session-pill-${pill.id}`}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={`${pill.name} session ${Math.round(pill.progressPct)}% elapsed, ${pill.timeLabel}. Click for trading sessions details`}
          className={`relative overflow-hidden h-[18px] px-1.5 pb-[1px] rounded-[4px] border border-white/[0.08] inline-flex items-center gap-1 cursor-pointer transition-opacity touch-manipulation ${
            isInline
              ? 'bg-white/[0.03] hover:bg-white/[0.06] opacity-85 hover:opacity-100'
              : 'bg-zinc-950/60 backdrop-blur-sm opacity-75 hover:opacity-100 active:opacity-100'
          }`}
        >
          {/* Razor-thin bottom progress rail */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[1.5px] bg-white/[0.06]"
          >
            <span
              className="block h-full transition-all duration-500"
              style={{
                width: `${Math.max(4, Math.min(100, pill.progressPct))}%`,
                backgroundColor: pill.color,
                opacity: 0.8,
              }}
            />
          </span>

          <span className="relative z-10 inline-flex items-center gap-1 whitespace-nowrap">
            <span className="opacity-85 inline-flex">
              <SessionFlagIcon
                flag={pill.flag}
                size={8}
                uid={`${baseUid}-pill-${pill.id}`}
              />
            </span>
            <span className="text-[9px] font-medium text-foreground/85 leading-none">
              {snap.pillSessions.length > 1 ? pill.shortName : pill.name}
            </span>
            <span className="text-[8px] font-mono-tabular text-muted-foreground/60 leading-none">
              {pill.tzAbbr}
            </span>
            <span className="text-[9px] font-mono-tabular text-foreground/75 leading-none">
              {pill.timeLabel}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}
