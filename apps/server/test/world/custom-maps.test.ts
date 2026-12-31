import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeGateNews, encodeGateTravel, type GateNews } from "@laxelore/protocol/space-gate.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import { parseTerrain } from "../../../client/src/data/terrain.js";
import { startTestServer, type RawClient, type TestServer } from "../helpers.js";
import { REPO_ROOT, loadConfig } from "../../src/config.js";
import { seedGameData } from "../../src/db/seed-data.js";
import { MonsterObject, NpcObject, spaceGatesOf, worldOf } from "../../src/game/world/index.js";
import { customMaps, lacksFiles } from "../../src/game/world/custom-maps.js";
import { loadMap, loadMonsterLevels } from "../../src/game/world/data.js";
import { spaceGateData } from "../../src/game/world/space-gates.js";
import { CELL, MIODEN, ask, enter, join as joinGame, loaded, place } from "../security/player.js";

const LEAGUE = 60001;
const JENNIFER = 42140;
const WARP = 34003;
const { cacheDir } = loadConfig();
const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const core = readJson(join(cacheDir, "data", "world", "core.json"));
const gateOf = (map: number) => spaceGateData.gates.find((g) => g.map === map)!;

let server: TestServer;

before(async () => {
  // An empty folder: whether tools/clone-map.mjs was run here must not decide which gates there are.
  server = await startTestServer({ cacheDir: "no-gamedata" });
  (await spaceGatesOf(server.app.ctx).state).castMs = 100;
});

after(() => server.stop());

/** Everything up to and with the first frame that `ok` takes. */
async function until(c: RawClient, ok: (f: Frame) => boolean): Promise<Frame[]> {
  const out: Frame[] = [];
  do out.push(await c.next());
  while (!ok(out.at(-1)!));
  return out;
}

test("everything placed on a new map stands on ground that can be walked to from its gate", async () => {
  const manifest = readJson(join(cacheDir, "assets", "maps2", "manifest.merged.json"));
  const { npcs, monsters } = readJson(join(cacheDir, "data", "gamedata.json"));
  const known = (list: { templateId: number }[], id: number): boolean => list.some((t) => t.templateId === id);
  for (const [id, map] of Object.entries(customMaps)) {
    assert.ok(!core.maps[id], `${id} is an original map`);
    const ground = await parseTerrain(readFileSync(join(cacheDir, "assets", manifest.terrain[map.donor])));
    const gate = gateOf(Number(id));
    assert.ok(gate, `${map.name} has no gate in space-gates.json`);
    const middle = (x: number, y: number) => ({ x: (Math.floor(x) + 0.5) * CELL, y: (Math.floor(y) + 0.5) * CELL });
    const cell = (x: number, y: number): string => `${Math.floor(x)},${Math.floor(y)}`;
    assert.ok(ground.walkable(middle(...gate.arrive).x, middle(...gate.arrive).y), `${map.name}: its gate lets people out off the ground`);
    const reached = new Set([cell(...gate.arrive)]);
    const next: [number, number][] = [gate.arrive];
    for (let p = next.pop(); p; p = next.pop()) {
      const [x, y] = p;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]] as const) {
        const [from, to] = [middle(x, y), middle(nx, ny)];
        const end = ground.lastWalkable(from, to);
        if (reached.has(cell(nx, ny)) || end.x !== to.x || end.y !== to.y) continue;
        reached.add(cell(nx, ny));
        next.push([nx, ny]);
      }
    }
    const stands = (what: string, x: number, y: number, r = 0): void => {
      // A monster is put in the middle of its cell, so up to half a cell's diagonal farther out.
      const reach = r && r + Math.SQRT1_2;
      for (let dy = -Math.floor(reach); dy <= reach; dy++)
        for (let dx = -Math.floor(reach); dx <= reach; dx++)
          if (Math.hypot(dx, dy) <= reach) assert.ok(reached.has(cell(x + dx, y + dy)), `${map.name}: ${what} at ${x},${y} is off the ground at ${x + dx},${y + dy}`);
    };
    stands("the gate", ...gate.at);
    for (const [npc, x, y] of map.npcs) {
      assert.ok(known(npcs, npc), `no NPC ${npc}`);
      stands(`NPC ${npc}`, x, y);
    }
    for (const [monster, places] of Object.entries(map.spawns)) {
      assert.ok(known(monsters, Number(monster)), `no monster ${monster}`);
      for (const [x, y, r] of places) stands(`monster ${monster}`, x, y, r);
    }
  }
});

test("a new seed keeps the map, with its NPC and its monsters of level 6 to 9", async () => {
  const { db } = server.app.ctx;
  await seedGameData(db, cacheDir);
  const map = (await loadMap(db, LEAGUE))!;
  const { name, npcs, rect, spawns } = customMaps[LEAGUE]!;
  assert.deepEqual([map.name, map.rect, map.gates], [name, rect, []]);
  assert.deepEqual(map.npcs, npcs.map(([npcId, x, y]) => ({ npcId, x, y })));
  assert.equal(map.spawns.length, Object.values(spawns).flat().length);
  const levels = await loadMonsterLevels(db);
  assert.deepEqual([...new Set(map.spawns.map((s) => levels.get(s.monsterId)))].sort(), [6, 7, 8, 9]);
  assert.ok(await loadMap(db, MIODEN));
});

test("the client is told of the map", async () => {
  const response = await fetch(`${server.base.replace("ws", "http")}/api/custom-maps`);
  assert.deepEqual(await response.json(), customMaps);
});

