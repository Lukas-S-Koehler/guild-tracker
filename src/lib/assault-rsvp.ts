/**
 * Assault RSVP per wave (docs/assault-roster.md §7).
 * auto    = counted "in" unless they answered maybe/out
 * opt_in  = counted only once they answer "in" (no answer = "no reply")
 * none    = not in by default: counted only for a wave they answer "in" (one-off)
 * Owners pick their own default (user rule 2026-11-25); the per-wave answer always wins.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase-server';
import { getAssaultConfig, nextAssaultLaunchUnix } from '@/lib/assault-service';
import { getAllClaimLocks } from '@/lib/account-service';

export type RsvpStatus = 'in' | 'maybe' | 'out';
export type EffectiveRsvp = RsvpStatus | 'no_reply' | 'none';
export const RSVP_STATUSES: RsvpStatus[] = ['in', 'maybe', 'out'];

export function effectiveRsvp(participation: 'auto' | 'opt_in' | 'none', answer: RsvpStatus | null): EffectiveRsvp {
  if (answer) return answer;
  if (participation === 'none') return 'none';
  return participation === 'auto' ? 'in' : 'no_reply';
}

/** Next wave (launch unix) for an assault guild, or null when none is scheduled. */
export async function nextWaveUnix(guildId: string): Promise<number | null> {
  const config = await getAssaultConfig(guildId);
  if (!config || !config.active) return null;
  return nextAssaultLaunchUnix(config);
}

export async function rsvpsForWave(guildId: string, waveUnix: number, supabase: SupabaseClient = createAdminClient()) {
  const { data } = await supabase.from('assault_rsvps').select('member_id, status').eq('guild_id', guildId).eq('wave_unix', waveUnix);
  return new Map((data ?? []).map((r) => [r.member_id as string, r.status as RsvpStatus]));
}

export async function setRsvp(
  args: { guildId: string; waveUnix: number; memberIds: string[]; status: RsvpStatus | null; source: 'web' | 'discord'; userId?: string | null; discordId?: string | null },
  supabase: SupabaseClient = createAdminClient()
) {
  if (!args.memberIds.length) return;
  if (args.status == null) {
    await supabase.from('assault_rsvps').delete().eq('guild_id', args.guildId).eq('wave_unix', args.waveUnix).in('member_id', args.memberIds);
    return;
  }
  const now = new Date().toISOString();
  const { error } = await supabase.from('assault_rsvps').upsert(
    args.memberIds.map((m) => ({
      guild_id: args.guildId, wave_unix: args.waveUnix, member_id: m, status: args.status,
      source: args.source, updated_by: args.userId ?? null, discord_id: args.discordId ?? null, updated_at: now,
    })),
    { onConflict: 'guild_id,wave_unix,member_id' }
  );
  if (error) throw new Error(error.message);
}

export const RSVP_LABEL: Record<RsvpStatus, string> = { in: "I'm in", maybe: 'Maybe', out: "Can't make it" };

export function rsvpComponents(guildId: string, waveUnix: number) {
  return [
    {
      type: 1,
      components: [
        { type: 2, style: 3, label: RSVP_LABEL.in, custom_id: `rsvp:${guildId}:${waveUnix}:in` },
        { type: 2, style: 2, label: RSVP_LABEL.maybe, custom_id: `rsvp:${guildId}:${waveUnix}:maybe` },
        { type: 2, style: 4, label: RSVP_LABEL.out, custom_id: `rsvp:${guildId}:${waveUnix}:out` },
      ],
    },
  ];
}


/**
 * Characters pinged for a wave (Assaulter role): everyone on the roster except a "no" answer
 * (user rule 2026-12-08): in, maybe, auto with no answer, and opt-in with no answer yet.
 * Default-not-assaulting ('none') only joins with an in/maybe answer. Lightweight: no full roster build.
 */
export async function waveAssaulters(guildId: string, waveUnix: number, supabase: SupabaseClient = createAdminClient()) {
  const [{ data: roster }, answers] = await Promise.all([
    supabase.from('assault_roster').select('member_id, ign, participation').eq('guild_id', guildId),
    rsvpsForWave(guildId, waveUnix, supabase),
  ]);
  return (roster ?? [])
    .map((r) => ({
      member_id: r.member_id as string,
      ign: r.ign as string,
      effective: effectiveRsvp((r.participation ?? 'auto') as 'auto' | 'opt_in' | 'none', answers.get(r.member_id as string) ?? null),
    }))
    .filter((r) => r.effective === 'in' || r.effective === 'maybe' || r.effective === 'no_reply');
}

/** Discord user per character: members.discord_id, else the claimed account's linked Discord (alts included). */
export async function discordIdsFor(memberIds: string[], supabase: SupabaseClient = createAdminClient()) {
  const out = new Map<string, string>();
  if (!memberIds.length) return out;
  const { data: direct } = await supabase.from('members').select('id, discord_id').in('id', memberIds);
  for (const m of direct ?? []) if (m.discord_id) out.set(m.id as string, m.discord_id as string);
  const missing = memberIds.filter((id) => !out.has(id));
  if (!missing.length) return out;
  const locks = await getAllClaimLocks(supabase);
  const owners = new Map<string, string>();
  for (const id of missing) {
    const l = locks.get(id);
    if (l?.status === 'approved') owners.set(id, l.user_id);
  }
  if (!owners.size) return out;
  const { data: links } = await supabase.from('user_discord_links').select('user_id, discord_id').in('user_id', Array.from(new Set(owners.values())));
  const linkOf = new Map((links ?? []).map((l) => [l.user_id as string, l.discord_id as string]));
  owners.forEach((uid, mid) => {
    const d = linkOf.get(uid);
    if (d) out.set(mid, d);
  });
  return out;
}
