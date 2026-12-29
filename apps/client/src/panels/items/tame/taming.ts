import type { Mount } from "../../../data/mounts.js";
import { MOUNTS } from "../../../data/mounts.js";
import { headingVector } from "../../../fx/ride-path.js";
import { setTaming } from "../../../fx/taming-state.js";
import { UI_SOUNDS } from "../../../fx/ui-sounds.js";
import { facingToYaw, wrapAngle } from "../../../game/coords.js";
import { rideState } from "../../../game/rides.js";
import { keyBindings } from "../../../input/bindings.js";
import { encodeTameInput, parseTameFrame, toCourse, type TameBeginMsg, type TameEndMsg, type TameResult } from "./frames.js";
import { freeRoom, lookSide, poseAt, swayOf, tameSounds, type TamePose } from "./pose.js";
import { autoLean, TameRide, type TameCourse } from "./sim.js";
import type { TameView } from "./view.js";

export interface TameWorld {
  me(): number;
  at(id: number): { x: number; y: number; facing: number; moves: boolean } | null;
  face(id: number, yaw: number): void;
  view(): number;
  shine(id: number, amount: number): void;
  send(body: Uint8Array): void;
  sound(id: number): void;
  halt(): void;
  still(): boolean;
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
  fore: number;
  loose: number;
  shown?: number;
}

export interface Fling {
  x: number;
  y: number;
  up: number;
  yaw: number;
  spin: number;
  clip: number;
}

interface TameRides {
  now: {
    wild(id: number, wild: WildPose | null): void;
    leap(id: number, ms: number): void;
    fling(id: number, fling: Fling): void;
    mountOf(id: number): number;
    keep(id: number): void;
  } | null;
  hide: ((id: number) => boolean) | null;
}
const rides = rideState as unknown as TameRides;

interface TameOver {
  result: TameResult;
  side: number;
  at: number;
  pose: TamePose;
  sway: number;
}

type Draw = (pose: TamePose, sway: number, loose: number, extra?: { shown?: number }) => void;

const APPROACH_MS = 1250;
const NOTICE_MS = 1450;
const SLEEP_MAX_MS = 1500;
const SLEEP_GAP_MS = 120;
const SEND_MS = 200;
const TELL_WAIT_MS = 8e3;
const KEEP_KEYS_MS = 600;
const THROWN_SECONDS = 1;
const TAMED_SECONDS = 2.3;
const HOP_SECONDS = 0.5;
const LOOK_SECONDS = 0.35;
const TAMED_TURN = 1.05;
const STAND_CLIP = 1;
const FLUNG_CLIP = 37;
const HOP_CLIP = 38;
const FALLEN_CLIP = 3072;
const RISE_CLIP = 3073;
const THUD_SOUND = 11001;

export const smooth = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export class TameAttempt {
  msg: TameBeginMsg;
  ride: TameRide;
  free: number;
  own: boolean;
  course: TameCourse;
  mount: Mount | undefined;
  begun: number;
  yaw: number;
  from: { left: number; front: number; yaw: number };
  before = 0;
  slept = 0;
  drawn = NaN;
  leapt = false;
  changes: [number, number][] = [];
  side = 0;
  sent = 0;
  sentAt = 0;
  over: TameOver | null = null;
  keeps = false;
  faced = NaN;
  hops = false;
  waited = 0;
  said = false;
  told = false;
  noticed = false;
  landed = false;
  sounds: [number, number][];
  heard = 0;

  constructor(msg: TameBeginMsg, now: number, own: boolean, world: TameWorld) {
    this.msg = msg;
    this.own = own;
    this.course = toCourse(msg);
    this.ride = new TameRide(this.course);
    this.free = freeRoom(msg.room);
    this.mount = MOUNTS.get(msg.mount);
    this.begun = now - msg.at;
    this.yaw = world.view();
    const who = world.at(msg.who);
    const spot = (msg.object ? world.at(msg.object) : null) ?? { x: msg.x, y: msg.y, facing: NaN };
    const [fx, fy] = headingVector(this.yaw);
    const [lx, ly] = headingVector(this.yaw + Math.PI / 2);
    const dx = (spot.x - (who?.x ?? spot.x)) / 25;
    const dy = (spot.y - (who?.y ?? spot.y)) / 25;
    const near = Math.hypot(dx, dy) > 12 ? 0 : 1;
    this.from = {
      left: (dx * lx + dy * ly) * near,
      front: (dx * fx + dy * fy) * near,
      yaw: Number.isNaN(spot.facing) ? 0 : wrapAngle(facingToYaw(spot.facing) - this.yaw),
    };
    this.sounds = this.mount ? tameSounds(this.course, this.mount, THUD_SOUND) : [];
  }

  tick(now: number): number {
    return (now - this.begun - this.msg.lead) / 20;
  }

  *hear(tick: number): Generator<number> {
    while (this.heard < this.sounds.length && this.sounds[this.heard]![0] <= tick) {
      const [at, sound] = this.sounds[this.heard++]!;
      if (tick - at < 10) yield sound;
    }
  }
}

