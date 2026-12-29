/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  CAGE_LIFT,
  CAGE_THROW_MS,
  HOIST_MS,
  axisAngle,
  cageDrop,
  clamp,
  hangingChain,
  lerp3,
  mulQuat,
  quatFromUp,
  rattle,
  rotateByQuat,
  sagPoint,
  slerpQuat,
  smooth01,
  sway,
  type Quat,
  type Vec3,
} from './shapes.js';

export const LINKS = 8;
export const BEATS = ['rattles', 'lands', 'moves', 'knocked', 'thrown', 'crashes'] as const;
export type Beat = (typeof BEATS)[number];
const RIM: [number, number][] = [
  [-1.36, -0.1],
  [-1.36, -0.31],
  [-1.23, -0.31],
  [-1.14, -0.18],
  [-0.97, -0.04],
  [-1.08, 0.04],
];

function rimOffset(angle: number): Vec3 {
  const t = ((((-angle / (Math.PI / 2)) % 1) + 1) % 1) * 6;
  const i = Math.floor(t) % 6;
  const k = t - Math.floor(t);
  const a = RIM[i]!;
  const b = RIM[(i + 1) % 6]!;
  return [a[0] * (1 - k) + b[0] * k, 0, a[1] * (1 - k) + b[1] * k];
}

export const WRECK_SIZE = 0.87;
const LYING_SIZE = 0.72;
const LYING_FLAT = 0.09;
const ON_SIDE = axisAngle([0, 0, 1], -Math.PI / 2);

export function rectDistance(rest: number[], halfLong: number, halfWide: number, x: number, z: number): number {
  const [ax, , az] = rotateByQuat([rest[3]!, rest[4]!, rest[5]!, rest[6]!], [1, 0, 0]);
  const length = Math.hypot(ax, az);
  const dx = x - rest[0]!;
  const dz = z + rest[1]!;
  return Math.hypot(
    Math.max(0, Math.abs(dx * ax + dz * az) / length - halfLong),
    Math.max(0, Math.abs(dx * az - dz * ax) / length - halfWide),
  );
}

export const CATCH_REACH = 3.2;

export interface CagePlace {
  at: Vec3;
  pegAt: Vec3;
  rib: Vec3;
  hangs: number;
  top: number;
  rests: number[][];
  under: number[][];
  light: [number, number, number];
  pegLight: [number, number, number];
  peg: string;
  ground: number[];
  [key: string]: any;
}

export interface CagePose {
  at: Vec3;
  q: Quat;
  size: number;
  flat: number;
  wreck: boolean;
}

export type CageState = 'up' | 'falling' | 'down';

export class Cage {
  n: number;
  place: CagePlace;
  state: CageState = 'up';
  released = -Infinity;
  victim: Vec3 | null = null;
  stood: Vec3;
  turned = 0;
  front: number | null = null;
  rest = 0;
  hitAt = -Infinity;
  hoistedAt = -Infinity;
  before: CagePose | null = null;
  told = new Set<string>();
  nearness = 0;
  home: Vec3;
  hook: Vec3;
  rib: Vec3;
  away: [number, number];
  length: number;
  high: number;
  wide: number;

  constructor(n: number, place: CagePlace, trap: { high: number; wide: number }, pegTop: number) {
    this.n = n;
    this.place = place;
    this.high = trap.high;
    this.wide = trap.wide;
    const [x, y, z] = place.at;
    const [px, py, pz] = place.pegAt;
    const [rx, ry, rz] = place.rib;
    this.home = this.stood = [x, z, -y];
    this.hook = [px, pz + pegTop - 0.35, -py];
    this.rib = [rx, rz, -ry];
    this.away = [Math.sign(x - rx), 0];
    this.length = Math.hypot(this.hook[0] - this.rib[0], this.hook[1] - this.rib[1], this.hook[2] - this.rib[2]);
  }

  get lands(): number {
    return this.released + 800 + 600;
  }

  set(state: CageState, now: number, landsAt?: number): void {
    if (state === this.state && (state !== 'falling' || landsAt === undefined)) return;
    const was = this.state;
    if (state === 'falling') {
      this.released = (landsAt ?? now + 800 + 600) - 800 - 600;
      this.catches(null);
      this.front = null;
      this.hitAt = -Infinity;
      this.told.clear();
    }
    if (state === 'down' && was !== 'falling') {
      this.released = -Infinity;
      this.catches(null);
      this.told = new Set(BEATS);
    }
    if (state === 'up' && was === 'down') {
      this.before = this.pose(now, true);
      this.hoistedAt = now;
      this.told = new Set(BEATS);
    }
    if (state === 'up') this.catches(null);
    this.state = state;
  }

