import type { FxBatch } from "./batch.js";
import type { EffectDef, FxEmitter, FxLayer, FxMesh, FxSurface } from "./effects.js";
import { sampleKey, sampleKeys } from "./keys.js";
import { applyPull, bounceOnFloor, morphPositions, preparePull, uvTransform } from "./motion.js";

const MAX_NODES = 96;
const MAX_EMITTERS = 32;
const STOP_SECONDS = 0.35;
const UP = [0, 0, 1];

export type FxAnchor = (entity: number, name: string, out: Float32Array, at: number) => boolean;

export interface FxView {
  right: ArrayLike<number>;
  up: ArrayLike<number>;
  back: ArrayLike<number>;
}

export class FxRun {
  serial = 0;
  active = false;
  def!: EffectDef;
  entity = 0;
  time = 0;
  end = 0;
  stopping = -1;
  scale = 1;
  rot = new Float32Array(9);
  pos = new Float32Array(3);
  anchors = new Float32Array(48);
  due = new Float32Array(MAX_EMITTERS);
  count = new Int16Array(MAX_EMITTERS);
  head = new Int16Array(MAX_EMITTERS);
}

export class FxPlayer {
  batch: FxBatch;
  anchor: FxAnchor;
  maxParticles: number;
  density: number;
  random: () => number;
  pool: FxRun[] = [];
  m = new Float32Array(864);
  t = new Float32Array(288);
  sc = new Float32Array(MAX_NODES);
  next: Int16Array;
  px: Float32Array;
  pv: Float32Array;
  axis: Float32Array;
  age: Float32Array;
  life: Float32Array;
  radius: Float32Array;
  angle: Float32Array;
  spin: Float32Array;
  free = -1;
  q = new Float32Array(4);
  v = new Float32Array(4);
  col = new Float32Array(4);
  rgb = new Float32Array(3);
  rm = new Float32Array(9);
  uvA = new Float32Array(6);
  uvB = new Float32Array(6);
  uvC = new Float32Array(6);
  uvD = new Float32Array(6);
  particles = 0;

  constructor(batch: FxBatch, anchor: FxAnchor, maxParticles: number, density: number, poolSize = 40, random: () => number = Math.random) {
    this.batch = batch;
    this.anchor = anchor;
    this.maxParticles = maxParticles;
    this.density = density;
    this.random = random;
    for (let i = 0; i < poolSize; i++) this.pool.push(new FxRun());
    this.next = new Int16Array(maxParticles);
    this.px = new Float32Array(maxParticles * 3);
    this.pv = new Float32Array(maxParticles * 3);
    this.axis = new Float32Array(maxParticles * 3);
    this.age = new Float32Array(maxParticles);
    this.life = new Float32Array(maxParticles);
    this.radius = new Float32Array(maxParticles);
    this.angle = new Float32Array(maxParticles);
    this.spin = new Float32Array(maxParticles);
    for (let i = 0; i < maxParticles; i++) this.next[i] = i + 1 < maxParticles ? i + 1 : -1;
    this.free = maxParticles ? 0 : -1;
  }

  get running(): number {
    let count = 0;
    for (const run of this.pool) if (run.active) count++;
    return count;
  }

  spawn(def: EffectDef, entity: number, facing: number, time = 0, forever = false): FxRun {
    let run = this.pool.find((each) => !each.active);
    if (!run) {
      run = this.pool[0]!;
      for (const each of this.pool) {
        if (Number.isFinite(each.end) && (!Number.isFinite(run.end) || each.end - each.time < run.end - run.time)) run = each;
      }
      this.release(run);
    }
    run.serial++;
    run.active = true;
    run.def = def;
    run.entity = entity;
    run.time = time;
    run.stopping = -1;
    run.scale = 1;
    run.end = forever ? Infinity : def.duration;
    const yaw = facing + Math.PI / 2;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const rot = run.rot;
    rot[0] = cos;
    rot[1] = -sin;
    rot[2] = 0;
    rot[3] = sin;
    rot[4] = cos;
    rot[5] = 0;
    rot[6] = 0;
    rot[7] = 0;
    rot[8] = 1;
    run.due.fill(0);
    run.count.fill(0);
    run.head.fill(-1);
    for (let i = 0; i < def.groups.length; i++) {
      if (!this.anchor(entity, def.groups[i]!.anchor, run.anchors, i * 3)) this.anchor(entity, "0", run.anchors, i * 3);
    }
    return run;
  }

