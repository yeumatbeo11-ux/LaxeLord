import { Camera, DirectionalLight, LOD, Object3D, Plane, Scene, SpotLight, Vector3, WebGLRenderTarget } from "three";
import type { Frustum, WebGLRenderer } from "three";
import { SHARED_UNIFORMS } from "./patches.js";

const side = new Vector3();
const up = new Vector3();
const snapped = new Vector3();

export class LodRunner extends LOD {
  run: () => void;

  constructor(run: () => void) {
    super();
    this.run = run;
  }

  override update(): void {
    this.run();
  }
}

export interface Cascade {
  light: DirectionalLight;
  half: number;
  step: number;
  at: Vector3;
  dir: Vector3;
  version: number;
  made: number;
}

export interface ShadowSize {
  near: number;
  far: number;
  actors: number;
  lamp: number;
}

export interface ShadowCasters {
  version: number;
  roots: Object3D[];
  root: Object3D;
  cull(frustum: Frustum, at: Vector3, reach: number, small: number, beyond: { beyond: Plane; own: boolean } | null): void;
}

export interface ShadowMap {
  shadowCasters: ShadowCasters;
}

export class Shadows {
  gl: WebGLRenderer;
  near = shadowLight(30, 4);
  far = shadowLight(115, 18);
  actors = shadowLight(22, 0);
  lamp = new SpotLight();
  scene = new Scene();
  eye = new Camera();
  dot = new WebGLRenderTarget(1, 1, { depthBuffer: false });
  both = new Object3D();
  beyond = new Plane();
  job: () => void = () => {};
  made = 0;
  calls = 0;
  triangles = 0;
  size: ShadowSize = { near: 2048, far: 2048, actors: 1024, lamp: 512 };

  constructor(gl: WebGLRenderer) {
    this.gl = gl;
    gl.shadowMap.enabled = true;
    this.scene.add(new LodRunner(() => this.job()));
    this.lamp.shadow.camera.near = 0.3;
    this.resize(this.size);
  }

  resize(size: ShadowSize): void {
    this.size = size;
    for (const [cascade, px] of [
      [this.near, size.near],
      [this.far, size.far],
      [this.actors, size.actors],
    ] as const) {
      cascade.light.shadow.mapSize.set(px || 1, px || 1);
      cascade.version = -1;
    }
    this.lamp.shadow.mapSize.setScalar(size.lamp || 1);
    SHARED_UNIFORMS.atTexel.value.set(
      (this.near.half * 2) / (size.near || 1),
      (this.far.half * 2) / (size.far || 1),
      (this.actors.half * 2) / (size.actors || 1),
    );
    SHARED_UNIFORMS.atPixel.value.set(1 / (size.near || 1), 1 / (size.far || 1), 1 / (size.actors || 1), 1 / (size.lamp || 1));
    SHARED_UNIFORMS.atShade.value.y = +!!size.far;
    SHARED_UNIFORMS.atShade.value.z = +!!size.actors;
  }

  forget(): void {
    this.near.version = this.far.version = -1;
  }

  again(): void {
    for (const cascade of [this.near, this.far]) if (cascade.version !== -1) cascade.version = -2;
  }

