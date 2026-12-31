import type { GameSession } from "../../core/session.js";
import { combatOf } from "../combat/service.js";
import { CELL, type MonsterObject } from "../world/objects.js";
import type { XY } from "../world/wire.js";
import { ALONE_PERCENT, ENRAGED, ENRAGE_MS, FRONT_ANGLE, MOBS, type Boss, type Move } from "./data.js";
import type { CryptRun } from "./run.js";

const FIRST_MOVE_MS = 4000;
const NEWS_MS = 500;
/** What a player walked in the last moment reaches the server this much later. */
const LAG_MS = 200;
const HEARS = 40 * CELL;

interface Sign extends XY {
  id: number;
  move: Move;
  facing: number;
  startedAt: number;
  hitAt: number;
}

/** From who comes near it until it is dead: the monster itself is one like any other, this adds the signs and phases. */
export class BossFight {
  readonly boss: Boss;
  readonly m: MonsterObject;
  on = false;
  private readonly run: CryptRun;
  private startedAt = 0;
  private enraged = false;
  private phase = 1;
  private turn = 0;
  private nextMove = 0;
  private nextNews = 0;
  private toldHp = 0;
  private signs: Sign[] = [];
  private helpers: MonsterObject[] = [];

  constructor(run: CryptRun, boss: Boss, now: number) {
    this.run = run;
    this.boss = boss;
    this.m = run.spawn(boss.kind, boss.at, now);
  }

  /** True once it is dead. */
  tick(now: number): boolean {
    const { m } = this;
    if (m.dead) {
      this.end("dead", now);
      return true;
    }
    if (m.target && !this.on) this.begin(now);
    else if (!m.target && this.on) this.end("reset", now);
    if (!this.on) return false;
    if (this.phase === 1 && m.hp <= (m.maxHp * this.boss.phase2) / 100) this.secondPhase(now);
    if (!this.enraged && now >= this.startedAt + ENRAGE_MS) this.setEnraged(true);
    const due = this.signs.filter((s) => now >= s.hitAt + LAG_MS);
    if (due.length) this.strike(due, now);
    if (!this.signs.length && now >= this.nextMove) this.cast(now);
    if (now >= this.nextNews && m.hp !== this.toldHp) this.tell(now);
    return false;
  }

  news(): object {
    const { m, boss } = this;
    const state = m.dead ? "dead" : this.on ? "fighting" : "reset";
    const { phase, startedAt, enraged } = this;
    return { objectId: m.id, key: boss.key, hp: m.hp, maxHp: m.maxHp, phase, phases: [100, boss.phase2], startedAt, enrageAt: startedAt + ENRAGE_MS, enraged, state };
  }

  signNews(): object[] {
    return this.signs.map((s) => this.sign(s));
  }

  private tell(now: number): void {
    this.toldHp = this.m.hp;
    this.nextNews = now + NEWS_MS;
    this.run.tell({ t: "boss", ...this.news() });
  }

  private begin(now: number): void {
    this.on = true;
    this.startedAt = now;
    this.nextMove = now + FIRST_MOVE_MS;
    this.tell(now);
    this.run.say(`${this.boss.key}-start`);
  }

  private end(how: "dead" | "reset", now: number): void {
    this.on = false;
    this.phase = 1;
    this.turn = 0;
    this.signs = [];
    this.m.busyUntil = 0;
    this.setEnraged(false);
    for (const h of this.helpers.splice(0)) if (!h.dead) this.run.w.removeObject(h);
    this.tell(now);
    if (how === "reset" && !this.run.alive().length) this.run.say("all-dead");
  }

  private setEnraged(on: boolean): void {
    this.enraged = on;
    // Its own copy of the numbers (CryptRun.spawn).
    this.m.home.own!.atk = this.boss.kind.stats.atk * (on ? ENRAGED : 1);
    this.toldHp = -1;
  }

