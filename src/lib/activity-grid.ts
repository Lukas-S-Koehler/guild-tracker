/**
 * Pure grid maths for the activity page (client-safe): columns, cell state, per-row totals, CSV.
 * Cell state follows the guild's activity policy (src/lib/activity-policy.ts):
 *  daily guilds  → green = requirement met that day (bank included, as stored by the processor)
 *  weekly guilds → green = counted gold that day (the week total is what's judged, shown per row)
 */
import { countedGold, goldRequired, raidsRequired, type ActivityPolicy } from '@/lib/activity-policy';
import { addDays, type RangeKey } from '@/lib/activity-range';
import { getISOWeekKey } from '@/lib/warning-calculator';

export interface GridCell {
  raids: number;
  gold: number;
  deposits: number;
  met: boolean;
  /** Guild activity log entries (contributions, deposits, raids) that day. */
  actions: number;
  /** Contributed items that day (daily ranges only). `who` = character, for merged alts. */
  items?: CellItem[];
}

export interface GridAlt {
  id: string;
  ign: string;
  avatar_url: string | null;
  position: string | null;
  total_level: number | null;
  cells: Record<string, GridCell>;
}

/** An alt as a stand-alone grid member (for its sub-row): own cells, the account's join date and holidays. */
export const altAsMember = (main: GridMember, alt: GridAlt): GridMember => ({
  ...main, id: alt.id, ign: alt.ign, avatar_url: alt.avatar_url, position: alt.position, total_level: alt.total_level, alts: [], cells: alt.cells,
});

export interface CellItem {
  item: string;
  kind: 'challenge' | 'quest' | 'deposit';
  /** False for guild quest hand-ins the guild doesn't count. */
  counted: boolean;
  qty: number;
  gold: number;
  who: string;
}

/** Item name (lower case) → in-game image + quality, sent with the grid. */
export type ItemImages = Record<string, { image_url: string | null; quality: string | null }>;

export interface GridMember {
  id: string;
  ign: string;
  avatar_url: string | null;
  position: string | null;
  total_level: number | null;
  first_seen: string | null;
  /** Same-account characters in this guild; their numbers are merged into this row, own numbers in `cells`. */
  alts: GridAlt[];
  /** Leader/Deputy (or alt of one): never judged. */
  exempt: boolean;
  /** Holiday days (game days) inside the range, from /away. */
  away_days: string[];
  cells: Record<string, GridCell>;
}

export type CellState = 'met' | 'short' | 'none' | 'away' | 'today' | 'before' | 'mixed';
export type GridView = 'overview' | 'actions' | 'raids' | 'gold';

