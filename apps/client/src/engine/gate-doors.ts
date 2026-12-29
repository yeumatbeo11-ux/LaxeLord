import { BufferAttribute, BufferGeometry, Group, InstancedMesh, Matrix4, Quaternion, Vector3 } from "three";
import type { Material, Mesh, PerspectiveCamera } from "three";
import { GATE_A, GATE_B, GATES, gateFront, gateReach, otherSide } from "../game/shift.js";
import type { Gate } from "../game/shift.js";
import { patchBeyond } from "./render/beyond.js";
import { dressSeam } from "../app/seam.js";
import type { Vec2 } from "./types.js";

const DOOR_SIZE = { wide: 8.07, out: 7.53 };
const DOOR_HEIGHT = 8.35;
const DOOR_THICK = 0.36;
const HALF_THICK = DOOR_THICK / 2;
const SPAN = DOOR_SIZE.wide + HALF_THICK;
const U_RANGE = [0.765, 0.9862] as const;
const V_RANGE = [0.7355, 0.5122] as const;
const ARCH: [number, number][] = [
  [0, 0],
  [0.0135, 0.079],
  [0.0454, 0.181],
  [0.1226, 0.338],
  [0.1987, 0.4655],
  [0.2931, 0.589],
  [0.4047, 0.6933],
  [0.5248, 0.7818],
  [0.6548, 0.8473],
  [0.8216, 0.92],
  [0.9246, 0.9636],
  [1, 1],
];
const BARS = {
  from: -0.16,
  thick: 0.41,
  at: [
    { to: 0.55, low: 1.07, high: 1.25 },
    { to: 1.05, low: 2.18, high: 2.45 },
  ],
};
const BAR_UV = { s: [0.3, 0.42], h: [0.25, 0.29] };
const EDGE_SHRINK = 0.05;
const EDGE_UV = [0.75, 0.3] as const;

type V3 = [number, number, number];

function doorGeometry(side: number, source: BufferGeometry): BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  const outline: [number, number][] = [...ARCH, [1, 0]];
  const last = outline.length - 1;
  const vertex = ([x, y]: [number, number], face: number, normal: V3 | number[], [u, v]: [number, number] | number[]): number => {
    positions.push(-side * (x * SPAN - HALF_THICK), y * DOOR_HEIGHT, (face * DOOR_THICK) / 2);
    normals.push(-side * normal[0]!, normal[1]!, normal[2]!);
    uvs.push(U_RANGE[0] + (U_RANGE[1] - U_RANGE[0]) * u!, V_RANGE[0] + (V_RANGE[1] - V_RANGE[0]) * v!);
    return positions.length / 3 - 1;
  };
  const tri = (a: number, b: number, c: number, flip: boolean): void => {
    if (flip) index.push(a, c, b);
    else index.push(a, b, c);
  };
  for (const face of [1, -1]) {
    const ids = outline.map((p) => vertex(p, face, [0, 0, face], p));
    for (let i = 0; i < last - 1; i++) tri(ids[last]!, ids[i]!, ids[i + 1]!, -side * face > 0);
  }
  const edgeNormals = outline.map((p, i) => {
    const next = outline[(i + 1) % outline.length]!;
    const dx = (next[0] - p[0]) * SPAN;
    const dy = (next[1] - p[1]) * DOOR_HEIGHT;
    const len = Math.hypot(dx, dy);
    return [-dy / len, dx / len] as [number, number];
  });
  outline.forEach((p, i) => {
    const q = outline[(i + 1) % outline.length]!;
    const blend = (a: number, b: number): V3 => {
      const nx = edgeNormals[a]![0] + edgeNormals[b]![0];
      const ny = edgeNormals[a]![1] + edgeNormals[b]![1];
      const len = Math.hypot(nx, ny);
      return [nx / len, ny / len, 0];
    };
    const n0 = blend(i, i > 0 && i < last - 1 ? i - 1 : i);
    const n1 = blend(i, i < last - 2 ? i + 1 : i);
    const uv = (e: [number, number]): [number, number] =>
      i === last - 1 ? [0.982, e[1]] : [e[0] + (EDGE_UV[0] - e[0]) * EDGE_SHRINK, e[1] + (EDGE_UV[1] - e[1]) * EDGE_SHRINK];
    const a = vertex(p, 1, n0, uv(p));
    const b = vertex(q, 1, n1, uv(q));
    const c = vertex(p, -1, n0, uv(p));
    const d = vertex(q, -1, n1, uv(q));
    tri(a, b, c, side > 0);
    tri(b, d, c, side > 0);
  });
  for (const { to, low, high } of BARS.at) {
    const at = (x: number, y: number): [number, number] => [(x + HALF_THICK) / SPAN, y / DOOR_HEIGHT];
    const xs = [BARS.from, to];
    const ys = [low, high];
    const depth = BARS.thick / DOOR_THICK;
    const box = (normal: V3, corners: V3[]): void => {
      const ids = corners.map(([xi, yi, zi]) =>
        vertex(at(xs[xi]!, ys[yi]!), zi ? depth : -depth, normal, [BAR_UV.s[normal[0] ? zi : xi]!, BAR_UV.h[normal[1] ? zi : yi]!]),
      );
      tri(ids[0]!, ids[1]!, ids[2]!, side > 0);
      tri(ids[0]!, ids[2]!, ids[3]!, side > 0);
    };
    box([0, 0, 1], [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]);
    box([0, 0, -1], [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]]);
    box([1, 0, 0], [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]]);
    box([-1, 0, 0], [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]]);
    box([0, 1, 0], [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]]);
    box([0, -1, 0], [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]);
  }
  const geometry = new BufferGeometry();
  const color = source.getAttribute(`color`);
  const count = positions.length / 3;
  geometry.setAttribute(`position`, new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute(`normal`, new BufferAttribute(new Float32Array(normals), 3));
  geometry.setAttribute(`uv`, new BufferAttribute(new Float32Array(uvs), 2));
  geometry.setIndex(index);
  if (color) {
    const size = color.itemSize;
    const tint = new Float32Array(count * size);
    for (let i = 0; i < tint.length; i++) tint[i] = color.getComponent(0, i % size);
    geometry.setAttribute(`color`, new BufferAttribute(tint, size));
  }
  return geometry;
}

