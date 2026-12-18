/**
 * Giveaway Discord interactions (Dream Hub E3, docs/giveaways.md).
 *
 *   Message menu "Start giveaway"  → modal → private preview → Post (card replies to the host's message)
 *   /giveaway start                → same, spiel typed in the modal (optional post_at)
 *   Card:   🎉 Enter · 📜 Rules · ⚙️ Host
 *   Result: 🎁 Claim · 🎲 Daily Double · 🎰 Roll over · ⚙️ Host
 *   Host panel: end now / extend / edit / pot / cancel, per-winner reroll (next in drawn order), mark sent
 *   /giveaway manage | verify | stats | history | pot | rules
 */
import { NextResponse } from 'next/server';
import { waitUntil } from '@vercel/functions';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase-server';
import { editOriginalInteractionResponse, postToChannelRich } from '@/lib/discord-api';
import { drandUrl, roundAt, waitForRound } from '@/lib/giveaway-draw';
import { GUIDE_SITE_URL } from '@/lib/game-guide';
import {
  CLAIM_HOURS, GIVEAWAY_CHANNEL_ID, GIVEAWAY_CHANNELS, GIVEAWAY_CHANNEL_LIST, ID, channelRule, eligibleChars, TRADE_HOURS, canHost, isExcluded, senderId, cardPayload, countEntries, dreamCharsOf, finishDice, getChannelPot, getGiveaway, getLastSettings,
  getRules, nextEligible, parseEnds, parsePot, parsePrizes, placeIcon, placeLabel, postCard, potText, prizesText, recentEnded, resolveEmoji,
  saveGiveaway, setChannelPot, setLastSettings, setRules, shortId, slotPrize, syncCard, syncResult, takenIds, talkingPoints,
  type Giveaway, type Slot,
} from '@/lib/giveaways';

const EPHEMERAL = 64;
type Opt = { name: string; type?: number; value?: string | number | boolean; focused?: boolean; options?: Opt[] };
interface DUser { id: string; username: string; global_name?: string | null; avatar?: string | null }
export interface GiveawayInteraction {
  token: string;
  application_id: string;
  guild_id?: string;
  channel_id?: string;
  member?: { user?: DUser; nick?: string | null; roles?: string[] };
  user?: DUser;
  message?: { id: string };
  data: {
    name?: string;
    type?: number;
    target_id?: string;
    resolved?: {
      messages?: Record<string, { id: string; channel_id: string; author: { id: string }; content: string }>;
      users?: Record<string, DUser & { bot?: boolean }>;
      members?: Record<string, { nick?: string | null }>;
    };
    options?: Opt[];
    custom_id?: string;
    values?: string[];
    components?: Array<{ components?: Array<{ custom_id?: string; value?: string }> }>;
  };
}

const caller = (i: GiveawayInteraction) => (i.member?.user ?? i.user)!;
const displayName = (i: GiveawayInteraction) => i.member?.nick || caller(i).global_name || caller(i).username;
const avatarUrl = (u: DUser) => (u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64` : null);
const NO_PINGS = { parse: [] as string[] };

const reply = (content: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ type: 4, data: { content, flags: EPHEMERAL, allowed_mentions: NO_PINGS, ...extra } });
const update = (data: Record<string, unknown>) => NextResponse.json({ type: 7, data: { allowed_mentions: NO_PINGS, ...data } });
const modal = (custom_id: string, title: string, inputs: Array<{ id: string; label: string; style?: 1 | 2; value?: string; required?: boolean; max?: number; placeholder?: string }>) =>
  NextResponse.json({
    type: 9,
    data: {
      custom_id,
      title: title.slice(0, 45),
      components: inputs.map((x) => ({
        type: 1,
        components: [{
          type: 4, custom_id: x.id, label: x.label.slice(0, 45), style: x.style ?? 1, required: x.required ?? true,
          max_length: x.max ?? 4000, ...(x.value ? { value: x.value.slice(0, x.max ?? 4000) } : {}), ...(x.placeholder ? { placeholder: x.placeholder.slice(0, 100) } : {}),
        }],
      })),
    },
  });
const field = (i: GiveawayInteraction, id: string) =>
  i.data.components?.flatMap((r) => r.components ?? []).find((c) => c.custom_id === id)?.value?.trim() ?? '';

/** Defer (ephemeral new message or update of the clicked message), run work, edit the response. */
function deferred(i: GiveawayInteraction, work: () => Promise<Record<string, unknown>>, mode: 'reply' | 'update' = 'reply') {
  waitUntil(
    (async () => {
      let payload: Record<string, unknown>;
      try {
        payload = await work();
      } catch (err) {
        console.error('[giveaway-discord]', err);
        payload = { content: `Something went wrong: ${String(err).slice(0, 300)}` };
      }
      await editOriginalInteractionResponse(i.application_id, i.token, { allowed_mentions: NO_PINGS, ...payload });
    })()
  );
  return NextResponse.json(mode === 'reply' ? { type: 5, data: { flags: EPHEMERAL } } : { type: 6 });
}

const canManage = (g: Giveaway, i: GiveawayInteraction) => g.host_discord_id === caller(i).id || canHost(i.member?.roles);
const isDonor = (g: Giveaway, i: GiveawayInteraction) => !!g.options.donor_id && g.options.donor_id === caller(i).id;
const WRONG_CHANNEL = `Giveaways can only be posted in ${GIVEAWAY_CHANNELS.map((c) => `<#${c}>`).join(', ')}.`;

/** Ends field: the label shows the current UTC time, so "03:30" is easy to place. */
function endsInput(value: string) {
  const now = new Date();
  const hhmm = `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`;
  return { id: 'ends', label: `Ends: UTC time (now ${hhmm}) or 12h / 2d`, value, max: 40, placeholder: '03:30 = next 03:30 UTC · 12h · 1d 6h · 2026-12-24 18:00' };
}

/** 🎁 "Prize from" user picker: the member whose item it is (sends it, can't enter). */
function donorSelect(customId: string, g: Giveaway) {
  return {
    type: 1,
    components: [{
      type: 5, custom_id: customId, min_values: 0, max_values: 1,
      placeholder: '🎁 Prize from… (whose item is it? empty = the host)',
      ...(g.options.donor_id ? { default_values: [{ id: g.options.donor_id, type: 'user' }] } : {}),
    }],
  };
}

/** Read the picked donor from a user-select interaction (null = cleared or the host). */
function pickedDonor(i: GiveawayInteraction, g: Giveaway): { donor_id: string | null; donor_name: string | null } | string {
  const id = i.data.values?.[0];
  if (!id || id === g.host_discord_id) return { donor_id: null, donor_name: null };
  const u = i.data.resolved?.users?.[id];
  if (u?.bot) return "A bot can't donate a prize.";
  const name = i.data.resolved?.members?.[id]?.nick || u?.global_name || u?.username || 'member';
  return { donor_id: id, donor_name: name };
}
const NOT_HOST = "Only Leadership can host giveaways. Want to host one? Open a ticket in contact-leaders.";

// ─── Create: modal → draft → preview ─────────────────────────────────────────

const NEW_MODAL = 'ga:new:'; // + A:<messageId> | B:<channelId>:<postAtUnix|0>
const EDIT_MODAL = 'ga:editm:'; // + id
const PV = 'ga:pv:'; // + action:id

async function createModal(i: GiveawayInteraction, customId: string, withSpiel: boolean) {
  const last = await getLastSettings(createAdminClient(), caller(i).id);
  const inputs = [
    { id: 'title', label: 'Title', value: last?.title ?? '🦈 SHARK GIVEAWAY 🦈', max: 200 },
    ...(withSpiel ? [{ id: 'spiel', label: 'Your spiel (:emoji: names work)', style: 2 as const, max: 3000 }] : []),
    { id: 'prizes', label: 'Prize · different per place? 1 line each', style: 2 as const, value: last?.prizes ?? '100 Cooked Sharks', max: 1000, placeholder: 'Same for all: 100 Cooked Sharks · Per place: 1st prize, Enter, 2nd prize… · 10x Santa hat' },
    { id: 'winners', label: 'Winners (ignored with 1 line per place)', value: String(last?.winners ?? 1), max: 2 },
    endsInput(last?.ends ?? '03:30'),
  ];
  return modal(customId, 'Start a giveaway', inputs);
}

/** Message context menu "Start giveaway". */
export async function handleStartFromMessage(i: GiveawayInteraction) {
  if (!canHost(i.member?.roles)) return reply(NOT_HOST);
  const msg = i.data.target_id ? i.data.resolved?.messages?.[i.data.target_id] : undefined;
  if (!msg) return reply('Could not read that message.');
  if (!GIVEAWAY_CHANNELS.includes(i.channel_id ?? '')) return reply(WRONG_CHANNEL);
  if (msg.author.id !== caller(i).id) return reply('Use this on **your own** message: write your spiel in the channel first, then start the giveaway from it.');
  return createModal(i, `${NEW_MODAL}A:${msg.id}`, false);
}

/** How the prize field was read, so a wrong winner count is obvious before posting. */
function prizeSummary(g: Giveaway): string {
  const labels = g.prizes.map((p) => p.label);
  if (labels.every((l) => l === labels[0])) return `🏆 **${labels.length} winner${labels.length === 1 ? '' : 's'}**, each gets **${labels[0]}**`;
  return `🏆 **${labels.length} winners:** ${labels.map((l, k) => `${placeLabel(k + 1)} ${l}`).join(' · ')}`.slice(0, 600);
}

async function previewPayload(supabase: SupabaseClient, g: Giveaway, note = ''): Promise<Record<string, unknown>> {
  const history = await recentEnded(supabase, { channelId: g.channel_id, limit: 30 });
  const points = talkingPoints(history, null);
  const card = cardPayload(g, { preview: true });
  const when = g.post_at && new Date(g.post_at).getTime() > Date.now() ? `Posts <t:${Math.floor(new Date(g.post_at).getTime() / 1000)}:f>` : 'Posts now';
  const lines = [
    `**Preview** · ${when} in <#${g.channel_id}>${g.source_message_id ? ' as a reply to your message' : ''} · ends <t:${Math.floor(new Date(g.ends_at).getTime() / 1000)}:F> (your time), <t:${Math.floor(new Date(g.ends_at).getTime() / 1000)}:R>`,
    prizeSummary(g),
    ...(g.options.donor_id ? [`🎁 Prize from <@${g.options.donor_id}>: they send it in game, mark it sent and can't enter.`] : []),
    ...(points.length ? ['', '**Talking points for your spiel**', ...points.map((p) => `• ${p}`)] : []),
    ...(note ? ['', note] : []),
  ];
  const btn = (action: string, label: string, style: number, emoji: string) => ({ type: 2, style, label, emoji: { name: emoji }, custom_id: `${PV}${action}:${g.id}` });
  return {
    content: lines.join('\n').slice(0, 2000),
    embeds: card.embeds,
    flags: EPHEMERAL,
    components: [
      { type: 1, components: [btn('post', g.post_at ? 'Schedule' : 'Post', 3, '🚀'), btn('edit', 'Edit', 2, '✏️'), btn('cancel', 'Discard', 4, '✖️')] },
      {
        type: 1, components: [
          btn('dd', `Daily Double: ${g.options.daily_double ? 'on' : 'off'}`, g.options.daily_double ? 1 : 2, '🎲'),
          btn('ping', `Ping @Giveaway: ${g.options.ping ? 'on' : 'off'}`, g.options.ping ? 1 : 2, '🔔'),
          btn('pot', g.pot?.length ? 'Edit pot' : 'Add pot', 2, '🎰'),
        ],
      },
      donorSelect(`${PV}donor:${g.id}`, g),
    ],
  };
}

