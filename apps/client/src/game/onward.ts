import { Mesh, Vector3, type Matrix4, type Object3D } from "three";
import { closePens } from "../app/pens.js";
import { joinFrame } from "@laxelore/protocol/frames.js";
import { GridTerrain } from "../data/terrain.js";
import { decodeMessage, type ServerMsg } from "@laxelore/protocol/messages.js";
import {
  ALL_GATES,
  NO_SHIFT,
  applyShift,
  composeShift,
  gateLocal,
  gateShape,
  gateShift,
  invertShift,
  otherSideAny,
  shiftYaw,
  type Gate,
  type GateShape,
  type Shift,
} from "./shift.js";
import { turnTaker, yieldTurn } from "./turns.js";
import { isStill, shiftMapper, shiftMatrix, shiftMessage } from "../engine/view.js";

interface Local {
  along: number;
  beside: number;
}
interface XY {
  x: number;
  y: number;
}
interface XYZ extends XY {
  z: number;
}

const WARP_SAME_MAP = 2;
const FRONT_DEPTH = 24;
const SIDE_SLACK = 2;
const NEAR_SEEN = 20;
const SEEN_SLACK = 6;
const WINDOW_SLACK = 1.5;

const withinSide = (shape: GateShape, l: Local): boolean => Math.abs(l.beside) <= shape.side + SIDE_SLACK;
const inFront = (shape: GateShape, l: Local): boolean => l.along > 0 && l.along <= FRONT_DEPTH && withinSide(shape, l);

function passes(shape: GateShape, a: Local, b: Local, width: number): boolean {
  return b.along <= 0
    ? false
    : a.along > 0
      ? inFront(shape, a)
      : Math.abs(a.beside + ((b.beside - a.beside) * a.along) / (a.along - b.along)) <= width;
}

const flip = (l: Local): Local => ({ along: -l.along, beside: -l.beside });

const seenAcross = (shape: GateShape, a: Local, b: Local, apart: boolean): boolean =>
  !apart ||
  Math.min(Math.hypot(a.along, a.beside), Math.hypot(b.along, b.beside)) <= NEAR_SEEN ||
  passes(shape, a, b, shape.side + SEEN_SLACK);

function seenThrough(shape: GateShape, a: Local, mid: Local, b: Local, apart: boolean): boolean {
  if (withinSide(shape, b) && Math.abs(b.along) <= shape.outside) return true;
  const crossed = passes(shape, a, mid, shape.side + SIDE_SLACK);
  return (
    ((crossed
      ? passes(shape, flip(mid), flip(b), apart ? shape.side : shape.window.wide + WINDOW_SLACK)
      : passes(shape, mid, b, apart ? shape.window.wide + WINDOW_SLACK : shape.side)) !==
      crossed) ===
    apart
  );
}

const TOLD_REACH = 40;

export interface Home {
  id: number;
  own: GridTerrain;
  home: Shift;
  up: number;
}

const nearWalk = ({ own, home }: Home, x: number, y: number, r: number): boolean => {
  const { ground, walk } = own.parts;
  const p = applyShift(home, { x, y });
  const cx = Math.floor(p.x / 25);
  const cy = Math.floor(p.y / 25);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const nx = cx + dx;
      const ny = cy + dy;
      const i = ny * ground.cellsX + nx;
      if (nx >= 0 && ny >= 0 && nx < ground.cellsX && ny < ground.cellsY && (ground.walk[i] || walk[i])) return true;
    }
  }
  return false;
};

abstract class TwoLands extends GridTerrain {
  homes: Home[];
  gate: Gate | null;
  shape: GateShape | null;
  floor: number;

  constructor(homes: Home[], gate: Gate | null) {
    super(homes[0]!.own.parts.ground, homes[0]!.own.parts.walk);
    this.homes = homes;
    this.gate = gate;
    this.shape = homes.length > 1 && gate ? gateShape(gate) : null;
    this.floor = this.shape ? gate!.at[1] * 25 + this.shape.above + homes[0]!.up : 0;
  }

  abstract which(x: number, y: number, l: Local, stay: boolean): number;

  at(x: number, y: number): Local {
    if (!this.shape) return { along: -Infinity, beside: 0 };
    const p = applyShift(this.homes[0]!.home, { x, y });
    return gateLocal(this.gate!, p.x, p.y);
  }

