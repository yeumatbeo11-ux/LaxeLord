import { Quaternion, Vector3, type Group, type Object3D } from "three";
import type { ActorAsset } from "../../../assets/actors.js";
import { AnimalFigure, approach, gaitFor, smoothstep, type Gait } from "../../../characters/animal-figure.js";
import { createSeat, RiderPosture, type Seat } from "../../../characters/rider-posture.js";
import { wildMount } from "../../../characters/tack.js";
import type { Mount } from "../../../data/mounts.js";
import { MOUNTS } from "../../../data/mounts.js";
import { Feet } from "../../../engine/render/feet.js";
import { clearHeading, headingVector, RidePath } from "../../../fx/ride-path.js";
import { facingToYaw, serverToScene } from "../../../game/coords.js";
import {
  AXIS_X,
  AXIS_Y,
  AXIS_Z,
  IDENTITY,
  Lie,
  tmpQuat,
  tmpTurn,
  tmpVec,
  tmpWay,
  ZERO,
  type Point3,
  type RideTerrain,
} from "./lie.js";
import { Leaver, LooseAnimal } from "./loose.js";

export interface RideView {
  id: number;
  isSelf?: boolean;
  anim: string;
  animSeq: number;
  animStartMs: number;
  moveSpeed: number;
}

export interface RideActor {
  asset?: { scene: Object3D } | null;
  view: RideView;
  pos: Point3;
  facing: number;
  walks: number;
  group: Group;
  lift: number;
  rise: number;
  hop: number;
}

export interface RideShadows {
  shadow(x: number, y: number, z: number, radius: number, alpha: number, extra: unknown): void;
}

export interface RideParts {
  still(): boolean;
  clock?: () => number;
  assets: { actor(key: { kind: "monster"; modelId: number }): Promise<ActorAsset> };
  kinds: { knows(kind: number): boolean; learn(kinds: number[], kind: unknown): void };
}

export interface RideCall {
  mount: number;
  total: number;
  ends: number;
}

export interface WildPose {
  mount: number;
  x: number;
  y: number;
  yaw: number;
  up: number;
  pitch: number;
  roll: number;
  clip: number;
  at: number;
  blend: number;
  head: number;
  sway: number;
  fore?: number;
  loose: number;
  shown?: number;
  rider?: boolean;
}

export interface Leap {
  ms: number;
  from: Point3 | null;
  start: number;
}

export interface Fling {
  x: number;
  y: number;
  up: number;
  yaw: number;
  spin: number;
  clip: number;
}

export interface RidePlay {
  wild: WildPose;
  leap: Leap | null;
  fling: Fling | null;
  keeps?: boolean;
}

export interface AnimOverride {
  anim: string;
  animSeq: number;
  animStartMs: number;
}

type Phase = "foot" | "call" | "sit" | "down" | "wild";

const IDLE_SEQ = 1101;
const CALL_EMOTE = 2033;
const CALL_SOUND_EMOTE = 2018;
const JUMP_UP = 36;
const JUMP_AIR = 37;
const JUMP_LAND = 38;
const JUMP_RISE_MS = 400;
const LAND_MS = 240;
const JUMP_MAX = 0.6;
const JUMP_PART = 0.45;
const DOWN_SECONDS = 0.52;
const GRAVITY = 23.5;
const QUICK_SECONDS = 0.16;
const PATH_MIN_JUMP = 0.52;
const APPROACH_MAX = 1.15;
const BRAKE_MAX = 0.38;
const SEAT_HEIGHT = 0.96;
const BREAK_LEFT = 0.25;
const LAND_GRACE = 1.5;
const SPEED_TAU = 0.3;
const STAY_MS = 350;

const BUSY_ANIMS = new Set(["attack", "skill", "hit", "die", "dead", "gather", "sit"]);
const GATHER_SKILLS = new Set([2010, 11305]);
export const isGatherSkill = (view: RideView): boolean => view.anim === "skill" && GATHER_SKILLS.has(view.animSeq);
export const isStill = (view: RideView): boolean => view.anim === "idle" || isGatherSkill(view);
export const isBusy = (view: RideView): boolean => BUSY_ANIMS.has(view.anim) && !isGatherSkill(view);

export const paceOf = (moveSpeed: number): number => moveSpeed / 10;
export const gaitOf = (view: RideView, mount: Mount): Gait =>
  view.anim === "jump"
    ? view.animSeq === JUMP_LAND
      ? "idle"
      : "jump"
    : view.anim === "run" || view.anim === "walk"
      ? gaitFor(mount, paceOf(view.moveSpeed))
      : "idle";

