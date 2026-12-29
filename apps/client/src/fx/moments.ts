import { Quaternion, Vector3, type Object3D } from 'three';
import { splitFrame } from '@laxelore/protocol/frames.js';
import { decodeGauge } from '../game/gauge.js';
import { FxPack } from './fx-pack.js';
import type { FxBatch } from '../assets/fx-player/batch.js';
import type { EffectDef, FxKinds, FxRun } from './fx.js';
import type { FxEntity, FxEvent, FxScene, FxSound, FxView, FxWorld, Quality } from './types.js';

const DEG = Math.PI / 180;
const UNITS = 25;
const pose = new Float64Array(7);
const shift = new Vector3();
const turn = new Quaternion();
const X_AXIS = new Vector3(1, 0, 0);
const DOWN_AXIS = new Vector3(0, 0, -1);
const UP_AXIS = new Vector3(0, 1, 0);
const part = new Quaternion();

type JoltKey = number[];
type Jolt = JoltKey[];

function sampleJolt(way: Jolt, t: number): void {
  let i = 0;
  while (i < way.length - 2 && way[i + 1]![0]! <= t) i++;
  const a = way[i]!;
  const b = way[i + 1]!;
  const k = Math.min(1, Math.max(0, (t - a[0]!) / (b[0]! - a[0]! || 1)));
  for (let j = 0; j < 7; j++) pose[j] = a[j + 1]! + (b[j + 1]! - a[j + 1]!) * k;
}

class Jolts {
  figure: (id: number) => Object3D | undefined;
  blows: { id: number; way: Jolt; time: number }[] = [];
  sizes = new Map<Object3D, { size: number; own: number }>();

  constructor(figure: (id: number) => Object3D | undefined) {
    this.figure = figure;
  }

  strike(id: number, way: Jolt): void {
    const blow = this.blows.find((b) => b.id === id);
    if (blow) {
      blow.way = way;
      blow.time = 0;
    } else this.blows.push({ id, way, time: 0 });
  }

  get moving(): number {
    return this.blows.length;
  }

  frame(dt: number): void {
    for (const [figure, size] of this.sizes) if (figure.scale.x === size.own) figure.scale.setScalar(size.size);
    this.sizes.clear();
    for (let i = this.blows.length - 1; i >= 0; i--) {
      const blow = this.blows[i]!;
      const figure = this.figure(blow.id);
      blow.time += dt;
      if (!figure || blow.time >= blow.way.at(-1)![0]!) {
        this.blows.splice(i, 1);
        continue;
      }
      sampleJolt(blow.way, blow.time);
      const size = figure.scale.x;
      figure.position.add(shift.set(pose[0]!, pose[2]!, -pose[1]!).multiplyScalar(size / UNITS).applyQuaternion(figure.quaternion));
      turn
        .setFromAxisAngle(UP_AXIS, pose[5]! * DEG)
        .multiply(part.setFromAxisAngle(DOWN_AXIS, pose[4]! * DEG))
        .multiply(part.setFromAxisAngle(X_AXIS, pose[3]! * DEG));
      figure.quaternion.multiply(turn);
      figure.scale.setScalar(size * pose[6]!);
      this.sizes.set(figure, { size, own: figure.scale.x });
    }
  }

  clear(): void {
    for (const [figure, size] of this.sizes) if (figure.scale.x === size.own) figure.scale.setScalar(size.size);
    this.sizes.clear();
    this.blows.length = 0;
  }
}

const RINGS: Record<string, number> = { player: 42108130, monster: 42108140, npc: 42108150 };
const LIFT = 2;
const MAX_RISE = 25;
const TOWARD_CAMERA = 6.25;
const RING_RADIUS = 34;
const STRIDE = 14;
const PICTURE_AT = 11;
const FACING = -Math.PI / 2;

type Ground = (x: number, y: number, id: number) => number;

interface Target {
  id: number;
  kind: string;
  radius: number;
}

