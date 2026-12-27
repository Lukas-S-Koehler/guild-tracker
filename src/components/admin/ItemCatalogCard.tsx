'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Loader2, Play, RefreshCw, Repeat, Square } from 'lucide-react';
import { useApiClient } from '@/lib/api-client';

interface Stats {
  total: number; inspected: number; untradable: number; linked: number; tradableUnknown: number;
  discover: { value: { mode: string | null; qi: number; page: number; doneAt: string | null }; updated_at: string } | null;
  pairs: Array<{ name: string; tradable_name: string | null; market_price: number | null; category: string | null; quality: string | null }>;
  error?: string; missing?: boolean;
}

type Phase = 'all' | 'discover' | 'inspect' | 'link';
type Running = Phase | 'loop';
const PHASES: Array<{ key: Phase; label: string; hint: string }> = [
  { key: 'all', label: 'Run pass', hint: 'Discover, inspect, link, seed prices (~4 min)' },
  { key: 'discover', label: 'Discover', hint: 'Page through item search + enemy loot' },
  { key: 'inspect', label: 'Inspect', hint: 'Tradeable flag, tiers, stats, recipes' },
  { key: 'link', label: 'Link + tag', hint: 'DB only, seconds' },
];

/** Item catalog (items table): stats, run a sync pass by hand, spot-check untradable → tradable links. */
export default function ItemCatalogCard({ onSynced }: { onSynced?: () => void }) {
  const api = useApiClient();
  const [stats, setStats] = useState<Stats | null>(null);
  const [running, setRunning] = useState<Running | null>(null);
  const [report, setReport] = useState<Record<string, unknown> | null>(null);
  const [loopPass, setLoopPass] = useState(0);
  const stopRef = useRef(false);

  const load = useCallback(async (): Promise<Stats | null> => {
    try {
      const res = await api.get('/api/item-catalog');
      const s: Stats = await res.json();
      setStats(s);
      return s;
    } catch {
      setStats({ error: 'Failed to load catalog stats' } as Stats);
      return null;
    }
  }, [api]);

  useEffect(() => { load(); }, [load]);

  async function pass(phase: Phase): Promise<Record<string, unknown>> {
    try {
      const res = await api.post('/api/item-catalog', phase === 'all' ? {} : { phase });
      const out = await res.json();
      return res.ok ? out : { error: out.error ?? `HTTP ${res.status}` };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Request failed' };
    }
  }

  async function run(phase: Phase) {
    setRunning(phase);
    setReport(null);
    setReport(await pass(phase));
    await load();
    onSynced?.();
    setRunning(null);
  }

  /** Chain full passes until discovery is done and every item is inspected (or Stop / an error). */
  async function runUntilDone() {
    stopRef.current = false;
    setRunning('loop');
    setReport(null);
    for (let i = 1; !stopRef.current; i++) {
      setLoopPass(i);
      const out = await pass('all');
      setReport(out);
      const s = await load();
      if (out.error || !s || s.error) break;
      if (s.discover?.value.doneAt && s.inspected >= s.total) break;
    }
    onSynced?.();
    setRunning(null);
    setLoopPass(0);
  }

  const d = stats?.discover?.value;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <CardTitle>Item Catalog</CardTitle>
            <CardDescription>
              Every item, tagged, untradable versions linked to tradable ones. Also runs daily (10:48 + 22:48 UTC).
              Each pass continues where the last stopped.
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={load} disabled={!!running}>
            <RefreshCw className="h-4 w-4 mr-2" /> Reload
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {stats?.error ? (
          <p className={`text-sm ${stats.missing ? 'text-yellow-500' : 'text-red-500'}`}>{stats.error}</p>
        ) : stats ? (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-sm">
            {[
              ['Items', stats.total],
              ['Inspected', `${stats.inspected} / ${stats.total}`],
              ['Untradable', stats.untradable],
              ['Linked to tradable', stats.linked],
              ['Tradable unknown', stats.tradableUnknown],
            ].map(([label, val]) => (
              <div key={label as string} className="rounded-md border p-2">
                <div className="text-xs text-muted-foreground">{label}</div>
                <div className="font-semibold tabular-nums">{val}</div>
              </div>
            ))}
          </div>
        ) : (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        )}

        {d && (
          <p className="text-xs text-muted-foreground">
            Discovery: {d.doneAt ? `full pass done ${new Date(d.doneAt).toLocaleString()}` : `in progress (mode ${d.mode ?? '?'}, query ${d.qi}, page ${d.page})`}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          {PHASES.map(p => (
            <Button
              key={p.key}
              size="sm"
              variant={p.key === 'all' ? 'default' : 'outline'}
              disabled={!!running || stats?.missing}
              onClick={() => run(p.key)}
              title={p.hint}
            >
              {running === p.key ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Play className="h-4 w-4 mr-2" />}
              {p.label}
            </Button>
          ))}
          {running === 'loop' ? (
            <Button size="sm" variant="destructive" onClick={() => { stopRef.current = true; }}>
              <Square className="h-4 w-4 mr-2" /> Stop after pass {loopPass}
            </Button>
          ) : (
            <Button size="sm" variant="secondary" disabled={!!running || stats?.missing} onClick={runUntilDone} title="Chain passes until everything is discovered and inspected">
              <Repeat className="h-4 w-4 mr-2" /> Run until done
            </Button>
          )}
        </div>
        {running && (
          <p className="text-xs text-muted-foreground">
            {running === 'loop' ? `Pass ${loopPass} running… ` : 'Running… '}
            A full pass takes up to ~4 minutes. Keep this tab open.
          </p>
        )}

        {report && (
          <pre className="max-h-72 overflow-auto rounded-md bg-muted p-3 text-xs">{JSON.stringify(report, null, 2)}</pre>
        )}

        {stats?.pairs && stats.pairs.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm">Linked twins (first 25)</summary>
            <table className="mt-2 w-full text-xs">
              <thead>
                <tr className="text-left text-muted-foreground border-b">
                  <th className="py-1">Untradable</th><th className="py-1">→ Tradable</th><th className="py-1">Category</th><th className="py-1 text-right">Price</th>
                </tr>
              </thead>
              <tbody>
                {stats.pairs.map(p => (
                  <tr key={p.name} className="border-b last:border-0">
                    <td className="py-1">{p.name}</td>
                    <td className="py-1">{p.tradable_name}</td>
                    <td className="py-1 text-muted-foreground">{p.category} · {p.quality?.toLowerCase()}</td>
                    <td className="py-1 text-right tabular-nums">{p.market_price ? p.market_price.toLocaleString() : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </CardContent>
    </Card>
  );
}
