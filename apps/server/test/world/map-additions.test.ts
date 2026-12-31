import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import { startTestServer, type RawClient, type TestServer } from "../helpers.js";
import { loadConfig } from "../../src/config.js";
import { seedGameData } from "../../src/db/seed-data.js";
import { MonsterObject, mapAdditions, worldOf } from "../../src/game/world/index.js";
import { loadMap, loadMonsterLevels } from "../../src/game/world/data.js";
import { stepGate } from "../../src/game/world/gates.js";
import { CELL, MIODEN, join as joinGame, loaded, place, type Player } from "../security/player.js";
import { walkableFrom } from "./walkable.js";

const [GHOST, STORM, PASSAGE] = [50001, 50002, 40009];
const WARP = 34003;
/** Monsters and their levels, as docs/proposals/2.5-spawns.md has them. */
const PLAN: Record<number, [count: number, lowest: number, highest: number]> = {
  40005: [200, 31, 35],
  40009: [60, 6, 9],
  40010: [60, 10, 15],
  40011: [120, 16, 21],
  50003: [60, 34, 38],
  50004: [60, 37, 39],
};
/** Where one stands who came to a map with new entrances some other way. */
const START: Record<number, [number, number]> = { [MIODEN]: [445, 355], 40002: [560, 870], [GHOST]: [189, 505], [STORM]: [67, 328] };

const { cacheDir } = loadConfig();
const core = JSON.parse(readFileSync(join(cacheDir, "data", "world", "core.json"), "utf8"));
let server: TestServer;
before(async () => {
  server = await startTestServer();
  // Twice: a new seed must neither lose nor double them.
  for (let i = 0; i < 2; i++) await seedGameData(server.app.ctx.db, cacheDir);
});
after(() => server.stop());

const world = () => worldOf(server.app.ctx);

test("the new monsters are as many and as strong as planned, and no original spawn is replaced", async () => {
  const levels = await loadMonsterLevels(server.app.ctx.db);
  for (const [id, added] of Object.entries(mapAdditions)) {
    if (!added.spawns) continue;
    assert.deepEqual(core.maps[id].spawns ?? {}, {}, `${id} has monsters already`);
    const [count, lowest, highest] = PLAN[Number(id)]!;
    const there = [...(await world().map(Number(id)))!.objects.values()].filter((o) => o instanceof MonsterObject);
    const found = there.map((m) => levels.get(m.templateId)!);
    assert.deepEqual([there.length, Math.min(...found), Math.max(...found)], [count, lowest, highest], id);
  }
  assert.deepEqual(Object.keys(mapAdditions).filter((id) => mapAdditions[id]!.spawns), Object.keys(PLAN));
});

test("every way in and out, and every new monster, is on ground that can be walked to", async () => {
  const { db } = server.app.ctx;
  for (const id of [...Object.keys(PLAN), MIODEN, 40002, GHOST, STORM].map(Number)) {
    const map = (await loadMap(db, id))!;
    const ways = Object.values(mapAdditions).flatMap((a) => a.gates ?? []);
    const start = START[id] ?? ways.find((g) => g.to === id)!.at;
    const stands = await walkableFrom(map.name, id, start);
    for (const g of map.gates) {
      const [x0, y0, x1, y1] = g.rect as [number, number, number, number];
      // The guide leads to the middle.
      if (stepGate(map.gates, id, x0, y0)) stands(`the gate to ${g.toMap}`, Math.floor((x0 + x1 + 1) / 2), Math.floor((y0 + y1 + 1) / 2));
      const there = await loadMap(db, g.toMap);
      assert.ok(!stepGate(there!.gates, g.toMap, g.toX, g.toY), `${id} to ${g.toMap}: arrives in a gate`);
    }
    for (const g of ways.filter((w) => w.to === id)) stands("the arrival", ...g.at);
    for (const [monster, places] of Object.entries(mapAdditions[id]?.spawns ?? {})) for (const [x, y, r] of places) stands(`monster ${monster}`, x, y, r);
  }
});

