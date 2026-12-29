import {
  Box3,
  Color,
  Frustum,
  Group,
  LOD,
  Matrix4,
  Mesh,
  Plane,
  Quaternion,
  Vector3,
  type BatchedMesh,
  type Camera,
  type Material,
  type Object3D,
  type PerspectiveCamera,
  type Texture,
} from "three";
import { seaSeam } from "../app/seam.js";
import { penProps } from "../app/pens.js";
import type { Ground } from "../engine/types.js";
import { yieldTurn } from "../game/turns.js";
import { Batches, boxPlaces, distanceTo, placesOf, widest, type Bones, type PlacedBatches } from "./batches.js";
import { Halves } from "./halves.js";
import { isBillboard, type MapLayout, type WaterLayers } from "./manifest.js";
import { layerOf, seam, skyMaterial, type LaxeMaterial, type SkyLook } from "./materials.js";
import type { LoadedModel } from "./model-sources.js";
import { morePostPlaces } from "./more-lamps.js";
import { aimSeeThrough } from "./see-through.js";
import { farPlane, HalfFrustum, type HalfCut } from "./shadow-frustum.js";
import type { Shared } from "./shared-cache.js";
import { NIGHT_SKIES, SkyTurn, type SkyName } from "./sky.js";
import type { VoxelSolids } from "./solids.js";
import { cloneTexture } from "./textures.js";
import { placeTorch } from "./torch.js";
import { Water, type WaterPictures } from "./water.js";

const rangeFor = (view: number, radius: number, small = 1, tall = 1): number => {
  const boost = 1 + (small - 1) * Math.min(1, Math.max(0, (1 - radius) / 0.5));
  return view * Math.min(1, boost * (radius < 1 ? 1 : tall) * Math.min(0.28 + 0.07 * radius, 0.06 + 0.45 * radius));
};

const roughFor = (rough: number, range: number): number => (range < rough * 1.5 ? range * 1.2 : rough);

const FAR_VIEW = 140;
const farFor = (view: number, farUnits: number): number => (view <= FAR_VIEW ? Math.min(view * 25, farUnits) : (view / FAR_VIEW) * farUnits);

const LOAD_MARGIN = 16;
const REFOCUS = 2;
const PARALLEL = 6;
const GENTLE_PARALLEL = 3;
const IDENTITY = new Matrix4();
const NOWHERE = new Vector3(Infinity, 0, 0);
const RETRY_MS = 1e4;

const KEEP_NEAR: Record<number, string[]> = { 40004: ["o40004001", "o40004002"] };
const keepsNear = (mapId: number, node: string): boolean => KEEP_NEAR[mapId]?.includes(node) === true;

export const nearRange = (mapId: number, { node, range }: { node: string; range: number }, near: number): number => (keepsNear(mapId, node) ? range : range * near);

const BONE_ROOMS: Record<number, [number, number, number, number][]> = {
  40004: [
    [262, 340, 340, 422],
    [112, 375, 214, 532],
  ],
};
const BONE_SHEET = 5;

class BeforeDraw extends LOD {
  run: (camera: Camera) => void;

  constructor(run: (camera: Camera) => void) {
    super();
    this.run = run;
    this.name = "before-draw";
  }

  override update(camera: Camera): void {
    this.run(camera);
  }
}

export interface Reach {
  view: number;
  maxDraws: number;
  maxTriangles: number;
  rough: number;
  small: number;
  water: number;
  tall?: number;
}

export interface MapSources {
  acquire(file: string): Shared<LoadedModel>;
  warn(what: string, error: unknown): void;
  now(): number;
  water: WaterPictures;
  calm(): boolean;
  hour?: () => number;
  sizeOf(file: string): number;
}

interface MapItem {
  file: string;
  node: string;
  radius: number | null;
  distance: number;
  state: "idle" | "loading" | "ready";
  retryAt: number;
  handle: Shared<LoadedModel> | null;
  placed: PlacedBatches | null;
  box?: Box3;
  source?: { near: Object3D; far?: Object3D };
  beyond?: number;
  range: number;
  measure(at: Vector3): number;
  build(near: Object3D, far: Object3D | undefined): PlacedBatches;
}

interface Waiter {
  done(): void;
  progress?: ((fraction: number) => void) | undefined;
  loaded: number;
  total: number;
}