class TargetRing {
  defs: Map<number, EffectDef>;
  stage: { spawn(def: EffectDef, entity: number, facing: number, time?: number, forever?: boolean): FxRun; stop(run: FxRun): void };
  ground: Ground;
  now: { id: number; kind: string; inst: FxRun; serial: number } | null = null;
  plates = new Set<number>();

  constructor(defs: Map<number, EffectDef>, stage: TargetRing['stage'], ground: Ground) {
    this.defs = defs;
    this.stage = stage;
    this.ground = ground;
    for (const id of Object.values(RINGS)) {
      for (const mesh of (defs.get(id)?.meshes ?? []) as { surface: { a: { tex: number } | null } }[]) {
        if (mesh.surface.a) this.plates.add(mesh.surface.a.tex);
      }
    }
  }

  follow(target: Target | null): void {
    const { now } = this;
    if (now && (now.inst.serial !== now.serial || !now.inst.active)) this.now = null;
    else if (now && (!target || target.id !== now.id || target.kind !== now.kind)) {
      this.stage.stop(now.inst);
      this.now = null;
    }
    if (!target) return;
    if (!this.now) {
      const def = this.defs.get(RINGS[target.kind]!);
      if (!def) return;
      const inst = this.stage.spawn(def, target.id, FACING, 0, true);
      this.now = { id: target.id, kind: target.kind, inst, serial: inst.serial };
    }
    this.now.inst.scale = Math.max(1, (target.radius * 1.25 + 5) / RING_RADIUS);
  }

  lay({ data, vertices }: FxBatch & { data: Float32Array }, { pos }: FxView): void {
    const anchors = this.now?.inst.anchors;
    if (!anchors) return;
    const { plates, ground } = this;
    const { id } = this.now!;
    for (let v = 0, w = 0; v < vertices; v++, w += STRIDE) {
      if (!plates.has(data[w + PICTURE_AT]!)) continue;
      const x = data[w]!;
      const y = data[w + 1]!;
      const rise = ground(x, y, id) + LIFT - anchors[2]!;
      const z = data[w + 2]! + Math.min(MAX_RISE, Math.max(-25, rise));
      const dx = pos[0]! - x;
      const dy = pos[1]! - y;
      const dz = pos[2]! - z;
      const pull = Math.min(0.3, TOWARD_CAMERA / Math.max(1, Math.hypot(dx, dy, dz)));
      data[w] = x + dx * pull;
      data[w + 1] = y + dy * pull;
      data[w + 2] = z + dz * pull;
    }
  }
}

