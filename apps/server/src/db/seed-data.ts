import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import type { Database, Db } from "./client.js";
import {
  accounts,
  classTemplates,
  expLevels,
  itemDrops,
  itemTemplates,
  mapGates,
  mapNpcs,
  mapSpawns,
  maps,
  monsterTemplates,
  npcTemplates,
  portals,
  questTemplates,
  skillTemplates,
} from "./tables.js";
import { hashPassword } from "../core/password.js";
import { seedCombat } from "../game/combat/seed.js";
import { seedCraft } from "../game/craft/seed.js";
import { seedItems } from "../game/items/seed.js";
import { seedNpc } from "../game/npc/seed.js";
import { customMaps } from "../game/world/custom-maps.js";
import { mapAdditions } from "../game/world/map-additions.js";

type Json = Record<string, unknown>;

const FIXED_CLASSES: Record<number, { name: string; stats: number[]; points: number[]; equip: number[] }> = {
  1: { name: "Fighter", stats: [13, 12, 10, 7, 8], points: [3, 2, 0, 0, 0], equip: [1112000, 2111001, 2113001] },
  2: { name: "Mechanician", stats: [10, 14, 9, 8, 9], points: [3, 2, 0, 0, 0], equip: [1111000, 0, 0] },
  3: { name: "Blade Runner", stats: [12, 10, 13, 8, 7], points: [3, 0, 2, 0, 0], equip: [1114000, 2121001, 2123001] },
  4: { name: "Ranger", stats: [9, 10, 14, 8, 9], points: [0, 1, 4, 0, 0], equip: [1142000, 2121001, 2123001] },
  5: { name: "Knight", stats: [11, 12, 9, 9, 9], points: [3, 2, 0, 0, 0], equip: [1111000, 0, 0] },
  6: { name: "Atalanta", stats: [11, 11, 12, 8, 8], points: [2, 1, 2, 0, 0], equip: [1131000, 0, 0] },
  7: { name: "Magician", stats: [7, 9, 7, 14, 13], points: [0, 0, 0, 4, 1], equip: [1161000, 2131001, 2133001] },
  8: { name: "Priest", stats: [8, 11, 7, 12, 12], points: [0, 0, 0, 3, 2], equip: [1161000, 2131001, 2133001] },
};
const equipSlots = ([weapon, armour, boots]: number[]): number[] => [0, 0, weapon!, 0, 0, armour!, 0, 0, boots!, 0, 0, 0, 0];
const START_ITEMS = [5111001, 5112001];

const readJson = (file: string): Json | undefined =>
  existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Json) : undefined;

async function insertChunks<T>(rows: T[], insert: (chunk: T[]) => Promise<unknown>, size = 500): Promise<void> {
  for (let i = 0; i < rows.length; i += size) await insert(rows.slice(i, i + size));
}

export interface SeedReport {
  [table: string]: number;
}

