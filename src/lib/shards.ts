/**
 * Shards: what they are worth in gold and where they come from.
 *
 * Shard shop (Sapphire, in game 2026-12-18): two things you can turn into gold —
 *   300,000 shards → Mythic pet (Orthrus / Lunark / Shardback), never on market, ~18M
 *    10,000 shards → Dragon Soulstone (DSS), live market price
 * Everything else in the shop is Untradable: worth something only if you'd buy the
 * tradable version anyway. Prices of those tradable versions are kept fresh by the
 * daily price-cache-sync cron (SHARD_SHOP_MARKET_NAMES).
 * Selling on the market loses 12% tax (×0.88). Using the item yourself is worth
 * what you'd otherwise pay for it (×1).
 */

import { EXP_REWARDS, KILL_REWARDS } from '@/lib/assault-plan-static';
import { MYTHIC_EGG_ESTIMATE } from '@/lib/combat/hunting-gear';
import { FEES } from '@/lib/market-fees';

/** Member market tax (non-members pay FEES.free.market). */
export const MARKET_TAX = FEES.member.market;

export interface ShardExchange {
  key: 'dss' | 'mythic_pet';
  label: string;
  shards: number;
  /** Default market price used until a live price or the viewer's own value is set. */
  defaultPrice: number;
  /** Item name for a live market lookup; null when the market API can't price it. */
  marketItem: string | null;
  note: string;
}

export const MYTHIC_SHOP_PETS = ['Orthrus', 'Lunark', 'Shardback'] as const;
export const RECOMMENDED_MYTHIC_PET: (typeof MYTHIC_SHOP_PETS)[number] = 'Shardback';

/** The two benchmarks: shop items that can be sold for gold. */
export const SHARD_EXCHANGES: ShardExchange[] = [
  {
    key: 'mythic_pet', label: 'Mythic pet', shards: 300_000, defaultPrice: MYTHIC_EGG_ESTIMATE, marketItem: null,
    note: `${MYTHIC_SHOP_PETS.join(' / ')} · ${RECOMMENDED_MYTHIC_PET} recommended · never on market, estimate`,
  },
  {
    key: 'dss', label: 'Dragon Soulstone', shards: 10_000, defaultPrice: 400_000, marketItem: 'Dragon Soulstone',
    note: 'Cash out every 10k shards',
  },
];

/** Untradable shard-shop items (shop order). `marketItem` = the tradable version on the market; null = none exists. */
export interface UntradableShopItem { label: string; shards: number; marketItem: string | null }
export const SHARD_SHOP_UNTRADABLE: UntradableShopItem[] = [
  { label: 'Starfire', shards: 6_000, marketItem: 'Starfire' },
  { label: 'Fortunium', shards: 4_000, marketItem: 'Fortunium' },
  { label: 'Potion of the Gods', shards: 2_500, marketItem: 'Potion of the Gods' },
  { label: "Sun's Light", shards: 2_500, marketItem: "Sun's Light" },
  { label: 'Potion of the Hunter', shards: 2_500, marketItem: 'Potion of the Hunter' },
  { label: 'Fallen Star Essence', shards: 2_700, marketItem: 'Fallen Star Essence' },
  { label: 'Divine Essence Crystal', shards: 1_500, marketItem: 'Divine Essence Crystal' },
  { label: 'Titans Essence', shards: 1_500, marketItem: 'Titans Essence' },
  { label: "Mjolnir's Essence Crystal", shards: 1_500, marketItem: "Mjolnir's Essence Crystal" },
  { label: 'Cosmic Barrier', shards: 1_500, marketItem: 'Cosmic Barrier' },
  { label: 'Primordial Timber Crystal', shards: 1_500, marketItem: 'Primordial Timber Crystal' },
  { label: 'Titanwood Crystal', shards: 1_500, marketItem: 'Titanwood Crystal' },
  { label: "Neptune's Soul", shards: 1_500, marketItem: "Neptune's Soul" },
  { label: 'Essence of a Kraken', shards: 1_500, marketItem: 'Essence of a Kraken' },
  { label: 'Simple Bottled Luck', shards: 1_500, marketItem: 'Simple Bottled Luck' },
  { label: 'Seekers Tonic', shards: 1_500, marketItem: 'Seekers Tonic' },
  { label: 'Omnipotent Might Essence', shards: 1_500, marketItem: 'Omnipotent Might Essence' },
  { label: 'Teleportation Stone', shards: 2_000, marketItem: 'Teleportation Stone' },
  { label: '100 Tokens', shards: 2_500, marketItem: null },
];