test("by gate from Mioden for nothing, logged in again there, and back for Mioden's price", async () => {
  const w = worldOf(server.app.ctx);
  const news = (out: Frame[]): GateNews[] => out.flatMap((f) => decodeGateNews(f) ?? []);
  const p = await joinGame(server, "league", { at: gateOf(MIODEN).at, money: 0 });
  p.c.send(encodeGateTravel(LEAGUE).id, encodeGateTravel(LEAGUE).body);
  await until(p.c, (f) => f.id === WARP);
  p.c.send(ClientMessage.Warp, loaded().body);
  await until(p.c, (f) => decodeGateNews(f)?.t === "arrive");
  const { arrive, at } = gateOf(LEAGUE);
  assert.deepEqual([p.s.char!.mapId, p.s.char!.money], [LEAGUE, 0]);
  assert.deepEqual(w.playerOf(p.s)!.at(w.now()), { x: (arrive[0] + 0.5) * CELL, y: (arrive[1] + 0.5) * CELL });
  const there = [...(await w.map(LEAGUE))!.objects.values()];
  assert.ok(there.some((o) => o instanceof NpcObject && o.templateId === JENNIFER));
  const monsters = new Set(there.flatMap((o) => (o instanceof MonsterObject ? [String(o.templateId)] : [])));
  assert.deepEqual([...monsters].sort(), Object.keys(customMaps[LEAGUE]!.spawns));

  await server.app.ctx.saves.save(p.s.char!);
  p.c.close();
  const again = await enter(server, "league", p.id);
  assert.equal(w.playerOf(again.s)!.mapId, LEAGUE);
  place(server, again, at[0] * CELL, at[1] * CELL);
  assert.deepEqual(news(await ask(again.c, encodeGateTravel(MIODEN))), [{ t: "refused", why: "gold" }]);
  again.s.char!.money = 60;
  again.c.send(encodeGateTravel(MIODEN).id, encodeGateTravel(MIODEN).body);
  await until(again.c, (f) => f.id === WARP);
  assert.deepEqual([again.s.char!.mapId, again.s.char!.money], [MIODEN, 60 - gateOf(MIODEN).price]);
  again.c.close();
});

test("the guide leads from Mioden through the gate to a monster that is only there", async () => {
  // Not literals, as in quest-prey.test.ts: their types need the browser's.
  const world: string = "../../../client/src/hud/world/";
  const { createWorldData, QuestWhat } = await import(`${world}data.js`);
  const { planGuide } = await import(`${world}guide.js`);
  const { WorldModel } = await import(`${world}model.js`);
  const quest = { id: 1, title: "", goal: "", start: 5, end: 5, level: 1, reward: {}, what: QuestWhat.kill, need: [[10043, 5]] };
  const model = new WorldModel(createWorldData({ ...core, quests: [quest], maps: { ...core.maps, ...customMaps } }));
  model.mapId = MIODEN;
  model.active.set(1, { what: QuestWhat.kill, targets: [0, 0, 0], remaining: [5, 0, 0], text: 0, npc: 5 });
  const { gates } = await spaceGatesOf(server.app.ctx).state;
  const ways = (here: number) => gates.filter((g) => g.map !== here).map((gate) => ({ gate, price: gate.price, closed: null }));
  const guide = planGuide({ model, hasMap: () => true, gates: { on: (map: number) => gates.find((g) => g.map === map), ways }, me: { x: 300, y: 300 } }, quest);
  assert.deepEqual([guide.place.map, guide.way.kind, guide.way.to, guide.way.price], [LEAGUE, "portal", LEAGUE, 0]);
});

test("the files of the map come from its donor, never over an original map", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "laxelore-clone-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const maps2 = join(dir, "assets", "maps2");
  const pictures = join(dir, "data", "world", "maps");
  for (const d of [maps2, pictures]) mkdirSync(d, { recursive: true });
  const donors = [...new Set(Object.values(customMaps).map((m) => m.donor))];
  const all = (file: (id: number) => string) => Object.fromEntries(donors.map((id) => [id, file(id)]));
  const manifest = { maps: all((id) => `maps2/${id}.json`), terrain: all((id) => `maps2/${id}.ground`), solids: all((id) => `maps2/${id}.solid`) };
  writeFileSync(join(maps2, "manifest.merged.json"), JSON.stringify(manifest));
  for (const id of donors) {
    writeFileSync(join(maps2, `${id}.json`), JSON.stringify({ id, indoor: true }));
    for (const file of [join(maps2, `${id}.ground`), join(maps2, `${id}.solid`), join(pictures, `${id}.webp`)]) writeFileSync(file, `of ${id}`);
  }
  const clone = () => execFileSync(process.execPath, [join(REPO_ROOT, "tools", "clone-map.mjs"), dir], { stdio: "pipe" });
  assert.ok(lacksFiles(LEAGUE, dir));
  clone();
  assert.ok(!lacksFiles(LEAGUE, dir));
  assert.deepEqual(readJson(join(maps2, String(LEAGUE), "map.json")), { id: LEAGUE, indoor: true });
  assert.equal(readFileSync(join(pictures, `${LEAGUE}.webp`), "utf8"), `of ${customMaps[LEAGUE]!.donor}`);
  assert.ok(existsSync(join(maps2, String(LEAGUE), "terrain.bin")) && existsSync(join(maps2, String(LEAGUE), "solid.bin")));

  writeFileSync(join(maps2, "manifest.merged.json"), JSON.stringify({ ...manifest, maps: { ...manifest.maps, [LEAGUE]: "maps2/own.json" } }));
  assert.throws(clone, /is a map of the original game/);
});
