// Gear deep dive (/guide/gear): item data shape, tier maths, requirement checks and the
// "what is this worth in my build" model. Pure (client + server). Combat maths come from
// src/lib/combat/formulas.ts so the guide agrees with /combat.
//
// Item data: `items` catalog (src/lib/item-catalog-sync.ts) — stats, tier_modifiers,
// requirements and upgrade_requirements from /item/{id}/inspect, priced via `items_priced`.

import { calcDamage, calcEnemyDamage, calcEnemyHitChance, calcHitChance, estimateHP, hitsToKill, secondsPerKill, type FighterStats } from '@/lib/combat/formulas';
import { HAND_SLOT_CONFLICTS, HAND_SETUPS, type HandSetupKey } from '@/lib/combat/character-stats';
import { HUNTING_BOWS } from '@/lib/combat/hunting-gear';

/** API item type → gear slot (catalog slot names, same as gear_items.slot). */
export const GEAR_TYPE_SLOT: Record<string, string> = {
  SWORD: 'sword', DAGGER: 'dagger', BOW: 'bow', SHIELD: 'shield',
  HELMET: 'helmet', CHESTPLATE: 'chestplate', GAUNTLETS: 'gauntlets', GREAVES: 'greaves', BOOTS: 'boots',
};
export const GEAR_TYPES = Object.keys(GEAR_TYPE_SLOT);

/** Slot order on the page, with the selection slots each catalog slot can fill. */
export const GUIDE_SLOTS = [
  { slot: 'sword', label: 'Sword', emoji: '🗡️', hands: true },
  { slot: 'dagger', label: 'Dagger', emoji: '🔪', hands: true },
  { slot: 'bow', label: 'Bow', emoji: '🏹', hands: true },
  { slot: 'shield', label: 'Shield', emoji: '🛡️', hands: true },
  { slot: 'helmet', label: 'Helmet', emoji: '⛑️', hands: false },
  { slot: 'chestplate', label: 'Chestplate', emoji: '🥋', hands: false },
  { slot: 'gauntlets', label: 'Gauntlets', emoji: '🧤', hands: false },
  { slot: 'greaves', label: 'Greaves', emoji: '👖', hands: false },
  { slot: 'boots', label: 'Boots', emoji: '🥾', hands: false },
] as const;

/** In-game quality order and colours (docs/game-knowledge.md → Items). */
export const QUALITIES = ['STANDARD', 'REFINED', 'PREMIUM', 'EPIC', 'LEGENDARY', 'MYTHIC'] as const;
export const QUALITY_TEXT: Record<string, string> = {
  STANDARD: 'text-zinc-400', REFINED: 'text-sky-500', PREMIUM: 'text-green-500',
  EPIC: 'text-purple-500', LEGENDARY: 'text-yellow-500', MYTHIC: 'text-red-500',
  EVENT: 'text-pink-400',
};
export const QUALITY_RING: Record<string, string> = {
  STANDARD: 'border-zinc-500/40', REFINED: 'border-sky-500/50', PREMIUM: 'border-green-500/50',
  EPIC: 'border-purple-500/50', LEGENDARY: 'border-yellow-500/60', MYTHIC: 'border-red-500/60',
  EVENT: 'border-pink-400/60', // event pets
};
export const isEndgame = (q: string) => q === 'LEGENDARY' || q === 'MYTHIC';

export interface GearStats {
  attackPower: number;
  protection: number;
  agility: number;
  accuracy: number;
  critChance: number;
  critDamage: number;
  movementSpeed: number;
}
export const ZERO_GEAR: GearStats = { attackPower: 0, protection: 0, agility: 0, accuracy: 0, critChance: 0, critDamage: 0, movementSpeed: 0 };

/** API stat key → ours. */
const STAT_KEY: Record<string, keyof GearStats> = {
  attack_power: 'attackPower', protection: 'protection', agility: 'agility', accuracy: 'accuracy',
  critical_chance: 'critChance', critical_damage: 'critDamage', movement_speed: 'movementSpeed',
};
export const STAT_LABEL: Record<keyof GearStats, string> = {
  attackPower: 'AP', protection: 'Prot', agility: 'Agi', accuracy: 'Acc', critChance: 'Crit %', critDamage: 'Crit dmg', movementSpeed: 'Move',
};

