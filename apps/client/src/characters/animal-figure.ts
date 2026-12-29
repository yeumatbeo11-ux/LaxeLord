import {
  AnimationMixer,
  Matrix4,
  Mesh,
  Quaternion,
  SkinnedMesh,
  Vector3,
  type AnimationAction,
  type AnimationClip,
  type Material,
  type Object3D,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from "three";
import type { ActorAsset } from "../assets/actors.js";
import { seam } from "../assets/materials.js";
import type { Mount } from "../data/mounts.js";
import { matrixUpTo, turnUpTo, type Seat } from "./rider-posture.js";
import { dressTack } from "./tack.js";

const chain = new Matrix4();
const backAt = new Vector3();
const seatAt = new Vector3();
const holdAt = new Vector3();
const point = new Vector3();
const turnA = new Quaternion();
const turnB = new Quaternion();
const turnC = new Quaternion();
const BLEND_TAU = 0.11;
const LATE_TAU = 0.09;
const LEAP_START = 0.44;
const LEAP_LEAST = 0.4;
const IDLE_BELOW = 0.25;
const GIVE = 0.075;
const WEAR_SECONDS = 0.5;
const tops = new Map<number, number>();

export type Gait = "idle" | "walk" | "run" | "jump";

export const approach = (from: number, to: number, dt: number, tau: number): number => from + (to - from) * (1 - Math.exp(-dt / tau));

export const smoothstep = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

export const gaitFor = (mount: Mount, speed: number): "idle" | "walk" | "run" => (speed < IDLE_BELOW ? "idle" : speed <= mount.walkMost ? "walk" : "run");

export function strideFor(mount: Mount, gait: "walk" | "run", speed: number): { rate: number; reach: number } {
  const walk = gait === "walk";
  const rate = speed / (walk ? mount.walkPace : mount.runPace);
  const reach = Math.min(walk ? mount.walkReach : mount.runReach, Math.max(1, Math.sqrt(rate)));
  return { rate: Math.max(walk ? 0.5 : 0.6, rate / reach), reach };
}

interface StrideClip {
  action: AnimationAction;
  length: number;
  at: number;
  weight: number;
  clip: AnimationClip;
}

interface StrideLeg {
  node: Object3D;
  before: Quaternion;
  walk: Quaternion;
  run: Quaternion;
}

class Stride {
  mount: Mount;
  clips: Map<number, AnimationClip>;
  mixer: AnimationMixer;
  all = new Map<number, StrideClip>();
  legs: StrideLeg[] = [];
  leap = 0;
  leaping = false;
  changed = false;

  constructor(root: Object3D, mount: Mount, clips: Map<number, AnimationClip>) {
    this.mount = mount;
    this.clips = clips;
    this.mixer = new AnimationMixer(root);
    const walk = this.clip(mount.walk).clip;
    const run = this.clip(mount.run).clip;
    for (const name of mount.legs) {
      const node = root.getObjectByName(name);
      if (node) this.legs.push({ node, before: new Quaternion(), walk: meanTurn(walk, name), run: meanTurn(run, name) });
    }
    this.clip(mount.idle).weight = 1;
    this.update("idle", 0, 1, 0);
  }

  clip(id: number): StrideClip {
    let entry = this.all.get(id);
    if (!entry) {
      const clip = (this.clips.get(id) ?? this.clips.values().next().value)!;
      const action = this.mixer.clipAction(clip);
      action.play();
      this.all.set(id, (entry = { action, length: clip.duration, at: 0, weight: 0, clip }));
    }
    return entry;
  }

  update(gait: Gait, speed: number, leapTime: number, dt: number): void {
    const { mount } = this;
    const idle = this.clip(mount.idle);
    const walk = this.clip(mount.walk);
    const run = this.clip(mount.run);
    const stride = gait === "walk" || gait === "run" ? strideFor(mount, gait, speed) : { rate: 1, reach: 1 };
    if (gait === "jump" && !this.leaping) {
      this.leap = (LEAP_START - run.at + 1) % 1;
      if (this.leap < LEAP_LEAST) this.leap++;
    }
    this.leaping = gait === "jump";
    idle.at += dt / idle.length;
    walk.at += (dt / walk.length) * (gait === "walk" ? stride.rate : 1);
    run.at += gait === "jump" ? (dt * this.leap) / leapTime : (dt / run.length) * (gait === "run" ? stride.rate : 1);
    for (const entry of this.all.values()) entry.at %= 1;
    this.show(gait === "walk" ? walk : gait === "idle" ? idle : run, dt, BLEND_TAU);
    if (stride.reach > 1) this.stretch(gait === "walk", (stride.reach - 1) * (gait === "walk" ? walk : run).weight);
  }

  play(id: number, at: number, fade: number, dt: number): void {
    const entry = this.clip(id);
    entry.at = Math.min(1, Math.max(0, at));
    this.leaping = false;
    this.show(entry, dt, fade / 2.5);
  }

  show(target: StrideClip, dt: number, tau: number): void {
    if (this.changed) for (const leg of this.legs) leg.node.quaternion.copy(leg.before);
    this.changed = false;
    let total = 0;
    for (const entry of this.all.values()) total += entry.weight = tau > 0 ? approach(entry.weight, +(entry === target), dt, tau) : +(entry === target);
    for (const entry of this.all.values()) {
      entry.action.time = entry.at * entry.length;
      entry.action.setEffectiveWeight(entry.weight / total);
    }
    this.mixer.update(0);
  }

  stretch(walking: boolean, amount: number): void {
    this.changed = true;
    for (const { node, before, walk, run } of this.legs) {
      const mean = walking ? walk : run;
      before.copy(node.quaternion);
      turnA.copy(mean).invert().multiply(before);
      if (turnA.w < 0) turnA.set(-turnA.x, -turnA.y, -turnA.z, -turnA.w);
      const sin = Math.sqrt(Math.max(0, 1 - turnA.w * turnA.w));
      if (sin > 1e-4) node.quaternion.multiply(turnB.setFromAxisAngle(point.set(turnA.x / sin, turnA.y / sin, turnA.z / sin), 2 * Math.acos(Math.min(1, turnA.w)) * amount));
    }
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.mixer.getRoot());
  }
}

