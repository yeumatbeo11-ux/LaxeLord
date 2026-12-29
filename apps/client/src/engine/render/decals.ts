import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, ShaderMaterial } from "three";
import type { HeightFn, Rgb } from "../types.js";

const RING_STEPS = 40;
const MAX_SPOTS = 96;
const SHADOW_TINT: Rgb = { r: 0.03, g: 0.02, b: 0.05 };
const RING_FIRST = 384;

const falloff = (d: number): number => {
  const t = Math.max(0, 1 - d);
  return t * t * (3 - 2 * t);
};

interface Dark {
  x: number;
  y: number;
  radius: number;
  alpha: number;
  first: number;
}

function mergeShadows(list: Dark[]): number[] {
  return list.map((shadow) => {
    let cover = 0;
    for (const other of list) {
      const dx = other.x - shadow.x;
      const dy = other.y - shadow.y;
      if (Math.abs(dx) < other.radius && Math.abs(dy) < other.radius) cover += falloff(Math.hypot(dx, dy) / other.radius);
    }
    return cover > 1.001 ? 1 - (1 - shadow.alpha) ** (1 / cover) : shadow.alpha;
  });
}

export class Decals {
  mesh: Mesh<BufferGeometry, ShaderMaterial>;
  pos = new BufferAttribute(new Float32Array(1398), 3).setUsage(DynamicDrawUsage);
  uv = new BufferAttribute(new Float32Array(1398), 3).setUsage(DynamicDrawUsage);
  color = new BufferAttribute(new Float32Array(1864), 4).setUsage(DynamicDrawUsage);
  shadows = 0;
  dark: Dark[] = [];

  constructor() {
    const geometry = new BufferGeometry();
    const index: number[] = [];
    for (let i = 0; i < RING_STEPS; i++) {
      const v = RING_FIRST + i * 2;
      index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
    for (let i = 0; i < MAX_SPOTS; i++) index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    geometry.setAttribute(`position`, this.pos);
    geometry.setAttribute(`kind`, this.uv);
    geometry.setAttribute(`tint`, this.color);
    geometry.setIndex(index);
    this.mesh = new Mesh(
      geometry,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -4,
        vertexShader: `
        attribute vec3 kind; attribute vec4 tint; varying vec3 vKind; varying vec4 vTint;
        void main() {
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          p.xyz *= 1.0 - min(0.3, 0.25 / max(-p.z, 0.3)); // the drawn ground lies a little above or below the height grid
          gl_Position = projectionMatrix * p; vKind = kind; vTint = tint;
        }`,
        fragmentShader: `
        varying vec3 vKind; varying vec4 vTint;
        void main() {
          float a;
          if (vKind.z < 0.5) { a = max(0.0, 1.0 - length(vKind.xy)); a = a * a * (3.0 - 2.0 * a); }
          else {
            float edge = 1.0 - abs(vKind.y * 2.0 - 1.0);
            float line = smoothstep(0.62, 0.95, vKind.y) * smoothstep(0.0, 0.05, 1.0 - vKind.y);
            float marks = step(0.5, fract(vKind.x * 4.0));
            a = max(line, edge * (0.25 + 0.55 * marks));
          }
          a *= vTint.a; if (a < 0.004) discard;
          gl_FragColor = vec4(vTint.rgb, a);
        }`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 1;
    this.mesh.name = `decals`;
  }

  begin(): void {
    this.shadows = this.dark.length = 0;
    for (let i = 0; i < 82; i++) this.pos.setXYZ(RING_FIRST + i, 0, 0, 0);
  }

  shadow(x: number, y: number, z: number, radius: number, alpha: number, ground: HeightFn): void {
    if (this.shadows < MAX_SPOTS) this.dark.push({ x, y, radius, alpha, first: this.shadows * 4 });
    this.glow(x, y, z, radius, alpha, SHADOW_TINT, ground);
  }

  glow(x: number, y: number, z: number, radius: number, alpha: number, color: Rgb, ground: HeightFn): void {
    if (this.shadows >= MAX_SPOTS) return;
    const first = this.shadows++ * 4;
    for (let i = 0; i < 4; i++) {
      const sx = i === 0 || i === 3 ? -1 : 1;
      const sy = i < 2 ? -1 : 1;
      this.put(first + i, x + sx * radius, y + sy * radius, z, radius, ground);
      this.uv.setXYZ(first + i, sx, sy, 0);
      this.color.setXYZW(first + i, color.r, color.g, color.b, alpha);
    }
  }

  ring(x: number, y: number, z: number, radius: number, turn: number, color: Rgb, ground: HeightFn): void {
    for (let i = 0; i <= RING_STEPS; i++) {
      const a = (i / RING_STEPS) * Math.PI * 2 + turn;
      for (let side = 0; side < 2; side++) {
        const r = radius * (side ? 1 : 0.72);
        const v = RING_FIRST + i * 2 + side;
        this.put(v, x + Math.cos(a) * r, y + Math.sin(a) * r, z, radius, ground);
        this.uv.setXYZ(v, i / RING_STEPS, side, 1);
        this.color.setXYZW(v, color.r, color.g, color.b, 0.95);
      }
    }
  }

  end(): void {
    if (this.dark.length > 1) {
      mergeShadows(this.dark).forEach((alpha, i) => {
        for (let k = 0; k < 4; k++) this.color.setW(this.dark[i]!.first + k, alpha);
      });
    }
    this.mesh.geometry.setDrawRange(0, 240 + this.shadows * 6);
    this.pos.needsUpdate = this.uv.needsUpdate = this.color.needsUpdate = true;
  }

  put(index: number, x: number, y: number, z: number, radius: number, ground: HeightFn): void {
    const height = Math.min(z + radius, Math.max(z - radius, ground(x, y)));
    this.pos.setXYZ(index, x / 25, height / 25, -y / 25);
  }
}