/** Row as /api/guide/gear sends it. */
export interface GuideGearRaw {
  hashed_id: string;
  name: string;
  type: string;
  quality: string;
  image_url: string | null;
  vendor_price: number | null;
  market_price: number | null;
  market_price_source: string | null;
  max_tier: number | null;
  details: {
    stats?: Record<string, number> | null;
    tier_modifiers?: Record<string, number> | null;
    requirements?: Record<string, number> | null;
    upgrade_requirements?: { hashed_item_id: string; item_name: string; quantity: number }[] | null;
  } | null;
}

export interface GuideGear {
  id: string;
  name: string;
  slot: string;
  quality: string;
  image: string | null;
  /** Buy price: sales → history → manual → vendor. Upgraded copies sell higher, so outliers happen. */
  price: number | null;
  /** 'vendor' = lowest possible value, shown with ⚠. */
  priceSource: 'sales' | 'history' | 'manual' | 'vendor';
  maxTier: number;
  stats: GearStats;
  perTier: GearStats;
  req: { combat: number; stat: string | null; level: number };
  upgrade: { id: string; name: string; qty: number }[];
  /** Hunt efficiency % (bows; fixed, tier doesn't change it). */
  huntEff: number;
}

const toStats = (o: Record<string, number> | null | undefined): GearStats => {
  const s = { ...ZERO_GEAR };
  for (const [k, v] of Object.entries(o ?? {})) if (STAT_KEY[k]) s[STAT_KEY[k]] = Number(v) || 0;
  return s;
};

const BOW_HUNT = new Map(HUNTING_BOWS.map((b) => [b.name, b.huntEff]));

export function toGuideGear(r: GuideGearRaw): GuideGear | null {
  const slot = GEAR_TYPE_SLOT[r.type];
  if (!slot) return null;
  const d = r.details ?? {};
  const req = d.requirements ?? {};
  const stat = Object.keys(req).find((k) => k !== 'combat') ?? null;
  return {
    id: r.hashed_id,
    name: r.name,
    slot,
    quality: r.quality,
    image: r.image_url,
    price: r.market_price ?? r.vendor_price,
    priceSource: r.market_price_source === 'sales' || r.market_price_source === 'history' || r.market_price_source === 'manual' ? r.market_price_source : 'vendor',
    maxTier: r.max_tier ?? 1,
    stats: toStats(d.stats),
    perTier: toStats(d.tier_modifiers),
    req: { combat: req.combat ?? 0, stat, level: stat ? req[stat] : 0 },
    upgrade: (d.upgrade_requirements ?? []).map((u) => ({ id: u.hashed_item_id, name: u.item_name, qty: u.quantity })),
    huntEff: BOW_HUNT.get(r.name) ?? 0,
  };
}

/** Stats at a tier. T1 = base; each upgrade adds the tier modifiers. Crit chance never scales. */
export function gearAtTier(g: GuideGear, tier: number): GearStats {
  const u = Math.max(0, Math.min(tier, g.maxTier) - 1);
  const out = { ...g.stats };
  for (const k of Object.keys(out) as (keyof GearStats)[]) if (k !== 'critChance') out[k] += g.perTier[k] * u;
  return out;
}

export function addGear(a: GearStats, b: GearStats): GearStats {
  const out = { ...a };
  for (const k of Object.keys(out) as (keyof GearStats)[]) out[k] += b[k];
  return out;
}

/** Gold to upgrade from T1 to `tier`. Null when a needed stone has no price. */
export function upgradeCost(g: GuideGear, tier: number, prices: Record<string, number | null>): number | null {
  const steps = Math.max(0, Math.min(tier, g.maxTier) - 1);
  if (!steps) return 0;
  let per = 0;
  for (const u of g.upgrade) {
    const p = prices[u.id];
    if (p == null) return null;
    per += p * u.qty;
  }
  return per * steps;
}

