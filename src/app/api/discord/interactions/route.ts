import { NextRequest, NextResponse } from 'next/server';
import { handleRsvpComponent } from '@/lib/assault-rsvp-discord';
import { handleRosterAutocomplete, handleRosterCommand } from '@/lib/roster-discord';
import { handleEligibilityCommand, handleEligibilityComponent } from '@/lib/eligibility-discord';
import { handleRosterDefaultAutocomplete, handleRosterDefaultCommand, handleRosterDefaultComponent } from '@/lib/roster-default-discord';
import { outranks, outrankError, rankOfRole } from '@/lib/role-hierarchy';
import { waitUntil } from '@vercel/functions';
import { createAdminClient } from '@/lib/supabase-server';
import { verifyDiscordSignature, sendDirectMessage, registerWarnCommand, registerMapCommand, registerAltCommand, registerActivityBankCommand, registerWhipCommand, registerLeaderboardCommand, registerBumpsCommand, registerAssaultCommand, registerLookupCommand, registerRaidCommand, registerGuideCommand, sendInteractionFollowup, editOriginalInteractionResponse, editChannelMessageRich, postToChannel, listGlobalCommands, listGuildCommands, deleteGlobalCommand, deleteGuildCommand } from '@/lib/discord-api';
import { handleAssaultCommand, handleAssaultAutocomplete, handleAssaultChecklistComponent, handleAssaultPotionsComponent } from '@/lib/assault-discord';
import { handleRaidCommand } from '@/lib/raid-discord';
import { handleGuideCommand } from '@/lib/guide-discord';
import { SKILL_BOARD_CHOICES } from '@/lib/game-stats';
import { handleSkillBoard, handleNetworkBoard, handleAchievements, handleAchievementsSelect, handlePass, handlePassAutocomplete, handlePassHow, handleLevel, handleHubShare, HOW_ID, handleAway, handleKudos, handleKudosAutocomplete, handleClaim, handleGuild, handleGuildAutocomplete, handleHelp, handleMe, handleProfile, handleProfileAutocomplete, registerHubCommands, type HubInteraction } from '@/lib/hub-discord';
import { routePartyInteraction, type PartyInteraction } from '@/lib/party-discord';
import { routeGiveawayInteraction, type GiveawayInteraction } from '@/lib/giveaway-discord';
import { getDiscordProfile, formatCharacterLine } from '@/lib/lookup-service';
import { switchAccountMain } from '@/lib/alt-switch';
import { fetchLeaderboard, type LeaderboardFilter, type LeaderboardPeriod } from '@/lib/leaderboard';
import { formatLeaderboard } from '@/lib/utils';
import {
  COOLDOWN_MS,
  buildBumpMessage,
  countBumpsForUser,
  displayName,
  formatCooldown,
  getAllTimeLeaderboard,
  getLastBumpMs,
  getMonthlyLeaderboard,
  getMonthlyLeaderboardWithStreaks,
  getRecentBumps,
  getStreakLeaderboard,
  getUserStreak,
  insertBump,
  medal,
  readBumpConfig,
} from '@/lib/bump-stats';

export const dynamic = 'force-dynamic';

const INTERACTION_TYPE_PING = 1;
const INTERACTION_TYPE_COMMAND = 2;
const INTERACTION_TYPE_COMPONENT = 3;
const INTERACTION_TYPE_AUTOCOMPLETE = 4;
const INTERACTION_TYPE_MODAL_SUBMIT = 5;

// Role allowed to run staff-only commands (/warn, /whip, /map, /make-main, /bumps).
const STAFF_ROLE_ID = '1444749350285611038';

function denyIfMissingStaffRole(roles: string[] | undefined) {
  if (!roles?.includes(STAFF_ROLE_ID)) {
    return NextResponse.json({
      type: 4,
      data: { content: `You lack permission. Requires <@&${STAFF_ROLE_ID}>.`, flags: 64 },
    });
  }
  return null;
}

