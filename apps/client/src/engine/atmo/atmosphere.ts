import { DoubleSide, GLSL3, Layers, Matrix4, Mesh, MeshLambertMaterial, NormalBlending, PlaneGeometry, ShaderMaterial, Vector2, Vector3 } from "three";
import type {
  Camera,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  Material,
  Object3D,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { looksOf, soloInGate } from "../render/portal.js";
import type { GateWindow } from "../render/portal.js";
import { dressSeam, seaSeam } from "../../app/seam.js";
import { indoorSky, skyAt } from "./sky-keys.js";
import type { Sky } from "./sky-keys.js";
import { Flare } from "./flare.js";
import { GLOW } from "./glow.js";
import { glow, lit, patchLit, sky, spell, SHARED_UNIFORMS, water } from "./patches.js";
import { Heaven } from "./heaven.js";
import { glowsToLamps, Lamps, mergeLamps } from "./lamps.js";
import type { Lamp, MapGlows } from "./lamps.js";
import { mainTarget, Post } from "./post.js";
import type { PostOptions } from "./post.js";
import { Shadows } from "./shadows.js";
import type { ShadowCasters, ShadowSize } from "./shadows.js";
import type { MapScene } from "../types.js";

interface Tier {
  shadow: ShadowSize;
  soft: number;
  lamps: number;
  steps: number;
  taps: number;
}

const TIERS: Record<number, Tier> = {
  0: { shadow: { near: 1024, far: 0, actors: 512, lamp: 0 }, soft: 5, lamps: 6, steps: 0, taps: 0 },
  1: { shadow: { near: 2048, far: 1024, actors: 1024, lamp: 512 }, soft: 5, lamps: 8, steps: 8, taps: 6 },
  2: { shadow: { near: 4096, far: 2048, actors: 2048, lamp: 1024 }, soft: 9, lamps: 16, steps: 16, taps: 12 },
};

const EDGES = 0.35;
const BAKED_MIX = 0.7;
const OVER_LAYER = 2;
const HAZE_HEIGHT = 9;

let phone = false;
const isHandWeapon = (object: Object3D | null): boolean => object !== null && /^[RL](hand|claw)Weapon/.test(object.name);

export function start(onPhone = false): void {
  phone = onPhone;
  GLOW.on = !onPhone;
  dressSeam.patch = {
    lit,
    water,
    sky,
    glow,
    dress,
    player: (shader: Parameters<typeof patchLit>[0]) => {
      patchLit(shader, `actor`, false);
    },
  };
}

export function dress(root: Object3D): void {
  root.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    const material = child.material as Material;
    child.castShadow = (!material.transparent || material.blending === NormalBlending) && !(phone && (isHandWeapon(child) || isHandWeapon(child.parent)));
    if (material instanceof MeshLambertMaterial && !material.customProgramCacheKey().startsWith(`laxe-player`)) lit(material, `actor`);
  });
}

export interface AtmoMap extends MapScene {
  outdoors?: boolean;
  shadowCasters: ShadowCasters;
  skies: { day: { mul: { value: Color }; show: { value: number } }; evening: { mul: { value: Color }; show: { value: number } } };
  evening?: Object3D | null;
  limitAt(...args: unknown[]): unknown;
  cullWith?: Matrix4 | null;
  paintLift?: { slope: number; unit: number } | null;
}

export interface AtmoFx {
  glows: MapGlows | null;
  bind(limit: (...args: unknown[]) => unknown): void;
}

class Land {
  heaven = new Heaven();
  lamps: Lamps;
  own: Lamp[] = [];
  known = new WeakSet<Object3D>();
  first = true;
  map: AtmoMap | null = null;

  constructor(fires: Lamp[]) {
    this.lamps = new Lamps(fires);
  }

  set(map: AtmoMap | null): void {
    this.heaven.mesh.removeFromParent();
    this.map = map;
    this.lamps.lamps = this.own = [];
    this.known = new WeakSet();
    this.first = true;
    map?.root.add(this.heaven.mesh);
  }
}

interface Warm {
  part?: Mesh;
  step?: number;
  done: () => void;
}

export interface AtmoDraw {
  gl: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  actors: Object3D;
  focus: Vector3;
  nowMs: number;
  hour: number;
  portal: GateWindow | null;
  show?: (map: MapScene) => void;
  warm?: Warm | null;
}

interface Totals {
  calls: number;
  triangles: number;
  world?: number;
}

