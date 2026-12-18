# Dungeon Tracker × Dream Guilds

Plan for making the Dungeon Tracker (DT, repo `~/Dungeon/dungeon-tracker`) and the Dream Guilds site
(DG, this repo) work as one product. Drafted 2026-12-11. **Nothing is built yet.** Update the status column as steps land.

## Recommendation

Keep two repos, two Vercel projects and two Supabase projects. Connect them with three things:

1. **One look**: shared branding, shared top strip, links both ways.
2. **One identity**: link a DT account to a DG account once, then DT knows who you are in Dream.
3. **One small private API** ("bridge") between the two servers for roster and dungeon data.

### Why not merge

| Option | Problem |
|---|---|
| One repo / one app | DT is Next 16, React 19, Tailwind 4 and about 40k lines. DG is Next 14, React 18, Tailwind 3. DG would need all three upgrades before any page could move, with no visible gain for users. |
| One Supabase project | Both sides have their own `auth.users`, and almost every DT table hangs off `dungeoneers → profiles → auth.users`. Table names clash (`gear_items` exists in both). DG's database was already near the free limit in December. |
| **Bridge (chosen)** | Each step ships alone, either site keeps working if the other is down, and it can be switched off. It does not block a later merge. |

## What exists today

| Topic | Dream Guilds | Dungeon Tracker |
|---|---|---|
| Account | Email login, one claim = whole alt bundle, **approved by an officer** or by Discord mapping | Email login, one character per account (`dungeoneers.profile_id` is unique) |
| Character ownership | Verified | **Not verified**: anyone can claim any free character |
| Character key | `members.hashed_id` | `tracked_players.hashed_character_id` (expected to be the same IdleMMO ID; step 0 confirms it) |
| Dungeoneering data | Level + XP daily in `members.game_stats`, no history | Snapshots over time, 3/7/30 day gains, gear, runs, drops, P&L |
| Dream guild list | `guilds` table, public `/api/guilds/directory` | `guild_families`, typed in by hand in admin |
| Discord | DreamBot: all slash commands, live messages, role sync, verified `user_discord_links` | Forging/alchemy shop message only, Discord ID typed in by hand |
| Mentions of the other site | Guide links, assault gear link | None |

Two consequences shape the whole design:

- **Trust only flows DG → DT.** A DT claim must never grant a guild role, site access or a DG claim.
- **Slash commands stay in this repo.** A Discord app has one interactions URL, and DG owns it. DT only supplies data.

### Fix regardless of this project

The DT shop asks for a Discord user ID and checks that this person is in the server and has the Leadership role. It does
not check that the person typing it *is* them, so any DT user could post a shop in a leader's name. Step 4 fixes it
by taking the ID from the verified link instead.

## Steps

Every step is usable on its own. Sizes: S = one short session, M = one full session, L = several.

| # | Step | Repo | Size | Status |
|---|------|------|------|--------|
| 0 | Data check | none | S | |
| 1 | Shared look and cross-links | both | M | |
| 2 | Roster bridge: Dream members recognised in DT | both | M | |
| 3 | Account link ("Connect Dream Guilds") | both | L | |
| 4 | Guild shop on verified identity | DT + small DG | M | |
| 5 | Dungeon data inside DG | both | M | |
| 6 | Discord: `/dungeon`, event dungeons, weekly gains | DG + small DT | M | |
| 7 | Shared gear and price data | both | M | optional |
| 8 | One domain | both | S | optional |

### 0. Data check

Before building, measure the overlap: how many DT characters are Dream members, whether the IDs match, how many people
have accounts on both sites, and the DT database size. If IDs do not match, step 2 needs a name fallback (names can change, so
only as a one-time backfill).

Run in the DT Supabase SQL editor for size:

```sql
select pg_size_pretty(pg_database_size(current_database())) as db,
       pg_size_pretty(pg_total_relation_size('tracked_player_snapshots')) as snapshots,
       (select count(*) from tracked_players where is_active) as tracked,
       (select count(*) from dungeoneers) as accounts_with_character;
```