/** Total items used to upgrade from T1 to `tier`, by item. */
export function upgradeMaterials(g: GuideGear, tier: number) {
  const steps = Math.max(0, Math.min(tier, g.maxTier) - 1);
  return g.upgrade.map((u) => ({ ...u, total: u.qty * steps }));
}

/* ─── Requirements ─── */

export interface CharLevels {
  combat: number;
  strength: number;
  defence: number;
  speed: number;
  dexterity: number;
}
export const STAT_SHORT: Record<string, string> = { strength: 'STR', defence: 'DEF', dexterity: 'DEX', speed: 'SPD', combat: 'CL' };

export function meetsReq(g: GuideGear, lv: CharLevels | null) {
  if (!lv) return { combat: null, stat: null, ok: null } as const;
  const combat = lv.combat >= g.req.combat;
  const stat = g.req.stat ? (lv[g.req.stat as keyof CharLevels] ?? 0) >= g.req.level : true;
  return { combat, stat, ok: combat && stat };
}

/* ─── Targets ─── */

/** One enemy to fight: real zone enemies carry their API HP; scaled levels use estimateHP. */
export interface Foe {
  level: number;
  hp: number;
  name?: string;
}
export interface ZoneEnemy {
  zone_id: number;
  zone_name: string;
  name: string;
  level: number;
  health: number;
}
export type Target =
  | { kind: 'zone'; zoneId: number }
  | { kind: 'range'; from: number; to: number }
  | { kind: 'level'; level: number };

/** Levels sampled in a range (every 5, ends included) — enough to catch every breakpoint flip that matters. */
export function rangeLevels(from: number, to: number): number[] {
  const lo = Math.max(1, Math.min(from, to));
  const hi = Math.min(200, Math.max(from, to));
  const out: number[] = [];
  for (let l = lo; l < hi; l += 5) out.push(l);
  out.push(hi);
  return out;
}

export function foesFor(t: Target, enemies: ZoneEnemy[]): Foe[] {
  if (t.kind === 'zone') return enemies.filter((e) => e.zone_id === t.zoneId).map((e) => ({ level: e.level, hp: e.health, name: e.name }));
  const levels = t.kind === 'level' ? [t.level] : rangeLevels(t.from, t.to);
  return levels.map((level) => ({ level, hp: estimateHP('Standard Mob', level) }));
}

export function targetLabel(t: Target, enemies: ZoneEnemy[]): string {
  if (t.kind === 'zone') {
    const z = enemies.filter((e) => e.zone_id === t.zoneId);
    if (!z.length) return 'zone';
    const lv = z.map((e) => e.level);
    return `${z[0].zone_name} (Lv ${Math.min(...lv)}–${Math.max(...lv)})`;
  }
  return t.kind === 'level' ? `enemy Lv ${t.level}` : `enemies Lv ${t.from}–${t.to}`;
}

/* ─── Value model ─── */

/** Seconds per kill when you can't kill at all (hit chance 0): counts as very slow, keeps averages finite. */
const NO_KILL_SECONDS = 60;

export interface Outcome {
  /** Expected damage per swing (damage × hit chance). Tie-break only: kill speed moves in hit breakpoints. */
  effDamage: number;
  hits: number | null;
  secondsPerKill: number | null;
  /** Expected damage taken per enemy swing (damage × hit chance). */
  takenPerSwing: number;
  /** Expected damage taken per kill: enemy swings ≈ your swings − 1. */
  takenPerKill: number;
}

export function outcome(f: FighterStats, level: number, hp = estimateHP('Standard Mob', level)): Outcome {
  const dmg = calcDamage(f.attackPower, f.critChance, f.critDamage, level, f.damageFlat);
  const hc = calcHitChance(f.accuracy, level);
  const hits = hitsToKill(hp, dmg, hc);
  const takenPerSwing = (calcEnemyDamage(f.protection, level) * calcEnemyHitChance(f.agility, level)) / 100;
  return {
    effDamage: (dmg * hc) / 100,
    hits,
    secondsPerKill: hits ? secondsPerKill(hits) : null,
    takenPerSwing,
    takenPerKill: hits ? Math.max(0, hits - 1) * takenPerSwing : takenPerSwing * 20,
  };
}

