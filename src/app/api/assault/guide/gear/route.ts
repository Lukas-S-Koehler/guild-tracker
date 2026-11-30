import { NextRequest, NextResponse } from 'next/server';
import { requireAccess } from '@/lib/access-server';
import { isResponse } from '@/lib/user-auth';
import { createAdminClient } from '@/lib/supabase-server';
import { buildGuideGear, type GuideZoneBuild } from '@/lib/assault-gear-guide';

export const dynamic = 'force-dynamic';

// Prices and the reference profile move slowly (daily syncs); keep a short per-zone cache.
const TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; build: GuideZoneBuild | null }>();

/** Cheapest gear that 2-hits a zone, for the assault guide. No zone → the active assault zone. */
export async function GET(req: NextRequest) {
  const gate = await requireAccess(req, 'assaulter');
  if (isResponse(gate)) return gate;
  const supabase = createAdminClient();

  let zone = new URL(req.url).searchParams.get('zone');
  if (!zone) {
    const { data } = await supabase.from('assault_configs').select('zone_name').eq('active', true).limit(1).maybeSingle();
    zone = (data?.zone_name as string | undefined) ?? 'Isle of Whispers';
  }
  const key = zone.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return NextResponse.json({ zone, build: hit.build });

  const build = await buildGuideGear(zone, supabase);
  cache.set(key, { at: Date.now(), build });
  return NextResponse.json({ zone, build });
}
