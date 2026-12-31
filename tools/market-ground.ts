/**
 * Finds where shops can stand in Mioden, from the terrain in gamedata/, and writes it for the server.
 * Only needed again when that terrain changes. In apps/server: node --import tsx ../../tools/market-ground.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { parseTerrain } from "../apps/client/src/data/terrain.js";

const ROOT = new URL("../", import.meta.url);
const MAP = 40006;
/** In cells: the island inside the round moat, and where its four bridges end. */
const MIDDLE = [275.5, 270.5] as const;
const RADIUS = 104;
const BRIDGES = [[275.5, 375], [275.5, 166], [168, 270.5], [383, 270.5]] as const;
const BRIDGE_CELLS = 10;
/** The least free width, in cells, and the most the ground may rise under a stall, in world units. */
const WIDTH = 5;
const RISE = 12;
/** The reasons of the client's PLACE_TEXTS; it takes the second for all that is off this square. */
const WHY = ["", "outside", "bridge", "object", "steps", "narrow"];

const land = await parseTerrain(readFileSync(new URL(`gamedata/assets/maps2/${MAP}/terrain.bin`, ROOT)));
const around = (r: number): [number, number][] => Array.from({ length: (2 * r + 1) ** 2 }, (_, i) => [(i % (2 * r + 1)) - r, Math.floor(i / (2 * r + 1)) - r]);
const NEXT = around(1);
const WIDE = around((WIDTH - 1) / 2);
const roomy = (x: number, y: number): boolean => WIDE.every(([dx, dy]) => land.free(x + dx, y + dy));

function why(x: number, y: number): string {
  const off = (to: readonly [number, number]): number => Math.hypot(x + 0.5 - to[0], y + 0.5 - to[1]);
  if (off(MIDDLE) > RADIUS) return "outside";
  if (BRIDGES.some((b) => off(b) <= BRIDGE_CELLS)) return "bridge";
  if (!NEXT.every(([dx, dy]) => land.free(x + dx, y + dy))) return "object";
  const heights = NEXT.map(([dx, dy]) => land.middle(x + dx, y + dy));
  if (Math.max(...heights) - Math.min(...heights) > RISE) return "steps";
  return WIDE.some(([dx, dy]) => roomy(x + dx, y + dy)) ? "" : "narrow";
}

const [x, y, size] = [Math.floor(MIDDLE[0] - RADIUS), Math.floor(MIDDLE[1] - RADIUS), 2 * RADIUS + 2];
const tiles = Uint8Array.from({ length: size * size }, (_, i) => WHY.indexOf(why(x + (i % size), y + Math.floor(i / size))));
const out = new URL("apps/server/src/game/market/data/ground.json", ROOT);
writeFileSync(out, `${JSON.stringify({ map: MAP, x, y, size, why: WHY, tiles: gzipSync(tiles, { level: 9 }).toString("base64") }, null, 2)}\n`);
console.log(Object.fromEntries(WHY.map((w, i) => [w || "good", tiles.filter((t) => t === i).length])));
