import { NextRequest, NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { createAdminClient } from '@/lib/supabase-server';
import { syncGameStats } from '@/lib/game-stats-sync';
import { SKILL_BOARDS_TAG } from '@/lib/skill-boards';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// POST /api/cron/game-stats — skills + stats of every Dream character (daily-activity workflow, after the
// members sync, before achievements). Body: { limit?: number } to test on a few characters.
export async function POST(req: NextRequest) {
  const auth = req.headers.get('Authorization');
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const body = await req.json().catch(() => ({}));
  try {
    const result = await syncGameStats(createAdminClient(), { limit: typeof body?.limit === 'number' ? body.limit : undefined });
    revalidateTag(SKILL_BOARDS_TAG);
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    console.error('[cron/game-stats]', e);
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e) }, { status: 500 });
  }
}
