import { readFileSync } from "node:fs";
import type { CustomMap } from "./custom-maps.js";

/** What an original map has beyond core.json: NEW content, not original data. */
export interface MapAddition {
  gates?: CustomMap["gates"];
  /** Only for maps that core.json gives no monsters. */
  spawns?: CustomMap["spawns"];
  /** How long after its death a monster of this map is back; without it as everywhere. */
  respawnMs?: number;
}

/** Added by the seed, and given to the client, whose guide and maps would otherwise not know the new gates and monsters. */
export const mapAdditions = JSON.parse(readFileSync(new URL("./data/map-additions.json", import.meta.url), "utf8")) as Record<string, MapAddition>;
