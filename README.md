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
| `GAMEDATA_DIR` | `gamedata` | Folder with the game files |
| `CLIENT_DIR` | `apps/client/dist` | Built client |
| `WORLD_NAME` | `LaxeLore` | Name on the world list |
| `ANNOUNCE` | `Welcome to LaxeLore!` | Chat line shown on entering the world |

## Docker

```sh
cp apps/server/deploy/.env.example apps/server/deploy/.env
docker build -t laxelore-server -f apps/server/deploy/Dockerfile .
docker compose -f apps/server/deploy/compose.yaml run --rm server node_modules/.bin/tsx src/db/seed.ts
docker compose -f apps/server/deploy/compose.yaml up -d
```

The image has the built client; the compose file mounts the `gamedata` folder from the repo root.

## Tests

```sh
pnpm typecheck
pnpm --filter @laxelore/server test
pnpm --filter @laxelore/server test:e2e
```

The end-to-end test opens the client in headless Chromium and plays a short session: create a character, walk, fight, shop and change maps.

## What is missing

Real damage formulas, drop rates and monster AI; spawns for maps other than Mioden and the Twilight Forest; party, guild, trade and duels; market, crafting, cards, taming, mounts and the crypt; server-side validation and GM tools.
