import type { Outcome } from "@laxelore/protocol/wire.js";

export interface DelayedHit {
  atMs: number;
  casterId: number;
  targetId: number;
  outcome: Outcome;
  value: number;
  hp: number;
  mp: number;
  from: number;
}

export interface HitTarget {
  targetId: number;
  outcome: Outcome;
  value: number;
  hp: number;
  mp: number;
}

export class DelayedHits {
  waiting: DelayedHit[] = [];
  free: DelayedHit[] = [];

  add(atMs: number, casterId: number, target: HitTarget, from: number): void {
    const hit = this.free.pop() ?? { atMs: 0, casterId: 0, targetId: 0, outcome: "none", value: 0, hp: 0, mp: 0, from: 0 };
    hit.atMs = atMs;
    hit.casterId = casterId;
    hit.targetId = target.targetId;
    hit.outcome = target.outcome;
    hit.value = target.value;
    hit.hp = target.hp;
    hit.mp = target.mp;
    hit.from = from;
    this.waiting.push(hit);
  }

  due(now: number, land: (hit: DelayedHit) => void): void {
    const list = this.waiting;
    let kept = 0;
    for (let i = 0; i < list.length; i++) {
      const hit = list[i]!;
      if (hit.atMs > now) list[kept++] = hit;
      else {
        land(hit);
        this.free.push(hit);
      }
    }
    list.length = kept;
  }

  clear(): void {
    this.free.push(...this.waiting);
    this.waiting.length = 0;
  }
}
