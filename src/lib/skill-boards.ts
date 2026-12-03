/**
 * Skill leaderboards (per CHARACTER, ranked by XP). Built from members.game_stats of characters in a
 * Dream guild right now. Data moves once a day (game-stats cron), so the whole set is built once and
 * cached until that cron revalidates SKILL_BOARDS_TAG. No extra tables.
 */
import { unstable_cache } from 'next/cache';
import { createAdminClient } from '@/lib/supabase-server';
import { MAX_LEVEL, SKILLS, ascensionOf, parseGameStats, skillValues } from '@/lib/game-stats';

export const SKILL_BOARDS_TAG = 'skill-boards';

export interface SkillChar {
  id: string;
  ign: string;
  class: string | null;
  guild: string | null;
}

/** Board entry: [member id, xp, level, ascension]. Level = total level on the 'total' board. */
export type Entry = [string, number, number, number];

export interface SkillBoardsData {
  generated_at: string;
  synced_at: string | null;
  chars: Record<string, SkillChar>;
  /** board key (skill key, 'total', 'ascensions') → entries, best first. */
  boards: Record<string, Entry[]>;
}

async function build(): Promise<SkillBoardsData> {
  const supabase = createAdminClient();
  const [{ data: rows, error }, { data: guilds }] = await Promise.all([
    supabase
      .from('members')
      .select('id, ign, class, current_guild_id, game_stats, game_stats_synced_at')
      .eq('is_active', true)
      .not('current_guild_id', 'is', null)
      .not('game_stats', 'is', null),
    supabase.from('guilds').select('id, nickname'),
  ]);
  if (error) throw new Error(error.message);
  const nick = new Map((guilds ?? []).map((g) => [g.id as string, (g.nickname as string | null) ?? null]));

  const chars: Record<string, SkillChar> = {};
  const boards: Record<string, Entry[]> = { total: [], ascensions: [] };
  let synced: string | null = null;
  for (const r of rows ?? []) {
    const gs = parseGameStats(r.game_stats);
    if (!gs) continue;
    const id = r.id as string;
    chars[id] = { id, ign: r.ign as string, class: (r.class as string | null) ?? null, guild: nick.get(r.current_guild_id as string) ?? null };
    if (r.game_stats_synced_at && (!synced || r.game_stats_synced_at > synced)) synced = r.game_stats_synced_at as string;
    let totalXp = 0;
    let totalLevel = 0;
    let asc = 0;
    for (const v of skillValues(gs)) {
      (boards[v.key] ??= []).push([id, v.xp, v.level, v.ascension]);
      totalXp += v.xp;
      totalLevel += Math.min(v.level, MAX_LEVEL);
      asc += v.ascension;
    }
    boards.total!.push([id, totalXp, gs.tl ?? totalLevel, asc]);
    boards.ascensions!.push([id, asc, gs.tl ?? totalLevel, asc]);
  }
  for (const list of Object.values(boards)) list.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { generated_at: new Date().toISOString(), synced_at: synced, chars, boards };
}

export const getSkillBoards = unstable_cache(build, ['skill-boards-v1'], { revalidate: 86_400, tags: [SKILL_BOARDS_TAG] });

/** Place with ties sharing a rank (same XP). */
export function placeAt(list: Entry[], i: number): number {
  let p = i;
  while (p > 0 && list[p - 1]![1] === list[i]![1]) p--;
  return p + 1;
}

/** Board keys in display order: totals, then skills, then stats. */
export const BOARD_ORDER = ['total', 'ascensions', ...SKILLS.filter((s) => s.kind === 'skill').map((s) => s.key), ...SKILLS.filter((s) => s.kind === 'stat').map((s) => s.key)];

/** A character's place on every board ({ key → [place, of] }), for profiles. */
export function placesFor(data: SkillBoardsData, memberId: string): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  for (const [key, list] of Object.entries(data.boards)) {
    const i = list.findIndex((e) => e[0] === memberId);
    if (i >= 0 && list[i]![1] > 0) out[key] = [placeAt(list, i), list.length];
  }
  return out;
}

export { ascensionOf };

// ─── Per account (profile + /me skills card) ─────────────────────────────────

export interface AccountSkillsChar {
  member_id: string;
  ign: string;
  synced_at: string | null;
  total_level: number | null;
  /** skill key → [level, xp, ascension, place | null, of | null] */
  skills: Record<string, [number, number, number, number | null, number | null]>;
}
export interface AccountSkills {
  characters: AccountSkillsChar[];
}

export async function accountSkills(supabase: import('@supabase/supabase-js').SupabaseClient, characters: Array<{ member_id: string; ign: string }>): Promise<AccountSkills> {
  if (!characters.length) return { characters: [] };
  const [{ data: rows }, boards] = await Promise.all([
    supabase.from('members').select('id, game_stats, game_stats_synced_at').in('id', characters.map((c) => c.member_id)),
    getSkillBoards().catch(() => null),
  ]);
  const byId = new Map((rows ?? []).map((r) => [r.id as string, r]));
  const out: AccountSkillsChar[] = [];
  for (const c of characters) {
    const r = byId.get(c.member_id);
    const gs = parseGameStats(r?.game_stats);
    if (!gs) continue;
    const places = boards ? placesFor(boards, c.member_id) : {};
    const skills: AccountSkillsChar['skills'] = {};
    for (const v of skillValues(gs)) skills[v.key] = [v.level, v.xp, v.ascension, places[v.key]?.[0] ?? null, places[v.key]?.[1] ?? null];
    out.push({ member_id: c.member_id, ign: c.ign, synced_at: (r?.game_stats_synced_at as string | null) ?? null, total_level: gs.tl ?? null, skills });
  }
  // Highest total XP first (usually the main).
  const total = (x: AccountSkillsChar) => Object.values(x.skills).reduce((s, v) => s + v[1], 0);
  out.sort((a, b) => total(b) - total(a));
  return { characters: out };
}
