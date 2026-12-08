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
  stepOffsetFromLaunch,
  wavesFor,
  type AssaultConfig,
  type AssaultPingStep,
} from '@/lib/assault-service';
import { assaultEndUnix, listTrackedGuilds, syncRunForLaunch } from '@/lib/assault-conquest-service';
import { nextWaveUnix } from '@/lib/assault-rsvp';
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

  // A step fires at launch (or end) + offset, which may land on a different UTC day than
  // the launch (e.g. -1440 = 24h notice, end +24h final). Check launches from 3 days back..+2 days.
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
      // End-anchored steps (end ping, early results, next-wave cards, final) follow the real end:
      // the game's end time once seen live, else launch + planned waves (user rule 2026-12-08).
      let endUnix: number | null = null;
      const endOf = async () => (endUnix ??= await assaultEndUnix(config.guild_id, launchUnix, supabase));
      const fireOf = async (s: (typeof steps)[number]) =>
        (s.anchor === 'end' ? await endOf() : launchUnix) + s.offset_minutes * 60;
      const finalStep = steps.find(s => s.step_key === 'sync_25h');
      const dueSteps: typeof steps = [];
      for (const s of steps) {
        // Nothing anchored to the end fires before launch; skips the end lookup on future days.
        if (s.anchor === 'end' && nowUnix < launchUnix) continue;
        const fireUnix = await fireOf(s);
        // Stat syncs catch up for 48h if a tick was missed (idempotent); everything else only within the grace window.
        const grace = s.step_key.startsWith('sync_') ? 48 * 3600 : GRACE_SECONDS;
        if (nowUnix < fireUnix || nowUnix - fireUnix > grace) continue;
        // Early results are pointless once the final is due
        if (s.step_key === 'sync_13h' && finalStep && nowUnix >= (await fireOf(finalStep))) continue;
        // pre-launch notices are pointless once the assault has started
        if (s.anchor !== 'end' && s.offset_minutes < 0 && nowUnix > launchUnix) continue;
        dueSteps.push(s);
      }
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
          // Next-wave cards (who's assaulting + next moves + potion nudge + pinned board), a couple of
          // hours after this wave ends, for the next scheduled wave.
          if (step.step_key === WAVE_CARDS) {
            try {
              await markSent(config.guild_id, step.id, launchDate);
            } catch {
              results.push({ guild_id: config.guild_id, step_key: step.step_key, launch_date: launchDate, ok: true, skipped: 'claimed by another run' });
              continue;
            }
            const next = await nextWaveUnix(config.guild_id);
            if (!next) {
              results.push({ guild_id: config.guild_id, step_key: step.step_key, launch_date: launchDate, ok: true, skipped: 'no next wave scheduled' });
              continue;
            }
            const r = await postWaveCards(supabase, config.guild_id, config.announcement_channel_id, next);
            if (!r.ok) console.warn('[assault-scheduler] wave cards', config.guild_id, r.errors);
            results.push({ guild_id: config.guild_id, step_key: step.step_key, launch_date: launchDate, ok: r.ok, ...(r.ok ? {} : { error: r.errors.join('; ') }) });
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
            // The cards normally go out a couple of hours after the previous wave ends (wave_cards).
            // Only when no earlier wave posts them (first assault after a break, step off) do they come here.
            if (!cardsComeEarlier(config, steps, launchUnix)) {
              const extra = await postWaveCards(supabase, config.guild_id, config.announcement_channel_id, launchUnix);
              if (!extra.ok) console.warn('[assault-scheduler] day-ahead roster', config.guild_id, extra.errors);
            }
            // Otherwise the cards step also hands this wave the Assaulter role; doing it now could pull
            // the role off players still fighting the previous wave.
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

const WAVE_CARDS = 'wave_cards';

/** Cards + pinned board for a wave, then the Assaulter role synced to its players. */
async function postWaveCards(supabase: ReturnType<typeof createAdminClient>, guildId: string, channelId: string, waveUnix: number) {
  const r = await postDayAheadRoster(supabase, guildId, channelId).catch((e) => ({ ok: false, errors: [String(e)] }));
  await syncAssaulterRole(guildId, waveUnix, supabase).catch((e) => console.warn('[assault-scheduler] assaulter role', guildId, e));
  return r;
}

/**
 * Will an earlier wave's wave_cards step post the cards for the wave at `launchUnix`? True when the
 * step is on and a wave launched in the 2 days before ends (planned length) at least 2h before this one.
 */
function cardsComeEarlier(config: AssaultConfig, steps: AssaultPingStep[], launchUnix: number) {
  const cards = steps.find((s) => s.step_key === WAVE_CARDS);
  if (!cards) return false;
  for (let d = 1; d <= 2; d++) {
    const day = new Date((launchUnix - d * 86400) * 1000);
    if (!isAssaultDay(config, day)) continue;
    const prev = todayLaunchUnix(config.launch_time_utc, day);
    const fire = prev + stepOffsetFromLaunch(cards, wavesFor(config, utcDateString(day))) * 60;
    return fire < launchUnix;
  }
  return false;
}

export async function GET(req: NextRequest) {
  return POST(req);
}