export interface Column {
  key: string;
  /** Game days in this column (one, or a week for "All"). */
  days: string[];
  top: string;
  bottom: string;
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const d0 = (day: string) => new Date(day + 'T00:00:00Z');

/** Daily columns, or ISO weeks when the range is "All" (too many days to read). */
export function buildColumns(start: string, today: string, range: RangeKey): Column[] {
  const days: string[] = [];
  for (let d = start; d <= today; d = addDays(d, 1)) days.push(d);
  if (range !== 'all') {
    return days.map((d, i) => {
      const dt = d0(d);
      const showMonth = i === 0 || dt.getUTCDate() === 1;
      return { key: d, days: [d], top: DOW[dt.getUTCDay()]!, bottom: `${dt.getUTCDate()}${showMonth ? ` ${MON[dt.getUTCMonth()]}` : ''}` };
    });
  }
  const weeks = new Map<string, string[]>();
  for (const d of days) {
    const k = getISOWeekKey(d);
    weeks.set(k, [...(weeks.get(k) ?? []), d]);
  }
  // Labelled by the week's Monday, not the key's week number (getISOWeekKey numbers run one high).
  return Array.from(weeks.entries()).map(([k, ds]) => {
    const first = d0(ds[0]!);
    const mon = d0(addDays(ds[0]!, -((first.getUTCDay() + 6) % 7)));
    return { key: k, days: ds, top: 'Week of', bottom: `${mon.getUTCDate()} ${MON[mon.getUTCMonth()]}` };
  });
}

export interface ColumnValue {
  state: CellState;
  gold: number;
  raids: number;
  actions: number;
  /** Judged days met / judged days (weeks only). */
  met: number;
  judged: number;
}

const EMPTY: GridCell = { raids: 0, gold: 0, deposits: 0, met: false, actions: 0 };

function dayState(p: ActivityPolicy, m: GridMember, day: string, today: string, away: Set<string>): CellState {
  const c = m.cells[day] ?? EMPTY;
  const gold = countedGold(p, c.gold, c.deposits);
  // first_seen resets on a rejoin, so days before it with activity still show.
  if (m.first_seen && day < m.first_seen && !gold && !c.raids && !c.actions) return 'before';
  if (day === today) return 'today';
  if (away.has(day) && !(p.period === 'daily' ? c.met : gold > 0)) return 'away';
  if (p.period === 'daily') return c.met ? 'met' : gold > 0 || c.raids > 0 ? 'short' : 'none';
  // Weekly: the week total is judged; a day is green when it adds to what the policy asks for.
  const helps = (goldRequired(p) && gold > 0) || (raidsRequired(p) && c.raids > 0);
  return helps ? 'met' : gold > 0 || c.raids > 0 ? 'short' : 'none';
}

export function columnValue(p: ActivityPolicy, m: GridMember, col: Column, today: string, away: Set<string>): ColumnValue {
  let gold = 0, raids = 0, actions = 0, met = 0, judged = 0;
  const states: CellState[] = [];
  for (const d of col.days) {
    const c = m.cells[d] ?? EMPTY;
    gold += countedGold(p, c.gold, c.deposits);
    raids += c.raids;
    actions += c.actions;
    const s = dayState(p, m, d, today, away);
    states.push(s);
    if (s === 'met' || s === 'short' || s === 'none') judged++;
    if (s === 'met') met++;
  }
  let state: CellState = states[0] ?? 'none';
  if (col.days.length > 1) {
    if (judged === 0) state = states.includes('today') ? 'today' : states.includes('away') ? 'away' : 'before';
    else state = met === judged ? 'met' : met > 0 ? 'mixed' : gold > 0 || raids > 0 ? 'short' : 'none';
  }
  return { state, gold, raids, actions, met, judged };
}

export interface RowStats {
  gold: number;
  raids: number;
  actions: number;
  met: number;
  judged: number;
  /** Weekly guilds: counted gold and raids in the current ISO week. */
  weekGold: number;
  weekRaids: number;
}

export function rowStats(p: ActivityPolicy, m: GridMember, cols: Column[], today: string): RowStats {
  const away = new Set(m.away_days);
  const s: RowStats = { gold: 0, raids: 0, actions: 0, met: 0, judged: 0, weekGold: 0, weekRaids: 0 };
  for (const col of cols) {
    const v = columnValue(p, m, col, today, away);
    s.gold += v.gold; s.raids += v.raids; s.actions += v.actions; s.met += v.met; s.judged += v.judged;
  }
  const wk = getISOWeekKey(today);
  for (const [d, c] of Object.entries(m.cells)) {
    if (getISOWeekKey(d) !== wk) continue;
    s.weekGold += countedGold(p, c.gold, c.deposits);
    s.weekRaids += c.raids;
  }
  return s;
}

/** CSV of the grid as shown (one row per member, gold;raids per column). */
export function gridCsv(p: ActivityPolicy, members: GridMember[], cols: Column[], today: string): string {
  const esc = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['Member', 'Rank', 'Alts', ...cols.flatMap((c) => { const k = c.days.length > 1 ? `week of ${c.bottom}` : c.key; return [`${k} gold`, `${k} raids`, `${k} met`]; }), 'Total gold', 'Total raids', 'Days met', 'Days judged'];
  const lines = [head.map(esc).join(',')];
  for (const m of members) {
    const away = new Set(m.away_days);
    const st = rowStats(p, m, cols, today);
    const cells = cols.flatMap((c) => {
      const v = columnValue(p, m, c, today, away);
      return [Math.round(v.gold), v.raids, c.days.length > 1 ? `${v.met}/${v.judged}` : v.state];
    });
    lines.push([m.ign, m.position ?? '', m.alts.map((a) => a.ign).join(' '), ...cells, Math.round(st.gold), st.raids, st.met, st.judged].map(esc).join(','));
  }
  return lines.join('\n');
}
