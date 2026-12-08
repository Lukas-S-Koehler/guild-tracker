'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { AlertTriangle, ArrowRight, Crosshair, ExternalLink, Shield, Sword, Target, Trees } from 'lucide-react';
import type { GuideItem, GuideLoadout, GuideZoneBuild } from '@/lib/assault-gear-guide';

const QUALITY_TEXT: Record<string, string> = { legendary: 'text-yellow-500', mythic: 'text-orange-500' };
const SLOT_LABEL: Record<string, string> = {
  sword: 'Sword', bow: 'Bow', dagger: 'Dagger', offhand_dagger: 'Off-hand dagger', shield: 'Shield',
  helmet: 'Helmet', chestplate: 'Chestplate', gauntlets: 'Gauntlets', greaves: 'Greaves', boots: 'Boots',
};

const gold = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);
const num = (n: number) => n.toLocaleString();

function ItemRow({ item }: { item: GuideItem }) {
  const stat = item.attack_power
    ? `${item.attack_power} AP`
    : [item.accuracy ? `${item.accuracy} Acc` : null, item.protection ? `${item.protection} Prot` : null].filter(Boolean).join(' · ');
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-1.5">
      <div className="min-w-0">
        <span className="text-xs text-muted-foreground mr-2">{SLOT_LABEL[item.slot] ?? item.slot}</span>
        <span className={`font-medium ${QUALITY_TEXT[item.quality] ?? ''}`}>{item.name}</span>
        <span className="text-xs text-muted-foreground ml-2">CL {item.combat_level} · {stat}</span>
        {item.huntEff != null && (
          <span className="ml-2 inline-flex items-center gap-0.5 text-xs text-green-500">
            <Trees className="h-3 w-3" /> +{item.huntEff}% hunt
          </span>
        )}
      </div>
      <span className="font-mono text-sm tabular-nums">{gold(item.price)}</span>
    </div>
  );
}

function LoadoutBox({ title, l, hint }: { title: string; l: GuideLoadout; hint?: React.ReactNode }) {
  const worstOk = l.final.worstHits != null && l.final.worstHits <= 2;
  return (
    <div className="rounded-lg border">
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-muted/40 rounded-t-lg">
        <div className="font-semibold text-sm">{title}</div>
        <div className="font-mono text-sm tabular-nums font-semibold">{gold(l.total)}</div>
      </div>
      {hint && <div className="px-3 py-2 text-xs text-muted-foreground border-t">{hint}</div>}
      <div className="divide-y border-t text-sm">
        {l.weapon.map((i) => <ItemRow key={i.slot} item={i} />)}
        {l.armor.map((i) => <ItemRow key={i.slot} item={i} />)}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 px-3 py-2 border-t text-xs">
        <span className={worstOk ? 'text-green-500' : 'text-amber-500'}>
          {worstOk ? '✓ every mob in 2 hits' : `worst ${l.final.worstHits ?? '?'} hits`}
          <span className="text-muted-foreground"> ({l.dist.map((d) => `${d.count}×${d.hits}`).join(' · ')})</span>
        </span>
        <span className="text-muted-foreground">{l.final.hitChance}% hit chance</span>
        <span className="text-muted-foreground">{l.final.enemyDamage} dmg taken / hit</span>
      </div>
    </div>
  );
}

function Step({ n, icon, title, children }: { n: number; icon: React.ReactNode; title: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="flex-shrink-0 w-7 h-7 rounded-full bg-primary/10 text-primary font-bold text-sm flex items-center justify-center">{n}</span>
      <div className="flex-1 min-w-0">
        <div className="font-semibold flex items-center gap-1.5">{icon}{title}</div>
        <div className="text-sm text-muted-foreground mt-0.5">{children}</div>
      </div>
    </div>
  );
}

