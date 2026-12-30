import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient, createServerClient } from '@/lib/supabase-server';
import { linkDiscordToUser } from '@/lib/discord-link';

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

  const res = await linkDiscordToUser(createAdminClient(), user.id, discordId, username);
  if (!res.ok) return NextResponse.json({ linked: false, error: res.error }, { status: 409 });
  return NextResponse.json({ linked: true, ...res, discord_username: username });
}
