import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-server';
import { requireUser, isResponse } from '@/lib/user-auth';
import { GEAR_TYPES } from '@/lib/gear-guide';

export const dynamic = 'force-dynamic';

/**
 * GET /api/guide/gear — data for /guide/gear (sign-in gated deep dive).
 * Every equipment item (all qualities) with stats, tier modifiers, requirements, upgrade costs and
 * price; upgrade stone prices; zone enemies (real HP); and the user's /combat profiles with saved gear resolved to item ids.
 */
export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const supabase = createAdminClient();

  const [items, stones, profiles, catalog, enemies] = await Promise.all([
    supabase
      .from('items_priced')
      .select('hashed_id, name, type, quality, image_url, vendor_price, market_price, market_price_source, max_tier, details')
      .in('type', GEAR_TYPES),
    supabase.from('items_priced').select('hashed_id, name, image_url, vendor_price, market_price').eq('type', 'UPGRADE_STONE'),
    supabase
      .from('combat_profiles')
      .select('id, ign, character_class, image_url, stats, skills, equipped_pet, gear, settings')
      .eq('user_id', user.id)
      .eq('is_active', true)
      .order('created_at'),
    supabase.from('gear_items').select('id, hashed_item_id'),
    supabase.from('combat_enemies').select('zone_id, zone_name, name, level, health').order('zone_id').order('level'),
  ]);
  const err = [items, stones, profiles, catalog, enemies].find((r) => r.error)?.error;
  if (err) return NextResponse.json({ error: err.message }, { status: 500 });

  const gearHash = new Map((catalog.data ?? []).map((g) => [g.id as number, g.hashed_item_id as string | null]));
  const resolved = (profiles.data ?? []).map((p) => ({
    ...p,
    gear: ((p.gear ?? []) as { slot: string; gear_item_id: number; tier: number }[])
      .map((g) => ({ slot: g.slot, id: gearHash.get(g.gear_item_id) ?? null, tier: g.tier }))
      .filter((g) => g.id),
  }));

  return NextResponse.json({
    items: items.data ?? [],
    stones: (stones.data ?? []).map((s) => ({ id: s.hashed_id, name: s.name, image: s.image_url, price: s.market_price ?? s.vendor_price })),
    profiles: resolved,
    enemies: (enemies.data ?? []).filter((e) => e.health > 0),
  });
}
