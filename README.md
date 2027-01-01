#Download gamedata with custom monster, map
https://drive.google.com/file/d/1RpcMY8Zku17vWtJLIJSczvnV8a7xOUbv/view?usp=sharing

# Laxe Lore

Laxe Lore was a browser MMORPG that no longer exists. This is its web client and a game server written from scratch, so anyone can run a world of their own.

- `apps/client`: the game client, TypeScript on three.js (WebGL2), built with Vite.
- `apps/server`: the game server, TypeScript on Node with PostgreSQL through Drizzle ORM. It also serves the client and the game files, so one port is enough.
- `packages/protocol`: the network protocol shared by both: framing, checksums, EUC-KR text and the message encoders and decoders.
- `gamedata`: maps, models, textures, sounds and the game tables. It is not in git; it ships in the release zip.

## Requirements

Node 22 or newer and pnpm. PostgreSQL 16 or newer for a real server; for development the server falls back to PGlite (Postgres in WASM) when `DATABASE_URL` is not set.

## Play locally

```sh
pnpm install
pnpm build
pnpm --filter @laxelore/server seed
pnpm --filter @laxelore/server start
```

Open http://localhost:7100, create an account on the login screen and play. The seed also creates the account `test` with the password `laxelore`.

## Seed and backup

Run the seed only while the server is stopped: PGlite files must not be open in two processes, and a running server keeps the old game data in memory. The seed replaces the game tables and keeps accounts and characters. It is one transaction: if it fails, the database stays as it was.

With `DATABASE_URL` set, the `test` account is created only when `SEED_PASSWORD` is given; the game data is seeded either way. Setting `SEED_PASSWORD` also resets the password of an existing account.

To back up a PGlite world, stop the server and copy the whole folder `apps/server/.data/` (or your `PGLITE_DIR`) to a new folder. To restore, stop the server, move the current `apps/server/.data/` away and copy the backup back in its place; do not copy it over the existing files.

```sh
# back up
cp -r apps/server/.data ../laxelore-backup
# restore
mv apps/server/.data ../laxelore-replaced
cp -r ../laxelore-backup apps/server/.data
```

## Work on the client

```sh
pnpm --filter @laxelore/server dev
pnpm dev
```

The client runs with hot reload on http://localhost:5173 and talks to the server on port 7100. To point it at another server, set `LAXE_SERVER` (for example `ws://192.168.1.10:7100`) in `apps/client/.env.local`.

## Server settings

