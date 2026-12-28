// Pets deep dive (/guide/pets) (web + Discord). Numbers come from the pet data in src/lib/combat/*
// and MUSEUM in src/lib/shards.ts, so the guide never drifts from the tools.
// Types are imported type-only (game-guide.ts imports this file).

import type { GuideBlock, GuideSection } from '@/lib/game-guide';
import { PET_STATS, EVENT_PETS, getPetMasteryBonus } from '@/lib/combat/pet-data';
import { petHuntEstimate, petSquadSize, HUNT_DRAIN, CITADEL_AGILITY_CAP } from '@/lib/combat/pet-hunting';
import { MUSEUM } from '@/lib/shards';

export const PET_SHEET_URL =
  'https://docs.google.com/spreadsheets/d/1sceVGy4VlSJ1jVA2E5BOJGHkTJtRJSSjTZqtkkYBHRU/edit?gid=1508925425#gid=1508925425';
export const BUZZ_PETS_URL = 'https://buzz-pets.vercel.app/';

export const PET_TIERS = ['Standard', 'Refined', 'Premium', 'Event', 'Epic', 'Legendary', 'Mythic'] as const;

/** Display tier: quality, or "Event" for event pets. */
export const tierOf = (name: string) => (EVENT_PETS.has(name) ? 'Event' : PET_STATS[name]?.quality ?? '?');
const namesOf = (tier: string) => Object.keys(PET_STATS).filter((n) => tierOf(n) === tier);