  private secondPhase(now: number): void {
    const { boss, m, run } = this;
    this.phase = 2;
    if (boss.say2) run.say(boss.say2);
    this.tell(now);
    if (!boss.rise) return;
    const at = m.at(now);
    for (let i = 0; i < boss.rise; i++) {
      const a = (i / boss.rise) * Math.PI * 2;
      const h = run.spawn(MOBS.bones, [at.x / CELL + 3 * Math.cos(a), at.y / CELL + 3 * Math.sin(a)], now);
      this.helpers.push(h);
      if (m.target) run.w.chase(h, m.target);
    }
    // Not told as "rise": the clients do not have them yet, they come with the world's next tick.
  }

  private cast(now: number): void {
    const { m, run, boss } = this;
    const at = m.at(now);
    const near = run.alive().filter((s) => far(run.at(s, now), at) <= HEARS);
    if (!near.length) return;
    const move = boss.moves[this.turn++ % boss.moves.length]!;
    this.nextMove = now + boss.everyMs * (this.phase === 2 ? 2 / 3 : 1);
    const hitAt = now + move.castMs;
    // It stands still, so what the sign shows is where the blow lands.
    run.w.halt(m, now);
    m.busyUntil = hitAt;
    const aim = m.target?.at(now) ?? at;
    const facing = Math.atan2(aim.y - at.y, aim.x - at.x);
    const places = move.on ? some(near, move.on, run.w.rng).map((s) => run.at(s, now)) : [at];
    this.signs = places.map(({ x, y }) => ({ id: run.nextId(), x, y, move, facing, startedAt: now, hitAt }));
    run.tell({ t: "cast", objectId: m.id, move: move.move, startedAt: now, endsAt: hitAt, interruptible: false, target: m.target?.id ?? 0 });
    for (const s of this.signs) run.tell({ t: "sign", ...this.sign(s) });
  }

  private sign({ move, ...s }: Sign): object {
    const { kind, radius } = move;
    return { ...s, kind, radius, angle: FRONT_ANGLE, until: s.hitAt, bossId: this.m.id, move: move.move, share: kind === "together" };
  }

  private strike(due: Sign[], now: number): void {
    const { run, m } = this;
    this.signs = this.signs.filter((s) => !due.includes(s));
    /** Of all of one cast the hardest counts: two bones on one spot are one blow. */
    const hits = new Map<GameSession, number>();
    const alive = run.alive();
    for (const s of due) {
      const inside = alive.filter((o) => covers(s, run.at(o, now)));
      const { kind, percent } = s.move;
      const shared = kind === "together";
      const hit = shared && !inside.length ? alive.filter((o) => far(run.at(o, now), s) <= HEARS) : inside;
      const each = !shared ? percent : inside.length ? percent / inside.length : ALONE_PERCENT;
      for (const o of hit) hits.set(o, Math.max(each, hits.get(o) ?? 0));
      run.tell({ t: "signEnd", id: s.id, cancelled: false, hit: hit.map((o) => o.objectId), inside: inside.length });
    }
    run.tell({ t: "castEnd", objectId: m.id, move: due[0]!.move.move, interrupted: false });
    for (const [s, percent] of hits) {
      const { maxHp } = run.ctx.rules.deriveStats(s.char!);
      combatOf(run.ctx).strike(s, m, Math.round((maxHp * percent * (this.enraged ? ENRAGED : 1)) / 100), now);
    }
  }
}

const far = (a: XY, b: XY): number => Math.hypot(a.x - b.x, a.y - b.y);

/** As signCovers of the client's panels/items/dungeon/run.ts. */
export function covers({ x, y, move, facing }: Pick<Sign, "x" | "y" | "move" | "facing">, p: XY): boolean {
  if (far({ x, y }, p) > move.radius) return false;
  if (move.kind !== "front") return true;
  const off = Math.atan2(p.y - y, p.x - x) - facing;
  return Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) <= FRONT_ANGLE / 2;
}

function some<T>(all: T[], count: number, rng: () => number): T[] {
  const left = [...all];
  return Array.from({ length: Math.min(count, left.length) }, () => left.splice(Math.floor(rng() * left.length), 1)[0]!);
}