  inside(k: number, x: number, y: number, l: Local): boolean {
    const { shape } = this;
    return (
      shape !== null &&
      Math.abs(l.along) < shape.outside &&
      withinSide(shape, l) &&
      (Math.abs(l.beside) <= shape.side || !nearWalk(this.homes[k]!, x, y, 0))
    );
  }

  override heightAt(x: number, y: number): number {
    return this.high(x, y, false);
  }

  override evenAt(x: number, y: number): number {
    return this.high(x, y, true);
  }

  high(x: number, y: number, even: boolean): number {
    const l = this.at(x, y);
    return this.highOf(this.which(x, y, l, false), x, y, l, even);
  }

  highOf(k: number, x: number, y: number, l: Local, even: boolean): number {
    const { shape } = this;
    const far = Math.abs(l.along);
    const h = (j: number): number => {
      const { own, home, up } = this.homes[j]!;
      const p = applyShift(home, { x, y });
      return (even ? own.evenAt(p.x, p.y) : own.heightAt(p.x, p.y)) + up;
    };
    return this.inside(k, x, y, l)
      ? far <= shape!.floor
        ? this.floor
        : this.floor + ((h(+(l.along > 0)) - this.floor) * (far - shape!.floor)) / (shape!.outside - shape!.floor)
      : h(k);
  }

  override middle(x: number, y: number): number {
    return this.heightAt((x + 0.5) * 25, (y + 0.5) * 25);
  }

  override free(cx: number, cy: number): boolean {
    const { shape } = this;
    const x = (cx + 0.5) * 25;
    const y = (cy + 0.5) * 25;
    const l = this.at(x, y);
    return (
      (shape !== null && Math.abs(l.along) <= shape.outside && Math.abs(l.beside) <= shape.side) ||
      this.openIn(this.which(x, y, l, true), x, y)
    );
  }

  openIn(k: number, x: number, y: number): boolean {
    const { own, home } = this.homes[k]!;
    const p = applyShift(home, { x, y });
    return own.walkable(p.x, p.y);
  }
}

class OneSide extends TwoLands {
  one: number;

  constructor(homes: Home[], gate: Gate | null, one: number) {
    super(homes, gate);
    this.one = one;
  }

  which(x: number, y: number, l: Local): number {
    const { one, shape } = this;
    return inFront(shape!, one ? { along: -l.along, beside: l.beside } : l) && !nearWalk(this.homes[one]!, x, y, 0)
      ? 1 - one
      : one;
  }
}

export interface Land {
  id: number;
  out: Shift;
  map: LandMap;
  terrain: GridTerrain;
}

export interface LandMap {
  mapId: number;
  root: Object3D;
  solids?: { clear(from: XYZ, to: XYZ): number } | null;
  gentle?: boolean;
  place(matrix: Matrix4): void;
  release(): void;
}

export interface Sight {
  sizeX: number;
  sizeY: number;
  heightAt(x: number, y: number): number;
  walkable(x: number, y: number): boolean;
}

export class JoinedTerrain extends TwoLands {
  figures: OneSide[] = [];
  looked: { from: XY; dir: XY; other: boolean } | null = null;
  stay = false;

  constructor(here: { id?: number; terrain: GridTerrain; out: Shift }, land: Land | null, gate: Gate | null) {
    super(
      [here, ...(land ? [land] : [])].map(({ id = 0, terrain, out }) => ({ id, own: terrain, home: invertShift(out), up: out.z })),
      gate,
    );
  }

  which(x: number, y: number, l: Local, stay: boolean): number {
    const { shape, homes } = this;
    return !shape || l.along <= 0
      ? 0
      : inFront(shape, l)
        ? 1
        : (stay && this.stay) || nearWalk(homes[0]!, x, y, 1) || !nearWalk(homes[1]!, x, y, 1)
          ? 0
          : 1;
  }

  beyond(p: XY): boolean {
    return this.which(p.x, p.y, this.at(p.x, p.y), false) === 1;
  }

  of(id: number): GridTerrain {
    if (!this.shape) return this;
    const k = +(id === this.homes[1]!.id);
    return (this.figures[k] ??= new OneSide(this.homes, this.gate, k));
  }

