import {
  AdditiveBlending,
  BatchedMesh,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Matrix3,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshDepthMaterial,
  NormalBlending,
  Quaternion,
  Sphere,
  Vector3,
  Vector4,
  type Frustum,
  type Material,
  type Object3D,
  type TypedArray,
} from "three";
import { beyondOf, patchBeyond } from "../engine/render/beyond.js";
import { patchGloom } from "../engine/render/gloom.js";
import { withTorch } from "./torch.js";
import { seeThrough, SEE_THROUGH_RADIUS } from "./see-through.js";
import { bakedLightOf, cloneMaterial, keepAlpha, layerOf, lowestCut, seam, softLawn } from "./materials.js";
import type { PropEntry } from "./manifest.js";

export interface Places {
  count: number;
  spheres: Float32Array;
  matrices: Float32Array;
}

export interface Bones {
  near: boolean;
}

const beyondOfMaterial = (material: Material) => beyondOf(material as unknown as Object3D);

const at = new Vector3();
const turn = new Quaternion();
const scale = new Vector3();
const matrix = new Matrix4();
const cutColor = new Vector4();
const sphere = new Sphere();

export function placesOf(prop: Pick<PropEntry, "runs" | "center" | "radius">, instances: Float32Array): Places {
  const count = prop.runs.reduce((sum, run) => sum + run.count, 0);
  const places: Places = { count, spheres: new Float32Array(count * 4), matrices: new Float32Array(count * 16) };
  let slot = 0;
  for (const { first, count: length } of prop.runs) {
    for (let i = first; i < first + length; i++, slot++) {
      const base = i * 8;
      const size = instances[base + 7]!;
      matrix.compose(at.fromArray(instances, base), turn.fromArray(instances, base + 3), scale.setScalar(size)).toArray(places.matrices, slot * 16);
      at.fromArray(prop.center).applyMatrix4(matrix).toArray(places.spheres, slot * 4);
      places.spheres[slot * 4 + 3] = prop.radius * size;
    }
  }
  return places;
}

export function boxPlaces({ min, max }: { min: number[]; max: number[] }): Places {
  const center = min.map((value, i) => (value + max[i]!) / 2);
  return {
    count: 1,
    spheres: new Float32Array([...center, Math.hypot(...min.map((value, i) => max[i]! - value)) / 2]),
    matrices: new Float32Array(new Matrix4().elements),
  };
}

export function distanceTo({ spheres }: Places, point: Vector3): number {
  let nearest = Infinity;
  for (let i = 0; i < spheres.length; i += 4) {
    nearest = Math.min(nearest, Math.hypot(spheres[i]! - point.x, spheres[i + 1]! - point.y, spheres[i + 2]! - point.z) - spheres[i + 3]!);
  }
  return nearest;
}

export const widest = ({ spheres }: Places): number => spheres.reduce((most, value, i) => (i % 4 == 3 ? Math.max(most, value) : most), 0);

function opaqueCopy(material: Material): Material {
  if (!material.transparent || material.blending !== NormalBlending || layerOf(material)) return material;
  const copy = cloneMaterial(material);
  copy.depthWrite = true;
  copy.alphaTest = 0.02;
  return copy;
}

function shadowCut(): MeshDepthMaterial {
  const material = new MeshDepthMaterial();
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <alphatest_fragment>", "if (diffuseColor.a < .5) discard;");
  };
  return material;
}

export interface BatchPart {
  batch: Batch;
  geometry: number;
  instances: number[];
  when: number;
  triangles: number;
  turning: { x: number; z: number; yaw: number; last: Float32Array } | null;
}

export class Batch {
  key: string;
  floor: boolean;
  bones: Bones | null;
  mesh: BatchedMesh;
  vertices: number;
  indices: number;
  instances: number;
  usedVertices = 0;
  usedIndices = 0;
  usedInstances = 0;
  shown = 0;
  plain: Material;
  open: Material | null;
  inTheWay = 3;

