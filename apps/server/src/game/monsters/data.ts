import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../../db/client.js";
import { itemRules } from "../items/schema.js";
import { maps } from "../world/schema.js";

export interface CustomSpawn {
  mapId: number;
  /** In cells, like the seeded spawns. */
  x: number;
  y: number;
  /** Also decides how many: one monster per 4 cells, at least 1 and at most 16. */
  radius: number;
}

export interface CustomMonster {
  templateId: number;
  name: string;
  level: number;
  modelId: number;
  hp: number;
  /** Before the player's defense, and a hit always takes at least 1; other monsters have 4 + 3 * level. */
  atk: number;
  /** Taken off every hit; other monsters have level - 1. */
  def: number;
  /** For a player up to 5 levels above; less beyond that. */
  exp: number;
  /** Least and most. */
  gold: [number, number];
  /** Rate is the chance per kill, 0 to 1, before DROP_RATE. These replace the seeded drops. */
  drops: Drop[];
  spawns: CustomSpawn[];
}

export interface Drop {
  itemId: number;
  rate: number;
}

export interface LevelDrop extends Drop {
  name: string;
  /** Its owner's party and guild are told. */
  announce: boolean;
}

/** The template ids the original gives its bosses, such as Tanise (20180). */
export const isBoss = (templateId: number): boolean => templateId >= 20_000 && templateId < 30_000;
/** How much more HP, exp, gold and chance of a level drop a boss has: Tanise was seen with 8 times the HP of its level. */
export const BOSS_TIMES = 8;
export const BOSS_ATTACK = 1.5;

type Json = Record<string, unknown>;

const FILE = "custom-monsters.json";
const LEVEL_FILE = "level-drops.json";
const BOSS_FILE = "world-bosses.json";
const MAX_LEVEL = 32_767;
const MAX_INT = 2 ** 31 - 1;
/** The create and attack messages carry a monster's HP in 16 bits. */
const MAX_HP = 65_535;

function record(value: unknown, keys: string[], where: string): Json {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${where} is not an object`);
  // A misspelled field would otherwise be ignored without a word.
  for (const k of Object.keys(value)) if (!keys.includes(k)) throw new Error(`${where}: unknown field "${k}"`);
  return value as Json;
}

function list(value: unknown, where: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${where} is not a list`);
  return value;
}

function number(value: unknown, where: string, min: number, max: number): number {
  if (typeof value !== "number" || !(value >= min && value <= max)) throw new Error(`${where} must be a number from ${min} to ${max}, not ${JSON.stringify(value)}`);
  return value;
}

function integer(value: unknown, where: string, min: number, max = MAX_INT): number {
  if (!Number.isInteger(value)) throw new Error(`${where} must be a whole number, not ${JSON.stringify(value)}`);
  return number(value, where, min, max);
}

function parseDrop(drop: Json, where: string): Drop {
  return { itemId: integer(drop.itemId, `${where}.itemId`, 1), rate: number(drop.rate, `${where}.rate`, 0, 1) };
}

const FIELDS = ["templateId", "name", "level", "modelId", "hp", "atk", "def", "exp", "gold", "drops", "spawns"];

function parseMonster(value: unknown, at: number): CustomMonster {
  const where = `${FILE}[${at}]`;
  const m = record(value, FIELDS, where);
  if (typeof m.name !== "string" || !m.name.trim()) throw new Error(`${where}.name is missing`);
  const gold = list(m.gold, `${where}.gold`);
  if (gold.length !== 2) throw new Error(`${where}.gold must be [least, most]`);
  const least = integer(gold[0], `${where}.gold[0]`, 0);
  return {
    templateId: integer(m.templateId, `${where}.templateId`, 1),
    name: m.name,
    level: integer(m.level, `${where}.level`, 1, MAX_LEVEL),
    modelId: integer(m.modelId, `${where}.modelId`, 1),
    hp: integer(m.hp, `${where}.hp`, 1, MAX_HP),
    atk: integer(m.atk, `${where}.atk`, 0),
    def: integer(m.def, `${where}.def`, 0),
    exp: integer(m.exp, `${where}.exp`, 1),
    gold: [least, integer(gold[1], `${where}.gold[1]`, least)],
    drops: list(m.drops, `${where}.drops`).map((d, i) => {
      const at = `${where}.drops[${i}]`;
      return parseDrop(record(d, ["itemId", "rate"], at), at);
    }),
    spawns: list(m.spawns, `${where}.spawns`).map((s, i) => {
      const spawn = record(s, ["mapId", "x", "y", "radius"], `${where}.spawns[${i}]`);
      return {
        mapId: integer(spawn.mapId, `${where}.spawns[${i}].mapId`, 1),
        x: number(spawn.x, `${where}.spawns[${i}].x`, 0, 65_535),
        y: number(spawn.y, `${where}.spawns[${i}].y`, 0, 65_535),
        radius: number(spawn.radius, `${where}.spawns[${i}].radius`, 0, 1000),
      };
    }),
  };
}

export function parseCustomMonsters(json: unknown): Map<number, CustomMonster> {
  const out = new Map<number, CustomMonster>();
  for (const [i, value] of list(json, FILE).entries()) {
    const m = parseMonster(value, i);
    if (out.has(m.templateId)) throw new Error(`${FILE}[${i}]: templateId ${m.templateId} is listed twice`);
    out.set(m.templateId, m);
  }
  return out;
}