interface FormValues { title: string; spiel: string | null; prizes: string; winners: number; ends: string }
function readForm(i: GiveawayInteraction, withSpiel: boolean): FormValues | string {
  const title = field(i, 'title');
  if (!title) return 'Title is empty.';
  const winners = Math.round(Number(field(i, 'winners') || '1'));
  if (!Number.isFinite(winners) || winners < 1 || winners > 25) return 'Winners must be 1–25.';
  return { title, spiel: withSpiel ? field(i, 'spiel') || null : null, prizes: field(i, 'prizes'), winners, ends: field(i, 'ends') };
}

/** Modal submit: new draft. */
export function handleNewModal(i: GiveawayInteraction) {
  if (!canHost(i.member?.roles)) return reply(NOT_HOST);
  const parts = (i.data.custom_id ?? '').slice(NEW_MODAL.length).split(':');
  const mode = parts[0];
  const form = readForm(i, mode === 'B');
  if (typeof form === 'string') return reply(`❌ ${form}`);
  const prizes = parsePrizes(form.prizes, form.winners);
  if (typeof prizes === 'string') return reply(`❌ ${prizes}`);
  const ends = parseEnds(form.ends);
  if (typeof ends === 'string') return reply(`❌ ${ends}`);
  const postAt = mode === 'B' && Number(parts[2]) ? new Date(Number(parts[2]) * 1000) : null;
  if (postAt && postAt >= ends) return reply('❌ The giveaway would end before it is posted.');
  const channelId = mode === 'A' ? i.channel_id! : parts[1]!;
  return deferred(i, async () => {
    const supabase = createAdminClient();
    const last = await getLastSettings(supabase, caller(i).id);
    const pot = await getChannelPot(supabase, channelId);
    const spiel = form.spiel ? await resolveEmoji(form.spiel, i.guild_id) : null;
    const { data, error } = await supabase.from('giveaways').insert({
      status: 'draft', channel_id: channelId, source_message_id: mode === 'A' ? parts[1] : null,
      host_discord_id: caller(i).id, host_name: displayName(i), host_avatar: avatarUrl(caller(i)),
      title: await resolveEmoji(form.title, i.guild_id), spiel, prizes, pot,
      options: { daily_double: last?.daily_double ?? false, ping: last?.ping ?? true },
      post_at: postAt?.toISOString() ?? null, ends_at: ends.toISOString(), drand_round: roundAt(ends.getTime() + 5000),
    }).select('*').single();
    if (error || !data) return { content: `❌ ${error?.message ?? 'Could not save the draft.'}` };
    return previewPayload(supabase, data as Giveaway, pot?.length ? `🎰 The rolled-over pot (${potText(pot)}) was added to 1st place. Change it with 🎰.` : '');
  });
}