export class Rider {
  parts: RideParts;
  leavers: Set<Leaver>;
  animal: AnimalFigure | null = null;
  phase: Phase = "foot";
  lie = new Lie();
  posture: RiderPosture | null = null;
  seat: Seat | null = null;
  body: Object3D | null = null;
  loose: LooseAnimal | null = null;
  way: RidePath | null | undefined;
  call: RideCall | null = null;
  done: RideCall | null = null;
  ignore = 0;
  now = 0;
  start = 0;
  end = 0;
  landed = -1 / 0;
  known = false;
  late = false;
  down = { from: 0, seconds: DOWN_SECONDS, quick: false };
  coming = 0;
  wanted = 0;
  speed = 0;
  off = { at: new Vector3(), turned: new Quaternion() };
  stayed = -1 / 0;
  arrived = 0;
  seenAt = 0;
  calm = 0;
  terrain: RideTerrain | null = null;
  sounds: RideView | null = null;

  constructor(parts: RideParts, leavers: Set<Leaver>) {
    this.parts = parts;
    this.leavers = leavers;
  }

  get over(): boolean {
    return this.phase === "foot" && !this.animal && !this.coming;
  }

  get jump(): number {
    return Math.min(JUMP_MAX, (JUMP_PART * this.call!.total) / 1e3);
  }

  get left(): number {
    return (this.end - this.now) / 1e3;
  }

  get flown(): number {
    return this.phase === "sit"
      ? 1
      : this.phase === "call" && !this.parts.still()
        ? Math.min(1, Math.max(0, 1 - this.left / this.jump))
        : 0;
  }

  place(
    actor: RideActor,
    dt: number,
    terrain: RideTerrain | null,
    now: number,
    mount: number,
    call: RideCall | null,
    gently: boolean,
    play: RidePlay | null = null,
  ): void {
    this.now = now;
    this.terrain = terrain;
    const body = actor.asset?.scene ?? null;
    const still = this.parts.still();
    if (this.body !== body) {
      this.stand();
      this.body = body;
    }
    if (play || (this.phase === "wild" && !this.stays(actor))) {
      this.played(actor, dt, terrain, play);
      return;
    }
    if (this.ignore && (this.ignore !== mount || (!isBusy(actor.view) && now > this.down.from + 1500))) this.ignore = 0;
    if (this.ignore) mount = 0;
    if (call === this.done) call = null;
    else this.done = null;
    if (call && call !== this.call && this.phase !== "sit") this.begin(call);
    if (this.phase === "call") {
      if (mount) this.known = true;
      if (!call && !mount) this.breakOff(actor);
      else if (this.left > BREAK_LEFT && !isStill(actor.view) && actor.view.anim !== "emote") {
        this.done = call;
        this.breakOff(actor);
      }
    } else if (this.phase === "sit") {
      if (mount) this.known = true;
      else if (this.known || !call || now > this.landed + LAND_GRACE * 1e3)
        this.getOff(actor, gently && !isBusy(actor.view) && !still);
      if (this.phase === "sit" && mount && this.animal?.mount !== MOUNTS.get(mount)) this.wish(actor, mount);
    } else if (mount) this.wish(actor, mount);
    if (this.phase === "call" && !this.animal) this.wish(actor, this.call!.mount);
    if (this.phase === "call") {
      this.keepTime(this.call!, dt);
      this.come(actor, dt, terrain, still);
    }
    const flown =
      this.phase === "sit"
        ? 1
        : this.phase === "call"
          ? smoothstep(this.flown)
          : this.phase === "down"
            ? 1 - smoothstep((now - this.down.from) / 1e3 / this.down.seconds)
            : 0;
    if (this.phase !== "foot") {
      this.lie.follow(actor.pos, facingToYaw(actor.facing), dt, terrain, +(actor.view.anim === "run"), actor.walks);
      this.lie.turned(flown, actor.group.quaternion);
      actor.group.position.y += this.lie.raised * flown;
      const stay = 1 - smoothstep((now - this.stayed) / STAY_MS);
      if (stay > 0) {
        actor.group.position.addScaledVector(this.off.at, stay);
        actor.group.quaternion.multiply(tmpTurn.copy(IDENTITY).slerp(this.off.turned, stay));
      }
    }
  }

