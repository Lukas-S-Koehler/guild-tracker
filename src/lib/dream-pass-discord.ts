/**
 * Dream Pass on Discord (step 15): posts to #hall-of-fame (live key `hall-of-fame`, append):
 *  - one launch post (how to earn, last month's champions, this month's top 5),
 *  - season-end champions card when a season is frozen (top 10 = Season Champions),
 *  - the combined daily digest (achievements, level milestones, ranks): src/lib/hall-of-fame-discord.ts.
 * Unbound or paused feed = pending items are marked announced so nothing piles up.
 * Discord-facing texts point to /pass, not the website (Discord is core).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { getLiveRow, publishLive, textPayloads, type PublishResult } from '@/lib/discord-live';
import { HALL_OF_FAME_KEY } from '@/lib/live-messages';
import { FIRST_SEASON, LIFETIME, MAX_LEVEL, PASS_SOURCES, SOURCE_ORDER, currentSeason, seasonLabel, xpForLevel } from '@/lib/dream-pass';
import { PASS_LAUNCH_POST_SETTING } from '@/lib/dream-pass-settings';
import type { Standing } from '@/lib/dream-pass-read';
import { COLORS, clampLines, embedPayloads, postDailyHallOfFame, type DigestResult, type Embed } from '@/lib/hall-of-fame-discord';

const MEDALS = ['🥇', '🥈', '🥉'];
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const who = (ign: string, discordId: string | null) => `**${ign}**${discordId ? ` <@${discordId}>` : ''}`;

export function standingLines(standings: Standing[]): string[] {
  return standings.map((s) => `${MEDALS[s.place - 1] ?? `**${s.place}.**`} ${who(s.ign, s.discord_id)} · Lv ${s.level} · ${fmt(s.xp)} XP`);
}

async function mainsOf(supabase: SupabaseClient, memberIds: string[]) {
  if (!memberIds.length) return new Map<string, { ign: string; discord: string | null }>();
  const { data } = await supabase.from('members').select('id, ign, discord_id').in('id', memberIds);
  return new Map((data ?? []).map((m) => [m.id as string, { ign: m.ign as string, discord: (m.discord_id as string | null) ?? null }]));
}

async function topOfSeason(supabase: SupabaseClient, season: string, n: number): Promise<Standing[]> {
  const { data } = await supabase.from('dream_pass_scores').select('member_id, xp, level').eq('season', season).eq('is_main', true).gt('xp', 0).order('xp', { ascending: false }).limit(n);
  const names = await mainsOf(supabase, (data ?? []).map((r) => r.member_id as string));
  return (data ?? []).map((r, i) => ({ place: i + 1, member_id: r.member_id, member_ids: [r.member_id], ign: names.get(r.member_id)?.ign ?? '?', xp: r.xp, level: r.level, discord_id: names.get(r.member_id)?.discord ?? null }));
}

export async function buildLaunchPost(supabase: SupabaseClient): Promise<string[]> {
  const season = currentSeason();
  const [{ data: last }, top] = await Promise.all([
    supabase.from('dream_pass_seasons').select('season, standings').gte('season', FIRST_SEASON).order('season', { ascending: false }).limit(1).maybeSingle(),
    topOfSeason(supabase, season, 5),
  ]);
  const { count } = await supabase.from('dream_pass_scores').select('member_id', { count: 'exact', head: true }).eq('season', LIFETIME).eq('is_main', true).gt('xp', 0);
  return [
    '# 🌌 The Dream Pass is live',
    `Every month is a new **season**: earn XP for what you do for the Dream and climb **${MAX_LEVEL} levels** (${fmt(xpForLevel(MAX_LEVEL))} XP), then ⭐ stars. Your alts count together as one account. Everything you earn also adds to your lifetime **Dream XP**, which sets your rank role.`,
    '',
    '### How to earn',
    ...SOURCE_ORDER.map((k) => `${PASS_SOURCES[k].emoji} **${PASS_SOURCES[k].label}** · ${PASS_SOURCES[k].hint}`),
    '',
    'Assaults are worth the most. The top 10 of each month become **Season Champions** (role until the next season ends).',
    '💬 Chat XP counts in member channels (guild chats, community, guides, shops), not in staff or bot channels. **/pass** → ℹ️ *How it works* lists them all, with the rules. Chatting also builds your own **Discord level**.',
    ...(last ? ['', `### 🏆 ${seasonLabel(last.season as string)} champions`, ...standingLines((last.standings ?? []) as Standing[])] : []),
    ...(top.length ? ['', `### 🔥 ${seasonLabel(season)} so far`, ...standingLines(top)] : []),
    '',
    `-# Type **/pass** to see your level. History counts: ${fmt(count ?? 0)} players already have Dream XP from the last months.`,
  ];
}