  aim(run: FxRun, x: number, y: number, z: number): void {
    const length = Math.hypot(x, y, z) || 1;
    const rot = run.rot;
    const fx = -x / length;
    const fy = -y / length;
    const fz = -z / length;
    let sx = fy;
    let sy = -fx;
    const side = Math.hypot(sx, sy);
    if (side < 1e-4) {
      sx = 1;
      sy = 0;
    } else {
      sx /= side;
      sy /= side;
    }
    rot[0] = sx;
    rot[3] = sy;
    rot[6] = 0;
    rot[1] = fx;
    rot[4] = fy;
    rot[7] = fz;
    rot[2] = sy * fz;
    rot[5] = -sx * fz;
    rot[8] = sx * fy - sy * fx;
  }

  stop(run: FxRun): void {
    if (run.active && run.stopping < 0) {
      run.stopping = run.time;
      run.end = run.time + STOP_SECONDS;
    }
  }

  clear(): void {
    for (const run of this.pool) if (run.active) this.release(run);
  }

  release(run: FxRun): void {
    for (let e = 0; e < run.def.emitters.length; e++) {
      for (let p = run.head[e]!; p >= 0; ) {
        const after = this.next[p]!;
        this.drop(p);
        p = after;
      }
    }
    run.head.fill(-1);
    run.active = false;
    run.serial++;
  }

  drop(particle: number): void {
    this.next[particle] = this.free;
    this.free = particle;
    this.particles--;
  }

  frame(dt: number, view: FxView): void {
    for (const run of this.pool) {
      if (!run.active) continue;
      run.time += dt;
      if (run.time >= run.end) {
        this.release(run);
        continue;
      }
      const def = run.def;
      for (let i = 0; i < def.groups.length; i++) if (def.groups[i]!.move === 0) this.anchor(run.entity, def.groups[i]!.anchor, run.anchors, i * 3);
      const time = !Number.isFinite(run.end) && !def.loop ? run.time % def.duration : run.time;
      const fade = run.stopping >= 0 ? (run.end - run.time) / STOP_SECONDS : Math.min(1, (run.end - run.time) / 0.2);
      this.placeNodes(run, time, view);
      for (const mesh of def.meshes) this.drawMesh(mesh, mesh.node, time, fade, view);
      for (let i = 0; i < def.emitters.length; i++) this.emitter(run, def.emitters[i]!, i, time, dt, fade, view);
    }
  }

