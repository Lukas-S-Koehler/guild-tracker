import type { SupabaseClient } from '@supabase/supabase-js';
import type { IdleMMOApi, ItemSearchHit } from '@/lib/idlemmo-api';
import {
  nameKey, baseKey, categoryFor, tagsFor, linkTwins, isUntradable, type CatalogItem,
} from '@/lib/item-catalog';

/**
 * Item catalog sync (table `items`). Resumable: each run continues where the last one stopped.
 *   1. discover  – page through /v1/item/search (empty query if the API allows it, else a–z / 0–9),
 *                  plus items seen in enemy loot, chest drops and recipes. Full pass, then again weekly.
 *   2. inspect   – /inspect for new items, then anything older than 30 days (is_tradeable, tiers, …).
 *   3. link      – category, tags, untradable → tradable links (DB only).
 *   4. seed      – put tradable twins + shard-shop items into market_cache so the price cron prices them.
 * Run from /api/cron/item-catalog-sync (GitHub, daily) or the admin Price Cache panel (/api/item-catalog).
 */

export type CatalogPhase = 'discover' | 'inspect' | 'link';
const DEFAULT_BUDGET_MS = 260_000;
const DISCOVER_SHARE = 0.5;
const REDISCOVER_DAYS = 7;
const REINSPECT_DAYS = 30;
const MAX_PAGES_PER_QUERY = 300;
const LETTER_QUERIES = 'abcdefghijklmnopqrstuvwxyz0123456789'.split('');

interface DiscoverState { mode: 'all' | 'letters' | null; qi: number; page: number; firstId: string | null; doneAt: string | null }
const FRESH: DiscoverState = { mode: null, qi: 0, page: 1, firstId: null, doneAt: null };

type Row = CatalogItem & { image_url: string | null; description: string | null; category: string | null; tags: string[]; tradable_hashed_id: string | null; base_key: string; inspected_at: string | null };

async function loadAll(supabase: SupabaseClient): Promise<Map<string, Row>> {
  const out = new Map<string, Row>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('items')
      .select('hashed_id, name, image_url, description, type, quality, is_tradeable, max_tier, vendor_price, sources, details, category, tags, tradable_hashed_id, base_key, inspected_at')
      .order('hashed_id').range(from, from + 999);
    if (error) throw new Error(error.message);
    (data ?? []).forEach(r => out.set(r.hashed_id, r as Row));
    if (!data || data.length < 1000) break;
  }
  return out;
}

async function upsertChunks(supabase: SupabaseClient, rows: Record<string, unknown>[]) {
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase.from('items').upsert(rows.slice(i, i + 500), { onConflict: 'hashed_id' });
    if (error) throw new Error(error.message);
  }
}

/** New or changed basics from a search hit / loot reference. Keeps sources additive. */
function basicRow(known: Map<string, Row>, hit: ItemSearchHit, source: string, now: string) {
  const prev = known.get(hit.hashed_id);
  const sources = Array.from(new Set([...(prev?.sources ?? []), source]));
  const row = {
    hashed_id: hit.hashed_id,
    name: hit.name,
    name_key: nameKey(hit.name),
    base_key: baseKey(hit.name),
    type: hit.type ?? prev?.type ?? null,
    quality: hit.quality ?? prev?.quality ?? null,
    vendor_price: hit.vendor_price ?? prev?.vendor_price ?? null,
    // Always send every column: a batch with mixed columns would null the missing ones.
    image_url: hit.image_url ?? prev?.image_url ?? null,
    description: hit.description ?? prev?.description ?? null,
    sources,
    last_seen_at: now,
  };
  known.set(hit.hashed_id, {
    ...(prev ?? { is_tradeable: null, max_tier: null, details: null, category: null, tags: [], tradable_hashed_id: null, inspected_at: null }),
    ...row,
  } as Row);
  return row;
}

/** Equipment / pet eggs inspected before requirements / pet were stored (2026-12-28): inspect again once. */
const EQUIPMENT_TYPES = new Set(['SWORD', 'DAGGER', 'BOW', 'SHIELD', 'HELMET', 'CHESTPLATE', 'GREAVES', 'BOOTS', 'GAUNTLETS']);
function needsGearReinspect(r: { type?: string | null; details?: unknown }) {
  const d = r.details as Record<string, unknown> | null;
  if (r.type === 'PET_EGG') return !d || !('pet' in d);
  if (!r.type || !EQUIPMENT_TYPES.has(r.type)) return false;
  return !d || !('requirements' in d);
}

