import type { FightAnims } from "../../data/combat.js";
import type { MsgEffect } from "@laxelore/protocol/messages.js";
import type { Flight } from "./movement.js";
import type { AfterBlow } from "./sim.js";

export type EntityKind = "player" | "monster" | "npc";

export type AnimName =
  | "idle"
  | "walk"
  | "run"
  | "attack"
  | "skill"
  | "hit"
  | "die"
  | "dead"
  | "sit"
  | "jump"
  | "gather"
  | "rise"
  | "appear"
  | "emote";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type Style = Omit<FightAnims, "near"> & { near?: number };

export interface Look {
  sex: number;
  face: number;
  hairStyle: number;
  hairColor: number;
  eye: number;
  bodySize: number;
  classId: number;
  equip: number[];
  weaponSet: number;
  costume?: number;
}

export interface WalkGround {
  walkable(x: number, y: number): boolean;
  heightAt(x: number, y: number): number;
}

const ROOT = 16070;
const HOLD_EFFECTS = new Set([16060, ROOT, 16080, 16090]);

export class Holds {
  ends = new Map<number, number>();
  casting = 0;

  canAct(now: number): boolean {
    if (now < this.casting) return false;
    for (const [id, end] of this.ends) if (id !== ROOT && end > now) return false;
    return true;
  }

  canWalk(now: number): boolean {
    if (now < this.casting) return false;
    for (const end of this.ends.values()) if (end > now) return false;
    return true;
  }

  clear(): void {
    this.ends.clear();
    this.casting = 0;
  }

  apply(op: string, effect: MsgEffect, endMs: number): boolean {
    if (op === "cleared") this.ends.clear();
    else if (HOLD_EFFECTS.has(effect.id)) {
      if (op !== "removed") {
        this.ends.set(effect.id, endMs);
        return true;
      }
      this.ends.delete(effect.id);
    }
    return false;
  }
}

export function onHeld(e: Entity, now: number): void {
  if (!e.isSelf) e.walking = false;
  if (!e.holds.canAct(now)) {
    e.sitting = e.gathering = false;
    e.emoteNext = 0;
    if (e.anim !== "hit") e.actionEndMs = Math.min(e.actionEndMs, now);
  }
}

const STEP_SPEED = 0.05;

export const PLAIN_STYLE: Style = { stance: 0, kind: "", idle: 1, walk: 6, run: 8, attacks: [13], critical: 13 };

export class Entity {
  id: number;
  kind: EntityKind;
  isSelf = false;
  templateId = 0;
  name = "";
  level = 0;
  classId = 0;
  sex = 0;
  pos: Vec3 = { x: 0, y: 0, z: 0 };
  prevPos: Vec3 = { x: 0, y: 0, z: 0 };
  facing = 0;
  anim: AnimName = "idle";
  animSeq = 0;
  animStartMs = 0;
  animRate = 1;
  animMute = false;
  moveSpeed = 0;
  hp = 0;
  maxHp = 0;
  mp = 0;
  maxMp = 0;
  dead = false;
  attackSpeed = 0;
  weapon = 0;
  look: Look | null = null;
  style: Style = PLAIN_STYLE;
  fights = 0;
  foughtMs = -Infinity;
  swings = 0;
  longIdle = 0;
  sitting = false;
  walks: boolean | undefined = undefined;
  gathering = false;
  form = 0;
  jumpStartMs = -Infinity;
  land = 0;
  "protected" = false;
  protectedUntilMs = 0;
  hidden = false;
  asleepUntilMs = 0;
  holds = new Holds();
  walking = false;
  destX = 0;
  destY = 0;
  speedFactor = 1;
  gliding = false;
  flight: Flight | null = null;
  pushAtMs = 0;
  landedMs = -Infinity;
  aimId = 0;
  actionEndMs = 0;
  emoteNext = 0;
  emoteUntilMs = 0;
  pickUntilMs = 0;
  idleSinceMs = 0;
  nextIdleMs = 0;
  dying = false;
  killerName = "";
  hitsOnTheWay = 0;
  afterBlow: AfterBlow[] | null = null;
  vitalsFrom = 0;

  constructor(id: number, kind: EntityKind) {
    this.id = id;
    this.kind = kind;
  }

  get human(): boolean {
    return this.kind === "player" && this.form === 0;
  }

  get alive(): boolean {
    return !this.dead && !this.dying;
  }

  place(x: number, y: number, ground?: { heightAt(x: number, y: number): number } | null): void {
    this.pos.x = x;
    this.pos.y = y;
    this.pos.z = ground ? ground.heightAt(x, y) : 0;
    this.prevPos.x = x;
    this.prevPos.y = y;
    this.prevPos.z = this.pos.z;
    this.walking = false;
  }

  distanceTo(x: number, y: number): number {
    return Math.hypot(x - this.pos.x, y - this.pos.y);
  }

  turnTo(x: number, y: number): void {
    const dx = x - this.pos.x;
    const dy = y - this.pos.y;
    if (dx !== 0 || dy !== 0) this.facing = Math.atan2(dy, dx);
  }

  walkTo(x: number, y: number, speedFactor: number, glide: boolean): void {
    this.walking = true;
    this.destX = x;
    this.destY = y;
    this.speedFactor = speedFactor;
    this.gliding = glide;
    this.sitting = false;
    if (!glide) {
      this.gathering = false;
      this.turnTo(x, y);
      this.actionEndMs = 0;
    }
  }

  advance(ground: WalkGround, blocked: boolean): void {
    const p = this.pos;
    const dx = this.destX - p.x;
    const dy = this.destY - p.y;
    const d = Math.hypot(dx, dy);
    const step = this.moveSpeed * this.speedFactor * STEP_SPEED;
    if (step <= 0) {
      this.walking = false;
      return;
    }
    const arrives = d <= step + 1e-6;
    const x = arrives ? this.destX : p.x + (dx / d) * step;
    const y = arrives ? this.destY : p.y + (dy / d) * step;
    if (blocked && !ground.walkable(x, y) && ground.walkable(p.x, p.y)) this.walking = false;
    else {
      p.x = x;
      p.y = y;
      p.z = ground.heightAt(x, y);
      if (arrives) this.walking = false;
    }
  }
}
