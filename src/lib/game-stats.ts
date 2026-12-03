/**
 * In-game skills + stats per character (client-safe: no server imports).
 *
 * Source: public `/v1/character/{hashed_id}/information` (skills + stats with level and XP), synced once a
 * day into `members.game_stats` by src/lib/game-stats-sync.ts. One compact JSON per character, overwritten
 * in place (no history), so it never grows: { s: { fishing: [100, 28176664], … }, tl: 1634 }.
 *
 * Every skill and stat uses the same XP curve. Level caps at 100 (16,310,118 XP); past that the game shows
 * an **ascension**: Lv 100 = ascension 1, then +1 per further 1,000,000 XP (same rule as /combat).
 */

export type SkillKind = 'skill' | 'stat';

export interface SkillDef {
  key: string;
  label: string;
  emoji: string;
  kind: SkillKind;
  /** Lv 100 achievement name (combat has its own CL ladder, so none). */
  master?: string;
}

export const SKILLS: SkillDef[] = [
  { key: 'combat', label: 'Combat', emoji: '⚔️', kind: 'skill' },
  { key: 'woodcutting', label: 'Woodcutting', emoji: '🪓', kind: 'skill', master: 'Master Lumberjack' },
  { key: 'mining', label: 'Mining', emoji: '⛏️', kind: 'skill', master: 'Master Miner' },
  { key: 'fishing', label: 'Fishing', emoji: '🎣', kind: 'skill', master: 'Master Angler' },
  { key: 'cooking', label: 'Cooking', emoji: '🍳', kind: 'skill', master: 'Master Chef' },
  { key: 'smelting', label: 'Smelting', emoji: '🔥', kind: 'skill', master: 'Master Smelter' },
  { key: 'forge', label: 'Forge', emoji: '🔨', kind: 'skill', master: 'Master Smith' },
  { key: 'alchemy', label: 'Alchemy', emoji: '⚗️', kind: 'skill', master: 'Master Alchemist' },
  { key: 'bartering', label: 'Bartering', emoji: '🤝', kind: 'skill', master: 'Master Trader' },
  { key: 'construction', label: 'Construction', emoji: '🏗️', kind: 'skill', master: 'Master Builder' },
  { key: 'meditation', label: 'Meditation', emoji: '🧘', kind: 'skill', master: 'Inner Peace' },
  { key: 'slayer', label: 'Slayer', emoji: '💀', kind: 'skill', master: 'Master Slayer' },
  { key: 'dungeoneering', label: 'Dungeoneering', emoji: '🗝️', kind: 'skill', master: 'Dungeon Master' },
  { key: 'pet-mastery', label: 'Pet Mastery', emoji: '🐾', kind: 'skill', master: 'Beast Master' },
  { key: 'guild-mastery', label: 'Guild Mastery', emoji: '🏰', kind: 'skill', master: 'Guildsworn' },
  { key: 'hunting-mastery', label: 'Hunting Mastery', emoji: '🏹', kind: 'skill', master: 'Master Hunter' },
  { key: 'shadow-mastery', label: 'Shadow Mastery', emoji: '🌑', kind: 'skill', master: 'Shadow Lord' },
  { key: 'lunar-mastery', label: 'Lunar Mastery', emoji: '🌙', kind: 'skill', master: 'Moon Touched' },
  { key: 'springtide-mastery', label: 'Springtide Mastery', emoji: '🌸', kind: 'skill', master: 'Spring Eternal' },
  { key: 'yule-mastery', label: 'Yule Mastery', emoji: '🎄', kind: 'skill', master: 'Yule Legend' },
  { key: 'village-mastery', label: 'Village Mastery', emoji: '🏘️', kind: 'skill', master: 'Village Hero' },
  { key: 'strength', label: 'Strength', emoji: '💪', kind: 'stat', master: 'Unstoppable Force' },
  { key: 'defence', label: 'Defence', emoji: '🛡️', kind: 'stat', master: 'Immovable Object' },
  { key: 'speed', label: 'Speed', emoji: '💨', kind: 'stat', master: 'Swift as Wind' },
  { key: 'dexterity', label: 'Dexterity', emoji: '🎯', kind: 'stat', master: 'Deadeye' },
];

