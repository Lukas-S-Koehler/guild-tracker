-- In-game skills + stats per character (2026-12-03). One compact JSON per character, overwritten daily
-- by /api/cron/game-stats (no history, ~1 KB × ~330 characters):
--   { "s": { "fishing": [100, 28176664], "strength": [78, 2138917], … }, "tl": 1634 }
-- Feeds skill achievements, /leaderboard → Skills, profile skills grid and Discord /leaderboard board:skills.
ALTER TABLE members ADD COLUMN IF NOT EXISTS game_stats JSONB;
ALTER TABLE members ADD COLUMN IF NOT EXISTS game_stats_synced_at TIMESTAMPTZ;