  apart(id: number): boolean {
    return this.shape !== null && id === this.homes[1]!.id;
  }

  shows(a: XY, id: number, b: XY, mid?: XY): boolean {
    const { shape } = this;
    if (!shape) return true;
    const la = this.at(a.x, a.y);
    const lb = this.at(b.x, b.y);
    const apart = this.apart(id);
    return mid ? seenThrough(shape, la, this.at(mid.x, mid.y), lb, apart) : seenAcross(shape, la, lb, apart);
  }

  sight(p: XY, ray?: { origin: XYZ; dir: XYZ }): Sight {
    const { shape, gate, sizeX, sizeY } = this;
    if (!shape) return this;
    const lp = this.at(p.x, p.y);
    const width = shape.side + 0.5;
    const { low, high } = shape.window;
    const origin = ray?.origin ?? p;
    const lo = this.at(origin.x, origin.y);
    const across = ray !== undefined && passes(shape, lp, lo, width);
    let seen = false;
    if (ray) {
      const { origin: o, dir } = ray;
      const step = this.at(o.x + dir.x * 25, o.y + dir.y * 25).along - lo.along;
      const t = step ? (-lo.along / step) * 25 : -1;
      const h = (o.z + dir.z * t) / 25 - gate!.at[1] - this.homes[0]!.up / 25;
      seen =
        (across ? t > 0 : t > 0 && lo.along <= 0) &&
        Math.abs(this.at(o.x + dir.x * t, o.y + dir.y * t).beside) <= shape.window.wide &&
        h >= low &&
        h <= high;
      this.looked = { from: { x: o.x, y: o.y }, dir: { x: dir.x, y: dir.y }, other: seen !== across };
    }
    const side = (l: Local): number =>
      (ray ? (seen && l.along > 0 != lo.along > 0) !== across : passes(shape, lp, l, width)) ? 1 : 0;
    return {
      sizeX,
      sizeY,
      heightAt: (x, y) => {
        const l = this.at(x, y);
        return this.highOf(side(l), x, y, l, false);
      },
      walkable: (x, y) => this.openIn(side(this.at(x, y)), x, y),
    };
  }

  aims(p: XY): boolean {
    const { looked } = this;
    if (looked && !looked.other) {
      const dx = p.x - looked.from.x;
      const dy = p.y - looked.from.y;
      const len = Math.hypot(looked.dir.x, looked.dir.y);
      if (dx * looked.dir.x + dy * looked.dir.y > 0 && Math.abs(dx * looked.dir.y - dy * looked.dir.x) < len) return false;
    }
    return this.beyond(p);
  }

  staying<T>(p: XY, fn: () => T): T {
    this.stay = !this.aims(p);
    try {
      return fn();
    } finally {
      this.stay = false;
    }
  }

  override way(from: XY, to: XY, near?: number, slack?: number): XY[] | null {
    return this.staying(to, () => super.way(from, to, near, slack));
  }

  override beside(from: XY, target: XY, range: number, maxRange: number): XY | null {
    return this.staying(target, () => super.beside(from, target, range, maxRange));
  }

  override occupy(cells: Iterable<[number, number]>): void {
    this.homes[0]!.own.occupy(cells);
  }

  told(from: XY, to: XY): XY {
    const a = this.at(from.x, from.y).along;
    const b = this.at(to.x, to.y).along;
    if (b <= TOLD_REACH || !this.beyond(to)) return to;
    const k = Math.max(0, (TOLD_REACH - a) / (b - a));
    return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
  }
}

const GATES_MSG = 48270;
const CROSS_MSG = 48271;
const BESIDE_MSG = 48272;
const WARP = 34003;
const WINDOWS_WARP = 48;
const LOAD_NEAR = 60;
const LOAD_AT = 13;
const KEEP_FAR = 112;
const ASK_NEAR = 60;
const STEP_MIN = 3;
const UNASK_FAR = 63;
const ASK_AGAIN_MS = 5e3;
const WATCH_FAR = 100;
const WALK_MIN = 8;
const STRAIGHT = 0.96;
const EARLY_SECONDS = 20;
const HEADING = 0.7;
const EARLY_MAX = 190;
const EARLY_KEEP = 205;
const DIRECT = new Set(["createNpc", "createMonster", "setTargetPos", "skillPlace"]);
const POSITION_AT: Record<number, number> = {
  33504: 44,
  33506: 44,
  34043: 44,
  33505: 28,
  33510: 28,
  33513: 28,
  33514: 28,
  33516: 28,
  33517: 28,
};
const DOORS_NEAR = 30;
const SWITCH_MARGIN = 10;
const SWITCH_FAR = 36;
const THROUGH = 1;
const RETRY_MS = 3e4;

