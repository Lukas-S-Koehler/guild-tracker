import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase-server';
import { verifyAuth, isErrorResponse } from '@/lib/auth-helpers';
import { parseGuildQuests } from '@/lib/parsers';
import { getMemberApiKey } from '@/lib/member-api-key';
import { priceItems } from '@/lib/challenges/pricing';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const authResult = await verifyAuth(req);
  if (isErrorResponse(authResult)) return authResult;
  const { guildId, user } = authResult;

  const supabase = createServerClient(req);
  const { raw_input } = await req.json();
  if (!raw_input || !String(raw_input).trim()) {
    return NextResponse.json({ error: 'Quest data is required' }, { status: 400 });
  }

  const apiKey = await getMemberApiKey(supabase, user.id, guildId);
  if (!apiKey) {
    return NextResponse.json({
      error: 'API key not configured. Go to Settings to add your IdleMMO API key.',
    }, { status: 400 });
  }

  const parsed = parseGuildQuests(String(raw_input));
  if (parsed.length === 0) {
    return NextResponse.json({
      error: 'No quests found. Paste the whole "Pick one quest" panel (title, then item / quantity pairs).',
    }, { status: 400 });
  }

  try {
    const prices = await priceItems(supabase, apiKey, parsed.flatMap(q => q.items.map(i => i.name)));

    const quests = parsed.map(q => {
      const items = q.items.map(i => {
        const price = prices[i.name.toLowerCase()] ?? 0;
        return { ...i, price, total: price * i.quantity };
      });
      return {
        title: q.title,
        guildXp: q.guildXp,
        marks: q.marks,
        shards: q.shards,
        items,
        total: items.reduce((s, i) => s + i.total, 0),
        unpriced: items.filter(i => i.price <= 0).map(i => i.name),
      };
    });

    return NextResponse.json({ quests });
  } catch (error) {
    console.error('Guild quest parse error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to price quests' },
      { status: 500 },
    );
  }
}