export interface Evaluation {
  /** Average seconds per kill over the foes (breakpoint based). */
  seconds: number;
  effDamage: number;
  takenPerKill: number;
  per: (Outcome & Foe)[];
}

export function evaluate(f: FighterStats, foes: Foe[]): Evaluation {
  const per = foes.map((x) => ({ ...x, ...outcome(f, x.level, x.hp) }));
  const n = Math.max(1, per.length);
  const avg = (fn: (o: (typeof per)[number]) => number) => per.reduce((s, o) => s + fn(o), 0) / n;
  return {
    seconds: avg((o) => o.secondsPerKill ?? NO_KILL_SECONDS),
    effDamage: avg((o) => o.effDamage),
    takenPerKill: avg((o) => o.takenPerKill),
    per,
  };
}

export function withGear(f: FighterStats, g: GearStats): FighterStats {
  return {
    ...f,
    attackPower: f.attackPower + g.attackPower,
    protection: f.protection + g.protection,
    agility: f.agility + g.agility,
    accuracy: f.accuracy + g.accuracy,
    critChance: f.critChance + g.critChance,
    critDamage: f.critDamage + g.critDamage,
  };
}

export interface Gain {
  /** % more kills per hour (breakpoints). */
  offence: number;
  /** % more damage per swing (smooth; shows progress toward the next breakpoint). */
  damage: number;
  /** % less damage taken per kill. */
  defence: number;
}

export function gainBetween(a: Evaluation, b: Evaluation): Gain {
  return {
    offence: b.seconds > 0 ? (a.seconds / b.seconds - 1) * 100 : 0,
    damage: a.effDamage > 0 ? (b.effDamage / a.effDamage - 1) * 100 : 0,
    defence: a.takenPerKill > 0 ? (1 - b.takenPerKill / a.takenPerKill) * 100 : 0,
  };
}

/** What adding `g` to `base` does against `foes`. */
export function gain(base: FighterStats, g: GearStats, foes: Foe[]): Gain {
  return gainBetween(evaluate(base, foes), evaluate(withGear(base, g), foes));
}

export const FOCUS = {
  offence: { label: 'Kill speed', off: 1, def: 0.25 },
  balanced: { label: 'Balanced', off: 1, def: 1 },
  defence: { label: 'Survival', off: 0.25, def: 1 },
} as const;
export type FocusKey = keyof typeof FOCUS;
/** Focus-weighted gain. Damage % counts a little so items between breakpoints still rank. */
export const score = (g: Gain, focus: FocusKey) => g.offence * FOCUS[focus].off + g.damage * 0.1 * FOCUS[focus].off + g.defence * FOCUS[focus].def;

/** What +N of each stat is worth in this build (the "stat weights" table). */
export const WEIGHT_STEPS: { key: keyof GearStats; step: number }[] = [
  { key: 'attackPower', step: 10 },
  { key: 'accuracy', step: 10 },
  { key: 'critDamage', step: 10 },
  { key: 'critChance', step: 1 },
  { key: 'protection', step: 10 },
  { key: 'agility', step: 10 },
];
export function statWeights(base: FighterStats, foes: Foe[]) {
  return WEIGHT_STEPS.map(({ key, step }) => ({ key, step, ...gain(base, { ...ZERO_GEAR, [key]: step }, foes) }));
}

/* ─── Which items are worth upgrading ─── */

/** Upgrade only the best few of a grade per slot (community rule, user 2026-12-28): BiS 1–2 Mythic, BiS 1–3 Legendary. */
export const UPGRADE_WORTHY_RANK: Record<string, number> = { MYTHIC: 2, LEGENDARY: 3 };

