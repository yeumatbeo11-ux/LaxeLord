/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  BatchedMesh,
  BufferAttribute,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  Vector3,
  type Material,
} from 'three';
import { cryptGloom } from '../../data/own.js';
import { rayCapsule, type Ray } from '../../game/pickmath.js';
import { axisAngle, clamp, mulQuat, parseThings, rotateByQuat, smooth01, type Quat, type Vec3 } from './shapes.js';
import { ThingMeshes } from './thing-meshes.js';
import { ThingShadows, type ShadowPatch } from './thing-shadows.js';
import { isPickId, pickId, pickIndex, setPicker } from '../../game/pick.js';
import { FX } from '../../data/boss-moves.js';
import { cryptLabel } from './texts.js';
import { gunzip, readMeshPack } from '../../assets/mesh-pack.js';
import type { CryptStage, CryptThing, Point } from './stage.js';

const matrix = new Matrix4();
const position = new Vector3();
const rotation = new Quaternion();
const scale = new Vector3();
const tint = new Color();

function glowGeometry(positions: number[], shades: number[], indices: number[]): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(shades.flatMap((s) => [s, s, s]), 3));
  geometry.setIndex(new BufferAttribute(Uint16Array.from(indices), 1));
  return geometry;
}

function raysGeometry([half, back, front]: Vec3): BufferGeometry {
  const positions: number[] = [];
  const shades: number[] = [];
  const indices: number[] = [];
  const mid = (back + front) / 2;
  const depth = (front - back) / 2;
  for (let i = 0; i <= 32; i++) {
    const a = (i / 32) * Math.PI * 2;
    const x = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.4 * half;
    const z = Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.4 * depth;
    const shade = 0.55 + 0.45 * (Math.sin(i * 2.7) * 0.5 + 0.5);
    positions.push(x, 0, mid + z, x * 1.28, 0.45, mid + z * 1.32, x * 1.62, 1, mid + z * 1.75);
    shades.push(0.36 * shade, 0.13 * shade, 0);
    if (i < 32) {
      const at = i * 3;
      for (const k of [0, 1]) indices.push(at + k, at + k + 3, at + k + 1, at + k + 1, at + k + 3, at + k + 4);
    }
  }
  const center = positions.length / 3;
  positions.push(0, 0, mid);
  shades.push(0.3);
  for (let i = 0; i < 32; i++) indices.push(center, i * 3, i * 3 + 3);
  return glowGeometry(positions, shades, indices);
}

function beamGeometry(): BufferGeometry {
  const positions: number[] = [];
  const shades: number[] = [];
  const indices: number[] = [];
  const rows = [
    [0, 0],
    [0.1, 1],
    [0.4, 0.7],
    [1, 0],
  ];
  for (const [y, strength] of rows) {
    for (let i = 0; i <= 10; i++) {
      const x = (i / 10) * 2 - 1;
      positions.push(x, y!, 0);
      shades.push(strength! * (1 - x * x) ** 2);
    }
  }
  for (let r = 0; r + 1 < rows.length; r++) {
    for (let i = 0; i < 10; i++) {
      const at = r * 11 + i;
      indices.push(at, at + 1, at + 10 + 1, at + 10 + 1, at + 1, at + 10 + 2);
    }
  }
  return glowGeometry(positions, shades, indices);
}

function roundGeometry(): BufferGeometry {
  const positions = [0, 0, 0];
  const shades = [1];
  const indices: number[] = [];
  for (const [radius, shade] of [
    [0.3, 0.42],
    [0.62, 0.12],
    [1, 0],
  ]) {
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      positions.push(Math.cos(a) * radius!, Math.sin(a) * radius!, 0);
      shades.push(shade!);
    }
  }
  for (let i = 0; i < 24; i++) {
    const next = (i + 1) % 24;
    indices.push(0, 1 + i, 1 + next);
    for (const ring of [0, 1]) {
      const inner = 1 + ring * 24;
      const outer = inner + 24;
      indices.push(inner + i, outer + i, inner + next, inner + next, outer + i, outer + next);
    }
  }
  return glowGeometry(positions, shades, indices);
}

type GlowKind = 'rays' | 'beam' | 'round';

class ChestGlow {
  mesh: BatchedMesh;
  ids: Record<GlowKind, number>;
  free: number[] = [];

  constructor(lid: Vec3) {
    const shapes = [raysGeometry(lid), beamGeometry(), roundGeometry()];
    const total = (count: (g: BufferGeometry) => number): number => shapes.reduce((sum, g) => sum + count(g), 0);
    this.mesh = new BatchedMesh(
      32,
      total((g) => g.getAttribute('position').count),
      total((g) => g.index!.count),
      new MeshBasicMaterial({ vertexColors: true, blending: 2, transparent: true, depthWrite: false, side: 2, toneMapped: false, fog: false }),
    );
    this.mesh.name = 'crypt-chest-glow';
    this.mesh.sortObjects = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 702;
    const [rays, beam, round] = shapes.map((g) => {
      const id = this.mesh.addGeometry(g);
      g.dispose();
      return id;
    });
    this.ids = { rays: rays!, beam: beam!, round: round! };
  }

  take(kind: GlowKind): number {
    const reused = this.free.pop();
    const shape = this.ids[kind];
    if (reused === undefined) {
      if (this.mesh.instanceCount >= this.mesh.maxInstanceCount) this.mesh.setInstanceCount(this.mesh.maxInstanceCount * 2);
      return this.mesh.addInstance(shape);
    }
    this.mesh.setGeometryIdAt(reused, shape);
    this.mesh.setVisibleAt(reused, true);
    return reused;
  }

  give(instance: number): void {
    this.mesh.setVisibleAt(instance, false);
    this.free.push(instance);
  }

  put(instance: number, at: Vec3, q: Quat, size: number, height: number, color: Color, strength: number): void {
    this.mesh.setMatrixAt(instance, matrix.compose(position.set(at[0], at[1], at[2]), rotation.set(q[0], q[1], q[2], q[3]), scale.set(size, height, size)));
    this.mesh.setColorAt(instance, tint.copy(color).multiplyScalar(strength));
  }

  get used(): number {
    return this.mesh.instanceCount - this.free.length;
  }

