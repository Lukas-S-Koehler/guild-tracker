/**
 * Discord live messages: bot posts the site keeps current instead of posting new ones.
 * State per key lives in `discord_live_messages` (database/discord-live-messages.sql).
 *
 * Two modes:
 *  - 'edit'   : edit the tracked messages in place (reference posts: directory, raid times, links).
 *               Extra payloads are posted, leftover messages deleted, deleted messages re-posted.
 *  - 'repost' : delete the old messages and post fresh ones (daily reports). Keeps one current
 *               copy at the bottom of a busy channel and lets @mentions notify, which edits never do.
 *  - 'append' : post fresh messages and keep the old ones (feeds like #hall-of-fame). Only the
 *               latest post is tracked.
 * Unchanged content (same hash, same channel) is skipped unless `force` is set.
 */
import { createHash } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  deleteChannelMessage,
  editChannelMessageRich,
  getChannel,
  patchThread,
  pinChannelMessage,
  postToChannelRich,
} from '@/lib/discord-api';

/** Discord 50083: thread is archived. Threads auto-archive after at most 7 days idle. */
const ARCHIVED_RE = /50083|archived/i;
const MAX_ARCHIVE_MINUTES = 10080; // 7 days, Discord's maximum

/**
 * Reopen an archived thread and reset its idle timer to the 7-day maximum. Locked threads stay
 * locked (members still can't post) but the bot needs Manage Threads to reopen them.
 */
async function reopenThread(channelId: string): Promise<{ ok: boolean; error?: string }> {
  const r = await patchThread(channelId, { archived: false, auto_archive_duration: MAX_ARCHIVE_MINUTES });
  if (r.ok) return r;
  return { ok: false, error: `Thread is archived and the bot could not reopen it (give the bot Manage Threads in that channel): ${r.error}` };
}

/** Reopen the channel if it is an archived thread. Plain channels and open threads: no-op. */
async function keepThreadOpen(channelId: string): Promise<{ ok: boolean; error?: string }> {
  const ch = await getChannel(channelId);
  if (!ch?.thread_metadata?.archived) return { ok: true };
  return reopenThread(channelId);
}

export interface LivePayload {
  content?: string;
  embeds?: unknown[];
  components?: unknown[];
  allowed_mentions?: unknown;
  flags?: number;
}

export type LiveMode = 'edit' | 'repost' | 'append';

export interface LiveRow {
  key: string;
  channel_id: string;
  message_ids: string[];
  content_hash: string | null;
  payloads: LivePayload[] | null;
  enabled: boolean;
  last_published_at: string | null;
  last_error: string | null;
}

export interface PublishResult {
  ok: boolean;
  status: 'published' | 'unchanged' | 'disabled' | 'unbound' | 'error';
  message_ids: string[];
  channel_id?: string;
  error?: string;
}

export const DISCORD_SERVER_ID = '1444748650923163802';
export const DISCORD_LIMIT = 2000;
const TABLE = 'discord_live_messages';

export const messageLink = (channelId: string, messageId: string) =>
  `https://discord.com/channels/${DISCORD_SERVER_ID}/${channelId}/${messageId}`;

// Discord allows 5 writes / 5 s per channel.
const pace = () => new Promise((r) => setTimeout(r, 1100));

const hashPayloads = (p: LivePayload[]) => createHash('sha256').update(JSON.stringify(p)).digest('hex');

/**
 * Split lines into message-sized chunks. When a chunk overflows, it is cut at its last blank
 * line if there is one, so sections (heading + rows) stay together in one message.
 */
export function chunkLines(lines: string[], limit = 1990): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  const size = (ls: string[]) => ls.join('\n').length;
  for (const raw of lines) {
    const line = raw.length > limit ? raw.slice(0, limit - 1) + '…' : raw;
    if (cur.length && size([...cur, line]) > limit) {
      const cut = cur.lastIndexOf('');
      const keep = cut > 0 ? cur.slice(0, cut) : cur;
      out.push(keep.join('\n').trim());
      cur = cut > 0 ? cur.slice(cut + 1) : [];
      // The carried-over section itself might still be too big with the new line.
      while (cur.length && size([...cur, line]) > limit) {
        out.push(cur.join('\n').trim());
        cur = [];
      }
    }
    cur.push(line);
  }
  if (cur.join('\n').trim()) out.push(cur.join('\n').trim());
  return out.filter(Boolean);
}

