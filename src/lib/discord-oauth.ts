/**
 * "Continue with Discord" (Supabase Discord OAuth provider).
 * The OAuth identity gives us the Discord user id, which is all linkDiscordToUser needs: it links the
 * site account and auto-claims when staff already mapped that Discord to a character (same as /claim).
 *
 * Supabase setup (dashboard, once): Authentication → Providers → Discord on, with the Discord app's
 * client id + secret; Discord developer portal → OAuth2 → redirect
 * `https://<project>.supabase.co/auth/v1/callback`. Site URL + redirect URLs in Supabase must include
 * `<site>/auth/callback`. For "Connect Discord" on an email account: enable manual identity linking.
 */
import { supabase } from '@/lib/supabase';

export const DISCORD_SCOPES = 'identify email';

const callbackUrl = (next?: string) =>
  `${window.location.origin}/auth/callback${next ? `?next=${encodeURIComponent(next)}` : ''}`;

/** Sign in or sign up with Discord. */
export async function signInWithDiscord(next?: string) {
  return supabase.auth.signInWithOAuth({ provider: 'discord', options: { redirectTo: callbackUrl(next), scopes: DISCORD_SCOPES } });
}

/** Add Discord login to the signed-in (email) account. */
export async function connectDiscordLogin(next = '/settings') {
  return supabase.auth.linkIdentity({ provider: 'discord', options: { redirectTo: callbackUrl(next), scopes: DISCORD_SCOPES } });
}
