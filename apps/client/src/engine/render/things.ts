import { Vector3 } from "three";
import type { Camera } from "three";
import { serverToScene } from "../../game/coords.js";
import { nameTitle } from "../../ui/name-title.js";
import { rayCapsule } from "../../game/pickmath.js";
import { stackBubbles } from "./label-layout.js";
import { LABEL_LIFT } from "./actor.js";
import type { Decals } from "./decals.js";
import type { Sprites } from "./sprites.js";
import type { FrameInfo, Hit } from "./actors.js";
import type { Rgb, Vec3 } from "../types.js";

export type ThingKind = "item" | "money" | "node" | "fire" | "board" | "post";

const THING_SIZES: Record<ThingKind, { height: number; radius: number; spot: number }> = {
  item: { height: 14, radius: 9, spot: 13 },
  money: { height: 14, radius: 9, spot: 13 },
  node: { height: 34, radius: 14, spot: 20 },
  fire: { height: 34, radius: 0, spot: 0 },
  board: { height: 74, radius: 26, spot: 0 },
  post: { height: 50, radius: 30, spot: 0 },
};

const THING_COLORS: Record<ThingKind, Rgb> = {
  item: { r: 0.66, g: 0.87, b: 1 },
  money: { r: 1, g: 0.86, b: 0.35 },
  node: { r: 0.66, g: 0.95, b: 0.55 },
  fire: { r: 1, g: 0.76, b: 0.45 },
  board: { r: 1, g: 0.93, b: 0.72 },
  post: { r: 1, g: 0.93, b: 0.72 },
};

const NOT_MINE: Rgb = { r: 0.72, g: 0.72, b: 0.72 };
const NAME_RANGE = 420;
const NAME_SIZE = 16;
const MAX_NAMES = 30;
const OWN_NAME_SIZE = 18;
const SHORT_LABELS = 600;
const MODEL_TOP = 4;

export interface Thing {
  id: number;
  kind: ThingKind;
  x: number;
  y: number;
  z: number;
  name?: string;
  mine?: boolean;
  tall?: number;
  thick?: number;
  shade?: { x: number; y: number; radius: number };
}

export interface ThingModels {
  has(id: number): boolean;
  heightOf(id: number): number | undefined;
}

interface Placed {
  thing: Thing;
  pos: Vec3;
  distance: number;
}

const titleOf = (id: number, name: string | undefined): { text: string; tint: Rgb } | null => nameTitle(id, name as string);

export class Things {
  models: ThingModels | undefined;

  constructor(models: ThingModels | undefined) {
    this.models = models;
  }

  list: Placed[] = [];
  terrain: { heightAt(x: number, y: number): number } | null = null;
  at = new Vector3();

  set(things: Iterable<Thing>): void {
    this.list = Array.from(things, (thing) => ({ thing, pos: this.place(thing), distance: Infinity }));
  }

  setTerrain(terrain: { heightAt(x: number, y: number): number } | null): void {
    this.terrain = terrain;
    for (const placed of this.list) placed.pos = this.place(placed.thing);
  }

  place({ x, y, z }: Thing): Vec3 {
    return { x, y, z: this.terrain?.heightAt(x, y) ?? z };
  }

  drawDecals(decals: Decals, f: FrameInfo): void {
    const ground = f.terrain ? (x: number, y: number) => f.terrain!.heightAt(x, y) : () => 0;
    for (const placed of this.list) {
      const { kind, mine } = placed.thing;
      const { x, y, z } = placed.pos;
      placed.distance = Math.hypot(x - f.focus.x, y - f.focus.y);
      const { shade } = placed.thing;
      if (shade && placed.distance <= f.tier.actorRange) decals.shadow(shade.x, shade.y, z, shade.radius, 0.62, ground);
      if (kind === `fire` || kind === `board` || kind === `post` || placed.distance > f.tier.actorRange || this.models?.has(placed.thing.id)) continue;
      const pulse = 0.5 + 0.12 * Math.sin(f.nowMs / 420 + x);
      decals.glow(x, y, z, THING_SIZES[kind].spot, pulse, mine ? THING_COLORS[kind] : NOT_MINE, ground);
    }
  }

