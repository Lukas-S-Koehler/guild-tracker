'use client';

import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Landmark, Swords, Palmtree, Users } from 'lucide-react';
import { Avatar } from '@/components/CharacterAvatar';
import PolicyChip from '@/components/activity/PolicyChip';
import { Button } from '@/components/ui/button';
import { formatGold } from '@/lib/utils';
import { goldRequired, raidsRequired, weekMet, type ActivityPolicy } from '@/lib/activity-policy';
import type { RangeKey } from '@/lib/activity-range';
import { altAsMember, buildColumns, columnValue, gridCsv, rowStats, type CellState, type Column, type GridMember, type GridView, type ItemImages, type RowStats } from '@/lib/activity-grid';
import CellHoverCard, { type HoverTarget } from '@/components/activity/CellHoverCard';

export interface WarningRow { id: string; warning_level: 'safe' | 'warn1' | 'warn2' | 'kick'; days_inactive: number }

const VIEWS: Array<{ id: GridView; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'actions', label: 'Actions' },
  { id: 'raids', label: 'Raids' },
  { id: 'gold', label: 'Gold' },
];

const STATE_CLASS: Record<CellState, string> = {
  met: 'bg-emerald-500/15 text-emerald-100 hover:bg-emerald-500/25',
  banked: 'bg-emerald-500/10 text-emerald-100 ring-1 ring-inset ring-amber-400/40 hover:bg-emerald-500/20',
  mixed: 'bg-emerald-500/[0.07] text-foreground hover:bg-emerald-500/15',
  short: 'bg-amber-500/15 text-amber-100 hover:bg-amber-500/25',
  none: 'bg-red-500/10 text-red-200/70 hover:bg-red-500/20',
  away: 'bg-sky-500/10 text-sky-200 hover:bg-sky-500/20',
  today: 'border border-dashed border-border bg-transparent hover:bg-muted/40',
  before: 'bg-transparent text-muted-foreground/40',
};

const WARN_BADGE: Record<string, { label: string; cls: string; bar: string }> = {
  warn1: { label: 'Warning 1', cls: 'bg-yellow-500/15 text-yellow-400 border-yellow-500/40', bar: 'border-l-yellow-500' },
  warn2: { label: 'Warning 2', cls: 'bg-orange-500/15 text-orange-400 border-orange-500/40', bar: 'border-l-orange-500' },
  kick: { label: 'Kick notice', cls: 'bg-red-500/15 text-red-400 border-red-500/40', bar: 'border-l-red-500' },
};

const RANK = (p: string | null) => (p ? p.charAt(0) + p.slice(1).toLowerCase() : '');