/** Lowercased market names the price cron keeps fresh (exact-name match only, so no wrong item gets priced). */
export const SHARD_SHOP_MARKET_NAMES: string[] = Array.from(new Set(
  [...SHARD_EXCHANGES, ...SHARD_SHOP_UNTRADABLE].flatMap(e => (e.marketItem ? [e.marketItem.toLowerCase()] : [])),
));

export function goldPerShard(price: number, shards: number, sell: boolean): number {
  return (price * (sell ? 1 - MARKET_TAX : 1)) / shards;
}

export type QuestRarity = 'Common' | 'Uncommon' | 'Rare' | 'Epic' | 'Legendary' | 'Mythic';
const RARITIES: QuestRarity[] = ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary', 'Mythic'];

export interface LocalRequest {
  title: string;
  rarity: QuestRarity | null;
  item: string;
  quantity: number;
  shards: number;
  reputation: number | null;
}

export interface OtherRegion {
  name: string;
  level: number | null;
  items: Array<{ name: string; quantity: number }>;
}

export interface ParsedPersonalQuests {
  region: string | null;
  shardBonusPct: number;
  reputationLevel: number | null;
  reputation: { current: number; needed: number } | null;
  local: LocalRequest[];
  others: OtherRegion[];
}

const isNum = (s?: string) => !!s && /^[\d,]+$/.test(s.replace(/\s+/g, ''));
const toNum = (s: string) => parseInt(s.replace(/[^\d]/g, ''), 10);

/**
 * Parse the daily quests panel (in-game sections: Local requests / Other regions):
 *   Eldoria / +0% Shards / Reputation level 0 / 0 / 20 / ... / Local requests
 *   Title / Rarity / Item / 0 / 79 / 6 / Shards / +10 reputation   (repeated)
 *   Other regions
 *   Region / Level / 0 / Item / qty / Item / qty ...                (repeated)
 */
