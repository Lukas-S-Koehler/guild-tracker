import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-server';
import { MEMBERSHIP_ITEM, TRADE_CURRENCIES } from '@/lib/market-fees';
import { isMarketSource } from '@/lib/manual-prices';

export const dynamic = 'force-dynamic';

export interface MarketItem {
  name: string;
  type: string | null;
  image: string | null;
  quality: string | null;
  price: number;
  vendor: number;
  source: string | null;
  at: string | null;
}

/** Item types that make poor trade currency (single-use, few buyers). */
const ILLIQUID_TYPES = new Set(['RECIPE']);

/**
 * GET /api/guide/market — live data for /guide/market (public page).
 * - membership: tradable 30 Days Membership Pack (items_priced: sales → history → manual → vendor)
 * - currencies: TRADE_CURRENCIES (DSS, membership)
 * - tradeItems: tradable items with a market price (sales/history) ≥ 100k, best market ÷ vendor ratio first (recipes excluded)
 */
export async function GET() {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from('items_priced')
    .select('name, type, image_url, quality, vendor_price, market_price, market_price_source, market_price_at, is_tradeable')
    .or('is_tradeable.is.null,is_tradeable.eq.true')
    .gte('market_price', 100_000)
    .gt('vendor_price', 0);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const items: MarketItem[] = (data ?? []).map((r) => ({
    name: r.name, type: r.type, image: r.image_url, quality: r.quality,
    price: Number(r.market_price), vendor: Number(r.vendor_price), source: r.market_price_source, at: r.market_price_at,
  }));
  const byName = (n: string) => items.find((i) => i.name.toLowerCase() === n.toLowerCase()) ?? null;
  const ratio = (i: MarketItem) => i.price / i.vendor;

  return NextResponse.json(
    {
      membership: byName(MEMBERSHIP_ITEM),
      currencies: TRADE_CURRENCIES.map(byName).filter(Boolean),
      tradeItems: items
        .filter((i) => isMarketSource(i.source) && !ILLIQUID_TYPES.has(i.type ?? '') && ratio(i) >= 2)
        .sort((a, b) => ratio(b) - ratio(a))
        .slice(0, 20),
    },
    { headers: { 'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=3600' } },
  );
}
