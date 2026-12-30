import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient, createServerClient } from '@/lib/supabase-server';
import { getLinkByDiscord, linkDiscordToUser } from '@/lib/discord-link';

/** A Discord-only account younger than this, with nothing on it, counts as an accidental duplicate. */
const ORPHAN_MAX_AGE_MS = 15 * 60_000;

export const dynamic = 'force-dynamic';

/**
 * POST /api/account/discord-oauth — after a Discord OAuth sign-in (or identity link), link the Discord id
 * from the Supabase identity to the site account. Same trust and auto-claim as /claim in Discord.
 */
export async function POST(req: NextRequest) {
  const { data: { user }, error } = await createServerClient(req).auth.getUser();
  if (error || !user) return NextResponse.json({ error: 'Unauthorized - Please sign in' }, { status: 401 });

  const identity = user.identities?.find((i) => i.provider === 'discord');
  const data = (identity?.identity_data ?? {}) as Record<string, any>;
  const discordId = String(data.provider_id ?? data.sub ?? identity?.id ?? '');
  if (!identity || !/^\d{5,25}$/.test(discordId)) {
    return NextResponse.json({ linked: false, reason: 'no_discord_identity' });
  }
  const username = String(data.custom_claims?.global_name ?? data.full_name ?? data.user_name ?? data.name ?? 'Discord user');

  const admin = createAdminClient();

  // Discord already belongs to an existing site account (linked via /claim), and this sign-in just created
  // a fresh, empty Discord-only account (Supabase didn't merge them: different or unverified email).
  // Remove the empty one so the member can sign in with email and press "Connect Discord login" once.
  const owner = await getLinkByDiscord(admin, discordId);
  if (owner && owner.user_id !== user.id) {
    const onlyDiscord = (user.identities ?? []).every((i) => i.provider === 'discord');
    const fresh = Date.now() - new Date(user.created_at).getTime() < ORPHAN_MAX_AGE_MS;
    const [{ count: claims }, { count: roles }, { count: links }] = await Promise.all([
      admin.from('user_characters').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
      admin.from('guild_leaders').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
      admin.from('user_discord_links').select('user_id', { count: 'exact', head: true }).eq('user_id', user.id),
    ]);
    if (onlyDiscord && fresh && !claims && !roles && !links) {
      const { error: delErr } = await admin.auth.admin.deleteUser(user.id);
      if (!delErr) return NextResponse.json({ linked: false, existing_account: true });
      console.error('[discord-oauth] orphan cleanup failed:', delErr.message);
    }
  }

  const res = await linkDiscordToUser(admin, user.id, discordId, username);
  if (!res.ok) return NextResponse.json({ linked: false, error: res.error }, { status: 409 });
  return NextResponse.json({ linked: true, ...res, discord_username: username });
}