  placeNodes(run: FxRun, time: number, view: FxView): void {
    const nodes = run.def.nodes;
    for (let i = 0; i < nodes.length && i < MAX_NODES; i++) {
      const node = nodes[i]!;
      const v = this.v;
      const q = this.q;
      const { m, t, sc } = this;
      if (node.tk) sampleKeys(node.tk, time, v);
      else {
        v[0] = node.t[0]!;
        v[1] = node.t[1]!;
        v[2] = node.t[2]!;
      }
      let size = node.sk ? sampleKey(node.sk, time, 1) : node.s;
      const pm = node.parent * 9;
      const pt = node.parent * 3;
      const om = i * 9;
      const ot = i * 3;
      let a0: number, a1: number, a2: number, a3: number, a4: number, a5: number, a6: number, a7: number, a8: number;
      if (node.parent < 0) {
        const rot = run.rot;
        const scale = run.scale;
        size *= scale;
        a0 = rot[0]! * scale;
        a1 = rot[1]! * scale;
        a2 = rot[2]! * scale;
        a3 = rot[3]! * scale;
        a4 = rot[4]! * scale;
        a5 = rot[5]! * scale;
        a6 = rot[6]! * scale;
        a7 = rot[7]! * scale;
        a8 = rot[8]! * scale;
        const free = run.def.groups[node.group]?.move === 3;
        const g = node.group * 3;
        const from = free ? run.pos : run.anchors;
        const f = free ? 0 : g;
        t[ot] = from[f]! + a0 * v[0]! + a1 * v[1]! + a2 * v[2]!;
        t[ot + 1] = from[f + 1]! + a3 * v[0]! + a4 * v[1]! + a5 * v[2]!;
        t[ot + 2] = from[f + 2]! + a6 * v[0]! + a7 * v[1]! + a8 * v[2]!;
        sc[i] = size;
        size /= scale || 1;
      } else {
        a0 = m[pm]!;
        a1 = m[pm + 1]!;
        a2 = m[pm + 2]!;
        a3 = m[pm + 3]!;
        a4 = m[pm + 4]!;
        a5 = m[pm + 5]!;
        a6 = m[pm + 6]!;
        a7 = m[pm + 7]!;
        a8 = m[pm + 8]!;
        t[ot] = t[pt]! + a0 * v[0]! + a1 * v[1]! + a2 * v[2]!;
        t[ot + 1] = t[pt + 1]! + a3 * v[0]! + a4 * v[1]! + a5 * v[2]!;
        t[ot + 2] = t[pt + 2]! + a6 * v[0]! + a7 * v[1]! + a8 * v[2]!;
        sc[i] = sc[node.parent]! * size;
      }
      if (node.billboard === 2) {
        this.basis(m, om, view.right, view.up, view.back, sc[i]!);
        continue;
      }
      if (node.qk) {
        sampleKeys(node.qk, time, q);
        const length = Math.hypot(q[0]!, q[1]!, q[2]!, q[3]!) || 1;
        q[0] = q[0]! / length;
        q[1] = q[1]! / length;
        q[2] = q[2]! / length;
        q[3] = q[3]! / length;
      } else {
        q[0] = node.q[0]!;
        q[1] = node.q[1]!;
        q[2] = node.q[2]!;
        q[3] = node.q[3]!;
      }
      const x = q[0]!;
      const y = q[1]!;
      const z = q[2]!;
      const w = q[3]!;
      const b0 = (1 - 2 * (y * y + z * z)) * size;
      const b1 = 2 * (x * y - z * w) * size;
      const b2 = 2 * (x * z + y * w) * size;
      const b3 = 2 * (x * y + z * w) * size;
      const b4 = (1 - 2 * (x * x + z * z)) * size;
      const b5 = 2 * (y * z - x * w) * size;
      const b6 = 2 * (x * z - y * w) * size;
      const b7 = 2 * (y * z + x * w) * size;
      const b8 = (1 - 2 * (x * x + y * y)) * size;
      m[om] = a0 * b0 + a1 * b3 + a2 * b6;
      m[om + 1] = a0 * b1 + a1 * b4 + a2 * b7;
      m[om + 2] = a0 * b2 + a1 * b5 + a2 * b8;
      m[om + 3] = a3 * b0 + a4 * b3 + a5 * b6;
      m[om + 4] = a3 * b1 + a4 * b4 + a5 * b7;
      m[om + 5] = a3 * b2 + a4 * b5 + a5 * b8;
      m[om + 6] = a6 * b0 + a7 * b3 + a8 * b6;
      m[om + 7] = a6 * b1 + a7 * b4 + a8 * b7;
      m[om + 8] = a6 * b2 + a7 * b5 + a8 * b8;
      if (node.billboard === 1) this.uprightBasis(om, view, sc[i]!);
    }
  }

  basis(out: Float32Array, at: number, right: ArrayLike<number>, up: ArrayLike<number>, back: ArrayLike<number>, scale: number): void {
    for (let i = 0; i < 3; i++) {
      out[at + i * 3] = right[i]! * scale;
      out[at + i * 3 + 1] = up[i]! * scale;
      out[at + i * 3 + 2] = back[i]! * scale;
    }
  }

