import {
  BufferAttribute,
  BufferGeometry,
  Color,
  InstancedMesh,
  LinearMipmapLinearFilter,
  Matrix4,
  MeshLambertMaterial,
  Quaternion,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  type Camera,
  type Texture,
} from 'three';
import { dressSeam } from '../app/seam.js';
import { gunzip } from '../assets/mesh-pack.js';
import type { FxBatch } from '../assets/fx-player/batch.js';
import type { EffectDef } from '../assets/fx-player/effects.js';
import type { FxRun } from '../assets/fx-player/player.js';
import { FxPack } from '../fx/fx-pack.js';
import type { FxScene, FxSound, FxWorld, Quality } from '../fx/types.js';
import type { Campfire, CampfiresInfo } from './campfires.js';

const CRACKLE = 14283;
const LEVELS: Record<Quality, { flames: number; density: number }> = {
  phone: { flames: 4, density: 0.6 },
  tablet: { flames: 8, density: 0.8 },
  desktop: { flames: 12, density: 1 },
};
const MAX_LOGS = 48;
const FLAME_RANGE = 1300;
const CALM_DENSITY = 0.35;
const GROW_S = 0.35;
const LIGHT_FADE_S = 0.9;
const SMOKE_S = 0.5;
const SINK_S = 0.7;
const LOOK_EVERY_S = 0.25;
const LIGHT_LIFT = 1.3;
const LIGHT_RADIUS = 9;
const LIGHT_COLOR = new Color('#ff9a45').multiplyScalar(2.3);
const POOL_REACH = 92;
const POOL_CELLS = 6;
const POOL_LIFT = 1.5;
const POOL_TOWARD_EYE = 5;
const POOL_ALPHA = 0.36;
const MAX_LEAN = 0.6;
const LEAN_STEP = 20;
const POOL_SIDE = 7;
const FLAME_GLOW = { standard: 2.1, reimagined: 2.7 };
const RADIUS_SCALE = 1.25;
const PULL_SCALE = 2.6;
const LIT_FLAME_COLOR: [number, number, number] = [1, 0.46, 0.13];
const HEARD_SCALE = 900 / 550;
const CRACKLE_VOLUME = 0.75;
const folderOf = (options: CampfireOptions): string => options.folder ?? '/ui/campfire/';

export interface FireLight {
  at: Vector3;
  color: Color;
  radius: number;
  phase: number;
  always: boolean;
}

interface CampfireHook extends FxScene {
  camera: Camera;
  groundHeight(x: number, y: number): number;
  toScene(at: { x: number; y: number; z: number }, out: Vector3): Vector3;
}

export interface CampfireOptions {
  scene: FxScene;
  world: FxWorld;
  sound?: FxSound;
  folder?: string;
  lights?: FireLight[];
  calm?: () => boolean;
  place?: (fire: Campfire) => Partial<Campfire>;
}

interface CampfireFile {
  crackle: { parts: Parameters<FxSound['more']>[1]; loop: [number, number] };
}

interface Burning {
  fire: Campfire;
  turn: number;
  ground: number;
  far: number;
  lean: Quaternion;
  since: number;
  ending: number | null;
  flames: { inst: FxRun; serial: number } | null;
  pool: Float32Array | null;
  light: FireLight | null;
}

export async function loadFires(options: CampfireOptions): Promise<CampfireScene> {
  const folder = folderOf(options);
  const burning = new Map<number, Burning>();
  const anchor = (id: number, _name: string, out: Float32Array, at: number): boolean => {
    const fire = burning.get(id);
    if (!fire) return false;
    out[at] = fire.fire.x;
    out[at + 1] = fire.fire.y;
    out[at + 2] = fire.ground;
    return true;
  };
  const flames = LEVELS[options.scene.quality].flames;
  const picture = (name: string) => new TextureLoader().loadAsync(`${folder}${name}.webp`);
  const [pack, file, logs, wood, glow] = await Promise.all([
    FxPack.load('campfire', folder, anchor, { particles: flames * 60, vertices: flames * 293, density: 1, instances: flames + 4 }),
    fetch(`${folder}campfire.json`).then((r) => r.json() as Promise<CampfireFile>),
    fetch(`${folder}campfire.mesh`)
      .then((r) => {
        if (!r.ok) throw Error(`campfire.mesh: ${r.status}`);
        return r.arrayBuffer();
      })
      .then(gunzip)
      .then(readLogs),
    picture('wood'),
    picture('glow'),
  ]);
  return new CampfireScene(options, burning, pack, file, logs, wood, glow);
}

