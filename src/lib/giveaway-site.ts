/**
 * Website views of giveaways (E3): list, detail with the full drawn order, names for Discord IDs.
 * Discord stays the main place; the site is an optional extra (history + fair-draw check).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { drandUrl } from '@/lib/giveaway-draw';
import { slotPrize, type Giveaway, type Slot } from '@/lib/giveaways';

export interface Who { ign: string | null; tag: string | null }

/** Best-known character per Discord ID (active Dream character first, then highest level). */
export async function namesFor(supabase: SupabaseClient, discordIds: string[]): Promise<Record<string, Who>> {
  const ids = Array.from(new Set(discordIds.filter(Boolean)));
  const out: Record<string, Who> = {};
  if (!ids.length) return out;
  const [{ data: rows }, { data: guilds }] = await Promise.all([
    supabase.from('members').select('discord_id, ign, current_guild_id, is_active, total_level').in('discord_id', ids.slice(0, 1000)),
    supabase.from('guilds').select('id, nickname'),
  ]);
  const tag = new Map((guilds ?? []).map((g) => [g.id as string, g.nickname as string]));
  const score = (r: { is_active: boolean | null; current_guild_id: string | null; total_level: number | null }) =>
    (r.is_active !== false && r.current_guild_id && tag.has(r.current_guild_id) ? 1e6 : 0) + (r.total_level ?? 0);
  const best = new Map<string, NonNullable<typeof rows>[number]>();
  for (const r of rows ?? []) {
    const cur = best.get(r.discord_id as string);
    if (!cur || score(r as never) > score(cur as never)) best.set(r.discord_id as string, r);
  }
  for (const id of ids) {
    const r = best.get(id);
    out[id] = { ign: (r?.ign as string | undefined) ?? null, tag: r?.current_guild_id ? tag.get(r.current_guild_id as string) ?? null : null };
  }
  return out;
}

export interface SiteSlot { place: number; prize: string; discord_id: string | null; ign: string | null; status: Slot['status']; dd: Slot['dd']; rerolls: number }
export interface SiteGiveaway {
  id: string; short: string; title: string; status: Giveaway['status']; channel_id: string; message_id: string | null;
  host_discord_id: string; host_name: string | null; donor_name: string | null; prizes: string[]; pot: string | null; daily_double: boolean;
  ends_at: string; drawn_at: string | null; entrant_count: number; winners: SiteSlot[];
}

export const toSite = (g: Giveaway): SiteGiveaway => ({
  id: g.id, short: g.id.slice(0, 8), title: g.title, status: g.status, channel_id: g.channel_id, message_id: g.message_id,
  host_discord_id: g.host_discord_id, host_name: g.host_name, donor_name: g.options?.donor_name ?? null, prizes: (g.prizes ?? []).map((p) => p.label),
  pot: g.pot?.length ? g.pot.map((p) => p.label).join(' + ') : null, daily_double: !!g.options?.daily_double,
  ends_at: g.ends_at, drawn_at: g.drawn_at, entrant_count: g.entrant_count,
  winners: (g.winners ?? []).map((w) => ({
    place: w.place, prize: slotPrize(w), discord_id: w.discord_id, ign: w.ign ?? null, status: w.status, dd: w.dd ?? null, rerolls: w.history?.length ?? 0,
  })),
});

const LIST_COLS = 'id, title, status, channel_id, message_id, host_discord_id, host_name, prizes, pot, options, ends_at, drawn_at, entrant_count, winners';

export async function siteList(supabase: SupabaseClient) {
  const [{ data: live }, { data: ended }, { data: all }] = await Promise.all([
    supabase.from('giveaways').select(LIST_COLS).in('status', ['open', 'scheduled', 'drawing']).order('ends_at'),
    supabase.from('giveaways').select(LIST_COLS).eq('status', 'ended').order('drawn_at', { ascending: false }).limit(40),
    supabase.from('giveaways').select('winners, drawn_at').eq('status', 'ended'),
  ]);
  const wins = new Map<string, { wins: number; doubles: number; rollovers: number; last: string }>();
  for (const g of (all ?? []) as Array<Pick<Giveaway, 'winners' | 'drawn_at'>>) {
    for (const w of g.winners ?? []) {
      if (!w.discord_id) continue;
      const cur = wins.get(w.discord_id) ?? { wins: 0, doubles: 0, rollovers: 0, last: '' };
      cur.wins++;
      if (w.dd?.hit) cur.doubles++;
      if (w.status === 'rolled_over') cur.rollovers++;
      if ((g.drawn_at ?? '') > cur.last) cur.last = g.drawn_at ?? '';
      wins.set(w.discord_id, cur);
    }
  }
  const top = Array.from(wins.entries()).map(([discord_id, v]) => ({ discord_id, ...v })).sort((a, b) => b.wins - a.wins || b.last.localeCompare(a.last)).slice(0, 15);
  const liveList = ((live ?? []) as unknown as Giveaway[]).map(toSite);
  const endedList = ((ended ?? []) as unknown as Giveaway[]).map(toSite);
  const names = await namesFor(supabase, [
    ...top.map((t) => t.discord_id),
    ...[...liveList, ...endedList].flatMap((g) => [g.host_discord_id, ...g.winners.map((w) => w.discord_id ?? '')]),
  ]);
  return { live: liveList, ended: endedList, top, names, total: (all ?? []).length };
}

export async function siteDetail(supabase: SupabaseClient, g: Giveaway) {
  const order = g.draw_order ?? [];
  const names = await namesFor(supabase, [g.host_discord_id, ...g.winners.flatMap((w) => [w.discord_id ?? '', ...(w.history ?? []).map((h) => h.discord_id)]), ...order.slice(0, 200)]);
  return {
    giveaway: toSite(g),
    spiel: g.spiel,
    draw: g.randomness
      ? { round: g.drand_round, randomness: g.randomness, url: drandUrl(g.drand_round!), entrants_hash: g.entrants_hash, order }
      : { round: g.drand_round, url: g.drand_round ? drandUrl(g.drand_round) : null },
    history: g.winners.flatMap((w) => (w.history ?? []).map((h) => ({ place: w.place, ...h }))),
    names,
  };
}
