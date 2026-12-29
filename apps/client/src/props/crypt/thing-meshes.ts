import {
  BatchedMesh,
  Color,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  SRGBColorSpace,
  Texture,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import { dressSeam } from '../../app/seam.js';
import { withTorch } from '../../assets/torch.js';

const matrix = new Matrix4();
const position = new Vector3();
const rotation = new Quaternion();
const scale = new Vector3();
const color = new Color();

export class ThingMeshes {
  mesh: BatchedMesh;
  shapes = new Map<string, number>();
  free: number[] = [];
  sheet: Texture;

  constructor(geometry: Map<string, BufferGeometry>, picture: ImageBitmap) {
    this.sheet = new Texture(picture);
    this.sheet.colorSpace = SRGBColorSpace;
    this.sheet.flipY = false;
    this.sheet.generateMipmaps = true;
    this.sheet.minFilter = LinearMipmapLinearFilter;
    this.sheet.magFilter = LinearFilter;
    this.sheet.anisotropy = 4;
    this.sheet.needsUpdate = true;
    const material = withTorch(new MeshBasicMaterial({ map: this.sheet, vertexColors: true, alphaTest: 0.4, side: 2 }));
    material.name = 'crypt-things';
    dressSeam.patch?.lit(material, 'prop', false);
    let vertices = 0;
    let indices = 0;
    for (const shape of geometry.values()) {
      vertices += shape.getAttribute('position').count;
      indices += shape.index!.count;
    }
    this.mesh = new BatchedMesh(256, vertices, indices, material);
    this.mesh.name = 'crypt-things';
    this.mesh.sortObjects = false;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    for (const [name, shape] of geometry) {
      this.shapes.set(name, this.mesh.addGeometry(shape));
      shape.dispose();
    }
    const first = this.mesh.addInstance(0);
    this.mesh.setColorAt(first, color.setRGB(1, 1, 1));
    this.give(first);
  }

  take(name: string): number {
    const shape = this.shapes.get(name)!;
    const reused = this.free.pop();
    if (reused === undefined) {
      if (this.mesh.instanceCount >= this.mesh.maxInstanceCount) this.mesh.setInstanceCount(this.mesh.maxInstanceCount * 2);
      return this.mesh.addInstance(shape);
    }
    this.mesh.setGeometryIdAt(reused, shape);
    this.mesh.setVisibleAt(reused, true);
    return reused;
  }

  give(instance: number): void {
    this.mesh.setVisibleAt(instance, false);
    this.free.push(instance);
  }

  put(instance: number, at: ArrayLike<number>, q: ArrayLike<number>, size = 1, height = size, squash = 1): void {
    matrix.compose(position.set(at[0]!, at[1]!, at[2]!), rotation.set(q[0]!, q[1]!, q[2]!, q[3]!), scale.set(size, height, size));
    if (squash !== 1) for (const i of [1, 5, 9]) matrix.elements[i]! *= squash;
    this.mesh.setMatrixAt(instance, matrix);
  }

  light(instance: number, r: number, g: number, b: number): void {
    this.mesh.setColorAt(instance, color.setRGB(r ** 2.2, g ** 2.2, b ** 2.2));
  }

  get used(): number {
    return this.mesh.instanceCount - this.free.length;
  }

  dispose(): void {
    this.mesh.dispose();
    (this.mesh.material as Material).dispose();
    (this.sheet.image as { close?: () => void }).close?.();
    this.sheet.dispose();
  }
}
