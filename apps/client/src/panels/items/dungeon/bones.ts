import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  DoubleSide,
  DynamicDrawUsage,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  type Material,
  type Texture,
} from "three";
import { dressSeam } from "../../../app/seam.js";
import type { StageScene } from "./stage.js";

const UNIT = 25;
const FOLDER = "/ui/dungeon/";
const MAX_BONES = 8;
const ARC_PART = 0.26;
const ARC_MIN = 1.3;
const SPIN_START = 1.05;
const SPIN_MS = 480;
const HAND_BONES = ["Bip01 R fixed", "Bip01 R Hand"];
const arc = (t: number): number => Math.sin(Math.min(1, Math.max(0, t)) * Math.PI);

export function boneSpin(t: number, ms: number): number {
  return SPIN_START + (-2.1500000000000004 - Math.PI * 2 * Math.max(1, Math.round(ms / SPIN_MS))) * t;
}

const AXIS_X = new Vector3(1, 0, 0);
const AXIS_Y = new Vector3(0, 1, 0);
const AXIS_Z = new Vector3(0, 0, 1);
const at = new Vector3();
const target = new Vector3();
const scale = new Vector3();
const matrix = new Matrix4();
const turn = new Quaternion();
const part = new Quaternion();

export function blotTexture(): DataTexture {
  const data = new Uint8Array(4096);
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 32; x++) {
      const r = Math.min(1, Math.hypot(((x + 0.5) / 32) * 2 - 1, ((y + 0.5) / 32) * 2 - 1));
      const fade = 1 - r * r * (3 - 2 * r);
      data[(y * 32 + x) * 4 + 3] = 255 * fade;
    }
  const texture = new DataTexture(data, 32, 32);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export interface BoneThrow {
  id: number;
  by: number;
  x: number;
  y: number;
  size: number;
  leaves: number;
  lands: () => number;
  holds: () => boolean;
}

interface FlyingBone extends BoneThrow {
  from: Vector3;
  left: boolean;
  lie: number;
}

interface BoneShape {
  position: number[];
  normal: number[];
  uv: number[];
  index: number[];
}

export class ThrownBones {
  hook: StageScene;
  calm: () => boolean;
  mesh: InstancedMesh<BufferGeometry, MeshLambertMaterial> | null = null;
  picture: Texture | null = null;
  list: FlyingBone[] = [];
  plane = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  shadows: Mesh<PlaneGeometry, MeshBasicMaterial>[] = [];
  blot: DataTexture | null = null;
  asked = false;
  disposed = false;

  constructor(hook: StageScene, calm: () => boolean) {
    this.hook = hook;
    this.calm = calm;
  }

  load(): void {
    if (this.asked) return;
    this.asked = true;
    Promise.all([
      fetch(`${FOLDER}bone.json`).then((response) => response.json() as Promise<BoneShape>),
      new TextureLoader().loadAsync(`${FOLDER}bone.webp`),
    ])
      .then(([shape, texture]) => {
        if (this.disposed) {
          texture.dispose();
          return;
        }
        texture.flipY = false;
        texture.colorSpace = SRGBColorSpace;
        this.picture = texture;
        const geometry = new BufferGeometry();
        geometry.setAttribute("position", new BufferAttribute(Float32Array.from(shape.position), 3));
        geometry.setAttribute("normal", new BufferAttribute(Float32Array.from(shape.normal), 3));
        geometry.setAttribute("uv", new BufferAttribute(Float32Array.from(shape.uv), 2));
        geometry.setIndex(shape.index);
        const material = new MeshLambertMaterial({ map: texture, side: DoubleSide, emissiveMap: texture, emissiveIntensity: 0.6 });
        material.color.setRGB(1.1, 1.16, 1.4);
        material.emissive.setRGB(1, 1.06, 1.3);
        material.name = "thrown-bone";
        (dressSeam.patch as { lit?(material: Material, kind: string, flag: boolean): void } | null)?.lit?.(material, "prop", false);
        const mesh = (this.mesh = new InstancedMesh(geometry, material, MAX_BONES));
        mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        mesh.name = "thrown-bones";
        mesh.count = 0;
        mesh.visible = mesh.frustumCulled = false;
        this.hook.add(mesh);
      })
      .catch((error) => {
        this.asked = false;
        console.warn("dungeon: no bone", error);
      });
  }

  throw(bone: BoneThrow): void {
    if (this.list.length >= MAX_BONES || this.list.some((other) => other.id === bone.id)) return;
    this.list.push({ ...bone, from: new Vector3(), left: false, lie: (bone.id * 2.4) % 6.28 });
  }

