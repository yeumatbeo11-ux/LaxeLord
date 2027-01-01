import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseTerrain } from "../../../client/src/data/terrain.js";
import { loadConfig } from "../../src/config.js";
import { CELL } from "../security/player.js";

const { cacheDir } = loadConfig();
const middle = (x: number, y: number) => ({ x: (Math.floor(x) + 0.5) * CELL, y: (Math.floor(y) + 0.5) * CELL });
const cell = (x: number, y: number): string => `${Math.floor(x)},${Math.floor(y)}`;

/** Fails for a place that nobody who starts at `from` can walk to. The ground is that of an original map, or a terrain.bin. */
export async function walkableFrom(name: string, ground: number | string, from: [number, number]) {
  const original = (id: number): string => join(cacheDir, "assets", JSON.parse(readFileSync(join(cacheDir, "assets", "maps2", "manifest.merged.json"), "utf8")).terrain[id]);
  const land = await parseTerrain(readFileSync(typeof ground === "string" ? ground : original(ground)));
  assert.ok(land.walkable(middle(...from).x, middle(...from).y), `${name}: ${from} lets people out off the ground`);
  const reached = new Set([cell(...from)]);
  const next: [number, number][] = [from];
  for (let p = next.pop(); p; p = next.pop()) {
    const [x, y] = p;
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]] as const) {
      const [a, b] = [middle(x, y), middle(nx, ny)];
      const end = land.lastWalkable(a, b);
      if (reached.has(cell(nx, ny)) || end.x !== b.x || end.y !== b.y) continue;
      reached.add(cell(nx, ny));
      next.push([nx, ny]);
    }
  }
  return (what: string, x: number, y: number, r = 0): void => {
    // A monster is put in the middle of its cell, so up to half a cell's diagonal farther out.
    const reach = r && r + Math.SQRT1_2;
    for (let dy = -Math.floor(reach); dy <= reach; dy++)
      for (let dx = -Math.floor(reach); dx <= reach; dx++)
        if (Math.hypot(dx, dy) <= reach) assert.ok(reached.has(cell(x + dx, y + dy)), `${name}: ${what} at ${x},${y} is off the ground at ${x + dx},${y + dy}`);
  };
}
