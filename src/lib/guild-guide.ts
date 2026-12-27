// Guild guide content: what a guild offers and how Dream members get the most out of it.
// Same block format as src/lib/game-guide.ts (web page + Discord copy). Game facts: docs/game-knowledge.md → Guilds.
// Numbers come from code constants where we have them; keep wiki-only numbers marked as such in the doc.

import type { GuideSection } from '@/lib/game-guide';
import { CONQUEST_SEASON_DAYS, GUILD_QUEST_SHARDS, SLAYER_CONTRACTS_PER_DAY } from '@/lib/shards';

const gq = GUILD_QUEST_SHARDS;
const gqMax = (n: number) => Math.floor(n * (1 + gq.maxMasteryBonus));

export const GUILD_GUIDE_SECTIONS: GuideSection[] = [
  {
    id: 'overview',
    emoji: '🏰',
    title: 'What a Guild Gives You — Overview',
    blurb: 'Most of these only work while you are in a guild. Solo players miss all of it.',
    blocks: [
      {
        type: 'table',
        head: ['Feature', 'What you get', 'Needs'],
        rows: [
          ['Raids', 'Guild EXP, Guild Mastery, loot', 'Show up at raid time'],
          ['Challenges', 'Marks for the guild, mastery for you', 'Donate items'],
          ['Guild quests', `Shards for **every** member (${gq.common}–${gq.epic}/quest)`, 'Deposit items to the stockpile'],
          ['Energizing Pool', 'Up to +15% EXP / +12% magic find for 3h', 'Guild L70, marks, your Guild Mastery'],
          ['Armoury', '3h combat boosts', 'Guild L60, marks'],
          ['Teleportation Beacon', 'Cheap or free teleport to the hall', 'Guild L60, your Guild Mastery'],
          ['Guild slayer', 'Shards for every eligible member', 'Guild L50 + 8 members'],
          ['Conquest', 'Zone boosts + shard boards', 'Assault guild (Conquest Banner)'],
          ['People', 'Advice, trades, league parties, eggs', 'Talk in Discord'],
        ],
      },
      {
        type: 'p',
        text: 'During an **assault**, battling in the assaulted zone also sends **5%** of your EXP to guild EXP, 5% to conquest EXP and 5% to your own **Guild Mastery**, on top of your normal EXP. Outside the assault window there is no such split.',
      },
    ],
  },
  {
    id: 'daily',
    emoji: '📅',
    title: 'Your Daily — What Counts and What Matters Most',
    blurb: 'Every Dream guild has a daily gold requirement (see the Game guide for each guild).',
    blocks: [
      {
        type: 'p',
        text: 'We value what you hand in at market price. Two things count toward your daily:',
      },
      {
        type: 'list',
        ordered: true,
        items: [
          '**Challenge donations** — main priority. Challenges are where the guild earns most of its **marks**, and marks pay for pools, armoury boosts and assaults.',
          '**Stockpile deposits** — the way to help with **guild quests**. Deposit the quest items to the stockpile and a leader fills the quest from it. Also hall materials and the Invaders weekly stockpile.',
        ],
      },
      {
        type: 'callout',
        tone: 'tip',
        title: 'Simple rule',
        text: 'Open challenge? Fill that first. Then deposit guild quest items to the **stockpile**. Handing them in to the quest yourself does **not** count for your daily (unless your guild says otherwise).',
      },
      {
        type: 'p',
        text: '-# Why: a quest gives the guild fewer marks than challenges, and leaders can time quest hand-ins from the stockpile. Using stockpile items never counts as anyone\'s activity. Overflow above the daily goes to your bank.',
      },
    ],
  },
  {
    id: 'challenges',
    emoji: '🎯',
    title: 'Guild Challenges',
    blurb: 'Item requests that run 24h each. The guild\'s main marks engine.',
    blocks: [
      {
        type: 'list',
        items: [
          'Up to **5 a day** at guild L1, **10** at L100. Officers can refresh a challenge for 4 marks.',
          'Each finished challenge ≈ **1 mark** for the guild. Contributors get Guild Mastery EXP.',
          'Leaders track open challenges in the Challenges tool; ask in Discord which ones need you.',
        ],
      },
    ],
  },
  {
    id: 'quests',
    emoji: '📜',
    title: 'Guild Quests',
    blurb: 'One quest a day. The best part: everyone gets shards, even without contributing.',
    blocks: [
      {
        type: 'table',
        head: ['Rarity', 'Shards per member', 'With max mastery', 'Guild marks at 100%'],
        rows: [
          ['Common', `${gq.common}`, `${gqMax(gq.common)}`, '1'],
          ['Uncommon', `${gq.uncommon}`, `${gqMax(gq.uncommon)}`, '2'],
          ['Rare', `${gq.rare}`, `${gqMax(gq.rare)}`, '4'],
          ['Epic', `${gq.epic}`, `${gqMax(gq.epic)}`, '6'],
        ],
      },
      {
        type: 'list',
        items: [
          'Shards pay out at **10 / 20 / 40 / 70 / 100%**, so even an unfinished quest pays something. Guild EXP and marks only pay at **100%**.',
          'The shard number on the quest panel is the **guild total**, not yours.',
          'Help by **depositing** the quest items to the stockpile; Deputies/Leaders hand them in from there. Direct hand-ins work from anywhere but don\'t count for your daily by default.',
          'Officers pick the quest: the [Guild Quest tab](/challenges) ranks offers by gold per shard. Finishing a Common beats stalling an Epic.',
        ],
      },
    ],
  },
  {
    id: 'raids',
    emoji: '⚔️',
    title: 'Raids',
    blurb: 'The heart of a raid guild. More people = more guild EXP.',
    blocks: [
      {
        type: 'list',
        items: [
          'Raid times are set in CET/CEST. `/raid` in Discord shows the next ones and pings you.',
          'Guild EXP grows with the number of participants. Leaving early forfeits rewards.',
          'Raids are the fastest way to **Guild Mastery**: one CL 92 raid = 35,000 mastery EXP.',
        ],
      },
    ],
  },
  {
    id: 'mastery-pool',
    emoji: '💧',
    title: 'Guild Mastery & Energizing Pool',
    blurb: 'Your personal guild level. It decides how much the pool and beacon give you.',
    blocks: [
      {
        type: 'list',
        items: [
          '**Guild Mastery** (max 100) is yours, not the guild\'s: it comes from raids, challenges, guild quests and assaults.',
          '**Energizing Pool** (guild L70): 5 marks → 3h boost for everyone. At GM 100: **+15%** skill, combat, hunt EXP, hunt efficiency and mastery EXP, **+12%** battle / dungeon / world boss magic find.',
          'Worth planning your day around from about **GM 83–89**.',
          'Mastery also gives up to **+25%** guild quest shards and cheaper beacon teleports (free at GM 100).',
        ],
      },
    ],
  },
  {
    id: 'hall',
    emoji: '🏛️',
    title: 'Guild Hall',
    blurb: 'Unlocks at guild level 10. Components need marks and materials, and decay over 80 days.',
    blocks: [
      {
        type: 'table',
        head: ['Component', 'Guild L', 'Does'],
        rows: [
          ['Unity Seal', '15', '3-letter guild tag'],
          ['Mission Table', '25', 'Generates challenges'],
          ['Raid Planner', '40', 'Queue up to 10 raids'],
          ['Conquest Banner', '50', 'Needed for assaults'],
          ['Armoury', '60', '3h boosts: +10% combat EXP, +10% AP, +50 AP/Prot …'],
          ['Teleportation Beacon', '60', 'Teleport to the hall'],
          ['Energizing Pool', '70', 'Guild-wide 3h boost'],
        ],
      },
      {
        type: 'p',
        text: 'Builds and repairs need materials from the stockpile. If your guild asks for them, those deposits count toward your daily.',
      },
    ],
  },
  {
    id: 'slayer',
    emoji: '🗡️',
    title: 'Guild Slayer Contracts',
    blurb: `${SLAYER_CONTRACTS_PER_DAY.guild} guild contracts next to your personal and party ones.`,
    blocks: [
      {
        type: 'list',
        items: [
          'Needs guild L50 and 8 members. Deputy/Leader accept; a chosen target costs 1 mark.',
          'Every eligible member gets their own shards at each milestone, **even without kills**. Eligible = in the roster at acceptance with the combat level and slayer unlock for the enemy.',
          'Guild contracts never lock your party.',
        ],
      },
    ],
  },
  {
    id: 'conquest',
    emoji: '🚩',
    title: 'Conquest & Assaults',
    blurb: `${CONQUEST_SEASON_DAYS}-day seasons. Top 10 guilds by zone EXP rule a zone and get its boosts.`,
    blocks: [
      {
        type: 'list',
        items: [
          '**Dream Invaders** assault all season; **Dream Engineers** push at the end of the season for the boosts.',
          'Each wave = 1 hour = 1 mark. Zone shard boards pay the top 25 players (EXP and kills ranked separately).',
          'Everything else: [Assault guide](/assault/guide).',
        ],
      },
    ],
  },
  {
    id: 'marks-season',
    emoji: '🏅',
    title: 'Marks & Seasons',
    blurb: 'Marks are the guild\'s currency. Everything above runs on them.',
    blocks: [
      {
        type: 'table',
        head: ['Earn', 'Spend'],
        rows: [
          ['Challenges (~1 each, up to 10/day)', 'Energizing Pool (5)'],
          ['Guild quests (1–6 at 100%)', 'Assault wave (1/hour)'],
          ['Season top 25 (20)', 'Armoury boost (1)'],
          ['', 'Challenge refresh (4), slayer target (1)'],
          ['', 'Hall components / slots / relocation (10–15)'],
        ],
      },
      {
        type: 'p',
        text: `A season lasts ${CONQUEST_SEASON_DAYS} days and ranks guilds by guild EXP. Guild quest EXP and marks don't count toward the season ranking.`,
      },
    ],
  },
  {
    id: 'ranks',
    emoji: '👑',
    title: 'Ranks & Rules',
    blurb: 'Who can do what.',
    blocks: [
      {
        type: 'table',
        head: ['Rank', 'Can'],
        rows: [
          ['Recruit', 'Raids, challenges, quests. No armoury items.'],
          ['Soldier', 'Everything a member does'],
          ['Officer', 'Applications, kick, challenges, pick guild quests, raids, start the pool'],
          ['Deputy', '+ ranks, hall, assaults, armoury buys, stockpile hand-ins, guild slayer'],
          ['Leader', '+ rename, banish, disband'],
        ],
      },
      {
        type: 'callout',
        tone: 'warn',
        title: 'Moving guilds',
        text: 'Leaving or being kicked = **24h** before you can join another guild. Moving between Dream guilds? Tell your leader first so we can time it.',
      },
    ],
  },
];
