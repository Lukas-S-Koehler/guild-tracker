/**
 * Giveaways (Dream Hub E3, docs/giveaways.md): data, parsing, eligibility, Discord payloads, draw.
 * Discord interactions live in giveaway-discord.ts; the every-minute tick in /api/cron/giveaways.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { editChannelMessageRich, postToChannelRich } from '@/lib/discord-api';
import { getAccountMemberIds } from '@/lib/alt-graph';
import { diceRoll, drawOrder, drandUrl, entrantsHash, fetchRound, roundAt } from '@/lib/giveaway-draw';

export const GIVEAWAY_PING_ROLE_ID = '1450852158021832836'; // @Giveaway
export const LEADERSHIP_ROLE_ID = '1444749350285611038';
/**
 * Where giveaways may post. who = who can enter:
 *   all     any linked Dream character
 *   leaders Leadership role only (leader-only giveaways)
 *   guild   a character in that guild (prize goes to a character in that guild)
 */
export interface GiveawayChannel { id: string; name: string; who: 'all' | 'leaders' | 'guild'; guildTag?: string }
export const GIVEAWAY_CHANNEL_ID = '1444813206592950477';
export const GIVEAWAY_CHANNEL_LIST: GiveawayChannel[] = [
  { id: GIVEAWAY_CHANNEL_ID, name: '#giveaway', who: 'all' },
  { id: '1444751853500760146', name: '#leadership-chat (leaders only)', who: 'leaders' },
  { id: '1457858366188683327', name: '#dream-engineers-pool (DE only)', who: 'guild', guildTag: 'DE' },
  { id: '1444748982831026268', name: '#dream-invaders-assault (DI only)', who: 'guild', guildTag: 'DI' },
  { id: '1444752758619115600', name: '#bot-commands (tests)', who: 'all' },
];
export const GIVEAWAY_CHANNELS = GIVEAWAY_CHANNEL_LIST.map((c) => c.id);
export const channelRule = (channelId: string) => GIVEAWAY_CHANNEL_LIST.find((c) => c.id === channelId);
/** Characters that count for this giveaway: in a guild channel only that guild's characters. */
export function eligibleChars(g: Pick<Giveaway, 'channel_id'>, chars: DreamChar[]): DreamChar[] {
  const tag = channelRule(g.channel_id)?.guildTag;
  return tag ? chars.filter((c) => c.tag === tag) : chars;
}
export const SUPREME_ROLE_ID = '1445371753181220904';
export const CLAIM_HOURS = 24;
export const TRADE_HOURS = 24;
export const MAX_WINNERS = 25;
const COLOR = 0xf5a623;
const COLOR_ENDED = 0x4cc9f0;

export const DEFAULT_RULES = [
  'Only active members of Dream Guilds can participate in giveaways.',
  'Prizes will be sent to characters that are actually in a Dream Guild.',
  'Characters must be in the guild prior to the prize being drawn.',
  'Accept the trade within 24 hours, or the giveaway will be rerolled.',
  'Host cannot participate in their own giveaway.',
  "If you'd like to host a giveaway, please open a ticket in contact-leaders.",
  'Giveaway periods vary depending on the item(s), tier, and other factors.',
  'These rules can change.',
].join('\n');

export const canHost = (roles: string[] | undefined) => !!roles?.some((r) => r === LEADERSHIP_ROLE_ID || r === SUPREME_ROLE_ID);

// ─── Types ───────────────────────────────────────────────────────────────────