  constructor(key: string, material: Material, geometry: BufferGeometry, count: number, floor: boolean, cave: boolean, bones: Bones | null, hall = false) {
    this.key = key;
    this.floor = floor;
    this.bones = bones;
    this.vertices = geometry.getAttribute("position").count * 2;
    this.indices = geometry.index!.count * 2;
    this.instances = count * 2;
    material = opaqueCopy(material);
    const look = (): Material =>
      cave && material instanceof MeshBasicMaterial && material.blending !== AdditiveBlending
        ? withTorch(cloneMaterial(material))
        : hall && material.blending !== AdditiveBlending
          ? patchGloom(cloneMaterial(material))
          : cloneMaterial(material);
    this.plain = look();
    const beyond = beyondOfMaterial(material);
    this.open = (floor && (!bones || (material.userData as { layer?: number }).layer)) || (beyond && !beyond.near) ? null : seeThrough(look());
    this.mesh = new BatchedMesh(this.instances, this.vertices, this.indices, this.plain);
    const { layer, additive } = material.userData as { layer?: number; additive?: boolean };
    this.mesh.castShadow = (!material.transparent || material.depthWrite) && layer !== 2 && layer !== 1 && (!beyond || beyond.near);
    if (material.transparent && this.mesh.castShadow) this.mesh.customDepthMaterial = shadowCut();
    this.mesh.name = `batch ${material.name}`;
    this.mesh.renderOrder = layer ? layer - 10 : material.transparent ? 2 : -10;
    if (layer) for (const each of [this.plain, this.open]) if (each) keepAlpha(each);
    this.mesh.sortObjects = material.transparent && !layer;
    if (layer === 2) softLawn(this.plain);
    const patch = seam();
    if (patch && !additive) {
      const baked = bakedLightOf(material) !== undefined;
      for (const each of [this.plain, this.open]) if (each) patch.lit(each, floor || baked ? "ground" : "prop", baked);
    }
    if (beyond) for (const each of [this.plain, this.open]) if (each) patchBeyond(each, beyond);
    this.mesh.userData.looks = this.open ? [this.plain, this.open] : [this.plain];
    this.mesh.perObjectFrustumCulled = this.mesh.frustumCulled = this.mesh.visible = false;
  }

  add(geometry: BufferGeometry, count: number, cut: number): { geometry: number; instances: number[] } {
    const vertices = geometry.getAttribute("position").count;
    const indices = geometry.index!.count;
    if (vertices > this.mesh.unusedVertexCount || indices > this.mesh.unusedIndexCount) {
      this.mesh.optimize();
      if (vertices > this.mesh.unusedVertexCount || indices > this.mesh.unusedIndexCount) {
        this.vertices = Math.max(this.vertices, (this.usedVertices + vertices) * 2);
        this.indices = Math.max(this.indices, (this.usedIndices + indices) * 2);
        this.mesh.setGeometrySize(this.vertices, this.indices);
      }
    }
    if (this.usedInstances + count > this.instances) this.mesh.setInstanceCount((this.instances = (this.usedInstances + count) * 2));
    this.usedVertices += vertices;
    this.usedIndices += indices;
    this.usedInstances += count;
    const id = this.mesh.addGeometry(geometry);
    const instances: number[] = [];
    for (let i = 0; i < count; i++) {
      const instance = this.mesh.addInstance(id);
      this.mesh.setVisibleAt(instance, false);
      const alphaTest = this.plain.alphaTest;
      if (alphaTest > 0 && cut > 0) this.mesh.setColorAt(instance, cutColor.set(1, 1, 1, alphaTest / cut) as unknown as Color);
      instances.push(instance);
    }
    return { geometry: id, instances };
  }

  hides(): void {
    if (!this.floor || this.bones?.near) this.inTheWay = Math.max(this.inTheWay, 2);
  }

  choose(): void {
    if (this.open && this.mesh.visible) {
      this.mesh.material = this.inTheWay > 0 ? this.open : this.plain;
      if (this.inTheWay > 0) this.inTheWay--;
    }
  }

  remove(geometry: number, count: number): boolean {
    const { vertexCount, indexCount } = this.mesh.getGeometryRangeAt(geometry)!;
    this.mesh.deleteGeometry(geometry);
    this.usedVertices -= vertexCount;
    this.usedIndices -= indexCount;
    this.usedInstances -= count;
    return this.usedInstances > 0;
  }

  show(instance: number, visible: boolean): void {
    this.mesh.setVisibleAt(instance, visible);
    this.shown += visible ? 1 : -1;
    this.mesh.visible = this.shown > 0;
  }

  bytes(): number {
    let total = this.instances * 84;
    for (const attribute of [...Object.values(this.mesh.geometry.attributes), this.mesh.geometry.index]) {
      if (attribute) total += (attribute.array as TypedArray).byteLength;
    }
    return total;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.mesh.customDepthMaterial?.dispose();
    this.plain.dispose();
    this.open?.dispose();
  }
}