  stays(actor: RideActor): boolean {
    const { animal, body, play } = this;
    if (!animal || !body || !play?.keeps) return false;
    this.lie.from(play.wild.yaw);
    this.off.at.copy(animal.root.position).sub(actor.group.position);
    this.off.turned.copy(this.lie.turned(1, tmpTurn)).invert().multiply(animal.root.quaternion);
    this.play = this.loose = null;
    this.phase = "sit";
    this.stayed = this.now;
    this.landed = -1 / 0;
    this.known = true;
    this.speed = 0.25;
    this.calm = animal.give = 0;
    animal.shown = 1;
    animal.stand(actor.group, ZERO, IDENTITY);
    this.ready(actor);
    return true;
  }

  play: RidePlay | null = null;
  clip = { seq: 0, start: 0 };
  paws = new Feet();
  trod = { x: NaN, y: NaN, z: 0 };

  played(actor: RideActor, dt: number, terrain: RideTerrain | null, play: RidePlay | null): void {
    if (!play) {
      this.stand();
      return;
    }
    if (this.phase !== "wild") {
      this.stand();
      this.phase = "wild";
    }
    this.play = play;
    const { wild, leap, fling } = play;
    const { x, y, z } = actor.pos;
    if (this.animal?.mount.template !== wild.mount) this.wish(actor, wild.mount);
    const { animal } = this;
    const ground = (px: number, py: number): number => {
      const height = terrain?.heightAt(px, py);
      return height !== void 0 && Math.abs(height - z) < 75 ? height : z;
    };
    if (animal) {
      const spot = { x: x + wild.x, y: y + wild.y, z: ground(x + wild.x, y + wild.y) };
      const moved = Math.hypot(spot.x - this.trod.x, spot.y - this.trod.y);
      Object.assign(this.trod, spot);
      this.paws.place(spot, moved > 8 * dt, this.now, terrain);
      serverToScene(spot, tmpVec).y += wild.up;
      tmpTurn
        .setFromAxisAngle(AXIS_Y, wild.yaw)
        .multiply(tmpQuat.setFromAxisAngle(AXIS_X, -wild.pitch))
        .multiply(tmpQuat.setFromAxisAngle(AXIS_Z, wild.roll));
      animal.stand(actor.group.parent ?? actor.group, tmpVec, tmpTurn);
      animal.play(wild.clip, wild.at, wild.blend, dt);
      if (wild.head) animal.look(wild.head);
      if (play.keeps) animal.dress(MOUNTS.get(wild.mount)!);
      animal.shown = wild.shown ?? 1;
      if (leap && Number.isNaN(leap.start)) leap.start = this.now;
      const t = leap ? Math.min(1, (this.now - leap.start) / leap.ms) : 1;
      if (!(wild.rider === false || fling)) {
        if (t < 1) {
          const from = leap!.from ?? actor.pos;
          serverToScene(from, actor.group.position).lerp(tmpVec, t);
          actor.group.quaternion.slerp(tmpTurn, smoothstep(t));
        } else {
          actor.group.position.copy(tmpVec);
          actor.group.quaternion.copy(tmpTurn);
        }
      }
    }
    if (fling) {
      const spot = { x: x + fling.x, y: y + fling.y, z: ground(x + fling.x, y + fling.y) };
      const lift = SEAT_HEIGHT;
      actor.group.quaternion.setFromAxisAngle(AXIS_Y, fling.yaw).multiply(tmpQuat.setFromAxisAngle(AXIS_X, -fling.spin));
      serverToScene(spot, actor.group.position).y += fling.up + lift;
      actor.group.position.sub(tmpVec.set(0, lift, 0).applyQuaternion(actor.group.quaternion));
      if (this.clip.seq !== fling.clip) this.clip = { seq: fling.clip, start: this.now };
    } else this.clip.seq = 0;
  }

  due(call: RideCall): number {
    return Math.max(0, call.ends - (this.parts.clock?.() ?? performance.now()));
  }

  keepTime(call: RideCall, dt: number): void {
    const drift = this.now + this.due(call) - this.end;
    const most = this.flown > 0 ? 400 * dt : 1 / 0;
    if (!this.late && Math.abs(drift) > 40) this.end += Math.max(-most, Math.min(most, drift));
  }

