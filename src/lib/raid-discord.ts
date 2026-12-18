import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { COLORS } from '@/lib/assault-embed';
import { getLiveRow, publishLive, type LivePayload } from '@/lib/discord-live';
import {
  RAID_TZ, RAID_TZ_SHORT, DST_NOTICE_DAYS, DST_AFTER_DAYS,
  nextOccurrence, nextClockChange, lastClockChange, utcHHMMFor, reminderET, addDays,
  changeName, shiftPhrase, dts, type ClockChange,
} from '@/lib/raid-time';

// Raid times in US Eastern server time (wall clock). They follow US daylight saving:
// the UTC time moves 1 h twice a year, the ET time never does.
const REGULAR_ET = ['06:00', '14:00'];
const CL25_ET = '10:00';
const EVENT_THIRD_ET = '15:00'; // "around"
/** Cursed Dreamers (CL 25 guild) runs the extra raid. */
export const CURSED_DREAMERS_ID = '576';

/** Upcoming clock change if it is within the notice window, else null. */
export function upcomingChange(now = Date.now(), days = DST_NOTICE_DAYS): ClockChange | null {
  const c = nextClockChange(now);
  return c && c.at - now <= days * 86_400_000 ? c : null;
}

/** Clock change that happened within the last `days`, else null. */
export function recentChange(now = Date.now(), days = DST_AFTER_DAYS): ClockChange | null {
  const c = lastClockChange(now, RAID_TZ, days + 1);
  return c && now - c.at <= days * 86_400_000 ? c : null;
}

/** First occurrence of an ET time after a clock change (Discord shows it in each reader's local time). */
const firstAfter = (et: string, c: ClockChange) => nextOccurrence(et, { from: c.at });

/** One-line rule shown under every raid schedule. */
export function dstRuleLine(now = Date.now()): string {
  const next = nextClockChange(now);
  return `Raids run on US Eastern server time (${RAID_TZ_SHORT}) and move with US daylight saving` +
    (next ? ` (next change ${dts(next.at, 'D')})` : '') + '. Times below are in your local time.';
}

/**
 * Raid times embed: shared by /raid and the live #raid-pings schedule message.
 * `live` drops the relative "in 3 hours" part, which goes stale in a message edited once a day.
 */
export function buildRaidEmbed({ live = false, cursed = true }: { live?: boolean; cursed?: boolean } = {}) {
  const now = Date.now();
  const slot = (et: string, prefix = '') => {
    const t = nextOccurrence(et, { from: now });
    return live ? `${prefix}${dts(t)} (${et} ${RAID_TZ_SHORT})` : `${prefix}${dts(t)} · ${dts(t, 'R')} (${et} ${RAID_TZ_SHORT})`;
  };
  const change = upcomingChange(now);
  const ets = [...REGULAR_ET, ...(cursed ? [CL25_ET] : [])];
  return {
    title: '⚔️ Raid Schedule',
    color: COLORS.purple,
    description: dstRuleLine(now),
    fields: [
      {
        name: '🗓️ Regular raids',
        value: REGULAR_ET.map(h => slot(h, '• ')).join('\n'),
        inline: false,
      },
      ...(cursed
        ? [{ name: '🔥 Cursed Dreamers only', value: `${slot(CL25_ET, '• ')}\nExtra raid for **CL25**`, inline: false }]
        : []),
      {
        name: '🎉 During events',
        value: `Two raids at the regular times, third raid at around ${slot(EVENT_THIRD_ET)}`,
        inline: false,
      },
      ...(change
        ? [{
            name: `⏰ Clock change ${dts(change.at, 'D')}`,
            value: `${changeName(change)}. Raids stay at the same server time, so in UTC they move **${shiftPhrase(change)}**. ` +
              `From then on, your times:\n${ets.map((et) => `• ${et} ${RAID_TZ_SHORT} → ${dts(firstAfter(et, change))}`).join('\n')}`,
            inline: false,
          }]
        : []),
    ],
  };
}

export function handleRaidCommand() {
  return NextResponse.json({ type: 4, data: { embeds: [buildRaidEmbed()] } });
}

/**
 * Small note appended to a raid reminder ping around a clock change, so nobody is surprised
 * when the ping shows up an hour off. `et` = the reminder's ET time, `days` = its ET weekdays.
 */
