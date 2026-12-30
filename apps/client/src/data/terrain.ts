import { isBlockedCell } from "./own.js";

const CELL = 25;
const PATCH_SIDE = 9;

export interface Ground {
  cellsX: number;
  cellsY: number;
  heights: Float32Array;
  walk: Uint8Array;
  patches: Map<number, Float32Array>;
}

export interface Point {
  x: number;
  y: number;
}

type Cell = [number, number];

const clamp = (v: number, max: number): number => Math.min(Math.max(v, 0), max);
const bilerp = (a: number, b: number, c: number, d: number, fx: number, fy: number): number =>
  (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;

function groundHeight(g: Ground, x: number, y: number): number {
  const cx = clamp(Math.floor(x / CELL), g.cellsX - 1);
  const cy = clamp(Math.floor(y / CELL), g.cellsY - 1);
  const idx = cy * g.cellsX + cx;
  const patch = g.patches.get(idx);
  if (patch) {
    const px = clamp(x / CELL - cx, 1) * 8;
    const py = clamp(y / CELL - cy, 1) * 8;
    const ix = Math.min(Math.floor(px), 7);
    const iy = Math.min(Math.floor(py), 7);
    const fx = px - ix;
    const fy = py - iy;
    const ref = patch[Math.round(py) * PATCH_SIDE + Math.round(px)]!;
    const at = (xx: number, yy: number): number => {
      const v = patch[yy * PATCH_SIDE + xx]!;
      return Math.abs(v - ref) > 6.25 ? ref : v;
    };
    return bilerp(at(ix, iy), at(ix + 1, iy), at(ix, iy + 1), at(ix + 1, iy + 1), fx, fy);
  }
  const h = g.heights[idx]!;
  const walkable = g.walk[idx] === 1;
  const gx = Math.floor(x / CELL - 0.5);
  const gy = Math.floor(y / CELL - 0.5);
  const at = (xx: number, yy: number): number => {
    const j = clamp(yy, g.cellsY - 1) * g.cellsX + clamp(xx, g.cellsX - 1);
    const v = g.heights[j]!;
    return walkable && (g.walk[j] === 0 || Math.abs(v - h) > 50) ? h : v;
  };
  return bilerp(at(gx, gy), at(gx + 1, gy), at(gx, gy + 1), at(gx + 1, gy + 1), x / CELL - 0.5 - gx, y / CELL - 0.5 - gy);
}

const PART = CELL / 8;
const RADIUS = 9;
const SIDE = 19;
const STEP_MAX = 14;
const STEP_PER_PART = 1.2;
const CLAMP = 8;
const NODE_STEP = 2;
const NODES = 8 / NODE_STEP;
const RIDGE = 0.5;
const MAX_CELLS = 6000;

interface KernelTap {
  at: number;
  dx: number;
  dy: number;
  far: number;
  weight: number;
}

const KERNEL: KernelTap[] = (() => {
  const taps: KernelTap[] = [];
  for (let dy = -9; dy <= RADIUS; dy++) {
    for (let dx = -9; dx <= RADIUS; dx++) {
      const r = Math.hypot(dx, dy);
      const weight = Math.max(0, 1 - (r / 9.5) ** 2) ** 2;
      if (weight > 0) taps.push({ at: (dy + RADIUS) * SIDE + dx + RADIUS, dx, dy, far: r * PART, weight });
    }
  }
  return taps;
})();

interface EvenCell {
  parts: Float32Array;
  nodes: Float32Array;
}

class EvenGround {
  private readonly cells = new Map<number, EvenCell | null>();
  private last = NaN;
  private known: EvenCell | null = null;
  private readonly near = new Float32Array(361);
  private readonly open = new Uint8Array(361);
  private readonly queue = new Int16Array(361);
  private readonly ground: Ground;

  constructor(ground: Ground) {
    this.ground = ground;
  }

  heightAt(x: number, y: number): number {
    const base = groundHeight(this.ground, x, y);
    const step = PART * NODE_STEP;
    const gx = x / step - 0.25;
    const gy = y / step - 0.25;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const fx = gx - ix;
    const fy = gy - iy;
    let sum = 0;
    let weights = 0;
    for (let k = 0; k < 4; k++) {
      const ox = k & 1;
      const oy = k >> 1;
      const w = (ox ? fx : 1 - fx) * (oy ? fy : 1 - fy);
      const px = (ix + ox) * NODE_STEP;
      const py = (iy + oy) * NODE_STEP;
      const cx = Math.floor(px / 8);
      const cy = Math.floor(py / 8);
      const cell = this.cell(cx, cy);
      const lx = px - cx * 8;
      const ly = py - cy * 8;
      if (!cell || Math.abs(cell.parts[ly * 8 + lx]! - base) > STEP_MAX) continue;
      const n = (ly / NODE_STEP) * NODES + lx / NODE_STEP;
      let v = cell.nodes[n]!;
      if (Number.isNaN(v)) {
        cell.nodes[n] = this.slope(px, py);
        v = cell.nodes[n]!;
      }
      sum += v * w;
      weights += w;
    }
    return weights > 0 ? Math.min(base + CLAMP, Math.max(base - CLAMP, sum / weights)) : base;
  }

  private cell(cx: number, cy: number): EvenCell | null {
    const { cellsX, cellsY, walk } = this.ground;
    const idx = cy * cellsX + cx;
    if (cx < 0 || cy < 0 || cx >= cellsX || cy >= cellsY) return null;
    if (idx === this.last) return this.known;
    let cell = this.cells.get(idx);
    if (cell === undefined) {
      if (this.cells.size >= MAX_CELLS) this.cells.clear();
      cell =
        walk[idx] === 1
          ? { parts: new Float32Array(64), nodes: new Float32Array(NODES * NODES).fill(NaN) }
          : null;
      if (cell) {
        for (let i = 0; i < cell.parts.length; i++) {
          cell.parts[i] = groundHeight(this.ground, (cx * 8 + (i % 8) + 0.5) * PART, (cy * 8 + Math.floor(i / 8) + 0.5) * PART);
        }
      }
      this.cells.set(idx, cell);
    }
    this.last = idx;
    this.known = cell;
    return cell;
  }

  private slope(px: number, py: number): number {
    const { near, open } = this;
    const x0 = px - RADIUS;
    const y0 = py - RADIUS;
    for (let cy = Math.floor(y0 / 8); cy * 8 < y0 + SIDE; cy++) {
      for (let cx = Math.floor(x0 / 8); cx * 8 < x0 + SIDE; cx++) {
        const parts = this.cell(cx, cy)?.parts;
        const xs = Math.max(x0, cx * 8);
        const xe = Math.min(x0 + SIDE, (cx + 1) * 8);
        for (let yy = Math.max(y0, cy * 8); yy < Math.min(y0 + SIDE, (cy + 1) * 8); yy++) {
          const row = (yy - y0) * SIDE - x0;
          const src = (yy - cy * 8) * 8 - cx * 8;
          for (let xx = xs; xx < xe; xx++) near[row + xx] = parts ? parts[src + xx]! : NaN;
        }
      }
    }
    const center = near[180]!;
    let lo = 0;
    let hi = 0;
    for (const tap of KERNEL) {
      const dh = near[tap.at]! - center;
      const ok = Math.abs(dh) <= STEP_MAX + STEP_PER_PART * tap.far;
      near[tap.at] = dh;
      open[tap.at] = +!!ok;
      if (ok) {
        if (dh < lo) lo = dh;
        else if (dh > hi) hi = dh;
      }
    }
    if (lo === 0 && hi === 0) return center;
    let want = 1;
    if (hi - lo > STEP_MAX) {
      want = 2;
      this.reach(180);
    }
    let sw = 0;
    let sx = 0;
    let sy = 0;
    let sh = 0;
    let sxx = 0;
    let sxy = 0;
    let syy = 0;
    let sxh = 0;
    let syh = 0;
    for (const { at, dx, dy, weight } of KERNEL) {
      if (open[at] !== want) continue;
      const h = near[at]!;
      const wx = weight * dx;
      const wy = weight * dy;
      sw += weight;
      sx += wx;
      sy += wy;
      sh += weight * h;
      sxx += wx * dx;
      sxy += wx * dy;
      syy += wy * dy;
      sxh += wx * h;
      syh += wy * h;
    }
    const mx = sx / sw;
    const my = sy / sw;
    const mh = sh / sw;
    const vxx = sxx / sw - mx * mx + RIDGE;
    const vyy = syy / sw - my * my + RIDGE;
    const vxy = sxy / sw - mx * my;
    const cxh = sxh / sw - mx * mh;
    const cyh = syh / sw - my * mh;
    const det = vxx * vyy - vxy * vxy;
    return center + mh - ((cxh * vyy - cyh * vxy) * mx + (cyh * vxx - cxh * vxy) * my) / det;
  }

  private reach(start: number): void {
    const { near, open, queue } = this;
    let length = 1;
    const visit = (to: number, from: number): void => {
      if (open[to] === 1 && Math.abs(near[to]! - near[from]!) <= STEP_MAX) {
        open[to] = 2;
        queue[length++] = to;
      }
    };
    queue[0] = start;
    open[start] = 2;
    for (let i = 0; i < length; i++) {
      const at = queue[i]!;
      const col = at % SIDE;
      if (col > 0) visit(at - 1, at);
      if (col < 18) visit(at + 1, at);
      if (at >= SIDE) visit(at - SIDE, at);
      if (at < 342) visit(at + SIDE, at);
    }
  }
}

const SEARCH_SLACK = 1.6;
const SEARCH_EXTRA = 14;
const DIAGONAL = Math.SQRT2;
const KEY = 65536;

interface CellRules {
  free(x: number, y: number): boolean;
  level(x1: number, y1: number, x2: number, y2: number): boolean;
}

function reachable(rules: CellRules, from: Cell, to: Cell): { x: number; y: number; cost: number }[] {
  const dist = (x: number, y: number): number => {
    const ax = Math.abs(x - from[0]);
    const ay = Math.abs(y - from[1]);
    return Math.max(ax, ay) + (DIAGONAL - 1) * Math.min(ax, ay);
  };
  const budget = dist(...to) * SEARCH_SLACK + SEARCH_EXTRA;
  const costs = new Map<number, number>([[from[1] * KEY + from[0], 0]]);
  const found: { x: number; y: number; cost: number }[] = [];
  const buckets: number[][] = [[from[1] * KEY + from[0]]];
  for (let b = 0; b < buckets.length; b++) {
    for (const at of buckets[b] ?? []) {
      const x = at % KEY;
      const y = Math.floor(at / KEY);
      const cost = costs.get(at)!;
      const stuck = !rules.free(x, y);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((!dx && !dy) || x + dx < 0 || y + dy < 0 || !canStep(rules, x, y, dx, dy, stuck)) continue;
          const next = cost + (dx && dy ? DIAGONAL : 1);
          const key = (y + dy) * KEY + x + dx;
          if (next > budget || next >= (costs.get(key) ?? Infinity)) continue;
          costs.set(key, next);
          (buckets[Math.floor(next)] ??= []).push(key);
        }
      }
    }
  }
  for (const [at, cost] of costs) {
    const x = at % KEY;
    const y = Math.floor(at / KEY);
    if (rules.free(x, y) && cost <= dist(x, y) * SEARCH_SLACK + SEARCH_EXTRA) found.push({ x, y, cost });
  }
  return found;
}

