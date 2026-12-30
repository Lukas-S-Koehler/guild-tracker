import type { SupabaseClient } from '@supabase/supabase-js';
import { IdleMMOApi } from '@/lib/idlemmo-api';
import { manualPriceOf, withManual } from '@/lib/manual-prices';

const CACHE_HOURS = 24;

/**
 * Market price per item name (case-insensitive key = lowercased name).
 * Uses market_cache rows younger than 24h, fetches the rest from IdleMMO
 * and writes them back to the cache. Price 0 = not found / no market data.
 */
export async function priceItems(
  supabase: SupabaseClient,
  apiKey: string,
  names: string[],
  opts: { exact?: boolean } = {},
): Promise<Record<string, number>> {
  const keys = Array.from(new Set(names.map(n => n.toLowerCase())));
  const since = new Date(Date.now() - CACHE_HOURS * 3600_000).toISOString();

  const { data: cached } = await supabase
    .from('market_cache')
    .select('item_name, price')
    .in('item_name', keys)
    .gte('cached_at', since);

  const prices: Record<string, number> = {};
  cached?.forEach(c => { prices[c.item_name.toLowerCase()] = c.price; });

  const api = new IdleMMOApi(apiKey);
  for (const name of names) {
    const key = name.toLowerCase();
    if (prices[key] !== undefined) continue;
    // No sales/history → manual price beats the vendor fallback.
    const raw = await api.getItemPrice(name, opts);
    const result = withManual(raw, await manualPriceOf(supabase, raw.itemId));
    prices[key] = result.price;
    if (result.price > 0) {
      await supabase.from('market_cache').upsert({
        item_name: key,
        item_id: result.itemId,
        price: result.price,
        price_source: result.source,
        cached_at: new Date().toISOString(),
      }, { onConflict: 'item_name' });
    }
  }
  return prices;
}
