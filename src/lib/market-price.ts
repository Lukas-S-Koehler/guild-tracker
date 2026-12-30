/**
 * Market price estimate from /v1/item/{id}/market-history.
 *
 * `latest_sold` is only the last handful of sales (any age, can include upgraded tiers), so on its own
 * it's noisy: one panic sale or one upgraded copy moves the price. `history_data` has one row per day
 * (average_price, total_sold) and is the better base. Estimate:
 *
 *   1. Samples = history days in the window (price = day average, weight = units sold)
 *      + base-tier sales newer than the last history day (the not-yet-aggregated "today").
 *   2. Weight × recency decay (half-life HALF_LIFE_DAYS), so last week counts more than last month.
 *   3. Drop outliers: > OUTLIER_FACTOR× above/below the weighted median (gear with upgraded sales:
 *      the base-tier sales median, since history mixes all tiers).
 *   4. Weighted mean of what's left.
 *   Window grows 7 → 14 → 30 → 90 days until MIN_UNITS units and MIN_DAYS days of trades are in it.
 *
 * Nothing in 90 days → weighted median of latest_sold → last history average ever → caller's fallback.
 * Pure: no I/O, so it can be unit-tested and reused (price sync, guides).
 */

export interface MarketHistoryDay { date: string; average_price: number; total_sold: number }
export interface MarketSaleRow { price_per_item: number; quantity: number; tier?: number; sold_at: string }

export interface MarketEstimate {
  price: number;
  /** history = daily averages (+ today's sales), sales = latest_sold only, stale = last history day > 90 days old. */
  basis: 'history' | 'sales' | 'stale' | 'none';
  /** Units traded inside the window used (after outlier removal). */
  units: number;
  /** Trading days inside the window used. */
  days: number;
  /** Window used in days (0 = no window). */
  windowDays: number;
}

const WINDOWS = [7, 14, 30, 90] as const;
const MIN_UNITS = 10;
const MIN_DAYS = 3;
const HALF_LIFE_DAYS = 4;
const OUTLIER_FACTOR = 3;
const DAY_MS = 86_400_000;
/** Items start at tier 1 (base); higher = upgraded copy (Sting sold at t30 for 35M). The tier query param is ignored. */
const BASE_SALE_TIER = 1;

interface Sample { price: number; weight: number; units: number; day: string; fromHistory: boolean }

function weightedMedian(samples: Array<{ price: number; weight: number }>): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a.price - b.price);
  const total = sorted.reduce((s, x) => s + x.weight, 0);
  if (total <= 0) return sorted[Math.floor(sorted.length / 2)].price;
  let acc = 0;
  for (const s of sorted) {
    acc += s.weight;
    if (acc >= total / 2) return s.price;
  }
  return sorted[sorted.length - 1].price;
}

const decay = (ageDays: number) => Math.pow(0.5, Math.max(0, ageDays) / HALF_LIFE_DAYS);

