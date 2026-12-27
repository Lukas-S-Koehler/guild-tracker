// Shard guide content for /shards. Same block format as src/lib/game-guide.ts,
// so it renders with the shared guide renderer and copies to Discord.
// Numbers come from src/lib/shards.ts; don't hard-code them here.

import type { GuideSection } from '@/lib/game-guide';
import { DUNGEON_TRACKER_URL } from '@/lib/game-guide';
import { EXP_REWARDS, KILL_REWARDS } from '@/lib/assault-plan-static';
import { STORY_QUEST_COUNT, STORY_QUEST_ITEMS } from '@/lib/story-quest-items';
import {
  SHARD_EXCHANGES, MYTHIC_SHOP_PETS, RECOMMENDED_MYTHIC_PET, MARKET_TAX, LEAGUE_REWARDS, LEAGUE_PARTY_MAX, DAILY_REWARD_SHARDS, DAILY_REWARD_CYCLE_DAYS,
  dailyRewardTotal, TAVERN, SLAYER_MILESTONES, SLAYER_CONTRACTS_PER_DAY, TEMPER_SHARDS, EVENT, MAIN_STORY_SHARDS,
  CONQUEST_SEASON_DAYS, MUSEUM, museumTotal,
} from '@/lib/shards';

const n = (x: number) => x.toLocaleString('en-US');
const DT_FORGING_URL = DUNGEON_TRACKER_URL.replace(/\/profile$/, '/forging');
const DT_URL = DUNGEON_TRACKER_URL.replace(/\/profile$/, '');

const rankLabel = (i: number) => `#${i + 1}`;

export const SHARD_WORTH: GuideSection = {
  id: 'worth',
  emoji: '💎',
  title: 'What shards are for',
  blurb: 'Shards buy items in the shard shop. Their gold value comes from what those items sell for.',
  blocks: [
    {
      type: 'p',
      text: `Two shop items turn shards into gold: a **mythic pet** (${MYTHIC_SHOP_PETS.join(' / ')}, ${n(SHARD_EXCHANGES[0].shards)} shards, ~${n(SHARD_EXCHANGES[0].defaultPrice / 1e6)}M; **${RECOMMENDED_MYTHIC_PET}** recommended) pays the most per shard but needs a big stack saved. A **Dragon Soulstone** (${n(SHARD_EXCHANGES[1].shards)} shards) cashes out often at the live market price. Selling costs ${MARKET_TAX * 100}% tax. Everything else in the shop is **Untradable**: only worth it if you'd buy the tradable version anyway. Set your own prices below; every number on this page uses them.`,
    },
  ],
};

export const SHARD_STACKING: GuideSection = {
  id: 'stacking',
  emoji: '🧭',
  title: 'How to stack shards',
  blurb: 'Rough order: free and easy first, then the big repeatables.',
  blocks: [
    {
      type: 'list',
      ordered: true,
      items: [
        `**Every day, no gold:** claim daily rewards (${n(dailyRewardTotal(true))} shards per ${DAILY_REWARD_CYCLE_DAYS}-day cycle as member), do the 5 tavern tasks, keep the forge Temper bar filling.`,
        '**Every day, while hunting:** take slayer contracts on the highest-level enemy you can kill fast.',
        `**Every league:** a party of up to ${LEAGUE_PARTY_MAX} that finishes top 25. Each member gets the full reward, up to ${n(LEAGUE_REWARDS[4][0])} for a 4-week league.`,
        '**Along the way:** museum milestones and the main story pay once; check them every now and then.',
        '**Only if the numbers work:** daily quests, dungeons and guild quests cost items or gold. Use the checkers below.',
      ],
    },
  ],
};

