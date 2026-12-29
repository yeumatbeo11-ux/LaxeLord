import { BufferAttribute, BufferGeometry } from 'three';
import { gunzip } from '../../assets/mesh-pack.js';

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export interface UrnShape {
  [key: string]: unknown;
}
export interface CageShape {
  [key: string]: unknown;
}
export interface WreckShape {
  [key: string]: unknown;
}
export interface PegShape {
  [key: string]: unknown;
}

export interface ThingShapes {
  geometry: Map<string, BufferGeometry>;
  urns: UrnShape[];
  trap: CageShape;
  wreck: WreckShape;
  peg: PegShape;
}

export type ThingPlaces = Record<string, unknown>;

export const CAGE_THROW_MS = 4350;
export const HOIST_MS = 1600;
export const GORDON_THROW = { seq: 13, ms: 1707, rate: 0.625 } as const;
export const CAGE_LIFT = 7.2;

export const clamp = (value: number, min = 0, max = 1): number => Math.min(max, Math.max(min, value));

export const smooth01 = (t: number): number => {
  const x = clamp(t);
  return x * x * (3 - 2 * x);
};

export const hash01 = (a: number, b = 0): number => {
  const n = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return n - Math.floor(n);
};

export function mulQuat(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function rotateByQuat(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const tx = y * v[2] - z * v[1] + w * v[0];
  const ty = z * v[0] - x * v[2] + w * v[1];
  const tz = x * v[1] - y * v[0] + w * v[2];
  return [v[0] + 2 * (y * tz - z * ty), v[1] + 2 * (z * tx - x * tz), v[2] + 2 * (x * ty - y * tx)];
}

export const axisAngle = (axis: Vec3, angle: number): Quat => {
  const length = Math.hypot(...axis) || 1;
  const s = Math.sin(angle / 2) / length;
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
};

export function slerpQuat(a: Quat, b: Quat, t: number): Quat {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const sign = dot < 0 ? -1 : 1;
  dot = Math.min(1, dot * sign);
  const angle = Math.acos(dot);
  const sin = Math.sin(angle);
  const wa = sin < 1e-4 ? 1 - t : Math.sin((1 - t) * angle) / sin;
  const wb = (sin < 1e-4 ? t : Math.sin(t * angle) / sin) * sign;
  const q: Quat = [a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb, a[2] * wa + b[2] * wb, a[3] * wa + b[3] * wb];
  const length = Math.hypot(...q);
  return [q[0] / length, q[1] / length, q[2] / length, q[3] / length];
}

export function quatFromUp(up: Vec3): Quat {
  const length = Math.hypot(...up) || 1;
  const x = up[0] / length;
  const y = up[1] / length;
  const z = up[2] / length;
  if (y > 0.9999) return [1, 0, 0, 0];
  const w = 1 - y;
  const n = Math.hypot(-z, x, w);
  return [-z / n, 0, x / n, w / n];
}

export const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export const shardFlightMs = (index: number): number => (index === 0 ? 260 : 420 + hash01(index, 3) * 260);

export function shardAt(index: number, ms: number, from: Vec3, to: Vec3): Vec3 {
  const flight = shardFlightMs(index);
  const t = clamp(ms / flight);
  const along = 1 - (1 - t) ** 1.5;
  const arc = index === 0 ? 0.05 : 0.25 + hash01(index, 5) * 0.55;
  const [x, , z] = lerp3(from, to, along);
  let y = from[1] + (to[1] - from[1]) * t * t + 4 * arc * t * (1 - t);
  const bounce = (ms - flight) / 170;
  if (index && bounce > 0 && bounce < 1) y = to[1] + 4 * arc * 0.16 * bounce * (1 - bounce);
  return [x, y, z];
}

export function shardTurn(index: number, ms: number, q0: Quat, q1: Quat): Quat {
  const t = clamp(ms / shardFlightMs(index));
  const q = slerpQuat(q0, q1, smooth01(t));
  return t >= 1 || index === 0
    ? q
    : mulQuat(axisAngle([hash01(index, 1) - 0.5, hash01(index, 2) - 0.5, hash01(index, 4) - 0.5], (1 - t) * t * 9), q);
}

export const cageDrop = (hangs: number, ms: number): number => (ms <= 800 ? hangs : hangs * (1 - clamp((ms - 800) / 600) ** 2));

export const sway = (now: number, n: number, nearness: number, still: boolean): number =>
  still ? 0 : (0.012 + 0.05 * nearness) * Math.sin((now / 1e3) * (1.05 + 0.1 * hash01(n)) + n * 1.7) + 4e-3 * Math.sin((now / 1e3) * 2.3 + n);

export const rattle = (ms: number, still: boolean): number =>
  still || ms <= 0 || ms >= 800 ? 0 : Math.sin(ms / 21) * 0.045 * smooth01(ms / 200);

export function sagPoint(from: Vec3, to: Vec3, t: number, sag: number, kinkAt = -1): Vec3 {
  const p = lerp3(from, to, t);
  p[1] -= 4 * sag * t * (1 - t);
  if (kinkAt >= 0) {
    const d = (1 - t - kinkAt) / 0.16;
    const kink = Math.exp(-d * d) * 0.55 * Math.sin(d * 5 + 1.2);
    p[1] += kink;
  }
  return p;
}

export function hangingChain(rib: Vec3, away: [number, number], along: number, ms: number, still: boolean): Vec3 {
  const angle = still ? 0 : Math.cos(ms / 420) * 0.55 * Math.exp(-ms / 1500);
  return [rib[0] + away[0] * Math.sin(angle) * along, rib[1] - Math.cos(angle) * along, rib[2] + away[1] * Math.sin(angle) * along];
}

export function parseThings(buffer: ArrayBuffer): ThingShapes {
  const start = 4 + new DataView(buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, start - 4))) as {
    scale: number;
    arrays: Record<'pos' | 'nrm' | 'uv' | 'index' | 'col', [number, number]>;
    models: Record<string, [number, number, number, number]>;
    urns: UrnShape[];
    trap: CageShape;
    wreck: WreckShape;
    peg: PegShape;
  };
  const { scale, arrays, models } = header;
  const view = <T>(Type: new (buffer: ArrayBuffer, offset: number, length: number) => T, size: number, [offset, bytes]: [number, number]): T =>
    new Type(buffer, start + offset, bytes / size);
  const pos = view(Int16Array, 2, arrays.pos);
  const nrm = view(Int8Array, 1, arrays.nrm);
  const uv = view(Uint16Array, 2, arrays.uv);
  const index = view(Uint16Array, 2, arrays.index);
  const col = view(Uint8Array, 1, arrays.col);
  return {
    geometry: new Map(
      Object.entries(models).map(([name, [first, count, indexFirst, indexCount]]) => {
        const geometry = new BufferGeometry();
        const colors = new Uint8Array(count * 3);
        for (let i = 0; i < count; i++) colors.fill(Math.round((col[first + i]! / 255) ** 2.2 * 255), i * 3, i * 3 + 3);
        geometry.setAttribute('position', new BufferAttribute(Float32Array.from(pos.subarray(first * 3, (first + count) * 3), (v) => v * scale), 3));
        geometry.setAttribute('normal', new BufferAttribute(Float32Array.from(nrm.subarray(first * 3, (first + count) * 3), (v) => v / 127), 3));
        geometry.setAttribute('uv', new BufferAttribute(Float32Array.from(uv.subarray(first * 2, (first + count) * 2), (v) => v / 65535), 2));
        geometry.setAttribute('color', new BufferAttribute(colors, 3, true));
        geometry.setIndex(new BufferAttribute(index.slice(indexFirst, indexFirst + indexCount), 1));
        return [name, geometry] as const;
      }),
    ),
    urns: header.urns,
    trap: header.trap,
    wreck: header.wreck,
    peg: header.peg,
  };
}