export class Taming {
  world: TameWorld;
  view: TameView;
  all = new Map<number, TameAttempt>();
  keys = new Map<string, number>();
  old = new Set<string>();

  constructor(world: TameWorld, view: TameView) {
    this.world = world;
    this.view = view;
  }

  get mine(): TameAttempt | undefined {
    return this.all.get(this.world.me());
  }

  get playing(): boolean {
    const mine = this.mine;
    return !!mine && !mine.over;
  }

  receive(body: Uint8Array, now: number): void {
    const msg = parseTameFrame(body);
    if (msg?.t === "begin") this.begin(msg, now);
    else if (msg?.t === "end") {
      const attempt = this.all.get(msg.who);
      if (attempt?.msg.attempt === msg.attempt) this.end(attempt, msg, now);
    }
  }

  begin(msg: TameBeginMsg, now: number): void {
    if (msg.at > msg.lead + 2e4) return;
    const own = msg.who === this.world.me();
    const attempt = new TameAttempt(msg, now, own, this.world);
    this.all.set(msg.who, attempt);
    if (own) {
      this.world.halt();
      this.keys.clear();
      this.view.begin(msg.mount);
      setTaming(true);
    }
  }

  end(attempt: TameAttempt, msg: TameEndMsg, now: number): void {
    this.finish(attempt, msg.result, msg.side, now);
    if (attempt.over) attempt.over.result = msg.result;
    if (attempt.own && !attempt.said) {
      attempt.said = true;
      this.view.over();
      this.tell(attempt, now);
    }
  }

  tell(attempt: TameAttempt, now: number): void {
    const { view, world } = this;
    const over = attempt.over!;
    if (!attempt.said || attempt.told || (over.result === "thrown" && now - over.at < THROWN_SECONDS * 1e3)) return;
    attempt.told = true;
    if (over.result === "tamed") {
      view.say("tamed");
      world.sound(UI_SOUNDS.quest);
    } else if (over.result === "thrown") {
      view.say("thrown", "gone");
      world.sound(UI_SOUNDS.lost);
    } else {
      view.say(over.result);
      world.sound(UI_SOUNDS.error);
    }
  }

  finish(attempt: TameAttempt, result: TameResult, side: number, now: number): void {
    if (attempt.over) return;
    const tick = Math.max(0, attempt.tick(now));
    attempt.over = { result, side, at: now, pose: this.poseOf(attempt, tick), sway: swayOf(attempt.ride.x) };
    if (attempt.own) attempt.side = 0;
    if (attempt.own && result === "thrown" && attempt.mount) this.world.sound(attempt.mount.voice.land);
  }

  takes(code: string, repeat: boolean, now: number): boolean {
    const { mine } = this;
    if ((mine && !mine.keeps) || (repeat && this.old.has(code))) return true;
    this.old.delete(code);
    if (!mine || !leanOfKey(code) || now - mine.over!.at > KEEP_KEYS_MS) return false;
    this.old.add(code);
    return true;
  }

  key(code: string, side: number, down: boolean): void {
    this.keys.delete(code);
    if (down && side) this.keys.set(code, side);
    if (!down) this.old.delete(code);
  }

  letGo(): void {
    this.keys.clear();
    this.old.clear();
    this.view.letGo();
  }

  get held(): number {
    return [...this.keys.values()].at(-1) ?? this.view.pressed;
  }