interface Next {
  gate: Gate;
  since: number;
  land: Land | null;
  shown: boolean;
  asked: boolean;
  allowed: boolean;
}

interface Walk {
  gate: Gate;
  most: number;
  x: number;
  y: number;
}

export interface OnwardEntity {
  id: number;
  pos: XY & { z?: number };
  dead: boolean;
  moveSpeed: number;
  facing: number;
}

export interface OnwardSim {
  self: { id: number } | null | undefined;
  entity(id: number): OnwardEntity | null | undefined;
  apply(msg: ServerMsg): void;
  applyFrom?(msg: ServerMsg, mapId: number, mapper: ReturnType<typeof shiftMapper>): void;
  ground?(terrain: GridTerrain): void;
  tellPlace?(): void;
}

export interface OnwardDoors {
  state: { part: number };
  through: Gate | null;
  carry(mapId: number, matrix: Matrix4): void;
}

export interface OnwardRenderer {
  newGround(terrain: GridTerrain): void;
  warm(mesh: Mesh): Promise<unknown>;
  rehearse(): Promise<unknown>;
  lands(
    view: {
      at: Vector3;
      out: Vector3;
      lands: LandMap[];
      open: () => number;
      window: GateShape["window"];
    } | null,
    ground: GridTerrain | false,
    solids: { clear(from: XYZ, to: XYZ): number } | null,
  ): void;
  crossed(terrain: GridTerrain): void;
}

export interface OnwardOptions {
  session: {
    onRaw(listener: (bytes: Uint8Array) => void): () => void;
    sendRaw(bytes: Uint8Array): void;
    tellRaw?(bytes: Uint8Array): void;
  };
  world: {
    sim: OnwardSim;
    assets: {
      hasMap(mapId: number): boolean;
      loadMap(mapId: number, at: undefined, near: XYZ, beside: boolean): Promise<LandMap>;
    };
    renderer: OnwardRenderer;
    doors?: OnwardDoors | null;
    loadTerrain(mapId: number, yieldTurn?: () => Promise<void> | undefined): Promise<GridTerrain>;
    fxBeside(map: LandMap | null, terrain?: GridTerrain): Promise<unknown> | void;
    fxCrossed(mapId: number): void;
  };
  wanted(): boolean;
  early?(): boolean;
  ground(terrain: GridTerrain): void;
  flush(): void;
  changed(mapId: number, map: LandMap): void;
}

export class Onward {
  o: OnwardOptions;
  here: Land | null = null;
  next: Next | null = null;
  told: { id: number; out: Shift } = { id: 0, out: NO_SHIFT };
  run = 0;
  on = false;
  askAgain = -Infinity;
  notBefore = -Infinity;
  walk: Walk | null = null;
  came: XY | null = null;
  last: { gate: Gate; far: number } | null = null;
  was: Local | null = null;
  joined: JoinedTerrain | null = null;

  get shift(): Shift {
    return this.told.out;
  }

  log: { at: number; what: string }[] = [];

  constructor(o: OnwardOptions) {
    this.o = o;
    o.session.onRaw((bytes) => this.raw(bytes));
  }

  begin(id: number, map: LandMap, terrain: GridTerrain): void {
    if (this.here?.map === map) return;
    this.end();
    this.on = false;
    this.askAgain = -Infinity;
    this.here = { id, out: NO_SHIFT, map, terrain };
    this.told = { id, out: NO_SHIFT };
    const { sim } = this.o.world;
    const me = sim.self && sim.entity(sim.self.id);
    this.came = me ? { x: me.pos.x, y: me.pos.y } : null;
  }

  end(): void {
    this.drop(false);
    this.here = null;
    this.told = { id: 0, out: NO_SHIFT };
    this.walk = this.came = this.last = null;
  }