  catches(victim: Vec3 | null, facing = 0, eye: { x: number; z: number } | null = null): void {
    this.victim = victim;
    this.stood = this.home;
    this.turned = 0;
    if (!victim) return;
    this.front ??= eye ? Math.atan2(victim[2] - eye.z, eye.x - victim[0]) : 0;
    const quarter = Math.PI / 2;
    const turn = this.front - Math.round(this.front / quarter) * quarter;
    const [dx, , dz] = rotateByQuat(axisAngle([0, 1, 0], facing), rimOffset(turn - facing));
    this.stood = [victim[0] + dx, victim[1], victim[2] + dz];
    this.turned = turn;
  }

  judged(now: number, victim: Vec3 | null, facing = 0, eye: { x: number; z: number } | null = null): void {
    if (!victim !== !this.victim) for (const beat of ['moves', 'knocked', 'thrown', 'crashes']) this.told.delete(beat);
    if (victim || this.victim) this.catches(victim, facing, eye);
    this.hitAt = victim ? now : -Infinity;
  }

  get throws(): number {
    return this.victim ? (this.hitAt > -Infinity ? this.hitAt + CAGE_THROW_MS : Infinity) : -Infinity;
  }

  get leaves(): number {
    return this.victim ? this.throws : this.lands + 350;
  }

  get arrives(): number {
    return this.leaves + (this.victim ? 1230 : 800);
  }

  hung(now: number, still: boolean): CagePose {
    const { home, place, n } = this;
    const angle = sway(now, n, this.nearness, still);
    const arm = this.high + 3;
    const q = axisAngle([0.35, 0, 1], angle);
    const y = home[1] + place.hangs;
    return {
      at: [home[0] + Math.sin(angle) * arm, y + (1 - Math.cos(angle)) * arm, home[2] - Math.sin(angle) * arm * 0.35],
      q,
      size: 1,
      flat: 1,
      wreck: false,
    };
  }

  lying(size: number, flat: number): CagePose {
    const [x, y, z, ...rest] = this.place.rests[this.rest]!;
    const q = rest as Quat;
    const off = rotateByQuat(q, [(-this.high / 2) * size, (this.wide / 2) * size * flat, 0]);
    return { at: [x! + off[0], z! + off[1], -y! + off[2]], q: mulQuat(q, ON_SIDE), size, flat, wreck: false };
  }

  tipped(q: Quat, t: number): Quat {
    const up = rotateByQuat(q, [0, 1, 0]);
    const axis: Vec3 = [up[2], 0, -up[0]];
    const angle = Math.acos(clamp(up[1], -1, 1));
    const flat = mulQuat(axisAngle(axis, -angle), q);
    const quarter = Math.PI / 2;
    const spin = 2 * Math.atan2(flat[1], flat[3]) - this.turned;
    const snap = spin - Math.round(spin / quarter) * quarter;
    return mulQuat(axisAngle(axis, angle * t), axisAngle([0, 1, 0], this.turned + snap * t));
  }