const DOORS_MODEL = `maps2/gates/doors.glb`;
const DOOR_SWING = 1.54;
const DOORS_RANGE = 220;
const DOORS_OPEN_NEAR = 18;
const DOOR_MIST_FOOT: Record<number, number> = { 40002: 25.2, 40003: 31 };
const DOOR_BEYOND = 215;

interface DoorsModel {
  node(name: string): Mesh<BufferGeometry, Material>;
}

interface DoorsHandle {
  value: Promise<DoorsModel>;
  release(): void;
}

interface DoorsPerson {
  kind: string;
  pos: { x: number; y: number; z?: number };
  moveSpeed: number;
}

export interface GateDoorsOptions {
  scene: {
    camera: PerspectiveCamera;
    add(o: Group): void;
    remove(o: Group): void;
    onFrame(fn: (dt: number, nowMs: number) => void): () => void;
  };
  model(name: string): DoorsHandle;
  warm?: (mesh: InstancedMesh) => Promise<unknown>;
  people(): Iterable<DoorsPerson>;
  home?: (pos: Vec2) => Vec2;
  calm(): boolean;
}

type DoorLeaf = InstancedMesh<BufferGeometry, Material>;

export class GateDoors {
  o: GateDoorsOptions;
  map = 0;
  gate: Gate | null = null;
  leaves: DoorLeaf[] = [];
  paint: Material[] = [];
  handle: DoorsHandle | null = null;
  open = false;
  part = 0;
  wait = 0;
  root = new Group();
  through: Gate | null = null;
  off: () => void;

  constructor(o: GateDoorsOptions) {
    this.o = o;
    this.root.name = `gate-doors`;
    this.root.matrixAutoUpdate = false;
    o.scene.add(this.root);
    this.off = o.scene.onFrame((dt) => this.frame(dt));
  }

  carry(map: number, matrix: Matrix4): void {
    const gate = this.gate;
    const was = this.map;
    if (!this.handle) this.show(map);
    this.map = map;
    if (DOOR_MIST_FOOT[was] !== DOOR_MIST_FOOT[map]) void this.repaint(map);
    this.gate = (gate && otherSide(gate)) ?? null;
    this.lay(matrix);
    if (this.gate) this.place(this.gate);
  }

  lay(matrix: Matrix4): void {
    this.root.matrix.copy(matrix);
    this.root.updateMatrixWorld(true);
  }

  show(map: number | null | undefined): void {
    this.map = map ?? 0;
    this.through = null;
    this.lay(new Matrix4());
    this.drop();
    if (!GATES.some((g: Gate) => g.map === map)) return;
    const handle = (this.handle = this.o.model(DOORS_MODEL));
    handle.value
      .then((model) => {
        if (this.handle !== handle) return;
        for (const side of [`left`, `right`]) {
          const node = model.node(side);
          const leaf: DoorLeaf = new InstancedMesh(doorGeometry(side === `left` ? -1 : 1, node.geometry), this.painted(node.material, this.map), 2);
          leaf.name = `gate-door-${side}`;
          leaf.castShadow = leaf.receiveShadow = true;
          leaf.frustumCulled = false;
          leaf.renderOrder = -10;
          leaf.visible = false;
          this.leaves.push(leaf);
          this.paint.push(node.material);
          this.root.add(leaf);
        }
        this.wait = 0;
        this.gate = null;
      })
      .catch((error) => console.warn(`no doors in the gates`, error));
  }

