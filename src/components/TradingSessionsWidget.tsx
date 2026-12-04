import { useEffect, useId, useRef, useState } from 'react';
import {
  formatSessionDuration,
  getTradingSessionsSnapshot,
  type TradingSessionStatus,
} from '../lib/sessions';

interface TradingSessionsWidgetProps {
  showSessionBoxes: boolean;
  onToggleSessionBoxes: () => void;
  onHideClock: () => void;
  /** Shifts floating pill left when Scroll-to-Present button is visible so they never overlap */
  shiftLeft?: boolean;
  /** 'inline' renders inside the desktop bottom chart footer bar (Image 2); 'floating' renders above mobile chart */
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
      width="124"
      height="124"
      viewBox="0 0 128 128"
      aria-label={`UTC+5:30 24-hour trading sessions clock showing ${istClockLabel} UTC+5:30`}
      className="shrink-0"
    >
      <circle cx={cx} cy={cy} r="53" fill="none" stroke="#18243c" strokeWidth="4" opacity="0.6" />
      <circle cx={cx} cy={cy} r="46" fill="none" stroke="#18243c" strokeWidth="4" opacity="0.5" />
      <circle cx={cx} cy={cy} r="39" fill="none" stroke="#18243c" strokeWidth="4" opacity="0.4" />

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
            stroke="#475569"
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
        stroke="#f8fafc"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx={needleTip.x} cy={needleTip.y} r="2.6" fill="#f8fafc" />

      <text
        x={cx}
        y={cy - 1}
        textAnchor="middle"
        fill="#f1f5f9"
        fontSize="14"
        fontWeight="700"
        fontFamily="JetBrains Mono, monospace"
      >
        {istClockLabel}
      </text>
      <text
        x={cx}
        y={cy + 13}
        textAnchor="middle"
        fill="#64748b"
        fontSize="8.5"
        fontWeight="600"
        fontFamily="JetBrains Mono, monospace"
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
      className={
        isInline
          ? 'relative inline-flex items-center gap-1.5 z-30'
          : `lg:hidden absolute bottom-[34px] z-30 inline-flex items-center gap-1 transition-all ${
              shiftLeft ? 'right-[126px]' : 'right-[72px]'
            }`
      }
    >
      {/* Trading Sessions Details Popover */}
      {open && (
        <div
          role="dialog"
          aria-label="Trading sessions details"
          data-testid="trading-sessions-popover"
          className="absolute bottom-8 right-0 w-[308px] sm:w-[344px] max-w-[calc(100vw-24px)] bg-[#090f1e]/98 backdrop-blur-md border border-[#1d2d4a] rounded-xl shadow-2xl p-3.5 text-[#f1f5f9]"
        >
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-sentinel font-bold tracking-wide text-[#f1f5f9]">
              Trading sessions
            </span>
            <span className="text-[11px] font-mono-tabular text-[#94a3b8]">
              {snap.displayOffsetLabel}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <SessionClockDial
              istClockLabel={snap.istClockLabel}
              istMinutesOfDay={snap.istMinutesOfDay}
              sessions={snap.sessions}
              activeIds={activeIds}
            />

            <div className="flex-1 min-w-0 space-y-2.5">
              {snap.sessions.map((s) => (
                <div key={s.id} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <SessionFlagIcon flag={s.flag} size={15} uid={`${baseUid}-row-${s.id}`} />
                      <span
                        className={`text-xs truncate ${
                          s.active ? 'font-semibold text-[#f1f5f9]' : 'font-medium text-[#94a3b8]'
                        }`}
                      >
                        {s.name}
                      </span>
                      <span
                        data-testid={`session-tz-badge-${s.id}`}
                        className="px-1 py-[1px] rounded bg-[#162238] text-[9px] font-mono-tabular text-[#93a7c8] uppercase shrink-0"
                      >
                        {s.tzAbbr}
                      </span>
                    </div>
                    <span
                      className="text-[11px] font-mono-tabular whitespace-nowrap shrink-0"
                      style={{ color: s.active ? s.color : '#94a3b8' }}
                    >
                      {s.active
                        ? `${formatSessionDuration(s.minutesRemaining)} left`
                        : `in ${formatSessionDuration(s.minutesUntilOpen)}`}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[10px] font-mono-tabular text-[#64748b] pl-5">
                    <span>{s.timeWindowLabel}</span>
                    {s.active && (
                      <span style={{ color: s.color }} className="font-semibold">
                        {Math.round(s.progressPct)}%
                      </span>
                    )}
                  </div>

                  {s.active && (
                    <div className="ml-5 h-[2px] rounded-full bg-[#18243c] overflow-hidden">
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

          <p className="mt-3 pt-2.5 border-t border-[#18243c] text-[11px] leading-relaxed text-[#94a3b8]">
            {snap.summaryText}
          </p>

          <div className="mt-2.5 pt-2.5 border-t border-[#18243c] flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs text-[#cbd5e1] cursor-pointer select-none">
              <button
                type="button"
                role="switch"
                aria-checked={showSessionBoxes}
                aria-label="Session boxes on chart"
                onClick={onToggleSessionBoxes}
                className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors cursor-pointer ${
                  showSessionBoxes ? 'bg-[#00e0ff]' : 'bg-[#2a3447]'
                }`}
              >
                <span
                  className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                    showSessionBoxes ? 'translate-x-3.5' : 'translate-x-0.5'
                  }`}
                />
              </button>
              <span className="text-[11px]">Session boxes on chart</span>
            </label>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onHideClock();
              }}
              className="text-[11px] text-[#8b96a8] hover:text-[#f1f5f9] transition-colors cursor-pointer"
            >
              Hide clock
            </button>
          </div>
        </div>
      )}

      {/* One or Two Side-by-Side Session Progress Pills (matches Image 2 overlap view: London + NY) */}
      {snap.pillSessions.map((pill) => (
        <button
          key={pill.id}
          type="button"
          data-testid={`trading-session-pill-${pill.id}`}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={`${pill.name} session ${Math.round(pill.progressPct)}% elapsed, ${pill.timeLabel}. Click for trading sessions details`}
          style={{
            borderColor: `${pill.color}99`,
          }}
          className={`relative overflow-hidden ${
            isInline ? 'h-[14px] px-1.5' : 'h-[14px] px-1.5'
          } rounded-full bg-[#060a14]/95 border shadow-sm inline-flex items-center gap-1 cursor-pointer hover:brightness-115 transition-all`}
        >
          {/* Left-to-right elapsed session progress bar fill */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 transition-all duration-500"
            style={{
              width: `${Math.max(4, Math.min(100, pill.progressPct))}%`,
              backgroundColor: `${pill.color}30`,
              borderRight: `1px solid ${pill.color}55`,
            }}
          />

          <span className="relative z-10 inline-flex items-center gap-1 whitespace-nowrap">
            <SessionFlagIcon
              flag={pill.flag}
              size={9}
              uid={`${baseUid}-pill-${pill.id}`}
            />
            <span className="text-[9px] font-semibold text-[#f1f5f9] leading-none">
              {snap.pillSessions.length > 1 ? pill.shortName : pill.name}
            </span>
            <span className="text-[8.5px] font-mono-tabular text-[#94a3b8] leading-none">
              {pill.tzAbbr}
            </span>
            <span className="text-[9px] font-mono-tabular text-[#cbd5e1] leading-none">
              {pill.timeLabel}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}
