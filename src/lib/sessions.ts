import type { BybitKline } from '../../shared/types';

export type TradingSessionId = 'asia' | 'london' | 'new_york';

export const DISPLAY_UTC_OFFSET_MINUTES = 330; // UTC+5:30 (IST)

export interface TradingSessionDefinition {
  id: TradingSessionId;
  name: string;
  shortName: string;
  chartLabel: string;
  flag: 'JP' | 'GB' | 'US';
  /** IANA timezone for automatic DST calculation */
  timeZone: 'Asia/Tokyo' | 'Europe/London' | 'America/New_York';
  /** Local market start hour [0..24) in the session's native timezone */
  localStartHour: number;
  /** Local market end hour (0..24] in the session's native timezone */
  localEndHour: number;
  /** Standard fallback start hour in UTC [0..24) */
  startHour: number;
  /** Standard fallback end hour in UTC (0..24] */
  endHour: number;
  color: string;
  fillRgba: string;
  borderRgba: string;
}

export const TRADING_SESSIONS: readonly TradingSessionDefinition[] = [
  {
    id: 'asia',
    name: 'Asia',
    shortName: 'Asia',
    chartLabel: 'ASIA',
    flag: 'JP',
    timeZone: 'Asia/Tokyo',
    localStartHour: 9,
    localEndHour: 18,
    startHour: 0,
    endHour: 9,
    color: '#ec4899',
    fillRgba: 'rgba(236, 72, 153, 0.08)',
    borderRgba: 'rgba(236, 72, 153, 0.65)',
  },
  {
    id: 'london',
    name: 'London',
    shortName: 'London',
    chartLabel: 'LONDON',
    flag: 'GB',
    timeZone: 'Europe/London',
    localStartHour: 8,
    localEndHour: 17,
    startHour: 8,
    endHour: 17,
    color: '#38bdf8',
    fillRgba: 'rgba(56, 189, 248, 0.08)',
    borderRgba: 'rgba(56, 189, 248, 0.65)',
  },
  {
    id: 'new_york',
    name: 'New York',
    shortName: 'NY',
    chartLabel: 'NEW YORK',
    flag: 'US',
    timeZone: 'America/New_York',
    localStartHour: 8,
    localEndHour: 17,
    startHour: 13,
    endHour: 22,
    color: '#00e0ff',
    fillRgba: 'rgba(0, 224, 255, 0.08)',
    borderRgba: 'rgba(0, 224, 255, 0.65)',
  },
] as const;

export interface TradingSessionStatus {
  id: TradingSessionId;
  name: string;
  shortName: string;
  chartLabel: string;
  flag: 'JP' | 'GB' | 'US';
  /** Active UTC start hour (auto-adjusted for DST) */
  startHour: number;
  /** Active UTC end hour (auto-adjusted for DST) */
  endHour: number;
  /** Display start hour in UTC+5:30 [0..24) */
  istStartHour: number;
  /** Display end hour in UTC+5:30 [0..24) (may be < istStartHour when wrapping midnight) */
  istEndHour: number;
  /** Active zone abbreviation: JST, GMT/BST, EST/EDT */
  tzAbbr: string;
  isDst: boolean;
  color: string;
  /** Session open-close window formatted in UTC+5:30 */
  timeWindowLabel: string;
  /** Session open-close window formatted in UTC */
  utcTimeWindowLabel: string;
  active: boolean;
  /** 0..100 elapsed percentage when active, 0 when inactive */
  progressPct: number;
  /** Minutes remaining until close when active, 0 when inactive */
  minutesRemaining: number;
  /** Minutes until next open when inactive, 0 when active */
  minutesUntilOpen: number;
}

export interface TradingSessionPill {
  id: TradingSessionId;
  name: string;
  shortName: string;
  flag: 'JP' | 'GB' | 'US';
  tzAbbr: string;
  isDst: boolean;
  color: string;
  active: boolean;
  progressPct: number;
  timeLabel: string;
}

export interface TradingSessionsSnapshot {
  utcClockLabel: string;
  utcMinutesOfDay: number;
  istClockLabel: string;
  istMinutesOfDay: number;
  displayOffsetLabel: string;
  sessions: TradingSessionStatus[];
  activeSessions: TradingSessionStatus[];
  /** Primary session displayed when only one pill is shown */
  pillSession: TradingSessionPill;
  /** All currently running session pills (2 side-by-side during London/NY or Asia/London overlap) */
  pillSessions: TradingSessionPill[];
  summaryText: string;
}

