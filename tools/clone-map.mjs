// Makes the gamedata files of every map in custom-maps.json that has a donor out of those of the donor. Usage: docs/NEW-MAP.md
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const gamedata = process.argv[2] ?? join(root, "gamedata");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

const assets = join(gamedata, "assets");
const pictures = join(gamedata, "data", "world", "maps");
const manifest = readJson(join(assets, "maps2", "manifest.merged.json"));
const customMaps = readJson(join(root, "apps", "server", "src", "game", "world", "data", "custom-maps.json"));

for (const [id, { name, donor }] of Object.entries(customMaps)) {
  if (!donor) continue;
  if (manifest.maps[id]) throw new Error(`${id} is a map of the original game, choose another id for ${name}`);
  if (!manifest.maps[donor]) throw new Error(`${name} (${id}): there is no map ${donor} to clone`);
  const dir = join(assets, "maps2", id);
  mkdirSync(dir, { recursive: true });
  copyFileSync(join(assets, manifest.terrain[donor]), join(dir, "terrain.bin"));
  copyFileSync(join(assets, manifest.solids[donor]), join(dir, "solid.bin"));
  copyFileSync(join(pictures, `${donor}.webp`), join(pictures, `${id}.webp`));
  // Last: the server takes this file as the sign that the map is complete. The models stay the donor's.
  writeFileSync(join(dir, "map.json"), JSON.stringify({ ...readJson(join(assets, manifest.maps[donor])), id: Number(id) }));
  console.log(`${id} ${name}: made from ${donor}`);
}