/** Preview buttons. */
export async function handlePreviewButton(i: GiveawayInteraction) {
  const [action, id] = (i.data.custom_id ?? '').slice(PV.length).split(':');
  const supabase = createAdminClient();
  const g = await getGiveaway(supabase, id!);
  if (!g || g.status !== 'draft') return update({ content: 'This draft is gone (posted or discarded).', embeds: [], components: [] });
  if (g.host_discord_id !== caller(i).id) return reply('Only the host can change this draft.');

  if (action === 'edit') {
    const p = prizesText(g.prizes);
    return modal(`${EDIT_MODAL}${g.id}`, 'Edit giveaway', [
      { id: 'title', label: 'Title', value: g.title, max: 200 },
      ...(g.source_message_id ? [] : [{ id: 'spiel', label: 'Your spiel', style: 2 as const, value: g.spiel ?? '', max: 3000, required: false }]),
      { id: 'prizes', label: 'Prize · different per place? 1 line each', style: 2, value: p.text, max: 1000 },
      { id: 'winners', label: 'Winners (ignored with 1 line per place)', value: String(p.winners), max: 2 },
      endsInput(`<t:${Math.floor(new Date(g.ends_at).getTime() / 1000)}>`),
    ]);
  }
  if (action === 'pot') {
    return modal(`ga:potm:${g.id}`, 'Rolled-over pot', [
      { id: 'pot', label: 'Added to 1st place (empty or - = none)', style: 2, value: (g.pot ?? []).map((x) => x.label).join('\n'), max: 300, required: false, placeholder: '300 Cooked Sharks' },
    ]);
  }
  if (action === 'cancel') {
    await supabase.from('giveaways').delete().eq('id', g.id).eq('status', 'draft');
    return update({ content: '🗑️ Draft discarded.', embeds: [], components: [] });
  }
  if (action === 'donor') {
    const d = pickedDonor(i, g);
    if (typeof d === 'string') return reply(`❌ ${d}`);
    const options = { ...g.options, ...d };
    await saveGiveaway(supabase, g.id, { options });
    return update(await previewPayload(supabase, { ...g, options }));
  }
  if (action === 'dd' || action === 'ping') {
    const options = { ...g.options, [action === 'dd' ? 'daily_double' : 'ping']: !(action === 'dd' ? g.options.daily_double : g.options.ping) };
    await saveGiveaway(supabase, g.id, { options });
    return update(await previewPayload(supabase, { ...g, options }));
  }
  if (action === 'post') {
    return deferred(i, async () => {
      // Lock the draft so a double click can't post twice.
      const scheduled = g.post_at && new Date(g.post_at).getTime() > Date.now() + 30_000;
      const { data: locked } = await supabase.from('giveaways').update({ status: scheduled ? 'scheduled' : 'open' }).eq('id', g.id).eq('status', 'draft').select('id');
      if (!locked?.length) return { content: 'Already posted.', embeds: [], components: [] };
      if (new Date(g.ends_at).getTime() < Date.now() + 60_000) {
        await saveGiveaway(supabase, g.id, { status: 'draft' });
        return { ...(await previewPayload(supabase, g, '❌ The end time has passed: ✏️ Edit it first.')) };
      }
      const pt = prizesText(g.prizes);
      await setLastSettings(supabase, g.host_discord_id, {
        title: g.title, prizes: pt.text, winners: pt.winners, ends: lastEndsText(g), daily_double: !!g.options.daily_double, ping: !!g.options.ping,
      });
      if (g.pot?.length) await setChannelPot(supabase, g.channel_id, null);
      if (scheduled) return { content: `🗓️ Scheduled for <t:${Math.floor(new Date(g.post_at!).getTime() / 1000)}:F> in <#${g.channel_id}>. Cancel it with \`/giveaway manage id:${shortId(g)}\`.`, embeds: [], components: [] };
      const r = await postCard(supabase, g);
      if (!r.ok) {
        await saveGiveaway(supabase, g.id, { status: 'draft' });
        return { ...(await previewPayload(supabase, g, `❌ Could not post: ${r.error?.slice(0, 200)}`)) };
      }
      return { content: `✅ Giveaway posted in <#${g.channel_id}>. Manage it with ⚙️ on the card.`, embeds: [], components: [] };
    }, 'update');
  }
  return reply('Unknown action.');
}

/** "03:30" style ends are remembered as-is; anything else as the duration in hours. */
function lastEndsText(g: Giveaway): string {
  const d = new Date(g.ends_at);
  const hours = Math.round((d.getTime() - new Date(g.created_at).getTime()) / 3_600_000);
  return d.getUTCMinutes() % 5 === 0 && hours >= 6 ? `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}` : `${Math.max(1, hours)}h`;
}

/** Edit modal submit (draft or open giveaway). */
export function handleEditModal(i: GiveawayInteraction) {
  const id = (i.data.custom_id ?? '').slice(EDIT_MODAL.length);
  return deferred(i, async () => {
    const supabase = createAdminClient();
    const g = await getGiveaway(supabase, id);
    if (!g || !['draft', 'scheduled', 'open'].includes(g.status)) return { content: 'This giveaway can no longer be edited.' };
    if (!canManage(g, i)) return { content: 'Only the host or Leadership can edit it.' };
    const form = readForm(i, !g.source_message_id);
    if (typeof form === 'string') return { content: `❌ ${form}` };
    const prizes = parsePrizes(form.prizes, form.winners);
    if (typeof prizes === 'string') return { content: `❌ ${prizes}` };
    const ends = parseEnds(form.ends);
    if (typeof ends === 'string') return { content: `❌ ${ends}` };
    const patch: Partial<Giveaway> = {
      title: await resolveEmoji(form.title, i.guild_id), prizes, ends_at: ends.toISOString(), drand_round: roundAt(ends.getTime() + 5000),
      ...(g.source_message_id ? {} : { spiel: form.spiel ? await resolveEmoji(form.spiel, i.guild_id) : null }),
    };
    await saveGiveaway(supabase, g.id, patch);
    const next = { ...g, ...patch };
    if (g.status === 'draft') return previewPayload(supabase, next);
    await syncCard(supabase, next);
    return { content: '✅ Updated the card.' + (g.status === 'open' ? ' The fair-draw round moved with the new end time.' : ''), embeds: [], components: [] };
  }, i.message ? 'update' : 'reply');
}

/** Pot modal submit (draft/open giveaway, or the channel's next pot). */
export function handlePotModal(i: GiveawayInteraction) {
  const target = (i.data.custom_id ?? '').slice('ga:potm:'.length);
  const pot = parsePot(field(i, 'pot'));
  return deferred(i, async () => {
    const supabase = createAdminClient();
    if (target.startsWith('ch:')) {
      if (!canHost(i.member?.roles)) return { content: NOT_HOST };
      const channelId = target.slice(3);
      const old = await getChannelPot(supabase, channelId);
      // Keep who rolled it over when the label is unchanged.
      const merged = pot?.map((p) => old?.find((o) => o.label === p.label) ?? p) ?? null;
      await setChannelPot(supabase, channelId, merged);
      return { content: merged ? `🎰 Next giveaway in <#${channelId}> starts with: ${potText(merged)}` : `🎰 Pot cleared for <#${channelId}>.`, embeds: [], components: [] };
    }
    const g = await getGiveaway(supabase, target);
    if (!g || !['draft', 'scheduled', 'open'].includes(g.status)) return { content: 'This giveaway was already drawn: edit the next pot with `/giveaway pot`.' };
    if (!canManage(g, i)) return { content: 'Only the host or Leadership can change the pot.' };
    const merged = pot?.map((p) => g.pot?.find((o) => o.label === p.label) ?? p) ?? null;
    await saveGiveaway(supabase, g.id, { pot: merged });
    const next = { ...g, pot: merged };
    if (g.status === 'draft') return previewPayload(supabase, next);
    await syncCard(supabase, next);
    return { content: '🎰 Pot updated on the card.', embeds: [], components: [] };
  }, i.message ? 'update' : 'reply');
}

// ─── Card buttons ────────────────────────────────────────────────────────────