  begin(call: RideCall): void {
    this.stand();
    this.call = call;
    this.phase = "call";
    this.end = this.now + this.due(call);
    this.start = this.end - call.total;
    this.late = false;
    this.way = void 0;
    this.known = false;
    this.seenAt = 0;
  }

  wish(actor: RideActor, template: number): void {
    const mount = MOUNTS.get(template);
    const { body } = this;
    if (!mount || !body || (this.coming && this.wanted === template)) return;
    const serial = (this.coming = ++wishSerial);
    this.wanted = template;
    this.parts.assets.actor({ kind: "monster", modelId: mount.model }).then(
      (asset) => {
        if (this.coming !== serial || ((this.coming = 0), this.body !== body)) {
          asset.release();
          return;
        }
        this.animal?.dispose();
        const parent = actor.group.parent ?? actor.group;
        this.animal = new AnimalFigure(this.phase === "wild" ? wildMount(mount) : mount, asset, parent);
        this.animal.shown = 0;
        this.arrived = this.now;
        this.loose = new LooseAnimal(this.animal, parent);
        if (this.phase !== "call" && this.phase !== "wild") this.sit(actor);
      },
      (error) => {
        if (this.coming === serial) this.coming = 0;
        console.warn("no animal", error);
      },
    );
  }

  come(actor: RideActor, dt: number, terrain: RideTerrain | null, still: boolean): void {
    const { animal, loose } = this;
    const { jump } = this;
    if (!animal || !loose) {
      const ready = this.now + jump * 1e3 + 50;
      this.late ||= ready > this.end;
      this.end = Math.max(this.end, ready);
      return;
    }
    if (still) {
      if (this.left <= 0) this.sit(actor);
      return;
    }
    const { left } = this;
    const run = animal.mount.runPace;
    const brake = Math.min(BRAKE_MAX, (this.call!.total / 1e3) * 0.35);
    const reach = Math.min(APPROACH_MAX, (this.call!.total / 1e3) * 0.8);
    if (this.way === void 0 && left <= reach)
      this.way =
        terrain && jump >= PATH_MIN_JUMP
          ? RidePath.to(actor.pos, facingToYaw(actor.facing), run * (reach - brake / 2) * 25, terrain, actor.view.id % 2 ? 1 : -1)
          : null;
    if (this.way) {
      const rest = Math.max(0, left);
      const away = run * (rest > brake ? rest - brake / 2 : (rest * rest) / (2 * brake)) * 25;
      const point = this.way.before(away, tmpWay);
      loose.put(point.x, point.y, actor.pos.z, point.yaw, rest > brake ? run : (run * rest) / brake, dt, terrain);
      animal.shown = Math.min(smoothstep((this.way.length - away) / 25 / 1.6), (this.now - this.arrived) / 200);
    } else {
      loose.put(actor.pos.x, actor.pos.y, actor.pos.z, facingToYaw(actor.facing), 0, dt, terrain);
      animal.shown = smoothstep(this.flown / 0.55);
    }
    if (animal.shown > 0.05 && !this.seenAt) this.seenAt = this.now;
    animal.root.visible &&= actor.group.visible;
    if (left <= 0) this.sit(actor);
  }

  sit(actor: RideActor): void {
    const { animal, body } = this;
    const flying = this.phase === "call" && !this.parts.still();
    if (!animal || !body) return;
    const { root } = animal;
    actor.group.updateWorldMatrix(true, false);
    if (flying) {
      actor.group.attach(root);
      this.off.at.copy(root.position);
      this.off.turned.copy(root.quaternion);
    } else {
      this.off.at.copy(ZERO);
      this.off.turned.identity();
    }
    animal.stand(actor.group, this.off.at, this.off.turned);
    animal.shown = 1;
    this.loose = null;
    this.phase = "sit";
    this.landed = flying ? this.now : -1 / 0;
    this.known ||= !this.call;
    this.speed = this.calm = 0;
    this.ready(actor);
  }

  ready(actor: RideActor): void {
    if (this.posture || !this.body || !this.animal) return;
    const { knee, foot } = this.animal.mount;
    this.posture = new RiderPosture(this.body, actor.group);
    this.seat = createSeat(knee, foot);
  }

  stand(): void {
    this.posture?.release();
    this.posture = null;
    this.animal?.dispose();
    this.animal = this.loose = null;
    this.call = this.play = null;
    this.coming = 0;
    this.phase = "foot";
  }