function meanTurn(clip: AnimationClip, bone: string): Quaternion {
  const values = clip.tracks.find((track) => track.name === `${bone}.quaternion`)?.values;
  const sum = [0, 0, 0, 0];
  if (!values) return new Quaternion();
  for (let i = 0; i < values.length; i += 4) {
    const sign = values[i]! * values[0]! + values[i + 1]! * values[1]! + values[i + 2]! * values[2]! + values[i + 3]! * values[3]! < 0 ? -1 : 1;
    for (let k = 0; k < 4; k++) sum[k] = sum[k]! + sign * values[i + k]!;
  }
  return new Quaternion(sum[0], sum[1], sum[2], sum[3]).normalize();
}

const FADE_FRAGMENT = `#include <alphatest_fragment>
if (animalShown < .999) {
  ivec2 ap = ivec2(gl_FragCoord.xy) & 3;                             // the same pattern of points as in render/ownFade.ts
  int am = ap.x ^ ap.y;
  if (animalShown <= (float(((am & 1) << 3) | ((ap.y & 1) << 2) | (am & 2) | ((ap.y & 2) >> 1)) + .5) / 16.) discard;
}`;

interface OwnMaterials {
  mesh: Mesh;
  shared: Material | Material[];
  mine: Material[];
}

export class AnimalFigure {
  mount: Mount;
  asset: ActorAsset;
  root: Object3D;
  stride: Stride;
  bones: (Object3D | undefined)[];
  level: number;
  top: number;
  own: OwnMaterials[] = [];
  visible = { value: 1 };
  undress: () => void;
  saddle: Mesh | null = null;
  saddled = { value: 1 };
  worn = 1;
  lower = 0;
  head: { node: Object3D; before: Quaternion }[] = [];
  headTurned = false;
  give = 0;
  pitch = 0;
  roll = 0;
  back = new Vector3();

  constructor(mount: Mount, asset: ActorAsset, parent: Object3D) {
    this.mount = mount;
    this.asset = asset;
    this.root = asset.scene;
    parent.add(this.root);
    this.undress = dressTack(this.root, mount);
    this.root.traverse((child) => {
      if (child instanceof Mesh) this.takes(child, this.visible);
    });
    seam()?.dress(this.root);
    this.bones = mount.back.map((name) => this.root.getObjectByName(name));
    for (const name of mount.neck) {
      const node = this.root.getObjectByName(name);
      if (node) this.head.push({ node, before: new Quaternion() });
    }
    this.stride = new Stride(this.root, mount, asset.clips);
    this.level = this.measure();
    this.top = tops.get(mount.model) ?? this.highest();
    tops.set(mount.model, this.top);
    this.home();
  }

  dress(mount: Mount): void {
    if (this.mount === mount) return;
    this.lower = this.mount.seat[0] - mount.seat[0];
    this.mount = mount;
    this.undress();
    this.undress = dressTack(this.root, mount);
    const saddle = this.root.getObjectByName("saddle");
    if (saddle instanceof Mesh) {
      this.saddle = saddle;
      this.saddled.value = this.worn = 0;
      this.takes(saddle, this.saddled);
      seam()?.dress(saddle);
    }
  }

  takes(mesh: Mesh, shown: { value: number }): void {
    const shared = mesh.material;
    const mine = (Array.isArray(shared) ? shared : [shared]).map((material) => this.mine(material, shown));
    this.own.push({ mesh, shared, mine });
    mesh.material = Array.isArray(shared) ? mine : mine[0]!;
    mesh.frustumCulled = false;
  }