/** "1:06" style hunt length. */
export function fmtHunt(seconds: number) {
  const m = Math.floor(seconds / 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

/** Hunters ranked by Citadel enemies per hunt at Lv 100, mastery 100, no evolution. */
export function rankedHunters(tier?: string) {
  return Object.keys(PET_STATS)
    .filter((n) => !tier || tierOf(n) === tier)
    .map((n) => petHuntEstimate(n, 100, 100))
    .filter((e): e is NonNullable<typeof e> => e !== null)
    .sort((a, b) => b.citadelEncounters - a.citadelEncounters);
}

const bestHunter = (tier: string) => rankedHunters(tier)[0]?.species ?? '—';

const MASTERY_ROWS = [1, 13, 25, 38, 44, 50, 63, 75, 88, 100];
const masteryTable: GuideBlock = {
  type: 'table',
  head: ['Pet Mastery', 'Pets out', 'Pet stat bonus'],
  rows: MASTERY_ROWS.map((m) => [`Lv ${m}`, String(petSquadSize(m)), getPetMasteryBonus(m) ? `+${getPetMasteryBonus(m)}%` : '—']),
};

const museumPets = MUSEUM.find((t) => t.key === 'pets')!;
const MUSEUM_TL = ['—', '100', '350', '500', '700'];
const museumTable: GuideBlock = {
  type: 'table',
  head: ['Milestone', 'Pet types', 'Tokens', 'Shards', 'Total Lv'],
  rows: museumPets.need.map((n, i) => [
    String(i + 1),
    String(n),
    String(museumPets.tokens[i]),
    museumPets.shards[i].toLocaleString('en-US'),
    MUSEUM_TL[i],
  ]),
};

/** Per grade: power, best hunter (computed), best fighter (community pick). Shared by the grades table and the web gallery. */
export const GRADE_PICKS: Record<(typeof PET_TIERS)[number], { power: number; hunter: string; fighter: string }> = {
  Standard: { power: 30, hunter: bestHunter('Standard'), fighter: 'any' },
  Refined: { power: 70, hunter: bestHunter('Refined'), fighter: 'Aquarion' },
  Premium: { power: 100, hunter: bestHunter('Premium'), fighter: 'Fangor' },
  Event: { power: 110, hunter: bestHunter('Event'), fighter: '—' },
  Epic: { power: 130, hunter: bestHunter('Epic'), fighter: 'Solarix' },
  Legendary: { power: 150, hunter: bestHunter('Legendary'), fighter: 'Scalethorn' },
  Mythic: { power: 200, hunter: 'all ~equal', fighter: 'all ~equal' },
};
/** Pet names of a display grade. */
export const petsOfTier = namesOf;

const standard = namesOf('Standard');
const refined = namesOf('Refined');
const topHunters = rankedHunters().filter((e) => tierOf(e.species) !== 'Mythic').slice(0, 6);
const huntLen = (tier: keyof typeof HUNT_DRAIN) => {
  const e = rankedHunters(tier)[0];
  return e ? fmtHunt(e.huntSeconds) : '—';
};

export const PET_SECTIONS: GuideSection[] = [
  {
    id: 'pets-101',
    webExtra: 'pet-gallery',
    emoji: '🐾',
    title: 'Pets 101 — How Pets Work',
    blurb: 'The core mechanics. Pets are an active part of the daily loop and the best upgrade for your account.',
    blocks: [
      {
        type: 'list',
        items: [
          '**Equipped pet** → flat Attack Power, Protection, Agility, Accuracy, crit and HP on your character.',
          '**Battling pets** → fight mobs on their own. This is how pets level and how **pet mastery** grows.',
          '**Hunting pets** → track mobs for your combat character (70%+ of what you fight). Pet hunts give **no loot**, but save you hours.',
          '**Pet mastery** → more pets out at once, and a stat bonus for every pet from Lv 44.',
        ],
      },
      { type: 'sub', id: 'pets-hp-stamina', text: 'Health vs stamina' },
      {
        type: 'table',
        head: ['Activity', 'Uses', 'What you get'],
        rows: [
          ['Battle', 'HP only', 'Pet exp + pet mastery exp'],
          ['Hunt', 'Stamina only', 'Mobs tracked for your character (no loot)'],
          ['Sleep', '—', 'Refills HP and stamina over time'],
        ],
      },
      {
        type: 'callout',
        tone: 'info',
        title: 'Two separate bars',
        text: 'Battling never touches stamina and hunting never touches HP, so one squad can do both back to back. That is the [Pet Loop](/guide/pets#pet-loop).',
      },
      { type: 'sub', id: 'pets-mastery', text: 'Pet mastery' },
      masteryTable,
      {
        type: 'list',
        items: [
          'The same number of pets can **battle and hunt at the same time** (e.g. 10 + 10 at mastery 100).',
          '**Mastery bonus** and **evolution** (+5% per stage, max 5) boost Attack Power, Protection, Agility, Accuracy and hunting move speed. Not crit, HP or stamina.',
          '**Patting** gives +5% to combat stats only. It does nothing for hunting.',
        ],
      },
      { type: 'sub', id: 'pets-rules', text: 'Rules people miss' },
      {
        type: 'list',
        items: [
          'Pets work **where your character is**. Location matters.',
          'A pet **below a location\'s lowest enemy level can\'t hunt there**.',
          'Hunted mobs **flee if nobody fights them**. Only hunt on a character that actually fights.',
        ],
      },
      { type: 'sub', id: 'pets-grades', text: 'Pet grades & best picks' },
      {
        type: 'table',
        head: ['Grade', 'Power', 'Best hunter', 'Best fighter'],
        rows: PET_TIERS.map((t) => [t, String(GRADE_PICKS[t].power), GRADE_PICKS[t].hunter, GRADE_PICKS[t].fighter]),
      },
      {
        type: 'p',
        text: '-# Best hunter = most enemies per hunt at Lv 100, mastery 100 (Citadel estimate). Best fighter depends on the location: check it with the [Combat tool](/combat).',
      },
      {
        type: 'callout',
        tone: 'tip',
        title: '2 Premium = 1 Mythic',
        text: 'For hunting and pet battles, a full stack of 20 Premium pets beats a single Legendary.',
      },
      {
        type: 'p',
        text: 'Eggs come mostly from **World Bosses** (see the table there) and the market. Mythics (Orthrus, Lunark, Shardback) are sold for shards: [Shards guide](/shards).',
      },
    ],
  },
  {
    id: 'pet-loop',
    emoji: '🔁',
    title: 'The Pet Loop — Battle → Sleep → Hunt → Sleep',
    blurb: 'The routine that gets double work out of every squad. Do this every session.',
    blocks: [
      {
        type: 'list',
        ordered: true,
        items: [
          'Start with a group of pets at **full HP and stamina**.',
          'Send them all to **battle**. Battling only uses **HP**.',
          'When they are back, put them to **sleep for ~10 seconds**. That gets them to 1+ HP.',
          '**Cancel sleep** and send them all to **hunt**. Hunting only uses **stamina**, so low HP doesn\'t matter.',
          'When the hunt is done, **sleep** to restore everything. Repeat.',
        ],
      },
      {
        type: 'callout',
        tone: 'tip',
        title: 'Why the 10-second nap',
        text: 'A pet at 0 HP can\'t be sent out. A few seconds of sleep gets it above 0, and its stamina is still full from before the battle.',
      },
      {
        type: 'callout',
        tone: 'info',
        title: 'Two groups that rotate',
        text: `Sleep takes longer than a hunt. With twice your squad size in pets, one group works while the other sleeps. That is why the goal is **20 pets** at mastery 100 (${petSquadSize(100)} out at once).`,
      },
      {
        type: 'callout',
        tone: 'warn',
        title: 'Feeding pets: not worth it',
        text: 'Food restores pet HP so you can spam battles, but it burns far too much gold. Long term it is cheaper to **own more pets** and send the next group out while the others sleep. Only consider feeding for **leagues**, and winning those means going mega tryhard (cutting sleep short etc.). Not recommended.',
      },
      {
        type: 'p',
        text: 'Training pets for someone else? A non-working alt can teleport around and run the loop.',
      },
    ],
  },
  {
    id: 'pets-early',
    emoji: '🥚',
    title: 'Early Pets — Standard & Refined',
    blurb: 'Cheap pets to level pet mastery and fill the Museum. Start on day 1.',
    blocks: [
      {
        type: 'p',
        text: 'Early on the goal is **pet mastery**, not power. Every new pet type also counts toward the **Museum** pet collection, which pays tokens (alt slots) and shards.',
      },
      {
        type: 'list',
        ordered: true,
        items: [
          `Buy 1 of each **Standard (white)** pet (${standard.join(', ')}). ~1,200–1,300 gold each. Hatch them.`,
          'Go to **Bluebell Hollow** and run the [Pet Loop](/guide/pets#pet-loop).',
          'At pet Lv 8 move to **Whispering Woods** and keep going.',
          `When gold allows, add 1 of each **Refined (blue)** pet (${refined.join(', ')}).`,
        ],
      },
      { type: 'sub', id: 'pets-museum', text: 'Museum: pet collection' },
      museumTable,
      {
        type: 'p',
        text: `All ${standard.length} Standard + ${refined.length} Refined = **${standard.length + refined.length} types**: milestones 1 and 2 done (milestone 2 needs Total Level 100).`,
      },
      { type: 'sub', id: 'pets-mastery-tips', text: 'Fast mastery tips' },
      {
        type: 'list',
        items: [
          'Each alt: **13–14 pets** for fast mastery, keep 1 slot free for trades. Pet mastery 50 in 2–3 days.',
          'Buy an extra **pet slot (250 tokens)** on your pet-trainer alt. Beastmaster class not required.',
          'Use a non-working alt to teleport around and train pets for others.',
        ],
      },
    ],
  },
  {
    id: 'pets-mid',
    emoji: '🟢',
    title: 'Mid-Game Pets — ~20 Premiums',
    blurb: 'Your first real squad. Park it in one location and let it work while you do something there.',
    blocks: [
      {
        type: 'p',
        text: 'Goal: **~20 Premium (green) pets**, two full groups for the [Pet Loop](/guide/pets#pet-loop) at mastery 100.',
      },
      {
        type: 'list',
        items: [
          '**Wrex & Zephyrix**: best price/performance.',
          'Farm them: **Skarn (Lv 80)** drops Zephyrix & Vexalia (6.5% each), **Petrok (Lv 50)** drops Wrex. Or buy on the market.',
          'Meanwhile: **Refined pets** on your main once Membership + tools are sorted.',
        ],
      },
      { type: 'sub', id: 'pets-one-location', text: 'Level them in one location' },
      {
        type: 'list',
        ordered: true,
        items: [
          'Pick a location your pets can handle (not below its lowest enemy level, or they can\'t hunt).',
          'Park a character there **doing something useful**: a skill, daily quests at that location, or combat.',
          'Run the Pet Loop all day. No teleport costs (they scale with Total Level).',
          'Move on when the pets outgrow the zone.',
        ],
      },
      { type: 'sub', id: 'pets-equipped-mid', text: 'Equipped pet' },
      {
        type: 'p',
        text: 'Upgrade your main\'s equipped pet to **Epic**: Pyroflare (budget, Attack + Speed) or Aerion (same + more extra stats).',
      },
    ],
  },
  {
    id: 'pets-end',
    emoji: '🦊',
    title: 'Endgame Pets — Hunters for Your Battler',
    blurb: 'Strong hunters on your combat character, so you are never waiting for mobs.',
    blocks: [
      {
        type: 'p',
        text: 'Your combat character can only fight what has been hunted. Better hunters = **more mobs per hunt** = more kills per hour (combat exp, slayer, conquest).',
      },
      {
        type: 'list',
        items: [
          '**Epic: Vulpina** is the hunter to aim for. The top ambition is **20 Vulpinas**.',
          '**Legendary:** Scalethorn for both hunting and fighting.',
          '**Mythic:** all about equal. Shardback is the shard-shop pick ([Shards](/shards)).',
        ],
      },
      { type: 'sub', id: 'pets-hunting-stats', text: 'What makes a good hunter' },
      {
        type: 'list',
        items: [
          `**Agility**: biggest factor (no gain above ~${CITADEL_AGILITY_CAP} in Citadel).`,
          '**Movement speed**: second factor.',
          `**Stamina**: hunt length. Higher grades drain slower: best Premium hunts ${huntLen('Premium')}, Epic ${huntLen('Epic')}, Legendary ${huntLen('Legendary')} (h:mm at Lv 100).`,
          'Mastery and evolution boost agility and move speed. Patting does not.',
        ],
      },
      {
        type: 'table',
        head: ['Top hunters', 'Grade', 'Enemies / hunt', 'Hunt length'],
        rows: topHunters.map((e) => [e.species, tierOf(e.species), String(e.citadelEncounters), fmtHunt(e.huntSeconds)]),
      },
      {
        type: 'p',
        text: '-# Lv 100, mastery 100, no evolution, Citadel (the hardest zone; every other zone gives more). Mythics left out, they all hunt about the same.',
      },
      { type: 'sub', id: 'pets-equipped-end', text: 'Equipped pet' },
      {
        type: 'p',
        text: 'Epic → Legendary → Mythic. The best battle pet depends on where you fight: compare yours in the [Combat tool](/combat). Assault guilds: see your pet hunt power on the [Assault Roster](/assault/roster).',
      },
    ],
  },
  {
    id: 'pet-stats',
    emoji: '📊',
    title: 'Pet Stats — Every Pet',
    blurb: 'Combat and hunting stats for every pet at any level and mastery.',
    webExtra: 'pet-stats',
    blocks: [
      {
        type: 'p',
        text: 'Stat at level L = base + (L−1) × growth, then mastery / evolution bonus (combat stats, agility, move speed). Crit, HP and stamina get no bonus. Hunt length = stamina ÷ drain (higher grades drain slower).',
      },
      {
        type: 'links',
        links: [
          { label: 'Sortable table on the web', url: '/guide/pets#pet-stats', note: 'every pet, pick level + mastery' },
          { label: 'The great big pet sheet', url: PET_SHEET_URL },
          { label: 'Buzz Pets', url: BUZZ_PETS_URL, note: 'pet tool (by LittleBuzz)' },
        ],
      },
    ],
  },
];
