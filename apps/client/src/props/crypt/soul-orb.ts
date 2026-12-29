/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Group,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
  type Camera,
  type IUniform,
} from 'three';
import { cryptGloom } from '../../data/own.js';
import { shakeAt, shakeFalloff } from '../../engine/shake.js';
import { FX, SOUND } from '../../data/boss-moves.js';
import './orb-loader.js';
import type { CryptStage, Point } from './stage.js';

const ORB = { x: 298.25, y: 698.25, up: 152.1, radius: 1 };
const SLOTS = { from: 12.6, to: 15.2, angle: 13, first: 22.5, step: 45 };
const DRAIN_ORDER = [8, 2, 3, 5, 6, 4, 1, 7];
const FILL_ORDER = [8, 6, 3, 1, 2, 4, 5, 7];
const RING_START_MS = 3e3;
const CHARGE_RING = { speed: 13, strength: 0.34 };
const clamp01 = (t: number): number => Math.min(1, Math.max(0, t));
const smooth = (t: number): number => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};
const drainAt = (i: number, lasts: number): number => ((i + 1) * lasts) / DRAIN_ORDER.length - 500;

type Stage = 'full' | 'charge' | 'empty';

interface OrbMoment {
  stage: Stage;
  ms: number;
  lasts: number;
  speed: number;
  radius: number;
}

interface OrbLook {
  full: number;
  size: number;
  white: number;
  dull: number;
  streams: number;
  glow: { far: number; strength: number };
  ring: { far: number; strength: number } | null;
}

const RESTING: OrbLook = { full: 0, size: 1, white: 0, dull: 0, streams: 0, glow: { far: 0, strength: 0 }, ring: null };

function lookAt({ stage, ms, lasts, speed, radius }: OrbMoment, calm: boolean): OrbLook {
  if (stage === 'charge') {
    const full = clamp01(ms / Math.max(1, lasts));
    const throb = calm ? 0 : Math.sin((ms / 1e3) * (4 + 10 * full)) * 0.05 * full;
    const ring = ((ms - RING_START_MS) / 1e3) * CHARGE_RING.speed;
    return {
      full,
      size: 1 + 0.75 * full ** 1.6 + throb,
      white: full ** 1.5,
      dull: 0,
      streams: smooth(ms / 700) * (0.45 + 0.55 * full) * smooth((lasts - ms) / 250),
      glow: { far: 4 + 14 * full, strength: 0.12 + 0.5 * full ** 1.4 },
      ring: ring >= 0 && ring <= radius ? { far: ring, strength: CHARGE_RING.strength * ringFade(ring, radius) } : null,
    };
  }
  if (stage === 'empty') {
    const ring = (ms / 1e3) * speed;
    const flash = clamp01(1 - ms / 260);
    const late = smooth((ms - lasts + 900) / 900);
    return {
      full: 0,
      size: 1 + (calm ? 0 : 0.75 * flash),
      white: flash,
      dull: (1 - flash) * (1 - 0.7 * late),
      streams: 0,
      glow: { far: 18, strength: (calm ? 0.3 : 0.75) * clamp01(1 - ms / 700) },
      ring: ring <= radius ? { far: ring, strength: (calm ? 0.45 : 1) * ringFade(ring, radius) } : null,
    };
  }
  const t = clamp01(1 - ms / 900);
  return ms < 900 ? { ...RESTING, dull: 0.3 * t, glow: { far: 6, strength: 0.16 * Math.sin(Math.PI * t) } } : RESTING;
}

const ringFade = (far: number, radius: number): number => Math.min(1, 4 * clamp01(1 - far / Math.max(1, radius)));
const swellOf = ({ stage, ms, lasts }: OrbMoment): number => (stage === 'charge' ? 0.12 + 0.88 * clamp01(ms / Math.max(1, lasts)) ** 1.5 : 0);
const RAISE_AT = 0.43;
const LOWER_S = 1.5;
const HOLD_RATE = 5e-4;

interface Move {
  at: number;
  seq: number;
  ms: number;
  rate: number;
  from: number;
}

