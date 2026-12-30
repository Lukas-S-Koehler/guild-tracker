import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-server';
import { verifyAdminOrLeader, isErrorResponse } from '@/lib/auth-helpers';
import { getSameGuildAltMaps } from '@/lib/alt-graph';
import { policyFromSettings, type ExcludedMember, type ExemptRank } from '@/lib/activity-policy';

export const dynamic = 'force-dynamic';

export interface RosterChar { id: string; ign: string; avatar_url: string | null; position: string | null; total_level: number | null }
export interface NotJudgedData {
  exempt_min_rank: ExemptRank;
  excluded: ExcludedMember[];
  roster: RosterChar[];
  /** Same-guild alt links (main → alts), as the activity checks group them. */
  main_to_alts: Record<string, string[]>;
}

const guildOf = (req: NextRequest, auth: { guildId: string }) => new URL(req.url).searchParams.get('guild') || auth.guildId;

// GET /api/admin/not-judged?guild= — roster + alt groups + the guild's "not judged" settings.
export async function GET(req: NextRequest) {
  const auth = await verifyAdminOrLeader(req);
  if (isErrorResponse(auth)) return auth;
  const guildId = guildOf(req, auth);
  if (!auth.isSuperAdmin && guildId !== auth.guildId) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const supabase = createAdminClient();
  const [{ data: cfg }, { data: members, error }] = await Promise.all([
    supabase.from('guild_config').select('settings').eq('guild_id', guildId).maybeSingle(),
    supabase.from('members').select('id, ign, avatar_url, position, total_level, character_id').eq('current_guild_id', guildId).eq('is_active', true),
  ]);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const roster = (members ?? []).filter((m) => m.ign && !/raw activity/i.test(m.ign));
  const { mainToAlts } = await getSameGuildAltMaps(supabase, roster);
  const policy = policyFromSettings(cfg?.settings);

  const body: NotJudgedData = {
    exempt_min_rank: policy.exemptMinRank,
    excluded: policy.excluded,
    roster: roster.map(({ id, ign, avatar_url, position, total_level }) => ({ id, ign, avatar_url, position, total_level })),
    main_to_alts: Object.fromEntries(mainToAlts),
  };
  return NextResponse.json(body);
}

// PUT /api/admin/not-judged?guild= { exempt_min_rank, excluded } — saves only these two keys.
export async function PUT(req: NextRequest) {
  const auth = await verifyAdminOrLeader(req);
  if (isErrorResponse(auth)) return auth;
  const guildId = guildOf(req, auth);
  if (!auth.isSuperAdmin && guildId !== auth.guildId) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const rank = String(body.exempt_min_rank ?? '').toUpperCase();
  if (!['LEADER', 'DEPUTY', 'OFFICER', 'NONE'].includes(rank)) return NextResponse.json({ error: 'Invalid rank' }, { status: 400 });
  const excluded: ExcludedMember[] = (Array.isArray(body.excluded) ? body.excluded : [])
    .filter((e: any) => e && typeof e.member_id === 'string')
    .slice(0, 200)
    .map((e: any) => ({
      member_id: e.member_id,
      ign: String(e.ign ?? '').slice(0, 64),
      reason: e.reason ? String(e.reason).slice(0, 200) : null,
      by: null,
      at: typeof e.at === 'string' ? e.at : new Date().toISOString(),
    }));

  const supabase = createAdminClient();
  const { data: existing } = await supabase.from('guild_config').select('id, settings').eq('guild_id', guildId).maybeSingle();
  if (!existing) return NextResponse.json({ error: 'Save the guild settings first' }, { status: 404 });
  const { error } = await supabase
    .from('guild_config')
    .update({ settings: { ...(existing.settings ?? {}), exempt_min_rank: rank, activity_excluded: excluded }, updated_at: new Date().toISOString() })
    .eq('id', existing.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
