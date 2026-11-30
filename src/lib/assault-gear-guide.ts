/**
 * Assault guide: "what gear do I actually need here?"
 *
 * Builds a reference assaulter (average stat levels + pet mastery of the active CL 80+ assaulters,
 * an Epic pet at L80, patted, the recommended potion preset, no class bonus, no slayer) and plans
 * the cheapest tier-1 gear for one assault zone:
 *   1. Primary: a weapon setup that kills every mob in the zone in 2 hits (the 3s/kill floor).
 *   2. Secondary: armor (and a shield where the hands allow) until accuracy and protection reach the
 *      same thresholds /combat recommends (75% hit chance, ≤ 100 damage taken per enemy hit).
 * Also plans a bow-only route, because a bow doubles as a hunting bow (hunt efficiency %).
 *
 * Prices are trusted market prices only (sales / history), tier 1. Unpriced items are never picked.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase-server';
import { loadRowCatalog, type RowCatalog } from '@/lib/assault-roster';
import { RECOMMENDED_PRESET_ID } from '@/lib/potion-rules';
import { withPotions } from '@/app/combat/potion-slots';
import {
  applyBuffs,
  buildCharacterStats,
  equipGear,
  gearCritChance,
  MAX_TIER,
  NO_BUFFS,
  tieredGearStats,
  ZERO_STATS,
  type GearItem,
  type GearSelection,
  type StatLevels,
} from '@/lib/combat/character-stats';
import { PET_STATS, calculatePetCombatStats } from '@/lib/combat/pet-data';
import {
  accuracyForHitChance,
  calcDamage,
  calcHitChance,
  findAPForHits,
  matchup,
  protectionForEnemyDamage,
  type FighterStats,
} from '@/lib/combat/formulas';
import { HUNTING_BOWS } from '@/lib/combat/hunting-gear';

/** Same defaults as the /combat breakpoints panel (RECOMMENDED_BP). */
export const GUIDE_TARGETS = { hitChance: 75, enemyDamage: 100 } as const;
const REF_PET_LEVEL = 80;
const REF_MIN_CL = 80;
const ARMOR_SLOTS = ['helmet', 'chestplate', 'gauntlets', 'greaves', 'boots'];
const WEAPON_SLOTS = new Set(['sword', 'bow', 'dagger', 'offhand_dagger']);

export interface GuideReference {
  sampleSize: number;
  combatLevel: number;
  stats: { strength: number; defence: number; speed: number; dexterity: number };
  petMastery: number;
  pet: { species: string; level: number; quality: string };
  preset: string | null;
  /** Fighter stats with no gear (pet + levels + potions). */
  base: { attackPower: number; accuracy: number; protection: number; critChance: number; critDamage: number };
}

export interface GuideItem {
  slot: string;
  name: string;
  quality: string;
  combat_level: number;
  price: number;
  attack_power: number;
  accuracy: number;
  protection: number;
  huntEff?: number;
}

export interface GuideLoadout {
  /** Every mob dies in 2 hits with this set. */
  twoHits: boolean;
  /** Hits this set was planned for: 2, or the best tier-1 gear can reach (3–5) when 2 is out of reach. */
  targetHits: number;
  /** Tier-1 gear (on this weapon) can reach the accuracy / protection threshold at all. */
  accuracyReachable: boolean;
  protectionReachable: boolean;
  /** Both thresholds reached. */
  thresholds: boolean;
  weapon: GuideItem[];
  armor: GuideItem[];
  weaponCost: number;
  armorCost: number;
  total: number;
  final: { attackPower: number; accuracy: number; protection: number; critDamage: number; worstHits: number | null; hitChance: number; enemyDamage: number };
  dist: { hits: number; count: number }[];
}

/** Buy one weapon and upgrade it until it 2-hits everything alone (upgrade cost not priced). */
export interface GuideUpgrade {
  slot: string;
  name: string;
  quality: string;
  combat_level: number;
  tier: number;
  /** Purchase price at tier 1 (×2 for a dagger pair). */
  price: number;
  pair: boolean;
}

export interface GuideThresholds {
  /** AP that 2-hits the hardest mob, at the cheapest loadout's accuracy and crit. */
  attackPower: number;
  accuracy: number;
  protection: number;
  hardest: { name: string; level: number; health: number };
  maxLevel: number;
}