  dark(mapId: number): void {
    const { last, next, here } = this;
    if (!last || !here || last.gate.map !== here.id || last.gate.to !== mapId || last.far > LOAD_AT) return;
    const since = next ? `, begun ${((performance.now() - next.since) / 1e3).toFixed(1)} s before` : "";
    const why = this.o.wanted()
      ? this.on
        ? next?.gate === last.gate
          ? next.land
            ? next.shown
              ? next.allowed
                ? "the server did not wait"
                : "the server had not answered"
              : "its files were here, it was not ready to be drawn"
            : "its files were not here yet: the line"
          : performance.now() < this.notBefore
            ? "the next land could not be loaded"
            : "the next land was not asked for"
        : "the server has not said that its gates are on"
      : "switched off, or too little memory";
    this.note(`dark way to ${mapId}: ${why}${since}`);
    console.info(`Loading screen at the gate to map ${mapId}: ${why}${since}.`);
  }

  get away(): boolean {
    return this.here !== null && !isStill(this.here.out);
  }

  get state(): { here: number; told: number; next: number; shown: boolean; allowed: boolean } {
    return {
      here: this.here?.id ?? 0,
      told: this.told.id,
      next: this.next?.gate.to ?? 0,
      shown: this.next?.shown ?? false,
      allowed: this.next?.allowed ?? false,
    };
  }

  home<P extends XY>(p: P): P {
    return this.here && this.away ? applyShift(invertShift(this.here.out), { ...p }) : p;
  }

  send<M extends { t: string }>(msg: M): M {
    return this.here ? shiftMessage(msg, invertShift(this.here.out)) : msg;
  }

  receive(msg: ServerMsg): void {
    const { sim } = this.o.world;
    if (isStill(this.told.out) || msg.t === "initMChar" || !sim.applyFrom) sim.apply(msg);
    else if (msg.t === "warp") {
      const at = applyShift(this.told.out, { x: msg.tileX * 25, y: msg.tileY * 25 });
      sim.apply(msg.type === WARP_SAME_MAP && msg.mapId === this.told.id ? { ...msg, tileX: at.x / 25, tileY: at.y / 25 } : msg);
    }
    else sim.applyFrom(msg, this.told.id, shiftMapper(this.told.out));
  }

  frame(now: number): void {
    const { here, o } = this;
    const { sim } = o.world;
    const me = sim.self && sim.entity(sim.self.id);
    if (!here || !me) return;
    const at = this.home(me.pos);
    const far = (gate: Gate): number => {
      const l = gateLocal(gate, at.x, at.y);
      return Math.hypot(l.along + gateShape(gate).half, l.beside);
    };
    const early = o.early?.() ?? false;
    const nearest = ALL_GATES.filter((g) => g.map === here.id && otherSideAny(g) && o.world.assets.hasMap(g.to)).sort(
      (a, b) => far(a) - far(b),
    )[0];
    this.last = nearest ? { gate: nearest, far: far(nearest) } : null;
    if (this.next) {
      const { gate } = this.next;
      const d = far(gate);
      if (
        d > (early ? EARLY_KEEP : KEEP_FAR) ||
        !o.wanted() ||
        (nearest && nearest !== gate && d > SWITCH_FAR && far(nearest) < d - SWITCH_MARGIN)
      ) {
        this.drop(true);
        return;
      }
      if (this.next.asked && d > UNASK_FAR) {
        this.next.asked = this.next.allowed = false;
        this.tell(GATES_MSG, 0);
        o.world.renderer.newGround(this.ground());
      }
      if (this.next.shown && !this.next.asked && d < ASK_NEAR) {
        this.next.asked = true;
        this.tell(GATES_MSG, gate.to);
      }
      const l = gateLocal(gate, at.x, at.y);
      const { was } = this;
      this.was = l;
      if (this.next.allowed && !me.dead && l.along > THROUGH && this.wentThrough(gateShape(gate), was, l, me.pos)) this.cross();
      return;
    }
    if (!nearest) return;
    const d = far(nearest);
    const ahead = early ? Math.min(EARLY_MAX, (me.moveSpeed / 10) * EARLY_SECONDS) : 0;
    if (this.came && Math.hypot(at.x - this.came.x, at.y - this.came.y) > WALK_MIN * 25) this.came = null;
    if (d > Math.max(WATCH_FAR, ahead) || !o.wanted()) {
      this.walk = null;
      return;
    }
    if (!this.on && now > this.askAgain) {
      this.askAgain = now + ASK_AGAIN_MS;
      this.tell(GATES_MSG, 0);
    }
    if (this.walk?.gate !== nearest || d >= this.walk.most) this.walk = { gate: nearest, most: d, x: at.x, y: at.y };
    const walk = this.walk;
    const gained = walk.most - d;
    const walked = Math.hypot(at.x - walk.x, at.y - walk.y) / 25;
    const straight = walked > WALK_MIN && gained > walked * STRAIGHT;
    const heading =
      d < ahead &&
      ((walked > STEP_MIN && gained > walked * HEADING) ||
        (() => {
          const gx = nearest.at[0] * 25 - at.x;
          const gy = -nearest.at[2] * 25 - at.y;
          return this.came !== null && Math.cos(me.facing) * gx + Math.sin(me.facing) * gy > Math.hypot(gx, gy) * HEADING;
        })());
    if (d > LOAD_NEAR && walked > WALK_MIN && !straight) this.walk = { gate: nearest, most: d, x: at.x, y: at.y };
    if (
      ((d < LOAD_NEAR ? Math.min(walk.most, LOAD_NEAR) - d > STEP_MIN : straight) ||
        heading ||
        d < LOAD_AT ||
        (d < DOORS_NEAR && (!gateShape(nearest).doors || (o.world.doors?.state.part ?? 0) > 0))) &&
      this.on &&
      now > this.notBefore
    ) {
      void this.load(nearest, now);
    }
  }