// GET /api/discord/interactions
// ?action=register → register /warn slash command (one-time setup)
// no params → health check (Discord pre-validates endpoint with GET)
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  if (searchParams.get('action') === 'register') {
    const result = await registerWarnCommand();
    return NextResponse.json(result);
  }
  if (searchParams.get('action') === 'register-map') {
    const result = await registerMapCommand();
    return NextResponse.json(result);
  }
  if (searchParams.get('action') === 'register-activity-bank') {
    const result = await registerActivityBankCommand();
    return NextResponse.json(result);
  }
  if (searchParams.get('action') === 'register-whip') {
    const result = await registerWhipCommand();
    return NextResponse.json(result);
  }
  if (searchParams.get('action') === 'register-leaderboard') {
    const result = await registerLeaderboardCommand();
    return NextResponse.json(result);
  }
  if (searchParams.get('action') === 'register-alt') {
    const result = await registerAltCommand();
    return NextResponse.json(result);
  }
  if (searchParams.get('action') === 'list-commands') {
    const guildId = searchParams.get('guild_id');
    const result = guildId ? await listGuildCommands(guildId) : await listGlobalCommands();
    return NextResponse.json(result);
  }
  if (searchParams.get('action') === 'delete-command') {
    const id = searchParams.get('id');
    const guildId = searchParams.get('guild_id');
    if (!id) return NextResponse.json({ error: 'id query param required' }, { status: 400 });
    const result = guildId ? await deleteGuildCommand(guildId, id) : await deleteGlobalCommand(id);
    return NextResponse.json(result);
  }
  if (searchParams.get('action') === 'reset-alt') {
    // Wipe every command named 'alt' or 'make-main' (global + optional guild), then register fresh.
    const guildId = searchParams.get('guild_id');
    const targets = new Set(['alt', 'make-main']);
    const globalList = await listGlobalCommands();
    const deleted: Array<{ scope: string; id: string; name: string }> = [];
    for (const c of globalList.commands ?? []) {
      if (targets.has(c.name)) {
        const r = await deleteGlobalCommand(c.id);
        if (r.ok) deleted.push({ scope: 'global', id: c.id, name: c.name });
      }
    }
    if (guildId) {
      const guildList = await listGuildCommands(guildId);
      for (const c of guildList.commands ?? []) {
        if (targets.has(c.name)) {
          const r = await deleteGuildCommand(guildId, c.id);
          if (r.ok) deleted.push({ scope: `guild:${guildId}`, id: c.id, name: c.name });
        }
      }
    }
    const reg = await registerAltCommand();
    return NextResponse.json({ deleted, register: reg });
  }
  if (searchParams.get('action') === 'register-bumps') {
    const result = await registerBumpsCommand();
    return NextResponse.json(result);
  }
  if (searchParams.get('action') === 'register-raid') {
    const result = await registerRaidCommand();
    return NextResponse.json(result);
  }
  if (searchParams.get('action') === 'register-guide') {
    const result = await registerGuideCommand();
    return NextResponse.json(result);
  }
  if (searchParams.get('action') === 'register-lookup') {
    const result = await registerLookupCommand();
    return NextResponse.json(result);
  }
  if (searchParams.get('action') === 'register-hub') {
    return NextResponse.json(await registerHubCommands());
  }
  if (searchParams.get('action') === 'register-assault') {
    const result = await registerAssaultCommand();
    return NextResponse.json(result);
  }
  return NextResponse.json({ ok: true });
}

