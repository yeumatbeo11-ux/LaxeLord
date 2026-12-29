import {
  BatchedMesh,
  LinearMipmapLinearFilter,
  Matrix4,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Quaternion,
  SRGBColorSpace,
  Texture,
  Vector3,
  type BufferGeometry,
  type Camera,
  type Material,
} from 'three';
import { gunzip, readMeshPack } from '../assets/mesh-pack.js';
import type { FxScene } from '../fx/types.js';

interface Pose {
  up: number;
  turn: number;
  lean: number;
  scale: number;
}

const REST: Pose = { up: 0, turn: 0, lean: 0, scale: 1 };

function falling(ms: number): Pose {
  const t = Math.min(1, ms / 620);
  if (t >= 1) return REST;
  const split = 0.72;
  const a = t / split;
  const b = (t - split) / 0.28;
  return {
    up: t < split ? 5.2 * a * (1 - a) + 0.3 * (1 - a) : 0.64 * b * (1 - b),
    turn: t < split ? Math.PI * 2 * a : 0,
    lean: 0,
    scale: Math.min(1, 0.4 + a * 1.5),
  };
}

function sprouting(ms: number): Pose {
  const t = Math.min(1, ms / 450);
  return t >= 1 ? REST : { ...REST, scale: Math.max(0.02, 1 - (1 - t) ** 3) };
}

function leaving(ms: number): Pose | null {
  const t = ms / 180;
  return t >= 1 ? null : { up: 0.4 * t, turn: 0, lean: 0, scale: Math.max(0.02, 1 - t * t) };
}

const swaying = (now: number): Pose => ({ ...REST, lean: 0.09 * Math.sin(now / 55) * (0.6 + 0.4 * Math.sin(now / 310)) });
const turnOf = (id: number): number => ((Math.imul(id, 2654435761) >>> 0) / 2 ** 32) * Math.PI * 2;
const NEAREST_WITHOUT_MULTIDRAW = 6;
const RETRY_MS = 15e3;
const CHECK_MS = 500;
const MAX_TILT = Math.cos(0.6);
const UP = new Vector3(0, 1, 0);
const X_AXIS = new Vector3(1, 0, 0);

class DropPack {
  sheet: Texture;
  mesh: BatchedMesh;
  geometry = new Map<string, { id: number; height: number }>();
  capacity = 32;
  used = 0;
  free: number[] = [];

  constructor(kind: string, shapes: Map<string, BufferGeometry>, sheet: Texture, twoSided: boolean, sheen: { value: number }) {
    this.sheet = sheet;
    let vertices = 0;
    let indices = 0;
    for (const shape of shapes.values()) {
      vertices += shape.getAttribute('position').count;
      indices += shape.index!.count;
    }
    const options = { map: sheet, alphaTest: 0.45, side: twoSided ? 2 : 0 } as const;
    const material: Material = kind === 'node' ? new MeshBasicMaterial(options) : new MeshLambertMaterial(options);
    if (kind !== 'node') {
      material.onBeforeCompile = (shader) => {
        shader.uniforms.sheen = sheen;
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float sheen;')
          .replace('#include <opaque_fragment>', 'outgoingLight += sheen * (0.12 + 0.5 * diffuseColor.rgb);\n#include <opaque_fragment>');
      };
      material.customProgramCacheKey = () => 'drops';
    }
    this.mesh = new BatchedMesh(this.capacity, vertices, indices, material);
    this.mesh.name = `drops ${kind}`;
    this.mesh.sortObjects = false;
    this.mesh.frustumCulled = this.mesh.visible = false;
    for (const [name, shape] of shapes) {
      this.geometry.set(name, { id: this.mesh.addGeometry(shape), height: shape.boundingBox!.max.y });
      shape.dispose();
    }
  }

  take(model: string): number {
    const reused = this.free.pop();
    if (reused === undefined) {
      if (this.used >= this.capacity) this.mesh.setInstanceCount((this.capacity *= 2));
    } else {
      this.mesh.setGeometryIdAt(reused, this.geometry.get(model)!.id);
      this.mesh.setVisibleAt(reused, true);
    }
    this.mesh.visible = true;
    return reused ?? (this.used++, this.mesh.addInstance(this.geometry.get(model)!.id));
  }

  give(instance: number): void {
    this.mesh.setVisibleAt(instance, false);
    this.free.push(instance);
    this.mesh.visible = this.free.length < this.used;
  }

  dispose(): void {
    this.mesh.dispose();
    (this.mesh.material as Material).dispose();
    this.sheet.dispose();
    (this.sheet.image as { close?: () => void } | null)?.close?.();
  }
}

export interface DropThing {
  id: number;
  x: number;
  y: number;
  model: number | string;
  kind?: string;
  busy?: boolean;
  fresh?: boolean;
}

