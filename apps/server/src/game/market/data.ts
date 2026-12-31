import { readFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Limit } from "../../core/rate.js";
import type { MapData } from "../world/data.js";

/** The client's own defaults (app/market.ts); it goes by what the server sends. `name` in characters, `spacing` and `range` in cells. */
export const RULES = { hours: 48, goods: 20, wanted: 10, level: 5, maxPrice: 1_000_000_000, name: 30, spacing: 3, range: 6, stacks: 5 };
/** The client gives up a shop only this many times `range` away, and is ahead of the server while walking. */
export const RANGE_SLACK = 1.5;
/** The client draws no more stalls of one shape than 160. */
export const MAX_SHOPS = 150;
/** Stacks bought by orders that wait to be collected. */
export const SHELF = 60;
export const DEALS_SHOWN = 50;
export const KEEPER = 42143;
export const REQUESTS: Limit = { burst: 20, everyMs: 250 };
export const SEARCHES: Limit = { burst: 5, everyMs: 2000 };

/** Where the gate of map 40000 lets people out, the only arrival inside the market. */
const ARRIVAL = [275, 255] as const;
const NEAR = { arrival: 4, npc: 3, route: 2 };

export interface Verdict {
  why: string;
  npc: number;
}

export interface GroundInfo {
  x: number;
  y: number;
  size: number;
  why: [why: string, npc: number][];
  tiles: string;
}

/** Made by tools/market-ground.ts; the NPCs and their walks are added when it is first needed. */
const FILE = JSON.parse(readFileSync(new URL("./data/ground.json", import.meta.url), "utf8")) as Omit<GroundInfo, "why"> & { map: number; why: string[] };
export const MARKET_MAP = FILE.map;

/** From `p` to the nearest point of the line a-b. */
function offLine(p: [number, number], a: readonly [number, number], b: readonly [number, number]): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - dx * k, p[1] - a[1] - dy * k);
}

export class Ground {
  readonly info: GroundInfo;
  private readonly tiles: Uint8Array;

  constructor({ npcs, observed }: Pick<MapData, "npcs" | "observed">) {
    const { x, y, size } = FILE;
    const why: [string, number][] = FILE.why.map((w) => [w, 0]);
    const tiles = new Uint8Array(gunzipSync(Buffer.from(FILE.tiles, "base64")));
    const close = (reason: string, npc: number, cells: number, a: readonly [number, number], b = a): void => {
      const n = why.push([reason, npc]) - 1;
      const [left, right] = [Math.min(a[0], b[0]) - cells, Math.max(a[0], b[0]) + cells].map(Math.floor) as [number, number];
      const [low, high] = [Math.min(a[1], b[1]) - cells, Math.max(a[1], b[1]) + cells].map(Math.floor) as [number, number];
      for (let cy = Math.max(y, low); cy <= Math.min(y + size - 1, high); cy++) {
        for (let cx = Math.max(x, left); cx <= Math.min(x + size - 1, right); cx++) {
          const i = (cy - y) * size + cx - x;
          if (tiles[i] === 0 && offLine([cx + 0.5, cy + 0.5], a, b) <= cells) tiles[i] = n;
        }
      }
    };
    close("arrival", 0, NEAR.arrival, ARRIVAL);
    npcs.forEach((n, i) => {
      const walk = observed?.patrols[i];
      if (!walk) return close("npc", n.npcId, NEAR.npc, [n.x, n.y]);
      for (const [a, b] of walk.links) close("route", 0, NEAR.route, walk.points[a]!, walk.points[b]!);
    });
    for (const [npc, nx, ny] of observed?.extraNpcs ?? []) close("npc", npc, NEAR.npc, [nx, ny]);
    this.tiles = tiles;
    this.info = { x, y, size, why, tiles: gzipSync(tiles).toString("base64") };
  }

  /** In cells. An empty `why` is a good place. */
  at(cellX: number, cellY: number): Verdict {
    const { x, y, size, why } = this.info;
    const [tx, ty] = [Math.floor(cellX) - x, Math.floor(cellY) - y];
    const [reason, npc] = why[tx >= 0 && ty >= 0 && tx < size && ty < size ? this.tiles[ty * size + tx]! : 1]!;
    return { why: reason, npc };
  }
}
