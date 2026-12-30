import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-server';
import { verifyAnyGuildAccess, isErrorResponse } from '@/lib/auth-helpers';
import { EVENT_GROUPS, eventGroup, gameDayOf, gameDayStartIso, parseRange, rangeStart, type EventGroup } from '@/lib/activity-range';

export const dynamic = 'force-dynamic';

const PAGE = 100;

export interface FeedEvent {
  id: number;
  type: string;
  group: EventGroup;
  text: string | null;
  character: string | null;
  item: string | null;
  item_image_url: string | null;
  item_quality: string | null;
  quantity: number | null;
  unit_price: number | null;
  total: number | null;
  created_at: string;
}

// GET /api/guild-activity/feed?range=7d&type=all|challenge|quest|stockpile|raid|membership|other&names=a,b&page=0
// Raw guild activity log (guild_activity_events), newest first, with a gold value per item line.
export async function GET(req: NextRequest) {
  const auth = await verifyAnyGuildAccess(req);
  if (isErrorResponse(auth)) return auth;
  const { guildId } = auth;
  const supabase = createAdminClient();
  const params = new URL(req.url).searchParams;
  const start = rangeStart(parseRange(params.get('range')), gameDayOf());
  const type = params.get('type') ?? 'all';
  const names = (params.get('names') ?? '').split(',').map((n) => n.trim()).filter(Boolean);
  const page = Math.max(0, parseInt(params.get('page') ?? '0', 10) || 0);

  let q = supabase
    .from('guild_activity_events')
    .select('id, type, event_text, character_name, value, item_name, item_image_url, item_quality, guild_item_name, guild_item_image_url, created_at', { count: 'exact' })
    .eq('guild_id', guildId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });
  if (start) q = q.gte('created_at', gameDayStartIso(start));
  if (names.length) q = q.in('character_name', names);
  if (type in EVENT_GROUPS && type !== 'other') q = q.in('type', [...EVENT_GROUPS[type as EventGroup]]);
  else if (type === 'other') q = q.not('type', 'in', `(${Object.values(EVENT_GROUPS).flat().join(',')})`);

  const { data, count, error } = await q.range(page * PAGE, page * PAGE + PAGE - 1);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Unit prices: the same cache the activity check values contributions with.
  // market_cache names come in mixed case: look up the game's spelling and lower case.
  const itemNames = Array.from(new Set((data ?? []).flatMap((e) => (e.item_name ? [e.item_name, e.item_name.toLowerCase()] : [])))) as string[];
  const prices = new Map<string, number>();
  if (itemNames.length) {
    const { data: cached } = await supabase.from('market_cache').select('item_name, price').in('item_name', itemNames);
    for (const c of cached ?? []) prices.set(String(c.item_name).toLowerCase(), Number(c.price) || 0);
  }

  const events: FeedEvent[] = (data ?? []).map((e) => {
    const item = e.item_name ?? e.guild_item_name ?? null;
    const qty = e.item_name && e.value != null ? e.value : null;
    const unit = e.item_name ? prices.get(e.item_name.toLowerCase()) ?? null : null;
    return {
      id: e.id,
      type: e.type,
      group: eventGroup(e.type),
      text: e.event_text,
      character: e.character_name,
      item,
      item_image_url: e.item_image_url ?? e.guild_item_image_url ?? null,
      item_quality: e.item_quality ?? null,
      quantity: qty,
      unit_price: unit,
      total: qty != null && unit != null ? qty * unit : null,
      created_at: e.created_at,
    };
  });

  return NextResponse.json({ events, total: count ?? events.length, page, pageSize: PAGE }, { headers: { 'Cache-Control': 'no-store' } });
}