/** Laid over the seeded monsters by whoever reads those, so a new seed never loses them. */
export const customMonsters = parseCustomMonsters(JSON.parse(readFileSync(new URL(`./${FILE}`, import.meta.url), "utf8")));

export interface LevelBand {
  /** Lowest and highest monster level. */
  levels: [number, number];
  drops: LevelDrop[];
}

const parseNamedDrops = (value: unknown, where: string): LevelDrop[] =>
  list(value, where).map((d, i) => {
    const at = `${where}[${i}]`;
    const { name, announce = false, ...drop } = record(d, ["itemId", "name", "rate", "announce"], at);
    if (typeof name !== "string" || !name.trim()) throw new Error(`${at}.name is missing`);
    if (typeof announce !== "boolean") throw new Error(`${at}.announce must be true or false`);
    return { ...parseDrop(drop, at), name, announce };
  });

export function parseLevelDrops(json: unknown): LevelBand[] {
  return list(json, LEVEL_FILE).map((value, i) => {
    const where = `${LEVEL_FILE}[${i}]`;
    const band = record(value, ["levels", "drops"], where);
    const levels = list(band.levels, `${where}.levels`);
    if (levels.length !== 2) throw new Error(`${where}.levels must be [lowest, highest]`);
    const lowest = integer(levels[0], `${where}.levels[0]`, 1, MAX_LEVEL);
    return {
      levels: [lowest, integer(levels[1], `${where}.levels[1]`, lowest, MAX_LEVEL)],
      drops: parseNamedDrops(band.drops, `${where}.drops`),
    };
  });
}

const levelBands = parseLevelDrops(JSON.parse(readFileSync(new URL(`./${LEVEL_FILE}`, import.meta.url), "utf8")));

/** Gear and potions that every monster of that level may drop besides its quest items; not a custom one, which has its own list. */
export const levelDrops = (level: number): LevelDrop[] => levelBands.find(({ levels: [lowest, highest] }) => level >= lowest && level <= highest)?.drops ?? [];

export interface WorldBoss {
  monsterId: number;
  name: string;
  mapId: number;
  /** In cells, like the seeded spawns. */
  x: number;
  y: number;
  /** On top of what every monster of its kind and level drops; the rates are not multiplied by BOSS_TIMES, only by DROP_RATE. */
  drops: LevelDrop[];
}

export function parseWorldBosses(json: unknown): WorldBoss[] {
  return list(json, BOSS_FILE).map((value, i) => {
    const where = `${BOSS_FILE}[${i}]`;
    const b = record(value, ["monsterId", "name", "mapId", "x", "y", "drops"], where);
    if (typeof b.name !== "string" || !b.name.trim()) throw new Error(`${where}.name is missing`);
    return {
      monsterId: integer(b.monsterId, `${where}.monsterId`, 1),
      name: b.name,
      mapId: integer(b.mapId, `${where}.mapId`, 1),
      x: number(b.x, `${where}.x`, 0, 65_535),
      y: number(b.y, `${where}.y`, 0, 65_535),
      drops: parseNamedDrops(b.drops, `${where}.drops`),
    };
  });
}

/** One comes at a time, in this order. Places and rates are NEW, not original data. */
export const worldBosses = parseWorldBosses(JSON.parse(readFileSync(new URL(`./${BOSS_FILE}`, import.meta.url), "utf8")));

export const customSpawns = (mapId: number): (CustomSpawn & { monsterId: number })[] =>
  [...customMonsters.values()].flatMap((m) => m.spawns.filter((s) => s.mapId === mapId).map((s) => ({ ...s, monsterId: m.templateId })));

/** What the client has to know to show them: it has the seeded monsters in its own data. */
export const customMonsterLooks = (): Pick<CustomMonster, "templateId" | "name" | "level" | "modelId">[] =>
  [...customMonsters.values()].map(({ templateId, name, level, modelId }) => ({ templateId, name, level, modelId }));

/** Throws when an entry names an item or a map that does not exist. */
export async function checkCustomMonsters(db: Db, cacheDir: string, monsters = customMonsters): Promise<void> {
  const [items, known] = await Promise.all([
    db.select({ id: itemRules.id }).from(itemRules),
    db.select({ id: maps.id }).from(maps),
  ]);
  // A database that is not seeded yet has nothing to compare with.
  if (!known.length) return;
  const itemIds = new Set(items.map((r) => r.id));
  const mapIds = new Set(known.map((r) => r.id));
  const manifest = join(cacheDir, "assets", "maps2", "manifest.merged.json");
  const models = existsSync(manifest)
    ? (JSON.parse(readFileSync(manifest, "utf8")) as { actor: { monster: Record<string, unknown> } }).actor.monster
    : undefined;
  for (const m of monsters.values()) {
    const where = `${FILE}: ${m.name} (${m.templateId})`;
    for (const d of m.drops) if (!itemIds.has(d.itemId)) throw new Error(`${where} drops item ${d.itemId}, which does not exist (gear above level 50: node tools/extend-gamedata.mjs, then a seed)`);
    for (const s of m.spawns) if (!mapIds.has(s.mapId)) throw new Error(`${where} spawns on map ${s.mapId}, which does not exist`);
    // Not an error: gamedata is not in git, so a fresh checkout lacks the converted models.
    if (models && !models[m.modelId]) console.warn(`[monsters] ${where}: no model ${m.modelId} in gamedata, players see a grey capsule (tools/README.md)`);
  }
}