  pose(now: number, still: boolean): CagePose {
    const { home, place, stood } = this;
    const plain = (at: Vec3, q: Quat): CagePose => ({ at, q, size: 1, flat: 1, wreck: false });
    if (this.state === 'up') {
      const hung = this.hung(now, still);
      const t = still ? 1 : clamp((now - this.hoistedAt) / HOIST_MS);
      if (t >= 1 || !this.before) return hung;
      const from = this.before.wreck ? this.lying(LYING_SIZE, LYING_FLAT) : this.before;
      const grow = clamp(t * 4);
      return {
        ...plain(lerp3(from.at, hung.at, smooth01(t)), slerpQuat(from.q, hung.q, smooth01(t * 1.6))),
        size: from.size + (1 - from.size) * grow,
        flat: from.flat + (1 - from.flat) * grow,
      };
    }
    const since = now - this.released;
    const facing = axisAngle([0, 1, 0], this.turned);
    if (now < this.lands) {
      const hung = this.hung(now, still);
      const t = clamp((since - 800) / 600);
      const at = lerp3(hung.at, stood, t);
      at[1] = stood[1] + cageDrop(place.hangs, since) + (hung.at[1] - home[1] - place.hangs) * (1 - t);
      return plain(at, slerpQuat(mulQuat(axisAngle([1, 0, 0.4], rattle(since, still)), hung.q), facing, t));
    }
    if (now < this.leaves) {
      if (!this.victim || still) return plain([...stood], facing);
      const left = clamp((this.throws - now) / CAGE_THROW_MS);
      const shake = Math.max(0, Math.sin(now / 170) * Math.sin(now / 610)) * (1.2 - left) * 0.03;
      return plain([stood[0], stood[1] + shake * 1.5, stood[2]], mulQuat(axisAngle([Math.sin(now / 900), 0, Math.cos(now / 900)], shake), facing));
    }
    const [rx, ry, rz, ...rq] = place.rests[this.rest]!;
    const moving = now - this.leaves;
    const landed = now - this.arrives;
    if (still || landed >= 160) return { at: [rx!, rz!, -ry!], q: rq as Quat, size: 1, flat: 1, wreck: true };
    if (landed >= 0) {
      const t = landed / 160;
      return this.lying(WRECK_SIZE - 0.15000000000000002 * t, 1 - 0.91 * t);
    }
    const lying = this.lying(WRECK_SIZE, 1);
    if (this.victim) {
      if (moving < 580) return plain([stood[0], stood[1] + CAGE_LIFT * (1 - (1 - clamp((moving - 190) / 390)) ** 1.6), stood[2]], facing);
      const t = (moving - 580) / 650;
      const at = lerp3(stood, lying.at, 1 - (1 - t) ** 1.7);
      const top = stood[1] + CAGE_LIFT;
      at[1] = top + (lying.at[1] - top) * t * t + 11.2 * t * (1 - t);
      return { ...plain(at, this.tipped(lying.q, t ** 2.4)), size: 1 - 0.13 * t };
    }
    const t = moving / 800;
    const t2 = t * t;
    const at = lerp3(stood, lying.at, t2);
    at[1] += 4.4 * t2 * (1 - t2);
    return { ...plain(at, this.tipped(lying.q, t2)), size: 1 - 0.13 * t2 };
  }

  beats(now: number, gordon: boolean): string[] {
    const due: string[] = [];
    const tell = (beat: string, at: number): void => {
      if (now >= at && !this.told.has(beat)) {
        this.told.add(beat);
        if (now - at < 1200) due.push(beat);
      }
    };
    if (this.state !== 'up') {
      tell('rattles', this.released);
      tell('lands', this.lands);
      if (this.victim && !gordon && now < this.throws) this.hitAt = now - CAGE_THROW_MS;
      if (now >= this.lands && this.leaves < Infinity) {
        tell('moves', this.leaves);
        if (this.victim) tell('knocked', this.leaves + 190);
        if (this.victim) tell('thrown', this.arrives - 620);
        tell('crashes', this.arrives);
      }
    }
    return due;
  }

  near(close: boolean, dt: number): void {
    this.nearness = clamp(this.nearness + (close && this.state === 'up' ? dt / 0.7 : -dt / 1.5));
  }

  get alive(): number {
    return this.nearness;
  }

  chain(now: number, still: boolean): { at: Vec3; q: Quat }[] {
    const { rib, hook, away, length, place } = this;
    const since = this.state === 'up' ? -1 : now - this.released;
    const hoisting = this.state === 'up' && !still ? 1 - clamp((now - this.hoistedAt) / HOIST_MS) : 0;
    const kinkAt = since >= 0 && since < 800 && !still ? since / 800 : -1;
    const loose = since < 800 ? 0 : since - 800;
    const pulled = this.state === 'up' ? hoisting * place.hangs : place.hangs * clamp(loose / 600) ** 2;
    const hanging = this.state === 'up' ? smooth01(hoisting) : smooth01(loose / 900);
    const pointAt = (along: number): Vec3 => {
      const t = Math.max(0, along) / length;
      if (hanging <= 0) return sagPoint(rib, hook, t, 1.1, kinkAt);
      const down = hangingChain(rib, away, Math.max(0, along), this.state === 'up' ? 99999 : loose, still);
      down[0] += away[0] * 0.9;
      return hanging >= 1 ? down : lerp3(sagPoint(rib, hook, t, 1.1, kinkAt), down, hanging);
    };
    const links: { at: Vec3; q: Quat }[] = [];
    const step = length / LINKS;
    for (let i = 0; i < LINKS; i++) {
      const start = i * step - pulled;
      const end = start + step;
      if (end < 0.3) continue;
      const a = pointAt(start);
      const b = pointAt(end);
      links.push({ at: a, q: quatFromUp([b[0] - a[0], b[1] - a[1], b[2] - a[2]]) });
    }
    return links;
  }

  static LINKS = LINKS;
}
