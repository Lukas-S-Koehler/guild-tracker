/**
 * Who an assault ping step reaches (user rule 2026-11-29):
 *  - day-ahead notices (offset ≤ -24h) keep the member role, so opt-in members see the RSVP buttons;
 *  - every later ping (prep, launch, refresh, final call) mentions only the players whose
 *    characters are in or maybe for that wave (auto with no answer counts as in).
 * The member role (`{{member_role}}` or the step's mention_roles) is swapped for those users;
 * other roles on the step are kept.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase-server';
import type { AssaultConfig, AssaultPingStep } from '@/lib/assault-service';
import { buildTemplateVars, renderTemplate } from '@/lib/assault-template';
import { discordIdsFor, waveAssaulters } from '@/lib/assault-rsvp';

export const DAY_AHEAD_MINUTES = -1440;
const LIMIT = 2000;

export const isDayAheadStep = (step: Pick<AssaultPingStep, 'offset_minutes'>) => step.offset_minutes <= DAY_AHEAD_MINUTES;

export interface StepMessage {
  content: string;
  allowed_mentions: { parse: string[]; users?: string[]; roles?: string[] };
  /** Users mentioned instead of the member role (null = role ping kept). */
  targeted: string[] | null;
}

export async function renderStepMessage(
  config: AssaultConfig,
  step: AssaultPingStep,
  guildName: string,
  launchUnix: number,
  supabase: SupabaseClient = createAdminClient()
): Promise<StepMessage> {
  const vars = buildTemplateVars(config, guildName, launchUnix);
  const memberRole = config.member_role_id;
  // No member role configured = the guild's pings never reached members; keep it that way.
  const pingsMembers =
    !!memberRole && (step.message_template.includes('{{member_role}}') || step.mention_roles.includes(memberRole));

  if (isDayAheadStep(step) || !pingsMembers) {
    const prefix = step.mention_roles.length ? step.mention_roles.map((r) => `<@&${r}>`).join(' ') + ' ' : '';
    return { content: (prefix + renderTemplate(step.message_template, vars)).trim().slice(0, LIMIT), allowed_mentions: { parse: ['roles', 'users'] }, targeted: null };
  }

  const going = await waveAssaulters(config.guild_id, launchUnix, supabase);
  const discordOf = await discordIdsFor(going.map((g) => g.member_id), supabase);
  const users = Array.from(new Set(Array.from(discordOf.values())));
  const otherRoles = step.mention_roles.filter((r) => r !== memberRole);
  const rolePrefix = otherRoles.length ? otherRoles.map((r) => `<@&${r}>`).join(' ') + ' ' : '';
  const usesVar = step.message_template.includes('{{member_role}}');

  // Fit the mentions into one message: drop the tail (and say how many) if it would overflow.
  const render = (ids: string[], more: number) => {
    const mentions = ids.map((id) => `<@${id}>`).join(' ') + (more ? ` +${more}` : '');
    const body = renderTemplate(step.message_template, { ...vars, member_role: usesVar ? mentions : '' });
    return (rolePrefix + (usesVar || !mentions ? '' : mentions + ' ') + body).trim();
  };
  let shown = users.slice(0, 100);
  let content = render(shown, users.length - shown.length);
  while (content.length > LIMIT && shown.length) {
    shown = shown.slice(0, -1);
    content = render(shown, users.length - shown.length);
  }
  return {
    content: content.slice(0, LIMIT),
    allowed_mentions: { parse: [], users: shown, roles: otherRoles },
    targeted: shown,
  };
}
