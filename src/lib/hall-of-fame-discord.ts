/**
 * #hall-of-fame daily digest (live key `hall-of-fame`, append): one post of embeds per game day.
 *  - 🏅 Achievements: new Silver+ unlocks grouped by tier (Crystal+ with what they were for,
 *    Gold one line per achievement, Silver collapsed into one small line). Bronze is site-only.
 *  - 🌌 Dream Pass: new level milestones of the running season + the top-3 race.
 *  - 🎖️ New ranks: lifetime Dream XP crossing a rank line (state in app_settings[RANKS_SEEN_SETTING];
 *    the first run seeds it silently).
 * Nothing new = no post. Unbound or paused feed = pending items are marked announced so nothing piles up.
 * Mentions render as names but never ping (allowed_mentions empty), same as before.
 * Called from the dream-pass cron after XP is recomputed (achievements are evaluated just before it).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { ACHIEVEMENT_BY_KEY, TIERS, type Achievement, type Tier } from '@/lib/achievements';
import { unlockRows, toPeople, type Person } from '@/lib/achievement-discord';
import { RANKS, rankFor } from '@/lib/achievement-ranks';
import { LIFETIME, MAX_LEVEL, currentSeason, seasonEnd, seasonLabel } from '@/lib/dream-pass';
import { clampLines, embedPayloads, getLiveRow, publishLive, type Embed, type PublishResult } from '@/lib/discord-live';

export { clampLines, embedPayloads, type Embed };
import { HALL_OF_FAME_KEY } from '@/lib/live-messages';

// ─── Embed helpers ───────────────────────────────────────────────────────────

export const COLORS = { gold: 0xf5c542, achievements: 0xa78bfa, pass: 0x60a5fa, kudos: 0x22d3ee } as const;
export const MEDALS = ['🥇', '🥈', '🥉'];
export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const short = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(Math.round(n)));

const mention = (id: string | null) => (id ? ` <@${id}>` : '');

// ─── Sections ────────────────────────────────────────────────────────────────

interface Unlock { person: Person; a: Achievement }

/** Achievements grouped by tier, highest first. */
export function achievementSection(people: Person[]): string {
  const unlocks: Unlock[] = people.flatMap((p) => p.achievements.map((a) => ({ person: p, a })));
  const lines: string[] = [];
  const tiers: Tier[] = ['dream', 'crystal', 'gold', 'silver'];
  for (const tier of tiers) {
    const inTier = unlocks.filter((u) => u.a.tier === tier);
    if (!inTier.length) continue;
    // One line per achievement, everyone who got it.
    const byKey = new Map<string, { a: Achievement; who: Person[] }>();
    for (const u of inTier) {
      const e = byKey.get(u.a.key) ?? { a: u.a, who: [] };
      e.who.push(u.person);
      byKey.set(u.a.key, e);
    }
    const groups = Array.from(byKey.values()).sort((x, y) => y.who.length - x.who.length || x.a.name.localeCompare(y.a.name));
    const names = (ps: Person[], withMention: boolean) => ps.map((p) => `**${p.ign}**${withMention ? mention(p.discord) : ''}`).join(', ');
    if (tier === 'silver') {
      const silver = groups.map((g) => `${g.a.name}: ${g.who.map((p) => p.ign).join(', ')}`).join(' · ');
      lines.push(`-# ${TIERS.silver.emoji} ${silver.length > 900 ? silver.slice(0, 897) + '…' : silver}`);
      continue;
    }
    const rare = TIERS[tier].rank >= TIERS.crystal.rank;
    for (const g of groups) {
      lines.push(`${TIERS[tier].emoji} **${g.a.name}** · ${names(g.who, rare)}`);
      if (rare) lines.push(`-# ${g.a.description}`);
    }
  }
  return clampLines(lines);
}

interface Named { ign: string; discord: string | null }