  frame(now: number): void {
    for (const [id, attempt] of this.all) {
      if (!Number.isNaN(attempt.drawn) && !attempt.over && attempt.own && now - attempt.drawn > SLEEP_GAP_MS) {
        const slept = Math.min(now - attempt.drawn - 17, SLEEP_MAX_MS - attempt.slept);
        attempt.slept += slept;
        attempt.begun += slept;
      }
      if (!attempt.over && now - attempt.begun > APPROACH_MS)
        attempt.yaw +=
          wrapAngle(this.world.view() - attempt.yaw) * (1 - Math.exp(-(now - attempt.drawn) / 1e3 / LOOK_SECONDS));
      attempt.drawn = now;
      this.play(attempt, now);
      if (attempt.own && attempt.over) this.tell(attempt, now);
      if (!(this.draw(id, attempt, now) || (attempt.own && !attempt.told && now - attempt.over!.at < TELL_WAIT_MS))) {
        this.all.delete(id);
        rides.now?.wild(id, null);
        if (attempt.own) {
          this.view.hide();
          setTaming(false);
        }
      }
    }
  }

  play(attempt: TameAttempt, now: number): void {
    const { ride } = attempt;
    const tick = Math.floor(attempt.tick(now));
    if (attempt.over) return;
    while (ride.tick < tick && !ride.over) {
      const side = attempt.own ? this.held : autoLean(ride);
      if (side !== attempt.side) {
        attempt.side = side;
        attempt.changes.push([ride.tick, side]);
      }
      attempt.before = ride.x;
      ride.step(side);
    }
    if (attempt.own) {
      for (const sound of attempt.hear(tick)) this.world.sound(sound);
      if (ride.tick > attempt.sent && (ride.over || now - attempt.sentAt >= SEND_MS)) {
        this.world.send(encodeTameInput(attempt.msg.attempt, ride.tick, attempt.changes));
        attempt.changes = [];
        attempt.sent = ride.tick;
        attempt.sentAt = now;
      }
      const sway = lerp(attempt.before, ride.x, Math.min(1, Math.max(0, attempt.tick(now) - ride.tick)));
      this.view.show(
        sway,
        tick < 0 ? this.held : attempt.side,
        lookSide(attempt.course, tick),
        Math.min(1, ride.calm / attempt.course.full),
        ride.grip / attempt.course.grip,
      );
      if (ride.over) this.finish(attempt, ride.tamed ? "tamed" : "thrown", ride.thrown, now);
    }
  }

  poseOf(attempt: TameAttempt, tick: number): TamePose {
    return poseAt(attempt.course, tick, attempt.free, this.world.still(), attempt.mount ?? MOUNTS.values().next().value!);
  }

  draw(id: number, attempt: TameAttempt, now: number): boolean {
    const { mount, over, yaw, ride } = attempt;
    const since = now - attempt.begun;
    const riders = rides.now;
    const show: Draw = (pose, sway, loose, extra = {}) => {
      const [fx, fy] = headingVector(yaw);
      const [lx, ly] = headingVector(yaw + Math.PI / 2);
      if (mount)
        riders?.wild(id, {
          mount: mount.template,
          x: (pose.front * fx + pose.left * lx) * 25,
          y: (pose.front * fy + pose.left * ly) * 25,
          yaw: yaw + pose.yaw,
          up: pose.up,
          pitch: pose.pitch,
          roll: pose.roll,
          clip: pose.clip,
          at: pose.at,
          blend: pose.blend,
          head: pose.head,
          sway,
          fore: pose.fore,
          loose,
          ...extra,
        });
    };
    if (!mount) return !over || now - over.at < 2500;
    if (over)
      return over.result === "tamed"
        ? this.tamed(attempt, mount, now, show)
        : over.result === "thrown"
          ? this.thrown(attempt, mount, now, show)
          : this.away(attempt, mount, now, show);
    const tick = attempt.tick(now);
    if (since < APPROACH_MS) {
      const { from } = attempt;
      const far = Math.hypot(from.left, from.front);
      const t = smooth(since / APPROACH_MS);
      const runs = far > 2.4;
      const pose = this.poseOf(attempt, 0);
      const toward = Math.atan2(from.left, from.front) + Math.PI;
      const settle = smooth((since - APPROACH_MS * 0.68) / (APPROACH_MS * 0.3));
      pose.left = from.left * (1 - t);
      pose.front = from.front * (1 - t);
      pose.yaw =
        far < 0.5
          ? from.yaw * (1 - t)
          : wrapAngle(from.yaw + wrapAngle(toward - from.yaw) * smooth(since / 260)) * (1 - settle);
      pose.clip = far < 0.5 ? mount.idle : runs ? mount.run : mount.walk;
      pose.at = (since / 1e3 / (runs ? mount.runLength : mount.walkLength)) % 1;
      show(pose, 0, 0);
      if (!attempt.leapt && since >= 630) {
        attempt.leapt = true;
        riders?.leap(id, APPROACH_MS - since);
      }
      return true;
    }
    const pose = this.poseOf(attempt, Math.max(0, tick));
    const startle = Math.max(0, (since - NOTICE_MS) / 650);
    if (startle > 0 && startle < 1) {
      pose.pitch += 0.2 * Math.sin(Math.PI * startle);
      pose.head += 0.5 * Math.sin(2 * Math.PI * startle);
    }
    if (attempt.own && !attempt.noticed && since >= NOTICE_MS) {
      attempt.noticed = true;
      if (tick < 0) this.world.sound(mount.voice.land);
    }
    const sway = lerp(attempt.before, ride.x, Math.min(1, Math.max(0, tick - ride.tick)));
    const hanging = Math.abs(sway) >= 98e4 ? 1 - ride.grip / attempt.course.grip : 0;
    show(pose, swayOf(sway), hanging > 0 ? 0.15 + 0.5 * hanging : 0);
    return true;
  }

