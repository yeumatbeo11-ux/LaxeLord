import { Matrix4, SkinnedMesh, Vector3, type BufferGeometry, type Mesh, type PerspectiveCamera } from "three";

export interface ScreenRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const emptyRect = (): ScreenRect => ({ x0: 1 / 0, y0: 1 / 0, x1: -1 / 0, y1: -1 / 0 });

const point = new Vector3();
const center = new Vector3();
const reaches = new WeakMap<BufferGeometry, Float32Array>();

function boneReach(mesh: SkinnedMesh): Float32Array {
  const { skeleton, geometry } = mesh;
  const known = reaches.get(geometry);
  if (known) return known;
  const reach = new Float32Array(skeleton.bones.length);
  const position = geometry.getAttribute("position");
  const skinIndex = geometry.getAttribute("skinIndex");
  const skinWeight = geometry.getAttribute("skinWeight");
  const toBone = skeleton.boneInverses.map((inverse) => new Matrix4().multiplyMatrices(inverse, mesh.bindMatrix));
  for (let v = 0; v < position.count; v++) {
    for (let k = 0; k < 4; k++) {
      if (skinWeight.getComponent(v, k) < 0.1) continue;
      const bone = skinIndex.getComponent(v, k);
      const matrix = toBone[bone];
      if (matrix) reach[bone] = Math.max(reach[bone]!, point.fromBufferAttribute(position, v).applyMatrix4(matrix).length());
    }
  }
  reaches.set(geometry, reach);
  return reach;
}

function addSphere(rect: ScreenRect, at: Vector3, radius: number, camera: PerspectiveCamera): void {
  point.copy(at).applyMatrix4(camera.matrixWorldInverse);
  const nearest = -point.z - radius;
  if (nearest <= camera.near) {
    if (-point.z + radius > camera.near) {
      rect.x0 = rect.y0 = -1;
      rect.x1 = rect.y1 = 1;
    }
    return;
  }
  const projection = camera.projectionMatrix.elements;
  const sx = projection[0]!;
  const sy = projection[5]!;
  const x = (point.x * sx) / -point.z;
  const y = (point.y * sy) / -point.z;
  const rx = (radius * sx) / nearest;
  const ry = (radius * sy) / nearest;
  rect.x0 = Math.min(rect.x0, x - rx);
  rect.x1 = Math.max(rect.x1, x + rx);
  rect.y0 = Math.min(rect.y0, y - ry);
  rect.y1 = Math.max(rect.y1, y + ry);
}

export function addMesh(rect: ScreenRect, mesh: Mesh, camera: PerspectiveCamera): void {
  if (mesh instanceof SkinnedMesh) {
    const reach = boneReach(mesh);
    mesh.skeleton.bones.forEach((bone, i) => {
      if (reach[i]! > 0) addSphere(rect, center.setFromMatrixPosition(bone.matrixWorld), reach[i]! * bone.matrixWorld.getMaxScaleOnAxis(), camera);
    });
    return;
  }
  if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
  const sphere = mesh.geometry.boundingSphere!;
  addSphere(rect, center.copy(sphere.center).applyMatrix4(mesh.matrixWorld), sphere.radius * mesh.matrixWorld.getMaxScaleOnAxis(), camera);
}

export function padRect(rect: ScreenRect, padX: number, padY: number): ScreenRect | null {
  const padded = { x0: Math.max(-1, rect.x0 - padX), y0: Math.max(-1, rect.y0 - padY), x1: Math.min(1, rect.x1 + padX), y1: Math.min(1, rect.y1 + padY) };
  return padded.x1 > padded.x0 && padded.y1 > padded.y0 ? padded : null;
}
