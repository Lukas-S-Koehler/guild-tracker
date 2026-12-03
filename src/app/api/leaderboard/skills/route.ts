import { NextRequest, NextResponse } from 'next/server';
import { requireMember, isResponse } from '@/lib/user-auth';
import { getSkillBoards, placeAt } from '@/lib/skill-boards';

export const dynamic = 'force-dynamic';

const TOP = 100;

/** GET /api/leaderboard/skills?board=fishing[&class=WARRIOR] — top 100 characters on one skill board (members only). */
export async function GET(req: NextRequest) {
  const user = await requireMember(req);
  if (isResponse(user)) return user;
  const board = req.nextUrl.searchParams.get('board') ?? 'total';
  const cls = req.nextUrl.searchParams.get('class');
  try {
    const data = await getSkillBoards();
    let list = data.boards[board] ?? [];
    if (cls && cls !== 'all') list = list.filter((e) => data.chars[e[0]]?.class === cls);
    list = list.filter((e) => e[1] > 0);
    const rows = list.slice(0, TOP).map((e, i) => {
      const c = data.chars[e[0]]!;
      return { id: c.id, ign: c.ign, class: c.class, guild: c.guild, place: placeAt(list, i), xp: e[1], level: e[2], ascension: e[3] };
    });
    const classes = Array.from(new Set(Object.values(data.chars).map((c) => c.class).filter(Boolean))).sort() as string[];
    return NextResponse.json({ board, rows, total: list.length, classes, synced_at: data.synced_at });
  } catch (e) {
    console.error('[leaderboard/skills]', e);
    return NextResponse.json({ error: 'Failed to build skill boards' }, { status: 500 });
  }
}
