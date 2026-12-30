# IdleMMO game knowledge

One place for how the game works, so every feature builds on the same facts.

**Rules**
- Code constants are the source of truth. This doc summarises and points to them; don't copy numbers into new code, import them.
- When a feature teaches us something about the game (a paste from the user, an API response, a test), add it here in the same change.
- Mark guesses as **unverified**. Open questions sit at the bottom.
- Sister project **Dungeon Tracker** (`~/Dungeon/dungeon-tracker`, https://dungeon-tracker-seven.vercel.app) holds more game data: see the pointers per topic.

**Sources, most trusted first**
1. In-game pastes from the user and IdleMMO API responses.
2. Code constants here and in Dungeon Tracker (built from 1).
3. **Official wiki** https://support.idle-mmo.com/wiki/ (182 pages, last read 2026-12-18). Good for orientation and rules/structure, but **numbers can simply be wrong** (pool boosts, daily reward cycle, Ranger talents were). Never put a wiki-only number into code without an in-game check. Facts below tagged *(wiki)* come only from it. Where it disagrees with our data, see [Wiki vs our data](#wiki-vs-our-data).
   - The site is a JS app: plain fetches return only "Haunty". Each page's HTML has a `data-page` JSON attribute; `props.article.content_html` holds the text and `props.article_navigation` lists every page.

---

## Economy
- **Fees** (in-game Membership page 2026-12-28; `FEES` in `src/lib/market-fees.ts`, `MARKET_TAX` in `src/lib/shards.ts` = member rate): market 15% (member 12%), trade 13% (10%), auction 12% (8%). Guide: `/guide/market` (public).
- **Purchase orders** *(wiki)*: 15% base fee (12% members) on the order total, not refunded if it expires, plus a duration fee. Listings expire after 90 days; each item has a min/max price, and recent "trading risk" can raise your minimum sell price.
- **Trades between players/alts** (wiki + confirmed in game): each side pays 10 g + 13% (members 10%) of the gold and **vendor (base) value** it puts in; House Ledger −2% on own-alt trades. Item worth 500k market / 50k vendor → giver pays 5k, but the gold payer pays 10% of the gold. Gold-for-item trade is cheaper in total when vendor < ~20% of price (members); item-for-item swaps save most. That's why rare mythics/recipes have few or no market sales. **Trade currency**: Dragon Soulstone (≈370k / vendor 50k) and 30 Days Membership Pack (≈300k / vendor 50k) — liquid, everyone uses them, ~6–8× vendor; paying with them instead of gold cuts the buyer's tax to ~1.4–1.7% of value (`TRADE_CURRENCIES`, live table on `/guide/market`). Recipes have bigger ratios but few takers. Alts need total level 150 to trade, use the market or loan.
- **Trading risk** (wiki `economy-and-trading/trading`, read 2026-12-28): per-trade levels None / Minimal / Low / Medium (High = staff-flagged accounts only); higher = sides must be closer in **estimated market value** (from market sales + trades, refreshed overnight; not vendor, not asking price). One-sided gaps accumulate per account (all characters): pair history in full + part of the giver's recent giving / receiver's recent receiving. Paying back the same player settles it; gaps fade with time; small trades get limited leeway. Also raises your minimum market sell price. Own alts on the same account: no risk, no history. High-risk flag: near-equal trades, market close to estimate, no auctions/giveaways/payments.
- **Item price** we use: market estimate → **manual price** (`item_manual_prices`, Admin → System → Prices, status "No market data"; `src/lib/manual-prices.ts`) → vendor price ⚠ (lowest possible value; flagged in UI) (`IdleMMOApi.getItemPrice`, `src/lib/idlemmo-api.ts`; `items_priced` view applies the same order). Sync logic: `src/lib/price-sync.ts` (daily cron + Admin → System → Prices: catalog items by hashed id, 8 at a time, 4-min passes; **guild items first** — building resources + items donated in the last 30 d, if not checked in 20 h — then stalest `last_checked_at` first; one pass reaches ~500 of ~600 rows). Guild activity checks read `market_cache` and price misses through the same `priceOne` (manual price included). Overview with filters/sort/CSV/track: Admin → System → Prices. Cached 24h in `market_cache` (`src/lib/challenges/pricing.ts`). A vendor fallback can be far too low for rare items.
- **Market estimate** (`estimateMarketPrice`, `src/lib/market-price.ts`; called by `IdleMMOApi.getItemPriceById`, 1 call/item): `/market-history?tier=0&type=orders` gives `history_data` (**last 30 days**, one row per day with trades: `average_price`, `total_sold`; no-trade days missing) and `latest_sold` (last 10 sales, any age). Tested 2026-12-30: **`type=listings` is dead** (no history, sales from September), only `orders` is live. Items start at **tier 1** (base); higher = upgraded copy (Sting sold once at t30 for 35M). The **`tier` query param is ignored** (0/1/2/3 return identical data), so `history_data` mixes all tiers; only `latest_sold` has a tier per sale. Upgraded sales are ignored; when latest_sold shows any, history days are judged against the base-sale median (drops days dominated by upgraded copies). latest_sold alone was too thin/noisy, so: samples = history days + base sales newer than the last history day; weight = units × recency (half-life 4 d); drop days > 3× off the weighted median; weighted mean. Window 7 → 14 → 30 → 90 d until ≥ 10 units on ≥ 3 days. No history → median of base latest_sold (`sales`) → caller's fallback (manual → vendor ⚠). `price_source` = `history` when history days are used. Even with recency weighting the average trails a fast-moving spot price a little.
- **Bartering**: vendor pays base + round(base × level × 0.2%), max +20% at 100 (`barterVendorPrice` in `src/lib/market-fees.ts`, same as DT `src/lib/market-utils.ts`). API `vendor_price` = **base** value. **Trade tax always uses base vendor value**, never the bartered one. EXP = 20% of item value, cap 20k per item *(wiki)*.
- **Gold/hour maths** (skilling pages): sell value per item = `bestSellValue(market, vendorBase, { barterLevel, plan })` → max(market × (1 − tax), bartered vendor). Market price from `items_priced` (sales → history → manual → vendor ⚠); don't read `market_cache` directly. Untradable = vendor only.
- **Dragon Soulstone (DSS)** ≈ 400k on the market; used for gear upgrades. Don't upgrade Mythic gear below BiS 2.

## Account, characters, membership *(wiki)*
- Up to 5 characters: 2 at start, +1 at combat level 45 on any character, +2 for 500 tokens each. One account per person.
- Max **3 characters running actions** at once; Banished/Cursed (market-locked) don't count.
- Idle time: main 6h (member 8h), alt 4h (6h), market-locked classes always as main.
- Membership (full in-game table 2026-12-28 in `MEMBERSHIP_PERKS`, `src/lib/market-fees.ts`): +15% EXP (not Village Mastery), +10% efficiency, +10% slayer shards, daily-reward MF 10% (vs 5%), 10 ascension points (vs 8) and 1 per 6h (vs 12h), Power Hunt 10h (vs 12h), 25 market listings/orders (vs 10), 42 inventory / 21 pet slots, 200 tokens on sign-up + 100 monthly (15th), lower taxes. US$6.99 or **30 Days Membership Pack** bought with gold on the market (vendor 50k, so trading one costs only 5k tax).
- Class change: Metamorphite, once per 14 days. Forsaken, Cursed, Banished are locked (no change to or from). Forsaken/Cursed: −50% skill, battle, dungeon, pet mastery, bartering and slayer EXP. Banished/Cursed can't trade, use the market or guild stockpile.

## Effects *(wiki)*
- All effects on the same attribute **add up** (+80% and −20% = +60%).
- **Efficiency**: time = base / (1 + eff/100). +100% = half the time.
- **Magic find** multiplies each drop rate; if the total passes 100%, the most common items are trimmed first. Display in the UI doesn't change.
- Effects are locked in when an action starts; a boost gained mid-action needs a restart.
- Cancellable: potions, shooting star, shrine, pool, armoury, streak boosts, contest rewards, guidance scrolls. Not cancellable: permanent, weather, ascension, community goal, conquest rewards.

## Shards
All numbers: `src/lib/shards.ts` (data) and `src/lib/shard-guide.ts` (text). Page: `/shards`.
- **Shop** (Sapphire, in-game 2026-12-18; `SHARD_EXCHANGES` + `SHARD_SHOP_UNTRADABLE`): 300,000 → mythic pet (Orthrus / Lunark / Shardback; Shardback recommended; never on market, ~18M = `MYTHIC_EGG_ESTIMATE`); 10,000 → DSS (live market). Sold: ≈35 g/shard (DSS) / ≈53 g/shard (pet). Everything else is **Untradable** (Starfire 6k, Fortunium 4k, Potion of the Gods / Sun's Light / Potion of the Hunter / 100 Tokens 2.5k, Fallen Star Essence 2.7k, Teleportation Stone 2k, essence crystals / tonics / Cosmic Barrier etc. 1.5k): worth the tradable version's market price only if you'd buy it anyway. Those prices come from `market_cache`, seeded and refreshed by the daily `price-cache-sync` cron with **exact-name** matching (item search otherwise falls back to the first hit). 100 Tokens has no market item.
- **Repeatable**: leagues (biggest), conquest boards (assault guilds), slayer contracts, forging Temper bar, daily login rewards, tavern (25/day + 150/week), events (4,000, ~4/year), daily quests, guild quests (daily), dungeons (per run, gold entry), duplicate skins (tiny), seasonal contest (team win: 2,500 / 1,000 / 500 *(wiki)*), snowball-type contest hits (5% chance of 1–5 *(wiki)*).
- **One-time**: museum (6 collections × 5 milestones = 111,650 shards + tokens), main story (5,375).

## Leagues
- Skill competitions in constant cycles (Woodcutting, Mining, Fishing, Alchemy, Smelting, Cooking, Forge, Meditation, Village Mastery, Battle …). Party ≤ 4. Contribution = skill EXP (Battle: EXP or kills, battling only). Only EXP earned after the party joined and the league started counts; actions started before joining don't count. Village Mastery league: passive VM EXP only, max 750k per visit, counted when you open the VM page.
- Top 25 parties paid; **every member gets the full amount**. Table `LEAGUE_REWARDS` = wiki's one-month base (12,500 for 1st), scaled by length, rounded **up** to the next 100. Some leagues add a guaranteed % shard bonus. Some leagues are class-restricted *(wiki)*.
- While in a league the party can't add members; leaving or closing the party loses all progress *(wiki)*.
- Each character can be in its own party (alts included), so one account can run several leagues on different characters *(wiki)*.

## Combat
Details in memory + `src/lib/combat/*`.
- Combat level = `skills.combat.level`. CL 100 = ascension 1, then +1 per 1M combat XP past 16,310,118 (all ascension skills: 1M per level, max ascension 500 *(wiki)*).
- Max HP +25 per combat level *(wiki)*; slayer adds up to +100% (see Slayer).
- Stats *(wiki)*: each level of Strength/Defence/Speed/Dexterity = +2.4 Attack Power/Protection/Agility/Accuracy. Flat Damage is added after the damage formula. Stat ascension perks: +1% … +13% combat stat or +5% … +30% stat EXP, 3h per activation, cost ascension points.
- Stances: Balanced splits EXP over the 4 stats (remainder lost), others give it all to one stat. Combat level gets the full EXP too. Min 3 s per enemy, max 6 enemies per stack *(wiki)*.
- Base crit chance 5%. Pet stats: round(floor(base + (L−1)·perLevel) × mult); mastery/pat multiplier only on AP/Prot/Agi/Acc. Data: `src/lib/combat/pet-data.ts` (ported from DT `pet-data.ts`).
- Enemy scaling from CL 80: up to own CL; from CL 100 up to 200. Player EXP rises to 200; scaling MF bonus (0–60%, by gap between base and scaled level) and guild/conquest EXP stop at 150 *(wiki)*. Tool: HP above 150 extrapolated.
- Hits-to-kill → time per kill: `HITS_TO_KILL` in `src/lib/assault-plan-static.ts`.
- Hand slots: sword+shield, bow (2H), dagger+dagger, dagger+shield (`HAND_SETUPS` in `src/lib/combat/character-stats.ts`).

## Gear
Guide: /guide/gear (`src/lib/guide-gear.ts` text, `src/lib/gear-guide.ts` maths, `src/components/guide/GearGuide.tsx` live tables, data `/api/guide/gear`). Data: `items` catalog, 9 types × 34 items (Standard → Mythic), all priced daily.
- **Requirements** (API `/inspect` → `requirements`, stored in `items.details` since 2026-12-28): combat level + one stat. Sword/dagger **Strength**, bow **Dexterity**, shield/armour **Defence** (e.g. Uranium Sword CL 65 / STR 50, Excalibur CL 96 / STR 80).
- **Tiers**: stats at tier T = base + (T−1) × tier modifier; crit chance never scales. `max_tier` differs per item (Excalibur 35, Everflame 30, Runeblade 17; legendary 12–16, epic and below 5–10). Use the item's own `max_tier`.
- **Upgrade cost per tier** (`details.upgrade_requirements`, 2026-12-28): slot stone (weapons share Weapon Upgrade Stone), amount by grade: Standard/Refined 1, Premium 2, Epic 3, Legendary 4 (greaves 3, sword 6), Mythic 6 (greaves 5, sword 10) **+ 1 Dragon Soulstone**. Stones: weapon ≈ 5.4k, armour stones ≈ 0.6–1.1k (market 2026-12-28). Upgrade success/failure odds: **unverified** (assumed always succeeds).
- **Kill speed = hits-to-kill breakpoints** (`secondsPerKill`), not raw damage: more damage only helps when it saves a whole hit. Compare gear over a zone (real enemy HP) or a level range, damage per swing only as tie-break. (First version ranked by damage × hit chance at T1 and wrongly favoured sword + shield; user corrected 2026-12-28.)
- **Upgrade rule** (user, 2026-12-28): only upgrade BiS 1–2 Mythic and BiS 1–3 Legendary per slot (`UPGRADE_WORTHY_RANK` in `src/lib/gear-guide.ts`); each to its own `max_tier` cap. Guide default "realistic tiers" = that rule, everything else T1.
- **Hand setups** (CL100, stats 100, Vulpina, BiS armour; realistic tiers, Lv 140–160): 2× Moonlance T35 6.6 s/kill, Excalibur + Colossus T35 6.8 s, Divinity T35 7.0 s, Moonlance + Colossus 11.2 s. Daggers win because both upgrade (+3 AP each per tier → 915 vs 813 AP); S+S is the tankiest (~235 vs 243–283 damage taken per kill). At T1 S+S / bow / daggers mostly tie on hits. Upgrade cost to cap ≈ 27M (2 daggers or S+S) vs ≈ 14M (bow). Bow = cheapest single item, doubles as hunting bow (hunt eff `HUNTING_BOWS`).
- **Value model**: item worth = % more damage per swing (damage × hit chance ≈ kill speed) and % less damage taken per enemy swing, added to the user's build (/combat profile + saved gear) vs that slot empty, at a chosen enemy level. Gold per 1% = (price + upgrade cost) ÷ focus-weighted %. Market price of gear can be an upgraded copy's sale (Sting showed 35M).
- Ranger in-game talent text is outdated (Eagles Eye +5% crit chance, Nature's Aid +15 crit dmg). The wiki repeats the old numbers (+3%, +10%).

## Pets
Guide: deep dive at /guide/pets (`src/lib/guide-pets.ts`); short version in the new player guide (/guide/new-player#pets). Data: `src/lib/combat/pet-data.ts` (combat stats, mastery bonus), `src/lib/combat/pet-hunting.ts` (move speed, stamina, drain, squad size).
- **Battle uses HP only, hunt uses stamina only.** Sleep refills both. Standard loop: full squad → battle → sleep ~10 s (1+ HP) → cancel sleep → hunt → sleep. A pet at 0 HP can't be sent out.
- Food restores pet HP (spam battling) but costs too much gold; more pets + rotating sleep is cheaper long term. Feeding only makes sense for tryhard league pushes (user, 2026-12-27).
- Pets out at once = 2 + floor(mastery / 12.5) (10 at 100), same count battles and hunts at the same time. Sleep takes longer than a hunt, so 2 rotating groups (20 pets at mastery 100).
- Pets act at the character's location; a pet below the location's lowest enemy level can't hunt there. Hunted mobs flee if nobody fights; pet hunts drop no loot.
- Mastery bonus (Lv 44+ → +20% at 100) and evolution (+5%/stage, max 5) boost AP/Prot/Agi/Acc + move speed; pat (+5%) combat only, not hunting. Crit, HP, stamina get no bonus.
- Hunt length = max stamina / drain (drain by quality, higher grades slower). Agility is the main hunting stat (no gain above ~120 in Citadel), then move speed.
- Museum pet collection milestones count pet **types** (5 Standard + 7 Refined = 12 → milestones 1–2).

## Potions
`src/lib/potion-rules.ts`, `database/potion-values-fix.sql`. Battle XP: POTG 90%, Dragonblood 21%, Strike 17%, Vortex 14%, Battle Potion 10%. Combat XP: Sun's Light 50%, Wraithbane 20%, DMT 12%, Dungeon Potion 7%. Only the same efficiency kind clashes (hunt+hunt, dungeon+dungeon).

## Guilds
- **Member cap** by guild level: 20 (L1), 21 (35), 22 (60), 23 (70), 24 (85), 25 (100) *(wiki)*.
- **Ranks** Recruit < Soldier < Officer < Deputy < Leader *(wiki)*. Officer: applications, kick, challenges, choose guild quests, raids, activate pool. Deputy adds: change rank, hall/components, assaults, armoury purchases, stockpile for quests, accept guild slayer contracts. Leader only: rename, banish, disband. Recruits can't use armoury items.
- Leave/kick → 24h before joining another guild (not after a disband). Leader deleting their account disbands the guild *(wiki)*.
- **Season** = 60 days, ranked by guild EXP; top 25 guilds get 20 Marks. Guild quest EXP/marks and refunded marks don't count for the season *(wiki)*.
- **Marks** from challenges (~1 each), guild quests (1–6), season top 25. Refresh challenge 4, chosen guild slayer target 1, pool 5, assault 1 per wave. Cancelling an assault/raid/pool before start refunds; after start, no refund *(wiki)*.
- **Assault only**: battling in the assaulted zone during the assault window gives 5% of player EXP → guild EXP, 5% → conquest EXP, 5% → player Guild Mastery EXP (per enemy, rounded down; boosted by your EXP effects). Normal battling/skilling outside an assault does **not** feed guild EXP or mastery this way (user, 2026-12-18).
- **Guild Mastery** (max 100): from challenges, guild quests, raids, assaults. Sets Energizing Pool boost, Teleportation Beacon discount (50% at L1 → free at L100 *(wiki)*), guild quest shard bonus (+25% at 100). CL92 guild raid = 35,000 guild mastery XP.
- **Energizing Pool at GM 100** (in-game 2026-12-18): +15% primary skill EXP, combat EXP, hunt EXP, hunt efficiency, guild mastery EXP; **+12%** battle / dungeon / world boss magic find. MF by GM level: `GUILD_MASTERY_BOOST_THRESHOLDS` in DT `src/lib/calculations.ts` (1% … 12%).
- **Challenges** *(wiki)*: 24h each; max per day 5 (L1) … 10 (L100); refreshes 1 … 4; contributors get 2 EXP per item.
- **Raids**: times anchored to CET/CEST (`src/lib/raid-time.ts`). Guild EXP grows with participants; leaving early forfeits rewards. Raid Planner: up to 10 raids, up to a month ahead *(wiki)*.
- **Guild quests** (`GUILD_QUEST_SHARDS`, verified in-game 2026-12-18): **every member** gets shards at 5 milestones (10/20/40/70/100%), even without contributing: ≈10 / 20 / 35 / 50 per quest (Common/Uncommon/Rare/Epic), +up to 25% from own guild mastery (GM 100 Common: 1/1/2/4/4 = 12). The shard number on the quest panel is the **guild total** (Dream Engineers Common = 246). Guild gets 250 / 500 / 1,000 / 1,500 EXP and 1 / 2 / 4 / 6 marks at 100%. Picker: `/challenges` → Guild Quest tab ranks by item gold ÷ guild-total shards. 3 offered (Common / Uncommon / Rare 90%·Epic 10%), 24h from choosing, 3 items each; item amount grows with members (min counted 8, each extra adds less). Contribute from anywhere; members who were in the guild at choose time, or Deputy/Leader from the stockpile (no mastery EXP). Mastery EXP ≈ 540 per hour of crafting time, up to 2× your equal share. Guild EXP and marks only pay at 100%, so finish a Common rather than stall an Epic.
- **Quests vs challenges for marks**: challenges pay ~1 mark each and a guild can run 5–10 a day; a guild quest is one per day for 1–6 marks (only at 100%). Challenges stay the main mark source, quests are a bonus (plus everyone's shards).
- **Daily activity** (`src/lib/activity-processor.ts`, `src/lib/contributions.ts`): by default a member's own quest hand-ins do **not** count toward the daily: members deposit to the stockpile (that counts) and Deputies/Leaders fill the quest from it. Per-guild admin setting `count_quest_contributions` (Admin → Guilds, default off) makes inventory hand-ins count like challenges. Rows are kept either way in `donations` as `[QUEST] <item>` (counted) or `[QUEST-UNCOUNTED] <item>` (reference only), so history survives a setting change. Using stockpile items for a quest **never** counts. Guide page: `/guild-guide`.
- **Activity policy** (2026-12-30, `src/lib/activity-policy.ts`; edited in Admin → Guilds → Activity policy / Not judged): one rule set for the processor (`met_requirement`), auto-warn, inactivity report, overview, dashboard and /me. Requirement mode `gold` / `raids` / `both` / `either` with `raid_requirement` per day or week (raids come from `RAID_PARTICIPATION`); the gold bank only covers days with no log when gold alone can satisfy the rule (gold / either). **Not judged** = rank ≥ `exempt_min_rank` (default Deputy) or on the permanent `activity_excluded` list, plus their alts **in the same guild** (`exemptIdsFor`); alts in another guild are judged there. Holidays (`/away`) are the separate, temporary exclusion. Warn steps `WARN_DAYS` (`src/lib/warning-calculator.ts`). A policy change applies to new checks; stored `met_requirement` of past days changes only when that day is fetched again.
- **Activity pages**: `/overview` (everyone) = member × game-day grid (alts folded into the main row, hover card with items, warnings + bank from `/api/overview`), Items, History (raw `guild_activity_events`), live Guild hall; range 7d/14d/30d/All (All = weekly columns). `/activity` (officers) = one-day Daily Log with per-day correction (`/api/activity/edit`).

### Guild Hall *(wiki)*
Needs guild L10. Components decay 100% → 0% in 80 days; repair only at ≤ 80%; repair time grows with damage; component is offline while repairing. 1 free slot; extra slots cost 10 marks + materials. Relocate for 10 marks.
- API `/v1/guild/{id}/hall` (guild key): per component `blueprint` (build needs), `repair` (condition %, `can_repair`, repair needs), `available_upgrade`. Stockpile amounts appear **only as `quantity.current` next to requirements**, so materials no building needs are invisible. Read live (5-min cache) by `/api/guild-activity/hall`; the Discord post uses `/api/cron/guild-hall`.

| Component | Guild L | Build | Does |
|---|---|---|---|
| Unity Seal | 15 | 10 marks | 3-letter guild tag |
| Mission Table | 25 | 10 | auto-generates challenges |
| Raid Planner | 40 | 10 | queue raids |
| Conquest Banner | 50 | 10 | needed for assaults |
| Armoury | 60 | 10 | buy 3h boosts (1 mark each, 1h buy cooldown per type): Trebuchet +10% combat EXP, Battering Ram +10 combat EXP/enemy, Explosive Keg +10% AP, Scorpion +50 AP, Medical Kit +10% defence EXP, Medical Tent +50 Prot. Different items stack; same one can't be reused while active |
| Teleportation Beacon | 60 | 10 | cheap/free teleport to the hall |
| Energizing Pool | 70 | 15 | 5 marks → 3h boost for all members, schedulable 7 days ahead |

## Conquest / assault
`src/lib/assault-plan-static.ts` (territory boosts, `EXP_REWARDS` / `KILL_REWARDS` shard boards, EXP split) + memory `project-conquest-mechanics`. Wave = 1h = 1 mark. Top 10 guilds by zone EXP rule the zone next season. Shard boards rank every player in the zone (top 25 paid, EXP and kill boards separate, both can pay); our API only sees our own guild, so never project shard ranks.
- *(wiki)* Only battles started after the assault launched count. Guild/conquest EXP stops rising at enemy level 150. Minimum guild EXP per kill uses the enemy's base EXP, ignoring class penalties. Since seasons starting 2026-06-01 the ruler Combat EXP bonus only applies during the 14-day assault cooldown window.

## Slayer
`SLAYER_MILESTONES` in `src/lib/shards.ts` (sample pastes). Wiki has the full rules:
- Contracts: 3 personal + 3 party + 3 guild, each 24h from acceptance, separate boards. Random = free; chosen target costs gold (personal/party, by enemy level) or 1 guild mark. Slayer max level 100.
- Access: slayer level unlocks native enemy level (1–10 → up to 10, then = slayer level), never above combat level. Scaling: CL 80–99 → own CL, CL 100+ → up to 200. Must fight at the contract's level or higher.
- Kill target: 200 + 18 × (enemy level − 1), ±15% random. Party = 4.5× personal. Guild = grows with eligible roster (min 8, diminishing per extra member).
- Shards: 5 milestones (10/20/40/70/100%). Amount depends on **contract enemy level and your own slayer level** at acceptance (e.g. E150: 10 at slayer 1, 23 at 50, 52 at 100; max 65 at E200/slayer 100), members +10%. Party and guild contracts pay **every eligible member** their own amount, even without kills.
- Slayer XP = enemy's base combat XP at contract level (combat XP buffs don't count, slayer XP boosts do).
- Max HP bonus up to +100% at slayer 100 (always on). Enemy rank: permanent per enemy, +1% … +10% damage (rank 100 = 3,876,701 points). Rank damage is in `/character/{id}/effects` (source `slayer_rank`).
- Guild slayer: needs guild L50 + 8 members; Leader/Deputy accept; roster = tradeable members at acceptance; eligibility needs combat level and slayer unlock for the enemy. Party contracts lock the party until all expire; guild contracts never lock.

## Dungeons
- `GET /v1/combat/dungeons/list`: cost (gold), shards, level, location, loot, EXP. Used by `/api/shards` and DT `sync-dungeons`.
- *(wiki)* Difficulty = total combat stats (AP + Prot + Agi + Acc). Entry needs ≥ 70% of difficulty; at 100% you lose 50% HP; above 130% you get bonus MF. Chaining needs low HP loss per run. Completing a dungeon (runs to complete, often 50) gives a permanent +1% MF each. Dungeon shards buy DSS, essence crystals, potions. Seasonal dungeons only during their campaign.
- Dungeoneering: L100 at 16,310,118 XP, then +1 ascension per 1M XP (DT `calculations.ts`). Profit per run incl. loot: Dungeon Tracker.

## World bosses *(wiki)*
Main source of pet eggs. Queue opens 2h before; respawn grows with boss level. Seasonal bosses only during campaigns.

## Forging
DT `src/lib/forging-lessons.ts`: lesson XP/h anchors, material efficiency (100% within +10 levels, −4%/level after, floor 25%), Temper bar shards per full bar by forge level. ~24h fills it (~4 Temper/h); half bar pays 75%, near-empty just over 50%. Full bar stops filling and resets after 48h unclaimed *(wiki)*. Shard values **unverified**: `TEMPER_SHARDS` (from DT) says 5 / 12 / 25 / 50 / 100 at forge 1/25/50/75/100, the wiki says 12 / 28 / 60 / 120 / 240 and may be right. Lessons burn materials worth a lot of gold, so Temper shards are usually not worth chasing.

## Village Mastery
DT `src/lib/villageMasteryData.ts` (buildings, upgrade caps, trade depot, sell rate tiers). ~3k gold/day per character at full setup. Membership EXP boost doesn't apply *(wiki)*.

## Daily quests
Called **daily quests** (never "region requests"; the panel's section headers say Local requests / Other regions). Parser: `parsePersonalQuests` in `src/lib/shards.ts`. *(wiki)*
- 3 quests per location per day, **5 completions per day** across all locations (the in-game "Completed today x/5"), reset at 12:00 UTC, per character. Hand-in needs you at the location; partial deliveries allowed but lost on reset.
- Rewards: Common 6 shards / +10 rep, Uncommon 15 / +22, Rare 33 / +48, Epic 72 / +100. Odds: 1st quest 80% C / 20% U; 2nd 15% C / 70% U / 15% R; 3rd 40% U / 50% R / 10% E.
- Reputation per location up to 100 (~14,400 rep total): +4.1% shards at L10, +10.7% at 25, +22.5% at 50, +35.5% at 75, +50% at 100. Rounded down. Seasonal locations give double rep.

## Museum
Collections: skins, backgrounds, crests, pets (milestones 2–5 need Total Level 100/350/500/700), collectibles, bestiary (kills). Each milestone pays tokens + shards once. `MUSEUM` in `src/lib/shards.ts`.

## Daily rewards / tavern / shrine / events
- Login rewards (`DAILY_REWARD_SHARDS`): member column ≈ 2× free; reset 12:00 UTC. Streak *(wiki)*: separate from the cycle day; MF +1% per 10 days (max 5% free, 10% members at 100 days), replaces not stacks; recover within 48h for 300 tokens. **50-day cycle** (`DAILY_REWARD_CYCLE_DAYS`; wiki's 60 is wrong).
- Tavern tasks: 5 daily → 25, 25 weekly → 150 (`TAVERN`). The wiki's Tavern page only covers the discussion board.
- **Shrine** *(wiki)*: server-wide gold/token donations, resets 12:00 UTC. Tiers (2h, stack): T1 250k gold, T2 550k, T3 1.1M (e.g. combat EXP +5/+10/+15%). 100 gold/day donated → 1h +5% skill EXP blessing. Token = 700 gold, needs total level 600.
- Events: ~4/year (Yule Fest, Springtide Fair, Moonlit Festival, Eve of Shadows), 4,000 shards for completion. Each has a community goal (boosts until a week after) and a team contest.

## Items (catalog)
Table `items` (`database/item-catalog.sql`), filled by `runItemCatalogSync` (`src/lib/item-catalog-sync.ts`) from the daily cron `/api/cron/item-catalog-sync` or by hand in Admin → Price Cache → Item Catalog (`/api/item-catalog`, works on local dev too); helpers in `src/lib/item-catalog.ts`. Use it for any feature that needs item data instead of searching by name.
- **Untradable twins**: many items exist twice. Either the untradable one carries a suffix ("Starfire (Untradable)") or both share a name and only `is_tradeable` (from `/inspect`) differs. Linked by `base_key` (name without suffix, lowercased) → `items.tradable_hashed_id`. Untradable items have no market; their worth = the tradable twin's price, and only if you'd buy it anyway.
- **Price**: view `items_priced` = own market price, or the tradable twin's for untradables (`price_from_tradable`). The price cron prices catalog items by hashed id (one call, no fuzzy name match). Tradable twins and shard-shop items are seeded into `market_cache` automatically.
- **Tags** (`items.tags`, GIN): `quality:<q>`, `category:<c>`, `tradable` / `untradable` / `tradable-unknown`, `has-untradable-twin`, `shard-shop`, `craftable`, `has-effects`, `has-stats`, `tiered`, `opens`. `category` is our grouping of the raw API `type`: exact map `TYPE_CATEGORY` (all 44 types in the 1,401-item catalog, 2026-12-18), word fallback for new types. The sync reports `unknownTypes` → add them to `TYPE_CATEGORY`.
- **Qualities** (low → high, `QUALITY_ORDER` in `src/lib/price-overview.ts`): STANDARD (grey), REFINED (blue), PREMIUM (green), EPIC (purple), LEGENDARY (gold), MYTHIC (red), UNIQUE. In-game colours; use them in UI.
- **API item types** (2026-12-18): weapons SWORD/DAGGER/BOW (34 each); armour HELMET/CHESTPLATE/GREAVES/BOOTS/GAUNTLETS/SHIELD (34 each); tools PICKAXE/FELLING_AXE/FISHING_ROD (10 each); RECIPE 370, CHEST 159, CAMPAIGN_ITEM 119 (seasonal, e.g. "Snowball (2023)"), CRAFTING_MATERIAL 76, ESSENCE_CRYSTAL 72, PET_EGG 43, POTION 37, COLLECTABLE 31, SPECIAL 24, FOOD 14, FISH 13, CONSTRUCTION_MATERIAL 12, UPGRADE_STONE 10, ORE/METAL_BAR/LOG/GEMSTONE ~9, SKIN 8 (backgrounds), TOKEN 7, EMPTY_CRYSTAL 7, VIAL 6, BAIT 6, CAKE 4, MEMBERSHIP 3, RELIC 2, DRINK/METAMORPHITE/NAMESTONE/RESET_STONE/TELEPORTATION_STONE 1. Untradable twins exist across types (membership packs, tokens, essence crystals, birthday cakes…).
- Spelling: the game uses British **Armour** ("Soulguard Armour", "Dreadbane Armour"); never trust hand-typed names. Each link pass renames `gear_items` to the API name by hashed id (`gearRenamed` in the report).
- Empty search query isn't allowed; the sync searches a–z/0–9 (search matches anywhere in the name). Full catalog = 1,401 items.
- **Discovery**: `/v1/item/search` paged (empty query if allowed, else a–z/0–9), plus enemy loot, chest drops and recipe materials. `/inspect` gives `is_tradeable`, `max_tier`, stats, tier modifiers, effects, recipe, chest drops (stored in `details`; `where_to_find` not stored). Re-inspect every 30 days, rediscover weekly.
- Item search endpoint fields/pagination aren't documented to us (docs need login); the sync reads them defensively. Search with a non-exact name falls back to the first hit: always match exact names or use hashed ids.

## IdleMMO API quirks
- Guild activity event types seen (2026-12-18): `CHALLENGE_CONTRIBUTION` ("Contributed 150 Siren's Scales"), `QUEST_CONTRIBUTION` ("Contributed 200 × Yew Log from inventory to “Rebuild the forest walkways”.", `value` = qty, `item` set), `RAID_PARTICIPATION`, `DEPOSITED_STOCKPILE`, `STOCKPILE_QUEST_CONTRIBUTION` ("Used 1 × Yew Log from the stockpile for “Rebuild the forest walkways”.", by the Deputy/Leader who used it), `ACTIVATED_ENERGIZING_POOL`, `JOINED_GUILD`, `LEFT_GUILD`, `KICKED`. Raw events are stored in `guild_activity_events`.
- `/character/{h}/characters` excludes the character itself; order isn't main-first. Class from `/information`.
- `/character/{id}/effects` has no gear combat stats. No player max HP anywhere.
- `/pets` readable by any key unless the owner hides pets.
- 429 → honour `retry-after` (`IdleMMOApi.fetch`).
- `market_cache.item_name` is mixed case ("Bladeburst Elixir" next to "cooked herring"): look a name up in both the game's spelling and lower case.
- `/v1/item/{id}/inspect` also returns `requirements` ({combat, strength|dexterity|defence}), `upgrade_requirements` ([{hashed_item_id, item_name, quantity}] per tier), `health_restore`, `pet` (eggs: the hatched pet's name + official image). Stored in `items.details` (requirements, upgrade_requirements, pet) since 2026-12-28.
- **Images for guide pages**: `/api/guide/images?items=…&pets=1` (public, cached 1h) → in-game image URLs by lower-cased name; client hook `useGameImages` + `<GameIcon>` (`src/components/guide/ItemIcon.tsx`). Pets come from egg inspects (all 47 covered 2026-12-28), profile pets as fallback.
- `/v1/item/search?query=` returns `items[]` (hashed_id, name, description, image_url, type, quality, vendor_price) + `pagination` (current_page, last_page, per_page, total) per DT's types; `/v1/item/{id}/inspect` returns `{ item }`. An empty query returns nothing (tested by the catalog sync).

---

## Wiki vs our data
Checked 2026-12-18. Bold verdict = settled in-game; the rest is open.

| Topic | Our data | Wiki | Notes |
|---|---|---|---|
| Guild quest rewards | Old: one reward split by mastery | Per-member milestones | **Wiki right**; our old text read the guild total as a split pool. Fixed 2026-12-18. |
| Temper bar full-bar shards | `TEMPER_SHARDS` 5 / 12 / 25 / 50 / 100 | 12 / 28 / 60 / 120 / 240 | Open; wiki may be right. Needs one full-bar claim to settle. |
| Daily reward cycle | `DAILY_REWARD_CYCLE_DAYS = 50` | Days 1–60 | **Wiki wrong** (user confirmed 50). |
| Energizing Pool max boost | DT MF up to 12% | 1% … 15% | **Both right**: 15% EXP/efficiency, 12% magic find at GM 100. |
| Ranger talents | +5% crit chance / +15 crit dmg (tested) | +3% / +10% | **Wiki wrong** (copies outdated in-game text). |

## Open questions
- Temper bar shards per full bar: ours or the wiki's (see table)?
- Shards per duplicate skin.
- Can one party be in several leagues at once? (A character is in one party; the wiki doesn't say.)
