// The champions of champions.json with the ids and the map that follow from their order there.
import { readFileSync } from "node:fs";
import { NEW_MAPS } from "./new-maps.mjs";

const [FIRST_TEMPLATE, FIRST_MODEL] = [10900, 51900100];
const table = Object.entries(JSON.parse(readFileSync(new URL("./champions.json", import.meta.url), "utf8")));
for (const [i, [name, { id }]] of table.entries()) {
  if (!Number.isInteger(id) || id < 0 || table.findIndex(([, c]) => c.id === id) !== i) throw new Error(`champions.json: ${name} needs an id of its own`);
}

/** In the order of the file: as many on every map, one more on some, from its lowest level to its highest. */
export const CHAMPIONS = NEW_MAPS.flatMap(({ id: mapId, levels: [lowest, highest] }, at) => {
  const [first, end] = [at, at + 1].map((n) => Math.floor((n * table.length) / NEW_MAPS.length));
  return table.slice(first, end).map(([name, { id, ...look }], i) => ({
    name,
    look,
    mapId,
    templateId: FIRST_TEMPLATE + id,
    modelId: FIRST_MODEL + id,
    level: lowest + Math.round((i * (highest - lowest)) / (end - first - 1)),
  }));
});
