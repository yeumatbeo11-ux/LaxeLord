import { Frustum, Matrix4, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from "three";
import type { Color, DirectionalLight, HemisphereLight, Mesh, Object3D, Texture, WebGLRenderTarget } from "three";
import { Orbiter } from "./camera.js";
import { facingToYaw, sceneToServer, serverToScene } from "../../game/coords.js";
import { Decals } from "./decals.js";
import { applyGrade } from "./grade.js";
import { rayGround } from "../../game/pickmath.js";
import { Environment } from "./environment.js";
import { farPast, GateWindow, looksOf, soloInGate, texturesOf } from "./portal.js";
import type { Gate } from "./portal.js";
import { DrawCallGovernor, QUALITY_PROFILES, ResolutionGovernor } from "../../app/quality.js";
import { hasOwnFade, setOwnShown } from "./own-fade.js";
import { ShaderWarmer } from "./shader-warmer.js";
import { DamageNumbers } from "./damage-numbers.js";
import { Sprites } from "./sprites.js";
import { LABEL_LIFT } from "./actor.js";
import type { PointKind } from "./actor.js";
import { Actors } from "./actors.js";
import type { ActorAssets, FrameInfo, GameDataLike, PlayersLike, SceneTerrain, SimLike, TierLike } from "./actors.js";
import { Things } from "./things.js";
import type { Thing, ThingModels } from "./things.js";
import type { MapScene, Solids, Vec3 } from "../types.js";

const PROTECTED_SOLID = 0.6;
const SIGHT_EYE = 45;
const PROJECT_NEAR = 14;

type Quality = "phone" | "tablet" | "desktop";

export interface RendererDeps {
  assets: ActorAssets;
  data: GameDataLike;
  players: PlayersLike | null;
  thingModels?: ThingModels;
  still?: () => boolean;
  antialias?: boolean;
  light?: {
    make(gl: WebGLRenderer, sun: DirectionalLight, sky: HemisphereLight): AtmosphereLike;
    hour(): number;
  };
  extraPick?: (ray: Ray, spread: number) => { id: number; distance: number; radius: number } | null;
  onContextLost?: (lost: boolean) => void;
}

export interface Ray {
  origin: Vec3;
  dir: Vec3;
}

export interface AtmosphereLike {
  casts?: boolean;
  fires?: unknown;
  sort(object: Object3D): void;
  into(mesh: Mesh): WebGLRenderTarget | null;
  setMap(map: MapScene | null): void;
  setBeside(map: MapScene | null): void;
  setFx(fx: unknown, map?: MapScene | null): void;
  swap(): void;
  compile(mesh: Mesh, camera: PerspectiveCamera, scene: Scene): Promise<unknown>;
  ready(camera: PerspectiveCamera, scene: Scene): Promise<Mesh>;
  draw(o: Record<string, unknown>): { world: number; calls: number; triangles: number };
  renew(): void;
  tune(tier: number, smooth: boolean): void;
}

type Land = MapScene & {
  endsAt?: number | null;
  cullWith?: Matrix4 | null;
  paintLift?: { slope: number; unit: number } | null;
  solids?: Solids | null;
};

interface Stage {
  gl: WebGLRenderer;
  tier: TierLike & { maxDpr: number; antialias: boolean; drawCalls: number; atlas: number };
  quality: Quality;
  canvas: HTMLCanvasElement;
  crowd: DrawCallGovernor;
  env: Environment;
  sprites: Sprites;
  decals: Decals;
}

interface Warm {
  texture?: Texture;
  part?: Mesh;
  step?: number;
  done: () => void;
}

export type PickResult = { t: "none" } | { t: "thing" | "entity"; id: number } | { t: "ground"; x: number; y: number };

export interface SceneEvent {
  t: string;
  id?: number;
  targetId?: number;
  immune?: boolean;
  kind?: "hit" | "crit" | "miss" | "block";
  value?: number;
}

export const createRenderer = (deps: RendererDeps): Renderer => new Renderer(deps);

export class Renderer {
  deps: RendererDeps;
  stage: Stage | null = null;
  scene = new Scene();
  camera = new PerspectiveCamera(45, 16 / 9, 0.2, 140);
  orbiter = new Orbiter();
  entities: Actors;
  things: Things;
  portal: GateWindow | null = null;
  gateAt: Vec3 = { x: 0, y: 0, z: 0 };
  toWarm: Warm[] = [];
  sent = new WeakSet<Texture>();
  damage = new DamageNumbers();
  pending: SceneEvent[] = [];
  glance = { yaw: 0, pitch: 0 };
  callbacks = new Set<(dt: number, nowMs: number) => void>();
  terrain: SceneTerrain | null = null;
  solids: Solids | null = null;
  scaler = new ResolutionGovernor(1);
  width = 1280;
  height = 720;
  dpr = 1;
  resolution = 1;
  paused = false;
  lost = false;
  last = -1;
  frameMs = 16.7;
  selfId: number | null = null;
  wordless = false;
  focus: Vec3 = { x: 0, y: 0, z: 0 };
  frustum = new Frustum();
  matrix = new Matrix4();
  v = new Vector3();
  player = new Vector3();
  ground = Object.assign((x: number, y: number) => this.terrain?.heightAt(x, y) ?? 0, {
    walkable: (x: number, y: number) => this.terrain?.walkable(x, y) ?? false,
  });
  seen: SceneTerrain | null = null;
  look = Object.assign((x: number, y: number) => this.seen?.heightAt(x, y) ?? 0, {
    walkable: (x: number, y: number) => this.seen?.walkable(x, y) ?? false,
  });
  eye: Vec3 = { x: 0, y: 0, z: 0 };
  hook: Record<string, unknown> & {
    camera: PerspectiveCamera;
    unitsPerSceneUnit: number;
    add(o: Object3D): void;
    remove(o: Object3D): void;
    groundHeight(x: number, y: number, id?: number): number;
    onFrame(fn: (dt: number, nowMs: number) => void): () => void;
  };
  prelude: ((o: Record<string, unknown>) => { calls: number; triangles: number }) | null = null;
  atmosphere: AtmosphereLike | null = null;
  extra = { calls: 0, triangles: 0 };
  cost = { calls: 0, triangles: 0 };

  constructor(deps: RendererDeps) {
    this.deps = deps;
    this.things = new Things(deps.thingModels);
    this.entities = new Actors(deps.assets, deps.data, deps.players);
    this.scene.add(this.entities.root);
    const stage = () => this.stage;
    this.hook = {
      get quality() {
        return stage()?.quality ?? `desktop`;
      },
      get canvas() {
        return stage()?.canvas ?? null;
      },
      labels: (on: boolean) => {
        this.wordless = !on;
      },
      camera: this.camera,
      unitsPerSceneUnit: 25,
      add: (object: Object3D) => {
        this.atmosphere?.sort(object);
        this.scene.add(object);
        this.entities.ahead?.make(object);
      },
      ahead: (object: Object3D) => this.entities.ahead?.make(object) ?? null,
      remove: (object: Object3D) => void this.scene.remove(object),
      toScene: serverToScene,
      heading: facingToYaw,
      groundHeight: (x: number, y: number, id?: number) =>
        id === undefined || !this.terrain ? this.ground(x, y) : this.entities.groundUnder(id, x, y, this.terrain),
      entityPoint: (id: number, kind: PointKind, out: Vector3) => this.entities.point(id, kind, out),
      entityBone: (id: number, name: string) => this.entities.bone(id, name),
      flash: (id: number, amount: number) => this.entities.flash(id, amount),
      throwWeapon: (id: number) => this.entities.throwWeapon(id),
      onFrame: (fn: (dt: number, nowMs: number) => void) => (this.callbacks.add(fn), () => void this.callbacks.delete(fn)),
      glance: this.glance,
    };
  }

  mount(canvas: HTMLCanvasElement, quality: Quality): void {
    if (this.stage) throw Error(`mounted already`);
    const tier = QUALITY_PROFILES[quality] as unknown as Stage["tier"];
    const gl = new WebGLRenderer({
      canvas,
      antialias: !this.deps.light && (this.deps.antialias ?? tier.antialias),
      powerPreference: `high-performance`,
      stencil: false,
    });
    applyGrade(gl);
    this.stage = {
      gl,
      tier,
      quality,
      canvas,
      crowd: new DrawCallGovernor(tier.drawCalls),
      env: new Environment(this.scene, this.camera, tier),
      sprites: new Sprites(tier.atlas),
      decals: new Decals(),
    };
    this.atmosphere = this.deps.light?.make(gl, this.stage.env.sun, this.stage.env.sky) ?? null;
    this.entities.ahead = new ShaderWarmer(gl, this.camera, this.scene, (mesh) => this.atmosphere?.into(mesh) ?? null);
    for (const { mesh } of [this.stage.sprites, this.stage.decals]) this.hook.add(mesh);
    canvas.addEventListener(`webglcontextlost`, this.onLost);
    canvas.addEventListener(`webglcontextrestored`, this.onRestored);
    this.resize(canvas.clientWidth || this.width, canvas.clientHeight || this.height, globalThis.devicePixelRatio || 1);
  }

  setMap(map: Land | null, terrain: SceneTerrain | null): void {
    this.lands(null, terrain, null);
    this.need().env.set(map);
    this.atmosphere?.setMap(map);
    this.terrain = terrain;
    this.things.setTerrain(terrain);
    this.solids = map?.solids ?? null;
    this.damage.clear();
    this.entities.forget();
    this.pending.length = 0;
    this.last = -1;
  }

  lands(gate: Gate | null, terrain: SceneTerrain | null, solids: Solids | null): void {
    const { env } = this.need();
    const other = gate?.lands.find((land) => land !== env.current) ?? null;
    this.portal?.dispose();
    this.portal = null;
    for (const warm of this.toWarm.splice(0)) warm.done();
    env.beside(other);
    this.atmosphere?.setBeside(other);
    if (gate) {
      this.portal = new GateWindow(gate, this.camera.position, terrain ? (x, z) => terrain.heightAt(x * 25, -z * 25) / 25 : undefined);
      this.scene.add(this.portal.window);
      sceneToServer(gate.at, this.gateAt);
    } else {
      env.past = 0;
      if (env.current) env.show(env.current);
    }
    this.solids = solids;
    this.newGround(terrain);
  }

  crossed(terrain: SceneTerrain | null): void {
    if (this.portal) this.portal.mine = +(this.portal.mine === 0);
    this.need().env.swap();
    this.atmosphere?.swap();
    this.newGround(terrain);
  }

  newGround(terrain: SceneTerrain | null): void {
    if (terrain !== this.terrain) {
      this.terrain = terrain;
      this.things.setTerrain(terrain);
    }
  }

  async warm(mesh: Mesh): Promise<void> {
    const { gl } = this.need();
    const material = mesh.material;
    const work: Promise<unknown>[] = [];
    if (this.atmosphere) work.push(this.atmosphere.compile(mesh, this.camera, this.scene));
    else {
      for (const look of looksOf(mesh)) {
        mesh.material = look;
        work.push(gl.compileAsync(mesh, this.camera, this.scene));
      }
      mesh.material = material;
    }
    for (const texture of texturesOf(mesh)) {
      if (!this.sent.has(texture)) {
        this.sent.add(texture);
        await this.later({ texture });
      }
    }
    await Promise.all(work);
    await this.later({ part: mesh });
  }

  async rehearse(): Promise<void> {
    if (!this.portal) return;
    if (!this.atmosphere) {
      await this.warm(this.portal.window);
      return;
    }
    const part = await this.atmosphere.ready(this.camera, this.scene);
    for (let step = 0; step < 3; step++) await this.later({ step });
    await this.later({ part });
  }

  later(work: Omit<Warm, "done">): Promise<void> {
    return this.portal
      ? new Promise((resolve) => {
          this.toWarm.push({ ...work, done: resolve });
        })
      : Promise.resolve();
  }

  event(e: SceneEvent): void {
    if ((e.t === `damage` || e.t === `resisted`) && this.pending.length < 64) this.pending.push(e);
  }

  frame(sim: SimLike, alpha: number, nowMs: number): void {
    const stage = this.stage;
    if (!stage) return;
    const elapsed = this.last < 0 ? 16.7 : Math.max(0, nowMs - this.last);
    this.last = nowMs;
    if (this.lost) return;
    if (this.paused) {
      this.stand(sim, alpha);
      return;
    }
    this.frameMs += (Math.min(elapsed, 1000) - this.frameMs) * 0.05;
    if (this.scaler.frame(elapsed)) this.applySize();
    const dt = Math.min(elapsed / 1000, 0.1);
    const self = this.stand(sim, alpha);
    if (self) this.orbiter.update(dt, this.focus, this.terrain ? this.look : null, this.solids);
    this.placeCamera();
    sceneToServer(this.camera.position, this.eye);
    if (self && this.portal) this.portal.feet = serverToScene(this.focus, this.portal.feet ?? new Vector3());
    if (self) stage.env.update(this.focus, this.terrain ? this.look : undefined, this.portal ? this.gateAt : undefined);
    const fog = stage.env.fogRange;
    const f: FrameInfo = {
      sim,
      alpha,
      nowMs,
      dt,
      terrain: this.terrain,
      focus: this.focus,
      tier: stage.tier,
      fogNear: fog.near,
      fogFar: fog.far,
      targetId: sim.self?.targetId ?? null,
      shadows: this.atmosphere?.casts,
      still: this.deps.still?.() ?? false,
      eye: this.eye,
    };
    this.entities.update(f);
    this.entities.animate(f, this.frustum, stage.crowd.limit);
    for (const e of this.pending) {
      if (this.entities.point(e.t === `damage` ? e.targetId! : e.id!, `head`, this.v)) {
        if (e.t === `resisted`) this.damage.resisted(!!e.immune, this.v, this.height <= 500, nowMs);
        else {
          this.damage.add(e as { kind: "hit" | "crit" | "miss" | "block"; value: number }, this.v, e.targetId === this.selfId, nowMs);
          this.entities.hurt(e.targetId!, nowMs);
        }
      }
    }
    this.pending.length = 0;
    stage.decals.begin();
    this.entities.drawDecals(stage.decals, f);
    this.things.drawDecals(stage.decals, f);
    stage.decals.end();
    stage.sprites.begin();
    this.things.drawLabels(stage.sprites, f, this.camera, this.selfId !== null && this.entities.point(this.selfId, `head`, this.v) ? this.v : null);
    this.entities.drawLabels(stage.sprites, f, this.camera);
    this.damage.draw(stage.sprites, nowMs);
    stage.sprites.end();
    stage.sprites.mesh.visible = !this.wordless;
    for (const fn of this.callbacks) fn(dt, nowMs);
    const own = this.entities.own;
    if (own)
      setOwnShown(
        own,
        Math.min(this.orbiter.figure, this.entities.ownSolid, this.selfId !== null && sim.entity(this.selfId)?.protected ? PROTECTED_SOLID : 1),
      );
    this.entities.others((group, view, solid) => {
      if (view.protected || solid < 1 || hasOwnFade(group)) setOwnShown(group, Math.min(solid, view.protected ? PROTECTED_SOLID : 1));
    });
    this.extra = this.prelude?.({
      gl: stage.gl,
      camera: this.camera,
      fog: this.scene.fog,
      view: { width: this.width, height: this.height, ratio: this.scaler.ratio },
      targetId: f.targetId,
      nowMs,
    }) ?? { calls: 0, triangles: 0 };
    let { calls } = this.extra;
    const { texture } = this.toWarm[0] ?? {};
    const warm = texture ? null : (this.toWarm.shift() ?? null);
    if (texture) {
      stage.gl.initTexture(texture);
      this.toWarm.shift()!.done();
    }
    if (this.atmosphere) {
      const { env } = stage;
      const lands = this.portal?.gate.lands as Land[] | undefined;
      if (lands) env.past = farPast(env.past);
      const drawn = this.atmosphere.draw({
        gl: stage.gl,
        scene: this.scene,
        camera: this.camera,
        actors: this.entities.root,
        focus: serverToScene(this.focus, this.player),
        nowMs,
        hour: this.deps.light!.hour(),
        portal: this.portal,
        show: (land: Land) => {
          env.show(land);
          if (lands) land.endsAt = env.end;
        },
        warm,
      });
      if (lands) for (const land of lands) land.endsAt = null;
      calls += drawn.world;
      this.cost = { calls: drawn.calls, triangles: drawn.triangles };
    } else {
      this.cost = this.portal ? this.drawBoth(stage, this.portal, warm) : this.drawAll(stage);
      calls += this.cost.calls;
    }
    stage.crowd.frame(calls, this.entities.drawn, nowMs);
  }

  /** Where the player stands: auto attack asks for its line of sight even while nothing is drawn. */
  stand(sim: SimLike, alpha: number): ReturnType<SimLike["entity"]> {
    this.selfId = sim.self?.id ?? null;
    const self = this.selfId === null ? undefined : sim.entity(this.selfId);
    if (self) {
      this.entities.drawnPosition(self, alpha, this.focus, sim.timeMs, this.terrain);
      this.seen = this.terrain?.sight?.(this.focus) ?? this.terrain;
    }
    return self;
  }

  drawAll({ gl }: Stage): { calls: number; triangles: number } {
    gl.render(this.scene, this.camera);
    return { calls: gl.info.render.calls, triangles: gl.info.render.triangles };
  }

  drawBoth(stage: Stage, portal: GateWindow, warm: Warm | null): { calls: number; triangles: number } {
    const { gl, env } = stage;
    const { camera, scene, width, height } = this;
    const open = portal.aim(camera);
    const total = { calls: 0, triangles: 0 };
    const near: Land = portal.near;
    const { background } = scene;
    const draw = () => {
      const drawn = this.drawAll(stage);
      total.calls += drawn.calls;
      total.triangles += drawn.triangles;
    };
    env.past = farPast(env.past);
    if (warm) this.warmOne(stage, portal, warm);
    portal.window.visible = false;
    if (open) {
      const far: Land = portal.far;
      const { x, y, z: w, w: h } = portal.part;
      env.show(near);
      gl.setClearColor(background as Color);
      gl.clear();
      env.show(far);
      portal.aim(camera);
      far.cullWith = portal.piece;
      far.endsAt = env.end;
      far.paintLift = portal.lift(camera, gl.domElement.height);
      camera.projectionMatrix.copy(portal.oblique);
      camera.projectionMatrixInverse.copy(portal.oblique).invert();
      gl.setScissor(x * width, y * height, w * width, h * height);
      gl.setScissorTest(true);
      draw();
      gl.setScissorTest(false);
      far.cullWith = far.endsAt = far.paintLift = null;
      gl.autoClear = false;
      gl.clearDepth();
      portal.window.visible = true;
    }
    env.show(near);
    near.endsAt = env.end;
    if (open) scene.background = null;
    draw();
    near.endsAt = null;
    gl.autoClear = true;
    scene.background = background;
    portal.window.visible = false;
    return total;
  }

  warmOne(stage: Stage, portal: GateWindow, { part, done }: Warm): void {
    const { env, gl } = stage;
    const { camera } = this;
    if (!part) {
      done();
      return;
    }
    env.show(portal.far);
    const restore = soloInGate(part, camera);
    const material = part.material;
    gl.setScissor(0, 0, 1, 1);
    gl.setScissorTest(true);
    for (const look of looksOf(part)) {
      part.material = look;
      gl.render(this.scene, camera);
    }
    part.material = material;
    gl.setScissorTest(false);
    restore();
    done();
  }

  pick(x: number, y: number): PickResult {
    if (!this.stage) return { t: `none` };
    const ray = this.ray(x, y);
    const perPixel = (2 * Math.tan((this.camera.fov * Math.PI) / 360)) / this.height;
    const touch = this.stage.quality !== `desktop`;
    const actor = this.entities.pick(ray, perPixel * (touch ? 22 : 12));
    const spread = perPixel * (touch ? 20 : 9);
    const extra = this.deps.extraPick?.(ray, spread) ?? null;
    const thing = this.things.pick(ray, spread);
    const nearest = extra && (!thing || extra.distance < thing.distance) ? extra : thing;
    const node = touch && !nearest && !actor ? this.things.pick(ray, perPixel * 32, `node`) : null;
    const isThing = node ?? (nearest && (!actor || nearest.distance < actor.distance));
    const hit = node ?? (isThing ? nearest : actor);
    const ground = this.terrain
      ? rayGround(ray as never, (this.terrain.sight?.(this.focus, ray) ?? this.terrain) as never, this.stage.env.far)
      : null;
    if (hit && (!ground || hit.distance < ground.distance + hit.radius * 2)) return { t: isThing ? `thing` : `entity`, id: hit.id };
    return ground ? { t: `ground`, x: ground.x, y: ground.y } : { t: `none` };
  }

  setThings(things: Iterable<Thing>): void {
    this.things.set(things);
  }

  prepare(seq: number): void {
    this.entities.prepare(seq);
  }

  figure(id: number): Object3D | null {
    return this.entities.figure(id);
  }

  radius(id: number): number {
    return this.entities.radius(id);
  }

  rings(on: boolean): void {
    this.entities.rings = on;
  }

  project(id: number): { x: number; y: number; scale: number; above: number; gap: number } | null {
    if (!this.entities.point(id, `head`, this.v) && !this.things.head(id, this.v)) return null;
    const far = this.v.distanceTo(this.camera.position);
    const gap = (LABEL_LIFT * this.height * this.camera.projectionMatrix.elements[5]!) / (2 * Math.max(0.1, far));
    this.v.project(this.camera);
    if (this.v.z > 1 || Math.abs(this.v.x) > 1.1 || Math.abs(this.v.y) > 1.1) return null;
    return {
      x: ((this.v.x + 1) / 2) * this.width,
      y: ((1 - this.v.y) / 2) * this.height,
      scale: Math.min(1, PROJECT_NEAR / far),
      above: this.entities.labelTop(id),
      gap,
    };
  }

  turn(a: number): void {
    this.orbiter.turn(a);
  }

  orbit(dx: number, dy: number): void {
    this.orbiter.orbit(dx, dy, this.width, this.height);
  }

  zoom(notches: number): void {
    this.orbiter.zoom(notches);
  }

  resetCamera(flyIn: boolean, yaw?: number, keepPitch?: boolean): void {
    this.orbiter.reset(flyIn, yaw, keepPitch);
  }

  cameraYaw(): number {
    return this.orbiter.yaw;
  }

  sight(): { yaw: number; shows(p: Vec3): boolean; walled(p: Vec3): boolean } {
    const eye = (p: Vec3): Vec3 => ({ x: p.x, y: p.y, z: p.z + SIGHT_EYE });
    return {
      yaw: this.orbiter.yaw,
      shows: (p) => {
        // The camera stays behind while nothing is drawn.
        if (this.paused) return true;
        const s = serverToScene(eye(p), this.v).project(this.camera);
        return s.z <= 1 && Math.abs(s.x) <= 1 && s.y >= -1;
      },
      walled: (p) => (this.solids?.clear(eye(this.focus), eye(p)) ?? 1) < 1,
    };
  }

  resize(width: number, height: number, dpr: number): void {
    const stage = this.need();
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    if (dpr !== this.dpr || this.scaler.ratio > dpr * this.resolution) this.scaler = this.newScaler(dpr, stage.tier);
    this.dpr = dpr;
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    stage.sprites.resize(this.width, this.height);
    this.applySize();
  }

  newScaler(dpr: number, tier: { maxDpr: number }): ResolutionGovernor {
    return new ResolutionGovernor(Math.min(dpr, tier.maxDpr) * this.resolution);
  }

  tune({ resolution = this.resolution, ...rest }: { resolution?: number } & Record<string, unknown>): void {
    const stage = this.need();
    const was = stage.tier;
    stage.tier = { ...was, ...rest };
    if (stage.tier.drawCalls !== was.drawCalls) stage.crowd = new DrawCallGovernor(stage.tier.drawCalls);
    stage.env.reach(stage.tier);
    if (resolution !== this.resolution || stage.tier.maxDpr !== was.maxDpr) {
      this.resolution = resolution;
      this.scaler = this.newScaler(this.dpr, stage.tier);
      this.applySize();
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.last = -1;
  }

  info(): { drawCalls: number; triangles: number; fps: number } {
    return {
      drawCalls: this.cost.calls + this.extra.calls,
      triangles: this.cost.triangles + this.extra.triangles,
      fps: 1000 / Math.max(1, this.frameMs),
    };
  }

  dispose(): void {
    const stage = this.stage;
    if (stage) {
      stage.canvas.removeEventListener(`webglcontextlost`, this.onLost);
      stage.canvas.removeEventListener(`webglcontextrestored`, this.onRestored);
      stage.env.set(null);
      stage.gl.dispose();
      this.stage = null;
    }
  }

  onLost = (e: Event): void => {
    e.preventDefault();
    this.lost = true;
    this.deps.onContextLost?.(true);
  };

  onRestored = (): void => {
    this.lost = false;
    this.last = -1;
    this.atmosphere?.renew();
    this.entities.ahead?.forget();
    this.deps.onContextLost?.(false);
  };

  need(): Stage {
    if (!this.stage) throw Error(`mount() first`);
    return this.stage;
  }

  applySize(): void {
    const { gl } = this.need();
    gl.setPixelRatio(this.scaler.ratio);
    gl.setSize(this.width, this.height, false);
  }

  placeCamera(): void {
    const orbiter = this.orbiter;
    const pitch = orbiter.viewPitch + this.glance.pitch;
    const yaw = orbiter.viewYaw + this.glance.yaw;
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const camera = this.camera;
    serverToScene(orbiter.position, camera.position);
    this.matrix.set(sy, sp * cy, -cp * cy, 0, 0, cp, sp, 0, cy, -sp * sy, cp * sy, 0, 0, 0, 0, 1);
    camera.quaternion.setFromRotationMatrix(this.matrix);
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  }

  ray(x: number, y: number): Ray {
    this.v
      .set((x / this.width) * 2 - 1, 1 - (y / this.height) * 2, 0.5)
      .unproject(this.camera)
      .sub(this.camera.position)
      .normalize();
    const dir = sceneToServer(this.v, { x: 0, y: 0, z: 0 });
    dir.x /= 25;
    dir.y /= 25;
    dir.z /= 25;
    return { origin: sceneToServer(this.camera.position, { x: 0, y: 0, z: 0 }), dir };
  }
}