export const shardName = (urn: number, breakIndex: number, piece: number): string => `s${urn}${breakIndex}${piece < 10 ? '' : '_'}${piece}`;

export function placeOf(row: number[]): { at: Vec3; q: Quat; size: number } {
  return { at: [row[3]!, row[5]!, -row[4]!], q: [row[7]!, row[8]!, row[9]!, row[10]!], size: row[1]! };
}

export const isLying = (row: number[]): boolean => row[7]! ** 2 + row[9]! ** 2 > 0.25;

export function shardPath(
  row: number[],
  pieces: number[][],
  index: number,
  rotate: (q: Quat, v: Vec3) => Vec3,
  combine: (a: Quat, b: Quat) => Quat,
): { from: Vec3; to: Vec3; q0: Quat; q1: Quat } {
  const { at, q, size } = placeOf(row);
  const piece = pieces[index]!;
  const rest: Quat = [row[11]!, row[12]!, row[13]!, row[14]!];
  const push = 18 + index * 3;
  const before = rotate(q, [piece[0]! * size, piece[1]! * size, piece[2]! * size]);
  const after = rotate(rest, [piece[3]! * size, piece[4]! * size, piece[5]! * size]);
  if (index === 0 && isLying(row)) {
    const from: Vec3 = [at[0] + before[0], at[1] + before[1], at[2] + before[2]];
    return { from, to: [from[0] + row[push]! / 1e3, from[1] + row[push + 2]! / 1e3, from[2] - row[push + 1]! / 1e3], q0: q, q1: q };
  }
  return {
    from: [at[0] + before[0], at[1] + before[1], at[2] + before[2]],
    to: [at[0] + after[0] + row[push]! / 1e3, row[6]! + after[1] + row[push + 2]! / 1e3, at[2] + after[2] - row[push + 1]! / 1e3],
    q0: q,
    q1: combine(rest, [piece[6]!, piece[7]!, piece[8]!, piece[9]!]),
  };
}

export async function loadThings(base: string): Promise<{ shapes: ThingShapes; places: ThingPlaces; picture: ImageBitmap }> {
  const file = async (name: string): Promise<Response> => {
    const response = await fetch(`${base}${name}`);
    if (!response.ok) throw Error(`${name}: ${response.status}`);
    return response;
  };
  const [mesh, places, picture] = await Promise.all([
    file('things.mesh')
      .then((r) => r.arrayBuffer())
      .then(gunzip),
    file('places.json').then((r) => r.json() as Promise<ThingPlaces>),
    file('things.webp')
      .then((r) => r.blob())
      .then((blob) => createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })),
  ]);
  return { shapes: parseThings(mesh), places, picture };
}