  thrown(attempt: TameAttempt, mount: Mount, now: number, show: Draw): boolean {
    const over = attempt.over!;
    const t = (now - over.at) / 1e3;
    const { pose } = over;
    const still = this.world.still();
    const run = Math.max(0, t - 0.1);
    const fade = smooth((t - 0.7) / 0.9);
    const side = over.side || 1;
    if (t >= 2.85) return false;
    show(
      {
        ...pose,
        up: Math.max(0, pose.up - 6 * t * t),
        pitch: pose.pitch * (1 - smooth(t / 0.25)),
        roll: 0,
        head: 0,
        front: pose.front + 3.4 * run * run + 2 * run,
        left: pose.left + side * run * 1.1,
        yaw: pose.yaw * (1 - smooth(t / 0.4)) + side * 0.4 * smooth(t / 0.4),
        clip: mount.run,
        at: (t / mount.runLength) % 1,
        blend: 0.1,
        fore: 0,
      },
      over.sway,
      1,
      { shown: 1 - fade },
    );
    const flight = Math.min(1, t / THROWN_SECONDS);
    const [fx, fy] = headingVector(attempt.yaw);
    const [lx, ly] = headingVector(attempt.yaw + Math.PI / 2);
    const left = pose.left * (1 - flight) - side * 0.7 * Math.sin(Math.PI * flight);
    const front = pose.front * (1 - flight);
    const facing = this.world.at(attempt.msg.who)?.facing;
    const turn =
      facing === void 0
        ? attempt.yaw
        : attempt.yaw + wrapAngle(facingToYaw(facing) - attempt.yaw) * smooth((t - 0.3) / 0.7);
    const lift = 0.3 + pose.up;
    rides.now?.fling(attempt.msg.who, {
      x: (front * fx + left * lx) * 25,
      y: (front * fy + left * ly) * 25,
      up: t < THROWN_SECONDS ? lift + (6 - lift) * t - 6 * t * t : 0,
      yaw: turn,
      spin: still ? 0 : -2 * Math.PI * smooth(flight),
      clip: t < THROWN_SECONDS * 0.94 ? FLUNG_CLIP : t < 1.95 ? FALLEN_CLIP : RISE_CLIP,
    });
    if (attempt.own && t >= THROWN_SECONDS && !attempt.landed) {
      attempt.landed = true;
      this.world.sound(THUD_SOUND);
    }
    return true;
  }

  sits({ msg }: TameAttempt): boolean {
    return rides.now?.mountOf(msg.who) === msg.mount && !rides.hide?.(msg.who);
  }

