# STATUS — LaxeLord

Updated by the main session at the end of every working session. Read this
first when starting or resuming; it is the source of truth after compaction.

## Current state (2027-01-01)

- Branch `add-custom-monster-from-lol`. Everything up to `527a1ba` (guild boss,
  B3) is committed; sections below that say "uncommitted" are older than that.
- Uncommitted: the exploit and bug fixes of 2027-01-01 (next section). The
  owner commits.
- Last checks (coder run): typecheck OK, build OK, server tests 386/386,
  e2e 30/30 with `LAXE_CHROME=C:\Program Files\Google\Chrome\Application\chrome.exe`
  (Playwright's own Chromium is not installed).
- An intermittent native V8 crash (Node 24.24.0) can fail one test file; rerun.

## Auto-loot, custom map list, class promotion (2027-01-01, uncommitted)

- AUTO loots before the next monster; loot on by default.
- Map window Region tab lists all custom maps with free Travel (level gated).
- Automatic promotion at 20 and 30 (`protocol/src/promotion.ts`). Row 4 needs
  level 30 via `SECOND_PROMOTION_SKILLS` (data only asks for 20).
- Only typecheck run (owner verifies in play); new and updated tests not run.
- Return points (last 9 maps) committed in `62c5f3b`.

## Quest teleport and drop rate x10 (2027-01-01)

- "Go" teleports to a far quest target, free (`game/npc/quest-travel.ts`).
- Item drops x10 via `DROP_RATE` (gold and original quest drops unchanged).
- Server tests 414/414, typecheck OK. Owner tests both in play.
- Open: return points (map window) have no server handler (ids 304101-304104).

## Outfit sets, stack split, quest item drop — done 2027-01-01 (uncommitted)

- Sets 1/2 switch and persist (`characters.weapon_set`, migration 0012, applied
  on server start); only the active set counts for stats and attacks.
- Bag split honours the count; quest items cannot be dropped (error 134). This
  closes the two "Open" items in the next section.
- Checks (coder run): typecheck OK, build OK, server tests 404/404,
  `play.e2e.ts` 24/24 on the second run (first run: crypt step timed out).
- Open: `play.html` is browser-cached for 1 hour (`core/static.ts`), so hard
  reload after a rebuild. Character select probably always shows set 1.

## Drop, sort, 5 bag pages — done 2027-01-01 (uncommitted)

- Items and gold can be dropped; sort works for bag and storage
  (`game/items/sort.ts`, frame defs in `protocol/src/item-sort.ts`).
- `BAG_SLOTS = 100` (`protocol/src/wire.ts`). Inventory frame 34006 grew from
  3864 to 6424 bytes: restart server and reload client together.
- Checks (coder run): typecheck OK, build OK (one CSS warning), server tests
  398/398, `play.e2e.ts` 24/24.
- Open (owner): quest items can be dropped and picked up by others after 30 s.
- Open: splitting a stack in the bag seems to move the whole stack (read from
  code, not tested).

## Skill quest fix and starter quest — done 2027-01-01 (uncommitted)

- Skill quests (10070, 11670) store a first-to-last skill code range in `need`;
  the server matched exact codes, so only code 2000 counted. Fixed in
  `game/npc/quests.ts`.
- A new character now has its first quest accepted (`acceptFirst`). Mechanician,
  Knight and Atalanta have no class quest and get 10060. Existing characters
  unchanged.
- Checks (coder run): typecheck OK, server tests 388/388, `play.e2e.ts` 23/23.
  Build and the other two e2e files not run.
- Not done: 11670 still cannot be completed (no gauge skills, 11660 not
  tracked); goals of 11650, 11700, 11710 are not tracked.

## Levels 1 to 150: 25 maps, 173 monsters, 286 pieces of gear — done 2027-01-01 (uncommitted)

Everything about it, with the commands: [MAPS-MONSTERS-ITEMS.md](MAPS-MONSTERS-ITEMS.md).

- **Before the next server start: `pnpm --filter @laxelore/server seed`.** `gamedata/`
  on this machine is done, the database in `.data/pglite` is not seeded yet.
- Maps 60003 to 60027, one per 6 levels. All champions of `relaxData/` on them, none
  failed. Level cap 150. Gear every 10 levels from 50, which drops there.
- All from scripts in `tools/`, because `gamedata/` is not in git. No protocol, DB
  schema or dependency change. `equip/` and `maps/` were not used.
- Cho'Gath moved from Mioden (level 5) to Saltwind Shore 60006 (level 22).
- Checks: also a seed of an empty scratch database, twice; all 25 maps in headless
  Chrome with every model loaded (28/28).
- To decide: exp of our monsters up to level 40 is low (about 8,000 kills for level 40).
- Not for release: the models belong to Riot Games.
- Next: owner playtest, then the numbers.

## Original map 60002 "Sunmere Valley" — done 2027-01-01 (uncommitted)

- `tools/make-map.mjs` generates a map's own ground (one `MAPS` entry per map);
  custom maps no longer need a donor (`docs/NEW-MAP.md`). Space-Time Gate in
  (free, level 1), walking gate back to Mioden. No protocol/DB/dependency change.
- Other machines: run `node tools/make-map.mjs`, then seed (gamedata not in git).
- Checks (coder run): typecheck OK, build OK, tests 380/380, e2e 24/24, headless
  walk on 60002. Not checked: gate-window pick by hand, day lighting, mobile.
- Limits: no props, NPCs, music or `solid.bin`.
- `maps/` was NOT imported: most files are `RSGP`-packed third-party assets, 19
  JSON files are saved 404 pages.
- Next: owner playtest; decide level/price of entry, whether to add trees/rocks.

## Exploit and bug fixes — done 2027-01-01 (uncommitted)

No protocol id/layout or DB schema change. New shared file
`packages/protocol/src/combat-rules.ts` (`MAX_AREA_TARGETS`).

Session A (exploits)
- Targets: basic and single-target 1, area 8 (owner's number; no skill data has
  a count). Extra ids are cut, not refused. A strike naming nobody is refused.
- Caps (owner chose "Moderate", `CAPS` in `combat/stats.ts`): evasion 50, combo
  50, damage reduction 60 (percent part only), attack speed +60 (means 60% less
  time between hits), move speed +50, reflect 50, total crit 60; slows stop at
  30% of base; mount bonus after the move cap. Attack-speed `Math.abs` fixed.
- Guild blessing only for those who entered the run; members above the level
  recorded at the call cannot join; the win is one transaction.
- Crypt passed items only for characters who claimed that chest today.
- Bounties: 3 completions a day, accepted ones expire at 00:00 UTC, offer day
  rechecked at accept and hand-in.
- Crafted gear (with a maker's name) sells for `floor(price/15)`; audit of 225
  recipes found 1 loop (24 at negative tendency), now 0.
- Outsiders, party and opponent cannot heal, buff or cleanse a duellist.

Session B (bugs)
- Loot anchor stays where auto was turned on (in a quest hunt it follows hits).
- Auto-run: leg compares kind, destination and price; stuck = no progress to the
  next path point; refused fare ends the run; gate reason shown.
- Client loot lock ends after 30 s.
- Dead players cannot shop, use storage or quest NPCs; use-skill quests count
  only successful casts; bag merge is one transaction; bag weight is refreshed
  after pickup/quest changes and correct at login.
- `custom-maps.json` is validated at start; a character on a missing map moves
  to Mioden. Resurrection offer lasts 60 s.
- A skill with no implemented effect is refused before MP (only 5069).
- Spawn editor: 5000 places in all; loud warning with production-looking config.
- Deleting a character whose market shop holds goods or gold is refused (result
  6, new message in 15 languages): bag and storage are per character, so there
  is nowhere to refund to.

Owner to decide
- Keep refuse-on-delete, crafted-gear price, and "missing the next guild kill
  ends your blessing early"?
- Should fighting range (not only loot) be limited around the auto anchor?
- Skill 5069 has target `self` in its data, unlike its lower ranks (`area`).
- Haste skills 308x/409x give more flat speed than the cap at high levels.

Open / not verified
- Not played by hand in a browser (8-target areas, capped haste, new refusals,
  auto-run, loot anchor). New translations unreviewed.
- Multi-hit and ignore-defense effects (16000-16002, 16010) are still plain hits.
- Buffs cast just before a duel carry into it. Using a potion does not refresh
  the shown weight. Agility tooltip crit does not match the server.

## Done 2026-12-29 — all 6 tasks of TOP6-PROMPT.md

1. Autosave (`core/saves.ts`: dirty snapshot, every 45 s, level-up and map
   change; per-character save queue).
2. Economy operations are one DB transaction each; ground-item claim.
3. Seed is one transaction; no default-password account on real Postgres;
   backup/restore in README.
4. NPC distance for quests, gate distance, login throttle, token revoke on
   quit, password required to delete a character.
5. Server movement validation; `MOVE_SLACK` env (default 300).
6. Auto attack (Z) and auto skill (right-click a quickbar skill slot).

Tasks 1–5 and task 6 part 1 committed by the owner; part 2 uncommitted.
Final run: typecheck OK, build OK (one CSS warning), server tests 56/56,
e2e 13/13 (needs `LAXE_CHROME=<chrome.exe>` on this PC).

## Decisions

- Protocol: DeleteCharacter (34005) gained `password` (16 B EUC-KR at 24).
- Skill learning stays usable anywhere (no distance check).

## Roadmap run (branch `roadmap`, started 2026-12-29)

Owner asked: do all of `prompt/ROADMAP-PROMPTS.md`, commit after each task,
then went to sleep. Rule for the run: build what needs no owner decision
(balance numbers, protocol ids/layout, DB schema); everything else becomes a
proposal in `docs/proposals/`. No push.

- 2.1 chat — done (normal, whisper, shout, trade). `/world` needs new server
  message 48140 (not added). Rate limits chosen by Claude in
  `game/chat/service.ts`.
- 2.2 stat points — done (handler for existing message 34027).
- Phase 6 — GM commands `/tp /give /gold /level /spawn /heal` for names in
  `STAFF` (create the character first, then list it).
- Phase 5 — connection/frame/user limits and idle heartbeat (`.env`), plus
  negative security tests in `apps/server/test/security/`.
- Monster leash now counts from where the chase began (distance unchanged).
- Everything else — proposals only, see `docs/proposals/README.md`
  (2.3, 2.4, 2.5, 3.1–3.5, phase 4). Nothing there is implemented.

Final run: typecheck OK, build OK, server tests 99 pass / 0 fail / 4 todo,
e2e pass.

## Security holes — fixed 2026-12-30

Repeated target ids are deduped; wrong login tokens are counted per IP; dead
players cannot move, cross, take a portal or pick up; players between maps
cannot attack, pick up, shop, use storage or turn in quests. Typecheck OK,
server tests 103/103, e2e 14/14.

Still open: behind a reverse proxy all players share one IP for the login locks.
(The other two gaps found then were fixed 2027-01-01.)

## Auto config panel — done 2026-12-30 (not committed)

Task 1 of `AUTO-CONFIG-QUEST-NAV-TASK.md`; client only, no protocol/DB change.
Opened with `,` (Comma) or the gear after the effect icons. Settings per
character in localStorage `laxelore.auto`; old quick bar marks move over once.

- Loot radius 6/12/20 m (150/300/500 units), monster search 10/20/30 m
  (30 m = as before). HP/MP potions: effects 11000/11001 and 11010/11011.
- Buffs use a re-cast interval: the server takes the MP of self/ally skills but
  applies no effect, so there is nothing to detect yet.
- No rarity filter: item `grade` is the crafting tier, not a drop rarity.

## Auto-run to quests — done 2026-12-30 (not committed)

Task 2 of the same file; client only, no protocol/DB change. "Go" under the
followed quest in the tracker and in the quest log; `host/auto-run.ts` walks
the legs of `guide.ts`, `host/run-bar.ts` shows the destination.

- The normal path search gives up on ways longer than 1.6 times the straight
  line, too little for Wind Forest. Auto-run asks the same search without that
  limit (`terrain.way(…, near, slack)`); clicks on the ground are unchanged.
- Ship fees: the captain's window opens at the destination, the player clicks.
- Space-Time Gates (message 310000) have no server handler, so the guide never
  routes through them; that branch of auto-run has only unit tests. Ghost
  Island cannot be reached, and auto-run says so.
- Stuck for 4 s: one step aside, then it stops with the place.

## Custom monsters and the Cho'Gath prototype — done 2026-12-30 (not committed)

`prompt/PROTOTYPE-TASK.md`. No protocol or DB schema change.

- `tools/convert-monster.mjs` (how-to in `tools/README.md`) converts one GLB
  into `gamedata/` and registers it in the manifest. New root dev packages,
  approved by the owner: @gltf-transform/core, /extensions, /functions,
  meshoptimizer, sharp.
- `apps/server/src/game/monsters/custom-monsters.json` is laid over the seeded
  monsters when the server reads them (level, HP, attack, defense, exp, gold,
  drops, spawns). The server does not start with a bad entry. The client asks
  `GET /api/custom-monsters` for name, level and model.
- Cho'Gath: template 10900, model 51900100, level 5, 4.7 cells high, spawns on
  Mioden near [352, 430]. HP 180, attack 10, defense 2 are below the usual
  level 5 (275, 19, 8), so that a new character wins; exp 40 and gold 25-50 are
  the usual ones.
- Limits: HP at most 65535 (16 bits in the protocol). Monsters fight from 1.5
  cells whatever their size, so a player stands inside a big model.
- Tests run without the custom monsters (`startTestServer` clears them); e2e
  has them.

## Next step

- Owner: answer the questions under "Owner to decide" above, play-test, commit.
- Owner: older in-game checks still open (guild + party list, Cho'Gath, auto
  panel, auto-run, sleeping windows), and `docs/proposals/`.

## Decisions

- Main session orchestrates only; all search → file-scout, all edits →
  opus-coder. No Sonnet worker (main session is Sonnet).
- Owner approves protocol-id, DB-schema-shape, and balance-number changes.

## 2026-12-30 — item pickup fix, smaller Cho'Gath (uncommitted)

- Ground items could not be picked up: the client sends `updateItem`
  ground -> bag, which the server dropped. It now shares the gold pickup code
  and guards. No protocol change.
- Cho'Gath: height 4.7 -> 3.2 cells, GLB 916 KB -> 125 KB
  (`tools/convert-monster.mjs`). Not yet checked in the live game.
- Seen, not fixed: the shown bag weight is not refreshed after a pickup.
- Open: per-monster `reach` field (large monsters overlap the player).
- Guide for adding custom monsters: `tools/CUSTOM-MONSTERS.md`.

## Sleeping windows and the Light preset — done 2026-12-30 (uncommitted)

`prompt/PERFORMANCE-SLEEP-TASK.md`; client only, no protocol/DB change.

- Cause: only a hidden page stopped drawing. A visible window without focus
  drew at the full frame limit (default: none) from the loop in `main.ts`.
- Found on the way: in a hidden tab the browser slows the 250 ms timer to one
  tick a second, after five minutes to one a minute, and `FixedStep` drops what
  is more than 1.2 s behind, so auto attack nearly stopped. The tick now comes
  from a worker (`engine/steady-timer.ts`).
- `engine/power.ts` decides full / eco / sleep. Setting "When not focused:
  Sleep / Eco 10 fps / Normal", default Sleep; a hidden page always sleeps.
  Asleep nothing is drawn (world, bag figure, disguise, character list), the
  game goes on 4 times a second, and hits, cast effects and their sounds are
  left out instead of coming all at once on waking. Music is as before.
- Preset "Light (multi-account)": at most 30 fps, 1 pixel per page pixel, 50 m
  view, 72 m fog limit, 10 moving figures. The cap belongs to the preset: the
  player's own frame limit is back with any other preset, but a change within
  Light makes it "Custom" and keeps the 30. Only smooth edges (*) need a
  restart. New frame limit 15.
- Measured in headless Chrome (software drawing): 0 draw calls unfocused and
  hidden; hidden for 150 s 16 kills instead of 2. GPU % is NOT measured.
- Not known: browser features that freeze or discard tabs (Chrome Memory/Energy
  Saver, Edge sleeping tabs) can still stop a hidden client.

## Party and shared exp — done 2026-12-30

Task 1 of `prompt/GUILD-PARTY-EXP-TASK.md`. No DB change, no message id or field
order changed; the frames are the ones the client already had.

- `packages/protocol/src/party.ts`: ids, encoders and decoders, moved out of the
  client's `panels/social/` and used by both sides.
- `apps/server/src/game/party/`: invite, accept, decline, withdraw, kick, leave,
  disband, hand over the lead, loot rule (see Task 3 below), bars, selected targets and signs, party chat.
- A member joins only through an invite it accepted on the server; names and
  keys that a client writes are not trusted.
- Exp: `EACH_PERCENT` and `SHARE_CELLS` (60) in `party/data.ts`. Sharing are the
  killer and members online, alive, on the same map and in range; each from its
  own solo exp (own level reduction), floored, at least 1. Quest kills
  stay the killer's; gold and drops go by the loot rule since Task 3.
- Decided without the owner: 60 cells; parties live in memory, a server restart
  ends them; a party of one is disbanded; offline members stay 5 minutes (also
  the leader), then count as having left; a leaving leader is followed by the
  longest-standing member who is online; 3 invites at once, then one per 5 s;
  an invite holds 40 s.
- The client has no disband button; the server takes the request (1126) from a
  leader. The client's "party is full" was at 8 and is now at 6.
- Checked with two real clients in headless Chrome: invite, accept, chat, bars,
  12 + 12 exp together and 16 + 0 apart (level 1 monster, 16 alone), loot rule,
  kick.

## Guild — done 2026-12-30

Task 2 of `prompt/GUILD-PARTY-EXP-TASK.md`. No message id or field order changed;
the frames are the ones the client already had.

- DB: new tables `guilds` and `guild_members`, migration
  `drizzle/0002_chemical_mach_iv.sql`. The server applies it by itself on start.
  A new seed of the game data does not touch them (tested).
- `packages/protocol/src/guild.ts`: ids, limits, rights, encoders and decoders,
  moved out of the client's `guild-protocol.ts` and used by both sides.
- `apps/server/src/game/guild/`: found, invite, accept, decline, kick, leave,
  disband, hand over, promote, demote, titles, three notices, rank names and
  rights, guild chat, roster (online, level, map; every 2 s when changed). All
  rights are checked on the server. All guilds are in memory; a change is written
  to the DB first, one at a time.
- Decided without the owner: founding is free (`GUILD_COST`, default 0); at most
  10 members (the roster frame holds no more); a name has 1 to 10 letters and
  digits that EUC-KR can hold, single spaces inside, so no Vietnamese accents
  (titles, notices and rank names may have them); newcomers are Associates;
  first rights in `guild/data.ts` (vice master: all; elder: invite, remove,
  notices; the rest: chat and own title, Associates only chat); no waiting time
  after leaving; 3 invites at once, then one per 5 s; an invitation holds 40 s;
  5 tries to found, then one per 20 s.
- Deleting a master's character hands the guild to the highest rank, among equals
  to who joined first; without other members the guild ends.
- The client has one message for leaving and disbanding: from the master it
  disbands. A "Leave guild?" question that was open while the guild was handed
  over to that player now does nothing instead of disbanding.
- The roster frame cuts character names to 15 bytes, so a longer name shows cut on
  the guild page; removing and handing over still work, whisper and party invite
  from that row do not.
- The player frame has no guild field, so there is no guild name over heads.
- The commands `.ginfo` and `.gleave`, only named in an old server text, do not
  exist; the guild page does both.
- Checked with two real clients in headless Chrome: found, invite, accept, chat,
  promote, give a right, remove.

## Party and guild hardening — done 2026-12-30

Task 3 of `prompt/GUILD-PARTY-EXP-TASK.md`. No protocol, DB or drop rate change.

- Limits (invites, founding, guild changes, also chat) count per account in
  `core/rate.ts`: a relog or another character no longer resets them. A restart
  of the server does.
- Loot rule, for items and gold, among those who share the exp of the kill:
  Free = anybody of the party (the pick-up follows the client's rule, so also a
  member who was too far for the exp); Random = each drop to a random one; In
  turn = who waited longest, items and gold counted apart. With nobody near it
  is the killer's, as alone. After 30 s the server lets anybody take it, as before.
- Fixed in kills: two monsters killed by one swing could be paid for twice when
  another player hit the second one meanwhile; a player who died before the exp
  was written came back to life half (HP, but still dead) on a level-up; exp was
  lost when a member left while the tables were still being read.
- A deleted character leaves its party at once.
- Tested without finding a fault: lost connection, second login, character list,
  change of map; nobody is listed twice, chat and kick arrive between two maps.

## Guild + party: in-game test checklist and open items

Restart the server first (it creates the guild tables by itself), reload both
clients. Two accounts A and B side by side, a third one C if possible.

Party (key P)

1. A invites B, B accepts: both see each other's bars. Party chat reaches both.
2. Kill the same monster type alone, then together: together each gets 75% of
   the exp alone (12 instead of 16 on a level 1 monster). More than 60 cells
   apart: all to the killer.
3. A sets Loot to Free: B can take what A's monster dropped. Random: only the
   one it fell to can, for 30 s. In turn: gold goes A, B, A, B.
4. Close B's window, log in again: B is back in the party, once. Do the same by
   going back to the character list.
5. A leaves or makes B leader; A removes B.
6. Four quick invites: the fourth is refused, also right after a relog (one more
   every 5 s).

Guild (key G)

1. A founds a guild (1 to 10 letters or digits), invites B, B accepts.
2. Guild chat; promote B; give B's rank the invite right, B invites C.
3. Notice, title, rank name. Relog B, then restart the server: all still there.
4. Remove B; hand the guild over; leave as master (this disbands it).

Open items

- Owner to confirm: 60 cells for sharing, 5 minutes for offline members, guild of
  at most 10, founding free, no wait after leaving a guild.
- Loot of others stays locked in the client after the 30 s, because the client is
  not told that it is free. Nothing on the ground disappears by itself either.
- "Leader decides" for boss loot (message 48450, crypt chests) has no server part.
- There is no friends or block list, no trade and no duel on the server, so
  invites cannot respect a block list yet.
- An invite left open by a change of map keeps the asked player "busy" up to 40 s.
- Fixed 2026-12-31: a dead player who levels up from a quest stays dead and can revive.

## Crash fix, dead level-up, Space-Time Gates — done 2026-12-31 (uncommitted)
- `startsWith` crash: a `keyup` with no `code` (autofill, extensions) now has no
  action (`input/bindings.ts`). Needs a new client build to reach the site.
- A quest level-up no longer heals a dead player (`game/npc/service.ts`).
- Task 1 of `prompt/MAP-PORTAL-TASK.md`: server side of message 310000 and
  teleport scrolls. New `packages/protocol/src/space-gate.ts`; no existing id or
  field order changed, no DB change.
- Gates (`game/world/data/space-gates.json`): Mioden 50, Elf Island 50, Twilight
  Forest 75, Ghost Island 100 (as captured), Wind Forest 50 (NEW, position and
  price invented). Min level 1, cast 3 s, Mioden-Elf Island open, Elf
  Island-Ghost Island free.
- Owner decisions: all gates always open (no found/unlock saved); scrolls work,
  Wind Forest one arrives at the new gate.
- Checks: typecheck, build, server tests 176/176 (rerun by the main session);
  e2e 17/17 (coder's run, with `LAXE_CHROME` set to the installed Chrome).
- Not tried: two browsers side by side, clicking a scroll in game. One
  untraced 404 during a Ghost Island trip.
- Open: Storm Forest is not reachable on foot from Ghost Island (the server's
  `GATES` table lacks the walking gate). Auto-run may offer a paid gate where a
  free walk is longer. `p.look.level` is not updated after a quest level-up.
- Next: owner tests the gates in game, then Task 2 (new map).

## Quest hunt auto-run and reward rates — done 2026-12-31 (uncommitted)
- Quest Go on a kill or collect goal now fights (Z auto) and loots at the area,
  then returns to the NPC; turn-in is still confirmed by the player.
- Fixed: picking up a quest item did not update collect progress.
- The guide points only at the exact monster id of a kill quest.
- `EXP_RATE` / `GOLD_RATE` (`apps/server/.env`, default 1): monster kills and
  quest rewards. The quest window still shows the unmultiplied reward.
- No protocol or DB change. e2e 18/18 (coder's run).
- Not tried: a long collect quest at the real drop rate; bag-full and 45 s idle
  stops in the real client; the 14 `runNoPrey` translations are unreviewed.
- Owner to decide: should same-named monsters count for kill quests?

## New map 60001 "League Of Legends" — done 2026-12-31 (uncommitted)
Task 2 of `prompt/MAP-PORTAL-TASK.md`. All NEW content, not original game data.
- Clone of 40009; shop NPC Jennifer (42140); 37 Dark monsters, levels 6-9.
- Definition in `game/world/data/custom-maps.json`, files made by
  `tools/clone-map.mjs`, how-to in `docs/NEW-MAP.md`. No protocol or DB change.
- Gate travel to 60001 is free, level 1; the trip back costs the destination's
  normal price (owner to confirm).
- To run: `node tools/clone-map.mjs`, `pnpm build`, stop the server,
  `pnpm --filter @laxelore/server seed`, start it again. Local DB not yet seeded.
- Do not remove the map while characters are on it (they could not log in).
- The name is Riot Games' trademark: rename before opening the world publicly.

## Buff and heal skills — done 2026-12-31 (uncommitted)
- Self/party/ally buff and heal skills now apply on the server; before, they only
  cost MP. Effect frames and stat refresh sent; recast refreshes, death clears,
  not kept over a server restart. No protocol or DB change.
- Timed stat foods and speed items now really work.
- Still no effect: damage bonus 10074 on Mage/Priest attack skills, "area"
  target skills (no damage), resurrection, HP-cost skills (16150), and several
  status effects (stealth, evasion, barriers, cleanse, and so on).
- Durability: owner reports fast loss, but no code lowers it. Waiting for item,
  numbers and time.

## Magic/ranged bonus, area skills, resurrection — done 2026-12-31 (uncommitted)
- Attack skills now add their listed magic (10074) and ranged (10073) damage.
- "Area" skills damage monsters the server accepts; resurrection works with the
  client's confirm prompt. No protocol or DB change.
- Owner to decide: what Sacrifice's HP price (16150) is a share of. It costs
  only MP for now.
- No effect yet: stun/slow/poison on area skills. Not tried in a browser: area
  skills and the resurrection prompt.

## "Durability drops to zero" — fixed 2026-12-31 (uncommitted)
- Cause: all classes but Fighter were created with starter gear at 0 durability
  (`core/creation.ts`); nothing on the server ever wears gear down.
- Repair now takes effect at once (`game/npc/shop.ts`).
- Existing characters keep 0 until repaired at a shop.
- Owner to decide: add slow wear (original had some), and restore old gear free.

## Overnight run 2026-12-31 (owner approved proposed numbers; all NEW)
### Q1 formulas and loot — done
- Kill exp 10+5L+L^2, monster defense L-1, bosses (ids 2xxxx) HP x8, atk x1.5,
  exp/gold x8, quest-item drop 40%, ground items vanish after 3 min.
- Level-banded drops in `game/monsters/level-drops.json`; "Rare drop" announcement.
- `.env` EXP_RATE/GOLD_RATE set to 1. No loot glow/sound (no client support).

### Q2 aggro and open maps — done
- Aggro: bosses (12 cells), Dark/Evil/Hell level 10+ (8 cells); leash heal.
- Walking gates work both ways incl. Ghost Island-Storm Forest; maps 40005,
  40009-40011, 50003, 50004 opened (`world/data/map-additions.json`). 40000 stays
  closed. Re-seed needed. Entrances have no 3D marker.

### Q3 ranged weapons and item stats — done
- Bow/spear basic attacks use ranged attack; evasion, damage reduction, combo,
  attack speed, regen and percent bonuses now apply (how they apply is NEW).
- Not done: passive skills, item-set bonuses, hit rate; evasion has no cap.

### Q4 daily bounties — done
- NPC Danvian (Mioden) offers 3 a day by level; reset 00:00 UTC; rewards in
  `npc/data/bounties.json`. New table `character_bounties` (migration 0003,
  approved by owner for this run). Not tried: hand-in in browser, midnight.

### Q5 world boss — done
- Every `WORLD_BOSS_MINUTES` (120, 0 = off), rotating 5 maps, leaves after 30
  min; loot in `monsters/world-bosses.json`. Not seen in a browser.

### M1 mounts — done (taming skipped)
- Quest 15900 from Danvian (level 10+) or `/mount <id>`; 3 s cast, dismount on
  attack/hit, none in dungeons. New table `character_mounts` (migration 0004).
  Duels (M3) must end the ride.

### M2 gathering and crafting — done (needs re-seed)
- `game/craft/`, tables `craft_recipes`, `craft_nodes`, column
  `characters.recipes` (migration 0005). Not tried in a browser.
- Quality chances 5/1.5/0.4% (original capture had 20/4/1%). No multi-craft, so
  the Auto Craft scroll does nothing. Buy/dismantle/sell profit not checked.

### M2 enhancing — done (needs re-seed)
- `game/craft/enhance.ts`, tables `craft_stones`, `item_options` (migration
  0006). Numbers from `craft.json`; damage-reduction-only items cannot be
  enhanced. Open: Freedom War Scythe craft-and-sell gains ~16 gold.

### M3 friends/block and trade — done
- `game/friends/`, `game/trade/`, tables `character_relations`, `trade_log`
  (migration 0007). Bag and gold frozen while trading. Keep trade and friends
  registered first in `game/index.ts`. Trade still needs a separate review
  before any public use; not played in a browser.

### M3 duels and guild names — done
- `game/duels/`, table `duel_records` (migration 0008); no bets; guild cap stays
  10. New JSON type "tag" inside message 48211. Outsiders can still heal a
  duellist. Not seen in a browser.

### M4 status effects — done
- `game/combat/status.ts`: stun, slow, poison, stealth, barriers, cleanse,
  reflect, invulnerable and HP-cost skills (16150 read as flat HP, NEW). Bosses
  immune to hard control. Not seen in a browser. Not done: gauge skills,
  multi-hit, ignore-defense, life steal.

### M5 spawn editor — done
- `SPAWN_EDITOR_TOKEN` in `apps/server/.env`, `pnpm dev`, `/editor.html`; saves
  to `world/data/custom-spawns.json`, restart to apply. Merge order: map data <
  map-additions < custom-monsters < observed < custom-spawns.
- AGENTS.md "Known missing features" is stale (owner to update).
- M6 (custom monster roster) skipped: needs the owner's files and picks.

### B1 crypt — done, smaller version
- `game/crypt/`, Wind Forest portal, level 25+, private copy per party, 4
  bosses; tables crypt_* (migration 0009). All numbers NEW, unbalanced.
- Party limit keeps it at 6, not 8 (owner to decide). Not built: Soul Light,
  title, interrupts, marks, candles, cages, cut scenes. Chest items are lost
  when a copy closes. A Node/V8 crash appeared now and then in test runs.

### B2 player market — done
- `game/market/`, tables market_* (migration 0010), fee `MARKET_FEE` 0%. Not
  tested on real PostgreSQL (row locks untested under parallel load). Deleting a
  character deletes its shop contents.

### B3 guild boss and buff — done
- `.gboss` (master/vice calls, members join), daily; kill gives the guild +10%
  exp and gold to end of next UTC day. Table `guild_boss_days`, column
  `guilds.boss_day` (migration 0011). Not tried in a browser; unbalanced.
- Fixed two intermittent test failures (NPC movement shared the enhance dice;
  fixed-time waits in npc.test). Same kind of wait remains in combat/world tests.

## Bring the local DB up to date (after the 2026-12-31 run)
1. Stop the server; back up `apps/server/.data`.
2. `node tools/clone-map.mjs`
3. `pnpm --filter @laxelore/server seed` (applies migrations; keeps characters)
4. `pnpm build`, `pnpm --filter @laxelore/server start`, reload the browser.