The server reads `apps/server/.env` (see `apps/server/.env.example`):

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `7100` | HTTP and WebSocket port |
| `DATABASE_URL` | none | PostgreSQL connection; PGlite in `apps/server/.data` when empty |
| `SEED_PASSWORD` | `laxelore` on PGlite, none with `DATABASE_URL` | Password the seed gives the `test` account |
| `GAMEDATA_DIR` | `gamedata` | Folder with the game files |
| `CLIENT_DIR` | `apps/client/dist` | Built client |
| `WORLD_NAME` | `LaxeLore` | Name on the world list |
| `MOVE_SLACK` | `300` | How far (world units, 25 = one cell) a player may get ahead of its speed before the server puts it back; higher forgives more lag, lower allows shorter teleport hops |
| `MAX_USERS` | `1000` | Accounts that can be online at once; one that lost its connection keeps its place for two minutes |
| `FRAMES_PER_SECOND` | `60` | Messages per second one connection may keep up; it is dropped when it runs ten seconds' worth ahead of that |
| `MAX_BAD_FRAMES` | `20` | Unreadable messages after which a connection is dropped |
| `MAX_CONNECTIONS_PER_IP` | `100` | Open connections from one address. Behind a reverse proxy, or in Docker when it hides the players' addresses, all players share one address: set it above twice `MAX_USERS` there |
| `IDLE_TIMEOUT` | `90` | Seconds without any answer after which a connection is closed; the browser answers by itself, so a player who only stands around stays |
| `ANNOUNCE` | `Welcome to LaxeLore!` | Chat line shown on entering the world |
| `GUILD_COST` | `0` | Gold that founding a guild costs |
| `EXP_RATE` | `1` | Times the exp from kills (party shares too) and quests; `2` is double, `0.5` half, `0` none |
| `GOLD_RATE` | `1` | Times the gold monsters drop and quests give; selling is not changed |
| `DROP_RATE` | `10` | Times the chance of each item monsters and world bosses drop, up to 100%; gold, quest items, the crypt and the guild boss are not changed |
| `WORLD_BOSS_MINUTES` | `120` | Minutes from one world boss to the next (`120`: at 0:00, 2:00, 4:00 ... UTC); `0` turns them off. Everybody is told where it is; it leaves after 30 minutes. Maps, bosses and loot are in `apps/server/src/game/monsters/world-bosses.json` |
| `SPAWN_EDITOR_TOKEN` | none | Turns on the spawn editor for this machine only; at least 16 characters. See [docs/NEW-MAP.md](docs/NEW-MAP.md#moving-monsters-the-spawn-editor). Leave it unset on a public server |
| `STAFF` | none | Character names, separated by commas, that get the `[GM]` tag and the GM commands |

## Guild boss

Once a day (00:00 UTC) the master or a vice master of a guild types `.gboss` in the chat. The other members type it too, from anywhere, to join in the guild's own arena; typed again it leads back to where one was. The strongest member's level decides which boss comes, the loot is that of the world boss of the same name, and exp and loot are shared by party as everywhere. Nobody of a higher level than that can join once it is called. After the kill everyone who was in the arena has 10% more exp and gold from kills until the end of the next day (UTC). A boss that is not slain within 30 minutes can be called again; a character can take part in one slain boss a day, whatever guild it is in. The numbers are in `apps/server/src/game/guild-boss/data.ts` and `BLESSING` in `apps/server/src/game/guild/data.ts`.

## GM commands

Create the character first, then put its exact name in `STAFF` and restart the server: a name in `STAFF` can no longer be created by anyone. The commands are typed into the chat, act on the GM's own character, and are written to the server log with account and time, refused tries too.

| Command | What it does |
| --- | --- |
| `/tp <map> [x y]` | Teleport to a map, at a place in cells; without one, next to the map's first NPC or spawn, if it has any |
| `/give <itemId> [count]` | Put items in the bag |
| `/gold <amount>` | Add gold |
| `/level <n>` | Raise the level by giving the missing experience, with the usual points; it never goes down |
| `/spawn <monsterId>` | One monster nearby that does not come back when killed |
| `/mount <10090\|10091\|10120\|10121>` | The wolf, hell wolf, jungle tiger or dark tiger to ride, with its item |
| `/heal` | Full HP and MP |

## Docker

```sh
cp apps/server/deploy/.env.example apps/server/deploy/.env
docker build -t laxelore-server -f apps/server/deploy/Dockerfile .
docker compose -f apps/server/deploy/compose.yaml run --rm -e SEED_PASSWORD=<password> server node_modules/.bin/tsx src/db/seed.ts
docker compose -f apps/server/deploy/compose.yaml up -d
```

The image has the built client; the compose file mounts the `gamedata` folder from the repo root. It always uses PostgreSQL, so the seed needs `SEED_PASSWORD` to create the `test` account; leave out `-e SEED_PASSWORD=...` to seed only the game data. To seed again later, first run `docker compose -f apps/server/deploy/compose.yaml stop server`.

## Tests

```sh
pnpm typecheck
pnpm --filter @laxelore/server test
pnpm --filter @laxelore/server test:e2e
```

The end-to-end test opens the client in headless Chromium and plays a short session: create a character, walk, fight, shop and change maps. Without Playwright's own Chromium, set `LAXE_CHROME` to the path of an installed Chrome.

## What is missing

The original's own damage formulas, drop rates and monster AI (this server uses its own); monsters in the West Wing dungeon and a way to the Training Island; cards and taming (mounts come from a quest); parts of the crypt (Soul Light, titles, interrupts, cut scenes); guild territory; bets in duels; passive skills, item set bonuses, hit rate, and skills that use the gauge, hit several times, ignore defense or steal life; walls in the server's movement check; GM tools beyond the commands above and the spawn editor.