  dispose(): void {
    this.mesh.dispose();
    (this.mesh.material as Material).dispose();
  }
}

interface LootModel {
  batch: ThingMeshes;
  inst: number;
  size: number;
  mid: Vec3;
  flat: boolean;
}

interface DropIndex {
  packs: Record<string, { mesh: string; sheet: string; small: string }>;
  models: Record<string, string>;
  standIn: number | string;
}

class LootModels {
  base: string;
  small: boolean;
  add: (batch: ThingMeshes) => void;
  index: DropIndex | null = null;
  packs = new Map<string, Promise<{ batch: ThingMeshes; boxes: Map<string, { mid: Vec3; size: number; flat: boolean }> }>>();
  disposed = false;

  constructor(base: string, small: boolean, add: (batch: ThingMeshes) => void) {
    this.base = base;
    this.small = small;
    this.add = add;
  }

  async get(name: string): Promise<Response> {
    const response = await fetch(`${this.base}drops/${name}`);
    if (!response.ok) throw Error(`${name}: ${response.status}`);
    return response;
  }

  pack(name: string, { mesh, sheet, small }: { mesh: string; sheet: string; small: string }) {
    let pack = this.packs.get(name);
    if (!pack) {
      this.packs.set(
        name,
        (pack = (async () => {
          const [shapes, picture] = await Promise.all([
            this.get(mesh)
              .then((r) => r.arrayBuffer())
              .then(gunzip)
              .then(readMeshPack),
            this.get(this.small ? small : sheet)
              .then((r) => r.blob())
              .then((blob) => createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })),
          ]);
          const boxes = new Map([...shapes].map(([model, g]) => [model, this.box(g)]));
          const batch = new ThingMeshes(shapes, picture);
          batch.mesh.name = `crypt-chest-${name}`;
          batch.mesh.castShadow = false;
          if (this.disposed) batch.dispose();
          else this.add(batch);
          return { batch, boxes };
        })()),
      );
    }
    return pack;
  }

  box(geometry: BufferGeometry): { mid: Vec3; size: number; flat: boolean } {
    const { min, max } = geometry.boundingBox!;
    const w = max.x - min.x;
    const h = max.y - min.y;
    const d = max.z - min.z;
    geometry.setAttribute('color', new BufferAttribute(new Uint8Array(geometry.getAttribute('position').count * 3).fill(255), 3, true));
    return { mid: [(min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2], size: Math.max(w, h, d), flat: h < Math.max(w, d) * 0.5 };
  }

  async take(model: number | string, size: number): Promise<LootModel | null> {
    try {
      const index: DropIndex = this.index ?? (await (await this.get('index.json')).json());
      this.index = index;
      const name = String(index.models[model] ? model : index.standIn);
      const packName = index.models[name]!;
      const { batch, boxes } = await this.pack(packName, index.packs[packName]!);
      if (this.disposed) return null;
      const { mid, size: fits, flat } = boxes.get(name)!;
      return { batch, inst: batch.take(name), size: size / fits, mid, flat };
    } catch (error) {
      console.warn('crypt: no model for what is in the chest', error);
      return null;
    }
  }

  static put(model: LootModel, at: Vec3, q: Quat, size: number): void {
    model.batch.put(model.inst, at, q, model.size * size);
  }

  dispose(remove: (batch: ThingMeshes) => void): void {
    this.disposed = true;
    for (const pack of this.packs.values()) {
      pack.then(
        ({ batch }) => {
          remove(batch);
          batch.dispose();
        },
        () => undefined,
      );
    }
    this.packs.clear();
  }
}

const WAYS: Record<string, Way> = { tanise: 'rises', gordon: 'chain', wraith: 'souls', hero: 'light' };
const CHEST_HIGH = 2.08;
const LID_HINGE: Vec3 = [0, 1.366, -0.744];
const LID_SLIT: Vec3 = [1.011, -0.636, 0.628];

interface ChestPose {
  up: number;
  back: number;
  lean: number;
  yaw: number;
  size: number;
}

const AT_REST: ChestPose = { up: 0, back: 0, lean: 0, yaw: 0, size: 1 };
const PUSHES = [
  [0, 640, 1, 0.07],
  [860, 1520, 0.85, -0.06],
  [1720, 2280, 0.72, 0.035],
];
const CHAIN_REST = 0.85;
const CHAIN_DOWN = 2050;
const CHAIN_LET_GO = 2450;
const CHAIN_DROP = 2650;

type Way = 'rises' | 'chain' | 'souls' | 'light';

