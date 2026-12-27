import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-server';
import { verifySuperAdmin, isErrorResponse } from '@/lib/auth-helpers';
import { IdleMMOApi } from '@/lib/idlemmo-api';
import { runItemCatalogSync, type CatalogPhase } from '@/lib/item-catalog-sync';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const SUPER_ADMIN_USER_ID = '5f33bb41-86ab-4024-a1da-6a2fea5fb36b';
const PHASES: CatalogPhase[] = ['discover', 'inspect', 'link'];

// GET /api/item-catalog — catalog stats + a few linked twins to spot-check
export async function GET(req: NextRequest) {
  const auth = await verifySuperAdmin(req);
  if (isErrorResponse(auth)) return auth;
  const supabase = createAdminClient();

  const count = async (build: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => {
    const { count: n, error } = await build(base());
    if (error) throw new Error(error.message);
    return n ?? 0;
  };
  const base = () => supabase.from('items').select('hashed_id', { count: 'exact', head: true });

  try {
    const [total, inspected, untradable, linked, tradableUnknown, state, pairs] = await Promise.all([
      count(q => q),
      count(q => q.not('inspected_at', 'is', null)),
      count(q => q.contains('tags', ['untradable'])),
      count(q => q.not('tradable_hashed_id', 'is', null)),
      count(q => q.contains('tags', ['tradable-unknown'])),
      supabase.from('item_sync_state').select('value, updated_at').eq('key', 'discover').maybeSingle().then(r => r.data),
      supabase.from('items_priced').select('name, tradable_name, market_price, category, quality')
        .not('tradable_hashed_id', 'is', null).order('name').limit(25).then(r => r.data ?? []),
    ]);
    return NextResponse.json({ total, inspected, untradable, linked, tradableUnknown, discover: state, pairs });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const missing = /relation .*items.* does not exist|Could not find the table/i.test(msg);
    return NextResponse.json({ error: missing ? 'Run database/item-catalog.sql first.' : msg, missing }, { status: missing ? 200 : 500 });
  }
}

// POST /api/item-catalog { phase?: 'discover'|'inspect'|'link', budgetSeconds?: number } — run one sync pass now
export async function POST(req: NextRequest) {
  const auth = await verifySuperAdmin(req);
  if (isErrorResponse(auth)) return auth;
  const body = await req.json().catch(() => ({}));
  const phase = PHASES.includes(body.phase) ? (body.phase as CatalogPhase) : null;
  const budgetMs = Math.min(Math.max(Number(body.budgetSeconds) || 260, 20), 280) * 1000;

  const supabase = createAdminClient();
  const { data: keyRow } = await supabase.from('user_api_keys').select('api_key').eq('user_id', SUPER_ADMIN_USER_ID).single();
  if (!keyRow?.api_key) return NextResponse.json({ error: 'No API key configured for super admin.' }, { status: 400 });

  try {
    return NextResponse.json(await runItemCatalogSync(supabase, new IdleMMOApi(keyRow.api_key), { phase, budgetMs }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