  letGo(actor: RideActor, yaw: number | null, pace: number, straight: number, fades: number, from = 0.4): void {
    const { animal, terrain } = this;
    if (!animal) return;
    let { loose } = this;
    if (!loose) {
      loose = new LooseAnimal(animal, actor.group.parent ?? actor.group);
      Object.assign(loose.lie, this.lie);
      loose.put(actor.pos.x, actor.pos.y, actor.pos.z, this.lie.yaw, isStill(actor.view) ? 0 : this.pace(actor), 0, terrain);
    }
    animal.give = 0;
    if (animal.shown > 0.05 && !this.parts.still()) this.leavers.add(new Leaver(loose, yaw, pace, straight, fades, from));
    else animal.dispose();
    this.animal = this.loose = null;
    this.seenAt = this.now;
  }

  pace(actor: RideActor): number {
    return actor.view.anim === "run" || actor.view.anim === "walk" ? paceOf(actor.view.moveSpeed) : 0;
  }

  breakOff(actor: RideActor): void {
    const flown = this.flown;
    const { loose, terrain } = this;
    this.call = null;
    this.coming = 0;
    if (loose) {
      const [hx, hy] = headingVector(loose.lie.yaw);
      const dx = loose.at.x - actor.pos.x;
      const dy = loose.at.y - actor.pos.y;
      const near = Math.hypot(dx, dy) < 75;
      const side = hx * dy - hy * dx >= 0 ? 1 : -1;
      const turns = (near ? [1.6, -1.6, 2.4, -2.4] : [2.6, -2.6, 1.6, -1.6, 3.1]).map((turn) => turn * side);
      const yaw = loose.lie.yaw;
      this.letGo(
        actor,
        terrain ? clearHeading(loose.at, yaw, 37.5, terrain, turns) : yaw + turns[0]!,
        near ? 3 : 6,
        0,
        near ? 0.4 : 0.8,
        near ? 0 : 0.4,
      );
    }
    if (flown > 0 && this.posture) {
      this.phase = "down";
      this.down = { from: this.now - (1 - smoothstep(flown)) * QUICK_SECONDS * 1e3, seconds: QUICK_SECONDS, quick: true };
    } else {
      this.phase = "foot";
      this.stand();
    }
  }

  getOff(actor: RideActor, gently: boolean): void {
    const { animal, seat, terrain } = this;
    const moving = this.pace(actor) > 0;
    this.call = null;
    this.coming = 0;
    if (!animal) {
      this.stand();
      return;
    }
    if (seat) animal.seat(seat, 0);
    const { mount } = animal;
    const yaw = this.lie.yaw;
    const turns = gently && !moving ? [0, 0.5, -0.5, 1, -1, 1.7, -1.7] : [0.7, -0.7, 1.3, -1.3, 0.3, -0.3, 2, -2];
    if (actor.view.id % 2) for (let i = 0; i < turns.length; i++) turns[i] = -turns[i]!;
    const heading = terrain ? clearHeading(actor.pos, yaw, 80, terrain, turns) : yaw + turns[0]!;
    this.letGo(
      actor,
      heading,
      Math.max(mount.runPace, moving ? this.pace(actor) * 1.25 : 0),
      gently && !moving ? 0.2 : 0,
      gently ? 1.1 : 0.36,
      gently ? 0.4 : 0,
    );
    this.phase = "down";
    this.down = { from: this.now, seconds: gently ? DOWN_SECONDS : QUICK_SECONDS, quick: !gently };
    if (this.parts.still() || !this.posture) this.stand();
  }

  fights(actor: RideActor): void {
    if (this.phase === "sit" && this.known && isBusy(actor.view)) {
      this.ignore = this.animal?.mount.template ?? 0;
      this.getOff(actor, false);
    }
  }