export interface MapFog {
  color: number;
  near: number;
  far: number;
}

type ServerPoint = { x: number; y: number; z: number };

export interface ShadowCasters {
  readonly version: number;
  readonly root: Group;
  readonly roots: Group[];
  cull(frustum: Frustum, eye: Vector3, range: number, rough: number, half?: HalfCut | null): void;
}

export class LoadedMap {
  layout: MapLayout;
  sources: MapSources;
  onRelease: () => void;
  solids: VoxelSolids | undefined;
  mapId: number;
  root = new Group();
  fog: MapFog | undefined;
  fovDeg: number;
  far = 0;
  behind: number;
  reach: Reach;
  items: MapItem[];
  batches: Batches;
  fixed: Shared<LoadedModel>[] = [];
  own: (Material | Texture)[] = [];
  scrolling: { map: Texture; speed: [number, number] }[] = [];
  billboards: Object3D[] = [];
  sky: Object3D | null = null;
  skyTurn: SkyTurn | null = null;
  water: Water;
  opened = false;
  focus = new Vector3(Infinity, 0, 0);
  bones: Bones | null;
  person = new Vector3(Infinity, 0, 0);
  ground: Ground | undefined;
  personInScene = new Vector3(Infinity, 0, 0);
  cullWith: Matrix4 | null = null;
  paintLift: { slope: number; unit: number } | null = null;
  endsAt: number | null = null;
  gentle = false;
  loading = 0;
  version = 0;
  skies: Record<"day" | "evening", SkyLook> = {
    day: { mul: { value: new Color(1, 1, 1) }, show: { value: 1 } },
    evening: { mul: { value: new Color(1, 1, 1) }, show: { value: 0 } },
  };
  evening: Object3D | null = null;
  shadowCasters: ShadowCasters = ((map: LoadedMap): ShadowCasters => ({
    get version() {
      return map.version;
    },
    get root() {
      return map.batches.root;
    },
    get roots() {
      return map.halved ? [map.batches.root, map.halves.root] : [map.batches.root];
    },
    cull(frustum, eye, range, rough, half = null) {
      if (map.placed) {
        map.home.copy(map.root.matrixWorld).invert();
        eye = map.litAt.copy(eye).applyMatrix4(map.home);
      }
      const lit = map.lit.aim(frustum, half, map.placed ? map.home : null);
      const halved = (map.halved = lit.half);
      if (halved) {
        const { root } = map.halves;
        map.halves.aim(halved.own ? map.kept.copy(halved.beyond).negate() : halved.beyond);
        root.matrix.copy(map.root.matrixWorld);
        root.matrixWorldNeedsUpdate = true;
      }
      for (const item of map.items) {
        if (!item.placed) continue;
        const reach = Math.min(range, item.radius === null ? range : Math.max(item.range, 30));
        const source = halved && item.box && item.source && map.halves.across(item.box) ? item.source : null;
        item.placed.cull(lit, source ? NOWHERE : eye, reach, null, rough || 1, false);
        if (!source || item.box!.distanceToPoint(eye) > reach) continue;
        lit.half = null;
        map.halves.of(item.placed, item.box!, source.near, source.far)?.cull(lit, eye, reach, null, rough || 1, false);
        lit.half = halved;
      }
    },
  }))(this);
  released = false;
  waiters: Waiter[] = [];
  placed = false;
  home = new Matrix4();
  lit = new HalfFrustum();
  halved: HalfCut | null = null;
  halves = new Halves();
  kept = new Plane();
  litAt = new Vector3();
  frustum = new Frustum();
  wide = new Frustum();
  toClip = new Matrix4();
  eye = new Vector3();
  turn = new Quaternion();
  near = 1;
  roughNear = 1;
  triangles = 0;
  reported = new Set<string>();

