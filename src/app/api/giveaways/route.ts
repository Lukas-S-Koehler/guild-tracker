import { NextRequest, NextResponse } from 'next/server';
import { requireMember, isResponse } from '@/lib/user-auth';
import { createAdminClient } from '@/lib/supabase-server';
import { siteList } from '@/lib/giveaway-site';

export const dynamic = 'force-dynamic';

/** GET /api/giveaways: running giveaways, the last 40 drawn, top winners (members only). */
export async function GET(req: NextRequest) {
  const user = await requireMember(req);
  if (isResponse(user)) return user;
  try {
    return NextResponse.json(await siteList(createAdminClient()));
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
