import { Vector3, type Matrix4 } from 'three';
import { pointFor, type FxRun } from './fx.js';
import { FxPack } from './fx-pack.js';
import '../data/emotes.js';
import { WeaponLevels } from './weapon-levels.js';
import { AuraTrail } from './aura-trail.js';
import type { FxBatch } from '../assets/fx-player/batch.js';
import type { FxEntity, FxScene, FxView, FxWorld, Quality } from './types.js';

interface AuraBudget {
  range: number;
  monsters: number;
  hands: number;
  trail: number;
  density: number;
  particles: number;
  vertices: number;
}

const BUDGETS: Record<Quality, AuraBudget> = {
  phone: { range: 800, monsters: 6, hands: 6, trail: 12, density: 0.6, particles: 160, vertices: 1600 },
  tablet: { range: 1100, monsters: 12, hands: 12, trail: 18, density: 0.8, particles: 300, vertices: 3e3 },
  desktop: { range: 1500, monsters: 24, hands: 24, trail: 24, density: 1, particles: 700, vertices: 7e3 },
};

const trailVertices = (quality: Quality): number => BUDGETS[quality].hands * (BUDGETS[quality].trail * 2 - 1) * 2;

type Marks = number[];

type IdleAura = [number, ...[number, number][]];

interface AuraTable {
  npc: Record<number, Record<number, IdleAura>>;
  monster: Record<number, { base?: number[]; idle?: Record<number, IdleAura> }>;
  weapon: {
    items: Record<number, [number, number]>;
    sets: Record<number, number[]>;
    marks: Record<number, Marks>;
    trails?: Record<number, [number, number, number, number]>;
  };
}

interface Look {
  weaponSet: number;
  equip: number[];
  costume?: unknown;
}

const idleAura = (table: AuraTable, entity: FxEntity): IdleAura | undefined =>
  entity.anim === 'idle'
    ? entity.kind === 'npc'
      ? table.npc[entity.templateId]?.[entity.animSeq]
      : entity.kind === 'monster'
        ? table.monster[entity.templateId]?.idle?.[entity.animSeq]
        : undefined
    : undefined;
const baseAuras = (table: AuraTable, entity: FxEntity): number[] | undefined =>
  entity.kind === 'monster' && !entity.dead ? table.monster[entity.templateId]?.base : undefined;
const scaleOf = (marks: Marks): number => marks[9] ?? 1;
const trailScaleOf = (marks: Marks): number => marks[10] ?? 1;
const gripOf = (marks: Marks): number => marks[11] ?? 0;

function weaponAura(
  table: AuraTable,
  item: number,
  level: number,
): { effect: number; marks: Marks; trail: [number, number, number, number] | undefined } | null {
  const entry = table.weapon.items[item];
  const set = entry && table.weapon.sets[entry[0]];
  const effect = set?.[Math.min(level, set.length - 1)];
  return entry && level > 0 && effect
    ? { effect, marks: table.weapon.marks[entry[1]]!, trail: table.weapon.trails?.[effect] }
    : null;
}

const HAND_SLOTS = [
  [2, 1],
  [4, 3],
];
const RESCAN_S = 0.25;
const RETRY_S = 5;
const HAND_BONES = ['weapon_main', 'weapon_off'];

interface IdleState {
  seq: number;
  startMs: number;
  round: number;
  seen: number;
  running: { inst: FxRun; serial: number }[];
}

interface BaseRun {
  effect: number;
  inst: FxRun;
  serial: number;
}

interface HandAura {
  key: number;
  id: number;
  hand: number;
  effect: number;
  marks: Marks;
  seen: number;
  serial: number;
  inst: FxRun;
  row: [number, number, number, number] | undefined;
  trail: AuraTrail | null;
}

export interface Auras {
  ready: Promise<void>;
  receive(bytes: Uint8Array): void;
  frame(dt: number): void;
  tune(quality: Quality): void;
  clear(): void;
  info(): { effects: number; particles: number; drawCalls: number; packs: string[] };
  dispose(): void;
}