  constructor(layout: MapLayout, instances: Float32Array, reach: Reach, sources: MapSources, onRelease: () => void, solids: VoxelSolids | undefined) {
    this.layout = layout;
    this.sources = sources;
    this.onRelease = onRelease;
    this.solids = solids;
    this.mapId = layout.mapId;
    this.bones = BONE_ROOMS[layout.mapId] ? { near: false } : null;
    this.root.name = `map-${layout.mapId}`;
    this.fovDeg = layout.fovDeg;
    this.behind = layout.behindUnits ?? 0;
    this.reach = { ...reach };
    this.water = new Water(sources.water, reach.water, seam() === null);
    const { skyFile, eveningFile } = layout;
    const night = NIGHT_SKIES[layout.mapId];
    if (!seam() && this.outdoors && skyFile && eveningFile && night && sources.hour) {
      this.sky = (this.skyTurn = new SkyTurn({ day: skyFile, evening: eveningFile, night }, layout.fogHours)).root;
      this.root.add(this.sky);
    }
    this.look();
    this.root.add(new BeforeDraw((camera) => this.beforeDraw(camera as PerspectiveCamera)));
    this.batches = new Batches(!this.outdoors && !layout.daylight, this.bones, !this.outdoors && layout.daylight === true);
    this.root.add(this.batches.root);
    const { batches } = this;
    this.items = [
      ...layout.chunks.map((chunk): MapItem => {
        const box = new Box3(new Vector3(...chunk.min), new Vector3(...chunk.max));
        return {
          ...itemOf(chunk, null),
          box,
          range: reach.view,
          measure: (at) => box.distanceToPoint(at),
          build: (near, far) => batches.add(boxPlaces(chunk), near, false, true, far),
        };
      }),
      ...layout.props.map((prop): MapItem => {
        const own = placesOf(prop, instances);
        const places = seam() ? morePostPlaces(layout.mapId, prop.node, own) : own;
        const radius = widest(places);
        const hill = prop.hill && layout.chunks.find((chunk) => chunk.node === prop.hill);
        if (hill) {
          const box = new Box3(new Vector3(...hill.min), new Vector3(...hill.max));
          const onHill = { ...places, spheres: boxPlaces(hill).spheres };
          return {
            ...itemOf(prop, null),
            range: reach.view,
            measure: (at) => box.distanceToPoint(at),
            build: (near, far) => batches.add(onHill, near, false, false, far),
          };
        }
        return {
          ...itemOf(prop, radius),
          ...(prop.beyond && { beyond: prop.beyond }),
          range: prop.beyond ?? rangeFor(reach.view, radius, reach.small, reach.tall),
          measure: (at) => distanceTo(places, at),
          build: (near, far) => batches.add(places, near, prop.turning, false, far),
        };
      }),
      ...penProps(layout.mapId).map(({ entry, places }): MapItem => {
        const radius = widest(places);
        return {
          ...itemOf(entry, radius),
          range: rangeFor(reach.view, radius, reach.small, reach.tall),
          measure: (at) => distanceTo(places, at),
          build: (near, far) => batches.add(places, near, false, false, far),
        };
      }),
    ];
  }

  look(): void {
    const { fogColor, farUnits } = this.layout;
    this.far = farFor(this.reach.view, farUnits);
    if (fogColor !== undefined) this.fog = { color: this.skyTurn?.fogAt(this.sources.hour!()) ?? fogColor, near: this.far / 2, far: this.far };
  }

  async tune(reach: Reach): Promise<void> {
    const wider = reach.view > this.reach.view;
    const mine = (this.reach = { ...reach });
    this.water.tune(reach.water);
    for (const item of this.items) item.range = item.beyond ?? (item.radius === null ? reach.view : rangeFor(reach.view, item.radius, reach.small, reach.tall));
    this.near = this.roughNear = 1;
    if (this.focus.x !== Infinity) {
      this.retarget(this.focus);
      this.pump();
    }
    if (wider) await this.settled();
    if (this.reach === mine) this.look();
  }

