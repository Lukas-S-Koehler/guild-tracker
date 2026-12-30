/**
 * Discord role sync (Dream Hub step 8): in-game guild + position → Discord roles, add AND remove.
 *
 *  - Every active character in active Dream guild X gives its Discord user `Member - X`.
 *  - OFFICER / DEPUTY / LEADER also get `Staff - X`.
 *  - Inactive guilds (guilds.is_active = false) are frozen: their Member / Staff roles are never added
 *    or removed, so staff can manage them by hand (e.g. take Staff away from a deputy of a dead guild).
 *    Sync resumes when the guild is marked active again (Admin → Guilds, with confirmation).
 *    A character in an inactive guild still counts as "in a Dream guild" (no `Retired Member`).
 *  - Known people (a character with this discord_id exists) in no Dream guild get `Retired Member`,
 *    which is removed again when they rejoin.
 *  - Only the roles listed here are ever touched. Global Officer/Deputy/Leadership/Holiday sit above
 *    DreamBot's role and stay manual.
 *  - Unmapped people (no character with their discord_id) are never changed, only reported.
 *  - `discord_role_keeps` rows are never removed (e.g. assault staff who aren't officers in game).
 *  - Characters marked as joining a guild (Recruiting tab) count as members of it until they land.
 *  - Anti-flap: `Member - X` / `Staff - X` are only removed by the full sync, and only once two runs at
 *    least REMOVE_GRACE_MS apart agree (pending removals live in app_settings) AND guild X's members
 *    sync is fresh. A player who joined after the last members sync, or got mapped before it, keeps the
 *    role a staff member gave them instead of losing it and getting it back the next day.
 *    `Retired Member` is never added while a guild role is still held.
 *
 *  - Rank ladder (D4, src/lib/achievement-ranks.ts): one rank role, the highest reached by the person's
 *    lifetime Dream XP (Dream Pass, step 15). Managed only once DreamBot has created the rank roles.
 *  - Season Champion (step 15): top 10 of the newest finished Dream Pass season, until the next one ends.
 *    Its role id is stored next to the rank roles (key CHAMPION_KEY).
 *
 * The full plan needs the Server Members intent (lists the whole server). Single-user sync
 * (`syncDiscordUser`, after /claim or /map) works without it.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { addGuildMemberRole, getGuildMember, listAllGuildMembers, removeGuildMemberRole, type DiscordGuildMember } from '@/lib/discord-api';
import { DISCORD_SERVER_ID } from '@/lib/discord-live';
import { RANKS, loadRankRoles, rankFor } from '@/lib/achievement-ranks';
import { latestChampions, lifetimeXpByMember } from '@/lib/dream-pass-read';
import { activeJoins, withJoining } from '@/lib/guild-joining';

/** Key of the Season Champion role inside the saved rank roles map. */
export const CHAMPION_KEY = 'season_champion';
export const CHAMPION_ROLE = { key: CHAMPION_KEY, name: 'Season Champion', color: 0xfbbf24, emoji: '🏆' };

/** guilds.id → Discord roles. Role ids from the Dream Guilds server (2026-11-23). */
export const GUILD_ROLES: Record<string, { tag: string; member: string; staff: string }> = {
  '111': { tag: 'DT', member: '1444779317044183223', staff: '1445472952320524428' },
  '171': { tag: 'DR', member: '1444779653330895041', staff: '1444754069796159612' },
  '292': { tag: 'DG', member: '1444757330230247559', staff: '1446265670940627106' },
  '751': { tag: 'DW', member: '1444779919619002622', staff: '1450583315387125760' },
  '735': { tag: 'DU', member: '1444779884839960666', staff: '1444969180402024488' },
  '785': { tag: 'DC', member: '1444779968428114082', staff: '1450583211674435674' },
  '554': { tag: 'DB', member: '1444779787682975936', staff: '1450583394504413416' },
  '845': { tag: 'DP', member: '1444780030956670986', staff: '1447914844723609661' },
  '1106': { tag: 'DA', member: '1444780084618854520', staff: '1447913438784393247' },
  '955': { tag: 'DK', member: '1503468618078355607', staff: '1503468444480442682' },
  '576': { tag: 'CD', member: '1444780671405920347', staff: '1444961691925483613' },
  '138': { tag: 'DI', member: '1444772879483797714', staff: '1450584362264563855' },
  '1184': { tag: 'DE', member: '1457858167726805154', staff: '1457858504156250366' },
};
export const RETIRED_ROLE = '1452334231807201393';
const STAFF_POSITIONS = new Set(['OFFICER', 'DEPUTY', 'LEADER']);

