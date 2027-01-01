import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../../db/client.js";
import { monsterTemplates } from "../combat/schema.js";
import { customMonsters } from "../monsters/index.js";
import { entries } from "./custom-spawns.js";
import { npcTemplates } from "../npc/schema.js";
import { maps } from "./schema.js";

/** A map the original game did not have (docs/NEW-MAP.md), in the shape core.json has for the others. Places in cells. */
export interface CustomMap {
  name: string;
  /** The original map whose ground, looks and picture tools/clone-map.mjs copies; without one tools/make-map.mjs makes them. */
  donor?: number;
  rect: [number, number, number, number];
  size: [number, number];
  npcs: [npcId: number, x: number, y: number][];
  /** Walking gates; Space-Time Gates are in space-gates.json. */
  gates: { rect: [number, number, number, number]; to: number; at: [number, number] }[];
  /** By monster. The radius also decides how many: one per 4 cells, at least 1 and at most 16. */
  spawns: Record<string, [x: number, y: number, radius: number][]>;
}

const FILE = "custom-maps.json";
const FIELDS = ["name", "donor", "rect", "size", "npcs", "gates", "spawns"];
const MAX_NAME = 64;
const MAX_RADIUS = 1000;

const list = (value: unknown, where: string): unknown[] => {
  if (!Array.isArray(value)) throw new Error(`${where} is not a list`);
  return value;
};

const numbers = (value: unknown, n: number, where: string): number[] => {
  if (!Array.isArray(value) || value.length !== n || !value.every(Number.isFinite)) throw new Error(`${where} must be ${n} numbers, not ${JSON.stringify(value)}`);
  return value as number[];
};

const wholeId = (value: unknown, where: string): void => {
  if (!Number.isInteger(value) || (value as number) < 1) throw new Error(`${where} must be an id, not ${JSON.stringify(value)}`);
};

function checkMap(value: unknown, where: string): void {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${where} is not an object`);
  for (const k of Object.keys(value)) if (!FIELDS.includes(k)) throw new Error(`${where}: unknown field "${k}"`);
  const m = value as Record<string, unknown>;
  if (typeof m.name !== "string" || !m.name.trim() || m.name.length > MAX_NAME) throw new Error(`${where}.name must be a text of 1 to ${MAX_NAME} characters`);
  if (m.donor !== undefined) wholeId(m.donor, `${where}.donor`);
  const [left = 0, top = 0, right = 0, bottom = 0] = numbers(m.rect, 4, `${where}.rect`);
  if (left >= right || top >= bottom) throw new Error(`${where}.rect must be [left, top, right, bottom]`);
  if (numbers(m.size, 2, `${where}.size`).some((n) => n <= 0)) throw new Error(`${where}.size must be above 0`);
  const inside = (x: number, y: number, at: string): void => {
    if (x < left || y < top || x > right || y > bottom) throw new Error(`${at}: ${x},${y} is outside the map`);
  };
  list(m.npcs, `${where}.npcs`).forEach((npc, i) => {
    const at = `${where}.npcs[${i}]`;
    const [id, x, y] = numbers(npc, 3, at) as [number, number, number];
    wholeId(id, `${at}[0]`);
    inside(x, y, at);
  });
  list(m.gates, `${where}.gates`).forEach((gate, i) => {
    const at = `${where}.gates[${i}]`;
    const g = (typeof gate === "object" && gate !== null ? gate : {}) as Record<string, unknown>;
    numbers(g.rect, 4, `${at}.rect`);
    wholeId(g.to, `${at}.to`);
    numbers(g.at, 2, `${at}.at`);
  });
  for (const [monster, places] of entries(m.spawns, `${where}.spawns`)) {
    list(places, `${where}.spawns.${monster}`).forEach((place, i) => {
      const at = `${where}.spawns.${monster}[${i}]`;
      const [x, y, radius] = numbers(place, 3, at) as [number, number, number];
      inside(x, y, at);
      // Whole, as the database has it.
      if (!Number.isInteger(radius) || radius < 0 || radius > MAX_RADIUS) throw new Error(`${at}[2] must be a whole number from 0 to ${MAX_RADIUS}, not ${radius}`);
    });
  }
}

export function parseCustomMaps(json: unknown): Record<string, CustomMap> {
  for (const [id, map] of entries(json, FILE)) checkMap(map, `${FILE}: map ${id}`);
  return json as Record<string, CustomMap>;
}

/** Added to the original maps by the seed, and given to the client, whose own data has only the original ones. */
export const customMaps = parseCustomMaps(JSON.parse(readFileSync(new URL(`./data/${FILE}`, import.meta.url), "utf8")));

/** Throws when an entry names a map, NPC or monster that does not exist. */
export async function checkCustomMaps(db: Db, custom: Record<string, CustomMap> = customMaps): Promise<void> {
  const ids = async (table: typeof maps | typeof npcTemplates | typeof monsterTemplates): Promise<Set<number>> =>
    new Set((await db.select({ id: table.id }).from(table)).map((r) => r.id));
  const [known, npcs, monsters] = await Promise.all([ids(maps), ids(npcTemplates), ids(monsterTemplates)]);
  // A database that is not seeded yet has nothing to compare with.
  if (!known.size) return;
  for (const [id, m] of Object.entries(custom)) {
    const need = (ok: boolean, what: string): void => {
      if (!ok) throw new Error(`${FILE}: map ${id}: ${what} does not exist`);
    };
    if (m.donor !== undefined) need(known.has(m.donor) && !custom[m.donor], `the original map ${m.donor}`);
    for (const g of m.gates) need(known.has(g.to) || !!custom[g.to], `map ${g.to}`);
    for (const [npc] of m.npcs) need(npcs.has(npc), `NPC ${npc}`);
    for (const monster of Object.keys(m.spawns)) need(monsters.has(Number(monster)) || customMonsters.has(Number(monster)), `monster ${monster}`);
  }
}

/** The files of the map are not in git: whoever goes to a map without them cannot play until they are made. */
export const lacksFiles = (mapId: number, cacheDir: string): boolean => {
  const dir = join(cacheDir, "assets", "maps2");
  return !!customMaps[mapId] && existsSync(join(dir, "manifest.merged.json")) && !existsSync(join(dir, String(mapId), "map.json"));
};
