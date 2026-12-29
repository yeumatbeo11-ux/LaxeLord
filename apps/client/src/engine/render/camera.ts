import { FloorProbe } from "./floor.js";
import type { Ground, Solids, Vec3 } from "../types.js";

export const CAMERA = {
  lookAtHeight: 30,
  pitch: 0.3374,
  yaw: -3.14,
  minDistance: 30,
  startDistance: 250,
  extraDistance: 10,
  flyInDistance: 750,
  notch: 30,
  snap: 10,
  sensitivity: 3,
  groundFactor: 0.025,
  groundClearance: 5,
  maxDistance: 400,
  zoomTime: 0.1,
  flyInTime: 0.55,
  followTime: 0.15,
  flyInTurn: 0.6,
  pullInTime: 0.2,
  letGoTime: 0.7,
  holdTime: 0.25,
  climb: 2.5,
  wallClearance: 14,
  closest: 16,
  comfort: 120,
  moveTime: 0.45,
  above: 160,
  chooseTime: 0.15,
  behind: 0.25,
  over: 1.1,
  overEdge: 9,
  overHigh: 11,
  fadeFrom: 78,
  fadeTo: 25,
  faintest: 0.15,
};

const FLY_IN_SPIN = CAMERA.flyInTurn * CAMERA.flyInTime * Math.log((CAMERA.flyInDistance - CAMERA.startDistance) / CAMERA.snap);
const ENTRY_PITCH = 0.52;
const MAX_PITCH = Math.PI / 2;
const MIN_PITCH = -1.2;
const JUMP_FAR = 300;

interface Smooth {
  now: number;
  speed: number;
  goal: number;
}

type Ray = [number, number, number];

export class Orbiter {
  yaw = CAMERA.yaw;
  pitch = CAMERA.pitch;
  distance = CAMERA.startDistance;
  target = CAMERA.startDistance;
  flying = false;
  turning = false;
  lookAt: Vec3 = { x: 0, y: 0, z: 0 };
  position: Vec3 = { x: 0, y: 0, z: 0 };
  speed: Vec3 = { x: 0, y: 0, z: 0 };
  placed = false;
  length = 0;
  room = Infinity;
  roomSpeed = 0;
  held = false;
  freeFor = 0;
  aside: Smooth = { now: 0, speed: 0, goal: 0 };
  lift: Smooth = { now: 0, speed: 0, goal: 0 };
  rise: Smooth = { now: 0, speed: 0, goal: 0 };
  floor = new FloorProbe(() => 0, 1);
  next = 0;
  nextFor = 0;
  probe: Vec3 = { x: 0, y: 0, z: 0 };

  get viewYaw(): number {
    return this.yaw + this.aside.now;
  }

  get viewPitch(): number {
    return Math.min(MAX_PITCH, this.pitch + this.lift.now + this.rise.now);
  }

  get figure(): number {
    const { fadeFrom, fadeTo, faintest } = CAMERA;
    const full = this.distance + CAMERA.extraDistance;
    return 1 - (1 - faintest) * smooth((fadeFrom - this.length) / (fadeFrom - fadeTo)) * smooth((full - this.length) / 25);
  }

  reset(flyIn: boolean, yaw?: number, keepPitch = false): void {
    this.yaw = yaw === undefined ? CAMERA.yaw : flyIn ? yaw + FLY_IN_SPIN : yaw;
    if (!keepPitch) {
      this.pitch = yaw === undefined ? CAMERA.pitch : ENTRY_PITCH;
      this.target = CAMERA.startDistance;
    }
    this.distance = flyIn ? CAMERA.flyInDistance : this.target;
    this.flying = this.turning = flyIn;
    this.placed = false;
    this.room = Infinity;
    for (const s of [this.aside, this.lift, this.rise]) s.now = s.speed = s.goal = 0;
  }

  orbit(dx: number, dy: number, w: number, h: number): void {
    this.turning = false;
    this.yaw -= (Math.PI * dx * CAMERA.sensitivity) / Math.max(1, w);
    this.pitch = clamp(this.pitch + (Math.PI * 0.375 * dy * CAMERA.sensitivity) / Math.max(1, h), MIN_PITCH, MAX_PITCH);
  }

  turn(a: number): void {
    this.turning = false;
    this.yaw += a;
  }

  zoom(notches: number): void {
    this.target = clamp(this.target - notches * CAMERA.notch, CAMERA.minDistance, CAMERA.maxDistance);
  }