export default function ActivityGrid({
  guildName,
  range,
  start,
  today,
  policy,
  images,
  members,
  warnings,
  banks,
  mine,
  settingsHref,
  onCellClick,
}: {
  guildName: string;
  range: RangeKey;
  start: string;
  today: string;
  policy: ActivityPolicy;
  images: ItemImages;
  members: GridMember[];
  warnings: Map<string, WarningRow>;
  /** Combined bank (own + same-guild alts) by character id, when the guild uses the bank. */
  banks: Map<string, number>;
  /** The viewer's own characters. */
  mine: Set<string>;
  /** Admin → Guilds deep link for this guild (leaders only), e.g. /admin?tab=guilds&guild=1184 */
  settingsHref: string | null;
  onCellClick: (member: GridMember, col: Column) => void;
}) {
  const [view, setView] = useState<GridView>('overview');
  const [sort, setSort] = useState<'flag' | 'name' | 'gold' | 'met'>('flag');
  const [hover, setHover] = useState<HoverTarget | null>(null);
  const [openAlts, setOpenAlts] = useState<Set<string>>(new Set());
  const withAlts = members.filter((m) => m.alts.length > 0);
  const allOpen = withAlts.length > 0 && withAlts.every((m) => openAlts.has(m.id));
  const toggleAlts = (id: string) => setOpenAlts((cur) => {
    const next = new Set(cur);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const cols = useMemo(() => buildColumns(start, today, range), [start, today, range]);

  const warnOf = (m: GridMember): WarningRow | null => {
    let worst: WarningRow | null = null;
    const order = { safe: 0, warn1: 1, warn2: 2, kick: 3 } as const;
    for (const id of [m.id, ...m.alts.map((a) => a.id)]) {
      const w = warnings.get(id);
      if (w && w.warning_level !== 'safe' && (!worst || order[w.warning_level] > order[worst.warning_level])) worst = w;
    }
    return worst;
  };

  const rows = useMemo(() => {
    const out = members.map((m) => ({ m, st: rowStats(policy, m, cols, today), warn: m.exempt ? null : warnOf(m) }));
    const flagRank = (r: (typeof out)[number]) => (r.warn ? ({ kick: 3, warn2: 2, warn1: 1, safe: 0 } as const)[r.warn.warning_level] : 0);
    out.sort((a, b) => {
      if (sort === 'name') return a.m.ign.localeCompare(b.m.ign);
      if (sort === 'gold') return b.st.gold - a.st.gold;
      if (sort === 'met') return a.st.met / Math.max(1, a.st.judged) - b.st.met / Math.max(1, b.st.judged) || a.st.gold - b.st.gold;
      return flagRank(b) - flagRank(a) || a.st.met / Math.max(1, a.st.judged) - b.st.met / Math.max(1, b.st.judged) || a.m.ign.localeCompare(b.m.ign);
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members, cols, policy, today, sort, warnings]);

  // Heat scale for the single-metric views.
  const maxOf = useMemo(() => {
    let gold = 0, raids = 0, actions = 0;
    for (const m of members) {
      const away = new Set(m.away_days);
      for (const c of cols) {
        const v = columnValue(policy, m, c, today, away);
        gold = Math.max(gold, v.gold); raids = Math.max(raids, v.raids); actions = Math.max(actions, v.actions);
      }
    }
    return { gold, raids, actions };
  }, [members, cols, policy, today]);

  const totals = rows.reduce((t, r) => ({ gold: t.gold + r.st.gold, raids: t.raids + r.st.raids, actions: t.actions + r.st.actions }), { gold: 0, raids: 0, actions: 0 });
  const flagged = rows.filter((r) => r.warn).length;
  const weekly = policy.period === 'weekly';

  const exportCsv = () => {
    const csv = gridCsv(policy, rows.map((r) => r.m), cols, today);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${guildName.replace(/\s+/g, '-').toLowerCase()}-activity-${range}-${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // One row of day cells + the two total columns. Alts (compact) show their own numbers.
  // Plain function (not a component) so cells keep their identity across hover re-renders.
  const rowCells = (m: GridMember, st: RowStats, compact: boolean) => {
    const away = new Set(m.away_days);
    return (
      <>
        {cols.map((c) => {
          const v = columnValue(policy, m, c, today, away);
          const clickable = v.state !== 'before';
          return (
            <td key={c.key} className="p-0">
              <button
                disabled={!clickable}
                onClick={() => onCellClick(m, c)}
                onMouseEnter={(e) => clickable && setHover({ member: m, col: c, rect: e.currentTarget.getBoundingClientRect() })}
                onMouseLeave={() => setHover(null)}
                onFocus={(e) => clickable && setHover({ member: m, col: c, rect: e.currentTarget.getBoundingClientRect() })}
                onBlur={() => setHover(null)}
                aria-label={cellTitle(c, v)}
                className={`${compact ? 'h-8 opacity-80 text-[10px]' : 'h-12'} w-full rounded-md px-1 flex flex-col items-center justify-center gap-0.5 transition-colors ${STATE_CLASS[v.state]}`}
                style={heatStyle(view, v, maxOf)}
              >
                <CellBody view={view} v={v} isWeek={c.days.length > 1} />
              </button>
            </td>
          );
        })}
        <td className={`px-2 text-center tabular-nums whitespace-nowrap ${compact ? 'text-xs text-muted-foreground' : 'text-sm'}`}>
          {st.judged ? `${st.met}/${st.judged}` : '–'}
        </td>
        <td className={`px-2 text-right tabular-nums whitespace-nowrap ${compact ? 'text-xs text-muted-foreground' : 'text-sm font-medium'}`}>
          {weekly ? (
            <div className={!compact && (weekMet(policy, st.weekGold, st.weekRaids) || st.bankUsed > 0) ? 'text-emerald-400' : ''}>
              {goldRequired(policy) && <div>{formatGold(st.weekGold)}{!compact && <span className="text-muted-foreground font-normal"> / {formatGold(policy.weeklyRequirement)}</span>}</div>}
              {raidsRequired(policy) && <div className="text-xs">{st.weekRaids}{!compact && <span className="text-muted-foreground font-normal"> / {policy.raidRequirement} raids</span>}</div>}
              {st.bankUsed > 0 && <div className="flex items-center justify-end gap-0.5 text-[10px] font-normal text-amber-300"><Landmark className="h-3 w-3" />+{formatGold(st.bankUsed)} bank</div>}
            </div>
          ) : formatGold(st.gold)}
        </td>
      </>
    );
  };

  return (
    <div className="space-y-4">
      {/* Summary */}
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <span><b className="text-lg">{formatGold(totals.gold)}</b> <span className="text-muted-foreground">gold counted</span></span>
        <span><b className="text-lg">{totals.raids}</b> <span className="text-muted-foreground">raids</span></span>
        <span><b className="text-lg">{totals.actions}</b> <span className="text-muted-foreground">log entries</span></span>
        <span><b className="text-lg">{rows.length}</b> <span className="text-muted-foreground">members</span></span>
        {flagged > 0 && <span className="text-orange-400"><b className="text-lg">{flagged}</b> flagged</span>}
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold">Daily member activity</h2>
          <PolicyChip policy={policy} settingsHref={settingsHref} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {withAlts.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => setOpenAlts(allOpen ? new Set() : new Set(withAlts.map((m) => m.id)))}>
              <Users className="h-4 w-4 mr-1.5" />{allOpen ? 'Hide alts' : 'Show alts'}
            </Button>
          )}
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as typeof sort)}
            className="h-9 rounded-md border bg-background px-2 text-sm"
            aria-label="Sort members"
          >
            <option value="flag">Flagged first</option>
            <option value="met">Fewest days met</option>
            <option value="gold">Most gold</option>
            <option value="name">Name</option>
          </select>
          <Button variant="outline" size="sm" onClick={exportCsv}><Download className="h-4 w-4 mr-1.5" />Export CSV</Button>
          <div className="inline-flex rounded-md border p-0.5">
            {VIEWS.map((v) => (
              <button
                key={v.id}
                onClick={() => setView(v.id)}
                className={`px-3 py-1 text-sm rounded-sm transition-colors ${view === v.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Grid */}
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full border-separate border-spacing-1 text-xs">
          <thead>
            <tr className="text-muted-foreground">
              <th className="sticky left-0 z-10 bg-background text-left font-medium px-2 py-1 min-w-[150px]">Member</th>
              {cols.map((c) => (
                <th key={c.key} className="font-medium px-1 py-1 min-w-[58px]">
                  <div>{c.top}</div>
                  <div className="text-foreground/80">{c.bottom}</div>
                </th>
              ))}
              <th className="font-medium px-2 py-1 whitespace-nowrap">{weekly ? 'Active days' : 'Days met'}</th>
              <th className="font-medium px-2 py-1">{weekly ? 'This week' : 'Counted'}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ m, st, warn }) => {
              const badge = warn ? WARN_BADGE[warn.warning_level] : null;
              const isMine = [m.id, ...m.alts.map((a) => a.id)].some((id) => mine.has(id));
              const bank = Math.max(banks.get(m.id) ?? 0, ...m.alts.map((a) => banks.get(a.id) ?? 0));
              // Shared bank cap = per-character limit × characters in this guild (same as the overview check).
              const bankCap = policy.overflowLimit * (1 + m.alts.length);
              const open = openAlts.has(m.id);
              const groupBar = badge ? badge.bar : isMine ? 'border-l-crystal' : m.alts.length ? 'border-l-violet-400/50' : 'border-l-transparent';
              return (
                <Fragment key={m.id}>
                  <tr>
                    <td className={`sticky left-0 z-10 px-2 py-1 align-middle border-l-2 ${isMine ? 'bg-crystal/10' : 'bg-background'} ${groupBar}`}>
                      <div className="flex items-center gap-2">
                        <Avatar src={m.avatar_url} size={7} />
                        <div className="min-w-0">
                          <div className="font-medium text-sm truncate">{m.ign}</div>
                          <div className="text-muted-foreground truncate">
                            {RANK(m.position)}{m.total_level ? ` · Lv ${m.total_level}` : ''}
                          </div>
                          {m.alts.length > 0 && (
                            <button
                              onClick={() => toggleAlts(m.id)}
                              className="mt-0.5 flex items-center gap-1 rounded border border-violet-400/30 bg-violet-400/10 px-1 py-px text-[10px] text-violet-200 hover:bg-violet-400/20"
                              title={m.alts.map((a) => a.ign).join(', ')}
                              aria-expanded={open}
                            >
                              {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                              <span className="flex -space-x-1.5">{m.alts.slice(0, 3).map((a) => <Avatar key={a.id} src={a.avatar_url} size={5} />)}</span>
                              {m.alts.length} alt{m.alts.length === 1 ? '' : 's'} · combined
                            </button>
                          )}
                          {badge && (
                            <span className={`inline-block mt-0.5 rounded border px-1.5 py-px text-[10px] ${badge.cls}`}>
                              {badge.label} · {warn!.days_inactive}d
                            </span>
                          )}
                          {m.exempt && <span className="inline-block mt-0.5 text-[10px] text-muted-foreground">Not judged</span>}
                          {bank > 0 && !m.exempt && (
                            <span
                              className="mt-0.5 flex w-fit items-center gap-1 rounded border border-amber-400/30 bg-amber-400/10 px-1 py-px text-[10px] text-amber-200"
                              title={`Bank ${formatGold(bank)} of ${formatGold(bankCap)}${m.alts.length ? ' (shared with alts in this guild)' : ''}: pays the gap on short or empty days`}
                            >
                              <Landmark className="h-3 w-3" />
                              <span className="tabular-nums">{formatGold(bank)}</span>
                              <span className="h-1 w-6 overflow-hidden rounded-full bg-amber-400/20" aria-hidden>
                                <span className="block h-full rounded-full bg-amber-300/80" style={{ width: `${Math.min(100, (bank / Math.max(1, bankCap)) * 100)}%` }} />
                              </span>
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    {rowCells(m, st, false)}
                  </tr>
                  {open && m.alts.map((alt, i) => {
                    const am = altAsMember(m, alt);
                    const aw = warnings.get(alt.id);
                    const ab = aw && aw.warning_level !== 'safe' && !m.exempt ? WARN_BADGE[aw.warning_level] : null;
                    const last = i === m.alts.length - 1;
                    return (
                      <tr key={alt.id}>
                        <td className={`sticky left-0 z-10 bg-background py-0.5 pr-2 align-middle border-l-2 ${groupBar}`}>
                          <div className="flex items-center gap-1.5 pl-3">
                            <span className={`h-5 w-3 shrink-0 border-l border-b border-violet-400/40 rounded-bl ${last ? '' : ''}`} aria-hidden />
                            <Avatar src={alt.avatar_url} size={5} />
                            <span className="truncate text-xs">{alt.ign}</span>
                            <span className="rounded bg-violet-400/10 px-1 text-[9px] uppercase tracking-wide text-violet-300">alt</span>
                            {ab && <span className={`rounded border px-1 text-[9px] ${ab.cls}`}>{aw!.days_inactive}d</span>}
                          </div>
                        </td>
                        {rowCells(am, rowStats(policy, am, cols, today), true)}
                      </tr>
                    );
                  })}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {hover && <CellHoverCard target={hover} policy={policy} today={today} images={images} />}

      {/* Legend */}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <Legend cls={STATE_CLASS.met} label={weekly ? 'Counts toward the week' : 'Requirement met'} />
        {policy.overflowEnabled && !weekly && <Legend cls={STATE_CLASS.banked} label="Covered by bank" />}
        <Legend cls={STATE_CLASS.short} label={weekly ? "Active, doesn't count" : 'Active, short'} />
        <Legend cls={STATE_CLASS.none} label="Nothing" />
        <Legend cls={STATE_CLASS.away} label="Holiday" />
        <Legend cls={STATE_CLASS.today} label="Today (not judged yet)" />
        {range === 'all' && <Legend cls={STATE_CLASS.mixed} label="Week partly met" />}
        <span className="flex items-center gap-1.5"><span className="inline-block h-3 w-0.5 bg-violet-400/60" />Account with alts: main row = all characters together</span>
        <span>Hover a cell for its items, click for the full day.</span>
      </div>
    </div>
  );
}

function CellBody({ view, v, isWeek }: { view: GridView; v: ReturnType<typeof columnValue>; isWeek: boolean }) {
  if (v.state === 'before') return null;
  if (v.state === 'away' && !v.gold && !v.raids) return <Palmtree className="h-3.5 w-3.5" />;
  if (view === 'raids') return v.raids ? <span className="font-semibold">{v.raids}</span> : null;
  if (view === 'actions') return v.actions ? <span className="font-semibold">{v.actions}</span> : null;
  if (view === 'gold') return v.gold ? <span className="font-semibold">{formatGold(v.gold)}</span> : null;
  return (
    <>
      {v.raids > 0 && <span className="flex items-center gap-0.5 text-[10px] opacity-90"><Swords className="h-3 w-3" />{v.raids}</span>}
      {v.gold > 0 && <span className="font-semibold">{formatGold(v.gold)}</span>}
      {v.bankUsed > 0 && <span className="flex items-center gap-0.5 text-[10px] text-amber-300"><Landmark className="h-3 w-3" />{formatGold(v.bankUsed)}</span>}
      {isWeek && v.judged > 0 && <span className="text-[10px] opacity-75">{v.met}/{v.judged}</span>}
    </>
  );
}

function heatStyle(view: GridView, v: ReturnType<typeof columnValue>, max: { gold: number; raids: number; actions: number }) {
  if (view === 'overview' || v.state === 'before') return undefined;
  const val = view === 'gold' ? v.gold : view === 'raids' ? v.raids : v.actions;
  const top = view === 'gold' ? max.gold : view === 'raids' ? max.raids : max.actions;
  if (!val || !top) return undefined;
  const a = 0.12 + 0.5 * Math.sqrt(val / top);
  return { backgroundColor: `rgba(16, 185, 129, ${a.toFixed(2)})` };
}

function cellTitle(c: Column, v: ReturnType<typeof columnValue>): string {
  const when = c.days.length > 1 ? `${c.days[0]} → ${c.days[c.days.length - 1]}` : c.days[0];
  const parts = [`${when}`, `${formatGold(v.gold)} gold counted`, `${v.raids} raids`, `${v.actions} log entries`];
  if (v.bankUsed > 0) parts.push(`${formatGold(v.bankUsed)} from bank`);
  if (c.days.length > 1) parts.push(`${v.met}/${v.judged} days met`);
  return parts.join(' · ');
}

function Legend({ cls, label }: { cls: string; label: string }) {
  return <span className="flex items-center gap-1.5"><span className={`inline-block h-3 w-4 rounded-sm ${cls}`} />{label}</span>;
}
