export interface TimezoneOption {
  id: string;
  label: string;
  utcTag: string;
}

export const TIMEZONE_OPTIONS: readonly TimezoneOption[] = [
  { id: 'UTC', label: '(UTC) Coordinated Universal Time', utcTag: 'UTC' },
  { id: 'Asia/Kolkata', label: '(UTC+5:30) Kolkata', utcTag: 'UTC+5:30' },
  { id: 'America/New_York', label: '(UTC-5) New York', utcTag: 'UTC-5' },
  { id: 'America/Chicago', label: '(UTC-6) Chicago', utcTag: 'UTC-6' },
  { id: 'America/Los_Angeles', label: '(UTC-8) Los Angeles', utcTag: 'UTC-8' },
  { id: 'Europe/London', label: '(UTC+0) London', utcTag: 'UTC+0' },
  { id: 'Europe/Berlin', label: '(UTC+1) Berlin / Frankfurt', utcTag: 'UTC+1' },
  { id: 'Asia/Dubai', label: '(UTC+4) Dubai', utcTag: 'UTC+4' },
  { id: 'Asia/Singapore', label: '(UTC+8) Singapore', utcTag: 'UTC+8' },
  { id: 'Asia/Hong_Kong', label: '(UTC+8) Hong Kong', utcTag: 'UTC+8' },
  { id: 'Asia/Tokyo', label: '(UTC+9) Tokyo', utcTag: 'UTC+9' },
  { id: 'Australia/Sydney', label: '(UTC+10) Sydney', utcTag: 'UTC+10' },
] as const;

export function getTimezoneOption(tzId: string): TimezoneOption {
  return TIMEZONE_OPTIONS.find((t) => t.id === tzId) ?? TIMEZONE_OPTIONS[0];
}

export function formatLiveClockInTimezone(
  nowMs: number,
  tzId: string,
  timeHoursFormat: '12h' | '24h' = '12h'
): string {
  const opt = getTimezoneOption(tzId);
  try {
    const formatted = new Intl.DateTimeFormat('en-US', {
      timeZone: opt.id,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: timeHoursFormat === '12h',
    }).format(new Date(nowMs));
    return `${formatted} ${opt.utcTag}`;
  } catch {
    const d = new Date(nowMs);
    return `${d.toISOString().slice(11, 19)} UTC`;
  }
}

export function formatChartTimestampInTimezone(
  unixSec: number,
  tzId: string,
  options: {
    timeHoursFormat?: '12h' | '24h';
    dayOfWeek?: boolean;
    includeTime?: boolean;
  } = {}
): string {
  const opt = getTimezoneOption(tzId);
  const { timeHoursFormat = '12h', dayOfWeek = false, includeTime = true } = options;
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: opt.id,
      weekday: dayOfWeek ? 'short' : undefined,
      day: '2-digit',
      month: 'short',
      year: '2-digit',
      hour: includeTime ? '2-digit' : undefined,
      minute: includeTime ? '2-digit' : undefined,
      hour12: includeTime ? timeHoursFormat === '12h' : undefined,
    }).format(new Date(unixSec * 1000));
  } catch {
    return new Date(unixSec * 1000).toISOString().slice(0, 16).replace('T', ' ');
  }
}

export function formatTickMarkInTimezone(
  unixSec: number,
  tickMarkType: number,
  tzId: string,
  timeHoursFormat: '12h' | '24h' = '12h'
): string {
  const opt = getTimezoneOption(tzId);
  const date = new Date(unixSec * 1000);
  try {
    // Lightweight Charts TickMarkType enum: 0=Year, 1=Month, 2=DayOfMonth, 3=Time, 4=TimeWithSeconds
    if (tickMarkType === 0) {
      return new Intl.DateTimeFormat('en-US', { timeZone: opt.id, year: 'numeric' }).format(date);
    }
    if (tickMarkType === 1) {
      return new Intl.DateTimeFormat('en-US', { timeZone: opt.id, month: 'short' }).format(date);
    }
    if (tickMarkType === 2) {
      return new Intl.DateTimeFormat('en-US', { timeZone: opt.id, day: 'numeric' }).format(date);
    }
    return new Intl.DateTimeFormat('en-US', {
      timeZone: opt.id,
      hour: '2-digit',
      minute: '2-digit',
      hour12: timeHoursFormat === '12h',
    }).format(date);
  } catch {
    return date.toISOString().slice(11, 16);
  }
}