export function handleEnter(i: GiveawayInteraction) {
  const id = (i.data.custom_id ?? '').slice(ID.enter.length);
  const me = caller(i).id;
  return deferred(i, async () => {
    const supabase = createAdminClient();
    const g = await getGiveaway(supabase, id);
    if (!g || g.status !== 'open' || new Date(g.ends_at).getTime() <= Date.now()) return { content: 'This giveaway has closed.' };
    if (g.host_discord_id === me) return { content: "You're hosting this one, so you can't enter it. 😉" };
    if (isExcluded(g, me)) return { content: "It's your prize, so you can't enter this one. 😉" };
    const { data: existing } = await supabase.from('giveaway_entries').select('discord_id').eq('giveaway_id', id).eq('discord_id', me).maybeSingle();
    const leave = { type: 1, components: [{ type: 2, style: 4, label: 'Leave giveaway', custom_id: `${ID.leave}${id}` }] };
    if (existing) return { content: "You're already in. Good luck! 🍀", components: [leave] };
    const rule = channelRule(g.channel_id);
    if (rule?.who === 'leaders' && !canHost(i.member?.roles)) return { content: '❌ This one is for Leadership only.' };
    const chars = eligibleChars(g, await dreamCharsOf(supabase, me));
    if (rule?.guildTag && !chars.length) return { content: `❌ This giveaway is for **${rule.guildTag}** members only: none of your linked characters is in ${rule.guildTag}.` };
    if (!chars.length) {
      return { content: "❌ Only active members of the Dream guilds can enter: no character in a Dream guild is linked to your Discord yet. Ask staff to link you (or use `/claim`), then press Enter again." };
    }
    const { error } = await supabase.from('giveaway_entries').insert({ giveaway_id: id, discord_id: me });
    if (error && !/duplicate/i.test(error.message)) return { content: `❌ ${error.message}` };
    // Closed while we were checking? Undo, so nobody gets in after the end.
    const after = await getGiveaway(supabase, id);
    if (!after || after.status !== 'open' || new Date(after.ends_at).getTime() <= Date.now()) {
      await supabase.from('giveaway_entries').delete().eq('giveaway_id', id).eq('discord_id', me);
      return { content: 'This giveaway has just closed.' };
    }
    await refreshCount(supabase, after);
    return { content: `🎉 You're in (#${after.entrant_count})! Good luck.\n-# Your characters in Dream: ${chars.map((c) => `${c.ign}${c.tag ? ` (${c.tag})` : ''}`).join(', ')}`, components: [leave] };
  });
}

/** Store the entrant count; edit the card at most every 10 s (the tick catches up). */
async function refreshCount(supabase: SupabaseClient, g: Giveaway) {
  g.entrant_count = await countEntries(supabase, g.id);
  await saveGiveaway(supabase, g.id, { entrant_count: g.entrant_count });
  const last = g.card_edited_at ? new Date(g.card_edited_at).getTime() : 0;
  if (Date.now() - last > 10_000) await syncCard(supabase, g);
}

export function handleLeave(i: GiveawayInteraction) {
  const id = (i.data.custom_id ?? '').slice(ID.leave.length);
  return deferred(i, async () => {
    const supabase = createAdminClient();
    const g = await getGiveaway(supabase, id);
    if (!g || g.status !== 'open') return { content: 'This giveaway has closed.', components: [] };
    await supabase.from('giveaway_entries').delete().eq('giveaway_id', id).eq('discord_id', caller(i).id);
    await refreshCount(supabase, g);
    return { content: "You left the giveaway. Press 🎉 Enter on the card if you change your mind.", components: [] };
  }, 'update');
}

export async function handleRules(i: GiveawayInteraction) {
  const rules = await getRules(createAdminClient());
  const edit = canHost(i.member?.roles) ? [{ type: 1, components: [{ type: 2, style: 2, label: 'Edit rules', emoji: { name: '✏️' }, custom_id: 'ga:rulesedit' }] }] : [];
  return reply(`## 📜 Giveaway rules\n${rules.split('\n').map((l) => (l.trim() ? `• ${l.replace(/^[•\-*]\s*/, '')}` : '')).join('\n')}`.slice(0, 2000), { components: edit });
}

export async function handleRulesEdit(i: GiveawayInteraction) {
  if (!canHost(i.member?.roles)) return reply(NOT_HOST);
  const rules = await getRules(createAdminClient());
  return modal('ga:rulesm', 'Giveaway rules', [{ id: 'rules', label: 'One rule per line (empty = default)', style: 2, value: rules, max: 1800, required: false }]);
}

export async function handleRulesModal(i: GiveawayInteraction) {
  if (!canHost(i.member?.roles)) return reply(NOT_HOST);
  await setRules(createAdminClient(), field(i, 'rules') || null);
  return reply('✅ Giveaway rules saved. 📜 Rules on every card shows the new text.');
}

// ─── Winner buttons ──────────────────────────────────────────────────────────

const mySlot = (g: Giveaway, discordId: string) => g.winners.find((w) => w.discord_id === discordId);

export function handleClaim(i: GiveawayInteraction) {
  const id = (i.data.custom_id ?? '').slice(ID.claim.length);
  return deferred(i, async () => {
    const supabase = createAdminClient();
    const g = await getGiveaway(supabase, id);
    const s = g && mySlot(g, caller(i).id);
    if (!g || !s) return { content: "You're not a winner of this giveaway." };
    if (s.status === 'sent' || s.status === 'done') return { content: `📦 Your prize was already sent to **${s.ign}**.` };
    if (s.status === 'rolled_over') return { content: '🎰 You rolled this prize over to the next giveaway.' };
    const now = await dreamCharsOf(supabase, caller(i).id);
    const allowed = s.chars.filter((c) => now.some((n) => n.member_id === c.member_id));
    if (!allowed.length) {
      return { content: `❌ None of your characters that were in a Dream guild at the draw (${s.chars.map((c) => c.ign).join(', ') || 'none'}) is in a Dream guild now, so the prize can't be sent. Ask the host.` };
    }
    return {
      content: `🎁 **${slotPrize(s)}**: which character gets it?${s.ign ? ` (now: **${s.ign}**)` : ''}\n-# Only characters that were in a Dream guild at the draw. Accept the trade within ${TRADE_HOURS} h once <@${senderId(g)}> sends it.`,
      components: [{
        type: 1, components: [{
          type: 3, custom_id: `${ID.claimPick}${g.id}`, placeholder: 'Pick a character',
          options: allowed.slice(0, 25).map((c) => ({ label: c.ign, value: c.member_id, description: c.tag ? `in ${c.tag}` : undefined, default: c.ign === s.ign })),
        }],
      }],
    };
  });
}

export function handleClaimPick(i: GiveawayInteraction) {
  const id = (i.data.custom_id ?? '').slice(ID.claimPick.length);
  const memberId = i.data.values?.[0];
  return deferred(i, async () => {
    const supabase = createAdminClient();
    const g = await getGiveaway(supabase, id);
    const s = g && mySlot(g, caller(i).id);
    if (!g || !s || !memberId) return { content: "You're not a winner of this giveaway.", components: [] };
    if (s.status !== 'pending' && s.status !== 'claimed') return { content: 'This prize is already on its way.', components: [] };
    const ch = s.chars.find((c) => c.member_id === memberId);
    if (!ch) return { content: 'That character was not in a Dream guild at the draw.', components: [] };
    s.ign = ch.ign;
    s.status = 'claimed';
    s.claimed_at = new Date().toISOString();
    await saveGiveaway(supabase, g.id, { winners: g.winners });
    await syncResult(g);
    return { content: `✅ **${slotPrize(s)}** goes to **${ch.ign}**. <@${senderId(g)}> will send it in game: accept the trade within ${TRADE_HOURS} h.`, components: [] };
  }, 'update');
}

export function handleDice(i: GiveawayInteraction) {
  const id = (i.data.custom_id ?? '').slice(ID.dice.length);
  return deferred(i, async () => {
    const supabase = createAdminClient();
    const g = await getGiveaway(supabase, id);
    const s = g && mySlot(g, caller(i).id);
    if (!g || !s) return { content: "Only this giveaway's winners can roll the Daily Double." };
    if (!g.options.daily_double) return { content: 'No Daily Double in this giveaway.' };
    if (s.dd) return { content: s.dd.roll ? `🎲 You already rolled: picked ${s.dd.pick}, rolled ${s.dd.roll}.` : '🎲 Your roll is on its way…' };
    if (s.status === 'rolled_over') return { content: 'You rolled this prize over.' };
    const btn = (n: number) => ({ type: 2, style: 1, label: String(n), custom_id: `${ID.dicePick}${g.id}:${n}` });
    return {
      content: `🎲 **Daily Double:** pick a number. If the die lands on it, **${s.prize}** becomes **${doubledLabel(s)}**!`,
      components: [{ type: 1, components: [1, 2, 3].map(btn) }, { type: 1, components: [4, 5, 6].map(btn) }],
    };
  });
}
const doubledLabel = (s: Slot) => slotPrize({ ...s, dd: { pick: 0, round: 0, hit: true } });

