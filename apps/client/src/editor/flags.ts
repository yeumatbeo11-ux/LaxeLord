/** One place of a monster, in cells. */
export interface Flag {
  readonly monster: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

/** By monster, as the server's apps/server/src/game/world/custom-spawns.ts has them. */
export type Spawns = Record<string, [x: number, y: number, radius: number][]>;

export const toFlags = (spawns: Spawns): Flag[] =>
  Object.entries(spawns).flatMap(([monster, places]) => places.map(([x, y, radius]) => ({ monster: Number(monster), x, y, radius })));

export function toSpawns(flags: readonly Flag[]): Spawns {
  const out: Spawns = {};
  for (const f of flags) (out[f.monster] ??= []).push([f.x, f.y, f.radius]);
  return out;
}

/** Mirrors populate() in apps/server/src/game/world/maps.ts. */
export const monstersAt = (radius: number): number => Math.max(1, Math.min(16, Math.round(radius / 4)));

/** The flags of one map with all their earlier states. A state is never changed, so it can be compared with ===. */
export class History {
  now: readonly Flag[];
  private saved: readonly Flag[];
  private past: (readonly Flag[])[] = [];
  private future: (readonly Flag[])[] = [];

  constructor(flags: readonly Flag[]) {
    this.now = this.saved = flags;
  }

  get dirty(): boolean {
    return this.now !== this.saved;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  edit(next: readonly Flag[]): void {
    this.past.push(this.now);
    this.future = [];
    this.now = next;
  }

  undo(): void {
    const to = this.past.pop();
    if (!to) return;
    this.future.push(this.now);
    this.now = to;
  }

  redo(): void {
    const to = this.future.pop();
    if (!to) return;
    this.past.push(this.now);
    this.now = to;
  }

  /** The state that was sent, which may be older than `now` when the answer comes. */
  markSaved(flags: readonly Flag[]): void {
    this.saved = flags;
  }
}