export function createAuras({
  scene,
  world,
  folder = '/assets/auras/',
  calm = () => false,
}: {
  scene: FxScene;
  world: FxWorld;
  folder?: string;
  calm?: () => boolean;
}): Auras {
  const levels = new WeaponLevels();
  const packs = new Map<string, FxPack>();
  const retryAt = new Map<string, number>();
  const point = new Vector3();
  const ends = new Float32Array(6);
  const spot = new Float32Array(3);
  const listener = new Float32Array(3);
  const view: FxView = {
    right: new Float32Array(3),
    up: new Float32Array(3),
    back: new Float32Array(3),
    pos: new Float32Array(3),
  };
  const idles = new Map<number, IdleState>();
  const bases = new Map<number, { list: BaseRun[]; seen: number }>();
  const hands = new Map<number, HandAura>();
  const near: { e: FxEntity; far: number }[] = [];
  const stuck = new Map<number, unknown>();
  let table: AuraTable | null = null;
  let quality = scene.quality;
  let budget = BUDGETS[quality];
  let clock = 0;
  let tick = 0;
  let rescan = 0;
  let still = false;
  let disposed = false;
  let nextKey = 0;

  function pack(name: string): FxPack | null {
    const loaded = packs.get(name);
    if (loaded || (retryAt.get(name) ?? 0) > clock) return loaded ?? null;
    retryAt.set(name, Infinity);
    const { particles } = BUDGETS[scene.quality];
    const vertices = BUDGETS[scene.quality].vertices + (name === 'weapon' ? trailVertices(scene.quality) : 0);
    FxPack.load(name, folder, name === 'weapon' ? weaponAnchor : anchor, { particles, vertices, density: 1, instances: 64 })
      .then((p) => {
        if (disposed) p.dispose(scene);
        else {
          p.player.density = still ? 0 : budget.density;
          packs.set(name, p);
          scene.add(p.batch.mesh);
        }
      })
      .catch((error) => {
        console.warn(`auras: ${name}`, error);
        retryAt.set(name, clock + RETRY_S);
      });
    return null;
  }

  function toFx(out: Float32Array, at: number): void {
    out[at] = point.x * 25;
    out[at + 1] = -point.z * 25;
    out[at + 2] = point.y * 25;
  }

  function anchor(entity: number, name: string, out: Float32Array, at: number): boolean {
    const bone = name === '0' || name === 'bound' ? null : scene.entityBone(entity, name);
    if (bone) point.setFromMatrixPosition(bone.matrixWorld);
    else if (!scene.entityPoint(entity, pointFor(name), point)) return false;
    toFx(out, at);
    return true;
  }

  function weaponAnchor(key: number, name: string, out: Float32Array, at: number): boolean {
    const hand = hands.get(key);
    const bone = hand && scene.entityBone(hand.id, HAND_BONES[hand.hand]!);
    if (!bone) return false;
    markPoint(bone.matrixWorld, hand.marks, name === 'swt01' ? 0 : 3, name === 'grip' ? gripOf(hand.marks) : 0, out, at);
    return true;
  }

  function markPoint(matrix: Matrix4, marks: Marks, from: number, along: number, out: Float32Array, at: number): void {
    const x = marks[from]! + along * (marks[6] ?? 0);
    const y = marks[from + 1]! + along * (marks[7] ?? 1);
    const z = marks[from + 2]! + along * (marks[8] ?? 0);
    point.set(x, z, -y).divideScalar(25).applyMatrix4(matrix);
    toFx(out, at);
  }

  function axis(out: Float32Array, offset: number, scale: number): void {
    const m = scene.camera.matrixWorld.elements;
    out[0] = m[offset]! * scale;
    out[1] = -m[offset + 2]! * scale;
    out[2] = m[offset + 1]! * scale;
  }

  const distance = (): number => Math.hypot(spot[0]! - listener[0]!, spot[1]! - listener[1]!, spot[2]! - listener[2]!);

  function idle(entity: FxEntity): void {
    let state = idles.get(entity.id);
    const aura = idleAura(table!, entity);
    if (!aura) {
      if (state) state.seq = -1;
      return;
    }
    if (!state) idles.set(entity.id, (state = { seq: -1, startMs: 0, round: -1, seen: 0, running: [] }));
    state.seen = tick;
    const time = ((period: IdleAura, ms: number) => {
      const seconds = Math.max(0, ms / 1e3);
      const round = Math.floor(seconds / period[0] + 1e-6);
      return { round, seconds: Math.max(0, seconds - round * period[0]) };
    })(aura, world.timeMs - entity.animStartMs);
    if (
      (state.seq === entity.animSeq && state.startMs === entity.animStartMs && state.round === time.round) ||
      still ||
      !anchor(entity.id, '0', spot, 0) ||
      distance() > budget.range
    ) {
      return;
    }
    const p = pack(entity.kind === 'npc' ? 'npc' : 'monster');
    if (!p) return;
    state.seq = entity.animSeq;
    state.startMs = entity.animStartMs;
    state.round = time.round;
    state.running = state.running.filter((r) => r.inst.serial === r.serial);
    for (let i = 1; i < aura.length; i++) {
      const [at, effect] = aura[i] as [number, number];
      const def = p.defs.get(effect);
      const late = time.seconds - at;
      if (!def || late >= def.duration || state.running.length >= 4) continue;
      const inst = p.player.spawn(def, entity.id, entity.facing, Math.max(0, late));
      state.running.push({ inst, serial: inst.serial });
    }
  }

  function gather(kind: string): void {
    near.length = 0;
    for (const entity of world.entities()) {
      if (entity.kind !== kind || entity.dead || (kind === 'monster' && !baseAuras(table!, entity)) || !anchor(entity.id, '0', spot, 0)) {
        continue;
      }
      const far = entity.isSelf ? 0 : distance();
      if (far <= budget.range) near.push({ e: entity, far });
    }
    near.sort((a, b) => a.far - b.far);
  }

  function pinned(p: FxPack, effect: number) {
    const def = p.defs.get(effect);
    if (def && !stuck.has(effect)) {
      stuck.set(effect, { ...def, groups: def.groups.map((g: object) => ({ ...g, move: 0 })) });
    }
    return stuck.get(effect) as typeof def;
  }

  function monsters(): void {
    gather('monster');
    const p = near.length && !still ? pack('monster') : null;
    if (p) {
      for (const { e } of near.slice(0, budget.monsters)) {
        const known = bases.get(e.id);
        if (known?.list.every((r) => r.inst.serial === r.serial)) {
          known.seen = tick;
          continue;
        }
        if (known) for (const r of known.list) stop(p, r);
        const list: BaseRun[] = [];
        for (const effect of baseAuras(table!, e)!) {
          const def = pinned(p, effect);
          if (def) {
            const inst = p.player.spawn(def, e.id, e.facing, 0, true);
            list.push({ effect, inst, serial: inst.serial });
          }
        }
        bases.set(e.id, { list, seen: tick });
      }
    }
    for (const [id, known] of bases) {
      if (known.seen !== tick) {
        for (const r of known.list) stop(packs.get('monster'), r);
        bases.delete(id);
      }
    }
  }

  function weapons(): void {
    gather('player');
    let left = budget.hands;
    for (const { e } of near) {
      const look = e.look as Look | undefined;
      if (!look || left <= 0 || e.anim === 'emote' || hidden(e) || look.costume) continue;
      const slots = HAND_SLOTS[look.weaponSet]!;
      for (let hand = 0; hand < 2 && left > 0; hand++) {
        const slot = slots[hand]!;
        const bone = scene.entityBone(e.id, HAND_BONES[hand]!);
        const aura = weaponAura(table!, look.equip[slot] ?? 0, levels.level(e.id, slot));
        if (!aura || !bone) continue;
        left--;
        const p = pack('weapon');
        const def = p?.defs.get(aura.effect);
        let same: HandAura | undefined;
        if (!p || !def) continue;
        for (const h of hands.values()) {
          if (h.id === e.id && h.hand === hand && h.effect === aura.effect && h.marks === aura.marks && h.inst.serial === h.serial) {
            same = h;
          }
        }
        if (same) {
          same.seen = tick;
          continue;
        }
        const key = ++nextKey;
        const entry = {
          key,
          id: e.id,
          hand,
          effect: aura.effect,
          marks: aura.marks,
          seen: tick,
          serial: 0,
          inst: null as unknown as FxRun,
          row: aura.trail,
          trail: null,
        } satisfies HandAura;
        hands.set(key, entry);
        entry.inst = p.player.spawn(def, key, 0, 0, true);
        entry.serial = entry.inst.serial;
        entry.inst.scale = scaleOf(entry.marks);
      }
    }
    for (const h of hands.values()) {
      if (h.seen === tick) continue;
      h.row = undefined;
      h.trail = null;
      stop(packs.get('weapon'), h);
      if (!(h.inst.serial === h.serial && h.inst.active)) hands.delete(h.key);
    }
  }

  const stop = (p: FxPack | undefined, run: { inst: FxRun; serial: number }): void => {
    if (run.inst.serial === run.serial) p?.player.stop(run.inst);
  };

  function follow(dt: number): void {
    for (const h of hands.values()) {
      const entity = h.inst.serial === h.serial ? world.entity(h.id) : undefined;
      const bone = entity && !hidden(entity) ? scene.entityBone(h.id, HAND_BONES[h.hand]!) : null;
      if (!bone) {
        if (h.inst.serial === h.serial) h.inst.end = 0;
        h.row = undefined;
        h.trail = null;
        continue;
      }
      bone.updateWorldMatrix(true, false);
      rotation(bone.matrixWorld, h.inst.rot);
      lean(h.inst.rot, h.marks);
      const shown = !shrunk(bone.matrixWorld);
      const trailScale = trailScaleOf(h.marks);
      if (h.inst.serial === h.serial) {
        h.inst.scale = shown ? scaleOf(h.marks) : 0;
        if (!shown) h.inst.due.fill(0);
      }
      if (!h.row || still || !shown) {
        h.trail = null;
        continue;
      }
      const [picture, life, from, to] = h.row;
      const trail = (h.trail ??= new AuraTrail(picture, life, budget.trail));
      markPoint(bone.matrixWorld, h.marks, 0, from * trailScale, ends, 0);
      markPoint(bone.matrixWorld, h.marks, 0, to * trailScale, ends, 3);
      trail.tick(dt);
      trail.add(ends[0]!, ends[1]!, ends[2]!, ends[3]!, ends[4]!, ends[5]!);
    }
    for (const [id, known] of bases) {
      const facing = world.entity(id)?.facing;
      if (facing === undefined) continue;
      const c = Math.cos(facing + Math.PI / 2);
      const s = Math.sin(facing + Math.PI / 2);
      for (const { inst, serial } of known.list) {
        if (inst.serial === serial) {
          inst.rot[0] = inst.rot[4] = c;
          inst.rot[1] = -s;
          inst.rot[3] = s;
        }
      }
    }
  }

  const drawTrails = (batch: FxBatch): void => {
    for (const h of hands.values()) h.trail?.draw(batch);
  };

  function clear(): void {
    for (const p of packs.values()) {
      p.player.clear();
      p.frame(0, view);
    }
    idles.clear();
    bases.clear();
    hands.clear();
    rescan = 0;
  }

  return {
    ready: fetch(`${folder}table.json`).then(async (response) => {
      if (!response.ok) throw Error(`table.json: ${response.status}`);
      table = await response.json();
    }),
    receive: (bytes) => levels.receive(bytes),
    frame(dt) {
      if (!table) return;
      clock += dt;
      tick++;
      rescan -= dt;
      axis(view.right, 0, 1);
      axis(view.up, 4, 1);
      axis(view.back, 8, 1);
      axis(view.pos, 12, 25);
      if (still !== calm()) {
        still = !still;
        for (const p of packs.values()) p.player.density = still ? 0 : budget.density;
      }
      listener.set(view.pos);
      for (const entity of world.entities()) if (entity.isSelf) anchor(entity.id, 'bound', listener, 0);
      for (const entity of world.entities()) if (entity.kind !== 'player') idle(entity);
      if (rescan <= 0) {
        rescan = RESCAN_S;
        monsters();
        weapons();
        for (const id of idles.keys()) if (!world.entity(id)) idles.delete(id);
      }
      follow(dt);
      for (const p of packs.values()) {
        if (p.player.running || p.batch.indices) p.frame(dt, view, p.name === 'weapon' ? drawTrails : undefined);
      }
    },
    tune(next) {
      quality = next;
      budget = BUDGETS[next];
      rescan = 0;
      if (!still) for (const p of packs.values()) p.player.density = budget.density;
    },
    clear,
    info() {
      const info = { effects: 0, particles: 0, drawCalls: 0, packs: [...packs.keys()] };
      for (const p of packs.values()) {
        info.effects += p.player.running;
        info.particles += p.player.particles;
        info.drawCalls += +!!p.batch.indices;
      }
      return info;
    },
    dispose() {
      disposed = true;
      clear();
      for (const p of packs.values()) p.dispose(scene);
      packs.clear();
    },
  };
}