  async open(at: ServerPoint, progress?: (fraction: number) => void): Promise<void> {
    const { waterFile, skyFile } = this.layout;
    const eveningFile = seam() ? this.layout.eveningFile : undefined;
    const fixedFiles = [waterFile, this.skyTurn ? undefined : skyFile, eveningFile].filter((file): file is string => file !== undefined);
    this.retarget(toScene(at));
    const first = this.items.filter((item) => item.distance < item.range);
    const files = new Set([...fixedFiles, ...first.map((item) => item.file)]);
    const waiter: Waiter = {
      done: () => {},
      progress,
      loaded: 0,
      total: Math.max(1, [...files].reduce((sum, file) => sum + this.sources.sizeOf(file), 0)),
    };
    const ready = new Promise<void>((resolve) => {
      waiter.done = resolve;
      this.waiters.push(waiter);
    });
    const loads = fixedFiles.map(async (file) => {
      const handle = this.sources.acquire(file);
      this.fixed.push(handle);
      try {
        const model = await handle.value;
        if (this.released) return;
        if (file === skyFile || file === eveningFile) this.addSky(model, file === eveningFile);
        else this.addWater(model);
      } catch (error) {
        this.sources.warn(`map ${this.mapId}: ${file}`, error);
      }
      this.report(file, waiter);
    });
    this.pump();
    await Promise.all([ready, ...loads, this.turnSky()]);
    this.opened = true;
    progress?.(1);
  }

  place(matrix: Matrix4): void {
    this.placed = !matrix.equals(IDENTITY);
    this.root.matrixAutoUpdate = false;
    this.root.matrix.copy(matrix);
    this.root.updateMatrixWorld(true);
  }

  update(at: ServerPoint, ground: Ground | undefined, person: ServerPoint = at): void {
    if (this.released) return;
    this.ground = ground;
    const focus = toScene(at);
    this.person.copy(this.personInScene.copy(toScene(person)));
    if (this.placed) {
      this.home.copy(this.root.matrixWorld).invert();
      focus.applyMatrix4(this.home);
      this.person.applyMatrix4(this.home);
    }
    if (!this.outdoors) placeTorch(focus);
    if (focus.distanceTo(this.focus) > REFOCUS) {
      this.retarget(focus);
      this.pump();
    }
    const seconds = this.sources.now() / 1e3;
    for (const { map, speed } of this.scrolling) map.offset.set((speed[0] * seconds) % 1, (speed[1] * seconds) % 1);
    if (this.opened) void this.turnSky();
    const calm = this.sources.calm();
    seaSeam.value = +!calm;
    if (this.layout.waterFile !== undefined) {
      if (this.opened && this.loading === 0) this.sources.water.want(this.reach.water);
      this.water.update(seconds, this.sources.now(), calm);
    }
  }

  async turnSky(): Promise<void> {
    const turn = this.skyTurn;
    if (!turn) return;
    const hour = this.sources.hour!();
    const apply = () => {
      if (!this.released && turn.turn(this.sources.hour!())) {
        this.water.skyChanged();
        if (this.fog) this.fog.color = turn.fogAt(this.sources.hour!()) ?? this.fog.color;
      }
    };
    apply();
    const fetchSky = async (name: SkyName): Promise<void> => {
      if (turn.asked.has(name)) return;
      turn.asked.add(name);
      const handle = this.sources.acquire(turn.files[name]);
      this.fixed.push(handle);
      try {
        const model = await handle.value;
        if (this.released) return;
        turn.add(name, this.skyOf(model));
        apply();
      } catch (error) {
        this.sources.warn(`map ${this.mapId}: ${turn.files[name]}`, error);
        await fetchSky("day");
      }
    };
    await Promise.all(SkyTurn.wanted(hour).map(fetchSky));
  }

  get outdoors(): boolean {
    return this.layout.skyFile !== undefined && !this.layout.indoor;
  }

  limitAt(at: Vector3): () => number {
    let inside: MapItem | null = null;
    for (const item of this.items) {
      if (item.radius !== null && item.radius >= 1 && (!inside || item.radius < inside.radius!) && item.measure(at) < 0.3) inside = item;
    }
    const found = inside;
    return () => (found ? (found.range < this.reach.view ? nearRange(this.mapId, found, this.near) : found.range) : this.reach.view * 0.45);
  }

  settled(): Promise<void> {
    return new Promise((resolve) => {
      this.waiters.push({ done: resolve, total: 1, loaded: 0 });
      this.checkWaiters();
    });
  }

  release(): void {
    if (this.released) return;
    this.released = true;
    for (const item of this.items) this.drop(item);
    for (const handle of this.fixed) handle.release();
    for (const each of this.own) each.dispose();
    this.water.dispose();
    this.root.removeFromParent();
    this.root.clear();
    this.checkWaiters();
    this.onRelease();
  }

  restored(): void {
    this.water.forget();
  }