export async function seedGameData(db: Db, cacheDir: string): Promise<SeedReport> {
  const data = join(cacheDir, "data");
  const game = readJson(join(data, "gamedata.json")) ?? {};
  const core = readJson(join(data, "world", "core.json")) ?? {};
  const talk = readJson(join(data, "world", "talk.json")) ?? {};
  const texts = readJson(join(data, "world", "texts.json")) ?? {};
  const report: SeedReport = {};

  const skills = (game.skills ?? []) as Json[];
  const classNames = (core.classes ?? []) as string[];
  const gameClasses = (game.classes ?? {}) as Record<string, { tribe: number; stats: number[]; startEquip: number[] }>;

  const startSkill = (classId: number): number => {
    const lo = (classId + 1) * 1000;
    const hit = skills.find((s) => Number(s.code) >= lo && Number(s.code) < lo + 1000 && s.level === 1 && !s.passive);
    return hit ? Number(hit.code) : lo;
  };
  const classes = Object.entries(FIXED_CLASSES).map(([id, fixed]) => {
    const classId = Number(id);
    const loaded = gameClasses[id];
    return {
      classId,
      tribe: loaded?.tribe ?? (classId <= 4 ? 1 : 2),
      name: classNames[classId] || fixed.name,
      stats: loaded?.stats ?? fixed.stats,
      startPoints: fixed.points,
      startEquip: equipSlots(fixed.equip).map((e, i) => loaded?.startEquip[i] || e),
      startSkill: startSkill(classId),
    };
  });
  await db.delete(classTemplates);
  await db.insert(classTemplates).values(classes);
  report.class_templates = classes.length;

  const names = (core.items ?? {}) as Record<string, string>;
  const itemIds = new Set<number>([...Object.keys(names).map(Number), ...START_ITEMS]);
  for (const c of classes) for (const e of c.startEquip) if (e) itemIds.add(e);
  const items = [...itemIds].map((id) => ({
    id,
    name: names[id] ?? `#${id}`,
    family: Number(String(id)[0]),
  }));
  await db.delete(itemTemplates);
  await insertChunks(items, (c) => db.insert(itemTemplates).values(c));
  report.item_templates = items.length;

  const drops = Object.entries((core.drops ?? {}) as Record<string, number[]>).map(([id, monsters]) => ({
    itemId: Number(id),
    monsters,
  }));
  await db.delete(itemDrops);
  await insertChunks(drops, (c) => db.insert(itemDrops).values(c));
  report.item_drops = drops.length;

  const skillRows = skills.map((s) => {
    const { code, baseId, level, name, rangeCells, areaCells, costMp, cooldownMs, target, passive, ...extra } = s;
    return {
      code: Number(code),
      baseId: Number(baseId),
      level: Number(level),
      name: String(name ?? ""),
      rangeCells: Number(rangeCells ?? 0),
      areaCells: Number(areaCells ?? 0),
      costMp: Number(costMp ?? 0),
      cooldownMs: Number(cooldownMs ?? 0),
      target: String(target ?? ""),
      passive: passive === true,
      extra,
    };
  });
  await db.delete(skillTemplates);
  await insertChunks(skillRows, (c) => db.insert(skillTemplates).values(c));
  report.skill_templates = skillRows.length;

  const hits = (game.hits ?? {}) as Record<string, Record<string, number>>;
  const monsterNames = (core.monsters ?? {}) as Record<string, string>;
  const monsterRows = new Map<number, typeof monsterTemplates.$inferInsert>();
  for (const m of (game.monsters ?? []) as Json[]) {
    const id = Number(m.templateId);
    monsterRows.set(id, {
      id,
      name: String(m.name ?? monsterNames[id] ?? ""),
      level: Number(m.level ?? 1),
      modelId: m.modelId == null ? null : Number(m.modelId),
      scale: Number(m.scale ?? 1),
      height: m.height == null ? null : Number(m.height),
      hits: hits[id] ?? {},
    });
  }
  for (const [id, name] of Object.entries(monsterNames)) {
    if (!monsterRows.has(Number(id))) monsterRows.set(Number(id), { id: Number(id), name, hits: hits[id] ?? {} });
  }
  await db.delete(monsterTemplates);
  await insertChunks([...monsterRows.values()], (c) => db.insert(monsterTemplates).values(c));
  report.monster_templates = monsterRows.size;

  const npcInfo = (core.npcs ?? {}) as Record<string, Json>;
  const greet = (texts.greet ?? {}) as Record<string, string[]>;
  const talkLines = (talk.lines ?? {}) as Record<string, string>;
  const talkByNpc = (talk.npcs ?? {}) as Record<string, string[]>;
  const npcRows = new Map<number, typeof npcTemplates.$inferInsert>();
  const npcRow = (id: number, base: Json): typeof npcTemplates.$inferInsert => {
    const info = npcInfo[id] ?? {};
    return {
      id,
      name: String(info.name ?? base.name ?? ""),
      title: String(info.title ?? base.role ?? ""),
      level: Number(info.level ?? 0),
      icon: Number(info.icon ?? 0),
      modelId: base.modelId == null ? null : Number(base.modelId),
      height: base.height == null ? null : Number(base.height),
      services: (info.services as string[]) ?? [],
      quests: (info.quests as number[]) ?? [],
      greetings: greet[id] ?? [],
      talk: (talkByNpc[id] ?? []).map((k) => talkLines[k] ?? "").filter(Boolean),
    };
  };
  for (const n of (game.npcs ?? []) as Json[]) npcRows.set(Number(n.templateId), npcRow(Number(n.templateId), n));
  for (const id of Object.keys(npcInfo)) if (!npcRows.has(Number(id))) npcRows.set(Number(id), npcRow(Number(id), {}));
  await db.delete(npcTemplates);
  await insertChunks([...npcRows.values()], (c) => db.insert(npcTemplates).values(c));
  report.npc_templates = npcRows.size;

  const story = (texts.story ?? {}) as Record<string, string[]>;
  const questRows = ((core.quests ?? []) as Json[]).map((q) => {
    const { id, level, start, end, reward, class: classId, title, goal, ...rest } = q;
    return {
      id: Number(id),
      level: Number(level ?? 0),
      startNpc: start == null ? null : Number(start),
      endNpc: end == null ? null : Number(end),
      classId: classId == null ? null : Number(classId),
      title: String(title ?? ""),
      goal: String(goal ?? ""),
      reward: (reward as Json) ?? {},
      data: rest,
      story: story[String(id)] ?? [],
    };
  });
  await db.delete(questTemplates);
  await insertChunks(questRows, (c) => db.insert(questTemplates).values(c));
  report.quest_templates = questRows.length;

  const mapNames = (game.maps ?? {}) as Record<string, string>;
  const poses = (game.poses ?? {}) as Record<string, Record<string, number[]>>;
  const coreMaps: Record<string, object> = { ...(core.maps as Record<string, Json> | undefined), ...customMaps };
  const mapRows: (typeof maps.$inferInsert)[] = [];
  const placed: (typeof mapNpcs.$inferInsert)[] = [];
  const gates: (typeof mapGates.$inferInsert)[] = [];
  const spawns: (typeof mapSpawns.$inferInsert)[] = [];
  for (const id of new Set([...Object.keys(mapNames), ...Object.keys(coreMaps)])) {
    const m = (coreMaps[id] ?? {}) as Json;
    const added = mapAdditions[id];
    const mapId = Number(id);
    mapRows.push({
      id: mapId,
      name: String(m.name ?? mapNames[id] ?? ""),
      rect: (m.rect as number[]) ?? null,
      size: (m.size as number[]) ?? null,
      areas: (m.areas as { name: string; rects: number[][] }[]) ?? [],
    });
    const seen = new Map<number, number>();
    for (const [npcId, x, y] of (m.npcs ?? []) as number[][]) {
      const k = seen.get(npcId!) ?? 0;
      seen.set(npcId!, k + 1);
      placed.push({ mapId, npcId: npcId!, x: x!, y: y!, heading: poses[id]?.[npcId!]?.[k] ?? null });
    }
    for (const g of [...((m.gates ?? []) as { rect: number[]; to: number; at: number[] }[]), ...(added?.gates ?? [])]) {
      gates.push({ mapId, rect: g.rect, toMap: g.to, toX: g.at[0]!, toY: g.at[1]! });
    }
    for (const [monsterId, points] of Object.entries({ ...(m.spawns as Record<string, number[][]> | undefined), ...added?.spawns })) {
      for (const [x, y, radius] of points) spawns.push({ mapId, monsterId: Number(monsterId), x: x!, y: y!, radius: radius ?? 0 });
    }
  }
  await db.delete(maps);
  await db.delete(mapNpcs);
  await db.delete(mapGates);
  await db.delete(mapSpawns);
  await insertChunks(mapRows, (c) => db.insert(maps).values(c));
  await insertChunks(placed, (c) => db.insert(mapNpcs).values(c));
  await insertChunks(gates, (c) => db.insert(mapGates).values(c));
  await insertChunks(spawns, (c) => db.insert(mapSpawns).values(c));
  Object.assign(report, { maps: mapRows.length, map_npcs: placed.length, map_gates: gates.length, map_spawns: spawns.length });

  const portalRows = ((core.portals ?? []) as Json[]).map((p) => ({
    id: Number(p.id),
    npcId: Number(p.npc),
    mapId: Number(p.map),
    at: p.at as number[],
    destinations: p.to as number[][],
  }));
  await db.delete(portals);
  await insertChunks(portalRows, (c) => db.insert(portals).values(c));
  report.portals = portalRows.length;

  const exp = ((game.exp ?? []) as number[]).map((v, i) => ({ level: i + 1, exp: v }));
  await db.delete(expLevels);
  await insertChunks(exp, (c) => db.insert(expLevels).values(c));
  report.exp_levels = exp.length;

  for (const seed of [seedNpc, seedItems, seedCombat, seedCraft]) Object.assign(report, await seed(db, cacheDir));
  return report;
}