export function passSection(milestones: Array<Named & { level: number }>, top: Array<Named & { xp: number }>, season: string): string {
  const lines: string[] = [];
  const levels = Array.from(new Set(milestones.map((m) => m.level))).sort((a, b) => b - a);
  for (const l of levels) {
    const who = milestones.filter((m) => m.level === l).map((m) => `**${m.ign}**${l === MAX_LEVEL ? mention(m.discord) : ''}`).join(', ');
    lines.push(`${l === MAX_LEVEL ? '👑' : '⬆️'} **Lv ${l}** · ${who}`);
  }
  if (top.length) {
    if (lines.length) lines.push('');
    lines.push(`🔥 **Race** · ${top.map((t, i) => `${MEDALS[i]} ${t.ign} ${short(t.xp)}`).join(' · ')}`);
    lines.push(`-# Season ends <t:${Math.floor(Date.parse(`${seasonEnd(season)}T11:50:00Z`) / 1000)}:R>`);
  }
  return clampLines(lines);
}

// ─── Data ────────────────────────────────────────────────────────────────────

export const RANKS_SEEN_SETTING = 'hall_of_fame_ranks_seen';
const rankIndex = (key: string | undefined) => (key ? RANKS.findIndex((r) => r.key === key) : -1);

async function mainsOf(supabase: SupabaseClient, ids: string[]) {
  if (!ids.length) return new Map<string, Named>();
  const { data } = await supabase.from('members').select('id, ign, discord_id').in('id', ids);
  return new Map((data ?? []).map((m) => [m.id as string, { ign: m.ign as string, discord: (m.discord_id as string | null) ?? null }]));
}

async function lifetimeMains(supabase: SupabaseClient) {
  const out: Array<{ account_key: string; member_id: string; xp: number }> = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('dream_pass_scores').select('account_key, member_id, xp').eq('season', LIFETIME).eq('is_main', true).order('member_id').range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as typeof out));
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** Accounts whose rank went up since the last digest, plus the new state to save. */
async function rankUps(supabase: SupabaseClient) {
  const [{ data: seenRow }, mains] = await Promise.all([
    supabase.from('app_settings').select('value').eq('key', RANKS_SEEN_SETTING).maybeSingle(),
    lifetimeMains(supabase),
  ]);
  let seen: Record<string, string> | null = null;
  try { seen = seenRow?.value ? JSON.parse(seenRow.value as string) : null; } catch { seen = null; }
  const next: Record<string, string> = {};
  const ups: Array<{ member_id: string; rank: (typeof RANKS)[number] }> = [];
  for (const m of mains) {
    const r = rankFor(m.xp);
    if (!r) continue;
    next[m.account_key] = r.key;
    if (seen && rankIndex(r.key) > rankIndex(seen[m.account_key])) ups.push({ member_id: m.member_id, rank: r });
  }
  // Keep accounts that vanished this run (regrouped / no rows) so they don't re-announce later.
  if (seen) for (const [k, v] of Object.entries(seen)) if (!(k in next)) next[k] = v;
  return { ups: seen ? ups : [], next };
}

async function topOfSeason(supabase: SupabaseClient, season: string, n: number) {
  const { data } = await supabase.from('dream_pass_scores').select('member_id, xp').eq('season', season).eq('is_main', true).gt('xp', 0).order('xp', { ascending: false }).limit(n);
  const names = await mainsOf(supabase, (data ?? []).map((r) => r.member_id as string));
  return (data ?? []).map((r) => ({ ...(names.get(r.member_id as string) ?? { ign: '?', discord: null }), xp: r.xp as number }));
}

// ─── Daily post ──────────────────────────────────────────────────────────────

export interface DigestResult {
  digest: PublishResult | 'nothing' | 'unbound';
  unlocks: number;
  milestones: number;
  rank_ups: number;
}

