// Writes the maps of new-maps.mjs, their gates and the champions as their monsters into the server's data files.
// What it wrote before is replaced, other entries stay. Needs the gamedata of extend-gamedata.mjs. Usage: docs/MAPS-MONSTERS-ITEMS.md
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CHAMPIONS } from "./champions.mjs";
import { KINDS, TIERS, gearId, isOurs } from "./gear.mjs";
import { LANDS, SIDE, doors, groundOf, hash } from "./map-land.mjs";
import { NEW_MAPS } from "./new-maps.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const gamedata = process.argv[2] ?? join(root, "gamedata");
const game = join(root, "apps", "server", "src", "game");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const { exp } = readJson(join(gamedata, "data", "gamedata.json"));
const { items } = readJson(join(gamedata, "data", "items", "items.json"));
if (exp.length < NEW_MAPS.at(-1).levels[1] || !items.some(([id]) => isOurs(id))) throw new Error("run node tools/extend-gamedata.mjs first");
const levelDrops = readJson(join(game, "monsters", "level-drops.json"));

const inline = (v) =>
  Array.isArray(v) ? `[${v.map(inline).join(", ")}]` : v && typeof v === "object" ? (Object.keys(v).length ? `{ ${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`).join(", ")} }` : "{}") : JSON.stringify(v);

/** Out of the valley one is before the gate of Mioden, as from Sunmere Valley. */
const WAY_BACK = { to: 40006, at: [445, 355] };

// Spawn places.
const RADIUS = 6; // two monsters
const PLACES_EACH = 3;
const FROM_DOORS = 16;

/** Circles all of whose cells one can walk to, as far apart as there is room for, the nearest to the gate first. */
function places(map, count) {
  const { at, arrive, exit } = doors(map);
  const { walk } = groundOf(LANDS[map.id], [SIDE, SIDE], arrive);
  const reach = Math.ceil(RADIUS + 1);
  const open = (x, y) => {
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) if (Math.hypot(dx, dy) <= reach && !walk[(y + dy) * SIDE + x + dx]) return false;
    return true;
  };
  const doorways = [at, [(exit[0] + exit[2]) / 2, (exit[1] + exit[3]) / 2]];
  const cells = Array.from({ length: SIDE * SIDE }, (_, i) => [i % SIDE, Math.floor(i / SIDE)])
    .filter(([x, y]) => x > reach && y > reach && x < SIDE - reach && y < SIDE - reach && doorways.every(([a, b]) => Math.hypot(x - a, y - b) >= FROM_DOORS) && open(x, y))
    .sort(([a, b], [c, d]) => hash(a + map.seed * 1000, b) - hash(c + map.seed * 1000, d));
  let chosen = [];
  for (let apart = 4 * RADIUS; chosen.length < count && apart >= 2 * RADIUS; apart--) {
    chosen = [];
    for (const [x, y] of cells) if (chosen.length < count && chosen.every(([a, b]) => Math.hypot(x - a, y - b) >= apart)) chosen.push([x, y]);
  }
  if (chosen.length < count) throw new Error(`${map.name}: room for ${chosen.length} of ${count} spawn places`);
  const far = ([x, y]) => Math.hypot(x - at[0], y - at[1]);
  return chosen.sort((a, b) => far(a) - far(b)).map(([x, y]) => ({ x: x + 0.5, y: y + 0.5 }));
}

// Drops. The rates are those of level-drops.json: 0.0015 for a fine weapon, 0.001 for plain gear.
const POTION = 5;
const isPotion = ({ itemId }) => Math.floor(itemId / 1_000_000) === POTION;
const LAST_BAND = levelDrops.at(-1).levels[1];

/** The entries of level-drops.json for the middle of these levels, or its last ones. */
const bandFor = ([lowest]) => {
  const middle = Math.min(lowest + 2, LAST_BAND);
  return levelDrops.find(({ levels: [from, to] }) => middle >= from && middle <= to).drops;
};
/** Every kind of gear of these levels and its chance per kill, if all monsters of the map dropped it. */
function gearFor(levels) {
  const tier = TIERS.findLast(([level]) => level <= levels[1]);
  return tier ? Object.keys(KINDS).map((kind) => ({ itemId: gearId(kind, tier[0]), rate: 0.0015 })) : bandFor(levels).filter((d) => !isPotion(d));
}
/** Original rings, necklaces and stones above the level where level-drops.json ends. */
const beyondFor = ([lowest, highest]) =>
  items.filter(([id, , , , , , type, , , , , , , , [, level]]) => type === 1 && !isOurs(id) && level > LAST_BAND && level >= lowest && level <= highest).map(([itemId]) => ({ itemId, rate: 0.001 }));

/** All the gear of the map's levels, shared out among its monsters: each drops a part, as many times more often as there are monsters. */
function dropsFor(levels, i, count) {
  const gear = [...gearFor(levels), ...beyondFor(levels)].filter((_, n) => n % count === i);
  return [...bandFor(levels).filter(isPotion), ...gear.map(({ itemId, rate }) => ({ itemId, rate: Number((rate * count).toFixed(6)) }))].map(({ itemId, rate }) => ({ itemId, rate }));
}

/** Above level 40, a thousand kills for one level. */
const expFor = (level) => {
  const next = Math.min(level, exp.length - 1);
  return level <= 40 ? 10 + 6 * level : Math.round((exp[next] - exp[next - 1]) / 1000);
};

const monsters = NEW_MAPS.flatMap((map) => {
  const here = CHAMPIONS.filter((c) => c.mapId === map.id);
  const spots = places(map, here.length * PLACES_EACH);
  return here.map(({ templateId, modelId, name, level }, i) => ({
    ...{ templateId, name, level, modelId },
    hp: Math.round(1.5 * level ** 2 + 34.5 * level + 64),
    atk: 4 + 3 * level,
    def: level - 1,
    exp: expFor(level),
    gold: [5 * level, 10 * level],
    drops: dropsFor(map.levels, i, here.length),
    spawns: spots.slice(i * PLACES_EACH, (i + 1) * PLACES_EACH).map((at) => ({ mapId: map.id, ...at, radius: RADIUS })),
  }));
});
const ours = new Set(monsters.map((m) => m.templateId));
const monsterFile = join(game, "monsters", "custom-monsters.json");
const all = [...readJson(monsterFile).filter((m) => !ours.has(m.templateId)), ...monsters];
writeFileSync(
  monsterFile,
  `[\n${all.map(({ drops, spawns, ...m }) => `  {\n    ${inline(m).slice(2, -2)},\n    "drops": ${inline(drops)},\n    "spawns": ${inline(spawns)}\n  }`).join(",\n")}\n]\n`,
);

const isNew = (id) => NEW_MAPS.some((m) => m.id === Number(id));
const mapFile = join(game, "world", "data", "custom-maps.json");
const maps = {
  ...Object.fromEntries(Object.entries(readJson(mapFile)).filter(([id]) => !isNew(id))),
  ...Object.fromEntries(NEW_MAPS.map((m) => [m.id, { name: m.name, rect: [0, 0, SIDE, SIDE], size: [SIDE, SIDE], npcs: [], gates: [{ rect: doors(m).exit, ...WAY_BACK }], spawns: {} }])),
};
const block = (v, indent) => `{\n${Object.entries(v).map(([k, x]) => `${indent}  ${JSON.stringify(k)}: ${k === "spawns" && Object.keys(x).length ? block(x, `${indent}  `) : inline(x)}`).join(",\n")}\n${indent}}`;
writeFileSync(mapFile, `{\n${Object.entries(maps).map(([id, m]) => `  "${id}": ${block(m, "  ")}`).join(",\n")}\n}\n`);

// By lines: the rest of that file is written by hand.
const gateFile = join(game, "world", "data", "space-gates.json");
const lines = readFileSync(gateFile, "utf8").split(/\r?\n/).filter((line) => !isNew(/^ {4}\{ "map": (\d+)/.exec(line)?.[1]));
const end = lines.lastIndexOf("  ]");
lines[end - 1] = `${lines[end - 1].replace(/,$/, "")},`;
const gates = NEW_MAPS.map((m) => {
  const { at, arrive, face } = doors(m);
  return `    ${inline({ map: m.id, at, radius: 5.75, turn: (face + 90) % 360, arrive, face, price: 0, minLevel: m.levels[0] })}`;
});
lines.splice(end, 0, ...gates.join(",\n").split("\n"));
writeFileSync(gateFile, lines.join("\n"));
console.log(`${NEW_MAPS.length} maps, ${monsters.length} monsters`);