const TABLE = {
  parts: { ogg: { 11006: [0, 7990], 12054: [7990, 2161], 12055: [10151, 1994], 12056: [12145, 2104], 12057: [14249, 2630], 12058: [16879, 2376], 12059: [19255, 2296] }, m4a: { 11006: [0, 13433], 12054: [13433, 4176], 12055: [17609, 3963], 12056: [21572, 4239], 12057: [25811, 4911], 12058: [30722, 4539], 12059: [35261, 4331] } },
  jolts: [
  [[0, 0, 0, 0, 0, 0, 0, 1], [0.033, 0, 5, 0, -20, 0, 0, 0.904], [0.067, 0, 4.63, 0, -16.7, 0, 0, 0.92], [0.1, 0, 3.7, 0, -13.3, 0, 0, 0.936], [0.167, 0, 1.3, 0, -6.7, 0, 0, 0.968], [0.2, 0, 0.37, 0, -3.3, 0, 0, 0.984], [0.233, 0, 0, 0, 0, 0, 0, 1]],
  [[0, 0, 0, 0, 0, 0, 0, 1], [0.033, 7, 0, 0, 10.3, 13.4, 82.2, 0.896], [0.067, 6.48, 0, 0, 8.6, 11.2, 68.5, 0.913], [0.1, 5.19, 0, 0, 6.8, 9, 54.8, 0.931], [0.167, 1.81, 0, 0, 3.4, 4.5, 27.4, 0.965], [0.2, 0.52, 0, 0, 1.7, 2.2, 13.7, 0.983], [0.233, 0, 0, 0, 0, 0, 0, 1]],
  [[0, 0, 0, 0, 0, 0, 0, 1], [0.033, -7, 0, 0, 8.9, -16.5, -82.8, 0.896], [0.067, -6.48, 0, 0, 7.4, -13.8, -69, 0.913], [0.1, -5.19, 0, 0, 5.9, -11, -55.2, 0.931], [0.167, -1.81, 0, 0, 3, -5.5, -27.6, 0.965], [0.2, -0.52, 0, 0, 1.5, -2.8, -13.8, 0.983], [0.233, 0, 0, 0, 0, 0, 0, 1]],
  [[0, 0, 0, 0, 0, 0, 0, 1], [0.033, 0, 5, 0, -20, 0, 0, 0.904], [0.067, 0, 4.63, 0, -16.7, 0, 0, 0.92], [0.1, 0, 3.7, 0, -13.3, 0, 0, 0.936], [0.167, 0, 1.3, 0, -6.7, 0, 0, 0.968], [0.2, 0, 0.37, 0, -3.3, 0, 0, 0.984], [0.233, 0, 0, 0, 0, 0, 0, 1]],
] as Jolt[],
  struck: {
  1201: [[18, 1]],
  1202: [[18, 1]],
  1203: [[17, 2]],
  1204: [[21, 2]],
  1205: [[17, 2]],
  1206: [[17, 1]],
  1207: [[17, 2]],
  1208: [[25, 3]],
  1209: [[15, 2]],
  1301: [[15, 2]],
  1302: [[15, 3]],
  1303: [[15, 1]],
  1304: [[15, 1]],
  1305: [[16, 3]],
  1306: [[16, 2]],
  1307: [[20, 0]],
  1308: [[23, 1]],
  1309: [[23, 0]],
  1401: [[15, 1]],
  1402: [[19, 0]],
  1403: [[15, 2]],
  1404: [[15, 1]],
  1405: [[15, 2]],
  1406: [[15, 1]],
  1407: [[22, 0]],
  1408: [[25, 0]],
  1409: [[17, 2]],
  1501: [[13, 1]],
  1502: [[13, 0]],
  1503: [[13, 2]],
  1504: [[13, 1]],
  1505: [[13, 0]],
  1506: [[13, 0]],
  1507: [[16, 0]],
  1508: [[19, 1]],
  1509: [[23, 0]],
  1601: [[17, 1]],
  1602: [[15, 1]],
  1603: [[17, 0]],
  1604: [[15, 0]],
  1605: [[15, 3]],
  1606: [[15, 2]],
  1607: [[23, 0]],
  1608: [[15, 3]],
  1609: [[17, 2]],
  1701: [[13, 2]],
  1702: [[13, 3]],
  1703: [[15, 2]],
  1704: [[13, 2]],
  1705: [[15, 2]],
  1706: [[13, 1]],
  1707: [[13, 1]],
  1708: [[22, 3]],
  1709: [[18, 0]],
  1801: [[14, 2]],
  1802: [[14, 1]],
  1803: [[14, 3]],
  1804: [[12, 0]],
  1805: [[12, 0]],
  1806: [[14, 3]],
  1807: [[14, 2]],
  1808: [[22, 2]],
  1809: [[24, 1]],
  1901: [[20, 0]],
  1902: [[20, 0]],
  1903: [[20, 0]],
  1904: [[20, 0]],
  1905: [[20, 0]],
  1906: [[20, 0]],
  1907: [[20, 0]],
  1908: [[20, 0]],
  1909: [[20, 0]],
  2101: [[11, 2]],
  2102: [[11, 0]],
  2103: [[11, 2]],
  2104: [[10, 1]],
  2105: [[8, 1]],
  2106: [[9, 3]],
  2107: [[11, 0]],
  2108: [[12, 3]],
  2109: [[12, 0]],
  2201: [[13, 3]],
  2202: [[12, 3]],
  2203: [[10, 3]],
  2204: [[11, 3]],
  2205: [[13, 2]],
  2206: [[13, 0]],
  2207: [[14, 1]],
  2208: [[16, 1]],
  2209: [[8, 0]],
  2301: [[12, 2]],
  2302: [[9, 1]],
  2303: [[14, 0]],
  2304: [[8, 0]],
  2305: [[13, 1]],
  2306: [[13, 3]],
  2307: [[14, 0]],
  2308: [[18, 0]],
  2309: [[19, 2]],
  2401: [[15, 2]],
  2402: [[13, 2]],
  2403: [[15, 0]],
  2404: [[13, 2]],
  2405: [[16, 0]],
  2406: [[16, 1]],
  2407: [[13, 0]],
  2408: [[20, 2]],
  2409: [[18, 2]],
  2501: [[13, 2]],
  2502: [[13, 1]],
  2503: [[12, 2]],
  2504: [[10, 1]],
  2505: [[12, 2]],
  2506: [[13, 0]],
  2507: [[16, 0]],
  2508: [[19, 0]],
  2509: [[22, 2]],
  2601: [[8, 0]],
  2602: [[10, 2]],
  2603: [[12, 3]],
  2604: [[12, 3]],
  2605: [[12, 0]],
  2606: [[12, 0]],
  2607: [[12, 1]],
  2608: [[17, 2]],
  2609: [[12, 3]],
  2701: [[15, 2]],
  2702: [[15, 2]],
  2703: [[15, 1]],
  2704: [[17, 1]],
  2705: [[15, 0]],
  2706: [[17, 1]],
  2707: [[15, 3]],
  2708: [[25, 0]],
  2709: [[23, 0]],
  2801: [[0, 0]],
  2802: [[0, 0]],
  2803: [[0, 0]],
  2804: [[0, 0]],
  2805: [[0, 0]],
  2806: [[0, 0]],
  2807: [[0, 0]],
  2808: [[0, 0], [0, 0]],
  2809: [[0, 0]],
} as Record<number, [number, number][]>,
};

