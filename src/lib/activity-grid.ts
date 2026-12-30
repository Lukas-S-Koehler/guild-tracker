/**
 * Pure grid maths for the activity page (client-safe): columns, cell state, per-row totals, CSV.
 * Cell state follows the guild's activity policy (src/lib/activity-policy.ts):
 *  daily guilds  → green = requirement met that day (bank included, as stored by the processor)
 *  weekly guilds → green = counted gold that day (the week total is what's judged, shown per row)
 * Bank: `bankUsed`/`bankEarned` per cell come from daily_logs; the overview page overlays the
 * overview check's coverage (days with no log that the bank still covers, shared alt bank) on top.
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
  /** Gold the bank paid toward the requirement that day (own + shared alt bank). */
  bankUsed?: number;
  /** Gold above the requirement that went into the bank that day. */
  bankEarned?: number;
}

/** Week-level bank movement for weekly guilds (ISO week key → amounts). */
export type WeekBank = Record<string, { used: number; earned: number }>;

export interface GridAlt {
  id: string;
  ign: string;
  avatar_url: string | null;
  position: string | null;
  total_level: number | null;
  cells: Record<string, GridCell>;
  week_bank?: WeekBank;
}

/** An alt as a stand-alone grid member (for its sub-row): own cells, the account's join date and holidays. */
export const altAsMember = (main: GridMember, alt: GridAlt): GridMember => ({
  ...main, id: alt.id, ign: alt.ign, avatar_url: alt.avatar_url, position: alt.position, total_level: alt.total_level, alts: [], cells: alt.cells, week_bank: alt.week_bank,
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
  /** Weekly guilds: bank movement per ISO week (from the overview check). */
  week_bank?: WeekBank;
}

/** `banked` = requirement met only because the bank paid the shortfall. */
export type CellState = 'met' | 'banked' | 'short' | 'none' | 'away' | 'today' | 'before' | 'mixed';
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
  /** Bank paid in / taken out over the column. */
  bankUsed: number;
  bankEarned: number;
}

const EMPTY: GridCell = { raids: 0, gold: 0, deposits: 0, met: false, actions: 0 };

function dayState(p: ActivityPolicy, m: GridMember, day: string, today: string, away: Set<string>): CellState {
  const c = m.cells[day] ?? EMPTY;
  const gold = countedGold(p, c.gold, c.deposits);
  // first_seen resets on a rejoin, so days before it with activity still show.
  if (m.first_seen && day < m.first_seen && !gold && !c.raids && !c.actions) return 'before';
  if (day === today) return 'today';
  if (away.has(day) && !(p.period === 'daily' ? c.met : gold > 0)) return 'away';
  if (p.period === 'daily') return c.met ? ((c.bankUsed ?? 0) > 0 ? 'banked' : 'met') : gold > 0 || c.raids > 0 ? 'short' : 'none';
  // Weekly: the week total is judged; a day is green when it adds to what the policy asks for.
  const helps = (goldRequired(p) && gold > 0) || (raidsRequired(p) && c.raids > 0);
  return helps ? 'met' : gold > 0 || c.raids > 0 ? 'short' : 'none';
}

export function columnValue(p: ActivityPolicy, m: GridMember, col: Column, today: string, away: Set<string>): ColumnValue {
  let gold = 0, raids = 0, actions = 0, met = 0, judged = 0, bankUsed = 0, bankEarned = 0;
  const states: CellState[] = [];
  for (const d of col.days) {
    const c = m.cells[d] ?? EMPTY;
    gold += countedGold(p, c.gold, c.deposits);
    raids += c.raids;
    actions += c.actions;
    if (p.period === 'daily') { bankUsed += c.bankUsed ?? 0; bankEarned += c.bankEarned ?? 0; }
    const s = dayState(p, m, d, today, away);
    states.push(s);
    if (s === 'met' || s === 'banked' || s === 'short' || s === 'none') judged++;
    if (s === 'met' || s === 'banked') met++;
  }
  // Weekly guilds bank per week, so only week columns carry it.
  if (p.period === 'weekly' && col.days.length > 1) {
    const wb = m.week_bank?.[col.key];
    if (wb) { bankUsed = wb.used; bankEarned = wb.earned; }
  }
  let state: CellState = states[0] ?? 'none';
  if (col.days.length > 1) {
    if (judged === 0) state = states.includes('today') ? 'today' : states.includes('away') ? 'away' : 'before';
    else state = met === judged ? 'met' : met > 0 ? 'mixed' : gold > 0 || raids > 0 ? 'short' : 'none';
  }
  return { state, gold, raids, actions, met, judged, bankUsed, bankEarned };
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
  /** Bank paid toward the requirement over the range (daily) or this week (weekly). */
  bankUsed: number;
}

