import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-server';
import { postToChannelRich } from '@/lib/discord-api';
import { RAID_TZ, zonedNow, utcHHMMFor } from '@/lib/raid-time';
import { pingDstNote } from '@/lib/raid-discord';

export const dynamic = 'force-dynamic';

interface Row {
  id: string;
  name: string;
  message: string;
  discord_channel_id: string;
  role_ping_id: string | null;
  days_of_week: number[] | null;
  time_utc: string;
  time_local?: string | null;
  timezone?: string | null;
}

// pg_cron fires this every minute. Reminders store a US Eastern wall-clock time (time_local), so
// they fire when the clock in their timezone reads that time: pings follow daylight saving.
// Rows without time_local (migration database/raid-reminders-dst.sql not run yet) keep the old
// fixed-UTC behaviour.
export async function POST(req: NextRequest) {
  const authHeader = req.headers.get('Authorization');
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const nowMs = Date.now();
  const now = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const utcMinute = `${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}`;
  const utcDow = now.getUTCDay(); // 0=Sun..6=Sat

  const supabase = createAdminClient();
  const { data, error } = await supabase.from('raid_reminders').select('*').eq('enabled', true);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const results: Array<{ id: string; name: string; ok: boolean; error?: string }> = [];
  const drift: Array<{ id: string; time_utc: string }> = [];
  for (const r of (data ?? []) as Row[]) {
    const days = r.days_of_week?.length ? r.days_of_week : null;
    const local = r.time_local?.slice(0, 5);
    let due: boolean;
    if (local) {
      const tz = r.timezone || RAID_TZ;
      const wall = zonedNow(nowMs, tz);
      due = wall.hhmm === local && (!days || days.includes(wall.dow));
      // Keep time_utc (display only) in step with daylight saving.
      const todayUtc = `${utcHHMMFor(local, wall.date, tz)}:00`;
      if (r.time_utc !== todayUtc) drift.push({ id: r.id, time_utc: todayUtc });
    } else {
      due = r.time_utc.slice(0, 5) === utcMinute && (!days || days.includes(utcDow));
    }
    if (!due) continue;

    const prefix = r.role_ping_id ? `<@&${r.role_ping_id}> ` : '';
    const note = local && (!r.timezone || r.timezone === RAID_TZ) ? pingDstNote(local, days, nowMs) : null;
    const payload: Record<string, unknown> = {
      content: `${prefix}${r.message}${note ? `\n${note}` : ''}`,
      allowed_mentions: r.role_ping_id ? { parse: [], roles: [r.role_ping_id] } : { parse: [] },
    };
    const res = await postToChannelRich(r.discord_channel_id, payload);
    results.push({ id: r.id, name: r.name, ok: res.ok, error: res.error });
  }

  for (const d of drift) {
    await supabase.from('raid_reminders').update({ time_utc: d.time_utc }).eq('id', d.id);
  }

  return NextResponse.json({ ok: true, fired: results.length, minute: utcMinute, results, refreshed: drift.length });
}

// Optional GET for manual smoke test
export async function GET(req: NextRequest) {
  return POST(req);
}
