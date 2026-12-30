'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import ItemIcon from '@/components/guide/ItemIcon';
import { formatGold } from '@/lib/utils';
import { useApiClient } from '@/lib/api-client';
import { QUALITY_TEXT } from '@/lib/gear-guide';
import type { EventGroup, RangeKey } from '@/lib/activity-range';
import type { FeedEvent } from '@/app/api/guild-activity/feed/route';

const FILTERS: Array<{ id: 'all' | EventGroup; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'challenge', label: 'Challenge' },
  { id: 'stockpile', label: 'Stockpile' },
  { id: 'quest', label: 'Guild quest' },
  { id: 'raid', label: 'Raid' },
  { id: 'membership', label: 'Membership' },
  { id: 'other', label: 'Other' },
];

const TYPE_LABEL: Record<string, string> = {
  CHALLENGE_CONTRIBUTION: 'Challenge',
  QUEST_CONTRIBUTION: 'Guild quest',
  STOCKPILE_QUEST_CONTRIBUTION: 'Quest from stockpile',
  DEPOSITED_STOCKPILE: 'Stockpile',
  RAID_PARTICIPATION: 'Raid',
  JOINED_GUILD: 'Joined',
  LEFT_GUILD: 'Left',
  KICKED: 'Kicked',
  KICKED_FROM_GUILD: 'Kicked',
  ACTIVATED_ENERGIZING_POOL: 'Energizing Pool',
};
const GROUP_CLASS: Partial<Record<EventGroup, string>> = {
  raid: 'text-crystal',
  membership: 'text-amber-400',
  stockpile: 'text-sky-400',
};
const label = (t: string) => TYPE_LABEL[t] ?? t.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export default function HistoryTab({ guildId, range, names }: { guildId: string; range: RangeKey; names: string[] }) {
  const api = useApiClient();
  const [type, setType] = useState<'all' | EventGroup>('all');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ events: FeedEvent[]; total: number; pageSize: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const namesKey = names.join(',');

  useEffect(() => { setPage(0); }, [guildId, range, namesKey, type]);

  useEffect(() => {
    setData(null);
    setError(null);
    const qs = new URLSearchParams({ range, type, page: String(page) });
    if (namesKey) qs.set('names', namesKey);
    api.get(`/api/guild-activity/feed?${qs}`, { guildId })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Failed to load history');
        setData(d);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load history'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guildId, range, namesKey, type, page]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            onClick={() => setType(f.id)}
            className={`rounded-md border px-3 py-1 text-sm transition-colors ${type === f.id ? 'bg-foreground text-background border-foreground' : 'text-muted-foreground hover:text-foreground'}`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {!data && !error && <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}
      {data && data.events.length === 0 && <p className="py-12 text-center text-muted-foreground">Nothing in this range.</p>}

      {data && data.events.length > 0 && (
        <>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="text-left font-medium px-3 py-2">Type</th>
                  <th className="text-left font-medium px-3 py-2">Item</th>
                  <th className="text-left font-medium px-3 py-2">Character</th>
                  <th className="text-right font-medium px-3 py-2">Qty</th>
                  <th className="text-right font-medium px-3 py-2 hidden md:table-cell">Unit price</th>
                  <th className="text-right font-medium px-3 py-2">Total</th>
                  <th className="text-right font-medium px-3 py-2 whitespace-nowrap">Date</th>
                </tr>
              </thead>
              <tbody>
                {data.events.map((e) => (
                  <tr key={e.id} className="border-b last:border-0">
                    <td className={`px-3 py-2 whitespace-nowrap ${GROUP_CLASS[e.group] ?? ''}`}>{label(e.type)}</td>
                    <td className="px-3 py-2">
                      {e.item ? (
                        <div className="flex items-center gap-2">
                          <ItemIcon src={e.item_image_url} quality={e.item_quality} size="xs" alt={e.item} />
                          <span className={QUALITY_TEXT[(e.item_quality ?? '').toUpperCase()] ?? ''}>{e.item}</span>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">{e.text}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{e.character ?? '–'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{e.quantity != null ? e.quantity.toLocaleString() : '–'}</td>
                    <td className="px-3 py-2 text-right tabular-nums hidden md:table-cell">{e.unit_price != null ? e.unit_price.toLocaleString() : '–'}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-medium">{e.total != null ? formatGold(e.total) : '–'}</td>
                    <td className="px-3 py-2 text-right text-muted-foreground whitespace-nowrap">{when(e.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>{data.total.toLocaleString()} entries · prices from our market cache</span>
            {pages > 1 && (
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</Button>
                <span>{page + 1} / {pages}</span>
                <Button variant="outline" size="sm" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Older</Button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
