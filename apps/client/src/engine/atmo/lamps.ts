import { Color, Vector3 } from "three";
import type { Matrix4 } from "three";
import { MAPFX_FLAGS } from "../../app/mapfx-format.js";
import { SHARED_UNIFORMS } from "./patches.js";

export interface Lamp {
  at: Vector3;
  color: Color;
  radius: number;
  phase: number;
  always: boolean;
  fixed?: boolean;
}

export interface MapGlows {
  instances: number;
  inst: ArrayLike<number>;
  low?: { lit?: number; from?: number } | null;
}

const LAMP_COLOR = new Color(`#ffb060`).multiplyScalar(3.8);

export function glowsToLamps(glows: MapGlows | null | undefined, matrix?: Matrix4): Lamp[] {
  const lamps: Lamp[] = [];
  if (!glows) return lamps;
  for (let i = 0; i < glows.instances; i++) {
    const at0 = i * 10 * 4;
    const flags = Math.round(glows.inst[at0 + 3]!);
    const night = (flags & MAPFX_FLAGS.night) !== 0;
    const particle = (flags & MAPFX_FLAGS.particle) !== 0;
    if (!night || particle || i >= (glows.low?.lit ?? Infinity)) continue;
    const at = new Vector3(glows.inst[at0], glows.inst[at0 + 1], glows.inst[at0 + 2]);
    const same = lamps.find((l) => Math.hypot(l.at.x - at.x, l.at.z - at.z) < 1.8 && Math.abs(l.at.y - at.y) < 9);
    if (same) {
      if (at.y > same.at.y) same.at.copy(at);
    } else
      lamps.push({
        at,
        color: LAMP_COLOR,
        radius: i >= (glows.low?.from ?? Infinity) ? 7 : 13,
        phase: (at.x * 7.3 + at.z * 3.1) % 6.28,
        always: false,
      });
  }
  if (matrix) for (const lamp of lamps) lamp.at.applyMatrix4(matrix);
  return lamps;
}

export const mergeLamps = (own: Lamp[], other?: Lamp[] | null): Lamp[] =>
  other?.length ? [...own, ...other.filter((o) => !own.some((l) => l.at.distanceTo(o.at) < 1.8))] : own;

const LAMP_REACH = 46;
const RISE_TIME = 1;
const MAX_STEP = 0.1;

interface Found {
  lamp: Lamp;
  d: number;
  more: number;
  part: number;
}

export class Lamps {
  lamps: Lamp[] = [];
  fires: Lamp[];

  constructor(fires: Lamp[] = []) {
    this.fires = fires;
  }

  sparks: Lamp[] = [];
  most = 16;
  found: Found[] = [];
  up = new Map<Lamp, number>();
  of: Lamp[] | null = null;
  before = 0;
  nearest = { at: new Vector3(), strength: 0 };

  rise(seconds: number): void {
    const { up, fires } = this;
    const step = Math.min(MAX_STEP, Math.max(0, seconds - this.before)) / RISE_TIME;
    const moved = this.of !== this.lamps;
    this.before = seconds;
    this.of = this.lamps;
    for (const fire of fires) if (!fire.fixed && !up.has(fire)) up.set(fire, 0);
    for (const [fire, part] of up) {
      const lit = fires.includes(fire);
      const next = Math.min(1, part + (lit ? step : -step));
      if (!lit && (next <= 0 || moved)) up.delete(fire);
      else up.set(fire, next);
    }
  }

  update(eye: Vector3, ahead: Vector3, night: number, seconds: number, most = this.most): void {
    const { found } = this;
    const limit = Math.min(most, 16);
    found.length = 0;
    this.rise(seconds);
    const consider = (lamp: Lamp, part: number) => {
      if (!night && !lamp.always) return;
      const d = Math.min(lamp.at.distanceTo(eye), lamp.at.distanceTo(ahead) + 4);
      const more = (1 - part) * Math.max(0, LAMP_REACH - d);
      if (d < LAMP_REACH) found.push({ lamp, d: d + more, more, part: part * part * (3 - 2 * part) });
    };
    for (const lamp of this.lamps) consider(lamp, 1);
    for (const fire of this.fires) if (fire.fixed) consider(fire, 1);
    for (const [fire, part] of this.up) consider(fire, part);
    found.sort((a, b) => a.d - b.d);
    let count = 0;
    const put = (at: Vector3, color: Color, radius: number, strength: number) => {
      SHARED_UNIFORMS.atLamp.value[count]!.set(at.x, at.y, at.z, radius);
      SHARED_UNIFORMS.atLampC.value[count]!.copy(color).multiplyScalar(strength);
      count++;
    };
    const room = Math.max(0, limit - this.sparks.length);
    const edge = found[room]?.d ?? LAMP_REACH;
    this.nearest.strength = 0;
    let first: { lamp: Lamp; d: number; part: number } | null = null;
    let second = Infinity;
    for (const f of found.slice(0, room)) {
      const d = f.lamp.at.distanceTo(eye) + f.more;
      if (!first || d < first.d) {
        second = first?.d ?? second;
        first = { lamp: f.lamp, d, part: f.part };
      } else second = Math.min(second, d);
    }
    const flicker = (lamp: Lamp) =>
      1 +
      0.06 * Math.sin(seconds * 9.1 + lamp.phase) +
      0.05 * Math.sin(seconds * 15.7 + lamp.phase * 2.3) +
      (lamp.always ? 0.14 * Math.sin(seconds * 6.3 + lamp.phase * 1.7) : 0);
    const strength = (lamp: Lamp, d: number) =>
      (lamp.always ? 0.45 + 0.55 * night : night) * flicker(lamp) * Math.min(1, Math.max(0, (edge - d) / 5));
    if (first) {
      put(first.lamp.at, first.lamp.color, first.lamp.radius, strength(first.lamp, first.d) * first.part);
      if (first.d < 12) {
        this.nearest.at.copy(first.lamp.at);
        this.nearest.strength = Math.min(1, (12 - first.d) / 3) * Math.min(1, Math.max(0, (second - first.d) / 1.5)) * 0.85;
      }
    }
    for (const f of found.slice(0, room)) if (f.lamp !== first?.lamp) put(f.lamp.at, f.lamp.color, f.lamp.radius, strength(f.lamp, f.d) * f.part);
    for (const spark of this.sparks) if (count < limit) put(spark.at, spark.color, spark.radius, 1);
    SHARED_UNIFORMS.atLamps.value = count;
  }
}
