/**
 * Assault Roster on Discord (docs/assault-roster.md §7, §7d):
 *  - live board per assault guild (key assault-roster:<guildId>, pinned): compact next-wave RSVP +
 *    buttons only. Edited in place on every answer, reposted fresh with the day-ahead notice so it
 *    sits at the bottom of the channel instead of getting buried.
 *  - wave overview (posted with the day-ahead notice): every assaulter for that wave with their
 *    readiness and next best move; players without their own potion loadout are pinged to run
 *    /assault potions.
 *  - /roster [ign] [guild]: guild summary, or one member's setup card
 */
import { NextResponse } from 'next/server';
import { waitUntil } from '@vercel/functions';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase-server';
import { editOriginalInteractionResponse } from '@/lib/discord-api';
import { getLiveRow, publishLive, type LivePayload } from '@/lib/discord-live';
import { GUIDE_SITE_URL } from '@/lib/game-guide';
import { buildRoster, type Roster, type RosterRow } from '@/lib/assault-roster';
import { TIERS, TRACKS, belowMinimum, evaluateGoals, meetsMinimum, mergeGoals, prerequisites, reminders, type GoalSet } from '@/lib/roster-goals';
import { fmtGold } from '@/lib/roster-moves';
import { DEFAULT_WAVES, formatMobTarget, mobTarget, playerSecPerKill } from '@/lib/assault-plan-static';
import { discordIdsFor, rsvpComponents } from '@/lib/assault-rsvp';
import { postToChannelRich } from '@/lib/discord-api';
import { defaultButtons, discordRosterCharacters } from '@/lib/roster-default-discord';

export const ROSTER_PREFIX = 'assault-roster:';
export const rosterKey = (guildId: string) => `${ROSTER_PREFIX}${guildId}`;

const TIER_EMOJI = ['▫️', '🥉', '🥈', '🥇', '💎', '✨'];
const HIT_EMOJI = (h: number | null) => (h == null ? '⬛' : h <= 2 ? '🟩' : h === 3 ? '🟨' : h === 4 ? '🟧' : '🟥');
const SITE = GUIDE_SITE_URL;
const link = (label: string, path: string) => ({ type: 1, components: [{ type: 2, style: 5, label, url: `${SITE}${path}` }] });
const names = (rows: RosterRow[], max = 15) =>
  rows.length ? rows.slice(0, max).map((r) => r.ign).join(', ') + (rows.length > max ? ` +${rows.length - max}` : '') : '—';

async function goalsFor(supabase: SupabaseClient, guildId: string): Promise<GoalSet> {
  const { data } = await supabase.from('assault_roster_goals').select('goals').eq('guild_id', guildId).maybeSingle();
  return mergeGoals(data?.goals);
}

