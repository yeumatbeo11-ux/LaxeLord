import type { BossTiming } from "../../../data/boss-moves.js";

export type NpcAct = "eat" | "dig" | "pray" | "sleep" | "guard" | "talk";

export interface ActsWorld {
  now(): number;
  calm(): boolean;
  dust(id: number): void;
  clips(id: number): BossTiming | null;
  play(id: number, seq: number, ms: number, rate: number): void;
}

const WAKE_MS = 500;
const SLEEP_MS = 36e5;

export const hash01 = (n: number, salt = 0): number => {
  const s = Math.sin(n * 12.9898 + salt * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

export class NpcActs {
  w: ActsWorld;
  busy = new Map<number, { act: NpcAct; next: number; turn: number }>();

  constructor(world: ActsWorld) {
    this.w = world;
  }

  get size(): number {
    return this.busy.size;
  }

  set(ids: Iterable<number>, act: NpcAct | null): void {
    const now = this.w.now();
    for (const id of ids) {
      const was = this.busy.get(id);
      if (was?.act === act) continue;
      if (act) this.busy.set(id, { act, next: now + hash01(id) * (act === "sleep" ? 0 : 1500), turn: 0 });
      else this.busy.delete(id);
      const clips = !act && was?.act === "sleep" && was.turn > 0 ? this.w.clips(id) : null;
      if (clips?.down) this.w.play(id, 16, WAKE_MS, -clips.down / WAKE_MS);
    }
  }

  clear(): void {
    this.busy.clear();
  }

  frame(): void {
    const now = this.w.now();
    for (const [id, busy] of this.busy) {
      if (now < busy.next) continue;
      const clips = this.w.clips(id);
      if (!clips) {
        busy.next = now + 400;
        continue;
      }
      const turn = busy.turn++;
      const play = (seq: number, length: number, rate: number, rest = 0): void => {
        this.w.play(id, seq, length / rate, rate);
        busy.next = now + length / rate + rest;
      };
      switch (busy.act) {
        case "sleep":
          if (clips.down) this.w.play(id, 16, SLEEP_MS, 1e3);
          busy.next = now + SLEEP_MS;
          break;
        case "eat":
          if (turn % 4 == 3) play(2, clips.look, 1, 200);
          else play(13, clips.length, 0.6, 150 + hash01(id, turn) * 500);
          break;
        case "dig":
          play(13, clips.length, 0.5, 250 + hash01(id, turn) * 400);
          if (!this.w.calm()) this.w.dust(id);
          break;
        case "pray":
          play(2, clips.look, 0.55, 300);
          break;
        case "talk":
          play(2, clips.look, 0.9, 900 + hash01(id, turn) * 2600);
          break;
        case "guard":
          if (turn === 0) busy.next = now + 1500 + hash01(id) * 5e3;
          else play(2, clips.look, 0.8, 4e3 + hash01(id, turn) * 6e3);
      }
    }
  }
}
