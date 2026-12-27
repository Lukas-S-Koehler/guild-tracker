/**
 * Item catalog (table `items`, migration database/item-catalog.sql).
 *
 * Pure helpers: name keys, category from the API `type`, tags, and untradable → tradable links.
 * The sync lives in /api/cron/item-catalog-sync; docs/game-knowledge.md § Items explains the data.
 *
 * Untradable twins come in two shapes:
 *   1. a separate name with a suffix: "Starfire (Untradable)" ↔ "Starfire"
 *   2. the same name, only `is_tradeable` differs (known after /inspect)
 * Both are linked by `base_key` (lowercased name without the suffix).
 */

import { SHARD_EXCHANGES, SHARD_SHOP_UNTRADABLE } from '@/lib/shards';

/** "(Untradable)", "(Untradeable)", "[Untradable]", "- Untradable", any case, at the end of the name. */
const UNTRADABLE_SUFFIX = /\s*(?:[([]\s*untrad(?:e)?able\s*[)\]]|-\s*untrad(?:e)?able)\s*$/i;

export const nameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
export const hasUntradableSuffix = (name: string) => UNTRADABLE_SUFFIX.test(name);
export const baseName = (name: string) => name.replace(UNTRADABLE_SUFFIX, '').trim();
export const baseKey = (name: string) => nameKey(baseName(name));

export type ItemCategory =
  | 'weapon' | 'armour' | 'tool'
  | 'potion' | 'food' | 'consumable'
  | 'material' | 'recipe' | 'chest' | 'pet' | 'cosmetic' | 'currency' | 'collectible' | 'event' | 'special' | 'other';

/**
 * Every API `type` seen in the full catalog (2026-12-18, 1,401 items, 44 types) → category.
 * New types fall back to word matching (CATEGORY_RULES) and show up in the sync's `unknownTypes`.
 */
export const TYPE_CATEGORY: Record<string, ItemCategory> = {
  SWORD: 'weapon', DAGGER: 'weapon', BOW: 'weapon',
  HELMET: 'armour', CHESTPLATE: 'armour', GREAVES: 'armour', BOOTS: 'armour', GAUNTLETS: 'armour', SHIELD: 'armour',
  PICKAXE: 'tool', FELLING_AXE: 'tool', FISHING_ROD: 'tool',
  POTION: 'potion',
  FOOD: 'food', CAKE: 'food', DRINK: 'food',
  // Bait is used up while fishing; stones/crystals/membership are used on something.
  BAIT: 'consumable', ESSENCE_CRYSTAL: 'consumable', UPGRADE_STONE: 'consumable', RESET_STONE: 'consumable',
  TELEPORTATION_STONE: 'consumable', NAMESTONE: 'consumable', METAMORPHITE: 'consumable', MEMBERSHIP: 'consumable',
  // Empty vials/crystals are crafting inputs for potions/essence crystals.
  ORE: 'material', METAL_BAR: 'material', LOG: 'material', FISH: 'material', GEMSTONE: 'material',
  CRAFTING_MATERIAL: 'material', CONSTRUCTION_MATERIAL: 'material', VIAL: 'material', EMPTY_CRYSTAL: 'material',
  RECIPE: 'recipe',
  CHEST: 'chest',
  PET_EGG: 'pet',
  SKIN: 'cosmetic',
  TOKEN: 'currency',
  COLLECTABLE: 'collectible', RELIC: 'collectible',
  // Seasonal campaign/event items, e.g. "Snowball (2023)".
  CAMPAIGN_ITEM: 'event',
  // Mixed bag (Festive Bauble, Vampire Cloak, The Looking Glass…).
  SPECIAL: 'special',
};

/**
 * Category from the raw API `type` (enum not documented to us). The type is split into words
 * ("PET_EGG" → pet, egg; "chestplate" stays one word) and the first rule with a matching word wins.
 * Raw `type` is stored too; unknown types land in 'other' and are listed in the sync's `unknownTypes`
 * so they can be added here.
 */
