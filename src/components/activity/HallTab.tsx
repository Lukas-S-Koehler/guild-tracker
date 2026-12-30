'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { Input } from '@/components/ui/input';
import ItemIcon from '@/components/guide/ItemIcon';
import { formatGold } from '@/lib/utils';
import { useApiClient } from '@/lib/api-client';
import type { HallBuilding, HallNeed, HallView } from '@/app/api/guild-activity/hall/route';

type Mode = 'repair' | 'build';
const planKey = (guildId: string) => `activity-hall-plan:${guildId}`;

/** Repair is only possible at ≤ 80% condition (docs/game-knowledge.md, Guild Hall). */
const REPAIRABLE_AT = 80;

export default function HallTab({ guildId }: { guildId: string }) {
  const api = useApiClient();
  const [hall, setHall] = useState<HallView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<Record<string, Mode>>({});
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'quantity' | 'name'>('quantity');

  useEffect(() => {
    setHall(null);
    setError(null);
    api.get('/api/guild-activity/hall', { guildId })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Failed to load guild hall');
        setHall(d);
        // Plan: saved per viewer, else the guild's tracked buildings (repair when it can be repaired).
        let saved: Record<string, Mode> | null = null;
        try { saved = JSON.parse(localStorage.getItem(planKey(guildId)) ?? 'null'); } catch { /* private mode */ }
        if (saved) setPlan(saved);
        else {
          const init: Record<string, Mode> = {};
          for (const b of d.buildings as HallBuilding[]) {
            if (d.tracked.includes(b.key.toLowerCase())) init[b.key] = b.repair.length && (b.condition ?? 100) <= REPAIRABLE_AT ? 'repair' : 'build';
          }
          setPlan(init);
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load guild hall'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guildId]);

  const savePlan = (next: Record<string, Mode>) => {
    setPlan(next);
    try { localStorage.setItem(planKey(guildId), JSON.stringify(next)); } catch { /* private mode */ }
  };
  const togglePlan = (b: HallBuilding, mode: Mode) => {
    const next = { ...plan };
    if (next[b.key] === mode) delete next[b.key]; else next[b.key] = mode;
    savePlan(next);
  };

  // Donation plan: everything the planned buildings still need, least-filled first.
  const donation = useMemo(() => {
    if (!hall) return [];
    const need = new Map<string, HallNeed & { needed: number }>();
    for (const b of hall.buildings) {
      const mode = plan[b.key];
      if (!mode) continue;
      for (const n of mode === 'repair' ? b.repair : b.build) {
        const k = n.item.toLowerCase();
        const prev = need.get(k);
        need.set(k, prev ? { ...prev, needed: prev.needed + n.needed } : { ...n });
      }
    }
    return Array.from(need.values())
      .map((n) => {
        const have = n.current ?? 0;
        const left = Math.max(0, n.needed - have);
        return { ...n, have, left, ratio: n.needed ? have / n.needed : 1, gold: n.price != null ? left * n.price : null };
      })
      .filter((n) => n.left > 0)
      .sort((a, b) => a.ratio - b.ratio);
  }, [hall, plan]);

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!hall) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

  const stock = hall.stockpile
    .filter((s) => !q || s.item.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (sort === 'name' ? a.item.localeCompare(b.item) : b.quantity - a.quantity));
  const planGold = donation.reduce((s, d) => s + (d.gold ?? 0), 0);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold inline">Guild Hall</h2>
          {hall.location && <span className="ml-2 text-muted-foreground">{hall.location}</span>}
          <p className="text-xs text-muted-foreground">Live from IdleMMO · {new Date(hall.fetched_at).toLocaleString()} (refreshes every 5 min)</p>
        </div>
        <p className="text-sm text-muted-foreground">
          <b className="text-foreground">{hall.slots.occupied ?? 0}/{hall.slots.total ?? 0}</b> slots used, <b className="text-foreground">{hall.slots.remaining}</b> upgrade slots left
        </p>
      </div>

      {/* Donation plan */}
      <section className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold">Donation priority <span className="text-muted-foreground font-normal">{donation.length}</span></h3>
          {donation.length > 0 && <span className="text-sm text-muted-foreground">≈ {formatGold(planGold)} gold to finish</span>}
        </div>
        {Object.keys(plan).length === 0 ? (
          <p className="text-sm text-muted-foreground">Pick buildings below (Plan repair / Plan build) to see what the guild needs next.</p>
        ) : donation.length === 0 ? (
          <p className="text-sm text-emerald-400">The stockpile covers everything planned.</p>
        ) : (
          <div className="grid gap-x-8 gap-y-2 md:grid-cols-2">
            {donation.map((d, i) => (
              <div key={d.item} className="flex items-center gap-3">
                <span className="w-5 text-right text-xs text-muted-foreground">{i + 1}</span>
                <ItemIcon src={d.image_url} size="xs" alt={d.item} />
                <div className="min-w-0 flex-1">
                  <div className="flex justify-between gap-2 text-sm">
                    <span className="truncate">{d.item}</span>
                    <span className="tabular-nums text-muted-foreground whitespace-nowrap">need <b className="text-foreground">{d.left.toLocaleString()}</b>{d.gold != null && <> · {formatGold(d.gold)}</>}</span>
                  </div>
                  <Bar have={d.have} need={d.needed} />
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="text-xs text-muted-foreground">Your pick is saved in this browser. It starts from the buildings tracked in Admin → Guilds (also used for the Discord guild hall post).</p>
      </section>

      {/* Stockpile */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Stockpile <span className="text-muted-foreground font-normal">{hall.stockpile.length}</span></h3>
          <div className="flex gap-2">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search materials" className="h-9 w-48" />
            <div className="inline-flex rounded-md border p-0.5">
              {(['quantity', 'name'] as const).map((s) => (
                <button key={s} onClick={() => setSort(s)} className={`px-3 py-1 text-sm rounded-sm capitalize ${sort === s ? 'bg-muted text-foreground' : 'text-muted-foreground'}`}>{s}</button>
              ))}
            </div>
          </div>
        </div>
        <div className="grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
          {stock.map((s) => (
            <div key={s.item} className="flex items-center gap-2 text-sm">
              <ItemIcon src={s.image_url} size="xs" alt={s.item} />
              <span className="flex-1 truncate">{s.item}</span>
              <span className="tabular-nums font-medium">{s.quantity.toLocaleString()}</span>
            </div>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">The API only shows stockpile amounts for materials some building needs.</p>
      </section>

      {/* Buildings */}
      <section className="space-y-6">
        <h3 className="font-semibold">Buildings <span className="text-muted-foreground font-normal">{hall.buildings.length}</span></h3>
        {hall.buildings.map((b) => (
          <div key={b.key} className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                {b.image_url
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={b.image_url} alt="" className="h-12 w-12 object-contain" loading="lazy" />
                  : <div className="h-12 w-12" />}
                <div>
                  <div className="font-medium">{b.name}</div>
                  <div className="text-sm text-muted-foreground">
                    {b.status}
                    {b.condition != null && (
                      <span className={`ml-2 ${b.condition < 25 ? 'text-red-400' : b.condition < 50 ? 'text-orange-400' : b.condition <= REPAIRABLE_AT ? 'text-yellow-400' : 'text-emerald-400'}`}>
                        {b.condition}% condition
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex gap-2">
                {b.repair.length > 0 && <PlanButton active={plan[b.key] === 'repair'} onClick={() => togglePlan(b, 'repair')} label="Plan repair" />}
                {b.build.length > 0 && <PlanButton active={plan[b.key] === 'build'} onClick={() => togglePlan(b, 'build')} label="Plan build" />}
              </div>
            </div>
            <div className="grid gap-6 lg:grid-cols-2 pl-0 sm:pl-[60px]">
              <Needs title="Build requirements" needs={b.build} />
              {b.repair.length > 0 && <Needs title={`Repair requirements${b.can_repair ? '' : ' (repair opens at ≤ 80%)'}`} needs={b.repair} />}
              {b.upgrade && <Needs title={`Upgrade: ${b.upgrade.name}`} needs={b.upgrade.needs} />}
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}

function PlanButton({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-md border px-3 py-1.5 text-sm transition-colors ${active ? 'border-crystal/60 bg-crystal/10 text-crystal' : 'text-muted-foreground hover:text-foreground'}`}
    >
      {active && <Check className="inline h-3.5 w-3.5 mr-1" />}{label}
    </button>
  );
}

function Needs({ title, needs }: { title: string; needs: HallNeed[] }) {
  if (!needs.length) return null;
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">{title}</p>
      {needs.map((n) => {
        const have = n.current ?? 0;
        const done = n.current != null && have >= n.needed;
        return (
          <div key={n.item} className="flex items-center gap-2">
            <ItemIcon src={n.image_url} size="xs" alt={n.item} />
            <div className="flex-1 min-w-0">
              <div className="flex justify-between gap-2 text-sm">
                <span className="truncate">{n.item}</span>
                {done
                  ? <span className="text-emerald-400 tabular-nums">{n.needed.toLocaleString()} ✓</span>
                  : <span className="tabular-nums"><b>{n.current != null ? have.toLocaleString() : '?'}</b><span className="text-muted-foreground"> / {n.needed.toLocaleString()}</span></span>}
              </div>
              <Bar have={have} need={n.needed} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Bar({ have, need }: { have: number; need: number }) {
  const pct = need ? Math.min(100, (have / need) * 100) : 100;
  return (
    <div className="mt-1 h-1.5 rounded-full bg-muted overflow-hidden">
      <div className={`h-full rounded-full ${pct >= 100 ? 'bg-emerald-500' : 'bg-muted-foreground/60'}`} style={{ width: `${pct}%` }} />
    </div>
  );
}