  uprightBasis(at: number, view: FxView, scale: number): void {
    const m = this.m;
    const inv = 1 / (scale || 1);
    const ux = m[at + 1]! * inv;
    const uy = m[at + 4]! * inv;
    const uz = m[at + 7]! * inv;
    const back = view.back;
    let rx = uy * back[2]! - uz * back[1]!;
    let ry = uz * back[0]! - ux * back[2]!;
    let rz = ux * back[1]! - uy * back[0]!;
    const length = Math.hypot(rx, ry, rz);
    if (length < 1e-4) return;
    rx /= length;
    ry /= length;
    rz /= length;
    m[at] = rx * scale;
    m[at + 3] = ry * scale;
    m[at + 6] = rz * scale;
    m[at + 2] = (ry * uz - rz * uy) * scale;
    m[at + 5] = (rz * ux - rx * uz) * scale;
    m[at + 8] = (rx * uy - ry * ux) * scale;
  }

  surfaceColor(surface: FxSurface, time: number): number {
    if (surface.colorKeys) {
      sampleKeys(surface.colorKeys, time, this.v);
      for (let i = 0; i < 3; i++) this.rgb[i] = Math.min(1, Math.max(0, this.v[i]!));
    } else {
      this.rgb[0] = surface.color[0]!;
      this.rgb[1] = surface.color[1]!;
      this.rgb[2] = surface.color[2]!;
    }
    return Math.min(1, Math.max(0, sampleKey(surface.alphaKeys, time, surface.alpha)));
  }

  uvMatrix(layer: FxLayer | null, time: number, out: Float32Array): void {
    out[0] = 1;
    out[1] = 0;
    out[2] = 0;
    out[3] = 1;
    out[4] = 0;
    out[5] = 0;
    if (!layer?.xf) return;
    const xf = layer.xf;
    const keys = layer.keys;
    uvTransform(
      out,
      sampleKey(keys?.[0] ?? null, time, xf[0]!),
      sampleKey(keys?.[1] ?? null, time, xf[1]!),
      sampleKey(keys?.[3] ?? null, time, xf[2]!),
      sampleKey(keys?.[4] ?? null, time, xf[3]!),
      sampleKey(keys?.[2] ?? null, time, xf[4]!),
      xf[5]!,
      xf[6]!,
    );
  }

  texture(layer: FxLayer | null, time: number): number {
    if (!layer) return 0;
    const flip = layer.flip;
    return flip ? flip[1 + (Math.floor((time / flip[0]!) * (flip.length - 1)) % (flip.length - 1))]! : layer.tex;
  }

  drawMesh(mesh: FxMesh, node: number, time: number, fade: number, view: FxView): void {
    const alpha = this.surfaceColor(mesh.surface, time) * fade;
    if (alpha <= 4e-3 || node >= MAX_NODES) return;
    const m = this.m;
    const t = this.t;
    const om = node * 9;
    const ot = node * 3;
    if (mesh.faceCamera) {
      this.basis(this.rm, 0, view.right, view.up, view.back, this.sc[node]!);
      this.writeMesh(mesh, time, this.rm, 0, t[ot]!, t[ot + 1]!, t[ot + 2]!, this.rgb[0]!, this.rgb[1]!, this.rgb[2]!, alpha);
    } else this.writeMesh(mesh, time, m, om, t[ot]!, t[ot + 1]!, t[ot + 2]!, this.rgb[0]!, this.rgb[1]!, this.rgb[2]!, alpha);
  }