export interface Prize { place: number; label: string }
export interface PotItem { label: string; from: string | null } // from = Discord ID of who rolled it over
export interface DreamChar { member_id: string; ign: string; tag: string | null }
export interface SlotHistory { discord_id: string; reason: string; by: string; at: string }
export interface Slot {
  place: number;
  prize: string;              // final prize at draw (incl. pot); doubled on a Daily Double hit
  discord_id: string | null;  // null = nobody eligible left
  chars: DreamChar[];         // Dream characters at draw time (prize can only go to these)
  status: 'pending' | 'claimed' | 'sent' | 'done' | 'rolled_over'; // done = trade accepted
  ign?: string | null;
  won_at: string;
  claimed_at?: string | null;
  sent_at?: string | null;
  done_at?: string | null;
  reminded?: string | null;   // 'claim' | 'trade': host was pinged for that deadline
  backfilled_by?: string | null; // host who marked it received without the winner claiming
  dd?: { pick: number; round: number; roll?: number; hit?: boolean } | null;
  history: SlotHistory[];     // earlier winners of this place (rerolls)
}
export interface Giveaway {
  id: string;
  status: 'draft' | 'scheduled' | 'open' | 'drawing' | 'ended' | 'cancelled';
  channel_id: string;
  message_id: string | null;
  source_message_id: string | null;
  result_message_id: string | null;
  host_discord_id: string;
  host_name: string | null;
  host_avatar: string | null;
  title: string;
  spiel: string | null;
  prizes: Prize[];
  pot: PotItem[] | null;
  /** donor = the member whose item it is (they send it in game, can't enter or win). */
  options: { daily_double?: boolean; ping?: boolean; donor_id?: string | null; donor_name?: string | null };
  post_at: string | null;
  ends_at: string;
  drand_round: number | null;
  entrant_count: number;
  shown_count: number;
  card_edited_at: string | null;
  entrants_hash: string | null;
  randomness: string | null;
  draw_order: string[] | null;
  winners: Slot[];
  cancel_reason: string | null;
  created_at: string;
  drawn_at: string | null;
}

export const shortId = (g: Pick<Giveaway, 'id'>) => g.id.slice(0, 8);
const unix = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);
const MEDALS = ['🥇', '🥈', '🥉'];
export const placeIcon = (place: number) => MEDALS[place - 1] ?? `**${place}.**`;
const placeName = (place: number) => ['1st', '2nd', '3rd'][place - 1] ?? `${place}th`;
export const placeLabel = placeName;

// ─── Parsing ─────────────────────────────────────────────────────────────────

/**
 * Prize text → one prize per winner.
 *   one line + winners N      → N winners, same prize
 *   one line per place        → per-place prizes (winners = lines)
 *   "10x Christmas hat"       → 10 winners with that prize (can mix with other lines)
 */
export function parsePrizes(text: string, winners: number): Prize[] | string {
  const lines = text.split('\n').map((l) => l.trim().replace(/^[-•*]\s*/, '')).filter(Boolean);
  if (!lines.length) return 'Enter at least one prize.';
  const labels: string[] = [];
  let multiplied = false;
  for (const line of lines) {
    const m = line.match(/^(\d{1,2})\s*[x×]\s+(.+)$/i);
    if (m) {
      multiplied = true;
      for (let k = 0; k < Number(m[1]); k++) labels.push(m[2]!.trim());
    } else labels.push(line);
  }
  if (labels.length === 1 && !multiplied) for (let k = 1; k < winners; k++) labels.push(labels[0]!);
  if (labels.length > MAX_WINNERS) return `At most ${MAX_WINNERS} winners.`;
  return labels.map((label, idx) => ({ place: idx + 1, label: label.slice(0, 120) }));
}

/** Prizes back to editable text (inverse of parsePrizes for the edit modal). */
export function prizesText(prizes: Prize[]): { text: string; winners: number } {
  const all = prizes.map((p) => p.label);
  if (all.length > 0 && all.every((l) => l === all[0])) return { text: all[0]!, winners: all.length };
  return { text: all.join('\n'), winners: all.length };
}

/**
 * End time: "03:30" (next time it's 03:30 UTC), "12h", "1d 6h", "90m", "2026-12-24 18:00" (UTC),
 * a Discord timestamp "<t:1767000000>" or unix seconds. Empty = next 03:30 UTC.
 */