export const SKILL_BY_KEY = new Map(SKILLS.map((s) => [s.key, s]));

/** Unknown keys (a new event mastery) still show, with a generated label. */
export function skillDef(key: string): SkillDef {
  return (
    SKILL_BY_KEY.get(key) ?? {
      key,
      label: key.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' '),
      emoji: '✨',
      kind: 'skill',
    }
  );
}

/** XP needed for level 100 (shared curve). */
export const LEVEL_100_XP = 16_310_118;
export const ASCENSION_XP = 1_000_000;
export const MAX_LEVEL = 100;

/** Level 100 = ascension 1, then +1 per 1M XP. 0 below level 100. */
export function ascensionOf(xp: number, level: number): number {
  if (level < MAX_LEVEL) return 0;
  return Math.floor(Math.max(0, xp - LEVEL_100_XP) / ASCENSION_XP) + 1;
}

/** Progress (0–1) to the next ascension. */
export const ascensionProgress = (xp: number) => (Math.max(0, xp - LEVEL_100_XP) % ASCENSION_XP) / ASCENSION_XP;

/** Stored shape in members.game_stats. */
export interface GameStats {
  /** key → [level, xp] (skills and stats together). */
  s: Record<string, [number, number]>;
  /** total_level from the API. */
  tl?: number;
}

export function parseGameStats(v: unknown): GameStats | null {
  if (!v || typeof v !== 'object') return null;
  const s = (v as GameStats).s;
  if (!s || typeof s !== 'object') return null;
  return v as GameStats;
}

export interface SkillValue {
  key: string;
  level: number;
  xp: number;
  ascension: number;
}

export function skillValues(gs: GameStats | null): SkillValue[] {
  if (!gs) return [];
  return Object.entries(gs.s).map(([key, [level, xp]]) => ({ key, level, xp, ascension: ascensionOf(xp, level) }));
}

/** Account-wide summary used by achievements: best character per skill. */
export interface SkillSummary {
  best: Map<string, SkillValue>;
  /** Skills + stats at level 100 (best character per skill). */
  maxed: number;
  maxAscension: number;
  totalAscensions: number;
}

export function summarize(list: Array<GameStats | null>): SkillSummary {
  const best = new Map<string, SkillValue>();
  for (const gs of list) {
    for (const v of skillValues(gs)) {
      const cur = best.get(v.key);
      if (!cur || v.xp > cur.xp) best.set(v.key, v);
    }
  }
  const vals = Array.from(best.values());
  return {
    best,
    maxed: vals.filter((v) => v.level >= MAX_LEVEL).length,
    maxAscension: Math.max(0, ...vals.map((v) => v.ascension)),
    totalAscensions: vals.reduce((s, v) => s + v.ascension, 0),
  };
}

/** "Lv 87" or "★ 12" (ascension) for compact text (Discord). */
export function levelText(level: number, xp: number): string {
  const a = ascensionOf(xp, level);
  return a > 0 ? `★${a}` : `Lv ${level}`;
}

export const formatXp = (xp: number) =>
  xp >= 1e9 ? `${(xp / 1e9).toFixed(2)}B` : xp >= 1e6 ? `${(xp / 1e6).toFixed(xp >= 1e8 ? 0 : 1)}M` : xp >= 1e3 ? `${Math.round(xp / 1e3)}k` : String(xp);

/** Leaderboard boards: one per skill/stat plus totals. */
export const TOTAL_BOARDS = {
  total: { label: 'Total XP', emoji: '📊', description: 'All skills and stats added up (shows total level)' },
  ascensions: { label: 'Total ascensions', emoji: '🌟', description: 'Ascensions across all skills and stats added up' },
} as const;
export type SkillBoardKey = string; // a skill key, 'total' or 'ascensions'

/** Discord `/leaderboard skill:` autocomplete choices (27 > Discord's 25 static choices). */
export const SKILL_BOARD_CHOICES: Array<{ name: string; value: string }> = [
  ...Object.entries(TOTAL_BOARDS).map(([value, v]) => ({ name: v.label, value })),
  ...SKILLS.map((s) => ({ name: `${s.label}${s.kind === 'stat' ? ' (stat)' : ''}`, value: s.key })),
];
