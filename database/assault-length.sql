-- ============================================================================
-- Assault length + end-anchored pings (2026-12-08)
--  * Assaults are 1-hour waves: 9 by default, up to 13, per guild with per-date overrides.
--  * Steps can be anchored to the assault's END (launch + waves, or the game's own end time once
--    the assault was seen live) instead of launch.
--  * New end-anchored steps: "assault over" ping (end), next-wave cards (end +2h).
--    Stat syncs move to end +2h (early results, not final) and end +24h (final).
-- Run AFTER deploying the code that reads `anchor` (old code would fire the moved syncs from launch).
-- Idempotent.
-- ============================================================================

ALTER TABLE assault_configs
  ADD COLUMN IF NOT EXISTS wave_count SMALLINT NOT NULL DEFAULT 9,
  ADD COLUMN IF NOT EXISTS wave_overrides JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assault_configs_wave_count_range') THEN
    ALTER TABLE assault_configs
      ADD CONSTRAINT assault_configs_wave_count_range CHECK (wave_count BETWEEN 1 AND 13);
  END IF;
END $$;

ALTER TABLE assault_ping_steps
  ADD COLUMN IF NOT EXISTS anchor TEXT NOT NULL DEFAULT 'launch';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assault_ping_steps_anchor_check') THEN
    ALTER TABLE assault_ping_steps
      ADD CONSTRAINT assault_ping_steps_anchor_check CHECK (anchor IN ('launch', 'end'));
  END IF;
END $$;

-- Stat syncs: end +2h (early results, waiting on logins) and end +24h (final).
UPDATE assault_ping_steps
SET anchor = 'end', offset_minutes = 120, label = 'Early results (end +2h, not final)', updated_at = NOW()
WHERE step_key = 'sync_13h';

UPDATE assault_ping_steps
SET anchor = 'end', offset_minutes = 1440, label = 'Final results (end +24h)', updated_at = NOW()
WHERE step_key = 'sync_25h';

-- New end-anchored steps for every assault config.
WITH steps(step_key, label, anchor, offset_minutes, sort_order, message_template) AS (
  VALUES
    ('assault_end', 'Assault over — well done', 'end', 0, 890,
$msg$**Assault over, well done everyone!** ⚔️
Your assault XP shows up once you log in. Early results in about 2 hours, final results tomorrow.
{{member_role}}$msg$),
    ('wave_cards', 'Next-wave cards (who''s assaulting + next moves)', 'end', 120, 905,
     '(next-wave cards - no template)')
)
INSERT INTO assault_ping_steps (guild_id, step_key, label, anchor, offset_minutes, sort_order, message_template)
SELECT c.guild_id, s.step_key, s.label, s.anchor, s.offset_minutes, s.sort_order, s.message_template
FROM assault_configs c CROSS JOIN steps s
ON CONFLICT (guild_id, step_key) DO NOTHING;
