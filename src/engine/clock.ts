import type { Sec, Show } from './types';

const clocks = new Map<string, Intl.DateTimeFormat>();
const DAY = 86400;

/**
 * What a clock on the wall at the venue reads, in seconds since the show day
 * began. Read from the time zone, not counted from midnight, so it is right on
 * the day the clocks change and for someone planning from another country.
 */
export function wallTime(date: string, zone: string, ms: number): Sec {
  let clock = clocks.get(zone);
  if (!clock) {
    const parts = { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' } as const;
    clocks.set(zone, (clock = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', ...parts })));
  }
  const at = Object.fromEntries(clock.formatToParts(ms).map((p) => [p.type, Number(p.value)]));
  const days = (Date.UTC(at.year!, at.month! - 1, at.day!) - Date.parse(`${date}T00:00:00Z`)) / (DAY * 1000);
  return days * DAY + at.hour! * 3600 + at.minute! * 60 + at.second!;
}

export function isZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return !!zone;
  } catch {
    return false;
  }
}

/** What the show clock reads at a real moment. */
export function showTime(show: Show, nowMs: number): Sec {
  if (show.phase === 'rehearsal' && show.clock) {
    const { at, show: base, rate } = show.clock;
    return Math.floor(base + ((nowMs - at) / 1000) * rate);
  }
  return wallTime(show.date, show.zone, nowMs);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 34200 -> "09:30" */
export function hhmm(sec: Sec): string {
  const day = ((Math.floor(sec) % 86400) + 86400) % 86400;
  return `${pad(Math.floor(day / 3600))}:${pad(Math.floor((day % 3600) / 60))}`;
}

/** 34205 -> "09:30:05" */
export function hhmmss(sec: Sec): string {
  return `${hhmm(sec)}:${pad(((Math.floor(sec) % 60) + 60) % 60)}`;
}

/** A length as a countdown: 754 -> "12:34", -65 -> "1:05", 4000 -> "1:06:40" */
export function count(sec: Sec): string {
  const s = Math.abs(Math.trunc(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** "9:30", "09.30", "9:30 am", "14:05" -> seconds, or null when it is not a time. */
export function parseTime(text: string): Sec | null {
  const m = /^\s*(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*(am|pm)?\s*$/i.exec(text);
  if (!m || (!m[2] && !m[3])) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const half = m[3]?.toLowerCase();
  if (half && (h < 1 || h > 12)) return null;
  if (half === 'pm' && h < 12) h += 12;
  if (half === 'am' && h === 12) h = 0;
  return h > 23 || min > 59 ? null : h * 3600 + min * 60;
}

/** The small hours after a late show belong to the same show. */
export const afterMidnight = (time: Sec, latest: Sec): Sec => (time < 6 * 3600 && latest >= 22 * 3600 ? time + DAY : time);

/**
 * "25", "25 min", "25m", "1h", "1h 15", "1:15", "0:25:00" -> seconds, or null.
 * "45:00" is minutes and seconds, since nobody plans a 45 hour cue. `inMinutes`
 * says the same of "03:00", when the rest of its column reads that way.
 */
export function parseLength(text: string, inMinutes = false): Sec | null {
  const t = text.trim().toLowerCase();
  const whole = (sec: number) => (sec ? Math.max(60, Math.round(sec / 60) * 60) : null);
  let m = /^(\d{1,3})\s*(?:m|min|mins|minutes)?$/.exec(t);
  if (m) return whole(Number(m[1]) * 60);
  m = /^(\d{1,2})\s*(?:h|hr|hour|hours)\s*(?:(\d{1,2})\s*(?:m|min|mins|minutes)?)?$/.exec(t);
  if (m) return whole((Number(m[1]) * 60 + Number(m[2] ?? 0)) * 60);
  m = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(t);
  if (m) return whole(Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]));
  m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (m) return inMinutes || clearlyMinutes(t) ? whole(Number(m[1]) * 60 + Number(m[2])) : whole((Number(m[1]) * 60 + Number(m[2])) * 60);
  return null;
}
export const clearlyMinutes = (text: string): boolean => /^\s*(0?[5-9]|[1-9]\d):\d{2}\s*$/.test(text);