export function estimateMarketPrice(
  history: MarketHistoryDay[] | undefined,
  sales: MarketSaleRow[] | undefined,
  opts: { now?: Date } = {},
): MarketEstimate {
  const now = (opts.now ?? new Date()).getTime();

  const days = (history ?? [])
    .filter((d) => d.average_price > 0 && d.total_sold > 0 && !Number.isNaN(Date.parse(d.date)))
    .map((d) => ({ ...d, t: Date.parse(d.date) }));
  const lastDayT = days.reduce((m, d) => Math.max(m, d.t), 0);

  const baseSales = (sales ?? [])
    .filter((s) => s.price_per_item > 0 && (s.tier ?? BASE_SALE_TIER) <= BASE_SALE_TIER && !Number.isNaN(Date.parse(s.sold_at)))
    .map((s) => ({ ...s, t: Date.parse(s.sold_at), qty: Math.max(1, s.quantity ?? 1) }));
  // Only sales after the last aggregated day; older ones are already inside history averages.
  const freshSales = baseSales.filter((s) => s.t >= lastDayT + DAY_MS);
  // The tier query param is ignored, so for gear history_data mixes base and upgraded copies.
  // When latest_sold shows upgraded sales, judge history days against the base-tier sales median instead.
  const hasUpgraded = (sales ?? []).some((s) => (s.tier ?? BASE_SALE_TIER) > BASE_SALE_TIER);
  const baseRef = hasUpgraded && baseSales.length > 0
    ? weightedMedian(baseSales.map((s) => ({ price: s.price_per_item, weight: s.qty })))
    : 0;

  const samplesIn = (windowDays: number): Sample[] => {
    const from = now - windowDays * DAY_MS;
    const out: Sample[] = [];
    for (const d of days) {
      if (d.t < from) continue;
      const age = (now - d.t) / DAY_MS;
      out.push({ price: d.average_price, units: d.total_sold, weight: d.total_sold * decay(age), day: d.date.slice(0, 10), fromHistory: true });
    }
    for (const s of freshSales) {
      if (s.t < from) continue;
      const age = (now - s.t) / DAY_MS;
      out.push({ price: s.price_per_item, units: s.qty, weight: s.qty * decay(age), day: s.sold_at.slice(0, 10), fromHistory: false });
    }
    return out;
  };

  for (const windowDays of WINDOWS) {
    const raw = samplesIn(windowDays);
    if (raw.length === 0) continue;
    const mid = baseRef || weightedMedian(raw);
    const kept = raw.filter((s) => s.price <= mid * OUTLIER_FACTOR && s.price >= mid / OUTLIER_FACTOR);
    const units = kept.reduce((n, s) => n + s.units, 0);
    const tradingDays = new Set(kept.map((s) => s.day)).size;
    const isLast = windowDays === WINDOWS[WINDOWS.length - 1];
    if (!isLast && (units < MIN_UNITS || tradingDays < MIN_DAYS)) continue;
    const w = kept.reduce((n, s) => n + s.weight, 0);
    if (w <= 0) continue;
    const price = Math.round(kept.reduce((n, s) => n + s.price * s.weight, 0) / w);
    return { price, basis: kept.some((s) => s.fromHistory) ? 'history' : 'sales', units, days: tradingDays, windowDays };
  }

  if (baseSales.length > 0) {
    const price = Math.round(weightedMedian(baseSales.map((s) => ({ price: s.price_per_item, weight: s.qty }))));
    return { price, basis: 'sales', units: baseSales.reduce((n, s) => n + s.qty, 0), days: new Set(baseSales.map((s) => s.sold_at.slice(0, 10))).size, windowDays: 0 };
  }

  if (days.length > 0) {
    const last = days.reduce((a, b) => (b.t > a.t ? b : a));
    return { price: last.average_price, basis: 'stale', units: last.total_sold, days: 1, windowDays: 0 };
  }

  return { price: 0, basis: 'none', units: 0, days: 0, windowDays: 0 };
}

/**
 * Merge several market-history responses (e.g. type=listings and type=orders) into one:
 * same-day history rows combine as a volume-weighted average, sales are concatenated.
 */
export function mergeMarketHistory(
  responses: Array<{ history_data?: MarketHistoryDay[]; latest_sold?: MarketSaleRow[] } | null | undefined>,
): { history: MarketHistoryDay[]; sales: MarketSaleRow[] } {
  const byDay = new Map<string, { gold: number; units: number; date: string }>();
  const sales: MarketSaleRow[] = [];
  for (const r of responses) {
    if (!r) continue;
    for (const d of r.history_data ?? []) {
      if (!(d.average_price > 0) || !(d.total_sold > 0)) continue;
      const key = d.date.slice(0, 10);
      const cur = byDay.get(key) ?? { gold: 0, units: 0, date: d.date };
      cur.gold += d.average_price * d.total_sold;
      cur.units += d.total_sold;
      byDay.set(key, cur);
    }
    sales.push(...(r.latest_sold ?? []));
  }
  const history = Array.from(byDay.values())
    .map((v) => ({ date: v.date, average_price: Math.round(v.gold / v.units), total_sold: v.units }))
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  return { history, sales };
}
