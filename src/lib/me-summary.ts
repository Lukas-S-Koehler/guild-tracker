/**
 * Personal dashboard data for /me.
 *
 * The unit is a guild group: all of the user's characters in the same Dream guild.
 * Same-guild alts count as one member for activity (any of them meeting the
 * requirement covers the group), exactly like /api/reports/inactivity, so the
 * member sees the same picture staff do.
 *
 * Scopes:
 *  - account (default): every character, one daily-check row per group
 *  - group (?guild_id= or ?member_id= of a character in a Dream guild): that group's
 *    characters, logs limited to that guild
 *  - character (?member_id= of a character outside Dream): that character's history
 *
 * Activity is only checked once a day (GitHub daily-activity at 11:48 UTC), so the
 * page reports the last checked game day instead of pretending to be live.
 * Guild min_level and raid requirements are combat levels (CL), not total level.
 */
import { loadAwayCover, withAwayEnd } from '@/lib/away';
import { loadStreaks } from '@/lib/streak';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getAccountCharacters, type AccountCharacter } from '@/lib/account-service';
import { DAY_BOUNDARY_OFFSET_MINUTES } from '@/lib/activity-processor';
import { IdleMMOApi } from '@/lib/idlemmo-api';
import { getDesignatedMainId } from '@/lib/alt-graph';
import { isExemptCharacter, lastMetWeekSunday, noRequirement, policyFromSettings, weekMet } from '@/lib/activity-policy';
import { ASSAULT_ENTRY_GUILD_ID, ASSAULT_TOP_MIN_CL, ASSAULT_TOP_GUILD_ID, bestRaidFor, guildRaids, type Raid } from '@/lib/raids';
import {
  findLastMetWeek,
  getISOWeekKey,
  getWarningInfo,
  getWeekSunday,
  type RequirementPeriod,
  type WarningLevel,
} from '@/lib/warning-calculator';

const DAY_MS = 86_400_000;
const CL_REFRESH_MS = DAY_MS;
/** Daily check: GitHub daily-activity.yml cron '48 11 * * *'. */
const CHECK_UTC = { h: 11, m: 48 };
const ASSAULT_TOP_GUILD = ASSAULT_TOP_GUILD_ID;
const ASSAULT_ENTRY_GUILD = ASSAULT_ENTRY_GUILD_ID;

interface LogRow {
  member_id: string;
  log_date: string;
  guild_id: string | null;
  raids: number | null;
  gold_donated: number | null;
  deposits_gold: number | null;
  met_requirement: boolean | null;
  bank_used: number | null;
}

interface GuildRow {
  id: string;
  name: string;
  nickname: string | null;
  min_level: number | null;
  display_order: number | null;
  is_active: boolean | null;
  is_assault: boolean | null;
}

interface GuildCfg {
  period: RequirementPeriod;
  dailyReq: number;
  weeklyReq: number;
  depositsOnly: boolean;
  overflow: boolean;
  settings: Record<string, unknown>;
  apiKey: string | null;
}

export interface FeedItem {
  at: string;
  kind: 'day' | 'warning' | 'join' | 'assault';
  title: string;
  detail?: string;
  tone: 'good' | 'bad' | 'warn' | 'info';
}

export interface Nudge {
  /** assault = DE → DI (hardcore assaults); assault_entry = top raid tier with CL 100+ → DE. */
  kind: 'eligible' | 'next' | 'assault' | 'assault_entry';
  guild_name: string;
  min_level: number;
  levels_needed: number;
}

export interface CharacterCard extends AccountCharacter {
  /** Guild id of the character's active Dream guild group, else null. */
  group_id: string | null;
  last_seen: string | null;
  combat_level: number | null;
  best_raid: Raid | null;
  nudge: Nudge | null;
}

export interface GuildGroup {
  guild_id: string;
  guild_name: string;
  guild_nickname: string | null;
  period: RequirementPeriod;
  required: number;
  deposits_only: boolean;
  is_assault: boolean;
  /** Always empty for assault guilds. */
  raids: Raid[];
  members: {
    member_id: string;
    ign: string;
    /** Daily: gold on the checked day. Weekly: this character's week total as of the last check. */
    contributed: number;
    met: boolean;
    bank_balance: number | null;
  }[];
  /** Group covered for the checked day/week: any character met. */
  met: boolean;
  days_inactive: number;
  last_met: string | null;
  warning_level: WarningLevel;
  exempt: boolean;
  /** Last away day while a /away holiday covers the group (no warnings meanwhile). */
  away_until: string | null;
  week_end?: string;
}

