/**
 * Assaulter role (user rule 2026-12-04): instead of listing every in/maybe player by name, each
 * assault guild has one Discord role, `Assaulter - <TAG>`, held by exactly the people pinged for
 * the next wave: in, maybe, or no answer (auto or opt-in); only a "no" drops someone (user rule
 * 2026-12-08). Prep / launch / final-call / assault-over pings mention that role once.
 *
 *  - DreamBot finds the role by name and creates it if missing (not mentionable: DreamBot is admin
 *    and may ping it anyway, members can't).
 *  - Synced (add AND remove) right before every targeted ping, after the day-ahead notice, and in
 *    the background whenever someone answers RSVP or changes their participation default.
 *  - Only this role is touched; the guild/rank role sync (discord-roles.ts) never manages it.
 */
import { waitUntil } from '@vercel/functions';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase-server';
import { addGuildMemberRole, createGuildRole, listAllGuildMembers, listGuildRoles, removeGuildMemberRole } from '@/lib/discord-api';
import { DISCORD_SERVER_ID } from '@/lib/discord-live';
import { GUILD_ROLES } from '@/lib/discord-roles';
import { discordIdsFor, nextWaveUnix, waveAssaulters } from '@/lib/assault-rsvp';

const ROLE_COLOR = 0xf97316;
const roleCache = new Map<string, string>();

export const assaulterRoleName = (guildId: string) => {
  const tag = GUILD_ROLES[guildId]?.tag;
  return tag ? `Assaulter - ${tag}` : null;
};

/** Role id of the guild's Assaulter role, created on first use. Null for guilds without a tag. */
export async function ensureAssaulterRole(guildId: string): Promise<string | null> {
  const cached = roleCache.get(guildId);
  if (cached) return cached;
  const name = assaulterRoleName(guildId);
  if (!name) return null;
  const roles = await listGuildRoles(DISCORD_SERVER_ID);
  let role = roles.find((r) => r.name === name);
  if (!role) role = await createGuildRole(DISCORD_SERVER_ID, { name, color: ROLE_COLOR, mentionable: false }, 'Assault ping role');
  roleCache.set(guildId, role.id);
  return role.id;
}

export interface AssaulterSync {
  roleId: string;
  /** Discord users who should hold the role for this wave. */
  holders: string[];
  added: number;
  removed: number;
  errors: string[];
}

const pace = () => new Promise((r) => setTimeout(r, 250));

/** Make the Assaulter role match the in + maybe players of a wave. Null when the guild has no role. */
export async function syncAssaulterRole(
  guildId: string,
  waveUnix: number,
  supabase: SupabaseClient = createAdminClient()
): Promise<AssaulterSync | null> {
  const roleId = await ensureAssaulterRole(guildId);
  if (!roleId) return null;
  const going = await waveAssaulters(guildId, waveUnix, supabase);
  const discordOf = await discordIdsFor(going.map((g) => g.member_id), supabase);
  const want = new Set(Array.from(discordOf.values()));

  const members = await listAllGuildMembers(DISCORD_SERVER_ID);
  const inServer = new Set<string>();
  const have = new Set<string>();
  for (const m of members) {
    if (!m.user || m.user.bot) continue;
    inServer.add(m.user.id);
    if (m.roles.includes(roleId)) have.add(m.user.id);
  }

  const out: AssaulterSync = { roleId, holders: Array.from(want).filter((id) => inServer.has(id)), added: 0, removed: 0, errors: [] };
  for (const id of out.holders) {
    if (have.has(id)) continue;
    const res = await addGuildMemberRole(DISCORD_SERVER_ID, id, roleId);
    if (res.ok) out.added++;
    else out.errors.push(`add ${id}: ${res.error}`);
    await pace();
  }
  for (const id of Array.from(have)) {
    if (want.has(id)) continue;
    const res = await removeGuildMemberRole(DISCORD_SERVER_ID, id, roleId);
    if (res.ok) out.removed++;
    else out.errors.push(`remove ${id}: ${res.error}`);
    await pace();
  }
  return out;
}

/** Background sync for the guild's next wave (after an RSVP or participation change). */
export function syncAssaulterRoleSoon(guildId: string) {
  waitUntil(
    (async () => {
      const wave = await nextWaveUnix(guildId);
      if (!wave || !assaulterRoleName(guildId)) return;
      const r = await syncAssaulterRole(guildId, wave);
      if (r?.errors.length) console.warn('[assaulter-role]', guildId, r.errors);
    })().catch((e) => console.warn('[assaulter-role]', guildId, e))
  );
}
