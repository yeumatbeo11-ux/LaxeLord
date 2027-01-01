import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import { isDeepStrictEqual } from "node:util";
import { asc } from "drizzle-orm";
import type { ServerContext } from "../../core/context.js";
import { readBody, reply } from "../../core/register.js";
import { monsterTemplates } from "../combat/schema.js";
import { customMonsters } from "../monsters/index.js";
import { customMaps } from "./custom-maps.js";
import { checkSpawnOverrides, checkTotal, parseMapSpawns, readSpawnOverrides, writeSpawnOverrides, type Place } from "./custom-spawns.js";
import { loadMap, type MapData } from "./data.js";
import { maps } from "./schema.js";
import { worldOf } from "./service.js";

export const SPAWN_EDITOR_PATH = "/api/spawn-editor/";
const MAX_BODY = 1 << 20;

const isLoopback = (address: string): boolean => isIP(address) !== 0 && /^(::1$|(::ffff:)?127\.)/i.test(address);

/** The dev client passes requests on from this machine, whoever sent them; it names the sender in x-forwarded-for. */
function isLocal(req: IncomingMessage): boolean {
  const senders = String(req.headers["x-forwarded-for"] ?? "").split(",").map((a) => a.trim()).filter(Boolean);
  return [req.socket.remoteAddress ?? "", ...senders].every(isLoopback);
}

const digest = (text: string): Buffer => createHash("sha256").update(text).digest();

/** Every place as the map has it without custom-spawns.json. */
function placesOf(map: MapData): Record<string, Place[]> {
  const out: Record<string, Place[]> = {};
  const exact = new Set<number>();
  for (const s of map.spawns) {
    const list = (out[s.monsterId] ??= []);
    const grid = s.custom ? undefined : map.observed?.grids[s.monsterId];
    if (!grid) list.push([s.x, s.y, s.radius]);
    else if (!exact.has(s.monsterId)) {
      exact.add(s.monsterId);
      list.push(...grid.map(([x, y]): Place => [x, y, 0]));
    }
  }
  return out;
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** For apps/client/editor.html. Only reached when SPAWN_EDITOR_TOKEN is set. It changes the file, never the running world. */
export async function handleSpawnEditor(ctx: ServerContext, file: string, token: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!isLocal(req)) return reply(res, 403, { error: "The editor works only on the server's own machine." });
  if (!timingSafeEqual(digest(String(req.headers["x-editor-token"] ?? "")), digest(token))) return reply(res, 401, { error: "Wrong token." });
  const running = worldOf(ctx).spawnOverrides;
  const what = req.url!.slice(SPAWN_EDITOR_PATH.length);
  if (what === "world" && req.method === "GET") {
    const [mapRows, monsterRows] = await Promise.all([
      ctx.db.select({ id: maps.id, name: maps.name, rect: maps.rect }).from(maps).orderBy(asc(maps.id)),
      ctx.db.select({ id: monsterTemplates.id, name: monsterTemplates.name, level: monsterTemplates.level }).from(monsterTemplates),
    ]);
    const monsters = new Map(monsterRows.map((m) => [m.id, m]));
    for (const m of customMonsters.values()) monsters.set(m.templateId, { id: m.templateId, name: m.name, level: m.level });
    return reply(res, 200, {
      maps: mapRows.filter((m) => m.rect).map(({ id, name }) => ({ id, name })),
      monsters: [...monsters.values()].sort((a, b) => a.level - b.level || a.id - b.id),
    });
  }
  const id = Number(/^maps\/(\d{1,9})$/.exec(what)?.[1]);
  const map = id ? await loadMap(ctx.db, id) : undefined;
  if (!map) return reply(res, 404, { error: "There is no such map." });
  const base = placesOf(map);

  if (req.method === "GET") {
    const saved = readSpawnOverrides(file);
    return reply(res, 200, {
      rect: map.rect,
      ground: customMaps[id]?.donor ?? id,
      npcs: map.npcs.map((n) => [n.x, n.y]),
      gates: map.gates.map((g) => g.rect),
      base,
      spawns: { ...base, ...saved[id] },
      restartNeeded: !isDeepStrictEqual(saved, running),
    });
  }
  if (req.method !== "PUT") return reply(res, 405, { error: "Use GET or PUT." });

  const changed: Record<string, Place[]> = {};
  try {
    const wanted = parseMapSpawns(JSON.parse((await readBody(req, MAX_BODY)) ?? ""), `map ${id}`);
    for (const monster of new Set([...Object.keys(base), ...Object.keys(wanted)])) {
      const places = wanted[monster] ?? [];
      if (!isDeepStrictEqual(places, base[monster] ?? [])) changed[monster] = places;
    }
    await checkSpawnOverrides(ctx.db, { [id]: changed });
  } catch (error) {
    return reply(res, 400, { error: message(error) });
  }
  // From here to the end nothing waits, so two saves cannot undo each other.
  const before = readSpawnOverrides(file);
  const { [id]: _, ...after } = before;
  if (Object.keys(changed).length) after[id] = changed;
  try {
    checkTotal(after);
  } catch (error) {
    return reply(res, 400, { error: message(error) });
  }
  if (!isDeepStrictEqual(before, after)) {
    writeSpawnOverrides(file, after);
    console.log(`[spawn-editor] map ${id} saved`);
  }
  reply(res, 200, { restartNeeded: !isDeepStrictEqual(after, running) });
}
