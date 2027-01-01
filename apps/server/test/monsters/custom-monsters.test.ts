import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadConfig } from "../../src/config.js";
import { seedGameData } from "../../src/db/seed-data.js";
import { combatOf } from "../../src/game/combat/service.js";
import { GOLD } from "../../src/game/items/data.js";
import { checkCustomMonsters, customMonsters, parseCustomMonsters, type CustomMonster } from "../../src/game/monsters/index.js";
import { MonsterObject, worldOf } from "../../src/game/world/index.js";
import { loadMap } from "../../src/game/world/data.js";
import { GroundObject } from "../../src/game/world/objects.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { CELL, MIODEN, POTION, join } from "../security/player.js";

const AXE = 1112000;
const SCARECROW = 10001;
const beast: CustomMonster = {
  templateId: 990001,
  name: "Test Beast",
  level: 5,
  modelId: 51900999,
  hp: 180,
  atk: 100,
  def: 3,
  exp: 77,
  gold: [30, 30],
  drops: [{ itemId: POTION, rate: 1 }, { itemId: AXE, rate: 0 }],
  spawns: [{ mapId: MIODEN, x: 352, y: 430, radius: 4 }],
};
const without = (key: keyof CustomMonster): object => Object.fromEntries(Object.entries(beast).filter(([k]) => k !== key));

let server: TestServer;

before(async () => {
  server = await startTestServer();
  // Before anything loads the map.
  customMonsters.set(beast.templateId, beast);
});

after(async () => {
  await server.stop();
});

test("the committed file names only items and maps that exist", async () => {
  const file = new URL("../../src/game/monsters/custom-monsters.json", import.meta.url);
  await checkCustomMonsters(server.app.ctx.db, loadConfig().cacheDir, parseCustomMonsters(JSON.parse(readFileSync(file, "utf8"))));
});

test("a bad entry is refused, and the message says which field", async () => {
  assert.deepEqual([...parseCustomMonsters([beast]).values()], [beast]);
  const bad: [unknown, RegExp][] = [
    [{}, /not a list/],
    [[without("def")], /\[0\]\.def/],
    [[{ ...beast, hpp: 1 }], /unknown field "hpp"/],
    [[{ ...beast, name: " " }], /\.name/],
    [[{ ...beast, hp: 70_000 }], /\.hp must be a number from 1 to 65535/],
    [[{ ...beast, atk: 1.5 }], /\.atk must be a whole number/],
    [[{ ...beast, gold: [5, 1] }], /\.gold\[1\]/],
    [[{ ...beast, drops: [{ itemId: POTION, rate: 50 }] }], /\.drops\[0\]\.rate/],
    [[{ ...beast, spawns: [{ mapId: MIODEN, x: 1, y: "2", radius: 0 }] }], /\.spawns\[0\]\.y/],
    [[beast, beast], /listed twice/],
  ];
  for (const [json, message] of bad) assert.throws(() => parseCustomMonsters(json), message);

  const { db } = server.app.ctx;
  const check = (m: Partial<CustomMonster>) => checkCustomMonsters(db, "", new Map([[1, { ...beast, ...m }]]));
  await assert.rejects(check({ drops: [{ itemId: 1, rate: 1 }] }), /item 1, which does not exist/);
  await assert.rejects(check({ spawns: [{ mapId: 1, x: 1, y: 1, radius: 0 }] }), /map 1, which does not exist/);
});

test("it spawns with its own numbers, fights with them and pays them out; others stay as they were", async (t) => {
  const p = await join(server, "beasthunter", { at: [352, 432] });
  t.after(() => p.c.close());
  const { ctx } = server.app;
  const w = worldOf(ctx);
  const combat = combatOf(ctx);
  const here = w.loaded(MIODEN)!;
  const all = () => [...here.objects.values()];
  const monsters = (id: number) => all().filter((o): o is MonsterObject => o instanceof MonsterObject && o.templateId === id);

  const [m, ...more] = monsters(beast.templateId);
  assert.ok(m && !more.length, "one monster for radius 4");
  assert.deepEqual([m.level, m.maxHp], [5, 180]);
  assert.ok(Math.hypot(m.to.x - 352 * CELL, m.to.y - 430 * CELL) <= 5 * CELL);

  const real = combat.rng;
  t.after(() => void (combat.rng = real));
  // Middle rolls: no critical hits, and a rate of 0.1 drops nothing.
  combat.rng = () => 0.5;
  const attack = combat.derived(p.s).meleeAttack[0];
  const roll = Math.round(attack * (0.83 + 0.5 * 0.23));
  assert.equal(combat.hit(p.s, m, 0).value, roll - 3);
  const [scarecrow] = monsters(SCARECROW);
  assert.equal(combat.hit(p.s, scarecrow!, 0).value, roll, "level 1 has no defense");

  const me = w.playerOf(p.s)!;
  const c = p.s.char!;
  const now = w.now() + 60_000;
  const taken = (from: MonsterObject): number => {
    const was = c.hp;
    combat.monsterReached(from, me, now);
    return was - c.hp;
  };
  const armour = Math.floor(combat.derived(p.s).defense / 2);
  assert.equal(taken(m), Math.round(100 * 0.95) - armour);
  assert.equal(taken(scarecrow!), Math.max(1, Math.round(7 * 0.95) - armour));

  const paid = async (from: MonsterObject) => {
    const [exp, before] = [c.exp, new Set(all())];
    await combat.killed(p.s, from);
    return { exp: c.exp - exp, ground: all().flatMap((o) => (o instanceof GroundObject && !before.has(o) ? [[o.itemId, o.count]] : [])) };
  };
  assert.deepEqual(await paid(m), { exp: 77, ground: [[GOLD, 30], [POTION, 1]] });
  assert.deepEqual(await paid(scarecrow!), { exp: 16, ground: [[GOLD, 8]] });

  const { expRate, goldRate, dropRate } = ctx.config;
  t.after(() => void Object.assign(ctx.config, { expRate, goldRate, dropRate }));
  Object.assign(ctx.config, { expRate: 2.5, goldRate: 3 });
  assert.deepEqual(await paid(m), { exp: 193, ground: [[GOLD, 90], [POTION, 1]] });
  Object.assign(ctx.config, { expRate: 0, goldRate: 0 });
  assert.deepEqual(await paid(m), { exp: 0, ground: [[POTION, 1]] });
  ctx.config.dropRate = 0;
  assert.deepEqual(await paid(m), { exp: 0, ground: [] });
});

test("a new seed keeps it", async () => {
  const { db } = server.app.ctx;
  await seedGameData(db, loadConfig().cacheDir);
  const spawns = (await loadMap(db, MIODEN))!.spawns;
  assert.equal(spawns.filter((s) => s.monsterId === beast.templateId).length, 1);
  assert.equal(spawns.filter((s) => s.monsterId === SCARECROW).length, 1);
});

test("the client gets name, level and model, and nothing else", async () => {
  const res = await fetch(`http://127.0.0.1:${server.app.port}/api/custom-monsters`);
  assert.deepEqual(await res.json(), [{ templateId: 990001, name: "Test Beast", level: 5, modelId: 51900999 }]);
});