// POST /api/discord/interactions — handle Discord slash commands
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const signature = req.headers.get('x-signature-ed25519') || '';
  const timestamp = req.headers.get('x-signature-timestamp') || '';

  const valid = await verifyDiscordSignature(rawBody, signature, timestamp);
  if (!valid) {
    return new NextResponse('Invalid signature', { status: 401 });
  }

  const interaction = JSON.parse(rawBody);

  // Discord PING — required for endpoint verification
  if (interaction.type === INTERACTION_TYPE_PING) {
    return NextResponse.json({ type: 1 });
  }

  // Dream Hub E3: giveaways (Start giveaway message menu, /giveaway, ga:* buttons and modals).
  {
    const res = routeGiveawayInteraction(interaction.type, interaction as GiveawayInteraction);
    if (res) return res;
  }

  // Dream Hub step 16: party finder (/party, /lfg, /league, Ask to join, lfg picker, import modal).
  {
    const res = routePartyInteraction(interaction.type, interaction as PartyInteraction);
    if (res) return res;
  }

  // Dream Hub step 8: /help, /claim, /me, /guild, /away (+ /profile, step 12; /kudos, step 14).
  {
    const hub = interaction as HubInteraction;
    const name = interaction.data?.name;
    if (interaction.type === INTERACTION_TYPE_AUTOCOMPLETE && name === 'guild') return handleGuildAutocomplete(hub);
    if (interaction.type === INTERACTION_TYPE_AUTOCOMPLETE && name === 'pass' && hub.data.options?.find((o) => o.focused)?.name === 'month') return handlePassAutocomplete(hub);
    if (interaction.type === INTERACTION_TYPE_AUTOCOMPLETE && (name === 'profile' || name === 'pass' || name === 'level' || name === 'achievements')) return handleProfileAutocomplete(hub);
    if (interaction.type === INTERACTION_TYPE_COMPONENT && typeof interaction.data?.custom_id === 'string') {
      if (interaction.data.custom_id.startsWith('hubshare:')) return handleHubShare(hub);
      if (interaction.data.custom_id === HOW_ID) return handlePassHow(hub);
      if (interaction.data.custom_id.startsWith('hubach:')) return handleAchievementsSelect(hub);
    }
    if (interaction.type === INTERACTION_TYPE_AUTOCOMPLETE && name === 'kudos') return handleKudosAutocomplete(hub);
    if (interaction.type === INTERACTION_TYPE_AUTOCOMPLETE && name === 'roster') return handleRosterAutocomplete(interaction as Parameters<typeof handleRosterAutocomplete>[0]);
    if (interaction.type === INTERACTION_TYPE_AUTOCOMPLETE && name === 'roster-default') return handleRosterDefaultAutocomplete(interaction as Parameters<typeof handleRosterDefaultAutocomplete>[0]);
    if (interaction.type === INTERACTION_TYPE_COMMAND) {
      if (name === 'help') return handleHelp(hub);
      if (name === 'claim') return handleClaim(hub);
      if (name === 'me') return handleMe(hub);
      if (name === 'guild') return handleGuild(hub);
      if (name === 'profile') return handleProfile(hub);
      if (name === 'pass') return handlePass(hub);
      if (name === 'level') return handleLevel(hub);
      if (name === 'achievements') return handleAchievements(hub);
      if (name === 'away') return handleAway(hub);
      if (name === 'kudos') return handleKudos(hub);
      if (name === 'roster') return handleRosterCommand(interaction as Parameters<typeof handleRosterCommand>[0]);
      if (name === 'roster-default') return handleRosterDefaultCommand(interaction as Parameters<typeof handleRosterDefaultCommand>[0]);
      if (name === 'eligibility') return handleEligibilityCommand(interaction as Parameters<typeof handleEligibilityCommand>[0]);
    }
    if (interaction.type === INTERACTION_TYPE_COMPONENT && typeof interaction.data?.custom_id === 'string' && interaction.data.custom_id.startsWith('elig:')) {
      return handleEligibilityComponent(interaction as Parameters<typeof handleEligibilityComponent>[0]);
    }
  }

  if (interaction.type === INTERACTION_TYPE_AUTOCOMPLETE && interaction.data?.name === 'map') {
    return handleMapAutocomplete(interaction);
  }

  if (interaction.type === INTERACTION_TYPE_AUTOCOMPLETE && interaction.data?.name === 'make-main') {
    return handleAltAutocomplete(interaction);
  }

  if (interaction.type === INTERACTION_TYPE_COMMAND && interaction.data?.name === 'make-main') {
    return handleAltCommand(interaction);
  }

  if (
    interaction.type === INTERACTION_TYPE_AUTOCOMPLETE &&
    (interaction.data?.name === 'leaderboard' || interaction.data?.name === 'lb')
  ) {
    return handleLeaderboardAutocomplete(interaction);
  }

  if (
    interaction.type === INTERACTION_TYPE_COMMAND &&
    (interaction.data?.name === 'leaderboard' || interaction.data?.name === 'lb')
  ) {
    const opts = interaction.data?.options ?? [];
    // Default board = Dream Pass; activity-only options (period, guild, class, …) without board mean activity.
    const skillOpt = opts.find((o: { name: string }) => o.name === 'skill')?.value;
    const board = opts.find((o: { name: string }) => o.name === 'board')?.value ?? (skillOpt ? 'skills' : opts.length ? 'activity' : 'pass');
    if (board === 'skills') {
      const cls = opts.find((o: { name: string }) => o.name === 'class')?.value;
      return handleSkillBoard(interaction as HubInteraction, skillOpt, cls);
    }
    // Account view (alts merged) is the default; merge_alts:False = per character.
    const perChar = opts.find((o: { name: string }) => o.name === 'merge_alts')?.value === false;
    if (board !== 'activity') return handleNetworkBoard(interaction as HubInteraction, board, perChar);
    return handleLeaderboardCommand(interaction);
  }

  if (interaction.type === INTERACTION_TYPE_COMMAND && interaction.data?.name === 'warn') {
    return handleWarnCommand(interaction);
  }

  if (interaction.type === INTERACTION_TYPE_COMMAND && interaction.data?.name === 'map') {
    return handleMapCommand(interaction);
  }

  if (interaction.type === INTERACTION_TYPE_COMMAND && interaction.data?.name === 'activity-bank') {
    return handleActivityBankCommand(interaction);
  }

  if (interaction.type === INTERACTION_TYPE_COMMAND && interaction.data?.name === 'whip') {
    return handleWhipCommand(interaction);
  }

  if (interaction.type === INTERACTION_TYPE_COMMAND && interaction.data?.name === 'raid') {
    return handleRaidCommand();
  }

  if (interaction.type === INTERACTION_TYPE_COMMAND && interaction.data?.name === 'guide') {
    return handleGuideCommand(interaction, STAFF_ROLE_ID);
  }

  if (interaction.type === INTERACTION_TYPE_COMMAND && interaction.data?.name === 'lookup') {
    return handleLookupCommand(interaction);
  }

  if (interaction.type === INTERACTION_TYPE_COMMAND && interaction.data?.name === 'bumps') {
    return handleBumpsCommand(interaction);
  }

  if (interaction.type === INTERACTION_TYPE_AUTOCOMPLETE && interaction.data?.name === 'assault') {
    return handleAssaultAutocomplete(interaction);
  }

  if (interaction.type === INTERACTION_TYPE_COMMAND && interaction.data?.name === 'assault') {
    return handleAssaultCommand(interaction);
  }

  if (interaction.type === INTERACTION_TYPE_COMPONENT && interaction.data?.custom_id === 'bump_click') {
    return handleBumpClick(interaction);
  }

  if (
    interaction.type === INTERACTION_TYPE_COMPONENT &&
    typeof interaction.data?.custom_id === 'string' &&
    interaction.data.custom_id.startsWith('rsvp:')
  ) {
    return handleRsvpComponent(interaction as Parameters<typeof handleRsvpComponent>[0]);
  }

  if (
    interaction.type === INTERACTION_TYPE_COMPONENT &&
    typeof interaction.data?.custom_id === 'string' &&
    interaction.data.custom_id.startsWith('rdef:')
  ) {
    return handleRosterDefaultComponent(interaction as Parameters<typeof handleRosterDefaultComponent>[0]);
  }

  if (
    interaction.type === INTERACTION_TYPE_COMPONENT &&
    typeof interaction.data?.custom_id === 'string' &&
    (interaction.data.custom_id.startsWith('assault_check:') ||
      interaction.data.custom_id.startsWith('assault_check_reset:'))
  ) {
    return handleAssaultChecklistComponent(interaction);
  }

  if (
    (interaction.type === INTERACTION_TYPE_COMPONENT || interaction.type === INTERACTION_TYPE_MODAL_SUBMIT) &&
    typeof interaction.data?.custom_id === 'string' &&
    interaction.data.custom_id.startsWith('pots_')
  ) {
    return handleAssaultPotionsComponent(interaction);
  }

  return NextResponse.json({ type: 1 });
}

