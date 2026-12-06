# Giveaways (Dream Hub E3)

Status: **built** 2026-12-05 on `dream-hub`, not yet tested against the DB or Discord.

Setup: run `database/giveaways.sql` (tables + every-minute `giveaways-tick` pg_cron job, which copies URL and secret from `assault-scheduler-tick`), deploy, then `?action=register-hub` (adds `/giveaway` and the **Start giveaway** message menu).

Code: `src/lib/giveaway-draw.ts` (drand + shuffle + dice), `src/lib/giveaways.ts` (data, parsing, payloads, draw), `src/lib/giveaway-discord.ts` (interactions), `src/app/api/cron/giveaways/route.ts` (tick).

Differences from the draft below:
- No named templates. The modal is prefilled with the host's **last used** title, prizes, winners and end time, and Daily Double / ping toggles are remembered too (`app_settings` key `giveaway_last:<discord id>`).
- The pot belongs to the **channel** (`giveaway_pot:<channel id>`). It is added to the 1st-place prize of the next giveaway created there, and amounts add up when the item matches (100 + 300 Cooked Sharks = 400 Cooked Sharks).
- Slot states: `pending` → `claimed` → `sent` → `done` (🤝 trade accepted), or `rolled_over`. Sent slots can still be rerolled (the 24 h trade rule).
- Rules text lives in `app_settings` `giveaway_rules`. Leadership edits it from 📜 Rules → ✏️.
- Achievements (community category): `giveaway-1..3` wins 1/5/15, `double-1..2` Daily Double hits 1/3, `rollover-1..2` rollovers 1/3. A rerolled-away win doesn't count.
- Website (optional extra, members only): `/giveaways` (running, recent winners, luckiest members; linked in the footer) and `/giveaways/<short id>` (winners, rerolls, full drawn order, **Check it in my browser** recomputes the draw with Web Crypto and compares the randomness with the public drand beacon). `/giveaway verify` links there.
- Admin → Discord → **Giveaways** (officer+ view, deputy+ edit): running giveaways, prizes still to hand out (over 24 h flagged), rules editor, rolled-over pot per channel. Hosting, rerolls and marking sent stay in Discord.
- Tested 2026-12-05 against the live DB with a throwaway giveaway (draw, pot merge, host excluded, alt bundle, site views); not yet run in Discord.

## Official giveaway rules (staff text, the bot enforces them)

> Only active members of Dream Guilds can participate in giveaways.
> Prizes will be sent to characters that are actually in a Dream Guild.
> Characters must be in the guild prior to the prize being drawn.
> Accept the trade within 24 hours, or the giveaway will be rerolled.
> Host cannot participate in their own giveaway.
> If you'd like to host a giveaway, please open a ticket in contact-leaders.
> Giveaway periods vary depending on the item(s), tier, and other factors.
> These rules can change.

The text is stored in settings, so staff can edit it. A **📜 Rules** button on the card shows it privately.