/** "What gear do I need here?" — thresholds and the cheapest loadout for one zone. */
export function GearGuide({ zone, onZoneResolved }: { zone: string | null; onZoneResolved?: (z: string) => void }) {
  const [build, setBuild] = useState<GuideZoneBuild | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    setLoading(true);
    fetch(`/api/assault/guide/gear${zone ? `?zone=${encodeURIComponent(zone)}` : ''}`)
      .then((r) => r.json())
      .then((d) => {
        if (!live) return;
        setBuild(d.build ?? null);
        if (!zone && d.zone) onZoneResolved?.(d.zone);
      })
      .catch(() => live && setBuild(null))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zone]);

  const b = build;
  const c = b?.cheapest ?? null;
  const bow = b?.bow ?? null;
  const cheapestIsBow = !!c?.weapon.some((i) => i.slot === 'bow');
  const bowExtra = c && bow ? bow.total - c.total : 0;
  const bowHunt = bow?.weapon.find((i) => i.slot === 'bow')?.huntEff;
  const bowWorthIt = !!bow && !cheapestIsBow && bow.targetHits <= (c?.targetHits ?? 9) && bowExtra <= Math.max(0.5 * (c?.total ?? 0), 50_000);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Sword className="h-5 w-5 text-primary" />
          Gear: what actually matters
        </CardTitle>
        <CardDescription>
          {b ? <>Numbers for <strong className="text-foreground">{b.zone}</strong> (Lv {b.levelMin}–{b.levelMax}). Change the zone above.</> : 'Pick a zone above.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        {loading && <p className="text-muted-foreground">Working out the cheapest setup…</p>}
        {!loading && !b && <p className="text-muted-foreground">No enemy data for this zone yet.</p>}
        {!loading && b && (
          <>
            <div className="space-y-3">
              <Step n={1} icon={<Sword className="h-4 w-4 text-primary" />} title={<>Attack power until everything dies in 2 hits <span className="text-xs font-normal text-primary">primary goal</span></>}>
                ≈ <strong className="text-foreground">{num(b.thresholds.attackPower)} AP</strong> 2-hits every mob here
                (hardest: {b.thresholds.hardest.name}, Lv {b.thresholds.hardest.level}). 2 hits is the 3s/kill floor, so AP past
                that buys nothing. Armor gives no AP: <strong className="text-foreground">your weapon is the purchase that matters</strong>.
              </Step>
              <Step n={2} icon={<Crosshair className="h-4 w-4 text-primary" />} title={<>Accuracy to 75% hit chance <span className="text-xs font-normal text-muted-foreground">secondary</span></>}>
                <strong className="text-foreground">{num(b.thresholds.accuracy)} Acc</strong> vs Lv {b.thresholds.maxLevel}. Every miss is a wasted swing, and
                low hit chance means you need more AP for the same 2 hits.
                {c && !c.accuracyReachable && (
                  <span className="block text-amber-500 mt-0.5">
                    Long-term goal here: tier-1 gear can&apos;t get the reference there. It comes from Dexterity levels, your pet and upgrades.
                  </span>
                )}
              </Step>
              <Step n={3} icon={<Shield className="h-4 w-4 text-primary" />} title={<>Protection to ≤ 100 damage per hit <span className="text-xs font-normal text-muted-foreground">secondary</span></>}>
                <strong className="text-foreground">{num(b.thresholds.protection)} Prot</strong> vs Lv {b.thresholds.maxLevel}. Less damage taken = fewer food breaks over a full assault.
                {c && !c.protectionReachable && (
                  <span className="block text-amber-500 mt-0.5">Long-term goal here: needs upgraded armor, not a tier-1 buy.</span>
                )}
              </Step>
              <p className="text-xs text-muted-foreground">Same targets as the breakpoints on <Link href="/combat" className="text-primary hover:underline">/combat</Link>, where you can check your own character.</p>
            </div>

            {c && (
              <div className="space-y-3">
                <div className="font-semibold flex items-center gap-2">
                  <Target className="h-4 w-4 text-primary" /> Cheapest loadout that gets there
                </div>
                {!c.twoHits && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs flex gap-2">
                    <AlertTriangle className="h-4 w-4 text-amber-500 flex-shrink-0" />
                    <span>
                      With an Epic L80 pet, tier-1 gear can&apos;t 2-hit everything here. This is the cheapest set for <strong>{c.targetHits} hits</strong>.
                      Closing the gap takes a stronger battle pet, weapon upgrades or crit (Ranger).
                    </span>
                  </div>
                )}
                <LoadoutBox
                  title={cheapestIsBow ? 'Cheapest (a bow: also your hunting bow)' : 'Cheapest'}
                  l={c}
                  hint={c.armor.length ? `Weapon ${gold(c.weaponCost)} for the hits · armor ${gold(c.armorCost)} for the thresholds.` : undefined}
                />
                {bow && !cheapestIsBow && (
                  <LoadoutBox
                    title={bowWorthIt ? 'Bow route ★ recommended if you have no hunting bow' : 'Bow route'}
                    l={bow}
                    hint={
                      <>
                        {bowExtra > 0 ? `+${gold(bowExtra)} over the cheapest` : 'Same price'}, but the bow also counts as your hunting bow
                        {bowHunt != null ? ` (+${bowHunt}% hunt efficiency)` : ''}. One purchase for battle and hunting.
                      </>
                    }
                  />
                )}
                {b.upgrades.length > 0 && (
                  <div className="rounded-lg border px-3 py-2 space-y-1">
                    <div className="font-semibold text-sm">Or buy one weapon and upgrade it</div>
                    {b.upgrades.map((u) => (
                      <div key={u.slot} className="flex items-center justify-between gap-2 text-sm">
                        <span>
                          <span className={`font-medium ${QUALITY_TEXT[u.quality] ?? ''}`}>{u.pair ? `2× ${u.name}` : u.name}</span>
                          <ArrowRight className="inline h-3 w-3 mx-1 text-muted-foreground" />
                          <span className="font-mono">T{u.tier}</span>
                          <span className="text-xs text-muted-foreground ml-2">2-hits everything on its own</span>
                        </span>
                        <span className="font-mono tabular-nums">{gold(u.price)} + upgrades</span>
                      </div>
                    ))}
                    <p className="text-xs text-muted-foreground">Upgrade material costs aren&apos;t priced here.</p>
                  </div>
                )}
              </div>
            )}

            <div className="rounded-lg border border-red-500/40 bg-red-500/5 px-3 py-3 space-y-2">
              <div className="font-semibold flex items-center gap-2 text-red-500">
                <AlertTriangle className="h-4 w-4" /> Don&apos;t upgrade Mythic gear unless it&apos;s at least BiS 2
              </div>
              <p className="text-xs text-muted-foreground">
                Only the top two Mythics per slot are worth upgrading. Upgrading anything below that is a waste of Dragon Soulstones (DSS): you&apos;ll replace it anyway.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-1 text-xs">
                {b.mythicUpgradeable.map((m) => (
                  <div key={m.slot}>
                    <span className="text-muted-foreground">{SLOT_LABEL[m.slot] ?? m.slot}: </span>
                    <span className="text-orange-500">{m.names.join(', ')}</span>
                  </div>
                ))}
              </div>
            </div>

            <p className="text-xs text-muted-foreground">
              Reference assaulter: average of {b.reference.sampleSize} active CL 80+ assaulters (CL {b.reference.combatLevel}, STR {b.reference.stats.strength} ·
              DEF {b.reference.stats.defence} · SPD {b.reference.stats.speed} · DEX {b.reference.stats.dexterity}), Epic {b.reference.pet.species} L{b.reference.pet.level} patted,
              pet mastery {b.reference.petMastery}, {b.reference.preset ?? 'no'} potion preset, no class bonus or slayer. Prices = recent market sales at tier 1.
              Your own numbers differ: check them on{' '}
              <Link href="/combat" className="text-primary hover:underline inline-flex items-center gap-0.5">/combat <ExternalLink className="h-3 w-3" /></Link>.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
