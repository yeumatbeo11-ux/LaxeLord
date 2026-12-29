/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  AnimationMixer,
  Color,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  ShaderMaterial,
  SkinnedMesh,
  Vector3,
  type AnimationAction,
  type Material,
  type Object3D,
} from 'three';
import { cryptGloom, ownMonster } from '../../data/own.js';
import { AREA_NAME_MS, AreaBanner } from '../../fx/area-name.js';
import { FX } from '../../data/boss-moves.js';
import { cryptLabel } from './texts.js';
import { createPlayers } from '../../characters/players.js';
import { fightAnims } from '../../data/combat.js';
import { dressSeam } from '../../app/seam.js';
import { shakeAt, shakeFalloff } from '../../engine/shake.js';
import type { CryptStage, Point } from './stage.js';

const UNITS = 25;
const BLEND_S = 0.16;

const seam = () => dressSeam.patch;

interface FigurePose {
  x: number;
  y: number;
  z?: number;
  up: number;
  facing: number;
  tilt: number;
  clip: number;
  time: number;
  loop?: boolean;
  shown: boolean;
  light?: number;
}

type Pair = [number, number];

class Figure {
  hook: any;
  ready: ((scene: Object3D) => void) | undefined;
  group = new Group();
  asset: any = null;
  mixer: AnimationMixer | null = null;
  now: { clip: number; action: AnimationAction; since: number } | null = null;
  was: AnimationAction | null = null;
  own: { mesh: Mesh; shared: MeshLambertMaterial; mine: MeshLambertMaterial; plain: Color }[] = [];
  gone = false;
  made = true;
  at = new Vector3();

  constructor(hook: any, actor: Promise<any>, scale: number, name: string, ready?: (scene: Object3D) => void) {
    this.hook = hook;
    this.ready = ready;
    this.group.name = `moment ${name}`;
    this.group.scale.setScalar(scale);
    this.group.rotation.order = 'YXZ';
    this.group.visible = false;
    hook.add(this.group);
    actor.then(
      (asset) => {
        const scene = asset.scene as Object3D;
        if (this.gone || scene.name === 'placeholder') {
          asset.release();
          return;
        }
        this.asset = asset;
        this.group.add(scene);
        if (this.ready) this.ready(scene);
        else seam()?.dress(scene);
        scene.traverse((o) => {
          o.frustumCulled = false;
        });
        this.mixer = new AnimationMixer(scene);
        const warming = this.hook.ahead?.(scene);
        if (warming) {
          this.made = false;
          warming.then(() => {
            this.made = true;
          });
        }
      },
      (error) => console.warn(`moment: no ${name}`, error),
    );
  }

  get there(): boolean {
    return this.asset !== null;
  }

  pose(pose: FigurePose, now: number): void {
    this.group.visible = pose.shown && this.asset !== null && this.made;
    if (!this.group.visible || !this.mixer) return;
    this.hook.toScene(
      { x: pose.x * UNITS, y: pose.y * UNITS, z: pose.z === undefined ? this.hook.groundHeight(pose.x * UNITS, pose.y * UNITS) : pose.z * UNITS },
      this.at,
    );
    this.group.position.set(this.at.x, this.at.y + pose.up, this.at.z);
    this.group.rotation.set((pose.tilt * Math.PI) / 180, this.hook.heading((pose.facing * Math.PI) / 180), 0);
    this.play(pose, now);
    this.shade(pose.light ?? 1);
  }

  play({ clip, time, loop }: FigurePose, now: number): void {
    if (this.now?.clip !== clip) {
      const found = this.asset.clips.get(clip);
      if (!found) return;
      this.was?.stop();
      this.was = this.now?.action ?? null;
      this.now = { clip, action: this.mixer!.clipAction(found).play(), since: now };
      this.now.action.paused = true;
      if (this.was === this.now.action) this.was = null;
    }
    const { action, since } = this.now;
    const duration = action.getClip().duration;
    const weight = this.was ? Math.min(1, (now - since) / 1e3 / BLEND_S) : 1;
    action.time = loop ? time % duration : Math.min(duration - 1e-3, Math.max(0, time));
    action.setEffectiveWeight(weight);
    this.was?.setEffectiveWeight(1 - weight);
    if (weight === 1) {
      this.was?.stop();
      this.was = null;
    }
    this.mixer!.update(0);
  }

  shade(light: number): void {
    if (light >= 1) {
      this.unshade();
      return;
    }
    if (!this.own.length) {
      this.group.traverse((o) => {
        if (!(o instanceof Mesh) || !(o.material instanceof MeshLambertMaterial)) return;
        const shared = o.material;
        const mine = shared.clone();
        o.material = mine;
        seam()?.dress(o);
        this.own.push({ mesh: o, shared, mine, plain: shared.color.clone() });
      });
    }
    for (const { mine, plain } of this.own) mine.color.copy(plain).multiplyScalar(light);
  }

  unshade(): void {
    for (const { mesh, shared, mine } of this.own) {
      mesh.material = shared;
      mine.dispose();
    }
    this.own = [];
  }

  dispose(): void {
    if (this.gone) return;
    this.gone = true;
    this.unshade();
    this.mixer?.stopAllAction();
    if (this.asset) this.mixer?.uncacheRoot(this.asset.scene);
    this.hook.remove(this.group);
    this.asset?.release();
    this.asset = null;
  }
}

class SoulLook {
  tint: Color;
  there = { value: 0 };
  made: Material[] = [];

  constructor(tint: Color) {
    this.tint = tint;
  }

  dress = (scene: Object3D): void => {
    const meshes: Mesh[] = [];
    scene.traverse((o) => {
      if (o instanceof Mesh) meshes.push(o);
    });
    for (const mesh of meshes) {
      const map = (mesh.material as MeshBasicMaterial).map;
      const { there, tint } = this;
      const depth = new MeshBasicMaterial({ map, alphaTest: 0.5, side: 2, colorWrite: false });
      const glow = new MeshBasicMaterial({
        map,
        alphaTest: 0.5,
        side: 2,
        transparent: true,
        blending: 5,
        blendSrc: 201,
        blendDst: 205,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -2,
        fog: false,
        toneMapped: false,
      });
      glow.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, { soulThere: there, soulTint: { value: tint } });
        shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
varying vec3 vSoulN; varying vec3 vSoulP;`).replace('#include <project_vertex>', `#include <project_vertex>
  vSoulP = mvPosition.xyz;
  #ifdef USE_SKINNING
    vSoulN = transformedNormal;
  #else
    vSoulN = normalMatrix * normal;
  #endif`);
        shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vSoulN; varying vec3 vSoulP; uniform float soulThere; uniform vec3 soulTint;`).replace('#include <opaque_fragment>', `
  float soulRim = 1. - abs(dot(normalize(vSoulN), normalize(vSoulP)));
  float soulCloth = dot(diffuseColor.rgb, vec3(.3, .55, .15));
  outgoingLight = soulTint * (.03 + .42 * soulCloth + .7 * soulRim * soulRim) * soulThere;
  // Half of what is behind him goes: gold light on a blue floor would be white.
  diffuseColor.a = .55 * soulThere;
  #include <opaque_fragment>`);
      };
      glow.customProgramCacheKey = () => 'laxe-soul';
      const copy = mesh instanceof SkinnedMesh ? new SkinnedMesh(mesh.geometry, glow) : new Mesh(mesh.geometry, glow);
      if (copy instanceof SkinnedMesh && mesh instanceof SkinnedMesh) copy.bind(mesh.skeleton, mesh.bindMatrix);
      copy.position.copy(mesh.position);
      copy.quaternion.copy(mesh.quaternion);
      copy.scale.copy(mesh.scale);
      copy.castShadow = mesh.castShadow = mesh.receiveShadow = false;
      mesh.material = depth;
      mesh.renderOrder = 600;
      copy.renderOrder = 601;
      mesh.parent!.add(copy);
      this.made.push(depth, glow);
    }
  };

  dispose(): void {
    for (const material of this.made) material.dispose();
  }
}