/** Text payloads, links unfurled off and no pings unless the caller opts in. */
export function textPayloads(lines: string[], opts: { pingUsers?: boolean } = {}): LivePayload[] {
  return chunkLines(lines).map((content) => ({
    content,
    flags: 4, // SUPPRESS_EMBEDS
    allowed_mentions: opts.pingUsers ? { parse: ['users'] } : { parse: [] },
  }));
}

// ─── Embeds ──────────────────────────────────────────────────────────────────

export interface Embed {
  title?: string;
  description?: string;
  color?: number;
  fields?: Array<{ name: string; value: string; inline?: boolean }>;
  footer?: { text: string };
}

/** Join lines up to `max` chars; the rest becomes "…and N more". */
export function clampLines(lines: string[], max = 4000): string {
  const out: string[] = [];
  let size = 0;
  for (let i = 0; i < lines.length; i++) {
    const add = lines[i]!.length + 1;
    if (size + add > max - 40) {
      const left = lines.slice(i).filter((l) => l.trim() && !l.startsWith('-#')).length;
      if (left) out.push(`-# …and ${left} more`);
      break;
    }
    out.push(lines[i]!);
    size += add;
  }
  return out.join('\n').trim();
}

const embedSize = (e: Embed) =>
  (e.title?.length ?? 0) + (e.description?.length ?? 0) + (e.footer?.text.length ?? 0) +
  (e.fields ?? []).reduce((s, f) => s + f.name.length + f.value.length, 0);

/** Pack embeds into messages (max 10 per message, 6000 chars total each). No pings. */
export function embedPayloads(embeds: Embed[]): LivePayload[] {
  const out: LivePayload[] = [];
  let cur: Embed[] = [];
  let size = 0;
  for (const e of embeds) {
    const s = embedSize(e);
    if (cur.length && (cur.length >= 10 || size + s > 5800)) {
      out.push({ embeds: cur, allowed_mentions: { parse: [] } });
      cur = [];
      size = 0;
    }
    cur.push(e);
    size += s;
  }
  if (cur.length) out.push({ embeds: cur, allowed_mentions: { parse: [] } });
  return out;
}

export async function getLiveRow(supabase: SupabaseClient, key: string): Promise<LiveRow | null> {
  const { data } = await supabase.from(TABLE).select('*').eq('key', key).maybeSingle();
  return (data as LiveRow | null) ?? null;
}

export async function listLiveRows(supabase: SupabaseClient): Promise<LiveRow[]> {
  const { data, error } = await supabase.from(TABLE).select('*').order('key');
  if (error) throw new Error(error.message);
  return (data ?? []) as LiveRow[];
}

/**
 * Partial update of an existing row, insert otherwise. Not an upsert: Postgres checks NOT NULL on
 * the proposed insert row before resolving the conflict, so a patch without channel_id
 * (e.g. clearing message_ids in repost mode) would fail even though the row exists.
 */
async function saveRow(supabase: SupabaseClient, key: string, patch: Partial<LiveRow>) {
  const values = { ...patch, updated_at: new Date().toISOString() };
  const { data, error } = await supabase.from(TABLE).update(values).eq('key', key).select('key');
  if (!error && data?.length) return;
  const { error: insertError } = error ? { error } : await supabase.from(TABLE).insert({ key, ...values });
  if (insertError) throw new Error(`Saving live message ${key} failed: ${insertError.message}`);
}

/** Bind a key to a channel (creates the row). Messages in an old channel are removed on next publish. */
export async function bindLive(supabase: SupabaseClient, key: string, channelId: string) {
  const row = await getLiveRow(supabase, key);
  if (row && row.channel_id !== channelId) {
    for (const id of row.message_ids) {
      await deleteChannelMessage(row.channel_id, id);
      await pace();
    }
    await saveRow(supabase, key, { channel_id: channelId, message_ids: [], content_hash: null, enabled: true });
  } else if (!row) {
    await saveRow(supabase, key, { channel_id: channelId, message_ids: [], enabled: true });
  }
}

export async function setLiveEnabled(supabase: SupabaseClient, key: string, enabled: boolean) {
  await saveRow(supabase, key, { enabled } as Partial<LiveRow>);
}