function wraithMoves(stage: Stage, lasts: number): Move[] {
  const raise = RAISE_AT * 1e3;
  const swing = 570.0000000000001;
  const settle = 1e3;
  const rate = 500 / Math.max(1, lasts - swing * 0.5 - settle);
  return stage === 'charge'
    ? [
        { at: 0, seq: 13, ms: 490, rate: 1, from: 0 },
        { at: raise, seq: 13, ms: lasts - raise + 250, rate: HOLD_RATE, from: RAISE_AT },
      ]
    : stage === 'empty'
      ? [
          { at: 0, seq: 13, ms: swing * 0.5, rate: 1, from: RAISE_AT },
          { at: swing * 0.5, seq: 16, ms: 1060, rate: 1, from: 0 },
          { at: 1285, seq: 16, ms: lasts - swing * 0.5 - settle + 250, rate, from: 1 },
        ]
      : [{ at: 0, seq: 16, ms: (LOWER_S * 1e3) / 1.6, rate: -1.6, from: 1.8333 }];
}

const BLUE = new Color('#4d8dff');
const WHITE = new Color('#eaf4ff');
const ADDITIVE = {
  transparent: true,
  depthWrite: false,
  blending: 5,
  blendEquation: 100,
  blendSrc: 201,
  blendDst: 205,
  toneMapped: false,
} as const;
const PROFILE_MAX = 31;
const INNER_REACH = 16.5;
const INNER_PART = 0.72;
const THREAD_FAR: [number, number] = [15, 24];
const DETAIL = {
  phone: { round: 80, rings: 30, threads: 14 },
  tablet: { round: 104, rings: 38, threads: 20 },
  desktop: { round: 144, rings: 48, threads: 30 },
};

interface Shader {
  vertex: string;
  fragment: string;
}

const SHELL_SHADER: Shader = { vertex: `varying vec3 vN; varying vec3 vE; void main() { vec4 p = modelViewMatrix * vec4(position, 1.); vN = normalize(normalMatrix * normal); vE = normalize(-p.xyz); gl_Position = projectionMatrix * p; }`, fragment: `precision highp float; varying vec3 vN; varying vec3 vE; uniform vec3 colour; uniform float full; uniform float dull; uniform float white;
  void main() {
    // White hot in the heart and blue at the edge: a ball to the last, never a flat disc. Empty it is a ball of dead stone, with the light of the hall from above.
    vec3 n = normalize(vN); float facing = abs(dot(n, normalize(vE))), rim = pow(1. - facing, 2.);
    vec3 light = colour * full * (.3 + .95 * rim) + vec3(.8, .92, 1.) * white * pow(facing, 2.6) * .8;
    vec3 stone = vec3(.12, .155, .24) * (.3 + .55 * facing + .55 * max(0., n.y));
    gl_FragColor = vec4(mix(light, stone, dull), dull * .8);
  }` };
const HALO_SHADER: Shader = { vertex: `varying vec2 vAt; uniform float size; void main() { vAt = position.xy * 2.; vec4 p = modelViewMatrix * vec4(0., 0., 0., 1.); p.xy += position.xy * 2. * size; p.z += 1.2; gl_Position = projectionMatrix * p; }`, fragment: `precision highp float; varying vec2 vAt; uniform vec3 colour; uniform float power; void main() { float d = clamp(1. - length(vAt), 0., 1.); gl_FragColor = vec4(colour * d * d * d * power, 0.); }` };
const FLOOR_SHADER: Shader = { vertex: `attribute float on; varying vec2 vAt; varying float vOn; void main() { vAt = position.xz; vOn = on; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`, fragment: `precision highp float; varying vec2 vAt; varying float vOn; uniform vec3 colour; uniform vec2 glow; uniform vec2 ring;
  void main() {
    float far = length(vAt), turn = degrees(atan(-vAt.y, vAt.x)), d = mod(turn - ${SLOTS.first.toFixed(1)}, ${SLOTS.step.toFixed(1)}); d = min(d, ${SLOTS.step.toFixed(1)} - d);
    float across = smoothstep(${(SLOTS.angle + 1).toFixed(1)}, ${(SLOTS.angle - 0.4).toFixed(1)}, d), deep = smoothstep(${(SLOTS.from - 0.25).toFixed(2)}, ${(SLOTS.from + 0.1).toFixed(2)}, far) * smoothstep(${(SLOTS.to + 0.25).toFixed(2)}, ${(SLOTS.to - 0.1).toFixed(2)}, far);
    float light = glow.y * pow(clamp(1. - far / max(glow.x, .01), 0., 1.), 1.4);
    float behind = ring.x - far, band = behind < 0. ? smoothstep(-.7, 0., behind) : exp(-behind * .55);
    light += ring.y * band;
    gl_FragColor = vec4(colour * light * (1. - across * deep) * smoothstep(.35, .9, vOn) * step(1.3, far), 0.);
  }` };
