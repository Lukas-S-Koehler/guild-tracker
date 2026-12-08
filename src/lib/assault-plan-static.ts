/**
 * Assault length + kill pace (user rule 2026-12-08): an assault is 1-hour waves, 9 by default,
 * up to 13. Kills = wave seconds / time per kill (from hits to kill), so the mob target isn't a
 * fixed number: it follows the wave count and each player's hits. Stockpile +10–20% for flees.
 */
export const DEFAULT_WAVES = 9;
export const MAX_WAVES = 13;
export const FLEE_BUFFER = [0.1, 0.2] as const;

/** Seconds per kill by hits to kill (measured). Past 5 hits: +1.05s per extra hit. */
const SECONDS_PER_KILL: Record<number, number> = { 2: 3.0, 3: 4.53, 4: 6.18, 5: 7.23 };
export function secondsPerKill(hits: number): number {
  const h = Math.max(2, Math.round(hits));
  return SECONDS_PER_KILL[h] ?? SECONDS_PER_KILL[5] + (h - 5) * 1.05;
}

export const clampWaves = (n: unknown): number => {
  const v = Math.round(Number(n));
  return Number.isFinite(v) && v >= 1 ? Math.min(MAX_WAVES, v) : DEFAULT_WAVES;
};

/** Kills one player can make over `waves` hours at a given time per kill. */
export const killsIn = (waves: number, secPerKill: number) => Math.floor((waves * 3600) / secPerKill);

export interface MobTarget { kills: number; low: number; high: number }
/** Mobs to stockpile: expected kills +10–20% flee buffer. */
export function mobTarget(waves: number, secPerKill: number): MobTarget {
  const kills = killsIn(waves, secPerKill);
  return { kills, low: Math.ceil(kills * (1 + FLEE_BUFFER[0])), high: Math.ceil(kills * (1 + FLEE_BUFFER[1])) };
}

/**
 * A player's pace: they pick up to 6 mobs with the fewest hits, so average the time per kill
 * over their 6 fastest mobs here. Null when their hits aren't known (no gear on /combat).
 */
export function playerSecPerKill(enemyHits: (number | null | undefined)[]): number | null {
  const hs = enemyHits.filter((h): h is number => h != null && h < 99).sort((a, b) => a - b).slice(0, 6);
  if (!hs.length) return null;
  return hs.reduce((t, h) => t + secondsPerKill(h), 0) / hs.length;
}

/** "11.9k" / "950" */
export const shortCount = (n: number) => (n >= 1000 ? `${(Math.round(n / 100) / 10).toLocaleString('en-US')}k` : String(n));
/** "11.9k–13k" */
export const formatMobTarget = (t: MobTarget) => `${shortCount(t.low)}–${shortCount(t.high)}`;

export interface HitsRow {
  hits: number;
  time: string;
  /** Kills over the given number of waves (default 9). */
  kills: number;
  target: MobTarget;
}

export function hitsTable(waves: number = DEFAULT_WAVES): HitsRow[] {
  return [2, 3, 4, 5].map((hits) => ({
    hits,
    time: `${secondsPerKill(hits).toFixed(2)}s`,
    kills: killsIn(waves, secondsPerKill(hits)),
    target: mobTarget(waves, secondsPerKill(hits)),
  }));
}

/** Guild-wide range for texts without a specific player: a 3-hit player up to a 2-hit one. */
export function guildMobRange(waves: number): string {
  return `${shortCount(mobTarget(waves, secondsPerKill(3)).low)}–${shortCount(mobTarget(waves, secondsPerKill(2)).high)}`;
}

export interface PrepStep {
  when: string;
  text: string;
}

export const FIVE_PS: PrepStep[] = [
  { when: '-120m', text: 'Pool live, hunt final mobs (your own target is on your roster card)' },
  { when: '-30m', text: 'Wrap hunting, clear inventory, pack food, check stance' },
  { when: '-10m', text: 'Combat gear, battle pet patted, perks active, shrine active, XP pots staged. Do NOT drink POTG yet.' },
  { when: '-5m', text: 'Wraithbane OR Strike Essence (not both, same effect) + combat stat pot (Thunderfury / Bladeburst). POTG in hand.' },
  { when: '0m', text: 'Chug POTG, select up to 6 mobs (lowest hits-to-kill), click Battle.' },
  { when: '+30m', text: 'Restack stat pots if not already active.' },
  { when: '+50m', text: "Final 8h restack while POTG + Pool still up. Don't lose the snapshot." },
];

export const GEAR_LINK = 'https://dungeon-tracker-seven.vercel.app/gear';

export const POTION_SLOTS: { slot: string; examples: string }[] = [
  { slot: 'Battle XP (matters most)', examples: 'POTG 90% (often free), Dragonblood 21%, Strike Essence 17%, Vortex Brew 14%, Battle Potion 10%' },
  { slot: 'Combat XP', examples: "Sun's Light 50%, Wraithbane 20%, Dungeon Master's Tonic 12%, Dungeon Potion 7%" },
  { slot: 'Attack', examples: "Frenzy 15%, Bladeburst 10%, Dragon's Essence 50% (whales, only if it changes your hits)" },
  { slot: 'Protection', examples: "Shieldbearer's Infusion 15%, Bulwark Brew 10%, Guardian's Soul 50%" },
  { slot: 'Combo (fills ATK + PROT)', examples: 'Thunderfury Brew 20/10 (usually the pick), Cosmic Tear 10/20, Phoenix Ashes 25/25' },
];

export interface TerritoryBoost {
  place: string;
  expMf: number;
  eff: number;
}

export const TERRITORY_BOOSTS: TerritoryBoost[] = [
  { place: '1st', expMf: 25, eff: 5 },
  { place: '2nd', expMf: 17, eff: 5 },
  { place: '3rd', expMf: 13, eff: 5 },
  { place: '4th', expMf: 10, eff: 3 },
  { place: '5th', expMf: 7, eff: 3 },
  { place: '6th', expMf: 7, eff: 3 },
  { place: '7th', expMf: 7, eff: 3 },
  { place: '8th', expMf: 3, eff: 2 },
  { place: '9th', expMf: 3, eff: 2 },
  { place: '10th', expMf: 3, eff: 2 },
];

export interface ShardReward {
  place: string;
  shards: number;
}

export const EXP_REWARDS: ShardReward[] = [
  { place: '1st', shards: 20000 },
  { place: '2nd', shards: 15000 },
  { place: '3rd', shards: 10000 },
  { place: '4th', shards: 5000 },
  { place: '5th', shards: 4800 },
  { place: '6th', shards: 4500 },
  { place: '7th', shards: 4000 },
  { place: '8th', shards: 3500 },
  { place: '9th', shards: 3000 },
  { place: '10th', shards: 2000 },
  { place: '11th–25th', shards: 1000 },
];

export const KILL_REWARDS: ShardReward[] = [
  { place: '1st', shards: 5000 },
  { place: '2nd', shards: 3750 },
  { place: '3rd', shards: 2500 },
  { place: '4th', shards: 1250 },
  { place: '5th', shards: 1200 },
  { place: '6th', shards: 1125 },
  { place: '7th', shards: 1000 },
  { place: '8th', shards: 875 },
  { place: '9th', shards: 750 },
  { place: '10th', shards: 500 },
  { place: '11th–25th', shards: 250 },
];

export const EXP_SPLIT = [
  { label: 'Guild EXP', pct: '5%' },
  { label: 'Conquest EXP', pct: '5%' },
  { label: 'Guild Mastery EXP', pct: '5%' },
];
