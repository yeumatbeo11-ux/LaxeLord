import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** A map the original game did not have (docs/NEW-MAP.md), in the shape core.json has for the others. Places in cells. */
export interface CustomMap {
  name: string;
  /** The original map whose ground, looks and picture tools/clone-map.mjs copies. */
  donor: number;
  rect: [number, number, number, number];
  size: [number, number];
  npcs: [npcId: number, x: number, y: number][];
  /** Walking gates; Space-Time Gates are in space-gates.json. */
  gates: { rect: [number, number, number, number]; to: number; at: [number, number] }[];
  /** By monster. The radius also decides how many: one per 4 cells, at least 1 and at most 16. */
  spawns: Record<string, [x: number, y: number, radius: number][]>;
}

/** Added to the original maps by the seed, and given to the client, whose own data has only the original ones. */
export const customMaps = JSON.parse(readFileSync(new URL("./data/custom-maps.json", import.meta.url), "utf8")) as Record<string, CustomMap>;

/** The files of the map are not in git: whoever goes to a map without them cannot play until they are made. */
export const lacksFiles = (mapId: number, cacheDir: string): boolean => {
  const dir = join(cacheDir, "assets", "maps2");
  return !!customMaps[mapId] && existsSync(join(dir, "manifest.merged.json")) && !existsSync(join(dir, String(mapId), "map.json"));
};