const hidden = (entity: FxEntity): boolean => entity.hidden === true;
const shrunk = ({ elements: m }: { elements: ArrayLike<number> }): boolean => Math.hypot(m[0]!, m[1]!, m[2]!) < 0.01;

export function lean(rot: Float32Array, marks: number[]): void {
  const ax = marks[6] ?? 0;
  const ay = marks[7] ?? 1;
  const az = marks[8] ?? 0;
  const length = Math.hypot(ay, az);
  if (ay === 1 || length === 0) return;
  for (let r = 0; r < 9; r += 3) {
    const x = rot[r]!;
    const y = rot[r + 1]!;
    const z = rot[r + 2]!;
    rot[r] = (ax * ay * y + ax * az * z - (1 - ax * ax) * x) / length;
    rot[r + 1] = ax * x + ay * y + az * z;
    rot[r + 2] = (az * y - ay * z) / length;
  }
}

export function rotation({ elements: m }: { elements: ArrayLike<number> }, rot: Float32Array): void {
  for (let c = 0; c < 3; c++) {
    const at = c === 0 ? 0 : c === 1 ? 8 : 4;
    const x = m[at]!;
    const y = m[at + 1]!;
    const z = m[at + 2]!;
    const s = (c === 1 ? -1 : 1) / (Math.hypot(x, y, z) || 1);
    rot[c] = x * s;
    rot[c + 3] = -z * s;
    rot[c + 6] = y * s;
  }
}