const WALL_SHADER: Shader = { vertex: `varying float vUp; varying float vTurn; void main() { vUp = uv.y; vTurn = uv.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`, fragment: `precision highp float; varying float vUp; varying float vTurn; uniform vec3 colour; uniform float power; void main() { float a = pow(1. - vUp, 1.8) * smoothstep(0., .04, vUp); gl_FragColor = vec4(colour * a * power * (.8 + .2 * sin(vTurn * 402.)), 0.); }` };
const THREADS_SHADER: Shader = { vertex: `attribute vec2 along; attribute vec3 who; varying vec2 vAlong; varying float vWhen; uniform vec3 last; uniform float low[32];
  float ground(float far) { float i = min(floor(far), ${30 .toFixed(1)}); return mix(low[int(i)], low[int(i) + 1], clamp(far - i, 0., 1.)); }
  void main() {
    float own = step(who.z, -.5), turn = mix(who.x, last.x, own), out_ = mix(who.y, last.y, own), t = along.x, far = mix(out_, .4, t);
    vec2 to = vec2(cos(turn), sin(turn)), side = vec2(-to.y, to.x);
    float sway = sin(t * 5. + who.x * 7.) * .5 * (1. - t), rise = pow(smoothstep(.45, 1., t), 1.6);
    vec3 p = vec3(to.x * far + side.x * sway, 0., -(to.y * far + side.y * sway)); p.y = mix(ground(far) + ${0.55.toFixed(2)} + .3 * sin(who.x * 13.), last.z, rise);
    vec4 e = modelViewMatrix * vec4(p, 1.); vec3 ahead = normalize(mat3(modelViewMatrix) * vec3(-to.x, rise * .6, to.y)), across = normalize(cross(ahead, normalize(-e.xyz)));
    e.xyz += across * along.y * mix(.1, .34 * step(1., last.y), own) * (1. - .5 * t);
    vAlong = along; vWhen = abs(who.z); gl_Position = projectionMatrix * e;
  }`, fragment: `precision highp float; varying vec2 vAlong; varying float vWhen; uniform vec3 colour; uniform float power; uniform float run; uniform float still;
  void main() { float behind = fract(run + vWhen - vAlong.x), comet = mix(smoothstep(.5, 0., behind) * smoothstep(0., .03, behind), .35, still), edge = 1. - vAlong.y * vAlong.y; gl_FragColor = vec4(colour * comet * edge * smoothstep(0., .12, vAlong.x) * power, 0.); }` };

const glowMaterial = (shader: Shader, uniforms: Record<string, IUniform>, side = 2): ShaderMaterial =>
  new ShaderMaterial({ ...ADDITIVE, vertexShader: shader.vertex, fragmentShader: shader.fragment, uniforms, side: side as 0 | 1 | 2 });

type OrbMesh = Mesh<BufferGeometry, ShaderMaterial>;

class OrbLooks {
  group = new Group();
  colour = new Color(BLUE);
  shell: OrbMesh;
  halo: OrbMesh;
  floor: OrbMesh;
  wall: OrbMesh;
  threads: OrbMesh;
  up: number;
  profile: Float32Array;
  run = 0;

  constructor(quality: keyof typeof DETAIL, heightAt: (x: number, y: number) => number, ground: number) {
    const { round, rings, threads } = DETAIL[quality];
    const colour = { value: this.colour };
    const { sheet, profile } = floorSheet(round, rings, heightAt, ground);
    this.profile = profile;
    this.up = ORB.up - ground;
    this.shell = new Mesh(
      new SphereGeometry(ORB.radius * 1.05, 32, 20),
      glowMaterial(SHELL_SHADER, { colour, full: { value: 0 }, dull: { value: 0 }, white: { value: 0 } }, 0),
    );
    this.halo = new Mesh(new PlaneGeometry(1, 1), glowMaterial(HALO_SHADER, { colour, size: { value: 1 }, power: { value: 0 } }));
    this.floor = new Mesh(sheet, glowMaterial(FLOOR_SHADER, { colour, glow: { value: new Vector2(1, 0) }, ring: { value: new Vector2(0, 0) } }));
    this.wall = new Mesh(new CylinderGeometry(1, 1, 1, round, 1, true).translate(0, 0.5, 0), glowMaterial(WALL_SHADER, { colour, power: { value: 0 } }));
    this.threads = new Mesh(
      threadsGeometry(threads),
      glowMaterial(THREADS_SHADER, {
        colour,
        power: { value: 0 },
        run: { value: 0 },
        still: { value: 0 },
        last: { value: new Vector3(0, 0, this.up) },
        low: { value: profile },
      }),
    );
    this.group.position.set(ORB.x, ground, -ORB.y);
    this.shell.position.y = this.halo.position.y = this.up;
    [this.floor, this.threads, this.wall, this.shell, this.halo].forEach((mesh, i) => {
      mesh.renderOrder = 702 + i * 0.1;
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.name = 'crypt-orb';
      this.group.add(mesh);
    });
    this.group.name = 'crypt-orb';
  }