export function pingDstNote(et: string, days: number[] | null, now = Date.now()): string | null {
  const soon = upcomingChange(now);
  if (soon) {
    const next = nextOccurrence(et, { from: soon.at, days });
    return `-# ⏰ ${changeName(soon)} ${dts(soon.at, 'D')}: this ping stays at ${et} server time, so from then it comes at ${dts(next)} your time (${shiftPhrase(soon)} in UTC).`;
  }
  const past = recentChange(now);
  if (past) return `-# ⏰ ${changeName(past).replace('starts', 'started').replace('ends', 'ended')} ${dts(past.at, 'D')}: raid pings follow US server time and moved ${shiftPhrase(past)} in UTC.`;
  return null;
}

// ─── Leadership heads-up (live message 'raid-dst-notice') ────────────────────

export const RAID_DST_NOTICE_KEY = 'raid-dst-notice';

interface ReminderRow { name: string; time_local?: string | null; time_utc: string; days_of_week: number[] | null; enabled: boolean }


/**
 * Leadership post for the next clock change: what moves, by how much, and that nothing needs doing.
 * Built for whatever change comes next (preview works any time); the cron only posts it inside the notice window.
 */
export async function buildDstNotice(supabase: SupabaseClient, now = Date.now()): Promise<LivePayload[] | null> {
  const c = nextClockChange(now);
  if (!c) return null;
  const { data } = await supabase.from('raid_reminders').select('*').eq('enabled', true);
  const rows = ((data ?? []) as ReminderRow[]).map((r) => ({ ...r, et: reminderET(r) })).sort((a, b) => a.et.localeCompare(b.et));
  const before = addDays(c.date, -1);
  const after = addDays(c.date, 1);
  const utcLine = (et: string) => `${utcHHMMFor(et, before)} → **${utcHHMMFor(et, after)} UTC**`;
  const lines = [
    `## ⏰ Raid times shift ${dts(c.at, 'F')} (${dts(c.at, 'R')})`,
    `${changeName(c)}. Raids run on US Eastern server time, so they stay at the same **${RAID_TZ_SHORT}** time but move **${shiftPhrase(c)} in UTC**.`,
    '',
    '**Raids** (your local time after the change):',
    ...REGULAR_ET.map((et) => `• Regular ${et} ${RAID_TZ_SHORT}: ${utcLine(et)} · ${dts(firstAfter(et, c))}`),
    `• Cursed Dreamers CL25 ${CL25_ET} ${RAID_TZ_SHORT}: ${utcLine(CL25_ET)} · ${dts(firstAfter(CL25_ET, c))}`,
    '',
    rows.length ? '**Raid pings** (shift on their own):' : '**Raid pings:** none set up.',
    ...rows.map((r) => `• ${r.name}: ${r.et} ${RAID_TZ_SHORT}, ${utcLine(r.et)}`),
    '',
    '✅ Nothing to change: pings, `/raid` and the #raid-pings schedule switch automatically. Members see a heads-up on raid pings and in the schedule the week before.',
    c.springForward
      ? `-# Europe changes clocks later (last Sunday of March), so EU players see raids ${shiftPhrase(c)} on their clock until then. Countries without daylight saving keep the shift. Worth a mention in guild chat.`
      : `-# Europe already changed clocks (last Sunday of October), so EU players have seen raids 1 hour early since then; this puts them back to normal. Countries without daylight saving see raids ${shiftPhrase(c)} from now on. Worth a mention in guild chat.`,
  ];
  return [{ content: lines.join('\n'), allowed_mentions: { parse: [] } }];
}

/** Daily cron: post the leadership heads-up once per clock change, inside the notice window. */
export async function postDueDstNotice(supabase: SupabaseClient, now = Date.now()) {
  const c = upcomingChange(now);
  if (!c) return 'not-due';
  const row = await getLiveRow(supabase, RAID_DST_NOTICE_KEY);
  if (!row || !row.enabled) return 'unbound';
  const windowStart = c.at - (DST_NOTICE_DAYS + 1) * 86_400_000;
  if (row.last_published_at && new Date(row.last_published_at).getTime() >= windowStart) return 'posted';
  const payloads = await buildDstNotice(supabase, now);
  if (!payloads) return 'not-due';
  return publishLive(supabase, RAID_DST_NOTICE_KEY, payloads, { mode: 'append' });
}
