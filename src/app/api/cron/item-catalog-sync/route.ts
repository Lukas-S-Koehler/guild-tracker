import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-server';
import { IdleMMOApi } from '@/lib/idlemmo-api';
import { runItemCatalogSync, type CatalogPhase } from '@/lib/item-catalog-sync';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const SUPER_ADMIN_USER_ID = '5f33bb41-86ab-4024-a1da-6a2fea5fb36b';
const PHASES: CatalogPhase[] = ['discover', 'inspect', 'link'];

/** Daily item catalog sync (GitHub item-catalog-sync.yml). POST ?phase=discover|inspect|link for one step. */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const p = req.nextUrl.searchParams.get('phase') as CatalogPhase | null;
  const phase = p && PHASES.includes(p) ? p : null;

  const supabase = createAdminClient();
  const { data: keyRow } = await supabase.from('user_api_keys').select('api_key').eq('user_id', SUPER_ADMIN_USER_ID).single();
  if (!keyRow?.api_key) return NextResponse.json({ error: 'No API key configured for super admin' }, { status: 400 });

  try {
    return NextResponse.json(await runItemCatalogSync(supabase, new IdleMMOApi(keyRow.api_key), { phase }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