export const SHARD_SECTIONS: GuideSection[] = [
  {
    id: 'leagues',
    emoji: '🏆',
    title: 'Leagues',
    blurb: 'Constant skill competitions in cycles. The biggest repeatable shard source.',
    blocks: [
      {
        type: 'list',
        items: [
          `Parties of up to **${LEAGUE_PARTY_MAX}** compete in one skill (Mining, Fishing, Cooking, Alchemy, Smelting, Construction, Meditation, Village Mastery, Battle …).`,
          'Contribution is **experience** in that skill, or **kills** for Battle. Only what you earn after your party joined and the league started counts.',
          'The **top 25 parties** get shards, and **every member** gets the full amount.',
          'Leagues run **1–4 weeks**. Rewards scale with length, so it is about the same per week: #1 ≈ 3,100/week, #15–25 = 500/week.',
        ],
      },
      {
        type: 'table',
        head: ['Rank', '1 week', '2 weeks', '3 weeks', '4 weeks'],
        rows: [
          ...Array.from({ length: 14 }, (_, i) => [rankLabel(i), ...([1, 2, 3, 4] as const).map(w => n(LEAGUE_REWARDS[w][i]))]),
          ['#15–25', ...([1, 2, 3, 4] as const).map(w => n(LEAGUE_REWARDS[w][24]))],
        ],
      },
      {
        type: 'callout',
        tone: 'tip',
        text: 'Long-term partners matter most: a steady party that lands top 10 every league is worth more than one lucky #1. Ask in the guild or use `/lfg` on Discord.',
      },
    ],
  },
  {
    id: 'conquest',
    emoji: '⚔️',
    title: 'Conquest boards',
    blurb: 'Assault guilds only. Every zone has an EXP board and a Kills board each season.',
    blocks: [
      {
        type: 'p',
        text: `Boards rank **every player in the zone** across all guilds; top 25 get shards. You can place on both boards. A season is ${CONQUEST_SEASON_DAYS} days.`,
      },
      {
        type: 'table',
        head: ['Rank', 'EXP board', 'Kills board'],
        rows: EXP_REWARDS.map((r, i) => [r.place, n(r.shards), n(KILL_REWARDS[i].shards)]),
      },
      { type: 'p', text: 'More in the [Assault guide](/assault/guide).' },
    ],
  },
  {
    id: 'slayer',
    emoji: '🗡️',
    title: 'Slayer contracts',
    blurb: 'Kill-count milestones on a contract enemy pay shards.',
    blocks: [
      {
        type: 'list',
        items: [
          `Up to **${SLAYER_CONTRACTS_PER_DAY.personal + SLAYER_CONTRACTS_PER_DAY.party + SLAYER_CONTRACTS_PER_DAY.guild} contracts a day**: ${SLAYER_CONTRACTS_PER_DAY.personal} personal, ${SLAYER_CONTRACTS_PER_DAY.party} party, ${SLAYER_CONTRACTS_PER_DAY.guild} guild.`,
          'You need the **slayer level** for the enemy.',
          '**Higher-level enemies pay more shards for far fewer kills.** Pick the highest-level enemy you kill fast.',
        ],
      },
      {
        type: 'table',
        head: ['Milestone', ...SLAYER_MILESTONES.map(m => `Lv ${m.enemyLevel} enemy`)],
        rows: [
          ...[0, 1, 2, 3, 4].map(i => [`${i + 1}`, ...SLAYER_MILESTONES.map(m => `${n(m.kills[i])} kills → ${m.shards[i]}`)]),
          ['Total', ...SLAYER_MILESTONES.map(m => `${n(m.kills[4])} kills → ${m.shards.reduce((s, x) => s + x, 0)}`)],
        ],
      },
    ],
  },
  {
    id: 'forging',
    emoji: '🔨',
    title: 'Forging Temper bar',
    blurb: 'Forging fills the Temper bar; claiming it pays shards.',
    blocks: [
      {
        type: 'list',
        items: [
          'About **24 hours** of near-level materials fills the bar.',
          'A full bar pays 100%. Claiming early pays less: half full = 75%, nearly empty ≈ 50%.',
          'Higher forge level = more shards per bar.',
          'Lessons burn through materials worth a lot of gold, so it is usually not worth it for the shards alone.',
        ],
      },
      {
        type: 'table',
        head: ['Forge level', ...TEMPER_SHARDS.map(([lvl]) => `${lvl}`)],
        rows: [['Shards / full bar', ...TEMPER_SHARDS.map(([, s]) => `${s}`)]],
      },
      { type: 'p', text: `Plan it with [Forging Lessons on Dungeon Tracker](${DT_FORGING_URL}).` },
    ],
  },
  {
    id: 'daily-rewards',
    emoji: '📅',
    title: 'Daily login rewards',
    blurb: `${DAILY_REWARD_CYCLE_DAYS}-day cycle that restarts. Members get roughly double.`,
    blocks: [
      {
        type: 'table',
        head: ['Day', 'Member', 'Free'],
        rows: [
          ...DAILY_REWARD_SHARDS.map(d => [`Day ${d.day}`, n(d.member), n(d.free)]),
          ['Per cycle', n(dailyRewardTotal(true)), n(dailyRewardTotal(false))],
        ],
      },
      { type: 'p', text: 'The other days give tokens, upgrade stones, caches and potions. Day 50 is Starfire (member) / Weak Starfire (free).' },
    ],
  },
  {
    id: 'tavern',
    emoji: '🍺',
    title: 'Tavern tasks',
    blurb: 'Small, steady and free.',
    blocks: [
      {
        type: 'table',
        head: ['', 'Tasks', 'Shards'],
        rows: [
          ['Daily', `${TAVERN.dailyTasks}`, `${TAVERN.dailyShards}`],
          ['Weekly', `${TAVERN.weeklyTasks}`, `${TAVERN.weeklyShards}`],
          ['Per week', '', n(TAVERN.dailyShards * 7 + TAVERN.weeklyShards)],
        ],
      },
    ],
  },
  {
    id: 'events',
    emoji: '🎉',
    title: 'Events & event quests',
    blurb: `About ${EVENT.perYear} a year.`,
    blocks: [
      {
        type: 'list',
        items: [
          `Completing an event pays **${n(EVENT.shards)} shards** (~${n(EVENT.shards * EVENT.perYear)} a year).`,
          `Each event usually has an **event quest** too: ~**${n(EVENT.questShards)} shards** for cheap items (~${n(EVENT.questCostEstimate)}g). About 1g per shard, always worth it.`,
          'Events also hand out skins (duplicates give a few shards).',
        ],
      },
    ],
  },
  {
    id: 'daily-quests',
    emoji: '🗺️',
    title: 'Daily quests',
    blurb: 'Item quests per location, every day. Pay shards + reputation; reputation raises the shard bonus.',
    blocks: [
      {
        type: 'list',
        items: [
          'Each location has 3 quests a day (e.g. 2 Common + 1 Uncommon). At reputation 0: **Common 6**, **Uncommon 15** shards.',
          'You can also do quests in **other locations** (you must be there to hand in). **5 completions a day** across all locations (Completed today x/5), reset 12:00 UTC.',
          'Reputation levels add a **+% shard** bonus per location (up to +50% at 100).',
          'They cost items. At rep 0 a Common quest often costs more gold than its shards are worth. Check below.',
        ],
      },
    ],
  },
  {
    id: 'guild-quests',
    emoji: '🏰',
    title: 'Guild quests',
    blurb: 'The guild picks one of three quests every day.',
    blocks: [
      {
        type: 'list',
        items: [
          'Members donate the items. **Every member** gets shards at 5 milestones (10–100%), even without donating: about **10 / 20 / 35 / 50** per quest for Common / Uncommon / Rare / Epic.',
          'Your own **guild mastery** adds up to +25% (GM 100: Common pays 12). The shard number on the quest panel is the guild total for all members.',
          'At 100% the guild also gets **Guild XP** (250 / 500 / 1,000 / 1,500) and **Marks** (1 / 2 / 4 / 6).',
          'Officers compare the three quests in the [Guild Quest tab](/challenges) (gold per shard).',
        ],
      },
    ],
  },
  {
    id: 'dungeons',
    emoji: '🏚️',
    title: 'Dungeons',
    blurb: 'Every run pays fixed shards, for a gold entry cost.',
    blocks: [
      { type: 'p', text: `Loot pays part of the cost back, which the table below ignores. For full profit per run use [Dungeon Tracker](${DT_URL}).` },
    ],
  },
  {
    id: 'skins',
    emoji: '🎨',
    title: 'Duplicate skins',
    blurb: 'Tiny, but free.',
    blocks: [
      { type: 'p', text: 'A duplicate skin turns into a few shards. Skins mostly come from daily rewards and events.' },
    ],
  },
];