export class Batches {
  cave: boolean;
  bones: Bones | null;
  hall: boolean;
  root = new Group();
  batches = new Map<string, Batch>();

  constructor(cave = false, bones: Bones | null = null, hall = false) {
    this.cave = cave;
    this.bones = bones;
    this.hall = hall;
  }

  add(places: Places, near: Object3D, turning: boolean, floorBaked = false, far?: Object3D): PlacedBatches {
    const parts: BatchPart[] = [];
    const take = (node: Object3D, when: number, cut = lowestCut(node)) =>
      node.traverse((child) => {
        if (!(child instanceof Mesh)) return;
        const material = child.material as Material;
        const lawn = layerOf(material) === 2;
        if (lawn && material.alphaTest > cut) return;
        const baked = bakeGeometry(child);
        for (const geometry of turning ? splitPieces(baked) : [baked]) {
          const floor = (floorBaked && bakedLightOf(material) !== undefined) || lawn;
          const key = `${floor ? "floor " : ""}${batchKey(material, geometry)}`;
          let batch = this.batches.get(key);
          if (!batch) {
            batch = new Batch(key, material, geometry, places.count, floor, this.cave, this.bones, this.hall);
            this.batches.set(key, batch);
            this.root.add(batch.mesh);
          }
          const added = batch.add(geometry, places.count, material.alphaTest);
          for (let i = 0; i < places.count; i++) batch.mesh.setMatrixAt(added.instances[i]!, matrix.fromArray(places.matrices, i * 16));
          parts.push({
            batch,
            ...added,
            when,
            triangles: geometry.index!.count / 3,
            turning: turning ? { ...turnAxis(geometry), last: new Float32Array(places.count).fill(Infinity) } : null,
          });
        }
      });
    near.updateWorldMatrix(true, true);
    far?.updateWorldMatrix(true, true);
    take(near, +!!far);
    if (far) take(far, 2);
    return new PlacedBatches(places, parts, (part) => {
      if (!part.batch.remove(part.geometry, places.count)) {
        this.batches.delete(part.batch.key);
        part.batch.dispose();
      }
    });
  }

  visible(): number {
    let count = 0;
    for (const batch of this.batches.values()) if (batch.mesh.visible) count++;
    return count;
  }

  choose(): void {
    for (const batch of this.batches.values()) batch.choose();
  }

  bytes(): number {
    let total = 0;
    for (const batch of this.batches.values()) total += batch.bytes();
    return total;
  }
}

const local = new Vector3();
const placeMatrix = new Matrix4();
const spin = new Matrix4();
const inverse = new Matrix4();

export class PlacedBatches {
  places: Places;
  parts: BatchPart[];
  remove: (part: BatchPart) => void;
  visible: Uint8Array;
  shapes: boolean;
  triangles = 0;

  constructor(places: Places, parts: BatchPart[], remove: (part: BatchPart) => void) {
    this.places = places;
    this.parts = parts;
    this.remove = remove;
    this.visible = new Uint8Array(places.count);
    this.shapes = parts.some((part) => part.when === 2);
  }

  cull(frustum: Frustum, eye: Vector3, range: number, person: Vector3 | null = null, rough = Infinity, turn = true): void {
    const spheres = this.places.spheres;
    let inTheWay = false;
    this.triangles = 0;
    for (let i = 0; i < this.places.count; i++) {
      const base = i * 4;
      const radius = spheres[base + 3]!;
      const reach = range + radius;
      const dx = spheres[base]! - eye.x;
      const dy = spheres[base + 1]! - eye.y;
      const dz = spheres[base + 2]! - eye.z;
      const distance2 = dx * dx + dy * dy + dz * dz;
      let seen = distance2 < reach * reach;
      if (seen) {
        sphere.center.set(spheres[base]!, spheres[base + 1]!, spheres[base + 2]!);
        sphere.radius = radius;
        seen = frustum.intersectsSphere(sphere);
      }
      const was = this.visible[i]!;
      const roughAt = rough + radius * 0.6 + (was === 2 ? -2 : 0);
      const now = seen ? (this.shapes && distance2 > roughAt * roughAt ? 2 : 1) : 0;
      if (now !== was) {
        this.visible[i] = now;
        for (const part of this.parts) {
          const before = shownIn(part.when, was);
          const after = shownIn(part.when, now);
          if (before !== after) part.batch.show(part.instances[i]!, after);
        }
      }
      if (now) for (const part of this.parts) if (shownIn(part.when, now)) this.triangles += part.triangles;
      if (seen && person && !inTheWay) inTheWay = nearSegment(eye, person, spheres[base]!, spheres[base + 1]!, spheres[base + 2]!, radius + SEE_THROUGH_RADIUS);
      if (seen && turn) for (const part of this.parts) if (part.turning) this.turn(part, i, eye);
    }
    if (inTheWay) for (const part of this.parts) part.batch.hides();
  }

