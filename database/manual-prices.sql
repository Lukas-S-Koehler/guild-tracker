-- ============================================================================
-- Manual item prices (Admin → System → Prices): for items with no or very few market
-- sales (rare mythics and recipes, mostly traded player-to-player to dodge market tax).
-- Price order everywhere: recent sales → market history → manual → vendor (vendor = lowest
-- possible value, flagged ⚠ in the UI).
-- Safe to re-run. Depends on: item-catalog.sql, price-overview.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS item_manual_prices (
  hashed_id TEXT PRIMARY KEY REFERENCES items(hashed_id) ON DELETE CASCADE,
  price BIGINT NOT NULL CHECK (price > 0),
  note TEXT,
  set_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE item_manual_prices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS item_manual_prices_read ON item_manual_prices;
CREATE POLICY item_manual_prices_read ON item_manual_prices FOR SELECT TO authenticated USING (true);
-- Writes: service role only (Admin API).

-- Price that applies to each item. A manual price beats a vendor fallback but never real sales.
-- Dropped + recreated: CREATE OR REPLACE can't change column types (market_cache types vary by DB age).
DROP VIEW IF EXISTS items_priced;
CREATE VIEW items_priced WITH (security_invoker = true) AS
SELECT
  i.*,
  t.name AS tradable_name,
  COALESCE(
    CASE WHEN own.price_source IN ('sales', 'history') THEN own.price END,
    man.price,
    CASE WHEN twin.price_source IN ('sales', 'history', 'manual') THEN twin.price END,
    twin_man.price,
    own.price,
    twin.price
  ) AS market_price,
  CASE
    WHEN own.price_source IN ('sales', 'history') THEN own.price_source
    WHEN man.price IS NOT NULL THEN 'manual'
    WHEN twin.price_source IN ('sales', 'history', 'manual') THEN twin.price_source
    WHEN twin_man.price IS NOT NULL THEN 'manual'
    WHEN own.price IS NOT NULL THEN own.price_source
    ELSE twin.price_source
  END AS market_price_source,
  COALESCE(own.cached_at, twin.cached_at) AS market_price_at,
  (own.price IS NULL AND man.price IS NULL AND (twin.price IS NOT NULL OR twin_man.price IS NOT NULL)) AS price_from_tradable,
  man.price AS manual_price
FROM items i
LEFT JOIN items t ON t.hashed_id = i.tradable_hashed_id
LEFT JOIN item_manual_prices man ON man.hashed_id = i.hashed_id
LEFT JOIN item_manual_prices twin_man ON twin_man.hashed_id = i.tradable_hashed_id
LEFT JOIN LATERAL (
  SELECT price, price_source, cached_at FROM market_cache m
  WHERE m.item_id = i.hashed_id AND m.price > 0 ORDER BY cached_at DESC LIMIT 1
) own ON i.is_tradeable IS DISTINCT FROM FALSE
LEFT JOIN LATERAL (
  SELECT price, price_source, cached_at FROM market_cache m
  WHERE m.item_id = i.tradable_hashed_id AND m.price > 0 ORDER BY cached_at DESC LIMIT 1
) twin ON TRUE;

GRANT SELECT ON items_priced TO authenticated;

-- Seed: prices entered in the Dungeon Tracker for items without market data (2026-12-28).
-- Tradable version first when a name has twins. Existing manual prices are kept.
INSERT INTO item_manual_prices (hashed_id, price, note)
SELECT DISTINCT ON (i.name_key) i.hashed_id, v.price, 'seed: dungeon tracker 2026-12-28'
FROM (VALUES
  ('aqua reaper recipe', 16500000), ('arcane crystal', 2500), ('arcane vial', 2500),
  ('archdemon recipe', 7200000), ('balthazar''s head', 5600000), ('balthazar''s head recipe', 5120000),
  ('bloodthirst', 5000000), ('colossus', 11000000), ('colossus recipe', 10640000),
  ('corruption', 80000000), ('corruption recipe', 79600000),
  ('dirella''s protection', 36000000), ('dirella''s protection recipe', 35640000),
  ('divinity', 50000000), ('divinity recipe', 48000000), ('dreadspike', 12600000), ('dreadspike recipe', 12240000),
  ('earth destroyer recipe', 14990000), ('eldritch crystal', 500), ('eldritch vial', 500),
  ('elemental crystal', 200), ('elemental vial', 200), ('everflame', 14000000), ('everflame recipe', 13700000),
  ('excalibur', 80000000), ('excalibur recipe', 78000000),
  ('fatebreaker footguards', 35300000), ('fatebreaker footguards recipe', 35000000),
  ('fists of fury', 18000000), ('fists of fury recipe', 17700000), ('floral crown', 3500000),
  ('forest reaver', 16000000), ('forest reaver recipe', 14500000), ('fortune', 35000000),
  ('gleaming crystal', 50), ('gleaming vial', 50), ('moonlance', 24500000), ('moonlance recipe', 24200000),
  ('nature''s grip', 8000000), ('nature''s grip recipe', 7700000), ('springtide token', 300),
  ('stormbringer greaves', 8000000), ('stormbringer greaves recipe', 7700000),
  ('stormbringer striders recipe', 11000000), ('tarnished crystal', 10), ('thunder', 7000000),
  ('twilight', 20000000), ('warfists recipe', 4000000), ('whisperstep greaves recipe', 2700000),
  ('whisperwind boots', 2600000), ('whisperwind boots recipe', 2300000), ('windrider harness', 15000000)
) AS v(name_key, price)
JOIN items i ON i.name_key = v.name_key
ORDER BY i.name_key, (i.is_tradeable IS DISTINCT FROM FALSE) DESC
ON CONFLICT (hashed_id) DO NOTHING;

-- Rows currently on a vendor fallback (or none) pick up the manual price right away.
UPDATE market_cache m SET price = man.price, price_source = 'manual', cached_at = NOW()
FROM item_manual_prices man
WHERE m.item_id = man.hashed_id AND (m.price_source IS NULL OR m.price_source IN ('vendor', 'manual') OR m.price <= 0);
