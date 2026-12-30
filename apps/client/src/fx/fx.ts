import { TextureLoader, Vector3, type Texture } from 'three';
import { emoteByCode } from '../data/emotes.js';
import { FxBatch } from '../assets/fx-player/batch.js';
import { sampleKey } from '../assets/fx-player/keys.js';
import { readEffects } from '../assets/fx-player/effects.js';
import { FxPlayer } from '../assets/fx-player/player.js';
import {
  ELAPSED_EFFECTS,
  EFFECT_LEVEL_UP,
  EFFECT_REVIVE,
  FRAME_SECONDS,
  SKILL_EXTRAS,
  SOUND_ITEM_USED,
  SOUND_LEVEL_UP,
  SOUND_REVIVE,
} from '../audio/sound-ids.js';
import { DULL_STEP_VOLUME, StepMixer } from '../audio/steps.js';
import { createSound, distanceVolume } from '../audio/sound.js';
import { VoiceLimiter } from './voice-limiter.js';
import type {
  AnchorPoint,
  FxEntity,
  FxEvent,
  FxInfo,
  FxScene,
  FxSound,
  FxView,
  FxWorld,
  Quality,
} from './types.js';

export type EffectDefs = ReturnType<typeof readEffects>;
export type EffectDef = EffectDefs extends Map<number, infer D> ? D : never;
export type FxRun = ReturnType<FxPlayer['spawn']>;

export type AnimFx = [number, number, number, number?];
export type AnimSnd = [number, number, number, number, number, number, number, number];
export type AnimShot = [number, number, number, number];

export interface AnimSound {
  fx?: AnimFx[];
  snd?: AnimSnd[];
  shot?: AnimShot[];
  hit?: number;
  len?: number;
}

export interface MonsterSound {
  anims: Record<number, AnimSound>;
  ridden?: boolean;
  far?: number;
  material?: number;
  either?: boolean;
  [key: string]: unknown;
}

export interface SoundTable {
  steps: number[];
  hits: Record<number, number[]>;
  templates: Record<number, number>;
  monsters: MonsterSound[];
  pc: Record<number, AnimSound>;
  skills: Record<number, number>;
  states: Record<number, number>;
  [key: string]: unknown;
}

export interface FxKindPack {
  defs: Map<number, EffectDef>;
  player: FxPlayer;
  batch: FxBatch;
  frame(dt: number, view: FxView, extra?: (batch: FxBatch) => void): void;
}

export type FxAnchor = (entity: number, name: string, out: Float32Array, at: number) => boolean;

export interface FxKinds {
  anchor: FxAnchor;
  knows(templateId: number): boolean;
  learn(templateIds: number[], monster: MonsterSound): void;
  add(pack: FxKindPack): void;
}

export interface Fx {
  ready: Promise<void>;
  sound: FxSound;
  event(event: FxEvent): void;
  kinds: FxKinds;
  material(entity: number): number;
  attackStarted(entity: number, target: number): void;
  castStarted(entity: number, skillId: number, target?: number | null): void;
  frame(dt: number): void;
  info(): FxInfo;
  clear(): void;
  dispose(): void;
}

interface Job {
  job: number;
  at: number;
  entity: number;
  target: number;
  id: number;
  impact: number;
  speed: number;
  volume: number;
  spread: number;
  id2: number;
  percent: number;
  bank: number;
  skill: boolean;
  within: number;
}

interface SoundCue {
  bank: number;
  volume: number;
  spread: number;
  id: number;
  id2: number;
  percent: number;
}

interface Shot {
  inst: FxRun | null;
  by: FxPlayer | null;
  serial: number;
  target: number;
  impact: number;
  speed: number;
  end: Float32Array;
}

interface AnimSeen {
  seq: number;
  startMs: number;
  rate: number;
  nextLoop: number;
  seen: number;
  dead: boolean;
}

interface StateRun {
  id: number;
  state: number;
  inst: FxRun;
  serial: number;
}

interface Flash {
  id: number;
  def: EffectDef & { flash: Float32Array };
  time: number;
}

const JOB_FX = 1;
const JOB_SOUND = 2;
const JOB_SHOT = 3;
const JOB_EXPIRY_S = 0.8;
const MAX_HIT_DELAY = 3;
const ELAPSED_FULL_S = 10;
const FAR = 1300;