  writeMesh(mesh: FxMesh, time: number, rot: Float32Array, at: number, x: number, y: number, z: number, r: number, g: number, b: number, a: number): void {
    const count = mesh.pos.length / 3;
    const batch = this.batch;
    const surface = mesh.surface;
    if (!batch.room(count, mesh.index.length)) return;
    const uvA = this.uvA;
    const uvB = this.uvB;
    const texA = this.texture(surface.a, time);
    const texB = this.texture(surface.b, time);
    const first = batch.vertices;
    const pos = mesh.morphs ? morphPositions(mesh.pos, mesh.morphs, time) : mesh.pos;
    const colors = mesh.colors;
    const layered = surface.c !== null || surface.glow !== null;
    const uvC = this.uvC;
    const uvD = this.uvD;
    const texC = layered ? this.texture(surface.c, time) : 0;
    const texD = layered ? this.texture(surface.glow, time) : 0;
    const uv3 = mesh.uv3;
    const uv4 = mesh.uv4;
    this.uvMatrix(surface.a, time, uvA);
    this.uvMatrix(surface.b, time, uvB);
    if (layered) {
      this.uvMatrix(surface.c, time, uvC);
      this.uvMatrix(surface.glow, time, uvD);
    }
    for (let i = 0; i < count; i++) {
      const px = pos[i * 3]!;
      const py = pos[i * 3 + 1]!;
      const pz = pos[i * 3 + 2]!;
      const u0 = mesh.uv[i * 2]!;
      const v0 = mesh.uv[i * 2 + 1]!;
      const u1 = mesh.uv2[i * 2]!;
      const v1 = mesh.uv2[i * 2 + 1]!;
      const c = i * 4;
      batch.vertex(
        x + rot[at]! * px + rot[at + 1]! * py + rot[at + 2]! * pz,
        y + rot[at + 3]! * px + rot[at + 4]! * py + rot[at + 5]! * pz,
        z + rot[at + 6]! * px + rot[at + 7]! * py + rot[at + 8]! * pz,
        uvA[0]! * u0 + uvA[1]! * v0 + uvA[4]!,
        uvA[2]! * u0 + uvA[3]! * v0 + uvA[5]!,
        uvB[0]! * u1 + uvB[1]! * v1 + uvB[4]!,
        uvB[2]! * u1 + uvB[3]! * v1 + uvB[5]!,
        colors ? r * colors[c]! : r,
        colors ? g * colors[c + 1]! : g,
        colors ? b * colors[c + 2]! : b,
        colors ? a * colors[c + 3]! : a,
        texA,
        texB,
        surface.flags,
      );
      if (layered) {
        const u2 = uv3[i * 2]!;
        const v2 = uv3[i * 2 + 1]!;
        const u3 = uv4[i * 2]!;
        const v3 = uv4[i * 2 + 1]!;
        batch.layers(uvC[0]! * u2 + uvC[1]! * v2 + uvC[4]!, uvC[2]! * u2 + uvC[3]! * v2 + uvC[5]!, uvD[0]! * u3 + uvD[1]! * v3 + uvD[4]!, uvD[2]! * u3 + uvD[3]! * v3 + uvD[5]!, texC, texD);
      }
    }
    for (let i = 0; i < mesh.index.length; i++) batch.index[batch.indices++] = first + mesh.index[i]!;
  }