export function parsePersonalQuests(text: string): ParsedPersonalQuests {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const out: ParsedPersonalQuests = {
    region: null, shardBonusPct: 0, reputationLevel: null, reputation: null, local: [], others: [],
  };

  const localAt = lines.findIndex(l => /^local requests$/i.test(l));
  const otherAt = lines.findIndex(l => /^other regions$/i.test(l));
  const headerEnd = localAt >= 0 ? localAt : otherAt >= 0 ? otherAt : lines.length;

  // Header
  for (let i = 0; i < headerEnd; i++) {
    const l = lines[i];
    const bonus = l.match(/^\+?(-?[\d.]+)%\s*shards?$/i);
    if (bonus) { out.shardBonusPct = parseFloat(bonus[1]); if (i > 0 && !out.region) out.region = lines[i - 1]; continue; }
    const rep = l.match(/^reputation level\s*(\d+)$/i);
    if (rep) {
      out.reputationLevel = toNum(rep[1]);
      const prog = lines[i + 1]?.match(/^([\d,]+)\s*\/\s*([\d,]+)$/);
      if (prog) out.reputation = { current: toNum(prog[1]), needed: toNum(prog[2]) };
    }
  }

  // Local requests
  if (localAt >= 0) {
    const end = otherAt > localAt ? otherAt : lines.length;
    let i = localAt + 1;
    while (i < end) {
      const title = lines[i];
      const rarity = RARITIES.find(r => r.toLowerCase() === lines[i + 1]?.toLowerCase()) ?? null;
      let j = i + (rarity ? 2 : 1);
      const item = lines[j];
      const prog = lines[j + 1]?.match(/^([\d,]+)\s*\/\s*([\d,]+)$/);
      if (!item || !prog) { i++; continue; }
      j += 2;
      let shards = 0;
      let reputation: number | null = null;
      if (isNum(lines[j]) && /^shards?$/i.test(lines[j + 1] ?? '')) { shards = toNum(lines[j]); j += 2; }
      const repLine = lines[j]?.match(/^\+?([\d,]+)\s*reputation$/i);
      if (repLine) { reputation = toNum(repLine[1]); j++; }
      out.local.push({ title, rarity, item: item.replace(/\d+[hHdDmMsS]+$/, '').trim(), quantity: toNum(prog[2]), shards, reputation });
      i = j;
    }
  }

  // Other regions
  if (otherAt >= 0) {
    let cur: OtherRegion | null = null;
    for (let i = otherAt + 1; i < lines.length; i++) {
      const l = lines[i];
      if (/^level$/i.test(l) && isNum(lines[i + 1])) {
        if (cur) cur.level = toNum(lines[i + 1]);
        i++;
        continue;
      }
      const lvlInline = l.match(/^level\s*([\d,]+)$/i);
      if (lvlInline) { if (cur) cur.level = toNum(lvlInline[1]); continue; }
      if (isNum(lines[i + 1]) && cur && !/^level$/i.test(lines[i + 2] ?? '')) {
        cur.items.push({ name: l, quantity: toNum(lines[i + 1]) });
        i++;
        continue;
      }
      cur = { name: l, level: null, items: [] };
      out.others.push(cur);
    }
    out.others = out.others.filter(r => r.items.length > 0);
  }

  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// Source data. All numbers from in-game screens the user pasted (2026-12-18)
// unless marked. docs/game-knowledge.md points here; keep both in sync.
// ─────────────────────────────────────────────────────────────────────────────

/** League rewards per member by final party rank (index 0 = #1 … 24 = #25), keyed by league length in weeks. */
export const LEAGUE_REWARDS: Record<1 | 2 | 3 | 4, number[]> = {
  1: [3200, 2500, 2000, 1500, 1300, 1200, 1000, 900, 800, 700, 600, 600, 600, 600, ...Array(11).fill(500)],
  2: [6300, 5000, 4000, 3000, 2500, 2300, 2000, 1800, 1500, 1300, 1200, 1200, 1100, 1100, ...Array(11).fill(1000)],
  3: [9400, 7500, 6000, 4500, 3800, 3400, 3000, 2700, 2300, 1900, 1800, 1800, 1700, 1600, ...Array(11).fill(1500)],
  4: [12500, 10000, 8000, 6000, 5000, 4500, 4000, 3500, 3000, 2500, 2400, 2300, 2200, 2100, ...Array(11).fill(2000)],
};
export const LEAGUE_PARTY_MAX = 4;
export const LEAGUE_PAID_RANKS = 25;

/** Daily login rewards: 50-day cycle that restarts. Day → shards. */
export const DAILY_REWARD_CYCLE_DAYS = 50;
export const DAILY_REWARD_SHARDS: { day: number; member: number; free: number }[] = [
  { day: 10, member: 100, free: 50 },
  { day: 21, member: 100, free: 50 },
  { day: 29, member: 200, free: 100 },
  { day: 33, member: 200, free: 100 },
  { day: 35, member: 200, free: 100 },
  { day: 39, member: 400, free: 200 },
  { day: 41, member: 200, free: 100 },
  { day: 44, member: 400, free: 250 },
  { day: 49, member: 1000, free: 250 },
];

/** Tavern: 5 daily tasks → 25 shards; 25 weekly tasks → 150 shards. */
/** Guild quests: shards EVERY member gets per quest (sum of 5 milestones), by rarity; own guild mastery adds up to +25%. In-game panel shows the guild total. Verified in-game 2026-12-18 (Common 1/1/2/4/4 = 12 at GM 100). */
export const GUILD_QUEST_SHARDS = { common: 10, uncommon: 20, rare: 35, epic: 50, maxMasteryBonus: 0.25 };

export const TAVERN = { dailyTasks: 5, dailyShards: 25, weeklyTasks: 25, weeklyShards: 150 };

/** Slayer contract kill milestones (cumulative kills → shards) by enemy level. Higher-level enemies pay more for fewer kills. */
export const SLAYER_CONTRACTS_PER_DAY = { personal: 3, party: 3, guild: 3 };
export const SLAYER_MILESTONES: { enemyLevel: number; kills: number[]; shards: number[] }[] = [
  { enemyLevel: 100, kills: [206, 410, 818, 1431, 2043], shards: [1, 2, 4, 6, 9] },
  { enemyLevel: 60, kills: [916, 1823, 3637, 6366, 9086], shards: [1, 1, 3, 5, 6] },
];

/** Forging Temper bar: shards for a FULL bar by forge level (from Dungeon Tracker forging-lessons.ts). ~24h of near-level materials fills it; claiming early pays 50–100%. */
export const TEMPER_SHARDS: [forgeLevel: number, shards: number][] = [[1, 5], [25, 12], [50, 25], [75, 50], [100, 100]];

/** Seasonal events: ~4 a year, 4,000 shards for completing one, plus an event quest (~500 shards for cheap items, est. ~500g). */
export const EVENT = { perYear: 4, shards: 4000, questShards: 500, questCostEstimate: 500 };

/** Main story (non-event) quests: one-time total over 104 quests; items in story-quest-items.ts. */
export const MAIN_STORY_SHARDS = 5375;

/** Conquest zone boards: rewards live in assault-plan-static (EXP_REWARDS / KILL_REWARDS). Season = 60 days. */
export const CONQUEST_SEASON_DAYS = 60;

/** Museum: 5 milestones per collection. Each pays tokens + shards once. */
export interface MuseumTrack { key: string; label: string; unit: string; need: number[]; tokens: number[]; shards: number[]; note?: string }
export const MUSEUM: MuseumTrack[] = [
  { key: 'skins', label: 'Skins', unit: 'skins', need: [10, 25, 50, 75, 120], tokens: [100, 200, 300, 400, 500], shards: [250, 1000, 2500, 5000, 15000] },
  { key: 'backgrounds', label: 'Backgrounds', unit: 'backgrounds', need: [5, 10, 15, 25, 40], tokens: [50, 100, 150, 200, 300], shards: [200, 400, 1000, 2500, 5000] },
  { key: 'crests', label: 'Crests', unit: 'crests', need: [3, 5, 10, 15, 25], tokens: [50, 100, 200, 400, 500], shards: [200, 400, 1000, 2500, 5000] },
  { key: 'pets', label: 'Pets', unit: 'pets', need: [5, 10, 15, 25, 35], tokens: [100, 200, 300, 400, 500], shards: [200, 500, 2500, 5000, 15000], note: 'Milestones 2–5 need Total Level 100 / 350 / 500 / 700' },
  { key: 'collectibles', label: 'Collectibles', unit: 'collectibles', need: [500, 5000, 15000, 50000, 150000], tokens: [100, 200, 300, 400, 500], shards: [200, 500, 2500, 5000, 15000] },
  { key: 'bestiary', label: 'Bestiary', unit: 'kills', need: [1000, 5000, 20000, 75000, 250000], tokens: [100, 200, 300, 400, 500], shards: [300, 500, 2500, 5000, 15000] },
];

const sum = (a: number[]) => a.reduce((s, n) => s + n, 0);
export const museumTotal = () => sum(MUSEUM.map(t => sum(t.shards)));
export const dailyRewardTotal = (member: boolean) => sum(DAILY_REWARD_SHARDS.map(d => (member ? d.member : d.free)));

// ── Overview ────────────────────────────────────────────────────────────────

export type Effort = 1 | 2 | 3;
export type GoldCost = 'free' | 'items' | 'gold';

export interface ShardSource {
  id: string;
  /** Section on /shards to link to (defaults to id). */
  anchor?: string;
  emoji: string;
  name: string;
  repeat: 'repeatable' | 'one-time';
  /** How it pays, in its own rhythm. */
  rhythm: string;
  /** Rough shards per week [low, high]; null when it can't be put per week (one-time / open-ended). */
  perWeek: [number, number] | null;
  /** One-time total (one-time sources). */
  total?: number;
  effort: Effort;
  gold: GoldCost;
  goldNote: string;
  needs: string;
}

const week = (perDay: number) => Math.round(perDay * 7);
const slayerMax = SLAYER_MILESTONES[0].shards.reduce((s, n) => s + n, 0);
const slayerLow = SLAYER_MILESTONES[1].shards.reduce((s, n) => s + n, 0);
const leagueWeekLow = LEAGUE_REWARDS[4][24] / 4;
const leagueWeekHigh = LEAGUE_REWARDS[4][0] / 4;
const seasonWeeks = CONQUEST_SEASON_DAYS / 7;

export const SHARD_SOURCES: ShardSource[] = [
  {
    id: 'leagues', emoji: '🏆', name: 'Leagues', repeat: 'repeatable',
    rhythm: `${LEAGUE_REWARDS[1][24].toLocaleString()}–${LEAGUE_REWARDS[4][0].toLocaleString()} per league (top 25 parties)`,
    perWeek: [leagueWeekLow, leagueWeekHigh], effort: 3, gold: 'free', goldNote: 'Potions optional',
    needs: `Party of up to ${LEAGUE_PARTY_MAX}, top 25 finish`,
  },
  {
    id: 'conquest', emoji: '⚔️', name: 'Conquest boards', repeat: 'repeatable',
    rhythm: '250–25,000 per zone per 60-day season (top 25)',
    perWeek: [Math.round(KILL_REWARDS[KILL_REWARDS.length - 1].shards / seasonWeeks), Math.round((EXP_REWARDS[0].shards + KILL_REWARDS[0].shards) / seasonWeeks)],
    effort: 3, gold: 'gold', goldNote: 'Potions, marks', needs: 'Assault guild (DE / DI)',
  },
  {
    id: 'slayer', emoji: '🗡️', name: 'Slayer contracts', repeat: 'repeatable',
    rhythm: `${slayerLow}–${slayerMax} per contract, 9 contracts a day`,
    perWeek: [week(slayerLow), week(slayerMax * 9)], effort: 3, gold: 'free', goldNote: 'You hunt anyway',
    needs: 'Slayer level for the enemy',
  },
  {
    id: 'forging', emoji: '🔨', name: 'Forging Temper bar', repeat: 'repeatable',
    rhythm: `${TEMPER_SHARDS[0][1]}–${TEMPER_SHARDS[TEMPER_SHARDS.length - 1][1]} per full bar (~1 day)`,
    perWeek: [week(TEMPER_SHARDS[0][1]), week(TEMPER_SHARDS[TEMPER_SHARDS.length - 1][1])], effort: 1, gold: 'items',
    goldNote: 'Forging materials', needs: 'Forge level (more = more shards)',
  },
  {
    id: 'daily-rewards', emoji: '📅', name: 'Daily login rewards', repeat: 'repeatable',
    rhythm: `${dailyRewardTotal(false).toLocaleString()} (free) / ${dailyRewardTotal(true).toLocaleString()} (member) per ${DAILY_REWARD_CYCLE_DAYS}-day cycle`,
    perWeek: [Math.round((dailyRewardTotal(false) / DAILY_REWARD_CYCLE_DAYS) * 7), Math.round((dailyRewardTotal(true) / DAILY_REWARD_CYCLE_DAYS) * 7)],
    effort: 1, gold: 'free', goldNote: '', needs: 'Log in daily; membership doubles it',
  },
  {
    id: 'tavern', emoji: '🍺', name: 'Tavern tasks', repeat: 'repeatable',
    rhythm: `${TAVERN.dailyShards}/day + ${TAVERN.weeklyShards}/week`,
    perWeek: [TAVERN.dailyShards * 7 + TAVERN.weeklyShards, TAVERN.dailyShards * 7 + TAVERN.weeklyShards],
    effort: 1, gold: 'free', goldNote: '', needs: '—',
  },
  {
    id: 'events', emoji: '🎉', name: 'Events', repeat: 'repeatable',
    rhythm: `${EVENT.shards.toLocaleString()} per event, ~${EVENT.perYear} a year`,
    perWeek: [Math.round((EVENT.shards * EVENT.perYear) / 52), Math.round((EVENT.shards * EVENT.perYear) / 52)],
    effort: 2, gold: 'free', goldNote: '', needs: 'Finish the event',
  },
  {
    id: 'event-quests', anchor: 'events', emoji: '📜', name: 'Event quests', repeat: 'repeatable',
    rhythm: `~${EVENT.questShards} per event for cheap items (~${EVENT.questCostEstimate}g)`,
    perWeek: [Math.round((EVENT.questShards * EVENT.perYear) / 52), Math.round((EVENT.questShards * EVENT.perYear) / 52)],
    effort: 1, gold: 'items', goldNote: `~${EVENT.questCostEstimate}g of items`, needs: 'During events',
  },
  {
    id: 'daily-quests', emoji: '🗺️', name: 'Daily quests', repeat: 'repeatable',
    rhythm: '6 (Common) / 15 (Uncommon) per quest at rep 0, 5 a day, more with reputation',
    perWeek: [week(27), week(5 * 15)], effort: 1, gold: 'items', goldNote: 'Items often cost more than the shards are worth',
    needs: '—',
  },
  {
    id: 'guild-quests', emoji: '🏰', name: 'Guild quests', repeat: 'repeatable',
    rhythm: `One quest a day; every member gets ${GUILD_QUEST_SHARDS.common}–${GUILD_QUEST_SHARDS.epic} shards (by rarity, +up to ${GUILD_QUEST_SHARDS.maxMasteryBonus * 100}% guild mastery)`,
    perWeek: [week(GUILD_QUEST_SHARDS.common), week(GUILD_QUEST_SHARDS.epic * (1 + GUILD_QUEST_SHARDS.maxMasteryBonus))], effort: 1, gold: 'items', goldNote: 'Members donate items', needs: 'Guild',
  },
  {
    id: 'dungeons', emoji: '🏚️', name: 'Dungeons', repeat: 'repeatable',
    rhythm: 'Fixed shards per run',
    perWeek: null, effort: 2, gold: 'gold', goldNote: 'Entry cost per run (loot pays some back)', needs: 'Dungeon level, setup',
  },
  {
    id: 'skins', emoji: '🎨', name: 'Duplicate skins', repeat: 'repeatable',
    rhythm: 'A few shards per duplicate',
    perWeek: null, effort: 1, gold: 'free', goldNote: '', needs: 'Skins come from daily rewards and events',
  },
  {
    id: 'museum', emoji: '🏛️', name: 'Museum', repeat: 'one-time',
    rhythm: '6 collections × 5 milestones', perWeek: null, total: museumTotal(),
    effort: 2, gold: 'free', goldNote: 'Comes with playing', needs: 'Collect skins, pets, kills, …',
  },
  {
    id: 'story', emoji: '📖', name: 'Main story', repeat: 'one-time',
    rhythm: '104 quests, 112 item types', perWeek: null, total: MAIN_STORY_SHARDS,
    effort: 2, gold: 'items', goldNote: 'Lots of items; most drop while playing', needs: 'Quest items',
  },
];