export class Atmosphere {
  gl: WebGLRenderer;
  sun: DirectionalLight;
  air: HemisphereLight;
  flare = new Flare();
  land: Land;
  other: Land | null = null;
  shadows: Shadows;
  fires: Lamp[] = [];
  beyond: WebGLRenderTarget | null = null;
  glass = gateGlass();
  post: Post;
  grade: Tier = TIERS[1]!;
  samples = 0;
  ahead = new Vector3();
  size = new Vector2();
  over = new Layers();

  constructor(gl: WebGLRenderer, sun: DirectionalLight, air: HemisphereLight) {
    this.gl = gl;
    this.sun = sun;
    this.air = air;
    this.land = new Land(this.fires);
    this.shadows = new Shadows(gl);
    this.post = new Post(0);
    this.over.set(OVER_LAYER);
  }

  sort(root: Object3D): void {
    root.traverse((child) => {
      if (child instanceof Mesh && child.material instanceof ShaderMaterial && !child.material.name.startsWith(`mapfx-`)) {
        if (!(child.name === `fx` && (child.material.userData.spell ??= spell(child.material)))) child.layers.set(OVER_LAYER);
      }
    });
  }

  setMap(map: AtmoMap | null): void {
    this.setBeside(null);
    this.land.set(map);
    this.shadows.forget();
  }

  setFx(fx: AtmoFx | null, map: AtmoMap | null = this.land.map): void {
    const land = this.other?.map === map ? this.other : this.land;
    land.own = fx ? glowsToLamps(fx.glows, land.map?.root.matrixWorld) : [];
    this.share();
    if (fx && land.map) fx.bind(land.map.limitAt.bind(land.map));
  }

  share(): void {
    const { land, other } = this;
    land.lamps.lamps = mergeLamps(land.own, other?.own);
    if (other) other.lamps.lamps = mergeLamps(other.own, land.own);
  }

  setBeside(map: AtmoMap | null): void {
    if (this.other?.map === map) return;
    this.other?.set(null);
    this.other = null;
    this.share();
    if (map) {
      this.other = new Land(this.fires);
      this.shadows.again();
      this.other.set(map);
    } else {
      this.beyond?.depthTexture?.dispose();
      this.beyond?.dispose();
      this.beyond = null;
    }
  }

  swap(): void {
    if (this.other) [this.land, this.other] = [this.other, this.land];
  }

  async compile(mesh: Mesh, camera: Camera, scene: Scene): Promise<void> {
    this.other?.known.add(mesh);
    const material = mesh.material;
    const target = this.gl.getRenderTarget();
    this.gl.setRenderTarget(this.post.main);
    const work = looksOf(mesh).map((look) => ((mesh.material = look), this.gl.compileAsync(mesh, camera, scene)));
    mesh.material = material;
    this.gl.setRenderTarget(target);
    await Promise.all(work);
  }

  async ready(camera: Camera, scene: Scene): Promise<Mesh> {
    scene.add(this.glass);
    await Promise.all([this.compile(this.glass, camera, scene), this.post.compile(this.gl)]);
    return this.glass;
  }

  tune(tier: number, smooth: boolean): void {
    this.grade = TIERS[tier]!;
    this.shadows.resize(this.grade.shadow);
    this.shadows.forget();
    SHARED_UNIFORMS.atShade.value.x = this.grade.soft;
    const samples = smooth ? 4 : 0;
    if (samples !== this.samples) {
      this.samples = samples;
      this.renew();
    }
  }

  renew(): void {
    this.post.dispose();
    this.post = new Post(this.samples);
    this.beyond?.depthTexture?.dispose();
    this.beyond?.dispose();
    this.beyond = null;
    this.shadows.forget();
  }

  into(mesh: Mesh): WebGLRenderTarget | null {
    return mesh.layers.test(this.over) ? null : this.post.main;
  }

  get casts(): boolean {
    return this.land.map?.outdoors === true;
  }

