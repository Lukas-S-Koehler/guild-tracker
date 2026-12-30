'use client';

import { Landmark, Swords } from 'lucide-react';
import ItemIcon from '@/components/guide/ItemIcon';
import { formatGold } from '@/lib/utils';
import { questNote } from '@/lib/contributions';
import type { ActivityPolicy } from '@/lib/activity-policy';
import { columnValue, type CellItem, type CellState, type Column, type GridMember, type ItemImages } from '@/lib/activity-grid';

export interface HoverTarget { member: GridMember; col: Column; rect: DOMRect }

const STATE_TEXT: Record<CellState, string> = {
  met: 'Requirement met',
  banked: 'Met with bank gold',
  mixed: 'Partly met',
  short: 'Active, short',
  none: 'No activity',
  away: 'On holiday',
  today: 'Today (not judged yet)',
  before: 'Not in the guild yet',
};
const STATE_DOT: Record<CellState, string> = {
  met: 'bg-emerald-400', banked: 'bg-amber-300', mixed: 'bg-emerald-400/50', short: 'bg-amber-400', none: 'bg-red-400', away: 'bg-sky-400', today: 'bg-muted-foreground', before: 'bg-muted',
};
const SECTIONS: Array<{ kind: CellItem['kind']; label: string }> = [
  { kind: 'challenge', label: 'Challenge' },
  { kind: 'deposit', label: 'Stockpile' },
  { kind: 'quest', label: 'Guild quest' },
];

const WIDTH = 300;
const fmtDay = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** IdleBob-style card for a grid cell: status, raids, then items per contribution type with in-game icons. */
export default function CellHoverCard({ target, policy, today, images }: { target: HoverTarget; policy: ActivityPolicy; today: string; images: ItemImages }) {
  const { member, col, rect } = target;
  const v = columnValue(policy, member, col, today, new Set(member.away_days));
  const weekly = policy.period === 'weekly';
  const state: CellState = weekly && v.state === 'met' ? 'met' : v.state;
  const items = col.days.flatMap((d) => member.cells[d]?.items ?? []);
  const multi = member.alts.length > 0;

  // Place right of the cell, flip left near the edge; keep inside the viewport vertically.
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const left = rect.right + 8 + WIDTH > vw ? Math.max(8, rect.left - 8 - WIDTH) : rect.right + 8;
  const top = Math.min(Math.max(8, rect.top), vh - 40);

  return (
    <div
      role="tooltip"
      className="pointer-events-none fixed z-50 rounded-lg border bg-popover/95 p-3 text-sm shadow-xl backdrop-blur"
      style={{ left, top, width: WIDTH, maxHeight: vh - 16 - top, overflow: 'hidden' }}
    >
      <div className="font-semibold">{member.ign}</div>
      <div className="text-muted-foreground">{col.days.length > 1 ? `${fmtDay(col.days[0]!)} – ${fmtDay(col.days[col.days.length - 1]!)}` : fmtDay(col.days[0]!)}</div>
      <div className="flex items-center gap-1.5 text-muted-foreground">
        <span className={`inline-block h-2 w-2 rounded-full ${STATE_DOT[state]}`} />
        {weekly && state === 'met' ? 'Gold counted' : STATE_TEXT[state]}
        {col.days.length > 1 && v.judged > 0 && <span>· {v.met}/{v.judged} days</span>}
      </div>

      {(v.raids > 0 || (items.length === 0 && v.gold > 0)) && <div className="my-2 border-t" />}
      {v.raids > 0 && (
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5"><Swords className="h-3.5 w-3.5 text-crystal" />Raids</span>
          <span className="font-semibold tabular-nums">{v.raids}</span>
        </div>
      )}

      {SECTIONS.map(({ kind, label }) => {
        const rows = items.filter((i) => i.kind === kind);
        if (!rows.length) return null;
        // Same item on several days of a week: one line.
        const merged = new Map<string, CellItem>();
        for (const r of rows) {
          const k = `${r.item}|${multi ? r.who : ''}`;
          const prev = merged.get(k);
          merged.set(k, prev ? { ...prev, qty: prev.qty + r.qty, gold: prev.gold + r.gold } : { ...r });
        }
        const lines = Array.from(merged.values()).sort((a, b) => b.gold - a.gold);
        const total = rows.reduce((s, r) => s + r.gold, 0);
        const counted = rows.every((r) => r.counted);
        return (
          <div key={kind}>
            <div className="my-2 border-t" />
            <div className="flex items-baseline justify-between">
              <span className="font-semibold">{label}</span>
              <span className={`font-semibold tabular-nums ${counted ? '' : 'text-muted-foreground line-through'}`}>🪙 {formatGold(total)}</span>
            </div>
            <div className="text-xs text-muted-foreground">
              {rows.length} contribution{rows.length === 1 ? '' : 's'}{kind === 'quest' ? ` · ${questNote(counted)}` : ''}
            </div>
            <div className="mt-1.5 space-y-1">
              {lines.slice(0, 8).map((l) => {
                const img = images[l.item.toLowerCase()];
                return (
                  <div key={`${l.item}|${l.who}`} className="flex items-center gap-2">
                    <ItemIcon src={img?.image_url} quality={img?.quality} size="xs" alt={l.item} />
                    <span className="min-w-0 flex-1 truncate">
                      {l.item} <span className="text-muted-foreground">×{l.qty.toLocaleString()}</span>
                      {multi && l.who && l.who !== member.ign && <span className="text-xs text-muted-foreground"> · {l.who}</span>}
                    </span>
                    <span className="tabular-nums text-muted-foreground">{formatGold(l.gold)}</span>
                  </div>
                );
              })}
              {lines.length > 8 && <div className="text-xs text-muted-foreground">+{lines.length - 8} more</div>}
            </div>
          </div>
        );
      })}

      {items.length === 0 && v.gold > 0 && (
        <div className="flex justify-between"><span>Gold counted</span><span className="font-semibold tabular-nums">🪙 {formatGold(v.gold)}</span></div>
      )}
      {(v.bankUsed > 0 || v.bankEarned > 0) && (
        <>
          <div className="my-2 border-t" />
          <div className="flex items-center gap-1.5 font-semibold"><Landmark className="h-3.5 w-3.5 text-amber-300" />Bank</div>
          {v.bankUsed > 0 && (
            <div className="flex justify-between"><span className="text-muted-foreground">Paid the gap</span><span className="tabular-nums text-amber-300">−{formatGold(v.bankUsed)}</span></div>
          )}
          {v.bankEarned > 0 && (
            <div className="flex justify-between"><span className="text-muted-foreground">Extra saved</span><span className="tabular-nums text-emerald-400">+{formatGold(v.bankEarned)}</span></div>
          )}
        </>
      )}
      {items.length === 0 && v.gold === 0 && v.raids === 0 && state !== 'today' && state !== 'away' && (
        <div className="mt-1 text-xs text-muted-foreground">{v.bankUsed > 0 ? 'Nothing in the guild log; the bank covered it.' : 'Nothing in the guild log.'}</div>
      )}
    </div>
  );
}
