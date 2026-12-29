import type { Entity } from "./entity.js";
import type { Sim, SimTerrain } from "./sim.js";
import type { ServerMsgOf } from "@laxelore/protocol/messages.js";

type SetTargetPos = ServerMsgOf<"setTargetPos">;

interface XY {
  x: number;
  y: number;
}

export interface Flight {
  kind: "move" | "warp" | "push";
  atMs: number;
  targetId: number;
  started: boolean;
  endMs: number;
  from: XY;
  to: XY;
  then: SetTargetPos | null;
}

const FRAME_MS = 1e3 / 30;
const WARP: { kind: "warp"; atMs: number; pushMs: number } = { kind: "warp", atMs: 0, pushMs: 0 };
const FLIGHTS: Record<number, { kind: "move" | "warp"; atMs: number; pushMs: number }> = {
  12101: { kind: "move", atMs: 5 * FRAME_MS, pushMs: 6 * FRAME_MS },
  11302: WARP,
  11303: WARP,
  11304: WARP,
};
const FLY_SPEED = 400;
const MOVE_STOP = 40;
const BEHIND = 0.25;
const DEFAULT_HEIGHT = 46;
const LAND_GRACE_MS = 1500;

export const skillFlight = (seq: number): { kind: "move" | "warp"; atMs: number; pushMs: number } | undefined => FLIGHTS[seq];

export function startFlight(e: Entity, seq: number, target: Entity, now: number): void {
  const f = FLIGHTS[seq];
  if (!f) return;
  e.walking = false;
  e.flight = {
    kind: f.kind,
    atMs: now + f.atMs,
    targetId: target.id,
    started: false,
    endMs: Infinity,
    from: { x: 0, y: 0 },
    to: { x: 0, y: 0 },
    then: null,
  };
  if (f.pushMs > 0) target.pushAtMs = now + f.pushMs;
}

export function pushTo(e: Entity, to: XY, now: number): void {
  e.flight = {
    kind: "push",
    atMs: Math.max(now, e.pushAtMs),
    targetId: 0,
    started: false,
    endMs: Infinity,
    from: { x: 0, y: 0 },
    to: { x: to.x, y: to.y },
    then: e.flight?.then ?? null,
  };
}

export const inFlight = (e: Entity): boolean => e.flight !== null && (e.flight.started || e.flight.kind !== "push");

export function flightMove(e: Entity, msg: SetTargetPos, ground: SimTerrain | null, now: number): boolean {
  const { flight } = e;
  const still = Math.hypot(msg.dest.x - msg.cur.x, msg.dest.y - msg.cur.y) < 0.5;
  if (flight) {
    if (flight.started && still && !msg.jump && flight.then === null) aimFlight(e, flight, msg.dest, now);
    else flight.then = msg;
    return true;
  }
  if (!still || msg.jump || now - e.landedMs > LAND_GRACE_MS || e.walking) return false;
  e.landedMs = -Infinity;
  e.place(msg.dest.x, msg.dest.y, ground);
  return true;
}

function aimFlight(e: Entity, f: Flight, to: XY, now: number): void {
  f.from.x = e.pos.x;
  f.from.y = e.pos.y;
  f.to.x = to.x;
  f.to.y = to.y;
  f.atMs = now;
  f.endMs = now + (e.distanceTo(to.x, to.y) / FLY_SPEED) * 1e3;
}

function flightGoal(e: Entity, f: Flight, sim: Sim, ground: SimTerrain): XY | null {
  if (f.kind === "push") return f.to;
  const target = sim.find(f.targetId);
  if (!target || target === e) return null;
  const { x, y } = target.pos;
  const d = e.distanceTo(x, y);
  if (f.kind === "move") {
    if (d <= MOVE_STOP) return null;
    const k = 1 - MOVE_STOP / d;
    return ground.lastWalkable(e.pos, { x: e.pos.x + (x - e.pos.x) * k, y: e.pos.y + (y - e.pos.y) * k });
  }
  const back =
    (target.kind === "monster" ? (sim.data.monster(target.templateId)?.height ?? DEFAULT_HEIGHT) : DEFAULT_HEIGHT) * BEHIND;
  const behind = ground.lastWalkable(target.pos, { x: x - Math.cos(target.facing) * back, y: y - Math.sin(target.facing) * back });
  const reach = ground.lastWalkable(e.pos, behind);
  if (Math.hypot(reach.x - behind.x, reach.y - behind.y) > 1) return null;
  e.facing = target.facing;
  return behind;
}

