'use client';

import { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AlertTriangle, Check, Download, Loader2, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { QUALITY_ORDER, qualityRank, type PriceOverviewRow } from '@/lib/price-overview';
import { parseGold } from '@/lib/market-fees';

const FILTERS_KEY = 'admin:prices:filters:v1';
const PAGE = 100;
const STALE_DAYS = 7;

type Trade = 'all' | 'tradable' | 'untradable';
type Status = 'all' | 'priced' | 'no-price' | 'no-market' | 'manual' | 'stale' | 'tracked' | 'untracked' | 'not-in-catalog';
type Sort = 'name' | 'price-desc' | 'price-asc' | 'quality' | 'stalest' | 'category';
interface Filters { q: string; category: string; quality: string; trade: Trade; status: Status; source: string; tags: string[]; sort: Sort }
const DEFAULT_FILTERS: Filters = { q: '', category: '', quality: '', trade: 'all', status: 'all', source: '', tags: [], sort: 'name' };

const TAG_CHIPS: Array<[string, string]> = [
  ['shard-shop', 'Shard shop'],
  ['has-untradable-twin', 'Has untradable twin'],
  ['craftable', 'Craftable'],
  ['tiered', 'Tiered'],
  ['has-effects', 'Has effects'],
  ['opens', 'Opens (chest)'],
];

const QUALITY_COLOR: Record<string, string> = {
  STANDARD: 'text-muted-foreground', REFINED: 'text-sky-600 dark:text-sky-400', PREMIUM: 'text-green-600 dark:text-green-400',
  EPIC: 'text-purple-600 dark:text-purple-400', LEGENDARY: 'text-amber-600 dark:text-amber-400', MYTHIC: 'text-rose-600 dark:text-rose-400',
  UNIQUE: 'text-cyan-600 dark:text-cyan-400',
};

const fmt = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1)}K` : n.toLocaleString();
const ageDays = (iso: string | null) => (iso ? (Date.now() - new Date(iso).getTime()) / 86400_000 : Infinity);
function age(iso: string | null): { label: string; color: string } {
  const d = ageDays(iso);
  if (!isFinite(d)) return { label: '—', color: 'text-muted-foreground' };
  const h = d * 24;
  if (h < 1) return { label: 'just now', color: 'text-green-500' };
  if (h < 24) return { label: `${Math.floor(h)}h`, color: 'text-green-500' };
  if (d < STALE_DAYS) return { label: `${Math.floor(d)}d`, color: 'text-yellow-500' };
  return { label: `${Math.floor(d)}d`, color: 'text-red-500' };
}
const isStale = (r: PriceOverviewRow) => r.price !== null && ageDays(r.priced_at) >= STALE_DAYS;
/** No sales / history: vendor fallback, nothing, or a manual price. Needs a human price. */
const noMarket = (r: PriceOverviewRow) => r.hashed_id !== null && r.price_source !== 'sales' && r.price_source !== 'history';

/** Inline manual price editor: "16.5m", "2500", "300k". Empty = clear. */
function ManualPrice({ r, onSave }: { r: PriceOverviewRow; onSave: (price: number | null) => void }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState('');
  if (!r.hashed_id) return null;
  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => { setVal(r.manual_price ? String(r.manual_price) : ''); setEditing(true); }}
        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs tabular-nums hover:bg-muted ${r.manual_price ? 'text-cyan-600 dark:text-cyan-400' : 'text-muted-foreground'}`}
        title="Manual price: used when there are no sales or history (beats vendor)"
      >
        {r.manual_price ? `${fmt(r.manual_price)} g` : 'Set'} <Pencil className="h-3 w-3" />
      </button>
    );
  }
  const parsed = val.trim() === '' ? null : parseGold(val);
  const invalid = val.trim() !== '' && parsed === null;
  const save = () => { if (!invalid) { onSave(parsed); setEditing(false); } };
  return (
    <span className="inline-flex items-center gap-1">
      <Input
        autoFocus
        value={val}
        onChange={e => setVal(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false); }}
        placeholder="e.g. 16.5m"
        className={`h-7 w-24 text-xs ${invalid ? 'border-red-500' : ''}`}
      />
      <Button size="sm" variant="ghost" className="h-7 px-1.5" onClick={save} disabled={invalid} title={parsed === null ? 'Clear manual price' : 'Save'}>
        <Check className="h-3 w-3" />
      </Button>
      <Button size="sm" variant="ghost" className="h-7 px-1.5" onClick={() => setEditing(false)} title="Cancel"><X className="h-3 w-3" /></Button>
    </span>
  );
}