/** One resumable pass. `supabase` must be the service-role client. `phase` limits it to one step (link always runs). */
export async function runItemCatalogSync(
  supabase: SupabaseClient,
  api: IdleMMOApi,
  opts: { phase?: CatalogPhase | null; budgetMs?: number } = {},
): Promise<Record<string, unknown>> {
  const startedAt = Date.now();
  const only = opts.phase ?? null;
  const TIME_BUDGET_MS = opts.budgetMs ?? DEFAULT_BUDGET_MS;
  const timeLeft = () => TIME_BUDGET_MS - (Date.now() - startedAt);

  const known = await loadAll(supabase);
  const now = new Date().toISOString();
  const report: Record<string, unknown> = { itemsBefore: known.size };

  // ── 1. Discover ───────────────────────────────────────────────────────────
  if (!only || only === 'discover') {
    const { data: st } = await supabase.from('item_sync_state').select('value').eq('key', 'discover').maybeSingle();
    let state: DiscoverState = { ...FRESH, ...(st?.value ?? {}) };
    if (state.doneAt && Date.now() - new Date(state.doneAt).getTime() > REDISCOVER_DAYS * 86400_000) state = { ...FRESH };

    let pages = 0;
    let found = 0;
    const discoverUntil = only ? 0 : TIME_BUDGET_MS * (1 - DISCOVER_SHARE);
    if (!state.doneAt) {
      // Does an empty query list everything? Decide once per pass.
      if (!state.mode) {
        try {
          const probe = await api.searchItems('', 1);
          state.mode = (probe.items?.length ?? 0) > 0 ? 'all' : 'letters';
        } catch {
          state.mode = 'letters';
        }
      }
      const queries = state.mode === 'all' ? [''] : LETTER_QUERIES;
      while (state.qi < queries.length && timeLeft() > discoverUntil) {
        let res;
        try {
          res = await api.searchItems(queries[state.qi], state.page);
        } catch (e) {
          report.discoverError = e instanceof Error ? e.message : String(e);
          break;
        }
        pages++;
        const hits = (res.items ?? []).filter(h => h?.hashed_id && h?.name);
        const lastPage = res.pagination?.last_page;
        // Stop a query when it runs dry, passes last_page, or the API ignores `page` (same first item again).
        const repeated = state.page > 1 && hits[0]?.hashed_id === state.firstId;
        if (hits.length && !repeated) {
          await upsertChunks(supabase, hits.map(h => basicRow(known, h, 'search', now)));
          found += hits.length;
        }
        if (state.page === 1) state.firstId = hits[0]?.hashed_id ?? null;
        const more = hits.length > 0 && !repeated && state.page < MAX_PAGES_PER_QUERY && (lastPage ? state.page < lastPage : true);
        if (more) state.page++;
        else { state.qi++; state.page = 1; state.firstId = null; }
      }
      if (state.qi >= queries.length) state.doneAt = now;
      await supabase.from('item_sync_state').upsert({ key: 'discover', value: state, updated_at: now });
    }

    // Items referenced by enemy loot (DB, no API calls).
    const { data: enemies } = await supabase.from('combat_enemies').select('loot');
    const lootRows: Record<string, unknown>[] = [];
    for (const e of enemies ?? []) {
      for (const l of (e.loot ?? []) as Array<{ hashed_item_id: string; name: string; quality?: string; image_url?: string | null }>) {
        if (!l?.hashed_item_id || !l.name) continue;
        const prev = known.get(l.hashed_item_id);
        if (prev?.sources.includes('enemy_loot')) continue;
        lootRows.push(basicRow(known, { hashed_id: l.hashed_item_id, name: l.name, quality: l.quality, image_url: l.image_url }, 'enemy_loot', now));
      }
    }
    await upsertChunks(supabase, lootRows);

    report.discover = { mode: state.mode, query: state.qi, page: state.page, done: !!state.doneAt, pages, found, fromLoot: lootRows.length };
  }

  // ── 2. Inspect ────────────────────────────────────────────────────────────
  if (!only || only === 'inspect') {
    const staleBefore = Date.now() - REINSPECT_DAYS * 86400_000;
    const queue = Array.from(known.values())
      .filter(r => !r.inspected_at || new Date(r.inspected_at).getTime() < staleBefore || needsGearReinspect(r))
      .sort((a, b) => (a.inspected_at ? new Date(a.inspected_at).getTime() : 0) - (b.inspected_at ? new Date(b.inspected_at).getTime() : 0));
    let inspected = 0;
    const failed: string[] = [];
    const refs: Record<string, unknown>[] = [];
    for (const r of queue) {
      if (timeLeft() < 15_000) break;
      try {
        const it = await api.inspectItem(r.hashed_id);
        if (!it) { failed.push(r.name); continue; }
        const details = {
          stats: it.stats ?? null, tier_modifiers: it.tier_modifiers ?? null, effects: it.effects ?? null,
          recipe: it.recipe ?? null, chest_drops: it.chest_drops ?? null,
          requirements: it.requirements ?? null, upgrade_requirements: it.upgrade_requirements ?? null,
          pet: it.pet ? { name: it.pet.name, image_url: it.pet.image_url } : null,
        };
        const row = {
          ...basicRow(known, { ...it, hashed_id: r.hashed_id, name: it.name || r.name }, r.sources[0] ?? 'search', now),
          sources: r.sources.length ? r.sources : ['search'],
          is_tradeable: typeof it.is_tradeable === 'boolean' ? it.is_tradeable : null,
          max_tier: it.max_tier ?? null,
          details,
          inspected_at: now,
        };
        await upsertChunks(supabase, [row]);
        Object.assign(known.get(r.hashed_id)!, row);
        inspected++;
        // Items this one points at (chest drops, recipe materials/result) join the catalog too.
        const pointers = [
          ...(it.chest_drops ?? []).map(d => ({ id: d.hashed_item_id, name: d.item_name, src: 'chest_drop' })),
          ...(it.recipe?.materials ?? []).map(m => ({ id: m.hashed_item_id, name: m.item_name, src: 'recipe' })),
          ...(it.recipe?.result ? [{ id: it.recipe.result.hashed_item_id, name: it.recipe.result.item_name, src: 'recipe' }] : []),
        ];
        for (const p of pointers) {
          if (p.id && p.name && !known.has(p.id)) refs.push(basicRow(known, { hashed_id: p.id, name: p.name }, p.src, now));
        }
      } catch (e) {
        failed.push(r.name);
        if (e instanceof Error && /429/.test(e.message)) break;
      }
    }
    await upsertChunks(supabase, refs);
    report.inspect = { inspected, queued: queue.length, failed: failed.slice(0, 20), failedCount: failed.length, newFromRefs: refs.length };
  }

  // ── 3. Link + tag (DB only) ───────────────────────────────────────────────
  const all = Array.from(known.values());
  const links = linkTwins(all);
  const twinTargets = new Set(links.values());
  const unknownTypes = new Set<string>();
  const changed: Record<string, unknown>[] = [];
  for (const r of all) {
    const category = categoryFor(r.type);
    if (category === 'other' && r.type) unknownTypes.add(r.type);
    const tags = tagsFor(r, { hasUntradableTwin: twinTargets.has(r.hashed_id), category });
    const tradable = links.get(r.hashed_id) ?? null;
    const bk = baseKey(r.name);
    if (r.category !== category || r.tradable_hashed_id !== tradable || r.base_key !== bk || r.tags.join('|') !== tags.join('|')) {
      changed.push({ hashed_id: r.hashed_id, name: r.name, name_key: nameKey(r.name), base_key: bk, category, tags, tradable_hashed_id: tradable });
      Object.assign(r, { category, tags, tradable_hashed_id: tradable, base_key: bk });
    }
  }
  await upsertChunks(supabase, changed);

  // ── 3b. Correct gear_items names from the API (matched by hashed id; e.g. seed said "Soulguard Armor",
  // the game says "Soulguard Armour"). Old price rows under the wrong name are dropped; the price cron
  // seeds the right name next run.
  const renamed: string[] = [];
  const { data: gear } = await supabase.from('gear_items').select('id, name, hashed_item_id').not('hashed_item_id', 'is', null);
  for (const g of gear ?? []) {
    const real = known.get(g.hashed_item_id)?.name;
    if (!real || real === g.name) continue;
    const { error } = await supabase.from('gear_items').update({ name: real }).eq('id', g.id);
    if (error) continue;
    await supabase.from('market_cache').delete().eq('item_name', g.name);
    renamed.push(`${g.name} → ${real}`);
  }
  report.gearRenamed = renamed;

  // ── 4. Seed market_cache: tradable twins + shard-shop items get priced daily ──
  const toPrice = all.filter(r => !isUntradable(r) && (twinTargets.has(r.hashed_id) || r.tags.includes('shard-shop')));
  const cachedNames = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase.from('market_cache').select('item_name').range(from, from + 999);
    (data ?? []).forEach(m => cachedNames.add(nameKey(m.item_name)));
    if (!data || data.length < 1000) break;
  }
  const newToPrice = toPrice.filter(r => !cachedNames.has(nameKey(r.name)));
  if (newToPrice.length) {
    await supabase.from('market_cache').upsert(
      newToPrice.map(r => ({ item_name: nameKey(r.name), item_id: r.hashed_id, price: 0, cached_at: new Date(0).toISOString() })),
      { onConflict: 'item_name', ignoreDuplicates: true },
    );
  }

  return {
    success: true,
    ...report,
    itemsAfter: known.size,
    linked: links.size,
    retagged: changed.length,
    priceTracked: toPrice.length,
    priceSeeded: newToPrice.length,
    unknownTypes: Array.from(unknownTypes).sort(),
    tookMs: Date.now() - startedAt,
  };
}
