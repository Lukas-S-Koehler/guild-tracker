/**
 * Who an assault ping step reaches (user rule 2026-11-29):
 *  - day-ahead notices (offset ≤ -24h) keep the member role, so opt-in members see the RSVP buttons;
 *  - every later ping (prep, launch, refresh, final call, assault over) mentions only the players
 *    pinged for that wave: in, maybe, auto or opt-in with no answer; only a "no" drops someone
 *    (user rule 2026-12-08).
 * The member role (`{{member_role}}` or the step's mention_roles) is swapped for the guild's
 * Assaulter role, synced to exactly those players right before the ping (assault-ping-role.ts,
 * user rule 2026-12-04). If the role can't be synced, the players are mentioned by name instead.
 * Other roles on the step are kept.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase-server';
import type { AssaultConfig, AssaultPingStep } from '@/lib/assault-service';
import { buildTemplateVars, renderTemplate, type TemplateVars } from '@/lib/assault-template';
import { discordIdsFor, waveAssaulters } from '@/lib/assault-rsvp';
import { syncAssaulterRole } from '@/lib/assault-ping-role';

export const DAY_AHEAD_MINUTES = -1440;
const LIMIT = 2000;

export const isDayAheadStep = (step: Pick<AssaultPingStep, 'offset_minutes'>) => step.offset_minutes <= DAY_AHEAD_MINUTES;

/**
 * Mentions go on their own last line, not in front: Discord push notifications preview the
 * first characters of the message, so leading @-mentions buried the actual ping text.
 * {{member_role}} in a template is pulled out of the body for the same reason.
 */
function withMentionsLast(body: string, mentions: string): string {
  const text = body
    .split('\n')
    .map((l) => l.replace(/[ \t]{2,}/g, ' ').trim())
    .join('\n')
    .replace(/^\n+/, '')
    .trim();
  const tail = mentions.trim();
  if (!tail) return text;
  return text ? `${text}\n${tail}` : tail;
}

/** Role-ping layout (no per-user targeting): template body, then the step's roles on the last line. */
export function renderRolePing(step: Pick<AssaultPingStep, 'mention_roles' | 'message_template'>, vars: Partial<TemplateVars>): string {
  const roles = step.mention_roles.map((r) => `<@&${r}>`);
  if (step.message_template.includes('{{member_role}}') && vars.member_role && !roles.includes(vars.member_role)) roles.push(vars.member_role);
  return withMentionsLast(renderTemplate(step.message_template, { ...vars, member_role: '' }), roles.join(' '));
}

export interface StepMessage {
  content: string;
  allowed_mentions: { parse: string[]; users?: string[]; roles?: string[] };
  /** Users reached instead of the member role (null = member role ping kept). */
  targeted: string[] | null;
  /** Assaulter role pinged on their behalf (null = named one by one). */
  viaRole: string | null;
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
    return { content: renderRolePing(step, vars).slice(0, LIMIT), allowed_mentions: { parse: ['roles', 'users'] }, targeted: null, viaRole: null };
  }

  const otherRoles = step.mention_roles.filter((r) => r !== memberRole);
  const roleMentions = otherRoles.map((r) => `<@&${r}>`).join(' ');
  const body = renderTemplate(step.message_template, { ...vars, member_role: '' });

  // One Assaulter role holding exactly the in + maybe players, pinged once.
  const synced = await syncAssaulterRole(config.guild_id, launchUnix, supabase).catch((e) => {
    console.warn('[assault-ping] assaulter role sync failed, naming players instead', config.guild_id, e);
    return null;
  });
  if (synced) {
    if (synced.errors.length) console.warn('[assault-ping] assaulter role', config.guild_id, synced.errors);
    const roles = synced.holders.length ? [...otherRoles, synced.roleId] : otherRoles;
    return {
      content: withMentionsLast(body, roles.map((r) => `<@&${r}>`).join(' ')).slice(0, LIMIT),
      allowed_mentions: { parse: [], roles },
      targeted: synced.holders,
      viaRole: synced.roleId,
    };
  }

  const going = await waveAssaulters(config.guild_id, launchUnix, supabase);
  const discordOf = await discordIdsFor(going.map((g) => g.member_id), supabase);
  const users = Array.from(new Set(Array.from(discordOf.values())));

  // Fit the mentions into one message: drop the tail (and say how many) if it would overflow.
  const render = (ids: string[], more: number) => {
    const users = ids.map((id) => `<@${id}>`).join(' ') + (more ? ` +${more}` : '');
    return withMentionsLast(body, [roleMentions, users].filter(Boolean).join(' '));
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
    viaRole: null,
  };
}
