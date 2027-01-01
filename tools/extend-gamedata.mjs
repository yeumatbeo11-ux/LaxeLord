// Carries gamedata on from level 100 to 150: the exp of each level, and the gear of tools/gear.mjs with its looks.
// Running it again changes nothing. Usage: node tools/extend-gamedata.mjs [gamedata folder], then seed the server.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isOurs, makeGear } from "./gear.mjs";

const gamedata = process.argv[2] ?? fileURLToPath(new URL("../gamedata", import.meta.url));
const ORIGINAL_LEVELS = 100;
const LEVELS = 150;
/** How much more exp each new level takes than the one before; on average the same as from level 80 to 100. */
const MORE_PER_LEVEL = 440_000;

function change(file, edit) {
  const path = join(gamedata, file);
  const was = readFileSync(path, "utf8");
  const json = JSON.parse(was);
  edit(json);
  const now = JSON.stringify(json);
  if (now === was) return console.log(`${file}: nothing to do`);
  // Renamed into place, so an interrupted run never leaves half a file.
  writeFileSync(`${path}.new`, now);
  renameSync(`${path}.new`, path);
  console.log(`${file}: changed`);
}

change("data/gamedata.json", (game) => {
  // The total at which each level begins.
  const exp = game.exp.slice(0, ORIGINAL_LEVELS);
  if (exp.length !== ORIGINAL_LEVELS) throw new Error(`gamedata.json has ${exp.length} levels instead of ${ORIGINAL_LEVELS}`);
  let need = exp.at(-1) - exp.at(-2);
  while (exp.length < LEVELS) exp.push(exp.at(-1) + (need += MORE_PER_LEVEL));
  // The revive message carries a character's exp in 32 bits.
  if (exp.at(-1) >= 2 ** 31) throw new Error(`level ${LEVELS} begins at ${exp.at(-1)}, too much for the protocol`);
  game.exp = exp;
});

let gear = [];
change("data/items/items.json", (data) => {
  gear = makeGear(data.items);
  data.items = [...data.items.filter((row) => !isOurs(row[0])), ...gear.map(({ row }) => row)];
});

change("assets/pc2/index.json", (index) => {
  for (const id of Object.keys(index.items)) if (isOurs(Number(id))) delete index.items[id];
  // Sashes, rings, necklaces and stones are not seen on a character.
  for (const { row, look } of gear) if (index.items[look]) index.items[row[0]] = { ...index.items[look], standIn: [look, look] };
});
console.log(`${gear.length} pieces of gear`);