  emitter(run: FxRun, emitter: FxEmitter, slot: number, time: number, dt: number, fade: number, view: FxView): void {
    if (slot >= MAX_EMITTERS || emitter.node >= MAX_NODES) return;
    if (run.stopping < 0 && sampleKey(emitter.visible, time, 1) > 0.5) {
      for (run.due[slot] = run.due[slot]! + Math.max(0, sampleKey(emitter.birth, time, emitter.birthConst)) * dt * this.density; run.due[slot]! >= 1; ) {
        run.due[slot] = run.due[slot]! - 1;
        if (run.count[slot]! < emitter.max && this.free >= 0) this.emit(run, emitter, slot, time);
      }
    }
    const m = this.m;
    const t = this.t;
    const om = emitter.node * 9;
    const ot = emitter.node * 3;
    const local = !emitter.world;
    const nodeScale = local ? this.sc[emitter.node]! : 1;
    const alpha = emitter.surface ? this.surfaceColor(emitter.surface, time) * fade : fade;
    const r = emitter.surface ? this.rgb[0]! : 1;
    const g = emitter.surface ? this.rgb[1]! : 1;
    const b = emitter.surface ? this.rgb[2]! : 1;
    if (emitter.surface) {
      this.uvMatrix(emitter.surface.a, time, this.uvA);
      this.uvMatrix(emitter.surface.b, time, this.uvB);
      this.uvMatrix(emitter.surface.c, time, this.uvC);
      this.uvMatrix(emitter.surface.glow, time, this.uvD);
    }
    if (emitter.pull || emitter.floor) preparePull(emitter.pull, emitter.floor, time, t, m, local ? emitter.node : -1);
    let before = -1;
    for (let p = run.head[slot]!; p >= 0; ) {
      const after = this.next[p]!;
      const age = (this.age[p] = this.age[p]! + dt);
      const life = this.life[p]!;
      const at = p * 3;
      const { px, pv } = this;
      if (age >= life) {
        if (before < 0) run.head[slot] = after;
        else this.next[before] = after;
        this.drop(p);
        run.count[slot] = run.count[slot]! - 1;
        p = after;
        continue;
      }
      if (emitter.pull) applyPull(emitter.pull, px, pv, at, dt);
      px[at] = px[at]! + pv[at]! * dt;
      px[at + 1] = px[at + 1]! + pv[at + 1]! * dt;
      px[at + 2] = px[at + 2]! + pv[at + 2]! * dt;
      if (emitter.floor) bounceOnFloor(emitter.floor, px, pv, at, dt);
      const lx = px[at]!;
      const ly = px[at + 1]!;
      const lz = px[at + 2]!;
      let wx = lx;
      let wy = ly;
      let wz = lz;
      if (local) {
        wx = t[ot]! + m[om]! * lx + m[om + 1]! * ly + m[om + 2]! * lz;
        wy = t[ot + 1]! + m[om + 3]! * lx + m[om + 4]! * ly + m[om + 5]! * lz;
        wz = t[ot + 2]! + m[om + 6]! * lx + m[om + 7]! * ly + m[om + 8]! * lz;
      }
      let size = this.radius[p]! * nodeScale;
      if (emitter.grow > 0 && age < emitter.grow) size *= age / emitter.grow;
      if (emitter.fade > 0 && life - age < emitter.fade) size *= (life - age) / emitter.fade;
      const col = this.col;
      col[0] = col[1] = col[2] = col[3] = 1;
      if (emitter.colorKeys) sampleKeys(emitter.colorKeys, age / life, col);
      else if (emitter.color) col.set(emitter.color);
      const angle = this.angle[p]! + this.spin[p]! * age;
      if (emitter.meshes.length) for (const mesh of emitter.meshes) this.drawParticleMesh(mesh, p, wx, wy, wz, size, angle, age, fade, view);
      else if (alpha * col[3]! > 4e-3) this.quad(emitter.surface!, time, wx, wy, wz, size, angle, r * col[0]!, g * col[1]!, b * col[2]!, alpha * col[3]!, view);
      before = p;
      p = after;
    }
  }

  drawParticleMesh(mesh: FxMesh, particle: number, x: number, y: number, z: number, size: number, angle: number, age: number, fade: number, view: FxView): void {
    const col = this.col;
    const alpha = this.surfaceColor(mesh.surface, age) * fade * col[3]!;
    if (alpha <= 4e-3) return;
    const rot = this.rm;
    if (mesh.faceCamera) this.basis(rot, 0, view.right, view.up, view.back, size);
    else {
      const at = particle * 3;
      const ax = this.axis[at]!;
      const ay = this.axis[at + 1]!;
      const az = this.axis[at + 2]!;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const k = 1 - cos;
      rot[0] = (cos + ax * ax * k) * size;
      rot[1] = (ax * ay * k - az * sin) * size;
      rot[2] = (ax * az * k + ay * sin) * size;
      rot[3] = (ay * ax * k + az * sin) * size;
      rot[4] = (cos + ay * ay * k) * size;
      rot[5] = (ay * az * k - ax * sin) * size;
      rot[6] = (az * ax * k - ay * sin) * size;
      rot[7] = (az * ay * k + ax * sin) * size;
      rot[8] = (cos + az * az * k) * size;
    }
    this.writeMesh(mesh, age, rot, 0, x, y, z, this.rgb[0]! * col[0]!, this.rgb[1]! * col[1]!, this.rgb[2]! * col[2]!, alpha);
  }

