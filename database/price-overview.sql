-- ============================================================================
-- Price overview (Admin → Price cache): when each price row was last checked,
-- so failed lookups don't sit at the front of the stalest-first queue forever.
-- Safe to re-run. Depends on: market_cache, item-catalog.sql
-- ============================================================================

ALTER TABLE market_cache ADD COLUMN IF NOT EXISTS last_checked_at TIMESTAMPTZ;
UPDATE market_cache SET last_checked_at = cached_at WHERE last_checked_at IS NULL AND price > 0;
CREATE INDEX IF NOT EXISTS idx_market_cache_checked ON market_cache(last_checked_at NULLS FIRST, cached_at);
