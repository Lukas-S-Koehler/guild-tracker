import { NextRequest, NextResponse } from 'next/server';
import { refreshAllZoneSnapshots } from '@/lib/assault-plan';
import { createAdminClient } from '@/lib/supabase-server';
import { IdleMMOApi } from '@/lib/idlemmo-api';
import { runPriceSync } from '@/lib/price-sync';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// Stop starting new batches before Vercel's maxDuration kills the function (504).
const TIME_BUDGET_MS = 240_000;

const SUPER_ADMIN_USER_ID = '5f33bb41-86ab-4024-a1da-6a2fea5fb36b';

function verifyCronSecret(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const auth = req.headers.get('authorization');
  return auth === `Bearer ${secret}`;
}

/** Daily market price sync (GitHub price-cache-sync.yml). Logic: src/lib/price-sync.ts. */
export async function POST(req: NextRequest) {
  if (!verifyCronSecret(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = createAdminClient();
  const { data: keyRow } = await supabase
    .from('user_api_keys')
    .select('api_key')
    .eq('user_id', SUPER_ADMIN_USER_ID)
    .single();

  if (!keyRow?.api_key) {
    return NextResponse.json({ error: 'No API key configured for super admin' }, { status: 400 });
  }

  let result;
  try {
    result = await runPriceSync(supabase, new IdleMMOApi(keyRow.api_key), { budgetMs: TIME_BUDGET_MS });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }

  let zonesRefreshed = 0;
  try { zonesRefreshed = await refreshAllZoneSnapshots(); } catch { /* non-fatal */ }

  return NextResponse.json({
    success: true,
    zones_refreshed: zonesRefreshed,
    total: result.total,
    processed: result.processed,
    partial: result.partial,
    updated: result.updated,
    priced_by_catalog_id: result.pricedByCatalogId,
    failed: result.failed,
  });
}