  before(actor: RideActor): AnimOverride | null {
    this.posture?.release();
    this.fights(actor);
    const { now, phase, play } = this;
    if (phase === "wild" && play) {
      const { wild, leap, fling } = play;
      if (fling) return { anim: "jump", animSeq: this.clip.seq, animStartMs: this.clip.start };
      if (wild.rider === false || !this.animal) return null;
      const since = leap && !Number.isNaN(leap.start) ? now - leap.start : 1 / 0;
      return leap && since < leap.ms
        ? {
            anim: "jump",
            animSeq: since < leap.ms * 0.4 ? JUMP_UP : JUMP_AIR,
            animStartMs: since < leap.ms * 0.4 ? leap.start : leap.start + leap.ms * 0.4,
          }
        : { anim: "idle", animSeq: IDLE_SEQ, animStartMs: 0 };
    }
    if (phase === "sit") return { anim: "idle", animSeq: IDLE_SEQ, animStartMs: 0 };
    if (phase === "down") {
      const { from, seconds, quick } = this.down;
      const lands = from + seconds * 1e3 - LAND_MS;
      return quick || !isStill(actor.view)
        ? null
        : { anim: "jump", animSeq: now < lands ? JUMP_AIR : JUMP_LAND, animStartMs: now < lands ? from : lands };
    }
    if (phase !== "call" || this.parts.still()) return null;
    const leaps = this.end - this.jump * 1e3;
    if (now < leaps || !this.animal) return { anim: "emote", animSeq: CALL_EMOTE, animStartMs: this.start };
    const flies = leaps + Math.min(JUMP_RISE_MS, this.jump * 400);
    return now < flies ? { anim: "jump", animSeq: JUMP_UP, animStartMs: leaps } : { anim: "jump", animSeq: JUMP_AIR, animStartMs: flies };
  }

  after(actor: RideActor, dt: number): void {
    const { animal, phase, now } = this;
    actor.lift = actor.rise = actor.hop = 0;
    if (phase === "foot") return;
    if ((phase === "call" && this.flown > 0) || (phase === "wild" && animal)) this.ready(actor);
    const { posture, seat } = this;
    const flown = this.flown;
    actor.lift = phase === "down" && this.down.quick ? 0 : 10;
    if (!posture || !seat) return;
    const view = actor.view;
    seat.arc = seat.fore = seat.sway = seat.loose = 0;
    if (phase === "call") {
      if (!animal || flown <= 0) return;
      animal.seat(seat, dt);
      this.flies(seat, flown, this.jump);
      seat.speed = seat.slope = 0;
    } else if (phase === "wild") {
      const { wild, leap, fling } = this.play!;
      if (!animal || fling || wild.rider === false) return;
      const t = leap ? Math.min(1, (now - leap.start) / leap.ms) : 1;
      const since = leap && t >= 1 ? (now - leap.start - leap.ms) / 1e3 : 9;
      const bounce = since < 0.8 ? (since / 0.09) * Math.exp(1 - since / 0.09) : 0;
      animal.give = animal.mount.give * bounce;
      animal.seat(seat, dt);
      this.flies(seat, t, (leap?.ms ?? 0) / 1e3);
      seat.speed = 0.25;
      seat.slope = 0;
      seat.sway = wild.sway;
      seat.fore = (wild.fore ?? 0) + bounce * 0.45;
      seat.loose = wild.loose;
    } else if (phase === "sit") {
      if (!animal) return;
      const { mount } = animal;
      const since = (now - this.landed) / 1e3;
      const bounce = since < 0.8 ? (since / 0.09) * Math.exp(1 - since / 0.09) : 0;
      const settle = Math.exp(-since / 0.05);
      animal.give = mount.give * bounce;
      animal.stand(
        actor.group,
        since < 0.4 ? tmpVec.copy(this.off.at).multiplyScalar(settle) : ZERO,
        since < 0.4 ? tmpTurn.copy(IDENTITY).slerp(this.off.turned, settle) : IDENTITY,
      );
      const gait = gaitOf(view, mount);
      animal.go(gait, gait === "idle" ? 0 : paceOf(view.moveSpeed), dt, 0.612);
      this.speed = approach(this.speed, gait === "run" || gait === "jump" ? 1 : gait === "walk" ? 0.12 : 0, dt, SPEED_TAU);
      animal.seat(seat, dt);
      seat.place = seat.legs = seat.trunk = seat.arms = 1;
      seat.speed = this.speed;
      seat.slope = this.lie.pitch;
      seat.fore = bounce * 0.45;
      seat.at.y -= bounce * 0.035;
    } else {
      const { from, seconds, quick } = this.down;
      const t = (now - from) / 1e3 / seconds;
      if (t >= 1) {
        posture.release();
        if (quick || !isStill(actor.view) || now > from + seconds * 1e3 + 350) {
          this.phase = "foot";
          this.stand();
          actor.lift = 0;
        }
        return;
      }
      seat.place = 1 - t;
      seat.arc = quick ? 0 : ((GRAVITY * seconds ** 2) / 8) * 4 * t * (1 - t);
      seat.trunk = 1 - smoothstep(t / 0.8);
      seat.arms = 1 - smoothstep(t / 0.5);
      seat.legs = 1 - smoothstep((t - (quick ? 0 : 0.5)) / (quick ? 0.8 : 0.45));
      seat.slope = this.lie.pitch * (1 - t);
    }
    posture.apply(seat);
    actor.rise = Math.max(0, seat.at.y - SEAT_HEIGHT) * smoothstep(seat.place) * 25;
    if (phase === "sit") actor.rise = this.level(actor.rise, dt);
    actor.hop = seat.arc * 25;
  }

