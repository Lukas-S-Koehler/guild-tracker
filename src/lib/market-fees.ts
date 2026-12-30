/**
 * Market, trade and auction fees + membership perks (in game, Membership page 2026-12-28).
 *
 * - Market: seller pays a % of the sale price.
 * - Trade (player ↔ player, own alts too): each side pays a flat 10 g + a % of what it puts in.
 *   Items count at their **vendor (base) value**, gold at face value. So an item worth 500k on the
 *   market but 50k at the vendor costs the giver only 5k tax (member). The side paying gold pays
 *   the % on that gold too. House Ledger: −2% on trades between your own characters.
 * - Auction: seller pays a % of the final bid.
 */

export type Plan = 'free' | 'member';

export const FEES = {
  free: { market: 0.15, trade: 0.13, auction: 0.12 },
  member: { market: 0.12, trade: 0.10, auction: 0.08 },
} as const;

/** Flat gold each side pays per trade. */
export const TRADE_FLAT_FEE = 10;
/** House Ledger: trade tax cut on own-alt trades (percentage points). */
export const HOUSE_LEDGER_ALT_CUT = 0.02;

/** Membership item on the market (one item = 30 days). Its untradable twin can't be sold. */
export const MEMBERSHIP_ITEM = '30 Days Membership Pack';
export const MEMBERSHIP_DAYS = 30;
export const MEMBERSHIP_USD = 6.99;

/** "16.5m", "300k", "2,500" → gold. null = not a positive number. */
export function parseGold(s: string): number | null {
  const m = s.trim().toLowerCase().replace(/[, _]/g, '').match(/^(\d+(?:\.\d+)?)([km]?)$/);
  if (!m) return null;
  const n = Number(m[1]) * (m[2] === 'm' ? 1e6 : m[2] === 'k' ? 1e3 : 1);
  return n > 0 ? Math.round(n) : null;
}

/**
 * Items people use as trade currency instead of gold: everyone needs them, they sell fast, and their
 * market value is many times their vendor value (trade tax counts vendor value). Live prices in /guide/market.
 */
export const TRADE_CURRENCIES = ['Dragon Soulstone', MEMBERSHIP_ITEM] as const;

/** Trade tax per 1 gold of market value moved with an item (member, or free). */
export const taxPerGold = (market: number, vendor: number, plan: Plan = 'member') =>
  market > 0 ? (vendor / market) * FEES[plan].trade : FEES[plan].trade;

// ─── Vendor + Bartering ───
// The API's vendor_price is the BASE vendor value. Bartering adds 0.2% of base per level (max +20% at
// level 100) to what the vendor pays YOU. Trade tax always uses the base value, never the bartered one.
// Same formula as the Dungeon Tracker (calculateEffectiveVendorPrice).

export const BARTER_PER_LEVEL = 0.002;
export const BARTER_MAX_LEVEL = 100;

/** What the vendor pays at a Bartering level (base = API vendor_price). */
export function barterVendorPrice(base: number, barterLevel = 0): number {
  const lvl = Math.min(Math.max(0, barterLevel), BARTER_MAX_LEVEL);
  return base + Math.round(base * lvl * BARTER_PER_LEVEL);
}

/**
 * Best gold from selling one item: market after tax vs vendor with Bartering.
 * `market` null/0 = no market (untradable or never sold) → vendor only. For gold/hour maths.
 */
export function bestSellValue(market: number | null | undefined, vendorBase: number | null | undefined, opts: { barterLevel?: number; plan?: Plan } = {}) {
  const vendor = vendorBase ? barterVendorPrice(vendorBase, opts.barterLevel) : 0;
  const net = market ? marketNet(market, opts.plan ?? 'member') : 0;
  return net > vendor ? { gold: net, via: 'market' as const } : { gold: vendor, via: 'vendor' as const };
}

/** Gold the seller keeps after market tax. */
export const marketNet = (price: number, plan: Plan) => price * (1 - FEES[plan].market);

/**
 * Trade where one side gives an item and the other pays gold.
 * Item giver (seller) pays tax on the item's vendor value, gold payer (buyer) on the gold.
 */
export function tradeCost(gold: number, vendorValue: number, seller: Plan, buyer: Plan = seller, ownAlts = false) {
  const cut = ownAlts ? HOUSE_LEDGER_ALT_CUT : 0;
  const itemSide = TRADE_FLAT_FEE + vendorValue * Math.max(0, FEES[seller].trade - cut);
  const goldSide = TRADE_FLAT_FEE + gold * Math.max(0, FEES[buyer].trade - cut);
  return { itemSide, goldSide, total: itemSide + goldSide };
}

/** Membership perks, Free vs Member (in-game comparison table). */
export const MEMBERSHIP_PERKS: { group: string; rows: [perk: string, free: string, member: string][] }[] = [
  {
    group: 'Idle time',
    rows: [
      ['Main character', '6h', '8h'],
      ['Alt character', '4h', '6h'],
      ['Market-locked classes', '6h', '8h'],
    ],
  },
  {
    group: 'Market & economy',
    rows: [
      ['Market tax', '15%', '12%'],
      ['Trade tax', '13%', '10%'],
      ['Auction tax', '12%', '8%'],
      ['Market listings / orders', '10 / 10', '25 / 25'],
      ['Village exchange rate', '1350 VR = 1 g', '1150 VR = 1 g'],
      ['Mailbox discount', '—', '30%'],
      ['Item loan fee discount', '—', '12%'],
    ],
  },
  {
    group: 'Progression',
    rows: [
      ['Primary skill EXP', '—', '+15% (not Village Mastery)'],
      ['Efficiency', '—', '+10%'],
      ['Power Hunt cooldown', '12h', '10h'],
      ['Ascension points', '8, +1 / 12h', '10, +1 / 6h'],
      ['Campaign tasks', '5', '7'],
      ['House component expiry', '60 days', '90 days'],
      ['Slayer shards', 'standard', '+10%'],
      ['Slayer contract auto-renewal', '—', '5 renewals'],
    ],
  },
  {
    group: 'Rewards',
    rows: [
      ['Daily reward Magic Find', '5%', '10%'],
      ['Improved / auto-claimed daily rewards', '—', '✓'],
      ['Tokens', '—', '200 on sign-up + 100 on the 15th monthly'],
    ],
  },
  {
    group: 'Storage',
    rows: [
      ['Inventory slots', '35', '42'],
      ['Pet slots', '14', '21'],
      ['Max house slots', '10', '16'],
      ['Pet groups', '5', '10'],
      ['Active goals', '10', '25'],
      ['Friend slots', '25', '50'],
      ['Pending guidance scrolls', '1', '3'],
    ],
  },
];
