-- ============================================================================
-- Raid reminders follow US daylight saving
-- ============================================================================
-- Raids run on US Eastern server time. Reminders now store the ET wall-clock time
-- (time_local + timezone); /api/cron/raid-reminders converts it to UTC every day, so
-- pings shift with daylight saving on their own. time_utc stays as "today's UTC
-- equivalent" (kept fresh by the cron) for display only.
--
-- days_of_week switches meaning from UTC weekdays to weekdays in `timezone`.
-- The backfill converts both at today's offset. Safe to run twice (only rows with
-- time_local IS NULL are touched). Until this runs, the cron keeps the old UTC behaviour.
-- ============================================================================

ALTER TABLE raid_reminders ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'America/New_York';
ALTER TABLE raid_reminders ADD COLUMN IF NOT EXISTS time_local TIME;

UPDATE raid_reminders r
SET
  time_local = ((CURRENT_DATE + r.time_utc) AT TIME ZONE 'UTC' AT TIME ZONE r.timezone)::time,
  days_of_week = CASE
    WHEN r.days_of_week IS NULL OR cardinality(r.days_of_week) = 0 THEN r.days_of_week
    ELSE ARRAY(
      SELECT DISTINCT ((d + (((CURRENT_DATE + r.time_utc) AT TIME ZONE 'UTC' AT TIME ZONE r.timezone)::date - CURRENT_DATE) + 7) % 7)
      FROM unnest(r.days_of_week) AS d
      ORDER BY 1
    )
  END
WHERE r.time_local IS NULL;

ALTER TABLE raid_reminders ALTER COLUMN time_local SET NOT NULL;

COMMENT ON COLUMN raid_reminders.time_local IS 'Wall-clock time in `timezone` (US Eastern server time). Source of truth; shifts with daylight saving.';
COMMENT ON COLUMN raid_reminders.time_utc IS 'Today''s UTC equivalent of time_local. Refreshed by the cron; display only.';
COMMENT ON COLUMN raid_reminders.days_of_week IS 'Weekdays in `timezone`, 0=Sun..6=Sat. NULL/empty = every day.';
