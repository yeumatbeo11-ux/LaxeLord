import { TextureLoader, type Object3D, type Texture } from 'three';
import { applyPull, bounceOnFloor, morphPositions, preparePull, uvTransform } from '../assets/fx-player/motion.js';
import { sampleKeys } from '../assets/fx-player/keys.js';
import { FxBatch } from '../assets/fx-player/batch.js';
import { readEffects } from '../assets/fx-player/effects.js';
import { FxPlayer } from '../assets/fx-player/player.js';
import type { FxEmitter, FxLayer, FxMesh, FxSurface } from '../assets/fx-player/effects.js';
import type { FxView } from '../assets/fx-player/player.js';
import type { EffectDef, FxAnchor, FxRun } from './fx.js';

export interface FxBudget {
  vertices: number;
  particles: number;
  density: number;
  instances?: number;
}

type Layer = FxLayer;
type Surface = FxSurface;
type MeshDef = FxMesh;
type EmitterDef = FxEmitter;

const STRIDE = 14;
const MORE_STRIDE = 6;
const MAX_NODES = 96;
const MAX_EMITTERS = 32;

const TIME = 0;
const X = 1;
const Y = 2;
const Z = 3;
const R = 4;
const G = 5;
const B = 6;
const ALPHA = 7;
const SIZE = 8;
const ANGLE = 9;
const reg = new Float64Array(10);
const key = new Float32Array(4);
const tint = new Float32Array(4);
const uvA = new Float32Array(6);
const uvB = new Float32Array(6);
const uvC = new Float32Array(6);
const uvD = new Float32Array(6);
const NO_KEYS = null;

type Batch = FxBatch;

class PackPlayer extends FxPlayer {
  override drawMesh(mesh: MeshDef, node: number, time: number, fade: number, view: FxView): void {
    if (node >= MAX_NODES) return;
    reg[TIME] = time;
    setSurface(mesh.surface);
    const alpha = reg[ALPHA]! * fade;
    const at = node * 3;
    if (alpha <= 4e-3) return;
    reg[ALPHA] = alpha;
    reg[X] = this.t[at]!;
    reg[Y] = this.t[at + 1]!;
    reg[Z] = this.t[at + 2]!;
    if (mesh.faceCamera) {
      reg[SIZE] = this.sc[node]!;
      faceBasis(this.rm, view);
      writeMesh(this.batch, mesh, this.rm, 0);
    } else writeMesh(this.batch, mesh, this.m, node * 9);
  }

  override emitter(
    run: FxRun,
    emitter: EmitterDef,
    index: number,
    time: number,
    dt: number,
    fade: number,
    view: FxView,
  ): void {
    if (index >= MAX_EMITTERS || emitter.node >= MAX_NODES) return;
    reg[TIME] = time;
    if (run.stopping < 0 && keyed(emitter.visible, 1) > 0.5) {
      for (run.due[index]! += Math.max(0, keyed(emitter.birth, emitter.birthConst)) * dt * this.density; run.due[index]! >= 1; ) {
        run.due[index]!--;
        if (run.count[index]! < emitter.max && this.free >= 0) this.emit(run, emitter, index, time);
      }
    }
    if (run.head[index]! < 0) return;
    const { m, t, px, pv, age, life } = this;
    const mi = emitter.node * 9;
    const ti = emitter.node * 3;
    const local = !emitter.world;
    const scale = local ? this.sc[emitter.node]! : 1;
    const surface = emitter.surface;
    let alpha = fade;
    let red = 1;
    let green = 1;
    let blue = 1;
    if (surface) {
      setSurface(surface);
      alpha *= reg[ALPHA]!;
      red = reg[R]!;
      green = reg[G]!;
      blue = reg[B]!;
    }
    if (emitter.pull || emitter.floor) preparePull(emitter.pull, emitter.floor, time, t, m, local ? emitter.node : -1);
    let previous = -1;
    for (let p = run.head[index]!; p >= 0; ) {
      const next = this.next[p]!;
      const at = p * 3;
      const span = life[p]!;
      const old = age[p]! + dt;
      age[p] = old;
      if (old >= span) {
        if (previous < 0) run.head[index] = next;
        else this.next[previous] = next;
        this.drop(p);
        run.count[index]!--;
        p = next;
        continue;
      }
      if (emitter.pull) applyPull(emitter.pull, px, pv, at, dt);
      px[at]! += pv[at]! * dt;
      px[at + 1]! += pv[at + 1]! * dt;
      px[at + 2]! += pv[at + 2]! * dt;
      if (emitter.floor) bounceOnFloor(emitter.floor, px, pv, at, dt);
      const x = px[at]!;
      const y = px[at + 1]!;
      const z = px[at + 2]!;
      if (local) {
        reg[X] = t[ti]! + m[mi]! * x + m[mi + 1]! * y + m[mi + 2]! * z;
        reg[Y] = t[ti + 1]! + m[mi + 3]! * x + m[mi + 4]! * y + m[mi + 5]! * z;
        reg[Z] = t[ti + 2]! + m[mi + 6]! * x + m[mi + 7]! * y + m[mi + 8]! * z;
      } else {
        reg[X] = x;
        reg[Y] = y;
        reg[Z] = z;
      }
      let size = this.radius[p]! * scale;
      if (emitter.grow > 0 && old < emitter.grow) size *= old / emitter.grow;
      if (emitter.fade > 0 && span - old < emitter.fade) size *= (span - old) / emitter.fade;
      reg[SIZE] = size;
      reg[ANGLE] = this.angle[p]! + this.spin[p]! * old;
      if (emitter.colorKeys) sampleKeys(emitter.colorKeys, old / span, tint);
      else if (emitter.color) tint.set(emitter.color);
      else tint.fill(1);
      if (emitter.meshes.length) {
        let axisReady = false;
        reg[TIME] = old;
        for (let i = 0; i < emitter.meshes.length; i++) {
          const mesh = emitter.meshes[i]!;
          setSurface(mesh.surface);
          reg[R]! *= tint[0]!;
          reg[G]! *= tint[1]!;
          reg[B]! *= tint[2]!;
          reg[ALPHA]! *= fade * tint[3]!;
          if (reg[ALPHA]! <= 4e-3) continue;
          if (mesh.faceCamera) {
            faceBasis(this.rm, view);
            axisReady = false;
          } else if (!axisReady) {
            spinBasis(this.rm, this.axis, at);
            axisReady = true;
          }
          writeMesh(this.batch, mesh, this.rm, 0);
        }
      } else if (surface && alpha * tint[3]! > 4e-3) {
        reg[R] = red * tint[0]!;
        reg[G] = green * tint[1]!;
        reg[B] = blue * tint[2]!;
        reg[ALPHA] = alpha * tint[3]!;
        writeQuad(this.batch, surface, view);
      }
      previous = p;
      p = next;
    }
  }
}