### 1. Shared look and cross-links

Needs no database or API work, and does most of the "this belongs to Dream Guilds" job.

**DT**
- Retheme through Tailwind 4 theme variables: redefine `--color-zinc-*` as the DG navy and `--color-indigo-*` as crystal blue in
  `globals.css`. That recolours about 4,700 class uses without touching components. Amber, emerald, purple etc. keep their meaning (rarity, profit).
- Port `DreamMark`. Logo becomes "Dungeon Tracker · by Dream Guilds"; favicon, page title and footer follow.
- Slim strip above the nav: `Dream Guilds · Dungeon Tracker`, current site highlighted. Same strip in DG.
- Landing page: short "Built by Dream Guilds" block linking to the Discord and `/guilds` (guild picker). Outsiders who use DT are possible recruits.
- Privacy page currently says "independent fan-made tool": say it is run by Dream Guilds, still not affiliated with IdleMMO.

**DG**
- **Dungeons** as a plain top-level nav link, external at first, pointing to step 5's page later.
- Guide: list Dungeon Tracker under *Dream tools*. The uncommitted edit in `game-guide.ts` currently puts it under *Community tools*.
- One constant for the DT base URL. Today it is written out twice (`game-guide.ts`, `assault-plan-static.ts`).

### 2. Roster bridge

DT learns who is in Dream, from public game facts only. No accounts involved.