async function warped(c: RawClient): Promise<void> {
  while ((await c.next()).id !== WARP);
}

/** Loads the map it is sent to. */
async function arrive(p: Player): Promise<[number, number, number]> {
  await warped(p.c);
  p.c.send(ClientMessage.Warp, loaded().body);
  await warped(p.c);
  const at = world().playerOf(p.s)!.at(world().now());
  return [p.s.char!.mapId, Math.floor(at.x / CELL), Math.floor(at.y / CELL)];
}

function through(p: Player, x: number, y: number): Promise<[number, number, number]> {
  place(server, p, (x + 0.5) * CELL, (y + 0.5) * CELL);
  return arrive(p);
}

test("on foot from Mioden to Elf Passage and back, and between Ghost Island and Storm Forest", async () => {
  const p = await joinGame(server, "walker");
  assert.deepEqual(await through(p, 418, 265), [PASSAGE, 30, 238]);
  assert.deepEqual(await through(p, 24, 247), [MIODEN, 413, 264]);
  // Does not lead back at once.
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(p.s.char!.mapId, MIODEN);
  await world().teleport(p.s, GHOST, { x: 851 * CELL, y: 358 * CELL });
  await arrive(p);
  assert.deepEqual(await through(p, 869, 371), [STORM, 67, 328]);
  assert.deepEqual(await through(p, 59, 332), [GHOST, 851, 358]);
  p.c.close();
});

test("the dead stay where they fell; nothing leads to the crypt's map, and gates that are crossed do not warp", async () => {
  const p = await joinGame(server, "fallen");
  p.s.char!.hp = 0;
  place(server, p, 418.5 * CELL, 265.5 * CELL);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(p.s.char!.mapId, MIODEN);
  p.c.close();
  assert.equal(stepGate((await world().map(40005))!.data.gates, 40005, 307, 575), undefined);
  assert.equal(stepGate((await world().map(MIODEN))!.data.gates, MIODEN, 310, 67), undefined);
});

test("in the new dungeons the dead are back after a minute, elsewhere after ten seconds", async () => {
  for (const [id, ms] of [[PASSAGE, 60_000], [STORM, 10_000]] as const) {
    const map = (await world().map(id))!;
    const alive = () => [...map.objects.values()].filter((o) => o instanceof MonsterObject && !o.dead).length;
    const all = alive();
    map.kill([...map.objects.values()].find((o) => o instanceof MonsterObject)!, 0, 0);
    map.tick(ms - 1, false);
    assert.equal(alive(), all - 1, `${id} too early`);
    map.tick(ms, false);
    assert.equal(alive(), all, `${id} too late`);
  }
});

test("the client is told, and its guide walks through the new gates", async () => {
  const added = await (await fetch(`${server.base.replace("ws", "http")}/api/map-additions`)).json();
  assert.deepEqual(added, mapAdditions);
  // Not literals, as in quest-prey.test.ts: their types need the browser's.
  const client: string = "../../../client/src/";
  const { addToMaps } = await import(`${client}data/game-data.js`);
  const { createWorldData, QuestWhat } = await import(`${client}hud/world/data.js`);
  const { planGuide } = await import(`${client}hud/world/guide.js`);
  const { WorldModel } = await import(`${client}hud/world/model.js`);
  const quest = { id: 1, title: "", goal: "", start: 5, end: 5, level: 1, reward: {}, what: QuestWhat.kill, need: [[10043, 5]] };
  const model = new WorldModel(createWorldData({ ...core, quests: [quest], maps: addToMaps(core.maps, added) }));
  model.mapId = MIODEN;
  model.active.set(1, { what: QuestWhat.kill, targets: [0, 0, 0], remaining: [5, 0, 0], text: 0, npc: 5 });
  const { place: goal, way } = planGuide({ model, hasMap: () => true, gates: undefined, me: { x: 400, y: 264 } }, quest);
  assert.deepEqual([goal.map, way.kind, way.to, way.price], [PASSAGE, "gate", PASSAGE, 0]);
});
