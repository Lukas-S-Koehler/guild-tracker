import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase-server';
import { verifyAuth, isErrorResponse } from '@/lib/auth-helpers';
import { getMemberApiKey } from '@/lib/member-api-key';
import { IdleMMOApi, type IdleMMODungeon } from '@/lib/idlemmo-api';
import { priceItems } from '@/lib/challenges/pricing';
import { SHARD_EXCHANGES, SHARD_SHOP_UNTRADABLE } from '@/lib/shards';
import { nameKey } from '@/lib/item-catalog';

export const dynamic = 'force-dynamic';

// Dungeon list barely changes; keep it per warm instance for an hour.
let dungeonCache: { at: number; dungeons: IdleMMODungeon[] } | null = null;
const DUNGEON_TTL = 3600_000;

/**
 * Shard-shop prices + dungeon shard rewards.
 * Benchmarks (DSS) are priced live (24h cache). Untradable items' tradable versions are only
 * read from market_cache, which the daily price-cache-sync cron keeps fresh, so the page never
 * waits on ~20 API lookups.
 */
export async function GET(req: NextRequest) {
  const authResult = await verifyAuth(req);
  if (isErrorResponse(authResult)) return authResult;
  const { guildId, user } = authResult;

  const supabase = createServerClient(req);
  const apiKey = await getMemberApiKey(supabase, user.id, guildId);
  if (!apiKey) {
    return NextResponse.json({ error: 'API key not configured. Go to Settings to add your IdleMMO API key.' }, { status: 400 });
  }

  const marketNames = SHARD_EXCHANGES.flatMap(e => (e.marketItem ? [e.marketItem] : []));
  const shopKeys = SHARD_SHOP_UNTRADABLE.map(e => nameKey(e.label));
  const fallbackNames = SHARD_SHOP_UNTRADABLE.flatMap(e => (e.marketItem ? [nameKey(e.marketItem)] : []));
  const [prices, catalogRows, cachedShop, dungeons] = await Promise.all([
    priceItems(supabase, apiKey, marketNames, { exact: true }).catch(() => ({} as Record<string, number>)),
    // Item catalog: untradable shop item → its tradable twin's price (items_priced view).
    supabase.from('items_priced').select('base_key, is_tradeable, market_price, market_price_at').in('base_key', shopKeys)
      .then(({ data, error }) => (error ? [] : data ?? [])),
    // Fallback until the catalog has the item: price of the tradable name in market_cache.
    supabase.from('market_cache').select('item_name, price, cached_at').in('item_name', fallbackNames)
      .then(({ data }) => data ?? []),
    (async () => {
      if (dungeonCache && Date.now() - dungeonCache.at < DUNGEON_TTL) return dungeonCache.dungeons;
      try {
        const list = await new IdleMMOApi(apiKey).getDungeons();
        dungeonCache = { at: Date.now(), dungeons: list };
        return list;
      } catch {
        return dungeonCache?.dungeons ?? [];
      }
    })(),
  ]);

  const exchangePrices: Record<string, number | null> = {};
  for (const e of SHARD_EXCHANGES) {
    const p = e.marketItem ? prices[e.marketItem.toLowerCase()] : undefined;
    exchangePrices[e.key] = p && p > 0 ? p : null;
  }

  // Keyed by nameKey(label). Prefer the untradable row (priced via its link), then any tradable row of the same base name.
  const shopPrices: Record<string, { price: number; at: string } | null> = {};
  for (const it of SHARD_SHOP_UNTRADABLE) {
    const key = nameKey(it.label);
    const rows = catalogRows.filter(r => r.base_key === key && r.market_price > 0)
      .sort((a, b) => Number(a.is_tradeable !== false) - Number(b.is_tradeable !== false));
    const cat = rows[0];
    const cached = it.marketItem ? cachedShop.find(r => r.item_name === nameKey(it.marketItem!)) : undefined;
    shopPrices[key] = cat ? { price: cat.market_price, at: cat.market_price_at }
      : cached && cached.price > 0 ? { price: cached.price, at: cached.cached_at } : null;
  }

  return NextResponse.json({
    exchangePrices,
    shopPrices,
    dungeons: dungeons
      .filter(d => d.shards > 0)
      .map(d => ({
        id: d.id,
        name: d.name,
        level: d.level_required,
        location: d.location?.name ?? null,
        cost: d.cost,
        shards: d.shards,
      })),
  });
}