  quad(surface: FxSurface, time: number, x: number, y: number, z: number, size: number, angle: number, r: number, g: number, b: number, a: number, view: FxView): void {
    const batch = this.batch;
    if (!batch.room(4, 6)) return;
    const { right, up } = view;
    const cos = Math.cos(angle) * size;
    const sin = Math.sin(angle) * size;
    const uvA = this.uvA;
    const uvB = this.uvB;
    const texA = this.texture(surface.a, time);
    const texB = this.texture(surface.b, time);
    const first = batch.vertices;
    const layered = surface.c !== null || surface.glow !== null;
    const uvC = this.uvC;
    const uvD = this.uvD;
    const texC = layered ? this.texture(surface.c, time) : 0;
    const texD = layered ? this.texture(surface.glow, time) : 0;
    for (let corner = 0; corner < 4; corner++) {
      const u = corner & 1;
      const v = corner >> 1;
      const sx = u * 2 - 1;
      const sy = 1 - v * 2;
      const dx = sx * cos - sy * sin;
      const dy = sx * sin + sy * cos;
      batch.vertex(
        x + right[0]! * dx + up[0]! * dy,
        y + right[1]! * dx + up[1]! * dy,
        z + right[2]! * dx + up[2]! * dy,
        uvA[0]! * u + uvA[1]! * v + uvA[4]!,
        uvA[2]! * u + uvA[3]! * v + uvA[5]!,
        uvB[0]! * u + uvB[1]! * v + uvB[4]!,
        uvB[2]! * u + uvB[3]! * v + uvB[5]!,
        r,
        g,
        b,
        a,
        texA,
        texB,
        surface.flags,
      );
      if (layered) batch.layers(uvC[0]! * u + uvC[1]! * v + uvC[4]!, uvC[2]! * u + uvC[3]! * v + uvC[5]!, uvD[0]! * u + uvD[1]! * v + uvD[4]!, uvD[2]! * u + uvD[3]! * v + uvD[5]!, texC, texD);
    }
    const index = batch.index;
    let o = batch.indices;
    index[o++] = first;
    index[o++] = first + 1;
    index[o++] = first + 2;
    index[o++] = first + 2;
    index[o++] = first + 1;
    index[o++] = first + 3;
    batch.indices = o;
  }

  vary(base: number, spread: number): number {
    return base + spread * (this.random() - 0.5);
  }

