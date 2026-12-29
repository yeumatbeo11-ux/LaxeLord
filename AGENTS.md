# AGENTS.md — LaxeLord (Laxe Lore revival)

Shared rules for every coding agent working in this repo. `CLAUDE.md` imports
this file and adds Claude Code routing. If anything here conflicts with the
owner's current request, the owner wins; update this file when a decision
changes.

## What this project is

Laxe Lore was a browser MMORPG that no longer exists. This repo is its web
client plus a game server written from scratch, so anyone can run a world of
their own. It is an **existing, working codebase** (~500 TypeScript files):
extend it in its own style, never re-scaffold or rewrite a subsystem without
the owner explicitly asking.

## Repo map

```text
apps/client/        Game client: TypeScript + three.js (WebGL2), Vite.
                    src/{app,assets,audio,characters,data,engine,fx,game,
                    host,hud,i18n,input,lang,panels,props,session,styles,ui}
                    public/ui/ = binary UI assets (webp/mesh/sound) — do not
                    read, edit, or regenerate unless the task is about assets.
apps/server/        Game server: TypeScript on Node, WebSocket (`ws`),
                    PostgreSQL via Drizzle ORM, PGlite fallback for dev.
                    src/core/   login, session, connection, registry, world glue
                    src/game/   one folder per domain: combat, items, npc,
                                world, systems — each with data.ts, schema.ts,
                                service.ts, wire.ts, index.ts, seed.ts as needed
                    src/db/     client, tables, seed, migrate
                    drizzle/    generated migrations + meta (never hand-edit)
                    test/       node:test suites + e2e (headless Chromium)
packages/protocol/  Shared network protocol: framing, checksums, EUC-KR text,
                    message encoders/decoders. Imported by BOTH client and
                    server as `@laxelore/protocol/<file>.js`.
gamedata/           Maps/models/textures/sounds/tables. NOT in git, ships in
                    the release zip. Never commit, search, or generate it.
```

## Commands (pnpm workspace, Node 22+)

```sh
pnpm install
pnpm typecheck                                  # all packages, must pass
pnpm build
pnpm --filter @laxelore/server test             # unit/integration (node:test)
pnpm --filter @laxelore/server test:e2e         # headless Chromium play session
pnpm --filter @laxelore/server dev              # server :7100 (PGlite if no DATABASE_URL)
pnpm dev                                        # client :5173, talks to :7100
pnpm --filter @laxelore/server seed
pnpm --filter @laxelore/server db:generate      # after schema changes
pnpm --filter @laxelore/server db:migrate
```

## Hard rules

1. **Protocol is a contract.** Any change in `packages/protocol/` must update
   client and server in the same task, keep EUC-KR/framing/checksum behavior
   byte-compatible unless the task says otherwise, and be covered by a test
   (round-trip encode/decode at minimum). Never change a message id or field
   order silently — call it out in the report.
2. **Server is authoritative.** The client is never trusted: validate
   movement, combat, items, gold, and every client-sent id/amount on the
   server before mutating state or DB. (Server-side validation is a known
   gap in the README — new features must not widen it.)
3. **DB changes go through Drizzle.** Edit `schema.ts`/`tables.ts`, run
   `db:generate`, commit the generated migration. Never hand-edit an applied
   migration or `drizzle/meta/`. Seed data changes go in `seed.ts` /
   `seed-data.ts`, idempotently.
4. **Follow the module pattern.** New server domain = new folder under
   `src/game/<domain>/` with the same file roles as combat/items/npc/world
   (data, schema, service, wire, index, seed). Wire = protocol frames only;
   service = game rules; data = static tables. Do not put game rules in
   `core/` connection/session code, and do not reach into another domain's
   tables — go through its service/index exports.
5. **Client stays client.** Rendering/input/UI in `apps/client`; no game
   rules that decide outcomes (damage, drops, prices) may live only in the
   client. Shared constants/types belong in `packages/protocol` or are
   mirrored deliberately with a comment naming the server source.
6. **Assets are binary.** Do not read or dump `public/ui/**`, `*.webp`,
   `*.mesh`, `*.bin`, `gamedata/` into context. Reference them by path.
7. **Secrets stay out of git.** Server config via `apps/server/.env`
   (see `.env.example`); client via `apps/client/.env.local`. Never commit
   `.env*` values, tokens, or real credentials. The seeded `test` account is
   for local dev only.
8. **No new dependencies** without owner approval. The stack is deliberately
   small: three, vite, ws, drizzle-orm, pg, pglite, tsx, playwright-core.

## Code conventions (match the existing code)

- TypeScript strict (`tsconfig.base.json`: `noUncheckedIndexedAccess`,
  `verbatimModuleSyntax` — use `import type` for type-only imports).
- ESM everywhere; relative imports end in `.js` (e.g. `./wire.js`), protocol
  imports are `@laxelore/protocol/<file>.js`. Double quotes, semicolons.
- Small focused files, plain functions and interfaces over classes/frameworks.
  Name files in kebab-case. Exported constants in `SCREAMING_SNAKE_CASE`.
- Avoid new `any`; if a protocol/legacy boundary forces it, confine it and
  comment why. No `// @ts-ignore` without a comment explaining the cause.
- Comments explain *why* (protocol quirks, observed original-game behavior),
  not what the next line does. Observed/original data files (e.g.
  `game/world/data/observed.json`) are evidence — do not "clean them up".
- Errors: fail loudly on the server log, send the client a protocol error
  frame; never crash a session handler on malformed client input.

## Working agreement

- One feature/fix per session. Before coding, state the plan in a few lines:
  files to touch, protocol/DB impact, tests to run. Stop for owner approval
  on anything that changes protocol ids, DB schema shape, or game balance
  numbers (damage/drop/price formulas) — those are owner decisions.
- Verification before "done": `pnpm typecheck` always; server changes also
  `pnpm --filter @laxelore/server test`; client/protocol changes also
  `pnpm build`; gameplay-flow changes also `test:e2e` when feasible. Show the
  actual output; never claim a check passed without running it.
- Add or extend tests with behavior changes: server logic in
  `apps/server/test/<domain>/`, protocol round-trips alongside. A bug fix
  starts from a failing test when practical.
- Do not commit or push unless the owner asks. Leave the tree with only the
  intended changes; report changed files and anything left unverified.
- Keep `docs/STATUS.md` current at the end of a session: what was done,
  decisions, test results, next step.

## Known missing features (from README — context, not a task list)

Real damage formulas, drop rates, monster AI; spawns beyond Mioden and the
Twilight Forest; party/guild/trade/duels; market, crafting, cards, taming,
mounts, crypt; server-side validation; GM tools. The owner picks what to
build next — do not start these unasked.