  get flying(): number {
    return this.list.length;
  }

  hand(id: number, out: Vector3): boolean {
    for (const name of HAND_BONES) {
      const bone = this.hook.entityBone(id, name);
      if (bone) {
        bone.updateWorldMatrix(true, false);
        out.setFromMatrixPosition(bone.matrixWorld);
        return true;
      }
    }
    return this.hook.entityPoint(id, "hand", out);
  }

  frame(now: number, landed: (bone: FlyingBone, held: boolean) => void): void {
    let shown = 0;
    for (let i = 0; i < this.list.length; i++) {
      const bone = this.list[i]!;
      const lands = bone.lands();
      const flight = Math.max(1, lands - bone.leaves);
      const t = (now - bone.leaves) / flight;
      if (now >= lands || (!bone.left && !bone.holds())) {
        this.list.splice(i--, 1);
        if (now >= lands && now - lands < 400) landed(bone, bone.holds());
        continue;
      }
      if (now < bone.leaves - 380) continue;
      if (!bone.left) {
        if (this.hand(bone.by, at)) bone.from.copy(at);
        else if (!bone.from.lengthSq()) {
          this.list.splice(i--, 1);
          continue;
        }
        if (now >= bone.leaves) bone.left = true;
      }
      const ground = this.hook.groundHeight(bone.x, bone.y);
      this.hook.toScene({ x: bone.x, y: bone.y, z: ground + 4 }, target);
      const s = Math.max(0, t);
      const far = Math.hypot(target.x - bone.from.x, target.z - bone.from.z);
      const height = Math.max(ARC_MIN, far * ARC_PART);
      at.lerpVectors(bone.from, target, s);
      at.y += arc(s) * height;
      const spin = this.calm()
        ? Math.atan2(target.y - bone.from.y + Math.cos(s * Math.PI) * Math.PI * height, Math.max(0.1, far))
        : boneSpin(s, flight);
      turn
        .setFromAxisAngle(AXIS_Y, Math.atan2(bone.from.z - target.z, target.x - bone.from.x))
        .multiply(part.setFromAxisAngle(AXIS_Z, spin))
        .multiply(part.setFromAxisAngle(AXIS_X, bone.lie));
      const size = Math.min(1, (now - bone.leaves + 380) / 160) * bone.size;
      this.mesh?.setMatrixAt(shown, matrix.compose(at, turn, scale.setScalar(size)));
      this.shade(shown++, bone, s);
    }
    for (let i = shown; i < this.shadows.length; i++) this.shadows[i]!.visible = false;
    if (this.mesh) {
      this.mesh.visible = shown > 0;
      this.mesh.count = shown;
      if (shown) this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  shade(index: number, bone: FlyingBone, t: number): void {
    let shadow = this.shadows[index];
    if (!shadow) {
      shadow = new Mesh(
        this.plane,
        new MeshBasicMaterial({
          color: "#000000",
          map: (this.blot ??= blotTexture()),
          transparent: true,
          depthWrite: false,
          side: DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -8,
        }),
      );
      shadow.name = "thrown-bone-shadow";
      shadow.renderOrder = 807;
      this.shadows.push(shadow);
      this.hook.add(shadow);
    }
    const ground = this.hook.groundHeight(at.x * UNIT, -at.z * UNIT) / UNIT;
    const up = Math.min(1, Math.max(0, at.y - ground) / 6);
    const alpha = t <= 0 ? 0 : (0.66 - 0.3 * up) * Math.min(1, t * 6);
    const size = bone.size * (0.62 + 0.5 * up);
    shadow.position.set(at.x, ground + 0.07, at.z);
    shadow.scale.set(size, 1, size);
    shadow.material.opacity = dressSeam.patch ? 1 - (1 - alpha) ** 2.2 : alpha;
    shadow.visible = alpha > 0;
  }

  clear(): void {
    this.list.length = 0;
    if (this.mesh) {
      this.mesh.visible = false;
      this.mesh.count = 0;
    }
    for (const shadow of this.shadows) shadow.visible = false;
  }

  dispose(): void {
    this.clear();
    this.disposed = true;
    if (this.mesh) {
      this.hook.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh.material.dispose();
      this.mesh.dispose();
    }
    for (const shadow of this.shadows) {
      this.hook.remove(shadow);
      shadow.material.dispose();
    }
    this.picture?.dispose();
    this.blot?.dispose();
    this.plane.dispose();
  }
}