const BUDGETS: Record<Quality, { particles: number; vertices: number; density: number }> = {
  phone: { particles: 350, vertices: 4e3, density: 0.6 },
  tablet: { particles: 600, vertices: 6e3, density: 0.8 },
  desktop: { particles: 1200, vertices: 12e3, density: 1 },
};

export function pointFor(bone: string): AnchorPoint {
  return /Finger|Hand|Forearm/.test(bone)
    ? 'hand'
    : /Head/.test(bone)
      ? 'head'
      : bone === '0' || /Foot|Calf/.test(bone)
        ? 'feet'
        : 'center';
}

export const baseSkill = (skillId: number): number => Math.floor(skillId / 10) * 10;

export function createFx(options: { scene: FxScene; world: FxWorld; base?: string; sound?: FxSound }): Fx {
  const { scene, world } = options;
  const base = options.base ?? '/fx/';
  const budget = BUDGETS[scene.quality];
  const sound: FxSound = options.sound ?? createSound(base);
  let table: SoundTable | null = null;
  let defs: EffectDefs = new Map();
  let batch: FxBatch | null = null;
  let player: FxPlayer | null = null;
  let sheet: Texture | null = null;
  let clock = 0;
  let tick = 0;
  let disposed = false;
  let self = 0;
  let selfTarget = 0;
  const point = new Vector3();
  const spot = new Float32Array(3);
  const listener = new Float32Array(3);
  const hand = new Float32Array(3);
  const view: FxView = {
    right: new Float32Array(3),
    up: new Float32Array(3),
    back: new Float32Array(3),
    pos: new Float32Array(3),
  };
  const jobs: Job[] = Array.from({ length: 160 }, () => ({
    job: 0,
    at: 0,
    entity: 0,
    target: 0,
    id: 0,
    impact: 0,
    speed: 0,
    volume: 0,
    spread: 0,
    id2: 0,
    percent: 0,
    bank: 0,
    skill: false,
    within: 0,
  }));
  const shots: Shot[] = Array.from({ length: 24 }, () => ({
    inst: null,
    by: null,
    serial: 0,
    target: 0,
    impact: 0,
    speed: 0,
    end: new Float32Array(3),
  }));
  const packs: FxKindPack[] = [];
  const limiter = new VoiceLimiter();
  const steps = new StepMixer();
  const attacking = new Map<number, number>();
  const seen = new Map<number, AnimSeen>();
  const states: StateRun[] = [];
  const flashes: Flash[] = [];

  const toFx = (out: Float32Array, at: number): void => {
    out[at] = point.x * 25;
    out[at + 1] = -point.z * 25;
    out[at + 2] = point.y * 25;
  };

  function anchor(entity: number, name: string, out: Float32Array, at: number): boolean {
    if (name !== '0' && name !== 'bound') {
      const bone = scene.entityBone(entity, name);
      if (bone) {
        point.setFromMatrixPosition(bone.matrixWorld);
        toFx(out, at);
        return true;
      }
    }
    if (scene.entityPoint(entity, pointFor(name), point)) {
      toFx(out, at);
      return true;
    }
    return false;
  }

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

  function spawn(id: number, entity: number, time = 0, forever = false): FxRun | null {
    const pack = defs.has(id) ? null : packs.find((p) => p.defs.has(id));
    const def = pack ? pack.defs.get(id) : defs.get(id);
    const by = pack ? pack.player : player;
    if (!def || !by || !anchor(entity, '0', spot, 0) || distanceTo(spot) > FAR) return null;
    if (def.flash && scene.flash) flashes.push({ id: entity, def: def as Flash['def'], time });
    return by.spawn(def, entity, world.entity(entity)?.facing ?? 0, time, forever);
  }

  function hearing(entity: number): [number, number] | null {
    if (!anchor(entity, 'bound', spot, 0)) return null;
    const distance = distanceTo(spot);
    const dx = spot[0]! - listener[0]!;
    const dy = spot[1]! - listener[1]!;
    return [
      distance,
      distance < 1
        ? 0
        : Math.max(-0.7, Math.min(0.7, (dx * view.right[0]! + dy * view.right[1]!) / Math.max(distance, 200))),
    ];
  }

  function playAt(id: number, entity: number, volume: number, far = 1): void {
    const heard = hearing(entity);
    if (heard) sound.play(id, volume, heard[0] * far, heard[1]);
  }

  function emoteVoice(entity: FxEntity, elapsed: number): void {
    const voice = entity.sex === 2 || elapsed > 0.5 ? undefined : emoteByCode(entity.animSeq)?.voice;
    const heard = voice ? hearing(entity.id) : null;
    if (voice && heard) sound.voice(voice as never, ...heard);
  }

  function playCue(cue: SoundCue, entity: number, onTarget: boolean): void {
    if (cue.percent < 100 && Math.random() * 100 >= cue.percent) return;
    let id = cue.id2 && Math.random() < 0.5 ? cue.id2 : cue.id;
    if (cue.id2 && cue.bank === 8 && sound.has?.(id) === false && world.entity(entity)?.dead) {
      id = id === cue.id ? cue.id2 : cue.id;
    }
    const mount = (cue.bank === 5 || cue.bank === 8) && ridden(entity);
    if (cue.bank === 5) id = table!.steps[0]!;
    if (mount && cue.bank === 5 && sound.paw) {
      ((stepId: number, who: number, volume: number) => {
        const heard = hearing(who);
        const step = heard && distanceVolume(heard[0]) >= 0.01 ? steps.step(who, who === self, heard[0], clock) : null;
        if (step) sound.paw!(stepId, step, step.dull ? volume * DULL_STEP_VOLUME : volume, ...heard!);
      })(id, entity, cueVolume(cue));
    } else {
      if (onTarget && cue.bank === 4) id = table!.hits[id]?.[Math.max(0, materialOf(entity) - 1)] ?? id;
      if (cue.bank === 8) {
        const who = cue.id2 && sound.has?.(id) === false ? world.entity(entity) : undefined;
        if (who && monsterOf(who)?.either) id = id === cue.id ? cue.id2 : cue.id;
        const wait = mount && entity !== self ? steps.silence(clock) : 0;
        if (wait > 0) {
          const later = queue(JOB_SOUND, wait, entity, entity, id, false);
          if (later) {
            later.bank = cue.bank;
            later.volume = cue.volume;
            later.spread = cue.spread;
            later.id2 = 0;
            later.percent = 100;
          }
          return;
        }
        if (!admitVoice(id, entity)) return;
        if (mount) steps.spoken(clock);
      }
      playAt(id, entity, cueVolume(cue), cue.bank === 8 ? farOf(entity) : 1);
    }
  }

  const cueVolume = (cue: SoundCue): number =>
    Math.max(0, Math.min(100, cue.volume + cue.spread * (Math.random() - 0.5) * 2)) / 100;

  function admitVoice(id: number, entity: number): boolean {
    const who = world.entity(entity);
    if (!who || sound.has?.(id) === false || !anchor(entity, 'bound', spot, 0) || distanceVolume(distanceTo(spot) * farOf(entity)) < 0.01) {
      return false;
    }
    return limiter.admit(
      table!.templates[who.form || who.templateId] ?? -1,
      id,
      clock,
      who.anim === 'idle' || who.anim === 'walk' || who.anim === 'run',
      attacking.get(entity) === self || ((who.anim === 'hit' || who.dead) && entity === selfTarget),
    );
  }

  const monsterOf = (entity: FxEntity): MonsterSound | undefined =>
    entity.kind === 'monster' || entity.form
      ? table!.monsters[table!.templates[entity.form || entity.templateId] ?? -1]
      : undefined;
  const ridden = (id: number): boolean => {
    const entity = world.entity(id);
    return !!entity && !!monsterOf(entity)?.ridden;
  };
  const farOf = (id: number): number => {
    const entity = world.entity(id);
    return (entity && monsterOf(entity)?.far) || 1;
  };
  const materialOf = (id: number): number => {
    const entity = world.entity(id);
    return (entity && monsterOf(entity)?.material) || 1;
  };
  const animSound = (entity: FxEntity, seq: number): AnimSound | undefined =>
    entity.kind === 'player' && !entity.form ? table!.pc[seq] : monsterOf(entity)?.anims[seq];

  function queue(kind: number, delay: number, entity: number, target: number, id: number, skill: boolean): Job | null {
    for (const job of jobs) {
      if (job.job === 0) {
        job.job = kind;
        job.at = clock + delay;
        job.entity = entity;
        job.target = target;
        job.id = id;
        job.skill = skill;
        job.within = 0;
        return job;
      }
    }
    return null;
  }

  function schedule(anim: AnimSound, entity: number, target: number, elapsed: number, skill: boolean, rate = 1): void {
    for (const line of anim.fx ?? []) {
      if (line[1] === 1 || skill) {
        const delay = (line[0] * FRAME_SECONDS) / rate - elapsed;
        const job = delay > -0.2 ? queue(JOB_FX, delay, entity, line[1] === 1 ? entity : target, line[2], skill) : null;
        if (job && line[3]) job.within = line[3];
      }
    }
    for (const line of anim.snd ?? []) {
      if (line[2] === 1 || skill) {
        const delay = (line[0] * FRAME_SECONDS) / rate - elapsed;
        const job = delay > -0.2 ? queue(JOB_SOUND, delay, entity, line[2] === 1 ? entity : target, line[5], skill) : null;
        if (job) {
          job.bank = line[1];
          job.volume = line[3];
          job.spread = line[4];
          job.id2 = line[6];
          job.percent = line[7];
        }
      }
    }
    const flight = anim.shot?.find((s) => s[1] === 3);
    const impact = anim.shot?.find((s) => s[1] === 2);
    if (flight && target) {
      const job = queue(JOB_SHOT, (flight[0] * FRAME_SECONDS) / rate - elapsed, entity, target, flight[2], skill);
      if (job) {
        job.impact = skill ? (impact?.[2] ?? 0) : 0;
        job.speed = flight[3];
        if (!skill && anim.hit !== undefined) job.within = (Math.max(0, anim.hit - flight[0]) * FRAME_SECONDS) / rate;
      }
    }
  }

  function cancel(entity: number, skills: boolean): void {
    for (const job of jobs) if (job.job !== 0 && job.entity === entity && (skills || !job.skill)) job.job = 0;
  }

  function run(job: Job): void {
    if (job.job === JOB_FX) spawn(job.id, job.target, job.within);
    else if (job.job === JOB_SOUND) playCue(job, job.target, job.target !== job.entity);
    else {
      const shot = shots.find((s) => !s.inst);
      const pack = defs.has(job.id) ? null : packs.find((p) => p.defs.has(job.id));
      const def = pack ? pack.defs.get(job.id) : defs.get(job.id);
      const by = pack ? pack.player : player;
      if (!shot || !def || !by || !anchor(job.entity, 'Bip01 R Finger1', hand, 0) || distanceTo(hand) > FAR) return;
      const inst = by.spawn(def, job.entity, 0, 0, true);
      inst.pos.set(hand);
      shot.end.set(hand);
      shot.inst = inst;
      shot.by = by;
      shot.serial = inst.serial;
      shot.target = job.target;
      shot.impact = job.impact;
      shot.speed = job.speed || 600;
      if (job.within > 0 && anchor(job.target, 'bound', spot, 0)) {
        shot.speed = Math.max(shot.speed, Math.hypot(spot[0]! - hand[0]!, spot[1]! - hand[1]!, spot[2]! - hand[2]!) / job.within);
      }
    }
  }

  function flyShots(dt: number): void {
    for (const shot of shots) {
      const inst = shot.inst;
      if (!inst) continue;
      if (inst.serial !== shot.serial) {
        shot.inst = null;
        continue;
      }
      anchor(shot.target, 'bound', shot.end, 0);
      const dx = shot.end[0]! - inst.pos[0]!;
      const dy = shot.end[1]! - inst.pos[1]!;
      const dz = shot.end[2]! - inst.pos[2]!;
      const distance = Math.hypot(dx, dy, dz);
      const step = shot.speed * dt;
      if (distance <= step || inst.time > 3) {
        inst.pos.set(shot.end);
        shot.by!.stop(inst);
        shot.inst = null;
        if (shot.impact) spawn(shot.impact, shot.target);
      } else {
        shot.by!.aim(inst, dx, dy, dz);
        inst.pos[0]! += (dx / distance) * step;
        inst.pos[1]! += (dy / distance) * step;
        inst.pos[2]! += (dz / distance) * step;
      }
    }
  }

  function watchAnims(): void {
    tick++;
    const now = world.timeMs;
    for (const entity of world.entities()) {
      if (entity.isSelf) self = entity.id;
      let state = seen.get(entity.id);
      const fresh = !state;
      if (!state) {
        state = { seq: -1, startMs: -1, rate: 1, nextLoop: Infinity, seen: 0, dead: entity.dead };
        seen.set(entity.id, state);
      }
      state.seen = tick;
      const changed = state.seq !== entity.animSeq || state.startMs !== entity.animStartMs;
      if (!changed && now < state.nextLoop) continue;
      const elapsed = changed ? (now - entity.animStartMs) / 1e3 : 0;
      if (changed) cancel(entity.id, entity.dead && !state.dead);
      state.seq = entity.animSeq;
      state.startMs = entity.animStartMs;
      state.rate = entity.animRate ?? 1;
      state.dead = entity.dead;
      state.nextLoop = Infinity;
      if (changed && entity.anim === 'emote') emoteVoice(entity, elapsed);
      const anim =
        (entity.kind === 'player' && Object.values(table!.skills).includes(entity.animSeq)) ||
        (entity.animMute && entity.anim === 'skill')
          ? undefined
          : animSound(entity, entity.animSeq);
      if (!anim) continue;
      const looping = anim.len !== undefined && (entity.anim === 'idle' || entity.anim === 'walk' || entity.anim === 'run');
      if (looping) {
        state.nextLoop =
          changed && elapsed > 0
            ? entity.animStartMs + Math.ceil((now - entity.animStartMs + 1) / (anim.len! * 1e3)) * anim.len! * 1e3
            : now + anim.len! * 1e3;
      }
      if (fresh && (entity.anim === 'dead' || entity.anim === 'die') && elapsed > 0.3) continue;
      schedule(
        anim,
        entity.id,
        entity.kind === 'monster' ? (attacking.get(entity.id) ?? 0) : 0,
        looping && elapsed > 0.2 ? anim.len! * 2 : elapsed,
        false,
        state.rate,
      );
    }
    if (tick % 64 == 0) for (const [id, state] of seen) if (state.seen < tick - 1) seen.delete(id);
  }

  function damaged(event: Extract<FxEvent, { t: 'damage' }>): void {
    if (!table || event.kind === 'miss' || event.kind === 'block') return;
    const caster = world.entity(event.casterId);
    const anim = caster && animSound(caster, seen.get(event.casterId)?.seq ?? caster.animSeq);
    if (event.casterId === self) selfTarget = event.targetId;
    if (!anim || (anim.shot && caster.kind !== 'monster') || event.casterId === event.targetId) return;
    const impact = anim.shot?.find((s) => s[1] === 2);
    const rate = seen.get(event.casterId)?.rate ?? 1;
    if (impact) spawn(impact[2], event.targetId);
    for (const line of anim.fx ?? []) {
      if (line[1] === 2) {
        spawn(line[2], event.targetId, (Math.min(MAX_HIT_DELAY, Math.max(0, (anim.hit ?? line[0]) - line[0])) * FRAME_SECONDS) / rate);
      }
    }
    let played = false;
    for (const line of anim.snd ?? []) {
      if (line[2] === 2 && !played) {
        played = true;
        playCue({ bank: line[1], volume: line[3], spread: line[4], id: line[5], id2: line[6], percent: line[7] }, event.targetId, true);
      }
    }
  }

  function stopStates(entity: number, state: number | null): void {
    for (let i = states.length - 1; i >= 0; i--) {
      const run = states[i]!;
      if (run.id !== entity || (state !== null && run.state !== state)) continue;
      if (run.inst.serial === run.serial) player?.stop(run.inst);
      states.splice(i, 1);
    }
  }

  function effectChanged(event: Extract<FxEvent, { t: 'effect' }>): void {
    if (event.op === 'cleared') return stopStates(event.id, null);
    if (event.op === 'removed') return stopStates(event.id, event.effect.id);
    const fx = table?.states[event.effect.id];
    if (!fx || states.some((s) => s.id === event.id && s.state === event.effect.id && s.inst.serial === s.serial)) return;
    stopStates(event.id, event.effect.id);
    const { id, remainingMs } = event.effect;
    const lasting = remainingMs === null || remainingMs > 0;
    const elapsed = ELAPSED_EFFECTS.has(id) && remainingMs !== null;
    const inst = spawn(fx, event.id, elapsed ? Math.max(0, ELAPSED_FULL_S - remainingMs / 1e3) : 0, lasting && !elapsed);
    if (inst && lasting) states.push({ id: event.id, state: event.effect.id, inst, serial: inst.serial });
  }

  function clear(): void {
    player?.clear();
    for (const pack of packs) pack.player.clear();
    attacking.clear();
    limiter.clear();
    steps.clear();
    selfTarget = 0;
    states.length = 0;
    flashes.length = 0;
    seen.clear();
    self = 0;
    for (const shot of shots) shot.inst = null;
    for (const job of jobs) job.job = 0;
  }

  return {
    ready: (async () => {
      const load = async (name: string): Promise<any> => {
        const response = await fetch(base + name);
        if (!response.ok) throw Error(`${name}: ${response.status}`);
        return await response.json();
      };
      const [fxJson, soundJson, texture] = await Promise.all([
        load('fx.json'),
        load('sound.json') as Promise<SoundTable>,
        new TextureLoader().loadAsync(`${base}fx.webp`),
      ]);
      if (disposed) texture.dispose();
      else {
        texture.colorSpace = '';
        sheet = texture;
        defs = readEffects(fxJson);
        table = { ...soundJson, pc: { ...(SKILL_EXTRAS as Record<number, AnimSound>), ...soundJson.pc } };
        batch = new FxBatch(texture, fxJson.rects, budget.vertices);
        player = new FxPlayer(batch, anchor, budget.particles, budget.density);
        scene.add(batch.mesh);
        sound.load(soundJson as never);
      }
    })(),
    sound,
    event(event) {
      switch (event.t) {
        case 'damage':
          damaged(event);
          break;
        case 'effect':
          effectChanged(event);
          break;
        case 'despawn':
          stopStates(event.id, null);
          cancel(event.id, true);
          seen.delete(event.id);
          attacking.delete(event.id);
          break;
        case 'levelUp':
          if (self && table) {
            spawn(EFFECT_LEVEL_UP, self);
            playAt(SOUND_LEVEL_UP, self, 1);
          }
          break;
        case 'itemUsed':
          playAt(SOUND_ITEM_USED, event.id, 1);
          break;
        case 'othersLevelUp':
          if (table) {
            spawn(EFFECT_LEVEL_UP, event.id);
            playAt(SOUND_LEVEL_UP, event.id, 1);
          }
          break;
        case 'selfRevived':
          if (self && table) {
            spawn(EFFECT_REVIVE, self);
            sound.play(SOUND_REVIVE, 1, 0, 0);
          }
          break;
        case 'mapChange':
          clear();
          sound.music(event.mapId);
      }
    },
    kinds: {
      anchor,
      knows: (templateId) => !table || table.templates[templateId] !== undefined,
      learn(templateIds, monster) {
        if (!table) return;
        const index = table.monsters.push(monster) - 1;
        for (const id of templateIds) table.templates[id] ??= index;
      },
      add(pack) {
        packs.push(pack);
      },
    },
    material: (entity) => (table ? materialOf(entity) : 1),
    attackStarted(entity, target) {
      attacking.set(entity, target);
    },
    castStarted(entity, skillId, target) {
      const seq = table?.skills[baseSkill(skillId)];
      const anim = seq === undefined ? undefined : table!.pc[seq];
      if (anim) {
        cancel(entity, true);
        schedule(anim, entity, target ?? 0, 0, true);
      }
    },
    frame(dt) {
      if (player && batch && table) {
        clock += dt;
        watchAnims();
        placeView();
        for (const job of jobs) {
          if (job.job !== 0 && job.at <= clock) {
            if (clock - job.at < JOB_EXPIRY_S) run(job);
            job.job = 0;
          }
        }
        flyShots(dt);
        batch.begin();
        player.frame(dt, view);
        batch.end();
        for (const pack of packs) pack.frame(dt, view);
        for (let i = flashes.length - 1; i >= 0; i--) {
          const flash = flashes[i]!;
          flash.time += dt;
          const over = flash.time > flash.def.flash[2]!;
          scene.flash?.(flash.id, over ? 0 : Math.min(1, Math.max(0, sampleKey(flash.def.flash, flash.time, 0) / 3)));
          if (over) flashes.splice(i, 1);
        }
      }
    },
    info() {
      const info: FxInfo = {
        effects: player?.running ?? 0,
        particles: player?.particles ?? 0,
        vertices: batch?.vertices ?? 0,
        drawCalls: batch && batch.indices > 0 ? 1 : 0,
      };
      for (const pack of packs) {
        info.effects += pack.player.running;
        info.particles += pack.player.particles;
        info.vertices += pack.batch.vertices;
        if (pack.batch.indices > 0) info.drawCalls++;
      }
      return info;
    },
    clear,
    dispose() {
      disposed = true;
      clear();
      if (batch) {
        scene.remove(batch.mesh);
        batch.dispose();
      }
      sheet?.dispose();
      sound.dispose();
    },
  };
}
