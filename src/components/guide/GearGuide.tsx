'use client';

// Live parts of /guide/gear (web extras of src/lib/guide-gear.ts). One fetch + one set of controls
// shared by every section (module store), so changing the character or target anywhere updates all.
// Maths: src/lib/gear-guide.ts on top of src/lib/combat/formulas.ts (same as /combat).
// Kill speed = hits-to-kill breakpoints → seconds per kill, averaged over the chosen zone / level range.

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ChevronDown, ChevronRight, Lock } from 'lucide-react';
import { useApiClient } from '@/lib/api-client';
import ItemIcon from '@/components/guide/ItemIcon';
import { buildCharacterStats, combatLevelFromStats, HAND_SETUPS, HAND_SLOTS, ZERO_STATS, type StatBlock } from '@/lib/combat/character-stats';
import type { FighterStats } from '@/lib/combat/formulas';
import {
  FOCUS, GUIDE_SLOTS, QUALITY_TEXT, STAT_LABEL, STAT_SHORT, TIER_MODES, UPGRADE_WORTHY_RANK, ZERO_GEAR,
  addGear, bestOf, bisRanks, evaluate, fmtGold, fmtPct, foesFor, gain, gainBetween, gearAtTier, gearWithout, isEndgame,
  meetsReq, referenceLevels, referencePet, score, setupItems, statWeights, sumGear, targetLabel, tierFor, toGuideGear,
  upgradeCost, upgradeMaterials, upgradeWorthy, withGear,
  type CharLevels, type EquippedRef, type Foe, type FocusKey, type GearStats, type GuideGear, type GuideGearRaw,
  type Target, type TierMode, type ZoneEnemy,
} from '@/lib/gear-guide';

/* ─── data ─── */

interface ProfileRow {
  id: string;
  ign: string;
  character_class: string | null;
  image_url: string | null;
  stats: Record<string, { level: number }> | null;
  skills: Record<string, { level: number }> | null;
  equipped_pet: { species: string | null; level: number; evolution?: number } | null;
  gear: EquippedRef[];
  settings: { petMastery?: number; petPatted?: boolean; manual?: StatBlock } | null;
}
interface GearData {
  items: GuideGear[];
  byId: Map<string, GuideGear>;
  ranks: Map<string, number>;
  stonePrices: Record<string, number | null>;
  stones: { id: string; name: string; image: string | null; price: number | null }[];
  profiles: ProfileRow[];
  enemies: ZoneEnemy[];
  zones: { id: number; name: string; min: number; max: number }[];
}

/** Seasonal zones (event-only) aren't default targets. */
const SEASONAL_ZONES = new Set(['Yulewood Glades']);

let dataPromise: Promise<GearData> | null = null;
function useGearData() {
  const api = useApiClient();
  const [state, setState] = useState<{ data: GearData | null; error: string | null }>({ data: null, error: null });
  useEffect(() => {
    dataPromise ??= api.get('/api/guide/gear').then(async (res) => {
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? 'Failed to load gear');
      const items = (j.items as GuideGearRaw[]).map(toGuideGear).filter((g): g is GuideGear => !!g);
      const enemies: ZoneEnemy[] = j.enemies ?? [];
      const zm = new Map<number, { id: number; name: string; min: number; max: number }>();
      for (const e of enemies) {
        const z = zm.get(e.zone_id) ?? { id: e.zone_id, name: e.zone_name, min: e.level, max: e.level };
        z.min = Math.min(z.min, e.level);
        z.max = Math.max(z.max, e.level);
        zm.set(e.zone_id, z);
      }
      return {
        items,
        byId: new Map(items.map((g) => [g.id, g])),
        ranks: bisRanks(items),
        stonePrices: Object.fromEntries((j.stones ?? []).map((s: { id: string; price: number | null }) => [s.id, s.price])),
        stones: j.stones ?? [],
        profiles: j.profiles ?? [],
        enemies,
        zones: Array.from(zm.values()).sort((a, b) => a.min - b.min),
      };
    });
    let live = true;
    dataPromise
      .then((data) => live && setState({ data, error: null }))
      .catch((e) => {
        dataPromise = null;
        if (live) setState({ data: null, error: e.message });
      });
    return () => {
      live = false;
    };
  }, [api]);
  return state;
}

/* ─── shared controls ─── */

interface Controls {
  profileId: string | null; // null = reference build
  refCl: number;
  target: Target | null; // null = pick a default for the build's level
  tier: TierMode;
  focus: FocusKey;
  equippableOnly: boolean;
}
let controls: Controls = { profileId: null, refCl: 100, target: null, tier: 'realistic', focus: 'balanced', equippableOnly: true };
let picked = false;
const listeners = new Set<() => void>();
const setControls = (p: Partial<Controls>) => {
  controls = { ...controls, ...p };
  listeners.forEach((l) => l());
};
function useControls() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => controls,
    () => controls
  );
}

/** Default target for a combat level: below 100 the highest regular zone you reach, else scaled Lv 140–160. */
function defaultTarget(cl: number, zones: GearData['zones']): Target {
  if (cl >= 100) return { kind: 'range', from: 140, to: 160 };
  const z = zones.filter((x) => !SEASONAL_ZONES.has(x.name) && x.min <= cl).pop() ?? zones[0];
  return z ? { kind: 'zone', zoneId: z.id } : { kind: 'level', level: Math.max(1, cl) };
}

/* ─── build ─── */

interface Build {
  label: string;
  levels: CharLevels;
  base: FighterStats; // without gear
  gear: EquippedRef[];
  isReference: boolean;
}

interface Ctx {
  data: GearData;
  build: Build;
  c: Controls;
  target: Target;
  foes: Foe[];
  tierOf: (g: GuideGear) => number;
  canWear: (g: GuideGear) => boolean;
}