function canStep(rules: CellRules, x: number, y: number, dx: number, dy: number, stuck: boolean): boolean {
  if (stuck) return !(dx && dy);
  const nx = x + dx;
  const ny = y + dy;
  return (
    rules.free(nx, ny) &&
    rules.level(x, y, nx, ny) &&
    !(
      dx &&
      dy &&
      !(
        rules.free(nx, y) &&
        rules.free(x, ny) &&
        rules.level(x, y, nx, y) &&
        rules.level(x, y, x, ny) &&
        rules.level(nx, y, nx, ny) &&
        rules.level(x, ny, nx, ny)
      )
    )
  );
}

interface HeapNode {
  at: number;
  f: number;
}

/** `near`: how many cells from the goal will do. */
function findPath(rules: CellRules, from: Cell, to: Cell, near = rules.free(...to) ? 0 : 1, slack = SEARCH_SLACK): Cell[] | null {
  const dist = (x: number, y: number): number => {
    const ax = Math.abs(x - to[0]);
    const ay = Math.abs(y - to[1]);
    return Math.max(ax, ay) + (DIAGONAL - 1) * Math.min(ax, ay);
  };
  const budget = dist(...from) * slack + SEARCH_EXTRA;
  const key = (x: number, y: number): number => y * KEY + x;
  const costs = new Map<number, number>([[key(...from), 0]]);
  const parent = new Map<number, number>();
  const closed = new Set<number>();
  const heap: HeapNode[] = [{ at: key(...from), f: dist(...from) }];
  const push = (node: HeapNode): void => {
    let i = heap.push(node) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p]!.f <= node.f) break;
      heap[i] = heap[p]!;
      i = p;
    }
    heap[i] = node;
  };
  const pop = (): HeapNode => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (!heap.length) return top;
    let i = 0;
    for (;;) {
      let c = i * 2 + 1;
      if (c >= heap.length) break;
      if (c + 1 < heap.length && heap[c + 1]!.f < heap[c]!.f) c++;
      if (heap[c]!.f >= last.f) break;
      heap[i] = heap[c]!;
      i = c;
    }
    heap[i] = last;
    return top;
  };
  while (heap.length) {
    const { at } = pop();
    if (closed.has(at)) continue;
    closed.add(at);
    const x = at % KEY;
    const y = Math.floor(at / KEY);
    const stuck = !rules.free(x, y);
    if (!stuck && Math.abs(x - to[0]) <= near && Math.abs(y - to[1]) <= near) {
      const path: Cell[] = [];
      for (let n: number | undefined = at; n !== undefined; n = parent.get(n)) path.push([n % KEY, Math.floor(n / KEY)]);
      return path.reverse();
    }
    const cost = costs.get(at)!;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if ((!dx && !dy) || nx < 0 || ny < 0 || !canStep(rules, x, y, dx, dy, stuck)) continue;
        const g = cost + (dx && dy ? DIAGONAL : 1);
        const f = g + dist(nx, ny);
        const k = key(nx, ny);
        if (f > budget || g >= (costs.get(k) ?? Infinity)) continue;
        costs.set(k, g);
        parent.set(k, at);
        push({ at: k, f });
      }
    }
  }
  return null;
}

