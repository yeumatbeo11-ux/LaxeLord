@AGENTS.md

# Claude Code setup — LaxeLord

## Models (owner's choice)

- **Main session: Sonnet 5.6, effort medium** — orchestrator only. Pinned for
  this repo in `.claude/settings.json` (`model: claude-sonnet-5-6`,
  `effortLevel: medium`). If `/context` or `/status` shows a different main
  model, tell the owner before starting work.
- **`file-scout` subagent: Haiku 5.5** — all file/code search, read-only.
- **`opus-coder` subagent: Opus 5.6** — all code writing and hard debugging.

There is deliberately no Sonnet worker: the main session already runs Sonnet
for planning, review, and reporting, and delegates every search and edit.

## Orchestration gate (hard rule, not a suggestion)

The main session does NOT search the codebase and does NOT edit files itself.
For every task, before any tool use beyond reading `AGENTS.md`/`docs/STATUS.md`:

1. Break the task into steps and assign each step a named subagent:
   - any "where/how is X implemented", file discovery, or impact scan →
     **`file-scout`** (scope it to one app/package/folder first; this repo
     has ~500 TS files plus binary assets that must never be read);
   - any code change, test writing, refactor, or bug fix → **`opus-coder`**,
     with the scout's `path:line` findings pasted into its prompt;
   - planning, asking the owner, reviewing diffs, running verification
     commands, and reporting → main session itself.
2. Name the subagent explicitly in every delegation ("Use the file-scout
   subagent to …", "Use the opus-coder subagent to …"). Never use the
   built-in Explore/general-purpose agents for this repo.
3. Independent scout searches may run in parallel; coding steps that touch
   the same files run one at a time. Protocol changes are always a single
   opus-coder step covering protocol + client + server together.
4. The main session may read a file only to review a subagent's diff or to
   check a specific `path:line` the scout reported — not to explore.
5. If a subagent returns partial or wrong results, re-delegate with the
   correction; do not silently take the work inline.

Exceptions (main session may act directly): answering questions from
`AGENTS.md`/`docs/STATUS.md`/README, git status/diff review, running the
verification commands in AGENTS.md, and updating `docs/STATUS.md`.

## Compaction survival

Long sessions lose the delegation habit after compaction. Prevent that:

- When compacting, preserve: the current task, the subagent assigned to each
  remaining step, files already changed, and verification results so far.
- After compaction, `/clear`, or resume: re-read this file and
  `docs/STATUS.md`, restate the next step with its assigned subagent, then
  delegate it. Never continue inline because context was summarized.
- One feature/fix per session; end by updating `docs/STATUS.md` so the next
  session starts from facts, not from a summary.

## Session start checklist

1. Confirm main model is Sonnet 5.6 medium (`/status`); agents `file-scout`
   and `opus-coder` are listed (`/context` shows them; `/agents` wizard is
   removed in current Claude Code — edit `.claude/agents/` files directly).
2. Read `docs/STATUS.md` for where the last session stopped.
3. For the owner's task: plan steps with named subagents, then delegate.