  from(light: Point | null): void {
    const last = this.threads.material.uniforms.last!.value as Vector3;
    if (light) {
      last.x = Math.atan2(light.y - ORB.y, light.x - ORB.x);
      last.y = Math.hypot(light.x - ORB.x, light.y - ORB.y);
    } else last.y = 0;
  }

  frame(dt: number, look: OrbLook, calm: boolean): void {
    const set = (mesh: OrbMesh, on: boolean, values: Record<string, number>): void => {
      mesh.visible = on;
      if (on) for (const [name, value] of Object.entries(values)) mesh.material.uniforms[name]!.value = value;
    };
    this.colour.copy(BLUE).lerp(WHITE, look.white * 0.45);
    set(this.shell, look.full > 0 || look.dull > 0 || look.white > 0, { full: look.full, dull: look.dull, white: look.white });
    this.shell.scale.setScalar(look.size);
    set(this.halo, look.full > 0 || look.white > 0, { size: look.size * (2.2 + 2 * look.white), power: 0.35 * look.full + 0.2 * look.white });
    const { ring, glow } = look;
    this.floor.visible = glow.strength > 0 || ring !== null;
    (this.floor.material.uniforms.glow!.value as Vector2).set(glow.far, glow.strength);
    (this.floor.material.uniforms.ring!.value as Vector2).set(ring?.far ?? 0, ring?.strength ?? 0);
    set(this.wall, ring !== null && ring.far > 0.5, { power: (ring?.strength ?? 0) * 0.8 });
    if (ring) {
      const far = Math.min(30.99, Math.max(0.5, ring.far));
      const i = Math.floor(far);
      this.wall.scale.set(far, 1 + 2.4 * ring.strength, far);
      this.wall.position.y = this.profile[i]! + (this.profile[i + 1]! - this.profile[i]!) * (far - i);
    }
    this.run += calm ? 0 : dt * (0.35 + 0.75 * look.full);
    set(this.threads, look.streams > 0, { power: look.streams * 1.1, run: this.run % 1, still: +calm });
  }

  dispose(): void {
    for (const mesh of [this.shell, this.halo, this.floor, this.wall, this.threads]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}

const ringRadius = (t: number): number => (t < INNER_PART ? (INNER_REACH * t) / INNER_PART : INNER_REACH + (14.5 * (t - INNER_PART)) / 0.28);
const FLOOR_REACH = 7;
const FLOOR_STEP = 0.3;
const NO_FLOOR = -5.6;

function floorTops(heights: Float32Array, round: number, rings: number): { up: Float32Array; on: Float32Array } {
  const row = round + 1;
  const up = new Float32Array(heights.length);
  const on = new Float32Array(heights.length);
  const real = (h: number): boolean => h > NO_FLOOR;
  for (let r = 0; r <= rings; r++) {
    const sorted = [...heights.subarray(r * row, (r + 1) * row)].filter(real).sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1] ?? NO_FLOOR;
    const cap = ringRadius(r / rings) < FLOOR_REACH ? median + FLOOR_STEP : Infinity;
    for (let c = 0; c <= round; c++) {
      let top = NO_FLOOR;
      for (const rr of [r - 1, r, r + 1]) {
        for (const cc of [c - 1, c, c + 1]) {
          const h = rr < 0 || rr > rings ? NaN : heights[rr * row + ((cc + round) % round)]!;
          if (h > top && h <= cap) top = h;
        }
      }
      up[r * row + c] = top;
      on[r * row + c] = +real(heights[r * row + c]!);
    }
  }
  return { up, on };
}

function floorProfile(up: Float32Array, on: Float32Array, round: number, rings: number): Float32Array {
  const row = round + 1;
  const perRing = Array.from({ length: rings + 1 }, (_, r) => {
    const sorted = [...up.subarray(r * row, (r + 1) * row)].filter((_, c) => on[r * row + c]).sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length * 0.8)] ?? NaN;
  });
  const profile = new Float32Array(32);
  for (let far = 0, r = 0, last = 0; far <= PROFILE_MAX; far++) {
    while (r < rings && ringRadius((r + 1) / rings) <= far) r++;
    const h = perRing[r]!;
    profile[far] = last = Number.isNaN(h) ? last : h;
  }
  return profile;
}