/** Rank of each item within its slot + grade (1 = best = highest combat requirement). */
export function bisRanks(items: GuideGear[]): Map<string, number> {
  const out = new Map<string, number>();
  const groups = new Map<string, GuideGear[]>();
  for (const g of items) {
    const k = `${g.slot}|${g.quality}`;
    groups.set(k, [...(groups.get(k) ?? []), g]);
  }
  for (const list of Array.from(groups.values())) {
    list.sort((a, b) => b.req.combat - a.req.combat || b.maxTier - a.maxTier || (b.price ?? 0) - (a.price ?? 0)).forEach((g, i) => out.set(g.id, i + 1));
  }
  return out;
}

export const upgradeWorthy = (g: GuideGear, ranks: Map<string, number>) => (ranks.get(g.id) ?? 99) <= (UPGRADE_WORTHY_RANK[g.quality] ?? 0);

export type TierMode = 'realistic' | 'base' | 'max';
export const TIER_MODES: { key: TierMode; label: string }[] = [
  { key: 'realistic', label: 'Realistic (BiS upgraded)' },
  { key: 'base', label: 'T1 (as bought)' },
  { key: 'max', label: 'All max tier' },
];
export function tierFor(g: GuideGear, mode: TierMode, ranks: Map<string, number>): number {
  if (mode === 'base') return 1;
  if (mode === 'max') return g.maxTier;
  return upgradeWorthy(g, ranks) ? g.maxTier : 1;
}

/* ─── Equipped gear (hashed ids) ─── */

export interface EquippedRef {
  slot: string; // selection slot (GEAR_SLOTS key)
  id: string; // items.hashed_id
  tier: number;
}

/** Gear left when `slot` is emptied, minus hand slots it can't be worn with (what a candidate replaces). */
export function gearWithout(gear: EquippedRef[], slot: string): EquippedRef[] {
  const drop = new Set([slot, ...(HAND_SLOT_CONFLICTS[slot] ?? [])]);
  return gear.filter((g) => !drop.has(g.slot));
}

export function sumGear(gear: EquippedRef[], byId: Map<string, GuideGear>): GearStats {
  let s = { ...ZERO_GEAR };
  for (const g of gear) {
    const it = byId.get(g.id);
    if (it) s = addGear(s, gearAtTier(it, g.tier));
  }
  return s;
}


/** Best item of a slot = highest combat requirement, then highest price. Optional filter (e.g. equippable). */
export function bestOf(items: GuideGear[], slot: string, filter?: (g: GuideGear) => boolean) {
  return items
    .filter((g) => g.slot === slot && (!filter || filter(g)))
    .sort((a, b) => b.req.combat - a.req.combat || QUALITIES.indexOf(b.quality as never) - QUALITIES.indexOf(a.quality as never) || (b.price ?? 0) - (a.price ?? 0))[0];
}

/** Items a hand setup uses (best of each, optionally equippable only). */
export function setupItems(key: HandSetupKey, items: GuideGear[], filter?: (g: GuideGear) => boolean) {
  const setup = HAND_SETUPS.find((s) => s.key === key)!;
  return setup.slots.map((sel) => {
    const slot = sel === 'offhand_dagger' ? 'dagger' : sel;
    return { sel, item: bestOf(items, slot, filter) };
  });
}

/** Reference build for signed-out / no-profile visitors, at a chosen combat level (stats = CL). */
export function referenceLevels(cl: number): CharLevels {
  return { combat: cl, strength: cl, defence: cl, speed: cl, dexterity: cl };
}
export const REFERENCE_PET = 'Vulpina';
export const referencePet = (cl: number) => ({ species: REFERENCE_PET, level: Math.max(1, Math.min(100, cl)), mastery: Math.min(100, cl), patted: false, evolution: 0 });

export const fmtGold = (n: number | null | undefined) => {
  if (n == null) return '—';
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k`;
  return String(Math.round(n));
};
export const fmtPct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(n !== 0 && Math.abs(n) < 1 ? 2 : 1)}%`;
