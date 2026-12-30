/** Row of the price overview (Admin → Price cache, GET /api/price-cache). */
export interface PriceOverviewRow {
  key: string;
  /** null = a price row the item catalog doesn't know. */
  hashed_id: string | null;
  name: string;
  image_url: string | null;
  type: string | null;
  category: string | null;
  quality: string | null;
  is_tradeable: boolean | null;
  tags: string[];
  /** Untradable item: name of its tradable twin. */
  tradable_name: string | null;
  vendor_price: number | null;
  /** market_cache row behind this item's own price (null = not tracked daily). */
  cache_name: string | null;
  price: number | null;
  price_source: string | null;
  priced_at: string | null;
  checked_at: string | null;
  /** Price comes from the tradable twin. */
  via_tradable: boolean;
  /** Admin-set price for items without market data (beats vendor, never real sales). */
  manual_price: number | null;
}

/** Quality order for sorting (API values, upper case). */
/** All API qualities in the 1,401-item catalog (2026-12-18), low → high. */
export const QUALITY_ORDER = ['STANDARD', 'REFINED', 'PREMIUM', 'EPIC', 'LEGENDARY', 'MYTHIC', 'UNIQUE'];
export const qualityRank = (q: string | null) => {
  const i = q ? QUALITY_ORDER.indexOf(q.toUpperCase()) : -1;
  return i < 0 ? QUALITY_ORDER.length : i;
};