  wentThrough(shape: GateShape, was: Local | null, now: Local, pos: XY): boolean {
    return (
      inFront(shape, now) ||
      (was !== null && was.along <= THROUGH && passes(shape, was, now, shape.side) && (this.joined?.beyond(pos) ?? false))
    );
  }

  async load(gate: Gate, now: number): Promise<void> {
    const run = ++this.run;
    const here = this.here!;
    const { world } = this.o;
    const next: Next = (this.next = { gate, since: performance.now(), land: null, shown: false, asked: false, allowed: false });
    const stale = (): boolean => run !== this.run;
    this.note(`load ${gate.to}`);
    try {
      const shift = gateShift(gate);
      const near = applyShift(shift, { x: gate.at[0] * 25, y: -gate.at[2] * 25, z: gate.at[1] * 25 });
      const terrainLoad = world.loadTerrain(gate.to, turnTaker()).then((t) => closePens(gate.to, t));
      terrainLoad.catch(() => {});
      const map = await world.assets.loadMap(gate.to, undefined, near, true);
      const terrain = await terrainLoad.catch((e: unknown) => {
        map.release();
        throw e;
      });
      if (stale()) {
        map.release();
        return;
      }
      const land: Land = (next.land = { id: gate.to, out: composeShift(invertShift(shift), here.out), map, terrain });
      map.place(shiftMatrix(land.out));
      this.note("loaded");
      await yieldTurn();
      if (stale()) return;
      this.lay();
      this.note("laid");
      await world.fxBeside(map, terrain);
      this.note("fx");
      const warmed = new WeakSet<Mesh>();
      for (let more = true; more && !stale(); ) {
        more = false;
        const meshes: Mesh[] = [];
        map.root.traverse((obj) => {
          if (obj instanceof Mesh && !warmed.has(obj)) meshes.push(obj);
        });
        for (const mesh of meshes) {
          if (stale()) return;
          warmed.add(mesh);
          more = true;
          const t0 = performance.now();
          await world.renderer.warm(mesh);
          if (performance.now() - t0 > 60) {
            this.note(`slow: ${mesh.name || mesh.parent?.name || mesh.type} ${Math.round(performance.now() - t0)} ms`);
          }
        }
      }
      if (stale()) return;
      this.note("things");
      await world.renderer.rehearse();
      if (stale()) return;
      next.shown = true;
      this.note("shown");
    } catch (e) {
      if (stale()) return;
      console.warn(`no way on to map ${gate.to}`, e);
      this.notBefore = now + RETRY_MS;
      this.drop(true);
    }
  }

