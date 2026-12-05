/**
 * RSVP buttons on pre-launch assault notices (docs/assault-roster.md §7).
 * custom_id: rsvp:<guildId>:<waveUnix>:<in|maybe|out>
 * The clicker's characters in that guild are found via members.discord_id and the site
 * account link (user_discord_links → claimed account bundle). Only auto / opt-in characters
 * answer (user rule 2026-11-29): not-assaulting alts stay out. A one-off wave for one of those
 * goes through the web roster, or switch its default with /roster-default.
 */
import { NextResponse } from 'next/server';
import { waitUntil } from '@vercel/functions';
import { editOriginalInteractionResponse } from '@/lib/discord-api';
import { createAdminClient } from '@/lib/supabase-server';
import { getAccountCharacters } from '@/lib/account-service';
import { RSVP_LABEL, RSVP_STATUSES, rsvpComponents, setRsvp, type RsvpStatus } from '@/lib/assault-rsvp';
import { refreshRosterBoardSoon } from '@/lib/roster-discord';
import { syncAssaulterRoleSoon } from '@/lib/assault-ping-role';

const LABEL = RSVP_LABEL;
export { rsvpComponents };

const ephemeral = (content: string) => NextResponse.json({ type: 4, data: { content, flags: 64 } });

/**
 * Discord wants an answer within 3 s; the character lookups can take longer, so the click is
 * deferred (ephemeral "thinking") and the reply is edited in once the answer is saved.
 */
export async function handleRsvpComponent(interaction: {
  application_id: string;
  token: string;
  data: { custom_id: string };
  member?: { user?: { id: string } };
  user?: { id: string };
}) {
  const m = interaction.data.custom_id.match(/^rsvp:([^:]+):(\d+):(in|maybe|out)$/);
  const discordId = interaction.member?.user?.id ?? interaction.user?.id;
  if (!m || !discordId) return ephemeral('Unknown RSVP button.');
  const [, guildId, waveStr, status] = m;
  const waveUnix = Number(waveStr);
  if (!RSVP_STATUSES.includes(status as RsvpStatus)) return ephemeral('Unknown answer.');
  if (waveUnix * 1000 < Date.now()) return ephemeral('That wave already started. Answers are for upcoming waves.');

  waitUntil(
    answerRsvp(guildId, waveUnix, status as RsvpStatus, discordId)
      .catch((e) => `Something went wrong saving your answer: ${e instanceof Error ? e.message : String(e)}`)
      .then((content) => editOriginalInteractionResponse(interaction.application_id, interaction.token, { content, allowed_mentions: { parse: [] } }))
      .catch((e) => console.warn('[rsvp]', e))
  );
  return NextResponse.json({ type: 5, data: { flags: 64 } });
}

async function answerRsvp(guildId: string, waveUnix: number, status: RsvpStatus, discordId: string): Promise<string> {
  const supabase = createAdminClient();
  const ids = new Set<string>();
  const { data: direct } = await supabase
    .from('members')
    .select('id')
    .eq('discord_id', discordId)
    .eq('current_guild_id', guildId)
    .eq('is_active', true);
  for (const r of direct ?? []) ids.add(r.id as string);
  const { data: link } = await supabase.from('user_discord_links').select('user_id').eq('discord_id', discordId).maybeSingle();
  if (link?.user_id) {
    for (const c of await getAccountCharacters(link.user_id as string, supabase)) {
      if (c.in_dream_guild && c.guild_id === guildId) ids.add(c.member_id);
    }
  }
  if (!ids.size) {
    return ("I couldn't find your character in this guild. Link your Discord on the site (claim your character) or ask staff to map you.");
  }
  const { data: roster } = await supabase
    .from('assault_roster')
    .select('member_id, ign, participation')
    .in('member_id', Array.from(ids));
  const all = roster ?? [];
  if (!all.length) return ("Your characters here aren't on the assault roster yet. It syncs daily; ask staff to refresh it.");
  const eligible = all.filter((r) => r.participation !== 'none');
  const skipped = all.filter((r) => r.participation === 'none').map((r) => r.ign as string);
  if (!eligible.length) {
    return (
      `💤 ${skipped.join(', ')} ${skipped.length > 1 ? 'are' : 'is'} set to not assaulting, so nothing changed. Want to join? \`/roster-default default:Auto\` (or Opt-in) for the character, then answer again.`
    );
  }

  // "Can't make it" also clears a one-off answer a not-assaulting alt may still have for this wave.
  const targets = status === 'out' ? all : eligible;
  await setRsvp({ guildId, waveUnix, memberIds: targets.map((r) => r.member_id as string), status, source: 'discord', discordId }, supabase);
  refreshRosterBoardSoon(guildId);
  syncAssaulterRoleSoon(guildId);
  const names = eligible.map((r) => r.ign).join(', ');
  return (
    `${status === 'in' ? '✅' : status === 'maybe' ? '🤔' : '❌'} **${LABEL[status as RsvpStatus]}** for the wave <t:${waveUnix}:R> · ${names}. Change it any time with the buttons or on the assault roster.` +
      (skipped.length ? `\n-# Left out (not assaulting): ${skipped.join(', ')}. Change that with \`/roster-default\`.` : '')
  );
}