export interface SessionBoxRange {
  id: string;
  sessionId: TradingSessionId;
  name: string;
  shortName: string;
  chartLabel: string;
  color: string;
  fillRgba: string;
  borderRgba: string;
  dayStartUtc: number;
  startTime: number;
  endTime: number;
  firstCandleTime: number;
  lastCandleTime: number;
  high: number;
  low: number;
  rangePct: number;
  isLatestForSession: boolean;
}

interface DynamicSessionWindow {
  startHour: number;
  endHour: number;
  tzAbbr: string;
  isDst: boolean;
}

const tzFormatterCache = new Map<string, Intl.DateTimeFormat>();
const dayWindowCache = new Map<number, Record<TradingSessionId, DynamicSessionWindow>>();

function getTzFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = tzFormatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    tzFormatterCache.set(timeZone, fmt);
  }
  return fmt;
}

export function getTimeZoneOffsetMinutesAtUtc(timeZone: string, utcMs: number): number {
  const parts = getTzFormatter(timeZone).formatToParts(new Date(utcMs));
  let year = 0;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const p of parts) {
    if (p.type === 'year') year = Number(p.value);
    else if (p.type === 'month') month = Number(p.value);
    else if (p.type === 'day') day = Number(p.value);
    else if (p.type === 'hour') hour = Number(p.value) % 24;
    else if (p.type === 'minute') minute = Number(p.value);
    else if (p.type === 'second') second = Number(p.value);
  }
  const asUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  return Math.round((asUtcMs - utcMs) / 60_000);
}

/**
 * Resolves exact UTC session hours for Asia (JST fixed UTC+9), London (GMT UTC+0 / BST UTC+1),
 * and New York (EST UTC-5 / EDT UTC-4) for the UTC calendar day containing `dayStartUtcSec`.
 */
export function getSessionWindowsForUtcDay(
  dayStartUtcSec: number
): Record<TradingSessionId, DynamicSessionWindow> {
  const cached = dayWindowCache.get(dayStartUtcSec);
  if (cached) return cached;

  // Sample 12:00 UTC on the calendar date (well after Europe/London 01:00 UTC and America/New_York 07:00 UTC DST transitions)
  const noonUtcMs = (dayStartUtcSec + 12 * 3600) * 1000;

  const londonOffsetHours = getTimeZoneOffsetMinutesAtUtc('Europe/London', noonUtcMs) / 60;
  const londonDst = londonOffsetHours > 0;
  const nyOffsetHours = getTimeZoneOffsetMinutesAtUtc('America/New_York', noonUtcMs) / 60;
  const nyDst = nyOffsetHours > -5;

  const windows: Record<TradingSessionId, DynamicSessionWindow> = {
    asia: {
      startHour: 0,
      endHour: 9,
      tzAbbr: 'JST',
      isDst: false,
    },
    london: {
      startHour: 8 - londonOffsetHours,
      endHour: 17 - londonOffsetHours,
      tzAbbr: londonDst ? 'BST' : 'GMT',
      isDst: londonDst,
    },
    new_york: {
      startHour: 8 - nyOffsetHours,
      endHour: 17 - nyOffsetHours,
      tzAbbr: nyDst ? 'EDT' : 'EST',
      isDst: nyDst,
    },
  };

  if (dayWindowCache.size > 400) {
    dayWindowCache.clear();
  }
  dayWindowCache.set(dayStartUtcSec, windows);
  return windows;
}

function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, '0');
}

function formatMinutesAsClock(totalMinutes: number): string {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${pad2(h)}:${pad2(m)}`;
}

export function formatSessionDuration(totalMinutes: number): string {
  const clamped = Math.max(0, Math.ceil(totalMinutes));
  const hours = Math.floor(clamped / 60);
  const mins = clamped % 60;
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h`;
  return `${mins}m`;
}