export function parseEnds(raw: string, now = Date.now()): Date | string {
  const s = raw.trim().toLowerCase().replace(/\s*utc$/, '');
  let ms: number | null = null;
  const clock = s.match(/^(\d{1,2})[:.](\d{2})$/);
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})[ t](\d{1,2})[:.](\d{2})$/);
  const ts = s.match(/^<t:(\d{9,11})(?::\w)?>$/) ?? s.match(/^(\d{9,11})$/);
  if (!s || clock) {
    const h = clock ? Number(clock[1]) : 3;
    const m = clock ? Number(clock[2]) : 30;
    if (h > 23 || m > 59) return 'Time must be HH:MM (UTC).';
    const d = new Date(now);
    d.setUTCHours(h, m, 0, 0);
    if (d.getTime() < now + 10 * 60_000) d.setUTCDate(d.getUTCDate() + 1);
    ms = d.getTime();
  } else if (iso) {
    ms = Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), Number(iso[4]), Number(iso[5]));
  } else if (ts) {
    ms = Number(ts[1]) * 1000;
  } else {
    const parts = Array.from(s.matchAll(/(\d+(?:\.\d+)?)\s*(d|h|m)\w*/g));
    const rest = s.replace(/(\d+(?:\.\d+)?)\s*(d|h|m)\w*/g, '').replace(/[\s,]/g, '');
    if (!parts.length || rest) return 'Could not read the end time. Use `03:30` (UTC), `12h`, `1d 6h` or `2026-12-24 18:00`.';
    const mult = { d: 86_400_000, h: 3_600_000, m: 60_000 } as const;
    ms = now + parts.reduce((sum, p) => sum + Number(p[1]) * mult[p[2] as 'd' | 'h' | 'm'], 0);
  }
  if (ms == null || !Number.isFinite(ms) || ms < now + 60_000) return 'The end time must be at least a minute from now.';
  if (ms > now + 31 * 86_400_000) return 'The end time must be within 31 days.';
  return new Date(ms);
}

/** "100 Cooked Sharks" → {qty: 100, item: "Cooked Sharks"}. */
function qtyOf(label: string): { qty: number; item: string } | null {
  const m = label.trim().match(/^(\d[\d,]*)\s+(.+)$/);
  if (!m) return null;
  const qty = Number(m[1]!.replace(/,/g, ''));
  return Number.isFinite(qty) ? { qty, item: m[2]!.trim() } : null;
}

/** Doubled prize: "100 Cooked Sharks" → "200 Cooked Sharks", else "2× label". */
export function doubled(label: string): string {
  const q = qtyOf(label);
  return q ? `${(q.qty * 2).toLocaleString('en-US')} ${q.item}` : `2× ${label}`;
}

/** 1st-place prize with the rolled-over pot merged in (same item → quantities add up). */
export function withPot(label: string, pot: PotItem[] | null): string {
  if (!pot?.length) return label;
  let out = label;
  for (const p of pot) {
    const a = qtyOf(out);
    const b = qtyOf(p.label);
    if (a && b && a.item.toLowerCase() === b.item.toLowerCase()) out = `${(a.qty + b.qty).toLocaleString('en-US')} ${a.item}`;
    else out = `${out} + ${p.label}`;
  }
  return out;
}

export const potText = (pot: PotItem[] | null) =>
  (pot ?? []).map((p) => `${p.label}${p.from ? ` from <@${p.from}>` : ''}`).join(', ');

/** Pot text from the host ("300 Cooked Sharks", one per line; "-" or empty clears). */
export function parsePot(text: string): PotItem[] | null {
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && l !== '-');
  return lines.length ? lines.map((label) => ({ label: label.slice(0, 120), from: null })) : null;
}

