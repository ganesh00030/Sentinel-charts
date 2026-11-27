import type { BybitKline } from '../../shared/types';

export type TradingSessionId = 'asia' | 'london' | 'new_york';

export interface TradingSessionDefinition {
  id: TradingSessionId;
  name: string;
  shortName: string;
  chartLabel: string;
  flag: 'JP' | 'GB' | 'US';
  /** Start hour in UTC [0..24) */
  startHour: number;
  /** End hour in UTC (0..24] */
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
    startHour: 13,
    endHour: 22,
    color: '#eab308',
    fillRgba: 'rgba(234, 179, 8, 0.08)',
    borderRgba: 'rgba(234, 179, 8, 0.65)',
  },
] as const;

export interface TradingSessionStatus {
  id: TradingSessionId;
  name: string;
  shortName: string;
  chartLabel: string;
  flag: 'JP' | 'GB' | 'US';
  startHour: number;
  endHour: number;
  color: string;
  timeWindowLabel: string;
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
  color: string;
  active: boolean;
  progressPct: number;
  timeLabel: string;
}

export interface TradingSessionsSnapshot {
  utcClockLabel: string;
  utcMinutesOfDay: number;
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

function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, '0');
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
  const utcHours = d.getUTCHours();
  const utcMins = d.getUTCMinutes();
  const utcSecs = d.getUTCSeconds();
  const utcMinutesOfDay = utcHours * 60 + utcMins + utcSecs / 60;
  const utcClockLabel = `${pad2(utcHours)}:${pad2(utcMins)}`;

  const sessions: TradingSessionStatus[] = TRADING_SESSIONS.map((def) => {
    const startMin = def.startHour * 60;
    const endMin = def.endHour * 60;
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

    return {
      id: def.id,
      name: def.name,
      shortName: def.shortName,
      chartLabel: def.chartLabel,
      flag: def.flag,
      startHour: def.startHour,
      endHour: def.endHour,
      color: def.color,
      timeWindowLabel: `${pad2(def.startHour)}:00–${pad2(def.endHour)}:00`,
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
      color: s.color,
      active: true,
      progressPct: s.progressPct,
      timeLabel: formatSessionDuration(s.minutesRemaining),
    }));

    pillSession = pillSessions[pillSessions.length - 1];
  } else {
    // 22:00–00:00 UTC rollover window (2h gap between New York close and Asia open)
    const gapElapsed = Math.max(0, utcMinutesOfDay - 22 * 60);
    const gapPct = Math.max(0, Math.min(100, (gapElapsed / 120) * 100));
    summaryText = `Rollover window. ${nextUpcoming.name} opens in ${formatSessionDuration(nextUpcoming.minutesUntilOpen)}.`;

    pillSession = {
      id: nextUpcoming.id,
      name: nextUpcoming.name,
      shortName: nextUpcoming.shortName,
      flag: nextUpcoming.flag,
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
    sessions,
    activeSessions,
    pillSession,
    pillSessions,
    summaryText,
  };
}

/**
 * Computes tightly bounded High–Low session range boxes (ASIA / LONDON / NEW YORK)
 * from intraday Bybit klines so chart overlays render crisp H/L rectangles with % range
 * and right-extending session high/low reference levels.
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
    for (const session of TRADING_SESSIONS) {
      const sStart = day + session.startHour * 3600;
      const sEnd = day + session.endHour * 3600;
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