  batchBytes(): number {
    return this.batches.bytes();
  }

  loadedNodes(): string[] {
    return this.items.filter((item) => item.placed).map((item) => item.node);
  }

  retarget(at: Vector3): void {
    this.focus.copy(at);
    for (const item of this.items) {
      item.distance = item.measure(at);
      if (item.state === "ready" && item.distance > item.range + 48) this.drop(item);
    }
  }

  pump(): void {
    if (this.released) return;
    const now = this.sources.now();
    const due = this.items
      .filter((item) => item.state === "idle" && item.distance < item.range + LOAD_MARGIN && item.retryAt <= now)
      .sort((a, b) => a.distance - a.range - (b.distance - b.range));
    for (const item of due) {
      if (this.loading >= (this.gentle ? GENTLE_PARALLEL : PARALLEL)) break;
      this.loading++;
      item.state = "loading";
      (item.handle = this.sources.acquire(item.file)).value
        .then(async (model) => {
          if (this.gentle) await yieldTurn();
          if (this.released || item.distance > item.range + 48) {
            this.drop(item);
            return;
          }
          const near = model.node(item.node);
          if (!near) throw Error(`no node ${item.node}`);
          const far = model.node(`${item.node}~far`);
          item.placed = item.build(near, far);
          if (item.box) item.source = { near, ...(far && { far }) };
          item.state = "ready";
          this.version++;
        })
        .catch((error) => {
          this.drop(item);
          item.retryAt = this.sources.now() + RETRY_MS;
          this.sources.warn(`map ${this.mapId}: ${item.file}`, error);
        })
        .finally(() => {
          this.loading--;
          for (const waiter of this.waiters) this.report(item.file, waiter);
          this.pump();
        });
    }
    this.checkWaiters();
  }

  drop(item: MapItem): void {
    this.halves.drop(item.placed);
    item.placed?.dispose();
    item.handle?.release();
    delete item.source;
    item.placed = item.handle = null;
    item.state = "idle";
  }

  report(file: string, waiter: Waiter): void {
    if (this.reported.has(file)) return;
    this.reported.add(file);
    waiter.loaded += this.sources.sizeOf(file);
    waiter.progress?.(Math.min(1, waiter.loaded / waiter.total));
  }

  checkWaiters(): void {
    if (this.waiters.length === 0) return;
    const now = this.sources.now();
    if (this.released || !this.items.some((item) => item.distance < item.range && (item.state === "loading" || (item.state === "idle" && item.retryAt <= now)))) {
      for (const waiter of this.waiters.splice(0)) waiter.done();
    }
  }

  liftPaint(): void {
    const { paintLift } = this;
    for (const { material } of this.batches.root.children as BatchedMesh[]) {
      const each = material as Material;
      if (!each.polygonOffset || !layerOf(each)) continue;
      const lift = ((each.userData as { lift?: { slope: number; units: number } }).lift ??= { slope: each.polygonOffsetFactor, units: each.polygonOffsetUnits });
      each.polygonOffsetFactor = paintLift ? 0 : lift.slope;
      each.polygonOffsetUnits = paintLift ? lift.slope * paintLift.slope + lift.units * paintLift.unit : lift.units;
    }
  }