async function handleWarnCommand(interaction: {
  guild_id?: string;
  member?: { user?: { id: string; username: string }; roles?: string[] };
  data: { options?: Array<{ name: string; value: string | number }> };
}) {
  const supabase = createAdminClient();

  const REQUIRED_ROLE_ID = '1444749350285611038';
  const callerRoles = interaction.member?.roles ?? [];
  if (!callerRoles.includes(REQUIRED_ROLE_ID)) {
    return NextResponse.json({
      type: 4,
      data: {
        content: `You lack permission to use this command. Requires role <@&${REQUIRED_ROLE_ID}>.`,
        flags: 64,
      },
    });
  }

  const options = interaction.data?.options ?? [];
  const targetDiscordId = options.find((o) => o.name === 'user')?.value as string;
  const reason = (options.find((o) => o.name === 'reason')?.value as string) || null;
  const callerDiscordId = interaction.member?.user?.id;
  const callerUsername = interaction.member?.user?.username;

  if (!targetDiscordId) {
    return NextResponse.json({
      type: 4,
      data: { content: 'Missing user argument.', flags: 64 },
    });
  }

  // Look up member by discord_id
  const { data: member } = await supabase
    .from('members')
    .select('id, ign, current_guild_id, discord_id, position')
    .eq('discord_id', targetDiscordId)
    .eq('is_active', true)
    .maybeSingle();

  // Hierarchy: the caller's highest in-game position must outrank the target's.
  if (member) {
    const { data: callerChars } = callerDiscordId
      ? await supabase.from('members').select('position').eq('discord_id', callerDiscordId).eq('is_active', true)
      : { data: [] };
    const callerRank = Math.max(0, ...(callerChars ?? []).map((c) => rankOfRole(c.position)));
    const targetRank = rankOfRole(member.position);
    if (!outranks(callerRank, targetRank)) {
      return NextResponse.json({ type: 4, data: { content: `❌ ${outrankError(callerRank, targetRank, 'warn')}.`, flags: 64 } });
    }
  }

  if (!member) {
    return NextResponse.json({
      type: 4,
      data: {
        content: `User <@${targetDiscordId}> is not mapped to a tracked member. Map their Discord ID in the admin panel first.`,
        flags: 64,
      },
    });
  }

  // Get guild name
  const { data: config } = await supabase
    .from('guild_config')
    .select('guild_name')
    .eq('guild_id', member.current_guild_id)
    .single();

  const guildName = config?.guild_name ?? member.current_guild_id;
  const reasonText = reason ? `\nReason: ${reason}` : '';
  const dmMsg = `⚠️ Warning\nYou have received a warning in **${guildName}** for inactivity.${reasonText}\nPlease ensure you meet the activity requirements to remain in the guild.`;

  let dmSent = false;
  let dmError: string | null = null;

  const dmResult = await sendDirectMessage(targetDiscordId, dmMsg);
  dmSent = dmResult.ok;
  dmError = dmResult.error ?? null;

  // Log warning
  await supabase.from('warnings').insert({
    member_id: member.id,
    guild_id: member.current_guild_id,
    warning_level: 'warn1',
    reason: reason,
    is_auto: false,
    discord_dm_sent: dmSent,
    discord_dm_error: dmError,
    warned_by_discord_id: callerDiscordId ?? null,
    warned_by_ign: callerUsername ?? null,
  });

  const dmStatus = dmSent ? '✅ DM sent' : `⚠️ DM failed: ${dmError}`;
  const responseMsg = `Warned **${member.ign}** in ${guildName}.${reason ? ` Reason: ${reason}` : ''}\n${dmStatus}`;

  return NextResponse.json({
    type: 4,
    data: { content: responseMsg, flags: 64 },
  });
}

async function handleMapAutocomplete(interaction: {
  data: { options?: Array<{ name: string; value: string; focused?: boolean }> };
}) {
  const supabase = createAdminClient();
  const focused = interaction.data?.options?.find((o) => o.focused);
  const query = focused?.value ?? '';

  const { data: members } = await supabase
    .from('members')
    .select('ign, no_discord')
    .is('discord_id', null)
    .eq('is_active', true)
    .ilike('ign', `%${query}%`)
    .order('ign', { ascending: true })
    .limit(25);

  const choices = (members ?? []).map((m) => ({
    name: m.no_discord ? `${m.ign} (no Discord)` : m.ign,
    value: m.ign,
  }));

  return NextResponse.json({ type: 8, data: { choices } });
}

async function handleActivityBankCommand(_interaction: unknown) {
  const supabase = createAdminClient();

  const { data: config } = await supabase
    .from('guild_config')
    .select('overflow_enabled, overflow_limit')
    .limit(1)
    .maybeSingle();

  const overflowEnabled = config?.overflow_enabled ?? false;
  const overflowLimit = config?.overflow_limit ?? 0;

  const statusLine = overflowEnabled
    ? `📊 **Status:** Enabled (cap: **${overflowLimit.toLocaleString()}** gold)`
    : `📊 **Status:** Disabled`;

  const msg = [
    '🏦 **Activity Bank**',
    '',
    'When you donate **more** than the daily gold requirement, the surplus is saved in your personal activity bank (up to the cap). On any future day where you fall short, the bank automatically covers the gap — so you still count as having met the requirement.',
    '',
    '**How it works:**',
    '• Surplus gold → deposited into your bank (up to the cap)',
    '• Shortfall → withdrawn from your bank automatically',
    '• If your bank runs dry and you miss the requirement, the day counts as inactive',
    '',
    statusLine,
  ].join('\n');

  return NextResponse.json({
    type: 4,
    data: { content: msg },
  });
}

const WHIP_GIF = 'https://tenor.com/view/fairy-tail-take-that-whip-lucy-heartfilia-anime-gif-16035520';