function keyed(keys: Float32Array | null, fallback: number): number {
  if (!keys) return fallback;
  sampleKeys(keys, reg[TIME]!, key);
  return key[0]!;
}

function setSurface(surface: Surface): void {
  if (surface.colorKeys) {
    sampleKeys(surface.colorKeys, reg[TIME]!, key);
    reg[R] = clamp01(key[0]!);
    reg[G] = clamp01(key[1]!);
    reg[B] = clamp01(key[2]!);
  } else {
    reg[R] = surface.color[0]!;
    reg[G] = surface.color[1]!;
    reg[B] = surface.color[2]!;
  }
  reg[ALPHA] = clamp01(keyed(surface.alphaKeys, surface.alpha));
}

const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value);

function faceBasis(out: Float32Array, view: FxView): void {
  const size = reg[SIZE]!;
  for (let i = 0; i < 3; i++) {
    out[i * 3] = view.right[i]! * size;
    out[i * 3 + 1] = view.up[i]! * size;
    out[i * 3 + 2] = view.back[i]! * size;
  }
}

function spinBasis(out: Float32Array, axes: Float32Array, at: number): void {
  const size = reg[SIZE]!;
  const x = axes[at]!;
  const y = axes[at + 1]!;
  const z = axes[at + 2]!;
  const c = Math.cos(reg[ANGLE]!);
  const s = Math.sin(reg[ANGLE]!);
  const k = 1 - c;
  out[0] = (c + x * x * k) * size;
  out[1] = (x * y * k - z * s) * size;
  out[2] = (x * z * k + y * s) * size;
  out[3] = (y * x * k + z * s) * size;
  out[4] = (c + y * y * k) * size;
  out[5] = (y * z * k - x * s) * size;
  out[6] = (z * x * k - y * s) * size;
  out[7] = (z * y * k + x * s) * size;
  out[8] = (c + z * z * k) * size;
}

function layerMatrix(layer: Layer | null, out: Float32Array): void {
  out[0] = 1;
  out[1] = 0;
  out[2] = 0;
  out[3] = 1;
  out[4] = 0;
  out[5] = 0;
  const xf = layer?.xf;
  if (!xf) return;
  const keys = layer.keys;
  uvTransform(
    out,
    keyed(keys?.[0] ?? NO_KEYS, xf[0]!),
    keyed(keys?.[1] ?? NO_KEYS, xf[1]!),
    keyed(keys?.[3] ?? NO_KEYS, xf[2]!),
    keyed(keys?.[4] ?? NO_KEYS, xf[3]!),
    keyed(keys?.[2] ?? NO_KEYS, xf[4]!),
    xf[5]!,
    xf[6]!,
  );
}

