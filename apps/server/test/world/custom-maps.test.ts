import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeGateNews, encodeGateTravel, type GateNews } from "@laxelore/protocol/space-gate.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import { startTestServer, type RawClient, type TestServer } from "../helpers.js";
import { REPO_ROOT, loadConfig } from "../../src/config.js";
import { seedGameData } from "../../src/db/seed-data.js";
import { parseCustomMonsters } from "../../src/game/monsters/index.js";
import { MonsterObject, NpcObject, spaceGatesOf, worldOf } from "../../src/game/world/index.js";
import { checkCustomMaps, customMaps, lacksFiles, parseCustomMaps } from "../../src/game/world/custom-maps.js";
import { loadMap, loadMonsterLevels } from "../../src/game/world/data.js";
import { spaceGateData } from "../../src/game/world/space-gates.js";
import { eq } from "drizzle-orm";
import { characters } from "../../src/core/schema.js";
import { startPosition } from "../../src/core/creation.js";
import { CELL, MIODEN, ask, create, enter, join as joinGame, loaded, place } from "../security/player.js";
import { walkableFrom } from "./walkable.js";
import { parseTerrain } from "../../../client/src/data/terrain.js";

const LEAGUE = 60001;
const SUNMERE = 60002;
const JENNIFER = 42140;
const WARP = 34003;
const { cacheDir } = loadConfig();
const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const core = readJson(join(cacheDir, "data", "world", "core.json"));
const gateOf = (map: number) => spaceGateData.gates.find((g) => g.map === map)!;

let server: TestServer;
let made: string;

before(async () => {
  made = makeMaps();
  // An empty folder: whether tools/clone-map.mjs was run here must not decide which gates there are.
  server = await startTestServer({ cacheDir: "no-gamedata" });
  (await spaceGatesOf(server.app.ctx).state).castMs = 100;
});

after(async () => {
  rmSync(made, { recursive: true, force: true });
  await server.stop();
});

/** A gamedata folder of its own, with what tools/make-map.mjs makes in it: one whole map, and the ground of the others. */
function makeMaps(): string {
  const dir = mkdtempSync(join(tmpdir(), "laxelore-make-"));
  const maps2 = join(dir, "assets", "maps2");
  mkdirSync(maps2, { recursive: true });
  writeFileSync(join(maps2, "manifest.merged.json"), JSON.stringify({ maps: { [MIODEN]: "maps2/town.json" } }));
  writeFileSync(join(maps2, "town.json"), JSON.stringify({ sky: { file: "sky.glb" } }));
  for (const only of [["--ground"], ["--only", String(SUNMERE)]]) execFileSync(process.execPath, [join(REPO_ROOT, "tools", "make-map.mjs"), dir, ...only], { stdio: "pipe" });
  return dir;
}

/** Everything up to and with the first frame that `ok` takes. */
async function until(c: RawClient, ok: (f: Frame) => boolean): Promise<Frame[]> {
  const out: Frame[] = [];
  do out.push(await c.next());
  while (!ok(out.at(-1)!));
  return out;
}