/** Season-end champions card: podium, places 4–10, season stats. */
export function buildSeasonPost(season: string, standings: Standing[], stats: { players: number; maxed: number; total: number }): Embed[] {
  const podium = standings.filter((s) => s.place <= 3);
  const rest = standings.filter((s) => s.place > 3);
  const lines = [
    ...podium.map((s) => `${MEDALS[s.place - 1]} ${who(s.ign, s.discord_id)}\n-# Lv ${s.level} · ${fmt(s.xp)} XP`),
    ...(rest.length ? ['', ...rest.map((s) => `\`${String(s.place).padStart(2, ' ')}\` **${s.ign}**${s.discord_id ? ` <@${s.discord_id}>` : ''} · Lv ${s.level} · ${fmt(s.xp)} XP`)] : []),
  ];
  return [{
    title: `🏆 ${seasonLabel(season)} · Season Champions`,
    description: clampLines(lines),
    color: COLORS.gold,
    fields: [
      { name: 'Players', value: fmt(stats.players), inline: true },
      { name: 'XP earned', value: fmt(stats.total), inline: true },
      { name: `Reached Lv ${MAX_LEVEL}`, value: fmt(stats.maxed), inline: true },
    ],
    footer: { text: 'Champions hold the Season Champion role until next season ends · New season started: /pass' },
  }];
}

export interface PassFeedResult {
  launch?: PublishResult | 'skipped';
  seasons: Array<{ season: string; result: PublishResult | 'unbound' }>;
  daily?: DigestResult;
}

/** Launch post (once), season-end posts, today's milestones. Call after runDreamPass. */
export async function postDreamPass(supabase: SupabaseClient): Promise<PassFeedResult> {
  const row = await getLiveRow(supabase, HALL_OF_FAME_KEY);
  const live = !!row?.enabled;
  const out: PassFeedResult = { seasons: [] };
  const now = new Date().toISOString();

  if (live) {
    const { data } = await supabase.from('app_settings').select('value').eq('key', PASS_LAUNCH_POST_SETTING).maybeSingle();
    if (!data?.value) {
      out.launch = await publishLive(supabase, HALL_OF_FAME_KEY, textPayloads(await buildLaunchPost(supabase)), { mode: 'append', force: true });
      if (out.launch.ok) await supabase.from('app_settings').upsert({ key: PASS_LAUNCH_POST_SETTING, value: now }, { onConflict: 'key' });
    } else out.launch = 'skipped';
  }

  // Season ends.
  const { data: seasons } = await supabase.from('dream_pass_seasons').select('season, standings').gte('season', FIRST_SEASON).is('announced_at', null).order('season');
  for (const s of seasons ?? []) {
    let result: PublishResult | 'unbound' = 'unbound';
    if (live) {
      const { data: rows } = await supabase.from('dream_pass_scores').select('xp, level').eq('season', s.season).eq('is_main', true).gt('xp', 0);
      const stats = { players: rows?.length ?? 0, maxed: (rows ?? []).filter((r) => r.level >= MAX_LEVEL).length, total: (rows ?? []).reduce((a, r) => a + r.xp, 0) };
      result = await publishLive(supabase, HALL_OF_FAME_KEY, embedPayloads(buildSeasonPost(s.season as string, (s.standings ?? []) as Standing[], stats)), { mode: 'append', force: true });
      if (!result.ok) { out.seasons.push({ season: s.season as string, result }); continue; } // retry tomorrow
    }
    await supabase.from('dream_pass_seasons').update({ announced_at: now }).eq('season', s.season);
    out.seasons.push({ season: s.season as string, result });
  }

  // Daily digest: achievements, level milestones, new ranks (one post).
  out.daily = await postDailyHallOfFame(supabase);
  return out;
}
