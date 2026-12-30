import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-server';
import { verifyAnyGuildAccess, isErrorResponse } from '@/lib/auth-helpers';
import { contributionCounted, contributionItem, contributionKind, type ContributionKind } from '@/lib/contributions';
import { fetchAllRows, gameDayOf, parseRange, rangeStart } from '@/lib/activity-range';

export const dynamic = 'force-dynamic';

export interface ItemRow {
  item: string;
  quantity: number;
  value: number;
  /** Value that counted toward the requirement (uncounted quest hand-ins excluded). */
  counted_value: number;
  by_kind: Partial<Record<ContributionKind, number>>;
  contributors: number;
  image_url: string | null;
  quality: string | null;
}

// GET /api/guild-activity/items?range=7d&members=id,id
// Items members contributed (challenges, stockpile deposits, guild quests) with their gold value.
export async function GET(req: NextRequest) {
  const auth = await verifyAnyGuildAccess(req);
  if (isErrorResponse(auth)) return auth;
  const { guildId } = auth;
  const supabase = createAdminClient();
  const params = new URL(req.url).searchParams;
  const start = rangeStart(parseRange(params.get('range')), gameDayOf());
  const memberFilter = (params.get('members') ?? '').split(',').filter(Boolean);

  try {
    const logs = await fetchAllRows<{ id: string; member_id: string }>((from, to) => {
      let q = supabase.from('daily_logs').select('id, member_id').eq('guild_id', guildId);
      if (start) q = q.gte('log_date', start);
      if (memberFilter.length) q = q.in('member_id', memberFilter);
      return q.order('id').range(from, to);
    });

    const rows: Array<{ daily_log_id: string; member_id: string; item_name: string; quantity: number; gold_value: number }> = [];
    const ids = logs.map((l) => l.id);
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      rows.push(...await fetchAllRows<(typeof rows)[number]>((from, to) => supabase
        .from('donations')
        .select('daily_log_id, member_id, item_name, quantity, gold_value')
        .in('daily_log_id', chunk)
        .order('id')
        .range(from, to)));
    }

    const agg = new Map<string, ItemRow & { who: Set<string> }>();
    for (const r of rows) {
      const item = contributionItem(r.item_name);
      const key = item.toLowerCase();
      const a = agg.get(key) ?? { item, quantity: 0, value: 0, counted_value: 0, by_kind: {}, contributors: 0, image_url: null, quality: null, who: new Set<string>() };
      const kind = contributionKind(r.item_name);
      a.quantity += r.quantity ?? 0;
      a.value += r.gold_value ?? 0;
      if (contributionCounted(r.item_name)) a.counted_value += r.gold_value ?? 0;
      a.by_kind[kind] = (a.by_kind[kind] ?? 0) + (r.quantity ?? 0);
      a.who.add(r.member_id);
      agg.set(key, a);
    }

    // Image + quality from the item catalog (exact lower-cased name).
    const keys = Array.from(agg.keys());
    for (let i = 0; i < keys.length; i += 200) {
      const { data } = await supabase.from('items').select('name_key, image_url, quality').in('name_key', keys.slice(i, i + 200));
      for (const it of data ?? []) {
        const a = agg.get(it.name_key);
        if (a && !a.image_url) { a.image_url = it.image_url; a.quality = it.quality; }
      }
    }

    const items: ItemRow[] = Array.from(agg.values())
      .map(({ who, ...a }) => ({ ...a, contributors: who.size }))
      .sort((a, b) => b.value - a.value);

    return NextResponse.json({ items }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[guild-activity/items]', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to load items' }, { status: 500 });
  }
}