  mine(material: Material, shown: { value: number }): Material {
    const copy = material.clone();
    const { onBeforeCompile, customProgramCacheKey } = material;
    const baseKey = customProgramCacheKey.call(material);
    copy.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer: WebGLRenderer) => {
      onBeforeCompile.call(copy, shader, renderer);
      shader.uniforms.animalShown = shown;
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
uniform float animalShown;`,
        )
        .replace("#include <alphatest_fragment>", FADE_FRAGMENT);
    };
    copy.customProgramCacheKey = () => `${baseKey} animal`;
    return copy;
  }

  get shown(): number {
    return this.visible.value;
  }

  set shown(value: number) {
    this.visible.value = Math.min(1, Math.max(0, value));
    this.root.visible = this.visible.value > 0.03;
    this.saddled.value = this.visible.value * smoothstep(this.worn);
  }

  stand(parent: Object3D, at: Vector3, turn: Quaternion): void {
    if (this.root.parent !== parent) parent.add(this.root);
    this.root.position.copy(at);
    this.root.quaternion.copy(turn);
    this.size();
  }

  home(): void {
    this.root.position.set(0, 0, 0);
    this.root.quaternion.identity();
    this.size();
  }

  size(): void {
    const { scale } = this.mount;
    this.root.scale.set(scale * (1 + this.give * GIVE * 0.3), scale * (1 - this.give * GIVE), scale);
  }

  go(gait: Gait, speed: number, dt: number, leapTime = 0.612): void {
    this.wears(dt);
    this.straighten();
    this.stride.update(gait, speed, leapTime, dt);
  }

  play(clip: number, at: number, fade: number, dt: number): void {
    this.wears(dt);
    this.straighten();
    this.stride.play(clip, at, fade, dt);
  }

  wears(dt: number): void {
    if (this.worn >= 1 || !this.saddle?.visible) return;
    this.worn = Math.min(1, this.worn + dt / WEAR_SECONDS);
    this.shown = this.visible.value;
  }

  look(yaw: number): void {
    this.headTurned = true;
    for (const part of this.head) {
      part.before.copy(part.node.quaternion);
      turnUpTo(part.node.parent, this.root, turnA);
      part.node.quaternion.premultiply(turnA).premultiply(turnB.setFromAxisAngle(point.set(0, 1, 0), yaw / this.head.length)).premultiply(turnC.copy(turnA).invert());
    }
  }

  straighten(): void {
    if (this.headTurned) for (const part of this.head) part.node.quaternion.copy(part.before);
    this.headTurned = false;
  }

  seat(seat: Seat, dt: number): void {
    const { mount } = this;
    const scale = mount.scale;
    const height = mount.seat[0] + this.lower * (1 - smoothstep(this.worn));
    const pitch = (this.pitch = this.measure() - this.level);
    const roll = (this.roll = Math.atan2(seatAt.x, 1.2) * -0.9);
    const cos = Math.cos(pitch);
    const sin = Math.sin(pitch);
    this.back.copy(backAt);
    seat.pitch = pitch;
    seat.roll = roll;
    seat.latePitch = approach(seat.latePitch, pitch, dt, LATE_TAU);
    seat.lateRoll = approach(seat.lateRoll, roll, dt, LATE_TAU);
    seat.at.copy(seatAt).add(backAt.set(0, (height * cos - mount.seat[1] * sin) * scale, (mount.seat[1] * cos + height * sin) * scale));
    seat.hold.copy(holdAt).add(backAt.set(0, (mount.hold[0] * cos - mount.hold[1] * sin) * scale, (mount.hold[1] * cos + mount.hold[0] * sin) * scale));
    seat.at.y *= 1 - this.give * GIVE;
    seat.hold.y *= 1 - this.give * GIVE;
    const rump = this.back.y + this.top;
    seat.rump = seat.rump ? approach(seat.rump, rump, dt, 0.04) : rump;
  }

  highest(): number {
    let top = 0;
    this.root.updateMatrixWorld(true);
    this.root.traverse((child) => {
      if (!(child instanceof SkinnedMesh)) return;
      const { count } = child.geometry.getAttribute("position");
      for (let v = 0; v < count; v++) {
        this.root.worldToLocal(child.localToWorld(child.getVertexPosition(v, point))).multiplyScalar(this.mount.scale);
        if (point.z < backAt.z + 0.15 && point.z > backAt.z - 0.5 && Math.abs(point.x) < 0.3) top = Math.max(top, point.y - backAt.y);
      }
    });
    return top;
  }

  measure(): number {
    const scale = this.mount.scale;
    backAt.setFromMatrixPosition(matrixUpTo(this.bones[0], this.root, chain)).multiplyScalar(scale);
    seatAt.setFromMatrixPosition(matrixUpTo(this.bones[1], this.root, chain)).multiplyScalar(scale);
    holdAt.setFromMatrixPosition(matrixUpTo(this.bones[2], this.root, chain)).multiplyScalar(scale);
    return Math.atan2(backAt.y - holdAt.y, holdAt.z - backAt.z);
  }

  dispose(): void {
    this.straighten();
    this.stride.dispose();
    for (const { mesh, shared, mine } of this.own) {
      mesh.material = shared;
      for (const material of mine) material.dispose();
    }
    this.undress();
    this.root.visible = true;
    this.root.removeFromParent();
    this.asset.release();
  }
}
