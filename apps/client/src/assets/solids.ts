import type { Solids, Vec3 } from "../engine/types.js";

const HEADER = 24;
const BRICK = 8;
const BRICK_BYTES = 64;

export async function readSolids(bytes: BlobPart): Promise<VoxelSolids> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new VoxelSolids(await new Response(stream).arrayBuffer());
}

export class VoxelSolids implements Solids {
  nx: number;
  ny: number;
  nz: number;
  size: number;
  bottom: number;
  lowest: Uint16Array;
  places: Uint16Array;
  bits: Uint8Array;

  constructor(buffer: ArrayBuffer) {
    const view = new DataView(buffer);
    if (view.getUint16(0, true) !== 1) throw Error(`solids version ${view.getUint16(0, true)} is not known`);
    [this.nx, this.ny, this.nz] = [view.getUint16(2, true), view.getUint16(4, true), view.getUint16(6, true)];
    this.size = view.getFloat32(8, true);
    this.bottom = view.getFloat32(12, true);
    const columns = this.nx * this.ny;
    const placesAt = HEADER + columns * 2;
    const bitsAt = placesAt + columns * this.nz * 2;
    this.lowest = new Uint16Array(buffer, HEADER, columns);
    this.places = new Uint16Array(buffer, placesAt, columns * this.nz);
    this.bits = new Uint8Array(buffer, bitsAt, view.getUint32(16, true) * BRICK_BYTES);
  }

  clear(from: Vec3, to: Vec3): number {
    const size = this.size;
    const x0 = from.x / size;
    const y0 = from.y / size;
    const z0 = (from.z - this.bottom) / size;
    const dx = to.x / size - x0;
    const dy = to.y / size - y0;
    const dz = (to.z - this.bottom) / size - z0;
    let x = Math.floor(x0);
    let y = Math.floor(y0);
    let z = Math.floor(z0);
    const sx = Math.sign(dx);
    const sy = Math.sign(dy);
    const sz = Math.sign(dz);
    const stepX = Math.abs(1 / dx);
    const stepY = Math.abs(1 / dy);
    const stepZ = Math.abs(1 / dz);
    let nextX = sx ? (x + +(sx > 0) - x0) / dx : Infinity;
    let nextY = sy ? (y + +(sy > 0) - y0) / dy : Infinity;
    let nextZ = sz ? (z + +(sz > 0) - z0) / dz : Infinity;
    let inside = this.at(x, y, z);
    for (;;) {
      let t: number;
      if (nextX <= nextY && nextX <= nextZ) {
        t = nextX;
        nextX += stepX;
        x += sx;
      } else if (nextY <= nextZ) {
        t = nextY;
        nextY += stepY;
        y += sy;
      } else {
        t = nextZ;
        nextZ += stepZ;
        z += sz;
      }
      if (!(t < 1)) return 1;
      const solid = this.at(x, y, z);
      if (solid && !inside) return t;
      inside &&= solid;
    }
  }

  at(x: number, y: number, z: number): boolean {
    const bx = x >> 3;
    const by = y >> 3;
    if (x < 0 || y < 0 || z < 0 || bx >= this.nx || by >= this.ny) return false;
    const column = by * this.nx + bx;
    const level = (z >> 3) - this.lowest[column]!;
    if (level < 0 || level >= this.nz) return false;
    const place = this.places[level * this.nx * this.ny + column]!;
    return place > 0 && ((this.bits[(place - 1) * BRICK_BYTES + (z % BRICK) * BRICK + (y % BRICK)]! >> x % BRICK) & 1) == 1;
  }
}