function useGuide(): { ctx: Ctx | null; error: string | null } {
  const { data, error } = useGearData();
  const c = useControls();
  const build = useMemo<Build | null>(() => {
    if (!data) return null;
    const p = data.profiles.find((x) => x.id === c.profileId);
    const ref = referenceLevels(c.refCl);
    const stats = p ? p.stats : Object.fromEntries(['strength', 'defence', 'speed', 'dexterity'].map((k) => [k, { level: ref[k as keyof CharLevels] }]));
    const skills = p ? p.skills : { combat: { level: ref.combat } };
    const pet = p
      ? p.equipped_pet?.species
        ? {
            species: p.equipped_pet.species,
            level: p.equipped_pet.level,
            evolution: p.equipped_pet.evolution ?? 0,
            mastery: p.skills?.['pet-mastery']?.level ?? p.settings?.petMastery ?? 0,
            patted: !!p.settings?.petPatted,
          }
        : null
      : referencePet(c.refCl);
    const char = buildCharacterStats({
      stats,
      skills,
      characterClass: p?.character_class ?? null,
      pet,
      gear: [],
      gearCatalog: new Map(),
      manual: p?.settings?.manual ?? ZERO_STATS,
    });
    const lv = (k: string) => stats?.[k]?.level ?? 0;
    const levels: CharLevels = {
      combat: skills?.combat?.level ?? combatLevelFromStats(stats),
      strength: lv('strength'),
      defence: lv('defence'),
      speed: lv('speed'),
      dexterity: lv('dexterity'),
    };
    // Reference: best item it can wear per slot (sword + shield), at the chosen tier mode.
    const wearable = (g: GuideGear) => !!meetsReq(g, levels).ok;
    const refGear = ['sword', 'shield', 'helmet', 'chestplate', 'gauntlets', 'greaves', 'boots']
      .map((slot) => ({ slot, item: bestOf(data.items, slot, wearable) }))
      .filter((x) => x.item)
      .map((x) => ({ slot: x.slot, id: x.item!.id, tier: tierFor(x.item!, c.tier, data.ranks) }));
    return {
      label: p
        ? `${p.ign}${pet ? ` · ${pet.species} Lv ${pet.level}` : ''}`
        : `Reference CL ${c.refCl}: all stats ${c.refCl}, ${pet?.species} Lv ${pet?.level}, best gear it can wear`,
      levels,
      base: {
        attackPower: char.attackPower,
        protection: char.protection,
        agility: char.agility,
        accuracy: char.accuracy,
        critChance: char.critChance.total,
        critDamage: char.critDamage.total,
        damageFlat: char.damageFlat.total,
      },
      gear: p ? p.gear : refGear,
      isReference: !p,
    };
  }, [data, c.profileId, c.refCl, c.tier]);

  return useMemo(() => {
    if (!data || !build) return { ctx: null, error };
    const target = c.target ?? defaultTarget(build.levels.combat, data.zones);
    return {
      error,
      ctx: {
        data,
        build,
        c,
        target,
        foes: foesFor(target, data.enemies),
        tierOf: (g: GuideGear) => tierFor(g, c.tier, data.ranks),
        canWear: (g: GuideGear) => !!meetsReq(g, build.levels).ok,
      },
    };
  }, [data, build, c, error]);
}

/* ─── small UI bits ─── */

function Toggle({ on, onClick, children, title }: { on: boolean; onClick: () => void; children: React.ReactNode; title?: string }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${on ? 'bg-primary text-primary-foreground border-primary' : 'hover:bg-muted'}`}
    >
      {children}
    </button>
  );
}

function ReqChips({ g, levels }: { g: GuideGear; levels: CharLevels }) {
  const m = meetsReq(g, levels);
  const cls = (ok: boolean | null) => (ok == null ? 'bg-muted text-muted-foreground' : ok ? 'bg-emerald-500/15 text-emerald-500' : 'bg-red-500/15 text-red-500');
  return (
    <span className="inline-flex gap-1 whitespace-nowrap">
      <span className={`rounded px-1 text-[10px] font-medium ${cls(m.combat)}`} title={`You: CL ${levels.combat}`}>
        CL {g.req.combat}
      </span>
      {g.req.stat && (
        <span className={`rounded px-1 text-[10px] font-medium ${cls(m.stat)}`} title={`You: ${STAT_SHORT[g.req.stat]} ${levels[g.req.stat as keyof CharLevels]}`}>
          {STAT_SHORT[g.req.stat] ?? g.req.stat} {g.req.level}
        </span>
      )}
    </span>
  );
}

/** "CL 96 (you 92) · STR 80 (you 74)" for a locked item. */
function missingText(g: GuideGear, lv: CharLevels) {
  const parts: string[] = [];
  if (lv.combat < g.req.combat) parts.push(`CL ${g.req.combat} (you ${lv.combat})`);
  if (g.req.stat) {
    const have = lv[g.req.stat as keyof CharLevels] ?? 0;
    if (have < g.req.level) parts.push(`${STAT_SHORT[g.req.stat]} ${g.req.level} (you ${have})`);
  }
  return parts.join(' · ');
}

function StatChips({ s, huntEff }: { s: GearStats; huntEff?: number }) {
  const chips = (Object.keys(STAT_LABEL) as (keyof GearStats)[]).filter((k) => s[k]);
  return (
    <span className="flex flex-wrap gap-1">
      {chips.map((k) => (
        <span key={k} className="rounded bg-muted px-1 text-[10px] whitespace-nowrap">
          {STAT_LABEL[k]} {Math.round(s[k] * 10) / 10}
        </span>
      ))}
      {!!huntEff && <span className="rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 px-1 text-[10px]">Hunt {huntEff}%</span>}
    </span>
  );
}

function Loading({ error }: { error: string | null }) {
  return <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{error ? `Couldn't load gear: ${error}` : 'Loading gear…'}</div>;
}

const num = 'w-16 rounded-md border bg-background px-2 py-0.5 text-xs tabular-nums';
const clampLv = (n: number, lo = 1, hi = 200) => Math.max(lo, Math.min(hi, Math.round(n || lo)));