/** Custom server emoji by name: ":kekw:" → "<:kekw:123>" (modal text has no emoji picker). */
export async function resolveEmoji(text: string, guildId: string | undefined): Promise<string> {
  if (!guildId || !/:[A-Za-z0-9_]{2,32}:/.test(text)) return text;
  try {
    const res = await fetch(`https://discord.com/api/v10/guilds/${guildId}/emojis`, { headers: { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}` } });
    if (!res.ok) return text;
    const emojis = (await res.json()) as Array<{ id: string; name: string; animated?: boolean }>;
    const by = new Map(emojis.map((e) => [e.name.toLowerCase(), e]));
    return text.replace(/(?<![<a\w]):([A-Za-z0-9_]{2,32}):(?!\d)/g, (all, name: string) => {
      const e = by.get(name.toLowerCase());
      return e ? `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>` : all;
    });
  } catch {
    return text;
  }
}

// ─── Storage ─────────────────────────────────────────────────────────────────

export async function getGiveaway(supabase: SupabaseClient, idOrShort: string): Promise<Giveaway | null> {
  const id = idOrShort.trim().toLowerCase();
  if (/^[0-9a-f-]{36}$/.test(id)) {
    const { data } = await supabase.from('giveaways').select('*').eq('id', id).maybeSingle();
    return (data as Giveaway | null) ?? null;
  }
  if (!/^[0-9a-f]{8}$/.test(id)) return null;
  const { data } = await supabase
    .from('giveaways').select('*')
    .gte('id', `${id}-0000-0000-0000-000000000000`).lte('id', `${id}-ffff-ffff-ffff-ffffffffffff`)
    .limit(1);
  return (data?.[0] as Giveaway | undefined) ?? null;
}

export async function saveGiveaway(supabase: SupabaseClient, id: string, patch: Partial<Giveaway>) {
  const { error } = await supabase.from('giveaways').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

async function getSetting<T>(supabase: SupabaseClient, key: string): Promise<T | null> {
  const { data } = await supabase.from('app_settings').select('value').eq('key', key).maybeSingle();
  if (!data?.value) return null;
  try {
    return JSON.parse(data.value as string) as T;
  } catch {
    return null;
  }
}
const setSetting = (supabase: SupabaseClient, key: string, value: unknown) =>
  supabase.from('app_settings').upsert({ key, value: value == null ? null : JSON.stringify(value) }, { onConflict: 'key' });

/** Rolled-over pot waiting for the next giveaway in a channel. */
export const getChannelPot = (s: SupabaseClient, channelId: string) => getSetting<PotItem[]>(s, `giveaway_pot:${channelId}`);
export const setChannelPot = (s: SupabaseClient, channelId: string, pot: PotItem[] | null) => setSetting(s, `giveaway_pot:${channelId}`, pot?.length ? pot : null);

export interface LastSettings { title: string; prizes: string; winners: number; ends: string; daily_double: boolean; ping: boolean }
export const getLastSettings = (s: SupabaseClient, discordId: string) => getSetting<LastSettings>(s, `giveaway_last:${discordId}`);
export const setLastSettings = (s: SupabaseClient, discordId: string, v: LastSettings) => setSetting(s, `giveaway_last:${discordId}`, v);

export async function getRules(s: SupabaseClient): Promise<string> {
  return (await getSetting<string>(s, 'giveaway_rules')) ?? DEFAULT_RULES;
}
export const setRules = (s: SupabaseClient, text: string | null) => setSetting(s, 'giveaway_rules', text?.trim() ? text.trim() : null);

export async function countEntries(supabase: SupabaseClient, id: string): Promise<number> {
  const { count } = await supabase.from('giveaway_entries').select('discord_id', { count: 'exact', head: true }).eq('giveaway_id', id);
  return count ?? 0;
}

// ─── Eligibility ─────────────────────────────────────────────────────────────

/** Characters of this Discord user's account (alts included) that are in a Dream guild right now. */
export async function dreamCharsOf(supabase: SupabaseClient, discordId: string): Promise<DreamChar[]> {
  const { data: mapped } = await supabase.from('members').select('id').eq('discord_id', discordId);
  const seeds = (mapped ?? []).map((m) => m.id as string);
  if (!seeds.length) return [];
  const ids = Array.from(await getAccountMemberIds(supabase, seeds));
  const [{ data: chars }, { data: guilds }] = await Promise.all([
    supabase.from('members').select('id, ign, current_guild_id, is_active').in('id', ids),
    supabase.from('guilds').select('id, nickname'),
  ]);
  const tag = new Map((guilds ?? []).map((g) => [g.id as string, (g.nickname as string | null) ?? null]));
  return (chars ?? [])
    .filter((c) => c.is_active !== false && c.current_guild_id && tag.has(c.current_guild_id as string))
    .map((c) => ({ member_id: c.id as string, ign: c.ign as string, tag: tag.get(c.current_guild_id as string) ?? null }))
    .sort((a, b) => a.ign.localeCompare(b.ign));
}

// ─── Payloads ────────────────────────────────────────────────────────────────

export const ID = {
  enter: 'ga:enter:',
  leave: 'ga:leave:',
  rules: 'ga:rules',
  host: 'ga:host:',
  claim: 'ga:claim:',
  claimPick: 'ga:cpick:',
  dice: 'ga:dice:',
  dicePick: 'ga:dpick:', // + id:n
  roll: 'ga:roll:',
  rollYes: 'ga:rollyes:',
} as const;

function prizeLines(g: Giveaway): string[] {
  const final = g.prizes.map((p) => (p.place === 1 ? withPot(p.label, g.pot) : p.label));
  const lines = final.every((l) => l === final[0])
    ? [`🎉 **${final[0]}**${final.length > 1 ? ` × ${final.length} winners` : ''}`]
    : final.map((l, i) => `${placeIcon(i + 1)} **${l}**`);
  if (g.pot?.length) lines.push(`-# 🎰 incl. ${potText(g.pot)} rolled over`);
  return lines;
}

function authorOf(g: Giveaway) {
  if (!g.host_name) return undefined;
  const from = g.options.donor_name ? ` · prize from ${g.options.donor_name}` : '';
  return { name: `Hosted by ${g.host_name}${from}`, ...(g.host_avatar ? { icon_url: g.host_avatar } : {}) };
}

/** Who sends the prize in game: the donor when set, else the host. */
export const senderId = (g: Giveaway) => g.options.donor_id || g.host_discord_id;
/** Host and donor can't enter or win. */
export const isExcluded = (g: Giveaway, discordId: string) => discordId === g.host_discord_id || discordId === g.options.donor_id;

/** The entry card (open) or its ended / cancelled state. */
export function cardPayload(g: Giveaway, opts: { preview?: boolean } = {}): Record<string, unknown> {
  const open = g.status === 'open' || g.status === 'draft' || g.status === 'scheduled';
  const n = g.prizes.length;
  const lines: string[] = [];
  if (g.spiel) lines.push(g.spiel, '');
  lines.push(...prizeLines(g), '');
  const meta = [`🏆 ${n} winner${n === 1 ? '' : 's'}`];
  if (g.options.daily_double) meta.push('🎲 Daily Double');
  if (g.options.donor_id) meta.push(`🎁 prize from <@${g.options.donor_id}>`);
  const rule = channelRule(g.channel_id);
  if (rule?.who === 'leaders') meta.push('🔒 Leadership only');
  else if (rule?.guildTag) meta.push(`🔒 ${rule.guildTag} members only`);
  lines.push(meta.join(' · '));
  if (g.status === 'cancelled') lines.push(`❌ **Cancelled**${g.cancel_reason ? `: ${g.cancel_reason}` : ''}`);
  else if (open) lines.push(`⏰ Ends <t:${unix(g.ends_at)}:R> · <t:${unix(g.ends_at)}:f>`);
  else lines.push(`⏰ Ended <t:${unix(g.drawn_at ?? g.ends_at)}:f>`);
  lines.push(`👥 **${g.entrant_count}** entered`);
  if (g.status === 'ended') {
    const won = g.winners.filter((w) => w.discord_id);
    lines.push('', won.length ? `**Winner${won.length === 1 ? '' : 's'}:** ${won.map((w) => `<@${w.discord_id}>`).join(' ')}` : '**No eligible entrants.**');
  }
  const embed = {
    color: open ? COLOR : COLOR_ENDED,
    author: authorOf(g),
    title: g.title.slice(0, 256),
    description: lines.join('\n').slice(0, 4000),
    footer: { text: `Fair draw · drand round ${g.drand_round ?? '?'} · ID ${shortId(g)} · /giveaway verify` },
  };
  const buttons: Record<string, unknown>[] = [];
  if (open && !opts.preview) buttons.push({ type: 2, style: 3, label: 'Enter', emoji: { name: '🎉' }, custom_id: `${ID.enter}${g.id}` });
  if (!opts.preview) {
    buttons.push({ type: 2, style: 2, label: 'Rules', emoji: { name: '📜' }, custom_id: ID.rules });
    buttons.push({ type: 2, style: 2, emoji: { name: '⚙️' }, custom_id: `${ID.host}${g.id}` });
  }
  return {
    embeds: [embed],
    components: buttons.length ? [{ type: 1, components: buttons }] : [],
    allowed_mentions: { parse: [] },
  };
}

export function slotPrize(s: Slot): string {
  return s.dd?.hit ? doubled(s.prize) : s.prize;
}

function slotState(s: Slot): string {
  if (!s.discord_id) return '*no eligible entrant left*';
  const bits: string[] = [];
  if (s.dd?.roll) bits.push(s.dd.hit ? `🎲 ${s.dd.pick} = ${s.dd.roll} **DOUBLE!**` : `🎲 picked ${s.dd.pick}, rolled ${s.dd.roll}`);
  else if (s.dd) bits.push(`🎲 picked ${s.dd.pick}, rolling…`);
  if (s.status === 'rolled_over') bits.push('🎰 rolled over');
  else if (s.status === 'done') bits.push(`🤝 received by **${s.ign}**`);
  else if (s.status === 'sent') bits.push(`📦 sent to **${s.ign}**, accept the trade`);
  else if (s.status === 'claimed') bits.push(`✅ claimed for **${s.ign}**`);
  return bits.join(' · ');
}

/** Result message (reply to the card). Mentions sit on the last line, like the other DreamBot pings. */
export function resultPayload(g: Giveaway, opts: { ping?: boolean } = {}): Record<string, unknown> {
  const won = g.winners.filter((w) => w.discord_id);
  const lines = [`## 🎉 ${g.title} has ended!`];
  if (!won.length) {
    lines.push(g.entrant_count ? 'Nobody who entered is eligible (no linked character in a Dream guild).' : 'Nobody entered.');
  } else {
    for (const s of g.winners) {
      const state = slotState(s);
      const who = s.discord_id ? `<@${s.discord_id}>` : '';
      lines.push(`${placeIcon(s.place)} **${slotPrize(s)}** ${who}${state ? `  ${state}` : ''}`);
    }
    lines.push('');
    if (g.options.daily_double && won.some((w) => !w.dd)) lines.push('🎲 **Daily Double:** pick a number 1–6. If the die lands on it, your prize is doubled!');
    lines.push(`-# Press 🎁 Claim within ${CLAIM_HOURS} h and pick the character that gets the prize (must have been in a Dream guild at the draw). Accept the trade within ${TRADE_HOURS} h, or the prize is rerolled. 🎰 Roll over adds your prize to the next giveaway.`);
  }
  if (won.length) lines.push(`-# 📦 Sent in game by <@${senderId(g)}>`);
  lines.push(`-# ${g.entrant_count} entered · fair draw: \`/giveaway verify id:${shortId(g)}\``);
  if (opts.ping && won.length) lines.push(won.map((w) => `<@${w.discord_id}>`).join(' '));
  const open = g.winners.some((w) => w.discord_id && (w.status === 'pending' || w.status === 'claimed'));
  const ddOpen = g.options.daily_double && g.winners.some((w) => w.discord_id && !w.dd && w.status !== 'rolled_over');
  const buttons: Record<string, unknown>[] = [];
  if (open) buttons.push({ type: 2, style: 3, label: 'Claim', emoji: { name: '🎁' }, custom_id: `${ID.claim}${g.id}` });
  if (ddOpen) buttons.push({ type: 2, style: 1, label: 'Daily Double', emoji: { name: '🎲' }, custom_id: `${ID.dice}${g.id}` });
  if (open) buttons.push({ type: 2, style: 2, label: 'Roll over', emoji: { name: '🎰' }, custom_id: `${ID.roll}${g.id}` });
  buttons.push({ type: 2, style: 2, emoji: { name: '⚙️' }, custom_id: `${ID.host}${g.id}` });
  return {
    content: lines.join('\n').slice(0, 2000),
    components: [{ type: 1, components: buttons }],
    allowed_mentions: opts.ping ? { parse: [], users: won.map((w) => w.discord_id!) } : { parse: [] },
  };
}

// ─── Card sync ───────────────────────────────────────────────────────────────

export async function syncCard(supabase: SupabaseClient, g: Giveaway): Promise<void> {
  if (!g.message_id) return;
  const r = await editChannelMessageRich(g.channel_id, g.message_id, cardPayload(g));
  if (r.ok) await saveGiveaway(supabase, g.id, { shown_count: g.entrant_count, card_edited_at: new Date().toISOString() });
}

export async function syncResult(g: Giveaway): Promise<void> {
  if (g.result_message_id) await editChannelMessageRich(g.channel_id, g.result_message_id, resultPayload(g));
}

/** Post the entry card (status → open). Pings @Giveaway on the last line when the option is on. */
export async function postCard(supabase: SupabaseClient, g: Giveaway): Promise<{ ok: boolean; error?: string }> {
  const live: Giveaway = { ...g, status: 'open', drand_round: roundAt(new Date(g.ends_at).getTime() + 5000) };
  const payload = cardPayload(live);
  if (g.options.ping) {
    payload.content = `<@&${GIVEAWAY_PING_ROLE_ID}>`;
    payload.allowed_mentions = { parse: [], roles: [GIVEAWAY_PING_ROLE_ID] };
  }
  if (g.source_message_id) payload.message_reference = { message_id: g.source_message_id, fail_if_not_exists: false };
  const r = await postToChannelRich(g.channel_id, payload);
  if (!r.ok || !r.messageId) return { ok: false, error: r.error };
  await saveGiveaway(supabase, g.id, { status: 'open', message_id: r.messageId, drand_round: live.drand_round, shown_count: g.entrant_count, card_edited_at: new Date().toISOString() });
  return { ok: true };
}

// ─── Draw ────────────────────────────────────────────────────────────────────

/** Next eligible entrant in the drawn order who hasn't held a slot yet (rerolls, draw). */
export async function nextEligible(supabase: SupabaseClient, g: Giveaway, taken: Set<string>): Promise<{ discord_id: string; chars: DreamChar[] } | null> {
  for (const id of g.draw_order ?? []) {
    if (taken.has(id)) continue;
    taken.add(id);
    if (isExcluded(g, id)) continue;
    const chars = eligibleChars(g, await dreamCharsOf(supabase, id));
    if (chars.length) return { discord_id: id, chars };
  }
  return null;
}

export const takenIds = (g: Giveaway) =>
  new Set(g.winners.flatMap((w) => [...(w.discord_id ? [w.discord_id] : []), ...w.history.map((h) => h.discord_id)]));

/**
 * Close a giveaway whose end time passed: freeze entrants, wait for the drand round, draw.
 * Returns false while the round isn't published yet (the next tick retries).
 */
export async function drawGiveaway(supabase: SupabaseClient, g: Giveaway): Promise<boolean> {
  if (g.status === 'open') {
    const { data } = await supabase.from('giveaways').update({ status: 'drawing' }).eq('id', g.id).eq('status', 'open').select('id');
    if (!data?.length) return false; // another tick got it
    g.status = 'drawing';
  }
  const round = g.drand_round ?? roundAt(new Date(g.ends_at).getTime() + 5000);
  const randomness = await fetchRound(round);
  if (!randomness) return false;

  const { data: rows } = await supabase.from('giveaway_entries').select('discord_id').eq('giveaway_id', g.id);
  const ids = (rows ?? []).map((r) => r.discord_id as string);
  g.drand_round = round;
  g.randomness = randomness;
  g.entrants_hash = entrantsHash(ids);
  g.draw_order = drawOrder(ids, randomness, g.id);
  g.entrant_count = ids.length;
  const now = new Date().toISOString();
  const taken = new Set<string>();
  g.winners = [];
  for (const p of g.prizes) {
    const pick = await nextEligible(supabase, g, taken);
    g.winners.push({
      place: p.place,
      prize: p.place === 1 ? withPot(p.label, g.pot) : p.label,
      discord_id: pick?.discord_id ?? null,
      chars: pick?.chars ?? [],
      status: 'pending',
      won_at: now,
      history: [],
    });
  }
  g.status = 'ended';
  g.drawn_at = now;
  await saveGiveaway(supabase, g.id, {
    status: 'ended', drawn_at: now, drand_round: round, randomness, entrants_hash: g.entrants_hash,
    draw_order: g.draw_order, winners: g.winners, entrant_count: ids.length,
  });
  await syncCard(supabase, g);
  const payload = resultPayload(g, { ping: true });
  if (g.message_id) payload.message_reference = { message_id: g.message_id, fail_if_not_exists: false };
  const r = await postToChannelRich(g.channel_id, payload);
  if (r.ok && r.messageId) await saveGiveaway(supabase, g.id, { result_message_id: r.messageId });
  return true;
}

/** Daily Double roll for a slot whose pick is in (round must be published). */
export async function finishDice(supabase: SupabaseClient, g: Giveaway, place: number): Promise<Slot | null> {
  const slot = g.winners.find((w) => w.place === place);
  if (!slot?.dd || slot.dd.roll) return slot ?? null;
  const randomness = await fetchRound(slot.dd.round);
  if (!randomness) return null;
  // Re-read so a parallel change (claim, sent) isn't overwritten.
  const fresh = await getGiveaway(supabase, g.id);
  const s = fresh?.winners.find((w) => w.place === place);
  if (!fresh || !s?.dd || s.dd.roll) return s ?? null;
  s.dd.roll = diceRoll(randomness, g.id, place);
  s.dd.hit = s.dd.roll === s.dd.pick;
  await saveGiveaway(supabase, g.id, { winners: fresh.winners });
  Object.assign(g, fresh);
  const who = s.discord_id ? `<@${s.discord_id}>` : 'The winner';
  const text = s.dd.hit
    ? `🎲 ${who} picked **${s.dd.pick}** … the die lands on **${s.dd.roll}**! 🎉 **DAILY DOUBLE!** The prize is now **${slotPrize(s)}**.`
    : `🎲 ${who} picked **${s.dd.pick}** … the die lands on **${s.dd.roll}**. No double this time.`;
  await postToChannelRich(g.channel_id, {
    content: `${text}\n-# drand round [${s.dd.round}](${drandUrl(s.dd.round)})`,
    allowed_mentions: { parse: [] },
    ...(g.result_message_id ? { message_reference: { message_id: g.result_message_id, fail_if_not_exists: false } } : {}),
  });
  await syncResult(fresh);
  return s;
}

// ─── Stats / talking points ──────────────────────────────────────────────────

export async function recentEnded(supabase: SupabaseClient, opts: { channelId?: string; limit?: number } = {}): Promise<Giveaway[]> {
  // Light columns only: stats, history and talking points never need the drawn order or spiel.
  let q = supabase.from('giveaways').select('id, title, channel_id, winners, drawn_at, entrant_count').eq('status', 'ended').order('drawn_at', { ascending: false }).limit(opts.limit ?? 50);
  if (opts.channelId) q = q.eq('channel_id', opts.channelId);
  const { data } = await q;
  return (data ?? []) as unknown as Giveaway[];
}

/** Hooks for the host's next spiel: last winners, win streaks, Daily Double run, pot. */
export function talkingPoints(history: Giveaway[], pot: PotItem[] | null): string[] {
  const out: string[] = [];
  const last = history[0];
  if (last) {
    const ws = last.winners.filter((w) => w.discord_id);
    if (ws.length) out.push(`Last winner${ws.length > 1 ? 's' : ''}: ${ws.map((w) => `<@${w.discord_id}>`).join(', ')} (${last.title})`);
    // Same person winning in a row
    const first = ws[0]?.discord_id;
    if (first) {
      let run = 0;
      for (const g of history) {
        if (g.winners.some((w) => w.discord_id === first)) run++;
        else break;
      }
      if (run >= 2) out.push(`<@${first}> has won ${run} in a row`);
    }
  }
  // Daily Double run (newest first)
  const rolls = history.flatMap((g) => g.winners.filter((w) => w.dd?.roll).map((w) => !!w.dd!.hit));
  if (rolls.length) {
    const kind = rolls[0];
    let n = 0;
    while (n < rolls.length && rolls[n] === kind) n++;
    out.push(kind ? `Daily Double: ${n} hit${n === 1 ? '' : 's'} in a row 🎲` : `Daily Double drought: ${n} miss${n === 1 ? '' : 'es'} in a row`);
  }
  // Most wins this month
  const month = new Date().toISOString().slice(0, 7);
  const wins = new Map<string, number>();
  for (const g of history) {
    if (!g.drawn_at?.startsWith(month)) continue;
    for (const w of g.winners) if (w.discord_id) wins.set(w.discord_id, (wins.get(w.discord_id) ?? 0) + 1);
  }
  const top = Array.from(wins.entries()).sort((a, b) => b[1] - a[1])[0];
  if (top && top[1] >= 2) out.push(`Most wins this month: <@${top[0]}> (${top[1]})`);
  if (pot?.length) out.push(`🎰 Pot waiting: ${potText(pot)}`);
  return out;
}