export const SHARD_ONE_TIME: GuideSection[] = [
  {
    id: 'museum',
    emoji: '🏛️',
    title: 'Museum',
    blurb: `6 collections, 5 milestones each. ${n(museumTotal())} shards in total, once.`,
    blocks: [
      {
        type: 'table',
        head: ['Collection', 'M1', 'M2', 'M3', 'M4', 'M5', 'Shards'],
        rows: MUSEUM.map(t => [
          t.label,
          ...t.need.map((need, i) => `${n(need)} → ${n(t.shards[i])}`),
          n(t.shards.reduce((s, x) => s + x, 0)),
        ]),
      },
      {
        type: 'p',
        text: `Cells read *needed → shards*. Every milestone also gives tokens (${n(MUSEUM.reduce((s, t) => s + t.tokens.reduce((a, b) => a + b, 0), 0))} in total). Pets: ${MUSEUM.find(t => t.key === 'pets')?.note}. Bestiary counts kills.`,
      },
      {
        type: 'callout',
        tone: 'info',
        text: 'Most of it is milestone 5 (15,000 for skins, pets, collectibles and bestiary). Bestiary and collectibles fill up just by playing.',
      },
    ],
  },
  {
    id: 'story',
    emoji: '📖',
    title: 'Main story quests',
    blurb: 'One-time. Costs items, most of which drop while you play.',
    blocks: [
      {
        type: 'p',
        text: `**${STORY_QUEST_COUNT} quests** (non-event) pay **${n(MAIN_STORY_SHARDS)} shards** in total (~${Math.round(MAIN_STORY_SHARDS / STORY_QUEST_COUNT)} per quest). They need **${STORY_QUEST_ITEMS.length} different items**, ${n(STORY_QUEST_ITEMS.reduce((s, [, q]) => s + q, 0))} in all.`,
      },
    ],
  },
];