const HEADER = 20;
const EDGE_BACK = 0.05;
const LEVEL_MAX = 100;
const BESIDE_SHARE = 0.75;
const BESIDE_MARGIN = 2;

export async function parseTerrain(
  bytes: Uint8Array,
  yieldTurn?: () => Promise<void> | undefined,
): Promise<GridTerrain> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("gzip"));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const view = new DataView(raw.buffer);
  if (view.getUint16(0, true) !== 2) throw Error(`terrain version ${view.getUint16(0, true)} is not known`);
  const cellsX = view.getUint16(2, true);
  const cellsY = view.getUint16(4, true);
  const patchCount = view.getUint32(16, true);
  const base = view.getFloat32(8, true);
  const scale = view.getFloat32(12, true);
  const count = cellsX * cellsY;
  const decode = (
    out: Float32Array,
    offset: number,
    plane: number,
    width: number,
    start: number,
    acc: Uint16Array = new Uint16Array(width).fill(start),
    from = 0,
    to = out.length,
  ): void => {
    for (let i = from, run = 0; i < to; i++) {
      const col = i % width;
      if (col === 0) run = 0;
      run += raw[offset + i]! | (raw[offset + plane + i]! << 8);
      acc[col] = acc[col]! + run;
      out[i] = base + acc[col]! * scale;
    }
  };
  const heights = new Float32Array(count);
  const walk = new Uint8Array(count);
  const patches = new Map<number, Float32Array>();
  const acc = new Uint16Array(cellsX);
  const slice = cellsX * 16;
  for (let i = 0; i < count; i += slice) {
    decode(heights, HEADER, count, cellsX, 0, acc, i, Math.min(count, i + slice));
    const turn = yieldTurn?.();
    if (turn) await turn;
  }
  const walkBits = HEADER + 2 * count;
  const patchBits = walkBits + Math.ceil(count / 8);
  const patchData = patchBits + Math.ceil(count / 8);
  for (let i = 0; i < count; i++) {
    if (i % 4096 == 0) {
      const turn = yieldTurn?.();
      if (turn) await turn;
    }
    walk[i] = (raw[walkBits + (i >> 3)]! >> (i & 7)) & 1;
    if (!((raw[patchBits + (i >> 3)]! >> (i & 7)) & 1)) continue;
    const patch = new Float32Array(81);
    decode(patch, patchData + patches.size * 81, patchCount * 81, 9, Math.round((heights[i]! - base) / scale));
    patches.set(i, patch);
  }
  const extraWalk = patchData + 2 * patchCount * 81;
  const walk2 = raw.length > extraWalk ? new Uint8Array(count) : undefined;
  if (walk2) {
    for (let i = 0; i < count; i++) {
      if (i % 65536 == 0) {
        const turn = yieldTurn?.();
        if (turn) await turn;
      }
      walk2[i] = (raw[extraWalk + (i >> 3)]! >> (i & 7)) & 1;
    }
  }
  return new GridTerrain({ cellsX, cellsY, heights, walk, patches }, walk2);
}