  tamed(attempt: TameAttempt, mount: Mount, now: number, show: Draw): boolean {
    const over = attempt.over!;
    const { who } = attempt.msg;
    const sits = this.sits(attempt);
    const at = this.world.at(who);
    const wait =
      attempt.own && !attempt.said
        ? Math.min(TELL_WAIT_MS - attempt.waited, Math.max(0, now - over.at - TAMED_SECONDS * 1e3))
        : 0;
    attempt.waited += wait;
    over.at += wait;
    const t = (now - over.at) / 1e3;
    const { pose } = over;
    const fade = 1 - smooth(t / 0.45);
    const bow = smooth((t - 0.4) / 0.6) * (1 - smooth((t - TAMED_SECONDS + 0.45) / 0.4));
    const after = t - TAMED_SECONDS;
    if (after >= 1.5) return false;
    if (attempt.keeps) {
      if (after >= 0 || !sits || !at || at.moves || Math.abs(wrapAngle(at.facing - attempt.faced)) > 0.01) return false;
    } else if (sits && !attempt.hops && ((attempt.keeps = true), attempt.own)) {
      this.view.hide();
      for (const code of this.keys.keys()) this.old.add(code);
    }
    const walk = Math.max(0, after - 0.25);
    const shown: TamePose = {
      left: pose.left * fade + 1.6 * walk * Math.sin(TAMED_TURN),
      front: pose.front * fade + 1.6 * walk * Math.cos(TAMED_TURN),
      up: pose.up * fade,
      yaw: wrapAngle(pose.yaw) * fade + TAMED_TURN * smooth(t / 0.9),
      pitch: pose.pitch * fade - 0.26 * bow,
      roll: pose.roll * fade,
      head: pose.head * fade,
      clip: walk > 0 ? mount.walk : mount.idle,
      at: walk > 0 ? (walk / mount.walkLength) % 1 : (t / 1.3333) % 1,
      blend: 0.25,
      fore: pose.fore * fade + 0.5 * bow,
    };
    show(shown, over.sway * fade, 0, { shown: 1 - smooth((after - 0.5) / 0.9) });
    if (attempt.keeps) {
      rides.now!.keep(who);
      this.world.face(who, (attempt.faced = wrapAngle(attempt.yaw + shown.yaw - Math.PI / 2)));
    }
    this.world.shine(who, t < 0.9 ? 0.55 * Math.sin((Math.PI * t) / 0.9) : 0);
    if (attempt.own && t >= 0.5 && !attempt.landed) {
      attempt.landed = true;
      this.world.sound(mount.voice.idle[0]!);
    }
    if (after >= 0 && !attempt.keeps && !wait) {
      attempt.hops = true;
      const hop = Math.min(1, after / HOP_SECONDS);
      const facing = at?.facing;
      const turn = attempt.yaw + TAMED_TURN;
      const yaw = facing === void 0 ? turn : turn + wrapAngle(facingToYaw(facing) - turn) * smooth(hop);
      rides.now?.fling(who, {
        x: 0,
        y: 0,
        up: 0.3 * (1 - hop) + 1.8 * hop * (1 - hop),
        yaw,
        spin: 0,
        clip: hop < 0.9 ? FLUNG_CLIP : after < 0.8 ? HOP_CLIP : STAND_CLIP,
      });
    }
    return true;
  }

  away(attempt: TameAttempt, mount: Mount, now: number, show: Draw): boolean {
    const over = attempt.over!;
    const t = (now - over.at) / 1e3;
    if (t >= 2.6) return false;
    if (t < 0.6) show({ ...over.pose, clip: mount.idle, blend: 0.2 }, over.sway, 0, { shown: 1 - smooth(t / 0.6) });
    else rides.now?.wild(attempt.msg.who, null);
    return true;
  }

  clear(): void {
    for (const id of this.all.keys()) rides.now?.wild(id, null);
    this.all.clear();
    this.view.hide();
    setTaming(false);
  }
}

const LEFT_ACTIONS = new Set(["turnLeft", "stepLeft"]);
const RIGHT_ACTIONS = new Set(["turnRight", "stepRight"]);

export function leanOfKey(code: string): -1 | 0 | 1 {
  const action = keyBindings.at(code) ?? "";
  return code === "ArrowLeft" || code === "KeyA" || LEFT_ACTIONS.has(action)
    ? -1
    : code === "ArrowRight" || code === "KeyD" || RIGHT_ACTIONS.has(action)
      ? 1
      : 0;
}