/** Guild summary embed (live board and /roster without an IGN). */
function summaryEmbed(roster: Roster, goals: GoalSet) {
  const active = roster.rows.filter((r) => r.participation !== 'none');
  const fields: { name: string; value: string; inline?: boolean }[] = [];

  if (roster.nextWave) {
    const by = (e: string) => active.filter((r) => r.rsvp.effective === e);
    const c = roster.nextWave.counts;
    fields.push({
      name: `📅 Next wave <t:${roster.nextWave.unix}:R>`,
      value: [
        `✅ **${c.in}** in · 🤔 ${c.maybe} maybe · ❌ ${c.out} out · ⏳ ${c.no_reply} no reply`,
        by('maybe').length ? `🤔 ${names(by('maybe'))}` : null,
        by('no_reply').length ? `⏳ Opt-in, no answer yet: ${names(by('no_reply'))}` : null,
        (() => {
          const oneOff = roster.rows.filter((r) => r.participation === 'none' && (r.rsvp.answer === 'in' || r.rsvp.answer === 'maybe'));
          return oneOff.length ? `➕ Joining this wave only: ${names(oneOff)}` : null;
        })(),
      ].filter(Boolean).join('\n').slice(0, 1024),
    });
  }

  const evals = active.map((r) => ({ r, res: evaluateGoals(r, goals) }));
  const meets = evals.filter((e) => meetsMinimum(e.r, e.res)).length;
  const lines = TRACKS.map((t) => {
    const tiers = evals.map((e) => e.res.find((x) => x.id === t.id)!.tier);
    const bronze = tiers.filter((x) => x >= 1).length;
    const top = Math.max(0, ...tiers);
    return `${TIER_EMOJI[top]} **${t.label}** ${bronze}/${active.length} Bronze+`;
  });
  fields.push({ name: `🎯 Team goals · ${meets}/${active.length} meet the minimum`, value: lines.join('\n').slice(0, 1024) });

  const setup = active.filter((r) => prerequisites(r).some((p) => !p.ok));
  if (setup.length) {
    fields.push({
      name: `⚙️ Setup needed (${setup.length})`,
      value: `${names(setup, 20)}\n-# Gear on /combat and visible pets. Takes two minutes on the site.`.slice(0, 1024),
    });
  }
  const noPotions = active.filter((r) => r.battle.loadoutSource !== 'own');
  if (noPotions.length) {
    fields.push({
      name: `🧪 No own potion loadout yet (${noPotions.length})`,
      value: `${names(noPotions, 20)}\n-# Counted with the Recommended preset (or one a leader set) until you save your own default.`.slice(0, 1024),
    });
  }

  const hunters = [...active].sort((a, b) => b.hunting.squadPower - a.hunting.squadPower).slice(0, 3);
  if (hunters.length) {
    fields.push({
      name: '🐾 Top pet hunt power',
      value: hunters.map((r, i) => `${['🥇', '🥈', '🥉'][i]} ${r.ign} · ${r.hunting.squadPower.toLocaleString()}`).join('\n'),
      inline: true,
    });
  }
  const dreams = active.filter((r) => r.battle.computed && r.battle.enemies.every((e) => (e.hits ?? 99) <= 2));
  if (dreams.length) {
    // CL 100+ who can pick a scale: show how far they still 2-hit everything (highest first).
    const scaleOf = (r: RosterRow) => {
      const base = Math.max(0, ...r.battle.enemies.map((e) => e.level));
      return r.battle.canScale && !r.battle.scaleFixed && r.battle.max2HitLevel && r.battle.max2HitLevel > base ? r.battle.max2HitLevel : null;
    };
    const sorted = [...dreams].sort((a, b) => (scaleOf(b) ?? 0) - (scaleOf(a) ?? 0));
    const shown = sorted.slice(0, 12).map((r) => (scaleOf(r) ? `${r.ign} (Lv ${scaleOf(r)})` : r.ign));
    fields.push({
      name: '⚔️ All mobs in 2 hits',
      value: `${shown.join(', ')}${sorted.length > 12 ? ` +${sorted.length - 12}` : ''}\n-# (Lv X) = still 2 hits when scaled to Lv X`.slice(0, 1024),
      inline: true,
    });
  }

  return {
    title: `🛡️ ${roster.guild.name} · assault roster`,
    url: `${SITE}/assault/roster`,
    description: `${active.length} assaulting · zone **${roster.zone.name ?? 'not set'}**. Tiers: 🥉 Bronze (minimum) · 🥈 Silver · 🥇 Gold · 💎 Crystal · ✨ Dream`,
    color: 0x5b8def,
    fields,
    footer: { text: 'Pet hunt power is a Citadel estimate · updated' },
    timestamp: new Date().toISOString(),
  };
}

