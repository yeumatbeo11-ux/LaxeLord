import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { Db } from "../../db/client.js";
import { monsterTemplates } from "../combat/schema.js";
import { customMonsters } from "../monsters/index.js";
import type { MapAddition } from "./map-additions.js";
import { maps } from "./schema.js";

/** In cells. The radius also decides how many: one per 4 cells, at least 1 and at most 16. 0 is one that stands still. */
export type Place = [x: number, y: number, radius: number];

/**
 * By map, then by monster: ALL places that monster has on that map; [] for none. NEW content, not original data.
 * Laid over everything else when a map is loaded, so it needs no seed. From weakest to strongest:
 * core.json, custom-maps.json (whole maps), map-additions.json (by monster), then custom-monsters.json (added to those),
 * observed.json (exact places instead of the seeded circles), and this file.
 */
export type SpawnOverrides = Record<string, Record<string, Place[]>>;

const FILE = "custom-spawns.json";
const MAX_PLACES = 1000;
/** On all maps together; the original world has about 800. */
export const MAX_ALL_PLACES = 5000;
const MAX_RADIUS = 1000;
const MAX_CELL = 65_535;

export const entries = (value: unknown, where: string): [string, unknown][] => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${where} is not an object`);
  for (const key of Object.keys(value)) if (!/^[1-9]\d{0,8}$/.test(key)) throw new Error(`${where}: "${key}" is not an id`);
  return Object.entries(value);
};

export function parseMapSpawns(json: unknown, where: string): Record<string, Place[]> {
  let count = 0;
  const out: Record<string, Place[]> = {};
  for (const [monster, places] of entries(json, where)) {
    if (!Array.isArray(places)) throw new Error(`${where}.${monster} is not a list`);
    if ((count += places.length) > MAX_PLACES) throw new Error(`${where} has more than ${MAX_PLACES} places`);
    out[monster] = places.map((place: unknown, i) => {
      const at = `${where}.${monster}[${i}]`;
      if (!Array.isArray(place) || place.length !== 3) throw new Error(`${at} must be [x, y, radius]`);
      for (const [k, max] of [MAX_CELL, MAX_CELL, MAX_RADIUS].entries()) {
        const n: unknown = place[k];
        if (typeof n !== "number" || !(n >= 0 && n <= max)) throw new Error(`${at}[${k}] must be a number from 0 to ${max}, not ${JSON.stringify(n)}`);
      }
      return place as Place;
    });
  }
  return out;
}

export function checkTotal(overrides: SpawnOverrides): void {
  const total = Object.values(overrides).flatMap((spawns) => Object.values(spawns)).reduce((n, places) => n + places.length, 0);
  if (total > MAX_ALL_PLACES) throw new Error(`${FILE} would have ${total} places on all maps together, more than ${MAX_ALL_PLACES}`);
}

export function parseSpawnOverrides(json: unknown): SpawnOverrides {
  const out = Object.fromEntries(entries(json, FILE).map(([map, spawns]) => [map, parseMapSpawns(spawns, `${FILE}: map ${map}`)]));
  checkTotal(out);
  return out;
}

export const readSpawnOverrides = (file: string): SpawnOverrides => parseSpawnOverrides(JSON.parse(readFileSync(file, "utf8")));

/** Throws when an entry names a map or monster that does not exist, or a place outside the map. */
export async function checkSpawnOverrides(db: Db, overrides: SpawnOverrides): Promise<void> {
  const [known, templates] = await Promise.all([
    db.select({ id: maps.id, rect: maps.rect }).from(maps),
    db.select({ id: monsterTemplates.id }).from(monsterTemplates),
  ]);
  // A database that is not seeded yet has nothing to compare with.
  if (!known.length) return;
  const rects = new Map(known.map((m) => [m.id, m.rect]));
  const monsters = new Set([...templates.map((m) => m.id), ...customMonsters.keys()]);
  for (const [map, spawns] of Object.entries(overrides)) {
    const where = `${FILE}: map ${map}`;
    const rect = rects.get(Number(map));
    if (rect === undefined) throw new Error(`${where} does not exist`);
    for (const [monster, places] of Object.entries(spawns)) {
      if (!monsters.has(Number(monster))) throw new Error(`${where}: monster ${monster} does not exist`);
      for (const [x, y] of places) {
        if (rect && (x < rect[0]! || y < rect[1]! || x > rect[2]! || y > rect[3]!)) throw new Error(`${where}: monster ${monster} at ${x},${y} is outside the map`);
      }
    }
  }
}

/** One monster per line, for readable diffs. */
function format(overrides: SpawnOverrides): string {
  const block = (lines: string[], indent: string): string => (lines.length ? `{\n${lines.map((l) => `${indent}  ${l}`).join(",\n")}\n${indent}}` : "{}");
  return `${block(
    Object.entries(overrides).map(([map, spawns]) => `"${map}": ${block(Object.entries(spawns).map(([m, places]) => `"${m}": ${JSON.stringify(places)}`), "  ")}`),
    "",
  )}\n`;
}

/** The old file stays whole until the new one is on the disk, and is kept as .bak. */
export function writeSpawnOverrides(file: string, overrides: SpawnOverrides): void {
  writeFileSync(`${file}.tmp`, format(overrides), { flush: true });
  if (existsSync(file)) copyFileSync(file, `${file}.bak`);
  renameSync(`${file}.tmp`, file);
}

/** The client's guide and map replace spawns by monster too, so they get these and those of custom-monsters.json in one. */
export function withOverrides(additions: Record<string, MapAddition>, overrides: SpawnOverrides): Record<string, MapAddition> {
  const out = { ...additions };
  for (const m of customMonsters.values()) {
    for (const { mapId, x, y, radius } of m.spawns) {
      const spawns = out[mapId]?.spawns;
      out[mapId] = { ...out[mapId], spawns: { ...spawns, [m.templateId]: [...(spawns?.[m.templateId] ?? []), [x, y, radius]] } };
    }
  }
  for (const [map, spawns] of Object.entries(overrides)) out[map] = { ...out[map], spawns: { ...out[map]?.spawns, ...spawns } };
  return out;
}