/** Remove the row; optionally delete the bot's messages too. */
export async function unbindLive(supabase: SupabaseClient, key: string, deleteMessages: boolean) {
  const row = await getLiveRow(supabase, key);
  if (!row) return;
  if (deleteMessages) {
    for (const id of row.message_ids) {
      await deleteChannelMessage(row.channel_id, id);
      await pace();
    }
  }
  await supabase.from(TABLE).delete().eq('key', key);
}

/**
 * Publish payloads for a bound key. Does nothing for unbound or paused keys
 * (callers fall back to their old behaviour when this returns 'unbound').
 */
export async function publishLive(
  supabase: SupabaseClient,
  key: string,
  payloads: LivePayload[],
  opts: { mode: LiveMode; force?: boolean; pin?: boolean }
): Promise<PublishResult> {
  const row = await getLiveRow(supabase, key);
  if (!row) return { ok: false, status: 'unbound', message_ids: [] };
  if (!row.enabled) return { ok: false, status: 'disabled', message_ids: row.message_ids };
  if (payloads.length === 0) return { ok: false, status: 'error', message_ids: row.message_ids, error: 'Nothing to post' };

  const hash = hashPayloads(payloads);
  if (!opts.force && row.content_hash === hash && row.message_ids.length === payloads.length) {
    // Nothing to edit, but keep the thread visible: wake it if Discord archived it since last run.
    const open = await keepThreadOpen(row.channel_id);
    if (!open.ok) await saveRow(supabase, key, { last_error: open.error ?? null });
    return { ok: true, status: 'unchanged', message_ids: row.message_ids, channel_id: row.channel_id };
  }

  const channel = row.channel_id;
  const used: string[] = [];
  const persist = (extra: Partial<LiveRow> = {}) =>
    saveRow(supabase, key, { channel_id: channel, message_ids: used.slice(), payloads, ...extra });

  // Live posts in a thread go quiet between edits, so Discord auto-archives the thread (max 7 days)
  // and every write fails with 50083. Unarchive once and retry instead of erroring until someone
  // manually reopens it. Unarchiving a locked thread needs Manage Threads.
  let woke = false;
  const wake = async <T extends { ok: boolean; error?: string }>(fn: () => Promise<T>): Promise<T> => {
    const r = await fn();
    if (r.ok || woke || !ARCHIVED_RE.test(r.error ?? '')) return r;
    woke = true;
    const reopened = await reopenThread(channel);
    if (!reopened.ok) return { ...r, error: reopened.error };
    return fn();
  };

  let old = row.message_ids;
  try {
    if (opts.mode === 'repost') {
      for (const id of old) {
        await wake(() => deleteChannelMessage(channel, id));
        await pace();
      }
      old = [];
      await saveRow(supabase, key, { message_ids: [] });
    } else if (opts.mode === 'append') {
      old = []; // keep earlier posts, just stop tracking them
    }

    for (let i = 0; i < payloads.length; i++) {
      let id: string | null = null;
      if (i < old.length) {
        const r = await wake(() => editChannelMessageRich(channel, old[i], payloads[i] as Record<string, unknown>));
        if (r.ok) id = old[i];
        else if (!/ 404\b/.test(r.error ?? '')) throw new Error(r.error);
        // 404 = someone deleted it: fall through and post a replacement.
      }
      if (!id) {
        const r = await wake(() => postToChannelRich(channel, payloads[i] as Record<string, unknown>));
        if (!r.ok || !r.messageId) throw new Error(r.error ?? 'Post failed');
        id = r.messageId;
        if (opts.pin && i === 0) await pinChannelMessage(channel, id); // best effort
      }
      used.push(id);
      await persist(); // never lose track of a posted message
      await pace();
    }

    // Shorter than before → drop the leftovers.
    for (const id of old.slice(payloads.length)) {
      await wake(() => deleteChannelMessage(channel, id));
      await pace();
    }

    await persist({ content_hash: hash, last_published_at: new Date().toISOString(), last_error: null });
    return { ok: true, status: 'published', message_ids: used, channel_id: channel };
  } catch (err) {
    const error = String(err instanceof Error ? err.message : err);
    // Keep tracking old messages we never reached, so the next run edits or deletes them.
    used.push(...old.slice(used.length));
    await persist({ last_error: error }).catch(() => {});
    return { ok: false, status: 'error', message_ids: used, channel_id: channel, error };
  }
}
