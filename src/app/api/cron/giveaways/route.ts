import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-server';
import { postToChannelRich } from '@/lib/discord-api';
import {
  CLAIM_HOURS, TRADE_HOURS, drawGiveaway, finishDice, getGiveaway, placeLabel, postCard, saveGiveaway, slotPrize, syncCard, type Giveaway,
} from '@/lib/giveaways';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Giveaway tick (Supabase pg_cron `giveaways-tick`, every minute; database/giveaways.sql).
 *   1. post scheduled cards        2. draw giveaways whose end passed (waits for the drand round)
 *   3. catch up entrant counts     4. finish Daily Double rolls the button handler couldn't
 *   5. ping the host once when a winner misses the 24 h claim / trade deadline
 *   6. delete entries 30 days after the draw (hash + order stay on the giveaway)
 */
/** Host, plus the prize donor when there is one. */
const pingIds = (g: Giveaway) => Array.from(new Set([g.host_discord_id, ...(g.options.donor_id ? [g.options.donor_id] : [])]));

export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get('Authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const supabase = createAdminClient();
  const now = Date.now();
  const iso = new Date(now).toISOString();
  const log: string[] = [];

  // 1. Scheduled → open
  const { data: due } = await supabase.from('giveaways').select('*').eq('status', 'scheduled').lte('post_at', iso);
  for (const g of (due ?? []) as Giveaway[]) {
    const r = await postCard(supabase, g);
    log.push(`post ${g.id.slice(0, 8)}: ${r.ok ? 'ok' : r.error}`);
  }

  // 2. Draw
  const { data: closing } = await supabase.from('giveaways').select('*').in('status', ['open', 'drawing']).lte('ends_at', iso);
  for (const g of (closing ?? []) as Giveaway[]) {
    try {
      log.push(`draw ${g.id.slice(0, 8)}: ${(await drawGiveaway(supabase, g)) ? 'drawn' : 'waiting'}`);
    } catch (err) {
      log.push(`draw ${g.id.slice(0, 8)}: ${String(err)}`);
    }
  }

  // 3. Entrant counts on open cards
  const { data: open } = await supabase.from('giveaways').select('*').eq('status', 'open');
  for (const g of (open ?? []) as Giveaway[]) {
    if (g.entrant_count !== g.shown_count) await syncCard(supabase, g);
  }

  // 4 + 5. Recently drawn: dice + deadlines
  const since = new Date(now - 14 * 86_400_000).toISOString();
  const { data: recent } = await supabase.from('giveaways').select('*').eq('status', 'ended').gte('drawn_at', since);
  for (const row of (recent ?? []) as Giveaway[]) {
    for (const s of row.winners) {
      if (s.dd && !s.dd.roll && s.dd.round) await finishDice(supabase, row, s.place);
    }
    const g = (await getGiveaway(supabase, row.id)) ?? row;
    const late: string[] = [];
    for (const s of g.winners) {
      if (!s.discord_id) continue;
      const claimLate = s.status === 'pending' && now - new Date(s.won_at).getTime() > CLAIM_HOURS * 3_600_000;
      const tradeLate = s.status === 'sent' && s.sent_at && now - new Date(s.sent_at).getTime() > TRADE_HOURS * 3_600_000;
      const kind = claimLate ? 'claim' : tradeLate ? 'trade' : null;
      if (!kind || s.reminded === kind) continue;
      s.reminded = kind;
      late.push(`${placeLabel(s.place)} place (${slotPrize(s)}): <@${s.discord_id}> ${kind === 'claim' ? `didn't claim within ${CLAIM_HOURS} h` : `didn't accept the trade within ${TRADE_HOURS} h`}`);
    }
    if (late.length) {
      await saveGiveaway(supabase, g.id, { winners: g.winners });
      await postToChannelRich(g.channel_id, {
        content: [`⏰ **${g.title}**: deadline missed`, ...late.map((l) => `• ${l}`), `-# Host: ⚙️ → 🔁 Reroll picks the next person in the drawn order. Or let it be, nothing rerolls automatically.`, pingIds(g).map((id) => `<@${id}>`).join(' ')].join('\n'),
        allowed_mentions: { parse: [], users: pingIds(g) },
        components: [{ type: 1, components: [{ type: 2, style: 2, label: 'Host panel', emoji: { name: '⚙️' }, custom_id: `ga:host:${g.id}` }] }],
        ...(g.result_message_id ? { message_reference: { message_id: g.result_message_id, fail_if_not_exists: false } } : {}),
      });
      log.push(`remind ${g.id.slice(0, 8)}: ${late.length}`);
    }
  }

  // 6. Old entries
  if (new Date(now).getUTCMinutes() === 7) {
    const cutoff = new Date(now - 30 * 86_400_000).toISOString();
    const { data: old } = await supabase.from('giveaways').select('id').in('status', ['ended', 'cancelled']).lt('created_at', cutoff).limit(200);
    const ids = (old ?? []).map((g) => g.id as string);
    if (ids.length) await supabase.from('giveaway_entries').delete().in('giveaway_id', ids);
  }

  return NextResponse.json({ ok: true, log });
}