export function handleDicePick(i: GiveawayInteraction) {
  const [id, n] = (i.data.custom_id ?? '').slice(ID.dicePick.length).split(':');
  const pick = Number(n);
  return deferred(i, async () => {
    const supabase = createAdminClient();
    const g = await getGiveaway(supabase, id!);
    const s = g && mySlot(g, caller(i).id);
    if (!g || !s || !(pick >= 1 && pick <= 6)) return { content: 'Not your roll.', components: [] };
    if (s.dd) return { content: '🎲 You already picked.', components: [] };
    // The die uses a drand round published AFTER the pick, so nobody can know it in advance.
    s.dd = { pick, round: roundAt(Date.now() + 3500) };
    await saveGiveaway(supabase, g.id, { winners: g.winners });
    await postToChannelRich(g.channel_id, {
      content: `🎲 <@${caller(i).id}> picked **${pick}**… rolling!`,
      allowed_mentions: NO_PINGS,
      ...(g.result_message_id ? { message_reference: { message_id: g.result_message_id, fail_if_not_exists: false } } : {}),
    });
    const ok = await waitForRound(s.dd.round);
    const done = ok ? await finishDice(supabase, g, s.place) : null;
    if (!done?.dd?.roll) return { content: `🎲 You picked **${pick}**. The die is still rolling (randomness beacon slow): the result posts within a minute.`, components: [] };
    return { content: done.dd.hit ? `🎉 **${done.dd.roll}!** Daily Double: your prize is now **${slotPrize(done)}**.` : `🎲 Rolled **${done.dd.roll}**, you picked ${pick}. No double this time.`, components: [] };
  }, 'update');
}

export function handleRollOver(i: GiveawayInteraction) {
  const id = (i.data.custom_id ?? '').slice(ID.roll.length);
  return deferred(i, async () => {
    const supabase = createAdminClient();
    const g = await getGiveaway(supabase, id);
    const s = g && mySlot(g, caller(i).id);
    if (!g || !s) return { content: "Only this giveaway's winners can roll their prize over." };
    if (s.status === 'sent' || s.status === 'done') return { content: 'Your prize was already sent.' };
    if (s.status === 'rolled_over') return { content: '🎰 Already rolled over.' };
    if (g.options.daily_double && s.dd && !s.dd.roll) return { content: '🎲 Wait for your Daily Double roll first.' };
    return {
      content: `🎰 Give up **${slotPrize(s)}** and add it to the next giveaway's prize? This can't be undone.`,
      components: [{ type: 1, components: [{ type: 2, style: 4, label: 'Yes, roll it over', emoji: { name: '🎰' }, custom_id: `${ID.rollYes}${g.id}` }] }],
    };
  });
}

export function handleRollOverYes(i: GiveawayInteraction) {
  const id = (i.data.custom_id ?? '').slice(ID.rollYes.length);
  return deferred(i, async () => {
    const supabase = createAdminClient();
    const g = await getGiveaway(supabase, id);
    const s = g && mySlot(g, caller(i).id);
    if (!g || !s || (s.status !== 'pending' && s.status !== 'claimed')) return { content: 'Nothing to roll over.', components: [] };
    s.status = 'rolled_over';
    await saveGiveaway(supabase, g.id, { winners: g.winners });
    const pot = [...((await getChannelPot(supabase, g.channel_id)) ?? []), { label: slotPrize(s), from: caller(i).id }];
    await setChannelPot(supabase, g.channel_id, pot);
    await syncResult(g);
    await postToChannelRich(g.channel_id, {
      content: `🎰 <@${caller(i).id}> rolled **${slotPrize(s)}** over! It goes on top of the next giveaway's prize.`,
      allowed_mentions: NO_PINGS,
      ...(g.result_message_id ? { message_reference: { message_id: g.result_message_id, fail_if_not_exists: false } } : {}),
    });
    return { content: '🎰 Rolled over. Big spender!', components: [] };
  }, 'update');
}

// ─── Host panel ──────────────────────────────────────────────────────────────

const HP = 'ga:hp:'; // + action:id   (buttons / selects)

/** Trade accepted. From pending / claimed it's a host backfill (winner got it in game without pressing Claim). */
function markDone(s: Slot, ign: string, by: string) {
  const now = new Date().toISOString();
  if (s.status === 'pending' || s.status === 'claimed') s.backfilled_by = by;
  s.ign = ign;
  s.claimed_at ??= now;
  s.sent_at ??= now;
  s.done_at = now;
  s.status = 'done';
  s.reminded = null;
}

function slotLine(s: Slot): string {
  const who = s.discord_id ? `<@${s.discord_id}>` : '*nobody eligible*';
  let state = '';
  const h = (iso?: string | null, hours = 24) => (iso ? `<t:${Math.floor(new Date(iso).getTime() / 1000 + hours * 3600)}:R>` : '');
  if (!s.discord_id) state = '';
  else if (s.status === 'pending') state = `⏳ not claimed · deadline ${h(s.won_at, CLAIM_HOURS)}`;
  else if (s.status === 'claimed') state = `✅ claimed for **${s.ign}** · send it in game`;
  else if (s.status === 'sent') state = `📦 sent to **${s.ign}** · trade deadline ${h(s.sent_at, TRADE_HOURS)}`;
  else if (s.status === 'done') state = `🤝 trade accepted by **${s.ign}**${s.backfilled_by ? ` · marked by <@${s.backfilled_by}>` : ''}`;
  else state = '🎰 rolled over';
  const dd = s.dd ? ` · 🎲 ${s.dd.pick}${s.dd.roll ? `→${s.dd.roll}${s.dd.hit ? ' DOUBLE' : ''}` : '…'}` : '';
  const rr = s.history.length ? ` · 🔁 ${s.history.length}×` : '';
  return `${placeIcon(s.place)} **${slotPrize(s)}** ${who}  ${state}${dd}${rr}`;
}