const WHIP_LINES = [
  'feels the crack of justice! ⚡',
  'has been disciplined! No mercy! 😤',
  'got absolutely roasted! 🔥',
  'is shaking in their boots right now! 💀',
  'didn\'t see that coming! *SNAP* 💥',
  'has been put in their place! 👑',
  'owes you an apology! 😈',
  'is learning a very important lesson today! 📚',
];

async function handleWhipCommand(interaction: {
  member?: { user?: { id: string; username: string }; roles?: string[] };
  data: { options?: Array<{ name: string; value: string }> };
}) {
  const deny = denyIfMissingStaffRole(interaction.member?.roles);
  if (deny) return deny;

  const options = interaction.data?.options ?? [];
  const targetId = options.find((o) => o.name === 'target')?.value as string;
  const callerId = interaction.member?.user?.id;

  if (!targetId) {
    return NextResponse.json({
      type: 4,
      data: { content: 'Who are you whipping?? Pick a target!', flags: 64 },
    });
  }

  const line = WHIP_LINES[Math.floor(Math.random() * WHIP_LINES.length)];
  const callerMention = callerId ? `<@${callerId}>` : 'Someone';

  const content = [
    `# 🔥 *C R A C K* 💥`,
    ``,
    `${callerMention} just whipped <@${targetId}> — and they ${line}`,
    ``,
    WHIP_GIF,
  ].join('\n');

  return NextResponse.json({
    type: 4,
    data: { content },
  });
}

async function handleMapCommand(interaction: {
  member?: { roles?: string[] };
  data: {
    options?: Array<{ name: string; value: string | boolean }>;
    resolved?: { users?: Record<string, { username: string; global_name?: string }> };
  };
}) {
  const deny = denyIfMissingStaffRole(interaction.member?.roles);
  if (deny) return deny;

  const supabase = createAdminClient();

  const options = interaction.data?.options ?? [];
  const targetDiscordId = options.find((o) => o.name === 'user')?.value as string | undefined;
  const ign = options.find((o) => o.name === 'ign')?.value as string;
  const noDiscordOpt = options.find((o) => o.name === 'no_discord')?.value as boolean | undefined;

  if (!ign || (!targetDiscordId && noDiscordOpt === undefined)) {
    return NextResponse.json({
      type: 4,
      data: { content: 'Pick a `user` to map, or set `no_discord` for a member without Discord.', flags: 64 },
    });
  }
  if (targetDiscordId && noDiscordOpt === true) {
    return NextResponse.json({
      type: 4,
      data: { content: 'Choose either a `user` or `no_discord: True`, not both.', flags: 64 },
    });
  }

  const { data: member } = await supabase
    .from('members')
    .select('id, ign, current_guild_id, discord_id')
    .ilike('ign', ign)
    .eq('is_active', true)
    .maybeSingle();

  if (!member) {
    return NextResponse.json({
      type: 4,
      data: { content: `No active member found with IGN **${ign}**.`, flags: 64 },
    });
  }

  // No-Discord flag only: hides the member (and their unmapped alts) from the unmapped report.
  if (!targetDiscordId) {
    if (noDiscordOpt && member.discord_id) {
      return NextResponse.json({
        type: 4,
        data: { content: `**${member.ign}** is already mapped to <@${member.discord_id}>.`, flags: 64 },
      });
    }
    const { getAccountMemberIds } = await import('@/lib/alt-graph');
    const accountIds = Array.from(await getAccountMemberIds(supabase, [member.id]));
    const { data: flagged, error: flagErr } = await supabase
      .from('members')
      .update({ no_discord: noDiscordOpt === true })
      .in('id', accountIds)
      .is('discord_id', null)
      .select('id');
    if (flagErr) {
      return NextResponse.json({ type: 4, data: { content: `DB error: ${flagErr.message}`, flags: 64 } });
    }
    const altCount = Math.max(0, (flagged?.length ?? 1) - 1);
    const altNote = altCount > 0 ? ` (+ ${altCount} alt${altCount > 1 ? 's' : ''})` : '';
    const msg = noDiscordOpt
      ? `🚫 Marked **${member.ign}**${altNote} as **no Discord** — hidden from the unmapped report. Still mappable with \`/map\` if they join later.`
      : `↩️ Cleared **no Discord** for **${member.ign}**${altNote} — back in the unmapped report.`;
    return NextResponse.json({ type: 4, data: { content: msg, flags: 64 } });
  }

  const resolvedUser = interaction.data?.resolved?.users?.[targetDiscordId];
  const discordUsername = resolvedUser?.global_name ?? resolvedUser?.username ?? null;

  // Update the member
  const { error } = await supabase
    .from('members')
    .update({ discord_id: targetDiscordId, discord_username: discordUsername, no_discord: false })
    .eq('id', member.id);

  if (error) {
    return NextResponse.json({
      type: 4,
      data: { content: `DB error: ${error.message}`, flags: 64 },
    });
  }

  // Propagate to every member in the account (full transitive closure, any chain shape)
  const { getAccountMemberIds } = await import('@/lib/alt-graph');
  const account = await getAccountMemberIds(supabase, [member.id]);
  account.delete(member.id);
  const linkedIds = account;

  const allLinkedIds = Array.from(linkedIds);
  if (allLinkedIds.length > 0) {
    await supabase
      .from('members')
      .update({ discord_id: targetDiscordId, discord_username: discordUsername, no_discord: false })
      .in('id', allLinkedIds)
      .is('discord_id', null);
  }

  // Shared-discord-id → auto manual alt links between all members with this discord_id
  const { linkAltsBySharedDiscord } = await import('@/lib/discord-alt-link');
  const linkResult = await linkAltsBySharedDiscord(supabase, targetDiscordId);

  // Guild roles follow the new mapping right away (Member/Staff - <guild>, Retired Member).
  const { syncDiscordUser } = await import('@/lib/discord-roles');
  waitUntil(syncDiscordUser(supabase, targetDiscordId).then(() => undefined).catch((e) => console.error('[map] role sync:', e)));

  const altNote = allLinkedIds.length > 0 ? ` (+ ${allLinkedIds.length} alt${allLinkedIds.length > 1 ? 's' : ''})` : '';
  const autoLinkNote = linkResult.created > 0 ? ` 🔗 auto-linked ${linkResult.created} alt${linkResult.created > 1 ? 's' : ''} via shared Discord` : '';
  const overwriteNote = member.discord_id && member.discord_id !== targetDiscordId ? ' *(overwrote previous mapping)*' : '';
  const responseMsg = `✅ Mapped **${member.ign}** → <@${targetDiscordId}>${altNote}${overwriteNote}${autoLinkNote}`;

  return NextResponse.json({
    type: 4,
    data: { content: responseMsg, flags: 64 },
  });
}