/** Game day label: the day that just ended (game days are named by their start). */
const gameDayLabel = () =>
  new Date(Date.now() - 86_400_000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export async function postDailyHallOfFame(supabase: SupabaseClient): Promise<DigestResult> {
  const row = await getLiveRow(supabase, HALL_OF_FAME_KEY);
  const live = !!row?.enabled;
  const season = currentSeason();

  const [pendingUnlocks, { data: pendingMs }, ranks] = await Promise.all([
    unlockRows(supabase, 'unannounced'),
    supabase.from('dream_pass_milestones').select('account_key, level, member_id').is('announced_at', null),
    rankUps(supabase),
  ]);
  const showUnlocks = pendingUnlocks.filter((r) => {
    const a = ACHIEVEMENT_BY_KEY.get(r.achievement_key);
    return a && TIERS[a.tier].rank >= TIERS.silver.rank;
  });
  // Only the highest new level per account.
  const best = new Map<string, { level: number; member_id: string }>();
  for (const p of pendingMs ?? []) {
    const b = best.get(p.account_key as string);
    if (!b || (p.level as number) > b.level) best.set(p.account_key as string, { level: p.level as number, member_id: p.member_id as string });
  }
  const result: DigestResult = { digest: 'nothing', unlocks: showUnlocks.length, milestones: best.size, rank_ups: ranks.ups.length };

  if (live && (showUnlocks.length || best.size || ranks.ups.length)) {
    const [people, names, top] = await Promise.all([
      toPeople(supabase, showUnlocks),
      mainsOf(supabase, Array.from(best.values()).map((b) => b.member_id).concat(ranks.ups.map((u) => u.member_id))),
      topOfSeason(supabase, season, 3),
    ]);
    const nameOf = (id: string) => names.get(id) ?? { ign: '?', discord: null };
    const milestones = Array.from(best.values()).map((b) => ({ ...nameOf(b.member_id), level: b.level }));

    const counts = [
      showUnlocks.length && `**${showUnlocks.length}** achievement${showUnlocks.length === 1 ? '' : 's'}`,
      best.size && `**${best.size}** level-up${best.size === 1 ? '' : 's'}`,
      ranks.ups.length && `**${ranks.ups.length}** new rank${ranks.ups.length === 1 ? '' : 's'}`,
    ].filter(Boolean);
    const embeds: Embed[] = [{ title: `🏆 Hall of Fame · ${gameDayLabel()}`, description: counts.join(' · '), color: COLORS.gold }];
    if (people.length) embeds.push({ title: '🏅 Achievements', description: achievementSection(people), color: COLORS.achievements });
    if (milestones.length || top.length) embeds.push({ title: `🌌 Dream Pass · ${seasonLabel(season)}`, description: passSection(milestones, top, season), color: COLORS.pass });
    if (ranks.ups.length) {
      const ups = ranks.ups.slice().sort((a, b) => b.rank.min - a.rank.min);
      embeds.push({
        title: '🎖️ New ranks',
        description: clampLines(ups.map((u) => `${u.rank.emoji} **${nameOf(u.member_id).ign}**${mention(nameOf(u.member_id).discord)} → **${u.rank.name}**`)),
        color: ups[0]!.rank.color,
      });
    }
    embeds[embeds.length - 1]!.footer = { text: '/achievements · /pass · /me' };
    result.digest = await publishLive(supabase, HALL_OF_FAME_KEY, embedPayloads(embeds), { mode: 'append', force: true });
    if (!result.digest.ok) return result; // retry tomorrow
  } else if (!live) result.digest = 'unbound';

  // Mark everything handled (Bronze too: site-only).
  const now = new Date().toISOString();
  const ids = Array.from(new Set(pendingUnlocks.map((r) => r.member_id)));
  for (let i = 0; i < ids.length; i += 200) {
    await supabase.from('achievement_unlocks').update({ announced_at: now }).in('member_id', ids.slice(i, i + 200)).is('announced_at', null);
  }
  if (pendingMs?.length) await supabase.from('dream_pass_milestones').update({ announced_at: now }).is('announced_at', null);
  await supabase.from('app_settings').upsert({ key: RANKS_SEEN_SETTING, value: JSON.stringify(ranks.next) }, { onConflict: 'key' });
  return result;
}
