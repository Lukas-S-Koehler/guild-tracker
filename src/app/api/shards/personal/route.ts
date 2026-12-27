import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase-server';
import { verifyAuth, isErrorResponse } from '@/lib/auth-helpers';
import { getMemberApiKey } from '@/lib/member-api-key';
import { priceItems } from '@/lib/challenges/pricing';
import { parsePersonalQuests } from '@/lib/shards';

export const dynamic = 'force-dynamic';

/** Parse + price the daily quests panel. */
export async function POST(req: NextRequest) {
  const authResult = await verifyAuth(req);
  if (isErrorResponse(authResult)) return authResult;
  const { guildId, user } = authResult;

  const { raw_input } = await req.json();
  if (!raw_input || !String(raw_input).trim()) {
    return NextResponse.json({ error: 'Paste the requests panel first' }, { status: 400 });
  }

  const parsed = parsePersonalQuests(String(raw_input));
  if (parsed.local.length === 0 && parsed.others.length === 0) {
    return NextResponse.json({
      error: 'No requests found. Paste the whole panel, from the region name down to "Other regions".',
    }, { status: 400 });
  }

  const supabase = createServerClient(req);
  const apiKey = await getMemberApiKey(supabase, user.id, guildId);
  if (!apiKey) {
    return NextResponse.json({ error: 'API key not configured. Go to Settings to add your IdleMMO API key.' }, { status: 400 });
  }

  try {
    const names = [...parsed.local.map(r => r.item), ...parsed.others.flatMap(r => r.items.map(i => i.name))];
    const prices = await priceItems(supabase, apiKey, names);
    const price = (n: string) => prices[n.toLowerCase()] ?? 0;

    return NextResponse.json({
      region: parsed.region,
      shardBonusPct: parsed.shardBonusPct,
      reputationLevel: parsed.reputationLevel,
      reputation: parsed.reputation,
      local: parsed.local.map(r => ({ ...r, price: price(r.item), cost: price(r.item) * r.quantity })),
      others: parsed.others.map(o => ({
        ...o,
        items: o.items.map(i => ({ ...i, price: price(i.name), cost: price(i.name) * i.quantity })),
      })),
    });
  } catch (error) {
    console.error('Personal quest parse error:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Failed to price requests' }, { status: 500 });
  }
}