  flies(seat: Seat, t: number, seconds: number): void {
    seat.place = t;
    seat.arc = ((GRAVITY * seconds ** 2) / 8) * 4 * t * (1 - t);
    seat.legs = smoothstep((t - 0.1) / 0.55);
    seat.trunk = smoothstep((t - 0.35) / 0.65);
    seat.arms = smoothstep((t - 0.55) / 0.45);
  }

  level(rise: number, dt: number): number {
    return (this.calm = this.calm === 0 || this.now - this.landed < 30 ? rise : approach(this.calm, rise, dt, 0.6));
  }

  shadow(actor: RideActor, shadows: RideShadows, alpha: number, extra: unknown): boolean {
    const { animal, loose } = this;
    if (this.phase === "wild" && this.play && animal) {
      const { x, y, yaw, rider } = this.play.wild;
      castShadow(animal, { x: actor.pos.x + x, y: actor.pos.y + y, z: actor.pos.z }, yaw, shadows, alpha, extra);
      return rider !== false && !this.play.fling;
    }
    if (animal && loose) castShadow(animal, loose.at, loose.lie.yaw, shadows, alpha, extra);
    if (this.phase !== "sit" || !animal) return false;
    castShadow(animal, actor.pos, this.lie.yaw, shadows, alpha, extra);
    return true;
  }

  heard<T extends RideView>(view: T, kindOf: (mount: Mount) => number): T {
    const { now, phase } = this;
    const mount = this.animal?.mount ?? MOUNTS.get(this.wanted);
    if (!mount || phase === "foot" || phase === "wild") return view;
    if (phase === "call")
      return this.parts.still()
        ? view
        : this.seenAt && now > this.start + 350
          ? this.as(view, kindOf(mount), "jump", RIDE_SOUND_SEQ.comes, this.seenAt)
          : this.as(view, 0, "emote", CALL_SOUND_EMOTE, this.start);
    if (phase === "down")
      return this.down.quick || !isStill(view)
        ? view
        : this.as(view, kindOf(mount), "jump", RIDE_SOUND_SEQ.goes, this.down.from);
    if (now < this.landed + 450) return this.as(view, kindOf(mount), "jump", RIDE_SOUND_SEQ.lands, this.landed);
    const gait = gaitOf(view, mount);
    return this.as(
      view,
      kindOf(mount),
      gait,
      gait === "walk" ? mount.walk : gait === "run" ? mount.run : gait === "jump" ? 0 : mount.idle,
      view.animStartMs,
    );
  }

  as<T extends RideView>(view: T, form: number, anim: string, seq: number, start: number): T {
    if (!(this.sounds && Object.getPrototypeOf(this.sounds) === view)) this.sounds = Object.create(view) as T;
    const value = (v: unknown): PropertyDescriptor => ({ value: v, configurable: true });
    Object.defineProperties(this.sounds, {
      form: value(form),
      animSeq: value(seq),
      anim: value(anim),
      animStartMs: value(start),
      animRate: value(1),
    });
    return this.sounds as T;
  }

  dispose(actor: RideActor): void {
    this.stand();
    actor.lift = actor.rise = actor.hop = 0;
  }
}

let wishSerial = 0;

export const RIDE_SOUND_SEQ = { comes: 9001, lands: 9002, goes: 9003 };

export function castShadow(
  { mount, shown }: { mount: Mount; shown: number },
  at: Point3,
  yaw: number,
  shadows: RideShadows,
  alpha: number,
  extra: unknown,
): void {
  if (shown < 0.05) return;
  const [hx, hy] = headingVector(yaw);
  for (const blot of mount.blots) shadows.shadow(at.x + hx * blot * 25, at.y + hy * blot * 25, at.z, mount.blot * 25, alpha * 0.72 * shown, extra);
}