const cellOf = (p: Point): Cell => [Math.floor(p.x / CELL), Math.floor(p.y / CELL)];

export class GridTerrain {
  sizeX: number;
  sizeY: number;
  cellsX: number;
  cellsY: number;
  walk: Uint8Array;
  ground: Ground;
  occupied = new Set<number>();
  even: EvenGround;

  constructor(ground: Ground, walk?: Uint8Array) {
    this.ground = ground;
    this.even = new EvenGround(ground);
    ({ cellsX: this.cellsX, cellsY: this.cellsY, walk: this.walk } = ground);
    if (walk) this.walk = walk;
    this.sizeX = ground.cellsX * CELL;
    this.sizeY = ground.cellsY * CELL;
  }

  heightAt(x: number, y: number): number {
    return groundHeight(this.ground, x, y);
  }

  occupy(cells: Iterable<Cell>): void {
    this.occupied.clear();
    for (const [x, y] of cells) if (x >= 0 && x < this.cellsX) this.occupied.add(y * this.cellsX + x);
  }

  evenAt(x: number, y: number): number {
    return this.even.heightAt(x, y);
  }

  close(cells: Iterable<Cell>): void {
    if (this.walk === this.ground.walk) this.walk = this.walk.slice();
    for (const [x, y] of cells) {
      if (x >= 0 && y >= 0 && x < this.cellsX && y < this.cellsY) this.walk[y * this.cellsX + x] = 0;
    }
  }

