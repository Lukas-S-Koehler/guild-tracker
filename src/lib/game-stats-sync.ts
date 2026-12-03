/**
 * Daily in-game stats sync (skills + stats → members.game_stats). Runs from /api/cron/game-stats in the
 * daily-activity workflow, after the members sync and before achievements.
 *
 * One public /information call per character in a Dream guild. Each guild's own API key reads its own
 * members, all guilds in parallel, a few seconds apart per key (IdleMMO allows ~20 requests/min per key).
 * Oldest-synced first inside a time budget, so a cut-short run catches up the next day.
 * The same call refreshes combat_level + class, so CL achievements no longer wait for someone to open /me.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { IdleMMOApi } from '@/lib/idlemmo-api';
import type { GameStats } from '@/lib/game-stats';

/** app_settings key set after the first full sync (skill achievements wait for it). */
export const GAME_STATS_READY_SETTING = 'game_stats_synced_at';
const GAP_MS = 3_100;
const BUDGET_MS = 240_000;

interface Row { id: string; ign: string; hashed_id: string; current_guild_id: string; class: string | null; game_stats_synced_at: string | null }

export interface GameStatsSyncResult {
  characters: number;
  synced: number;
  failed: number;
  skipped_no_key: number;
  /** Still due after the budget ran out. */
  left: number;
  ms: number;
}

export async function syncGameStats(supabase: SupabaseClient, opts: { limit?: number } = {}): Promise<GameStatsSyncResult> {
  const t0 = Date.now();
  const [{ data: rows, error }, { data: keys }] = await Promise.all([
    supabase
      .from('members')
      .select('id, ign, hashed_id, current_guild_id, class, game_stats_synced_at')
      .eq('is_active', true)
      .not('current_guild_id', 'is', null)
      .not('hashed_id', 'is', null)
      .order('game_stats_synced_at', { ascending: true, nullsFirst: true }),
    supabase.from('guild_config').select('guild_id, api_key').not('api_key', 'is', null).neq('api_key', 'placeholder'),
  ]);
  if (error) throw new Error(error.message);
  const keyOf = new Map((keys ?? []).map((k) => [k.guild_id as string, k.api_key as string]));

  const list = ((rows ?? []) as Row[]).slice(0, opts.limit ?? Infinity);
  const byGuild = new Map<string, Row[]>();
  let skipped = 0;
  for (const r of list) {
    if (!keyOf.has(r.current_guild_id)) { skipped++; continue; }
    byGuild.set(r.current_guild_id, [...(byGuild.get(r.current_guild_id) ?? []), r]);
  }

  let synced = 0;
  let failed = 0;
  let left = 0;
  await Promise.all(
    Array.from(byGuild).map(async ([guildId, members]) => {
      const api = new IdleMMOApi(keyOf.get(guildId)!);
      for (let i = 0; i < members.length; i++) {
        if (Date.now() - t0 > BUDGET_MS) { left += members.length - i; return; }
        const m = members[i]!;
        try {
          const info = await api.getCharacterInformation(m.hashed_id);
          const s: GameStats['s'] = {};
          for (const src of [info.skills ?? {}, info.stats ?? {}]) {
            for (const [k, v] of Object.entries(src)) s[k] = [v.level, v.experience];
          }
          const now = new Date().toISOString();
          const cl = info.skills?.combat?.level;
          const update: Record<string, unknown> = { game_stats: { s, tl: info.total_level } satisfies GameStats, game_stats_synced_at: now };
          if (typeof cl === 'number' && cl > 0) Object.assign(update, { combat_level: cl, combat_level_synced_at: now });
          if (info.class && info.class !== m.class) update.class = info.class;
          const { error: upErr } = await supabase.from('members').update(update).eq('id', m.id);
          if (upErr) throw new Error(upErr.message);
          synced++;
        } catch (e) {
          failed++;
          console.warn('[game-stats] failed for', m.ign, e);
        }
        if (i < members.length - 1) await new Promise((r) => setTimeout(r, GAP_MS));
      }
    })
  );

  // Only a full run marks the data ready (skill achievements wait for it); `limit` is for testing.
  if (synced > 0 && left === 0 && opts.limit == null) {
    await supabase.from('app_settings').upsert({ key: GAME_STATS_READY_SETTING, value: new Date().toISOString() }, { onConflict: 'key' });
  }
  return { characters: list.length, synced, failed, skipped_no_key: skipped, left, ms: Date.now() - t0 };
}