/** Pinned board: next wave answers only (goals and setup live in the wave overview and /roster). */
function boardEmbed(roster: Roster) {
  const wave = roster.nextWave;
  if (!wave) {
    return {
      title: `🛡️ ${roster.guild.name} · next assault`,
      description: 'No wave scheduled right now. Answers open with the next one.\n-# Your setup: `/roster` · your default: `/roster-default`',
      color: 0x64748b,
    };
  }
  const counted = roster.rows.filter((r) => r.rsvp.effective !== 'none');
  const by = (e: string) => counted.filter((r) => r.rsvp.effective === e);
  const c = wave.counts;
  const oneOff = roster.rows.filter((r) => r.participation === 'none' && (r.rsvp.answer === 'in' || r.rsvp.answer === 'maybe'));
  const lines = [
    `⏰ <t:${wave.unix}:F> · <t:${wave.unix}:R>`,
    `📍 ${roster.zone.name ?? 'zone not set'}`,
    '',
    `✅ **${c.in}** in · 🤔 **${c.maybe}** maybe · ❌ ${c.out} out · ⏳ ${c.no_reply} no answer`,
    by('maybe').length ? `🤔 ${names(by('maybe'), 25)}` : null,
    by('no_reply').length ? `⏳ ${names(by('no_reply'), 25)}` : null,
    oneOff.length ? `➕ This wave only: ${names(oneOff, 25)}` : null,
    '',
    '-# Auto = in unless you answer. Pings before launch only reach **in** and **maybe**.',
    '-# Your setup: `/roster` · your default: `/roster-default` · potions: `/assault potions`',
  ].filter((l) => l !== null);
  return {
    title: `🛡️ ${roster.guild.name} · next assault`,
    url: `${SITE}/assault/roster`,
    description: lines.join('\n').slice(0, 4000),
    color: 0x5b8def,
    footer: { text: 'Updates live with every answer' },
    timestamp: new Date().toISOString(),
  };
}

/** Live board payload for one guild. */
export async function buildRosterBoard(supabase: SupabaseClient, guildId: string): Promise<LivePayload[]> {
  const roster = await buildRoster(guildId, supabase);
  if (!roster) return [];
  return [{
    embeds: [boardEmbed(roster)],
    components: [...(roster.nextWave ? rsvpComponents(guildId, roster.nextWave.unix) : []), link('Open the roster', '/assault/roster')],
    allowed_mentions: { parse: [] },
  } as LivePayload];
}

const RSVP_EMOJI: Record<string, string> = { in: '✅', maybe: '🤔' };

/** One overview line: answer, name, CL, readiness, the single next best move. */
/** Mobs this player should stockpile for `waves` hours at their pace here (null without gear on /combat). */
export function rowMobTarget(r: RosterRow, waves: number) {
  if (!r.battle.computed) return null;
  const pace = playerSecPerKill(r.battle.enemies.map((e) => e.hits));
  return pace ? mobTarget(waves, pace) : null;
}

function overviewLine(r: RosterRow, goals: GoalSet, waves: number) {
  const results = evaluateGoals(r, goals);
  const setup = prerequisites(r).filter((p) => !p.ok);
  const ready = setup.length ? '🔴' : meetsMinimum(r, results) ? '🟢' : '🟠';
  const minimum = !setup.length && meetsMinimum(r, results);
  // Potions get their own nudge below; below the minimum, the class tip waits behind the goal that's short.
  const move =
    r.moves.find((m) => (r.battle.loadoutSource === 'own' || m.track !== 'potions') && (minimum || m.track !== 'class')) ??
    r.moves.find((m) => r.battle.loadoutSource === 'own' || m.track !== 'potions');
  const next = !move
    ? '✨ nothing left to improve'
    : move.kind === 'setup'
      ? `⚙️ ${move.detail ?? move.title}`
      : `${move.title}${move.cost != null ? ` · ${fmtGold(move.cost)}g${move.costNote ? ` ${move.costNote}` : ''}` : ''}${move.toTier ? ` → ${TIER_EMOJI[move.toTier]}` : ''}`;
  const target = rowMobTarget(r, waves);
  return `${RSVP_EMOJI[r.rsvp.effective] ?? ''} ${ready} **${r.ign}** CL ${r.combat_level ?? '?'}${target ? ` · 📦 ${formatMobTarget(target)}` : ''} — ${next}`;
}

/**
 * Wave overview, posted a couple of hours after the previous wave ends (or with the day-ahead
 * notice when no earlier wave posts it): everyone in or maybe, their readiness, stockpile target
 * (🟢 meets the minimum · 🟠 below it · 🔴 setup missing) and their top next move, plus a ping
 * for players who still have no own potion loadout.
 */