function floorSheet(
  round: number,
  rings: number,
  heightAt: (x: number, y: number) => number,
  ground: number,
): { sheet: BufferGeometry; profile: Float32Array } {
  const row = round + 1;
  const positions = new Float32Array(row * (rings + 1) * 3);
  const heights = new Float32Array(row * (rings + 1));
  const indices: number[] = [];
  for (let r = 0, i = 0; r <= rings; r++) {
    for (let c = 0; c <= round; c++, i++) {
      const far = ringRadius(r / rings);
      const angle = (c / round) * Math.PI * 2;
      const x = Math.cos(angle) * far;
      const y = Math.sin(angle) * far;
      positions[i * 3] = x;
      positions[i * 3 + 2] = -y;
      heights[i] = heightAt(ORB.x + x, ORB.y + y) - ground;
      if (r < rings && c < round) {
        const next = i + row;
        indices.push(i, next, i + 1, i + 1, next, next + 1);
      }
    }
  }
  const { up, on } = floorTops(heights, round, rings);
  const sheet = new BufferGeometry();
  for (let i = 0; i < up.length; i++) positions[i * 3 + 1] = up[i]! + 0.07;
  sheet.setAttribute('position', new BufferAttribute(positions, 3));
  sheet.setAttribute('on', new BufferAttribute(on, 1));
  sheet.setIndex(indices);
  return { sheet, profile: floorProfile(up, on, round, rings) };
}

function threadsGeometry(count: number): BufferGeometry {
  const total = count + 3;
  const along: number[] = [];
  const who: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < total; i++) {
    const last = i >= count;
    const turn = ((i + 0.35 * Math.sin(i * 5.3)) / count) * Math.PI * 2;
    const far = THREAD_FAR[0] + (THREAD_FAR[1] - THREAD_FAR[0]) * ((i * 0.618) % 1);
    const when = (i * 0.381) % 1;
    for (let k = 0; k <= 18; k++) {
      for (const side of [-1, 1]) {
        along.push(k / 18, side);
        who.push(turn, far, last ? -(1 + (i - count) / 3) : when);
      }
    }
    for (let k = 0; k < 18; k++) {
      const at = (i * 19 + k) * 2;
      indices.push(at, at + 1, at + 2, at + 2, at + 1, at + 3);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array((along.length / 2) * 3), 3));
  geometry.setAttribute('along', new BufferAttribute(Float32Array.from(along), 2));
  geometry.setAttribute('who', new BufferAttribute(Float32Array.from(who), 3));
  geometry.setIndex(indices);
  return geometry;
}

const UNITS = 25;
const WRAITH = 'wraith';
const LATE_MS = 500;
const HUM_SOUND = 90142;
const BURST_SOUND = 90509;
const LAMP_BLUE = new Color('#6aa4ff');
const LAMP_WHITE = new Color('#e8f2ff');
const LAMP_RADIUS = 15;

interface OrbLamp {
  at: Vector3;
  color: Color;
  radius: number;
  phase: number;
  always: boolean;
}

type CryptEvent = { t: string; [key: string]: any };

export class SoulOrb {
  s: CryptStage;
  hook: any;
  looks: OrbLooks | null = null;
  stage: Stage = 'full';
  since = -Infinity;
  lasts = 0;
  speed = 0;
  radius = 31;
  todo: { at: number; run: () => void; late?: () => void }[] = [];
  out = new Set<number>();
  lamp: OrbLamp | null = null;
  light: { x: number; y: number; id: string } | null = null;
  shakes = Infinity;
  last = 0;
  visible = false;
  me = { x: 0, y: 0 };
  stop: () => void;
  right = new Vector3();
  upward = new Vector3();

