import type { Db } from "../db/client.js";
import { saveCharacter } from "./characters.js";
import type { ServerContext } from "./context.js";
import type { CharacterRow } from "./session.js";

/** Saves run one at a time per character, so a slow one never lands over a newer one. */
export class CharacterSaves {
  private readonly db: Db;
  private readonly queue = new Map<number, Promise<void>>();
  private readonly written = new WeakMap<CharacterRow, string>();

  constructor(db: Db) {
    this.db = db;
  }

  save(c: CharacterRow): Promise<void> {
    const run = (this.queue.get(c.id) ?? Promise.resolve()).then(async () => {
      // Taken before the write: what changes while it is in flight stays unsaved.
      const state = JSON.stringify(c);
      await saveCharacter(this.db, c);
      this.written.set(c, state);
    });
    const settled: Promise<void> = run
      .catch(() => {})
      .then(() => {
        if (this.queue.get(c.id) === settled) this.queue.delete(c.id);
      });
    this.queue.set(c.id, settled);
    return run;
  }

  /** For callers that must not wait on the DB; after a failure the next autosave tries again. */
  saveSoon(c: CharacterRow): void {
    this.save(c).catch((e: unknown) => console.error(`[save] character ${c.id}:`, e));
  }

  autosave(c: CharacterRow): void {
    if (!this.queue.has(c.id) && this.written.get(c) !== JSON.stringify(c)) this.saveSoon(c);
  }
}

export function registerAutosave(ctx: ServerContext): void {
  let next = 0;
  ctx.onTick((_dt, now) => {
    if (now < next) return;
    next = now + ctx.config.autosaveMs;
    for (const s of ctx.online.values()) if (s.phase === "world" && s.char) ctx.saves.autosave(s.char);
  });
}
