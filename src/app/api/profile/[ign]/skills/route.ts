import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-server';
import { requireMember, isResponse } from '@/lib/user-auth';
import { findProfileAccount, safeDecode } from '@/lib/profile';
import { accountSkills } from '@/lib/skill-boards';

export const dynamic = 'force-dynamic';

/** GET /api/profile/[ign]/skills — skills + stats per character of that account, with Dream ranks. */
export async function GET(req: NextRequest, { params }: { params: { ign: string } }) {
  const user = await requireMember(req);
  if (isResponse(user)) return user;
  const supabase = createAdminClient();
  try {
    const account = await findProfileAccount(safeDecode(params.ign), supabase);
    if (!account) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json(await accountSkills(supabase, account.characters));
  } catch (e) {
    console.error('[profile/skills]', e);
    return NextResponse.json({ error: 'Failed to load skills' }, { status: 500 });
  }
}
