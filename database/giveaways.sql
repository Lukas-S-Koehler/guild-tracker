-- Giveaways (Dream Hub E3, docs/giveaways.md). Run once in the Supabase SQL editor.
--
-- Two tables only (DB is near the free-plan limit): winners, rerolls, dice and the drawn order
-- live as JSON on the giveaway row. Entries are deleted 30 days after the draw by the tick; the
-- entrant hash + drawn order stay on the giveaway so /giveaway verify keeps working.

CREATE TABLE IF NOT EXISTS giveaways (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status            text NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft', 'scheduled', 'open', 'drawing', 'ended', 'cancelled')),
  channel_id        text NOT NULL,
  message_id        text,              -- entry card
  source_message_id text,              -- host's own spiel message (🎉 Start giveaway on a message)
  result_message_id text,
  host_discord_id   text NOT NULL,
  host_name         text,
  host_avatar       text,
  title             text NOT NULL,
  spiel             text,              -- only when written in the modal (/giveaway start)
  prizes            jsonb NOT NULL,    -- [{place, label}] one per winner
  pot               jsonb,             -- rolled-over prize added to 1st place: [{label, from}]
  options           jsonb NOT NULL DEFAULT '{}'::jsonb, -- {daily_double, ping}
  post_at           timestamptz,
  ends_at           timestamptz NOT NULL,
  drand_round       bigint,
  entrant_count     int NOT NULL DEFAULT 0,
  shown_count       int NOT NULL DEFAULT -1, -- count last written on the card
  card_edited_at    timestamptz,
  entrants_hash     text,
  randomness        text,
  draw_order        jsonb,             -- every entrant Discord ID in drawn order
  winners           jsonb NOT NULL DEFAULT '[]'::jsonb,
  cancel_reason     text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  drawn_at          timestamptz
);

CREATE INDEX IF NOT EXISTS giveaways_status_idx ON giveaways (status, ends_at);
CREATE INDEX IF NOT EXISTS giveaways_channel_idx ON giveaways (channel_id, created_at DESC);

CREATE TABLE IF NOT EXISTS giveaway_entries (
  giveaway_id uuid NOT NULL REFERENCES giveaways(id) ON DELETE CASCADE,
  discord_id  text NOT NULL,
  entered_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (giveaway_id, discord_id)
);

ALTER TABLE giveaways ENABLE ROW LEVEL SECURITY;
ALTER TABLE giveaway_entries ENABLE ROW LEVEL SECURITY;
-- No policies: only the service role (DreamBot / API) reads and writes.

-- Every-minute tick (draws, scheduled posts, 24 h reminders, card counts). Copies the URL and
-- secret from the existing assault-scheduler-tick job, so nothing needs pasting.
DO $$
DECLARE cmd text;
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'giveaways-tick') THEN
    PERFORM cron.unschedule('giveaways-tick');
  END IF;
  SELECT replace(command, '/api/cron/assault-scheduler', '/api/cron/giveaways') INTO cmd
    FROM cron.job WHERE jobname = 'assault-scheduler-tick';
  IF cmd IS NULL THEN
    RAISE EXCEPTION 'assault-scheduler-tick not found: schedule giveaways-tick by hand';
  END IF;
  PERFORM cron.schedule('giveaways-tick', '* * * * *', cmd);
END $$;

SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'giveaways-tick';