  drawLabels(sprites: Sprites, f: FrameInfo, camera: Camera, selfHead: Vector3 | null): void {
    const names: {
      thing: Thing;
      at: Vector3;
      distance: number;
      color: Rgb;
      over: number;
      x: number;
      y: number;
      w: number;
      h: number;
    }[] = [];
    const view = sprites.viewSize;
    for (const { thing, pos, distance } of this.list) {
      if (distance > f.tier.actorRange) continue;
      const color = thing.mine ? THING_COLORS[thing.kind] : NOT_MINE;
      const size = Math.max(4, Math.min(11, 1500 / Math.max(60, distance)));
      const at = serverToScene(pos, new Vector3());
      at.y += this.heightOf(thing) / 25;
      if (thing.kind !== `fire` && thing.kind !== `board` && thing.kind !== `post` && !this.models?.has(thing.id)) {
        serverToScene(pos, this.at).y = at.y + (2 * Math.sin(f.nowMs / 420 + thing.x)) / 25;
        sprites.diamond(this.at, 0, size, color, 1);
      }
      if (distance >= NAME_RANGE || !thing.name) continue;
      const { x, y, z } = this.at.copy(at).project(camera);
      if (z > 1 || Math.abs(x) > 1 || Math.abs(y) > 1) continue;
      names.push({ thing, at, distance, color, over: size + 3, x: (x * view.x) / 2, y: (y * view.y) / 2 + size + 3, w: 0, h: NAME_SIZE });
    }
    names.sort((a, b) => a.distance - b.distance || a.thing.id - b.thing.id);
    names.length = Math.min(names.length, MAX_NAMES);
    for (const n of names) n.w = sprites.labelWidth(n.thing.name!, NAME_SIZE);
    const most = f.tier.labelRange <= SHORT_LABELS ? 8 : 20;
    const selfName = selfHead && f.sim.self && f.sim.entity(f.sim.self.id)?.name;
    const own: { x: number; y: number; w: number; h: number }[] = [];
    if (selfName) {
      const { x, y } = this.at.set(selfHead.x, selfHead.y + LABEL_LIFT, selfHead.z).project(camera);
      const title = titleOf(f.sim.self!.id, selfName);
      own.push({
        x: (x * view.x) / 2,
        y: (y * view.y) / 2,
        w: sprites.labelWidth(selfName, OWN_NAME_SIZE) + (title ? sprites.labelWidth(title.text, OWN_NAME_SIZE) : 0),
        h: 27,
      });
    }
    const lifts = stackBubbles([...own, ...names], most + own.length, view.y * 0.3).slice(own.length);
    for (const [i, n] of names.entries()) {
      const lift = lifts[i];
      if (lift != null) sprites.label(n.at, true, n.thing.name!, n.over + lift, NAME_SIZE, n.color, Math.min(1, (NAME_RANGE - n.distance) / 80));
    }
  }

  pick(ray: { origin: Vec3; dir: Vec3 }, spread: number, only?: ThingKind): Hit | null {
    let best: Hit | null = null;
    for (const { thing, pos } of this.list) {
      if ((only && thing.kind !== only) || thing.kind === `fire`) continue;
      const far = Math.hypot(pos.x - ray.origin.x, pos.y - ray.origin.y, pos.z - ray.origin.z);
      const size = THING_SIZES[thing.kind];
      const radius = Math.max(thing.thick ?? size.radius, spread * far);
      const distance = rayCapsule(ray as never, pos, radius, Math.max(thing.tall ?? size.height, radius * 2));
      if (distance !== null && (!best || distance < best.distance)) best = { id: thing.id, distance, radius };
    }
    return best;
  }

  heightOf(thing: Thing): number {
    const table = thing.tall ?? THING_SIZES[thing.kind].height;
    const model = this.models?.heightOf(thing.id);
    return model === undefined ? table : Math.max(table, model + MODEL_TOP);
  }

  head(id: number, out: Vector3): boolean {
    const placed = this.list.find((p) => p.thing.id === id);
    if (!placed) return false;
    serverToScene(placed.pos, out).y += this.heightOf(placed.thing) / 25;
    return true;
  }
}