  lay(): void {
    const here = this.here!;
    const next = this.next!;
    const land = next.land!;
    const { renderer, doors } = this.o.world;
    const gate = next.gate;
    const at = applyShift(here.out, { x: gate.at[0] * 25, y: -gate.at[2] * 25, z: gate.at[1] * 25 });
    const yaw = (gate.turn * Math.PI) / 2 + shiftYaw(here.out);
    const solids = solidsClear([here, land], gate, () => doors?.state.part ?? 1, () => +(this.here === land));
    const shape = gateShape(gate);
    if (doors) doors.through = shape.doors ? gate : null;
    renderer.lands(
      {
        at: new Vector3(at.x / 25, at.z / 25, -at.y / 25),
        out: new Vector3(-gate.front * Math.sin(yaw), 0, -gate.front * Math.cos(yaw)),
        lands: [here.map, land.map],
        open: () => (this.next?.shown ? (shape.doors ? (doors?.state.part ?? 1) : 1) : 0),
        window: shape.window,
      },
      here.terrain && this.ground(),
      solids,
    );
  }

  ground(): GridTerrain {
    const here = this.here!;
    const { next } = this;
    this.joined = next?.allowed && next.land ? new JoinedTerrain(here, next.land, next.gate) : null;
    const terrain = this.joined ?? (isStill(here.out) ? here.terrain : new JoinedTerrain(here, null, null));
    this.o.world.sim.ground?.(terrain);
    this.o.ground(terrain);
    return terrain;
  }

  cross(): void {
    const { world, flush, changed } = this.o;
    const { sim, renderer, doors } = world;
    const old = this.here!;
    const next = this.next!;
    const land = next.land!;
    sim.tellPlace?.();
    flush();
    this.tell(CROSS_MSG, land.id);
    const back = otherSideAny(next.gate)!;
    this.here = land;
    this.next = { gate: back, since: performance.now(), land: old, shown: true, asked: true, allowed: true };
    this.walk = this.was = null;
    old.map.gentle = true;
    land.map.gentle = false;
    renderer.crossed(this.ground());
    world.fxCrossed(land.id);
    if (doors) {
      doors.carry(land.id, shiftMatrix(land.out));
      doors.through = gateShape(back).doors ? back : null;
    }
    changed(land.id, land.map);
    sim.tellPlace?.();
    flush();
    this.note(`into ${land.id}`);
  }

  drop(tell: boolean): void {
    this.run++;
    const { next, o } = this;
    this.next = this.walk = this.was = null;
    if (!next) return;
    if (tell && next.asked) this.tell(GATES_MSG, 0);
    if (o.world.doors) o.world.doors.through = null;
    if (next.land && this.here) {
      void o.world.fxBeside(null);
      o.world.renderer.lands(null, this.ground(), solidsClear([this.here], null));
      next.land.map.release();
    }
    this.note(`without ${next.gate.to}`);
  }