async function panelPayload(supabase: SupabaseClient, g: Giveaway, donorOnly = false): Promise<Record<string, unknown>> {
  const btn = (action: string, label: string, style: number, emoji: string) => ({ type: 2, style, label, emoji: { name: emoji }, custom_id: `${HP}${action}:${g.id}` });
  const head = `## ⚙️ ${g.title}\n-# ID ${shortId(g)} · ${g.status} · ${g.entrant_count} entered · host <@${g.host_discord_id}>${g.options.donor_id ? ` · prize from <@${g.options.donor_id}>` : ''}`;
  if ((g.status === 'open' || g.status === 'scheduled') && donorOnly) {
    return { content: `${head}\nEnds <t:${Math.floor(new Date(g.ends_at).getTime() / 1000)}:R>. Once it's drawn, mark your prize 📦 sent here after the trade.`, components: [] };
  }
  if (g.status === 'open' || g.status === 'scheduled') {
    return {
      content: `${head}\nEnds <t:${Math.floor(new Date(g.ends_at).getTime() / 1000)}:R>${g.pot?.length ? `\n🎰 Pot: ${potText(g.pot)}` : ''}`,
      components: [
        { type: 1, components: [btn('end', 'End now', 1, '⏹️'), btn('edit', 'Edit / extend', 2, '✏️'), btn('pot', 'Pot', 2, '🎰'), btn('cancel', 'Cancel', 4, '✖️')] },
        donorSelect(`${HP}donor:${g.id}`, g),
      ],
    };
  }
  if (g.status === 'ended') {
    const pot = await getChannelPot(supabase, g.channel_id);
    const comps: Record<string, unknown>[] = [];
    const sentOpts = g.winners
      .filter((w) => w.discord_id && (w.status === 'pending' || w.status === 'claimed'))
      .map((w) => ({ label: `${placeLabel(w.place)}: ${w.ign ?? '(not claimed yet)'}`.slice(0, 100), value: String(w.place), description: slotPrize(w).slice(0, 100) }));
    // Also unclaimed / claimed: backfill winners who got the prize in game without pressing Claim.
    const doneOpts = g.winners
      .filter((w) => w.discord_id && (w.status === 'pending' || w.status === 'claimed' || w.status === 'sent'))
      .map((w) => ({
        label: `${placeLabel(w.place)}: ${w.ign ?? '(not claimed)'}`.slice(0, 100),
        value: String(w.place),
        description: `${w.status === 'sent' ? '' : w.status === 'claimed' ? 'claimed, not marked sent · ' : 'never claimed · '}${slotPrize(w)}`.slice(0, 100),
      }));
    const rerollOpts = g.winners
      .filter((w) => w.status === 'pending' || w.status === 'claimed' || w.status === 'sent' || !w.discord_id)
      .map((w) => ({ label: `${placeLabel(w.place)} place${w.discord_id ? '' : ' (empty)'}`, value: String(w.place), description: slotPrize(w).slice(0, 100) }));
    if (sentOpts.length) comps.push({ type: 1, components: [{ type: 3, custom_id: `${HP}sent:${g.id}`, placeholder: '📦 Mark prize sent…', options: sentOpts }] });
    if (doneOpts.length) comps.push({ type: 1, components: [{ type: 3, custom_id: `${HP}done:${g.id}`, placeholder: '🤝 Received in game (trade accepted)…', options: doneOpts }] });
    if (rerollOpts.length && !donorOnly) comps.push({ type: 1, components: [{ type: 3, custom_id: `${HP}reroll:${g.id}`, placeholder: '🔁 Reroll a winner…', options: rerollOpts }] });
    if (!donorOnly) comps.push({ type: 1, components: [btn('nextpot', pot?.length ? 'Next pot' : 'Set next pot', 2, '🎰')] });
    return {
      content: [head, '', ...g.winners.map(slotLine), '', pot?.length ? `🎰 Next giveaway pot: ${potText(pot)}` : '', '-# Reroll = next person in the drawn order (posted publicly). The bot can\'t see trades: reroll when a winner misses a deadline. Got it in game without claiming? Use 🤝 Received.'].filter((x) => x !== '').join('\n').slice(0, 2000),
      components: comps,
    };
  }
  return { content: `${head}${g.cancel_reason ? `\nReason: ${g.cancel_reason}` : ''}`, components: [] };
}

export function handleHostButton(i: GiveawayInteraction) {
  const id = (i.data.custom_id ?? '').slice(ID.host.length);
  return deferred(i, async () => {
    const supabase = createAdminClient();
    const g = await getGiveaway(supabase, id);
    if (!g) return { content: 'Giveaway not found.' };
    if (canManage(g, i)) return panelPayload(supabase, g);
    if (isDonor(g, i)) return panelPayload(supabase, g, true);
    return { content: 'Only the host, the prize donor or Leadership can manage this giveaway.' };
  });
}

export async function handlePanel(i: GiveawayInteraction) {
  const [action, id, placeArg] = (i.data.custom_id ?? '').slice(HP.length).split(':');
  const supabase = createAdminClient();
  const g = await getGiveaway(supabase, id!);
  if (!g) return update({ content: 'Giveaway not found.', components: [] });
  const donorOnly = !canManage(g, i);
  if (donorOnly && !(isDonor(g, i) && (action === 'sent' || action === 'done' || action === 'donechar'))) return reply('Only the host or Leadership can do that.');

  if (action === 'donor') {
    if (g.status !== 'open' && g.status !== 'scheduled') return reply('The donor can only be changed before the draw.');
    const d = pickedDonor(i, g);
    if (typeof d === 'string') return reply(`❌ ${d}`);
    g.options = { ...g.options, ...d };
    await saveGiveaway(supabase, g.id, { options: g.options });
    if (d.donor_id) await supabase.from('giveaway_entries').delete().eq('giveaway_id', g.id).eq('discord_id', d.donor_id);
    g.entrant_count = await countEntries(supabase, g.id);
    await saveGiveaway(supabase, g.id, { entrant_count: g.entrant_count });
    await syncCard(supabase, g);
    return update(await panelPayload(supabase, g));
  }

  if (action === 'edit') {
    const p = prizesText(g.prizes);
    return modal(`${EDIT_MODAL}${g.id}`, 'Edit giveaway', [
      { id: 'title', label: 'Title', value: g.title, max: 200 },
      ...(g.source_message_id ? [] : [{ id: 'spiel', label: 'Spiel', style: 2 as const, value: g.spiel ?? '', max: 3000, required: false }]),
      { id: 'prizes', label: 'Prize · different per place? 1 line each', style: 2, value: p.text, max: 1000 },
      { id: 'winners', label: 'Winners (ignored with 1 line per place)', value: String(p.winners), max: 2 },
      endsInput(`<t:${Math.floor(new Date(g.ends_at).getTime() / 1000)}>`),
    ]);
  }
  if (action === 'pot' || action === 'nextpot') {
    const channelPot = action === 'nextpot' ? await getChannelPot(supabase, g.channel_id) : g.pot;
    return modal(`ga:potm:${action === 'nextpot' ? `ch:${g.channel_id}` : g.id}`, action === 'nextpot' ? 'Pot for the next giveaway' : 'Rolled-over pot', [
      { id: 'pot', label: 'Added to 1st place (empty or - = none)', style: 2, value: (channelPot ?? []).map((x) => x.label).join('\n'), max: 300, required: false, placeholder: '300 Cooked Sharks' },
    ]);
  }
  if (action === 'cancel') {
    return modal(`ga:cancelm:${g.id}`, 'Cancel giveaway', [{ id: 'reason', label: 'Reason (shown on the card)', max: 200 }]);
  }
  if (action === 'end') {
    return deferred(i, async () => {
      if (g.status !== 'open') return { content: 'Only an open giveaway can be ended.', components: [] };
      // Entrants freeze now; the fair-draw round is one that is published after the freeze.
      const now = Date.now();
      await saveGiveaway(supabase, g.id, { ends_at: new Date(now).toISOString(), drand_round: roundAt(now + 5000) });
      await supabase.from('giveaways').update({ status: 'drawing' }).eq('id', g.id).eq('status', 'open');
      return { content: '⏹️ Ended. The draw posts within a minute (it waits for the next randomness round).', components: [] };
    }, 'update');
  }
  if (action === 'donechar') {
    // Backfill step 2: the host picked which character received the prize.
    const s = g.winners.find((w) => w.place === Number(placeArg));
    const ch = s?.chars.find((c) => c.member_id === i.data.values?.[0]);
    if (!s || !ch) return reply('Unknown place or character.');
    return deferred(i, async () => {
      if (s.status === 'done' || s.status === 'rolled_over' || !s.discord_id) return panelPayload(supabase, g, donorOnly);
      markDone(s, ch.ign, caller(i).id);
      await saveGiveaway(supabase, g.id, { winners: g.winners });
      await syncResult(g);
      return panelPayload(supabase, g, donorOnly);
    }, 'update');
  }
  if (action === 'sent' || action === 'done' || action === 'reroll') {
    const place = Number(i.data.values?.[0]);
    const s = g.winners.find((w) => w.place === place);
    if (!s) return reply('Unknown place.');
    if (action === 'reroll') {
      return modal(`ga:rerollm:${g.id}:${place}`, `Reroll ${placeLabel(place)} place`, [
        { id: 'reason', label: 'Reason (posted): no-show, not eligible…', value: s.status === 'sent' ? 'did not accept the trade in time' : 'did not claim in time', max: 150 },
      ]);
    }
    return deferred(i, async () => {
      if (!s.discord_id) return panelPayload(supabase, g, donorOnly);
      if (action === 'done') {
        if (s.status === 'done' || s.status === 'rolled_over') return panelPayload(supabase, g, donorOnly);
        const ign = s.ign ?? (s.chars.length === 1 ? s.chars[0]!.ign : null);
        if (!ign) {
          // Never claimed and several Dream characters: ask which one got it.
          return {
            content: `🤝 ${placeLabel(s.place)} place · **${slotPrize(s)}** · <@${s.discord_id}> never claimed. Which character received it in game?`,
            components: [{
              type: 1, components: [{
                type: 3, custom_id: `${HP}donechar:${g.id}:${s.place}`, placeholder: 'Character that got the prize',
                options: s.chars.slice(0, 25).map((c) => ({ label: c.ign, value: c.member_id, description: c.tag ? `in ${c.tag} at the draw` : undefined })),
              }],
            }],
          };
        }
        markDone(s, ign, caller(i).id);
      } else {
        s.status = 'sent';
        s.sent_at = new Date().toISOString();
        if (!s.ign && s.chars.length === 1) s.ign = s.chars[0]!.ign;
      }
      s.reminded = null;
      await saveGiveaway(supabase, g.id, { winners: g.winners });
      await syncResult(g);
      return panelPayload(supabase, g, donorOnly);
    }, 'update');
  }
  return reply('Unknown action.');
}