  draw(o: AtmoDraw): Totals & { world: number } {
    const { gl, scene, camera, portal, show } = o;
    const { grade, post } = this;
    const totals = { calls: 0, triangles: 0, world: 0 };
    const { render } = gl.info;
    const count = () => {
      totals.calls += render.calls;
      totals.triangles += render.triangles;
      totals.world += render.calls;
    };
    gl.getDrawingBufferSize(this.size);
    post.size(this.size.x, this.size.y);
    let here = this.land;
    let there: Land | null = null;
    if (portal && show && this.other) {
      if (o.warm) this.warmOne(o);
      const open = portal.aim(camera);
      if (portal.near === this.other.map) here = this.other;
      if (open) there = here === this.land ? this.other : this.land;
    }
    if (portal) portal.window.visible = false;
    if (there) this.through(o, portal!, there, count, totals);
    if (portal) show!(portal.near);
    const { h: light, open: outdoors } = this.light(o, here, totals, there !== null);
    this.glass.visible = there !== null;
    gl.setRenderTarget(post.main);
    gl.render(scene, camera);
    count();
    this.glass.visible = false;
    const options: PostOptions = {
      ao: grade.taps > 0,
      edges: EDGES,
      shafts: grade.steps > 0,
      bloom: true,
      samples: this.samples,
      steps: grade.steps,
      taps: grade.taps,
    };
    post.finish(gl, camera, light, options, outdoors, there ? { depths: this.beyond!.depthTexture, back: this.seenBack, plane: portal!.plane } : undefined);
    totals.calls += post.calls;
    if (outdoors && light.isSun) totals.calls += this.flare.draw(gl, camera, light.sunDir, light.sun, post.depths, seaSeam.value === 0);
    const mask = camera.layers.mask;
    const autoClear = gl.autoClear;
    const { background } = scene;
    camera.layers.mask = this.over.mask;
    gl.autoClear = false;
    scene.background = null;
    gl.render(scene, camera);
    camera.layers.mask = mask;
    gl.autoClear = autoClear;
    scene.background = background;
    count();
    return totals;
  }

  seenBack = new Matrix4();

  through(o: AtmoDraw, portal: GateWindow, land: Land, count: () => void, totals: Totals): void {
    const { gl, scene, camera } = o;
    const { x: width, y: height } = this.size;
    const map = land.map!;
    const { part } = portal;
    const target = this.placeBeyond();
    o.show!(map);
    this.light(o, land, totals);
    portal.aim(camera);
    map.cullWith = portal.piece;
    map.paintLift = portal.lift(camera, height);
    camera.projectionMatrix.copy(portal.oblique);
    camera.projectionMatrixInverse.copy(portal.oblique).invert();
    this.seenBack.copy(camera.projectionMatrixInverse);
    target.scissorTest = true;
    const x = Math.floor(part.x * width);
    const y = Math.floor(part.y * height);
    target.scissor.set(x, y, Math.ceil((part.x + part.z) * width) - x + 1, Math.ceil((part.y + part.w) * height) - y + 1);
    gl.setRenderTarget(target);
    gl.render(scene, camera);
    count();
    target.scissorTest = false;
    map.cullWith = map.paintLift = null;
    const { glass } = this;
    glass.material.uniforms.picture!.value = target.texture;
    glass.position.copy(portal.window.position);
    glass.quaternion.copy(portal.window.quaternion);
    glass.scale.copy(portal.window.scale);
    if (glass.parent !== scene) scene.add(glass);
  }

  warmOne(o: AtmoDraw): void {
    const { gl, scene, camera, warm } = o;
    const { part, step, done } = warm!;
    const target = gl.getRenderTarget();
    const { post } = this;
    const other = this.other!;
    o.show!(other.map!);
    if (!part) {
      this.firstLook(o, other, step ?? 0);
      gl.setRenderTarget(target);
      done();
      return;
    }
    const light = skyAt(o.hour);
    other.heaven.update(light.sun, light.stars, light.isSun);
    const restore = soloInGate(part, camera);
    const material = part.material;
    post.main.scissorTest = true;
    post.main.scissor.set(0, 0, 1, 1);
    gl.setRenderTarget(post.main);
    for (const look of looksOf(part)) {
      part.material = look;
      gl.render(scene, camera);
    }
    part.material = material;
    post.main.scissorTest = false;
    gl.setRenderTarget(target);
    restore();
    done();
  }

  firstLook(o: AtmoDraw, land: Land, step: number): void {
    const { gl, camera } = o;
    if (step < 2) {
      this.light(o, land, { calls: 0, triangles: 0 }, false, true);
      return;
    }
    const target = this.placeBeyond();
    gl.setRenderTarget(target);
    gl.clear();
    this.glass.material.uniforms.picture!.value = target.texture;
    this.post.rehearse(gl, { depths: target.depthTexture, back: this.seenBack.copy(camera.projectionMatrixInverse), plane: o.portal!.plane });
  }

  placeBeyond(): WebGLRenderTarget {
    const { x, y } = this.size;
    if (this.beyond && (this.beyond.width !== x || this.beyond.height !== y || this.beyond.samples !== this.samples)) {
      this.beyond.depthTexture?.dispose();
      this.beyond.dispose();
      this.beyond = null;
    }
    return (this.beyond ??= mainTarget(x, y, this.samples));
  }