function readLogs(buffer: ArrayBuffer): BufferGeometry {
  const start = 4 + new DataView(buffer).getUint32(0, true);
  const { scale, arrays } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, start - 4))) as {
    scale: number;
    arrays: Record<'pos' | 'nrm' | 'uv' | 'col' | 'index', [number, number]>;
  };
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    'position',
    new BufferAttribute(
      Float32Array.from(new Int16Array(buffer, start + arrays.pos[0], arrays.pos[1] / 2), (v) => v * scale),
      3,
    ),
  );
  geometry.setAttribute('normal', new BufferAttribute(new Int8Array(buffer, start + arrays.nrm[0], arrays.nrm[1]), 3, true));
  geometry.setAttribute('uv', new BufferAttribute(new Uint16Array(buffer, start + arrays.uv[0], arrays.uv[1] / 2), 2, true));
  geometry.setAttribute('color', new BufferAttribute(new Uint8Array(buffer, start + arrays.col[0], arrays.col[1]), 3, true));
  geometry.setIndex(new BufferAttribute(new Uint16Array(buffer, start + arrays.index[0], arrays.index[1] / 2), 1));
  return geometry;
}

const turnOf = (id: number): number => ((Math.imul(id, 2654435761) >>> 0) / 2 ** 32) * Math.PI * 2;

export class CampfireScene {
  o: CampfireOptions;
  burning: Map<number, Burning>;
  pack: FxPack;
  file: CampfireFile;
  logs: InstancedMesh<BufferGeometry, MeshLambertMaterial>;
  def: EffectDef;
  glow: number;
  view = { right: new Float32Array(3), up: new Float32Array(3), back: new Float32Array(3), pos: new Float32Array(3) };
  near: Burning[] = [];
  level: Quality;
  clock = 0;
  wait = 0;
  still = false;
  loud = 0;
  matrix = new Matrix4();
  spin = new Quaternion();
  at = new Vector3();
  size = new Vector3();

  constructor(
    options: CampfireOptions,
    burning: Map<number, Burning>,
    pack: FxPack,
    file: CampfireFile,
    logs: BufferGeometry,
    wood: Texture,
    glow: Texture,
  ) {
    this.o = options;
    this.burning = burning;
    this.pack = pack;
    this.file = file;
    this.level = options.scene.quality;
    this.def = [...pack.defs.values()][0]!;
    this.glow = this.def.meshes[0]!.surface.a!.tex;
    const brighten = FLAME_GLOW[options.lights ? 'reimagined' : 'standard'];
    for (const emitter of this.def.emitters) {
      emitter.radius = emitter.radius.map((r) => r * RADIUS_SCALE) as [number, number];
      if (emitter.pull) emitter.pull.along = (emitter.pull.along?.map((v) => v * PULL_SCALE) as [number, number, number] | undefined) ?? null;
      const keys = emitter.colorKeys;
      if (keys) for (let i = 4; i < keys.length; i += 5) for (let c = 1; c <= 3; c++) keys[i + c]! *= brighten;
    }
    if (options.lights) for (const mesh of this.def.meshes) mesh.surface.color.set(LIT_FLAME_COLOR);
    for (const texture of [wood, glow]) {
      Object.assign(texture, {
        flipY: false,
        colorSpace: SRGBColorSpace,
        minFilter: LinearMipmapLinearFilter,
        anisotropy: options.scene.quality === 'phone' ? 1 : 4,
        needsUpdate: true,
      });
    }
    const material = new MeshLambertMaterial({ map: wood, vertexColors: true, emissive: '#ff7a2a', emissiveMap: glow, emissiveIntensity: 0.5 });
    dressSeam.patch?.lit(material, 'prop');
    this.logs = new InstancedMesh(logs, material, MAX_LOGS);
    this.logs.name = 'campfires';
    this.logs.count = 0;
    this.logs.visible = this.logs.frustumCulled = false;
    pack.batch.mesh.name = 'fx';
    options.scene.add(this.logs);
    options.scene.add(pack.batch.mesh);
    options.sound!.more?.(`${folderOf(options)}crackle`, file.crackle.parts);
  }

  private get hook(): CampfireHook {
    return this.o.scene as CampfireHook;
  }

  light(fire: Campfire): void {
    const old = this.burning.get(fire.id);
    if (old) this.drop(old);
    this.burning.set(fire.id, {
      fire: this.o.place ? { ...fire, ...this.o.place(fire) } : fire,
      turn: turnOf(fire.id),
      ground: NaN,
      far: 0,
      lean: new Quaternion(),
      since: fire.fresh ? this.clock : -Infinity,
      ending: null,
      flames: null,
      pool: null,
      light: null,
    });
    this.wait = 0;
  }

  putOut(id: number): void {
    const fire = this.burning.get(id);
    if (fire && fire.ending === null) {
      fire.ending = this.clock;
      this.quench(fire);
    }
  }