const ROLE_NAMES = new Map<string, string>([[RETIRED_ROLE, 'Retired Member']]);
for (const g of Object.values(GUILD_ROLES)) {
  ROLE_NAMES.set(g.member, `Member - ${g.tag}`);
  ROLE_NAMES.set(g.staff, `Staff - ${g.tag}`);
}
export const MANAGED_ROLES = new Set(ROLE_NAMES.keys());
/** Member + Staff roles of every Dream guild (the ones the anti-flap rules protect). */
const GUILD_ROLE_IDS = new Set(Object.values(GUILD_ROLES).flatMap((g) => [g.member, g.staff]));
const MEMBER_ROLE_IDS = new Set(Object.values(GUILD_ROLES).map((g) => g.member));
/** Role id → guilds.id, for the freshness check. */
const GUILD_OF_ROLE = new Map(Object.entries(GUILD_ROLES).flatMap(([gid, g]) => [[g.member, gid], [g.staff, gid]] as [string, string][]));

/** app_settings key: JSON { "<discord_id>:<role_id>": ISO time the removal was first planned }. */
export const PENDING_REMOVALS_SETTING = 'discord_role_pending_removals';
/** A guild role is removed only when the full sync planned the same removal at least this long ago. */
const REMOVE_GRACE_MS = 20 * 3600_000;
/** A guild whose members sync is older than this is not trusted for removals. */
const STALE_SYNC_MS = 36 * 3600_000;
export const roleName = (id: string) => ROLE_NAMES.get(id) ?? id;

export interface RoleChange {
  discord_id: string;
  name: string;
  /** IGNs behind this Discord user (active first). */
  characters: string[];
  add: string[];
  remove: string[];
  /** Removals skipped because of a keep. */
  kept: string[];
  /** Guild role removals held back by the anti-flap rules (waiting for a second run / fresh members sync). */
  deferred: string[];
}

export interface RolePlan {
  changes: RoleChange[];
  /** Unmapped server members holding managed roles: reported, never changed. */
  unmapped: { discord_id: string; name: string; roles: string[] }[];
  scanned: number;
}

type CharRow = { id: string; discord_id: string; ign: string; is_active: boolean | null; current_guild_id: string | null; position: string | null };

async function loadCharacters(supabase: SupabaseClient, discordIds?: string[]): Promise<Map<string, CharRow[]>> {
  const out = new Map<string, CharRow[]>();
  // Joining characters (src/lib/guild-joining.ts) count as in their target guild: the role isn't stripped.
  const joins = await activeJoins(supabase);
  for (let from = 0; ; from += 1000) {
    let q = supabase.from('members').select('id, discord_id, ign, is_active, current_guild_id, position').not('discord_id', 'is', null).order('id');
    if (discordIds) q = q.in('discord_id', discordIds);
    const { data, error } = await q.range(from, from + 999);
    if (error) throw error;
    for (const raw of (data ?? []) as CharRow[]) {
      const r = withJoining(raw, joins);
      out.set(r.discord_id, [...(out.get(r.discord_id) ?? []), r]);
    }
    if (!data || data.length < 1000) return out;
  }
}

