'use client';

import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatGold } from '@/lib/utils';
import { MARKET_TAX, RECOMMENDED_MYTHIC_PET, SHARD_SHOP_UNTRADABLE, type ShardExchange } from '@/lib/shards';
import { GameIcon } from '@/components/guide/ItemIcon';
import type { GameImageRef } from '@/lib/use-game-images';

/** Shop card image: the mythic pet shows the recommended pet, everything else its market item. */
const exchangeImage = (e: ShardExchange): GameImageRef => (e.marketItem ? { item: e.marketItem } : { pet: RECOMMENDED_MYTHIC_PET });
import { nameKey } from '@/lib/item-catalog';
import { gps } from './shared';

export type Benchmark = 'best' | ShardExchange['key'];
export interface Prefs { sell: boolean; benchmark: Benchmark; prices: Record<string, string> }
export interface PricedExchange extends ShardExchange { price: number; source: 'yours' | 'live market' | 'estimate'; value: number }
export interface ShopPrice { price: number; at: string }

const ago = (iso: string) => {
  const h = Math.round((Date.now() - new Date(iso).getTime()) / 3600_000);
  return h < 1 ? 'just now' : h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
};

/** Value calculator: the two sellable benchmarks as cards + the untradable rest in a fold-out. */
export default function ShardBenchmarks({ prefs, setPrefs, exchanges, shardValue, shopPrices }: {
  prefs: Prefs;
  setPrefs: React.Dispatch<React.SetStateAction<Prefs>>;
  exchanges: PricedExchange[];
  shardValue: number;
  shopPrices: Record<string, ShopPrice | null> | null;
}) {
  const bestKey = exchanges.reduce((a, b) => (b.value > a.value ? b : a)).key;
  const activeKey = prefs.benchmark === 'best' ? bestKey : prefs.benchmark;

  // Untradable items: worth price / shards, but only if you'd buy the tradable one anyway (no tax: you use it).
  const others = useMemo(() => SHARD_SHOP_UNTRADABLE.map(it => {
    const p = shopPrices?.[nameKey(it.label)] ?? null;
    return { ...it, price: p?.price ?? null, at: p?.at ?? null, value: p ? p.price / it.shards : null };
  }).sort((a, b) => (b.value ?? -1) - (a.value ?? -1)), [shopPrices]);
  const beating = others.filter(o => o.value !== null && o.value > shardValue).length;

  return (
    <div className="space-y-3 rounded-lg border border-cyan-500/30 bg-cyan-500/5 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={prefs.sell ? 'default' : 'outline'} onClick={() => setPrefs(p => ({ ...p, sell: true }))}>
          Sell it (−{MARKET_TAX * 100}% tax)
        </Button>
        <Button size="sm" variant={!prefs.sell ? 'default' : 'outline'} onClick={() => setPrefs(p => ({ ...p, sell: false }))}>
          Keep it (full value)
        </Button>
        <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
          <input
            type="checkbox"
            checked={prefs.benchmark === 'best'}
            onChange={ev => setPrefs(p => ({ ...p, benchmark: ev.target.checked ? 'best' : activeKey }))}
          />
          Use whichever pays more
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {exchanges.map(e => {
          const active = e.key === activeKey;
          return (
            <div
              key={e.key}
              role="button"
              tabIndex={0}
              onClick={() => setPrefs(p => ({ ...p, benchmark: e.key }))}
              onKeyDown={ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); setPrefs(p => ({ ...p, benchmark: e.key })); } }}
              className={`rounded-lg border p-3 cursor-pointer transition-colors bg-background ${active ? 'border-cyan-500 ring-1 ring-cyan-500' : 'hover:border-cyan-500/50'}`}
            >
              <div className="flex items-start justify-between gap-2">
                <GameIcon image={exchangeImage(e)} quality="MYTHIC" fallback="💎" />
                <div className="flex-1 min-w-0">
                  <div className="font-medium">
                    {e.label}
                    {e.key === bestKey && <span className="ml-2 rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-normal text-cyan-700 dark:text-cyan-300">pays more</span>}
                  </div>
                  <div className="text-xs text-muted-foreground">{e.shards.toLocaleString()} shards · {e.note}</div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-lg font-semibold">{gps(e.value)}</div>
                  <div className="text-[10px] text-muted-foreground">per shard</div>
                </div>
              </div>
              <div className="mt-2 flex items-center gap-2" onClick={ev => ev.stopPropagation()}>
                <Input
                  className="h-8 w-32 text-right"
                  inputMode="numeric"
                  placeholder={Math.round(e.price).toLocaleString()}
                  value={prefs.prices[e.key] ?? ''}
                  onChange={ev => setPrefs(p => ({ ...p, prices: { ...p.prices, [e.key]: ev.target.value } }))}
                  aria-label={`${e.label} price`}
                />
                <span className="text-xs text-muted-foreground">{formatGold(e.price)} · {e.source}</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="text-sm">
        1 shard ≈ <strong>{gps(shardValue)}</strong> ({exchanges.find(e => e.key === activeKey)!.label}). Paying less gold than that per shard is profit.
      </div>

      <details className="rounded-lg border bg-background">
        <summary className="cursor-pointer select-none px-3 py-2 text-sm">
          Rest of the shop <span className="text-muted-foreground">· {others.length} items, all <strong>Untradable</strong></span>
          {beating > 0 && <span className="ml-2 text-xs text-green-600 dark:text-green-400">{beating} beat {gps(shardValue)}</span>}
        </summary>
        <div className="px-3 pb-3 space-y-2">
          <p className="text-xs text-muted-foreground">
            These can&apos;t be sold. They are only worth their market price if you&apos;d buy the tradable version anyway;
            then each shard saves you the gold shown. Prices: tradable version, synced daily.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground border-b text-xs">
                  <th className="pb-2">Item</th>
                  <th className="pb-2 text-right">Shards</th>
                  <th className="pb-2 text-right">Market (tradable)</th>
                  <th className="pb-2 text-right">Gold / shard</th>
                </tr>
              </thead>
              <tbody>
                {others.map(o => (
                  <tr key={o.label} className="border-b last:border-0">
                    <td className="py-1.5">
                      <span className="flex items-center gap-2">
                        <GameIcon image={{ item: o.marketItem ?? o.label }} size="xs" fallback="·" />
                        <span>{o.label} <span className="text-[10px] text-muted-foreground">Untradable</span></span>
                      </span>
                    </td>
                    <td className="py-1.5 text-right">{o.shards.toLocaleString()}</td>
                    <td className="py-1.5 text-right" title={o.at ? `synced ${ago(o.at)}` : undefined}>
                      {o.price !== null ? formatGold(o.price)
                        : <span className="text-xs text-muted-foreground">{shopPrices === null ? '…' : !o.marketItem ? 'no market item' : 'not synced yet'}</span>}
                    </td>
                    <td className={`py-1.5 text-right font-medium ${o.value !== null && o.value > shardValue ? 'text-green-600 dark:text-green-400' : ''}`}>
                      {o.value !== null ? gps(o.value) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </details>
    </div>
  );
}
