import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-server';
import { getAllClaimLocks, reviewableGuildIds } from '@/lib/account-service';
import { requireUser, isResponse } from '@/lib/user-auth';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/claims/stats — header numbers for the Claims & Access tab.
 * Scoped like the claims list: super admin sees every active guild, officers+
 * only the guilds they review. "Linked" = character covered by an approved
 * claim (claims cover the whole alt bundle).
 */
export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;

  const supabase = createAdminClient();
  const allowed = await reviewableGuildIds(user, supabase);
  if (allowed && allowed.length === 0) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const [{ data: guildRows }, { data: memberRows }, { data: accessRows }, { data: claimRows }, locks] = await Promise.all([
    supabase.from('guilds').select('id, name, nickname, is_active, display_order').order('display_order'),
    supabase.from('members').select('id, current_guild_id').eq('is_active', true).not('current_guild_id', 'is', null).limit(5000),
    supabase.from('guild_leaders').select('user_id, guild_id, source'),
    supabase.from('user_characters').select('status, reviewed_at, member:members!inner(current_guild_id)').limit(5000),
    getAllClaimLocks(supabase),
  ]);

  const guilds = (guildRows ?? []).filter((g) => g.is_active !== false && (!allowed || allowed.includes(g.id)));
  const inScope = new Set(guilds.map((g) => g.id as string));
  const members = (memberRows ?? []).filter((m) => inScope.has(m.current_guild_id as string));

  const perGuild = guilds.map((g) => {
    const roster = members.filter((m) => m.current_guild_id === g.id);
    return {
      id: g.id as string,
      tag: (g.nickname || g.name) as string,
      members: roster.length,
      linked: roster.filter((m) => locks.get(m.id)?.status === 'approved').length,
      pending: roster.filter((m) => locks.get(m.id)?.status === 'pending').length,
    };
  });

  const access = (accessRows ?? []).filter((r) => inScope.has(r.guild_id));
  const claims = (claimRows ?? []).filter((c) => {
    const gid = (c.member as unknown as { current_guild_id: string | null }).current_guild_id;
    return gid && inScope.has(gid);
  });
  const weekAgo = Date.now() - 7 * 86_400_000;

  // Website accounts: only the super admin sees the global total.
  let websiteUsers: { total: number; new_7d: number } | null = null;
  if (!allowed) {
    let total = 0;
    let fresh = 0;
    for (let page = 1; page < 50; page++) {
      const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) break;
      total += data.users.length;
      fresh += data.users.filter((u) => new Date(u.created_at).getTime() >= weekAgo).length;
      if (data.users.length < 1000) break;
    }
    websiteUsers = { total, new_7d: fresh };
  }

  return NextResponse.json({
    scope: allowed ? 'own' : 'all',
    website_users: websiteUsers,
    users_with_access: new Set(access.map((r) => r.user_id)).size,
    manual_overrides: access.filter((r) => (r.source ?? 'manual') === 'manual').length,
    guild_members: members.length,
    linked_members: perGuild.reduce((n, g) => n + g.linked, 0),
    pending_claims: claims.filter((c) => c.status === 'pending').length,
    approved_7d: claims.filter((c) => c.status === 'approved' && c.reviewed_at && new Date(c.reviewed_at).getTime() >= weekAgo).length,
    guilds: perGuild,
  });
}