test("everything placed on a new map stands on ground that can be walked to from its gate", async () => {
  const { npcs, monsters } = readJson(join(cacheDir, "data", "gamedata.json"));
  const known = (list: { templateId: number }[], id: number): boolean => list.some((t) => t.templateId === id);
  const own = [...parseCustomMonsters(readJson(join(REPO_ROOT, "apps/server/src/game/monsters/custom-monsters.json"))).values()];
  for (const [id, map] of Object.entries(customMaps)) {
    assert.ok(!core.maps[id], `${id} is an original map`);
    const gate = gateOf(Number(id));
    assert.ok(gate, `${map.name} has no gate in space-gates.json`);
    const stands = await walkableFrom(map.name, map.donor ?? join(made, "assets", "maps2", id, "terrain.bin"), gate.arrive);
    stands("the gate", ...gate.at);
    for (const { rect: [x0, y0, x1, y1] } of map.gates) stands("the way out", (x0 + x1) / 2, (y0 + y1) / 2);
    for (const [npc, x, y] of map.npcs) {
      assert.ok(known(npcs, npc), `no NPC ${npc}`);
      stands(`NPC ${npc}`, x, y);
    }
    for (const [monster, places] of Object.entries(map.spawns)) {
      assert.ok(known(monsters, Number(monster)), `no monster ${monster}`);
      for (const [x, y, r] of places) stands(`monster ${monster}`, x, y, r);
    }
    for (const m of own) for (const { mapId, x, y, radius } of m.spawns) if (mapId === Number(id)) stands(m.name, x, y, radius);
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

test("a bad entry in custom-maps.json stops the start and says where", async () => {
  const good = customMaps[LEAGUE]!;
  const bad: [object, RegExp][] = [
    [{ name: " " }, /map 60001\.name/],
    [{ donor: "40009" }, /\.donor must be an id/],
    [{ donor: null }, /\.donor must be an id/],
    [{ rect: [0, 0, 10] }, /\.rect must be 4 numbers/],
    [{ rect: [190, 0, -70, 260] }, /\.rect must be \[left/],
    [{ size: [0, 5] }, /\.size must be above 0/],
    [{ npcs: [[JENNIFER, 44]] }, /npcs\[0\] must be 3 numbers/],
    [{ npcs: [[JENNIFER, 44, 999]] }, /outside the map/],
    [{ gates: [{ rect: [1, 1, 2, 2], at: [1, 1] }] }, /gates\[0\]\.to must be an id/],
    [{ gates: {} }, /gates is not a list/],
    [{ spawns: { x: [] } }, /"x" is not an id/],
    [{ spawns: { 10013: [[46, 209, 7.5]] } }, /whole number from 0/],
    [{ spawns: { 10013: [[46, 2090, 7]] } }, /outside the map/],
    [{ spawn: {} }, /unknown field "spawn"/],
  ];
  for (const [change, reason] of bad) assert.throws(() => parseCustomMaps({ [LEAGUE]: { ...good, ...change } }), reason);
  assert.throws(() => parseCustomMaps([]), /custom-maps\.json is not an object/);
  const { db } = server.app.ctx;
  await checkCustomMaps(db);
  const missing: [object, RegExp][] = [
    [{ donor: 1 }, /original map 1 does not exist/],
    [{ gates: [{ rect: [1, 1, 2, 2], to: 77, at: [1, 1] }] }, /map 77 does not exist/],
    [{ npcs: [[7, 44, 227]] }, /NPC 7 does not exist/],
    [{ spawns: { 7: [[46, 209, 7]] } }, /monster 7 does not exist/],
  ];
  for (const [change, reason] of missing) await assert.rejects(checkCustomMaps(db, { [LEAGUE]: { ...good, ...change } }), reason);
});

test("who was on a map that is gone starts in the town, and the log says so", async (t) => {
  const { db, saves } = server.app.ctx;
  const id = await create(server, "stranded");
  await db.update(characters).set({ mapId: 60999, x: 1, y: 2 }).where(eq(characters.id, id));
  const log = t.mock.method(console, "warn", () => {});
  const p = await enter(server, "stranded", id);
  t.after(() => p.c.close());
  const start = await startPosition(db, 1);
  const { mapId, x, y } = p.s.char!;
  assert.deepEqual({ mapId, x, y }, start);
  assert.equal(worldOf(server.app.ctx).playerOf(p.s)?.mapId, MIODEN);
  assert.ok(log.mock.calls.some((l) => /stranded .*60999.*does not exist/.test(String(l.arguments[0]))));
  await saves.save(p.s.char!);
  assert.equal((await db.select().from(characters).where(eq(characters.id, id)))[0]!.mapId, MIODEN);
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

test("a map without a donor is made from nothing: closed all around, with every file the client asks for", async () => {
  const assets = join(made, "assets");
  const layout = readJson(join(assets, "maps2", String(SUNMERE), "map.json"));
  const { size: [cellsX, cellsY], gates: [out] } = customMaps[SUNMERE]!;
  const land = await parseTerrain(readFileSync(join(assets, "maps2", String(SUNMERE), "terrain.bin")));
  assert.deepEqual([land.cellsX, land.cellsY], [cellsX, cellsY]);
  for (let i = 0; i < cellsX; i++) for (const [x, y] of [[i, 0], [i, cellsY - 1], [0, i], [cellsX - 1, i]] as const) assert.ok(!land.free(x, y), `one walks off at ${x},${y}`);
  // The pond, and the ground beside it.
  assert.ok(!land.free(100, 94) && land.middle(100, 94) < layout.water.levels[0] * CELL);
  const chunks = Object.entries(layout.terrain.chunks) as [string, { file: string; min: number[]; max: number[] }][];
  assert.equal(chunks.length, (cellsX / 32) * (cellsY / 32));
  for (const { file } of [layout.water, ...chunks.map(([, c]) => c)]) {
    const glb = readFileSync(join(assets, file));
    assert.equal(glb.readUInt32LE(8), glb.length);
    const { images } = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)));
    for (const { uri } of images) assert.ok(existsSync(join(assets, file, "..", uri)), `${file} wants ${uri}`);
  }
  assert.ok(existsSync(join(assets, layout.objects.instances)) && existsSync(join(made, "data", "world", "maps", `${SUNMERE}.webp`)));
  const [key, chunk] = chunks[0]!;
  assert.deepEqual([key, chunk.min[0], chunk.min[2], chunk.max[0], chunk.max[2]], ["0_0", 0, -32, 32, 0]);
  // The mesh and the grid are the same ground.
  const [x, height, z] = layout.start.pos;
  assert.ok(Math.abs(land.heightAt(x * CELL, -z * CELL) / CELL - height) < 0.05);

  const town = await walkableFrom("Mioden", MIODEN, gateOf(MIODEN).arrive);
  town("the way out of the valley", ...out!.at);
  const { rect } = core.maps[out!.to].gates.find(({ rect: [x0, y0, x1, y1] }: { rect: number[] }) => out!.at[0] >= x0! && out!.at[0] <= x1! && out!.at[1] >= y0! && out!.at[1] <= y1!) ?? {};
  assert.equal(rect, undefined, "one is sent straight on");
});

test("the files of the map come from its donor, never over an original map", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "laxelore-clone-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const maps2 = join(dir, "assets", "maps2");
  const pictures = join(dir, "data", "world", "maps");
  for (const d of [maps2, pictures]) mkdirSync(d, { recursive: true });
  const donors = [...new Set(Object.values(customMaps).flatMap((m) => m.donor ?? []))];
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
