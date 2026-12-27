# Dream Guilds (guild-tracker)

## Game knowledge
Read `docs/game-knowledge.md` before building or changing anything that depends on how IdleMMO works
(shards, leagues, combat, potions, guilds, conquest, dungeons, API quirks).
When a change teaches something new about the game, update that doc in the same change.
Official wiki (https://support.idle-mmo.com/wiki/) is good for orientation but can be vague or stale; in-game pastes and API data win. The doc explains how to fetch it (JS app, read the `data-page` JSON).
Game numbers live in code constants (e.g. `src/lib/shards.ts`, `src/lib/assault-plan-static.ts`); import them, don't copy them.
