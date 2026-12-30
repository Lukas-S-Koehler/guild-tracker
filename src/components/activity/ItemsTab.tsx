'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import ItemIcon from '@/components/guide/ItemIcon';
import { formatGold } from '@/lib/utils';
import { useApiClient } from '@/lib/api-client';
import { QUALITY_TEXT } from '@/lib/gear-guide';
import type { RangeKey } from '@/lib/activity-range';
import type { ItemRow } from '@/app/api/guild-activity/items/route';

const KIND_LABEL = { challenge: 'challenges', deposit: 'stockpile', quest: 'quests' } as const;
const titleCase = (q: string | null) => (q ? q.charAt(0) + q.slice(1).toLowerCase() : '');

export default function ItemsTab({ guildId, range, memberIds }: { guildId: string; range: RangeKey; memberIds: string[] }) {
  const api = useApiClient();
  const [items, setItems] = useState<ItemRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<'value' | 'quantity'>('value');
  const membersKey = memberIds.join(',');

  useEffect(() => {
    setItems(null);
    setError(null);
    const qs = new URLSearchParams({ range });
    if (membersKey) qs.set('members', membersKey);
    api.get(`/api/guild-activity/items?${qs}`, { guildId })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Failed to load items');
        setItems(d.items);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load items'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guildId, range, membersKey]);

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!items) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (!items.length) return <p className="py-12 text-center text-muted-foreground">No contributions in this range.</p>;

  const rows = [...items].sort((a, b) => (sort === 'value' ? b.value - a.value : b.quantity - a.quantity));
  const total = items.reduce((s, i) => s + i.value, 0);

  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">{items.length} items · {formatGold(total)} gold at our prices (challenges, stockpile deposits and guild quest hand-ins).</p>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-muted-foreground">
              <th className="text-left font-medium px-3 py-2">Item</th>
              <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">From</th>
              <th className="text-right font-medium px-3 py-2 hidden sm:table-cell">Members</th>
              <th className="text-right font-medium px-3 py-2">
                <button className={sort === 'quantity' ? 'text-foreground' : ''} onClick={() => setSort('quantity')}>Contributed{sort === 'quantity' ? ' ↓' : ''}</button>
              </th>
              <th className="text-right font-medium px-3 py-2">
                <button className={sort === 'value' ? 'text-foreground' : ''} onClick={() => setSort('value')}>Value{sort === 'value' ? ' ↓' : ''}</button>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i.item} className="border-b last:border-0">
                <td className="px-3 py-2">
                  <div className="flex items-center gap-3">
                    <ItemIcon src={i.image_url} quality={i.quality} size="sm" alt={i.item} />
                    <div className="min-w-0">
                      <div className={`font-medium truncate ${QUALITY_TEXT[(i.quality ?? '').toUpperCase()] ?? ''}`}>{i.item}</div>
                      <div className="text-xs text-muted-foreground">{titleCase(i.quality)}</div>
                    </div>
                  </div>
                </td>
                <td className="px-3 py-2 text-xs text-muted-foreground hidden sm:table-cell">
                  {(Object.entries(i.by_kind) as Array<[keyof typeof KIND_LABEL, number]>)
                    .map(([k, n]) => `${n.toLocaleString()} ${KIND_LABEL[k]}`).join(' · ')}
                </td>
                <td className="px-3 py-2 text-right tabular-nums hidden sm:table-cell">{i.contributors}</td>
                <td className="px-3 py-2 text-right tabular-nums">{i.quantity.toLocaleString()}</td>
                <td className="px-3 py-2 text-right tabular-nums font-medium">
                  {formatGold(i.value)}
                  {i.counted_value < i.value && <div className="text-[10px] font-normal text-muted-foreground">{formatGold(i.counted_value)} counted</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
