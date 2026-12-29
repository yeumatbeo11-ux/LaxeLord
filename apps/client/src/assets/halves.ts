import { BufferAttribute, BufferGeometry, Group, Mesh, Plane, Vector3, type Box3, type Material, type Object3D } from "three";
import { Batches, boxPlaces, type PlacedBatches } from "./batches.js";
import { layerOf } from "./materials.js";

const MARGIN = 2;
const middle = new Vector3();
const second = new Vector3();
const third = new Vector3();

function cutBehind(node: Object3D, plane: Plane): Group | null {
  const group = new Group();
  node.updateWorldMatrix(true, true);
  node.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    const material = child.material as Material;
    const layer = layerOf(material);
    const geometry = child.geometry as BufferGeometry;
    const position = geometry.getAttribute("position");
    const index = geometry.index;
    if (material.transparent || layer === 2 || layer === 1) return;
    const kept: number[] = [];
    const count = index?.count ?? position.count;
    for (let i = 0; i < count; i += 3) {
      const [a, b, c] = index ? [index.getX(i), index.getX(i + 1), index.getX(i + 2)] : [i, i + 1, i + 2];
      middle.fromBufferAttribute(position, a).add(second.fromBufferAttribute(position, b)).add(third.fromBufferAttribute(position, c)).divideScalar(3).applyMatrix4(child.matrixWorld);
      if (plane.distanceToPoint(middle) > 0) kept.push(a, b, c);
    }
    if (kept.length === 0) return;
    const cut = new BufferGeometry();
    const mesh = new Mesh(cut, material);
    for (const [name, attribute] of Object.entries(geometry.attributes)) cut.setAttribute(name, attribute);
    cut.setIndex(new BufferAttribute(new Uint32Array(kept), 1));
    mesh.applyMatrix4(child.matrixWorld);
    group.add(mesh);
  });
  return group.children.length > 0 ? group : null;
}

export class Halves {
  root = new Group();
  batches = new Batches();
  keep = new Plane();
  made = new Map<PlacedBatches, PlacedBatches | null>();

  constructor() {
    this.root.matrixAutoUpdate = false;
  }

  aim(plane: Plane): void {
    if (this.keep.normal.dot(plane.normal) > 0.9999 && Math.abs(this.keep.constant - plane.constant) < 0.05) return;
    this.dispose();
    this.keep.copy(plane);
  }

  across(box: Box3): boolean {
    const { normal } = this.keep;
    const distance = this.keep.distanceToPoint(box.getCenter(middle));
    const half = (Math.abs(normal.x) * (box.max.x - box.min.x) + Math.abs(normal.y) * (box.max.y - box.min.y) + Math.abs(normal.z) * (box.max.z - box.min.z)) / 2;
    return distance - half < -2 && distance + half > MARGIN;
  }

  of(placed: PlacedBatches, box: Box3, near: Object3D, far: Object3D | undefined): PlacedBatches | null {
    const known = this.made.get(placed);
    if (known !== undefined) return known;
    const nearHalf = cutBehind(near, this.keep);
    const farHalf = far && cutBehind(far, this.keep);
    const places = boxPlaces({ min: box.min.toArray(), max: box.max.toArray() });
    const made = nearHalf ? this.batches.add(places, nearHalf, false, true, farHalf ?? undefined) : null;
    if (made) this.root.add(this.batches.root);
    this.made.set(placed, made);
    return made;
  }

  drop(placed: PlacedBatches | null): void {
    if (!placed) return;
    this.made.get(placed)?.dispose();
    this.made.delete(placed);
  }

  dispose(): void {
    for (const placed of [...this.made.keys()]) this.drop(placed);
  }
}
