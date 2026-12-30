import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase-server';
import { verifySuperAdmin, isErrorResponse } from '@/lib/auth-helpers';
import { IdleMMOApi } from '@/lib/idlemmo-api';
import { nameKey } from '@/lib/item-catalog';
import { loadCatalogRefs, priceOne, runPriceSync, seedTrackedNames, supportsCheckedAt } from '@/lib/price-sync';
import type { PriceOverviewRow } from '@/lib/price-overview';
import { isMarketSource, loadManualPrices } from '@/lib/manual-prices';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const SUPER_ADMIN_USER_ID = '5f33bb41-86ab-4024-a1da-6a2fea5fb36b';

async function getApiKey(supabase: SupabaseClient) {
  const { data } = await supabase
    .from('user_api_keys')
    .select('api_key')
    .eq('user_id', SUPER_ADMIN_USER_ID)
    .single();
  return data?.api_key ?? null;
}

async function selectAll<T>(supabase: SupabaseClient, table: string, columns: string): Promise<{ rows: T[]; error: string | null }> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select(columns).range(from, from + 999);
    if (error) return { rows, error: error.message };
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) break;
  }
  return { rows, error: null };
}

interface CacheRow { item_name: string; item_id: string | null; price: number; price_source: string | null; cached_at: string; last_checked_at?: string | null }
interface ItemRow {
  hashed_id: string; name: string; name_key: string; image_url: string | null; type: string | null; category: string | null;
  quality: string | null; is_tradeable: boolean | null; tags: string[]; tradable_hashed_id: string | null; vendor_price: number | null;
}

// GET /api/price-cache — price overview: every catalog item + price rows the catalog doesn't know
export async function GET(req: NextRequest) {
  const auth = await verifySuperAdmin(req);
  if (isErrorResponse(auth)) return auth;
  const supabase = createAdminClient();

  const withChecked = await supportsCheckedAt(supabase);
  const [cache, items, manual] = await Promise.all([
    selectAll<CacheRow>(supabase, 'market_cache', `item_name, item_id, price, price_source, cached_at${withChecked ? ', last_checked_at' : ''}`),
    selectAll<ItemRow>(supabase, 'items', 'hashed_id, name, name_key, image_url, type, category, quality, is_tradeable, tags, tradable_hashed_id, vendor_price'),
    loadManualPrices(supabase),
  ]);
  if (cache.error) return NextResponse.json({ error: cache.error }, { status: 500 });

  const byId = new Map<string, CacheRow>();
  const byName = new Map<string, CacheRow>();
  for (const c of cache.rows) {
    if (c.item_id) byId.set(c.item_id, c);
    byName.set(nameKey(c.item_name), c);
  }
  const itemById = new Map(items.rows.map(i => [i.hashed_id, i]));
  const used = new Set<string>();
  const rows: PriceOverviewRow[] = [];

  for (const i of items.rows) {
    const untradable = i.is_tradeable === false;
    const own = untradable ? undefined : byId.get(i.hashed_id) ?? byName.get(i.name_key);
    if (own) used.add(own.item_name);
    const twin = untradable && i.tradable_hashed_id ? byId.get(i.tradable_hashed_id) : undefined;
    const found = own && own.price > 0 ? own : twin && twin.price > 0 ? twin : undefined;
    const man = manual.get(i.hashed_id) ?? null;
    // Manual beats a vendor fallback (e.g. untradable crystals with no market at all).
    const src = man && !isMarketSource(found?.price_source)
      ? { price: man, price_source: 'manual', cached_at: found?.cached_at ?? null }
      : found;
    rows.push({
      key: i.hashed_id,
      hashed_id: i.hashed_id,
      name: i.name,
      image_url: i.image_url,
      type: i.type,
      category: i.category,
      quality: i.quality,
      is_tradeable: i.is_tradeable,
      tags: i.tags ?? [],
      tradable_name: i.tradable_hashed_id ? itemById.get(i.tradable_hashed_id)?.name ?? null : null,
      vendor_price: i.vendor_price,
      cache_name: own?.item_name ?? null,
      price: src?.price ?? null,
      price_source: src?.price_source ?? null,
      priced_at: src ? src.cached_at : null,
      checked_at: own?.last_checked_at ?? null,
      via_tradable: !own && !!found && src === found,
      manual_price: man,
    });
  }
  // Price rows the catalog doesn't know (typos, renamed items, catalog not synced yet).
  for (const c of cache.rows) {
    if (used.has(c.item_name)) continue;
    rows.push({
      key: `cache:${c.item_name}`, hashed_id: null, name: c.item_name, image_url: null, type: null, category: null, quality: null,
      is_tradeable: null, tags: ['not-in-catalog'], tradable_name: null, vendor_price: null, cache_name: c.item_name,
      price: c.price > 0 ? c.price : null, price_source: c.price_source, priced_at: c.price > 0 ? c.cached_at : null,
      checked_at: c.last_checked_at ?? null, via_tradable: false, manual_price: null,
    });
  }

  return NextResponse.json({ rows, catalogMissing: !!items.error });
}

