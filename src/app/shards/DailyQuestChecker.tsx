'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2, AlertTriangle } from 'lucide-react';
import { formatGold } from '@/lib/utils';
import { useApiClient } from '@/lib/api-client';
import { gps, Verdict } from './shared';

interface LocalReq {
  title: string; rarity: string | null; item: string; quantity: number;
  shards: number; reputation: number | null; price: number; cost: number;
}
interface OtherRegion { name: string; level: number | null; items: Array<{ name: string; quantity: number; price: number; cost: number }> }
interface PersonalResult {
  region: string | null; shardBonusPct: number; reputationLevel: number | null;
  reputation: { current: number; needed: number } | null;
  local: LocalReq[]; others: OtherRegion[];
}

/** Paste the daily quests panel → cost vs shard value per quest. */
export default function DailyQuestChecker({ shardValue }: { shardValue: number }) {
  const api = useApiClient();
  const [raw, setRaw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [personal, setPersonal] = useState<PersonalResult | null>(null);
  const [bonusPct, setBonusPct] = useState('0');
  const bonus = Math.max(0, parseFloat(bonusPct) || 0) / 100;

  const runPersonal = async () => {
    setBusy(true);
    setErr(null);
    setPersonal(null);
    try {
      const res = await api.post('/api/shards/personal', { raw_input: raw });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to price quests');
      setPersonal(data);
      setBonusPct(String(data.shardBonusPct ?? 0));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to price quests');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 rounded-lg border border-cyan-500/30 bg-cyan-500/5 p-3">
      <div className="font-semibold text-foreground">Checker: are your daily quests worth it?</div>
      <Textarea
        rows={6}
        className="font-mono text-sm bg-background"
        placeholder={`Paste the whole daily quests panel, e.g.

Eldoria
+0% Shards
Reputation level 0
...
Local requests
Fuel for the forge
Common
Iron Ore
0 / 79
6
Shards
...
Other regions
...`}
        value={raw}
        onChange={e => setRaw(e.target.value)}
      />
      <Button onClick={runPersonal} disabled={busy || !raw.trim()}>
        {busy ? (<><Loader2 className="h-4 w-4 mr-2 animate-spin" />Fetching prices...</>) : 'Check quests'}
      </Button>

      {err && (
        <div className="flex items-center gap-2 p-3 bg-destructive/10 text-destructive rounded-lg text-sm">
          <AlertTriangle className="h-4 w-4 flex-shrink-0" />{err}
        </div>
      )}

        {personal && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-end gap-4 text-sm">
              {personal.region && (
                <div>
                  <div className="text-muted-foreground text-xs">Region</div>
                  <div className="font-medium">{personal.region}</div>
                </div>
              )}
              {personal.reputationLevel != null && (
                <div>
                  <div className="text-muted-foreground text-xs">Reputation</div>
                  <div className="font-medium">
                    Level {personal.reputationLevel}
                    {personal.reputation && ` · ${personal.reputation.current}/${personal.reputation.needed}`}
                  </div>
                </div>
              )}
              <div>
                <Label htmlFor="bonus" className="text-xs text-muted-foreground">Shard bonus % (now: +{personal.shardBonusPct}%; try higher to see later levels)</Label>
                <Input id="bonus" className="h-8 w-24 mt-1" inputMode="decimal" value={bonusPct} onChange={e => setBonusPct(e.target.value)} />
              </div>
            </div>

            {personal.local.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-muted-foreground border-b">
                      <th className="pb-2">Local quest</th>
                      <th className="pb-2">Item</th>
                      <th className="pb-2 text-right">Cost</th>
                      <th className="pb-2 text-right">Shards</th>
                      <th className="pb-2 text-right">Gold / shard</th>
                      <th className="pb-2 text-right">Buy items</th>
                      <th className="pb-2 text-right" title="Shard bonus at which buying the items breaks even">Worth at</th>
                    </tr>
                  </thead>
                  <tbody>
                    {personal.local.map((r, i) => {
                      const shards = r.shards * (1 + bonus);
                      const perShard = shards > 0 ? r.cost / shards : Infinity;
                      // bonus needed so cost / (base × (1+b)) ≤ value
                      const needed = r.shards > 0 ? (r.cost / (r.shards * shardValue) - 1) * 100 : null;
                      return (
                        <tr key={i} className="border-b last:border-0">
                          <td className="py-2">
                            {r.title}
                            <div className="text-xs text-muted-foreground">{r.rarity ?? ''}{r.reputation != null ? ` · +${r.reputation} rep` : ''}</div>
                          </td>
                          <td className="py-2">
                            {r.item} ×{r.quantity.toLocaleString()}
                            <div className="text-xs text-muted-foreground">{r.price > 0 ? `${formatGold(r.price)} each` : 'no market price'}</div>
                          </td>
                          <td className="py-2 text-right">{formatGold(r.cost)}</td>
                          <td className="py-2 text-right">{bonus > 0 ? `~${shards.toFixed(1)}` : r.shards}</td>
                          <td className="py-2 text-right">{Number.isFinite(perShard) ? gps(perShard) : '—'}</td>
                          <td className="py-2 text-right">
                            {r.price > 0 ? <Verdict cost={r.cost} shardsWorth={shards * shardValue} /> : '—'}
                          </td>
                          <td className="py-2 text-right text-xs">
                            {needed == null || r.price <= 0 ? '—' : needed <= 0 ? 'now' : `+${Math.ceil(needed)}%`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="text-xs text-muted-foreground mt-2">
                  &quot;Buy items&quot; = shards × {gps(shardValue)} − market cost. If you gather the items yourself, the real cost is the gold you could have sold them for, so the same numbers apply.
                  &quot;Worth at&quot; = shard bonus needed for buying to break even. The bonus per reputation level isn&apos;t known yet; enter your % as it grows.
                </p>
              </div>
            )}

            {personal.others.length > 0 && (
              <div>
                <h3 className="font-semibold mb-1">Other regions</h3>
                <p className="text-xs text-muted-foreground mb-2">
                  Shard payouts aren&apos;t shown for other regions. &quot;Needs&quot; = shards a quest must pay (after bonus) to beat the item cost.
                  {personal.local.length > 0 && ` For reference, ${personal.region ?? 'your region'} pays ${Array.from(new Set(personal.local.map(r => `${r.rarity ?? '?'} ${r.shards}`))).join(', ')}.`}
                </p>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {personal.others.map((o, i) => (
                    <div key={i} className="rounded-lg border p-3 text-sm">
                      <div className="font-medium">{o.name}{o.level != null && <span className="text-muted-foreground font-normal"> · Lv {o.level}</span>}</div>
                      <table className="w-full mt-1">
                        <tbody>
                          {o.items.map((it, k) => (
                            <tr key={k}>
                              <td className="py-0.5">{it.name} ×{it.quantity.toLocaleString()}</td>
                              <td className="py-0.5 text-right">{it.price > 0 ? formatGold(it.cost) : '—'}</td>
                              <td className="py-0.5 text-right text-xs text-muted-foreground w-24">
                                {it.price > 0 ? `needs ${Math.ceil(it.cost / shardValue).toLocaleString()}` : 'no price'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
    </div>
  );
}
