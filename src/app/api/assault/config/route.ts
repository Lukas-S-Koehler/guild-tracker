import { NextRequest, NextResponse } from 'next/server';
import { verifyAuth, isErrorResponse } from '@/lib/auth-helpers';
import { getAssaultConfig, upsertAssaultConfig } from '@/lib/assault-service';
import { applyZoneSelection } from '@/lib/assault-plan';
import { MAX_WAVES } from '@/lib/assault-plan-static';

export const dynamic = 'force-dynamic';

const EDITABLE_KEYS = [
  'active',
  'launch_time_utc',
  'zone_name',
  'level_range',
  'shrine_info',
  'enemy_priority',
  'wave_count',
  'wave_overrides',
  'discord_guild_id',
  'announcement_channel_id',
  'member_role_id',
  'staff_role_id',
  'skip_date',
  'paused_until',
  'weekdays',
  'season_start',
  'season_end',
] as const;

export async function GET(req: NextRequest) {
  const auth = await verifyAuth(req, 'OFFICER');
  if (isErrorResponse(auth)) return auth;
  try {
    const config = await getAssaultConfig(auth.guildId);
    return NextResponse.json({ config });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await verifyAuth(req, 'OFFICER');
  if (isErrorResponse(auth)) return auth;
  try {
    const body = await req.json();
    const patch: Record<string, unknown> = {};
    for (const key of EDITABLE_KEYS) {
      if (key in body) patch[key] = body[key];
    }
    // Assault length: 1–13 one-hour waves, per-date overrides keyed YYYY-MM-DD.
    if ('wave_count' in patch) {
      const n = Number(patch.wave_count);
      if (!Number.isInteger(n) || n < 1 || n > MAX_WAVES) return NextResponse.json({ error: `wave_count must be 1–${MAX_WAVES}` }, { status: 400 });
      patch.wave_count = n;
    }
    if ('wave_overrides' in patch) {
      const o = patch.wave_overrides;
      if (o == null || typeof o !== 'object' || Array.isArray(o)) return NextResponse.json({ error: 'wave_overrides must be an object' }, { status: 400 });
      const clean: Record<string, number> = {};
      for (const [d, v] of Object.entries(o as Record<string, unknown>)) {
        const n = Number(v);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !Number.isInteger(n) || n < 1 || n > MAX_WAVES) {
          return NextResponse.json({ error: `Bad wave override ${d}: ${String(v)}` }, { status: 400 });
        }
        clean[d] = n;
      }
      patch.wave_overrides = clean;
    }
    // Picking a location derives zone name/id/key, level range, shrine and gold-ranked enemies.
    if (body.zone_id != null) {
      await applyZoneSelection(auth.guildId, Number(body.zone_id));
    }
    if (Object.keys(patch).length === 0 && body.zone_id != null) {
      return NextResponse.json({ config: await getAssaultConfig(auth.guildId) });
    }
    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: 'No editable fields in body' }, { status: 400 });
    }
    if (body.zone_id != null) {
      for (const k of ['zone_name', 'level_range', 'shrine_info', 'enemy_priority']) delete patch[k];
    }
    const config = await upsertAssaultConfig(auth.guildId, patch);
    return NextResponse.json({ config });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