  beforeDraw(camera: PerspectiveCamera): void {
    this.toClip.multiplyMatrices(this.cullWith ?? camera.projectionMatrix, camera.matrixWorldInverse).multiply(this.root.matrixWorld);
    this.frustum.setFromProjectionMatrix(this.toClip, camera.coordinateSystem, camera.reversedDepth);
    if (this.cullWith || this.endsAt) farPlane(camera, this.endsAt ?? camera.far, this.frustum.planes[4]!).applyMatrix4(this.home.copy(this.root.matrixWorld).invert());
    this.root.worldToLocal(this.eye.setFromMatrixPosition(camera.matrixWorld));
    const person = this.person.x === Infinity ? null : this.person;
    if (person) aimSeeThrough(camera, this.personInScene, this.ground, this.bones ? BONE_SHEET : undefined);
    const rooms = BONE_ROOMS[this.mapId];
    if (rooms && this.bones && person) this.bones.near = rooms.some(([x0, y0, x1, y1]) => person.x > x0 && -person.z > y0 && person.x < x1 && -person.z < y1);
    const { view, rough, maxDraws, maxTriangles, tall = 1 } = this.reach;
    this.wide.copy(this.frustum).planes[4]!.constant = Infinity;
    for (const item of this.items) {
      item.placed?.cull(
        item.beyond ? this.wide : this.frustum,
        this.eye,
        item.beyond ?? (item.range < view ? nearRange(this.mapId, item, this.near) : view),
        person,
        (tall > 1 && item.range / tall < rough * 1.5 ? item.range * 1.2 : roughFor(rough, item.range)) * (keepsNear(this.mapId, item.node) ? Infinity : this.roughNear),
      );
    }
    this.batches.choose();
    this.liftPaint();
    this.triangles = this.items.reduce((sum, item) => sum + (item.placed?.triangles ?? 0), 0);
    if (this.triangles > maxTriangles) this.roughNear = Math.max(0.25, this.roughNear - Math.min(0.1, 0.02 + (this.triangles / maxTriangles - 1) * 0.3));
    else if (this.triangles < maxTriangles * 0.8) this.roughNear = Math.min(1, this.roughNear + 5e-3);
    const draws = this.batches.visible();
    if (draws > maxDraws || (this.triangles > maxTriangles && this.roughNear === 0.25)) this.near = Math.max(0.4, this.near - 0.02);
    else if (draws < maxDraws * 0.8 && this.triangles < maxTriangles * 0.8) this.near = Math.min(1, this.near + 5e-3);
    if (this.sky) {
      this.sky.position.copy(this.eye);
      camera.getWorldQuaternion(this.turn);
      for (const billboard of this.billboards) billboard.quaternion.copy(this.turn);
      this.sky.updateMatrixWorld(true);
      if (this.evening) {
        this.evening.position.copy(this.eye);
        this.evening.updateMatrixWorld(true);
      }
    }
  }

  addWater(model: LoadedModel): void {
    const copy = model.scene.clone();
    copy.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      child.renderOrder = 5;
      const material = this.ownMaterial(child);
      const { water } = material.userData as { water?: WaterLayers };
      if (water) this.water.add(material, water);
      seam()?.water(material);
      child.onBeforeRender = (renderer) => {
        if (this.sky && this.water.wantsSky) {
          this.water.mirrorSky(renderer, this.sky, this.billboards, this.root.quaternion.setFromRotationMatrix(this.root.matrixWorld));
        }
      };
    });
    this.root.add(copy);
  }

  addSky(model: LoadedModel, evening = false): void {
    const sky = this.skyOf(model, evening);
    if (evening) this.evening = sky;
    else this.sky = sky;
    this.root.add(sky);
  }

  skyOf(model: LoadedModel, evening = false): Object3D {
    const copy = model.scene.clone();
    let order = 0;
    copy.traverse((child) => {
      if (isBillboard(child.userData)) {
        this.billboards.push(child);
        child.visible = !seam();
      }
      if (!(child instanceof Mesh)) return;
      const material = this.ownMaterial(child);
      child.renderOrder = -100 + order++ + (material.transparent ? 40 : 0) + (evening ? 6 : 0);
      child.frustumCulled = false;
      skyMaterial(material);
      const cylinder = child.name === "Cylinder01" && (this.behind > 0 || !!seam());
      if (cylinder) material.toneMapped = false;
      seam()?.sky(material, evening ? this.skies.evening : this.skies.day, cylinder);
    });
    return copy;
  }

  ownMaterial(mesh: Mesh): LaxeMaterial {
    const material = (mesh.material as LaxeMaterial).clone();
    const { scroll } = material.userData as { scroll?: [number, number] };
    mesh.material = material;
    this.own.push(material);
    if (scroll && material.map) {
      material.map = cloneTexture(material.map);
      this.own.push(material.map);
      this.scrolling.push({ map: material.map, speed: scroll });
    }
    return material;
  }
}

const itemOf = ({ file, node }: { file: string; node: string }, radius: number | null) => ({
  file,
  node,
  radius,
  distance: Infinity,
  state: "idle" as MapItem["state"],
  retryAt: 0,
  handle: null,
  placed: null,
});

export const toScene = (at: ServerPoint): Vector3 => new Vector3(at.x / 25, at.z / 25, -at.y / 25);
