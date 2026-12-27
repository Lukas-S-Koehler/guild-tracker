// /guide overview: one short card per game area, linking to the new player guide section
// and the in-depth page when there is one. Add a deep dive → add its link here.

export interface OverviewArea {
  id: string;
  emoji: string;
  title: string;
  text: string;
  /** Section in the new player guide. */
  basics?: string;
  /** In-depth page (or other site page). */
  deep?: { label: string; href: string };
}

export const OVERVIEW_AREAS: OverviewArea[] = [
  {
    id: 'start',
    emoji: '🧭',
    title: 'Getting started',
    text: 'Membership Scroll first, 3 active characters: a main that fights and alts that make gold for it. Skill your main (Mining) before combat. Cheap pets on day 1.',
    basics: '/guide/new-player#start',
  },
  {
    id: 'pets',
    emoji: '🐾',
    title: 'Pets',
    text: 'An active part of the daily loop. Equipped pet gives stats, battling pets grow pet mastery, hunting pets track mobs for your fighter. Battle uses HP, hunt uses stamina.',
    basics: '/guide/new-player#pets',
    deep: { label: 'Pets In Depth', href: '/guide/pets' },
  },
  {
    id: 'combat',
    emoji: '⚔️',
    title: 'Combat',
    text: 'Build stats, gear, food and a pet squad before diving in. Only fight where you 2-hit mobs: enter your gear in the Combat tool to see where. Enemy scaling from CL 80.',
    basics: '/guide/new-player#combat',
    deep: { label: 'Combat tool', href: '/combat' },
  },
  {
    id: 'raids',
    emoji: '🛡️',
    title: 'Guild raids',
    text: 'Two a day, zero effort: combat exp, guild mastery exp and gold. Best way to level alts.',
    basics: '/guide/new-player#raids',
  },
  {
    id: 'world-bosses',
    emoji: '👾',
    title: 'World bosses',
    text: 'Group fights and the main source of pet eggs and upgrade stones. Send alts too for extra rolls.',
    basics: '/guide/new-player#world-bosses',
  },
  {
    id: 'gold',
    emoji: '💰',
    title: 'Gold & skilling',
    text: 'Fishing + Cooking on alts is the standard route, Premium tools first. Dungeons are the long-term top earner.',
    basics: '/guide/new-player#gold',
  },
  {
    id: 'shards',
    emoji: '💎',
    title: 'Shards',
    text: 'Leagues, daily quests, Museum, guild quests and more. Spend on Dragon Soul Stones or a Mythic pet.',
    deep: { label: 'Shards In Depth', href: '/shards' },
  },
  {
    id: 'boosts',
    emoji: '✨',
    title: 'Boosts & buffs',
    text: 'Shrine tiers, shooting stars and buff tricks that stack exp and gold for free.',
    basics: '/guide/new-player#boosts',
  },
  {
    id: 'villages',
    emoji: '🏘️',
    title: 'Villages',
    text: 'Passive, about 3k gold a day per character at full setup. Low priority.',
    basics: '/guide/new-player#villages',
  },
  {
    id: 'guild',
    emoji: '🤝',
    title: 'Guilds & Dream',
    text: 'Dream has a guild for every stage. What a guild offers, raids, conquest and what counts for your daily.',
    basics: '/guide/new-player#dream-guilds',
    deep: { label: 'Guilds In Depth', href: '/guild-guide' },
  },
  {
    id: 'tools',
    emoji: '🔗',
    title: 'Tools & links',
    text: 'Combat tool, calculators, pet sheets and the community tools worth bookmarking.',
    deep: { label: 'Tools & Links', href: '/guide/tools' },
  },
];