  update(dt: number, focus: Vec3, ground: Ground | null, solids: Solids | null = null): void {
    const first = !this.placed;
    this.follow(dt, focus);
    this.distance += (this.target - this.distance) * (1 - Math.exp(-dt / (this.flying ? CAMERA.flyInTime : CAMERA.zoomTime)));
    if (Math.abs(this.target - this.distance) < CAMERA.snap) {
      this.distance = this.target;
      this.flying = false;
    }
    if (this.flying && this.turning) this.yaw -= CAMERA.flyInTurn * dt;
    this.length = this.distance + CAMERA.extraDistance;
    if (ground) this.lookOver(ground, first, dt);
    if (solids) {
      this.choosePlace(solids, dt);
      this.stayInside(solids, dt);
    }
    this.place();
    if (ground) this.stayAbove(ground, solids ? CAMERA.climb * dt : Infinity);
  }

  follow(dt: number, focus: Vec3): void {
    const at = this.lookAt;
    const z = focus.z + CAMERA.lookAtHeight;
    if (!this.placed || Math.hypot(focus.x - at.x, focus.y - at.y) > JUMP_FAR) {
      this.placed = true;
      at.x = focus.x;
      at.y = focus.y;
      at.z = z;
      this.speed.x = this.speed.y = this.speed.z = 0;
      return;
    }
    this.spring(`x`, focus.x, dt);
    this.spring(`y`, focus.y, dt);
    this.spring(`z`, z, dt);
    const dx = at.x - focus.x;
    const dy = at.y - focus.y;
    const dz = at.z - z;
    const k = (CAMERA.behind * this.length) / Math.hypot(dx, dy, dz);
    if (k < 1) {
      at.x = focus.x + dx * k;
      at.y = focus.y + dy * k;
      at.z = z + dz * k;
    }
  }

  spring(axis: keyof Vec3, goal: number, dt: number): void {
    const omega = 2 / CAMERA.followTime;
    const decay = Math.exp(-omega * dt);
    const off = this.lookAt[axis] - goal;
    const t = (this.speed[axis] + omega * off) * dt;
    this.speed[axis] = (this.speed[axis] - omega * t) * decay;
    this.lookAt[axis] = goal + (off + t) * decay;
  }

  free(solids: Solids, yaw: number, pitch: number, rays: Ray[]): number {
    const full = this.distance + CAMERA.extraDistance;
    const at = this.lookAt;
    const probe = this.probe;
    let room = full;
    for (const [dy, dp, weight] of rays) {
      const p = Math.min(this.pitch + this.rise.now + pitch + dp, MAX_PITCH);
      const flat = full * Math.cos(p);
      const y = this.yaw + yaw + dy;
      probe.x = at.x - flat * Math.cos(y);
      probe.y = at.y - flat * Math.sin(y);
      probe.z = at.z + full * Math.sin(p);
      const hit = solids.clear(at, probe);
      if (hit < 1) room = Math.min(room, full - (full - Math.max(CAMERA.closest, hit * full - CAMERA.wallClearance)) * weight);
    }
    return room;
  }

  choosePlace(solids: Solids, dt: number): void {
    const want = Math.min(CAMERA.comfort, this.distance + CAMERA.extraDistance);
    const fresh = this.room === Infinity;
    const now = PLACES.findIndex(([a, l]) => a === this.aside.goal && l === this.lift.goal);
    let best = 0;
    if (this.free(solids, 0, 0, WIDE_RAYS) < want) {
      let score = -Infinity;
      PLACES.forEach(([a, l, cost], i) => {
        if (this.pitch + l > HIGH_PITCH && l > 0) return;
        const s = Math.min(want, this.free(solids, a, l, NARROW_RAYS)) - cost + (i === now ? 15 : 0);
        if (s > score) {
          score = s;
          best = i;
        }
      });
    }
    this.nextFor = best === this.next ? this.nextFor + dt : 0;
    this.next = best;
    if (best !== now && (fresh || this.nextFor >= (best === 0 ? CAMERA.holdTime : CAMERA.chooseTime))) {
      [this.aside.goal, this.lift.goal] = PLACES[best]!;
    }
    for (const s of [this.aside, this.lift]) {
      if (fresh) {
        s.now = s.goal;
        s.speed = 0;
      }
      ease(s, dt);
    }
  }