const clamp = (value: number, min = 0, max = 1): number => Math.min(max, Math.max(min, value));
const smooth = (t: number): number => {
  const x = clamp(t);
  return x * x * (3 - 2 * x);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const progress = (t: number, from: number, to: number): number => clamp((t - from) / (to - from));
const bearing = (from: Pair | number[], to: Pair | number[]): number => (Math.atan2(to[1]! - from[1]!, to[0]! - from[0]!) * 180) / Math.PI;

function turnTo(from: number, to: number | undefined, t: number): number {
  return to === undefined ? from : from + (((((to - from) % 360) + 540) % 360) - 180) * smooth(t);
}

const MOMENT = { tanise: 'tanise-crawls', shakes: 'tanise-shakes', gordon: 'gordon-looks', wraith: 'wraith-rises', end: 'the-end' } as const;

function gloomAt(fires: { x: number; y: number; level: number }[], x: number, y: number): number | null {
  let weight = 0;
  let dark = 0;
  for (const fire of fires) {
    const near = 1 - Math.hypot(fire.x - x, fire.y - y) / 1150;
    if (near > 0) {
      weight += near * near;
      dark += near * near * (1 - Math.min(1, fire.level));
    }
  }
  return weight ? smooth(dark / weight) : null;
}

type Rect = [number, number, number, number];

interface FireRun {
  from: Pair;
  first?: Pair;
  rects: Rect[];
  late?: Rect;
  after?: number;
  alone?: number;
  step?: number;
}

const FIRE_RUNS: Record<string, FireRun> = {
  'fires-tunnel': { from: [200, 266], rects: [[195, 262, 246, 335]], late: [195, 286, 246, 335] },
  'fires-hall': { from: [298, 407.7], first: [296.45, 385.6], rects: [[246, 336, 352, 424]], alone: 1e3, step: 380 },
  'fires-crossing': { from: [298, 500], rects: [[215, 495, 392, 516]] },
  [MOMENT.gordon]: { from: [216, 505], rects: [[112, 375, 214, 532]], after: 7e3 },
  'fires-bridge': { from: [298, 604], rects: [[288, 604, 308, 672]] },
  'fires-west-1': { from: [225, 632], rects: [[190, 605, 220, 645]] },
  'fires-west-2': { from: [272, 698], rects: [[195, 665, 280, 712]] },
  'fires-west-3': { from: [205, 740], rects: [[190, 745, 220, 775]] },
  'fires-east-1': { from: [370, 632], rects: [[376, 605, 406, 645]] },
  'fires-east-2': { from: [324, 698], rects: [[317, 688, 402, 726]] },
  'fires-east-3': { from: [391, 740], rects: [[376, 745, 406, 775]] },
  'fires-north-1': { from: [298, 722], rects: [[286.5, 720, 309.5, 775]] },
  'fires-north-2': { from: [298, 778], rects: [[225, 776, 309.5, 800]] },
  [MOMENT.wraith]: { from: [298, 684], rects: [[280, 680, 316, 716]], after: 250 },
};
const SAME_STEP = 4;

function fireTimes(
  fires: Iterable<{ id: number; x: number; y: number }>,
  { from, first, rects, after = 0, alone, step }: FireRun,
): { id: number; at: number }[] {
  const sorted = [...fires]
    .filter((f) => rects.some(([x0, y0, x1, y1]) => f.x >= x0 && f.x <= x1 && f.y >= y0 && f.y <= y1))
    .map((f) => ({ id: f.id, far: first && Math.hypot(f.x - first[0], f.y - first[1]) < SAME_STEP ? -8 : Math.hypot(f.x - from[0], f.y - from[1]) }))
    .sort((a, b) => a.far - b.far || a.id - b.id);
  const ranked: { id: number; at: number }[] = [];
  let rank = -1;
  let last = -Infinity;
  for (const f of sorted) {
    if (f.far - last > SAME_STEP) {
      rank++;
      last = f.far;
    }
    ranked.push({ id: f.id, at: rank });
  }
  const gap = step ?? (rank > 0 ? Math.min(220, 3400 / rank) : 0);
  const extra = alone === undefined ? 0 : alone - gap;
  return ranked.map((f) => ({ id: f.id, at: Math.round(after + f.at * gap + (f.at > 0 ? extra : 0)) }));
}

interface Glance {
  at: Pair;
  up?: number;
  from: number;
  until: number;
}

const GLANCES: Record<string, Glance[]> = {
  'fires-tunnel': [{ at: [222, 300], from: 0, until: 2800 }],
  'fires-hall': [{ at: [294, 388], from: 0, until: 3200 }],
  [MOMENT.tanise]: [{ at: [287, 373.5], up: 2.5, from: 0, until: 3900 }],
  [MOMENT.gordon]: [{ at: [218.6, 505], from: 150, until: 4150 }],
  [MOMENT.wraith]: [
    { at: [303, 685.5], up: 1.5, from: 0, until: 2900 },
    { at: [298, 676], up: 1, from: 2500, until: 4e3 },
  ],
  [MOMENT.end]: [
    { at: [298, 697], up: 3, from: 200, until: 3e3 },
    { at: [298, 687], from: 2500, until: 6500 },
  ],
};
const GLANCE_BOSS: Record<string, string> = {
  'fires-tunnel': 'tanise',
  'fires-hall': 'tanise',
  [MOMENT.tanise]: 'tanise',
  [MOMENT.gordon]: 'gordon',
  [MOMENT.wraith]: 'wraith',
  [MOMENT.end]: 'wraith',
};
const glancesOf = (id: string, beaten: Set<string>): Glance[] | null => (beaten.has(GLANCE_BOSS[id]!) ? null : (GLANCES[id] ?? null));

const TANISE_START: Pair = [292.4, 380.4];
const TANISE_SKULL: Pair = [286.2, 376.7];
const SKULL_TOP = 129.25;
const TANISE_CRAWL = [
  [292.4, 380.4, 127.6],
  [290.2, 379.1, 127.9],
  [288.8, 377.9, 128.6],
  [286.2, 376.7, SKULL_TOP],
];
const TANISE = { trembles: 800, onSkull: 1900, screams: 1950, leaps: 3050, lands: 3600 };

function crawlAt(t: number): { x: number; y: number; z: number; facing: number } {
  const legs = TANISE_CRAWL.slice(1).map((p, i) => Math.hypot(p[0]! - TANISE_CRAWL[i]![0]!, p[1]! - TANISE_CRAWL[i]![1]!));
  const total = legs.reduce((a, b) => a + b, 0);
  let left = clamp(t) * total;
  let i = 0;
  while (i < legs.length - 1 && left > legs[i]!) left -= legs[i++]!;
  const a = TANISE_CRAWL[i]!;
  const b = TANISE_CRAWL[i + 1]!;
  const k = clamp(left / legs[i]!);
  return { x: mix(a[0]!, b[0]!, k), y: mix(a[1]!, b[1]!, k), z: mix(a[2]!, b[2]!, k), facing: bearing([a[0]!, a[1]!], [b[0]!, b[1]!]) };
}

function tanisePose(ms: number, lands: Pair, floor: (x: number, y: number) => number, facing: number | undefined): FigurePose {
  const { trembles, onSkull, leaps, lands: landed } = TANISE;
  const aim = bearing(TANISE_SKULL, lands) + 14;
  if (ms < trembles) {
    return { x: TANISE_START[0], y: TANISE_START[1], up: 0, facing: bearing(TANISE_START, TANISE_SKULL), tilt: 25, clip: 21, time: 0.3, shown: ms >= 0 };
  }
  if (ms < onSkull) {
    const t = progress(ms, trembles, onSkull);
    const p = crawlAt(t);
    return { x: p.x, y: p.y, up: 0, z: p.z, facing: p.facing, tilt: 42 * (1 - smooth((t - 0.8) / 0.2)), clip: 6, time: t * 2.6, loop: true, shown: true };
  }
  if (ms < leaps) {
    const t = progress(ms, onSkull, leaps);
    return { x: TANISE_SKULL[0], y: TANISE_SKULL[1], up: 0, z: SKULL_TOP, facing: aim, tilt: 0, clip: 21, time: mix(0.5, 1.95, t), shown: true };
  }
  const t = progress(ms, leaps, landed);
  const z = mix(SKULL_TOP, floor(lands[0], lands[1]), t) + 7.6 * t * (1 - t);
  return {
    x: mix(TANISE_SKULL[0], lands[0], t),
    y: mix(TANISE_SKULL[1], lands[1], t),
    up: 0,
    z,
    facing: turnTo(bearing(TANISE_SKULL, lands), facing, t),
    tilt: 18 * Math.sin(Math.PI * t),
    clip: 13,
    time: mix(0.15, 0.55, t),
    shown: true,
  };
}

const RIBS_FALL = { after: 260, between: 85, falls: 520 };

function ribFall(ms: number, i: number): number {
  const t = (ms - RIBS_FALL.after - i * RIBS_FALL.between) / RIBS_FALL.falls;
  if (t <= 0) return 0;
  if (t < 1) return t * t;
  const b = (t - 1) / 0.45;
  return b < 1 ? 1 - 0.22 * b * (1 - b) : 1;
}

const RIBS_MS = RIBS_FALL.after + 13 * RIBS_FALL.between + RIBS_FALL.falls * 1.45;
const ribTremble = (ms: number, i: number): number =>
  ms <= 0 || ms >= TANISE.trembles + 500 ? 0 : 1.6 * Math.sin((Math.PI * ms) / (TANISE.trembles + 500)) * Math.sin((ms / 1e3) * (38 + i * 1.7) + i * 2.1);

const GORDON_AT: Pair = [218.6, 505];
const GORDON = { there: 900, roars: 4e3, turned: 4500, gone: 6900 };
const GORDON_LEAVES = 3.1;
const GORDON_STRIDE = 2.3;
const PACING = { looks: 6e3, turns: 700, walks: 3e3, waits: 2300, far: 5 };

function gordonPaces(ms: number): FigurePose {
  const { looks, turns, walks, waits, far } = PACING;
  const [x, y] = GORDON_AT;
  const base = { y, up: 0, tilt: 0, shown: true, loop: true };
  const cycle = looks + 2 * turns + 2 * walks + waits;
  let t = ((ms % cycle) + cycle) % cycle;
  const walking = (k: number): FigurePose => ({ ...base, x: x - far * k, facing: 180, clip: 6, time: (far * k) / GORDON_STRIDE });
  if (t < looks) return { ...base, x, facing: 0, clip: 1, time: t / 1e3 };
  if ((t -= looks) < turns) return { ...base, x, facing: 180 * smooth(t / turns), clip: 6, time: (t / 1e3) * 0.6 };
  if ((t -= turns) < walks) return walking(t / walks);
  if ((t -= walks) < waits) return { ...base, x: x - far, facing: 180, clip: 1, time: t / 1e3 };
  if ((t -= waits) < turns) return { ...base, x: x - far, facing: 180 + 180 * smooth(t / turns), clip: 6, time: (t / 1e3) * 0.6 };
  return { ...walking(1 - (t - turns) / walks), facing: 0, time: (far * (t - turns)) / walks / GORDON_STRIDE };
}

function gordonPose(ms: number | null, clock: number): FigurePose {
  if (ms === null) return gordonPaces(clock);
  const [x, y] = GORDON_AT;
  const base = { x, y, up: 0, facing: 0, tilt: 0, shown: true };
  const pacing = gordonPaces(clock);
  if (ms < 0) return pacing;
  if (ms < GORDON.there) {
    const t = progress(ms, 0, GORDON.there);
    const away = x - pacing.x;
    return {
      ...base,
      x: x - away * (1 - smooth(t)),
      facing: turnTo(pacing.facing, 0, t * 2),
      ...(away > 0.3 ? { clip: 6, time: (away * smooth(t)) / GORDON_STRIDE, loop: true } : { clip: 1, time: clock / 1e3 + ms / 1e3, loop: true }),
    };
  }
  if (ms < GORDON.roars) return { ...base, clip: 2, time: 4 * progress(ms, GORDON.there, GORDON.roars) };
  const walked = (GORDON_LEAVES * Math.max(0, ms - GORDON.turned + 200)) / 1e3;
  const fade = progress(ms, GORDON.turned + 500, GORDON.gone);
  return {
    ...base,
    x: x - walked,
    facing: 180 * smooth(progress(ms, GORDON.roars, GORDON.turned)),
    clip: 6,
    time: (GORDON_LEAVES * (ms - GORDON.roars)) / 1e3 / GORDON_STRIDE,
    loop: true,
    light: 1 - 0.97 * smooth(fade),
    shown: ms < GORDON.gone,
  };
}

const BARS_DROP = 3.85;
const BARS = { falls: 450, rises: 2200 };

function barsDown(ms: number, shut: boolean): number {
  if (!shut) return 1 - smooth(ms / BARS.rises);
  const t = ms / BARS.falls;
  if (t < 1) return clamp(t) ** 2;
  const b = (t - 1) / 0.3;
  return b < 1 ? 1 - 0.2 * b * (1 - b) : 1;
}

const PLATFORM: Pair = [298, 697.5];
const TOMB_RING = 13;
const SOUL_RING = 17.2;
const aroundOrb = (far: number, i: number, turn = 0): Pair => {
  const a = ((22.5 + 45 * i + turn) * Math.PI) / 180;
  return [PLATFORM[0] + far * Math.sin(a), PLATFORM[1] + far * Math.cos(a)];
};
const TOMBS = Array.from({ length: 8 }, (_, i) => aroundOrb(TOMB_RING, i));
const WRAITH = { hand: 350, holds: 850, rises: 1400, named: 2400, stands: 2500, home: 3700 };
const WRAITH_OUT = 1.9;

function wraithPose(ms: number, to: Pair, facing: number | undefined): FigurePose {
  const tomb = TOMBS[3]!;
  const aim = bearing(tomb, to);
  const far = Math.hypot(to[0] - tomb[0], to[1] - tomb[1]);
  const x = tomb[0] + ((to[0] - tomb[0]) * WRAITH_OUT) / far;
  const y = tomb[1] + ((to[1] - tomb[1]) * WRAITH_OUT) / far;
  if (ms < WRAITH.stands) {
    const hand = smooth(progress(ms, WRAITH.hand, WRAITH.holds));
    const rise = smooth(progress(ms, WRAITH.rises, WRAITH.stands));
    return {
      x,
      y,
      up: mix(mix(-3.2, -1.4, hand), 0, rise),
      facing: aim,
      tilt: -90 * (1 - rise),
      clip: 13,
      time: rise > 0 ? mix(0.5, 1, rise) : 0.475 - 0.025 * Math.cos((ms - WRAITH.rises) / 90),
      shown: ms >= 0,
    };
  }
  const t = progress(ms, WRAITH.stands, WRAITH.home);
  return { x: mix(x, to[0], t), y: mix(y, to[1], t), up: 0, facing: turnTo(aim, facing, (t - 0.6) / 0.4), tilt: 0, clip: 6, time: (ms - WRAITH.stands) / 1e3, loop: true, shown: true };
}

const END = { bursts: 1200, wave: 40, souls: 2300, between: 130, rises: 1700, bows: 5300, bowed: 7300, gone: 9200 };
const SOUL_SPOTS: Pair[] = [
  [SOUL_RING, 0],
  [SOUL_RING, 8],
  [SOUL_RING, -8],
  [19.2, 0],
  [19.2, 8],
  [19.2, -8],
  [SOUL_RING, 13],
  [SOUL_RING, -13],
  [19.2, 13],
  [19.2, -13],
];
const nearestOf = (at: number[], players: number[][]): number => Math.min(...players.map(([x, y]) => Math.hypot(x! - at[0]!, y! - at[1]!)));

function soulStand(i: number, players: number[][], whole: (from: Pair, to: Pair) => boolean = () => true): Pair {
  const spots = SOUL_SPOTS.map(([far, turn]) => aroundOrb(far, i, turn)).filter((spot, k) => !k || whole(TOMBS[i]!, spot));
  return spots.find((s) => nearestOf(s, players) >= 3) ?? spots.reduce((best, s) => (nearestOf(s, players) > nearestOf(best, players) ? s : best));
}

const soulFade = (at: number[], players: number[][]): number => smooth(nearestOf(at, players) - 0.8);
const SOUL_LEAVES = 0.35;
const soulRising = (ms: number, i: number): boolean => smooth((ms - END.souls - i * END.between) / END.rises) <= SOUL_LEAVES;

function soulAt(ms: number, i: number, stand: Pair = aroundOrb(SOUL_RING, i)) {
  const start = END.souls + i * END.between;
  const rise = smooth((ms - start) / END.rises);
  const walk = smooth((rise - SOUL_LEAVES) / 0.65);
  const tomb = TOMBS[i]!;
  const fade = progress(ms, END.bowed + 150, END.gone);
  return {
    x: mix(tomb[0], stand[0], walk),
    y: mix(tomb[1], stand[1], walk),
    up: -2.4 * (1 - smooth(rise / 0.7)),
    there: Math.min(clamp((ms - start) / 600), 1 - fade),
    bow: ms >= END.bows ? (ms - END.bows) / 1e3 : null,
  };
}

const waveFar = (ms: number): number | null => (ms < END.bursts || ms > END.bursts + 2400 ? null : (END.wave * (ms - END.bursts)) / 1e3);
const PLATFORM_MUSIC = 49999;
const ROOM_MUSIC: Record<string, number> = { tunnel: 34011, hall: 34017, gallery: 34015, prison: 34903, bridge: 34014, platform: 34014, free: 34005 };
const BOSS_MUSIC: Record<string, number> = { tanise: 34024, gordon: 34025, wraith: 34020, hero: 34020 };

function musicFor(now: number, room: string | null, saidAt: Map<string, number>, done: string[], won: boolean, endMs: number | null): number | string | null {
  if (won) return endMs !== null && endMs < END.bursts ? PLATFORM_MUSIC : ROOM_MUSIC.free!;
  for (const boss of ['tanise', 'wraith']) {
    if (!done.includes(boss) && now < (saidAt.get(boss) ?? -Infinity) + 3e4) return BOSS_MUSIC[boss]!;
  }
  return room && (room === 'platform' && !done.includes('wraith') ? 49999 : ROOM_MUSIC[room]!);
}

const ROOMS: [string, Rect[]][] = [
  ['platform', [[266, 670, 330, 726]]],
  ['tunnel', [[170, 240, 246, 346]]],
  ['hall', [[246, 336, 352, 422]]],
  ['prison', [[100, 370, 216, 534]]],
  ['bridge', [[0, 556, 529, 864]]],
  ['gallery', [[216, 422, 529, 556]]],
];
const inRects = (rects: Rect[], x: number, y: number, pad = 0): boolean =>
  rects.some(([x0, y0, x1, y1]) => x >= x0 - pad && x <= x1 + pad && y >= y0 - pad && y <= y1 + pad);

function roomAt(x: number, y: number, was: string | null): string {
  const before = was && ROOMS.find(([name]) => name === was);
  const now = ROOMS.find(([, rects]) => inRects(rects, x, y))?.[0] ?? 'gallery';
  return before && now !== 'platform' && inRects(before[1], x, y, 5) ? before[0] : now;
}

const KEEP_UP = 0.3;
const KEEP_SIDE = 0.4;
const MAX_PITCH = 0.62;
const MAX_YAW = 0.95;
const BEHIND = 1.9;
const GLANCE_IN = 450;
const GLANCE_OUT = 650;
const LET_GO = 260;
const wrap = (a: number): number => {
  const t = (a + Math.PI) % (2 * Math.PI);
  return (t < 0 ? t + 2 * Math.PI : t) - Math.PI;
};

function glanceToward(view: { yaw: number; pitch: number; fov: number; aspect: number }, target: { yaw: number; pitch: number }): { yaw: number; pitch: number } {
  const tan = Math.tan(view.fov / 2);
  const side = Math.atan(KEEP_SIDE * tan * view.aspect);
  const off = wrap(target.yaw - view.yaw);
  return Math.abs(off) > BEHIND
    ? { yaw: 0, pitch: 0 }
    : {
        yaw: Math.sign(off) * Math.min(MAX_YAW, Math.max(0, Math.abs(off) - side)),
        pitch: -Math.min(MAX_PITCH, Math.max(0, view.pitch - target.pitch - Math.atan(KEEP_UP * tan))),
      };
}

function glanceWeight(ms: number, from: number, until: number, letGo = Infinity): number {
  const out = Math.min(1 - smooth((ms - letGo) / LET_GO), 1 - smooth((ms - (until - GLANCE_OUT)) / GLANCE_OUT));
  return smooth((ms - from) / GLANCE_IN) * out;
}

const LOOK_EVERY_MS = 700;

interface PieceMove {
  shift?: [number, number, number];
  turn?: { base: [number, number, number]; axis: [number, number, number]; angle: number };
}

function movePoint(x: number, y: number, z: number, { shift, turn }: PieceMove, out: ArrayLike<number> & { [i: number]: number }, at: number, offset = true): void {
  if (turn) {
    const [bx, by, bz] = offset ? turn.base : [0, 0, 0];
    const [ax, ay, az] = turn.axis;
    const cos = Math.cos(turn.angle);
    const sin = Math.sin(turn.angle);
    const dx = x - bx;
    const dy = y - by;
    const dz = z - bz;
    const along = (dx * ax + dy * ay + dz * az) * (1 - cos);
    x = bx + dx * cos + (ay * dz - az * dy) * sin + ax * along;
    y = by + dy * cos + (az * dx - ax * dz) * sin + ay * along;
    z = bz + dz * cos + (ax * dy - ay * dx) * sin + az * along;
  }
  if (shift && offset) {
    x += shift[0];
    y += shift[1];
    z += shift[2];
  }
  out[at] = x;
  out[at + 1] = y;
  out[at + 2] = z;
}

function splitPieces(
  positions: ArrayLike<number>,
  index: ArrayLike<number>,
  start: number,
  count: number,
  { min, max }: { min: number[]; max: number[] },
): number[][] {
  const parent = new Map<number, number>();
  const byPlace = new Map<string, number>();
  const outside = new Set<number>();
  const root = (v: number): number => {
    let r = v;
    while (parent.get(r) !== r) r = parent.get(r)!;
    while (parent.get(v) !== r) {
      const next = parent.get(v)!;
      parent.set(v, r);
      v = next;
    }
    return r;
  };
  const join = (v: number): number => {
    if (parent.has(v)) return root(v);
    const x = positions[v * 3]!;
    const y = positions[v * 3 + 1]!;
    const z = positions[v * 3 + 2]!;
    const key = `${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(z * 100)}`;
    const same = byPlace.get(key);
    parent.set(v, v);
    if (same === undefined) byPlace.set(key, v);
    else parent.set(v, root(same));
    if (x < min[0]! || y < min[1]! || z < min[2]! || x > max[0]! || y > max[1]! || z > max[2]!) outside.add(v);
    return root(v);
  };
  const near = (v: number): boolean => {
    const x = positions[v * 3]!;
    const y = positions[v * 3 + 1]!;
    const z = positions[v * 3 + 2]!;
    return x > min[0]! - 3 && y > min[1]! - 3 && z > min[2]! - 3 && x < max[0]! + 3 && y < max[1]! + 3 && z < max[2]! + 3;
  };
  for (let i = start; i < start + count; i += 3) {
    const a = index[i]!;
    const b = index[i + 1]!;
    const c = index[i + 2]!;
    if ((a === b && b === c) || (!near(a) && !near(b) && !near(c))) continue;
    const ra = join(a);
    const rb = join(b);
    parent.set(rb, ra);
    parent.set(join(c), root(ra));
  }
  const groups = new Map<number, number[]>();
  const dropped = new Set([...outside].map(root));
  for (const v of parent.keys()) {
    const r = root(v);
    if (dropped.has(r)) continue;
    const group = groups.get(r);
    if (group) group.push(v);
    else groups.set(r, [v]);
  }
  return [...groups.values()];
}

interface FoundPiece {
  mesh: any;
  geometry: number;
  piece: number;
  at: Uint32Array;
  rest: Float32Array;
  normals: Int8Array | null;
  left: [number, number, number];
}

class MovingPieces {
  scene: () => Object3D | null;
  material: string;
  box: { min: number[]; max: number[] };
  whose: (points: Float32Array) => number;
  found: FoundPiece[] = [];
  lookAt = 0;
  seen = new Map<string, string>();
  moves: (PieceMove | null)[] = [];
  dirty = false;

  constructor(scene: () => Object3D | null, material: string, box: { min: number[]; max: number[] }, whose: (points: Float32Array) => number) {
    this.scene = scene;
    this.material = material;
    this.box = box;
    this.whose = whose;
  }

  get size(): number {
    return this.found.reduce((sum, f) => sum + f.at.length, 0);
  }

  set(piece: number, move: PieceMove | null): void {
    this.moves[piece] = move;
    this.dirty = true;
  }

  frame(now: number): void {
    for (const f of this.found) if (!this.still(f)) this.seen.delete(`${f.mesh.uuid} ${f.geometry}`);
    if (this.found.some((f) => !this.still(f))) {
      this.found = this.found.filter((f) => this.still(f));
      this.lookAt = 0;
    }
    if (now >= this.lookAt) {
      this.lookAt = now + LOOK_EVERY_MS;
      if (this.look()) this.dirty = true;
    }
    if (this.dirty) {
      this.dirty = false;
      for (const f of this.found) this.write(f, this.moves[f.piece] ?? null);
    }
  }

  dispose(): void {
    for (const f of this.found) if (this.still(f)) this.write(f, null);
    this.found = [];
  }

  static range(f: { mesh: any; geometry: number }): { vertexStart: number; indexStart: number; indexCount: number } | null {
    try {
      return f.mesh.getGeometryRangeAt(f.geometry);
    } catch {
      return null;
    }
  }

  still(f: FoundPiece): boolean {
    const range = f.mesh.parent ? MovingPieces.range(f) : null;
    if (!range) return false;
    const position = f.mesh.geometry.getAttribute('position');
    const v = range.vertexStart + f.at[0]!;
    return v < position.count && Math.abs(position.getX(v) - f.left[0]) + Math.abs(position.getY(v) - f.left[1]) + Math.abs(position.getZ(v) - f.left[2]) < 1e-3;
  }

  look(): boolean {
    const root = this.scene();
    const known = new Set(this.found.map((f) => `${f.mesh.uuid} ${f.geometry}`));
    let added = false;
    root?.traverse((object) => {
      const mesh = object as any;
      if (!mesh.isBatchedMesh || mesh.name !== `batch ${this.material}`) return;
      const position = mesh.geometry.getAttribute('position');
      const normal = mesh.geometry.getAttribute('normal');
      const index = mesh.geometry.index;
      for (let geometry = 0, misses = 0; misses < 64; geometry++) {
        const range = MovingPieces.range({ mesh, geometry });
        if (!range) {
          misses++;
          continue;
        }
        misses = 0;
        const key = `${mesh.uuid} ${geometry}`;
        const first = range.vertexStart;
        const stamp = `${range.indexCount} ${position.getX(first)} ${position.getY(first)} ${position.getZ(first)}`;
        if (known.has(key) || this.seen.get(key) === stamp) continue;
        this.seen.set(key, stamp);
        for (const group of splitPieces(position.array, index.array, range.indexStart, range.indexCount, this.box)) {
          const rest = new Float32Array(group.length * 3);
          const normals = normal ? new Int8Array(group.length * 3) : null;
          group.forEach((v, k) => {
            for (let c = 0; c < 3; c++) {
              rest[k * 3 + c] = position.array[v * 3 + c];
              if (normals) normals[k * 3 + c] = normal.array[v * normal.itemSize + c];
            }
          });
          const piece = this.whose(rest);
          if (piece < 0) continue;
          this.found.push({
            mesh,
            geometry,
            piece,
            at: Uint32Array.from(group, (v) => v - range.vertexStart),
            rest,
            normals,
            left: [rest[0]!, rest[1]!, rest[2]!],
          });
          added = true;
        }
      }
    });
    return added;
  }

  write(f: FoundPiece, move: PieceMove | null): void {
    const { vertexStart } = MovingPieces.range(f)!;
    const position = f.mesh.geometry.getAttribute('position');
    const normal = f.normals ? f.mesh.geometry.getAttribute('normal') : null;
    const out = position.array;
    const turned: [number, number, number] = [0, 0, 0];
    let low = Infinity;
    let high = 0;
    for (let k = 0; k < f.at.length; k++) {
      const v = vertexStart + f.at[k]!;
      const r = k * 3;
      if (v < low) low = v;
      if (v > high) high = v;
      if (move) movePoint(f.rest[r]!, f.rest[r + 1]!, f.rest[r + 2]!, move, out, v * 3);
      else for (let c = 0; c < 3; c++) out[v * 3 + c] = f.rest[r + c];
      if (normal) {
        if (move) movePoint(f.normals![r]!, f.normals![r + 1]!, f.normals![r + 2]!, move, turned, 0, false);
        for (let c = 0; c < 3; c++) normal.array[v * normal.itemSize + c] = move ? Math.round(turned[c]!) : f.normals![r + c];
      }
    }
    for (const [attribute, size] of [
      [position, 3],
      [normal, normal?.itemSize ?? 0],
    ] as const) {
      if (attribute) {
        attribute.addUpdateRange(low * size, (high - low + 1) * size);
        attribute.needsUpdate = true;
      }
    }
    const first = vertexStart + f.at[0]!;
    f.left = [position.getX(first), position.getY(first), position.getZ(first)];
  }
}

function ribOf(ribs: { marks: number[][] }[], reach: number): (points: Float32Array) => number {
  return (points) => {
    const n = points.length / 3;
    const center = [0, 0, 0];
    for (let i = 0; i < points.length; i++) center[i % 3]! += points[i]! / n;
    let best = -1;
    let far = reach;
    ribs.forEach(({ marks }, rib) => {
      for (let i = 1; i < marks.length; i++) {
        const a = marks[i - 1]!;
        const b = marks[i]!;
        const ab = a.map((v, k) => b[k]! - v);
        const ac = center.map((v, k) => v - a[k]!);
        const t = Math.min(1, Math.max(0, (ab[0]! * ac[0]! + ab[1]! * ac[1]! + ab[2]! * ac[2]!) / (ab[0]! ** 2 + ab[1]! ** 2 + ab[2]! ** 2 || 1)));
        const d = Math.hypot(ac[0]! - ab[0]! * t, ac[1]! - ab[1]! * t, ac[2]! - ab[2]! * t);
        if (d < far) {
          far = d;
          best = rib;
        }
      }
    });
    return best;
  };
}

const BARS_MATERIAL = 'page_59ba477c';
const BARS_BOX = { min: [222.3, 143.6, -511.9], max: [222.9, 159.6, -499.5] };
const RIBS_MATERIAL = 'page_db8af462';
type Vec = [number, number, number];
const RIBS: { base: Vec; axis: Vec; angle: number; marks: Vec[] }[] = [{ base: [290.16, 127.16, -380.33], axis: [-0.7312, 0, -0.6821], angle: 1.204, marks: [[290.5, 127.07, -380.35], [290.11, 127.27, -380.68], [290.02, 129.03, -381.1], [289.73, 130.15, -380.3], [290.15, 130.49, -379.35]] }, { base: [291.42, 127.75, -378.16], axis: [-0.3744, 0, -0.9273], angle: 1.431, marks: [[291.55, 127.7, -377.9], [291.69, 127.79, -378.38], [291.92, 129.12, -377.21], [291.18, 130.54, -377.42], [290.95, 131.29, -378.35]] }, { base: [292.62, 127.55, -378.39], axis: [-0.3744, 0, -0.9273], angle: 1.047, marks: [[292.77, 127.42, -378.07], [293.27, 128.92, -376.71], [292.94, 129.06, -376.8], [293.67, 130.68, -377.25], [293.3, 131.7, -377.85]] }, { base: [291.11, 127.22, -381.7], axis: [-0.5506, 0, -0.8348], angle: 1.396, marks: [[291.26, 127.14, -381.4], [290.97, 127.31, -382.03], [290.5, 129.42, -382.2], [291.45, 130.72, -381.76], [291.75, 131.17, -380.77]] }, { base: [293.73, 127.49, -378.38], axis: [0.3425, 0, -0.9395], angle: 0.925, marks: [[294.01, 127.44, -378.52], [293.42, 127.54, -378.25], [294.63, 129.74, -377.74], [294.41, 131.53, -378.73], [293.88, 132.33, -379.62]] }, { base: [291.81, 127.23, -382.59], axis: [-0.8885, 0, -0.4588], angle: 1.309, marks: [[291.99, 127.16, -382.32], [291.62, 127.3, -382.87], [291.62, 129.72, -383.24], [292.67, 131.27, -382.66], [293.02, 131.92, -381.92]] }, { base: [294.84, 127.4, -379.24], axis: [-0.1462, 0, -0.9893], angle: 0.524, marks: [[294.96, 127.24, -378.97], [296.09, 128.83, -377.31], [295.66, 129.04, -377.41], [296.62, 131.1, -377.63], [296.23, 132.5, -378.27]] }, { base: [292.73, 127.17, -383.46], axis: [-0.7312, 0, -0.6821], angle: 1.222, marks: [[293, 126.97, -383.03], [292.55, 127.32, -383.76], [293.26, 129.83, -384.18], [294.06, 131.32, -382.85], [294.83, 131.75, -381.93]] }, { base: [296.07, 127.41, -379.6], axis: [-0.3744, 0, -0.9273], angle: 0.803, marks: [[296.08, 127.3, -380.02], [295.69, 127.69, -379.89], [296.92, 129.03, -378.67], [297.25, 130.8, -379.11], [296.57, 131.88, -379.86]] }, { base: [294.09, 127.36, -383.83], axis: [-0.5506, 0, -0.8348], angle: 1.065, marks: [[294.51, 127.14, -383.79], [294.11, 127.48, -384.09], [294.11, 129.33, -385.33], [295.04, 130.8, -384.78], [295.36, 131.57, -383.92]] }, { base: [296.92, 127.7, -380.68], axis: [-0.3744, 0, -0.9273], angle: 0.524, marks: [[297.12, 127.62, -380.48], [296.64, 127.83, -380.97], [297.65, 129.07, -379.56], [297.95, 130.62, -380.02], [297.31, 131.57, -380.82]] }, { base: [295.4, 127.68, -383.95], axis: [-0.5506, 0, -0.8348], angle: 1.169, marks: [[295.75, 127.6, -383.87], [295.87, 129.38, -384.92], [296.17, 130.54, -384.25], [295.98, 130.6, -384.49], [296.06, 131.02, -383.33]] }, { base: [297.97, 127.89, -381.48], axis: [-0.3744, 0, -0.9273], angle: 0.558, marks: [[298.31, 127.81, -381.49], [297.61, 127.97, -381.49], [298.63, 129.04, -380.81], [298.76, 130.32, -381.05], [298.7, 130.98, -381.94]] }, { base: [296.7, 127.7, -383.99], axis: [-0.5506, 0, -0.8348], angle: 0.96, marks: [[297.03, 127.63, -384.07], [296.6, 127.72, -384.34], [296.97, 129.17, -384.97], [297.19, 130.1, -384.7], [297.38, 130.74, -384.09]] }];
const RIBS_BOX = { min: [289.41, 126.92, -385.54], max: [299.01, 132.55, -376.66] };
const GATE = 'west-bars';
const SLIP = 'slip';
const SOUNDS = { ribsTremble: 90501, crawls: 90502, ribFalls: 90503, lands: 90504, chain: 90505, barsFall: 90506, barsRise: 90507, cloth: 90508, orb: 90509, souls: 90510 };
const FOLDER = '/ui/moments/';
const BOSS_MODEL: Record<string, number> = { tanise: 51201800, gordon: 51203100, wraith: 51103500 };
const BOSS_SCALE: Record<string, number> = { tanise: 2, gordon: 2, wraith: 2.2 };
const BOSS_HOME: Record<string, Pair> = { tanise: [288, 369], gordon: [160, 459], wraith: [298, 676] };
const BOSS_MUSIC_MS = 2e4;
const LINGER_MS = 1500;
const NEAR = 75;
const DARK_WAIT_MS = 2500;
const ROOM_AGAIN_MS = 9e4;
const GLOOM_MS = 320;
const ROOM_LATE_MS = 6e3;
const ROOM_QUIET_MS = 500;
const GLANCE_NEAR = 80;
const LOOKED_AWAY = 0.12;
const END_HOLD_MS = 8e3;

interface Playing {
  id: string;
  at: number;
  place: Pair | null;
  facing: number | undefined;
  done: Set<string>;
}

interface Soul {
  look: SoulLook;
  facing: number;
  stand: Pair | null;
  idle: number;
  figure: Figure;
}

type CryptEvent = { t: string; [key: string]: any };
type Fires = any;

export class Moments {
  s: CryptStage;
  hook: any;
  sound: any;
  past = new Map<string, number>();
  playing = new Map<string, Playing>();
  figures = new Map<string, Figure>();
  lit = new Set<string>();
  dark = new Map<string, number>();
  shakes: { name: 'light' | 'hard' | 'heavy' | 'rumble'; at: number; felt: number }[] = [];
  bars: MovingPieces;
  ribs: MovingPieces;
  gate = { shut: false, at: -Infinity };
  fell = Infinity;
  rose = -Infinity;
  laid = -1;
  fires: Fires = null;
  look: { id: string; at: number; yaw: number; pitch: number; letGo: number } | null = null;
  gloomy = -1;
  beaten = new Set<string>();
  killed = new Set<string>();
  told: unknown = null;
  quietUntil = 0;
  unsaid: { room: string; since: number } | null = null;
  room: string | null = null;
  named = new Map<string, number>();
  banner = new AreaBanner();
  track: number | string = 0;
  won = false;
  inside = false;
  visible = false;
  me = { x: 0, y: 0 };
  chainAt = 0;
  checkAt = 0;
  players: any = null;
  souls: Soul[] = [];
  light: Mesh<CylinderGeometry, ShaderMaterial> | null = null;
  stop: () => void;
  right = new Vector3();
  up = new Vector3();
  anchor = Object.assign(new Mesh(), { visible: false, name: 'moments' });
  saidAt = new Map<string, number>();
  hung = -1;

  constructor(stage: CryptStage) {
    this.s = stage;
    const { game } = stage.d.o;
    this.hook = game.scene ?? null;
    this.sound = game.audio;
    const sceneRoot = (): Object3D | null => {
      let node: Object3D | null = this.anchor;
      while (node?.parent) node = node.parent;
      return node === this.anchor ? null : node;
    };
    this.bars = new MovingPieces(sceneRoot, BARS_MATERIAL, BARS_BOX, () => 0);
    this.ribs = new MovingPieces(sceneRoot, RIBS_MATERIAL, RIBS_BOX, ribOf(RIBS, 0.9));
    this.hook?.add(this.anchor);
    this.stop = this.hook?.onFrame((_dt: number, now: number) => this.shiver(now)) ?? (() => undefined);
    stage.d.el.append(this.banner.el);
    fetch(`${FOLDER}sound.json`)
      .then((r) => r.json())
      .then((parts) => this.sound?.more?.(`${FOLDER}sound`, parts))
      .catch((error) => console.warn('moments: no sounds', error));
  }

  receive(message: CryptEvent, at: number): void {
    switch (message.t) {
      case 'state': {
        const entering = !this.inside;
        if (entering) this.reset();
        this.inside = true;
        for (const { id, at: when } of message.state.moments) this.past.set(id, this.s.d.clock.local(when));
        const gate = message.state.gates.find((g: any) => g.id === GATE);
        if (gate) this.gate = { shut: !gate.open, at: -Infinity };
        const tanise = message.state.bosses.find((b: any) => b.key === 'tanise');
        if (entering && this.past.has(MOMENT.shakes) && ((tanise && tanise.phase >= 2) || message.state.done.includes('tanise'))) this.fell = -Infinity;
        this.won = message.state.done.includes('wraith');
        if (entering) {
          const { hello } = this.s.d;
          if (hello !== this.told) {
            this.told = hello;
            this.killed.clear();
          }
          this.beaten = new Set([...(hello?.beaten ?? []), ...this.killed]);
        }
        if (entering) this.kindle();
        for (const [id, when] of this.past) if (entering && at < when + this.length(id)) this.begin(id, when, null, undefined);
        break;
      }
      case 'moment': {
        const when = this.s.d.clock.local(message.at);
        if (message.id === 'cage-hit' && message.place) {
          const place: Pair = [message.place.x / UNITS, message.place.y / UNITS];
          this.shake('hard', place);
          this.cry('gordon', place);
          break;
        }
        this.past.set(message.id, when);
        this.begin(message.id, when, message.place ? [message.place.x / UNITS, message.place.y / UNITS] : null, message.facing ?? undefined);
        break;
      }
      case 'gate':
        if (message.gate.id === GATE && message.gate.open === this.gate.shut) this.barsTo(!message.gate.open, at);
        break;
      case 'boss':
        if (message.boss.state === 'reset' || message.boss.state === 'dead') this.saidAt.delete(message.boss.key);
        if (message.boss.key === 'tanise' && message.boss.state === 'reset' && this.fell !== Infinity) {
          this.fell = Infinity;
          this.rose = at;
        }
        if (message.boss.state === 'dead') this.killed.add(message.boss.key);
        if (message.boss.key === 'wraith' && message.boss.state === 'dead') this.fetchSouls();
        break;
      case 'left':
        this.reset();
        this.inside = false;
    }
  }

  length(id: string): number {
    return id === MOMENT.end
      ? END.gone
      : id === MOMENT.tanise
        ? TANISE.lands + LINGER_MS
        : id === MOMENT.wraith
          ? WRAITH.home + LINGER_MS
          : id === MOMENT.gordon
            ? GORDON.gone
            : id === MOMENT.shakes
              ? RIBS_MS
              : 0;
  }

  begin(id: string, at: number, place: Pair | null, facing: number | undefined): void {
    const glances = glancesOf(id, this.beaten);
    const last = GLANCES[id]?.at(-1);
    if (last) {
      this.quietUntil = Math.max(this.quietUntil, at + last.until);
      this.banner.clear();
    }
    if (glances && !this.s.calm && !this.s.run.boss && this.far(glances[0]!.at) < GLANCE_NEAR) {
      this.look = { id, at, yaw: NaN, pitch: 0, letGo: Infinity };
    }
    if (FIRE_RUNS[id] && !this.lit.has(id)) this.leap(id, at);
    if (id === MOMENT.shakes) {
      this.fell = at;
      this.laid = -1;
    }
    if (this.length(id)) {
      this.playing.set(id, { id, at, place, facing: facing === undefined ? undefined : (facing * 180) / Math.PI, done: new Set() });
      if (id === MOMENT.wraith || id === MOMENT.end) this.fetchSouls();
    }
  }

  once(playing: Playing, now: number, ms: number, key: string, run: () => void): void {
    if (now < playing.at + ms || playing.done.has(key)) return;
    playing.done.add(key);
    if (now < playing.at + ms + 500) run();
  }

  enters(boss: string): boolean {
    return performance.now() < (this.saidAt.get(boss) ?? -Infinity) + BOSS_MUSIC_MS;
  }

  draws(id: string): boolean {
    return id === GATE;
  }

  owns(kind: string): boolean {
    return kind === SLIP;
  }

  nearest(me: Point): { far: number; at: Point; text: string; use: () => void } | null {
    for (const thing of this.s.run.things.values()) {
      const far = Math.hypot(me.x - thing.x, me.y - thing.y);
      if (thing.kind === SLIP && thing.usable && this.gate.shut && far <= thing.radius && me.x > 5600) {
        return {
          far,
          at: { x: 222.6 * UNITS, y: 505.7 * UNITS },
          text: cryptLabel('object', SLIP) || cryptLabel('object', 'exit'),
          use: () => this.s.d.send({ op: 'use', id: thing.id }),
        };
      }
    }
    return null;
  }

  holds(): boolean {
    const end = this.playing.get(MOMENT.end);
    return !!end && performance.now() < end.at + Math.min(END_HOLD_MS, END.gone);
  }

  music(boss: string): number | string | null {
    if (boss) return BOSS_MUSIC[boss] ?? null;
    const now = performance.now();
    const end = this.playing.get(MOMENT.end);
    return musicFor(now, this.room, this.saidAt, this.s.run.done, this.won || this.past.has(MOMENT.end), end ? now - end.at : null);
  }

  show(visible: boolean): void {
    if (visible && !this.visible) this.quietUntil = performance.now() + AREA_NAME_MS;
    this.visible = visible;
    if (!visible) {
      this.banner.clear();
      this.room = null;
    }
  }

  kindle(): void {
    const fires = (this.fires = cryptGloom.fires as Fires);
    this.lit.clear();
    this.dark.clear();
    if (!fires || !this.inside) return;
    if (this.won || this.past.has(MOMENT.end)) {
      for (const fire of fires.list) {
        fires.level(fire.id, 1);
        fires.gold(fire.id, 1);
      }
      for (const id of Object.keys(FIRE_RUNS)) this.lit.add(id);
    } else {
      fires.dark();
      this.gloomy = -1;
      for (const [id, at] of this.past) if (FIRE_RUNS[id]) this.leap(id, at);
    }
  }

  places(): { id: number; x: number; y: number }[] {
    return this.fires.list.map((f: any) => ({ id: f.id, x: f.x / UNITS, y: f.y / UNITS }));
  }

  leap(id: string, at: number): void {
    if (!this.fires) return;
    this.lit.add(id);
    const ago = (performance.now() - at) / 1e3;
    for (const { id: fire, at: ms } of fireTimes(this.places(), FIRE_RUNS[id]!)) {
      const after = ms / 1e3 - ago;
      if (after > -0.3) this.fires.light(fire, { after: Math.max(0, after) });
      else this.fires.level(fire, 1);
    }
  }

  stone(now: number): void {
    const { fires } = this;
    const target = fires && gloomAt(fires.list, this.me.x * UNITS, this.me.y * UNITS);
    if (typeof target === 'number') {
      cryptGloom.gloom = this.gloomy < 0 ? target : cryptGloom.gloom + (target - cryptGloom.gloom) * (1 - Math.exp(-Math.min(200, now - this.gloomy) / GLOOM_MS));
    }
    this.gloomy = now;
  }

  lamps(now: number): void {
    if (cryptGloom.fires !== this.fires) this.kindle();
    if (!this.fires) return;
    const { x, y } = this.me;
    for (const [id, { rects, late }] of Object.entries(FIRE_RUNS)) {
      if (this.lit.has(id)) continue;
      if (!(late ? [late] : rects).some(([x0, y0, x1, y1]) => x > x0 && x < x1 && y > y0 && y < y1)) {
        this.dark.delete(id);
        continue;
      }
      const since = this.dark.get(id);
      if (since === undefined) this.dark.set(id, now);
      else if (now > since + DARK_WAIT_MS) this.leap(id, now);
    }
  }

  figure(boss: string): Figure | null {
    let figure = this.figures.get(boss);
    const { assets } = this.s.d.o.game;
    if (!figure && this.hook && assets.actor) {
      const kind = this.s.d.hello?.kinds.find((k: any) => k.boss && k.model === BOSS_MODEL[boss]);
      this.figures.set(
        boss,
        (figure = new Figure(this.hook, assets.actor({ kind: 'monster', modelId: BOSS_MODEL[boss] }), kind?.scale || BOSS_SCALE[boss], boss)),
      );
    }
    return figure ?? null;
  }

  drop(boss: string): void {
    this.figures.get(boss)?.dispose();
    this.figures.delete(boss);
  }

  came(boss: string): boolean {
    for (const e of this.s.d.o.game.sim()?.entities() ?? []) {
      if (e.kind === 'monster' && ownMonster(e.templateId)?.modelId === BOSS_MODEL[boss] && !e.dead) return true;
    }
    return false;
  }

  far(at: number[]): number {
    return Math.hypot(this.me.x - at[0]!, this.me.y - at[1]!);
  }

  floor = (x: number, y: number): number => this.hook.groundHeight(x * UNITS, y * UNITS) / UNITS;

  hear(id: number, [x, y]: number[], volume = 0.5): void {
    this.s.sound(id, x! * UNITS, y! * UNITS, volume);
  }

  dust([x, y]: number[], size: number, fx: number = FX.dust): void {
    this.s.scene?.at(fx, x! * UNITS, y! * UNITS, size);
  }

  name(boss: string, line = ''): void {
    this.saidAt.set(boss, performance.now());
    this.s.view.banner(cryptLabel('boss', boss), line);
    this.s.retune();
  }

  comes(now: number): void {
    const { calm } = this.s;
    if (now > this.checkAt) {
      this.checkAt = now + 700;
      for (const boss of ['tanise', 'gordon', 'wraith'] as const) {
        if (!this.past.has(MOMENT[boss]) && this.came(boss)) {
          this.past.set(MOMENT[boss], -Infinity);
          this.drop(boss);
        }
      }
    }
    const tanise = this.playing.get(MOMENT.tanise);
    if (tanise || (!this.past.has(MOMENT.tanise) && this.far(BOSS_HOME.tanise!) < NEAR && this.inside)) {
      const figure = calm ? null : this.figure('tanise');
      if (tanise) {
        const ms = now - tanise.at;
        const lands = tanise.place ?? BOSS_HOME.tanise!;
        if (ms > TANISE.lands && (this.came('tanise') || ms > TANISE.lands + LINGER_MS)) {
          this.drop('tanise');
          this.playing.delete(MOMENT.tanise);
        } else {
          figure?.pose(tanisePose(Math.min(ms, TANISE.lands), lands, this.floor, tanise.facing), now);
          if (!calm) {
            this.once(tanise, now, 0, 'tremble', () => {
              this.hear(SOUNDS.ribsTremble, [292, 380]);
              this.shake('rumble', [292, 380]);
            });
            this.once(tanise, now, TANISE.trembles, 'crawl', () => {
              this.hear(SOUNDS.crawls, [290, 379]);
              this.dust([292.4, 380.4], 1.4);
            });
            this.once(tanise, now, TANISE.screams + 420, 'shake', () => this.shake('light', [286, 377]));
            this.once(tanise, now, TANISE.lands - 150, 'falls', () => this.hear(SOUNDS.lands, lands));
            this.once(tanise, now, TANISE.lands, 'lands', () => {
              this.dust(lands, 2);
              this.shake('hard', lands);
            });
          }
          this.once(tanise, now, TANISE.screams, 'name', () => {
            this.name('tanise');
            this.cry('tanise', lands);
          });
        }
      }
    }
    const gordon = this.playing.get(MOMENT.gordon);
    if (gordon || (!this.past.has(MOMENT.gordon) && this.inside && this.far([218, 505]) < NEAR)) {
      const ms = gordon ? now - gordon.at : null;
      const zero = this.s.d.clock.local(0);
      const pose = calm ? gordonPose(ms, 0) : gordonPose(ms, gordon ? gordon.at - zero : now - zero);
      const figure = this.figure('gordon');
      figure?.pose(calm && ms !== null && ms > GORDON.roars ? { ...pose, shown: false } : calm ? { ...pose, clip: 1 } : pose, now);
      if (gordon) {
        this.once(gordon, now, GORDON.there + 200, 'name', () => {
          this.name('gordon', cryptLabel('say', 'gordon-bars'));
          this.cry('gordon', [218.6, 505]);
        });
        if (!calm) this.once(gordon, now, GORDON.there - 60, 'shake', () => this.shake('light', [218.6, 505]));
        this.once(gordon, now, GORDON.turned, 'chain', () => this.hear(SOUNDS.chain, [216, 505], 0.4));
        if (ms! > GORDON.gone) {
          this.drop('gordon');
          this.playing.delete(MOMENT.gordon);
        }
      } else if (now > this.chainAt && figure?.there) {
        this.chainAt = now + 4200 + 1800 * Math.sin(now);
        this.hear(SOUNDS.chain, [pose.x, pose.y], 0.4);
      }
    }
    const wraith = this.playing.get(MOMENT.wraith);
    if (wraith || (!this.past.has(MOMENT.wraith) && this.inside && this.far(PLATFORM) < NEAR)) {
      const figure = calm ? null : this.figure('wraith');
      if (wraith) {
        const ms = now - wraith.at;
        const to = wraith.place ?? BOSS_HOME.wraith!;
        if (ms > WRAITH.home && (this.came('wraith') || ms > WRAITH.home + LINGER_MS)) {
          this.drop('wraith');
          this.playing.delete(MOMENT.wraith);
        } else {
          figure?.pose(wraithPose(Math.min(ms, WRAITH.home), to, wraith.facing), now);
          if (!calm) {
            this.once(wraith, now, 0, 'stirs', () => {
              this.hear(SOUNDS.cloth, TOMBS[3]!);
              this.dust(TOMBS[3]!, 1.6, FX.dark);
              this.shake('rumble', TOMBS[3]!);
            });
          }
          this.once(wraith, now, WRAITH.rises + 100, 'cry', () => this.cry('wraith', TOMBS[3]!));
          this.once(wraith, now, WRAITH.named, 'name', () => this.name('wraith'));
        }
      }
    }
  }

  cry(boss: string, [x, y]: number[]): void {
    this.s.sound(boss === 'tanise' ? 90201 : boss === 'gordon' ? 90202 : 90203, x! * UNITS, y! * UNITS, 0.5);
  }

  barsTo(shut: boolean, at: number): void {
    this.gate = { shut, at };
    this.hear(shut ? SOUNDS.barsFall : SOUNDS.barsRise, [222.6, 505.7]);
    if (shut && !this.s.calm) {
      const mark = { at };
      setTimeout(() => {
        if (this.gate.at !== mark.at) return;
        this.shake('hard', [222.6, 505.7]);
        for (const y of [501.5, 505.7, 510]) this.dust([222.6, y], 1.1);
      }, 450);
    }
  }

  pieces(now: number): void {
    const { calm } = this.s;
    if (this.far([222.6, 505.7]) < NEAR) {
      const down = calm ? +this.gate.shut : barsDown(now - this.gate.at, this.gate.shut);
      if (down !== this.hung) {
        this.hung = down;
        this.bars.set(0, down ? { shift: [0, -BARS_DROP * down, 0] } : null);
      }
      this.bars.frame(now);
    }
    if (this.far([293, 380]) >= NEAR) return;
    const fallen = now - this.fell;
    const tanise = this.playing.get(MOMENT.tanise);
    const trembling = !calm && !!tanise && now - tanise.at < TANISE.trembles + 600;
    const rising = (now - this.rose) / 2200;
    const mode = fallen >= 0 ? (calm || fallen > RIBS_MS + 100 ? 1 : 2) : trembling ? 3 : rising < 1 && !calm ? 4 : 0;
    if (mode !== this.laid || mode >= 2) {
      RIBS.forEach(({ base, axis, angle }, i) => {
        const turn =
          (mode === 1 ? 1 : mode === 2 ? ribFall(fallen, i) : mode === 4 ? 1 - Math.min(1, Math.max(0, rising)) ** 2 : 0) * angle +
          (mode === 3 ? (ribTremble(now - tanise!.at, i) * Math.PI) / 180 : 0);
        this.ribs.set(i, turn ? { turn: { base, axis, angle: turn } } : null);
      });
      this.laid = mode;
    }
    this.ribs.frame(now);
    const shakes = this.playing.get(MOMENT.shakes);
    if (!shakes) return;
    if (calm) this.once(shakes, now, 0, 'falls', () => this.hear(SOUNDS.ribFalls, [293, 380]));
    else {
      this.once(shakes, now, 0, 'shake', () => this.shake('heavy', [293, 380]));
      RIBS.forEach(({ base, axis }, i) =>
        this.once(shakes, now, 260 + i * 85 + 520, `rib${i}`, () => {
          const at = [base[0] - axis[2] * 2.4, -(base[2] + axis[0] * 2.4)];
          this.dust(at, 1.1);
        }),
      );
      RIBS.forEach(({ base }, i) => {
        if (i % 2 == 0) this.once(shakes, now, 260 + i * 85 + 400, `heard${i}`, () => this.hear(SOUNDS.ribFalls, [base[0], -base[2]]));
      });
      this.once(shakes, now, RIBS_MS - 200, 'last', () => this.shake('hard', [297, 384]));
    }
    if (now - shakes.at > RIBS_MS) this.playing.delete(MOMENT.shakes);
  }

  fetchSouls(): void {
    if (this.players || !this.hook) return;
    this.players = createPlayers({ quality: this.hook.quality, keepMs: 1e3 } as any);
    const tiers = [1, 1, 2, 2, 1, 2, 3, 3];
    this.souls = TOMBS.map((_, i) => {
      const base = 21e5 + tiers[i]! * 1e4 + 1;
      const equip = [0, 0, 0, 0, 0, base + 1e3, 0, base + 2e3, base + 3e3, 0, 0, 0, 0];
      const look = { classId: i + 1, sex: i % 2 ? 2 : 1, face: 1 + (i % 5), hair: 1 + ((i * 3) % 7), colours: { hair: 1, eyes: 1 }, equip };
      const soul = new SoulLook(new Color(i % 2 ? '#7fb8ff' : '#ffc46a'));
      const actor = this.players.actor(look).then((asset: any) => (asset.clips.get(2021), asset));
      return { look: soul, facing: 0, stand: null, idle: (fightAnims(equip) as any).idle, figure: new Figure(this.hook, actor, 1, `soul ${i + 1}`, soul.dress) };
    });
  }

  end(now: number): void {
    const end = this.playing.get(MOMENT.end);
    if (!end) return;
    const ms = now - end.at;
    const { calm, scene } = this.s;
    const orb = { x: PLATFORM[0] * UNITS, y: PLATFORM[1] * UNITS };
    this.once(end, now, 0, 'souls', () => this.fetchSouls());
    this.once(end, now, 0, 'swells', () => this.hear(SOUNDS.orb, PLATFORM, 0.2));
    this.once(end, now, END.bursts, 'orb', () => {
      scene?.at(FX.lightComes, orb.x, orb.y, 3, 60);
      scene?.at(FX.orb, orb.x, orb.y, 2.6, 60);
      this.shake('heavy', PLATFORM);
      this.s.view.banner('', cryptLabel('say', 'the-end'));
    });
    if (ms >= END.bursts && !end.done.has('gold')) {
      end.done.add('gold');
      this.fires?.lightAll(calm ? { gold: true } : { gold: true, from: orb, speed: END.wave });
    }
    this.once(end, now, END.souls, 'rise', () => {
      this.hear(SOUNDS.souls, PLATFORM, 0.3);
      for (const [x, y] of TOMBS) scene?.at(FX.souls, x * UNITS, y * UNITS, 1.2);
    });
    this.wall(calm ? null : waveFar(ms), ms);
    const players: number[][] = this.s.run.players
      .map((p: any) => this.s.at(p.objectId))
      .filter((at: number[]) => at.length === 2)
      .map(([x, y]: number[]) => [x! / UNITS, y! / UNITS]);
    if (!players.length) players.push([this.me.x, this.me.y]);
    this.souls.forEach((soul, i) => {
      if (!soul.stand || (!calm && soulRising(ms, i))) soul.stand = soulStand(i, players, this.whole);
      const at = soulAt(calm ? Math.max(ms, END.souls) + (ms > END.souls ? END.rises : 0) : ms, i, soul.stand);
      const spot = [at.x, at.y];
      at.there *= soulFade(spot, players);
      if (at.bow === null) {
        const nearest = players.reduce((best, p) => (Math.hypot(p[0]! - spot[0]!, p[1]! - spot[1]!) < Math.hypot(best[0]! - spot[0]!, best[1]! - spot[1]!) ? p : best));
        const turn = ((((bearing(spot, nearest) - soul.facing) % 360) + 540) % 360) - 180;
        soul.facing += at.there < 0.1 ? turn : turn * 0.08;
      }
      soul.look.there.value = at.there;
      const bowing = at.bow !== null && !calm && ms < END.bowed;
      soul.figure.pose(
        { ...at, facing: soul.facing, tilt: 0, clip: bowing ? 2021 : soul.idle, time: bowing ? at.bow! : ms / 1e3 + i, loop: !bowing, shown: at.there > 0 },
        now,
      );
    });
    if (ms > END.gone) {
      this.playing.delete(MOMENT.end);
      this.dropSouls();
      this.wall(null, 0);
    }
  }

  whole = (from: Pair, to: Pair): boolean => {
    const ground = this.floor(to[0], to[1]);
    for (let t = 0.5; t < 1; t += 0.05) if (Math.abs(this.floor(from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t) - ground) > 1.5) return false;
    return true;
  };

  dropSouls(): void {
    for (const soul of this.souls) {
      soul.figure.dispose();
      soul.look.dispose();
    }
    this.souls = [];
    this.players?.dispose();
    this.players = null;
  }

  wall(far: number | null, ms: number): void {
    if (far === null) {
      if (this.light) {
        this.hook.remove(this.light);
        this.light.geometry.dispose();
        this.light.material.dispose();
        this.light = null;
      }
      return;
    }
    if (!this.light) {
      this.light = new Mesh(
        new CylinderGeometry(1, 1, 1, 72, 1, true),
        new ShaderMaterial({
          transparent: true,
          depthWrite: false,
          side: 2,
          blending: 2,
          toneMapped: false,
          uniforms: { show: { value: 1 } },
          vertexShader: `varying float vUp; void main() { vUp = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
          fragmentShader: `varying float vUp; uniform float show; void main() { float a = smoothstep(0., .45, vUp) * smoothstep(1., .5, vUp); gl_FragColor = vec4(vec3(1., .78, .42) * a * a * show, 1.); }`,
        }),
      );
      this.light.name = 'moment light';
      this.light.renderOrder = 703;
      this.light.frustumCulled = false;
      this.hook.add(this.light);
    }
    this.light.position.set(PLATFORM[0], this.floor(PLATFORM[0], PLATFORM[1] - 6) + 1, -PLATFORM[1]);
    this.light.scale.set(Math.max(0.5, far), 13, Math.max(0.5, far));
    this.light.material.uniforms.show!.value = 0.55 * Math.min(1, (ms - END.bursts) / 150) * Math.max(0, 1 - far / 96);
  }

  rooms(now: number): void {
    const { run } = this.s;
    const room = roomAt(this.me.x, this.me.y, this.room);
    if (room !== this.room) {
      this.room = room;
      this.quietUntil = Math.max(this.quietUntil, now + ROOM_QUIET_MS);
      this.unsaid = now > (this.named.get(room) ?? -Infinity) + ROOM_AGAIN_MS ? { room, since: Math.max(now, this.quietUntil) } : null;
    }
    if (this.unsaid && now >= this.quietUntil) {
      const { room: name, since } = this.unsaid;
      if (now > since + ROOM_LATE_MS || [...this.saidAt.values()].some((said) => now < said + 4920)) this.unsaid = null;
      else if (this.visible && !run.boss && !this.playing.size) {
        const text = cryptLabel('room', name);
        this.unsaid = null;
        if (text) {
          this.named.set(name, now);
          this.banner.show({ land: text, area: '', large: 'land' });
        }
      }
    }
    const track = this.music('') ?? 0;
    if (track !== this.track) {
      this.track = track;
      this.s.retune();
    }
  }

  glance(now: number): void {
    const { hook, look } = this;
    const offset = hook?.glance;
    if (!hook || !offset) return;
    const glances = look && GLANCES[look.id];
    const ms = look ? now - look.at : 0;
    if (!look || !glances || ms > glances.at(-1)!.until || this.s.calm) {
      if (offset.yaw || offset.pitch) offset.yaw = offset.pitch = 0;
      this.look = null;
      return;
    }
    if (ms < glances[0]!.from) return;
    const { camera } = hook;
    const m = camera.matrixWorld.elements;
    const eye = camera.position;
    const angles = (x: number, y: number, z: number) => ({ yaw: Math.atan2(-z, x), pitch: -Math.asin(y / Math.hypot(x, y, z)) });
    const forward = angles(-m[8], -m[9], -m[10]);
    const view = { yaw: forward.yaw - offset.yaw, pitch: forward.pitch - offset.pitch, fov: (camera.fov * Math.PI) / 180, aspect: camera.aspect };
    const yaw = this.s.d.o.game.cameraYaw?.() ?? view.yaw;
    if (Number.isNaN(look.yaw)) {
      look.yaw = yaw;
      look.pitch = view.pitch;
    }
    if (look.letGo === Infinity && (Math.abs(wrap(yaw - look.yaw)) > LOOKED_AWAY || Math.abs(view.pitch - look.pitch) > LOOKED_AWAY)) look.letGo = ms;
    let turnYaw = 0;
    let turnPitch = 0;
    for (const { at: [x, y], up = 0, from, until } of glances) {
      const weight = glanceWeight(ms, from, until, look.letGo);
      if (!weight) continue;
      const turn = glanceToward(view, angles(x - eye.x, this.floor(x, y) + up - eye.y, -y - eye.z));
      turnYaw += turn.yaw * weight;
      turnPitch += turn.pitch * weight;
    }
    offset.yaw = turnYaw;
    offset.pitch = turnPitch;
  }

  shake(name: 'light' | 'hard' | 'heavy' | 'rumble', at: number[]): void {
    if (this.s.calm) return;
    const felt = shakeFalloff(this.far(at));
    if (felt > 0) this.shakes.push({ name, at: performance.now(), felt });
  }

  shiver(now: number): void {
    this.glance(now);
    if (!this.shakes.length || !this.hook) return;
    const { camera } = this.hook;
    const { right, up } = this;
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    up.setFromMatrixColumn(camera.matrixWorld, 1);
    for (let i = this.shakes.length - 1; i >= 0; i--) {
      const { name, at, felt } = this.shakes[i]!;
      const shake = shakeAt(name, (now - at) / 1e3);
      if (shake) camera.position.addScaledVector(right, (shake.aside * felt) / UNITS).addScaledVector(up, (shake.up * felt) / UNITS);
      else this.shakes.splice(i, 1);
    }
    camera.updateMatrixWorld();
  }

  frame(now: number, me: Point): void {
    if (!this.inside || !this.hook) return;
    this.me = { x: me.x / UNITS, y: me.y / UNITS };
    this.lamps(now);
    this.stone(now);
    this.comes(now);
    this.pieces(now);
    this.end(now);
    this.rooms(now);
  }

  reset(): void {
    this.past.clear();
    this.playing.clear();
    this.lit.clear();
    this.dark.clear();
    this.saidAt.clear();
    this.named.clear();
    this.shakes.length = 0;
    this.gate = { shut: false, at: -Infinity };
    this.fell = Infinity;
    this.rose = -Infinity;
    this.laid = this.hung = -1;
    this.won = false;
    this.room = null;
    this.track = 0;
    for (const boss of [...this.figures.keys()]) this.drop(boss);
    this.dropSouls();
    this.wall(null, 0);
    this.look = this.unsaid = null;
    this.glance(0);
    this.fires = null;
    this.banner.clear();
  }

  dispose(): void {
    this.reset();
    this.inside = false;
    this.stop();
    this.bars.dispose();
    this.ribs.dispose();
    this.hook?.remove(this.anchor);
    this.banner.el.remove();
  }
}