const CATEGORY_RULES: Array<[ItemCategory, string[]]> = [
  ['pet', ['pet', 'pets', 'egg']],
  ['recipe', ['recipe', 'blueprint', 'schematic', 'scroll']],
  ['material', ['empty']],
  ['armour', ['helmet', 'helm', 'chestplate', 'body', 'boots', 'gauntlets', 'gloves', 'greaves', 'leggings', 'shield', 'armour', 'armor', 'ring', 'amulet', 'necklace', 'bracelet', 'cape', 'belt']],
  ['tool', ['pickaxe', 'hatchet', 'felling', 'fishing', 'rod', 'tool', 'tools', 'sickle']],
  ['weapon', ['sword', 'dagger', 'bow', 'staff', 'wand', 'mace', 'spear', 'weapon', 'blade', 'scythe', 'axe', 'hammer']],
  ['chest', ['chest', 'box', 'crate', 'cache', 'pouch', 'bag', 'lootbox']],
  ['potion', ['potion', 'elixir', 'tonic', 'vial', 'flask', 'brew']],
  ['food', ['food', 'meal', 'cooked', 'cake', 'drink']],
  ['cosmetic', ['skin', 'background', 'crest', 'cosmetic', 'title', 'emote', 'frame']],
  ['currency', ['currency', 'gold', 'shard', 'shards', 'coin', 'token', 'tokens', 'mark', 'marks']],
  ['consumable', ['consumable', 'boost', 'booster', 'teleport', 'teleportation', 'membership', 'stone', 'essence', 'crystal']],
  ['collectible', ['collectible', 'collectable', 'trophy', 'relic']],
  ['event', ['campaign', 'event', 'seasonal']],
  ['material', ['ore', 'bar', 'log', 'logs', 'plank', 'wood', 'herb', 'leather', 'hide', 'cloth', 'gem', 'material', 'materials', 'ingredient', 'resource', 'metal', 'fragment', 'dust', 'fish', 'meat', 'crafting']],
];

export function categoryFor(type: string | null | undefined): ItemCategory {
  if (!type) return 'other';
  const exact = TYPE_CATEGORY[type.toUpperCase()];
  if (exact) return exact;
  const words = new Set(type.toLowerCase().split(/[^a-z]+/).filter(Boolean));
  return CATEGORY_RULES.find(([, ws]) => ws.some(w => words.has(w)))?.[0] ?? 'other';
}

/** Shard-shop items by base key → shard cost. */
export const SHARD_SHOP_COST: Map<string, number> = new Map([
  ...SHARD_SHOP_UNTRADABLE.map(i => [nameKey(i.label), i.shards] as const),
  ...SHARD_EXCHANGES.flatMap(e => (e.marketItem ? [[nameKey(e.marketItem), e.shards] as const] : [])),
]);

export interface CatalogItem {
  hashed_id: string;
  name: string;
  type: string | null;
  quality: string | null;
  is_tradeable: boolean | null;
  max_tier: number | null;
  vendor_price: number | null;
  sources: string[];
  details: { recipe?: unknown; effects?: unknown[] | null; stats?: Record<string, number> | null; chest_drops?: unknown[] | null } | null;
}

/** Untradable when the API says so, or (not inspected yet) when the name carries the suffix. */
export const isUntradable = (i: Pick<CatalogItem, 'name' | 'is_tradeable'>) =>
  i.is_tradeable === false || (i.is_tradeable === null && hasUntradableSuffix(i.name));

/**
 * Tags: stable lowercase strings for filtering (GIN index). Kinds:
 *   quality:<q>, category:<c>, tradable | untradable | tradable-unknown, has-untradable-twin, shard-shop,
 *   craftable, has-effects, has-stats, tiered, opens (chests), vendor-only (no market and vendor price).
 */
export function tagsFor(i: CatalogItem, opts: { hasUntradableTwin: boolean; category: ItemCategory }): string[] {
  const tags = new Set<string>();
  if (i.quality) tags.add(`quality:${i.quality.toLowerCase()}`);
  tags.add(`category:${opts.category}`);
  tags.add(isUntradable(i) ? 'untradable' : i.is_tradeable ? 'tradable' : 'tradable-unknown');
  if (opts.hasUntradableTwin) tags.add('has-untradable-twin');
  if (SHARD_SHOP_COST.has(baseKey(i.name))) tags.add('shard-shop');
  if (i.details?.recipe) tags.add('craftable');
  if (i.details?.effects?.length) tags.add('has-effects');
  if (i.details?.stats && Object.keys(i.details.stats).length) tags.add('has-stats');
  if ((i.max_tier ?? 0) > 0) tags.add('tiered');
  if (i.details?.chest_drops?.length) tags.add('opens');
  return Array.from(tags).sort();
}

/**
 * Untradable → tradable links. Group by base key; within a group the tradable item is the one
 * the API marks tradeable (or, before inspect, the one without the suffix). Several tradables in a
 * group (rare: same name, different items) → prefer the same type, then the same quality.
 */
export function linkTwins(items: CatalogItem[]): Map<string, string> {
  const groups = new Map<string, CatalogItem[]>();
  for (const i of items) {
    const k = baseKey(i.name);
    const g = groups.get(k);
    if (g) g.push(i); else groups.set(k, [i]);
  }
  const links = new Map<string, string>();
  for (const g of Array.from(groups.values())) {
    if (g.length < 2) continue;
    const tradables = g.filter(i => !isUntradable(i) && (i.is_tradeable === true || !hasUntradableSuffix(i.name)));
    if (!tradables.length) continue;
    for (const u of g.filter(isUntradable)) {
      const best = tradables.find(t => t.type === u.type && t.quality === u.quality)
        ?? tradables.find(t => t.type === u.type)
        ?? tradables[0];
      if (best.hashed_id !== u.hashed_id) links.set(u.hashed_id, best.hashed_id);
    }
  }
  return links;
}
