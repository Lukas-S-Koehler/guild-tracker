'use client';

// Every pet's combat + hunting stats at a chosen level / mastery / evolution.
// Uses the same formulas as /combat and the Assault Roster (src/lib/combat/*).

import { useMemo, useState } from 'react';
import { PET_STATS, calculatePetCombatStats } from '@/lib/combat/pet-data';
import { petHuntEstimate } from '@/lib/combat/pet-hunting';
import { PET_TIERS, tierOf, fmtHunt } from '@/lib/guide-pets';
import { QUALITY_TEXT } from '@/lib/gear-guide';
import { GameIcon } from '@/components/guide/ItemIcon';

/** In-game grade colours (shared with the gear guide). */
const tierClass = (t: string) => QUALITY_TEXT[t.toUpperCase()] ?? '';

interface Row {
  name: string;
  tier: string;
  ap: number;
  prot: number;
  agi: number;
  acc: number;
  crit: number;
  critDmg: number;
  hp: number;
  ms: number;
  stamina: number;
  hunt: number;
  enemies: number;
}

const COLS: { key: keyof Row; label: string; title?: string }[] = [
  { key: 'name', label: 'Pet' },
  { key: 'tier', label: 'Grade' },
  { key: 'ap', label: 'AP', title: 'Attack Power' },
  { key: 'prot', label: 'Prot', title: 'Protection' },
  { key: 'agi', label: 'Agi', title: 'Agility (hunting speed too)' },
  { key: 'acc', label: 'Acc', title: 'Accuracy' },
  { key: 'crit', label: 'Crit %', title: 'Crit chance' },
  { key: 'critDmg', label: 'Crit dmg', title: 'Crit damage' },
  { key: 'hp', label: 'HP', title: 'Max health (used by battles)' },
  { key: 'ms', label: 'Move', title: 'Movement speed (hunting)' },
  { key: 'stamina', label: 'Stamina', title: 'Max stamina (used by hunts)' },
  { key: 'hunt', label: 'Hunt', title: 'Hunt length h:mm (stamina ÷ drain)' },
  { key: 'enemies', label: 'Enemies', title: 'Enemies per hunt, Citadel estimate (every other zone gives more)' },
];

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.floor(n || lo)));