  tell(id: number, value: number): void {
    const bytes = new Uint8Array(20);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, id, true);
    view.setUint32(4, bytes.length, true);
    view.setUint32(8, this.o.world.sim.self?.id ?? 0, true);
    view.setUint32(16, value, true);
    this.o.session.sendRaw(bytes);
  }

  raw(bytes: Uint8Array): void {
    if (bytes.length < 20) return;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const id = view.getUint32(0, true);
    const { next, here } = this;
    if (id !== GATES_MSG && id !== CROSS_MSG && id !== BESIDE_MSG) return;
    const mapId = view.getUint32(16, true);
    const land = here?.id === mapId ? here : next?.land?.id === mapId ? next.land : null;
    if (id === GATES_MSG) {
      if (!mapId && view.getUint32(20, true) === 2) {
        this.on = true;
        return;
      }
      if (!next?.land || mapId !== next.gate.to || view.getUint32(20, true) !== 1) return;
      next.allowed = true;
      this.o.world.renderer.newGround(this.ground());
      this.note("allowed");
    } else if (id === CROSS_MSG) {
      if (!land) return;
      this.told = { id: mapId, out: land.out };
      this.tellWindows(mapId, land);
    } else if (land) {
      const { sim } = this.o.world;
      const inner = { id: view.getUint32(20, true), body: bytes.subarray(24) };
      const msg = decodeMessage(inner);
      const fixed = DIRECT.has(msg.t) ? null : this.lies(inner.id, joinFrame(inner), land);
      if (fixed) this.o.session.tellRaw?.(fixed);
      if (msg.t !== "unknown") sim.applyFrom?.(msg, mapId, shiftMapper(land.out));
    }
  }

  lies(id: number, bytes: Uint8Array, land: Land): Uint8Array | null {
    const at = POSITION_AT[id];
    if (at === undefined || bytes.byteLength < at + 12) return bytes;
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    const p = applyShift(land.out, {
      x: view.getFloat32(at, true),
      y: view.getFloat32(at + 4, true),
      z: view.getFloat32(at + 8, true),
    });
    if (this.joined && land !== this.here && !this.joined.beyond(p)) return null;
    const q = applyShift(invertShift(this.told.out), p);
    view.setFloat32(at, q.x, true);
    view.setFloat32(at + 4, q.y, true);
    view.setFloat32(at + 8, q.z, true);
    return bytes;
  }

  tellWindows(mapId: number, { out }: { out: Shift }): void {
    const { sim } = this.o.world;
    const me = sim.self && sim.entity(sim.self.id);
    if (!me) return;
    const p = applyShift(invertShift(out), { ...me.pos });
    const bytes = new Uint8Array(32);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, WARP, true);
    view.setUint32(4, bytes.length, true);
    view.setUint32(8, me.id, true);
    view.setUint16(22, Math.floor(p.x / 25), true);
    view.setUint16(24, Math.floor(p.y / 25), true);
    view.setUint16(26, WINDOWS_WARP, true);
    view.setUint16(28, mapId, true);
    this.o.session.tellRaw?.(bytes);
  }

  note(what: string): void {
    this.log.push({ at: performance.now(), what });
    if (this.log.length > 200) this.log.shift();
  }
}

function solidsClear(
  lands: { map: LandMap; out: Shift }[],
  gate: Gate | null,
  doorPart: () => number = () => 0,
  flipped: () => number = () => 0,
): { clear(from: XYZ, to: XYZ): number } | null {
  const homes = lands.map(({ map, out }) => ({ solids: map.solids, home: invertShift(out) }));
  if (!homes.some((h) => h.solids)) return null;
  const a = { x: 0, y: 0, z: 0 };
  const b = { x: 0, y: 0, z: 0 };
  const copy = (src: XYZ, dst: XYZ): XYZ => {
    dst.x = src.x;
    dst.y = src.y;
    dst.z = src.z;
    return dst;
  };
  const clearIn = (k: number, from: XYZ, to: XYZ): number => {
    const { solids, home } = homes[k]!;
    return solids ? solids.clear(applyShift(home, copy(from, a)), applyShift(home, copy(to, b))) : 1;
  };
  if (!gate || lands.length < 2) return { clear: (from, to) => clearIn(0, from, to) };
  const mid = { x: 0, y: 0, z: 0 };
  const home0 = homes[0]!.home;
  const shape = gateShape(gate);
  const door = gate.front < 0 ? -shape.outside : shape.outside;
  return {
    clear(from, to) {
      const flip = flipped();
      const sign = flip ? -1 : 1;
      const plane = shape.doors && doorPart() > 0.5 ? door * sign : 0;
      const local = (p: XY): Local => {
        const h = applyShift(home0, { x: p.x, y: p.y });
        const l = gateLocal(gate, h.x, h.y);
        return { along: l.along * sign, beside: l.beside * sign };
      };
      const lf = local(from);
      const lt = local(to);
      const af = lf.along - plane;
      const at = lt.along - plane;
      const inside = af > 0 && withinSide(shape, lf) && (lf.along <= 0 || inFront(shape, lf));
      const k = inside ? 1 - flip : flip;
      const s = af / (af - at);
      if (
        af <= 0 == at <= 0 ||
        (af > 0 && !inside) ||
        !withinSide(shape, { along: plane, beside: lf.beside + (lt.beside - lf.beside) * s })
      ) {
        return clearIn(k, from, to);
      }
      mid.x = from.x + (to.x - from.x) * s;
      mid.y = from.y + (to.y - from.y) * s;
      mid.z = from.z + (to.z - from.z) * s;
      const c = clearIn(k, from, mid);
      return c < 1 ? c * s : s + clearIn(1 - k, mid, to) * (1 - s);
    },
  };
}
