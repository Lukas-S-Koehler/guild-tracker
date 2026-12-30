import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-server';
import { verifyAnyGuildAccess, isErrorResponse } from '@/lib/auth-helpers';
import { IdleMMOApi, type GuildHallBlueprint, type GuildHallResponse } from '@/lib/idlemmo-api';

export const dynamic = 'force-dynamic';

const CACHE_MS = 5 * 60_000;
const cache = new Map<string, { at: number; body: HallView }>();

export interface HallNeed { item: string; image_url: string | null; needed: number; current: number | null; price: number | null }
export interface HallBuilding {
  key: string;
  name: string;
  image_url: string | null;
  type: string;
  status: string;
  status_key: string;
  /** 0–100, null when the API gives no repair info. */
  condition: number | null;
  can_repair: boolean;
  ends_at: string | null;
  build: HallNeed[];
  repair: HallNeed[];
  upgrade: { name: string; needs: HallNeed[] } | null;
}
export interface HallView {
  name: string;
  location: string | null;
  slots: { total: number | null; occupied: number | null; free: number | null; remaining: number };
  buildings: HallBuilding[];
  stockpile: Array<{ item: string; image_url: string | null; quantity: number; price: number | null }>;
  /** Buildings the guild tracks (Admin → Guilds → buildings; the Discord guild hall post uses the same list), lower-case keys. */
  tracked: string[];
  updated_at: string;
  fetched_at: string;
}

function needs(bp: GuildHallBlueprint | null | undefined, prices: Map<string, number>): HallNeed[] {
  return (bp?.requirements ?? []).map((r) => ({
    item: r.item.name,
    image_url: r.item.image_url,
    needed: r.quantity.needed,
    current: r.quantity.current,
    price: prices.get(r.item.name.toLowerCase()) ?? null,
  }));
}

function toView(data: GuildHallResponse, prices: Map<string, number>, tracked: string[]): HallView {
  const hall = data.guild_hall;
  const stock = new Map<string, { item: string; image_url: string | null; quantity: number; price: number | null }>();
  const buildings: HallBuilding[] = hall.upgrades.map((u) => {
    const build = needs(u.blueprint, prices);
    const repair = needs(u.repair?.blueprint, prices);
    const upNeeds = needs(u.available_upgrade, prices);
    // The API only shows stockpile amounts next to requirements; collect them all.
    for (const n of [...build, ...repair, ...upNeeds]) {
      if (n.current != null && !stock.has(n.item.toLowerCase())) {
        stock.set(n.item.toLowerCase(), { item: n.item, image_url: n.image_url, quantity: n.current, price: n.price });
      }
    }
    const pct = u.repair ? parseInt(u.repair.condition_percentage.replace('%', ''), 10) : NaN;
    return {
      key: u.blueprint.key,
      name: u.blueprint.name,
      image_url: u.blueprint.image_url,
      type: u.blueprint.type,
      status: u.status.readable,
      status_key: u.status.key,
      condition: Number.isFinite(pct) ? pct : null,
      can_repair: u.repair?.can_repair ?? false,
      ends_at: u.ends_at,
      build,
      repair,
      upgrade: u.available_upgrade ? { name: u.available_upgrade.name, needs: upNeeds } : null,
    };
  });
  return {
    name: hall.name,
    location: hall.location?.name ?? null,
    slots: hall.slots,
    buildings,
    stockpile: Array.from(stock.values()).sort((a, b) => b.quantity - a.quantity),
    tracked,
    updated_at: data.endpoint_updates_at,
    fetched_at: new Date().toISOString(),
  };
}

// GET /api/guild-activity/hall — live guild hall (buildings, repair needs, stockpile) via the guild's API key.
export async function GET(req: NextRequest) {
  const auth = await verifyAnyGuildAccess(req);
  if (isErrorResponse(auth)) return auth;
  const { guildId } = auth;

  const hit = cache.get(guildId);
  if (hit && Date.now() - hit.at < CACHE_MS) return NextResponse.json(hit.body);

  const supabase = createAdminClient();
  const { data: config } = await supabase.from('guild_config').select('api_key, settings').eq('guild_id', guildId).maybeSingle();
  if (!config?.api_key || config.api_key === 'placeholder') {
    return NextResponse.json({ error: 'No API key saved for this guild (Admin → Guilds).' }, { status: 404 });
  }

  try {
    const data = await new IdleMMOApi(config.api_key).getGuildHall(guildId);
    const names = new Set<string>();
    for (const u of data.guild_hall.upgrades) {
      for (const bp of [u.blueprint, u.repair?.blueprint, u.available_upgrade]) for (const r of bp?.requirements ?? []) { names.add(r.item.name); names.add(r.item.name.toLowerCase()); }
    }
    const prices = new Map<string, number>();
    if (names.size) {
      const { data: cached } = await supabase.from('market_cache').select('item_name, price').in('item_name', Array.from(names));
      for (const c of cached ?? []) prices.set(String(c.item_name).toLowerCase(), Number(c.price) || 0);
    }
    const tracked: string[] = Array.isArray(config.settings?.active_buildings) ? config.settings.active_buildings.map((k: string) => String(k).toLowerCase()) : [];
    const body = toView(data, prices, tracked);
    cache.set(guildId, { at: Date.now(), body });
    return NextResponse.json(body);
  } catch (err) {
    console.error('[guild-activity/hall]', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to load guild hall' }, { status: 502 });
  }
}