export function getTradingSessionsSnapshot(nowMs: number = Date.now()): TradingSessionsSnapshot {
  const d = new Date(nowMs);
  const dayStartUtcSec = Math.floor(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000
  );
  const windows = getSessionWindowsForUtcDay(dayStartUtcSec);

  const utcHours = d.getUTCHours();
  const utcMins = d.getUTCMinutes();
  const utcSecs = d.getUTCSeconds();
  const utcMinutesOfDay = utcHours * 60 + utcMins + utcSecs / 60;
  const utcClockLabel = `${pad2(utcHours)}:${pad2(utcMins)}`;

  const istMinutesOfDay =
    ((utcMinutesOfDay + DISPLAY_UTC_OFFSET_MINUTES) % 1440 + 1440) % 1440;
  const istClockLabel = `${pad2(Math.floor(istMinutesOfDay / 60))}:${pad2(
    Math.floor(istMinutesOfDay % 60)
  )}`;

  const sessions: TradingSessionStatus[] = TRADING_SESSIONS.map((def) => {
    const win = windows[def.id];
    const startMin = win.startHour * 60;
    const endMin = win.endHour * 60;
    const durationMin = endMin - startMin;
    const active = utcMinutesOfDay >= startMin && utcMinutesOfDay < endMin;

    let progressPct = 0;
    let minutesRemaining = 0;
    let minutesUntilOpen = 0;

    if (active) {
      const elapsed = utcMinutesOfDay - startMin;
      progressPct = Math.max(0, Math.min(100, (elapsed / durationMin) * 100));
      minutesRemaining = Math.max(0, endMin - utcMinutesOfDay);
    } else {
      minutesUntilOpen =
        utcMinutesOfDay < startMin
          ? startMin - utcMinutesOfDay
          : 1440 - utcMinutesOfDay + startMin;
    }

    const istStartMin = ((startMin + DISPLAY_UTC_OFFSET_MINUTES) % 1440 + 1440) % 1440;
    const istEndMin = ((endMin + DISPLAY_UTC_OFFSET_MINUTES) % 1440 + 1440) % 1440;

    return {
      id: def.id,
      name: def.name,
      shortName: def.shortName,
      chartLabel: def.chartLabel,
      flag: def.flag,
      startHour: win.startHour,
      endHour: win.endHour,
      istStartHour: istStartMin / 60,
      istEndHour: istEndMin / 60,
      tzAbbr: win.tzAbbr,
      isDst: win.isDst,
      color: def.color,
      timeWindowLabel: `${formatMinutesAsClock(istStartMin)}–${formatMinutesAsClock(istEndMin)}`,
      utcTimeWindowLabel: `${formatMinutesAsClock(startMin)}–${formatMinutesAsClock(endMin)}`,
      active,
      progressPct,
      minutesRemaining,
      minutesUntilOpen,
    };
  });

  const activeSessions = sessions.filter((s) => s.active);
  const inactiveSessions = sessions
    .filter((s) => !s.active)
    .sort((a, b) => a.minutesUntilOpen - b.minutesUntilOpen);
  const nextUpcoming = inactiveSessions[0] ?? sessions[0];

  const primaryActive =
    activeSessions.length > 0 ? activeSessions[activeSessions.length - 1] : null;

  let pillSession: TradingSessionPill;
  let pillSessions: TradingSessionPill[];
  let summaryText: string;

  if (primaryActive) {
    const pctRounded = Math.round(primaryActive.progressPct);
    const activeNames =
      activeSessions.length > 1
        ? `${activeSessions.map((s) => s.name).join(' / ')} overlap`
        : `${primaryActive.name} session`;

    summaryText = nextUpcoming
      ? `${activeNames}, ${pctRounded}% through. ${nextUpcoming.name} opens in ${formatSessionDuration(nextUpcoming.minutesUntilOpen)}.`
      : `${activeNames}, ${pctRounded}% through.`;

    pillSessions = activeSessions.map((s) => ({
      id: s.id,
      name: s.name,
      shortName: s.shortName,
      flag: s.flag,
      tzAbbr: s.tzAbbr,
      isDst: s.isDst,
      color: s.color,
      active: true,
      progressPct: s.progressPct,
      timeLabel: formatSessionDuration(s.minutesRemaining),
    }));

    pillSession = pillSessions[pillSessions.length - 1];
  } else {
    // Rollover window between New York close (21:00 UTC EDT / 22:00 UTC EST) and Asia open (00:00 UTC)
    const nyCloseMin = windows.new_york.endHour * 60;
    const rolloverDurationMin = Math.max(60, 1440 - nyCloseMin);
    const gapElapsed = Math.max(0, utcMinutesOfDay - nyCloseMin);
    const gapPct = Math.max(0, Math.min(100, (gapElapsed / rolloverDurationMin) * 100));
    summaryText = `Rollover window. ${nextUpcoming.name} opens in ${formatSessionDuration(nextUpcoming.minutesUntilOpen)}.`;

    pillSession = {
      id: nextUpcoming.id,
      name: nextUpcoming.name,
      shortName: nextUpcoming.shortName,
      flag: nextUpcoming.flag,
      tzAbbr: nextUpcoming.tzAbbr,
      isDst: nextUpcoming.isDst,
      color: nextUpcoming.color,
      active: false,
      progressPct: gapPct,
      timeLabel: `in ${formatSessionDuration(nextUpcoming.minutesUntilOpen)}`,
    };
    pillSessions = [pillSession];
  }

  return {
    utcClockLabel,
    utcMinutesOfDay,
    istClockLabel,
    istMinutesOfDay,
    displayOffsetLabel: 'UTC+5:30',
    sessions,
    activeSessions,
    pillSession,
    pillSessions,
    summaryText,
  };
}

