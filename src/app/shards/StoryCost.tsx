'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Loader2, AlertTriangle } from 'lucide-react';
import { formatGold } from '@/lib/utils';
import { useApiClient } from '@/lib/api-client';
import { MAIN_STORY_SHARDS } from '@/lib/shards';
import { STORY_QUEST_ITEMS } from '@/lib/story-quest-items';
import { gps, Verdict } from './shared';

const BATCH = 20;

/** Prices every main-story item (batched) → total cost vs the story's shards. */
export default function StoryCost({ shardValue }: { shardValue: number }) {
  const api = useApiClient();
  const [prices, setPrices] = useState<Record<string, number> | null>(null);
  const [done, setDone] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const run = async () => {
    setBusy(true);
    setErr(null);
    setDone(0);
    const acc: Record<string, number> = {};
    try {
      const names = STORY_QUEST_ITEMS.map(([n]) => n);
      for (let i = 0; i < names.length; i += BATCH) {
        const res = await api.post('/api/shards/price', { names: names.slice(i, i + BATCH) });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to price items');
        Object.assign(acc, data.prices);
        setDone(Math.min(names.length, i + BATCH));
      }
      setPrices(acc);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to price items');
    } finally {
      setBusy(false);
    }
  };

  const rows = useMemo(() => {
    if (!prices) return [];
    return STORY_QUEST_ITEMS
      .map(([name, qty]) => {
        const price = prices[name.toLowerCase()] ?? 0;
        return { name, qty, price, cost: price * qty };
      })
      .sort((a, b) => b.cost - a.cost);
  }, [prices]);

  const total = rows.reduce((s, r) => s + r.cost, 0);
  const unpriced = rows.filter(r => r.price <= 0);
  const shown = showAll ? rows : rows.slice(0, 10);

  return (
    <div className="space-y-3 rounded-lg border border-cyan-500/30 bg-cyan-500/5 p-3">
      <div className="font-semibold text-foreground">Cost of buying every story item</div>
      {!prices && (
        <Button onClick={run} disabled={busy}>
          {busy ? (<><Loader2 className="h-4 w-4 mr-2 animate-spin" />Pricing {done}/{STORY_QUEST_ITEMS.length}…</>) : `Price all ${STORY_QUEST_ITEMS.length} items`}
        </Button>
      )}
      {err && (
        <div className="flex items-center gap-2 p-3 bg-destructive/10 text-destructive rounded-lg text-sm">
          <AlertTriangle className="h-4 w-4 flex-shrink-0" />{err}
        </div>
      )}

      {prices && (
        <>
          <div className="flex flex-wrap gap-6 text-sm">
            <div><div className="text-xs text-muted-foreground">Items cost</div><div className="text-lg font-bold">{formatGold(total)}</div></div>
            <div><div className="text-xs text-muted-foreground">Gold / shard</div><div className="text-lg font-bold">{gps(total / MAIN_STORY_SHARDS)}</div></div>
            <div><div className="text-xs text-muted-foreground">vs {gps(shardValue)} value</div><div className="text-lg"><Verdict cost={total} shardsWorth={MAIN_STORY_SHARDS * shardValue} /></div></div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground border-b text-xs">
                  <th className="pb-2">Item</th>
                  <th className="pb-2 text-right">Qty</th>
                  <th className="pb-2 text-right">Price</th>
                  <th className="pb-2 text-right">Cost</th>
                </tr>
              </thead>
              <tbody>
                {shown.map(r => (
                  <tr key={r.name} className={`border-b last:border-0 ${r.price <= 0 ? 'text-amber-600' : ''}`}>
                    <td className="py-1">{r.name}</td>
                    <td className="py-1 text-right">{r.qty.toLocaleString()}</td>
                    <td className="py-1 text-right">{r.price > 0 ? formatGold(r.price) : 'no price'}</td>
                    <td className="py-1 text-right font-medium">{formatGold(r.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" size="sm" onClick={() => setShowAll(v => !v)}>
              {showAll ? 'Top 10 only' : `Show all ${rows.length}`}
            </Button>
            {unpriced.length > 0 && (
              <span className="text-xs text-amber-600">⚠️ {unpriced.length} items have no market price (total is too low).</span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Most expensive first. Many of these drop while you play, so your real cost is lower; it shows which items are worth saving instead of selling.
          </p>
        </>
      )}
    </div>
  );
}