// POST /api/price-cache
//   { sync_all: true }        one budgeted pass, stalest first (~4 min); `partial` → run again to continue
//   { seed_potions: true }    add every name other features need (potions, gear, hunting, shard shop)
//   { item_name }             re-price one price row
//   { hashed_id }             track + price one catalog item now
export async function POST(req: NextRequest) {
  const auth = await verifySuperAdmin(req);
  if (isErrorResponse(auth)) return auth;

  const body = await req.json();
  const supabase = createAdminClient();
  const apiKey = await getApiKey(supabase);
  if (!apiKey) {
    return NextResponse.json({ error: 'No API key configured for super admin.' }, { status: 400 });
  }
  const api = new IdleMMOApi(apiKey);

  if (body.seed_potions) {
    const { count: before } = await supabase.from('market_cache').select('item_name', { count: 'exact', head: true });
    await seedTrackedNames(supabase);
    const { count: after } = await supabase.from('market_cache').select('item_name', { count: 'exact', head: true });
    return NextResponse.json({ seeded: (after ?? 0) - (before ?? 0), total: after ?? 0 });
  }

  if (body.sync_all) {
    try {
      return NextResponse.json(await runPriceSync(supabase, api, { budgetMs: 240_000 }));
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
  }

  if (body.item_name || body.hashed_id) {
    let item_name = body.item_name as string | undefined;
    const hashedId = (body.hashed_id as string | undefined) ?? null;
    if (hashedId) {
      const { data: item } = await supabase.from('items').select('name, name_key, is_tradeable').eq('hashed_id', hashedId).maybeSingle();
      if (!item) return NextResponse.json({ error: 'Unknown item' }, { status: 404 });
      if (item.is_tradeable === false) return NextResponse.json({ error: 'Untradable items have no market; price its tradable version.' }, { status: 400 });
      const { data: existing } = await supabase.from('market_cache').select('item_name').eq('item_id', hashedId).limit(1).maybeSingle();
      item_name = existing?.item_name ?? item.name_key;
    }
    try {
      const catalog = hashedId ? new Map() : await loadCatalogRefs(supabase);
      const r = await priceOne(supabase, api, catalog, item_name!, hashedId);
      if (r.price <= 0 && hashedId) {
        // Track it anyway so the daily sync keeps trying.
        await supabase.from('market_cache').upsert({ item_name, item_id: hashedId, price: 0, cached_at: new Date(0).toISOString() }, { onConflict: 'item_name', ignoreDuplicates: true });
      }
      return NextResponse.json({ updated: r.price > 0 ? 1 : 0, item_name, price: r.price, source: r.source, failed: r.price > 0 ? [] : [item_name] });
    } catch (err) {
      return NextResponse.json({ updated: 0, failed: [item_name], error: String(err) }, { status: 500 });
    }
  }

  return NextResponse.json({ error: 'Provide item_name, hashed_id, seed_potions or sync_all' }, { status: 400 });
}

// PUT /api/price-cache — { hashed_id, price: number | null, note? }: set or clear a manual price.
// Applied to the item's market_cache row right away unless that row has real sales/history.
export async function PUT(req: NextRequest) {
  const auth = await verifySuperAdmin(req);
  if (isErrorResponse(auth)) return auth;
  const body = await req.json();
  const hashedId = body.hashed_id as string | undefined;
  if (!hashedId) return NextResponse.json({ error: 'hashed_id required' }, { status: 400 });
  const price = body.price === null || body.price === '' ? null : Math.round(Number(body.price));
  if (price !== null && !(price > 0)) return NextResponse.json({ error: 'price must be > 0 or null' }, { status: 400 });

  const supabase = createAdminClient();
  const { data: item } = await supabase.from('items').select('name_key, vendor_price, is_tradeable').eq('hashed_id', hashedId).maybeSingle();
  if (!item) return NextResponse.json({ error: 'Unknown item' }, { status: 404 });

  if (price === null) {
    const { error } = await supabase.from('item_manual_prices').delete().eq('hashed_id', hashedId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    // Back to the vendor fallback until the next sync finds sales.
    await supabase.from('market_cache')
      .update({ price: item.vendor_price ?? 0, price_source: item.vendor_price ? 'vendor' : null })
      .eq('item_id', hashedId).eq('price_source', 'manual');
    return NextResponse.json({ cleared: true });
  }

  const { error } = await supabase.from('item_manual_prices').upsert({
    hashed_id: hashedId, price, note: typeof body.note === 'string' ? body.note.slice(0, 200) : null,
    set_by: auth.user.id, updated_at: new Date().toISOString(),
  }, { onConflict: 'hashed_id' });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  if (item.is_tradeable !== false) {
    const { data: rows } = await supabase.from('market_cache').select('item_name, price_source').eq('item_id', hashedId);
    const now = new Date().toISOString();
    if (!rows?.length) {
      await supabase.from('market_cache').upsert({ item_name: item.name_key, item_id: hashedId, price, price_source: 'manual', cached_at: now }, { onConflict: 'item_name' });
    } else {
      for (const r of rows.filter((x) => !isMarketSource(x.price_source))) {
        await supabase.from('market_cache').update({ price, price_source: 'manual', cached_at: now }).eq('item_name', r.item_name);
      }
    }
  }
  return NextResponse.json({ price });
}

// DELETE /api/price-cache — stop tracking one price row
export async function DELETE(req: NextRequest) {
  const auth = await verifySuperAdmin(req);
  if (isErrorResponse(auth)) return auth;

  const body = await req.json();
  if (!body.item_name) {
    return NextResponse.json({ error: 'item_name required' }, { status: 400 });
  }

  const supabase = createAdminClient();
  const { error } = await supabase
    .from('market_cache')
    .delete()
    .eq('item_name', body.item_name as string);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ deleted: true });
}
