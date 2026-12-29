# Agent pack setup — LaxeLord

Copy these files into the root of your local `LaxeLord` clone (keep the
folder structure), then start Claude Code **from the repo root**:

```text
AGENTS.md                        shared rules (repo map, hard rules, commands)
CLAUDE.md                        imports AGENTS.md + orchestration gate
.claude/settings.json            pins main session: Sonnet 5.6, effort medium
.claude/agents/file-scout.md     Haiku 5.5 — all search, read-only
.claude/agents/opus-coder.md     Opus 5.6 — all coding
docs/STATUS.md                   session handoff / compaction survival
FIRST-PROMPT.md                  paste-ready first prompts
```

Verify before the first task:

1. `/status` — main model shows Sonnet 5.6, effort medium. (If it shows
   something else, `.claude/settings.json` was not picked up: restart Claude
   Code from the repo root. `/effort medium` fixes the current session.)
2. `/context` — `CLAUDE.md` + `AGENTS.md` loaded as memory files, custom
   agents `file-scout` and `opus-coder` listed. (The `/agents` wizard is
   removed in current Claude Code; edit `.claude/agents/` files directly.)
3. Paste the smoke-test prompt from `FIRST-PROMPT.md` — the main session must
   delegate the search to file-scout, not search inline.

Notes:

- Model ids are pinned exactly as requested (`claude-sonnet-5-6`,
  `claude-haiku-5-5`, `claude-opus-5-6`). If a subagent fails to launch with
  a model error on your plan, change its `model:` line to the alias
  (`haiku` / `opus`) — routing still works.
- `opus-coder` runs at `effort: high` (coding is the hard part); drop it to
  `medium` in its frontmatter if you want it cheaper/faster.
- Commit the pack to git when you're happy with it, so every clone/session
  gets the same setup. `.claude/settings.json` is project settings (shared);
  personal overrides belong in `.claude/settings.local.json`.
