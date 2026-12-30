/**
 * Shared bits for the activity pages (grid, items, history): range keys, game days, paging.
 * A game day runs 11:50 UTC → 11:49 UTC next day and is named by its start date
 * (same as DAY_BOUNDARY_OFFSET_MINUTES in activity-processor), so "today" is still in progress.
 * Client-safe: no server imports (the activity page uses it too).
 */
import { CRON_HOUR_UTC, CRON_MINUTE_UTC } from '@/lib/utils';

const DAY_BOUNDARY_OFFSET_MINUTES = CRON_HOUR_UTC * 60 + CRON_MINUTE_UTC;

export const RANGES = ['7d', '14d', '30d', 'all'] as const;
export type RangeKey = (typeof RANGES)[number];
export const RANGE_DAYS: Record<Exclude<RangeKey, 'all'>, number> = { '7d': 7, '14d': 14, '30d': 30 };

export const parseRange = (v: string | null | undefined): RangeKey =>
  (RANGES as readonly string[]).includes(v ?? '') ? (v as RangeKey) : '7d';

export const gameDayOf = (d = new Date()): string =>
  new Date(d.getTime() - DAY_BOUNDARY_OFFSET_MINUTES * 60_000).toISOString().slice(0, 10);

export const addDays = (date: string, n: number): string =>
  new Date(new Date(date + 'T00:00:00Z').getTime() + n * 86_400_000).toISOString().slice(0, 10);

export const daysBetween = (a: string, b: string): number =>
  Math.round((new Date(b + 'T00:00:00Z').getTime() - new Date(a + 'T00:00:00Z').getTime()) / 86_400_000);

/** First game day of a range ending today (today included). null = all history. */
export function rangeStart(range: RangeKey, today = gameDayOf()): string | null {
  return range === 'all' ? null : addDays(today, -(RANGE_DAYS[range] - 1));
}

/** UTC instant where a game day starts (for created_at filters on raw events). */
export const gameDayStartIso = (day: string): string =>
  new Date(new Date(day + 'T00:00:00Z').getTime() + DAY_BOUNDARY_OFFSET_MINUTES * 60_000).toISOString();

/** Every row of a query, 1000 at a time (PostgREST caps a response at 1000 rows). */
export async function fetchAllRows<T>(
  build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  max = 50_000,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw new Error(error.message);
    const rows = (data as T[] | null) ?? [];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

/** Guild-activity event types grouped like the History filter chips. */
export const EVENT_GROUPS = {
  challenge: ['CHALLENGE_CONTRIBUTION'],
  quest: ['QUEST_CONTRIBUTION', 'STOCKPILE_QUEST_CONTRIBUTION'],
  stockpile: ['DEPOSITED_STOCKPILE'],
  raid: ['RAID_PARTICIPATION'],
  membership: ['JOINED_GUILD', 'LEFT_GUILD', 'KICKED', 'KICKED_FROM_GUILD'],
  other: [] as string[],
} as const;
export type EventGroup = keyof typeof EVENT_GROUPS;

export function eventGroup(type: string): EventGroup {
  for (const [g, types] of Object.entries(EVENT_GROUPS)) if ((types as readonly string[]).includes(type)) return g as EventGroup;
  return 'other';
}

export const isMembershipEvent = (type: string) => eventGroup(type) === 'membership';
