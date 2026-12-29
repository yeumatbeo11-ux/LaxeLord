import { Frustum, Plane, type Camera, type Matrix4, type Sphere } from "three";

export function farPlane(camera: Camera, distance: number, plane: Plane): Plane {
  const e = camera.matrixWorld.elements;
  plane.normal.setFromMatrixColumn(camera.matrixWorld, 2);
  plane.constant = distance - plane.normal.x * e[12]! - plane.normal.y * e[13]! - plane.normal.z * e[14]!;
  return plane;
}

const EDGE = 1;

export interface HalfCut {
  beyond: Plane;
  own: boolean;
}

export class HalfFrustum extends Frustum {
  half: HalfCut | null = null;
  plane = new Plane();

  aim(frustum: Frustum, half: HalfCut | null, matrix: Matrix4 | null): this {
    this.copy(frustum);
    this.half = half && { beyond: this.plane.copy(half.beyond), own: half.own };
    if (matrix) {
      for (const plane of this.planes) plane.applyMatrix4(matrix);
      this.plane.applyMatrix4(matrix);
    }
    return this;
  }

  override intersectsSphere(sphere: Sphere): boolean {
    const { half } = this;
    return half && half.beyond.distanceToPoint(sphere.center) > EDGE === half.own ? false : super.intersectsSphere(sphere);
  }
}