| Rule | How the bot handles it |
|---|---|
| Only active Dream members | Enter checks that the Discord user is linked to at least one character currently in a Dream guild |
| Prize goes to a Dream character | The claim dropdown lists only Dream-guild characters |
| In the guild before the draw | Dream-guild characters are snapshotted at draw time; the claim dropdown only offers those. A character that joins after the draw can't be picked |
| Accept the trade within 24 h | Each slot has a 24 h clock after ✅ Sent. When it runs out, the host gets a 🔁 Reroll prompt (the bot can't see in-game trades, so the host confirms) |
| Host can't enter | Enter is blocked for the host's Discord account |
| Periods vary | End time is free (duration or date) |
| Hosting via ticket | Only the Leadership role can start giveaways; anyone else goes through a ticket as before |

Giveaways don't need Dream Crystals, so this can ship while Phase 3 is on hold.

## Why move off AutoMod

What AutoMod can't do today (from #giveaway 22.11–05.12 and what Grymweld said):

- You can't reroll one winner of a multi-winner giveaway. Grymweld has rerolled single-winner ones several times and wants a **10-winner Christmas attire** giveaway without making 10 giveaways.
- There are no per-place prizes. On Thanksgiving, 1st place got 100 sharks and 2nd got 50 turkey feathers, and the bot only showed "100 Cooked Sharks, 50 Turkey Feathers".
- Only 3 giveaways can be set up.
- The **Daily Double** 🎲 is done by hand: the host asks "pick 1–6" the next day, runs AutoMod's dice and works out who won.
- **Rollovers** are tracked by hand: papanca rolled over 100 → 200 → 300 → 400.
- There's no eligibility check. People tried to send prizes to characters in other guilds (the Coal giveaway).
- The fixed footer reads "We will chose 1 winners".

## Rules

- **The host stays in charge.** The bot never writes the spiel. Grymweld writes it, with custom emoji, jokes and pings, exactly as he does now. The bot handles the entry button, the draw, rerolls, the dice, rollovers, prize tracking and stats.
- **Discord only** works end to end. No website account is needed.
- **Fair draw.** Staff can't rig it and can't fish with rerolls (see "Fair draw").

## Flow

### 1. Create

There are two ways to start one. Both open the same short modal.

**A. 🎉 Start giveaway** on the host's own message (**default**, user decision). Grymweld writes the spiel as a normal message in #giveaway, with emoji autocomplete and everything, then right-clicks it → Apps → 🎉 Start giveaway. DreamBot replies to that message with the entry card, so the spiel stays under Grymweld's own name.

**B. `/giveaway start`**: the spiel goes into the modal instead and DreamBot puts it inside the card. `:kekw:`-style names are turned into server emoji. This is for scheduled posts written ahead of time.

**Showing who wrote it:** in both modes the card shows the host subtly as an embed author line (small avatar + "Grymweld"). In mode A the reply arrow also links to his message. Nothing loud like "HOST: …".

Modal fields:

| Field | Example | Notes |
|---|---|---|
| Title | `🦈 SHARK GIVEAWAY 🦈` | Prefilled from the template |
| Prizes | `100 Cooked Sharks` or one line per place: `100 Cooked Sharks` / `50 Turkey Feathers`, or `10x Christmas hat or scarf` | One line = every winner gets it. One line per place = per-place prizes. `Nx prize` = N winners with the same prize |
| Ends | `03:30` (default, next 03:30 UTC) · `12h` · `2026-12-24 18:00` | |
| Options | Daily Double, ping @Giveaway, schedule post at | Shown as toggles on the preview |

Next comes an ephemeral **preview** with **Post**, **Edit**, **Cancel** and option toggles. The preview also shows **talking points** for the spiel: last winner, current Daily Double drought or streak, the rollover pot, the most wins this month, and how many in a row someone has won. These are hooks for the next post ("Schro has come close once before…").

**Templates** (`/giveaway template save|list|delete`) remember title, prize, winner count, end time, Daily Double and ping. Starting from the `shark` template only asks for the spiel.

### 2. Entry card (DreamBot, edited live)

```
🦈 SHARK GIVEAWAY 🦈                         hosted by Grymweld
🎉 100 Cooked Sharks  (+300 rolled over 🎰)
🏆 1 winner · 🎲 Daily Double on · ends <t:…:R>
👥 42 entered
[🎉 Enter]   [⚙️ Host]
Fair draw: drand round 1234567 · /giveaway verify
```

- **🎉 Enter** checks eligibility and answers with an ephemeral "You're in (#42)" and a **Leave** button. Clicking again also offers Leave.
- The entrant count is updated by editing the card, throttled to one edit every 10–15 s.
- **⚙️ Host** only works for the host and staff (see "Host panel").
- With the ping option on, the @Giveaway role is pinged on the last line, so Grymweld doesn't need his separate `@Giveaway` message. He can still post one.

### 3. Draw

A 1-minute pg_cron tick (with a GitHub backup, the same pattern as `assault-scheduler`) closes due giveaways:

1. Freeze the entrant list and edit the card to "Ended · drawing…".
2. Wait for the drand round and draw the winners.
3. Post the result in their usual style:
   ```
   🎉 The Shark Giveaway has ended!
   🥇 100 Cooked Sharks — @Schro
   🥈 50 Turkey Feathers — @Wayat
   [🎁 Claim prize]  [🎰 Roll over]   (only winners can click)
   @Schro @Wayat
   ```

### 4. Claim

- **🎁 Claim prize** shows a dropdown of the winner's characters that are **currently in a Dream guild**, and the winner picks which one gets the prize. Characters outside Dream aren't listed, which closes the "prize to another guild" loophole without anyone having to police it.
- **🎰 Roll over**: the winner gives up the prize and it's added to the pot of the next giveaway in the same channel (the template, if one was used). The next card shows the pot and who rolled it. The host can always set or clear the pot by hand (create preview + host panel), so hand-typed pots still work.
- The 24 h rule: a slot that isn't claimed within 24 h of the draw, or whose trade isn't accepted within 24 h of ✅ Sent, shows "⏰ expired" in the host panel, and the host gets a ping with a 🔁 Reroll button. Nothing rerolls automatically, because the bot can't see in-game trades.

### 5. Daily Double 🎲 (optional per giveaway)

1. After the draw the winner gets six buttons, `1`–`6`, and picks a number.
2. The bot **rolls as soon as the winner picks** (user decision; no host button), using the drand round after the pick.
3. It posts `🎲 Rolled 4. Dydesi picked 6, no double this time` and doubles the prize on a hit.
4. Daily Double hit/miss streaks are tracked and shown as talking points.

### 6. Fulfilment

The host panel lists each winner: place, prize (doubled if it hit), the claimed IGN and the status:

`waiting for claim` → `claimed: <IGN>` → `✅ sent`

The host clicks **✅ Sent** after handing out the prize in game. Once every slot is sent, the result message gets a small "all prizes sent" line.

### 7. Prize donors (member's own item)

Members can give away their own item, but Leadership runs the giveaway. The host picks **🎁 Prize from…** (a user picker in the create preview, and in the host panel until the draw). The donor:
- is shown on the card ("🎁 prize from @X") and in the embed author line ("Hosted by Grym · prize from X");
- can't enter or win, the same as the host. If they had already entered, their entry is removed when they're set as donor;
- sends the prize in game. ⚙️ opens a reduced panel for them with only **📦 Mark prize sent** and **🤝 Trade accepted**. Rerolls, edits and the pot stay with the host and Leadership;
- is pinged with the host when a deadline is missed. Winners see "@X will send it" when they claim.

Stored in `options.donor_id` / `options.donor_name` (no migration).

### Channels

Giveaways post only in these channels (`GIVEAWAY_CHANNEL_LIST` in `src/lib/giveaways.ts`). `/giveaway start` and `/giveaway pot` offer them as a fixed choice (default #giveaway); **Start giveaway** on a message only works there.

| Channel | Who can enter |
|---|---|
| #giveaway `1444813206592950477` | any linked Dream character |
| #leadership-chat `1444751853500760146` | Leadership role only (leader-only giveaways) |
| #dream-engineers-pool `1457858366188683327` | a DE character; the prize goes to a DE character |
| #dream-invaders-assault `1444748982831026268` | a DI character; the prize goes to a DI character |
| #bot-commands `1444752758619115600` | any linked Dream character (tests) |

The card shows "🔒 Leadership only" / "🔒 DE members only". Each channel has its own rolled-over pot.

## Host panel (⚙️ on the card or the result, or `/giveaway manage`)

Ephemeral, for the host and staff only:

- **Per-winner 🔁 Reroll**: pick the slot and a reason (`no-show`, `not eligible`, `asked to pass`, `other`). The new winner is the **next person in the drawn order**, never a fresh random pick, so a reroll can't be used to fish for someone. Every reroll is posted publicly as a reply: "🔁 2nd place rerolled (no-show): @X → @Y".
- **End now**, **Extend**, **Cancel** (cancelling before the draw needs a reason, which is posted).
- **Edit prize/title** before the draw.
- **✅ Sent** per winner, which starts the 24 h trade clock.

## Fair draw

At post time the card names a future **drand** round (quicknet, public randomness that nobody can know in advance) timed for just after `ends_at`.

At close:
1. Sort entrant Discord IDs and store `entrants_hash = sha256(sorted ids)`.
2. Seed = `sha256(drand_randomness + giveaway_id)`.
3. Shuffle the sorted list deterministically with that seed.
4. Winners = the first N. Rerolls take N+1, N+2 and so on.

`/giveaway verify id:` (anyone) shows the entrant count, the hash, the round, the randomness and the full order, so anyone can recompute it. The dice works the same way, using the first round after the winner's pick: `(randomness mod 6) + 1`.

If drand is down, retry every tick and show "drawing…". There is no fallback to `Math.random`.

## Eligibility (decided)

- **Enter:** the Discord user must be linked (member mapping) to at least one character currently in a Dream guild, and must not be the host.
- **Prize:** goes only to a character that was in a Dream guild at draw time (see the rules table).
- No exclusion of recent winners for now (user decision).

People who fail the check get a private reason ("no Dream character linked to your Discord, ask staff in #…").

## Stats

- **`/giveaway stats [user]`**: wins, Daily Double hits, biggest single prize, longest win streak, rolled-over total.
- **`/giveaway history`**: the last 10 giveaways with winners.
- Feeds into achievements (later, optional): `First win`, `Daily Double hit`, `Philanthropist` (rolled over 3×). Each unlock posts in #hall-of-fame.

## Data (migration `database/giveaways.sql`)

The database is close to the free-plan limit, so the design keeps few tables and uses JSON in place.

| Table | Fields |
|---|---|
| `giveaways` | id, template_key, channel_id, message_id, source_message_id (option A), result_message_id, host_discord_id, title, spiel (option B only), prizes jsonb `[{place, label, qty?}]`, winner_count, ends_at, post_at, status `scheduled/open/drawing/ended/cancelled`, options jsonb (daily_double, ping, rollover_allowed, claim_hours, eligibility), drand_round, entrants_hash, randomness, order jsonb (drawn order of Discord IDs), winners jsonb `[{place, discord_id, ign, status, dd:{pick, round, roll, hit}, rerolls:[{from, to, reason, by, at}]}]`, rollover_in jsonb, created_at |
| `giveaway_entries` | giveaway_id, discord_id, entered_at. Unique pair. Deleted 30 days after the draw, because the hash and order stay on the giveaway |
| templates | one jsonb key in the existing settings/config table instead of a new table |

Stats are computed from `giveaways.winners` (a few hundred rows a year).

## Discord commands (`register-hub`)

- Message context menu **🎉 Start giveaway** (new command type 3; the bot has none so far).
- `/giveaway start [template]` · `manage [id]` · `template save|list|delete` · `stats [user]` · `history` · `verify id:`.
- Hosts: anyone with the **Leadership** role (`LEADERSHIP_ROLE_ID` 1444749350285611038 in `hub-discord.ts`). No new role.
- AutoMod giveaways stay available as a fallback.

## Website (optional, later)

A `/giveaways` history page with the verify view. Admin → Discord → Giveaways lists the open ones, with the same host actions.

## Build order

1. Tables, the draw library with drand and a deterministic shuffle (with tests), the entry card and Enter, and the tick that draws and posts results.
2. Host panel: per-winner reroll, end/extend/cancel, claim with the Dream-character dropdown, ✅ Sent.
3. Daily Double, rollover pot, templates, talking points.
4. Stats, history, verify. Achievements later.

## Open questions

Answered 2026-12-05: spiel = host's own message (A) by default, with the host shown subtly · Enter = any linked Dream character · prize only to a Dream-guild character · Daily Double rolls on pick · no anti-streak · hosts = Leadership role · AutoMod stays as a fallback.

Rollover (decided): the winner clicks 🎰 Roll over themselves; the host can always edit the pot by hand (set / clear in the host panel and in the create preview).