export interface MeSummary {
  claimed: true;
  scope: 'account' | 'group' | 'character';
  /** Selected group (scope=group) or character (scope=character). */
  selected: { guild_id: string | null; member_id: string | null; label: string };
  main: CharacterCard;
  tiles: {
    lifetime_raids: number;
    lifetime_gold: number;
    days_met: number;
    days_logged: number;
    gold_30d: number;
    raids_30d: number;
    assault_kills: number;
    assault_experience: number;
    assault_runs: number;
  };
  check: { checked_day: string; next_check_at: string };
  groups: GuildGroup[];
  status: { warning_level: WarningLevel; exempt: boolean; has_requirement: boolean };
  /** Scope switcher: every guild group, then characters without an active Dream guild. */
  switcher: { guild_id: string | null; member_id: string | null; label: string }[];
  /** Account streak (all characters + alts; holidays and unchecked days pause it): same rule as the leaderboard. */
  streak: { current: number; best: number };
  /** Same rule per character (the Character view). */
  character_streaks: { member_id: string; ign: string; current: number; best: number }[];
  heatmap: { date: string; level: 0 | 1 | 2 | 3 }[];
  feed: FeedItem[];
  /**
   * One entry per stint in a guild (a character can rejoin, so a guild can appear twice).
   * Built from the stored JOINED_GUILD / LEFT_GUILD / KICKED events, which are never
   * overwritten; daily logs only fill in time from before event tracking began.
   */
  journey: {
    member_id: string;
    ign: string;
    guild_id: string;
    name: string;
    from: string;
    to: string;
    days_logged: number;
    current: boolean;
    /** How the stint ended. null = still there, or the end was not recorded. */
    ended: 'left' | 'kicked' | 'moved' | null;
  }[];
  characters: CharacterCard[];
  warnings: {
    id: string;
    ign: string;
    guild_nickname: string | null;
    warning_level: string;
    reason: string | null;
    is_auto: boolean;
    created_at: string;
  }[];
}

export type MeSummaryResult = MeSummary | { claimed: false; pending: { ign: string } | null };

/** Game-day date (YYYY-MM-DD) for an instant; boundary 11:50 UTC. */
export function gameDayOf(d = new Date()): string {
  return new Date(d.getTime() - DAY_BOUNDARY_OFFSET_MINUTES * 60_000).toISOString().slice(0, 10);
}

const addDays = (date: string, n: number) =>
  new Date(new Date(date + 'T00:00:00Z').getTime() + n * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) =>
  Math.round((new Date(b + 'T00:00:00Z').getTime() - new Date(a + 'T00:00:00Z').getTime()) / DAY_MS);
const sev: Record<WarningLevel, number> = { safe: 0, warn1: 1, warn2: 2, kick: 3 };

function nextCheckAt(now = new Date()): string {
  const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), CHECK_UTC.h, CHECK_UTC.m));
  if (t <= now) t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString();
}

async function fetchLogs(supabase: SupabaseClient, memberIds: string[]): Promise<LogRow[]> {
  const out: LogRow[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await supabase
      .from('daily_logs')
      .select('member_id, log_date, guild_id, raids, gold_donated, deposits_gold, met_requirement, bank_used')
      .in('member_id', memberIds)
      .order('log_date', { ascending: false })
      .range(from, from + page - 1);
    if (error || !data) break;
    out.push(...(data as LogRow[]));
    if (data.length < page) break;
  }
  return out;
}

interface MembershipEvent {
  guild_id: string;
  type: 'JOINED_GUILD' | 'LEFT_GUILD' | 'KICKED';
  character_hashed_id: string | null;
  character_name: string | null;
  created_at: string;
}