  walkable(x: number, y: number): boolean {
    return this.free(Math.floor(x / CELL), Math.floor(y / CELL));
  }

  get parts(): { ground: Ground; walk: Uint8Array } {
    return { ground: this.ground, walk: this.walk };
  }

  lastWalkable(from: Point, to: Point): Point {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    let cx = Math.floor(from.x / CELL);
    let cy = Math.floor(from.y / CELL);
    const ex = Math.floor(to.x / CELL);
    const ey = Math.floor(to.y / CELL);
    const sx = Math.sign(dx);
    const sy = Math.sign(dy);
    const stepX = sx === 0 ? Infinity : CELL / Math.abs(dx);
    const stepY = sy === 0 ? Infinity : CELL / Math.abs(dy);
    let tx = sx === 0 ? Infinity : ((cx + +(sx > 0)) * CELL - from.x) / dx;
    let ty = sy === 0 ? Infinity : ((cy + +(sy > 0)) * CELL - from.y) / dy;
    let ok = this.free(cx, cy);
    let height = this.middle(cx, cy);
    for (let n = Math.abs(ex - cx) + Math.abs(ey - cy); n > 0; n--) {
      let t: number;
      if (tx < ty) {
        t = tx;
        tx += stepX;
        cx += sx;
      } else {
        t = ty;
        ty += stepY;
        cy += sy;
      }
      const free = this.free(cx, cy);
      const h = free ? this.middle(cx, cy) : height;
      if (free && !(ok && Math.abs(h - height) > LEVEL_MAX)) {
        ok = true;
        height = h;
      } else if (ok) {
        const k = Math.max(0, t - EDGE_BACK / Math.hypot(dx, dy));
        return { x: from.x + dx * k, y: from.y + dy * k };
      }
    }
    return ok ? { x: to.x, y: to.y } : { x: from.x, y: from.y };
  }

