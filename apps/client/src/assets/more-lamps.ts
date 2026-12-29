import type { Places } from "./batches.js";

type Triple = [number, number, number];

interface ExtraLamps {
  node: string;
  like: Record<"z" | "x", Triple>;
  posts: { at: Triple; arms: "z" | "x" }[];
  lanterns: Triple[];
  lit: number;
}

const EXTRA: Record<number, ExtraLamps> = {
  40006: {
    node: "o32350415",
    like: { z: [97.32, 7, -267.26], x: [269.51, 7.22, -453.01] },
    posts: [
      { at: [338.4, 7.18, -445], arms: "z" },
      { at: [338.5, 7.18, -455.3], arms: "z" },
      { at: [374.8, 7.18, -445.4], arms: "z" },
      { at: [375, 7.18, -454.2], arms: "z" },
      { at: [357, 7.2, -420.4], arms: "x" },
      { at: [357, 7.2, -479.2], arms: "x" },
      { at: [312.5, 7.22, -453.01], arms: "x" },
      { at: [297.5, 7.22, -453.01], arms: "x" },
    ],
    lanterns: [
      [354.33, 4.4, -447.05], [359.58, 4.4, -447], [354.38, 4.4, -452.62], [359.63, 4.4, -452.59], [347.82, 4.4, -447.05],
      [347.87, 4.4, -452.62], [340.82, 4.4, -447.17], [340.87, 4.4, -452.75], [366.54, 4.4, -447], [366.59, 4.4, -452.59],
      [373.07, 4.4, -446.89], [373.12, 4.4, -452.47], [354.23, 4.56, -438.92], [359.47, 4.56, -438.89], [354.23, 4.56, -431.13],
      [359.47, 4.56, -431.1], [354.13, 4.52, -423.59], [359.37, 4.52, -423.55], [354.48, 4.4, -460.3], [359.73, 4.4, -460.26],
      [354.48, 4.4, -468.09], [359.73, 4.4, -468.05], [354.59, 4.4, -476.37], [359.83, 4.4, -476.34],
    ],
    lit: 4,
  },
};

const ARM_TURN = { z: 0, x: Math.PI / 2 };
const LANTERN_SCALE = 0.3;

export function morePostPlaces(mapId: number, node: string, places: Places): Places {
  const extra = EXTRA[mapId];
  if (extra?.node !== node || !places.count) return places;
  const count = places.count + extra.posts.length;
  const spheres = new Float32Array(count * 4);
  const matrices = new Float32Array(count * 16);
  spheres.set(places.spheres);
  matrices.set(places.matrices);
  extra.posts.forEach(({ at, arms }, i) => {
    const slot = places.count + i;
    const cos = Math.cos(ARM_TURN[arms]);
    const sin = Math.sin(ARM_TURN[arms]);
    matrices.set([cos, 0, -sin, 0, 0, 1, 0, 0, sin, 0, cos, 0, ...at, 1], slot * 16);
    spheres.set([...at, places.spheres[3]!], slot * 4);
  });
  return { count, spheres, matrices };
}

export interface MapFxPack {
  instances: number;
  vertices: number;
  low?: { from: number; lit: number };
  inst: Float32Array;
  group: Float32Array;
  pos: Float32Array;
  uv: Float32Array;
  col: Uint8Array;
  of: Uint16Array;
  index: Uint32Array;
}

export function moreLamps<P extends MapFxPack>(mapId: number, pack: P): P {
  const extra = EXTRA[mapId];
  if (!extra) return pack;
  const inst = [...pack.inst];
  const group = [...pack.group];
  const pos = [...pack.pos];
  const uv = [...pack.uv];
  const col = [...pack.col];
  const of = [...pack.of];
  const index = [...pack.index];
  let instances = pack.instances;
  let vertices = pack.vertices;
  const copy = (source: number, at: number[], scale: number) => {
    const first = pack.group[source * 3]!;
    const length = pack.group[source * 3 + 1]!;
    const remap = new Map<number, number>();
    group.push(index.length, length, pack.group[source * 3 + 2]! * scale);
    for (let i = first; i < first + length; i++) {
      const old = pack.index[i]!;
      let fresh = remap.get(old);
      if (fresh === undefined) {
        remap.set(old, (fresh = vertices++));
        for (let k = 0; k < 3; k++) pos.push(pack.pos[old * 3 + k]! * scale);
        uv.push(pack.uv[old * 2]!, pack.uv[old * 2 + 1]!);
        of.push(instances);
        for (let k = 0; k < 4; k++) col.push(pack.col[old * 4 + k]!);
      }
      index.push(fresh);
    }
    inst.push(...at, ...pack.inst.subarray(source * 40 + 3, (source + 1) * 40));
    instances++;
  };
  const near = (spot: Triple) =>
    Array.from({ length: pack.instances }, (_, i) => i).filter(
      (i) => Math.hypot(pack.inst[i * 40]! - spot[0], pack.inst[i * 40 + 2]! - spot[2]) < 1.8 && Math.abs(pack.inst[i * 40 + 1]! - spot[1]) < 4,
    );
  for (const { at, arms } of extra.posts) {
    const like = extra.like[arms];
    for (const source of near(like)) copy(source, [0, 1, 2].map((k) => pack.inst[source * 40 + k]! - like[k as 0 | 1 | 2] + at[k as 0 | 1 | 2]), 1);
  }
  const low = { from: instances, lit: instances + extra.lit };
  const lantern = near(extra.like.z)[0];
  if (lantern !== undefined) for (const at of extra.lanterns) copy(lantern, at, LANTERN_SCALE);
  return {
    ...pack,
    instances,
    vertices,
    low,
    inst: new Float32Array(inst),
    group: new Float32Array(group),
    pos: new Float32Array(pos),
    uv: new Float32Array(uv),
    col: new Uint8Array(col),
    of: new Uint16Array(of),
    index: new Uint32Array(index),
  };
}
