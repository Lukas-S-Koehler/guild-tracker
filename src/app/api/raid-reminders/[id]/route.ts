import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-server';
import { verifySuperAdmin, isErrorResponse } from '@/lib/auth-helpers';
import { RAID_TZ, utcHHMMFor } from '@/lib/raid-time';

export const dynamic = 'force-dynamic';

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await verifySuperAdmin(req);
  if (isErrorResponse(auth)) return auth;

  const body = await req.json();
  const allowed: Record<string, unknown> = {};
  for (const key of ['name', 'time_local', 'discord_channel_id', 'message', 'role_ping_id', 'enabled', 'days_of_week']) {
    if (key in body) allowed[key] = body[key];
  }
  // time_local = CET/CEST wall-clock time; time_utc is derived (today's equivalent, display only).
  if ('time_local' in allowed) {
    const t = String(allowed.time_local ?? '');
    if (!/^\d{2}:\d{2}(:\d{2})?$/.test(t)) {
      return NextResponse.json({ error: 'time_local must be HH:MM or HH:MM:SS' }, { status: 400 });
    }
    allowed.time_local = `${t.slice(0, 5)}:00`;
    allowed.timezone = RAID_TZ;
    allowed.time_utc = `${utcHHMMFor(t.slice(0, 5))}:00`;
  }
  if ('days_of_week' in allowed) {
    const d = allowed.days_of_week;
    if (d != null) {
      if (!Array.isArray(d) || !d.every(x => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 6)) {
        return NextResponse.json({ error: 'days_of_week must be int[] with values 0..6' }, { status: 400 });
      }
      const clean = Array.from(new Set(d as number[])).sort();
      allowed.days_of_week = clean.length === 0 ? null : clean;
    }
  }
  allowed.updated_at = new Date().toISOString();

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from('raid_reminders')
    .update(allowed)
    .eq('id', params.id)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await verifySuperAdmin(req);
  if (isErrorResponse(auth)) return auth;

  const supabase = createAdminClient();
  const { error } = await supabase.from('raid_reminders').delete().eq('id', params.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