export function handleCancelModal(i: GiveawayInteraction) {
  const id = (i.data.custom_id ?? '').slice('ga:cancelm:'.length);
  const reason = field(i, 'reason').slice(0, 200);
  return deferred(i, async () => {
    const supabase = createAdminClient();
    const g = await getGiveaway(supabase, id);
    if (!g || !['open', 'scheduled'].includes(g.status)) return { content: 'Only an open or scheduled giveaway can be cancelled.', components: [] };
    if (!canManage(g, i)) return { content: 'Only the host or Leadership can cancel it.' };
    await saveGiveaway(supabase, g.id, { status: 'cancelled', cancel_reason: reason });
    if (g.pot?.length) await setChannelPot(supabase, g.channel_id, [...((await getChannelPot(supabase, g.channel_id)) ?? []), ...g.pot]);
    await syncCard(supabase, { ...g, status: 'cancelled', cancel_reason: reason });
    return { content: `✖️ Cancelled${g.pot?.length ? ' (the pot goes back to the next giveaway)' : ''}.`, components: [] };
  }, i.message ? 'update' : 'reply');
}

export function handleRerollModal(i: GiveawayInteraction) {
  const [id, placeRaw] = (i.data.custom_id ?? '').slice('ga:rerollm:'.length).split(':');
  const place = Number(placeRaw);
  const reason = field(i, 'reason').slice(0, 150) || 'rerolled';
  return deferred(i, async () => {
    const supabase = createAdminClient();
    const g = await getGiveaway(supabase, id!);
    if (!g || g.status !== 'ended') return { content: 'Giveaway not found.', components: [] };
    if (!canManage(g, i)) return { content: 'Only the host or Leadership can reroll.' };
    const s = g.winners.find((w) => w.place === place);
    if (!s || s.status === 'done' || s.status === 'rolled_over') return { content: 'That prize is already settled.', components: [] };
    const taken = takenIds(g);
    const next = await nextEligible(supabase, g, taken);
    const old = s.discord_id;
    if (old) s.history.push({ discord_id: old, reason, by: caller(i).id, at: new Date().toISOString() });
    s.discord_id = next?.discord_id ?? null;
    s.chars = next?.chars ?? [];
    s.status = 'pending';
    s.ign = null;
    s.claimed_at = null;
    s.sent_at = null;
    s.done_at = null;
    s.reminded = null;
    s.won_at = new Date().toISOString();
    s.dd = null; // the new winner rolls their own Daily Double on the base prize
    await saveGiveaway(supabase, g.id, { winners: g.winners });
    await syncResult(g);
    await syncCard(supabase, g);
    await postToChannelRich(g.channel_id, {
      content: [
        `🔁 **${placeLabel(place)} place rerolled** (${reason})${old ? `: ~~<@${old}>~~` : ''} → ${next ? `<@${next.discord_id}>` : '*nobody eligible left*'}`,
        next ? `-# Press 🎁 Claim on the result within ${CLAIM_HOURS} h.${g.options.daily_double ? ' 🎲 Daily Double is yours to roll too.' : ''} Picked as the next person in the drawn order.` : '',
        next ? `<@${next.discord_id}>` : '',
      ].filter(Boolean).join('\n'),
      allowed_mentions: next ? { parse: [], users: [next.discord_id] } : NO_PINGS,
      ...(g.result_message_id ? { message_reference: { message_id: g.result_message_id, fail_if_not_exists: false } } : {}),
    });
    return panelPayload(supabase, g);
  }, i.message ? 'update' : 'reply');
}

// ─── /giveaway ───────────────────────────────────────────────────────────────

async function findForCaller(supabase: SupabaseClient, i: GiveawayInteraction, idOpt: unknown): Promise<Giveaway | string> {
  if (idOpt) return (await getGiveaway(supabase, String(idOpt))) ?? 'No giveaway with that ID.';
  const { data } = await supabase.from('giveaways').select('*').eq('channel_id', i.channel_id ?? '').neq('status', 'draft').order('created_at', { ascending: false }).limit(1);
  return (data?.[0] as Giveaway | undefined) ?? 'No giveaway in this channel: pass `id:` (shown on the card footer).';
}