  dispose(): void {
    for (let i = 0; i < this.places.count; i++) {
      if (this.visible[i]) for (const part of this.parts) if (shownIn(part.when, this.visible[i]!)) part.batch.show(part.instances[i]!, false);
    }
    for (const part of this.parts) this.remove(part);
  }

  turn({ batch, instances, turning }: BatchPart, i: number, eye: Vector3): void {
    const { x, z, yaw, last } = turning!;
    placeMatrix.fromArray(this.places.matrices, i * 16);
    local.copy(eye).applyMatrix4(inverse.copy(placeMatrix).invert());
    const angle = Math.atan2(local.x - x, local.z - z) - yaw;
    if (Math.abs(angle - last[i]!) < 0.05) return;
    last[i] = angle;
    spin.makeRotationY(angle).setPosition(x - (x * Math.cos(angle) + z * Math.sin(angle)), 0, z - (z * Math.cos(angle) - x * Math.sin(angle)));
    batch.mesh.setMatrixAt(instances[i]!, placeMatrix.multiply(spin));
  }
}

const shownIn = (when: number, state: number): boolean => state !== 0 && (when === 0 || when === state);

function nearSegment(eye: Vector3, person: Vector3, x: number, y: number, z: number, radius: number): boolean {
  const sx = person.x - eye.x;
  const sy = person.y - eye.y;
  const sz = person.z - eye.z;
  const px = x - eye.x;
  const py = y - eye.y;
  const pz = z - eye.z;
  const t = Math.min(1, Math.max(0, (sx * px + sy * py + sz * pz) / (sx * sx + sy * sy + sz * sz || 1)));
  return (px - sx * t) ** 2 + (py - sy * t) ** 2 + (pz - sz * t) ** 2 < radius * radius;
}

const WHITE = new Color(1, 1, 1);

function batchKey(material: Material, geometry: BufferGeometry): string {
  const m = material as Material & { map?: { uuid: string } | null; color: Color; vertexColors: boolean; flatShading?: boolean };
  return JSON.stringify([
    m.type,
    m.map?.uuid,
    bakedLightOf(m)?.uuid,
    m.color.equals(WHITE) ? 0 : m.color.toArray(),
    m.opacity,
    m.alphaTest > 0,
    m.transparent,
    m.side,
    m.blending,
    m.vertexColors,
    m.flatShading === true,
    (m.userData as { layer?: number }).layer,
    beyondOfMaterial(m) ?? 0,
    Object.keys(geometry.attributes).sort(),
  ]);
}

function bakeGeometry(mesh: Mesh): BufferGeometry {
  const source = mesh.geometry;
  const out = new BufferGeometry();
  const point = new Vector3();
  const position = source.getAttribute("position");
  const normal = source.getAttribute("normal");
  const color = source.getAttribute("color");
  const count = position.count;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).toArray(positions, i * 3);
  out.setAttribute("position", new BufferAttribute(positions, 3));
  if (normal) {
    const normals = new Int8Array(count * 4);
    const normalMatrix = new Matrix3().getNormalMatrix(mesh.matrixWorld);
    for (let i = 0; i < count; i++) {
      point.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize().multiplyScalar(127).round().toArray(normals as unknown as number[], i * 4);
    }
    out.setAttribute("normal", new BufferAttribute(normals, 4, true));
  }
  for (const name of ["uv", "uv1"]) {
    const uv = source.getAttribute(name);
    if (!uv) continue;
    const uvs = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      uvs[i * 2] = uv.getX(i);
      uvs[i * 2 + 1] = uv.getY(i);
    }
    out.setAttribute(name, new BufferAttribute(uvs, 2));
  }
  if (color) {
    const colors = new Uint8Array(count * 4);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 4; k++) colors[i * 4 + k] = k < color.itemSize ? Math.round(color.getComponent(i, k) * 255) : 255;
    }
    out.setAttribute("color", new BufferAttribute(colors, 4, true));
  }
  out.setIndex(source.index ? Array.from(source.index.array as ArrayLike<number>) : [...Array(count).keys()]);
  if (seam() && !normal) smoothNormals(out);
  return out;
}

