'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Loader2, RefreshCw, Package, CheckCircle, AlertCircle, Square } from 'lucide-react';
import { useApiClient } from '@/lib/api-client';
import { useAuth } from '@/contexts/AuthContext';
import type { PriceOverviewRow } from '@/lib/price-overview';
import ItemCatalogCard from './ItemCatalogCard';
import PriceOverview from './PriceOverview';

const STALE_MS = 7 * 86400_000;

export default function PriceCacheContent() {
  const api = useApiClient();
  const { isSuperAdmin } = useAuth();
  const [rows, setRows] = useState<PriceOverviewRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncPass, setSyncPass] = useState(0);
  const [seeding, setSeeding] = useState(false);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const stopRef = useRef(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res = await api.get('/api/price-cache');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setRows(data.rows ?? []);
      if (data.catalogMissing) setMessage({ type: 'error', text: 'Item catalog table missing: run database/item-catalog.sql. Showing price rows only.' });
    } catch (e) {
      setMessage({ type: 'error', text: `Failed to load prices${e instanceof Error && e.message ? `: ${e.message}` : ''}.` });
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => { load(); }, [load]);

  const mark = (key: string, on: boolean) => setBusy(prev => { const s = new Set(prev); if (on) s.add(key); else s.delete(key); return s; });

  async function priceRow(r: PriceOverviewRow, track = false) {
    mark(r.key, true);
    try {
      const body = r.hashed_id && (track || !r.cache_name) ? { hashed_id: r.hashed_id } : { item_name: r.cache_name ?? r.name };
      const res = await api.post('/api/price-cache', body);
      const data = await res.json();
      if (data.error) setMessage({ type: 'error', text: `${r.name}: ${data.error}` });
      else if (data.updated > 0) setMessage({ type: 'success', text: `${r.name}: ${data.price.toLocaleString()} g (${data.source})${track ? ', now tracked daily' : ''}.` });
      else setMessage({ type: 'error', text: `${r.name}: no market price found${track ? ' (tracked anyway, the daily sync keeps trying)' : ''}.` });
      await load(true);
    } catch {
      setMessage({ type: 'error', text: `Failed to price ${r.name}.` });
    } finally {
      mark(r.key, false);
    }
  }

  async function untrack(r: PriceOverviewRow) {
    if (!r.cache_name) return;
    mark(r.key, true);
    try {
      await api.fetch('/api/price-cache', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item_name: r.cache_name }),
      });
      setMessage({ type: 'success', text: `Stopped tracking ${r.name}. Features that need it re-add it on the next sync.` });
      await load(true);
    } catch {
      setMessage({ type: 'error', text: `Failed to untrack ${r.name}.` });
    } finally {
      mark(r.key, false);
    }
  }

  async function setManual(r: PriceOverviewRow, price: number | null) {
    if (!r.hashed_id) return;
    mark(r.key, true);
    try {
      const res = await api.fetch('/api/price-cache', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hashed_id: r.hashed_id, price }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setMessage({ type: 'success', text: price === null ? `${r.name}: manual price cleared.` : `${r.name}: manual price ${price.toLocaleString()} g.` });
      await load(true);
    } catch (e) {
      setMessage({ type: 'error', text: `${r.name}: ${e instanceof Error ? e.message : 'failed to save manual price'}` });
    } finally {
      mark(r.key, false);
    }
  }

  async function seed() {
    setSeeding(true);
    setMessage(null);
    try {
      const res = await api.post('/api/price-cache', { seed_potions: true });
      const data = await res.json();
      setMessage({ type: 'success', text: `Added ${data.seeded} missing names (${data.total} tracked).` });
      await load(true);
    } catch {
      setMessage({ type: 'error', text: 'Seeding failed.' });
    } finally {
      setSeeding(false);
    }
  }

  /** Budgeted passes (~4 min each, stalest first), continued until nothing is left or Stop. */
  async function syncAll() {
    stopRef.current = false;
    setMessage(null);
    let updated = 0;
    let failed = 0;
    for (let i = 1; !stopRef.current; i++) {
      setSyncPass(i);
      try {
        const res = await api.post('/api/price-cache', { sync_all: true });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        updated += data.updated;
        failed += data.failed?.length ?? 0;
        setMessage({
          type: 'success',
          text: `Pass ${i}: ${data.processed}/${data.total} checked (${data.pricedByCatalogId} by catalog id). Total so far: ${updated} priced, ${failed} without price.${data.partial ? ' Continuing…' : ' Done.'}`,
        });
        await load(true);
        if (!data.partial) break;
      } catch (e) {
        setMessage({ type: 'error', text: `Sync failed: ${e instanceof Error ? e.message : 'request failed'}` });
        break;
      }
    }
    setSyncPass(0);
  }

  if (!isSuperAdmin) {
    return (
      <div className="container mx-auto px-4 py-8">
        <Card>
          <CardContent className="pt-6">
            <p className="text-muted-foreground">Super admin access required.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const priced = rows.filter(r => r.price !== null).length;
  const tracked = rows.filter(r => r.cache_name).length;
  const stale = rows.filter(r => r.price !== null && r.priced_at && Date.now() - new Date(r.priced_at).getTime() >= STALE_MS).length;
  const orphans = rows.filter(r => r.hashed_id === null).length;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-lg font-semibold">Prices</h2>
          <p className="text-muted-foreground text-sm">Item catalog + market prices. Daily sync 11:18 UTC.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
            Reload
          </Button>
          <Button variant="outline" size="sm" onClick={seed} disabled={seeding || loading} title="Add every name other features need (potions, gear, hunting, shard shop)">
            {seeding ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Package className="h-4 w-4 mr-2" />}
            Seed tracked
          </Button>
          {syncPass > 0 ? (
            <Button variant="destructive" onClick={() => { stopRef.current = true; }}>
              <Square className="h-4 w-4 mr-2" /> Stop after pass {syncPass}
            </Button>
          ) : (
            <Button onClick={syncAll} disabled={loading} title="Re-price every tracked item, stalest first, ~4 min per pass">
              <RefreshCw className="h-4 w-4 mr-2" />
              Sync all
            </Button>
          )}
        </div>
      </div>

      {message && (
        <div className={`flex items-center gap-2 p-3 rounded-md text-sm ${message.type === 'success' ? 'bg-green-500/10 text-green-500 border border-green-500/20' : 'bg-red-500/10 text-red-500 border border-red-500/20'}`}>
          {message.type === 'success' ? <CheckCircle className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
          {message.text}
          {syncPass > 0 && <Loader2 className="h-4 w-4 ml-auto animate-spin" />}
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          ['Items', rows.length - orphans, ''],
          ['With price', priced, 'text-green-500'],
          ['Tracked daily', tracked, ''],
          ['Stale (>7d)', stale, stale ? 'text-red-500' : ''],
          ['Not in catalog', orphans, orphans ? 'text-yellow-500' : ''],
        ].map(([label, val, color]) => (
          <Card key={label as string}>
            <CardContent className="pt-4">
              <div className="text-xs text-muted-foreground">{label}</div>
              <p className={`text-2xl font-bold mt-1 tabular-nums ${color}`}>{(val as number).toLocaleString()}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <PriceOverview
        rows={rows}
        loading={loading}
        busy={busy}
        onPrice={r => priceRow(r)}
        onTrack={r => priceRow(r, true)}
        onUntrack={untrack}
        onSetManual={setManual}
      />

      <details className="group">
        <summary className="cursor-pointer select-none text-sm font-medium text-muted-foreground hover:text-foreground">
          Item catalog sync
        </summary>
        <div className="mt-3">
          <ItemCatalogCard onSynced={() => load(true)} />
        </div>
      </details>
    </div>
  );
}