  tune(level: Quality): void {
    this.level = level;
    this.wait = 0;
  }

  clear(): void {
    for (const fire of this.burning.values()) this.drop(fire);
    this.pack.player.clear();
    this.wait = 0;
    this.frame(0);
    this.loud = 0;
  }

  dispose(): void {
    this.clear();
    this.o.scene.remove(this.logs);
    this.logs.material.map?.dispose();
    this.logs.material.emissiveMap?.dispose();
    this.logs.material.dispose();
    this.logs.geometry.dispose();
    this.logs.dispose();
    this.pack.dispose(this.o.scene as never);
  }

  info(): Omit<CampfiresInfo, 'fires'> {
    return {
      flames: this.pack.player.running,
      particles: this.pack.player.particles,
      drawCalls: +!!this.logs.visible + +!!this.pack.batch.indices,
      heard: this.loud,
    };
  }

  frame(dt: number): void {
    this.clock += dt;
    if (!this.burning.size && !this.logs.visible && !this.pack.batch.indices) return;
    for (const fire of this.burning.values()) {
      if (fire.ending !== null && this.clock > fire.ending + SMOKE_S + SINK_S) this.drop(fire);
    }
    const m = this.hook.camera.matrixWorld.elements;
    toGame(m, 0, 1, this.view.right);
    toGame(m, 4, 1, this.view.up);
    toGame(m, 8, 1, this.view.back);
    toGame(m, 12, 25, this.view.pos);
    this.wait -= dt;
    if (this.wait <= 0) {
      this.wait = LOOK_EVERY_S;
      this.look();
    }
    this.lay();
    this.pack.frame(
      dt,
      this.view,
      this.o.lights
        ? undefined
        : (batch) => {
            for (const fire of this.burning.values()) if (fire.pool && fire.flames) this.shine(batch, fire);
          },
    );
  }

  look(): void {
    const { near, view } = this;
    const { world, sound } = this.o;
    const scene = this.hook;
    const { flames, density } = LEVELS[this.level];
    this.still = this.o.calm?.() ?? false;
    this.pack.player.density = density * (this.still ? CALM_DENSITY : 1);
    let x = view.pos[0]!;
    let y = view.pos[1]!;
    for (const entity of world.entities()) if (entity.isSelf) ({ x, y } = entity.pos as { x: number; y: number });
    near.length = 0;
    for (const fire of this.burning.values()) {
      const { fire: at } = fire;
      const ground = scene.groundHeight(at.x, at.y);
      if (ground !== fire.ground) {
        fire.ground = ground;
        fire.pool = null;
        this.lean(at, fire.lean);
      }
      fire.far = Math.hypot(at.x - x, at.y - y);
      if (fire.ending === null) near.push(fire);
    }
    near.sort((a, b) => a.far - b.far || a.fire.id - b.fire.id);
    for (const [i, fire] of near.entries()) {
      const shown = i < flames && fire.far < FLAME_RANGE;
      if (!shown) this.quench(fire);
      else if (fire.flames?.inst.serial !== fire.flames?.serial || !fire.flames) {
        const inst = this.pack.player.spawn(this.def, fire.fire.id, fire.turn, 0, true);
        fire.flames = { inst, serial: inst.serial };
      }
      if (shown && !fire.pool && !this.o.lights) fire.pool = this.pool(fire.fire);
      if (this.o.lights && !fire.light) {
        fire.light = {
          at: scene.toScene({ x: fire.fire.x, y: fire.fire.y, z: fire.ground }, new Vector3()),
          color: new Color(0),
          radius: LIGHT_RADIUS,
          phase: fire.turn,
          always: true,
        };
        fire.light.at.y += LIGHT_LIFT;
        this.o.lights.push(fire.light);
      }
      if (fire.light) fire.light.at.y = fire.ground / 25 + LIGHT_LIFT;
    }
    const nearest = near[0];
    const side = nearest ? ((nearest.fire.x - x) * view.right[0]! + (nearest.fire.y - y) * view.right[1]!) / Math.max(nearest.far, 200) : 0;
    this.loud = nearest && nearest.far * HEARD_SCALE < 900 ? CRACKLE_VOLUME : 0;
    sound!.steady?.(CRACKLE, this.loud, nearest ? nearest.far * HEARD_SCALE : 0, Math.max(-0.7, Math.min(0.7, side)), this.file.crackle.loop);
  }

  quench(fire: Burning): void {
    if (fire.flames && fire.flames.inst.serial === fire.flames.serial) this.pack.player.stop(fire.flames.inst);
    fire.flames = null;
  }

