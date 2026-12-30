import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-server';
import { verifySuperAdminOrRole, isErrorResponse } from '@/lib/auth-helpers';

export const dynamic = 'force-dynamic';

/**
 * PATCH /api/activity/edit
 * Edit a specific daily_log entry
 */
export async function PATCH(req: NextRequest) {
  const auth = await verifySuperAdminOrRole(req, 'OFFICER');
  if (isErrorResponse(auth)) return auth;

  const { guildId } = auth;
  const supabase = createAdminClient(); // role checked above; writes stay scoped to guild_id
  const body = await req.json();
  const { log_id, raids, gold_donated, deposits_gold, met_requirement } = body as {
    log_id: string;
    raids?: number;
    gold_donated?: number;
    deposits_gold?: number;
    /** Explicit verdict from the officer. Left out = keep what the processor stored (bank included). */
    met_requirement?: boolean;
  };

  if (!log_id) {
    return NextResponse.json({ error: 'log_id is required' }, { status: 400 });
  }

  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);
  const updates: Record<string, any> = { updated_at: new Date().toISOString() };
  if (num(raids) !== undefined) updates.raids = num(raids);
  if (num(gold_donated) !== undefined) updates.gold_donated = num(gold_donated);
  if (num(deposits_gold) !== undefined) updates.deposits_gold = num(deposits_gold);
  if (typeof met_requirement === 'boolean') updates.met_requirement = met_requirement;

  // Update the log
  const { error } = await supabase
    .from('daily_logs')
    .update(updates)
    .eq('id', log_id)
    .eq('guild_id', guildId);

  if (error) {
    console.error('[Edit Activity] Error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  console.log(`✅ Updated activity log ${log_id}`);
  return NextResponse.json({ success: true });
}
