import { dataText, fetchTexts } from "../i18n/i18n.js";
import { lookAlike, ownMonster } from "./own.js";
import { clipMs, fightAnims, hitMs, longIdle, shotTiming, skillAnim, standMs } from "./combat.js";
import { parseTerrain, type GridTerrain } from "./terrain.js";
import type { MapDef } from "../hud/world/data.js";

export interface Skill {
  code: number;
  baseId: number;
  level: number;
  name: string;
  costMp: number;
  cooldownMs: number;
  passive: boolean;
  target: string;
  rangeCells: number;
  areaCells: number;
  weapons?: string[];
  gauge?: boolean;
}
export interface MonsterTemplate {
  templateId: number;
  name: string;
  level: number;
  modelId: number;
  scale: number;
  height: number;
  [key: string]: unknown;
}
export interface NpcTemplate {
  templateId: number;
  name: string;
  modelId: number;
  height: number;
  role?: string;
}
export interface ClassBase {
  tribe: number;
  stats: number[];
  startEquip: number[];
}
export interface GameDataJson {
  skills: Skill[];
  monsters: MonsterTemplate[];
  npcs: NpcTemplate[];
  poses: Record<number, Record<number, number[]>>;
  classes: Record<number, ClassBase>;
  exp: number[];
  hits: Record<number, Record<number, number>>;
  maps: Record<number, string>;
  texts: Record<string, string>;
}

const GAUGE_SKILLS: Skill[] = (
  [
    [2001, "Gauge: Invincible", "self", 0],
    [2002, "Gauge: Light Speed", "self", 0],
    [2003, "Gauge: Roar", "enemy", 10],
    [2004, "Gauge: Disarm", "enemy", 10],
    [2005, "Gauge: Growth", "self", 0],
  ] as const
).flatMap(([baseId, name, target, rangeCells]) =>
  Array.from({ length: 5 }, (_, i) => ({
    code: baseId * 10 + i,
    baseId,
    level: i + 1,
    name,
    costMp: 0,
    cooldownMs: 0,
    passive: false,
    target,
    rangeCells,
    areaCells: 0,
    gauge: true,
  })),
);

const DEFAULT_HIT_MS = 400;

export interface NpcPose {
  facing: number;
  dx: number;
  dy: number;
}

export interface GameData {
  skill(code: number): Skill | undefined;
  monster(templateId: number): MonsterTemplate | undefined;
  npc(templateId: number): NpcTemplate | undefined;
  turnNpc(map: number, templateId: number, angle: number): void;
  npcPose(map: number, templateId: number): NpcPose;
  classBase(classId: number): ClassBase | undefined;
  expForLevel(level: number): number;
  fight: typeof fightAnims;
  skillAnim(skillBase: number, variant: number): number;
  shot: typeof shotTiming;
  clipMs: typeof clipMs;
  standMs: typeof standMs;
  longIdle: typeof longIdle;
  hitMs(seq: number, templateId?: number): number;
  mapName(mapId: number): string;
  text(key: string): string;
}

export function createGameData(json: GameDataJson): GameData {
  const skills = new Map(
    [...json.skills, ...GAUGE_SKILLS].map((s) => [s.code, { ...s, name: dataText(`skill.${s.baseId}.name`, s.name) }]),
  );
  const monsters = new Map(
    json.monsters.map((m) => [m.templateId, { ...m, name: dataText(`monster.${m.templateId}`, m.name) }]),
  );
  const npcs = new Map(
    json.npcs.map((n) => [
      n.templateId,
      {
        ...n,
        name: dataText(`npc.${n.templateId}.name`, n.name),
        ...(n.role && { role: dataText(`npc.${n.templateId}.role`, n.role) }),
      },
    ]),
  );
  const turned = new Map<string, number[]>();
  return {
    skill: (code) => skills.get(code),
    monster: (templateId) => monsters.get(templateId) ?? (ownMonster(templateId) as MonsterTemplate | undefined),
    npc: (templateId) => npcs.get(templateId),
    turnNpc(map, templateId, angle) {
      turned.set(`${map} ${templateId}`, [angle]);
    },
    npcPose(map, templateId) {
      const [angle = 0, dx = 0, dy = 0] = turned.get(`${map} ${templateId}`) ?? json.poses[map]?.[templateId] ?? [0];
      return { facing: ((90 - angle) * Math.PI) / 180, dx, dy };
    },
    classBase: (classId) => json.classes[classId],
    expForLevel: (level) => (level < 1 ? 0 : (json.exp[level - 1] ?? Infinity)),
    fight: fightAnims,
    skillAnim: (skillBase, variant) => skillAnim(skillBase, variant) ?? 0,
    shot: shotTiming,
    clipMs,
    standMs,
    longIdle,
    hitMs: (seq, templateId = 0) =>
      (templateId === 0 ? hitMs(seq) : json.hits[lookAlike(templateId)]?.[seq]) ?? DEFAULT_HIT_MS,
    mapName: (mapId) => dataText(`map.${mapId}`, json.maps[mapId] ?? ""),
    text: (key) => json.texts[key] ?? "",
  };
}

