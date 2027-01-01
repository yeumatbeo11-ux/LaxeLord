// Converts every champion of champions.json that is not converted yet, one after another. Usage: docs/MAPS-MONSTERS-ITEMS.md
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { CHAMPIONS } from "./champions.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const { values: args, positionals: names } = parseArgs({
  allowPositionals: true,
  options: {
    source: { type: "string", default: join(root, "relaxData") },
    gamedata: { type: "string", default: join(root, "gamedata") },
    log: { type: "string", default: join(root, "convert-champions.log") },
    force: { type: "boolean", default: false },
  },
});
const unknown = names.filter((name) => !CHAMPIONS.some((c) => c.name === name));
if (unknown.length) throw new Error(`not in tools/champions.json: ${unknown.join(", ")}`);

const assets = join(args.gamedata, "assets");
const converted = () => JSON.parse(readFileSync(join(assets, "maps2", "manifest.merged.json"), "utf8")).actor.monster;
const isDone = ({ name, modelId }) => {
  const entry = converted()[modelId];
  return entry?.convertedFrom === `${name}.glb` && existsSync(join(assets, entry.file));
};

const failed = [];
const wanted = CHAMPIONS.filter((c) => !names.length || names.includes(c.name));
for (const [i, champion] of wanted.entries()) {
  const { name, modelId, look } = champion;
  if (!args.force && isDone(champion)) continue;
  const options = Object.entries({ model: modelId, ...look, gamedata: args.gamedata }).map(([key, value]) => `--${key}=${value}`);
  try {
    // One process each: a model takes up to a gigabyte, and a broken one must not end the others.
    const out = execFileSync(process.execPath, [join(root, "tools", "convert-monster.mjs"), join(args.source, name, `${name}.glb`), ...options], { encoding: "utf8", stdio: "pipe" });
    console.log(`${i + 1}/${wanted.length} ${name}: ${out.trim().split("\n").at(-1)}`);
  } catch (error) {
    const reason = String(error.stderr || error).trim().split("\n").filter((line) => !/^\s+at /.test(line)).slice(-3).join(" | ");
    failed.push(`${name}: ${reason}`);
    console.error(`${i + 1}/${wanted.length} ${name}: FAILED ${reason}`);
  }
}
writeFileSync(args.log, `${failed.join("\n") || "no failures"}\n`);
console.log(`${wanted.filter(isDone).length} of ${wanted.length} are converted, ${failed.length} failed (${args.log})`);
if (failed.length) process.exitCode = 1;
