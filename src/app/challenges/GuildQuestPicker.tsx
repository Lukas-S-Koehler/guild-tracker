'use client';

import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Loader2, AlertTriangle, Copy, Check, Trophy } from 'lucide-react';
import { formatGold, copyToClipboard } from '@/lib/utils';
import { useApiClient } from '@/lib/api-client';

interface QuestItem { name: string; quantity: number; price: number; total: number }
interface Quest {
  title: string;
  guildXp: number | null;
  marks: number | null;
  shards: number | null;
  items: QuestItem[];
  total: number;
  unpriced: string[];
}

// Quests come in rarity tiers with different shard payouts, so rank by gold per
// shard; fall back to raw total when a quest has no shard reward parsed.
function costPerShard(q: Quest) {
  return q.shards && q.shards > 0 ? q.total / q.shards : null;
}

function rewardLine(q: Quest) {
  const parts: string[] = [];
  if (q.guildXp != null) parts.push(`${q.guildXp.toLocaleString()} Guild XP`);
  if (q.marks != null) parts.push(`${q.marks} Mark${q.marks === 1 ? '' : 's'}`);
  if (q.shards != null) parts.push(`${q.shards.toLocaleString()} Shards`);
  return parts.join(' · ');
}

export default function GuildQuestPicker() {
  const api = useApiClient();
  const [raw, setRaw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quests, setQuests] = useState<Quest[] | null>(null);
  const [copied, setCopied] = useState<number | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    setQuests(null);
    try {
      const res = await api.post('/api/guild-quests/parse', { raw_input: raw });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to price quests');
      setQuests(data.quests);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to price quests');
    } finally {
      setBusy(false);
    }
  };

  // Best value among fully priced quests; unpriced items would make a quest look falsely cheap.
  const byShard = !!quests?.every(q => costPerShard(q) != null);
  const metric = (q: Quest) => (byShard ? costPerShard(q)! : q.total);
  const ranked = quests
    ? quests.map((q, idx) => ({ q, idx })).sort((a, b) => metric(a.q) - metric(b.q))
    : [];
  const cheapestIdx = ranked.find(r => r.q.unpriced.length === 0)?.idx ?? null;

  const copyQuest = async (q: Quest, idx: number) => {
    const text =
      `**${q.title}**\n` +
      q.items.map(i => `${i.name} x${i.quantity.toLocaleString()} - ${formatGold(i.total)}`).join('\n') +
      `\n\n**Total: ${formatGold(q.total)}**` +
      (costPerShard(q) != null ? ` (${formatGold(Math.round(costPerShard(q)!))}/shard)` : '') +
      (rewardLine(q) ? `\nRewards: ${rewardLine(q)}` : '');
    if (await copyToClipboard(text)) {
      setCopied(idx);
      setTimeout(() => setCopied(null), 2000);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Guild Quest Input</CardTitle>
          <CardDescription>Paste the whole &quot;Pick one quest&quot; panel. Each quest is priced and ranked by gold per shard (rarity tiers pay different shards).</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Textarea
            placeholder={`Pick one quest for your guild to complete together.

Supply the city foundries
Tin Ore
3,595
Copper Ore
2,876
...
500 Guild XP
1 Mark
522
Shards
Repair the mine lifts
...`}
            value={raw}
            onChange={e => setRaw(e.target.value)}
            rows={12}
            className="font-mono text-sm"
          />
          <Button onClick={run} disabled={busy || !raw.trim()}>
            {busy ? (<><Loader2 className="h-4 w-4 mr-2 animate-spin" />Fetching Prices...</>) : 'Compare Quests'}
          </Button>
        </CardContent>
      </Card>

      {error && (
        <div className="flex items-center gap-2 p-4 bg-destructive/10 text-destructive rounded-lg">
          <AlertTriangle className="h-4 w-4 flex-shrink-0" />
          {error}
        </div>
      )}

      {ranked.map(({ q, idx }) => {
        const best = idx === cheapestIdx;
        const cps = costPerShard(q);
        const diff = cheapestIdx != null && !best ? metric(q) - metric(quests![cheapestIdx]) : 0;
        return (
          <Card key={idx} className={best ? 'border-green-500 ring-1 ring-green-500/40' : ''}>
            <CardHeader>
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    {best && <Trophy className="h-5 w-5 text-green-600" />}
                    {q.title}
                    {best && (
                      <span className="rounded bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300 px-2 py-0.5 text-xs font-medium">
                        {byShard ? 'Best gold/shard' : 'Cheapest'}
                      </span>
                    )}
                  </CardTitle>
                  {rewardLine(q) && <CardDescription className="mt-1">{rewardLine(q)}</CardDescription>}
                </div>
                <div className="text-right">
                  {cps != null ? (
                    <>
                      <div className="text-xl font-bold">{formatGold(Math.round(cps))}<span className="text-sm font-normal text-muted-foreground"> /shard</span></div>
                      <div className="text-xs text-muted-foreground">{formatGold(q.total)} total</div>
                    </>
                  ) : (
                    <div className="text-xl font-bold">{formatGold(q.total)}</div>
                  )}
                  {diff > 0 && (
                    <div className="text-xs text-muted-foreground">
                      +{formatGold(Math.round(diff))}{byShard ? '/shard' : ''} vs best
                    </div>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-muted-foreground border-b">
                      <th className="pb-2">Item</th>
                      <th className="pb-2 text-right">Qty</th>
                      <th className="pb-2 text-right">Unit Price</th>
                      <th className="pb-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {q.items.map((i, k) => (
                      <tr key={k} className={`border-b last:border-0 ${i.price <= 0 ? 'text-amber-600' : ''}`}>
                        <td className="py-2">{i.name}</td>
                        <td className="py-2 text-right">{i.quantity.toLocaleString()}</td>
                        <td className="py-2 text-right">{i.price > 0 ? formatGold(i.price) : 'no price'}</td>
                        <td className="py-2 text-right font-medium">{formatGold(i.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {q.unpriced.length > 0 && (
                <p className="mt-3 text-xs text-amber-600">
                  ⚠️ No market price for {q.unpriced.join(', ')} — total is too low, not ranked as best.
                </p>
              )}
              <Button variant="outline" size="sm" className="mt-4" onClick={() => copyQuest(q, idx)}>
                {copied === idx ? <Check className="h-4 w-4 mr-1" /> : <Copy className="h-4 w-4 mr-1" />}
                {copied === idx ? 'Copied!' : 'Copy'}
              </Button>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
