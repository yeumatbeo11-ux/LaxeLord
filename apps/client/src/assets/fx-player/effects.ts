import { toKeys } from "./keys.js";

interface RawLayer {
  t: number;
  w?: number;
  x?: number[];
  k?: (number[] | undefined)[];
  f?: number[];
  u?: number;
  mul?: number;
}

export interface RawSurface {
  t?: RawLayer;
  t2?: RawLayer;
  t3?: RawLayer;
  g?: RawLayer;
  b?: number;
  one?: boolean;
  c: number[];
  a: number;
  ak?: number[];
  ck?: number[];
}

export interface RawMesh extends RawSurface {
  v: number[];
  i: number[];
  uv?: number[];
  uv2?: number[];
  uv3?: number[];
  uv4?: number[];
  vc?: number[];
  n?: number;
  bb?: number;
  mo?: [number | number[], number[]][];
}

export interface RawEmitter {
  n: number;
  o: number;
  w?: number;
  max: number;
  sp: [number, number];
  ang: [number, number, number, number];
  r: [number, number];
  l: [number, number];
  box?: number[];
  dim?: number[];
  k?: string;
  axis?: [number, number, number];
  bk?: number[];
  b0?: number;
  vk?: number[];
  spk?: number[];
  rk?: number[];
  lk?: number[];
  gf?: [number, number];
  rot?: number[];
  gr?: [number, number, number];
  gp?: [number, number?, number?];
  gk?: number[];
  fl?: [number, number];
  ck?: number[];
  c?: number[];
  mat?: RawSurface;
  ms?: RawMesh[];
}

export interface RawEffect {
  g: { at: string; mo: number }[];
  dur: number;
  loop: boolean;
  flash?: number[];
  n: { p: number; g: number; t: number[]; q: number[]; s: number; b?: number; tk?: number[]; qk?: number[]; sk?: number[] }[];
  m: RawMesh[];
  p: RawEmitter[];
}

export interface FxLayer {
  tex: number;
  wrap: number | undefined;
  xf: Float32Array | null;
  keys: (Float32Array | null)[] | null;
  flip: Float32Array | null;
}

export interface FxSurface {
  color: Float32Array;
  alpha: number;
  alphaKeys: Float32Array | null;
  colorKeys: Float32Array | null;
  a: FxLayer | null;
  b: FxLayer | null;
  c: FxLayer | null;
  glow: FxLayer | null;
  flags: number;
}

export interface Morph {
  delta: Float32Array;
  keys: Float32Array | null;
  weight: number;
}

export interface FxMesh {
  surface: FxSurface;
  pos: Float32Array;
  index: Uint16Array;
  uv: Float32Array;
  uv2: Float32Array;
  uv3: Float32Array;
  uv4: Float32Array;
  colors: Float32Array | null;
  node: number;
  faceCamera: boolean;
  morphs: Morph[] | null;
}

export interface Pull {
  along: [number, number, number] | null;
  node: number;
  strength: number;
  keys: Float32Array | null;
  decay: number;
}

export interface Floor {
  node: number;
  bounce: number;
}

export interface FxEmitter {
  node: number;
  object: number;
  world: boolean;
  max: number;
  speed: [number, number];
  angles: [number, number, number, number];
  radius: [number, number];
  life: [number, number];
  box: Float32Array | null;
  axis: [number, number, number] | null;
  round: boolean;
  birth: Float32Array | null;
  birthConst: number;
  visible: Float32Array | null;
  speedKeys: Float32Array | null;
  radiusKeys: Float32Array | null;
  lifeKeys: Float32Array | null;
  grow: number;
  fade: number;
  spin: number[] | null;
  pull: Pull | null;
  floor: Floor | null;
  colorKeys: Float32Array | null;
  color: Float32Array | null;
  surface: FxSurface | null;
  meshes: FxMesh[];
}

export interface FxNode {
  parent: number;
  group: number;
  t: Float32Array;
  q: Float32Array;
  s: number;
  billboard: number;
  tk: Float32Array | null;
  qk: Float32Array | null;
  sk: Float32Array | null;
}

export interface EffectDef {
  id: number;
  groups: { anchor: string; move: number }[];
  duration: number;
  loop: boolean;
  flash: Float32Array | null;
  nodes: FxNode[];
  meshes: FxMesh[];
  emitters: FxEmitter[];
}

const floats = (values: number[]): Float32Array => Float32Array.from(values);

function readLayer(raw: RawLayer | undefined): FxLayer | null {
  if (!raw) return null;
  const keys = raw.k ? [0, 1, 2, 3, 4].map((i) => toKeys(raw.k![i])) : null;
  return { tex: raw.t, wrap: raw.w, xf: raw.x ? floats(raw.x) : null, keys, flip: raw.f ? floats(raw.f) : null };
}

const wrapBits = (layer: FxLayer | null): number => (layer ? (layer.wrap === 3 ? 3 : layer.wrap === 2 ? 1 : layer.wrap === 1 ? 2 : 0) : 0);