async function handleLeaderboardAutocomplete(interaction: {
  data: { options?: Array<{ name: string; value: string; focused?: boolean }> };
}) {
  const supabase = createAdminClient();
  const focused = interaction.data?.options?.find((o) => o.focused);
  if (focused?.name === 'skill') {
    const q = String(focused.value ?? '').toLowerCase();
    const choices = SKILL_BOARD_CHOICES.filter((c) => !q || c.name.toLowerCase().includes(q)).slice(0, 25);
    return NextResponse.json({ type: 8, data: { choices } });
  }
  if (focused?.name === 'class') {
    const q = String(focused.value ?? '').toLowerCase();
    const { data } = await supabase.from('members').select('class').eq('is_active', true).not('class', 'is', null).limit(1000);
    const classes = Array.from(new Set((data ?? []).map((m) => m.class as string))).sort();
    const choices = classes
      .filter((c) => !q || c.toLowerCase().includes(q))
      .slice(0, 25)
      .map((c) => ({ name: c.charAt(0) + c.slice(1).toLowerCase(), value: c }));
    return NextResponse.json({ type: 8, data: { choices } });
  }
  if (focused?.name !== 'guild') {
    return NextResponse.json({ type: 8, data: { choices: [] } });
  }
  const query = (focused?.value ?? '').toLowerCase();

  const { data: guilds } = await supabase
    .from('guilds')
    .select('id, name, nickname')
    .limit(100);

  const filtered = (guilds ?? []).filter((g) => {
    if (!query) return true;
    return (
      g.name?.toLowerCase().includes(query) ||
      g.nickname?.toLowerCase().includes(query)
    );
  });

  const choices = filtered.slice(0, 25).map((g) => ({
    name: `${g.nickname ?? ''} - ${g.name ?? ''}`.slice(0, 100),
    value: String(g.id),
  }));

  return NextResponse.json({ type: 8, data: { choices } });
}

async function handleLeaderboardCommand(interaction: {
  data: { options?: Array<{ name: string; value: string | boolean }> };
}) {
  const supabase = createAdminClient();
  const options = interaction.data?.options ?? [];

  const period = (options.find((o) => o.name === 'period')?.value as LeaderboardPeriod) || 'week';
  const filterRaw = (options.find((o) => o.name === 'filter')?.value as LeaderboardFilter) || 'all';
  const filter: LeaderboardFilter =
    filterRaw === 'locked' || filterRaw === 'non-locked' ? filterRaw : 'all';
  const guildFilter = (options.find((o) => o.name === 'guild')?.value as string) || null;
  const merged = options.find((o) => o.name === 'merge_alts')?.value !== false;
  const cls = (options.find((o) => o.name === 'class')?.value as string) || null;

  try {
    const entries = await fetchLeaderboard({
      supabase,
      period,
      guildFilter,
      merged,
      filter,
      cls,
    });

    let guildLabel: string | null = null;
    if (guildFilter) {
      const { data: g } = await supabase
        .from('guilds')
        .select('name, nickname')
        .eq('id', guildFilter)
        .maybeSingle();
      if (g) guildLabel = g.nickname ? `${g.nickname} - ${g.name}` : g.name;
    }

    const periodLabel = period === 'week' ? 'This Week' : period === 'month' ? 'This Month' : 'All Time';
    const filterLabel = filter === 'locked' ? 'Market-Locked' : filter === 'non-locked' ? 'Non-Locked' : null;
    const mergedLabel = merged ? null : 'Per character';
    const classLabel = cls ? cls.charAt(0) + cls.slice(1).toLowerCase() : null;
    const combinedLabel = [filterLabel, classLabel, mergedLabel, guildLabel].filter(Boolean).join(' · ') || null;
    const content = entries.length === 0
      ? `_No entries match those filters._${guildLabel ? `\n_Guild: ${guildLabel}_` : ''}`
      : formatLeaderboard(entries, periodLabel, combinedLabel);

    return NextResponse.json({
      type: 4,
      data: { content: content.slice(0, 2000) },
    });
  } catch (err) {
    return NextResponse.json({
      type: 4,
      data: { content: `Error: ${(err as Error).message}`, flags: 64 },
    });
  }
}

// ──────────────────────────── BUMP TRACKER ────────────────────────────

type BumpInteraction = {
  token: string;
  application_id: string;
  member?: {
    nick?: string | null;
    user?: { id: string; username: string; global_name?: string };
    roles?: string[];
  };
  user?: { id: string; username: string; global_name?: string };
  data?: { options?: Array<{ name: string; value: string | number }>; custom_id?: string };
};