export function fly(e: Entity, sim: Sim, ground: SimTerrain, leaves: (e: Entity, to: XY) => void): boolean {
  const f = e.flight!;
  const now = sim.timeMs;
  if (!f.started) {
    if (now < f.atMs) return false;
    const goal = flightGoal(e, f, sim, ground);
    if (!goal || e.distanceTo(goal.x, goal.y) < 0.5) return true;
    f.started = true;
    e.walking = false;
    aimFlight(e, f, goal, now);
    leaves(e, goal);
    if (f.kind === "warp" || (f.kind === "push" && e.distanceTo(goal.x, goal.y) > 500)) {
      e.place(goal.x, goal.y, ground);
      e.landedMs = now;
      return true;
    }
  }
  const t = f.endMs - now <= 10 ? 1 : (now - f.atMs) / (f.endMs - f.atMs);
  e.pos.x = f.from.x + (f.to.x - f.from.x) * t;
  e.pos.y = f.from.y + (f.to.y - f.from.y) * t;
  e.pos.z = ground.heightAt(e.pos.x, e.pos.y);
  if (t < 1) return false;
  e.landedMs = now;
  return true;
}

export type MoveMode = "none" | "click" | "stick" | "approach";

const GAP_MS = 100;
const STICK_GAP_MS = 200;
const STICK_REACH = 300;
const STICK_CHECK_MS = 200;
const STICK_ALIGN = Math.cos((10 * Math.PI) / 180);
const STICK_MIN = 10;
const FACE_GAP_MS = 300;
const FACE_STEP = 5;

export class Movement {
  world: Sim;
  me: Entity;
  mode: MoveMode = "none";
  stickX = 0;
  stickY = 0;
  stickTurned = false;
  checkAtMs = 0;
  turns: XY[] = [];
  goalX = 0;
  goalY = 0;
  untold = false;
  gapMs = GAP_MS;
  toldAtMs = -Infinity;
  toldWalking = false;
  toldDest: XY = { x: 0, y: 0 };
  toldCur: XY = { x: 0, y: 0 };
  toldDir: XY = { x: 1, y: 0 };
  faceUntold = false;
  faceAtMs = -Infinity;
  quietUntilMs = -Infinity;
  heldFast = false;
  waiting = false;
  stickHeld = false;
  clicked: XY | null = null;
  brokenOff: XY | null = null;

  constructor(world: Sim, me: Entity) {
    this.world = world;
    this.me = me;
  }

  placed(): void {
    this.mode = "none";
    this.turns = [];
    this.waiting = this.stickHeld = false;
    this.clicked = this.brokenOff = null;
    this.untold = this.toldWalking = this.faceUntold = false;
    this.toldAtMs = -Infinity;
    this.toldDest.x = this.toldCur.x = this.me.pos.x;
    this.toldDest.y = this.toldCur.y = this.me.pos.y;
  }

  tellPlace(): void {
    if (!this.me.walking) return this.tell(true);
    this.toldWalking = false;
    this.untold = true;
    this.tell(true);
  }

  get held(): boolean {
    return this.heldFast;
  }

  hold(on: boolean): void {
    if (on === this.heldFast) return;
    this.heldFast = on;
    if (on) {
      this.halt();
      this.tell(true);
    } else this.stickTurned = true;
  }

  pause(keep = false): void {
    if (this.waiting) return;
    const { me } = this;
    this.waiting = true;
    this.brokenOff =
      this.mode === "click" && me.walking
        ? this.turns.length > 0
          ? { x: this.goalX, y: this.goalY }
          : { x: me.destX, y: me.destY }
        : null;
    this.clicked = keep ? this.brokenOff : null;
    if (this.mode !== "stick") this.mode = "none";
    this.leaveOff();
  }

  goOn(resume: boolean): void {
    if (!this.waiting) return;
    const to = this.clicked ?? (resume ? this.brokenOff : null);
    this.waiting = false;
    this.clicked = this.brokenOff = null;
    if (this.stickHeld) {
      this.mode = "stick";
      this.gapMs = STICK_GAP_MS;
      this.stickTurned = true;
    } else if (to) this.walkTo(to.x, to.y, "click");
  }

  get wantsOn(): boolean {
    return this.waiting && (this.stickHeld || this.clicked !== null);
  }

  forgetClick(): void {
    this.clicked = this.brokenOff = null;
  }

