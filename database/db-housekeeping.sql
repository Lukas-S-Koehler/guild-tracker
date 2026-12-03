-- DB housekeeping + reliable daily trigger (2026-12-03).
--
-- 1. pg_cron / pg_net logs were ~260 MB of the 500 MB free plan (cron.job_run_details 193 MB,
--    net._http_response 66 MB). Three ticks run every 1–5 minutes (assault scheduler, assault
--    collector, raid reminders) and every run is logged forever. Clear them and keep 2 days.
-- 2. GitHub starts the scheduled daily-activity workflow 7–12 h late (and sometimes merges two
--    days into one run). pg_cron fires on the minute, so it now dispatches the workflow at 11:48 UTC
--    through the GitHub API (workflow_dispatch starts within a minute). The workflow's own
--    `schedule:` trigger is removed in the same change, so run this BEFORE deploying that.
--
-- Before running part 2: create a fine-grained GitHub token for the guild-tracker repo with
-- "Actions: Read and write" only, and replace REPLACE_WITH_GITHUB_TOKEN below. It is stored in
-- Supabase Vault (encrypted), not in the job text.

-- ── 1. Log cleanup ──────────────────────────────────────────────────────────────────────────────
TRUNCATE cron.job_run_details;
TRUNCATE net._http_response;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-cron-logs') THEN
    PERFORM cron.unschedule('purge-cron-logs');
  END IF;
END $$;

SELECT cron.schedule(
  'purge-cron-logs',
  '17 3 * * *',
  $$
  DELETE FROM cron.job_run_details WHERE end_time < now() - interval '2 days';
  DELETE FROM net._http_response WHERE created < now() - interval '1 day';
  $$
);

-- ── 2. Daily-activity trigger ───────────────────────────────────────────────────────────────────
-- Create or replace the token (safe to re-run).
DO $$
DECLARE sid uuid;
BEGIN
  SELECT id INTO sid FROM vault.secrets WHERE name = 'github_actions_token';
  IF sid IS NULL THEN
    PERFORM vault.create_secret('REPLACE_WITH_GITHUB_TOKEN', 'github_actions_token', 'Dispatches daily-activity.yml');
  ELSE
    PERFORM vault.update_secret(sid, 'REPLACE_WITH_GITHUB_TOKEN');
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'daily-activity-dispatch') THEN
    PERFORM cron.unschedule('daily-activity-dispatch');
  END IF;
END $$;

SELECT cron.schedule(
  'daily-activity-dispatch',
  '48 11 * * *',
  $$
  SELECT net.http_post(
    url := 'https://api.github.com/repos/Lukas-S-Koehler/guild-tracker/actions/workflows/daily-activity.yml/dispatches',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'github_actions_token'),
      'Accept', 'application/vnd.github+json',
      'User-Agent', 'guild-tracker-cron',
      'Content-Type', 'application/json'
    ),
    body := '{"ref":"main"}'::jsonb
  );
  $$
);

-- Check after 11:48 UTC: status 204 = dispatched.
-- SELECT status_code, content, created FROM net._http_response ORDER BY created DESC LIMIT 5;
