import { NextRequest, NextResponse } from 'next/server';
import { postToChannelRich } from '@/lib/discord-api';
import { rsvpComponents } from '@/lib/assault-rsvp';
import { isDayAheadStep, renderStepMessage } from '@/lib/assault-ping-targets';
import { hasRosterBoard, postDayAheadRoster } from '@/lib/roster-discord';
import { syncAssaulterRole } from '@/lib/assault-ping-role';
import {
  listAssaultConfigs,
  listSteps,
  isAlreadySent,
  markSent,
  releaseSent,
  setSentMessageId,
  getGuildName,
  nowHHMM,
  isAssaultDay,
} from '@/lib/assault-service';
import { listTrackedGuilds, syncRunForLaunch } from '@/lib/assault-conquest-service';
import { todayLaunchUnix, utcDateString } from '@/lib/assault-template';
import { runFetchWatchdog } from '@/lib/fetch-runs';
import { createAdminClient } from '@/lib/supabase-server';

export const dynamic = 'force-dynamic';

// Hit by pg_cron every minute AND a GitHub Actions backup every 5 min.
// A step is "due" once its fire time has passed, within a grace window, so a
// missed tick never drops a ping. Dedup (assault_sent_pings) prevents repeats.
const GRACE_SECONDS = 30 * 60;
export async function POST(req: NextRequest) {
  const authHeader = req.headers.get('Authorization');
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const now = new Date();
  const currentHHMM = nowHHMM(now);
  const nowUnix = Math.floor(now.getTime() / 1000);

  const results: Array<{ guild_id: string; step_key: string; launch_date: string; ok: boolean; error?: string; skipped?: string }> = [];

  // A step fires at launch + offset, which may land on a different UTC day than
  // the launch (e.g. -1440 = 24h notice). Check launches from yesterday..+2 days.
  const DAY_SPAN = [-3, -2, -1, 0, 1, 2];

  const supabase = createAdminClient();
  const configs = await listAssaultConfigs();
  const trackedByGuild = new Map((await listTrackedGuilds()).map(t => [t.guild_id, t]));
  for (const config of configs) {
    if (!config.announcement_channel_id) continue;

    const steps = (await listSteps(config.guild_id)).filter(s => s.enabled);
    if (steps.length === 0) continue;
    const guildName = await getGuildName(config.guild_id);

    for (const dayDelta of DAY_SPAN) {
      const launchDay = new Date(Date.UTC(
        now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + dayDelta, 12, 0, 0
      ));
      if (!isAssaultDay(config, launchDay)) continue;

      const launchDate = utcDateString(launchDay);
      const launchUnix = todayLaunchUnix(config.launch_time_utc, launchDay);
      const dueSteps = steps.filter(s => {
        const fireUnix = launchUnix + s.offset_minutes * 60;
        // Stat syncs catch up for 48h if a tick was missed (idempotent); everything else only within the grace window.
        const grace = s.step_key.startsWith('sync_') ? 48 * 3600 : GRACE_SECONDS;
        if (nowUnix < fireUnix || nowUnix - fireUnix > grace) return false;
        // An interim 13h update is pointless once the 25h final is due
        if (s.step_key === 'sync_13h' && nowUnix >= launchUnix + 1500 * 60) return false;
        // pre-launch notices are pointless once the assault has started
        if (s.offset_minutes < 0 && nowUnix > launchUnix) return false;
        return true;
      });
      if (dueSteps.length === 0) continue;

      for (const step of dueSteps) {
        try {
          if (await isAlreadySent(config.guild_id, step.id, launchDate)) {
            results.push({ guild_id: config.guild_id, step_key: step.step_key, launch_date: launchDate, ok: true, skipped: 'already sent' });
            continue;
          }
          // Stat-sync steps: pull conquest data and post stats instead of a template message
          if (step.step_key === 'sync_13h' || step.step_key === 'sync_25h') {
            const tracked = trackedByGuild.get(config.guild_id);
            await markSent(config.guild_id, step.id, launchDate);
            const r = tracked
              ? await syncRunForLaunch(tracked, launchUnix, step.step_key === 'sync_25h', { requireActivity: true }).catch(e => ({ ok: false, error: String(e) }))
              : { ok: false, error: 'no conquest config / api key' };
            if (r.ok && 'skipped' in r && r.skipped) {
              // no assault activity for this launch: keep the claim so we don't re-check every tick
              results.push({ guild_id: config.guild_id, step_key: step.step_key, launch_date: launchDate, ok: true, skipped: r.skipped });
            } else if (!r.ok) {
              await releaseSent(config.guild_id, step.id, launchDate); // retry next tick within grace
              results.push({ guild_id: config.guild_id, step_key: step.step_key, launch_date: launchDate, ok: false, error: r.error });
            } else {
              results.push({ guild_id: config.guild_id, step_key: step.step_key, launch_date: launchDate, ok: true });
            }
            continue;
          }
          // Claim first (unique constraint) so overlapping runs can't double-post.
          try {
            await markSent(config.guild_id, step.id, launchDate);
          } catch {
            results.push({ guild_id: config.guild_id, step_key: step.step_key, launch_date: launchDate, ok: true, skipped: 'claimed by another run' });
            continue;
          }
          // Day-ahead notices ping the member role; later pings only the in + maybe players (assault-ping-targets).
          const msg = await renderStepMessage(config, step, guildName, launchUnix, supabase);
          const dayAhead = isDayAheadStep(step);
          // Day-ahead notices carry the RSVP buttons, unless the pinned board is reposted right under them.
          const withButtons = dayAhead && !(await hasRosterBoard(supabase, config.guild_id));
          const res = await postToChannelRich(config.announcement_channel_id, {
            content: msg.content,
            allowed_mentions: msg.allowed_mentions,
            ...(withButtons ? { components: rsvpComponents(config.guild_id, launchUnix) } : {}),
          });
          if (!res.ok) {
            await releaseSent(config.guild_id, step.id, launchDate); // allow retry next tick
            results.push({ guild_id: config.guild_id, step_key: step.step_key, launch_date: launchDate, ok: false, error: res.error });
            continue;
          }
          if (dayAhead) {
            // Who's assaulting + next moves + potion nudge, then the pinned board fresh below it.
            const extra = await postDayAheadRoster(supabase, config.guild_id, config.announcement_channel_id).catch((e) => ({ ok: false, errors: [String(e)] }));
            if (!extra.ok) console.warn('[assault-scheduler] day-ahead roster', config.guild_id, extra.errors);
            // Hand out the Assaulter role early so people see they're on for the wave.
            await syncAssaulterRole(config.guild_id, launchUnix, supabase).catch((e) => console.warn('[assault-scheduler] assaulter role', config.guild_id, e));
          }
          await setSentMessageId(config.guild_id, step.id, launchDate, res.messageId);
          results.push({ guild_id: config.guild_id, step_key: step.step_key, launch_date: launchDate, ok: true });
        } catch (err) {
          results.push({ guild_id: config.guild_id, step_key: step.step_key, launch_date: launchDate, ok: false, error: String(err) });
        }
      }
    }
  }

  // Activity fetch watchdog piggybacks on this tick: pg_cron keeps firing even when GitHub's cron is late.
  let watchdog: string[] = [];
  try {
    watchdog = (await runFetchWatchdog(supabase, now)).alerts;
  } catch (e) {
    console.warn('[assault-scheduler] fetch watchdog failed', e);
  }

  return NextResponse.json({ ok: true, minute: currentHHMM, results, watchdog });
}

export async function GET(req: NextRequest) {
  return POST(req);
}