const ARRIVALS: Record<Way, { ms: number; pose: (ms: number) => ChestPose; beats: { at: number; what: string }[] }> = {
  rises: {
    ms: 2600,
    pose(ms) {
      let up = -2.45;
      let lean = 0;
      for (const [from, to, rise, tilt] of PUSHES) {
        const t = smooth01((ms - from!) / (to! - from!));
        up += rise! * t;
        lean += tilt! * Math.sin(Math.PI * clamp((ms - from!) / (to! - from! + 180)));
      }
      if (ms > 2280) up *= 1 - clamp((ms - 2280) / 200) ** 2;
      const pushing = PUSHES.some(([from, to]) => ms > from! && ms < to!);
      return { up, back: 0, lean: lean + (pushing ? Math.sin(ms / 19) * 0.012 : 0), yaw: 0, size: 1 };
    },
    beats: [
      { at: 0, what: 'grinds' },
      { at: 860, what: 'grinds' },
      { at: 1720, what: 'grinds' },
      { at: 2480, what: 'thud' },
    ],
  },
  chain: {
    ms: 2850,
    pose(ms) {
      const swing = Math.sin(ms / 310) * 0.07 * clamp(1 - ms / 3400);
      const down = clamp(ms / CHAIN_DOWN);
      if (ms < 2050) return { up: CHAIN_REST + 14.15 * (1 - down) ** 1.25, back: 0, lean: swing, yaw: swing * 2, size: 1 };
      if (ms < 2450) {
        const t = (ms - CHAIN_DOWN) / 400;
        return { up: CHAIN_REST - Math.sin(t * Math.PI * 2) * 0.16 * (1 - t), back: 0, lean: swing, yaw: swing * 2 * (1 - t), size: 1 };
      }
      const fall = clamp((ms - CHAIN_LET_GO) / 200);
      const bounce = clamp((ms - CHAIN_DROP) / 190);
      return {
        up: ms < 2650 ? CHAIN_REST * (1 - fall * fall) : 0.22 * bounce * (1 - bounce),
        back: 0,
        lean: swing * (1 - fall),
        yaw: 0,
        size: 1,
      };
    },
    beats: [
      { at: 0, what: 'chain' },
      { at: CHAIN_DROP, what: 'thud' },
    ],
  },
  souls: {
    ms: 2900,
    pose(ms) {
      const pop = clamp((ms - 950) / 280);
      const settle = smooth01((ms - 950 - 200) / 1700);
      return {
        up: 2.7 * (1 - settle),
        back: 1.1 * (1 - settle),
        lean: Math.sin(ms / 420) * 0.06 * (1 - settle),
        yaw: 0,
        size: ms < 950 ? 0 : 1 + 0.14 * Math.sin(pop * Math.PI) - (1 - pop) ** 2 * 0.8,
      };
    },
    beats: [
      { at: 0, what: 'gathers' },
      { at: 950, what: 'appears' },
      { at: 2820, what: 'touches' },
    ],
  },
  light: {
    ms: 2560,
    pose(ms) {
      const t = clamp((ms - 350) / 2150);
      return { up: 7.5 * (1 - smooth01(t)), back: 0, lean: 0, yaw: -2.6 * (1 - smooth01(t)), size: ms < 350 ? 0 : clamp((ms - 350) / 260) };
    },
    beats: [
      { at: 0, what: 'shines' },
      { at: 2480, what: 'touches' },
    ],
  },
};
const wayOf = (boss: string): Way => WAYS[boss] ?? 'light';
const LID_OPEN = 1.83;
const LID_SWING_MS = 620;

function lidOpen(ms: number): number {
  if (ms <= 0) return 0;
  if (ms < 130) return 0.13 * smooth01(ms / 130);
  const t = clamp((ms - 130) / LID_SWING_MS);
  if (t < 1) return 0.13 + (LID_OPEN * 1.07 - 0.13) * t * t * (2.4 - 1.4 * t);
  const s = clamp((ms - 130 - LID_SWING_MS) / 300);
  return LID_OPEN * (1 + 0.07 * Math.cos(s * Math.PI * 1.5) * (1 - s));
}

function lidRattle(progress: number, hands: number, now: number): number {
  const p = clamp(progress) * (0.7 + 0.15 * Math.min(4, hands));
  return 0.012 + 0.055 * p + Math.abs(Math.sin(now / 57)) * 0.04 * p;
}

const LOOT_START: [number, number] = [1.25, 0.3];

function lootSpot(i: number, n: number, rare: boolean): Vec3 {
  const gap = Math.min(rare ? 1.25 : 0.86, 4.6 / Math.max(1, n));
  const x = (i - (n - 1) / 2) * gap;
  return [x, (rare ? 3.1 : 2.05) - x * x * 0.06, rare ? 1.15 : 1.35];
}

const lootRise = (ms: number): number => {
  const t = clamp(ms / 760) - 1;
  return 1 + 2.2 * t ** 3 + 1.2 * t ** 2;
};

function flyTo(from: Vec3, to: Vec3, t: number): Vec3 {
  const k = clamp(t) ** 2;
  const arc = Math.sin(clamp(t) * Math.PI) * 0.5;
  return [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k + arc, from[2] + (to[2] - from[2]) * k];
}

const COINS: Vec3[] = [
  [-1.18, 1.22, 0.4],
  [-0.62, 1.38, 2.1],
  [-0.86, 1.66, 4],
  [0.12, 1.3, 1.2],
  [0.58, 1.62, 5.1],
  [0.98, 1.24, 3],
  [1.3, 1.5, 0.9],
  [-0.2, 1.86, 2.7],
];

function coinFlight(i: number, ms: number): [number, number] {
  const t = clamp((ms - 330 - i * 34) / 620);
  return [t, Math.sin(t * Math.PI) * (0.55 + (i % 3) * 0.2)];
}

const EMPTY_MS = 5200;
const UNITS = 25;
const FOLDER = '/ui/bosschest/';
const SHOWN = 75;
const PICKS = 380;
const SOUNDS = { grinds: 90413, thud: 90414, touches: 90415, opens: 90416, rattles: 90418, chain: 90404, souls: 90131, light: 90141 };
const GOLD = new Color('#ffb84a');
const RARE_GOLD = new Color('#ffd98a');
const LAMP_GOLD = new Color('#ffb84a').multiplyScalar(2.4);
const LAMP_BLUE = new Color('#5a9dff').multiplyScalar(2.6);
const GOLD_MODEL = 7e4;
const MAX_ITEMS = 6;
const RATTLE_MS = 640;
const CHAIN_TOP = 26;
const NO_TURN: Quat = [0, 0, 0, 1];

interface Piece {
  rare: boolean;
  item: number;
  born: number;
  i: number;
  n: number;
  model: LootModel | null;
  halo: number;
  leaves: number;
  to: number;
  from: Vec3 | null;
  gone: boolean;
}

interface ChestInsts {
  box: number;
  lid: number;
  gold: number;
  rope: number;
  coins: number[];
  rays: number;
  beam: number;
}

interface Chest {
  id: string;
  boss: string;
  way: Way;
  n: number;
  x: number;
  y: number;
  radius: number;
  base: Vec3;
  q: Quat;
  light: Vec3;
  shadow: ShadowPatch;
  state: string;
  usable: boolean;
  full: boolean;
  comes: number;
  opens: number;
  empties: number;
  told: number;
  rattled: number;
  hands: Map<number, { by: number; id: string; startedAt: number; endsAt: number }>;
  pieces: Piece[];
  insts: ChestInsts | null;
  lit: number;
  lamp: number;
  still: boolean;
}

interface ChestPlace {
  at: Vec3;
  n?: Vec3;
  light?: Vec3;
  shadow: number[];
}

type CryptEvent = { t: string; [key: string]: any };