export async function buildWaveOverview(supabase: SupabaseClient, guildId: string): Promise<LivePayload[]> {
  const roster = await buildRoster(guildId, supabase);
  if (!roster?.nextWave) return [];
  const goals = await goalsFor(supabase, guildId);
  const going = roster.rows
    .filter((r) => r.rsvp.effective === 'in' || r.rsvp.effective === 'maybe')
    .sort((a, b) => (a.rsvp.effective === b.rsvp.effective ? 0 : a.rsvp.effective === 'in' ? -1 : 1) || (b.combat_level ?? 0) - (a.combat_level ?? 0));
  if (!going.length) return [];
  const waiting = roster.rows.filter((r) => r.rsvp.effective === 'no_reply');

  const waves = roster.nextWave.waves;
  const lines = going.map((r) => overviewLine(r, goals, waves));
  const ready = going.filter((r) => !prerequisites(r).some((p) => !p.ok) && meetsMinimum(r, evaluateGoals(r, goals))).length;
  const header = [
    `⏰ <t:${roster.nextWave.unix}:F> · ⏱️ ${waves} waves (ends <t:${roster.nextWave.unix + waves * 3600}:t>) · 📍 ${roster.zone.name ?? 'zone not set'}`,
    `**${going.length}** going · 🟢 ${ready} meet the minimum`,
    '-# 🟢 meets the minimum · 🟠 below it on a goal · 🔴 setup missing · 📦 mobs to stockpile at your hits (+10–20% flee) · then your next best move (→ tier it reaches)',
    '',
  ];

  // Embeds: 4096 per description, 6000 per message → one embed per message, split by lines.
  const chunks: string[][] = [];
  let cur: string[] = [...header];
  for (const l of lines) {
    if ([...cur, l].join('\n').length > 3800) { chunks.push(cur); cur = []; }
    cur.push(l);
  }
  if (waiting.length) cur.push('', `⏳ Opt-in, no answer yet: ${names(waiting, 30)}`);
  chunks.push(cur);

  const payloads: LivePayload[] = chunks.map((c, i) => ({
    embeds: [{
      title: i === 0 ? `⚔️ ${roster.guild.name} · who's assaulting` : `⚔️ ${roster.guild.name} · who's assaulting (cont.)`,
      url: `${SITE}/assault/roster`,
      description: c.join('\n'),
      color: 0xf59e0b,
    }],
    allowed_mentions: { parse: [] },
  }));

  // Potion nudge: ping the players (not the alts) who still run on a fallback preset.
  const noPotions = going.filter((r) => r.battle.loadoutSource !== 'own');
  if (noPotions.length) {
    const discordOf = await discordIdsFor(noPotions.map((r) => r.member_id), supabase);
    const users = Array.from(new Set(noPotions.map((r) => discordOf.get(r.member_id)).filter(Boolean))) as string[];
    const unlinked = noPotions.filter((r) => !discordOf.has(r.member_id)).map((r) => r.ign);
    const who = [...users.map((u) => `<@${u}>`), ...unlinked].join(' ');
    payloads.push({
      // Names last so the push-notification preview shows the instruction, not a wall of @s.
      content: `🧪 **No potion loadout saved yet**\nRun \`/assault potions\` (pick a preset → tweak → save, about a minute). Until then you're measured on ${noPotions.some((r) => r.battle.loadoutSource === 'provisional') ? 'a preset a leader picked or ' : ''}the Recommended preset.\n${who}`.slice(0, 2000),
      allowed_mentions: { parse: [], users: users.slice(0, 100) },
    });
  }
  return payloads;
}

/**
 * With the day-ahead notice: post the wave overview, then repost the pinned board so it sits
 * right under it (fresh pin at the bottom of the channel). Board falls back to nothing if unbound.
 */
export async function postDayAheadRoster(supabase: SupabaseClient, guildId: string, channelId: string) {
  const errors: string[] = [];
  for (const p of await buildWaveOverview(supabase, guildId)) {
    const r = await postToChannelRich(channelId, p as Record<string, unknown>);
    if (!r.ok) errors.push(r.error ?? 'overview post failed');
    await new Promise((res) => setTimeout(res, 1100));
  }
  const key = rosterKey(guildId);
  if (await getLiveRow(supabase, key)) {
    const r = await publishLive(supabase, key, await buildRosterBoard(supabase, guildId), { mode: 'repost', pin: true, force: true });
    if (!r.ok && r.error) errors.push(r.error);
  }
  return { ok: !errors.length, errors };
}