export function rowStats(p: ActivityPolicy, m: GridMember, cols: Column[], today: string): RowStats {
  const away = new Set(m.away_days);
  const s: RowStats = { gold: 0, raids: 0, actions: 0, met: 0, judged: 0, weekGold: 0, weekRaids: 0, bankUsed: 0 };
  for (const col of cols) {
    const v = columnValue(p, m, col, today, away);
    s.gold += v.gold; s.raids += v.raids; s.actions += v.actions; s.met += v.met; s.judged += v.judged; s.bankUsed += v.bankUsed;
  }
  const wk = getISOWeekKey(today);
  if (p.period === 'weekly') s.bankUsed = m.week_bank?.[wk]?.used ?? 0;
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

/** The bits of the overview check's per-character periods the grid needs (structural, client-safe). */
interface OverviewBankSource {
  config: { period: 'daily' | 'weekly' | string; overflow_enabled: boolean };
  members: Array<{
    id: string;
    periods: Record<string, { met_requirement: boolean; bank_used: number; bank_earned: number; shared_bank_covered: boolean; shared_bank_amount: number }>;
  }>;
}

/**
 * Lay the overview check's bank coverage over the grid (its window: last 7 days / 7 weeks).
 * It knows what the logs alone don't: days with no log the bank still covered, and days covered
 * by the shared alt bank. Values replace the log-based ones for those days; main rows sum their characters.
 */
export function overlayBank(members: GridMember[], ov: OverviewBankSource | null): GridMember[] {
  if (!ov?.config.overflow_enabled) return members;
  const periodsOf = new Map(ov.members.map((m) => [m.id, m.periods]));
  const weekly = ov.config.period === 'weekly';
  const used = (p: OverviewBankSource['members'][number]['periods'][string]) => p.bank_used + (p.shared_bank_covered ? p.shared_bank_amount : 0);
  const covered = (p: OverviewBankSource['members'][number]['periods'][string]) => p.met_requirement || p.shared_bank_covered;
  const blank = (): GridCell => ({ raids: 0, gold: 0, deposits: 0, met: false, actions: 0 });

  return members.map((m) => {
    const chars = [{ id: m.id, own: null as GridAlt | null }, ...m.alts.map((a) => ({ id: a.id, own: a }))];
    if (weekly) {
      const weeksOf = (ids: string[]) => {
        const out: WeekBank = {};
        for (const id of ids) {
          for (const [wk, p] of Object.entries(periodsOf.get(id) ?? {})) {
            const w = (out[wk] ??= { used: 0, earned: 0 });
            w.used += used(p);
            w.earned += p.bank_earned;
          }
        }
        return out;
      };
      return { ...m, week_bank: weeksOf(chars.map((c) => c.id)), alts: m.alts.map((a) => ({ ...a, week_bank: weeksOf([a.id]) })) };
    }

    const cells = { ...m.cells };
    const touched = new Set<string>();
    const alts = m.alts.map((a) => ({ ...a, cells: { ...a.cells } }));
    for (const { id, own } of chars) {
      const altCells = own ? alts.find((a) => a.id === own.id)!.cells : null;
      for (const [day, p] of Object.entries(periodsOf.get(id) ?? {})) {
        const u = used(p), e = p.bank_earned;
        // Main row: first character seen on a day resets the log-based numbers, the rest add up.
        const main = (cells[day] = { ...(cells[day] ?? blank()) });
        if (!touched.has(day)) { main.bankUsed = 0; main.bankEarned = 0; touched.add(day); }
        main.bankUsed! += u;
        main.bankEarned! += e;
        main.met ||= covered(p);
        if (altCells) {
          const c = (altCells[day] = { ...(altCells[day] ?? blank()) });
          c.bankUsed = u;
          c.bankEarned = e;
          c.met ||= covered(p);
        }
      }
    }
    return { ...m, cells, alts };
  });
}