export const ARRIVAL = 42100010;
export const STAGE = 42101011;
export const REST = { hp: 42101031, mp: 42101032 };
const NEAR = 1300;
const ARRIVAL_WAIT_S = 1.5;
const BUDGETS: Record<Quality, { particles: number; vertices: number; density: number; instances: number }> = {
  phone: { particles: 160, vertices: 2600, density: 0.6, instances: 10 },
  tablet: { particles: 260, vertices: 4e3, density: 0.8, instances: 14 },
  desktop: { particles: 420, vertices: 6e3, density: 1, instances: 20 },
};
const CALM_DENSITY = 0.4;
const GAUGE = 34051;

export interface MomentsScene extends FxScene {
  groundHeight: Ground;
}

export interface Moments {
  receive(bytes: Uint8Array): void;
  event(event: FxEvent): void;
  arrived(): void;
  leave(): void;
  frame(dt: number): void;
  tune(quality: Quality): void;
  dispose(): void;
}

export function createMoments(options: {
  scene: FxScene;
  world: FxWorld;
  kinds: FxKinds;
  sound: FxSound;
  figure: (id: number) => Object3D | undefined;
  target: () => FxEntity | null;
  marked: () => void;
  calm?: () => boolean;
  folder?: string;
}): Moments {
  const { world, kinds } = options;
  const scene = options.scene as MomentsScene;
  const calm = options.calm ?? (() => false);
  const folder = options.folder ?? '/fx/';
  const jolts = new Jolts(options.figure);
  const resting = new Map<number, { hp: number; mp: number; seen: number }>();
  const struck = new Map<number, { start: number; count: number }>();
  let pack: FxPack | null = null;
  let ring: TargetRing | null = null;
  let disposed = false;
  let quality = scene.quality;
  let here = false;
  let stage = -1;
  let arrival = 0;
  let tick = 0;
  const tune = (): void => {
    if (pack) pack.player.density = BUDGETS[quality].density * (calm() ? CALM_DENSITY : 1);
  };

  FxPack.load('moments', folder, kinds.anchor, BUDGETS[scene.quality])
    .then((loaded) => {
      if (disposed) {
        loaded.dispose(scene);
        return;
      }
      const lay = (ring = new TargetRing(loaded.defs, loaded.player, scene.groundHeight));
      pack = loaded;
      tune();
      scene.add(loaded.batch.mesh);
      kinds.add({
        defs: loaded.defs,
        player: loaded.player,
        batch: loaded.batch,
        frame: (dt, view) => loaded.frame(dt, view, (batch) => lay.lay(batch as never, view)),
      });
      options.marked();
    })
    .catch((error) => console.warn('no moments', error));
  (options.sound.more as ((name: string, parts: unknown) => void) | undefined)?.(`${folder}moments`, TABLE.parts);

  function self(): FxEntity | undefined {
    for (const entity of world.entities()) if (entity.isSelf) return entity;
    return undefined;
  }

  function spawnOn(id: number, entity: FxEntity, near: FxEntity | undefined): void {
    const def = pack?.defs.get(id);
    const at = entity.pos as { x: number; y: number };
    const from = near?.pos as { x: number; y: number } | undefined;
    if (def && near && Math.hypot(at.x - from!.x, at.y - from!.y) < NEAR) pack!.player.spawn(def, entity.id, entity.facing);
  }

  function rest(me: FxEntity): void {
    for (const entity of world.entities()) {
      if (entity.kind !== 'player' || !entity.sitting || entity.dead) continue;
      const hp = entity.hp as number;
      const mp = entity.mp as number;
      const known = resting.get(entity.id);
      if (known) {
        if (hp > known.hp) spawnOn(REST.hp, entity, me);
        if (mp > known.mp) spawnOn(REST.mp, entity, me);
        known.hp = hp;
        known.mp = mp;
        known.seen = tick;
      } else resting.set(entity.id, { hp, mp, seen: tick });
    }
    for (const [id, known] of resting) if (known.seen !== tick) resting.delete(id);
  }

  function strike(target: number, caster: number): void {
    const by = world.entity(caster);
    const list = TABLE.struck[by?.kind === 'player' ? by.animSeq : 0];
    if (!list || world.entity(target)?.kind !== 'monster' || calm()) return;
    let state = struck.get(caster);
    if (!(state && state.start === by!.animStartMs)) struck.set(caster, (state = { start: by!.animStartMs, count: 0 }));
    jolts.strike(target, TABLE.jolts[list[Math.min(state.count++, list.length - 1)]![1]]!);
  }

  return {
    receive(bytes) {
      if (bytes.length < 4 || (bytes[0]! | (bytes[1]! << 8)) != GAUGE) return;
      const gauge = decodeGauge(splitFrame(bytes));
      if (gauge === null) return;
      const level = Math.floor(gauge / 600);
      const me = self();
      if (here && stage >= 0 && level > stage && me) spawnOn(STAGE, me, me);
      stage = level;
    },
    event(event) {
      if (event.t === 'damage' && (event.kind === 'hit' || event.kind === 'crit')) strike(event.targetId, event.casterId);
      else if (event.t === 'despawn') struck.delete(event.id);
      else if (event.t === 'mapChange') {
        here = false;
        jolts.clear();
        struck.clear();
        resting.clear();
      }
    },
    arrived() {
      here = true;
      stage = Math.max(0, stage);
      arrival = ARRIVAL_WAIT_S;
    },
    leave() {
      here = false;
      stage = -1;
      arrival = 0;
      jolts.clear();
      struck.clear();
      resting.clear();
    },
    frame(dt) {
      tick++;
      const me = self();
      if (arrival > 0 && me) {
        arrival -= dt;
        if (pack) {
          arrival = 0;
          spawnOn(ARRIVAL, me, me);
        }
      }
      if (me) rest(me);
      else resting.clear();
      ring?.follow(me ? (options.target() as Target | null) : null);
      jolts.frame(dt);
      if (tick % 64 == 0) tune();
    },
    tune(next) {
      quality = next;
      tune();
    },
    dispose() {
      disposed = true;
      jolts.clear();
      pack?.dispose(scene);
      pack = null;
      ring = null;
    },
  };
}
