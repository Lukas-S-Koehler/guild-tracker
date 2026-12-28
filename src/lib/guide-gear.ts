// Gear deep dive (/guide/gear) text (web + Discord). Live tables (prices, requirements vs your
// character, value in your build) are web extras in src/components/guide/GearGuide.tsx, built on
// src/lib/gear-guide.ts. Types are imported type-only (game-guide.ts imports this file).

import type { GuideSection } from '@/lib/game-guide';
import { BASE_CRIT_CHANCE, STAT_MULTIPLIER } from '@/lib/combat/character-stats';
import { UPGRADE_WORTHY_RANK } from '@/lib/gear-guide';

export const GEAR_SECTIONS: GuideSection[] = [
  {
    id: 'gear-overview',
    webExtra: 'gear-overview',
    emoji: '🛡️',
    title: 'Overview — Best in Slot',
    blurb: 'How gear works, and the best item per slot for your character.',
    blocks: [
      {
        type: 'list',
        items: [
          '**9 slots**: 2 hands (sword, dagger, bow, shield), helmet, chestplate, gauntlets, greaves, boots.',
          '**Requirements**: every item needs a **combat level** plus one stat: swords and daggers **Strength**, bows **Dexterity**, shields and armour **Defence**.',
          '**Grades** low → high: Standard, Refined, Premium, Epic, **Legendary**, **Mythic**. Below Legendary is only a stepping stone; skip it as soon as you can.',
          '**Tiers**: each upgrade adds the item\'s tier stats. Legendary items go to T12–T16, Mythic up to T35. Mythic upgrades also eat a **Dragon Soulstone** every tier.',
          `**Your own stats count too**: each Strength / Defence / Speed / Dexterity level = +${STAT_MULTIPLIER} AP / Prot / Agi / Acc. Everyone starts at ${BASE_CRIT_CHANCE}% crit chance.`,
        ],
      },
      {
        type: 'callout',
        tone: 'tip',
        text: 'On the web page: pick your character (from [/combat](/combat)) to see every requirement in green / red and what each item adds to **your** build.',
      },
    ],
  },
  {
    id: 'gear-hands',
    webExtra: 'gear-hands',
    emoji: '⚔️',
    title: 'Weapons — Hand Setups',
    blurb: 'Bow, sword + shield or two daggers: what each is good at.',
    blocks: [
      {
        type: 'list',
        items: [
          '🏹 **Bow** (two-handed): one item to buy and upgrade, so the cheapest way to get strong. Doubles as your **hunting bow** (hunt efficiency). Good enough when your pet and combat levels carry you. Even an un-upgraded mythic bow (e.g. Bloodmoon Bow, CL 91) works.',
          '🗡️🛡️ **Sword + Shield**: highest crit damage of all weapons, and the shield adds Protection, Agility and Accuracy. At T1 it hits the same breakpoints as the bow or better, and it is **the tankiest** setup at every tier. The safe pick for long fights and assaults.',
          '🔪🔪 **2 Daggers**: two weapons that **both upgrade**, so AP grows twice as fast per tier (+3 AP on each dagger). Even with the others at T1, **fully upgraded daggers kill fastest** (one hit fewer at many enemy levels). Costs two items and two sets of upgrades.',
          '🔪🛡️ **Dagger + Shield**: legal, but one dagger is about half a sword. Don\'t.',
        ],
      },
      {
        type: 'callout',
        tone: 'info',
        title: 'Rule of thumb',
        text: 'Start with a bow (cheap, hunts too). Sword + shield when you need to survive harder enemies. 2 daggers once you can upgrade both: that is the kill-speed endgame.',
      },
    ],
  },
  {
    id: 'gear-stats',
    webExtra: 'gear-weights',
    emoji: '📊',
    title: 'What Stats Are Worth',
    blurb: 'Same formulas as /combat: which stat helps you most right now.',
    blocks: [
      {
        type: 'list',
        items: [
          '**Attack Power**: damage per hit. Strong, but each point gives a bit less as you stack it.',
          '**Accuracy**: your hit chance. Worth more against higher-level enemies, where you miss more.',
          '**Crit damage**: added on crits only, so it is worth **crit chance × crit damage**. More crit chance makes every crit damage point better (and the other way round).',
          '**Protection**: lowers the damage of each enemy hit.',
          '**Agility**: lowers the enemy\'s hit chance (never below 10%). Also your pets\' main hunting stat.',
        ],
      },
      {
        type: 'p',
        text: 'Kill speed moves in **breakpoints**: what counts is how many hits a kill takes (2 hits = the 3 s floor, 3 hits ≈ 4.5 s, 4 ≈ 6.2 s). A bit more damage does nothing until it saves a whole hit, so the web page averages over a whole zone or level range. Protection and Agility let you fight harder enemies longer without healing.',
      },
    ],
  },
  {
    id: 'gear-slots',
    webExtra: 'gear-slots',
    emoji: '🎒',
    title: 'Every Item by Slot',
    blurb: 'Stats, requirements, price and value per gold for every item.',
    blocks: [
      {
        type: 'p',
        text: 'The web page shows every slot as a ladder in unlock order with a "you are here" marker, then the items around your level: what you wear, the best you can wear now, and the next unlocks with exactly what you are missing. Every item has requirements, stats at a realistic tier, what it adds to your build, price, upgrade cost and gold per 1%.',
      },
    ],
  },
  {
    id: 'gear-upgrades',
    webExtra: 'gear-upgrades',
    emoji: '⬆️',
    title: 'Upgrading',
    blurb: 'Stones, Dragon Soulstones and when an upgrade is worth it.',
    blocks: [
      {
        type: 'list',
        items: [
          'Each slot has its own upgrade stone (weapons share **Weapon Upgrade Stones**). The amount per tier grows with grade.',
          '**Mythic** upgrades cost a **Dragon Soulstone** per tier on top. DSS come from the shard shop or the market; see [Shards](/shards).',
          `Only upgrade the best few of a slot: **BiS 1–${UPGRADE_WORTHY_RANK.MYTHIC} Mythic** and **BiS 1–${UPGRADE_WORTHY_RANK.LEGENDARY} Legendary** (best = highest combat requirement). Anything lower you will replace, and DSS don't come back.`,
          'Each item has its own **tier cap**: BiS 1 Mythic goes to T35, lower Mythics stop earlier (T30, T28 …), Legendaries at T12–T16.',
          '2 daggers = two items to upgrade. Count the second set of stones and DSS before you commit.',
        ],
      },
    ],
  },
  {
    id: 'gear-tips',
    emoji: '💡',
    title: 'General Tips',
    blurb: 'Short rules that save gold.',
    blocks: [
      {
        type: 'list',
        items: [
          '**Check requirements before buying**: an item you can\'t wear yet is dead gold. Combat level and the slot\'s stat both have to be met.',
          '**Market prices jump**: upgraded copies sell for much more, so a "price" can be an upgraded sale. Check the tier on the listing.',
          '**Your pet is gear too**: a good combat pet (mastery + evolution boost it) often beats a gear upgrade per gold. See [Pets](/guide/pets).',
          '**Potions and guild boosts stack on top**: plan gear for normal days, use potions for pushes and assaults.',
          '**Try before you buy**: put the item in the [/combat](/combat) Sandbox to see hits-to-kill against your real targets.',
        ],
      },
    ],
  },
];