export class Chests {
  stage: CryptStage;
  batch: ThingMeshes | null = null;
  shadows: ThingShadows | null = null;
  glow: ChestGlow | null = null;
  places: ChestPlace[] = [];
  spare: ShadowPatch[] = [];
  patches: ShadowPatch[] = [];
  lying: LootModels;
  all = new Map<string, Chest>();
  won: { item: number; who: number; at: number }[] = [];
  me = { x: 0, y: 0 };
  visible = false;
  disposed = false;
  looked = 0;
  point = new Vector3();

  constructor(stage: CryptStage) {
    this.stage = stage;
    const { audio, scene } = stage.d.o.game;
    this.lying = new LootModels('/assets/', scene?.quality === 'phone', (batch) => {
      scene?.add(batch.mesh);
    });
    if (audio?.more) {
      fetch(`${FOLDER}sound.json`)
        .then((r) => r.json())
        .then((parts) => {
          audio.more(`${FOLDER}sound`, parts);
        })
        .catch((error) => {
          console.warn('crypt: no sounds of the chest', error);
        });
    }
    if (scene) {
      this.load().catch((error) => {
        console.warn('crypt: no chest', error);
      });
    }
  }

  async load(): Promise<void> {
    const file = async (name: string): Promise<Response> => {
      const response = await fetch(`${FOLDER}${name}`);
      if (!response.ok) throw Error(`${name}: ${response.status}`);
      return response;
    };
    const [mesh, places, picture] = await Promise.all([
      file('chest.mesh')
        .then((r) => r.arrayBuffer())
        .then(gunzip),
      file('places.json').then((r) => r.json() as Promise<ChestPlace[]>),
      file('chest.webp')
        .then((r) => r.blob())
        .then((blob) => createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })),
    ]);
    if (this.disposed) {
      picture.close();
      return;
    }
    const scene = this.stage.d.o.game.scene;
    const batch = (this.batch = new ThingMeshes(parseThings(mesh).geometry, picture));
    const shadows = (this.shadows = new ThingShadows());
    const glow = (this.glow = new ChestGlow(LID_SLIT));
    batch.mesh.name = 'crypt-chest';
    this.places = places;
    this.patches = places.map((p) => shadows.add(p.at[0], -p.at[1], p.shadow[0]!, p.shadow.slice(1), false));
    this.spare = Array.from({ length: 4 }, () => shadows.add(0, 0, 1, Array(49).fill(-500), false));
    shadows.close();
    for (const mesh3d of [batch.mesh, shadows.mesh, glow.mesh]) {
      mesh3d.visible = false;
      scene.add(mesh3d);
    }
    setPicker(
      {
        pick: (ray, extra) => this.pick(ray, extra as number),
        part: (id) => this.part(id),
        tap: (id) => {
          this.tap(id);
        },
      },
      'chests',
    );
    this.state();
  }

  state(): void {
    for (const id of [...this.all.keys()]) if (!this.stage.run.things.has(id)) this.forget(id);
    for (const thing of this.stage.run.things.values()) if (thing.kind === 'chest') this.set(thing);
  }

  receive(message: CryptEvent, at: number): void {
    const { t, end } = message;
    if (message.t === 'state') {
      for (const chest of this.all.values()) chest.hands.clear();
      this.state();
      for (const using of message.state.using) this.all.get(using.id)?.hands.set(using.by, using);
    } else if (message.t === 'object') {
      if (message.object.kind === 'chest') this.set(message.object);
    } else if (message.t === 'using') {
      const chest = this.all.get(message.using.id);
      if (chest) {
        chest.hands.set(message.using.by, message.using);
        chest.still = false;
      }
    } else if (message.t === 'usingEnd') {
      const chest = this.all.get(message.id);
      if (chest) {
        chest.hands.delete(message.by);
        chest.still = false;
      }
    } else if (message.t === 'chest') {
      const chest = this.all.get(`chest-${message.chest.boss}`);
      if (chest) {
        chest.full = message.chest.full;
        this.looked = 0;
        if (message.chest.opened) this.mine(chest, message.chest, at);
      }
    } else if (message.t === 'left') for (const id of [...this.all.keys()]) this.forget(id);
    else if (t === 'lotEnd' && end?.winner) {
      this.won.push({ item: end.item.id, who: end.winner.objectId, at });
      this.follow(at);
    }
    if (message.t === 'object' && message.object.kind === 'chest') this.follow(at);
  }

  set(thing: CryptThing): void {
    if (!this.batch) return;
    const now = performance.now();
    const { calm, d } = this.stage;
    const since = thing.since ? d.clock.local(thing.since) : now;
    const age = now - since;
    const fresh = !this.all.has(thing.id);
    const chest = this.all.get(thing.id) ?? this.make(thing);
    const was = fresh ? '' : chest.state;
    chest.usable = !!thing.usable;
    chest.radius = thing.radius;
    chest.still = false;
    if (thing.state === was) {
      this.rare(chest, thing, now);
      return;
    }
    chest.state = thing.state!;
    if (thing.state === 'shut') {
      const { ms, beats } = ARRIVALS[chest.way];
      chest.comes = age < ms && !calm ? since : -Infinity;
      chest.opens = chest.empties = Infinity;
      chest.told = chest.comes === -Infinity ? 99 : beats.filter((b) => b.at < age - 250).length;
    } else {
      if (chest.opens === Infinity) {
        chest.comes = -Infinity;
        chest.told = 99;
        chest.opens = age < 1050 ? since : -Infinity;
        if (chest.opens > -Infinity) this.flies(chest);
      }
      chest.empties = thing.state === 'done' ? (chest.opens === -Infinity ? -Infinity : Math.max(now, chest.opens + EMPTY_MS)) : Infinity;
    }
    this.rare(chest, thing, now);
    this.looked = 0;
  }

  make(thing: CryptThing): Chest {
    const x = thing.x / UNITS;
    const y = thing.y / UNITS;
    const scene = this.stage.d.o.game.scene;
    const index = this.places.findIndex((p) => Math.hypot(p.at[0] - x, p.at[1] - y) < 0.6);
    const order = ['tanise', 'gordon', 'wraith', 'hero'];
    const boss: string = thing.boss || thing.id.replace('chest-', '');
    const place = this.places[index];
    const turn = ((thing.turn || 270) * Math.PI) / 180;
    const facing = axisAngle([0, 1, 0], Math.atan2(Math.cos(turn), -Math.sin(turn)));
    let up: Vec3 = place?.n ?? [0, 1, 0];
    let ground = place?.at[2] ?? 0;
    let shadow = this.patches[index]!;
    if (!place) {
      const height = (dx: number, dy: number): number => scene.groundHeight(thing.x + dx * UNITS, thing.y + dy * UNITS) / UNITS;
      const sx = (height(1, 0) - height(-1, 0)) / 2;
      const sy = (height(0, 0.7) - height(0, -0.7)) / 1.4;
      const length = Math.hypot(sx, 1, sy);
      up = Math.hypot(sx, sy) < 0.3 ? [-sx / length, 1 / length, sy / length] : [0, 1, 0];
      ground = height(0, 0) - 0.06;
      shadow = this.spare[this.all.size % this.spare.length]!;
      this.shadows!.lay(
        shadow,
        [x, -y],
        0,
        [2.1, 2.1],
        Array.from({ length: 49 }, (_, i) => {
          const h = height(((i % 7) / 3 - 1) * 2.1, (Math.floor(i / 7) / 3 - 1) * 2.1);
          return Math.abs(h - ground) < 0.4 ? h : ground;
        }),
      );
    }
    const tilt = Math.hypot(up[0], up[2]);
    const chest: Chest = {
      id: thing.id,
      boss,
      way: wayOf(boss),
      n: PICKS + (order.indexOf(boss) + 1 || order.length + 1 + this.all.size) - 1,
      x: thing.x,
      y: thing.y,
      radius: thing.radius,
      base: [x, ground, -y],
      q: tilt > 1e-4 ? mulQuat(axisAngle([up[2], 0, -up[0]], Math.asin(Math.min(1, tilt))), facing) : facing,
      light: place?.light ?? [0.9, 0.92, 0.92],
      shadow,
      state: '',
      usable: false,
      full: false,
      comes: -Infinity,
      opens: Infinity,
      empties: Infinity,
      told: 0,
      rattled: 0,
      hands: new Map(),
      pieces: [],
      insts: null,
      lit: -1,
      lamp: 0,
      still: false,
    };
    this.all.set(thing.id, chest);
    return chest;
  }

  flies(chest: Chest): void {
    const { stage } = this;
    stage.sound(SOUNDS.opens, chest.x, chest.y, 0.5);
    if (!stage.calm) stage.scene?.at(FX.column, chest.x, chest.y, 1.5);
  }

  piece(chest: Chest, item: number, model: number, rare: boolean, born: number): void {
    const piece: Piece = { rare, item, born, i: 0, n: 1, model: null, halo: -1, leaves: Infinity, to: 0, from: null, gone: false };
    chest.pieces.push(piece);
    chest.still = false;
    this.lying.take(model, rare ? 1.3 : 0.8).then((loaded) => {
      if (!loaded) return;
      if (piece.gone || this.disposed) loaded.batch.give(loaded.inst);
      else {
        piece.model = loaded;
        loaded.batch.light(loaded.inst, 1.12, 1.1, 1.06);
      }
    });
  }

  row(chest: Chest, rare: boolean): void {
    const pieces = chest.pieces.filter((p) => p.rare === rare && p.leaves === Infinity);
    pieces.forEach((p, i) => {
      p.i = i;
      p.n = pieces.length;
    });
  }

  mine(chest: Chest, { gold, items }: { gold: number; items: { id: number }[] }, at: number): void {
    const { itemModel } = this.stage.d.o;
    if (gold > 0) this.piece(chest, 0, GOLD_MODEL, false, at);
    for (const { id } of items.slice(0, MAX_ITEMS)) this.piece(chest, id, itemModel?.(id) ?? 0, false, at);
    this.row(chest, false);
  }

  rare(chest: Chest, thing: CryptThing, now: number): void {
    if (thing.state === 'shut') return;
    const items: number[] = (thing.items ?? []).map((i: { id: number }) => i.id);
    for (const piece of chest.pieces) {
      if (!piece.rare || piece.leaves !== Infinity) continue;
      const i = items.indexOf(piece.item);
      if (i >= 0) items.splice(i, 1);
      else {
        piece.leaves = now + 350;
        piece.to = thing.by;
      }
    }
    for (const id of items.slice(0, MAX_ITEMS)) this.piece(chest, id, this.stage.d.o.itemModel?.(id) ?? 0, true, now);
    if (items.length) this.row(chest, true);
  }

  follow(now: number): void {
    this.won = this.won.filter((w) => now - w.at < 3e3);
    for (const chest of this.all.values()) {
      for (const piece of chest.pieces) {
        if (piece.rare && piece.leaves < Infinity && !piece.from) {
          const i = this.won.findIndex((w) => w.item === piece.item);
          if (i >= 0) {
            piece.to = this.won[i]!.who;
            this.won.splice(i, 1);
          }
        }
      }
    }
  }

  lose(piece: Piece): void {
    piece.gone = true;
    if (piece.model) piece.model.batch.give(piece.model.inst);
    if (piece.halo >= 0) this.glow!.give(piece.halo);
    piece.model = null;
    piece.halo = -1;
  }

  show(visible: boolean): void {
    this.visible = visible;
    if (!visible) for (const id of [...this.all.keys()]) this.forget(id);
    this.lights();
  }

  lights(): void {
    const on = this.visible && [...this.all.values()].some((c) => c.insts);
    if (this.batch) this.batch.mesh.visible = this.shadows!.mesh.visible = this.glow!.mesh.visible = on;
  }

  forget(id: string): void {
    const chest = this.all.get(id);
    if (!chest) return;
    for (const piece of chest.pieces) this.lose(piece);
    this.drop(chest);
    this.all.delete(id);
  }

  drop(chest: Chest): void {
    const { scene } = this.stage;
    const key = `bc ${chest.id}`;
    scene?.dropLamp(key);
    scene?.dropRing(key);
    if (!chest.insts) return;
    const { box, lid, gold, rope, coins, rays, beam } = chest.insts;
    for (const instance of [box, lid, gold, rope, ...coins]) if (instance >= 0) this.batch!.give(instance);
    this.glow!.give(rays);
    if (beam >= 0) this.glow!.give(beam);
    this.shadows!.set(chest.shadow, 0);
    chest.insts = null;
    chest.lit = -1;
    chest.lamp = 0;
    chest.still = false;
  }

  frame(now: number, me: Point): void {
    this.me.x = me.x;
    this.me.y = me.y;
    if (!this.visible || !this.batch || !this.all.size) return;
    if (now - this.looked > 250) {
      this.looked = now;
      for (const chest of this.all.values()) this.look(chest, now);
      this.lights();
    }
    for (const chest of this.all.values()) {
      this.tell(chest, now);
      if (chest.insts) this.beam(chest, chest.insts, now);
      if (chest.insts && !chest.still) this.move(chest, now);
    }
  }

  look(chest: Chest, now: number): void {
    const batch = this.batch!;
    const glow = this.glow!;
    const { stage } = this;
    if (Math.hypot(chest.x - this.me.x, chest.y - this.me.y) / UNITS > SHOWN + (chest.insts ? 3 : 0)) {
      this.drop(chest);
      return;
    }
    if (!chest.insts) {
      chest.insts = { box: batch.take('box'), lid: batch.take('lid'), gold: -1, rope: -1, coins: [], rays: glow.take('rays'), beam: -1 };
      chest.still = false;
      chest.lit = -1;
    }
    const fires = cryptGloom.fires as { lightAt(x: number, y: number): number } | null;
    const level = (Math.round((fires?.lightAt(chest.x, chest.y) ?? 0) * 20) / 20) * 0.9;
    const open = chest.opens < now && now < chest.empties;
    const lit = level + (open ? 10 : 0) + chest.insts.coins.length * 100 + (chest.insts.gold >= 0 ? 5e3 : 0);
    if (lit !== chest.lit) {
      const [r, g, b] = chest.light;
      const boost = open ? 1.12 : 1;
      chest.lit = lit;
      for (const instance of [chest.insts.box, chest.insts.lid, chest.insts.rope]) {
        if (instance >= 0) batch.light(instance, r * (1 + level) * boost, g * (1 + level * 0.65) * boost, b * (1 + level * 0.33));
      }
      for (const instance of [chest.insts.gold, ...chest.insts.coins]) if (instance >= 0) batch.light(instance, 1.1, 1.05, 0.98);
    }
    const key = `bc ${chest.id}`;
    const arrived = now >= chest.comes + ARRIVALS[chest.way].ms;
    if (arrived && (chest.usable || chest.full)) stage.scene?.ring(key, chest.x, chest.y, 2.5, '#ffc860', false);
    else stage.scene?.dropRing(key);
    const lamp = now >= chest.empties + 900 ? 0 : open ? 3 : !arrived && chest.way === 'souls' ? 1 : 2;
    if (lamp !== chest.lamp) {
      stage.scene?.dropLamp(key);
      chest.lamp = lamp;
    }
    if (lamp) stage.scene?.lamp(key, chest.x, chest.y, (chest.base[1] + (open ? 2.6 : 1.9)) * UNITS, lamp === 1 ? LAMP_BLUE : LAMP_GOLD, open ? 13 : 8);
  }

  beam(chest: Chest, insts: ChestInsts, now: number): void {
    const since = now - chest.comes - ARRIVALS[chest.way].ms;
    const wanted = since >= 0 && chest.state === 'shut';
    const glow = this.glow!;
    if (wanted && insts.beam < 0) insts.beam = glow.take('beam');
    else if (!wanted && insts.beam >= 0) {
      glow.give(insts.beam);
      insts.beam = -1;
    }
    if (insts.beam < 0) return;
    const { x: ex, z: ez } = this.stage.d.o.game.scene.camera.position;
    const [bx, by, bz] = chest.base;
    glow.put(
      insts.beam,
      [bx, by + 1.5, bz],
      axisAngle([0, 1, 0], Math.atan2(ex - bx, ez - bz)),
      1.25,
      13,
      GOLD,
      clamp(since / 700) * (this.stage.calm ? 0.5 : 0.5 + Math.sin(now / 900) * 0.07),
    );
  }

  tell(chest: Chest, now: number): void {
    const { beats } = ARRIVALS[chest.way];
    const beat = beats[chest.told];
    if (!beat || now < chest.comes + beat.at) return;
    chest.told++;
    this.beat(beat.what, chest);
  }

  beat(what: string, chest: Chest): void {
    const { stage } = this;
    const { scene } = stage;
    const { x, y } = chest;
    if (what === 'grinds') {
      stage.sound(SOUNDS.grinds, x, y, 0.5);
      scene?.at(28, x, y, 0.85);
    } else if (what === 'chain') stage.sound(SOUNDS.chain, x, y, 0.5);
    else if (what === 'thud') {
      stage.sound(SOUNDS.thud, x, y, 0.5);
      scene?.at(28, x, y, 1.1);
    } else if (what === 'touches') {
      stage.sound(SOUNDS.touches, x, y, 0.6);
      scene?.at(28, x, y, 0.45);
    } else if (what === 'gathers') {
      stage.sound(SOUNDS.souls, x, y, 0.5);
      scene?.at(FX.gathers, x, y, 1.7, 2.9 * UNITS);
    } else if (what === 'appears') scene?.at(FX.souls, x, y, 2, 2.6 * UNITS);
    else {
      stage.sound(SOUNDS.light, x, y, 0.5);
      scene?.at(FX.column, x, y, 2.2);
      scene?.at(FX.lightComes, x, y, 1.4);
    }
  }

  move(chest: Chest, now: number): void {
    const { stage } = this;
    const { calm } = stage;
    const batch = this.batch!;
    const glow = this.glow!;
    const insts = chest.insts!;
    const since = now - chest.comes;
    const { ms, pose: poseAt } = ARRIVALS[chest.way];
    const arriving = since < ms;
    const pose = arriving ? poseAt(since) : AT_REST;
    const [bx, by, bz] = chest.base;
    const q = pose.yaw || pose.lean ? mulQuat(mulQuat(chest.q, axisAngle([0, 1, 0], pose.yaw)), axisAngle([0, 0, 1], pose.lean)) : chest.q;
    const back = rotateByQuat(chest.q, [0, 0, -pose.back]);
    const at: Vec3 = [bx + back[0], by + back[1] + pose.up, bz + back[2]];
    const size = Math.max(1e-3, pose.size);
    const opened = now - chest.opens;
    const open = opened >= 0;
    const hands = chest.hands.size;
    const progress = hands
      ? Math.max(
          ...[...chest.hands.values()].map((using) => {
            const { clock } = stage.d;
            const start = clock.local(using.startedAt);
            return clamp((now - start) / Math.max(1, clock.local(using.endsAt) - start));
          }),
        )
      : 0;
    const lid = open ? (calm ? LID_OPEN : lidOpen(opened)) : hands ? (calm ? 0.05 : lidRattle(progress, hands, now)) : 0;
    const place = (instance: number, offset: Vec3, turn: Quat = q): void => {
      const o = rotateByQuat(q, [offset[0] * size, offset[1] * size, offset[2] * size]);
      batch.put(instance, [at[0] + o[0], at[1] + o[1], at[2] + o[2]], turn, size);
    };
    if (hands && !open && now - chest.rattled > RATTLE_MS) {
      chest.rattled = now;
      stage.sound(SOUNDS.rattles, chest.x, chest.y);
    }
    place(insts.box, [0, 0, 0]);
    place(insts.lid, LID_HINGE, mulQuat(q, axisAngle([1, 0, 0], -lid)));
    const emptied = clamp((now - chest.empties) / 900);
    const goldShown = lid > 0 && emptied < 1;
    if (goldShown && insts.gold < 0) {
      insts.gold = batch.take('gold');
      this.look(chest, now);
    } else if (!goldShown && insts.gold >= 0) {
      batch.give(insts.gold);
      insts.gold = -1;
    }
    if (insts.gold >= 0) place(insts.gold, [0, calm ? 0 : -0.95 * emptied * emptied, 0]);
    const chained = (chest.way === 'chain' && arriving) || (chest.way === 'chain' && since < 4550);
    if (chained && insts.rope < 0) {
      insts.rope = batch.take('chain');
      this.look(chest, now);
    } else if (!chained && insts.rope >= 0) {
      batch.give(insts.rope);
      insts.rope = -1;
    }
    if (insts.rope >= 0) {
      const up = since < 2450 ? pose.up : ARRIVALS.chain.pose(CHAIN_LET_GO - 1).up;
      const pulled = Math.max(0, since - CHAIN_LET_GO - 260) / 1e3;
      const top = rotateByQuat(q, [0, CHEST_HIGH - 0.06, 0]);
      batch.put(
        insts.rope,
        [since < 2450 ? at[0] + top[0] : bx, by + up + CHEST_HIGH - 0.06 + CHAIN_TOP + pulled * pulled * 9 + pulled * 2, since < 2450 ? at[2] + top[2] : bz],
        NO_TURN,
      );
    }
    if (open && !insts.coins.length) {
      for (let i = 0; i < COINS.length; i++) insts.coins.push(batch.take('coin'));
      this.look(chest, now);
    }
    insts.coins.forEach((instance, i) => {
      const [cx, cz, spin] = COINS[i]!;
      const [t, hop] = calm || chest.opens === -Infinity ? [1, 0] : coinFlight(i, opened);
      const from: Vec3 = [cx * 0.5, 1.3, 0.3];
      const o = rotateByQuat(chest.q, [from[0] + (cx - from[0]) * t, from[1] + (0.07 - from[1]) * t * t + hop, from[2] + (cz - from[2]) * t]);
      batch.put(
        instance,
        [bx + o[0], by + o[1], bz + o[2]],
        mulQuat(chest.q, mulQuat(axisAngle([0, 1, 0], spin), axisAngle([1, 0, 0], (1 - t) * 11))),
        t > 0 ? 1 : 1e-3,
      );
    });
    const shine = open
      ? (1 - emptied) * (0.6 + 0.4 * Math.max(0, 1 - Math.max(0, opened - 500) / 1500)) * clamp(opened / 300)
      : hands
        ? 0.35 + 0.5 * progress
        : 0;
    const reach = open ? 1 + 1.3 * clamp(opened / 700) : 0.1 + 0.5 * lid;
    const slit = rotateByQuat(q, [0, 1.3 * size, 0]);
    glow.put(insts.rays, [at[0] + slit[0], at[1] + slit[1], at[2] + slit[2]], q, shine > 0.01 ? 1 : 1e-3, shine > 0.01 ? reach : 1e-3, GOLD, shine);
    this.shadows!.set(chest.shadow, 0.74 * clamp(1 - pose.up / 7) * (pose.up < 0 ? clamp(1 + pose.up / 2.4) : 1) * +(pose.size > 0));
    for (const piece of chest.pieces) this.hang(chest, piece, now);
    if (chest.pieces.some((p) => p.gone)) chest.pieces = chest.pieces.filter((p) => !p.gone);
    chest.still =
      !arriving && !chained && !hands && (!open || opened > 5200) && !chest.pieces.length && (chest.empties === Infinity || emptied >= 1);
  }

  hang(chest: Chest, piece: Piece, now: number): void {
    const { stage } = this;
    const { calm } = stage;
    const scene = stage.d.o.game.scene;
    const age = now - (Math.max(piece.born, chest.opens === -Infinity ? 0 : chest.opens + 480) + (piece.rare ? 260 : 0) + piece.i * 120);
    if (!piece.rare && piece.leaves === Infinity && age > 3500) {
      piece.leaves = now;
      piece.to = stage.me!;
    }
    if (!piece.model) {
      if (now >= piece.leaves) this.lose(piece);
      return;
    }
    if (age < 0) {
      LootModels.put(piece.model, [0, -500, 0], NO_TURN, 1e-3);
      return;
    }
    const rise = calm ? 1 : lootRise(age);
    const [sx, sy, sz] = lootSpot(piece.i, piece.n, piece.rare);
    const o = rotateByQuat(chest.q, [sx * clamp(rise), 0, LOOT_START[1] + (sz - LOOT_START[1]) * clamp(rise) ** 2]);
    const y = chest.base[1] + LOOT_START[0] + (sy - LOOT_START[0]) * rise + (calm ? 0 : Math.sin(now / 640 + piece.i * 1.7) * 0.05);
    let at: Vec3 = [chest.base[0] + o[0], y, chest.base[2] + o[2]];
    let size = clamp(0.25 + age / 420, 0, 1);
    if (now >= piece.leaves) {
      piece.from ??= at;
      const t = calm ? 1 : (now - piece.leaves) / 480;
      const to: Vec3 =
        piece.to && scene.entityPoint(piece.to, 'center', this.point)
          ? [this.point.x, this.point.y, this.point.z]
          : [chest.base[0], chest.base[1] + 1, chest.base[2]];
      if (t >= 1) {
        this.lose(piece);
        return;
      }
      at = flyTo(piece.from, to, t);
      size *= 1 - 0.65 * t * t;
    }
    const { x: ex, z: ez } = scene.camera.position;
    const yaw = Math.atan2(ex - at[0], ez - at[2]) + (calm ? 0 : Math.sin(now / 900 + piece.i) * 0.45);
    const facing = axisAngle([0, 1, 0], yaw);
    const turn = piece.model.flat ? mulQuat(facing, axisAngle([1, 0, 0], 1.25)) : facing;
    const mid = rotateByQuat(turn, piece.model.mid.map((v) => v * piece.model!.size * size) as Vec3);
    LootModels.put(piece.model, [at[0] - mid[0], at[1] - mid[1], at[2] - mid[2]], turn, size);
    if (piece.halo < 0) piece.halo = this.glow!.take('round');
    const toEye = Math.atan2(ex - at[0], ez - at[2]);
    const behind = piece.rare ? 0.5 : 0.3;
    this.glow!.put(
      piece.halo,
      [at[0] - Math.sin(toEye) * behind, at[1], at[2] - Math.cos(toEye) * behind],
      axisAngle([0, 1, 0], toEye),
      (piece.rare ? 1.5 : 0.72) * size,
      (piece.rare ? 1.5 : 0.72) * size,
      piece.rare ? RARE_GOLD : GOLD,
      piece.rare ? 0.62 + (calm ? 0 : Math.sin(now / 420) * 0.1) : 0.34,
    );
  }

  get busy(): boolean {
    return [...this.all.values()].some((c) => c.pieces.some((p) => !p.rare && !p.gone));
  }

  can(chest: Chest | undefined, now = performance.now()): chest is Chest {
    return (
      chest !== undefined &&
      (chest.usable || (chest.full && chest.state !== 'shut')) &&
      now >= chest.comes + ARRIVALS[chest.way].ms &&
      !chest.hands.has(this.stage.me!)
    );
  }

  use(id: string): void {
    if (!this.all.get(id)?.hands.has(this.stage.me!)) this.stage.d.send({ op: 'use', id });
  }

  nearest(me: Point): { far: number; at: Point & { up?: number }; text: string; use: () => void } | null {
    for (const chest of this.all.values()) {
      const far = Math.hypot(chest.x - me.x, chest.y - me.y);
      if (far <= chest.radius && this.can(chest)) {
        return {
          far,
          at: { x: chest.x, y: chest.y, ...(chest.state === 'open' && { up: 104 }) },
          text: (chest.state === 'open' && cryptLabel('object', 'chestLeft')) || cryptLabel('object', 'chest'),
          use: () => {
            this.use(chest.id);
          },
        };
      }
    }
    return null;
  }

  get unopened(): boolean | null {
    const chest = [...this.all.values()].find((c) => c.boss === this.stage.run.done.at(-1));
    return chest ? chest.state === 'shut' && Math.hypot(chest.x - this.me.x, chest.y - this.me.y) <= 500 : null;
  }

  pick(ray: Ray, spread: number): { id: number; distance: number; radius: number } | null {
    if (!this.visible || !this.stage.run.inside) return null;
    for (const chest of this.all.values()) {
      if (!chest.insts || !(chest.hands.has(this.stage.me!) || this.can(chest)) || Math.hypot(chest.x - this.me.x, chest.y - this.me.y) > 1e3) continue;
      const far = Math.hypot(chest.x - ray.origin.x, chest.y - ray.origin.y);
      const radius = Math.max(1.2 * UNITS, spread * far * 0.6);
      const distance = rayCapsule(ray, { x: chest.x, y: chest.y, z: chest.base[1] * UNITS }, radius, Math.max(CHEST_HIGH * UNITS, radius * 2));
      if (distance !== null) return { id: pickId(chest.n), distance, radius };
    }
    return null;
  }

  of(id: number): Chest | undefined {
    const index = isPickId(id) ? pickIndex(id) : -1;
    return index < PICKS ? undefined : [...this.all.values()].find((c) => c.n === index);
  }

  part(id: number): { mesh: ThingMeshes['mesh']; instance: number } | null {
    const chest = this.of(id);
    return chest?.insts && this.batch ? { mesh: this.batch.mesh, instance: chest.insts.box } : null;
  }

  tap(id: number): void {
    const chest = this.of(id);
    if (!this.can(chest)) return;
    if (Math.hypot(chest.x - this.me.x, chest.y - this.me.y) <= chest.radius) this.use(chest.id);
    else {
      this.stage.d.o.walkTo({ x: chest.x, y: chest.y }, chest.radius * 0.8, () => {
        this.use(chest.id);
      });
    }
  }

  info() {
    return {
      chests: [...this.all.values()].map((c) => ({ id: c.id, state: c.state, drawn: c.insts !== null, still: c.still, pieces: c.pieces.length, way: c.way })),
      instances: this.batch?.used ?? 0,
      glow: this.glow?.used ?? 0,
    };
  }

  dispose(): void {
    this.show(false);
    this.disposed = true;
    setPicker(null, 'chests');
    const scene = this.stage.d.o.game.scene;
    this.lying.dispose((batch) => {
      scene?.remove(batch.mesh);
    });
    if (this.batch) {
      scene?.remove(this.batch.mesh);
      this.batch.dispose();
      this.batch = null;
    }
    if (this.shadows) {
      scene?.remove(this.shadows.mesh);
      this.shadows.dispose();
      this.shadows = null;
    }
    if (this.glow) {
      scene?.remove(this.glow.mesh);
      this.glow.dispose();
      this.glow = null;
    }
  }
}