  drop(fire: Burning): void {
    this.quench(fire);
    this.burning.delete(fire.fire.id);
    const index = fire.light && this.o.lights ? this.o.lights.indexOf(fire.light) : -1;
    if (index >= 0) this.o.lights!.splice(index, 1);
  }

  lay(): void {
    const { logs, matrix, clock } = this;
    let count = 0;
    for (const fire of this.burning.values()) {
      const grow = Math.min(1, (clock - fire.since) / GROW_S);
      const out = fire.ending === null ? 0 : clock - fire.ending;
      fire.light?.color.copy(LIGHT_COLOR).multiplyScalar(Math.max(0, grow * (1 - out / LIGHT_FADE_S)));
      if (count >= MAX_LOGS || Number.isNaN(fire.ground)) continue;
      const left = 1 - Math.min(1, Math.max(0, out - SMOKE_S) / SINK_S);
      const size = Math.max(1e-3, (1 - (1 - grow) ** 3) * (0.55 + 0.45 * left));
      this.hook.toScene({ x: fire.fire.x, y: fire.fire.y, z: fire.ground - 9 * (1 - left) }, this.at);
      logs.setMatrixAt(
        count++,
        matrix.compose(
          this.at,
          this.spin.setFromAxisAngle(UP, fire.turn + Math.PI / 2).premultiply(fire.lean),
          this.size.set(size, size * left + 1e-3, size),
        ),
      );
    }
    logs.count = count;
    logs.visible = count > 0;
    if (count) logs.instanceMatrix.needsUpdate = true;
    logs.material.emissiveIntensity = this.still ? 0.5 : 0.46 + 0.07 * Math.sin(clock * 9.1) + 0.05 * Math.sin(clock * 15.7);
  }

  lean({ x, y }: { x: number; y: number }, out: Quaternion): void {
    const slope = (dx: number, dy: number): number => {
      const { scene } = this.o;
      const step = LEAN_STEP;
      const s = ((scene as CampfireHook).groundHeight(x + dx * step, y + dy * step) - (scene as CampfireHook).groundHeight(x - dx * step, y - dy * step)) / 40;
      return Math.abs(s) <= MAX_LEAN ? s : 0;
    };
    out.setFromUnitVectors(UP, this.at.set(-slope(1, 0), 1, slope(0, 1)).normalize());
  }

  pool({ x, y }: { x: number; y: number }): Float32Array {
    const points = new Float32Array(147);
    for (let row = 0, i = 0; row < POOL_SIDE; row++) {
      for (let col = 0; col < POOL_SIDE; col++) {
        const px = x + ((col / POOL_CELLS) * 2 - 1) * POOL_REACH;
        const py = y + ((row / POOL_CELLS) * 2 - 1) * POOL_REACH;
        points[i++] = px;
        points[i++] = py;
        points[i++] = this.hook.groundHeight(px, py) + POOL_LIFT;
      }
    }
    return points;
  }

  shine(batch: FxBatch, fire: Burning): void {
    if (!batch.room(49, 216)) return;
    const first = batch.vertices;
    const pool = fire.pool!;
    const eye = this.view.pos;
    const alpha =
      POOL_ALPHA *
      Math.min(1, (this.clock - fire.since) / (GROW_S * 3)) *
      (this.still ? 1 : 1 + 0.1 * Math.sin(this.clock * 9.1 + fire.turn) + 0.08 * Math.sin(this.clock * 15.7 + fire.turn * 2));
    for (let row = 0, i = 0; row < POOL_SIDE; row++) {
      for (let col = 0; col < POOL_SIDE; col++, i += 3) {
        const px = pool[i]!;
        const py = pool[i + 1]!;
        const pz = pool[i + 2]!;
        const dx = eye[0]! - px;
        const dy = eye[1]! - py;
        const dz = eye[2]! - pz;
        const k = POOL_TOWARD_EYE / (Math.hypot(dx, dy, dz) || 1);
        batch.vertex(px + dx * k, py + dy * k, pz + dz * k, col / POOL_CELLS, row / POOL_CELLS, 0, 0, 1, 0.42, 0.1, alpha, this.glow, 0, 1);
      }
    }
    for (let row = 0; row < POOL_CELLS; row++) {
      for (let col = 0; col < POOL_CELLS; col++) {
        const v = first + row * POOL_SIDE + col;
        for (const index of [v, v + 1, v + POOL_SIDE, v + POOL_SIDE, v + 1, v + POOL_SIDE + 1]) batch.index[batch.indices++] = index;
      }
    }
  }
}

const UP = new Vector3(0, 1, 0);

function toGame(m: ArrayLike<number>, at: number, scale: number, out: Float32Array): void {
  out[0] = m[at]! * scale;
  out[1] = -m[at + 2]! * scale;
  out[2] = m[at + 1]! * scale;
}
