-- ============================================================================
-- Item catalog: every IdleMMO item, tagged, with untradable → tradable links.
-- Filled by POST /api/cron/item-catalog-sync (daily, resumable). Safe to re-run.
-- Depends on: market_cache
-- ============================================================================

CREATE TABLE IF NOT EXISTS items (
  hashed_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- lower(name): lookups by name
  name_key TEXT NOT NULL,
  -- lower(name) without "(Untradable)" etc.: links twins
  base_key TEXT NOT NULL,
  type TEXT,
  quality TEXT,
  -- our grouping of `type` (equipment / tool / consumable / material / …), see src/lib/item-catalog.ts
  category TEXT,
  description TEXT,
  image_url TEXT,
  vendor_price INT,
  -- null until inspected
  is_tradeable BOOLEAN,
  max_tier INT,
  -- untradable item → its tradable version (same base_key)
  tradable_hashed_id TEXT REFERENCES items(hashed_id) ON DELETE SET NULL,
  tags TEXT[] NOT NULL DEFAULT '{}',
  -- where we first/also saw it: search, enemy_loot, chest_drop, recipe
  sources TEXT[] NOT NULL DEFAULT '{}',
  -- stats, tier_modifiers, effects, recipe, chest_drops from /inspect (no where_to_find: big, changes)
  details JSONB,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  inspected_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_items_name_key ON items(name_key);
CREATE INDEX IF NOT EXISTS idx_items_base_key ON items(base_key);
CREATE INDEX IF NOT EXISTS idx_items_type ON items(type);
CREATE INDEX IF NOT EXISTS idx_items_category ON items(category);
CREATE INDEX IF NOT EXISTS idx_items_tags ON items USING GIN(tags);
CREATE INDEX IF NOT EXISTS idx_items_inspected ON items(inspected_at NULLS FIRST);

-- Sync cursor (discovery query/page, last full pass).
CREATE TABLE IF NOT EXISTS item_sync_state (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- market_cache: remember where a price came from (some older DBs lack it).
ALTER TABLE market_cache ADD COLUMN IF NOT EXISTS price_source TEXT;
CREATE INDEX IF NOT EXISTS idx_market_cache_item_id ON market_cache(item_id);

-- Every item with the price that applies to it: its own market price, or for an
-- untradable item the price of its tradable version.
CREATE OR REPLACE VIEW items_priced WITH (security_invoker = true) AS
SELECT
  i.*,
  t.name AS tradable_name,
  COALESCE(own.price, twin.price) AS market_price,
  COALESCE(own.price_source, twin.price_source) AS market_price_source,
  COALESCE(own.cached_at, twin.cached_at) AS market_price_at,
  (own.price IS NULL AND twin.price IS NOT NULL) AS price_from_tradable
FROM items i
LEFT JOIN items t ON t.hashed_id = i.tradable_hashed_id
LEFT JOIN LATERAL (
  SELECT price, price_source, cached_at FROM market_cache m
  WHERE m.item_id = i.hashed_id AND m.price > 0 ORDER BY cached_at DESC LIMIT 1
) own ON i.is_tradeable IS DISTINCT FROM FALSE
LEFT JOIN LATERAL (
  SELECT price, price_source, cached_at FROM market_cache m
  WHERE m.item_id = i.tradable_hashed_id AND m.price > 0 ORDER BY cached_at DESC LIMIT 1
) twin ON TRUE;

ALTER TABLE items ENABLE ROW LEVEL SECURITY;
ALTER TABLE item_sync_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS items_read ON items;
CREATE POLICY items_read ON items FOR SELECT TO authenticated USING (true);
-- item_sync_state: service role only (no policy).

GRANT SELECT ON items_priced TO authenticated;