function getInteractionUser(i: BumpInteraction) {
  return i.member?.user ?? i.user;
}

function getDisplayName(i: BumpInteraction): string | null {
  const u = getInteractionUser(i);
  return i.member?.nick ?? u?.global_name ?? u?.username ?? null;
}

async function handleBumpClick(interaction: BumpInteraction) {
  const user = getInteractionUser(interaction);
  if (!user) {
    return NextResponse.json({
      type: 4,
      data: { content: 'Could not identify user.', flags: 64 },
    });
  }

  // Ack immediately with deferred ephemeral so Discord doesn't time out (3s).
  // All work happens after via waitUntil + followup webhook.
  waitUntil(processBump(interaction));

  return NextResponse.json({
    type: 5, // DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE
    data: { flags: 64 },
  });
}

async function processBump(interaction: BumpInteraction) {
  const supabase = createAdminClient();
  const user = getInteractionUser(interaction);
  if (!user) return;
  const appId = interaction.application_id;
  const token = interaction.token;

  try {
    // GLOBAL cooldown — 1 bump per guild per hour.
    const last = await getLastBumpMs(supabase);
    const now = Date.now();
    if (last !== null) {
      const elapsed = now - last.ms;
      if (elapsed < COOLDOWN_MS) {
        const remaining = COOLDOWN_MS - elapsed;
        const who = last.discord_id === user.id ? 'You' : `<@${last.discord_id}>`;
        await editOriginalInteractionResponse(appId, token, {
          content: `⏰ ${who} already bumped. Guild can bump again in **${formatCooldown(remaining)}** (1h per guild, not per person).`,
          allowed_mentions: { parse: [] },
        });
        return;
      }
    }

    const { data: member } = await supabase
      .from('members')
      .select('id')
      .eq('discord_id', user.id)
      .eq('is_active', true)
      .maybeSingle();

    const displayUsername = getDisplayName(interaction) ?? user.username;

    // Streak only advances on the user's first bump of the UTC day; later bumps
    // that day keep the same streak value and must not re-trigger the brag.
    const startOfUtcDay = new Date(now);
    startOfUtcDay.setUTCHours(0, 0, 0, 0);
    const { count: bumpsTodayBefore } = await supabase
      .from('bumps')
      .select('id', { count: 'exact', head: true })
      .eq('discord_id', user.id)
      .gte('bumped_at', startOfUtcDay.toISOString());
    const firstBumpToday = (bumpsTodayBefore ?? 0) === 0;

    await insertBump(supabase, {
      discord_id: user.id,
      discord_username: displayUsername,
      member_id: member?.id ?? null,
    });

    const [total, streak] = await Promise.all([
      countBumpsForUser(supabase, user.id),
      getUserStreak(supabase, user.id),
    ]);

    // Fulfill the deferred ephemeral with the real confirmation.
    const streakLine = streak > 1 ? ` • Streak: 🔥${streak}d` : '';
    await editOriginalInteractionResponse(appId, token, {
      content: `✅ Bump logged! Total: **${total}**${streakLine} • Guild can bump again in 1h`,
    });

    // Refresh the pinned bump message.
    const cfg = await readBumpConfig(supabase);
    if (cfg.bump_channel_id && cfg.bump_button_message_id) {
      const [recent, monthly, lastAfter] = await Promise.all([
        getRecentBumps(supabase, 3),
        getMonthlyLeaderboardWithStreaks(supabase, 3),
        getLastBumpMs(supabase),
      ]);
      const payload = buildBumpMessage({
        sourceUrl: cfg.bump_source_url || undefined,
        recent,
        monthly,
        lastBumpMs: lastAfter?.ms ?? null,
        cooldownMs: COOLDOWN_MS,
      });
      const editRes = await editChannelMessageRich(
        cfg.bump_channel_id,
        cfg.bump_button_message_id,
        payload as unknown as Record<string, unknown>
      );
      if (!editRes.ok) console.error('[bump] edit failed:', editRes.error);
    }

    // Public milestone / streak brags — only big ones, posted to brag channel.
    const BRAG_CHANNEL_ID = '1444751853500760146';
    const bigBumpMilestone = total > 0 && total % 100 === 0;
    const bigStreakMilestone = firstBumpToday && streak > 0 && streak % 30 === 0;
    if (bigBumpMilestone) {
      await postToChannel(
        BRAG_CHANNEL_ID,
        `🎉 <@${user.id}> just hit **${total}** bumps! 🚀`
      );
    }
    if (bigStreakMilestone) {
      const months = streak / 30;
      const label = months === 1 ? '1 month' : `${months} months`;
      await postToChannel(
        BRAG_CHANNEL_ID,
        `🔥 <@${user.id}> hit a **${label}** bump streak (${streak} days)!`
      );
    }
  } catch (err) {
    console.error('[bump] processBump error:', err);
    await editOriginalInteractionResponse(appId, token, {
      content: '⚠️ Something went wrong logging your bump. Try again in a moment.',
    }).catch(() => {});
  }
}

