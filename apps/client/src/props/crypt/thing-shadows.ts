import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
} from 'three';

function shadowTexture(): DataTexture {
  const data = new Uint8Array(32768);
  const smoothstep = (x: number, a: number, b: number): number => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  for (let row = 0; row < 64; row++) {
    for (let col = 0; col < 128; col++) {
      const u = (((col % 64) + 0.5) / 64) * 2 - 1;
      const v = ((row + 0.5) / 64) * 2 - 1;
      const round = Math.hypot(u, v);
      const square = Math.max(Math.abs(u), Math.abs(v));
      const bars = Math.max(
        0.55,
        Math.abs(Math.sin((u + 1) * Math.PI * 2.5)) ** 4,
        Math.abs(Math.sin((v + 1) * Math.PI * 2.5)) ** 4,
        smoothstep(square, 0.5, 0.62),
      );
      data[(row * 64 * 2 + col) * 4 + 3] = 255 * (col < 64 ? 1 - smoothstep(round, 0.25, 0.98) : (1 - smoothstep(square, 0.7, 0.98)) * bars);
    }
  }
  const texture = new DataTexture(data, 128, 64);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

const ALPHA_FIX = `#include <colorspace_fragment>
if (linearToOutputTexel(vec4(.5)).r < .6) gl_FragColor.a = 1. - pow(1. - gl_FragColor.a, 2.2);`;

export interface ShadowPatch {
  first: number;
  count: number;
  base: Float32Array;
}

export class ThingShadows {
  mesh: Mesh<BufferGeometry, MeshBasicMaterial>;
  pos: number[] = [];
  uv: number[] = [];
  index: number[] = [];
  place!: BufferAttribute;
  dark!: BufferAttribute;

  constructor() {
    this.mesh = new Mesh(
      new BufferGeometry(),
      new MeshBasicMaterial({
        color: '#000000',
        map: shadowTexture(),
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        side: 2,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -4,
      }),
    );
    this.mesh.material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <colorspace_fragment>', ALPHA_FIX);
    };
    this.mesh.material.customProgramCacheKey = () => 'crypt-things-shadows';
    this.mesh.name = 'crypt-things-shadows';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
  }

  add(x: number, z: number, half: number, heights: ArrayLike<number>, square: boolean): ShadowPatch {
    const side = Math.round(Math.sqrt(heights.length));
    const first = this.pos.length / 3;
    for (let row = 0; row < side; row++) {
      for (let col = 0; col < side; col++) {
        const u = col / (side - 1);
        const v = row / (side - 1);
        this.pos.push(x + (u * 2 - 1) * half, heights[row * side + col]! + 0.03, z - (v * 2 - 1) * half);
        this.uv.push((square ? 0.5 : 0) + 4e-3 + u * 0.492, v);
        if (col && row) {
          const i = first + row * side + col;
          this.index.push(i - side - 1, i - side, i, i - side - 1, i, i - 1);
        }
      }
    }
    return { first, count: side * side, base: Float32Array.from(this.pos.slice(first * 3)) };
  }

  lay(patch: ShadowPatch, [x, z]: [number, number], turn: number, [halfX, halfZ]: [number, number], heights: ArrayLike<number>): void {
    const side = Math.round(Math.sqrt(patch.count));
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    for (let row = 0; row < side; row++) {
      for (let col = 0; col < side; col++) {
        const u = ((col / (side - 1)) * 2 - 1) * halfX;
        const v = ((row / (side - 1)) * 2 - 1) * halfZ;
        patch.base.set([x + u * cos - v * sin, heights[row * side + col]! + 0.03, z - u * sin - v * cos], (row * side + col) * 3);
      }
    }
    (this.place.array as Float32Array).set(patch.base, patch.first * 3);
    this.place.needsUpdate = true;
  }

  close(): void {
    const geometry = this.mesh.geometry;
    const count = this.pos.length / 3;
    const dark = new Uint8Array(count * 4);
    geometry.setAttribute('position', (this.place = new BufferAttribute(Float32Array.from(this.pos), 3)));
    geometry.setAttribute('uv', new BufferAttribute(Float32Array.from(this.uv), 2));
    geometry.setAttribute('color', (this.dark = new BufferAttribute(dark, 4, true)));
    geometry.setIndex(this.index);
  }

  set(patch: ShadowPatch, darkness: number, dx = 0, dz = 0): void {
    const alpha = Math.round(Math.min(1, Math.max(0, darkness)) * 255);
    const dark = this.dark.array as Uint8Array;
    if (dark[patch.first * 4 + 3] !== alpha) {
      for (let i = 0; i < patch.count; i++) dark[(patch.first + i) * 4 + 3] = alpha;
      this.dark.needsUpdate = true;
    }
    const place = this.place.array as Float32Array;
    if (place[patch.first * 3] !== Math.fround(patch.base[0]! + dx) || place[patch.first * 3 + 2] !== Math.fround(patch.base[2]! + dz)) {
      for (let i = 0; i < patch.count; i++) {
        place[(patch.first + i) * 3] = patch.base[i * 3]! + dx;
        place[(patch.first + i) * 3 + 2] = patch.base[i * 3 + 2]! + dz;
      }
      this.place.needsUpdate = true;
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.map?.dispose();
    this.mesh.material.dispose();
  }
}
