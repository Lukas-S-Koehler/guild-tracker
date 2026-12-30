import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Manual item prices (database/manual-prices.sql, Admin → System → Prices).
 * For items with no market data: a manual price beats the vendor fallback, never real sales.
 * Price order: sales → history → manual → vendor (vendor = lowest possible value, shown with ⚠).
 */

export type PriceSource = 'sales' | 'history' | 'manual' | 'vendor' | 'none';

/** Real market data (not a fallback). */
export const isMarketSource = (s: string | null | undefined) => s === 'sales' || s === 'history';

/** hashed_id → manual price. Empty when the table doesn't exist yet. */
export async function loadManualPrices(supabase: SupabaseClient): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('item_manual_prices').select('hashed_id, price').range(from, from + 999);
    if (error || !data) break;
    data.forEach((r) => out.set(r.hashed_id as string, Number(r.price)));
    if (data.length < 1000) break;
  }
  return out;
}

/** One item's manual price (null = none / table missing). */
export async function manualPriceOf(supabase: SupabaseClient, hashedId: string | null | undefined): Promise<number | null> {
  if (!hashedId) return null;
  const { data, error } = await supabase.from('item_manual_prices').select('price').eq('hashed_id', hashedId).maybeSingle();
  return error || !data ? null : Number(data.price);
}

/** Apply a manual price to an API result that has no real market data. */
export function withManual<T extends { price: number; source: string }>(r: T, manual: number | null | undefined): T {
  if (!manual || isMarketSource(r.source)) return r;
  return { ...r, price: manual, source: 'manual' };
}
