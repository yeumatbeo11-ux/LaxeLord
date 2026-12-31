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
    return this.run(c.id, () => this.commit([c], ([t]) => work(t!)));
  }

  /**
   * The same for two characters: both change or neither. Both queues are joined in the same instant, so
   * two pairs with a character in common are in the same order in each and never wait on each other.
   */
  transactPair<T>(a: CharacterRow, b: CharacterRow, work: (a: CharacterTx, b: CharacterTx) => Promise<T>): Promise<T> {
    if (a.id === b.id) throw new Error(`character ${a.id} cannot be both sides`);
    let release!: () => void;
    const done = new Promise<void>((resolve) => (release = resolve));
    const held = new Promise<void>((resolve) => {
      void this.run(b.id, () => {
        resolve();
        return done;
      });
    });
    return this.run(a.id, async () => {
      try {
        await held;
        return await this.commit([a, b], ([x, y]) => work(x!, y!));
      } finally {
        release();
      }
    });
  }

  private async commit<T>(rows: CharacterRow[], work: (t: CharacterTx[]) => Promise<T>): Promise<T> {
    const parts = rows.map((live) => ({ live, start: { ...live }, draft: { ...live } }));
    const committed: (() => void)[] = [];
    const changed = ({ start, draft }: (typeof parts)[number]): (keyof CharacterRow)[] =>
      (Object.keys(draft) as (keyof CharacterRow)[]).filter((k) => draft[k] !== start[k]);
    const out = await this.db.transaction(async (db) => {
      const result = await work(parts.map(({ draft }) => ({ db, c: draft, onCommit: (fn) => void committed.push(fn) })));
      for (const p of parts) if (changed(p).length) await saveCharacter(db, p.draft);
      return result;
    });
    for (const p of parts) {
      const keys = changed(p);
      if (!keys.length) continue;
      // Only the changed fields: HP and position move on in the live row meanwhile.
      Object.assign(p.live, Object.fromEntries(keys.map((k) => [k, p.draft[k]])));
      this.written.set(p.live, JSON.stringify(p.draft));
    }
    for (const fn of committed) fn();
    return out;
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
