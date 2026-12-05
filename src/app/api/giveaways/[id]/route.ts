import { NextRequest, NextResponse } from 'next/server';
import { requireMember, isResponse } from '@/lib/user-auth';
import { createAdminClient } from '@/lib/supabase-server';
import { getGiveaway } from '@/lib/giveaways';
import { siteDetail } from '@/lib/giveaway-site';

export const dynamic = 'force-dynamic';

/** GET /api/giveaways/:id (full id or the 8-character short id): detail + fair-draw data. */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const user = await requireMember(req);
  if (isResponse(user)) return user;
  const supabase = createAdminClient();
  const g = await getGiveaway(supabase, params.id);
  if (!g || g.status === 'draft') return NextResponse.json({ error: 'Giveaway not found' }, { status: 404 });
  return NextResponse.json(await siteDetail(supabase, g));
}