/** Join/leave/kick events for these characters, matched by hashed id (or by name when it is missing). */
async function fetchMembershipEvents(supabase: SupabaseClient, chars: AccountCharacter[]): Promise<MembershipEvent[]> {
  const types = ['JOINED_GUILD', 'LEFT_GUILD', 'KICKED'];
  const cols = 'guild_id, type, character_hashed_id, character_name, created_at';
  const hashes = chars.map((c) => c.hashed_id).filter((h): h is string => !!h);
  const names = chars.map((c) => c.ign);
  const [byHash, byName] = await Promise.all([
    hashes.length
      ? supabase.from('guild_activity_events').select(cols).in('type', types).in('character_hashed_id', hashes).limit(2000)
      : { data: [] },
    supabase.from('guild_activity_events').select(cols).in('type', types).in('character_name', names).limit(2000),
  ]);
  const seen = new Set<string>();
  const out: MembershipEvent[] = [];
  for (const e of [...(byHash.data ?? []), ...(byName.data ?? [])] as MembershipEvent[]) {
    const k = `${e.guild_id}|${e.type}|${e.created_at}|${e.character_hashed_id ?? e.character_name}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(e);
  }
  return out.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/**
 * Stints per character: a JOINED_GUILD opens one, LEFT_GUILD / KICKED (or joining another
 * guild) closes it. Logged days outside every stint (before events were tracked) become
 * their own entry, so older history stays visible.
 */
function buildJourney(
  chars: AccountCharacter[],
  logs: LogRow[],
  events: MembershipEvent[],
  h: { inGuild: (c: AccountCharacter) => string | null; firstSeen: (id: string) => string | null; guildName: (gid: string) => string; today: string }
): MeSummary['journey'] {
  type Stint = { guild_id: string; from: string; to: string | null; ended: MeSummary['journey'][number]['ended'] };
  const out: MeSummary['journey'] = [];
  for (const c of chars) {
    const own = events.filter((e) =>
      c.hashed_id && e.character_hashed_id ? e.character_hashed_id === c.hashed_id : e.character_name?.toLowerCase() === c.ign.toLowerCase()
    );
    const myLogs = logs.filter((l) => l.member_id === c.member_id && l.guild_id);
    const logDays = (gid: string) => myLogs.filter((l) => l.guild_id === gid).map((l) => l.log_date).sort();
    const stints: Stint[] = [];
    let open: Stint | null = null;
    for (const e of own) {
      const day = gameDayOf(new Date(e.created_at));
      if (e.type === 'JOINED_GUILD') {
        if (open && open.guild_id !== e.guild_id) Object.assign(open, { to: day, ended: 'moved' });
        if (!open || open.to !== null) stints.push((open = { guild_id: e.guild_id, from: day, to: null, ended: null }));
        continue;
      }
      const ended = e.type === 'KICKED' ? 'kicked' : 'left';
      if (open && open.to === null && open.guild_id === e.guild_id) Object.assign(open, { to: day, ended });
      else {
        // Joined before event tracking started: start from the first logged day there.
        const before = logDays(e.guild_id).filter((d) => d <= day);
        stints.push({ guild_id: e.guild_id, from: before[0] ?? h.firstSeen(c.member_id) ?? day, to: day, ended });
      }
    }

    // members.guild_id can lag behind a kick/leave; the latest event wins.
    const lastHere = own.filter((e) => e.guild_id === h.inGuild(c)).pop();
    const cur = lastHere && lastHere.type !== 'JOINED_GUILD' ? null : h.inGuild(c);
    const inside = (gid: string, d: string) => stints.some((s) => s.guild_id === gid && s.from <= d && (s.to === null || d <= s.to));
    // Logged time outside any stint, one entry per guild.
    const extra = new Map<string, string[]>();
    for (const l of myLogs) {
      if (inside(l.guild_id!, l.log_date)) continue;
      extra.set(l.guild_id!, [...(extra.get(l.guild_id!) ?? []), l.log_date]);
    }
    extra.forEach((days, gid) => {
      days.sort();
      stints.push({ guild_id: gid, from: days[0], to: gid === cur ? null : days[days.length - 1], ended: null });
    });
    if (cur && !stints.some((s) => s.guild_id === cur && s.to === null))
      stints.push({ guild_id: cur, from: h.firstSeen(c.member_id) ?? h.today, to: null, ended: null });

    for (const s of stints) {
      const current = s.to === null && s.guild_id === cur;
      const to = s.to ?? (current ? h.today : logDays(s.guild_id).pop() ?? s.from);
      out.push({
        member_id: c.member_id,
        ign: c.ign,
        guild_id: s.guild_id,
        name: h.guildName(s.guild_id),
        from: s.from,
        to,
        days_logged: myLogs.filter((l) => l.guild_id === s.guild_id && l.log_date >= s.from && l.log_date <= to).length,
        current,
        ended: s.ended,
      });
    }
  }
  return out.sort((a, b) => a.ign.localeCompare(b.ign) || a.from.localeCompare(b.from));
}

const gross = (l: LogRow, depositsOnly = false) =>
  depositsOnly ? Number(l.deposits_gold ?? 0) : Number(l.gold_donated ?? 0) + Number(l.deposits_gold ?? 0);

/**
 * Combat level per character, refreshed from the API at most once a day.
 * Needs database/add-member-combat-level.sql; without it, returns nulls.
 */
async function loadCombatLevels(
  supabase: SupabaseClient,
  chars: AccountCharacter[],
  cfgs: Map<string, GuildCfg>
): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>();
  const { data, error } = await supabase
    .from('members')
    .select('id, combat_level, combat_level_synced_at')
    .in('id', chars.map((c) => c.member_id));
  if (error) return out; // column not migrated yet
  const rows = new Map((data ?? []).map((r) => [r.id as string, r]));
  let anyKey = Array.from(cfgs.values()).find((c) => c.apiKey)?.apiKey ?? null;
  if (!anyKey) {
    // No active Dream guild on this account: any guild's key can read public character info.
    const { data: k } = await supabase.from('guild_config').select('api_key').not('api_key', 'is', null).limit(1).maybeSingle();
    anyKey = (k?.api_key as string | null) ?? null;
  }

  await Promise.all(
    chars.map(async (c) => {
      const row = rows.get(c.member_id);
      out.set(c.member_id, (row?.combat_level as number | null) ?? null);
      const fresh = row?.combat_level_synced_at && Date.now() - new Date(row.combat_level_synced_at).getTime() < CL_REFRESH_MS;
      const key = (c.guild_id && cfgs.get(c.guild_id)?.apiKey) || anyKey;
      if (fresh || !c.hashed_id || !key) return;
      try {
        const info = await new IdleMMOApi(key).getCharacterInformation(c.hashed_id);
        const cl = info.skills?.combat?.level;
        // Same call carries the class, so a class change in game shows up within a day.
        const cls = info.class ?? null;
        const classChanged = !!cls && cls !== c.class;
        if (classChanged) c.class = cls;
        if (typeof cl === 'number' && cl > 0) {
          out.set(c.member_id, cl);
          await supabase
            .from('members')
            .update({ combat_level: cl, combat_level_synced_at: new Date().toISOString(), ...(classChanged ? { class: cls } : {}) })
            .eq('id', c.member_id);
        } else if (classChanged) {
          await supabase.from('members').update({ class: cls }).eq('id', c.member_id);
        }
      } catch (e) {
        console.warn('[me-summary] combat level fetch failed for', c.ign, e);
      }
    })
  );
  return out;
}

export async function buildMeSummary(
  userId: string,
  opts: { memberId?: string | null; guildId?: string | null },
  supabase: SupabaseClient
): Promise<MeSummaryResult> {
  const characters = await getAccountCharacters(userId, supabase);
  if (characters.length === 0) {
    const { data: pending } = await supabase
      .from('user_characters')
      .select('member:members(ign)')
      .eq('user_id', userId)
      .eq('status', 'pending')
      .maybeSingle();
    const ign = (pending?.member as unknown as { ign: string } | null)?.ign;
    return { claimed: false, pending: ign ? { ign } : null };
  }
  return buildSummaryFor(characters, opts, supabase);
}

/** Same summary for any account bundle (used by /me and by member profiles /p/[ign]). */
export async function buildSummaryFor(
  characters: AccountCharacter[],
  opts: { memberId?: string | null; guildId?: string | null },
  supabase: SupabaseClient
): Promise<MeSummary> {

  // The account's main is the one set on the alts admin (member_alts representative), so
  // profile, /me and leaderboards all show the same character and class.
  const designatedId = await getDesignatedMainId(supabase, characters.map((c) => c.member_id));
  const main =
    characters.find((c) => c.member_id === designatedId) ??
    characters.find((c) => c.claimed && c.in_dream_guild) ??
    characters.find((c) => c.in_dream_guild) ??
    characters.find((c) => c.claimed) ??
    characters[0];
  const bundleIds = characters.map((c) => c.member_id);
  // Inactive guilds have no requirement (the officer report skips them too), so their
  // characters are treated like characters outside Dream.
  const { data: activeRows } = await supabase.from('guilds').select('id').neq('is_active', false);
  const activeGuilds = new Set((activeRows ?? []).map((g) => g.id as string));
  const inGuild = (c: AccountCharacter) => (c.in_dream_guild && c.guild_id && activeGuilds.has(c.guild_id) ? c.guild_id : null);
  const dreamGuildIds = Array.from(new Set(characters.map(inGuild).filter((g): g is string => !!g)));

  // Resolve scope
  const picked = opts.memberId ? characters.find((c) => c.member_id === opts.memberId) : undefined;
  const scopeGuild = (opts.guildId && dreamGuildIds.includes(opts.guildId) ? opts.guildId : null) ?? (picked ? inGuild(picked) : null);
  const scope: MeSummary['scope'] = scopeGuild ? 'group' : picked ? 'character' : 'account';
  const scopeChars =
    scope === 'group' ? characters.filter((c) => inGuild(c) === scopeGuild) : scope === 'character' ? [picked!] : characters;
  const scopeIds = new Set(scopeChars.map((c) => c.member_id));

  const [{ data: memberRows }, { data: guildRows }, logs, { data: warningRows }, { data: cfgRows }, { data: bankRows }] =
    await Promise.all([
      supabase.from('members').select('id, first_seen, last_seen, character_id, hashed_id').in('id', bundleIds),
      supabase.from('guilds').select('id, name, nickname, min_level, display_order, is_active, is_assault'),
      fetchLogs(supabase, bundleIds),
      supabase
        .from('warnings')
        .select('id, member_id, guild_id, warning_level, reason, is_auto, created_at')
        .in('member_id', bundleIds)
        .order('created_at', { ascending: false })
        .limit(25),
      supabase.from('guild_config').select('guild_id, api_key, settings').in('guild_id', dreamGuildIds.length ? dreamGuildIds : ['-']),
      supabase.from('member_gold_bank').select('member_id, guild_id, balance').in('member_id', bundleIds),
    ]);
  const memberMap = new Map((memberRows ?? []).map((m) => [m.id as string, m]));
  const guilds = (guildRows ?? []) as GuildRow[];
  const guildMap = new Map(guilds.map((g) => [g.id, g]));
  const ignOf = new Map(characters.map((c) => [c.member_id, c.ign]));

  const cfgs = new Map<string, GuildCfg>();
  for (const r of cfgRows ?? []) {
    const s = (r.settings ?? {}) as Record<string, unknown>;
    cfgs.set(r.guild_id as string, {
      period: s.requirement_period === 'weekly' ? 'weekly' : 'daily',
      dailyReq: Number(s.donation_requirement ?? 5000),
      weeklyReq: Number(s.weekly_donation_requirement ?? 35000),
      depositsOnly: s.deposits_only === true,
      overflow: s.overflow_enabled !== false,
      settings: s,
      apiKey: (r.api_key as string | null) ?? null,
    });
  }

  const combatLevels = await loadCombatLevels(supabase, characters, cfgs);

  const now = new Date();
  const today = gameDayOf(now);
  const checkedDay = addDays(today, -1); // last game day the 11:48 check covered
  // Officer report counts days up to calendar-yesterday; mirror it exactly.
  const reportDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1)).toISOString().slice(0, 10);

  // ---- Guild groups
  const away = await loadAwayCover(supabase, reportDay);
  const groups: GuildGroup[] = [];
  for (const gid of dreamGuildIds) {
    const cfg = cfgs.get(gid);
    const g = guildMap.get(gid);
    if (!cfg || !g) continue;
    const chars = characters.filter((c) => inGuild(c) === gid);
    const ids = new Set(chars.map((c) => c.member_id));
    const gLogs = logs.filter((l) => ids.has(l.member_id) && l.guild_id === gid);
    const policy = policyFromSettings(cfg.settings);
    // Exempt rank or exclude list on any of this account's characters in the guild (activity policy).
    const exempt = chars.some((c) => isExemptCharacter(policy, { id: c.member_id, position: c.position }));

    // Last met date pooled over the group (report rules)
    let lastMet: string | null = null;
    if (cfg.period === 'weekly') {
      const upTo: Record<string, { gold: Map<string, number>; raids: Map<string, number> }> = {};
      for (const l of gLogs) {
        if (l.log_date > reportDay) continue;
        const w = (upTo[l.member_id] ??= { gold: new Map(), raids: new Map() });
        const k = getISOWeekKey(l.log_date);
        w.gold.set(k, (w.gold.get(k) ?? 0) + gross(l, cfg.depositsOnly));
        w.raids.set(k, (w.raids.get(k) ?? 0) + (l.raids ?? 0));
      }
      for (const w of Object.values(upTo)) {
        const sun = lastMetWeekSunday(policy, w.gold, w.raids)?.toISOString().slice(0, 10) ?? null;
        if (sun && (!lastMet || sun > lastMet)) lastMet = sun;
      }
    } else {
      for (const l of gLogs) if (l.log_date <= reportDay && l.met_requirement && (!lastMet || l.log_date > lastMet)) lastMet = l.log_date;
    }
    // Back from /away: count from the last away day. Still away: no warning at all.
    for (const c of chars) {
      const shifted = withAwayEnd(lastMet ?? undefined, c.member_id, away);
      if (shifted) lastMet = shifted;
    }
    const awayUntil = chars.map((c) => away.active.get(c.member_id)).filter((x): x is string => !!x).sort().pop() ?? null;
    // Days since join: the earliest-joined character in the group (any of them could have been active)
    const firstSeens = chars.map((c) => memberMap.get(c.member_id)?.first_seen as string | null).filter((x): x is string => !!x);
    const firstSeen = firstSeens.sort()[0];
    const sinceJoin = firstSeen ? Math.max(0, daysBetween(firstSeen, reportDay)) : 999;
    const days = lastMet ? Math.min(Math.max(0, daysBetween(lastMet, reportDay)), sinceJoin) : Math.min(sinceJoin, 999);
    const noReq = noRequirement(policy);

    const wk = getISOWeekKey(checkedDay);
    const members = chars.map((c) => {
      const own = gLogs.filter((l) => l.member_id === c.member_id);
      const bank = (bankRows ?? []).find((b) => b.member_id === c.member_id && b.guild_id === gid);
      if (cfg.period === 'weekly') {
        const week = own.filter((l) => l.log_date <= checkedDay && getISOWeekKey(l.log_date) === wk);
        const total = week.reduce((s, l) => s + gross(l, cfg.depositsOnly), 0);
        const raids = week.reduce((s, l) => s + (l.raids ?? 0), 0);
        return { member_id: c.member_id, ign: c.ign, contributed: total, met: weekMet(policy, total, raids), bank_balance: null };
      }
      const day = own.find((l) => l.log_date === checkedDay);
      return {
        member_id: c.member_id,
        ign: c.ign,
        contributed: day ? gross(day) : 0,
        met: !!day?.met_requirement,
        bank_balance: cfg.overflow ? Number(bank?.balance ?? 0) : null,
      };
    });

    groups.push({
      guild_id: gid,
      guild_name: g.name,
      guild_nickname: g.nickname,
      period: cfg.period,
      required: cfg.period === 'weekly' ? cfg.weeklyReq : cfg.dailyReq,
      deposits_only: cfg.depositsOnly,
      is_assault: !!g.is_assault,
      raids: g.is_assault ? [] : guildRaids(cfg.settings, g.min_level),
      members,
      met: noReq || members.some((m) => m.met),
      days_inactive: days,
      last_met: lastMet,
      warning_level: exempt || noReq || awayUntil ? 'safe' : getWarningInfo(days, cfg.period).warning_level,
      exempt,
      away_until: awayUntil,
      week_end: cfg.period === 'weekly' ? getWeekSunday(wk) : undefined,
    });
  }
  groups.sort((a, b) => (guildMap.get(a.guild_id)?.display_order ?? 99) - (guildMap.get(b.guild_id)?.display_order ?? 99));

  const scopeGroups = scope === 'group' ? groups.filter((g) => g.guild_id === scopeGuild) : scope === 'account' ? groups : [];
  const worst = scopeGroups.reduce<GuildGroup | null>((w, g) => (!w || sev[g.warning_level] > sev[w.warning_level] ? g : w), null);
  const status = {
    warning_level: worst?.warning_level ?? ('safe' as WarningLevel),
    exempt: scopeGroups.length > 0 && scopeGroups.every((g) => g.exempt),
    has_requirement: scopeGroups.length > 0,
  };

  // ---- Logs in scope: group scope = only that guild's logs for its characters
  const scopeLogs = logs.filter((l) => scopeIds.has(l.member_id) && (scope !== 'group' || l.guild_id === scopeGuild));

  // ---- Tiles. Days count once per calendar day even with several characters.
  const cutoff30 = addDays(today, -30);
  const tiles = {
    lifetime_raids: 0,
    lifetime_gold: 0,
    days_met: 0,
    days_logged: 0,
    gold_30d: 0,
    raids_30d: 0,
    assault_kills: 0,
    assault_experience: 0,
    assault_runs: 0,
  };
  const loggedDays = new Set<string>();
  const metDays = new Set<string>();
  for (const l of scopeLogs) {
    tiles.lifetime_raids += l.raids ?? 0;
    tiles.lifetime_gold += gross(l);
    loggedDays.add(l.log_date);
    if (l.met_requirement) metDays.add(l.log_date);
    if (l.log_date > cutoff30) {
      tiles.gold_30d += gross(l);
      tiles.raids_30d += l.raids ?? 0;
    }
  }
  tiles.days_logged = loggedDays.size;
  tiles.days_met = metDays.size;

  const streaks = await loadStreaks(supabase, characters, logs);
  const streak = streaks.account;
  const character_streaks = streaks.characters
    .map((c) => ({ ...c, ign: ignOf.get(c.member_id) ?? '?' }))
    .sort((a, b) => b.current - a.current || b.best - a.best || a.ign.localeCompare(b.ign));

  // ---- Heatmap: last 53 weeks, best day across scope
  const dayLevel = new Map<string, 0 | 1 | 2 | 3>();
  for (const l of scopeLogs) {
    const g = gross(l);
    const req = (l.guild_id && cfgs.get(l.guild_id)?.dailyReq) || 5000;
    const lvl: 0 | 1 | 2 | 3 = l.met_requirement ? (g >= req * 2 ? 3 : 2) : g > 0 || (l.raids ?? 0) > 0 ? 1 : 0;
    if (lvl > (dayLevel.get(l.log_date) ?? 0)) dayLevel.set(l.log_date, lvl);
  }
  const heatmap: MeSummary['heatmap'] = [];
  for (let i = 370; i >= 0; i--) {
    const date = addDays(today, -i);
    heatmap.push({ date, level: dayLevel.get(date) ?? 0 });
  }

  // ---- Guild journey per character in scope (member_guild_history is not maintained)
  const journey = buildJourney(scopeChars, logs, await fetchMembershipEvents(supabase, scopeChars), {
    inGuild,
    firstSeen: (id) => (memberMap.get(id)?.first_seen as string | null) ?? null,
    guildName: (gid) => guildMap.get(gid)?.name ?? `Guild ${gid}`,
    today,
  });

  // ---- Per-character raids + move-up nudge (moving guild is per character, by CL)
  const ladder = guilds
    .filter((g) => g.is_active !== false && !g.is_assault && g.min_level != null)
    .sort((a, b) => (a.min_level ?? 0) - (b.min_level ?? 0) || (a.display_order ?? 0) - (b.display_order ?? 0));
  const nudgeFor = (c: AccountCharacter, cl: number | null): Nudge | null => {
    const gid = inGuild(c);
    if (gid === ASSAULT_TOP_GUILD) return null;
    if (gid === ASSAULT_ENTRY_GUILD) {
      const di = guildMap.get(ASSAULT_TOP_GUILD);
      if (!di) return null;
      return { kind: 'assault', guild_name: di.name, min_level: ASSAULT_TOP_MIN_CL, levels_needed: Math.max(0, ASSAULT_TOP_MIN_CL - (cl ?? 0)) };
    }
    if (cl == null) return null;
    const curMin = gid ? guildMap.get(gid)?.min_level ?? -1 : -1;
    const higher = ladder.filter((g) => (g.min_level ?? 0) > curMin);
    const eligible = higher.filter((g) => cl >= (g.min_level ?? 0));
    if (eligible.length) {
      const topMin = eligible[eligible.length - 1].min_level;
      const g = eligible.find((x) => x.min_level === topMin)!;
      return { kind: 'eligible', guild_name: g.name, min_level: g.min_level ?? 0, levels_needed: 0 };
    }
    if (higher.length) return { kind: 'next', guild_name: higher[0].name, min_level: higher[0].min_level ?? 0, levels_needed: (higher[0].min_level ?? 0) - cl };
    // Top of the raid ladder: past here it's assaults, not a higher raid.
    const de = guildMap.get(ASSAULT_ENTRY_GUILD);
    if (de && de.is_active !== false) {
      return { kind: 'assault_entry', guild_name: de.name, min_level: 1, levels_needed: 0 };
    }
    return null;
  };
  const card = (c: AccountCharacter): CharacterCard => {
    const cl = combatLevels.get(c.member_id) ?? null;
    return {
      ...c,
      group_id: inGuild(c),
      last_seen: (memberMap.get(c.member_id)?.last_seen as string | null) ?? null,
      combat_level: cl,
      best_raid: cl ? bestRaidFor(cl) : null,
      nudge: nudgeFor(c, cl),
    };
  };
  const cards = characters.map(card);

  // ---- Assault (scope characters, by IdleMMO character id)
  const scopeMembers = Array.from(scopeIds).map((id) => memberMap.get(id)).filter(Boolean);
  const charIds = scopeMembers.map((m) => m!.character_id as number | null).filter((x): x is number => !!x);
  const hashedNoId = scopeMembers.filter((m) => !m!.character_id && m!.hashed_id).map((m) => m!.hashed_id as string);
  type Contrib = { kills: number; experience: number; character_name: string; run: { zone_name: string; starts_at: string; guild_id: string } | null };
  const sel = 'kills, experience, character_name, run:assault_runs(zone_name, starts_at, guild_id)';
  const [byId, byHash] = await Promise.all([
    charIds.length ? supabase.from('assault_contributions').select(sel).in('character_id', charIds).limit(2000) : { data: [] },
    hashedNoId.length ? supabase.from('assault_contributions').select(sel).in('character_hashed_id', hashedNoId).limit(2000) : { data: [] },
  ]);
  let contribs = [...((byId.data ?? []) as unknown as Contrib[]), ...((byHash.data ?? []) as unknown as Contrib[])];
  if (scope === 'group') contribs = contribs.filter((c) => c.run?.guild_id === scopeGuild);
  for (const c of contribs) {
    tiles.assault_kills += Number(c.kills ?? 0);
    tiles.assault_experience += Number(c.experience ?? 0);
  }
  tiles.assault_runs = contribs.length;

  // ---- Warnings (whole account; the page filters for group scope)
  const warnings = (warningRows ?? []).map((w) => ({
    id: w.id as string,
    ign: ignOf.get(w.member_id as string) ?? '?',
    guild_nickname: guildMap.get(w.guild_id as string)?.nickname ?? null,
    guild_id: w.guild_id as string,
    member_id: w.member_id as string,
    warning_level: w.warning_level as string,
    reason: w.reason as string | null,
    is_auto: !!w.is_auto,
    created_at: w.created_at as string,
  }));
  const scopeWarnings = warnings.filter((w) =>
    scope === 'account' ? true : scope === 'group' ? w.guild_id === scopeGuild && scopeIds.has(w.member_id) : scopeIds.has(w.member_id)
  );

  // ---- Activity feed. Same-day logs of several characters in one guild merge into one entry.
  const multi = scopeIds.size > 1;
  const feed: FeedItem[] = [];
  const dayGuild = new Map<string, LogRow[]>();
  for (const l of scopeLogs) {
    const k = `${l.log_date}|${l.guild_id ?? ''}`;
    const arr = dayGuild.get(k) ?? [];
    arr.push(l);
    dayGuild.set(k, arr);
  }
  const dayEntries = Array.from(dayGuild.entries()).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 14);
  for (const [k, ls] of dayEntries) {
    const [date, gid] = k.split('|');
    const met = ls.some((l) => l.met_requirement);
    const unchecked = date > checkedDay;
    const who = ls
      .filter((l) => gross(l) > 0 || (l.raids ?? 0) > 0 || ls.length === 1)
      .map((l) => {
        const parts = [`${gross(l).toLocaleString('en-US')} gold`];
        if (l.raids) parts.push(`${l.raids} raid${l.raids === 1 ? '' : 's'}`);
        if (l.bank_used) parts.push(`${Number(l.bank_used).toLocaleString('en-US')} from bank`);
        return `${multi ? `${ignOf.get(l.member_id)} ` : ''}${parts.join(', ')}`;
      });
    feed.push({
      at: date,
      kind: 'day',
      title: `${unchecked ? 'Not checked yet' : met ? 'Requirement met' : 'Requirement missed'}${gid ? ` · ${guildMap.get(gid)?.nickname ?? ''}` : ''}`,
      detail: who.join(' · '),
      tone: unchecked ? 'info' : met ? 'good' : 'warn',
    });
  }
  for (const w of scopeWarnings.slice(0, 10)) {
    feed.push({
      at: w.created_at,
      kind: 'warning',
      title: w.warning_level === 'kick' ? 'Kick notice' : `Warning ${w.warning_level === 'warn2' ? '2' : '1'}`,
      detail: `${w.ign}${w.guild_nickname ? ` · ${w.guild_nickname}` : ''}${w.reason ? ` · ${w.reason}` : ''}`,
      tone: 'bad',
    });
  }
  for (const j of journey) {
    if (scope === 'group' && j.guild_id !== scopeGuild) continue;
    feed.push({ at: j.from, kind: 'join', title: `${j.ign} joined ${j.name}`, tone: 'info' });
    if (j.ended === 'left' || j.ended === 'kicked')
      feed.push({ at: j.to, kind: 'join', title: `${j.ign} ${j.ended === 'kicked' ? 'was kicked from' : 'left'} ${j.name}`, tone: j.ended === 'kicked' ? 'bad' : 'info' });
  }
  for (const c of contribs) {
    if (!c.run) continue;
    feed.push({
      at: c.run.starts_at,
      kind: 'assault',
      title: `${multi ? `${c.character_name}: ` : ''}Assault on ${c.run.zone_name}`,
      detail: `${Number(c.kills).toLocaleString('en-US')} kills · ${Number(c.experience).toLocaleString('en-US')} exp`,
      tone: 'info',
    });
  }
  feed.sort((a, b) => b.at.localeCompare(a.at));

  const scopeGroup = scope === 'group' ? groups.find((g) => g.guild_id === scopeGuild) : undefined;
  return {
    claimed: true,
    scope,
    selected: {
      guild_id: scopeGuild,
      member_id: scope === 'character' ? picked!.member_id : null,
      label: scopeGroup ? scopeGroup.guild_name : scope === 'character' ? picked!.ign : 'Whole account',
    },
    main: card(main),
    tiles,
    check: { checked_day: checkedDay, next_check_at: nextCheckAt(now) },
    groups: scope === 'account' ? groups : scopeGroups,
    switcher: [
      ...groups.map((g) => ({
        guild_id: g.guild_id,
        member_id: null,
        label: `${g.guild_nickname ?? g.guild_name}${g.members.length > 1 ? ` · ${g.members.length} chars` : ''}`,
      })),
      ...characters.filter((c) => !inGuild(c)).map((c) => ({ guild_id: null, member_id: c.member_id, label: c.ign })),
    ],
    status,
    streak,
    character_streaks,
    heatmap,
    feed: feed.slice(0, 25),
    journey,
    characters: cards,
    warnings: scopeWarnings.map(({ guild_id: _g, member_id: _m, ...w }) => w),
  };
}