function layerTexture(layer: Layer | null): number {
  const flip = layer?.flip;
  if (!layer) return 0;
  return flip ? flip[1 + (Math.floor((reg[TIME]! / flip[0]!) * (flip.length - 1)) % (flip.length - 1))]! : layer.tex;
}

function writeMesh(batch: Batch, mesh: MeshDef, rot: Float32Array, at: number): void {
  const count = mesh.pos.length / 3;
  const surface = mesh.surface;
  if (!batch.room(count, mesh.index.length)) return;
  layerMatrix(surface.a, uvA);
  layerMatrix(surface.b, uvB);
  const texA = layerTexture(surface.a);
  const texB = layerTexture(surface.b);
  const first = batch.vertices;
  const pos = mesh.morphs ? morphPositions(mesh.pos, mesh.morphs, reg[TIME]!) : mesh.pos;
  const colors = mesh.colors;
  const data = batch.data;
  const x0 = reg[X]!;
  const y0 = reg[Y]!;
  const z0 = reg[Z]!;
  const red = reg[R]!;
  const green = reg[G]!;
  const blue = reg[B]!;
  const alpha = reg[ALPHA]!;
  let w = first * STRIDE;
  for (let v = 0; v < count; v++) {
    const x = pos[v * 3]!;
    const y = pos[v * 3 + 1]!;
    const z = pos[v * 3 + 2]!;
    const u1 = mesh.uv[v * 2]!;
    const v1 = mesh.uv[v * 2 + 1]!;
    const u2 = mesh.uv2[v * 2]!;
    const v2 = mesh.uv2[v * 2 + 1]!;
    const c = v * 4;
    data[w++] = x0 + rot[at]! * x + rot[at + 1]! * y + rot[at + 2]! * z;
    data[w++] = y0 + rot[at + 3]! * x + rot[at + 4]! * y + rot[at + 5]! * z;
    data[w++] = z0 + rot[at + 6]! * x + rot[at + 7]! * y + rot[at + 8]! * z;
    data[w++] = uvA[0]! * u1 + uvA[1]! * v1 + uvA[4]!;
    data[w++] = uvA[2]! * u1 + uvA[3]! * v1 + uvA[5]!;
    data[w++] = uvB[0]! * u2 + uvB[1]! * v2 + uvB[4]!;
    data[w++] = uvB[2]! * u2 + uvB[3]! * v2 + uvB[5]!;
    if (colors) {
      data[w++] = red * colors[c]!;
      data[w++] = green * colors[c + 1]!;
      data[w++] = blue * colors[c + 2]!;
      data[w++] = alpha * colors[c + 3]!;
    } else {
      data[w++] = red;
      data[w++] = green;
      data[w++] = blue;
      data[w++] = alpha;
    }
    data[w++] = texA;
    data[w++] = texB;
    data[w++] = surface.flags;
  }
  if (surface.c || surface.glow) {
    layerMatrix(surface.c, uvC);
    layerMatrix(surface.glow, uvD);
    const texC = layerTexture(surface.c);
    const texD = layerTexture(surface.glow);
    const more = batch.more;
    const uv3 = mesh.uv3;
    const uv4 = mesh.uv4;
    w = first * MORE_STRIDE;
    for (let v = 0; v < count; v++) {
      const u3 = uv3[v * 2]!;
      const v3 = uv3[v * 2 + 1]!;
      const u4 = uv4[v * 2]!;
      const v4 = uv4[v * 2 + 1]!;
      more[w++] = uvC[0]! * u3 + uvC[1]! * v3 + uvC[4]!;
      more[w++] = uvC[2]! * u3 + uvC[3]! * v3 + uvC[5]!;
      more[w++] = uvD[0]! * u4 + uvD[1]! * v4 + uvD[4]!;
      more[w++] = uvD[2]! * u4 + uvD[3]! * v4 + uvD[5]!;
      more[w++] = texC;
      more[w++] = texD;
    }
    batch.touched(first, first + count);
  }
  const source = mesh.index;
  const index = batch.index;
  let n = batch.indices;
  for (let i = 0; i < source.length; i++) index[n++] = first + source[i]!;
  batch.indices = n;
  batch.vertices = first + count;
}

