'use client';

// Live parts of /guide/market (web extras of src/lib/guide-market.ts): membership card (top of the
// first section), best items to trade with, and a market-vs-trade calculator. Fees: src/lib/market-fees.ts.

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Input } from '@/components/ui/input';
import ItemIcon from '@/components/guide/ItemIcon';
import { formatGold } from '@/lib/utils';
import {
  FEES, MEMBERSHIP_DAYS, MEMBERSHIP_ITEM, marketNet, parseGold, taxPerGold, tradeCost, type Plan,
} from '@/lib/market-fees';
import type { MarketItem } from '@/app/api/guide/market/route';

interface MarketData { membership: MarketItem | null; currencies: MarketItem[]; tradeItems: MarketItem[] }

let dataPromise: Promise<MarketData | null> | null = null;
function useMarketData() {
  const [state, setState] = useState<{ data: MarketData | null; loading: boolean }>({ data: null, loading: true });
  useEffect(() => {
    dataPromise ??= fetch('/api/guide/market')
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    let live = true;
    dataPromise.then((data) => live && setState({ data, loading: false }));
    return () => { live = false; };
  }, []);
  return state;
}

const g = (n: number) => `${formatGold(Math.round(n))} g`;
const pct = (x: number, digits = 0) => `${(x * 100).toFixed(digits)}%`;
const ago = (iso: string | null) => {
  if (!iso) return '';
  const h = Math.round((Date.now() - new Date(iso).getTime()) / 3600_000);
  return h < 1 ? 'just now' : h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
};

export function SourceBadge({ source }: { source: string | null }) {
  if (source === 'vendor') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-orange-500/15 px-1.5 py-0.5 text-xs font-semibold text-orange-600 dark:text-orange-400" title="No sales: vendor price is the lowest possible value">
        <AlertTriangle className="h-3 w-3" /> vendor price, real value likely higher
      </span>
    );
  }
  const label = source === 'sales' ? 'recent sales' : source === 'history' ? 'market average' : source === 'manual' ? 'manual price' : 'no data';
  return <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{label}</span>;
}

const Panel = ({ step, title, children }: { step: number; title: string; children: React.ReactNode }) => (
  <div className="rounded-lg border bg-background/60 p-3">
    <div className="mb-1 flex items-center gap-2 text-sm font-semibold">
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-500/20 text-[11px] text-amber-700 dark:text-amber-300">{step}</span>
      {title}
    </div>
    <div className="space-y-1 text-xs text-muted-foreground">{children}</div>
  </div>
);

/** Top of the membership section: price, how to get it, does it pay for itself. */
export function MarketMembership() {
  const { data, loading } = useMarketData();
  const m = data?.membership ?? null;
  const dss = data?.currencies.find((c) => c.name === 'Dragon Soulstone') ?? null;
  const [daily, setDaily] = useState('300k');
  const [sales, setSales] = useState('5m');

  const dailyGold = parseGold(daily) ?? 0;
  const monthlySales = parseGold(sales) ?? 0;
  const effGain = dailyGold * 0.1 * MEMBERSHIP_DAYS; // +10% efficiency ≈ +10% output
  const taxSaved = monthlySales * (FEES.free.market - FEES.member.market);
  const value = effGain + taxSaved;

  return (
    <div className="overflow-hidden rounded-xl border border-amber-500/30 bg-gradient-to-br from-amber-500/10 via-card to-card p-4">
      <div className="flex flex-wrap items-center gap-4">
        <ItemIcon src={m?.image} quality={m?.quality ?? 'MYTHIC'} size="lg" fallback="👑" />
        <div className="min-w-0 flex-1">
          <div className="text-xs uppercase tracking-wide text-muted-foreground">{MEMBERSHIP_ITEM} · market price now</div>
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-3xl font-bold tabular-nums text-amber-600 dark:text-amber-400">{loading ? '…' : m ? g(m.price) : '—'}</span>
            {m && <span className="text-sm text-muted-foreground">= {g(m.price / MEMBERSHIP_DAYS)} per day</span>}
            {m && <SourceBadge source={m.source} />}
            {m?.at && <span className="text-xs text-muted-foreground">{ago(m.at)}</span>}
          </div>
        </div>
      </div>

      {m ? (
        <div className="mt-4 grid gap-2 md:grid-cols-2">
          <Panel step={1} title="How to get it">
            <p>
              <b className="text-foreground">Market:</b> search &quot;{MEMBERSHIP_ITEM}&quot;, buy, use it. One pack = {MEMBERSHIP_DAYS} days.
            </p>
            <p>
              <b className="text-foreground">Trade:</b> the seller pays only {g(tradeCost(0, m.vendor, 'member').itemSide)} tax (vendor value {g(m.vendor)}).
              Paying in gold costs you {pct(FEES.member.trade)} of it ({g(m.price * FEES.member.trade)}).
              {dss && <> Paying with a Dragon Soulstone costs you {g(tradeCost(0, dss.vendor, 'member').itemSide)} instead.</>}
            </p>
          </Panel>
          <Panel step={2} title="Does it pay for itself?">
            <label className="flex items-center justify-between gap-2">
              Gold you make per day (all characters)
              <Input value={daily} onChange={(e) => setDaily(e.target.value)} className="h-7 w-20 text-xs" />
            </label>
            <label className="flex items-center justify-between gap-2">
              Gold you sell on the market per month
              <Input value={sales} onChange={(e) => setSales(e.target.value)} className="h-7 w-20 text-xs" />
            </label>
            <p>
              +10% efficiency ≈ <b className="text-foreground">{g(effGain)}</b> · {pct(FEES.free.market - FEES.member.market)} less market tax ={' '}
              <b className="text-foreground">{g(taxSaved)}</b> per month.
            </p>
            <p className={`text-sm font-semibold ${value >= m.price ? 'text-green-600 dark:text-green-400' : 'text-orange-600 dark:text-orange-400'}`}>
              {value >= m.price
                ? `✓ Worth ${g(value)} a month for ${g(m.price)}: pays for itself ${(value / m.price).toFixed(1)}×.`
                : `Covers ${pct(value / m.price)} of the price in gold alone. Idle time, EXP and slots come on top.`}
            </p>
          </Panel>
        </div>
      ) : !loading && (
        <p className="mt-3 text-sm text-muted-foreground">No live price yet. Search &quot;{MEMBERSHIP_ITEM}&quot; on the market.</p>
      )}
    </div>
  );
}