export interface GuideZoneBuild {
  zone: string;
  enemies: number;
  levelMin: number;
  levelMax: number;
  reference: GuideReference;
  thresholds: GuideThresholds;
  cheapest: GuideLoadout | null;
  bow: GuideLoadout | null;
  upgrades: GuideUpgrade[];
  /** Mythic gear worth upgrading: BiS 1 and BiS 2 (highest two combat levels) per slot. */
  mythicUpgradeable: { slot: string; names: string[] }[];
}

type Enemy = { id: number; name: string; level: number; health: number };

/** Average stat levels / pet mastery of the active CL 80+ assaulters (participation ≠ none). */
async function referenceProfile(supabase: SupabaseClient) {
  const { data } = await supabase.from('assault_roster').select('stats, skills, participation');
  const rows = (data ?? []).filter((r) => {
    const cl = (r.skills as Record<string, { level?: number }> | null)?.combat?.level ?? 0;
    return r.participation !== 'none' && cl >= REF_MIN_CL;
  });
  const avg = (f: (r: (typeof rows)[number]) => number) =>
    rows.length ? Math.round(rows.reduce((t, r) => t + f(r), 0) / rows.length) : 0;
  const st = (r: (typeof rows)[number], k: keyof StatLevels) => (r.stats as StatLevels | null)?.[k]?.level ?? 0;
  const sk = (r: (typeof rows)[number], k: string) => (r.skills as Record<string, { level?: number }> | null)?.[k]?.level ?? 0;
  return {
    sampleSize: rows.length,
    combatLevel: avg((r) => sk(r, 'combat')) || 95,
    stats: {
      strength: avg((r) => st(r, 'strength')) || 85,
      defence: avg((r) => st(r, 'defence')) || 85,
      speed: avg((r) => st(r, 'speed')) || 80,
      dexterity: avg((r) => st(r, 'dexterity')) || 85,
    },
    petMastery: avg((r) => sk(r, 'pet-mastery')) || 80,
  };
}

/** A typical Epic battle pet: the median Epic species by AP + accuracy at L80. */
function referenceEpic(mastery: number): string {
  const epics = Object.values(PET_STATS)
    .filter((p) => p.quality === 'Epic')
    .map((p) => {
      const s = calculatePetCombatStats(p.name, REF_PET_LEVEL, mastery, true, 0);
      return { name: p.name, score: (s?.attackPower ?? 0) + (s?.accuracy ?? 0) };
    })
    .sort((a, b) => a.score - b.score);
  return epics[Math.floor(epics.length / 2)]?.name ?? 'Vulpina';
}