function writeQuad(batch: Batch, surface: Surface, view: FxView): void {
  if (!batch.room(4, 6)) return;
  layerMatrix(surface.a, uvA);
  layerMatrix(surface.b, uvB);
  const right = view.right;
  const up = view.up;
  const cos = Math.cos(reg[ANGLE]!) * reg[SIZE]!;
  const sin = Math.sin(reg[ANGLE]!) * reg[SIZE]!;
  const texA = layerTexture(surface.a);
  const texB = layerTexture(surface.b);
  const first = batch.vertices;
  const data = batch.data;
  let w = first * STRIDE;
  for (let v = 0; v < 4; v++) {
    const u = v & 1;
    const t = v >> 1;
    const sx = u * 2 - 1;
    const sy = 1 - t * 2;
    const a = sx * cos - sy * sin;
    const b = sx * sin + sy * cos;
    data[w++] = reg[X]! + right[0]! * a + up[0]! * b;
    data[w++] = reg[Y]! + right[1]! * a + up[1]! * b;
    data[w++] = reg[Z]! + right[2]! * a + up[2]! * b;
    data[w++] = uvA[0]! * u + uvA[1]! * t + uvA[4]!;
    data[w++] = uvA[2]! * u + uvA[3]! * t + uvA[5]!;
    data[w++] = uvB[0]! * u + uvB[1]! * t + uvB[4]!;
    data[w++] = uvB[2]! * u + uvB[3]! * t + uvB[5]!;
    data[w++] = reg[R]!;
    data[w++] = reg[G]!;
    data[w++] = reg[B]!;
    data[w++] = reg[ALPHA]!;
    data[w++] = texA;
    data[w++] = texB;
    data[w++] = surface.flags;
  }
  if (surface.c || surface.glow) {
    layerMatrix(surface.c, uvC);
    layerMatrix(surface.glow, uvD);
    const texC = layerTexture(surface.c);
    const texD = layerTexture(surface.glow);
    const more = batch.more;
    w = first * MORE_STRIDE;
    for (let v = 0; v < 4; v++) {
      const u = v & 1;
      const t = v >> 1;
      more[w++] = uvC[0]! * u + uvC[1]! * t + uvC[4]!;
      more[w++] = uvC[2]! * u + uvC[3]! * t + uvC[5]!;
      more[w++] = uvD[0]! * u + uvD[1]! * t + uvD[4]!;
      more[w++] = uvD[2]! * u + uvD[3]! * t + uvD[5]!;
      more[w++] = texC;
      more[w++] = texD;
    }
    batch.touched(first, first + 4);
  }
  const index = batch.index;
  let n = batch.indices;
  index[n++] = first;
  index[n++] = first + 1;
  index[n++] = first + 2;
  index[n++] = first + 2;
  index[n++] = first + 1;
  index[n++] = first + 3;
  batch.indices = n;
  batch.vertices = first + 4;
}

interface UpdateRange {
  start: number;
  count: number;
}

export class FxPack {
  name: string;
  defs: Map<number, EffectDef>;
  split: Map<number, unknown>;
  batch: FxBatch;
  player: FxPlayer;
  texture: Texture;
  ranges: UpdateRange[] = [];

  constructor(
    name: string,
    defs: Map<number, EffectDef>,
    split: Map<number, unknown>,
    batch: FxBatch,
    player: FxPlayer,
    texture: Texture,
  ) {
    this.name = name;
    this.defs = defs;
    this.split = split;
    this.batch = batch;
    this.player = player;
    this.texture = texture;
    const geometry = batch.mesh.geometry;
    for (const attribute of [(geometry.getAttribute('position') as any).data, geometry.getIndex()]) {
      const range = { start: 0, count: 0 };
      this.ranges.push(range);
      attribute.updateRanges = [range];
      attribute.clearUpdateRanges = () => undefined;
    }
  }

  static async load(name: string, base: string, anchor: FxAnchor, budget: FxBudget): Promise<FxPack> {
    const [json, texture] = await Promise.all([
      fetch(`${base}${name}.json`).then((response) => {
        if (!response.ok) throw Error(`${name}.json: ${response.status}`);
        return response.json();
      }),
      new TextureLoader().loadAsync(`${base}${name}.webp`),
    ]);
    texture.colorSpace = '';
    const batch = new FxBatch(texture, json.rects, budget.vertices);
    batch.mesh.name = `fx-${name}`;
    return new FxPack(
      name,
      readEffects(json),
      new Map(Object.entries((json.split ?? {}) as Record<string, unknown>).map(([k, v]) => [Number(k), v])),
      batch,
      new PackPlayer(batch, anchor, budget.particles, budget.density, budget.instances ?? 24),
      texture,
    );
  }

  frame(dt: number, view: FxView, extra?: (batch: FxBatch) => void): void {
    for (const range of this.ranges) range.count = 0;
    this.batch.begin();
    this.player.frame(dt, view);
    extra?.(this.batch);
    this.batch.end();
  }

  dispose(parent: Object3D | { remove(object: Object3D): void }): void {
    parent.remove(this.batch.mesh);
    this.batch.dispose();
    this.texture.dispose();
  }
}