  constructor(stage: CryptStage) {
    this.s = stage;
    const { game } = stage.d.o;
    this.hook = game.scene ?? null;
    if (this.hook) {
      const { hook } = this;
      const heightAt = (x: number, y: number): number => hook.groundHeight(x * UNITS, y * UNITS) / UNITS;
      this.looks = new OrbLooks(hook.quality, heightAt, heightAt(ORB.x, ORB.y - 9));
      hook.add(this.looks.group);
    }
    this.stop = this.hook?.onFrame((_dt: number, now: number) => this.shiver(now, this.hook.camera)) ?? (() => undefined);
  }

  get thing(): any {
    for (const thing of this.s.run.things.values()) if (thing.kind === 'orb') return thing;
    return undefined;
  }

  receive(message: CryptEvent, at: number): void {
    switch (message.t) {
      case 'sign':
        if (message.sign.kind === 'light') this.light = { x: message.sign.x / UNITS, y: message.sign.y / UNITS, id: message.sign.id };
        break;
      case 'state': {
        const sign = message.state.signs.find((s: any) => s.kind === 'light');
        this.light = sign ? { x: sign.x / UNITS, y: sign.y / UNITS, id: sign.id } : null;
        this.state(at);
        break;
      }
      case 'object':
        if (message.object.kind === 'orb') this.state(at);
        break;
      case 'left':
        this.rest();
    }
  }

  state(now: number): void {
    const thing = this.thing;
    const { clock } = this.s.d;
    if (!thing) {
      this.rest();
      return;
    }
    const stage: Stage = thing.state === 'charge' || thing.state === 'empty' ? thing.state : 'full';
    const since = stage === 'full' ? now : clock.local(thing.since ?? 0);
    if (stage === this.stage && (stage === 'full' || Math.abs(since - this.since) < 50)) return;
    const was = this.stage;
    this.stage = stage;
    this.since = since;
    this.lasts = stage === 'full' ? 0 : clock.local(thing.endsAt) - since;
    this.radius = thing.radius / UNITS || 31;
    this.speed = (thing.speed ?? 0) / UNITS || 12;
    this.todo = [];
    if (stage === 'charge') this.charges();
    else if (stage === 'empty') this.bursts();
    else if (was !== 'full') this.fills();
  }

  at(ms: number, run: () => void, late?: () => void): void {
    this.todo.push({ at: this.since + ms, run, ...(late && { late }) });
  }

  charges(): void {
    const { s } = this;
    const x = ORB.x * UNITS;
    const y = ORB.y * UNITS;
    this.looks?.from(this.light);
    if (this.light) {
      const { light } = this;
      this.at(0, () => s.scene?.at(FX.souls, light.x * UNITS, light.y * UNITS, 1.4));
    }
    this.light = null;
    this.at(0, () => s.sound(SOUND.flame, x, y, 0.5));
    this.at(this.lasts - 1e3, () => s.sound(HUM_SOUND, x, y, 0.3));
    const fires = cryptGloom.fires as any;
    DRAIN_ORDER.forEach((fire, i) => {
      const drain = (animated: boolean) => () => {
        this.out.add(fire);
        if (animated) fires?.out(fire);
        else fires?.level(fire, 0);
      };
      this.at(drainAt(i, this.lasts), drain(true), drain(false));
    });
    this.moves();
  }

  bursts(): void {
    const { s } = this;
    const x = ORB.x * UNITS;
    const y = ORB.y * UNITS;
    const fires = cryptGloom.fires as any;
    for (const fire of DRAIN_ORDER) {
      if (!this.out.has(fire)) {
        this.out.add(fire);
        fires?.level(fire, 0);
      }
    }
    this.at(0, () => {
      s.sound(SOUND.pulse, x, y, 0.3);
      s.sound(BURST_SOUND, x, y, 0.3);
      if (!s.calm) s.scene?.at(FX.orb, x, y, 2.6, (ORB.up - this.ground()) * UNITS);
    });
    this.shakes = Infinity;
    const reach = (Math.hypot(this.me.x - ORB.x, this.me.y - ORB.y) / this.speed) * 1e3;
    this.at(reach, () => {
      if (!s.calm) this.shakes = performance.now();
    });
    this.moves();
  }

  fills(): void {
    const { s } = this;
    const fires = cryptGloom.fires as any;
    FILL_ORDER.forEach((fire, i) => {
      if (this.out.has(fire)) fires?.light(fire, { after: s.calm ? 0 : (i * 220) / 1e3 });
    });
    this.out.clear();
    this.at(0, () => s.scene?.at(FX.lightComes, ORB.x * UNITS, ORB.y * UNITS, 1.2, (ORB.up - this.ground()) * UNITS));
    this.moves();
  }