function readSurface(raw: RawSurface): FxSurface {
  const a = readLayer(raw.t);
  const b = readLayer(raw.t2);
  const c = readLayer(raw.t3);
  const glow = readLayer(raw.g);
  const flags =
    +(raw.b === 1) |
    (raw.b === 0 || raw.one ? 2 : 0) |
    (raw.t2?.mul === 2 || raw.t3?.mul === 2 ? 4 : 0) |
    (wrapBits(a) << 3) |
    (wrapBits(b) << 5) |
    (c ? 128 : 0) |
    (glow ? 256 : 0) |
    (wrapBits(c) << 9) |
    (wrapBits(glow) << 11);
  return { color: floats(raw.c), alpha: raw.a, alphaKeys: toKeys(raw.ak), colorKeys: toKeys(raw.ck), a, b, c, glow, flags };
}

function readMesh(raw: RawMesh): FxMesh {
  const length = (raw.v.length / 3) * 2;
  const uv = raw.uv ? floats(raw.uv) : new Float32Array(length);
  const uv2 = raw.uv2 ? floats(raw.uv2) : new Float32Array(length);
  const layerUv = (layer: RawLayer | undefined, own: number[] | undefined) => (layer?.u === 2 ? uv2 : own ? floats(own) : uv);
  return {
    surface: readSurface(raw),
    pos: floats(raw.v),
    index: Uint16Array.from(raw.i),
    uv,
    uv2,
    uv3: layerUv(raw.t3, raw.uv3),
    uv4: layerUv(raw.g, raw.uv4),
    colors: raw.vc ? floats(raw.vc) : null,
    node: raw.n ?? -1,
    faceCamera: raw.bb === 1,
    morphs: raw.mo
      ? raw.mo.map(([weight, delta]) => ({ delta: floats(delta), keys: typeof weight == "number" ? null : toKeys(weight), weight: typeof weight == "number" ? weight : 0 }))
      : null,
  };
}

function readBox(raw: RawEmitter): Float32Array | null {
  if (raw.box) return floats(raw.box);
  const dim = raw.dim;
  if (!dim || !dim.some((value) => value > 0)) return null;
  const [x, y, z] = raw.k === "Box" ? [dim[0]! / 2, dim[1]! / 2, dim[2]! / 2] : [dim[0]!, dim[0]!, dim[1] === undefined ? dim[0]! : dim[1] / 2];
  return floats([-x, -y, -z, x, y, z]);
}

function readPull(raw: RawEmitter): Pull | null {
  return !raw.gr && !raw.gp ? null : { along: raw.gr ?? null, node: raw.gp?.[0] ?? -1, strength: raw.gp?.[1] ?? 1, keys: toKeys(raw.gk), decay: raw.gp?.[2] ?? 0 };
}

function readEmitter(raw: RawEmitter): FxEmitter {
  return {
    node: raw.n,
    object: raw.o,
    world: raw.w === 1,
    max: raw.max,
    speed: raw.sp,
    angles: raw.ang,
    radius: raw.r,
    life: raw.l,
    box: readBox(raw),
    axis: raw.axis ?? null,
    round: raw.k === "Sphere" || raw.k === "Cylinder",
    birth: toKeys(raw.bk),
    birthConst: raw.b0 ?? 0,
    visible: toKeys(raw.vk),
    speedKeys: toKeys(raw.spk),
    radiusKeys: toKeys(raw.rk),
    lifeKeys: toKeys(raw.lk),
    grow: raw.gf?.[0] ?? 0,
    fade: raw.gf?.[1] ?? 0,
    spin: raw.rot ?? null,
    pull: readPull(raw),
    floor: raw.fl ? { node: raw.fl[0], bounce: raw.fl[1] } : null,
    colorKeys: toKeys(raw.ck),
    color: raw.c ? floats(raw.c) : null,
    surface: raw.mat ? readSurface(raw.mat) : null,
    meshes: (raw.ms ?? []).map(readMesh),
  };
}

export function readEffects(json: { effects: Record<string, RawEffect> }): Map<number, EffectDef> {
  const effects = new Map<number, EffectDef>();
  for (const [id, raw] of Object.entries(json.effects)) {
    if (!(raw.m.length || raw.p.length)) continue;
    effects.set(Number(id), {
      id: Number(id),
      groups: raw.g.map((group) => ({ anchor: group.at, move: group.mo })),
      duration: raw.dur,
      loop: raw.loop,
      flash: toKeys(raw.flash),
      nodes: raw.n.map((node) => ({
        parent: node.p,
        group: node.g,
        t: floats(node.t),
        q: floats(node.q),
        s: node.s,
        billboard: node.b ?? 0,
        tk: toKeys(node.tk),
        qk: toKeys(node.qk),
        sk: toKeys(node.sk),
      })),
      meshes: raw.m.map(readMesh),
      emitters: raw.p.map(readEmitter),
    });
  }
  return effects;
}
