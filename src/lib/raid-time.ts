/**
 * Raid clock: Dream raids are planned on central European time (CET/CEST), so they follow EU
 * summer time (last Sunday of March / October, 01:00 UTC; the US changes on other dates).
 * Everything raid-related (reminder pings, /raid, the #raid-pings schedule, the admin panel and
 * the leadership heads-up) stores and shows times as CET/CEST wall-clock times and converts to UTC
 * per day with these helpers. Pure Intl, no deps, safe in server and client code.
 */

export const RAID_TZ = 'Europe/Berlin';
/** Label for raid clock times at an instant: "CET" in winter, "CEST" in summer. */
export const raidTz = (at = Date.now()) => (tzOffsetMin(at, RAID_TZ) > 60 ? 'CEST' : 'CET');
/** Season-neutral label for texts about the rule itself. */
export const RAID_TZ_NAME = 'CET/CEST';
/** How many days before a clock change the heads-ups start (schedule embed, pings, leadership post). */
export const DST_NOTICE_DAYS = 7;
/** How many days after a clock change pings keep a "moved" note. */
export const DST_AFTER_DAYS = 3;

const DAY = 86_400_000;

function partsIn(at: number, tz: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', weekday: 'short',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(at));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '0';
  return {
    y: Number(get('year')), m: Number(get('month')), d: Number(get('day')),
    h: Number(get('hour')) % 24, mi: Number(get('minute')), s: Number(get('second')),
    dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')),
  };
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** UTC offset of `tz` in minutes at an instant (EST = -300, EDT = -240). */
export function tzOffsetMin(at: number, tz = RAID_TZ): number {
  const p = partsIn(at, tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
  return Math.round((asUtc - Math.floor(at / 1000) * 1000) / 60_000);
}

/** Wall-clock date (YYYY-MM-DD), weekday (0=Sun) and HH:MM in `tz` at an instant. */
export function zonedNow(at = Date.now(), tz = RAID_TZ): { date: string; dow: number; hhmm: string } {
  const p = partsIn(at, tz);
  return { date: ymd(p.y, p.m, p.d), dow: p.dow, hhmm: `${pad(p.h)}:${pad(p.mi)}` };
}

/** YYYY-MM-DD shifted by n calendar days. */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** UTC ms of wall-clock `hhmm` on `date` in `tz` (a time skipped by spring-forward is off by the hour; raids never sit there). */
export function zonedToUtc(date: string, hhmm: string, tz = RAID_TZ): number {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const off1 = tzOffsetMin(guess, tz);
  const t = guess - off1 * 60_000;
  const off2 = tzOffsetMin(t, tz);
  return off2 === off1 ? t : guess - off2 * 60_000;
}

/** UTC "HH:MM" for wall-clock `hhmm` in `tz` on `date` (default: today in tz). */
export function utcHHMMFor(hhmm: string, date?: string, tz = RAID_TZ): string {
  const t = new Date(zonedToUtc(date ?? zonedNow(Date.now(), tz).date, hhmm, tz));
  return `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
}

/** Wall-clock HH:MM in `tz` for a UTC "HH:MM[:SS]" on a given day (default today). Used to backfill legacy rows. */
export function zonedHHMMForUtc(utc: string, at = Date.now(), tz = RAID_TZ): string {
  const [h, m] = utc.split(':').map(Number);
  const now = new Date(at);
  return zonedNow(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, m), tz).hhmm;
}

/**
 * Next instant (≥ `from`) the wall clock in `tz` reads `hhmm`, optionally only on wall-clock
 * weekdays `days` (0=Sun; empty/null = every day).
 */
export function nextOccurrence(hhmm: string, opts: { from?: number; tz?: string; days?: number[] | null } = {}): number {
  const { from = Date.now(), tz = RAID_TZ, days } = opts;
  const today = zonedNow(from, tz).date;
  for (let i = 0; i < 9; i++) {
    const date = addDays(today, i);
    const t = zonedToUtc(date, hhmm, tz);
    if (t < from) continue;
    if (days?.length && !days.includes(zonedNow(t, tz).dow)) continue;
    return t;
  }
  return zonedToUtc(addDays(today, 1), hhmm, tz);
}

export interface ClockChange {
  /** UTC ms of the change. */
  at: number;
  /** Wall-clock date of the change in tz. */
  date: string;
  fromOffset: number;
  toOffset: number;
  /** true = clocks spring forward (daylight saving starts). */
  springForward: boolean;
  /** Minutes raids move in UTC (negative = earlier). */
  utcShiftMin: number;
}

function findChange(lo: number, hi: number, tz: string): ClockChange {
  const fromOffset = tzOffsetMin(lo, tz);
  const toOffset = tzOffsetMin(hi, tz);
  while (hi - lo > 60_000) {
    const mid = Math.floor((lo + hi) / 2);
    if (tzOffsetMin(mid, tz) === fromOffset) lo = mid; else hi = mid;
  }
  const at = Math.floor(lo / 60_000) * 60_000 + 60_000; // changes happen on a whole minute
  return {
    at, date: zonedNow(at, tz).date, fromOffset, toOffset,
    springForward: toOffset > fromOffset, utcShiftMin: fromOffset - toOffset,
  };
}

/** Next clock change in `tz` after `from` within `horizonDays` (null if none, e.g. a zone without DST). */
export function nextClockChange(from = Date.now(), tz = RAID_TZ, horizonDays = 400): ClockChange | null {
  let prev = from;
  let off = tzOffsetMin(prev, tz);
  for (let i = 1; i <= horizonDays; i++) {
    const t = from + i * DAY;
    const o = tzOffsetMin(t, tz);
    if (o !== off) return findChange(prev, t, tz);
    prev = t; off = o;
  }
  return null;
}

/** Most recent clock change in `tz` before `from` within `backDays` (null if none). */
export function lastClockChange(from = Date.now(), tz = RAID_TZ, backDays = 400): ClockChange | null {
  let next = from;
  let off = tzOffsetMin(next, tz);
  for (let i = 1; i <= backDays; i++) {
    const t = from - i * DAY;
    const o = tzOffsetMin(t, tz);
    if (o !== off) return findChange(t, next, tz);
    next = t; off = o;
  }
  return null;
}

/** Days (rounded up) until an instant. */
export const daysUntil = (at: number, from = Date.now()) => Math.max(0, Math.ceil((at - from) / DAY));

/** "daylight saving starts" / "daylight saving ends". */
export const changeName = (c: ClockChange) => (c.springForward ? 'EU summer time starts' : 'EU summer time ends');
/** "1 hour earlier" / "1 hour later" (in UTC and for anyone whose clock doesn't change that day). */
export function shiftPhrase(c: ClockChange): string {
  const h = Math.abs(c.utcShiftMin) / 60;
  return `${h === 1 ? '1 hour' : `${h} hours`} ${c.utcShiftMin < 0 ? 'earlier' : 'later'}`;
}

/** Discord timestamp tag. */
export const dts = (ms: number, style: 't' | 'T' | 'd' | 'D' | 'f' | 'F' | 'R' = 't') => `<t:${Math.floor(ms / 1000)}:${style}>`;

/** CET/CEST wall time (HH:MM) of a raid reminder row; legacy rows without time_local use today's equivalent of time_utc. */
export const reminderLocal = (r: { time_local?: string | null; time_utc: string }) => (r.time_local ?? zonedHHMMForUtc(r.time_utc)).slice(0, 5);