export function handleGiveawayCommand(i: GiveawayInteraction) {
  const sub = i.data.options?.[0];
  const opt = (n: string) => sub?.options?.find((o) => o.name === n)?.value;
  const name = sub?.name;

  if (name === 'start') {
    if (!canHost(i.member?.roles)) return reply(NOT_HOST);
    const channelId = String(opt('channel') ?? GIVEAWAY_CHANNEL_ID);
    if (!GIVEAWAY_CHANNELS.includes(channelId)) return reply(WRONG_CHANNEL);
    let postAt = 0;
    const raw = opt('post_at');
    if (raw) {
      const d = parseEnds(String(raw));
      if (typeof d === 'string') return reply(`❌ post_at: ${d}`);
      postAt = Math.floor(d.getTime() / 1000);
    }
    return createModal(i, `${NEW_MODAL}B:${channelId}:${postAt}`, true);
  }
  if (name === 'rules') return handleRules(i);
  if (name === 'pot') {
    if (!canHost(i.member?.roles)) return reply(NOT_HOST);
    return (async () => {
      const channelId = String(opt('channel') ?? GIVEAWAY_CHANNEL_ID);
      const pot = await getChannelPot(createAdminClient(), channelId);
      return modal(`ga:potm:ch:${channelId}`, 'Pot for the next giveaway', [
        { id: 'pot', label: 'Added to 1st place (empty or - = none)', style: 2, value: (pot ?? []).map((x) => x.label).join('\n'), max: 300, required: false, placeholder: '300 Cooked Sharks' },
      ]);
    })();
  }

  return deferred(i, async () => {
    const supabase = createAdminClient();
    if (name === 'manage') {
      const g = await findForCaller(supabase, i, opt('id'));
      if (typeof g === 'string') return { content: g };
      if (!canManage(g, i)) return { content: 'Only the host or Leadership can manage this giveaway.' };
      return panelPayload(supabase, g);
    }
    if (name === 'verify') {
      const g = await findForCaller(supabase, i, opt('id'));
      if (typeof g === 'string') return { content: g };
      return { content: verifyText(g) };
    }
    if (name === 'history') {
      const list = await recentEnded(supabase, { limit: 10 });
      if (!list.length) return { content: 'No giveaways drawn yet.' };
      return {
        content: ['## 🎉 Recent giveaways', ...list.map((g) => `<t:${Math.floor(new Date(g.drawn_at!).getTime() / 1000)}:d> **${g.title}** · ${g.winners.filter((w) => w.discord_id).map((w) => `${slotPrize(w)} → <@${w.discord_id}>${w.status === 'rolled_over' ? ' 🎰' : ''}${w.dd?.hit ? ' 🎲' : ''}`).join(', ') || 'no winner'} · \`${shortId(g)}\``)].join('\n').slice(0, 2000),
      };
    }
    if (name === 'stats') {
      const user = String(opt('user') ?? caller(i).id);
      const all = await recentEnded(supabase, { limit: 1000 });
      const mine = all.flatMap((g) => g.winners.filter((w) => w.discord_id === user).map((w) => ({ g, w })));
      const { count: entered } = await supabase.from('giveaway_entries').select('giveaway_id', { count: 'exact', head: true }).eq('discord_id', user);
      const dd = mine.filter((x) => x.w.dd?.roll);
      const rolled = mine.filter((x) => x.w.status === 'rolled_over');
      return {
        content: [
          `## 🎉 Giveaway stats · <@${user}>`,
          `🏆 **${mine.length}** win${mine.length === 1 ? '' : 's'} out of ${all.length} giveaways${entered != null ? ` · entered ${entered} in the last 30 days` : ''}`,
          `🎲 Daily Double: **${dd.filter((x) => x.w.dd!.hit).length}** hit${dd.length ? ` / ${dd.length} rolls` : 's'}`,
          `🎰 Rolled over: **${rolled.length}**`,
          ...(mine.length ? ['', '**Wins**', ...mine.slice(0, 10).map(({ g, w }) => `<t:${Math.floor(new Date(g.drawn_at!).getTime() / 1000)}:d> ${slotPrize(w)}${w.status === 'rolled_over' ? ' 🎰' : ''}${w.dd?.hit ? ' 🎲' : ''}`)] : []),
        ].join('\n').slice(0, 2000),
      };
    }
    return { content: 'Unknown subcommand.' };
  });
}

function verifyText(g: Giveaway): string {
  if (!g.randomness || !g.draw_order) {
    return `**${g.title}** isn't drawn yet. It will use drand round **${g.drand_round ?? '?'}** (published just after it ends), so nobody can know the result in advance.`;
  }
  const order = g.draw_order;
  return [
    `## 🔍 Fair draw · ${g.title}`,
    `Entrants: **${order.length}** · hash \`${g.entrants_hash}\``,
    `-# sha256 of the sorted Discord IDs joined with ","`,
    `Randomness: drand quicknet round [${g.drand_round}](${drandUrl(g.drand_round!)})`,
    `\`${g.randomness}\``,
    '',
    '**How the order is made:** seed = sha256(randomness + ":" + giveaway id `' + g.id + '`), then a Fisher–Yates shuffle of the sorted IDs where each step takes a uniform number from sha256(seed + ":" + counter). Winners are the first eligible people in the order, rerolls take the next ones.',
    '',
    `**Drawn order** (first ${Math.min(order.length, 20)}): ${order.slice(0, 20).map((id, k) => `${k + 1}. <@${id}>`).join(' · ')}`,
    `-# Full order + one-click check in your browser (optional): ${GUIDE_SITE_URL}/giveaways/${shortId(g)}`,
  ].join('\n').slice(0, 2000);
}

// ─── Routing + registration ──────────────────────────────────────────────────

export const START_FROM_MESSAGE = 'Start giveaway';

export function routeGiveawayInteraction(type: number, i: GiveawayInteraction): Promise<NextResponse> | NextResponse | null {
  const name = i.data.name ?? '';
  const id = i.data.custom_id ?? '';
  if (type === 2 && name === START_FROM_MESSAGE && i.data.type === 3) return handleStartFromMessage(i);
  if (type === 2 && name === 'giveaway') return handleGiveawayCommand(i);
  if (type === 5 && id.startsWith(NEW_MODAL)) return handleNewModal(i);
  if (type === 5 && id.startsWith(EDIT_MODAL)) return handleEditModal(i);
  if (type === 5 && id.startsWith('ga:potm:')) return handlePotModal(i);
  if (type === 5 && id.startsWith('ga:cancelm:')) return handleCancelModal(i);
  if (type === 5 && id.startsWith('ga:rerollm:')) return handleRerollModal(i);
  if (type === 5 && id === 'ga:rulesm') return handleRulesModal(i);
  if (type !== 3 || !id.startsWith('ga:')) return null;
  if (id.startsWith(PV)) return handlePreviewButton(i);
  if (id.startsWith(HP)) return handlePanel(i);
  if (id.startsWith(ID.enter)) return handleEnter(i);
  if (id.startsWith(ID.leave)) return handleLeave(i);
  if (id === ID.rules) return handleRules(i);
  if (id === 'ga:rulesedit') return handleRulesEdit(i);
  if (id.startsWith(ID.host)) return handleHostButton(i);
  if (id.startsWith(ID.claimPick)) return handleClaimPick(i);
  if (id.startsWith(ID.claim)) return handleClaim(i);
  if (id.startsWith(ID.dicePick)) return handleDicePick(i);
  if (id.startsWith(ID.dice)) return handleDice(i);
  if (id.startsWith(ID.rollYes)) return handleRollOverYes(i);
  if (id.startsWith(ID.roll)) return handleRollOver(i);
  return null;
}

const idOpt = { name: 'id', type: 3, description: 'Giveaway ID from the card footer (default: latest in this channel)', required: false, max_length: 36 };

/** Fixed list: Discord's channel picker can't be limited to specific channels. */
const CHANNEL_CHOICES = GIVEAWAY_CHANNEL_LIST.map((c) => ({ name: c.name, value: c.id }));

export const GIVEAWAY_COMMAND_DEFS = [
  { name: START_FROM_MESSAGE, type: 3 },
  {
    name: 'giveaway',
    description: 'Dream giveaways: fair draw, per-winner rerolls, Daily Double',
    options: [
      {
        name: 'start', type: 1, description: 'Leadership: start a giveaway (or right-click your own message → Apps → Start giveaway)',
        options: [
          { name: 'channel', type: 3, description: 'Where to post (default: #giveaway)', required: false, choices: CHANNEL_CHOICES },
          { name: 'post_at', type: 3, description: 'Post later (UTC): 17:00 · 2h · 2026-12-24 17:00', required: false, max_length: 40 },
        ],
      },
      { name: 'manage', type: 1, description: 'Host panel: end, edit, reroll a winner, mark sent', options: [idOpt] },
      { name: 'verify', type: 1, description: 'Check that a draw was fair', options: [idOpt] },
      { name: 'stats', type: 1, description: 'Wins, Daily Doubles, rollovers', options: [{ name: 'user', type: 6, description: 'Member (default: you)', required: false }] },
      { name: 'history', type: 1, description: 'The last 10 giveaways and their winners' },
      { name: 'pot', type: 1, description: 'Leadership: set the rolled-over pot for the next giveaway', options: [{ name: 'channel', type: 3, description: 'Giveaway channel (default: #giveaway)', required: false, choices: CHANNEL_CHOICES }] },
      { name: 'rules', type: 1, description: 'Show the giveaway rules' },
    ],
  },
];