async function loadKeeps(supabase: SupabaseClient): Promise<Set<string>> {
  const { data } = await supabase.from('discord_role_keeps').select('discord_id, role_id');
  return new Set((data ?? []).map((k) => `${k.discord_id}:${k.role_id}`));
}

/** Per-run state: keeps, rank role ids, lifetime Dream XP and the current Season Champions. */
interface SyncCtx {
  keeps: Set<string>;
  /** rankKey → roleId (only ranks whose role exists; CHAMPION_KEY for the Season Champion role). */
  rankRoles: Record<string, string>;
  managed: Set<string>;
  /** member id → lifetime Dream XP. */
  lifetime: Map<string, number>;
  /** Member ids of the newest finished season's top 10 accounts. */
  champions: Set<string>;
  /** 'full' = server-wide sync (may remove guild roles after the grace); 'single' = never removes them. */
  mode: 'full' | 'single';
  /** `${discord_id}:${role_id}` → when the removal was first planned (full mode). */
  pending: Record<string, string>;
  /** guilds.id whose members sync is fresh enough to trust for removals. */
  freshGuilds: Set<string>;
  /** guilds.id marked inactive: their Member / Staff roles are frozen (never added or removed). */
  frozenGuilds: Set<string>;
}

/** Managed role ids → names, including the achievement rank roles that exist. */
export function roleNames(rankRoles: Record<string, string>): Map<string, string> {
  const m = new Map(ROLE_NAMES);
  for (const r of RANKS) if (rankRoles[r.key]) m.set(rankRoles[r.key], `${r.name} (rank)`);
  if (rankRoles[CHAMPION_KEY]) m.set(rankRoles[CHAMPION_KEY], CHAMPION_ROLE.name);
  return m;
}