/** Items worth the most per vendor gold: trade currencies first, then other liquid items. */
export function MarketTradeItems() {
  const { data, loading } = useMarketData();
  if (loading) return <p className="text-xs text-muted-foreground">Loading live prices…</p>;
  if (!data) return null;
  const currencyNames = new Set(data.currencies.map((c) => c.name));
  const others = data.tradeItems.filter((i) => !currencyNames.has(i.name));
  const per1m = (i: MarketItem) => taxPerGold(i.price, i.vendor) * 1_000_000;

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        {data.currencies.map((c) => (
          <div key={c.name} className="flex items-center gap-3 rounded-lg border border-green-500/30 bg-green-500/5 p-3">
            <ItemIcon src={c.image} quality={c.quality} size="md" />
            <div className="min-w-0 flex-1 text-xs">
              <div className="text-sm font-semibold">{c.name}</div>
              <div className="text-muted-foreground">market {g(c.price)} · vendor {g(c.vendor)} · <b className="text-foreground">{(c.price / c.vendor).toFixed(1)}×</b></div>
              <div>
                Moving 1M of value: <b className="text-green-600 dark:text-green-400">{g(per1m(c))}</b> tax
                <span className="text-muted-foreground"> vs {g(1_000_000 * FEES.member.market)} market, {g(1_000_000 * FEES.member.trade)} gold</span>
              </div>
            </div>
          </div>
        ))}
      </div>
      {others.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer select-none text-xs text-muted-foreground hover:text-foreground">
            Other items with a high market ÷ vendor ratio ({others.length}): fewer buyers, so only if the other side wants them
          </summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="py-1 pr-3 text-left font-medium">Item</th>
                  <th className="py-1 pr-3 text-right font-medium">Market</th>
                  <th className="py-1 pr-3 text-right font-medium">Vendor</th>
                  <th className="py-1 pr-3 text-right font-medium">Ratio</th>
                  <th className="py-1 text-right font-medium">Tax per 1M</th>
                </tr>
              </thead>
              <tbody>
                {others.map((i) => (
                  <tr key={i.name} className="border-b last:border-0">
                    <td className="py-1 pr-3">
                      <span className="flex items-center gap-2"><ItemIcon src={i.image} quality={i.quality} size="xs" /> {i.name}</span>
                    </td>
                    <td className="py-1 pr-3 text-right tabular-nums">{g(i.price)}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{g(i.vendor)}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{(i.price / i.vendor).toFixed(1)}×</td>
                    <td className="py-1 text-right tabular-nums">{g(per1m(i))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <p className="text-[11px] text-muted-foreground">Live from recent market sales (member rates). Recipes are left out: huge ratios, but almost nobody takes them as payment.</p>
    </div>
  );
}

const PlanSelect = ({ value, onChange, label }: { value: Plan; onChange: (p: Plan) => void; label: string }) => (
  <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
    {label}
    <select value={value} onChange={(e) => onChange(e.target.value as Plan)} className="h-8 rounded-md border bg-background px-2 text-sm text-foreground">
      <option value="member">Member</option>
      <option value="free">Free</option>
    </select>
  </label>
);

interface Way { label: string; sellerTax: number; buyerTax: number }

/** Market sale vs trade for gold vs trade paid in DSS / membership packs. */
export function MarketTradeCalc() {
  const { data } = useMarketData();
  const [priceIn, setPriceIn] = useState('20m');
  const [vendorIn, setVendorIn] = useState('2.5m');
  const [seller, setSeller] = useState<Plan>('member');
  const [buyer, setBuyer] = useState<Plan>('member');
  const [ownAlts, setOwnAlts] = useState(false);

  const price = parseGold(priceIn);
  const vendor = vendorIn.trim() === '' || vendorIn.trim() === '0' ? 0 : parseGold(vendorIn);

  const ways = useMemo<Way[] | null>(() => {
    if (!price || vendor === null) return null;
    const out: Way[] = [{ label: 'Sell on the market', sellerTax: price - marketNet(price, seller), buyerTax: 0 }];
    const forGold = tradeCost(price, vendor, seller, buyer, ownAlts);
    out.push({ label: `Trade for ${g(price)} gold`, sellerTax: forGold.itemSide, buyerTax: forGold.goldSide });
    for (const c of data?.currencies ?? []) {
      // Buyer pays with n items of the same market value: tax on their vendor value only.
      const n = price / c.price;
      out.push({
        label: `Trade for ${n < 10 ? n.toFixed(1) : Math.round(n)}× ${c.name}`,
        sellerTax: forGold.itemSide,
        buyerTax: tradeCost(0, n * c.vendor, buyer, buyer, ownAlts).itemSide,
      });
    }
    return out;
  }, [price, vendor, seller, buyer, ownAlts, data]);

  const best = ways ? Math.min(...ways.map((w) => w.sellerTax + w.buyerTax)) : 0;
  const marketTax = ways?.[0].sellerTax ?? 0;

  return (
    <div className="mt-2 space-y-3 rounded-xl border p-4">
      <div className="text-sm font-semibold">Calculator: what does moving this item cost?</div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-muted-foreground">
          Market value
          <Input value={priceIn} onChange={(e) => setPriceIn(e.target.value)} className={`mt-1 h-8 w-28 ${price ? '' : 'border-red-500'}`} />
        </label>
        <label className="text-xs text-muted-foreground">
          Vendor value
          <Input value={vendorIn} onChange={(e) => setVendorIn(e.target.value)} className={`mt-1 h-8 w-28 ${vendor === null ? 'border-red-500' : ''}`} />
        </label>
        <PlanSelect label="Seller" value={seller} onChange={setSeller} />
        <PlanSelect label="Buyer" value={buyer} onChange={setBuyer} />
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={ownAlts} onChange={(e) => setOwnAlts(e.target.checked)} /> Own alts (House Ledger)
        </label>
      </div>
      <p className="text-[11px] text-muted-foreground">Vendor value = the sell-to-vendor price when you inspect the item. Accepts 500k, 16.5m, 2,500.</p>
      {ways && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th className="py-1.5 pr-3 text-left font-medium" />
                <th className="py-1.5 pr-3 text-right font-medium">Seller pays</th>
                <th className="py-1.5 pr-3 text-right font-medium">Buyer pays</th>
                <th className="py-1.5 pr-3 text-right font-medium">Total tax</th>
                <th className="py-1.5 text-right font-medium">vs market</th>
              </tr>
            </thead>
            <tbody>
              {ways.map((w, i) => {
                const total = w.sellerTax + w.buyerTax;
                return (
                  <tr key={w.label} className={`border-b last:border-0 ${total === best ? 'bg-green-500/10' : ''}`}>
                    <td className="py-1.5 pr-3 font-medium">{w.label}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{g(w.sellerTax)}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{g(w.buyerTax)}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums font-semibold">{g(total)}</td>
                    <td className={`py-1.5 text-right tabular-nums ${i === 0 ? 'text-muted-foreground' : total < marketTax ? 'text-green-600 dark:text-green-400' : 'text-orange-600 dark:text-orange-400'}`}>
                      {i === 0 ? '—' : `${total < marketTax ? '−' : '+'}${g(Math.abs(marketTax - total))}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Both sides give the same market value in every row, so trading risk stays low. Paid in items, the seller ends up with DSS / packs instead of gold:
            best when they would buy those anyway.
          </p>
        </div>
      )}
    </div>
  );
}
