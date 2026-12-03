import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-server';
import { requireUser, isResponse } from '@/lib/user-auth';
import { getAccountCharacters } from '@/lib/account-service';
import { accountSkills } from '@/lib/skill-boards';

export const dynamic = 'force-dynamic';

/** GET /api/me/skills — the signed-in user's skills + stats per character, with Dream ranks. */
export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const supabase = createAdminClient();
  try {
    return NextResponse.json(await accountSkills(supabase, await getAccountCharacters(user.id, supabase)));
  } catch (e) {
    console.error('[me/skills]', e);
    return NextResponse.json({ error: 'Failed to load skills' }, { status: 500 });
  }
}
