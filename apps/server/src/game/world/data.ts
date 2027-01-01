import { readFileSync } from "node:fs";
import { asc, eq } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { mapGates, mapNpcs, mapSpawns, maps, portals } from "./schema.js";
import { monsterTemplates } from "../combat/schema.js";
import type { SpawnOverrides } from "./custom-spawns.js";
import { mapAdditions } from "./map-additions.js";
import { BOSS_TIMES, customMonsters, customSpawns, isBoss } from "../monsters/index.js";

export interface Patrol {
  points: [number, number][];
  links: [number, number][];
}

export interface Vitals {
  hp: number;
  mp: number;
  moveSpeed: number;
  attackSpeed: number;
}

export interface ObservedMap {
  grids: Record<string, [number, number][]>;
  patrols: Record<string, Patrol>;
  extraNpcs: [number, number, number][];
  nodes: [number, number, number][];
}

export interface Observed {
  monsters: Record<string, Vitals>;
  maps: Record<string, ObservedMap>;
}

export const observed = JSON.parse(readFileSync(new URL("./data/observed.json", import.meta.url), "utf8")) as Observed;

export interface PortalData {
  id: number;
  npcId: number;
  mapId: number;
  at: number[];
  destinations: number[][];
}

export interface MapData {
  id: number;
  name: string;
  rect: number[] | null;
  npcs: { npcId: number; x: number; y: number }[];
  gates: { rect: number[]; toMap: number; toX: number; toY: number }[];
  /** Custom ones are used as they are, even when the original places of that monster were observed. */
  spawns: { monsterId: number; x: number; y: number; radius: number; custom?: boolean; fixed?: boolean }[];
  observed: ObservedMap | undefined;
  respawnMs?: number;
}

export async function loadMap(db: Db, id: number, overrides: SpawnOverrides = {}): Promise<MapData | undefined> {
  const [m] = await db.select().from(maps).where(eq(maps.id, id)).limit(1);
  if (!m) return undefined;
  const [npcs, gates, spawns] = await Promise.all([
    db.select().from(mapNpcs).where(eq(mapNpcs.mapId, id)).orderBy(asc(mapNpcs.id)),
    db.select().from(mapGates).where(eq(mapGates.mapId, id)).orderBy(asc(mapGates.id)),
    db.select().from(mapSpawns).where(eq(mapSpawns.mapId, id)).orderBy(asc(mapSpawns.id)),
  ]);
  const own = overrides[id] ?? {};
  return {
    id,
    name: m.name,
    rect: m.rect,
    npcs: npcs.map((n) => ({ npcId: n.npcId, x: n.x, y: n.y })),
    gates: gates.map((g) => ({ rect: g.rect, toMap: g.toMap, toX: g.toX, toY: g.toY })),
    spawns: [
      ...spawns.map((s) => ({ monsterId: s.monsterId, x: s.x, y: s.y, radius: s.radius })),
      ...customSpawns(id).map((s) => ({ monsterId: s.monsterId, x: s.x, y: s.y, radius: s.radius, custom: true })),
    ]
      .filter((s) => !own[s.monsterId])
      .concat(Object.entries(own).flatMap(([monster, places]) => places.map(([x, y, radius]) => ({ monsterId: Number(monster), x, y, radius, custom: true, fixed: radius === 0 })))),
    observed: observed.maps[id],
    respawnMs: mapAdditions[id]?.respawnMs,
  };
}

/** Centres of original spawn circles that are in water, rock or the like: nobody is to be put there. The server has no terrain; quest-go.test.ts checks the list against it. */
const offGround = JSON.parse(readFileSync(new URL("./data/off-ground.json", import.meta.url), "utf8")) as Record<string, [number, number][]>;

export const isOffGround = (mapId: number, x: number, y: number): boolean => offGround[mapId]?.some(([a, b]) => a === x && b === y) === true;

export async function loadMaps(db: Db, overrides: SpawnOverrides = {}): Promise<MapData[]> {
  const ids = await db.select({ id: maps.id }).from(maps).orderBy(asc(maps.id));
  return (await Promise.all(ids.map((m) => loadMap(db, m.id, overrides)))).filter((m) => m !== undefined);
}

export async function loadPortals(db: Db): Promise<Map<number, PortalData>> {
  const rows = await db.select().from(portals);
  return new Map(rows.map((p) => [p.id, p]));
}

export async function loadMonsterLevels(db: Db): Promise<Map<number, number>> {
  const rows = await db.select({ id: monsterTemplates.id, level: monsterTemplates.level }).from(monsterTemplates);
  return new Map([...rows, ...[...customMonsters.values()].map((m) => ({ id: m.templateId, level: m.level }))].map((r) => [r.id, r.level]));
}

const HP_BY_LEVEL: Record<number, number> = {
  1: 103, 2: 141, 3: 183, 4: 227, 5: 275, 6: 326, 7: 379, 9: 496, 10: 559, 11: 625, 12: 694, 13: 766,
  14: 841, 15: 919, 16: 1000, 17: 1084, 18: 1171, 19: 1261,
};

export function monsterVitals(templateId: number, level: number): Vitals {
  const seen = observed.monsters[templateId];
  const custom = customMonsters.get(templateId);
  if (custom) return { mp: 0, moveSpeed: 40, attackSpeed: 1200, ...seen, hp: custom.hp };
  if (seen) return seen;
  const hp = HP_BY_LEVEL[level] ?? Math.round(1.5 * level * level + 34.5 * level + 64);
  return { hp: isBoss(templateId) ? hp * BOSS_TIMES : hp, mp: 0, moveSpeed: 40, attackSpeed: 1200 };
}
