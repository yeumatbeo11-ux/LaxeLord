import { Vector3 } from 'three';
import { pointFor, type AnimSnd, type Fx, type FxKinds, type FxRun } from './fx.js';
import { FRAME_SECONDS } from '../audio/sound-ids.js';
import { sampleKey } from '../assets/fx-player/keys.js';
import type { FxBatch } from '../assets/fx-player/batch.js';
import { FxPack } from './fx-pack.js';
import { createSkillSounds, type SkillSoundSettings, type SkillSounds, type SoundParts } from './skill-sounds.js';
import { StateIcons } from './state-icons.js';
import { SwingTrail } from './swing-trail.js';
import { ThrownWeapons, type ThrownWeapon } from './thrown-weapons.js';
import type { FxEvent, FxInfo, FxScene, FxSound, FxView, FxWorld, Quality } from './types.js';

export const LINES = ['fighter', 'mechanician', 'blade', 'ranger', 'knight', 'atalanta', 'magician', 'priest'] as const;
export type SkillLine = (typeof LINES)[number];
export type CastKind = 'area' | 'bolt' | 'melee' | 'buff';

export const lineOf = (classId: number): SkillLine => LINES[(((classId - 1) % 8) + 8) % 8]!;

interface SkillBudget {
  particles: number;
  vertices: number;
  density: number;
  total: number;
}

const BUDGETS: Record<Quality, SkillBudget> = {
  phone: { particles: 300, vertices: 4e3, density: 0.6, total: 700 },
  tablet: { particles: 500, vertices: 6e3, density: 0.8, total: 1200 },
  desktop: { particles: 900, vertices: 1e4, density: 1, total: 2400 },
};

const FAR = 1300;
const JOB_EXPIRY_S = 0.8;
const AIM_CONE = Math.cos(0.45);
const AIM_RANGE = 480;
const ARC = 0.07;
const TAIL_HALF = 1.2;
const REVERSED_FAMILY = 2101;
const AREA_RADIUS = 16;
const LONG_STATE_S = 10;
const AURA_EXTRA_S = 2.5;
const MIN_SHOT_SPEED = 300;
const CALM_DENSITY = 0.4;
const NO_TARGETS: number[] = [];
const THROWN_WEAPON = 42534100;
const DEFAULT_HIT_SOUNDS = [12053];
const HIT_SOUNDS: Record<number, number[]> = { 2808: [12053, 12086], 2809: [12053, 12068] };
const HIT_VOLUME_SPREAD = 0.2;
const COPIED_STATE = 19990;
const COPIED_ICON_FROM = 11090;
const COPIED_STATE_FROM = 14e3;

const JOB_FX = 1;
const JOB_SOUND = 2;
const JOB_SHOT = 3;

export interface SkillSeq {
  pack: string;
  family?: number;
  fx?: [number, number, number][];
  snd?: AnimSnd[];
  shot?: [number, number, number, number][];
  hit?: number;
  land?: boolean;
  trail?: [number, number, number, number, number];
}

export interface SkillDef {
  base?: boolean;
  seqs: number[];
  kind?: string;
  aura?: [number, number][];
  radius: [number, number];
}

export interface SkillTable {
  fallback: Record<string, number> & { shot: number; bolt: number; ground: number };
  icons: Record<number, number>;
  states: Record<number, [number, number]>;
  parts: SoundParts;
  seqs: Record<number, SkillSeq>;
  families: Record<number, { reach?: number; both?: boolean; name?: string }>;
  defaultWeapon: Record<string, number>;
  hits: Record<number, number[]>;
  trails: Record<number, number>;
  flight: Record<number, { arc?: boolean; tail?: number }>;
  skills: Record<number, SkillDef>;
}

export interface GroundArea {
  x: number;
  y: number;
  z: number;
  radius: number;
  seconds: number;
  effect?: number;
}

export interface SkillFx {
  ready: Promise<void>;
  sound: FxSound;
  unknown: Set<number>;
  event(event: FxEvent): void;
  castStarted(entity: number, skillId: number, target?: number | null, targets?: number[]): void;
  attackStarted(entity: number, target: number): void;
  kinds: FxKinds;
  material(entity: number): number;
  playSequence(entity: number, seq: number, target?: number): boolean;
  area(key: number, area: GroundArea): void;
  endArea(key: number): void;
  preload(classId: number): Promise<void>;
  setIcons(on: boolean): void;
  frame(dt: number): void;
  info(): FxInfo;
  tune(quality: Quality): void;
  clear(): void;
  dispose(): void;
}

interface Job {
  job: number;
  at: number;
  entity: number;
  target: number;
  pack: string;
  id: number;
  impact: number;
  speed: number;
  volume: number;
  bank: number;
  skill: boolean;
  by: number;
}