export async function seedAccount(db: Db, name: string, password: string, reset = false): Promise<number> {
  const [existing] = await db.select().from(accounts).where(eq(accounts.name, name)).limit(1);
  if (existing) {
    if (reset) await db.update(accounts).set({ passwordHash: await hashPassword(password) }).where(eq(accounts.id, existing.id));
    return existing.id;
  }
  const [made] = await db.insert(accounts).values({ name, passwordHash: await hashPassword(password) }).returning();
  return made!.id;
}

export interface SeedResult {
  report: SeedReport;
  account: string;
  /** Undefined when the default password was refused. */
  accountId: number | undefined;
}

/** The whole seed, all or nothing. */
export async function seedAll(database: Database, cacheDir: string, env: NodeJS.ProcessEnv = process.env): Promise<SeedResult> {
  const account = env.SEED_ACCOUNT ?? "test";
  const password = env.SEED_PASSWORD || undefined;
  return database.db.transaction(async (tx) => {
    // Without the file every template would be replaced with nothing; only an empty database may go on.
    if (!existsSync(join(cacheDir, "data", "gamedata.json")) && (await tx.select().from(skillTemplates).limit(1)).length) {
      throw new Error(`no ${cacheDir}/data/gamedata.json: refusing to wipe the seeded game data (set GAMEDATA_DIR)`);
    }
    const report = await seedGameData(tx, cacheDir);
    // The default password is public, so a real server never gets it unasked.
    const refused = database.kind === "postgres" && !password;
    const accountId = refused ? undefined : await seedAccount(tx, account, password ?? "laxelore", !!password);
    return { report, account, accountId };
  });
}