export default function PetStatsTable() {
  const [level, setLevel] = useState(100);
  const [mastery, setMastery] = useState(100);
  const [evo, setEvo] = useState(0);
  const [patted, setPatted] = useState(false);
  const [tiers, setTiers] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<{ key: keyof Row; desc: boolean }>({ key: 'enemies', desc: true });

  const rows = useMemo<Row[]>(() => {
    return Object.keys(PET_STATS).flatMap((name) => {
      const c = calculatePetCombatStats(name, level, mastery, patted, evo);
      const h = petHuntEstimate(name, level, mastery, evo);
      if (!c) return [];
      return [{
        name,
        tier: tierOf(name),
        ap: c.attackPower,
        prot: c.protection,
        agi: c.agility,
        acc: c.accuracy,
        crit: c.critChance,
        critDmg: c.critDamage,
        hp: c.maxHealth,
        ms: h?.moveSpeed ?? 0,
        stamina: h?.maxStamina ?? 0,
        hunt: h?.huntSeconds ?? 0,
        enemies: h?.citadelEncounters ?? 0,
      }];
    });
  }, [level, mastery, evo, patted]);

  const shown = useMemo(() => {
    const tierIdx = (t: string) => PET_TIERS.indexOf(t as (typeof PET_TIERS)[number]);
    const list = rows.filter((r) => tiers.size === 0 || tiers.has(r.tier));
    return list.sort((a, b) => {
      const va = sort.key === 'tier' ? tierIdx(a.tier) : a[sort.key];
      const vb = sort.key === 'tier' ? tierIdx(b.tier) : b[sort.key];
      const d = typeof va === 'string' ? va.localeCompare(vb as string) : (va as number) - (vb as number);
      return sort.desc ? -d : d;
    });
  }, [rows, tiers, sort]);

  const toggleTier = (t: string) =>
    setTiers((prev) => {
      const next = new Set(prev);
      if (next.has(t)) next.delete(t);
      else next.add(t);
      return next;
    });

  const num = 'w-16 rounded-md border bg-background px-2 py-1 text-sm tabular-nums';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-4">
        <label className="space-y-1 text-xs text-muted-foreground">
          <div>Pet level</div>
          <input type="number" min={1} max={100} value={level} onChange={(e) => setLevel(clamp(+e.target.value, 1, 100))} className={num} />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          <div>Pet mastery</div>
          <input type="number" min={1} max={100} value={mastery} onChange={(e) => setMastery(clamp(+e.target.value, 1, 100))} className={num} />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          <div>Evolution</div>
          <input type="number" min={0} max={5} value={evo} onChange={(e) => setEvo(clamp(+e.target.value, 0, 5))} className={num} />
        </label>
        <label className="flex items-center gap-2 text-xs text-muted-foreground pb-1.5">
          <input type="checkbox" checked={patted} onChange={(e) => setPatted(e.target.checked)} />
          Patted (+5% combat)
        </label>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {PET_TIERS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => toggleTier(t)}
            className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${tiers.has(t) ? 'bg-muted border-foreground/30' : 'hover:bg-muted'} ${tierClass(t)}`}
          >
            {t}
          </button>
        ))}
        {tiers.size > 0 && (
          <button type="button" onClick={() => setTiers(new Set())} className="px-2 text-xs text-muted-foreground hover:text-foreground">
            clear
          </button>
        )}
      </div>

      <div className="rounded-lg border overflow-x-auto max-h-[70vh]">
        <table className="w-full text-sm">
          <thead className="bg-muted/80 sticky top-0 backdrop-blur">
            <tr>
              {COLS.map((c) => (
                <th
                  key={c.key}
                  title={c.title}
                  onClick={() => setSort((s) => ({ key: c.key, desc: s.key === c.key ? !s.desc : c.key !== 'name' && c.key !== 'tier' }))}
                  className="text-left font-medium px-2.5 py-2 whitespace-nowrap cursor-pointer select-none hover:text-primary"
                >
                  {c.label}
                  {sort.key === c.key && (sort.desc ? ' ↓' : ' ↑')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {shown.map((r) => (
              <tr key={r.name} className="hover:bg-muted/30">
                <td className={`px-2.5 py-1.5 font-medium ${tierClass(r.tier)}`}>
                  <span className="flex items-center gap-2 whitespace-nowrap">
                    <GameIcon image={{ pet: r.name }} quality={r.tier} size="xs" fallback="🐾" />
                    {r.name}
                  </span>
                </td>
                <td className="px-2.5 py-1.5 text-xs text-muted-foreground">{r.tier}</td>
                {[r.ap, r.prot, r.agi, r.acc, r.crit, r.critDmg, r.hp].map((v, i) => (
                  <td key={i} className="px-2.5 py-1.5 tabular-nums text-muted-foreground">{v}</td>
                ))}
                <td className="px-2.5 py-1.5 tabular-nums text-muted-foreground">{r.ms ? r.ms.toFixed(1) : '—'}</td>
                <td className="px-2.5 py-1.5 tabular-nums text-muted-foreground">{r.stamina || '—'}</td>
                <td className="px-2.5 py-1.5 tabular-nums text-muted-foreground">{r.hunt ? fmtHunt(r.hunt) : '—'}</td>
                <td className="px-2.5 py-1.5 tabular-nums font-medium">{r.enemies || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Click a column to sort. Enemies per hunt is a Citadel estimate (hardest zone, every other zone gives more). Battles use HP, hunts use stamina.
      </p>
    </div>
  );
}