/**
 * Computes tightly bounded High–Low session range boxes (ASIA / LONDON / NEW YORK)
 * with automatic per-day DST adjustment (GMT/BST for London, EST/EDT for New York).
 */
export function computeSessionBoxes(klines: BybitKline[]): SessionBoxRange[] {
  if (klines.length < 2) return [];

  const firstTime = klines[0].time;
  const lastTime = klines[klines.length - 1].time;
  if (!Number.isFinite(firstTime) || !Number.isFinite(lastTime) || lastTime <= firstTime) {
    return [];
  }

  // Skip noisy boxes on Daily/Weekly/Monthly timeframes where 1 bar >= 24h
  let minStep = Infinity;
  const checkStart = Math.max(1, klines.length - 20);
  for (let i = checkStart; i < klines.length; i += 1) {
    const dt = klines[i].time - klines[i - 1].time;
    if (dt > 0 && dt < minStep) minStep = dt;
  }
  if (!Number.isFinite(minStep) || minStep >= 86400) return [];

  const firstDayUtc = Math.floor(firstTime / 86400) * 86400;
  const lastDayUtc = Math.floor(lastTime / 86400) * 86400;
  const startDayUtc = Math.max(firstDayUtc, lastDayUtc - 14 * 86400);

  const boxes: SessionBoxRange[] = [];

  for (let day = startDayUtc; day <= lastDayUtc; day += 86400) {
    const windows = getSessionWindowsForUtcDay(day);
    for (const session of TRADING_SESSIONS) {
      const win = windows[session.id];
      const sStart = day + win.startHour * 3600;
      const sEnd = day + win.endHour * 3600;
      if (sEnd <= firstTime || sStart > lastTime) continue;

      let high = -Infinity;
      let low = Infinity;
      let firstCandleTime = Infinity;
      let lastCandleTime = -Infinity;
      let count = 0;

      for (let i = 0; i < klines.length; i += 1) {
        const c = klines[i];
        if (c.time < sStart) continue;
        if (c.time >= sEnd) break;
        if (c.high > high) high = c.high;
        if (c.low < low) low = c.low;
        if (c.time < firstCandleTime) firstCandleTime = c.time;
        if (c.time > lastCandleTime) lastCandleTime = c.time;
        count += 1;
      }

      if (count === 0 || !Number.isFinite(high) || !Number.isFinite(low) || high <= low) {
        continue;
      }

      const rangePct = low > 0 ? ((high - low) / low) * 100 : 0;
      boxes.push({
        id: `${session.id}-${day}`,
        sessionId: session.id,
        name: session.name,
        shortName: session.shortName,
        chartLabel: session.chartLabel,
        color: session.color,
        fillRgba: session.fillRgba,
        borderRgba: session.borderRgba,
        dayStartUtc: day,
        startTime: sStart,
        endTime: Math.min(sEnd, lastCandleTime + minStep),
        firstCandleTime,
        lastCandleTime,
        high,
        low,
        rangePct,
        isLatestForSession: false,
      });
    }
  }

  // Flag the most recent box for each session (used for dotted right-extending H/L tags)
  const latestIdxBySession = new Map<TradingSessionId, number>();
  for (let i = 0; i < boxes.length; i += 1) {
    latestIdxBySession.set(boxes[i].sessionId, i);
  }
  for (const idx of latestIdxBySession.values()) {
    boxes[idx].isLatestForSession = true;
  }

  return boxes;
}
