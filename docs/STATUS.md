# STATUS — LaxeLord

Updated by the main session at the end of every working session. Read this
first when starting or resuming; it is the source of truth after compaction.

## Current state

- Repo: existing Laxe Lore revival (client three.js/Vite, server
  Node/WebSocket/Drizzle/Postgres+PGlite, shared `packages/protocol`).
  Playable locally per README (`pnpm install && pnpm build`, seed, start,
  http://localhost:7100).
- Agent pack added 2026-12-29: `AGENTS.md`, `CLAUDE.md` (main = Sonnet 5.6
  medium, orchestrator only), `.claude/agents/file-scout.md` (Haiku 5.5,
  search), `.claude/agents/opus-coder.md` (Opus 5.6, coding),
  `.claude/settings.json` (pins main model + effort).
- No feature work started under this pack yet.

## Next step

- Run all 6 tasks in `C:\Users\KhanhVy\Downloads\TOP6-PROMPT.md` (start at
  Task 1, autosave). Owner decided 2026-12-29: run them back to back in one
  session, no commits; stop only for decisions (protocol change, Task 5
  movement slack number, failed check). Restarted first so `file-scout` and
  `opus-coder` load. Server for manual testing: http://localhost:7100/play.html
  (local dev `test` account).

## Decisions

- Main session orchestrates only; all search → file-scout, all edits →
  opus-coder. No Sonnet worker (main session is Sonnet).
- Owner approves protocol-id, DB-schema-shape, and balance-number changes.
