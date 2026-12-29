import type { Db } from "../db/client.js";
import { saveCharacter } from "./characters.js";
import type { ServerContext } from "./context.js";
import type { CharacterRow } from "./session.js";

/** One operation's view of a character: `db` is the open transaction, `c` a draft of the row. */
export interface CharacterTx {
  readonly db: Db;
  readonly c: CharacterRow;
  onCommit(fn: () => void): void;
}

/** Saves run one at a time per character, so a slow one never lands over a newer one. */
export class CharacterSaves {
  private readonly db: Db;
  private readonly queue = new Map<number, Promise<void>>();
  private readonly written = new WeakMap<CharacterRow, string>();

  constructor(db: Db) {
    this.db = db;
  }

  /** Waits for everything queued for the character, so awaiting another entry from inside `work` never ends. */
  run<T>(charId: number, work: () => Promise<T> | T): Promise<T> {
    const run = (this.queue.get(charId) ?? Promise.resolve()).then(work);
    const settled: Promise<void> = run
      .then(
        () => {},
        () => {},
      )
      .then(() => {
        if (this.queue.get(charId) === settled) this.queue.delete(charId);
      });
    this.queue.set(charId, settled);
    return run;
  }

  save(c: CharacterRow): Promise<void> {
    return this.run(c.id, async () => {
      // Taken before the write: what changes while it is in flight stays unsaved.
      const state = JSON.stringify(c);
      await saveCharacter(this.db, c);
      this.written.set(c, state);
    });
  }

  /**
   * One operation, one transaction. `work` changes the draft (replacing arrays, never mutating them) and
   * the live row gets those fields only after the commit, so a failure leaves memory and DB as they were.
   */
  transact<T>(c: CharacterRow, work: (t: CharacterTx) => Promise<T>): Promise<T> {
    return this.run(c.id, async () => {
      const start = { ...c };
      const draft = { ...c };
      const committed: (() => void)[] = [];
      const changed = (): (keyof CharacterRow)[] => (Object.keys(draft) as (keyof CharacterRow)[]).filter((k) => draft[k] !== start[k]);
      const out = await this.db.transaction(async (db) => {
        const result = await work({ db, c: draft, onCommit: (fn) => void committed.push(fn) });
        if (changed().length) await saveCharacter(db, draft);
        return result;
      });
      if (changed().length) {
        // Only the changed fields: HP and position move on in the live row meanwhile.
        Object.assign(c, Object.fromEntries(changed().map((k) => [k, draft[k]])));
        this.written.set(c, JSON.stringify(draft));
      }
      for (const fn of committed) fn();
      return out;
    });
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