  emit(run: FxRun, emitter: FxEmitter, slot: number, time: number): void {
    const p = this.free;
    this.free = this.next[p]!;
    this.particles++;
    this.next[p] = run.head[slot]!;
    run.head[slot] = p;
    run.count[slot] = run.count[slot]! + 1;
    const life = Math.min(2.5, this.vary(sampleKey(emitter.lifeKeys, time, emitter.life[0]), emitter.life[1]));
    const at = p * 3;
    this.age[p] = 0;
    this.life[p] = life;
    this.radius[p] = Math.max(0, this.vary(sampleKey(emitter.radiusKeys, time, emitter.radius[0]), emitter.radius[1]));
    let x = 0;
    let y = 0;
    let z = 0;
    const box = emitter.box;
    if (box) {
      x = box[0]! + (box[3]! - box[0]!) * this.random();
      y = box[1]! + (box[4]! - box[1]!) * this.random();
      z = box[2]! + (box[5]! - box[2]!) * this.random();
      if (emitter.round) {
        const out = Math.hypot(x / box[3]!, y / box[4]!);
        if (out > 1) {
          x /= out;
          y /= out;
        }
      }
    }
    const speed = this.vary(sampleKey(emitter.speedKeys, time, emitter.speed[0]), emitter.speed[1]);
    const tilt = this.vary(emitter.angles[0], emitter.angles[1] * 2);
    const heading = this.vary(emitter.angles[2], emitter.angles[3] * 2);
    const flat = Math.sin(tilt) * speed;
    let vx = flat * Math.cos(heading);
    let vy = flat * Math.sin(heading);
    let vz = Math.cos(tilt) * speed;
    if (emitter.axis) {
      vx = emitter.axis[0] * speed;
      vy = emitter.axis[1] * speed;
      vz = emitter.axis[2] * speed;
    }
    const { m, t, sc, px, pv } = this;
    const om = emitter.object * 9;
    const ot = emitter.object * 3;
    const objectScale = sc[emitter.object] || 1;
    let wx = m[om]! * x + m[om + 1]! * y + m[om + 2]! * z + t[ot]!;
    let wy = m[om + 3]! * x + m[om + 4]! * y + m[om + 5]! * z + t[ot + 1]!;
    let wz = m[om + 6]! * x + m[om + 7]! * y + m[om + 8]! * z + t[ot + 2]!;
    let ux = (m[om]! * vx + m[om + 1]! * vy + m[om + 2]! * vz) / objectScale;
    let uy = (m[om + 3]! * vx + m[om + 4]! * vy + m[om + 5]! * vz) / objectScale;
    let uz = (m[om + 6]! * vx + m[om + 7]! * vy + m[om + 8]! * vz) / objectScale;
    if (!emitter.world) {
      const nm = emitter.node * 9;
      const nt = emitter.node * 3;
      const inv2 = 1 / (sc[emitter.node]! ** 2 || 1);
      const scale = sc[emitter.node]!;
      const dx = wx - t[nt]!;
      const dy = wy - t[nt + 1]!;
      const dz = wz - t[nt + 2]!;
      wx = (m[nm]! * dx + m[nm + 3]! * dy + m[nm + 6]! * dz) * inv2;
      wy = (m[nm + 1]! * dx + m[nm + 4]! * dy + m[nm + 7]! * dz) * inv2;
      wz = (m[nm + 2]! * dx + m[nm + 5]! * dy + m[nm + 8]! * dz) * inv2;
      const sx = ux;
      const sy = uy;
      const sz = uz;
      ux = (m[nm]! * sx + m[nm + 3]! * sy + m[nm + 6]! * sz) * inv2 * scale;
      uy = (m[nm + 1]! * sx + m[nm + 4]! * sy + m[nm + 7]! * sz) * inv2 * scale;
      uz = (m[nm + 2]! * sx + m[nm + 5]! * sy + m[nm + 8]! * sz) * inv2 * scale;
    }
    px[at] = wx;
    px[at + 1] = wy;
    px[at + 2] = wz;
    pv[at] = ux;
    pv[at + 1] = uy;
    pv[at + 2] = uz;
    const spin = emitter.spin;
    let ax = UP[0]!;
    let ay = UP[1]!;
    let az = UP[2]!;
    this.angle[p] = 0;
    this.spin[p] = 0;
    if (spin) {
      this.angle[p] = this.vary(spin[2]!, spin[3]! * 2);
      this.spin[p] = this.vary(spin[0]!, spin[1]!) * (spin[4] && this.random() < 0.5 ? -1 : 1);
      if (spin[5]) {
        const around = this.random() * Math.PI * 2;
        const height = this.random() * 2 - 1;
        const ring = Math.sqrt(1 - height * height);
        ax = Math.cos(around) * ring;
        ay = Math.sin(around) * ring;
        az = height;
      } else {
        const length = Math.hypot(spin[6]!, spin[7]!, spin[8]!) || 1;
        ax = spin[6]! / length;
        ay = spin[7]! / length;
        az = spin[8]! / length;
      }
    }
    this.axis[at] = ax;
    this.axis[at + 1] = ay;
    this.axis[at + 2] = az;
  }
}