function loadFilters(): Filters {
  try { return { ...DEFAULT_FILTERS, ...JSON.parse(localStorage.getItem(FILTERS_KEY) ?? '{}') }; } catch { return DEFAULT_FILTERS; }
}

function toCsv(rows: PriceOverviewRow[]): string {
  const esc = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ['name', 'hashed_id', 'type', 'category', 'quality', 'tradeable', 'tradable_twin', 'price', 'price_source', 'via_tradable', 'priced_at', 'vendor_price', 'manual_price', 'tracked', 'tags'];
  return [head.join(','), ...rows.map(r => [
    r.name, r.hashed_id, r.type, r.category, r.quality, r.is_tradeable, r.tradable_name, r.price, r.price_source, r.via_tradable,
    r.priced_at, r.vendor_price, r.manual_price, !!r.cache_name, r.tags.join(' '),
  ].map(esc).join(','))].join('\n');
}

const Select = ({ value, onChange, children, label }: { value: string; onChange: (v: string) => void; children: React.ReactNode; label: string }) => (
  <select aria-label={label} value={value} onChange={e => onChange(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm">
    {children}
  </select>
);

/** Every catalog item with its price: filter, sort, price now, track/untrack, export. */
export default function PriceOverview({ rows, loading, busy, onPrice, onTrack, onUntrack, onSetManual }: {
  rows: PriceOverviewRow[];
  loading: boolean;
  busy: Set<string>;
  onPrice: (r: PriceOverviewRow) => void;
  onTrack: (r: PriceOverviewRow) => void;
  onUntrack: (r: PriceOverviewRow) => void;
  onSetManual: (r: PriceOverviewRow, price: number | null) => void;
}) {
  const [f, setF] = useState<Filters>(DEFAULT_FILTERS);
  const [shown, setShown] = useState(PAGE);
  useEffect(() => { setF(loadFilters()); }, []);
  useEffect(() => { try { localStorage.setItem(FILTERS_KEY, JSON.stringify(f)); } catch { /* storage unavailable */ } setShown(PAGE); }, [f]);
  const set = (patch: Partial<Filters>) => setF(prev => ({ ...prev, ...patch }));

  const categories = useMemo(() => Array.from(new Set(rows.map(r => r.category).filter(Boolean) as string[])).sort(), [rows]);
  const sources = useMemo(() => Array.from(new Set(rows.map(r => r.price_source).filter(Boolean) as string[])).sort(), [rows]);

  const filtered = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    const out = rows.filter(r => {
      if (q && !r.name.toLowerCase().includes(q) && !(r.tradable_name ?? '').toLowerCase().includes(q) && !(r.type ?? '').toLowerCase().includes(q)) return false;
      if (f.category && r.category !== f.category) return false;
      if (f.quality && r.quality !== f.quality) return false;
      if (f.trade === 'tradable' && r.is_tradeable === false) return false;
      if (f.trade === 'untradable' && r.is_tradeable !== false) return false;
      if (f.source && r.price_source !== f.source) return false;
      if (f.tags.length && !f.tags.every(t => r.tags.includes(t))) return false;
      switch (f.status) {
        case 'priced': return r.price !== null;
        case 'no-price': return r.price === null;
        case 'no-market': return noMarket(r);
        case 'manual': return r.manual_price !== null;
        case 'stale': return isStale(r);
        case 'tracked': return !!r.cache_name;
        case 'untracked': return !r.cache_name && r.hashed_id !== null && r.is_tradeable !== false;
        case 'not-in-catalog': return r.hashed_id === null;
        default: return true;
      }
    });
    const byName = (a: PriceOverviewRow, b: PriceOverviewRow) => a.name.localeCompare(b.name);
    const sorters: Record<Sort, (a: PriceOverviewRow, b: PriceOverviewRow) => number> = {
      name: byName,
      'price-desc': (a, b) => (b.price ?? -1) - (a.price ?? -1) || byName(a, b),
      'price-asc': (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || byName(a, b),
      quality: (a, b) => qualityRank(b.quality) - qualityRank(a.quality) || byName(a, b),
      stalest: (a, b) => (a.priced_at ? new Date(a.priced_at).getTime() : 0) - (b.priced_at ? new Date(b.priced_at).getTime() : 0) || byName(a, b),
      category: (a, b) => (a.category ?? '~').localeCompare(b.category ?? '~') || byName(a, b),
    };
    return out.sort(sorters[f.sort]);
  }, [rows, f]);

  const active = JSON.stringify({ ...f, sort: 'name' }) !== JSON.stringify({ ...DEFAULT_FILTERS, sort: 'name' });

  function exportCsv() {
    const blob = new Blob([toCsv(filtered)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `item-prices-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle>Item prices</CardTitle>
        <CardDescription>
          Every item in the catalog. Untradable items show their tradable version&apos;s price. &quot;Tracked&quot; = re-priced by the daily sync.
          Order: recent sales → history → <span className="text-cyan-600 dark:text-cyan-400">manual</span> → <span className="font-semibold text-orange-500">vendor ⚠</span>.
          Rare items with no sales are mostly traded player-to-player (trade tax only counts vendor value), so set a manual price:
          vendor is the lowest possible value and often far too low. Status → &quot;No market data&quot; lists them.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Input className="h-9 w-56" placeholder="Search name or type…" value={f.q} onChange={e => set({ q: e.target.value })} />
          <Select label="Category" value={f.category} onChange={v => set({ category: v })}>
            <option value="">All categories</option>
            {categories.map(c => <option key={c} value={c}>{c}</option>)}
          </Select>
          <Select label="Quality" value={f.quality} onChange={v => set({ quality: v })}>
            <option value="">All qualities</option>
            {QUALITY_ORDER.map(q => <option key={q} value={q}>{q.toLowerCase()}</option>)}
          </Select>
          <Select label="Tradability" value={f.trade} onChange={v => set({ trade: v as Trade })}>
            <option value="all">Tradable + untradable</option>
            <option value="tradable">Tradable</option>
            <option value="untradable">Untradable</option>
          </Select>
          <Select label="Status" value={f.status} onChange={v => set({ status: v as Status })}>
            <option value="all">Any status</option>
            <option value="priced">Has price</option>
            <option value="no-price">No price</option>
            <option value="no-market">No market data (needs manual)</option>
            <option value="manual">Manual price set</option>
            <option value="stale">Stale (&gt;{STALE_DAYS}d)</option>
            <option value="tracked">Tracked daily</option>
            <option value="untracked">Not tracked (tradable)</option>
            <option value="not-in-catalog">Not in catalog</option>
          </Select>
          <Select label="Price source" value={f.source} onChange={v => set({ source: v })}>
            <option value="">Any source</option>
            {sources.map(s => <option key={s} value={s}>{s}</option>)}
          </Select>
          <Select label="Sort" value={f.sort} onChange={v => set({ sort: v as Sort })}>
            <option value="name">Sort: name</option>
            <option value="price-desc">Price high → low</option>
            <option value="price-asc">Price low → high</option>
            <option value="quality">Quality</option>
            <option value="category">Category</option>
            <option value="stalest">Stalest first</option>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {TAG_CHIPS.map(([tag, label]) => {
            const on = f.tags.includes(tag);
            return (
              <button
                key={tag}
                onClick={() => set({ tags: on ? f.tags.filter(t => t !== tag) : [...f.tags, tag] })}
                className={`rounded-full border px-3 py-1 text-xs transition-colors ${on ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300' : 'hover:bg-muted'}`}
              >
                {label}
              </button>
            );
          })}
          {active && (
            <Button size="sm" variant="ghost" onClick={() => setF({ ...DEFAULT_FILTERS, sort: f.sort })}>
              <X className="h-3 w-3 mr-1" /> Clear filters
            </Button>
          )}
          <span className="ml-auto text-xs text-muted-foreground">{filtered.length.toLocaleString()} of {rows.length.toLocaleString()}</span>
          <Button size="sm" variant="outline" onClick={exportCsv} disabled={!filtered.length}>
            <Download className="h-3 w-3 mr-1" /> CSV
          </Button>
        </div>

        {loading ? (
          <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : filtered.length === 0 ? (
          <p className="text-muted-foreground text-sm py-6 text-center">No items match.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-muted-foreground text-xs">
                  <th className="text-left py-2 pr-3 font-medium">Item</th>
                  <th className="text-left py-2 pr-3 font-medium">Category</th>
                  <th className="text-right py-2 pr-3 font-medium">Price</th>
                  <th className="text-left py-2 pr-3 font-medium">Source</th>
                  <th className="text-left py-2 pr-3 font-medium">Manual</th>
                  <th className="text-left py-2 pr-3 font-medium">Age</th>
                  <th className="text-right py-2 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, shown).map(r => {
                  const a = age(r.priced_at);
                  const isBusy = busy.has(r.key);
                  const canPrice = r.is_tradeable !== false;
                  return (
                    <tr key={r.key} className="border-b last:border-0 hover:bg-muted/30">
                      <td className="py-1.5 pr-3">
                        <div className="flex items-center gap-2">
                          {r.image_url
                            // eslint-disable-next-line @next/next/no-img-element
                            ? <img src={r.image_url} alt="" className="h-6 w-6 shrink-0 object-contain" loading="lazy" />
                            : <div className="h-6 w-6 shrink-0" />}
                          <div className="min-w-0">
                            <div className="font-medium truncate">
                              {r.name}
                              {r.is_tradeable === false && <span className="ml-1.5 rounded bg-muted px-1 py-0.5 text-[10px] font-normal text-muted-foreground">Untradable</span>}
                              {r.hashed_id === null && <span className="ml-1.5 rounded bg-yellow-500/15 px-1 py-0.5 text-[10px] font-normal text-yellow-700 dark:text-yellow-300">not in catalog</span>}
                            </div>
                            {r.tradable_name && <div className="text-[11px] text-muted-foreground truncate">→ {r.tradable_name}</div>}
                          </div>
                        </div>
                      </td>
                      <td className="py-1.5 pr-3 text-xs whitespace-nowrap">
                        <span className="text-muted-foreground">{r.category ?? '—'}</span>
                        {r.quality && <span className={`ml-1.5 ${QUALITY_COLOR[r.quality] ?? ''}`}>{r.quality.toLowerCase()}</span>}
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular-nums whitespace-nowrap">
                        {r.price !== null ? `${fmt(r.price)} g` : <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="py-1.5 pr-3 text-xs whitespace-nowrap">
                        {r.price_source === 'vendor' ? (
                          <span className="inline-flex items-center gap-0.5 font-semibold text-orange-500" title="Vendor fallback: lowest possible value, set a manual price">
                            <AlertTriangle className="h-3 w-3" /> vendor
                          </span>
                        ) : r.price_source && (
                          <span className={r.price_source === 'manual' ? 'text-cyan-600 dark:text-cyan-400' : 'text-muted-foreground'}>{r.price_source}</span>
                        )}
                        {r.via_tradable && <span className="ml-1 text-muted-foreground">(via tradable)</span>}
                        {!r.cache_name && canPrice && r.hashed_id && <span className="ml-1 text-muted-foreground/70">untracked</span>}
                      </td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">
                        {(r.manual_price !== null || noMarket(r)) && <ManualPrice r={r} onSave={p => onSetManual(r, p)} />}
                      </td>
                      <td className={`py-1.5 pr-3 text-xs ${a.color}`}>{a.label}</td>
                      <td className="py-1.5 text-right whitespace-nowrap">
                        {isBusy ? <Loader2 className="inline h-3 w-3 animate-spin" /> : (
                          <div className="flex items-center justify-end gap-0.5">
                            {canPrice && (r.cache_name ? (
                              <Button variant="ghost" size="sm" className="h-7 px-2" title="Price now" onClick={() => onPrice(r)}>
                                <RefreshCw className="h-3 w-3" />
                              </Button>
                            ) : r.hashed_id && (
                              <Button variant="ghost" size="sm" className="h-7 px-2" title="Track daily + price now" onClick={() => onTrack(r)}>
                                <Plus className="h-3 w-3" />
                              </Button>
                            ))}
                            {r.cache_name && (
                              <Button variant="ghost" size="sm" className="h-7 px-2 text-red-500 hover:text-red-600" title="Stop tracking" onClick={() => onUntrack(r)}>
                                <Trash2 className="h-3 w-3" />
                              </Button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filtered.length > shown && (
              <div className="pt-3 text-center">
                <Button size="sm" variant="outline" onClick={() => setShown(s => s + PAGE)}>
                  Show {Math.min(PAGE, filtered.length - shown)} more ({(filtered.length - shown).toLocaleString()} left)
                </Button>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