  lookOver(ground: Ground, first: boolean, dt: number): void {
    const at = this.lookAt;
    const pitch = this.pitch + this.lift.now;
    const reach = (this.distance + CAMERA.extraDistance) * Math.cos(pitch);
    const step = Math.max(5, reach / 48);
    const cx = -Math.cos(this.viewYaw);
    const cy = -Math.sin(this.viewYaw);
    const probe = this.floor.begin(ground, at.z - CAMERA.lookAtHeight, step);
    let need = pitch;
    const base = at.z - CAMERA.lookAtHeight;
    for (let d = step; d < reach; d += step) {
      const h = probe.next(at.x + cx * d, at.y + cy * d);
      if (h !== null) need = Math.max(need, Math.atan2(h + CAMERA.overEdge + CAMERA.overHigh * clamp((h - base) / 25, 0, 1) - at.z, d));
    }
    const rise = Math.min(CAMERA.over, need) - pitch;
    this.rise.goal = rise < 0.02 ? 0 : rise;
    if (first) {
      this.rise.now = this.rise.goal;
      this.rise.speed = 0;
    }
    ease(this.rise, dt);
  }

  stayInside(solids: Solids, dt: number): void {
    const full = this.distance + CAMERA.extraDistance;
    const cap = full - Math.max(0, full - CAMERA.above) * smooth(this.lift.now / 0.5);
    const free = Math.min(cap, this.free(solids, this.aside.now, this.lift.now, WIDE_RAYS));
    if (this.room === Infinity) {
      this.room = free;
      this.held = free < full;
      this.roomSpeed = 0;
    }
    this.held ||= free < full;
    if (this.room > full || !this.held) {
      this.room = full;
      this.roomSpeed = 0;
    }
    if (this.held) {
      this.freeFor = free > this.room + 1 ? this.freeFor + dt : 0;
      if (free > this.room && this.freeFor > 0 && this.freeFor < CAMERA.holdTime) this.roomSpeed = 0;
      else {
        const omega = 2 / (free < this.room ? CAMERA.pullInTime : CAMERA.letGoTime);
        const decay = Math.exp(-omega * dt);
        const off = this.room - free;
        const t = (this.roomSpeed + omega * off) * dt;
        this.roomSpeed = (this.roomSpeed - omega * t) * decay;
        this.room = Math.min(full, free + (off + t) * decay);
      }
      if (free === full && full - this.room < 0.5) this.held = false;
      this.length = this.room;
    }
  }

  place(): void {
    const length = this.length;
    const flat = length * Math.cos(this.viewPitch);
    this.position.x = this.lookAt.x - flat * Math.cos(this.viewYaw);
    this.position.y = this.lookAt.y - flat * Math.sin(this.viewYaw);
    this.position.z = this.lookAt.z + length * Math.sin(this.viewPitch);
  }

  stayAbove(ground: Ground, climb: number): void {
    const length = this.length;
    const most = Math.max(this.pitch, Math.min(MAX_PITCH, this.pitch + climb));
    let floor = ground(this.position.x, this.position.y);
    if (this.position.z >= floor + length * CAMERA.groundFactor) return;
    for (let i = 0; i < 8; i++) {
      const sin = (floor + Math.max(CAMERA.groundClearance, length * CAMERA.groundFactor) - this.lookAt.z) / length;
      this.pitch = Math.min(most, Math.max(this.pitch, Math.asin(clamp(sin, -1, 1)) - this.lift.now - this.rise.now));
      this.place();
      floor = ground(this.position.x, this.position.y);
      if (this.position.z >= floor + length * CAMERA.groundFactor) return;
    }
  }
}

const WIDE_RAYS: Ray[] = [
  [0, 0, 1],
  [-0.07, 0, 0.9],
  [0.07, 0, 0.9],
  [0, 0.07, 0.9],
  [-0.2, 0, 0.35],
  [0.2, 0, 0.35],
];
const NARROW_RAYS: Ray[] = [
  [0, 0, 1],
  [-0.1, 0, 0.9],
  [0.1, 0, 0.9],
];

function ease(s: Smooth, dt: number): void {
  const omega = 2 / CAMERA.moveTime;
  const decay = Math.exp(-omega * dt);
  const off = s.now - s.goal;
  const t = (s.speed + omega * off) * dt;
  s.speed = (s.speed - omega * t) * decay;
  s.now = s.goal + (off + t) * decay;
}

const HIGH_PITCH = 1.35;

const PLACES: Ray[] = [0, 0.25, 0.5, 0.75, 1].flatMap((l) =>
  [0, -0.25, 0.25, -0.5, 0.5, -0.8, 0.8].map((a): Ray => [a, l, 15 * l + 25 * l * l + 45 * Math.abs(a)]),
);

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

const smooth = (v: number): number => {
  const t = clamp(v, 0, 1);
  return t * t * (3 - 2 * t);
};
