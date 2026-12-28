import type { SupabaseClient } from '@supabase/supabase-js';
import { GEAR_TYPES } from '@/lib/gear-guide';
import type { IdleMMOApi, ItemPrice } from '@/lib/idlemmo-api';
import { HUNTING_MARKET_ITEMS } from '@/lib/combat/hunting-gear';
import { SHARD_SHOP_MARKET_NAMES } from '@/lib/shards';
import { nameKey } from '@/lib/item-catalog';

/**
 * Market price sync for market_cache. Shared by the daily cron (/api/cron/price-cache-sync) and
 * Admin → Price cache (/api/price-cache). `supabase` must be the service-role client.
 *
 * - Catalog items (items table) are priced by hashed id: one API call, never a fuzzy name match.
 *   Other names fall back to name search (exact for shard-shop names).
 * - Stalest first by last_checked_at, so a run cut short by the time budget is continued by the next.
 *   Failed lookups still get last_checked_at, so they don't block the front of the queue forever.
 */

const DEFAULT_CONCURRENCY = 8;
const DEFAULT_BUDGET_MS = 240_000;
const EXACT_NAMES = new Set(SHARD_SHOP_MARKET_NAMES);

export interface CatalogRef { id: string; vendor: number }

/** name_key → tradable catalog item (same-name twins: the tradable one). Empty if the items table is missing. */
export async function loadCatalogRefs(supabase: SupabaseClient): Promise<Map<string, CatalogRef>> {
  const catalog = new Map<string, CatalogRef>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('items')
      .select('hashed_id, name_key, vendor_price')
      .or('is_tradeable.is.null,is_tradeable.eq.true')
      .order('hashed_id')
      .range(from, from + 999);
    if (error || !data) break;
    data.forEach((c) => { if (!catalog.has(c.name_key)) catalog.set(c.name_key, { id: c.hashed_id, vendor: c.vendor_price ?? 0 }); });
    if (data.length < 1000) break;
  }
  return catalog;
}

/** Names other features need priced daily (potions, hunting gear, gear catalog, shard shop). Inserted with price 0 if missing. */
export async function seedTrackedNames(supabase: SupabaseClient): Promise<void> {
  const [{ data: combatPotions }, { data: xpPotions }, { data: gearNames }, { data: guideGear }] = await Promise.all([
    supabase.from('combat_potions').select('name, is_tradeable, hashed_item_id'),
    supabase.from('xp_potions').select('name, hashed_item_id'),
    supabase.from('gear_items').select('name'),
    // /guide/gear: every equipment item (all qualities) + upgrade stones / DSS for upgrade costs.
    supabase.from('items').select('name').in('type', [...GEAR_TYPES, 'UPGRADE_STONE']).or('is_tradeable.is.null,is_tradeable.eq.true'),
  ]);
  const names = [
    ...(combatPotions ?? []).filter((p) => p.is_tradeable && p.hashed_item_id).map((p) => p.name as string),
    ...(xpPotions ?? []).filter((p) => p.hashed_item_id).map((p) => p.name as string),
    ...HUNTING_MARKET_ITEMS,
    ...(gearNames ?? []).map((g) => g.name as string),
    ...(guideGear ?? []).map((g) => g.name as string),
    ...SHARD_SHOP_MARKET_NAMES,
  ];
  const rows = Array.from(new Set(names)).map((item_name) => ({ item_name, price: 0, cached_at: new Date(0).toISOString() }));
  for (let i = 0; i < rows.length; i += 500) {
    await supabase.from('market_cache').upsert(rows.slice(i, i + 500), { onConflict: 'item_name', ignoreDuplicates: true });
  }
}

/** market_cache.last_checked_at exists (database/price-overview.sql)? Checked once per process. */
let hasCheckedAt: boolean | null = null;
export async function supportsCheckedAt(supabase: SupabaseClient): Promise<boolean> {
  if (hasCheckedAt === null) {
    const { error } = await supabase.from('market_cache').select('last_checked_at').limit(1);
    hasCheckedAt = !error;
  }
  return hasCheckedAt;
}

/** Price one market_cache row and write it back (plus potion tables). */
export async function priceOne(
  supabase: SupabaseClient,
  api: IdleMMOApi,
  catalog: Map<string, CatalogRef>,
  item_name: string,
  hashedId?: string | null,
): Promise<ItemPrice & { byId: boolean }> {
  const known = hashedId ? { id: hashedId, vendor: 0 } : catalog.get(nameKey(item_name));
  const result = known
    ? await api.getItemPriceById(known.id, known.vendor)
    : await api.getItemPrice(item_name, { exact: EXACT_NAMES.has(nameKey(item_name)) });
  const now = new Date().toISOString();
  const checked = (await supportsCheckedAt(supabase)) ? { last_checked_at: now } : {};
  if (result.price > 0) {
    await supabase.from('market_cache').upsert({
      item_name,
      item_id: result.itemId ?? null,
      price: result.price,
      price_source: result.source,
      cached_at: now,
      ...checked,
    }, { onConflict: 'item_name' });
    await Promise.all([
      supabase.from('combat_potions').update({ market_price: result.price, avg_recent_sales: String(result.price), last_price_sync: now }).eq('name', item_name),
      supabase.from('xp_potions').update({ market_price: result.price, avg_recent_sales: String(result.price), last_price_sync: now }).eq('name', item_name),
    ]);
  } else if (checked.last_checked_at) {
    await supabase.from('market_cache').update(checked).eq('item_name', item_name);
  }
  return { ...result, byId: !!known };
}

export interface PriceSyncResult {
  total: number; processed: number; partial: boolean; updated: number; pricedByCatalogId: number; failed: string[]; tookMs: number;
}

/** One budgeted pass over market_cache, stalest first. */
export async function runPriceSync(
  supabase: SupabaseClient,
  api: IdleMMOApi,
  opts: { budgetMs?: number; concurrency?: number; seed?: boolean } = {},
): Promise<PriceSyncResult> {
  const startedAt = Date.now();
  const budget = opts.budgetMs ?? DEFAULT_BUDGET_MS;
  const concurrency = opts.concurrency ?? DEFAULT_CONCURRENCY;
  if (opts.seed !== false) await seedTrackedNames(supabase);

  const items: Array<{ item_name: string }> = [];
  const withChecked = await supportsCheckedAt(supabase);
  for (let from = 0; ; from += 1000) {
    let q = supabase.from('market_cache').select('item_name');
    if (withChecked) q = q.order('last_checked_at', { ascending: true, nullsFirst: true });
    const { data, error } = await q.order('cached_at', { ascending: true }).range(from, from + 999);
    if (error) throw new Error(error.message);
    items.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const catalog = await loadCatalogRefs(supabase);

  let updated = 0;
  let byId = 0;
  let processed = 0;
  const failed: string[] = [];
  for (let i = 0; i < items.length; i += concurrency) {
    if (Date.now() - startedAt > budget) break;
    const batch = items.slice(i, i + concurrency);
    await Promise.all(batch.map(async ({ item_name }) => {
      try {
        const r = await priceOne(supabase, api, catalog, item_name);
        if (r.byId) byId++;
        if (r.price > 0) updated++; else failed.push(item_name);
      } catch {
        failed.push(item_name);
      }
    }));
    processed += batch.length;
  }

  return {
    total: items.length, processed, partial: processed < items.length, updated,
    pricedByCatalogId: byId, failed, tookMs: Date.now() - startedAt,
  };
}