  /** With `near` the way ends that many cells from `to`, and is empty when already there; `slack` is how much longer than the straight line it may be. */
  way(from: Point, to: Point, near?: number, slack?: number): Point[] | null {
    const cells = findPath(this.cells, cellOf(from), cellOf(to), near, slack);
    if (!cells) return null;
    const points = cells.map(([x, y]) => ({ x: (x + 0.5) * CELL, y: (y + 0.5) * CELL }));
    const out: Point[] = [];
    points[0] = { x: from.x, y: from.y };
    if (near === undefined && this.walkable(to.x, to.y)) points[points.length - 1] = { x: to.x, y: to.y };
    if (points.length === 1) return near === undefined ? null : [];
    const straight = (a: Point, b: Point): boolean => {
      const end = this.lastWalkable(a, b);
      return Math.hypot(end.x - b.x, end.y - b.y) < 1;
    };
    for (let i = 0; i < points.length - 1; ) {
      let j = points.length - 1;
      while (j > i + 1 && !straight(points[i]!, points[j]!)) j--;
      out.push(points[j]!);
      i = j;
    }
    return out;
  }

  beside(from: Point, target: Point, range: number, maxRange: number): Point | null {
    const d = Math.hypot(target.x - from.x, target.y - from.y);
    if (d <= range) return { x: from.x, y: from.y };
    const k = (range * BESIDE_SHARE) / d;
    const goal = { x: target.x + (from.x - target.x) * k, y: target.y + (from.y - target.y) * k };
    const end = this.lastWalkable(from, goal);
    if (Math.hypot(end.x - goal.x, end.y - goal.y) < 1 || (this.walkable(goal.x, goal.y) && this.way(from, goal))) return goal;
    let best: Point | null = null;
    let bestCost = Infinity;
    for (const { x, y, cost } of reachable(this.cells, cellOf(from), cellOf(target))) {
      const p = {
        x: Math.min(Math.max(target.x, x * CELL + BESIDE_MARGIN), (x + 1) * CELL - BESIDE_MARGIN),
        y: Math.min(Math.max(target.y, y * CELL + BESIDE_MARGIN), (y + 1) * CELL - BESIDE_MARGIN),
      };
      const dist = Math.hypot(p.x - target.x, p.y - target.y);
      if (dist > maxRange) continue;
      const score = dist <= range - 1 ? cost : 1e6 + dist;
      if (score < bestCost) [best, bestCost] = [p, score];
    }
    return best;
  }

  cells: CellRules = {
    free: (x, y) => this.free(x, y),
    level: (x1, y1, x2, y2) => Math.abs(this.middle(x1, y1) - this.middle(x2, y2)) <= LEVEL_MAX,
  };

  middle(x: number, y: number): number {
    return this.ground.heights[y * this.cellsX + x] ?? 0;
  }

  free(x: number, y: number): boolean {
    return (
      x >= 0 &&
      y >= 0 &&
      x < this.cellsX &&
      y < this.cellsY &&
      this.walk[y * this.cellsX + x] === 1 &&
      !this.occupied.has(y * this.cellsX + x) &&
      !isBlockedCell(x, y)
    );
  }
}
