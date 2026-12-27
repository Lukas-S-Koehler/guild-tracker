'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatGold } from '@/lib/utils';
import { SHARD_SOURCES, type ShardSource, type Effort, type GoldCost } from '@/lib/shards';

type SortKey = 'shards' | 'effort' | 'gold';

const EFFORT: Record<Effort, { label: string; cls: string }> = {
  1: { label: 'Low', cls: 'bg-green-500/15 text-green-700 dark:text-green-300' },
  2: { label: 'Medium', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
  3: { label: 'High', cls: 'bg-red-500/15 text-red-700 dark:text-red-300' },
};
const GOLD: Record<GoldCost, { label: string; cls: string; rank: number }> = {
  free: { label: 'Free', cls: 'bg-green-500/15 text-green-700 dark:text-green-300', rank: 0 },
  items: { label: 'Items', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300', rank: 1 },
  gold: { label: 'Gold', cls: 'bg-red-500/15 text-red-700 dark:text-red-300', rank: 2 },
};

const Pill = ({ cls, children }: { cls: string; children: React.ReactNode }) => (
  <span className={`inline-block rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap ${cls}`}>{children}</span>
);

const range = ([lo, hi]: [number, number], f: (x: number) => string) => (lo === hi ? f(lo) : `${f(lo)}–${f(hi)}`);
const num = (x: number) => Math.round(x).toLocaleString('en-US');

/** All sources in one table: what they pay, per week, effort, cost. Sortable. */
export default function SourceOverview({ shardValue }: { shardValue: number }) {
  const [sort, setSort] = useState<SortKey>('shards');

  const sorted = useMemo(() => {
    const rep = SHARD_SOURCES.filter(s => s.repeat === 'repeatable');
    const high = (s: ShardSource) => s.perWeek?.[1] ?? -1;
    const by: Record<SortKey, (a: ShardSource, b: ShardSource) => number> = {
      shards: (a, b) => high(b) - high(a),
      effort: (a, b) => a.effort - b.effort || high(b) - high(a),
      gold: (a, b) => GOLD[a.gold].rank - GOLD[b.gold].rank || high(b) - high(a),
    };
    return rep.slice().sort(by[sort]);
  }, [sort]);

  const oneTime = SHARD_SOURCES.filter(s => s.repeat === 'one-time').sort((a, b) => (b.total ?? 0) - (a.total ?? 0));

  const row = (s: ShardSource) => (
    <tr key={s.id} className="border-b last:border-0 align-top">
      <td className="py-2 pr-2">
        <a href={`#${s.anchor ?? s.id}`} className="font-medium hover:underline whitespace-nowrap">{s.emoji} {s.name}</a>
        <div className="text-xs text-muted-foreground">{s.rhythm}</div>
      </td>
      <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">
        {s.total != null ? (
          <span className="font-medium">{num(s.total)} <span className="text-xs text-muted-foreground font-normal">once</span></span>
        ) : s.perWeek ? (
          <span className="font-medium">{range(s.perWeek, num)}</span>
        ) : (
          <span className="text-muted-foreground">varies</span>
        )}
      </td>
      <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap text-muted-foreground">
        {s.total != null ? formatGold(s.total * shardValue) : s.perWeek ? range(s.perWeek, x => formatGold(x * shardValue)) : '—'}
      </td>
      <td className="py-2 px-2"><Pill cls={EFFORT[s.effort].cls}>{EFFORT[s.effort].label}</Pill></td>
      <td className="py-2 px-2">
        <Pill cls={GOLD[s.gold].cls}>{GOLD[s.gold].label}</Pill>
        {s.goldNote && <div className="text-xs text-muted-foreground mt-0.5">{s.goldNote}</div>}
      </td>
      <td className="py-2 pl-2 text-xs text-muted-foreground">{s.needs}</td>
    </tr>
  );

  const head = (first: string, amount: string) => (
    <thead>
      <tr className="text-left text-muted-foreground border-b text-xs">
        <th className="pb-2 pr-2">{first}</th>
        <th className="pb-2 px-2 text-right">{amount}</th>
        <th className="pb-2 px-2 text-right">≈ Gold</th>
        <th className="pb-2 px-2">Effort</th>
        <th className="pb-2 px-2">Costs</th>
        <th className="pb-2 pl-2">Needs</th>
      </tr>
    </thead>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Sort by</span>
        {([['shards', 'Most shards'], ['effort', 'Least effort'], ['gold', 'Cheapest']] as const).map(([k, label]) => (
          <Button key={k} size="sm" variant={sort === k ? 'default' : 'outline'} onClick={() => setSort(k)}>{label}</Button>
        ))}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          {head('Repeatable', 'Shards / week')}
          <tbody>{sorted.map(row)}</tbody>
        </table>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          {head('One-time', 'Shards')}
          <tbody>{oneTime.map(row)}</tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">
        Per week is a rough range from the worst to the best realistic case (e.g. leagues: #15–25 to #1; slayer: one Lv 60
        contract a day to all 9 on Lv 100 enemies). Gold uses your shard value above. Sources can be stacked.
      </p>
    </div>
  );
}