  dispose(): void {
    this.off();
    this.drop();
    this.o.scene.remove(this.root);
  }

  get state(): { gate: Gate | null; part: number } {
    return { gate: this.gate, part: this.part };
  }

  painted(material: Material, map: number): Material {
    const copy = material.clone();
    const foot = DOOR_MIST_FOOT[map];
    dressSeam.patch?.lit(copy, `prop`);
    if (foot !== undefined) patchBeyond(copy, { beyond: DOOR_BEYOND, foot, near: true });
    return copy;
  }

  async repaint(map: number): Promise<void> {
    for (const [i, leaf] of [...this.leaves].entries()) {
      const fresh = this.painted(this.paint[i]!, map);
      const old = leaf.material;
      leaf.userData.looks = [fresh];
      try {
        await this.o.warm?.(leaf);
      } catch (error) {
        console.warn(`the doors keep the mist they had`, error);
        fresh.dispose();
        return;
      } finally {
        delete leaf.userData.looks;
      }
      if (this.map !== map || !this.leaves.includes(leaf)) {
        fresh.dispose();
        return;
      }
      leaf.material = fresh;
      old.dispose();
    }
  }

  drop(): void {
    this.paint = [];
    for (const leaf of this.leaves.splice(0)) {
      leaf.removeFromParent();
      leaf.geometry.dispose();
      leaf.material.dispose();
      leaf.dispose();
    }
    this.handle?.release();
    this.handle = this.gate = null;
  }

  frame(dt: number): void {
    if (!this.leaves.length) return;
    this.wait -= dt;
    let changed = false;
    if (this.wait <= 0) {
      this.wait = GATE_B;
      const eye = this.o.scene.camera.position.clone().applyMatrix4(this.root.matrixWorld.clone().invert());
      const far = (g: Gate) => Math.hypot(g.at[0] - eye.x, g.at[2] - eye.z);
      const nearest = GATES.filter((g: Gate) => g.map === this.map && far(g) < DOORS_RANGE).sort((a: Gate, b: Gate) => far(a) - far(b))[0] ?? null;
      changed = nearest !== this.gate;
      this.gate = nearest;
      for (const leaf of this.leaves) leaf.visible = !!nearest;
      if (nearest) this.open = far(nearest) < DOORS_OPEN_NEAR || this.somebody(nearest, this.open && !changed);
    }
    if (!this.gate) return;
    const goal = +!!this.open;
    if (changed || this.o.calm()) {
      if (this.part === goal && !changed) return;
      this.part = goal;
    } else if (this.part === goal) return;
    else this.part = goal > this.part ? Math.min(1, this.part + dt / GATE_A) : Math.max(0, this.part - dt / GATE_A);
    this.place(this.gate);
  }

  somebody(gate: Gate, wide: boolean): boolean {
    const fronts = [gateFront(gate)];
    if (gate === this.through) fronts.push(gateFront({ ...gate, front: -gate.front }));
    for (const person of this.o.people()) {
      if (person.kind !== `player`) continue;
      const pos = this.o.home?.(person.pos) ?? person.pos;
      const reach = gateReach(person.moveSpeed, wide);
      if (fronts.some(({ x, y }) => Math.hypot(pos.x / 25 - x, pos.y / 25 - y) < reach)) return true;
    }
    return false;
  }

  place({ at, turn }: Gate): void {
    const open = this.part * this.part * (3 - 2 * this.part);
    const base = new Matrix4().makeRotationY((turn * Math.PI) / 2).setPosition(...(at as [number, number, number]));
    const m = new Matrix4();
    const q = new Quaternion();
    const up = new Vector3(0, 1, 0);
    const one = new Vector3(1, 1, 1);
    this.leaves.forEach((leaf, i) => {
      const side = i ? 1 : -1;
      [1, -1].forEach((face, k) =>
        leaf.setMatrixAt(k, m.compose(new Vector3(side * DOOR_SIZE.wide, 0, face * DOOR_SIZE.out), q.setFromAxisAngle(up, open * DOOR_SWING * side * face), one).premultiply(base)),
      );
      leaf.instanceMatrix.needsUpdate = true;
    });
  }
}