async function loadPending(supabase: SupabaseClient): Promise<Record<string, string>> {
  const { data } = await supabase.from('app_settings').select('value').eq('key', PENDING_REMOVALS_SETTING).maybeSingle();
  try {
    const v = JSON.parse(data?.value ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

async function loadFreshGuilds(supabase: SupabaseClient): Promise<Set<string>> {
  const { data } = await supabase.from('guild_config').select('guild_id, settings');
  const cutoff = Date.now() - STALE_SYNC_MS;
  const out = new Set<string>();
  for (const g of data ?? []) {
    const at = (g.settings as { last_member_synced_at?: string } | null)?.last_member_synced_at;
    if (at && Date.parse(at) >= cutoff) out.add(String(g.guild_id));
  }
  return out;
}

/** Inactive Dream guilds: their roles are left alone by every sync. */
export async function loadFrozenGuilds(supabase: SupabaseClient): Promise<Set<string>> {
  const { data, error } = await supabase.from('guilds').select('id').eq('is_active', false);
  if (error) throw error; // never sync with an unknown freeze list: that would re-add frozen roles
  return new Set((data ?? []).map((g) => String(g.id)));
}

async function loadCtx(supabase: SupabaseClient, chars: Map<string, CharRow[]>, mode: SyncCtx['mode']): Promise<SyncCtx> {
  const [keeps, rankRoles, pending, freshGuilds, frozenGuilds] = await Promise.all([
    loadKeeps(supabase),
    loadRankRoles(supabase),
    mode === 'full' ? loadPending(supabase) : Promise.resolve({}),
    mode === 'full' ? loadFreshGuilds(supabase) : Promise.resolve(new Set<string>()),
    loadFrozenGuilds(supabase),
  ]);
  const hasRanks = RANKS.some((r) => rankRoles[r.key]);
  const memberIds = Array.from(chars.values()).flat().map((c) => c.id);
  const lifetime = hasRanks ? await lifetimeXpByMember(supabase, memberIds) : new Map<string, number>();
  const latest = rankRoles[CHAMPION_KEY] ? await latestChampions(supabase) : null;
  const champions = new Set((latest?.standings ?? []).flatMap((s) => s.member_ids ?? [s.member_id]));
  return { keeps, rankRoles, managed: new Set(roleNames(rankRoles).keys()), lifetime, champions, mode, pending, freshGuilds, frozenGuilds };
}

/** Dream XP of a person: every character carries its account's lifetime total; take the highest. */
export function personXp(chars: CharRow[], lifetime: Map<string, number>): number {
  return Math.max(0, ...chars.map((c) => lifetime.get(c.id) ?? 0));
}

/** Roles a known person should hold. */
export function desiredRoles(chars: CharRow[], ctx?: Pick<SyncCtx, 'rankRoles' | 'lifetime' | 'champions' | 'frozenGuilds'>): Set<string> {
  const want = new Set<string>();
  let inDreamGuild = false;
  for (const c of chars) {
    if (!c.is_active || !c.current_guild_id) continue;
    const g = GUILD_ROLES[c.current_guild_id];
    if (!g) continue;
    inDreamGuild = true;
    // Inactive guild: roles frozen, managed by hand (see header). diff() also never removes them.
    if (ctx?.frozenGuilds.has(c.current_guild_id)) continue;
    want.add(g.member);
    if (STAFF_POSITIONS.has((c.position ?? '').toUpperCase())) want.add(g.staff);
  }
  if (!inDreamGuild) want.add(RETIRED_ROLE);
  if (ctx) {
    const rank = rankFor(personXp(chars, ctx.lifetime));
    const role = rank ? ctx.rankRoles[rank.key] : undefined;
    if (role) want.add(role);
    const champ = ctx.rankRoles[CHAMPION_KEY];
    if (champ && chars.some((c) => ctx.champions.has(c.id))) want.add(champ);
  }
  return want;
}

const displayOf = (m: DiscordGuildMember) => m.nick ?? m.user?.global_name ?? m.user?.username ?? m.user?.id ?? '?';

function diff(member: DiscordGuildMember, chars: CharRow[], ctx: SyncCtx): RoleChange | null {
  const id = member.user!.id;
  const keeps = ctx.keeps;
  const want = desiredRoles(chars, ctx);
  // Frozen (inactive guild) roles are invisible to the sync: never added, never removed.
  const frozen = (r: string) => {
    const gid = GUILD_OF_ROLE.get(r);
    return !!gid && ctx.frozenGuilds.has(gid);
  };
  const have = new Set(member.roles.filter((r) => ctx.managed.has(r) && !frozen(r)));
  let add = Array.from(want).filter((r) => !have.has(r) && !frozen(r));
  const removeAll = Array.from(have).filter((r) => !want.has(r));
  const kept = removeAll.filter((r) => keeps.has(`${id}:${r}`));
  const candidates = removeAll.filter((r) => !keeps.has(`${id}:${r}`));
  // Anti-flap: guild roles go only after the grace, on fresh data, and never from a single-user sync.
  const graceCutoff = Date.now() - REMOVE_GRACE_MS;
  const canRemove = (r: string) => {
    if (!GUILD_ROLE_IDS.has(r)) return true;
    if (ctx.mode !== 'full') return false;
    if (!ctx.freshGuilds.has(GUILD_OF_ROLE.get(r)!)) return false;
    const since = ctx.pending[`${id}:${r}`];
    return !!since && Date.parse(since) <= graceCutoff;
  };
  const remove = candidates.filter(canRemove);
  const deferred = candidates.filter((r) => !canRemove(r));
  // Still holding a guild member role (kept, deferred or frozen) → not retired yet.
  const stillMember = [...kept, ...deferred, ...member.roles.filter(frozen)].some((r) => MEMBER_ROLE_IDS.has(r));
  if (stillMember) add = add.filter((r) => r !== RETIRED_ROLE);
  if (!add.length && !remove.length && !kept.length && !deferred.length) return null;
  const sorted = [...chars].sort((a, b) => Number(!!b.is_active) - Number(!!a.is_active));
  return { discord_id: id, name: displayOf(member), characters: sorted.map((c) => c.ign), add, remove, kept, deferred };
}

/**
 * Dry run over the whole server. Throws a readable error when the members intent is off.
 * `record` (the daily cron only): save the guild role removals planned now, so the next run may apply them.
 */
export async function planRoleSync(supabase: SupabaseClient, opts: { record?: boolean } = {}): Promise<RolePlan> {
  let members: DiscordGuildMember[];
  try {
    members = await listAllGuildMembers(DISCORD_SERVER_ID);
  } catch (err) {
    if (String(err).includes('50001') || String(err).includes('Discord API 403')) {
      throw new Error('DreamBot cannot list server members. Enable "Server Members Intent" in the Discord Developer Portal → DreamBot → Bot.');
    }
    throw err;
  }
  const chars = await loadCharacters(supabase);
  const ctx = await loadCtx(supabase, chars, 'full');
  const changes: RoleChange[] = [];
  const nextPending: Record<string, string> = {};
  const now = new Date().toISOString();
  const unmapped: RolePlan['unmapped'] = [];
  for (const m of members) {
    if (!m.user || m.user.bot) continue;
    const c = chars.get(m.user.id);
    if (!c) {
      const held = m.roles.filter((r) => ctx.managed.has(r) && r !== RETIRED_ROLE);
      if (held.length) unmapped.push({ discord_id: m.user.id, name: displayOf(m), roles: held });
      continue;
    }
    const d = diff(m, c, ctx);
    if (!d) continue;
    // Every guild role removal planned now (applied or waiting) stays pending; resolved ones drop out.
    for (const r of [...d.remove, ...d.deferred]) {
      if (GUILD_ROLE_IDS.has(r)) nextPending[`${d.discord_id}:${r}`] = ctx.pending[`${d.discord_id}:${r}`] ?? now;
    }
    if (d.add.length || d.remove.length || d.deferred.length) changes.push(d);
  }
  if (opts.record) {
    await supabase.from('app_settings').upsert({ key: PENDING_REMOVALS_SETTING, value: JSON.stringify(nextPending) });
  }
  changes.sort((a, b) => a.name.localeCompare(b.name));
  unmapped.sort((a, b) => a.name.localeCompare(b.name));
  return { changes, unmapped, scanned: members.length };
}

const pace = () => new Promise((r) => setTimeout(r, 250));

/** Apply a list of changes. Returns per-user errors. */
export async function applyRoleChanges(changes: RoleChange[]) {
  let added = 0;
  let removed = 0;
  const errors: { discord_id: string; error: string }[] = [];
  for (const c of changes) {
    for (const r of c.add) {
      const res = await addGuildMemberRole(DISCORD_SERVER_ID, c.discord_id, r);
      if (res.ok) added++;
      else errors.push({ discord_id: c.discord_id, error: `add ${roleName(r)}: ${res.error}` });
      await pace();
    }
    for (const r of c.remove) {
      const res = await removeGuildMemberRole(DISCORD_SERVER_ID, c.discord_id, r);
      if (res.ok) removed++;
      else errors.push({ discord_id: c.discord_id, error: `remove ${roleName(r)}: ${res.error}` });
      await pace();
    }
  }
  return { added, removed, errors };
}

/** Sync one person right away (after /claim, /map). No-op when they aren't in the server. */
export async function syncDiscordUser(supabase: SupabaseClient, discordId: string): Promise<RoleChange | null> {
  const member = await getGuildMember(DISCORD_SERVER_ID, discordId);
  if (!member?.user) return null;
  const chars = (await loadCharacters(supabase, [discordId])).get(discordId);
  if (!chars?.length) return null;
  // Single-user mode only adds (and swaps rank / retired roles): the members data may be a day behind.
  const d = diff(member, chars, await loadCtx(supabase, new Map([[discordId, chars]]), 'single'));
  if (!d || (!d.add.length && !d.remove.length)) return null;
  await applyRoleChanges([d]);
  return d;
}

export const AUTO_SYNC_SETTING = 'discord_role_sync_auto';