- DG `GET /api/bridge/roster`: guilds (id, name, tag, active) and characters in them (`hashed_id`, IGN, guild, main's `hashed_id`). No emails, Discord IDs,
  warnings or activity.
- DT daily job stores it in a new `dream_roster` table. If DG is down, DT keeps yesterday's copy.
- The "Dream Guilds" family on the leaderboard is filled from the roster. No more typing guild IDs in admin; other families stay manual.
- Leaderboard: Dream tag on players, **Dream only** filter, alts shown with their main.
- Optional: auto-track every Dream character so the Dream board is complete. About 155 more daily API calls and snapshots, so decide after the size check in step 0.

### 3. Account link

Works like "Sign in with ...". DG is the identity provider.

1. In DT, press **Connect Dream Guilds**. DT stores a random `state` in an HttpOnly cookie and redirects to DG `/account/connect`.
2. DG asks for login if needed, then shows what will be shared, with Allow / Cancel.
3. DG creates a one-time code (only its hash is stored, 2 minutes, single use) and redirects to DT's **fixed** callback URL.
4. DT checks `state`, then swaps the code server-to-server for the identity: DG user ID, characters, guild, position, Discord ID.
5. DT saves it in `dream_links`. Refreshed daily and when you open your profile.

Cases to handle:

| Case | Result |
|---|---|
| Signed in to both | Linked after one click |
| No DT account yet | DT creates one and signs you in |
| DT account exists with the same email but is not linked | Sign in to DT once, then link. **Never auto-link by email**: it would allow account takeover if either site has unconfirmed emails |
| DG claim still pending | Link is stored, Dream features unlock on approval |
| DT tracks a character that is not in your DG bundle | Keep it, show "not a Dream character", offer to switch |
| Your character is claimed by someone else in DT | Goes to the existing DT admin requests, with "verified by Dream Guilds" on it. Not moved automatically, since run history hangs off it |
| You leave Dream | Tag and Dream features go at the next refresh. DT account and data stay |
| Unlink on either site | Removed on both. If the other site is down, the daily refresh cleans up |

What the user gets: guild and position in the DT header, a character picker from your verified bundle in onboarding, and "Sign in with
Dream Guilds" on the DT login page. DT stays at one active character per account; true multi-character support would touch nearly every DT route and is
a separate project.

### 4. Guild shop on verified identity

- Discord ID comes from `user_discord_links` through the link. The manual ID field goes away.
- Existing shops keep running for a grace period with a "connect to keep your shop" notice, then get disabled.
- Seller rule becomes a setting: Leadership only (today) or any linked Dream member.
- Shop is switched off when the link ends or the seller leaves Dream.
- DG: **Guild shop** page listing everything for sale across sellers, with a link to each Discord message.
- Later: buyer presses "I want this" on the Discord message. That button has to be handled in DG's interactions route.

### 5. Dungeon data inside DG

- DT `GET /api/bridge/dungeoneers?ids=...`: dungeoneering XP, ascension, 7/30 day gain, last sync. Public-level data only.
- DG `/me` and `/p/[ign]`: **Dungeons card** with level, ascension, weekly gain and a button to DT. Not tracked yet: "Start tracking".
- DG `/dungeons`: Dream-only board (total and weekly gain), top movers, what the tracker can do.
- Runs, drops, gold and P&L stay private in DT. Sharing favourite dungeon or completions on your profile is an opt-in switch, default off.
- DT side: preset the Energizing Pool toggle for members of a pool guild. `getEnergizingPool` exists in DG's API client but nothing calls it yet.
  Conquest magic find already reaches DT through the character's active effects.

**No Dream XP from logged runs.** DT runs are typed in by the player, so they could be faked for roles and season rank. Only API-read
dungeoneering XP and levels may count, and DG already has those for the Dungeon Master achievement.

### 6. Discord

Must work without any website account, as with every DreamBot feature.

- `/dungeon [ign]`: level, ascension, weekly gain, 📢 Share button, link to DT. Falls back to `members.game_stats` if DT is down or does not track the character.
- Live message `dungeon-events`: posts when an event dungeon opens and before it ends, from DT's `event_dungeon_schedules`.
- Weekly "Dungeon movers" message, top gains in Dream.
- Guild shop messages get the Dream footer and a link to the shop page.

### 7. Shared gear and price data (optional)

DG's `gear_items` was copied from DT once and its stat code was ported by hand, so the two can drift. Make DT the source for gear and tier
data with a weekly copy into DG. Share market prices only if both really sync the same items. Keep potions separate: DG's values were corrected by hand.

### 8. One domain (optional)

A custom domain such as `dreamguilds.xyz` with `dungeons.dreamguilds.xyz` is the strongest sign that it is one product. It costs a yearly domain fee and needs new
Supabase redirect URLs, Discord interactions URL and cron `SITE_URL` secrets. Old `vercel.app` links should redirect. Logins stay separate per
site, so step 3 is still needed.

## Technical rules

- **Secret:** new `BRIDGE_SECRET` in both Vercel projects, sent as a bearer token, compared in constant time, server-side only. Not `CRON_SECRET`, and never a Supabase service key of the other project.
- **Kill switch:** `BRIDGE_ENABLED` in both. Off = both sites behave as they do today.
- **Failure:** 3 second timeout, then cached data or a hidden card. A page never fails because the other site is down.
- **New tables:** DG `dungeon_links` (user, DT profile, share switch) and `dungeon_link_codes`. DT `dream_roster` and `dream_links`. No history tables.
- **RLS:** all four are service-role only. DT users may read their own `dream_links` row.
- **Contract:** every bridge response carries `v: 1`; the receiver ignores unknown fields. Additive changes only, so deploy order does not matter.
- **Order per step:** migration, then the providing site, then the consuming site.

## Test before each release

- Link, unlink and relink with your own account, then with a second account that has no DT login.
- Reused, expired and tampered code or `state` are all refused.
- Bridge routes return 401 without the secret, and responses contain no email.
- Turn `BRIDGE_ENABLED` off on one side and click through both sites.

## Decisions needed

| # | Question | Recommendation |
|---|----------|----------------|
| 1 | Does DT stay open to players outside Dream? | Yes. It doubles as recruiting, and existing users lose nothing |
| 2 | Name | Keep "Dungeon Tracker", add "by Dream Guilds" |
| 3 | Who may run a guild shop? | Any linked Dream member, once step 4 is in |
| 4 | Auto-track all Dream characters? | Yes, if the DT database has room |
| 5 | Custom domain? | Yes, but after step 3, so it does not hold anything up |