  light(
    { scene, camera, actors, focus, nowMs, hour, portal }: AtmoDraw,
    land: Land,
    totals: Totals,
    hold = false,
    near = !portal?.away,
  ): { h: Sky; open: boolean } {
    const { grade, shadows } = this;
    const { map, lamps, heaven } = land;
    const seconds = (nowMs / 1000) % 7200;
    const outdoors = map?.outdoors ?? true;
    const light = outdoors ? skyAt(hour) : indoorSky();
    const fog = scene.fog as Fog | null;
    const u = SHARED_UNIFORMS;
    u.atmo.value = 1;
    u.atCam.value.copy(camera.matrixWorld);
    u.atTime.value = seconds;
    u.atIndoor.value = +!outdoors;
    u.atSunDir.value.copy(light.sunDir);
    u.atSun.value.copy(light.sun);
    u.atSky.value.copy(light.sky);
    u.atGround.value.copy(light.ground);
    u.atZenith.value.copy(light.zenith);
    u.atHorizon.value.copy(light.horizon);
    u.atOpt.value.set(1, EDGES, BAKED_MIX, outdoors && light.isSun ? 1 : 0);
    u.atFog.value.set((fog?.near ?? camera.far) * 0.7, fog?.far ?? camera.far * 2);
    u.atHaze.value.set(light.haze, HAZE_HEIGHT, focus.y);
    if (fog && !outdoors) {
      light.fog.copy(fog.color);
      light.fogSun.copy(fog.color);
    }
    u.atFogC.value.copy(light.fog);
    u.atFogSun.value.copy(light.fogSun);
    this.sun.position.copy(light.sunDir);
    this.sun.color.copy(light.sun);
    this.sun.intensity = Math.PI;
    this.air.color.copy(light.sky);
    this.air.groundColor.copy(light.ground);
    this.air.intensity = Math.PI;
    if (fog && outdoors) fog.color.copy(light.fog);
    camera.getWorldDirection(this.ahead).setY(0).normalize().multiplyScalar(12).add(focus);
    lamps.update(focus, this.ahead, outdoors ? light.lamps : 1, seconds, grade.lamps);
    if (map) {
      this.prepare(land, map, camera, scene);
      const lamp = grade.shadow.lamp && lamps.nearest.strength > 0 ? lamps.nearest : null;
      const beside = portal && near && this.other?.map;
      if (outdoors || lamp) {
        shadows.render(this.land.map!, actors, focus, light.sunDir, outdoors, lamp, hold, beside ? { portal: portal as never, map: beside } : null);
        totals.calls += shadows.calls;
        totals.triangles += shadows.triangles;
      }
      const { day, evening } = map.skies;
      day.mul.value.copy(light.daySky);
      evening.mul.value.copy(light.eveSky);
      evening.show.value = light.evening;
      if (map.evening) map.evening.visible = light.evening > 0.01;
    }
    heaven.update(light.sun, light.stars, light.isSun);
    heaven.mesh.visible = outdoors;
    return { h: light, open: outdoors };
  }

  prepare(land: Land, map: AtmoMap, camera: Camera, scene: Scene): void {
    const { gl } = this;
    const { known } = land;
    const first = land.first;
    land.first = false;
    for (const child of map.shadowCasters.root.children) {
      if (known.has(child)) continue;
      known.add(child);
      if (!first) child.layers.disableAll();
      const mesh = child as Mesh;
      const material = mesh.material;
      const target = gl.getRenderTarget();
      gl.setRenderTarget(this.post.main);
      const work = (mesh.userData.looks as Material[]).map((look) => ((mesh.material = look), gl.compileAsync(mesh, camera, scene)));
      mesh.material = material;
      gl.setRenderTarget(target);
      if (first) continue;
      const show = () => {
        child.layers.set(0);
        this.shadows.again();
      };
      Promise.all(work).then(show, show);
    }
  }
}

export function gateGlass(): Mesh<PlaneGeometry, ShaderMaterial> {
  const glass = new Mesh(
    new PlaneGeometry(1, 1),
    new ShaderMaterial({
      name: `gate-glass`,
      glslVersion: GLSL3,
      side: DoubleSide,
      toneMapped: false,
      uniforms: { picture: { value: null } },
      vertexShader: `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: `uniform sampler2D picture; out vec4 color; void main() { color = vec4(texelFetch(picture, ivec2(gl_FragCoord.xy), 0).rgb, 1.); }`,
    }),
  );
  glass.name = `gate-glass`;
  glass.renderOrder = -2000;
  glass.frustumCulled = false;
  glass.visible = false;
  return glass;
}
