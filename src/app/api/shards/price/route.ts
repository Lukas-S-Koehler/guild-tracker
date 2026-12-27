import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase-server';
import { verifyAuth, isErrorResponse } from '@/lib/auth-helpers';
import { getMemberApiKey } from '@/lib/member-api-key';
import { priceItems } from '@/lib/challenges/pricing';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const MAX_BATCH = 20;

/** Market prices for a small batch of item names (client batches long lists so no call runs into the API rate limit). */
export async function POST(req: NextRequest) {
  const authResult = await verifyAuth(req);
  if (isErrorResponse(authResult)) return authResult;
  const { guildId, user } = authResult;

  const { names } = await req.json();
  if (!Array.isArray(names) || names.length === 0 || names.length > MAX_BATCH || !names.every(n => typeof n === 'string')) {
    return NextResponse.json({ error: `Send 1–${MAX_BATCH} item names` }, { status: 400 });
  }

  const supabase = createServerClient(req);
  const apiKey = await getMemberApiKey(supabase, user.id, guildId);
  if (!apiKey) {
    return NextResponse.json({ error: 'API key not configured. Go to Settings to add your IdleMMO API key.' }, { status: 400 });
  }

  try {
    return NextResponse.json({ prices: await priceItems(supabase, apiKey, names) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Failed to price items' }, { status: 500 });
  }
}
