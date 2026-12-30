// Market & trading deep dive (/guide/market) text (web + Discord). Live parts (membership price,
// trade calculator) are web extras in src/components/guide/MarketGuide.tsx.
// Numbers come from src/lib/market-fees.ts. Types are imported type-only (game-guide.ts imports this file).

import type { GuideSection } from '@/lib/game-guide';
import {
  FEES, HOUSE_LEDGER_ALT_CUT, MEMBERSHIP_DAYS, MEMBERSHIP_ITEM, MEMBERSHIP_PERKS, MEMBERSHIP_USD, TRADE_CURRENCIES, TRADE_FLAT_FEE,
  BARTER_MAX_LEVEL, BARTER_PER_LEVEL,
} from '@/lib/market-fees';

const pct = (x: number) => `${Math.round(x * 100)}%`;
const F = FEES.free;
const M = FEES.member;

/** Example used in the text: an item worth 500k on the market with a 50k vendor value (like a DSS). */
const EX_PRICE = 500_000;
const EX_VENDOR = 50_000;
const k = (n: number) => `${Math.round(n / 1000)}k`;
const CURRENCIES = TRADE_CURRENCIES.join(' and ');

export const MARKET_SECTIONS: GuideSection[] = [
  {
    id: 'market-membership',
    webExtra: 'market-membership',
    emoji: '👑',
    title: 'Membership — Buy It With Gold',
    blurb: 'Best first purchase in the game. No real money needed.',
    blocks: [
      {
        type: 'p',
        text: `**What it is:** one **${MEMBERSHIP_ITEM}** = ${MEMBERSHIP_DAYS} days of membership for your whole account. **Where:** buy it with gold on the market, or for US$${MEMBERSHIP_USD} in the shop. Untradable packs (shop, tokens, rewards) work the same but can't be sold.`,
      },
      {
        type: 'list',
        items: [
          '**More gold every day**: +10% efficiency and +15% primary skill EXP on every character.',
          '**Longer idle**: main 8h instead of 6h, alts 6h instead of 4h.',
          `**Lower taxes**: market ${pct(F.market)} → **${pct(M.market)}**, trade ${pct(F.trade)} → **${pct(M.trade)}**, auction ${pct(F.auction)} → **${pct(M.auction)}**.`,
          '**More room**: 42 inventory slots, 21 pet slots, 25 market listings and orders.',
        ],
      },
      {
        type: 'callout',
        tone: 'tip',
        title: 'Verdict',
        text: 'Playing daily? Buy it from day 1. The card above shows today\'s price and checks whether it pays for itself with your numbers.',
      },
      {
        type: 'fold',
        title: 'Every perk: Free vs Member',
        blocks: MEMBERSHIP_PERKS.map((g) => ({ type: 'table' as const, head: [g.group, 'Free', 'Member'], rows: g.rows.map((r) => [...r]) })),
      },
    ],
  },
  {
    id: 'market-taxes',
    emoji: '🧾',
    title: 'Taxes — Market, Trade, Auction',
    blurb: 'Who pays what.',
    blocks: [
      {
        type: 'table',
        head: ['', 'Free', 'Member', 'Who pays, on what'],
        rows: [
          ['Market', pct(F.market), pct(M.market), 'Seller, on the sale price'],
          ['Buy order', pct(F.market), pct(M.market), 'Buyer, on the order total (+ duration fee, not refunded)'],
          ['Trade', `${TRADE_FLAT_FEE} g + ${pct(F.trade)}`, `${TRADE_FLAT_FEE} g + ${pct(M.trade)}`, 'Each side, on what IT adds: items at BASE vendor value, gold in full'],
          ['Auction', pct(F.auction), pct(M.auction), 'Seller, on the final bid'],
        ],
      },
      {
        type: 'p',
        text: `The trade line is the interesting one. A ${k(EX_PRICE)} item with a ${k(EX_VENDOR)} vendor value costs its giver **${k(EX_VENDOR * M.trade)}** in a trade, against ${k(EX_PRICE * M.market)} on the market. But gold has no discount: whoever adds ${k(EX_PRICE)} gold pays ${k(EX_PRICE * M.trade)}. **Base** vendor value = the item's vendor price without Bartering (Bartering only raises what the vendor pays you, up to +${pct(BARTER_PER_LEVEL * BARTER_MAX_LEVEL)} at level ${BARTER_MAX_LEVEL}).`,
      },
    ],
  },
  {
    id: 'market-trading',
    webExtra: 'market-trade-items',
    emoji: '🤝',
    title: 'Trading — Pay With DSS or Membership, Not Gold',
    blurb: 'How players move big value for a fraction of the tax.',
    blocks: [
      {
        type: 'list',
        ordered: true,
        items: [
          '**Gold is the expensive part.** It is taxed in full, so a big gold payment costs almost as much as the market.',
          `**Pay with items instead.** Items are taxed at vendor value. The ones worth many times their vendor value cost almost nothing to hand over.`,
          `**Use what everyone wants: ${CURRENCIES}.** Every player needs them, they sell fast, and their market value is ~6–8× their vendor value. That is why they are the common trade currency.`,
          '**Keep both sides equal in market value.** The trading risk system (next section) checks this, not vendor value.',
        ],
      },
      {
        type: 'callout',
        tone: 'info',
        title: 'Example (member)',
        text: 'Buying a 20M mythic with a 2.5M vendor value. Market: seller pays 2.4M. Trade for 20M gold: seller 250k + buyer 2M. Trade for ~54 Dragon Soulstones (DSS at 370k, vendor 50k): seller 250k + buyer ~270k. The calculator below runs your own numbers.',
      },
      {
        type: 'p',
        text: 'This is also why rare mythics and recipes show few or no market sales: they change hands in trades. Our tools then use a **manual price** set by Dream staff, and only fall back to the **vendor price ⚠** (the lowest possible value) when there is none.',
      },
    ],
  },
  {
    id: 'market-risk',
    emoji: '⚖️',
    title: 'Trading Risk — Keep Trades Even',
    blurb: 'The game blocks one-sided trades. What counts and how to stay clear.',
    blocks: [
      {
        type: 'list',
        items: [
          '**Each trade gets a risk level**: None, Minimal, Low, Medium (High only for accounts staff flagged by hand). The higher it is, the closer both sides must be in value. The trade window\'s **Risk Analysis** tells you how much to add.',
          '**Value = estimated market value**, from recent market sales *and* trades, refreshed overnight. Not the vendor value, not the asking price. Rarely traded items have shaky estimates.',
          '**One-sided trades add up.** Every gift or lopsided deal leaves a gap. Gaps count between the two of you in full, plus some of what the giver has been giving and the receiver has been receiving from others recently. All characters of an account share one history.',
          '**Paying back clears it**: give back to the same player (any of their characters). Gaps also fade with time.',
          '**The market checks it too**: with recent one-sided trades, your lowest allowed sell price can go up and listings outside it are pulled.',
          '**Small trades** get a little leeway, until you make many of them quickly.',
          '**Your own alts are exempt**: trades between characters on the same account have no risk and add no history.',
        ],
      },
      {
        type: 'callout',
        tone: 'warn',
        text: 'Don\'t try to "gift" value across accounts or sell far under value: the risk level climbs and the game asks for more. Staff can flag an account as high risk: near-equal trades only, no auctions, giveaways or payments.',
      },
    ],
  },
  {
    id: 'market-calc',
    webExtra: 'market-trade-calc',
    emoji: '🧮',
    title: 'Calculator — Market vs Trade',
    blurb: 'Tax for selling on the market, trading for gold, or trading for DSS / membership packs.',
    blocks: [
      {
        type: 'p',
        text: `Enter the item\'s market value and vendor value. Rule of thumb (members): a gold trade only beats the market when the vendor value is under ~${pct((M.market - M.trade) / M.trade)} of the price. Paying with ${CURRENCIES} beats both almost always.`,
      },
    ],
  },
  {
    id: 'market-tips',
    emoji: '📈',
    title: 'Market Tips',
    blurb: 'Small habits that add up.',
    blocks: [
      {
        type: 'list',
        items: [
          `**Buy orders** cost the buyer ${pct(M.market)} (${pct(F.market)} free) of the order up front, not refunded if it expires. Worth it for items you want cheap and can wait for.`,
          `**Market or vendor?** On the market you keep price × ${1 - M.market} (member). The vendor pays base value +${BARTER_PER_LEVEL * 100}% per Bartering level (+${pct(BARTER_PER_LEVEL * BARTER_MAX_LEVEL)} at ${BARTER_MAX_LEVEL}), no tax. For cheap bulk items the vendor often wins.`,
          `**Auctions** cost the seller ${pct(M.auction)} (member): cheaper than the market for one-off rare items, if enough people bid.`,
          `**Own alts**: move items with trades (no risk, −${pct(HOUSE_LEDGER_ALT_CUT)} with the House Ledger). Alts need total level 150 to trade or use the market.`,
          '**Mailbox**: members get 30% off sending items by mail.',
        ],
      },
    ],
  },
];