function smoothNormals(geometry: BufferGeometry): void {
  const positions = geometry.getAttribute("position").array as Float32Array;
  const index = geometry.index!.array as ArrayLike<number>;
  const count = positions.length / 3;
  const faces = new Float32Array(count * 3);
  const sameSpot = new Map<string, number[]>();
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i]! * 3, index[i + 1]! * 3, index[i + 2]! * 3];
    const abx = positions[b]! - positions[a]!;
    const aby = positions[b + 1]! - positions[a + 1]!;
    const abz = positions[b + 2]! - positions[a + 2]!;
    const acx = positions[c]! - positions[a]!;
    const acy = positions[c + 1]! - positions[a + 1]!;
    const acz = positions[c + 2]! - positions[a + 2]!;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    for (const v of [a, b, c]) {
      faces[v] = faces[v]! + nx;
      faces[v + 1] = faces[v + 1]! + ny;
      faces[v + 2] = faces[v + 2]! + nz;
    }
  }
  const unit = (v: number): [number, number, number] => {
    const length = Math.hypot(faces[v]!, faces[v + 1]!, faces[v + 2]!) || 1;
    return [faces[v]! / length, faces[v + 1]! / length, faces[v + 2]! / length];
  };
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(positions[i * 3]! * 200)},${Math.round(positions[i * 3 + 1]! * 200)},${Math.round(positions[i * 3 + 2]! * 200)}`;
    const list = sameSpot.get(key);
    if (list) list.push(i);
    else sameSpot.set(key, [i]);
  }
  const normals = new Int8Array(count * 4);
  for (const group of sameSpot.values()) {
    for (const i of group) {
      const own = unit(i * 3);
      let x = 0;
      let y = 0;
      let z = 0;
      for (const other of group) {
        const n = unit(other * 3);
        if (n[0] * own[0] + n[1] * own[1] + n[2] * own[2] > 0.6) {
          x += faces[other * 3]!;
          y += faces[other * 3 + 1]!;
          z += faces[other * 3 + 2]!;
        }
      }
      const length = Math.hypot(x, y, z) || 1;
      normals[i * 4] = Math.round((x / length) * 127);
      normals[i * 4 + 1] = Math.round((y / length) * 127);
      normals[i * 4 + 2] = Math.round((z / length) * 127);
    }
  }
  geometry.setAttribute("normal", new BufferAttribute(normals, 4, true));
}

function splitPieces(geometry: BufferGeometry): BufferGeometry[] {
  const index = geometry.index!;
  const position = geometry.getAttribute("position");
  const parent = [...Array(position.count).keys()];
  const find = (v: number): number => {
    while (parent[v] !== v) v = parent[v] = parent[parent[v]!]!;
    return v;
  };
  for (let i = 0; i < index.count; i += 3) {
    const root = find(index.getX(i));
    parent[find(index.getX(i + 1))] = root;
    parent[find(index.getX(i + 2))] = root;
  }
  const pieces = new Map<number, number[]>();
  for (let i = 0; i < index.count; i++) {
    const root = find(index.getX(i));
    const list = pieces.get(root);
    if (list) list.push(index.getX(i));
    else pieces.set(root, [index.getX(i)]);
  }
  return [...pieces.values()].map((corners) => {
    const used = [...new Set(corners)];
    const piece = new BufferGeometry();
    const remap = new Map(used.map((v, i) => [v, i]));
    for (const [name, attribute] of Object.entries(geometry.attributes)) {
      const size = attribute.itemSize;
      const array = attribute.array as TypedArray;
      const copy = new (array.constructor as new (length: number) => TypedArray)(used.length * size);
      used.forEach((v, i) => {
        for (let k = 0; k < size; k++) copy[i * size + k] = array[v * size + k]!;
      });
      piece.setAttribute(name, new BufferAttribute(copy, size, attribute.normalized));
    }
    return piece.setIndex(corners.map((v) => remap.get(v)!));
  });
}

function turnAxis(geometry: BufferGeometry): { x: number; z: number; yaw: number } {
  geometry.computeBoundingBox();
  const center = geometry.boundingBox!.getCenter(new Vector3());
  const position = geometry.getAttribute("position");
  const index = geometry.index!;
  const [a, b, c] = [0, 1, 2].map((i) => new Vector3().fromBufferAttribute(position, index.getX(i))) as [Vector3, Vector3, Vector3];
  const face = b.sub(a).cross(c.sub(a));
  return { x: center.x, z: center.z, yaw: Math.atan2(face.x, face.z) };
}