interface Shot {
  inst: FxRun | null;
  more: null;
  serial: number;
  caster: number;
  target: number;
  pack: string;
  impact: number;
  speed: number;
  done: number;
  far: number;
  arc: number;
  z: number;
  end: Float32Array;
  tail: SwingTrail | null;
  launched: number;
  weapon: ThrownWeapon | null;
  seq: number;
  missed: boolean;
}

interface Seen {
  seq: number;
  startMs: number;
  seen: number;
  dead: boolean;
}

interface Cast {
  seq: number;
  until: number;
  targets: Set<number>;
}

interface StateRun {
  id: number;
  state: number;
  pack: FxPack;
  inst: FxRun;
  serial: number;
  endMs: number;
  again: number;
}

interface Aura {
  state: number;
  effect: number;
  pack: string;
  targets: number[];
  wide: boolean;
  until: number;
}

interface AreaRun {
  key: number;
  pack: FxPack;
  inst: FxRun;
  serial: number;
  until: number;
}

interface Flash {
  id: number;
  keys: Float32Array;
  time: number;
  end: number;
}

export function createSkillFx(options: {
  scene: FxScene;
  world: FxWorld;
  base: Fx;
  folder?: string;
  icons?: boolean;
  kindOf?: (skillId: number) => CastKind | undefined;
}): SkillFx {
  const { scene, world, base } = options;
  const folder = options.folder ?? '/fx2/';
  let budget = BUDGETS[scene.quality];
  let table: SkillTable | null = null;
  let sounds: SkillSounds | null = null;
  let icons: StateIcons | null = null;
  let showIcons = options.icons ?? true;
  let disposed = false;
  let clock = 0;
  let tick = 0;
  let self = 0;
  let selfLine: SkillLine | null = null;
  const packs = new Map<string, FxPack>();
  const loading = new Map<string, Promise<void>>();
  const loaded: FxPack[] = [];
  const point = new Vector3();
  const spot = new Float32Array(3);
  const hand = new Float32Array(3);
  const near = new Float32Array(3);
  const tip = new Float32Array(3);
  const listener = new Float32Array(3);
  const view: FxView = {
    right: new Float32Array(3),
    up: new Float32Array(3),
    back: new Float32Array(3),
    pos: new Float32Array(3),
  };
  const jobs: Job[] = Array.from({ length: 128 }, () => ({
    job: 0,
    at: 0,
    entity: 0,
    target: 0,
    pack: 'common',
    id: 0,
    impact: 0,
    speed: 0,
    volume: 0,
    bank: 0,
    skill: false,
    by: 0,
  }));
  const shots: Shot[] = Array.from({ length: 24 }, () => ({
    inst: null,
    more: null,
    serial: 0,
    caster: 0,
    target: 0,
    pack: 'common',
    impact: 0,
    speed: 0,
    done: 0,
    far: 0,
    arc: 0,
    z: 0,
    end: new Float32Array(3),
    tail: null,
    launched: 0,
    weapon: null,
    seq: 0,
    missed: false,
  }));
  const thrown = new ThrownWeapons(scene, world);
  const swings = Array.from({ length: 12 }, () => new SwingTrail());
  const tails = Array.from({ length: 12 }, () => new SwingTrail());
  const seen = new Map<number, Seen>();
  const casts = new Map<number, Cast>();
  const states: StateRun[] = [];
  const auras: Aura[] = [];
  const areas: AreaRun[] = [];
  const flashes: Flash[] = [];
  const unknown = new Set<number>();
  const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const calm = (): boolean => reduced?.matches ?? false;
  const density = (): number => budget.density * (calm() ? CALM_DENSITY : 1);

  function pack(name: string): Promise<void> {
    const pending = loading.get(name);
    if (pending) return pending;
    const promise = FxPack.load(name, folder, anchor, budget)
      .then((p) => {
        p.player.density = density();
        if (disposed) p.dispose(scene);
        else {
          packs.set(name, p);
          loaded.push(p);
          scene.add(p.batch.mesh);
        }
      })
      .catch((error) => {
        console.warn(`skillfx: no effects of ${name}`, error);
        loading.delete(name);
      });
    loading.set(name, promise);
    sounds?.want(name);
    return promise;
  }

  function toFx(out: Float32Array, at: number): void {
    out[at] = point.x * 25;
    out[at + 1] = -point.z * 25;
    out[at + 2] = point.y * 25;
  }

  function anchor(entity: number, name: string, out: Float32Array, at: number): boolean {
    if (entity < 0) {
      const ground = grounds.get(entity);
      if (ground) {
        out[at] = ground[0]!;
        out[at + 1] = ground[1]!;
        out[at + 2] = ground[2]!;
      }
      return !!ground;
    }
    if (name !== '0' && name !== 'bound' && name !== 'buf') {
      const bone = scene.entityBone(entity, name);
      if (bone) {
        point.setFromMatrixPosition(bone.matrixWorld);
        toFx(out, at);
        return true;
      }
    }
    if (scene.entityPoint(entity, name === 'buf' ? 'head' : /monc|SWP|swt/.test(name) ? 'hand' : pointFor(name), point)) {
      toFx(out, at);
      return true;
    }
    return false;
  }

  const grounds = new Map<number, Float32Array>();
  const distanceTo = (at: Float32Array): number =>
    Math.hypot(at[0]! - listener[0]!, at[1]! - listener[1]!, at[2]! - listener[2]!);

  function axis(out: Float32Array, offset: number, scale: number): void {
    const m = scene.camera.matrixWorld.elements;
    out[0] = m[offset]! * scale;
    out[1] = -m[offset + 2]! * scale;
    out[2] = m[offset + 1]! * scale;
  }

  function placeView(): void {
    axis(view.right, 0, 1);
    axis(view.up, 4, 1);
    axis(view.back, 8, 1);
    axis(view.pos, 12, 25);
    if (!(self && anchor(self, 'bound', listener, 0))) listener.set(view.pos);
  }

  function crowded(entity: number, target: number): boolean {
    if (entity === self || target === self) return false;
    let particles = 0;
    for (const p of loaded) particles += p.player.particles;
    return particles > budget.total;
  }

  function spawn(name: string, id: number, entity: number, time = 0, forever = false): FxRun | null {
    const p = packs.get(name);
    const def = p?.defs.get(id);
    if (!p || !def || !anchor(entity, '0', spot, 0) || distanceTo(spot) > FAR) return null;
    if (def.flash && scene.flash && entity > 0 && !calm()) {
      flashes.push({ id: entity, keys: def.flash, time, end: def.flash[2]! });
    }
    const facing = entity > 0 ? (world.entity(entity)?.facing ?? 0) : 0;
    const inst = p.player.spawn(def, entity, facing, time, forever);
    const parts = p.split.get(id) as number[] | undefined;
    if (parts) {
      for (const partId of parts) {
        const part = p.defs.get(partId);
        if (part) p.player.spawn(part, entity, facing, time, forever);
      }
    }
    return inst;
  }

  function playSound(name: string, id: number, entity: number, volume: number): void {
    if (!sounds || !id || !anchor(entity, 'bound', spot, 0)) return;
    const distance = distanceTo(spot);
    const dx = spot[0]! - listener[0]!;
    const dy = spot[1]! - listener[1]!;
    const pan =
      distance < 1
        ? 0
        : Math.max(-0.7, Math.min(0.7, (dx * view.right[0]! + dy * view.right[1]!) / Math.max(distance, 200)));
    if (sounds.play(name, id, volume, distance, pan)) return;
    if (name !== 'common' && sounds.play('common', id, volume, distance, pan)) return;
    base.sound.play?.(id, volume, distance, pan);
  }

  const materialOf = (entity: number): number =>
    world.entity(entity)?.kind === 'player' ? 4 : base.material(entity);
  const families = new Map<number, number>();

  function familyOf(entity: number): number {
    const who = world.entity(entity);
    return (
      families.get(entity) ??
      (who?.kind === 'player' ? (table!.defaultWeapon[lineOf(who.classId as number)] ?? 1501) : 1501)
    );
  }

  function hitSoundOf(entity: number, id: number): number {
    if (id) return id;
    for (const line of table!.seqs[familyOf(entity)]?.snd ?? []) if (line[2] === 2) return line[5];
    return 0;
  }

  function queue(kind: number, delay: number, entity: number, target: number, name: string, id: number, skill: boolean): Job | null {
    for (const job of jobs) {
      if (job.job === 0) {
        job.job = kind;
        job.at = clock + delay;
        job.entity = entity;
        job.target = target;
        job.pack = name;
        job.id = id;
        job.skill = skill;
        job.by = 0;
        return job;
      }
    }
    return null;
  }

  const packFor = (seq: SkillSeq, id: number): string => (seq.pack !== 'common' && fallbacks.has(id) ? 'common' : seq.pack);
  const fallbacks = new Set<number>();

  function schedule(seq: SkillSeq, entity: number, targets: number[], elapsed: number, skill: boolean): void {
    const target = targets[0] ?? 0;
    for (const line of seq.fx ?? []) {
      const delay = line[0] * FRAME_SECONDS - elapsed;
      if (delay < -0.2) continue;
      if (line[1] === 1) queue(JOB_FX, delay, entity, entity, packFor(seq, line[2]), line[2], skill);
      else if (skill) for (const t of targets) queue(JOB_FX, delay, entity, t, packFor(seq, line[2]), line[2], true);
    }
    for (const line of seq.snd ?? []) {
      if (line[2] === 1 || (skill && target)) {
        const delay = line[0] * FRAME_SECONDS - elapsed;
        if (delay < -0.2 || (line[7] < 100 && Math.random() * 100 >= line[7])) continue;
        const job = queue(
          JOB_SOUND,
          delay,
          entity,
          line[2] === 1 ? entity : target,
          seq.pack,
          line[6] && Math.random() < 0.5 ? line[6] : line[5],
          skill,
        );
        if (job) {
          job.bank = line[1];
          job.volume = Math.max(0, Math.min(1, (line[3] + line[4] * (Math.random() - 0.5) * 2) / 100));
        }
      }
    }
    const flight = seq.shot?.find((s) => s[1] === 3);
    const impact = seq.shot?.find((s) => s[1] === 2);
    if (flight) {
      const job = queue(JOB_SHOT, flight[0] * FRAME_SECONDS - elapsed, entity, target, packFor(seq, flight[2]), flight[2], skill);
      if (job) {
        job.impact = impact?.[2] ?? 0;
        job.speed = flight[3];
        if (seq.land && seq.hit) job.by = clock + seq.hit * FRAME_SECONDS - elapsed;
      }
    }
    if (seq.trail && seq.trail[0] * 0.03333333333333333 + seq.trail[3] > elapsed) {
      const reach = table!.families[seq.family ?? 0]?.reach ?? 30;
      const both = table!.families[seq.family ?? 0]?.both;
      for (let h = 0; h < 2; h++) {
        if (!both && h !== +(seq.trail[2] === 2)) continue;
        const swing = swings.find((s) => !s.active);
        if (!swing) break;
        swing.start(entity, table!.trails[seq.trail[1]] ?? 0, seq.trail[3], seq.trail[4]);
        swing.hand = h;
        swing.reach = seq.family === REVERSED_FAMILY || seq.family === 2201 ? -reach : reach;
        swing.delay = seq.trail[0] * FRAME_SECONDS - elapsed;
      }
    }
  }

  function cancel(entity: number, skills: boolean): void {
    for (const job of jobs) if (job.job !== 0 && job.entity === entity && (skills || !job.skill)) job.job = 0;
    for (const swing of swings) if (swing.active && swing.owner === entity) swing.left = 0;
  }

  function run(job: Job): boolean {
    const late = clock - job.at;
    if (late > JOB_EXPIRY_S) return true;
    if (job.job === JOB_SOUND) {
      playSound(
        job.pack,
        job.bank === 4 && job.target !== job.entity ? hitSound(hitSoundOf(job.entity, job.id), job.target) : job.id,
        job.target,
        job.volume,
      );
      return true;
    }
    if (packs.has(job.pack)) {
      if (!crowded(job.entity, job.target)) {
        if (job.job === JOB_FX) spawn(job.pack, job.id, job.target, late > 0.1 ? late : 0);
        else launch(job);
      }
      return true;
    }
    return false;
  }

  const hitSound = (id: number, target: number): number => table!.hits[id]?.[materialOf(target) - 1] ?? id;

  function aimAhead(entity: number): number {
    const who = world.entity(entity);
    if (!who) return 0;
    if (who.isSelf || who.kind === 'player') {
      let best = 0;
      let range = AIM_RANGE;
      const cos = Math.cos(who.facing);
      const sin = Math.sin(who.facing);
      const at = who.pos as { x: number; y: number };
      for (const other of world.entities()) {
        if (other.id === entity || other.dead || other.kind === 'npc') continue;
        const pos = other.pos as { x: number; y: number };
        const dx = pos.x - at.x;
        const dy = pos.y - at.y;
        const distance = Math.hypot(dx, dy);
        if (distance < range && dx * cos + dy * sin >= distance * AIM_CONE) {
          range = distance;
          best = other.id;
        }
      }
      return best;
    }
    return 0;
  }

  function launch(job: Job): void {
    const target = job.target || (world.entity(job.entity)?.aimId as number | undefined) || aimAhead(job.entity);
    const shot = shots.find((s) => !s.inst);
    const p = packs.get(job.pack)!;
    const def = p.defs.get(job.id);
    if (
      !target ||
      !shot ||
      !def ||
      !anchor(job.entity, 'Bip01 R Finger1', hand, 0) ||
      distanceTo(hand) > FAR ||
      !anchor(target, 'bound', shot.end, 0)
    ) {
      return;
    }
    const inst = p.player.spawn(def, job.entity, 0, 0, true);
    const flight = table!.flight[job.id];
    inst.pos.set(hand);
    shot.inst = inst;
    shot.serial = inst.serial;
    shot.caster = job.entity;
    shot.target = target;
    shot.pack = impactPack(job);
    shot.impact = job.impact;
    shot.speed = job.speed || 600;
    shot.done = 0;
    shot.z = hand[2]!;
    shot.launched = clock;
    shot.missed = false;
    shot.seq = job.skill ? 0 : (seen.get(job.entity)?.seq ?? 0);
    shot.weapon = job.id === THROWN_WEAPON ? thrown.empty(job.entity) : null;
    if (shot.weapon) inst.scale = 0;
    shot.far = Math.hypot(shot.end[0]! - hand[0]!, shot.end[1]! - hand[1]!, shot.end[2]! - hand[2]!);
    shot.arc = flight?.arc ? shot.far * ARC : 0;
    if (job.by > 0) shot.speed = Math.max(MIN_SHOT_SPEED, shot.far / Math.max(0.1, job.by - clock));
    shot.tail = flight?.tail ? (tails.find((t) => !t.active) ?? null) : null;
    shot.tail?.start(-1, table!.trails[427e5] ?? 0, Infinity, flight!.tail! * FRAME_SECONDS);
  }

  const impactPack = (job: Job): string => (fallbacks.has(job.impact) ? 'common' : job.pack);

  function flyShots(dt: number): void {
    for (const shot of shots) {
      const inst = shot.inst;
      if (!inst) continue;
      if (inst.serial !== shot.serial) {
        endShot(shot);
        continue;
      }
      anchor(shot.target, 'bound', shot.end, 0);
      const pos = inst.pos;
      const flat = pos[2]! - lift(shot);
      const dx = shot.end[0]! - pos[0]!;
      const dy = shot.end[1]! - pos[1]!;
      const dz = shot.end[2]! - flat;
      const distance = Math.hypot(dx, dy, dz);
      const step = shot.speed * dt;
      if (distance <= step || clock - shot.launched > 3) {
        const { impact, pack: name, target } = shot;
        packs.get(packOf(inst))?.player.stop(inst);
        if (distance <= step) shotHit(shot);
        endShot(shot);
        if (impact) spawn(name, impact, target);
        continue;
      }
      shot.done = Math.min(1, (shot.done * shot.far + step) / Math.max(1, shot.far));
      pos[0]! += (dx / distance) * step;
      pos[1]! += (dy / distance) * step;
      const z = flat + (dz / distance) * step + lift(shot);
      const climb = shot.arc ? (Math.cos(shot.done * Math.PI) * Math.PI * shot.arc) / shot.far : 0;
      packs.get(packOf(inst))!.player.aim(inst, dx / distance, dy / distance, dz / distance + climb);
      pos[2] = z;
      if (shot.weapon) thrown.place(shot.weapon, pos, dx / distance, dy / distance, dz / distance + climb);
      if (shot.tail) {
        const flatDistance = Math.hypot(dx, dy) || 1;
        const sx = (-dy / flatDistance) * TAIL_HALF;
        const sy = (dx / flatDistance) * TAIL_HALF;
        shot.tail.push(pos[0]! - sx, pos[1]! - sy, z, pos[0]! + sx, pos[1]! + sy, z);
      }
    }
  }

  const lift = (shot: Shot): number => (shot.arc ? Math.sin(shot.done * Math.PI) * shot.arc : 0);

  function packOf(inst: FxRun): string {
    for (const p of loaded) if (p.defs.get(inst.def.id) === inst.def) return p.name;
    return 'common';
  }

  function endShot(shot: Shot): void {
    shot.inst = null;
    if (shot.weapon) {
      thrown.land(shot.weapon);
      shot.weapon = null;
    }
    if (shot.tail) {
      shot.tail.left = 0;
      shot.tail = null;
    }
  }

  function shotHit(shot: Shot): void {
    if (!shot.seq || shot.missed) return;
    const own = table!.seqs[shot.seq]?.snd?.find((line) => line[2] === 2)?.[5];
    for (const id of own ? [own] : (HIT_SOUNDS[shot.seq] ?? DEFAULT_HIT_SOUNDS)) {
      playSound('common', hitSound(id, shot.target), shot.target, 1 - HIT_VOLUME_SPREAD * Math.random());
    }
  }

  function trailsFrame(dt: number): void {
    for (const tail of tails) if (tail.active) tail.tick(dt);
    for (const swing of swings) {
      if (!swing.active) continue;
      if (swing.delay > 0) swing.delay -= dt;
      else {
        if (swing.left > 0) {
          swing.left -= dt;
          if (!sampleSwing(swing)) swing.left = 0;
        }
        swing.tick(dt);
      }
    }
  }

  function sampleSwing(swing: SwingTrail): boolean {
    const reversed = swing.reach < 0;
    const side = swing.hand ? 'L' : 'R';
    const bone =
      scene.entityBone(
        swing.owner,
        reversed
          ? swing.hand
            ? 'Bip01 L Hand'
            : 'Bip01 R Hand'
          : swing.hand
            ? 'Bip01 L fixed'
            : 'Bip01 R fixed',
      ) ?? scene.entityBone(swing.owner, side === 'L' ? 'Bip01 L Hand' : 'Bip01 R Hand');
    if (!bone) return false;
    const m = bone.matrixWorld.elements;
    const column = reversed ? 0 : 4;
    const sign = reversed ? 1 : -1;
    const length = Math.hypot(m[column]!, m[column + 1]!, m[column + 2]!) || 1;
    const reach = ((Math.abs(swing.reach) / 25) * sign) / length;
    for (let k = 0; k < 2; k++) {
      const along = reach * (k ? 1 : 0.35);
      const out = k ? tip : near;
      point.set(m[12]! + m[column]! * along, m[13]! + m[column + 1]! * along, m[14]! + m[column + 2]! * along);
      toFx(out, 0);
    }
    swing.push(near[0]!, near[1]!, near[2]!, tip[0]!, tip[1]!, tip[2]!);
    return true;
  }

  function watchAnims(): void {
    tick++;
    const now = world.timeMs;
    for (const entity of world.entities()) {
      if (entity.isSelf && (self !== entity.id || !selfLine)) {
        self = entity.id;
        selfLine = lineOf(entity.classId as number);
        void pack(selfLine);
      }
      if (entity.kind !== 'player') continue;
      let state = seen.get(entity.id);
      if (!state) seen.set(entity.id, (state = { seq: -1, startMs: -1, seen: 0, dead: entity.dead }));
      state.seen = tick;
      if (state.seq === entity.animSeq && state.startMs === entity.animStartMs) continue;
      const elapsed = (now - entity.animStartMs) / 1e3;
      cancel(entity.id, entity.dead && !state.dead);
      state.seq = entity.animSeq;
      state.startMs = entity.animStartMs;
      state.dead = entity.dead;
      const seq = table!.seqs[entity.animSeq];
      if (seq?.family) {
        families.set(entity.id, seq.family);
        schedule(seq, entity.id, NO_TARGETS, elapsed, false);
      }
    }
    if (tick % 64 == 0) seen.forEach(forget);
  }

  const forget = (state: Seen, id: number): void => {
    if (state.seen < tick - 1) {
      seen.delete(id);
      families.delete(id);
      casts.delete(id);
    }
  };

  function damaged(event: Extract<FxEvent, { t: 'damage' }>): void {
    if (!table || event.kind === 'miss' || event.kind === 'block' || event.casterId === event.targetId) return;
    const cast = casts.get(event.casterId);
    if (cast && clock < cast.until) {
      if (cast.targets.has(event.targetId)) return;
      cast.targets.add(event.targetId);
      const seq = table.seqs[cast.seq];
      for (const line of seq?.fx ?? []) {
        if (line[1] === 2) queue(JOB_FX, 0, event.casterId, event.targetId, packFor(seq!, line[2]), line[2], true);
      }
      return;
    }
    for (const shot of shots) {
      if (shot.inst && shot.caster === event.casterId) {
        shot.target = event.targetId;
        return;
      }
    }
    const seq = table.seqs[seen.get(event.casterId)?.seq ?? 0];
    if (!seq?.family || seq.shot) return;
    let first = true;
    for (const line of seq.fx ?? []) {
      if (line[1] === 2 && first) {
        first = false;
        spawn('common', line[2], event.targetId);
      }
    }
    for (const line of seq.snd ?? []) {
      if (line[2] === 2) {
        playSound('common', hitSound(line[5], event.targetId), event.targetId, line[3] / 100);
        break;
      }
    }
  }

  function cast(entity: number, seqId: number, seq: SkillSeq, targets: number[]): void {
    void pack(seq.pack);
    cancel(entity, true);
    casts.set(entity, {
      seq: seqId,
      until: clock + Math.max(1.5, ((seq.hit ?? 30) + 30) * FRAME_SECONDS),
      targets: new Set(targets),
    });
    schedule(seq, entity, targets, 0, true);
  }

  function seqFor(skill: SkillDef, entity: number): number {
    const who = world.entity(entity);
    if (who && skill.seqs.includes(who.animSeq)) return who.animSeq;
    const family = table!.families[familyOf(entity)];
    const variant = family?.both ? 2 : +!!/2$|pike|staff/.test(family?.name ?? '');
    return skill.seqs[Math.min(variant, skill.seqs.length - 1)]!;
  }

  function fallbackCast(entity: number, skillId: number, targets: number[]): void {
    unknown.add(skillId);
    const who = world.entity(entity);
    const target = targets[0] ?? 0;
    const other = target && target !== entity ? world.entity(target) : undefined;
    const fallback = table!.fallback;
    const whoPos = who?.pos as { x: number; y: number } | undefined;
    const otherPos = other?.pos as { x: number; y: number } | undefined;
    const distance = who && other ? Math.hypot(whoPos!.x - otherPos!.x, whoPos!.y - otherPos!.y) : 0;
    const kind: CastKind =
      options.kindOf?.(skillId) ?? (other ? (targets.length > 1 ? 'area' : distance > 75 ? 'bolt' : 'melee') : 'buff');
    cancel(entity, true);
    if (kind === 'bolt') {
      const job = queue(JOB_SHOT, 0.5, entity, target, 'common', fallback.shot, true);
      if (job) {
        job.impact = fallback.bolt;
        job.speed = 600;
      }
    } else if (kind === 'buff' || !targets.length) queue(JOB_FX, 0.1, entity, entity, 'common', fallback[kind]!, true);
    else for (const t of targets) queue(JOB_FX, 0.5, entity, t, 'common', fallback[kind]!, true);
  }

  function stopStates(entity: number, state: number | null): void {
    for (let i = states.length - 1; i >= 0; i--) {
      const run = states[i]!;
      if (run.id !== entity || (state !== null && run.state !== state)) continue;
      if (run.inst.serial === run.serial) run.pack.player.stop(run.inst);
      states.splice(i, 1);
    }
  }

  function effectChanged(event: Extract<FxEvent, { t: 'effect' }>): void {
    if (event.op === 'cleared' || event.op === 'removed') {
      const state = event.op === 'cleared' ? null : event.effect.id;
      stopStates(event.id, state);
      icons?.remove(event.id, state);
      return;
    }
    const { id, remainingMs } = event.effect;
    const lasting = remainingMs === null || remainingMs > 0;
    const endMs = remainingMs === null ? Infinity : world.timeMs + remainingMs;
    if (lasting && remainingMs !== null && world.entity(event.id)?.kind === 'player') icons?.set(event.id, id, endMs);
    const aura = auras.find(
      (a) => a.state === id && a.until > clock && packs.has(a.pack) && (a.wide || a.targets.includes(event.id)),
    );
    const fx = aura?.effect ?? table?.states[id]?.[0];
    const name = aura?.pack ?? 'common';
    if (!fx) return;
    const running = states.find((s) => s.id === event.id && s.state === id && (s.again || s.inst.serial === s.serial));
    if (running) {
      running.endMs = endMs;
      return;
    }
    if (aura && crowded(event.id, event.id)) return;
    const keep = lasting && !(aura && (calm() || endMs - world.timeMs > LONG_STATE_S * 1e3));
    const again = aura && keep && !packs.get(name)?.defs.get(fx)?.loop ? fx : 0;
    const inst = spawn(name, fx, event.id, 0, keep && !again);
    if (inst && keep) {
      states.push({ id: event.id, state: id, pack: packs.get(name)!, inst, serial: inst.serial, endMs, again });
    }
  }

  function statesFrame(): void {
    for (const run of states) {
      if (run.again && run.inst.serial !== run.serial && run.endMs - world.timeMs > 700) {
        const inst = spawn(run.pack.name, run.again, run.id);
        if (inst) {
          run.inst = inst;
          run.serial = inst.serial;
        }
      }
    }
    for (let i = states.length - 1; i >= 0; i--) {
      const run = states[i]!;
      if (world.timeMs > run.endMs + 1e3) {
        if (run.inst.serial === run.serial) run.pack.player.stop(run.inst);
        states.splice(i, 1);
      }
    }
    while (auras.length && auras[0]!.until < clock) auras.shift();
    for (let i = areas.length - 1; i >= 0; i--) if (clock > areas[i]!.until) endAreaAt(i);
  }

  function endAreaAt(index: number): void {
    const area = areas[index]!;
    if (area.inst.serial === area.serial) area.pack.player.stop(area.inst);
    areas.splice(index, 1);
  }

  function clear(): void {
    for (const p of loaded) p.player.clear();
    for (const shot of shots) {
      shot.inst = null;
      shot.tail = null;
      shot.weapon = null;
    }
    thrown.clear();
    for (const swing of swings) swing.active = false;
    for (const tail of tails) tail.active = false;
    for (const job of jobs) job.job = 0;
    for (const flash of flashes) scene.flash?.(flash.id, 0);
    states.length = auras.length = areas.length = flashes.length = 0;
    grounds.clear();
    seen.clear();
    casts.clear();
    families.clear();
    icons?.clear();
    self = 0;
  }

  const headOf = (entity: number, out: Float32Array): boolean => scene.entityPoint(entity, 'head', point) && (toFx(out, 0), true);
  const drawExtras = (batch: FxBatch): void => {
    for (const swing of swings) if (swing.active) swing.draw(batch);
    for (const tail of tails) if (tail.active) tail.draw(batch);
    if (showIcons) icons?.draw(batch, view, world.timeMs, headOf, spot);
  };

  const tableReady = (async () => {
    const response = await fetch(`${folder}table.json`);
    if (!response.ok) throw Error(`table.json: ${response.status}`);
    const json = (await response.json()) as SkillTable;
    if (!disposed) {
      for (const id of Object.values(json.fallback)) fallbacks.add(id);
      json.icons[COPIED_STATE] = json.icons[COPIED_ICON_FROM] ?? 0;
      json.states[COPIED_STATE] = json.states[COPIED_STATE_FROM] ?? [0, 0];
      sounds = createSkillSounds(folder, json.parts, base.sound.settings as SkillSoundSettings);
      icons = new StateIcons(json.icons);
      await pack('common');
      table = json;
    }
  })();

  return {
    ready: Promise.all([base.ready, tableReady]).then(() => undefined),
    sound: base.sound,
    unknown,
    event(event) {
      base.event(event);
      if (table) {
        switch (event.t) {
          case 'damage':
            if (event.kind === 'miss' || event.kind === 'block') {
              for (const shot of shots) if (shot.inst && shot.caster === event.casterId) shot.missed = true;
            }
            damaged(event);
            break;
          case 'effect':
            effectChanged(event);
            break;
          case 'despawn':
            stopStates(event.id, null);
            cancel(event.id, true);
            icons?.remove(event.id, null);
            seen.delete(event.id);
            casts.delete(event.id);
            families.delete(event.id);
            break;
          case 'mapChange':
            clear();
        }
      }
    },
    castStarted(entity, skillId, target, targets) {
      const skill = table?.skills[Math.floor(skillId / 10)];
      if (!table || skill?.base) {
        base.castStarted(entity, skillId, target);
        return;
      }
      const list = targets?.length ? targets.slice(0, 10) : target ? [target] : NO_TARGETS;
      if (!skill) {
        fallbackCast(entity, skillId, list);
        return;
      }
      const seqId = seqFor(skill, entity);
      const seq = table.seqs[seqId];
      if (!seq) {
        fallbackCast(entity, skillId, list);
        return;
      }
      const hit = list.length || (skill.kind !== 'heal' && skill.kind !== 'buff') ? list : [entity];
      cast(entity, seqId, seq, hit);
      for (const [state, effect] of skill.aura ?? []) {
        auras.push({
          state,
          effect,
          pack: packFor(seq, effect),
          targets: hit,
          wide: skill.radius[1] > 0,
          until: clock + (seq.hit ?? 0) * FRAME_SECONDS + AURA_EXTRA_S,
        });
      }
    },
    attackStarted: (entity, target) => base.attackStarted(entity, target),
    kinds: base.kinds,
    material: (entity) => materialOf(entity),
    playSequence(entity, seqId, target) {
      const seq = table?.seqs[seqId];
      if (!seq || seq.family) return false;
      cast(entity, seqId, seq, target ? [target] : NO_TARGETS);
      return true;
    },
    area(key, area) {
      const index = areas.findIndex((a) => a.key === key);
      if (index >= 0) endAreaAt(index);
      const id = -1 - Math.abs(key);
      const effect = area.effect ?? table?.fallback.ground ?? 0;
      grounds.set(id, new Float32Array([area.x, area.y, area.z + 2]));
      const inst = spawn('common', effect, id, 0, true);
      if (inst) {
        inst.scale = Math.max(0.2, area.radius / AREA_RADIUS);
        areas.push({ key, pack: packs.get('common')!, inst, serial: inst.serial, until: clock + area.seconds });
      }
    },
    endArea(key) {
      const index = areas.findIndex((a) => a.key === key);
      if (index >= 0) endAreaAt(index);
    },
    async preload(classId) {
      await tableReady.catch(() => undefined);
      await pack(lineOf(classId));
    },
    setIcons(on) {
      showIcons = on;
    },
    frame(dt) {
      base.frame(dt);
      if (!table) return;
      clock += dt;
      watchAnims();
      placeView();
      for (const job of jobs) if (job.job !== 0 && job.at <= clock && run(job)) job.job = 0;
      flyShots(dt);
      thrown.frame();
      trailsFrame(dt);
      statesFrame();
      for (const p of loaded) p.frame(dt, view, p.name === 'common' ? drawExtras : undefined);
      for (let i = flashes.length - 1; i >= 0; i--) {
        const flash = flashes[i]!;
        flash.time += dt;
        const over = flash.time > flash.end;
        scene.flash?.(flash.id, over ? 0 : Math.min(1, Math.max(0, sampleKey(flash.keys, flash.time, 0) / 3)));
        if (over) flashes.splice(i, 1);
      }
      if (tick % 16 == 0) {
        sounds?.update();
        for (const p of loaded) p.player.density = density();
      }
    },
    info() {
      const info = base.info();
      for (const p of loaded) {
        info.effects += p.player.running;
        info.particles += p.player.particles;
        info.vertices += p.batch.vertices;
        info.drawCalls += +(p.batch.indices > 0);
      }
      return info;
    },
    tune(quality) {
      budget = BUDGETS[quality];
      for (const p of loaded) p.player.density = density();
    },
    clear() {
      base.clear();
      clear();
    },
    dispose() {
      disposed = true;
      clear();
      for (const p of loaded) p.dispose(scene);
      loaded.length = 0;
      packs.clear();
      sounds?.dispose();
      base.dispose();
    },
  };
}