export async function fetchData(url: string): Promise<Response> {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok || res.headers.get("content-type")?.includes("text/html")) throw Error(`${url} not found`);
  return res;
}

/** The server's apps/server/src/game/monsters/custom-monsters.json; without it those monsters are capsules without a name. */
async function loadCustomMonsters(): Promise<MonsterTemplate[]> {
  try {
    return (await (await fetchData("/api/custom-monsters")).json()) as MonsterTemplate[];
  } catch (error) {
    console.warn("no custom monsters", error);
    return [];
  }
}

function withCustomMonsters(monsters: MonsterTemplate[], custom: MonsterTemplate[]): MonsterTemplate[] {
  const byId = new Map(monsters.map((m) => [m.templateId, m]));
  for (const m of custom) byId.set(m.templateId, { ...(byId.get(m.templateId) ?? { scale: 1, height: 0 }), ...m });
  return [...byId.values()];
}

/** The server's apps/server/src/game/world/data/custom-maps.json; `donor` is the original map a clone was made from. */
export type CustomMap = MapDef & { donor?: number };

let customMaps: Promise<Record<string, CustomMap>> | undefined;

export const loadCustomMaps = (): Promise<Record<string, CustomMap>> =>
  (customMaps ??= fetchData("/api/custom-maps")
    .then((r) => r.json() as Promise<Record<string, CustomMap>>)
    .catch((error: unknown) => {
      console.warn("no custom maps", error);
      customMaps = undefined;
      return {};
    }));

/** The server's apps/server/src/game/world/data/map-additions.json: gates and monsters the original maps got. */
export type MapAdditions = Record<string, Partial<Pick<MapDef, "gates" | "spawns">>>;

export async function loadMapAdditions(): Promise<MapAdditions> {
  try {
    return (await (await fetchData("/api/map-additions")).json()) as MapAdditions;
  } catch (error) {
    console.warn("no map additions", error);
    return {};
  }
}

export const addToMaps = (maps: Record<string, MapDef>, added: MapAdditions): Record<string, MapDef> =>
  Object.fromEntries(
    Object.entries(maps).map(([id, map]) => [
      id,
      { ...map, gates: [...map.gates, ...(added[id]?.gates ?? [])], spawns: { ...map.spawns, ...added[id]?.spawns } },
    ]),
  );

export async function loadGameData(base = "/data/"): Promise<GameData> {
  const [json, custom, ownMaps] = await Promise.all([
    fetchData(`${base}gamedata.json`).then((r) => r.json() as Promise<GameDataJson>),
    loadCustomMonsters(),
    loadCustomMaps(),
    fetchTexts("names"),
    fetchTexts("play"),
  ]);
  const maps = { ...json.maps };
  for (const [id, { name }] of Object.entries(ownMaps)) maps[Number(id)] = name;
  return createGameData({ ...json, maps, monsters: withCustomMonsters(json.monsters, custom) });
}

const TERRAIN_VERSION = 2;

export const loadTerrain = async (
  map: number | string,
  base = "/data/",
  yieldTurn?: () => Promise<void> | undefined,
): Promise<GridTerrain> =>
  parseTerrain(
    new Uint8Array(
      await (await fetchData(typeof map == "string" ? map : `${base}maps/${map}.bin?v=${TERRAIN_VERSION}`)).arrayBuffer(),
    ),
    yieldTurn,
  );
