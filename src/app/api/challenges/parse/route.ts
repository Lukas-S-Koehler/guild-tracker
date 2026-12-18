import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase-server';
import { verifyAuth, isErrorResponse } from '@/lib/auth-helpers';
import { parseChallengeData } from '@/lib/parsers';
import { getMemberApiKey } from '@/lib/member-api-key';
import { priceItems } from '@/lib/challenges/pricing';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  // Verify authentication and get guild context
  const authResult = await verifyAuth(req);
  if (isErrorResponse(authResult)) return authResult;
  const { guildId, user } = authResult;

  const supabase = createServerClient(req);
  const body = await req.json();

  const { raw_input } = body;

  if (!raw_input || !raw_input.trim()) {
    return NextResponse.json({ error: 'Challenge data is required' }, { status: 400 });
  }

  // Get API key for this member
  const apiKey = await getMemberApiKey(supabase, user.id, guildId);

  if (!apiKey) {
    return NextResponse.json({
      error: 'API key not configured. Go to Settings to add your IdleMMO API key.'
    }, { status: 400 });
  }

  try {
    // Parse challenge data
    const parsed = parseChallengeData(raw_input);

    if (parsed.length === 0) {
      return NextResponse.json({ 
        error: 'No valid items found. Expected format: quantity on one line, item name on next.' 
      }, { status: 400 });
    }

    const prices = await priceItems(supabase, apiKey, parsed.map(p => p.name));

    const items = parsed.map(item => {
      const price = prices[item.name.toLowerCase()] ?? 0;
      const total = item.quantity * price;
      return { name: item.name, quantity: item.quantity, price, total, isExpensive: total > 15000 };
    });

    return NextResponse.json({ items });
  } catch (error) {
    console.error('Parse error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to parse challenge data' },
      { status: 500 }
    );
  }
}
