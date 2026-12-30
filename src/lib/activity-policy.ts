/**
 * Activity policy = the rules every activity check uses (activity processor, auto-warn cron,
 * inactivity report, overview, dashboard, /me), read from `guild_config.settings`.
 * Edited in Admin → Guilds → Activity policy. Client-safe (no server imports).
 *
 * Settings keys (all optional, defaults below):
 *  requirement_period        'daily' | 'weekly'
 *  donation_requirement      gold a day
 *  weekly_donation_requirement gold a week
 *  deposits_only             weekly: only stockpile deposits count
 *  count_quest_contributions own guild quest hand-ins count
 *  overflow_enabled / overflow_limit  gold bank
 *  raid_requirement          raids a day (daily) or a week (weekly); 0 = off
 *  requirement_mode          'gold' | 'raids' | 'both' | 'either'
 *  exempt_min_rank           lowest rank that is never judged: 'LEADER' | 'DEPUTY' | 'OFFICER' | 'NONE'
 *  activity_excluded         [{ member_id, ign, reason, by, at }] permanently not judged
 * (Holidays from /away are a separate, temporary exclusion: src/lib/away.ts.)
 */
import { WARN_DAYS, findLastMetWeek, type RequirementPeriod } from '@/lib/warning-calculator';
import { countQuestContributions } from '@/lib/contributions';
import { formatGold } from '@/lib/utils';

export type RequirementMode = 'gold' | 'raids' | 'both' | 'either';
export type ExemptRank = 'LEADER' | 'DEPUTY' | 'OFFICER' | 'NONE';

export interface ExcludedMember {
  member_id: string;
  ign: string;
  reason: string | null;
  by: string | null;
  at: string;
}

export interface ActivityPolicy {
  period: RequirementPeriod;
  dailyRequirement: number;
  weeklyRequirement: number;
  /** Weekly guilds only: challenges don't count, only stockpile deposits. */
  depositsOnly: boolean;
  countQuests: boolean;
  overflowEnabled: boolean;
  overflowLimit: number;
  /** Raids per day (daily) or per week (weekly). */
  raidRequirement: number;
  mode: RequirementMode;
  exemptMinRank: ExemptRank;
  excluded: ExcludedMember[];
  warnDays: typeof WARN_DAYS;
}

export const REQUIREMENT_MODES: Array<{ id: RequirementMode; label: string }> = [
  { id: 'gold', label: 'Gold only' },
  { id: 'raids', label: 'Raids only' },
  { id: 'both', label: 'Gold and raids' },
  { id: 'either', label: 'Gold or raids' },
];

export const EXEMPT_RANKS: Array<{ id: ExemptRank; label: string }> = [
  { id: 'LEADER', label: 'Leader' },
  { id: 'DEPUTY', label: 'Deputy and up' },
  { id: 'OFFICER', label: 'Officer and up' },
  { id: 'NONE', label: 'Nobody by rank' },
];

const RANK_LEVEL: Record<string, number> = { RECRUIT: 0, SOLDIER: 1, OFFICER: 2, DEPUTY: 3, LEADER: 4 };
const MODES: RequirementMode[] = ['gold', 'raids', 'both', 'either'];

// Defaults match the old readers, so a guild that never saved these keys behaves as before.
export function policyFromSettings(settings: Record<string, any> | null | undefined, legacyDonationReq?: number | null): ActivityPolicy {
  const s = settings ?? {};
  const rank = String(s.exempt_min_rank ?? 'DEPUTY').toUpperCase();
  return {
    period: s.requirement_period === 'weekly' ? 'weekly' : 'daily',
    dailyRequirement: Number(s.donation_requirement ?? legacyDonationReq ?? 5000),
    weeklyRequirement: Number(s.weekly_donation_requirement ?? 35000),
    depositsOnly: s.deposits_only === true,
    countQuests: countQuestContributions(s),
    overflowEnabled: s.overflow_enabled ?? true,
    overflowLimit: Number(s.overflow_limit ?? 10000),
    raidRequirement: Math.max(0, Number(s.raid_requirement ?? 0) || 0),
    mode: MODES.includes(s.requirement_mode) ? s.requirement_mode : 'gold',
    exemptMinRank: (['LEADER', 'DEPUTY', 'OFFICER', 'NONE'] as const).includes(rank as ExemptRank) ? (rank as ExemptRank) : 'DEPUTY',
    excluded: Array.isArray(s.activity_excluded) ? s.activity_excluded.filter((e: any) => e && e.member_id) : [],
    warnDays: WARN_DAYS,
  };
}

// ── What counts ────────────────────────────────────────────────────────────

/** Gold that counts toward the requirement for one day's log. */
export function countedGold(p: ActivityPolicy, gold: number, deposits: number): number {
  return p.period === 'weekly' && p.depositsOnly ? deposits : gold + deposits;
}

export const goldRequired = (p: ActivityPolicy) => p.mode !== 'raids';
export const raidsRequired = (p: ActivityPolicy) => p.mode === 'raids' || (p.mode !== 'gold' && p.raidRequirement > 0);

/** Combine the gold check and the raid check per mode. A raid minimum of 0 means the raid part is off. */
export function combineMet(p: ActivityPolicy, goldMet: boolean, raids: number): boolean {
  const raidMet = raids >= p.raidRequirement;
  switch (p.mode) {
    case 'raids': return raidMet;
    case 'both': return goldMet && (p.raidRequirement > 0 ? raidMet : true);
    case 'either': return goldMet || (p.raidRequirement > 0 && raidMet);
    default: return goldMet;
  }
}