async function handleBumpsCommand(interaction: BumpInteraction) {
  // Staff only: only Leadership can see the bump channel, so only they bump.
  const deny = denyIfMissingStaffRole(interaction.member?.roles);
  if (deny) return deny;
  const supabase = createAdminClient();

  const options = interaction.data?.options ?? [];
  const period = (options.find((o) => o.name === 'period')?.value as string) || 'all';
  const rawLimit = options.find((o) => o.name === 'limit')?.value as number | undefined;
  const limit = Math.min(Math.max(rawLimit ?? 10, 1), 25);

  let title: string;
  let lines: string[];

  if (period === 'streak') {
    const entries = await getStreakLeaderboard(supabase, limit);
    title = '🔥 **Bump Streak Leaderboard**';
    lines = entries.length === 0
      ? ['_No active streaks yet. Click the button to start!_']
      : entries.map((e, i) => `${medal(i)} **${displayName(e)}** — 🔥 ${e.streak}d`);
  } else if (period === 'month') {
    const entries = await getMonthlyLeaderboard(supabase, limit);
    const monthName = new Date().toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    title = `📊 **Bumps — ${monthName}**`;
    lines = entries.length === 0
      ? ['_No bumps this month yet._']
      : entries.map((e, i) => `${medal(i)} **${displayName(e)}** — ${e.count}`);
  } else {
    const entries = await getAllTimeLeaderboard(supabase, limit);
    title = '🏆 **Bump Leaderboard — All Time**';
    lines = entries.length === 0
      ? ['_No bumps yet. Be the first!_']
      : entries.map((e, i) => `${medal(i)} **${displayName(e)}** — ${e.count}`);
  }

  const content = [title, '', ...lines].join('\n').slice(0, 2000);

  return NextResponse.json({
    type: 4,
    data: { content, allowed_mentions: { parse: [] } },
  });
}


// --- /alt command: promote IGN to account main ---

const ALT_REQUIRED_ROLE_ID = '1444749350285611038';

async function handleAltAutocomplete(interaction: {
  data: { options?: Array<{ name: string; value: string; focused?: boolean }> };
}) {
  const supabase = createAdminClient();
  const focused = interaction.data?.options?.find((o) => o.focused);
  if (focused?.name !== 'ign') return NextResponse.json({ type: 8, data: { choices: [] } });
  const query = (focused.value ?? '').toLowerCase();
  const { data } = await supabase
    .from('members')
    .select('ign')
    .eq('is_active', true)
    .not('hashed_id', 'is', null)
    .limit(100);
  const filtered = (data ?? []).filter((m) => (query ? m.ign?.toLowerCase().includes(query) : true));
  const choices = filtered.slice(0, 25).map((m) => ({ name: m.ign, value: m.ign }));
  return NextResponse.json({ type: 8, data: { choices } });
}

async function handleAltCommand(interaction: {
  member?: { user?: { id: string; username: string }; roles?: string[] };
  data: { options?: Array<{ name: string; value: string }> };
}) {
  const roles = interaction.member?.roles ?? [];
  if (!roles.includes(ALT_REQUIRED_ROLE_ID)) {
    return NextResponse.json({
      type: 4,
      data: { content: `You lack permission. Requires <@&${ALT_REQUIRED_ROLE_ID}>.`, flags: 64 },
    });
  }

  const ign = interaction.data?.options?.find((o) => o.name === 'ign')?.value as string | undefined;
  if (!ign) return NextResponse.json({ type: 4, data: { content: 'Missing ign.', flags: 64 } });

  const supabase = createAdminClient();
  const { data: target } = await supabase
    .from('members')
    .select('id, ign, hashed_id')
    .ilike('ign', ign)
    .eq('is_active', true)
    .maybeSingle();
  if (!target) return NextResponse.json({ type: 4, data: { content: `No active member **${ign}**.`, flags: 64 } });
  if (!target.hashed_id) return NextResponse.json({ type: 4, data: { content: `${target.ign} missing hashed_id.`, flags: 64 } });

  const result = await switchAccountMain(supabase, target.id);
  if (result.account_size < 2) {
    return NextResponse.json({ type: 4, data: { content: `${target.ign} has no linked alts — nothing to switch.`, flags: 64 } });
  }
  return NextResponse.json({
    type: 4,
    data: { content: `👑 **${target.ign}** is now main (account: ${result.account_size} chars, ${result.rows_written} rows rewritten, locked as manual).`, flags: 64 },
  });
}


async function handleLookupCommand(interaction: {
  token: string;
  member?: { user?: { id: string }; roles?: string[] };
  user?: { id: string };
  data: { options?: Array<{ name: string; value: string | number }> };
}) {
  const callerId = interaction.member?.user?.id ?? interaction.user?.id;
  const targetOpt = interaction.data.options?.find((o) => o.name === 'user')?.value;
  const targetId = targetOpt ? String(targetOpt) : callerId;
  if (!targetId) {
    return NextResponse.json({ type: 4, data: { content: 'Could not determine user.', flags: 64 } });
  }

  // Staff only, except looking yourself up
  if (targetId !== callerId) {
    const denied = denyIfMissingStaffRole(interaction.member?.roles);
    if (denied) return denied;
  }

  const appId = process.env.DISCORD_APPLICATION_ID;
  if (!appId) {
    return NextResponse.json({ type: 4, data: { content: 'DISCORD_APPLICATION_ID not set.', flags: 64 } });
  }

  waitUntil((async () => {
    let content: string;
    try {
      const profile = await getDiscordProfile(targetId);
      if (profile.characters.length === 0) {
        content = `No tracked characters linked to <@${targetId}>. Use \`/map\` to link one.`;
      } else {
        content = `**Characters for <@${targetId}>**\n\n` + profile.characters.map(formatCharacterLine).join('\n\n');
        if (content.length > 1900) content = content.slice(0, 1900) + '…';
      }
    } catch (err) {
      content = `Lookup failed: ${String(err)}`;
    }
    await editOriginalInteractionResponse(appId, interaction.token, {
      content,
      flags: 64,
      allowed_mentions: { parse: [] },
    });
  })());

  return NextResponse.json({ type: 5, data: { flags: 64 } });
}