  walkTo(x: number, y: number, mode: MoveMode): boolean {
    if (this.heldFast) return false;
    if (mode === "click") this.stickHeld = false;
    if (this.waiting) {
      this.mode = "none";
      this.clicked = { x, y };
      return true;
    }
    if (mode === this.mode && this.me.walking && this.turns.length > 0 && x === this.goalX && y === this.goalY) return true;
    this.mode = mode;
    this.gapMs = GAP_MS;
    this.turns = [];
    let to = this.reachable(x, y);
    if (Math.hypot(to.x - x, to.y - y) >= 1) {
      const way = this.world.terrain?.way?.(this.me.pos, { x, y });
      if (way?.length) {
        to = way[0]!;
        this.turns = way.slice(1);
        this.goalX = x;
        this.goalY = y;
      }
    }
    if (this.me.distanceTo(to.x, to.y) < 1) {
      this.halt();
      this.me.turnTo(x, y);
      return false;
    }
    if (!(this.me.walking && this.me.destX === to.x && this.me.destY === to.y)) {
      this.me.walkTo(to.x, to.y, 1, false);
      this.untold = true;
      this.tell(false);
    }
    return true;
  }

  steer(dx: number, dy: number): void {
    const len = Math.hypot(dx, dy);
    dx /= len;
    dy /= len;
    this.stickHeld = true;
    this.clicked = null;
    if (this.mode !== "stick" || dx !== this.stickX || dy !== this.stickY) {
      this.mode = "stick";
      this.turns = [];
      this.gapMs = STICK_GAP_MS;
      this.stickX = dx;
      this.stickY = dy;
      this.stickTurned = true;
      if (!(this.heldFast || this.waiting)) {
        this.followStick();
        this.tell(false);
      }
    }
  }

  turn(by: number, view: number): void {
    const { me } = this;
    const sign = Math.sign(by);
    const step = Math.abs(by);
    const full = 2 * Math.PI;
    const gap = ((((view - me.facing) * sign) % full) + full) % full;
    const amount = gap >= step && gap <= Math.PI + step ? Math.min(gap, step * 3) : Math.max(step * 0.4, gap < step ? gap : 0);
    me.facing = Math.atan2(Math.sin(me.facing + sign * amount), Math.cos(me.facing + sign * amount));
    this.faceUntold = true;
  }

  quiet(ms: number): void {
    this.quietUntilMs = Math.max(this.quietUntilMs, this.world.timeMs + ms);
  }

  tellFacing(force = false): void {
    const { me, world } = this;
    if (
      !this.faceUntold ||
      this.heldFast ||
      me.walking ||
      this.untold ||
      world.timeMs < this.quietUntilMs ||
      world.timeMs < me.actionEndMs ||
      (!force && world.timeMs - this.faceAtMs < FACE_GAP_MS)
    ) {
      return;
    }
    this.faceUntold = false;
    this.faceAtMs = world.timeMs;
    const { x, y } = me.pos;
    const cos = Math.cos(me.facing);
    const sin = Math.sin(me.facing);
    for (const d of [FACE_STEP, 0]) {
      world.send({
        t: "setTargetPos",
        jump: false,
        objectId: me.id,
        dest: { x: x + cos * d, y: y + sin * d, z: 0 },
        cur: { x, y, z: 0 },
        dirX: cos,
        dirY: sin,
      });
    }
    this.toldCur.x = this.toldDest.x = x;
    this.toldCur.y = this.toldDest.y = y;
  }

  halt(): void {
    if (this.mode !== "stick") this.mode = "none";
    this.turns = [];
    if (this.me.walking) {
      this.me.walking = false;
      this.untold = true;
      this.tell(false);
    }
  }

  jumped(): void {
    const { me, world } = this;
    const { x, y } = me.pos;
    world.send({
      t: "setTargetPos",
      jump: true,
      objectId: me.id,
      dest: { x, y, z: 0 },
      cur: { x, y, z: 0 },
      dirX: Math.cos(me.facing),
      dirY: Math.sin(me.facing),
    });
    this.toldWalking = false;
    this.toldCur.x = this.toldDest.x = x;
    this.toldCur.y = this.toldDest.y = y;
    if (me.walking) {
      this.untold = true;
      this.tell(true);
    }
  }

  leaveOff(): void {
    if (!this.me.walking) return;
    if (this.mode !== "stick") this.mode = "none";
    this.turns = [];
    this.me.walking = false;
    this.untold = true;
  }

  flies(to: XY): void {
    const { me, world } = this;
    this.turns = [];
    this.untold = this.toldWalking = this.faceUntold = false;
    this.toldAtMs = world.timeMs;
    this.toldCur.x = this.toldDest.x = to.x;
    this.toldCur.y = this.toldDest.y = to.y;
    const at = { x: to.x, y: to.y, z: 0 };
    world.send({
      t: "setTargetPos",
      jump: false,
      objectId: me.id,
      dest: at,
      cur: { ...at },
      dirX: Math.cos(me.facing),
      dirY: Math.sin(me.facing),
    });
  }

  letGo(): void {
    this.stickHeld = false;
    if (this.mode === "stick") this.release();
  }