  render(
    map: ShadowMap,
    actors: Object3D,
    focus: Vector3,
    sunDir: Vector3,
    outdoors: boolean,
    lamp: { at: Vector3; strength: number } | null,
    hold = false,
    beside?: { portal: { beyond(land: unknown, plane: Plane): Plane }; map: ShadowMap } | null,
  ): void {
    const { gl } = this;
    const { shadowMap, info } = gl;
    this.job = () => {
      const calls = info.render.calls;
      const triangles = info.render.triangles;
      this.made = 0;
      const own = map.shadowCasters;
      const other = beside?.map.shadowCasters;
      const version = other ? (own.version + other.version) * 2 + 1 : own.version * 2;
      if (beside) beside.portal.beyond(map, this.beyond);
      if (outdoors && !hold) {
        let busy = false;
        for (const cascade of [this.near, this.far]) {
          if (cascade === this.far && !this.size.far) continue;
          const fresh = cascade.version === -1;
          const moved = cascade.at.distanceTo(focus) > cascade.step;
          const turned = cascade.dir.angleTo(sunDir) > (cascade === this.near ? 35e-4 : 8e-3);
          const stale = cascade.version !== version && performance.now() - cascade.made > 250;
          if (!(fresh || ((moved || turned || stale) && !busy))) continue;
          busy = true;
          this.aim(cascade, focus, sunDir);
          cascade.light.shadow.updateMatrices(cascade.light);
          const frustum = cascade.light.shadow.getFrustum();
          const reach = cascade === this.far ? 150 : this.size.far ? 46 : 34;
          const small = cascade === this.far ? 0 : this.size.far ? 40 : 5;
          own.cull(frustum, focus, reach, small, other ? { beyond: this.beyond, own: true } : null);
          other?.cull(frustum, focus, reach, small, { beyond: this.beyond, own: false });
          this.both.children = other ? [...own.roots, ...other.roots] : [...own.roots];
          for (const root of this.both.children) root.updateMatrixWorld();
          shadowMap.render([cascade.light], this.both as unknown as Scene, this.eye);
          this.both.children = [];
          cascade.version = version;
          cascade.made = performance.now();
          this.made++;
        }
        if (this.size.actors) {
          this.aim(this.actors, focus, sunDir);
          shadowMap.render([this.actors.light], actors as unknown as Scene, this.eye);
        }
      }
      if (lamp && this.size.lamp) {
        const spot = this.lamp;
        spot.position.copy(lamp.at);
        spot.target.position.copy(focus);
        spot.target.position.y += 0.6;
        spot.angle = 0.95;
        spot.distance = 24;
        spot.shadow.focus = 1;
        spot.updateMatrixWorld();
        spot.target.updateMatrixWorld();
        shadowMap.render([spot], actors as unknown as Scene, this.eye);
      }
      this.calls = info.render.calls - calls;
      this.triangles = info.render.triangles - triangles;
    };
    actors.updateMatrixWorld();
    const target = gl.getRenderTarget();
    const autoClear = gl.autoClear;
    gl.setRenderTarget(this.dot);
    gl.autoClear = false;
    gl.render(this.scene, this.eye);
    gl.autoClear = autoClear;
    gl.setRenderTarget(target);
    const bind = (cascade: Cascade, matrix: `atNearM` | `atFarM` | `atActorsM`, map: `atNear` | `atFar` | `atActors`) => {
      SHARED_UNIFORMS[matrix].value.copy(cascade.light.shadow.matrix);
      SHARED_UNIFORMS[map].value = cascade.light.shadow.map?.depthTexture ?? null;
    };
    bind(this.near, `atNearM`, `atNear`);
    bind(this.far, `atFarM`, `atFar`);
    bind(this.actors, `atActorsM`, `atActors`);
    SHARED_UNIFORMS.atLampM.value.copy(this.lamp.shadow.matrix);
    SHARED_UNIFORMS.atLampMap.value = this.lamp.shadow.map?.depthTexture ?? null;
    SHARED_UNIFORMS.atShade.value.w = lamp && this.size.lamp && SHARED_UNIFORMS.atLampMap.value ? lamp.strength : 0;
  }

  aim(cascade: Cascade, focus: Vector3, sunDir: Vector3): void {
    cascade.at.copy(focus);
    cascade.dir.copy(sunDir);
    side.set(0, 1, 0).cross(sunDir).normalize();
    up.copy(sunDir).cross(side);
    const texel = (cascade.half * 2) / cascade.light.shadow.mapSize.x;
    const sx = Math.round(focus.dot(side) / texel) * texel;
    const sy = Math.round(focus.dot(up) / texel) * texel;
    snapped.copy(side).multiplyScalar(sx).addScaledVector(up, sy).addScaledVector(sunDir, focus.dot(sunDir));
    cascade.light.target.position.copy(snapped);
    cascade.light.position.copy(snapped).addScaledVector(sunDir, cascade.half * 1.6);
    cascade.light.updateMatrixWorld();
    cascade.light.target.updateMatrixWorld();
  }
}

export function shadowLight(half: number, step: number): Cascade {
  const light = new DirectionalLight();
  const { camera } = light.shadow;
  camera.left = camera.bottom = -half;
  camera.right = camera.top = half;
  camera.near = 0.1;
  camera.far = half * 3.6;
  camera.updateProjectionMatrix();
  return { light, half, step, at: new Vector3(Infinity), dir: new Vector3(0, 1, 0), version: -1, made: 0 };
}
