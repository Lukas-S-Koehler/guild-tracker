import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-server';

export const dynamic = 'force-dynamic';

const MAX_NAMES = 200;

/**
 * GET /api/guide/images?items=Excalibur,Dragon%20Soulstone&pets=1 — public (guide pages are partly public).
 * In-game image URLs by lower-cased name. Items: `items` catalog (exact name, then name without
 * "(Untradable)"). Pets (`pets=1`): every pet from pet egg inspects (details.pet), plus pets seen on
 * synced /combat profiles for anything without an egg.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const names = Array.from(new Set((sp.get('items') ?? '').split(',').map((n) => n.trim().toLowerCase()).filter(Boolean))).slice(0, MAX_NAMES);
  const wantPets = sp.get('pets') === '1';
  const supabase = createAdminClient();

  const items: Record<string, string> = {};
  if (names.length) {
    const { data } = await supabase.from('items').select('name_key, base_key, image_url').or(`name_key.in.(${names.map(q).join(',')}),base_key.in.(${names.map(q).join(',')})`);
    for (const r of data ?? []) {
      if (!r.image_url) continue;
      if (names.includes(r.name_key)) items[r.name_key] = r.image_url;
      else if (names.includes(r.base_key) && !items[r.base_key]) items[r.base_key] = r.image_url;
    }
  }

  const pets: Record<string, string> = {};
  if (wantPets) {
    const [{ data: eggs }, { data: profiles }] = await Promise.all([
      supabase.from('items').select('details').eq('type', 'PET_EGG'),
      supabase.from('combat_profiles').select('pets'),
    ]);
    for (const p of profiles ?? []) {
      for (const pet of (p.pets ?? []) as { species?: string | null; image_url?: string | null }[]) {
        if (pet.species && pet.image_url) pets[pet.species.toLowerCase()] = pet.image_url;
      }
    }
    // Egg data wins: it's the official pet image, not a skin.
    for (const e of eggs ?? []) {
      const pet = (e.details as { pet?: { name?: string; image_url?: string | null } } | null)?.pet;
      if (pet?.name && pet.image_url) pets[pet.name.toLowerCase()] = pet.image_url;
    }
  }

  return NextResponse.json({ items, pets }, { headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400' } });
}

/** PostgREST in.() value: quote and escape. */
const q = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