  ground(): number {
    return (this.hook?.groundHeight(ORB.x * UNITS, (ORB.y - 9) * UNITS) ?? 0) / UNITS;
  }

  get boss(): number | null {
    for (const boss of this.s.run.bosses.values()) if (boss.key === WRAITH) return boss.objectId;
    return null;
  }

  moves(): void {
    const moves = wraithMoves(this.stage, this.lasts);
    moves.forEach((move, i) => {
      const next = moves[i + 1]?.at ?? Infinity;
      const play = (late: number) => () => {
        const boss = this.boss;
        if (boss) this.s.d.o.game.sim()?.perform?.(boss, move.seq, Math.max(1, move.ms - late), move.rate, true, move.from + (late / 1e3) * Math.abs(move.rate));
      };
      this.at(move.at, play(0), () => {
        const late = performance.now() - this.since - move.at;
        if (late < move.ms && late + move.at < next) play(late)();
      });
    });
  }

  rest(): void {
    const fires = cryptGloom.fires as any;
    for (const fire of this.out) fires?.level(fire, 1);
    this.out.clear();
    this.todo = [];
    this.stage = 'full';
    this.since = -Infinity;
    this.light = null;
    this.shakes = Infinity;
    cryptGloom.swell = 0;
    this.dim();
    if (this.looks) this.looks.frame(0, lookAt(this.now(Infinity), true), true);
  }

  now(at: number): OrbMoment {
    return { stage: this.stage, ms: at - this.since, lasts: this.lasts, speed: this.speed, radius: this.radius };
  }

  frame(now: number, me: Point): void {
    this.me.x = me.x / UNITS;
    this.me.y = me.y / UNITS;
    const dt = Math.min(0.1, (now - this.last) / 1e3);
    const { calm } = this.s;
    this.last = now;
    for (let i = 0; i < this.todo.length; ) {
      const job = this.todo[i]!;
      if (now < job.at) i++;
      else {
        this.todo.splice(i, 1);
        if (now - job.at < LATE_MS) job.run();
        else job.late?.();
      }
    }
    const moment = this.now(now);
    const look = lookAt(moment, calm);
    cryptGloom.swell = this.visible ? swellOf(moment) : 0;
    if (!this.looks) return;
    this.looks.group.visible = this.visible;
    this.looks.frame(dt, look, calm);
    const shine = Math.max(look.full ** 1.5 * 0.9, look.white);
    if (shine > 0.02 && this.visible) this.shine(shine, look.white);
    else this.dim();
  }

  shine(strength: number, white: number): void {
    const { lamps } = this.s.d.o.game;
    if (!lamps) return;
    if (!this.lamp) {
      this.lamp = { at: new Vector3(ORB.x, ORB.up, -ORB.y), color: new Color(), radius: LAMP_RADIUS, phase: 0, always: true };
      lamps.push(this.lamp);
    }
    this.lamp.color.copy(LAMP_BLUE).lerp(LAMP_WHITE, white).multiplyScalar(4.5 * strength);
  }

  dim(): void {
    const { lamps } = this.s.d.o.game;
    const index = this.lamp && lamps ? lamps.indexOf(this.lamp) : -1;
    if (index >= 0) lamps.splice(index, 1);
    this.lamp = null;
  }

  shiver(now: number, camera: Camera): void {
    const shake = this.visible && now >= this.shakes ? shakeAt('heavy', (now - this.shakes) / 1e3) : null;
    if (!shake) return;
    const scale = shakeFalloff(Math.hypot(this.me.x - ORB.x, this.me.y - ORB.y)) / UNITS;
    const { right, upward } = this;
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    upward.setFromMatrixColumn(camera.matrixWorld, 1);
    camera.position.addScaledVector(right, shake.aside * scale).addScaledVector(upward, shake.up * scale);
    camera.updateMatrixWorld();
  }

  show(visible: boolean): void {
    this.visible = visible;
    if (!visible) {
      this.dim();
      cryptGloom.swell = 0;
    }
  }

  dispose(): void {
    this.rest();
    this.stop();
    if (this.looks) {
      this.hook.remove(this.looks.group);
      this.looks.dispose();
    }
  }
}