  release(): void {
    this.stickHeld = false;
    this.clicked = this.brokenOff = null;
    this.mode = "none";
    this.halt();
  }

  step(): void {
    if (this.mode === "stick" && !this.heldFast && !this.waiting) this.followStick();
    if (this.me.walking && this.world.terrain && (this.me.advance(this.world.terrain, true), !this.me.walking)) {
      const next = this.me.pos.x === this.me.destX && this.me.pos.y === this.me.destY ? this.turns.shift() : undefined;
      if (next) this.me.walkTo(next.x, next.y, 1, false);
      else this.turns = [];
      this.untold = true;
    }
    this.tell(false);
    this.tellFacing();
  }

  tell(force: boolean): void {
    const { me, world } = this;
    if (!this.untold || (!force && world.timeMs - this.toldAtMs < this.gapMs)) return;
    this.untold = false;
    const x = me.pos.x;
    const y = me.pos.y;
    if (me.walking) {
      if (this.toldWalking && this.toldDest.x === me.destX && this.toldDest.y === me.destY) return;
      const d = me.distanceTo(me.destX, me.destY) || 1;
      this.toldDir.x = (me.destX - x) / d;
      this.toldDir.y = (me.destY - y) / d;
      this.toldDest.x = me.destX;
      this.toldDest.y = me.destY;
      this.faceUntold = false;
    } else {
      if (me.distanceTo(this.toldCur.x, this.toldCur.y) < 1 && me.distanceTo(this.toldDest.x, this.toldDest.y) < 1) return;
      this.toldDest.x = x;
      this.toldDest.y = y;
    }
    this.toldWalking = me.walking;
    this.toldCur.x = x;
    this.toldCur.y = y;
    this.toldAtMs = world.timeMs;
    const dest = me.walking ? (world.terrain?.told?.(me.pos, this.toldDest) ?? this.toldDest) : this.toldDest;
    world.send({
      t: "setTargetPos",
      jump: false,
      objectId: me.id,
      dest: { x: dest.x, y: dest.y, z: 0 },
      cur: { x, y, z: 0 },
      dirX: this.toldDir.x,
      dirY: this.toldDir.y,
    });
  }

  reachable(x: number, y: number): XY {
    return this.world.terrain ? this.world.terrain.lastWalkable(this.me.pos, { x, y }) : this.me.pos;
  }

  followStick(): void {
    const { me, world } = this;
    if (!this.stickTurned && world.timeMs < this.checkAtMs) return;
    const turned = this.stickTurned;
    this.stickTurned = false;
    this.checkAtMs = world.timeMs + STICK_CHECK_MS;
    const margin = Math.max(75, me.moveSpeed * 0.75);
    const along = me.walking && this.headsAlongStick();
    if (!turned && along && me.distanceTo(me.destX, me.destY) >= margin && me.distanceTo(this.toldDest.x, this.toldDest.y) >= margin) {
      return;
    }
    const { x, y } = me.pos;
    let to = this.reachable(x + this.stickX * STICK_REACH, y + this.stickY * STICK_REACH);
    if (me.distanceTo(to.x, to.y) < STICK_MIN) {
      const wall = this.alongWall(x, y);
      if (wall) to = wall;
      else if (me.distanceTo(to.x, to.y) < 1) {
        this.halt();
        me.facing = Math.atan2(this.stickY, this.stickX);
        return;
      }
    }
    this.me.walkTo(to.x, to.y, 1, false);
    const d = me.distanceTo(to.x, to.y);
    const cos = ((to.x - x) * this.toldDir.x + (to.y - y) * this.toldDir.y) / d;
    if (!this.toldWalking || cos < STICK_ALIGN || me.distanceTo(this.toldDest.x, this.toldDest.y) < margin) this.untold = true;
  }

  headsAlongStick(): boolean {
    const { me } = this;
    const dx = me.destX - me.pos.x;
    const dy = me.destY - me.pos.y;
    return dx * this.stickX + dy * this.stickY > 0.999 * Math.hypot(dx, dy);
  }

  alongWall(x: number, y: number): XY | null {
    const xFirst = Math.abs(this.stickX) >= Math.abs(this.stickY);
    for (let i = 0; i < 2; i++) {
      const onX = (i === 0) === xFirst;
      const axis = onX ? this.stickX : this.stickY;
      if (Math.abs(axis) < 0.2) continue;
      const d = Math.sign(axis) * STICK_REACH;
      const to = this.reachable(onX ? x + d : x, onX ? y : y + d);
      if (this.me.distanceTo(to.x, to.y) >= STICK_MIN) return to;
    }
    return null;
  }
}

