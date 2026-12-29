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

## Open gaps

- Area skills cost MP but hit nothing on the server (also when auto-cast).
- Bag stack merge is still two separate writes.
- Movement: walls not checked; backward jumps along the current walk allowed.
- Seed guard only checks `gamedata.json`, not `data/world/core.json`.
- Not tried on real Postgres/Docker; translations not reviewed by speakers.

## Roadmap run (branch `roadmap`, started 2026-12-29)

Owner asked: do all of `prompt/ROADMAP-PROMPTS.md`, commit after each task,
then went to sleep. Rule for the run: build what needs no owner decision
(balance numbers, protocol ids/layout, DB schema); everything else becomes a
proposal in `docs/proposals/`. No push.

- 2.1 chat — done (normal, whisper, shout, trade). `/world` needs new server
  message 48140 (not added). Rate limits chosen by Claude in
  `game/chat/service.ts`.
- Order next: 2.2 stat points (message 34027 already exists), proposals,
  phase 6 GM commands, phase 5 rate limits, phase 5 security tests.

## Next step

- Continue the roadmap run above. Owner: merge `roadmap` after review.

## Decisions

- Main session orchestrates only; all search → file-scout, all edits →
  opus-coder. No Sonnet worker (main session is Sonnet).
- Owner approves protocol-id, DB-schema-shape, and balance-number changes.
