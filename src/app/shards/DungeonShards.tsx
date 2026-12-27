'use client';

import { useMemo } from 'react';
import { Loader2 } from 'lucide-react';
import { formatGold } from '@/lib/utils';
import { gps, Verdict } from './shared';

export interface Dungeon { id: number; name: string; level: number; location: string | null; cost: number; shards: number }

/** Live dungeon list: entry cost vs shards, cheapest per shard first. */
export default function DungeonShards({ dungeons, loadErr, shardValue }: { dungeons: Dungeon[] | null; loadErr: string | null; shardValue: number }) {
  const sortedDungeons = useMemo(
    () => (dungeons ?? []).slice().sort((a, b) => a.cost / a.shards - b.cost / b.shards),
    [dungeons],
  );
  return (
    <div>
      {loadErr && <p className="text-sm text-destructive mb-2">{loadErr}</p>}
      {dungeons == null ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading dungeons...</div>
      ) : sortedDungeons.length === 0 ? (
        <p className="text-sm text-muted-foreground">No dungeon data.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground border-b">
                <th className="pb-2">Dungeon</th>
                <th className="pb-2 text-right">Lv</th>
                <th className="pb-2 text-right">Cost</th>
                <th className="pb-2 text-right">Shards</th>
                <th className="pb-2 text-right">Gold / shard</th>
                <th className="pb-2 text-right">Per run</th>
              </tr>
            </thead>
            <tbody>
              {sortedDungeons.map(d => (
                <tr key={d.id} className="border-b last:border-0">
                  <td className="py-2">
                    {d.name}
                    {d.location && <div className="text-xs text-muted-foreground">{d.location}</div>}
                  </td>
                  <td className="py-2 text-right">{d.level}</td>
                  <td className="py-2 text-right">{formatGold(d.cost)}</td>
                  <td className="py-2 text-right">{d.shards.toLocaleString()}</td>
                  <td className="py-2 text-right">{gps(d.cost / d.shards)}</td>
                  <td className="py-2 text-right"><Verdict cost={d.cost} shardsWorth={d.shards * shardValue} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