/** Weekly verdict from the week's counted gold and raids. */
export const weekMet = (p: ActivityPolicy, gold: number, raids: number) => combineMet(p, gold >= p.weeklyRequirement, raids);

/**
 * Can the gold bank stand in for a day with no log at all? Only when gold alone can satisfy
 * the requirement (gold / either). With raids required, an empty day is always short.
 */
export const bankCovers = (p: ActivityPolicy) => p.overflowEnabled && (p.mode === 'gold' || p.mode === 'either');

/** True when nothing is asked (no gold and no raids): nobody can be short. */
export function noRequirement(p: ActivityPolicy): boolean {
  const gold = p.period === 'weekly' ? p.weeklyRequirement : p.dailyRequirement;
  if (p.mode === 'gold') return gold <= 0;
  if (p.mode === 'raids') return p.raidRequirement <= 0;
  return gold <= 0 && p.raidRequirement <= 0;
}

/**
 * Last met week for weekly guilds, as the Sunday findLastMetWeek reports (same week maths as before,
 * so switching to this helper changes nothing for gold-only guilds).
 */
export function lastMetWeekSunday(p: ActivityPolicy, gold: Map<string, number>, raids: Map<string, number>): Date | null {
  const met: Record<string, number> = {};
  for (const wk of Array.from(new Set([...Array.from(gold.keys()), ...Array.from(raids.keys())]))) {
    met[wk] = weekMet(p, gold.get(wk) ?? 0, raids.get(wk) ?? 0) ? 1 : 0;
  }
  return findLastMetWeek(met, 1);
}

// ── Who is judged ──────────────────────────────────────────────────────────

/** Not judged on its own: rank at or above the guild's exempt rank, or on the exclude list. */
export function isExemptCharacter(p: ActivityPolicy, m: { id: string; position?: string | null }): boolean {
  if (p.excluded.some((e) => e.member_id === m.id)) return true;
  if (p.exemptMinRank === 'NONE') return false;
  return (RANK_LEVEL[(m.position ?? '').toUpperCase()] ?? -1) >= RANK_LEVEL[p.exemptMinRank]!;
}

/**
 * Exempt characters plus their alts **in the same guild** (an alt in another guild is judged there).
 * mainToAlts / altToMain come from getSameGuildAltMaps for this guild's roster.
 */
export function exemptIdsFor(
  p: ActivityPolicy,
  members: Array<{ id: string; position?: string | null }>,
  mainToAlts: Map<string, string[]>,
  altToMain: Map<string, string>,
): Set<string> {
  const inGuild = new Set(members.map((m) => m.id));
  const out = new Set<string>();
  const queue: string[] = [];
  for (const m of members) if (isExemptCharacter(p, m)) { out.add(m.id); queue.push(m.id); }
  while (queue.length) {
    const cur = queue.shift()!;
    const next = [...(mainToAlts.get(cur) ?? []), ...(altToMain.has(cur) ? [altToMain.get(cur)!] : [])];
    for (const n of next) if (inGuild.has(n) && !out.has(n)) { out.add(n); queue.push(n); }
  }
  return out;
}

// ── Text ───────────────────────────────────────────────────────────────────

const RANK_TEXT: Record<ExemptRank, string> = { LEADER: 'Leaders', DEPUTY: 'Leaders, Deputies', OFFICER: 'Leaders, Deputies, Officers', NONE: '' };

/** One line: what a member has to do, e.g. "5K gold a day (stockpile deposits + challenges) or 2 raids a day". */
export function requirementText(p: ActivityPolicy): string {
  const unit = p.period === 'weekly' ? 'a week (Mon–Sun)' : 'a day';
  const what = p.period === 'weekly' && p.depositsOnly
    ? 'stockpile deposits only'
    : `stockpile deposits + challenges${p.countQuests ? ' + guild quest hand-ins' : ''}`;
  const gold = `${formatGold(p.period === 'weekly' ? p.weeklyRequirement : p.dailyRequirement)} gold ${unit} (${what})`;
  const raids = `${p.raidRequirement} raid${p.raidRequirement === 1 ? '' : 's'} ${unit}`;
  const head = !raidsRequired(p) ? gold
    : p.mode === 'raids' ? raids
    : p.mode === 'both' ? `${gold} and ${raids}`
    : `${gold} or ${raids}`;
  return head;
}

/** Plain-language lines, same wording on the activity page and in Admin → Guilds. */
export function policySummary(p: ActivityPolicy): string[] {
  const lines = [`Requirement: ${requirementText(p)}.`];
  if (p.overflowEnabled && goldRequired(p)) lines.push(`Gold above it is banked (up to ${formatGold(p.overflowLimit)}) and covers short days.`);
  const after = p.period === 'weekly' ? ' after the first missed week' : '';
  lines.push(`Days short${after}: ${p.warnDays.warn1} → warning 1, ${p.warnDays.warn2} → warning 2, ${p.warnDays.kick} → kick notice.`);
  const who = [
    RANK_TEXT[p.exemptMinRank] ? `${RANK_TEXT[p.exemptMinRank]} (and their alts in this guild)` : null,
    p.excluded.length ? `${p.excluded.length} excluded member${p.excluded.length === 1 ? '' : 's'}` : null,
    'members on holiday (/away, temporary)',
  ].filter(Boolean);
  lines.push(`Not judged: ${who.join(', ')}. New members count from their join day.`);
  return lines;
}