/** Character / target / tier / focus picker. Shown once (overview); other sections show a summary line. */
function ControlsBar({ ctx }: { ctx: Ctx }) {
  const { data, build, c, target } = ctx;
  useEffect(() => {
    if (!picked && data.profiles.length) {
      picked = true;
      setControls({ profileId: data.profiles[0].id });
    }
  }, [data.profiles]);
  const range = target.kind === 'range' ? target : { from: 140, to: 160 };
  const single = target.kind === 'level' ? target.level : 150;
  const zoneId = target.kind === 'zone' ? target.zoneId : data.zones.find((z) => !SEASONAL_ZONES.has(z.name))?.id ?? 0;
  return (
    <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium w-20">Character</span>
        {data.profiles.map((p) => (
          <Toggle key={p.id} on={c.profileId === p.id} onClick={() => setControls({ profileId: p.id, target: null })}>
            {p.ign}
          </Toggle>
        ))}
        <Toggle on={c.profileId === null} onClick={() => setControls({ profileId: null, target: null })}>
          Pick a level
        </Toggle>
        {c.profileId === null && (
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            CL
            <input type="range" min={1} max={100} value={c.refCl} onChange={(e) => setControls({ refCl: +e.target.value, target: null })} className="w-32 accent-primary" />
            <input type="number" min={1} max={100} value={c.refCl} onChange={(e) => setControls({ refCl: clampLv(+e.target.value, 1, 100), target: null })} className={num} />
          </label>
        )}
        {!data.profiles.length && (
          <span className="text-[11px] text-muted-foreground">
            Open <a className="text-primary hover:underline" href="/combat">/combat</a> once to use your own character.
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium w-20">Fight</span>
        <Toggle on={target.kind === 'zone'} onClick={() => setControls({ target: { kind: 'zone', zoneId } })}>Zone</Toggle>
        <Toggle on={target.kind === 'range'} onClick={() => setControls({ target: { kind: 'range', ...range } })} title="Scaled enemies, average over the range">
          Level range
        </Toggle>
        <Toggle on={target.kind === 'level'} onClick={() => setControls({ target: { kind: 'level', level: single } })}>One level</Toggle>
        {target.kind === 'zone' && (
          <select
            value={target.zoneId}
            onChange={(e) => setControls({ target: { kind: 'zone', zoneId: +e.target.value } })}
            className="rounded-md border bg-background px-2 py-0.5 text-xs"
          >
            {data.zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name} · Lv {z.min}–{z.max}
              </option>
            ))}
          </select>
        )}
        {target.kind === 'range' && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            Lv
            <input type="number" min={1} max={200} value={target.from} onChange={(e) => setControls({ target: { ...target, from: clampLv(+e.target.value) } })} className={num} />
            –
            <input type="number" min={1} max={200} value={target.to} onChange={(e) => setControls({ target: { ...target, to: clampLv(+e.target.value) } })} className={num} />
          </span>
        )}
        {target.kind === 'level' && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            Lv
            <input type="number" min={1} max={200} value={target.level} onChange={(e) => setControls({ target: { kind: 'level', level: clampLv(+e.target.value) } })} className={num} />
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium w-20">Item tiers</span>
        {TIER_MODES.map((m) => (
          <Toggle key={m.key} on={c.tier === m.key} onClick={() => setControls({ tier: m.key })}>
            {m.label}
          </Toggle>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium w-20">Focus</span>
        {(Object.keys(FOCUS) as FocusKey[]).map((f) => (
          <Toggle key={f} on={c.focus === f} onClick={() => setControls({ focus: f })}>
            {FOCUS[f].label}
          </Toggle>
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">
        Using <b>{build.label}</b>
        {!build.isReference && ` (CL ${build.levels.combat}, STR ${build.levels.strength} · DEF ${build.levels.defence} · DEX ${build.levels.dexterity}; gear + tiers saved on /combat)`}.
        Kill speed = hits to kill → seconds per kill (2 hits = 3 s floor), averaged over {targetLabel(target, data.enemies)}.
        Realistic tiers: only BiS 1–{UPGRADE_WORTHY_RANK.MYTHIC} Mythic and BiS 1–{UPGRADE_WORTHY_RANK.LEGENDARY} Legendary of a slot are upgraded (to their own cap), the rest stay T1.
      </p>
    </div>
  );
}

function Summary({ ctx }: { ctx: Ctx }) {
  const { build, c, target, data } = ctx;
  return (
    <p className="text-[11px] text-muted-foreground">
      {build.isReference ? `Reference CL ${c.refCl}` : build.label} · {targetLabel(target, data.enemies)} · {TIER_MODES.find((m) => m.key === c.tier)!.label} · focus {FOCUS[c.focus].label}.{' '}
      <a href="#gear-overview" className="text-primary hover:underline">Change</a>
    </p>
  );
}

const fmtSec = (s: number) => `${s.toFixed(1)} s`;

/** Hits per foe, as tiny chips (level → hits). */
function HitsRow({ per, best }: { per: { level: number; hits: number | null; name?: string }[]; best?: (number | null)[] }) {
  return (
    <span className="flex flex-wrap gap-0.5">
      {per.map((o, i) => (
        <span
          key={i}
          title={`${o.name ? `${o.name} ` : ''}Lv ${o.level}: ${o.hits ?? '∞'} hits`}
          className={`rounded px-1 text-[10px] tabular-nums ${best && o.hits != null && o.hits === best[i] ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : 'bg-muted'}`}
        >
          {o.hits ?? '∞'}
        </span>
      ))}
    </span>
  );
}

/* ─── sections ─── */

/**
 * What to level next: one line per stat gate (e.g. STR 80) or "combat level", with the items it unlocks
 * (only upgrades over the best you can wear in that slot) and the combat levels those items also need.
 */
function milestones(ctx: Ctx) {
  const { data, build } = ctx;
  const lv = build.levels;
  type Grp = { key: string; label: string; statMissing: number; cls: number[]; items: GuideGear[] };
  const groups = new Map<string, Grp>();
  for (const { slot } of GUIDE_SLOTS) {
    const list = data.items.filter((g) => g.slot === slot);
    const mine = bestOf(list, slot, ctx.canWear);
    for (const g of list) {
      if (ctx.canWear(g) || (mine && g.req.combat <= mine.req.combat)) continue;
      const have = g.req.stat ? lv[g.req.stat as keyof CharLevels] ?? 0 : 0;
      const statMissing = g.req.stat ? Math.max(0, g.req.level - have) : 0;
      // Combat-only steps in 5-level chunks (CL 61–65, 66–70 …) so early levels don't become one huge row.
      const step = Math.ceil((g.req.combat - lv.combat) / 5);
      const key = statMissing ? `${g.req.stat}:${g.req.level}` : `combat:${step}`;
      const label = statMissing ? `${STAT_SHORT[g.req.stat!]} ${g.req.level} (you ${have})` : `Combat level (you ${lv.combat})`;
      const grp = groups.get(key) ?? { key, label, statMissing, cls: [], items: [] };
      grp.items.push(g);
      if (g.req.combat > lv.combat) grp.cls.push(g.req.combat);
      groups.set(key, grp);
    }
  }
  return Array.from(groups.values())
    .map((g) => {
      const clMin = g.cls.length ? Math.min(...g.cls) : null;
      const clMax = g.cls.length ? Math.max(...g.cls) : null;
      return {
        ...g,
        // One icon per slot: the best item this step unlocks there.
        items: Array.from(
          g.items.reduce((m, x) => (!m.has(x.slot) || m.get(x.slot)!.req.combat < x.req.combat ? m.set(x.slot, x) : m), new Map<string, GuideGear>()).values()
        ).sort((a, b) => GUIDE_SLOTS.findIndex((x) => x.slot === a.slot) - GUIDE_SLOTS.findIndex((x) => x.slot === b.slot)),
        cl: clMin == null ? '' : clMin === clMax ? `CL ${clMin}` : `CL ${clMin}–${clMax}`,
        missing: g.statMissing + (clMin == null ? 0 : clMin - lv.combat),
      };
    })
    .sort((a, b) => a.missing - b.missing);
}

export function GearOverview() {
  const { ctx, error } = useGuide();
  const [more, setMore] = useState(false);
  if (!ctx) return <Loading error={error} />;
  const { data, build } = ctx;
  const ms = milestones(ctx);
  const shown = more ? ms : ms.slice(0, 5);
  return (
    <div className="space-y-3">
      <ControlsBar ctx={ctx} />
      <div className="space-y-1">
        <div className="text-xs font-semibold">Best you can wear now</div>
        <div className="flex flex-wrap gap-1.5">
          {GUIDE_SLOTS.map(({ slot, label, emoji }) => {
            const g = bestOf(data.items, slot, ctx.canWear);
            const worn = build.gear.some((x) => x.id === g?.id);
            return (
              <a
                key={slot}
                href={`#gear-slot-${slot}`}
                title={`${label}: ${g ? `${g.name}${worn ? ' (wearing)' : ''}` : 'nothing yet'}`}
                className={`rounded-md p-0.5 transition-colors hover:bg-muted ${worn ? 'ring-1 ring-emerald-500/60' : ''}`}
              >
                {g ? <ItemIcon src={g.image} quality={g.quality} size="sm" alt={g.name} /> : <ItemIcon src={null} size="sm" fallback={emoji} />}
              </a>
            );
          })}
        </div>
      </div>
      <div className="space-y-1">
        <div className="text-xs font-semibold">What to level next</div>
        {ms.length === 0 ? (
          <p className="text-xs text-muted-foreground">You can wear every top item. Upgrades are what&apos;s left.</p>
        ) : (
          <div className="divide-y rounded-lg border">
            {shown.map((m) => (
              <div key={m.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5 text-xs">
                <span className="w-40 shrink-0 font-medium">{m.label}</span>
                <span className="w-24 shrink-0 text-muted-foreground">{m.cl ? (m.key.startsWith('combat') ? m.cl : `+ ${m.cl}`) : 'stat only'}</span>
                <span className="flex flex-1 flex-wrap items-center gap-1">
                  {m.items.map((g) => (
                    <a key={g.id} href={`#gear-slot-${g.slot}`} title={`${g.name} (${g.slot}, CL ${g.req.combat})`}>
                      <ItemIcon src={g.image} quality={g.quality} size="xs" alt={g.name} />
                    </a>
                  ))}
                </span>
              </div>
            ))}
          </div>
        )}
        {ms.length > 5 && (
          <button type="button" onClick={() => setMore(!more)} className="text-[11px] text-muted-foreground hover:text-foreground">
            {more ? 'Show less' : `Show all ${ms.length} steps`}
          </button>
        )}
      </div>
    </div>
  );
}

export function GearHands() {
  const { ctx, error } = useGuide();
  if (!ctx) return <Loading error={error} />;
  const { data, build, c, foes } = ctx;
  const filter = c.equippableOnly ? ctx.canWear : undefined;
  const body = build.gear.filter((g) => !HAND_SLOTS.includes(g.slot));
  const bodyStats = sumGear(body, data.byId);
  const base = withGear(build.base, bodyStats);

  type Row = { key: string; label: string; parts: { item?: GuideGear; tier: number }[]; complete: boolean; ev: ReturnType<typeof evaluate>; buy: number | null; up: number | null; hunt: number };
  const mk = (key: string, label: string, parts: { item?: GuideGear; tier: number }[], owned = false): Row => {
    let hands: GearStats = { ...ZERO_GEAR };
    let buy: number | null = 0;
    let up: number | null = 0;
    for (const p of parts) {
      if (!p.item) continue;
      hands = addGear(hands, gearAtTier(p.item, p.tier));
      if (!owned) {
        buy = buy == null || p.item.price == null ? null : buy + p.item.price;
        const u = upgradeCost(p.item, p.tier, data.stonePrices);
        up = up == null || u == null ? null : up + u;
      }
    }
    return {
      key,
      label,
      parts,
      complete: parts.length > 0 && parts.every((p) => p.item),
      ev: evaluate(withGear(base, hands), foes),
      buy: owned ? null : buy,
      up: owned ? null : up,
      hunt: parts.find((p) => p.item?.huntEff)?.item?.huntEff ?? 0,
    };
  };

  const rows: Row[] = HAND_SETUPS.map((s) =>
    mk(
      s.key,
      s.label,
      setupItems(s.key, data.items, filter).map((p) => ({ item: p.item, tier: p.item ? ctx.tierOf(p.item) : 1 }))
    )
  );
  const mineHands = build.gear.filter((g) => HAND_SLOTS.includes(g.slot));
  if (!build.isReference && mineHands.length) {
    rows.unshift(mk('mine', 'Your hands now', mineHands.map((g) => ({ item: data.byId.get(g.id), tier: g.tier })), true));
  }
  const ok = rows.filter((r) => r.complete);
  const fastest = Math.min(...ok.map((r) => r.ev.seconds));
  const tankiest = Math.min(...ok.map((r) => r.ev.takenPerKill));
  const bestHits = foes.map((_, i) => Math.min(...ok.map((r) => r.ev.per[i].hits ?? Infinity)));
  const ref = rows.find((r) => r.key === 'mine') ?? rows.find((r) => r.key === 'bow');

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Summary ctx={ctx} />
        <Toggle on={c.equippableOnly} onClick={() => setControls({ equippableOnly: !c.equippableOnly })}>
          Only what I can wear
        </Toggle>
      </div>
      <div className="rounded-lg border">
        <table className="w-full text-xs">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              <th className="px-2 py-1.5 text-left">Setup</th>
              <th className="px-2 py-1.5 text-right" title="Average seconds per kill (hit breakpoints)">Sec / kill</th>
              <th className="px-2 py-1.5 text-right" title={`Kills per hour vs ${ref?.label}`}>Kills / h</th>
              <th className="hidden px-2 py-1.5 text-left md:table-cell" title="Hits to kill per enemy (green = best)">Hits</th>
              <th className="px-2 py-1.5 text-right" title="Damage taken per kill">Taken</th>
              <th className="hidden px-2 py-1.5 text-right sm:table-cell" title="Buy + upgrades for the tiers shown">Cost</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className={`border-t ${r.key === 'mine' ? 'bg-primary/5' : ''}`}>
                <td className="px-2 py-1.5">
                  <div className="flex items-center gap-2">
                    <div className="flex shrink-0 -space-x-1">
                      {r.parts.map((p, i) => (
                        <ItemIcon key={i} src={p.item?.image} quality={p.item?.quality} size="sm" alt={p.item?.name} />
                      ))}
                    </div>
                    <div className="min-w-0">
                      <div className="font-medium">
                        {r.label}
                        {!!r.hunt && <span className="ml-1 text-[10px] text-emerald-600 dark:text-emerald-400">· hunt {r.hunt}%</span>}
                      </div>
                      <div className="truncate text-[10px] text-muted-foreground">
                        {r.parts.map((p) => (p.item ? `${p.item.name} T${p.tier}` : 'none you can wear')).join(' + ')}
                      </div>
                    </div>
                  </div>
                </td>
                <td className={`px-2 py-1.5 text-right font-medium ${r.complete && r.ev.seconds === fastest ? 'text-emerald-500' : ''}`}>
                  {r.complete ? fmtSec(r.ev.seconds) : '—'}
                </td>
                <td className="px-2 py-1.5 text-right" title={r.complete && ref?.complete ? `damage ${fmtPct((r.ev.effDamage / ref.ev.effDamage - 1) * 100)}` : undefined}>
                  {r.complete && ref?.complete ? (r === ref ? 'base' : fmtPct((ref.ev.seconds / r.ev.seconds - 1) * 100)) : '—'}
                </td>
                <td className="hidden px-2 py-1.5 md:table-cell">{r.complete ? <HitsRow per={r.ev.per} best={bestHits} /> : '—'}</td>
                <td className={`px-2 py-1.5 text-right ${r.complete && r.ev.takenPerKill === tankiest ? 'text-emerald-500 font-medium' : ''}`}>
                  {r.complete ? Math.round(r.ev.takenPerKill) : '—'}
                </td>
                <td className="hidden px-2 py-1.5 text-right sm:table-cell" title={r.up ? `buy ${fmtGold(r.buy)} + upgrades ${fmtGold(r.up)}` : undefined}>
                  {r.key === 'mine' ? 'owned' : fmtGold(r.buy == null || r.up == null ? null : r.buy + r.up)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Best item of each type{c.equippableOnly ? ' you can wear' : ''} at the tier mode above, your other gear kept. Two daggers upgrade twice (+AP on both), so they pull ahead once
        upgraded; at T1 sword + shield or bow often hit the same breakpoints. Prices: market, upgraded copies can push them up.
      </p>
    </div>
  );
}

export function GearWeights() {
  const { ctx, error } = useGuide();
  if (!ctx) return <Loading error={error} />;
  const { data, build, foes } = ctx;
  const full = withGear(build.base, sumGear(build.gear, data.byId));
  const w = statWeights(full, foes);
  const ev = evaluate(full, foes);
  const ap = w.find((x) => x.key === 'attackPower')!;
  const prot = w.find((x) => x.key === 'protection')!;
  const equiv = (x: (typeof w)[number]) =>
    x.damage > 0.0001 && ap.damage > 0
      ? `${((x.damage / ap.damage) * 10).toFixed(1)} AP`
      : x.defence > 0.0001 && prot.defence > 0
        ? `${((x.defence / prot.defence) * 10).toFixed(1)} Prot`
        : '—';
  return (
    <div className="space-y-2">
      <Summary ctx={ctx} />
      <div className="grid gap-2 grid-cols-2 sm:grid-cols-4 text-xs">
        {[
          ['AP', full.attackPower],
          ['Prot', full.protection],
          ['Agi', full.agility],
          ['Acc', full.accuracy],
          ['Crit', `${full.critChance}% · ${full.critDamage}`],
          ['Sec / kill', fmtSec(ev.seconds)],
          ['Hits', ev.per.map((p) => p.hits ?? '∞').join(' · ')],
          ['Taken / kill', Math.round(ev.takenPerKill)],
        ].map(([l, v]) => (
          <div key={String(l)} className="rounded border px-2 py-1 min-w-0">
            <div className="text-[10px] text-muted-foreground">{l}</div>
            <div className="font-semibold truncate">{v}</div>
          </div>
        ))}
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-xs">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              <th className="px-2 py-1.5 text-left">Add</th>
              <th className="px-2 py-1.5 text-right" title="Kills per hour: only moves when a breakpoint flips">Kills / h</th>
              <th className="px-2 py-1.5 text-right" title="Damage per swing × hit chance: steady progress toward the next breakpoint">Damage</th>
              <th className="px-2 py-1.5 text-right">Taken / kill</th>
              <th className="px-2 py-1.5 text-right" title="Worth the same damage / protection as …">≈ worth</th>
            </tr>
          </thead>
          <tbody>
            {w.map((x) => (
              <tr key={x.key} className="border-t">
                <td className="px-2 py-1.5 font-medium">
                  +{x.step} {STAT_LABEL[x.key]}
                </td>
                <td className="px-2 py-1.5 text-right">{Math.abs(x.offence) > 0.01 ? fmtPct(x.offence) : '—'}</td>
                <td className="px-2 py-1.5 text-right">{x.damage > 0.0001 ? fmtPct(x.damage) : '—'}</td>
                <td className="px-2 py-1.5 text-right">{Math.abs(x.defence) > 0.01 ? fmtPct(-x.defence) : '—'}</td>
                <td className="px-2 py-1.5 text-right text-muted-foreground">{equiv(x)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Your build{build.isReference ? ' (reference)' : ' incl. saved /combat gear'}, no potions. Small additions often show no kill-speed gain: kills only get faster when a hit
        breakpoint flips. Damage shows how close you are getting.
      </p>
    </div>
  );
}

interface ItemRow {
  g: GuideGear;
  tier: number;
  stats: GearStats;
  v: ReturnType<typeof gain>;
  sc: number;
  cost: number | null;
  up: number | null;
  perPct: number | null;
  wear: boolean;
  worthy: boolean;
}

function ItemTable({ rows, ctx, tags, note, anchors = false }: { rows: ItemRow[]; ctx: Ctx; tags: Map<string, string[]>; note?: (r: ItemRow) => React.ReactNode; anchors?: boolean }) {
  const { build } = ctx;
  const metric = (label: string, value: React.ReactNode, title?: string, strong = false) => (
    <div title={title} className="min-w-0">
      <div className={`tabular-nums ${strong ? 'font-semibold' : ''}`}>{value}</div>
      <div className="text-[9px] uppercase tracking-wide text-muted-foreground">{label}</div>
    </div>
  );
  return (
    <div className="divide-y rounded-lg border">
      {rows.map((r) => (
        <div
          key={r.g.id}
          id={anchors ? `gear-item-${r.g.id}` : undefined}
          className={`scroll-mt-24 grid gap-2 p-2 text-xs target:bg-primary/10 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.1fr)] sm:items-center ${!r.wear ? 'opacity-75' : ''}`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <ItemIcon src={r.g.image} quality={r.g.quality} size="sm" alt={r.g.name} />
            <div className="min-w-0">
              <div className={`truncate font-medium ${QUALITY_TEXT[r.g.quality] ?? ''}`}>{r.g.name}</div>
              <div className="flex flex-wrap items-center gap-1 text-[10px]">
                <ReqChips g={r.g} levels={build.levels} />
                <span className="text-muted-foreground">T{r.tier}{r.g.maxTier > 1 ? `/${r.g.maxTier}` : ''}</span>
                {r.worthy && <span className="rounded bg-sky-500/15 px-1 text-sky-600 dark:text-sky-400" title="Worth upgrading (BiS rule)">⬆</span>}
                {(tags.get(r.g.id) ?? []).map((t) => (
                  <span key={t} className={`rounded px-1 ${TAG_STYLE[t] ?? 'bg-muted'}`}>{t}</span>
                ))}
              </div>
              {note?.(r)}
            </div>
          </div>
          <StatChips s={r.stats} huntEff={r.g.huntEff} />
          <div className="grid grid-cols-4 gap-1 text-right">
            {metric('kills/h', r.v.offence > 0.05 ? fmtPct(r.v.offence) : '—', `vs what you wear now · damage ${r.v.damage > 0.05 ? fmtPct(r.v.damage) : '±0'}`, true)}
            {metric('survive', r.v.defence > 0.05 ? fmtPct(r.v.defence) : '—', 'Less damage taken per kill vs now')}
            {metric(
              'cost',
              <>
                {fmtGold(r.cost)}
                {r.g.priceSource === 'vendor' && <span className="font-bold text-orange-500" title="Vendor price: no sales, real value is likely much higher">⚠</span>}
                {r.g.priceSource === 'manual' && <span className="text-cyan-600 dark:text-cyan-400" title="Manual price: no market sales, set by Dream staff">~</span>}
              </>,
              `Buy ${fmtGold(r.g.price)}${r.up ? ` + upgrades ${fmtGold(r.up)} (${upgradeMaterials(r.g, r.tier).map((m) => `${m.total}× ${m.name}`).join(', ')})` : ''}`
            )}
            {metric('gold/1%', fmtGold(r.perPct), `Cost ÷ focus-weighted gain over what you wear (${FOCUS[ctx.c.focus].label})`)}
          </div>
        </div>
      ))}
    </div>
  );
}

const TAG_STYLE: Record<string, string> = {
  wearing: 'bg-primary/15 text-primary',
  strongest: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  'best upgrade / gold': 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  next: 'bg-red-500/10 text-red-500',
};

/** Items of a slot in unlock order, wrapped; "you are here" between what you can and can't wear. Older items folded. */
function Ladder({ list, ctx, wearing, rows }: { list: GuideGear[]; ctx: Ctx; wearing: Set<string>; rows: Map<string, ItemRow> }) {
  const [early, setEarly] = useState(false);
  const firstLocked = list.findIndex((g) => !ctx.canWear(g));
  const here = firstLocked < 0 ? list.length : firstLocked;
  const start = early ? 0 : Math.max(0, here - 6);
  const shown = list.slice(start);
  return (
    <div className="rounded-lg border bg-muted/20 p-2">
      <div className="flex flex-wrap gap-1">
        {start > 0 && (
          <button
            type="button"
            onClick={() => setEarly(true)}
            className="flex w-16 flex-col items-center justify-center rounded-md border border-dashed text-[10px] text-muted-foreground hover:bg-muted"
          >
            +{start}
            <span>earlier</span>
          </button>
        )}
        {shown.map((g, k) => {
          const i = start + k;
          const wear = ctx.canWear(g);
          const r = rows.get(g.id);
          return (
            <div key={g.id} className="flex items-stretch">
              {i === firstLocked && (
                <div className="mx-0.5 flex flex-col items-center" title="You are here">
                  <div className="w-0.5 flex-1 rounded bg-primary" />
                  <span className="text-[9px] font-semibold text-primary">you</span>
                  <div className="w-0.5 flex-1 rounded bg-primary" />
                </div>
              )}
              <a
                href={`#gear-item-${g.id}`}
                title={`${g.name}${wear ? '' : ` — needs ${missingText(g, ctx.build.levels)}`}`}
                className={`flex w-16 flex-col items-center gap-0.5 rounded-md p-1 text-center transition-colors hover:bg-muted ${wearing.has(g.id) ? 'ring-2 ring-primary' : ''} ${wear ? '' : 'opacity-50'}`}
              >
                <div className="relative">
                  <ItemIcon src={g.image} quality={g.quality} size="md" alt={g.name} />
                  {!wear && <Lock className="absolute -right-1 -top-1 h-3.5 w-3.5 text-red-500" />}
                  {r?.worthy && <span className="absolute -left-1 -top-1 text-[10px]" title="Worth upgrading">⬆</span>}
                </div>
                <span className={`w-full truncate text-[10px] font-medium ${QUALITY_TEXT[g.quality] ?? ''}`}>{g.name}</span>
                <span className="text-[9px] text-muted-foreground">CL {g.req.combat}</span>
              </a>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function GearSlots() {
  const { ctx, error } = useGuide();
  const [slot, setSlot] = useState<string>('sword');
  const [all, setAll] = useState(false);

  useEffect(() => {
    const pick = () => {
      const m = window.location.hash.match(/^#gear-slot-(\w+)/);
      if (m && GUIDE_SLOTS.some((s) => s.slot === m[1])) setSlot(m[1]);
      // Ladder click → open the full list, then jump to the row once it exists.
      const item = window.location.hash.match(/^#(gear-item-.+)$/);
      if (item) {
        setAll(true);
        setTimeout(() => document.getElementById(item[1])?.scrollIntoView({ block: 'center' }), 50);
      }
    };
    pick();
    window.addEventListener('hashchange', pick);
    return () => window.removeEventListener('hashchange', pick);
  }, []);

  const computed = useMemo(() => {
    if (!ctx) return null;
    const { data, build, c, foes } = ctx;
    // Value = swap into this slot vs what you wear now (weapons keep their partner hand).
    const base = withGear(build.base, sumGear(gearWithout(build.gear, slot), data.byId));
    const nowEv = evaluate(withGear(build.base, sumGear(build.gear, data.byId)), foes);
    const owned = new Map(build.gear.map((g) => [g.id, g.tier]));
    const list = data.items
      .filter((g) => g.slot === slot)
      .sort((a, b) => a.req.combat - b.req.combat || a.req.level - b.req.level || (a.price ?? 0) - (b.price ?? 0));
    const rows: ItemRow[] = list.map((g) => {
      const tier = ctx.tierOf(g);
      const stats = gearAtTier(g, tier);
      const v = gainBetween(nowEv, evaluate(withGear(base, stats), foes));
      // Already own it: only the remaining upgrades cost gold.
      const have = owned.get(g.id);
      const upAll = upgradeCost(g, tier, data.stonePrices);
      const upHave = have ? upgradeCost(g, Math.min(have, tier), data.stonePrices) : 0;
      const up = upAll == null || upHave == null ? null : Math.max(0, upAll - upHave);
      const cost = have ? up : g.price == null || up == null ? null : g.price + up;
      const sc = score(v, c.focus);
      return { g, tier, stats, v, sc, cost, up, perPct: cost != null && sc > 0.05 ? cost / sc : null, wear: ctx.canWear(g), worthy: upgradeWorthy(g, data.ranks) };
    });
    return { list, rows, byId: new Map(rows.map((r) => [r.g.id, r])) };
  }, [ctx, slot]);

  if (!ctx || !computed) return <Loading error={error} />;
  const { build } = ctx;
  const { list, rows, byId } = computed;
  const wearing = new Set(build.gear.map((g) => g.id));
  const wearable = rows.filter((r) => r.wear);
  const strongest = [...wearable].sort((a, b) => b.sc - a.sc)[0];
  // Best value = cheapest real upgrade over what you wear (≥ 1% weighted gain), never a side-grade.
  const bestValue = wearable.filter((r) => r.perPct != null && r.sc >= 1).sort((a, b) => a.perPct! - b.perPct!)[0];
  const locked = rows.filter((r) => !r.wear);
  const next = locked.slice(0, 3);
  const tags = new Map<string, string[]>();
  const tag = (r: ItemRow | undefined, t: string) => r && tags.set(r.g.id, [...(tags.get(r.g.id) ?? []), t]);
  rows.filter((r) => wearing.has(r.g.id)).forEach((r) => tag(r, 'wearing'));
  tag(strongest, 'strongest');
  if (bestValue && bestValue.g.id !== strongest?.g.id) tag(bestValue, 'best upgrade / gold');
  next.forEach((r) => tag(r, 'next'));

  // Around my level: what you wear, the 3 best you can wear (by focus), the next 3 unlocks.
  const focusRows = Array.from(
    new Map(
      [...rows.filter((r) => wearing.has(r.g.id)), ...[...wearable].sort((a, b) => b.sc - a.sc).slice(0, 3), ...(bestValue ? [bestValue] : []), ...next].map((r) => [r.g.id, r])
    ).values()
  ).sort((a, b) => a.g.req.combat - b.g.req.combat || a.g.req.level - b.g.req.level);

  return (
    <div className="space-y-2">
      <Summary ctx={ctx} />
      <div className="flex flex-wrap gap-1.5">
        {GUIDE_SLOTS.map((s) => (
          <button
            key={s.slot}
            id={`gear-slot-${s.slot}`}
            type="button"
            onClick={() => {
              setSlot(s.slot);
              history.replaceState(null, '', `#gear-slot-${s.slot}`);
            }}
            className={`scroll-mt-24 rounded-full border px-3 py-1 text-xs transition-colors ${slot === s.slot ? 'bg-primary text-primary-foreground border-primary' : 'hover:bg-muted'}`}
          >
            {s.emoji} {s.label}
          </button>
        ))}
      </div>
      <Ladder list={list} ctx={ctx} wearing={wearing} rows={byId} />
      <div className="text-xs font-semibold">Around your level</div>
      <ItemTable
        rows={focusRows}
        ctx={ctx}
        tags={tags}
        note={(r) => (!r.wear ? <div className="text-[10px] text-red-500">needs {missingText(r.g, build.levels)}</div> : null)}
      />
      <button type="button" onClick={() => setAll(!all)} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        {all ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        Every {GUIDE_SLOTS.find((s) => s.slot === slot)?.label.toLowerCase()} ({rows.length}: {rows.filter((r) => isEndgame(r.g.quality)).length} Legendary/Mythic,{' '}
        {rows.filter((r) => !isEndgame(r.g.quality)).length} early)
      </button>
      {all && (
        <ItemTable rows={[...rows].reverse()} ctx={ctx} tags={tags} anchors />
      )}
      <p className="text-[11px] text-muted-foreground">
        Kills/h and survive = change vs what you wear now in this slot (weapons keep their partner hand), over {targetLabel(ctx.target, ctx.data.enemies)}. Items you own only cost their remaining upgrades.
        ⬆ = worth upgrading (BiS 1–{UPGRADE_WORTHY_RANK.MYTHIC} Mythic, 1–{UPGRADE_WORTHY_RANK.LEGENDARY} Legendary). ~ = manual price (no market sales). <span className="font-semibold text-orange-500">⚠ = vendor price</span>: no sales and no manual price, real value is likely far higher.
      </p>
    </div>
  );
}

export function GearUpgrades() {
  const { ctx, error } = useGuide();
  if (!ctx) return <Loading error={error} />;
  const { data } = ctx;
  const stone = new Map(data.stones.map((s) => [s.id, s]));
  const per = (slot: string, q: string) => data.items.find((g) => g.slot === slot && g.quality === q)?.upgrade ?? [];
  const perTier = (u: GuideGear['upgrade']) => (u.length ? u.map((x) => (x.name === 'Dragon Soulstone' ? `${x.qty} DSS` : `${x.qty} stones`)).join(' + ') : '—');
  const dss = data.stones.find((x) => x.name === 'Dragon Soulstone');
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {GUIDE_SLOTS.map(({ slot, label, emoji }) => {
          const st = stone.get(per(slot, 'LEGENDARY')[0]?.id ?? '');
          const worthy = data.items.filter((g) => g.slot === slot && upgradeWorthy(g, data.ranks)).sort((a, b) => b.req.combat - a.req.combat);
          return (
            <div key={slot} className="rounded-lg border p-2.5 space-y-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-semibold">{emoji} {label}</span>
                {st && (
                  <span className="ml-auto flex items-center gap-1 text-[10px] text-muted-foreground" title={st.name}>
                    {st.image && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={st.image} alt="" className="h-4 w-4" />
                    )}
                    {fmtGold(st.price)} each
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-center">
                <div className="rounded bg-yellow-500/5 py-1">
                  <div className="text-[10px] text-yellow-600 dark:text-yellow-500">Legendary / tier</div>
                  <div className="font-medium">{perTier(per(slot, 'LEGENDARY'))}</div>
                </div>
                <div className="rounded bg-red-500/5 py-1">
                  <div className="text-[10px] text-red-500">Mythic / tier</div>
                  <div className="font-medium">{perTier(per(slot, 'MYTHIC'))}</div>
                </div>
              </div>
              <div className="space-y-1">
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Worth upgrading · to cap</div>
                {worthy.map((g) => (
                  <div
                    key={g.id}
                    className="flex items-center gap-1.5"
                    title={upgradeMaterials(g, g.maxTier).map((m) => `${m.total}× ${m.name}`).join(', ')}
                  >
                    <ItemIcon src={g.image} quality={g.quality} size="xs" alt={g.name} />
                    <span className={`min-w-0 flex-1 truncate ${QUALITY_TEXT[g.quality] ?? ''}`}>{g.name}</span>
                    <span className="text-muted-foreground tabular-nums">T{g.maxTier}</span>
                    <span className="w-12 text-right font-medium tabular-nums">{fmtGold(upgradeCost(g, g.maxTier, data.stonePrices))}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-[11px] text-muted-foreground">
        Worth upgrading = BiS 1–{UPGRADE_WORTHY_RANK.MYTHIC} Mythic and BiS 1–{UPGRADE_WORTHY_RANK.LEGENDARY} Legendary of the slot. Cost to cap from T1 at today&apos;s market (DSS ≈{' '}
        {fmtGold(dss?.price)}); hover a line for the exact stones.
      </p>
    </div>
  );
}