export async function buildGuideGear(
  zoneName: string,
  supabase: SupabaseClient = createAdminClient(),
  catalog?: RowCatalog
): Promise<GuideZoneBuild | null> {
  const cat = catalog ?? (await loadRowCatalog(supabase));
  const zone = cat.zones.find((z) => z.name.toLowerCase() === zoneName.toLowerCase());
  if (!zone) return null;
  const enemies: Enemy[] = cat.allEnemies.filter((e) => e.zone_id === zone.id);
  if (!enemies.length) return null;

  const prof = await referenceProfile(supabase);
  const species = referenceEpic(prof.petMastery);
  const preset = cat.presetRows.find((p) => p.id === RECOMMENDED_PRESET_ID) ?? null;
  const buffs = preset ? withPotions(NO_BUFFS, preset.combat_potion_ids ?? [], cat.potionById) : NO_BUFFS;
  const statLevels: StatLevels = {
    strength: { level: prof.stats.strength },
    defence: { level: prof.stats.defence },
    speed: { level: prof.stats.speed },
    dexterity: { level: prof.stats.dexterity },
  };

  const fighter = (gear: GearSelection[]): FighterStats => {
    const c = buildCharacterStats({
      stats: statLevels,
      skills: { combat: { level: prof.combatLevel } },
      characterClass: null,
      pet: { species, level: REF_PET_LEVEL, mastery: prof.petMastery, patted: true, evolution: 0 },
      gear,
      gearCatalog: cat.gearCatalog,
      manual: ZERO_STATS,
    });
    const b = applyBuffs(c, buffs);
    return { ...b, critChance: c.critChance.total, critDamage: c.critDamage.total, damageFlat: c.damageFlat.total };
  };
  const maxLevel = Math.max(...enemies.map((e) => e.level));

  // Thresholds (same targets as /combat), against the highest-level mob.
  const accNeed = accuracyForHitChance(GUIDE_TARGETS.hitChance, maxLevel);
  const protNeed = protectionForEnemyDamage(GUIDE_TARGETS.enemyDamage, maxLevel);
  const base = fighter([]);

  // Fast additive stats: gear stats are linear, so sum tier-N item stats onto the no-gear character.
  const baseChar = buildCharacterStats({
    stats: statLevels,
    skills: { combat: { level: prof.combatLevel } },
    characterClass: null,
    pet: { species, level: REF_PET_LEVEL, mastery: prof.petMastery, patted: true, evolution: 0 },
    gear: [],
    gearCatalog: cat.gearCatalog,
    manual: ZERO_STATS,
  });
  const statCache = new Map<string, ReturnType<typeof tieredGearStats>>();
  const statsOf = (g: GearSelection) => {
    const k = `${g.gear_item_id}:${g.tier}`;
    let v = statCache.get(k);
    if (!v) { v = tieredGearStats(cat.gearCatalog.get(g.gear_item_id) as GearItem, g.tier); statCache.set(k, v); }
    return v;
  };
  const fast = (set: GearSelection[]): FighterStats => {
    let ap = baseChar.attackPower, pr = baseChar.protection, ag = baseChar.agility, ac = baseChar.accuracy;
    let cc = baseChar.critChance.total, cd = baseChar.critDamage.total;
    for (const g of set) {
      const t = statsOf(g);
      ap += t.attackPower; pr += t.protection; ag += t.agility; ac += t.accuracy; cc += t.critChance; cd += t.critDamage;
    }
    const b = applyBuffs({ attackPower: ap, protection: pr, agility: ag, accuracy: ac }, buffs);
    return { ...b, critChance: cc, critDamage: cd, damageFlat: baseChar.damageFlat.total };
  };
  // Smooth "how far from N hits" (0 = every mob dies in N): missing expected damage per swing.
  const apGap = (f: FighterStats, target = 2) =>
    enemies.reduce((t, e) => {
      const per = (calcDamage(f.attackPower, f.critChance, f.critDamage, e.level, f.damageFlat) * calcHitChance(f.accuracy, e.level)) / 100;
      return t + Math.max(0, 1 - per / (e.health / target));
    }, 0);

  // Priced tier-1 items the reference can wear.
  const priced = Array.from(cat.gearCatalog.values())
    .filter((i) => i.combat_level <= prof.combatLevel)
    .map((i) => ({ item: i, price: cat.priceOf(i.name) ?? 0 }))
    .filter((x) => x.price > 0);
  const priceById = new Map(priced.map((x) => [x.item.id, x.price]));
  const ofSlot = (slot: string) => priced.filter((x) => x.item.slot === slot);
  const costOf = (set: GearSelection[]) => set.reduce((t, g) => t + (priceById.get(g.gear_item_id) ?? 0), 0);
  const sel = (slot: string, id: number, tier = 1): GearSelection => ({ slot, gear_item_id: id, tier });

  // Weapon setups: each sword / bow / dagger, and dagger pairs.
  const weaponSets = (bowOnly: boolean): GearSelection[][] => {
    const out: GearSelection[][] = ofSlot('bow').map((b) => [sel('bow', b.item.id)]);
    if (bowOnly) return out;
    for (const s of ofSlot('sword')) out.push([sel('sword', s.item.id)]);
    const daggers = ofSlot('dagger');
    for (let i = 0; i < daggers.length; i++) {
      out.push([sel('dagger', daggers[i].item.id)]);
      for (let j = i; j < daggers.length; j++) out.push([sel('dagger', daggers[i].item.id), sel('offhand_dagger', daggers[j].item.id)]);
    }
    return out;
  };
  const armorSlotsFor = (weapon: GearSelection[]) =>
    weapon.some((g) => g.slot === 'bow' || g.slot === 'offhand_dagger') ? ARMOR_SLOTS : [...ARMOR_SLOTS, 'shield'];

  /** Greedy armor on top of `start`: most `gap` removed per gold, finishing first; then drop what isn't needed. */
  const greedyArmor = (start: GearSelection[], slots: string[], gap: (set: GearSelection[]) => number) => {
    let set = [...start];
    let cur = gap(set);
    for (let step = 0; step < slots.length + 2 && cur > 1e-9; step++) {
      let best: { set: GearSelection[]; left: number; score: number; price: number } | null = null;
      for (const slot of slots) {
        const owned = set.find((g) => g.slot === slot);
        for (const { item, price } of ofSlot(slot)) {
          if (owned?.gear_item_id === item.id) continue;
          const next = equipGear(set, slot, item.id);
          const left = gap(next);
          if (left >= cur - 1e-9) continue;
          const extra = price - (owned ? priceById.get(owned.gear_item_id) ?? 0 : 0);
          const cost = Math.max(1, extra);
          const score = (left <= 1e-9 ? 1e20 / cost : 0) + (cur - left) / cost;
          if (!best || score > best.score || (score === best.score && cost < best.price)) best = { set: next, left, score, price: cost };
        }
      }
      if (!best) break;
      set = best.set;
      cur = best.left;
    }
    if (cur <= 1e-9) {
      for (const g of set.filter((x) => !WEAPON_SLOTS.has(x.slot)).sort((a, b) => (priceById.get(b.gear_item_id) ?? 0) - (priceById.get(a.gear_item_id) ?? 0))) {
        const without = equipGear(set, g.slot, null);
        if (gap(without) <= 1e-9) set = without;
      }
    }
    return { set, left: cur };
  };

  /** Cheapest weapon (+ armor only if the weapon can't do it alone) that kills every mob in `target` hits. */
  const planHits = (bowOnly: boolean, target: number): GearSelection[] | null => {
    const sets = weaponSets(bowOnly).map((w) => ({ w, cost: costOf(w) })).sort((a, b) => a.cost - b.cost);
    let best: { set: GearSelection[]; cost: number } | null = null;
    for (const { w, cost } of sets) {
      if (best && cost >= best.cost) break;
      if (apGap(fast(w), target) <= 1e-9) { best = { set: w, cost }; continue; }
      const r = greedyArmor(w, armorSlotsFor(w), (s) => apGap(fast(s), target));
      if (r.left <= 1e-9) {
        const c = costOf(r.set);
        if (!best || c < best.cost) best = { set: r.set, cost: c };
      }
    }
    return best?.set ?? null;
  };

  // Best accuracy / protection tier-1 armor could add (to tell a reachable threshold from a long-term one).
  const bestPossible = (weapon: GearSelection[], key: 'accuracy' | 'protection') => {
    let set = [...weapon];
    for (const slot of armorSlotsFor(weapon)) {
      const top = ofSlot(slot).sort((a, b) => b.item[key] - a.item[key])[0];
      if (top) set = equipGear(set, slot, top.item.id);
    }
    return fast(set)[key];
  };

  const toItem = (g: GearSelection): GuideItem => {
    const it = cat.gearCatalog.get(g.gear_item_id) as GearItem;
    const hunt = it.slot === 'bow' ? HUNTING_BOWS.find((b) => b.name.toLowerCase() === it.name.toLowerCase()) : undefined;
    return {
      slot: g.slot,
      name: it.name,
      quality: it.quality,
      combat_level: it.combat_level,
      price: priceById.get(it.id) ?? 0,
      attack_power: it.attack_power,
      accuracy: it.accuracy,
      protection: it.protection,
      ...(hunt ? { huntEff: hunt.huntEff } : {}),
    };
  };

  const loadout = (bowOnly: boolean): GuideLoadout | null => {
    // 2 hits if tier-1 gear can do it; otherwise the cheapest set for the best hits it can reach.
    let target = 2;
    let set: GearSelection[] | null = null;
    for (; target <= 5 && !set; target++) set = planHits(bowOnly, target);
    target--;
    if (!set) return null;
    const weapon = set.filter((g) => WEAPON_SLOTS.has(g.slot));
    const accReach = bestPossible(weapon, 'accuracy') >= accNeed;
    const protReach = bestPossible(weapon, 'protection') >= protNeed;
    // Secondary: thresholds that tier-1 gear can reach, without losing the 2 hits.
    const gap = (s: GearSelection[]) => {
      const f = fast(s);
      return apGap(f, target) * 10
        + (accReach ? Math.max(0, accNeed - f.accuracy) / accNeed : 0)
        + (protReach ? Math.max(0, protNeed - f.protection) / protNeed : 0);
    };
    const full = greedyArmor(set, armorSlotsFor(weapon), gap).set;
    const f = fast(full);
    const hs = enemies.map((e) => matchup(f, { level: e.level, hp: e.health }).hits ?? 99);
    const counts = new Map<number, number>();
    for (const h of hs) counts.set(h, (counts.get(h) ?? 0) + 1);
    const w = full.filter((g) => WEAPON_SLOTS.has(g.slot)).map(toItem);
    const a = full.filter((g) => !WEAPON_SLOTS.has(g.slot)).map(toItem);
    const weaponCost = w.reduce((t, x) => t + x.price, 0);
    const armorCost = a.reduce((t, x) => t + x.price, 0);
    const worst = Math.max(...hs);
    return {
      twoHits: target === 2,
      targetHits: target,
      accuracyReachable: accReach,
      protectionReachable: protReach,
      thresholds: f.accuracy >= accNeed && f.protection >= protNeed,
      weapon: w,
      armor: a,
      weaponCost,
      armorCost,
      total: weaponCost + armorCost,
      final: {
        attackPower: f.attackPower,
        accuracy: f.accuracy,
        protection: f.protection,
        critDamage: f.critDamage,
        worstHits: worst >= 99 ? null : worst,
        hitChance: Math.round(calcHitChance(f.accuracy, maxLevel)),
        enemyDamage: matchup(f, { level: maxLevel, hp: 1 }).enemyDamage,
      },
      dist: Array.from(counts.entries()).sort((x, y) => x[0] - y[0]).map(([hits, count]) => ({ hits, count })),
    };
  };

  // Upgrade route: the cheapest weapon you can buy and upgrade until it 2-hits everything on its own.
  // Only legendaries and BiS 1–2 mythics (upgrading lower mythics wastes materials). Upgrade cost unknown.
  const mythicTop = new Set<number>();
  for (const slot of ['sword', 'bow', 'dagger']) {
    Array.from(cat.gearCatalog.values())
      .filter((i) => i.slot === slot && i.quality === 'mythic')
      .sort((a, b) => b.combat_level - a.combat_level)
      .slice(0, 2)
      .forEach((i) => mythicTop.add(i.id));
  }
  const upgrades: GuideUpgrade[] = [];
  for (const slot of ['bow', 'sword', 'dagger']) {
    let pick: GuideUpgrade | null = null;
    for (const { item, price } of ofSlot(slot)) {
      if (item.quality === 'mythic' && !mythicTop.has(item.id)) continue;
      const maxT = MAX_TIER[item.quality] ?? 1;
      for (let t = 1; t <= maxT; t++) {
        const set = slot === 'dagger'
          ? [sel('dagger', item.id, t), sel('offhand_dagger', item.id, t)]
          : [sel(slot, item.id, t)];
        if (apGap(fast(set)) > 1e-9) continue;
        const buy = slot === 'dagger' ? price * 2 : price;
        if (!pick || buy < pick.price || (buy === pick.price && t < pick.tier)) {
          pick = { slot, name: item.name, quality: item.quality, combat_level: item.combat_level, tier: t, price: buy, pair: slot === 'dagger' };
        }
        break;
      }
    }
    if (pick) upgrades.push(pick);
  }

  // AP needed for 2 hits on every mob, at the accuracy / crit of the cheapest loadout.
  const cheapest = loadout(false);
  const ref = cheapest ? fast([]) : base;
  const accAt = cheapest?.final.accuracy ?? ref.accuracy;
  const cdAt = cheapest?.final.critDamage ?? ref.critDamage;
  const ccAt = ref.critChance + (cheapest ? cheapest.weapon.reduce((t, i) => t + gearCritChance({ slot: i.slot === 'offhand_dagger' ? 'dagger' : i.slot, quality: i.quality, combat_level: i.combat_level }), 0) : 0);
  let apNeed = 0;
  let hardest = enemies[0];
  for (const e of enemies) {
    const need = findAPForHits(2, e.health, calcHitChance(accAt, e.level), ccAt, cdAt, e.level, base.damageFlat, 0, 1);
    if (need > apNeed) { apNeed = need; hardest = e; }
  }

  const mythicUpgradeable = ['sword', 'bow', 'dagger', 'shield', 'helmet', 'chestplate', 'gauntlets', 'greaves', 'boots']
    .map((slot) => ({
      slot,
      names: Array.from(cat.gearCatalog.values())
        .filter((i) => i.slot === slot && i.quality === 'mythic')
        .sort((a, b) => b.combat_level - a.combat_level)
        .slice(0, 2)
        .map((i) => i.name),
    }))
    .filter((x) => x.names.length);

  return {
    zone: zone.name,
    enemies: enemies.length,
    levelMin: zone.minLevel,
    levelMax: zone.maxLevel,
    reference: {
      ...prof,
      pet: { species, level: REF_PET_LEVEL, quality: 'Epic' },
      preset: preset?.label ?? null,
      base: { attackPower: base.attackPower, accuracy: base.accuracy, protection: base.protection, critChance: base.critChance, critDamage: base.critDamage },
    },
    thresholds: {
      attackPower: apNeed,
      accuracy: accNeed,
      protection: protNeed,
      hardest: { name: hardest.name, level: hardest.level, health: hardest.health },
      maxLevel,
    },
    cheapest,
    bow: loadout(true),
    upgrades,
    mythicUpgradeable,
  };
}
