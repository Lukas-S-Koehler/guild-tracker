import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase-server';
import { verifyAnyGuildAccess, isErrorResponse } from '@/lib/auth-helpers';
import { getSameGuildAltMaps } from '@/lib/alt-graph';
import { exemptIdsFor, policyFromSettings } from '@/lib/activity-policy';
import { contributionCounted, contributionItem, contributionKind } from '@/lib/contributions';
import type { GridCell, GridMember } from '@/lib/activity-grid';
import { addDays, fetchAllRows, gameDayOf, gameDayStartIso, parseRange, rangeStart, isMembershipEvent } from '@/lib/activity-range';

export const dynamic = 'force-dynamic';

// GET /api/guild-activity/grid?range=7d|14d|30d|all
// Member × game-day grid for the activity page. Alts are folded into their main's row.
export async function GET(req: NextRequest) {
  const auth = await verifyAnyGuildAccess(req);
  if (isErrorResponse(auth)) return auth;
  const { guildId } = auth;
  const supabase = createAdminClient();

  const range = parseRange(new URL(req.url).searchParams.get('range'));
  const today = gameDayOf();

  try {
    const [{ data: config }, { data: members, error: mErr }] = await Promise.all([
      supabase.from('guild_config').select('settings, donation_requirement').eq('guild_id', guildId).maybeSingle(),
      supabase
        .from('members')
        .select('id, ign, idlemmo_id, avatar_url, position, total_level, first_seen, created_at, character_id')
        .eq('current_guild_id', guildId)
        .eq('is_active', true),
    ]);
    if (mErr) throw new Error(mErr.message);
    const policy = policyFromSettings(config?.settings, config?.donation_requirement);
    const roster = (members ?? []).filter((m) => m.ign && !/raw activity/i.test(m.ign));
    const ids = roster.map((m) => m.id);

    // "All" starts at the guild's first log.
    let start = rangeStart(range, today);
    if (!start) {
      const { data: first } = await supabase
        .from('daily_logs').select('log_date').eq('guild_id', guildId).order('log_date').limit(1).maybeSingle();
      start = first?.log_date ?? today;
    }
    const startDay: string = start!;

    const [logs, events, awayRows] = await Promise.all([
      ids.length
        ? fetchAllRows<{ id: string; member_id: string; log_date: string; raids: number; gold_donated: number; deposits_gold: number; met_requirement: boolean; bank_used: number | null; bank_earned: number | null }>(
            (from, to) => supabase
              .from('daily_logs')
              .select('id, member_id, log_date, raids, gold_donated, deposits_gold, met_requirement, bank_used, bank_earned')
              .eq('guild_id', guildId)
              .in('member_id', ids)
              .gte('log_date', startDay)
              .order('id')
              .range(from, to),
          )
        : Promise.resolve([]),
      fetchAllRows<{ character_name: string | null; type: string; created_at: string }>(
        (from, to) => supabase
          .from('guild_activity_events')
          .select('character_name, type, created_at')
          .eq('guild_id', guildId)
          .gte('created_at', gameDayStartIso(startDay))
          .order('created_at')
          .range(from, to),
      ),
      supabase.from('away_periods').select('member_ids, starts_on, ends_on, ended_at').gte('ends_on', startDay).lte('starts_on', today),
    ]);

    // Fold alts into mains (same grouping as auto-warn and the inactivity report).
    const { mainToAlts, altToMain } = await getSameGuildAltMaps(supabase, roster);
    const rowOf = (id: string) => altToMain.get(id) ?? id;
    const byId = new Map(roster.map((m) => [m.id, m]));
    const idByName = new Map(roster.map((m) => [(m.idlemmo_id ?? m.ign).toLowerCase(), m.id]));

    // Not judged: exempt rank + exclude list and their same-guild alts (same rule as the warnings).
    const exemptChars = exemptIdsFor(policy, roster, mainToAlts, altToMain);
    const exempt = new Set(Array.from(exemptChars).map(rowOf));

    const rows = new Map<string, GridMember>();
    for (const m of roster) {
      if (altToMain.has(m.id)) continue;
      const alts = (mainToAlts.get(m.id) ?? []).map((a) => byId.get(a)).filter(Boolean)
        .map((a) => ({ id: a!.id, ign: a!.ign, avatar_url: a!.avatar_url, position: a!.position, total_level: a!.total_level, cells: {} as Record<string, GridCell> }));
      // Join date of the account = earliest of its characters.
      const joined = [m, ...alts.map((a) => byId.get(a.id)!)]
        .map((c) => c.first_seen ?? c.created_at?.slice(0, 10) ?? null)
        .filter(Boolean)
        .sort()[0] ?? null;
      rows.set(m.id, {
        id: m.id, ign: m.ign, avatar_url: m.avatar_url, position: m.position, total_level: m.total_level,
        first_seen: joined, alts, exempt: exempt.has(m.id), away_days: [], cells: {},
      });
    }

    const cell = (rowId: string, day: string): GridCell | null => {
      const r = rows.get(rowId);
      if (!r) return null;
      return (r.cells[day] ??= { raids: 0, gold: 0, deposits: 0, met: false, actions: 0 });
    };

    // An alt's own numbers, for its sub-row under the main (the main row shows the account total).
    const altCell = (charId: string, day: string): GridCell | null => {
      const main = altToMain.get(charId);
      const alt = main ? rows.get(main)?.alts.find((a) => a.id === charId) : null;
      if (!alt) return null;
      return (alt.cells[day] ??= { raids: 0, gold: 0, deposits: 0, met: false, actions: 0 });
    };

    const cellByLog = new Map<string, { c: GridCell; alt: GridCell | null; who: string }>();
    for (const l of logs) {
      const c = cell(rowOf(l.member_id), l.log_date);
      if (!c) continue;
      const alt = altCell(l.member_id, l.log_date);
      for (const t of alt ? [c, alt] : [c]) {
        t.raids += l.raids ?? 0;
        t.gold += l.gold_donated ?? 0;
        t.deposits += l.deposits_gold ?? 0;
        t.met ||= !!l.met_requirement;
        if (l.bank_used) t.bankUsed = (t.bankUsed ?? 0) + l.bank_used;
        if (l.bank_earned) t.bankEarned = (t.bankEarned ?? 0) + l.bank_earned;
      }
      cellByLog.set(l.id, { c, alt, who: byId.get(l.member_id)?.ign ?? '' });
    }

    // Item lines per cell for the hover card (daily ranges only; "All" shows week totals).
    const itemKeys = new Set<string>();
    if (range !== 'all') {
      const logIds = Array.from(cellByLog.keys());
      for (let i = 0; i < logIds.length; i += 200) {
        const chunk = logIds.slice(i, i + 200);
        const rowsD = await fetchAllRows<{ daily_log_id: string; item_name: string; quantity: number; gold_value: number }>((from, to) => supabase
          .from('donations')
          .select('daily_log_id, item_name, quantity, gold_value')
          .in('daily_log_id', chunk)
          .order('id')
          .range(from, to));
        for (const d of rowsD) {
          const hit = cellByLog.get(d.daily_log_id);
          if (!hit) continue;
          const item = contributionItem(d.item_name);
          itemKeys.add(item.toLowerCase());
          const line = {
            item, kind: contributionKind(d.item_name), counted: contributionCounted(d.item_name),
            qty: d.quantity ?? 0, gold: d.gold_value ?? 0, who: hit.who,
          };
          (hit.c.items ??= []).push(line);
          if (hit.alt) (hit.alt.items ??= []).push(line);
        }
      }
    }
    const images: Record<string, { image_url: string | null; quality: string | null }> = {};
    const keys = Array.from(itemKeys);
    for (let i = 0; i < keys.length; i += 200) {
      const { data } = await supabase.from('items').select('name_key, image_url, quality').in('name_key', keys.slice(i, i + 200));
      for (const it of data ?? []) images[it.name_key] ??= { image_url: it.image_url, quality: it.quality };
    }

    for (const e of events) {
      if (!e.character_name || isMembershipEvent(e.type)) continue;
      const id = idByName.get(e.character_name.toLowerCase());
      if (!id) continue;
      const day = gameDayOf(new Date(e.created_at));
      const c = cell(rowOf(id), day);
      if (c) c.actions += 1;
      const a = altCell(id, day);
      if (a) a.actions += 1;
    }

    for (const p of awayRows.data ?? []) {
      const end = p.ended_at ? [p.ends_on, gameDayOf(new Date(p.ended_at))].sort()[0]! : p.ends_on;
      for (const id of (p.member_ids as string[]) ?? []) {
        const r = rows.get(rowOf(id));
        if (!r) continue;
        for (let d = p.starts_on > startDay ? p.starts_on : startDay; d <= end && d <= today; d = addDays(d, 1)) {
          if (!r.away_days.includes(d)) r.away_days.push(d);
        }
      }
    }

    return NextResponse.json({
      range,
      start: startDay,
      today,
      policy,
      images,
      members: Array.from(rows.values()),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[guild-activity/grid]', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to load activity' }, { status: 500 });
  }
}