/** True when the guild's pinned board is bound (then the notice itself skips duplicate buttons). */
export async function hasRosterBoard(supabase: SupabaseClient, guildId: string) {
  return !!(await getLiveRow(supabase, rosterKey(guildId)));
}

export const rosterPayloadsFor = (supabase: SupabaseClient, key: string) => buildRosterBoard(supabase, key.slice(ROSTER_PREFIX.length));

/** Re-edit a guild's live board if it's bound (after an RSVP change). Fire and forget. */
export function refreshRosterBoardSoon(guildId: string) {
  waitUntil(
    (async () => {
      const supabase = createAdminClient();
      const key = rosterKey(guildId);
      if (!(await getLiveRow(supabase, key))) return;
      await publishLive(supabase, key, await buildRosterBoard(supabase, guildId), { mode: 'edit' });
    })().catch((e) => console.warn('[roster-board]', e))
  );
}

/** Member setup card for /roster ign:. */
function memberEmbed(r: RosterRow, roster: Roster, goals: GoalSet) {
  const results = evaluateGoals(r, goals);
  const b = r.battle;
  const hitsNote = !b.computed
    ? ''
    : b.worstHits != null && b.worstHits <= 2
      ? 'all 2 hits'
      : b.apFor2Hits != null && b.stats
        ? `+${(b.apFor2Hits - b.stats.attackPower).toLocaleString('en-US')} AP → all 2 hits`
        : '';
  const hits = b.computed ? `${b.enemies.map((e) => HIT_EMOJI(e.hits)).join('')} ${hitsNote}`.trim() : 'set gear on /combat';
  const move = r.moves[0];
  const missing = prerequisites(r).filter((p) => !p.ok);
  const soft = reminders(r);
  const eligibleOutsider = r.participation === 'none' && !missing.length && meetsMinimum(r, results);
  return {
    title: `${r.ign} · CL ${r.combat_level ?? '?'} ${r.character_class ?? ''}`.trim(),
    url: `${SITE}/assault/roster`,
    thumbnail: r.image_url ? { url: r.image_url } : undefined,
    color: meetsMinimum(r, results) ? 0x22c55e : 0xef4444,
    description: [
      missing.length
      ? `🔴 **Setup needed:** ${missing.map((p) => `${p.label} (${p.fix})`).join(' · ')}`
      : meetsMinimum(r, results)
        ? '🟢 Set up and eligible (meets the minimum)'
        : '🟠 Below the minimum on: ' + belowMinimum(r, results).map((x) => TRACKS.find((t) => t.id === x.id)!.label).join(', '),
      ...soft.map((p) => `🧪 ${p.fix}`),
      eligibleOutsider ? '✨ Meets the assault minimum: want to join? Set your default on the roster, or answer the wave buttons on the pinned board.' : null,
    ].filter(Boolean).join('\n'),
    fields: [
      {
        name: `⚔️ Battle · ${roster.zone.name ?? ''}`,
        value: [
          `Pet: ${b.bestPet ? `${b.bestPet.species} L${b.bestPet.level}${b.bestPet.evolution ? ` E${b.bestPet.evolution}` : ''}` : '—'} · Potions: ${b.loadout ? (b.preset ? `${b.preset.label} preset` : 'custom') : 'not set'}${b.loadoutSource === 'own' ? '' : b.loadoutSource === 'provisional' ? ' (provisional)' : ' (default)'}`,
          `Hits: ${hits}${b.max2HitLevel && b.canScale && !b.scaleFixed ? ` · 2 hits to Lv ${b.max2HitLevel}` : ''}`,
          ...(() => {
            const waves = roster.nextWave?.waves ?? DEFAULT_WAVES;
            const t = rowMobTarget(r, waves);
            return t ? [`📦 Stockpile **${t.low.toLocaleString('en-US')}–${t.high.toLocaleString('en-US')}** mobs for ${waves} waves (~${t.kills.toLocaleString('en-US')} kills at your hits + flee buffer)`] : [];
          })(),
        ].join('\n'),
      },
      {
        name: '🏹 Hunting',
        value: `Pet hunt power **${r.hunting.squadPower.toLocaleString()}** (best ${Math.min(20, r.hunting.eligibleCount)}/20 pets) · HM ${r.hunting_mastery ?? '?'} · Bow ${r.hunting.bow ? `${r.hunting.bow.name} +${r.hunting.bow.huntEff}%` : '—'}`,
      },
      ...(() => {
        // Gear-to-buy goals: battle pet, pet hunt and hunting bow (same moves as the site's drawer).
        const pets = r.moves.filter((m) => m.track === 'battle_pet' || m.track === 'pet_hunt' || m.track === 'bow');
        if (!pets.length) return [];
        return [{
          name: '🐾 Pets & bow plan',
          value: pets
            .map((m) => `${m.track === 'battle_pet' ? '⚔️' : m.track === 'bow' ? '🎯' : '🏹'} ${m.title}${m.cost != null ? ` · ${fmtGold(m.cost)}g${m.costNote ? ` (${m.costNote})` : ''}` : ''} → ${TIER_EMOJI[m.toTier]} ${TIERS[m.toTier - 1] ?? ''}`)
            .join('\n')
            .slice(0, 1024),
        }];
      })(),
      {
        name: '🎯 Goals',
        value: results.map((x) => `${x.measured ? TIER_EMOJI[x.tier] : '❔'} ${TRACKS.find((t) => t.id === x.id)!.label}`).join(' · ').slice(0, 1024),
      },
      ...(move
        ? [{ name: '➡️ Next best move', value: `${move.title}${move.cost != null ? ` · ${fmtGold(move.cost)}g${move.costNote ? ` (${move.costNote})` : ''}` : ''}${move.detail ? `\n-# ${move.detail}` : ''}`.slice(0, 1024) }]
        : []),
      ...(roster.nextWave
        ? [{ name: '📅 Next wave', value: `<t:${roster.nextWave.unix}:R> · ${r.rsvp.effective === 'no_reply' ? 'no answer yet' : r.rsvp.effective === 'none' ? 'not in (default: not assaulting)' : r.rsvp.effective}${!r.rsvp.answer && r.rsvp.effective === 'in' ? ' (auto)' : ''}${r.participation === 'none' && r.rsvp.answer ? ' (this wave only)' : ''}` }]
        : []),
    ],
    footer: { text: `Tiers ${TIERS.map((t, i) => `${TIER_EMOJI[i + 1]} ${t}`).join(' ')}` },
  };
}

interface RosterInteraction {
  token: string;
  application_id: string;
  member?: { user?: { id: string } };
  user?: { id: string };
  data: { options?: { name: string; value: string | number }[] };
}

/** /roster [ign] [guild] — deferred (building the roster takes a few seconds). */
/**
 * /roster [ign] [guild]: deferred (building the roster takes a few seconds).
 * No options = your own setup card: your highest-CL roster character (user rule); guild: = that
 * guild's summary; ign: = that member (also your other characters).
 * Falls back to your guild's summary when none of your characters is on a roster.
 */
export function handleRosterCommand(i: RosterInteraction) {
  const opt = (n: string) => i.data.options?.find((o) => o.name === n)?.value;
  const ign = typeof opt('ign') === 'string' ? (opt('ign') as string).trim() : '';
  const wantGuild = typeof opt('guild') === 'string' ? (opt('guild') as string) : '';
  const discordId = i.member?.user?.id ?? i.user?.id ?? '';

  waitUntil(
    (async () => {
      const supabase = createAdminClient();
      let payload: Record<string, unknown>;
      try {
        const { chars: mine } = await discordRosterCharacters(discordId, supabase);
        const ownIds = new Set(mine.map((c) => c.member_id));

        // Which character gets a setup card: the named one, or (no options) your highest-CL one.
        let targets: { member_id: string; guild_id: string }[] = [];
        let others: string[] = [];
        if (ign) {
          const { data } = await supabase.from('assault_roster').select('member_id, guild_id, ign').ilike('ign', ign).maybeSingle();
          if (!data) throw new Error(`${ign} isn't on an assault roster (DE / DI).`);
          targets = [{ member_id: data.member_id as string, guild_id: String(data.guild_id) }];
        } else if (!wantGuild && mine.length) {
          const { data: lv } = await supabase.from('members').select('id, combat_level').in('id', mine.map((c) => c.member_id));
          const cl = new Map((lv ?? []).map((m) => [m.id as string, (m.combat_level as number | null) ?? 0]));
          const main = [...mine].sort((a, b) => (cl.get(b.member_id) ?? 0) - (cl.get(a.member_id) ?? 0))[0];
          targets = [{ member_id: main.member_id, guild_id: main.guild_id }];
          others = mine.filter((c) => c.member_id !== main.member_id).map((c) => c.ign);
        }

        if (targets.length) {
          const embeds: unknown[] = [];
          const rows: unknown[] = [];
          for (const gid of Array.from(new Set(targets.map((t) => t.guild_id)))) {
            const roster = await buildRoster(gid, supabase);
            if (!roster) continue;
            const goals = await goalsFor(supabase, gid);
            for (const t of targets.filter((x) => x.guild_id === gid)) {
              const row = roster.rows.find((r) => r.member_id === t.member_id);
              if (!row) continue;
              embeds.push(memberEmbed(row, roster, goals));
              // Your own character: buttons to set your default right here (named when there are several).
              if (ownIds.has(row.member_id)) rows.push(defaultButtons(row.member_id, row.participation, targets.length > 1 ? row.ign : undefined));
            }
          }
          if (!embeds.length) throw new Error('Not synced yet.');
          payload = {
            content: others.length ? `-# Also yours: ${others.join(', ')}. Use \`/roster ign:\` to see them.` : undefined,
            embeds,
            components: [...rows, link('Open the roster', '/assault/roster')].slice(0, 5),
          };
        } else {
          // Guild summary: the chosen guild, else your assault guild (Discord mapping), else the first one.
          let guildId = wantGuild;
          if (!guildId) {
            const { data: m } = await supabase.from('members').select('current_guild_id').eq('discord_id', discordId).eq('is_active', true);
            const { data: ag } = await supabase.from('guilds').select('id').eq('is_assault', true).order('name');
            const assault = (ag ?? []).map((g) => String(g.id));
            guildId = (m ?? []).map((x) => String(x.current_guild_id)).find((g) => assault.includes(g)) ?? assault[0];
          }
          const roster = await buildRoster(guildId, supabase);
          if (!roster) throw new Error('Not an assault guild.');
          const goals = await goalsFor(supabase, guildId);
          payload = { embeds: [summaryEmbed(roster, goals)], components: [link('Open the roster', '/assault/roster')] };
        }
      } catch (err) {
        payload = { content: err instanceof Error ? err.message : String(err) };
      }
      await editOriginalInteractionResponse(i.application_id, i.token, { allowed_mentions: { parse: [] }, ...payload });
    })()
  );
  return NextResponse.json({ type: 5, data: { flags: 64 } });
}

/** IGN autocomplete: characters on the assault rosters. */
export async function handleRosterAutocomplete(i: { data: { options?: { name: string; value: string | number; focused?: boolean }[] } }) {
  const q = String(i.data.options?.find((o) => o.focused)?.value ?? '').trim();
  const supabase = createAdminClient();
  let query = supabase.from('assault_roster').select('ign').order('ign').limit(25);
  if (q) query = query.ilike('ign', `%${q}%`);
  const { data } = await query;
  return NextResponse.json({ type: 8, data: { choices: (data ?? []).map((r) => ({ name: r.ign, value: r.ign })) } });
}

export const ROSTER_COMMAND = {
  name: 'roster',
  description: 'Assault roster: your own setup (default), one member (ign) or a guild summary (guild)',
  options: [
    { name: 'ign', type: 3, description: 'Character on the DE / DI roster', required: false, autocomplete: true },
    {
      name: 'guild', type: 3, description: "Show this guild's summary instead of your setup", required: false,
      choices: [{ name: 'Dream Engineers (DE)', value: '1184' }, { name: 'Dream Invaders (DI)', value: '138' }],
    },
  ],
};