interface Drop {
  thing: DropThing;
  model: string;
  pack: DropPack | null;
  instance: number;
  since: number;
  coming: boolean;
  gone: number | null;
  ground: number;
  at: Vector3;
  tilt: Quaternion;
  still: boolean;
}

interface DropIndex {
  packs: Record<string, { mesh: string; sheet: string; small: string; twoSided: boolean }>;
  models: Record<string, string>;
  standIn: number | string;
}

export interface DropsHook extends FxScene {
  camera: Camera;
  unitsPerSceneUnit: number;
  groundHeight(x: number, y: number): number;
  toScene(at: { x: number; y: number; z: number }, out: Vector3): Vector3;
  onFrame(callback: (dt: number, now: number) => void): () => void;
}

export interface Drops {
  set(things: DropThing[]): void;
  has(id: number): boolean;
  part(id: number): { mesh: BatchedMesh; instance: number } | null;
  heightOf(id: number): number | undefined;
  dispose(): void;
}

export function createDrops({
  hook,
  base,
  fetch: get = (url) => fetch(url),
  picture = (blob) => createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }),
}: {
  hook: FxScene;
  base: string;
  fetch?: (url: string) => Promise<Response>;
  picture?: (blob: Blob) => Promise<ImageBitmap>;
}): Drops {
  const scene = hook as DropsHook;
  const drops = new Map<number, Drop>();
  const packs = new Map<string, DropPack>();
  const retryAt = new Map<string, number>();
  const sheen = { value: 0 };
  let index: DropIndex | null = null;
  let disposed = false;
  let now = performance.now();
  let checked = 0;
  let multiDraw: boolean | null = null;

  const file = async (name: string): Promise<Response> => {
    const response = await get(`${base}drops/${name}`);
    if (!response.ok) throw Error(`${name}: ${response.status}`);
    return response;
  };
  const once = (name: string, load: () => Promise<void>): void => {
    if (now < (retryAt.get(name) ?? -Infinity)) return;
    retryAt.set(name, Infinity);
    load().then(
      () => {
        retryAt.delete(name);
        if (!disposed) place();
      },
      (error) => {
        retryAt.set(name, now + RETRY_MS);
        if (!disposed) console.warn(`drops: ${name} not loaded`, error);
      },
    );
  };
  const loadPack = async (kind: string): Promise<void> => {
    const { mesh, sheet, small, twoSided } = index!.packs[kind]!;
    const [shapes, bitmap] = await Promise.all([
      file(mesh)
        .then((r) => r.arrayBuffer())
        .then(gunzip)
        .then(readMeshPack),
      file(scene.quality === 'phone' ? small : sheet)
        .then((r) => r.blob())
        .then(picture),
    ]);
    if (disposed) {
      bitmap.close();
      return;
    }
    const texture = new Texture(bitmap);
    Object.assign(texture, {
      flipY: false,
      colorSpace: SRGBColorSpace,
      minFilter: LinearMipmapLinearFilter,
      anisotropy: scene.quality === 'phone' ? 1 : 4,
      needsUpdate: true,
    });
    const pack = new DropPack(kind, shapes, texture, twoSided, sheen);
    const before = pack.mesh.onBeforeRender;
    pack.mesh.onBeforeRender = function (this: BatchedMesh, ...args: Parameters<typeof before>) {
      multiDraw ??= (args[0] as unknown as { extensions: { has(name: string): boolean } }).extensions.has('WEBGL_multi_draw');
      before.apply(this, args);
    };
    packs.set(kind, pack);
    scene.add(pack.mesh);
  };

  function place(): void {
    if (!drops.size) return;
    if (!index) {
      once('index', async () => {
        index = await (await file('index.json')).json();
      });
      return;
    }
    for (const drop of drops.values()) {
      if (drop.pack || drop.gone !== null) continue;
      if (!(drop.model in index.models)) drop.model = String(index.standIn);
      const kind = index.models[drop.model]!;
      const pack = packs.get(kind);
      if (pack) {
        drop.pack = pack;
        drop.instance = pack.take(drop.model);
        if (drop.coming) drop.since = now;
        drop.still = false;
      } else once(kind, () => loadPack(kind));
    }
  }

  function remove(id: number, drop: Drop): void {
    drop.pack?.give(drop.instance);
    drops.delete(id);
  }

  const across = new Vector3();
  const along = new Vector3();
  const normal = new Vector3();

  function settle(drop: Drop): void {
    const { x, y, kind } = drop.thing;
    drop.ground = scene.groundHeight(x, y);
    scene.toScene({ x, y, z: drop.ground }, drop.at);
    drop.tilt.identity();
    if (kind !== 'node') {
      const slope = (dx: number, dy: number, out: Vector3) =>
        scene
          .toScene({ x: x + dx, y: y + dy, z: scene.groundHeight(x + dx, y + dy) }, out)
          .sub(scene.toScene({ x: x - dx, y: y - dy, z: scene.groundHeight(x - dx, y - dy) }, normal));
      slope(6, 0, across);
      slope(0, 6, along);
      normal.crossVectors(across, along).normalize();
      if (normal.y >= MAX_TILT) drop.tilt.setFromUnitVectors(UP, normal);
    }
    drop.still = false;
  }

  const matrix = new Matrix4();
  const rotation = new Quaternion();
  const leanBy = new Quaternion();
  const position = new Vector3();
  const size = new Vector3();

  function pose(drop: Drop, p: Pose): void {
    rotation
      .setFromAxisAngle(UP, turnOf(drop.thing.id) + p.turn)
      .premultiply(leanBy.setFromAxisAngle(X_AXIS, p.lean))
      .premultiply(drop.tilt);
    drop.pack!.mesh.setMatrixAt(
      drop.instance,
      matrix.compose(position.copy(drop.at).setY(drop.at.y + p.up), rotation, size.setScalar(p.scale)),
    );
  }

  const offFrame = scene.onFrame((_dt, time) => {
    now = time;
    sheen.value = 0.45 * (0.5 + 0.5 * Math.cos((time / 1e3) * Math.PI * 2)) ** 1.5;
    const check = time - checked >= CHECK_MS;
    if (check) {
      checked = time;
      place();
      if (multiDraw === false) nearestOnly();
    }
    for (const [id, drop] of drops) {
      if (check && scene.groundHeight(drop.thing.x, drop.thing.y) !== drop.ground) settle(drop);
      if (!drop.pack) {
        if (drop.gone !== null) remove(id, drop);
      } else if (drop.gone !== null) {
        const p = leaving(time - drop.gone);
        if (p) pose(drop, p);
        else remove(id, drop);
      } else if (drop.coming) {
        const node = drop.thing.kind === 'node';
        const age = time - drop.since;
        drop.coming = age < (node ? 450 : 620);
        drop.still = !drop.coming;
        pose(drop, node ? sprouting(age) : falling(age));
      } else if (drop.thing.busy) {
        pose(drop, swaying(time));
        drop.still = false;
      } else if (!drop.still) {
        pose(drop, falling(Infinity));
        drop.still = true;
      }
    }
  });

  function nearestOnly(): void {
    const eye = scene.camera.position;
    [...drops.values()]
      .filter((d) => d.pack)
      .sort((a, b) => a.at.distanceToSquared(eye) - b.at.distanceToSquared(eye))
      .forEach((d, i) => d.pack!.mesh.setVisibleAt(d.instance, i < NEAREST_WITHOUT_MULTIDRAW));
  }

  const shown = (id: number): Drop | null => {
    const drop = drops.get(id);
    return drop?.pack && drop.gone === null && drop.pack.mesh.getVisibleAt(drop.instance) ? drop : null;
  };

  return {
    set(things) {
      if (disposed) return;
      const seen = new Set<number>();
      for (const thing of things) {
        seen.add(thing.id);
        let drop = drops.get(thing.id);
        if (drop && (drop.gone !== null || drop.thing.model !== thing.model)) {
          remove(thing.id, drop);
          drop = undefined;
        }
        const moved = !drop || drop.thing.x !== thing.x || drop.thing.y !== thing.y;
        if (drop) {
          if (drop.thing.busy && !thing.busy) drop.still = false;
          drop.thing = { ...thing };
        } else {
          drop = {
            thing: { ...thing },
            model: String(thing.model),
            pack: null,
            instance: -1,
            since: now,
            coming: !!thing.fresh,
            gone: null,
            ground: 0,
            at: new Vector3(),
            tilt: new Quaternion(),
            still: false,
          };
          drops.set(thing.id, drop);
        }
        if (moved) settle(drop);
      }
      for (const [id, drop] of drops) {
        if (seen.has(id) || drop.gone !== null) continue;
        if (seen.size) drop.gone = now;
        else remove(id, drop);
      }
      place();
    },
    has: (id) => shown(id) !== null,
    part(id) {
      const drop = shown(id);
      return drop && { mesh: drop.pack!.mesh, instance: drop.instance };
    },
    heightOf(id) {
      const drop = shown(id);
      return drop ? drop.pack!.geometry.get(drop.model)!.height * scene.unitsPerSceneUnit : undefined;
    },
    dispose() {
      disposed = true;
      offFrame();
      drops.clear();
      for (const pack of packs.values()) {
        scene.remove(pack.mesh);
        pack.dispose();
      }
      packs.clear();
    },
  };
}
