import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { combatOf, killExp } from "../../src/game/combat/service.js";
import { GOLD, itemData } from "../../src/game/items/data.js";
import { levelDrops, parseLevelDrops } from "../../src/game/monsters/index.js";
import { worldOf } from "../../src/game/world/index.js";
import { monsterVitals } from "../../src/game/world/data.js";
import { GroundObject } from "../../src/game/world/objects.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { MIODEN, join } from "../security/player.js";

const WHITE_WOLF = 20100;
const BLACK_WOLF = 20101;
const TANISE = 20180;
const MAX_LEVEL = 40;

let server: TestServer;

before(async () => {
  server = await startTestServer();
});
after(() => server.stop());

test("every monster level has drops, all of them real items that a player of about that level can use", async () => {
  const items = await itemData(server.app.ctx);
  for (let level = 1; level <= MAX_LEVEL; level++) {
    const drops = levelDrops(level);
    assert.ok(drops.length > 4, `level ${level}`);
    assert.equal(new Set(drops.map((d) => d.itemId)).size, drops.length, `level ${level} lists an item twice`);
    for (const { itemId, name } of drops) {
      const rule = items.rule(itemId);
      assert.ok(rule, `${name} (${itemId}) exists`);
      assert.ok(rule.level < level + 5, `${name} needs level ${rule.level}, from a monster of level ${level}`);
    }
  }
  assert.deepEqual(levelDrops(MAX_LEVEL + 1), []);
});

test("a bad entry is refused, and the message says which field", () => {
  const drop = { itemId: 1, name: "Axe", rate: 0.1 };
  assert.deepEqual(parseLevelDrops([{ levels: [1, 5], drops: [drop] }]), [{ levels: [1, 5], drops: [{ ...drop, announce: false }] }]);
  const bad: [object, RegExp][] = [
    [{ levels: [5, 1], drops: [] }, /\[0\]\.levels\[1\]/],
    [{ levels: [1], drops: [] }, /\[0\]\.levels must be/],
    [{ levels: [1, 5], drops: [{ ...drop, rate: 2 }] }, /drops\[0\]\.rate/],
    [{ levels: [1, 5], drops: [{ ...drop, name: "" }] }, /drops\[0\]\.name/],
    [{ levels: [1, 5], drops: [{ ...drop, announce: 1 }] }, /drops\[0\]\.announce/],
    [{ levels: [1, 5], drops: [{ ...drop, chance: 1 }] }, /unknown field "chance"/],
  ];
  for (const [band, message] of bad) assert.throws(() => parseLevelDrops([band]), message);
});

test("a boss has 8 times the HP, exp, gold and chance of a level drop, and hits 1.5 times as hard", async () => {
  assert.equal(monsterVitals(TANISE, 14).hp, monsterVitals(1, 14).hp * 8, "as seen in the original");
  const p = await join(server, "bosshunter");
  const w = worldOf(server.app.ctx);
  const combat = combatOf(server.app.ctx);
  const c = p.s.char!;
  c.level = 30;
  const boss = (await w.spawnOnce(p.s, WHITE_WOLF))!;
  assert.deepEqual([boss.level, boss.maxHp], [30, 2449 * 8]);
  assert.equal(killExp(30, boss), 1060 * 8);
  assert.equal(killExp(30, { level: 30, templateId: 1 }), 1060);
  assert.equal(killExp(1, { level: 1, templateId: 1 }), 16, "as recorded");

  combat.rng = () => 0.5;
  c.hp = combat.derived(p.s).maxHp;
  const was = c.hp;
  combat.monsterReached(boss, w.playerOf(p.s)!, w.now() + 60_000);
  assert.equal(was - c.hp, Math.round(94 * 1.5 * 0.95) - Math.floor(combat.derived(p.s).defense / 2));

  const ground = (): GroundObject[] => [...w.loaded(MIODEN)!.objects.values()].filter((o) => o instanceof GroundObject);
  const dropsOf = async (templateId: number, roll: number): Promise<[number, number][]> => {
    const m = (await w.spawnOnce(p.s, templateId))!;
    const before = new Set(ground());
    combat.rng = () => roll;
    await combat.killed(p.s, m);
    return ground().filter((g) => !before.has(g)).map((g) => [g.itemId, g.count]);
  };
  const quest = async (id: number): Promise<number[]> => (await combat.data()).drops.get(id)!;
  assert.deepEqual(await dropsOf(WHITE_WOLF, 0.41), [[GOLD, 1692]], "gold from 1200 to 2400, and no quest item");
  const [, ...items] = await dropsOf(BLACK_WOLF, 0.39);
  assert.deepEqual(items.map(([id]) => id), [...(await quest(BLACK_WOLF)), 5111002], "a quest item at 40%, a potion of 5% at 8 times that");
});

test("DROP_RATE multiplies level drops and boss loot, not gold, quest items or what falls in a private copy", async (t) => {
  const { ctx } = server.app;
  const p = await join(server, "ratehunter");
  const w = worldOf(ctx);
  const combat = combatOf(ctx);
  const { rng } = combat;
  t.after(() => void (Object.assign(ctx.config, { dropRate: 1 }), (combat.rng = rng)));
  p.s.char!.level = 30;
  const loot = [{ itemId: 1111301, name: "Rare Narrow Sword", rate: 0.05, announce: true }];
  // 0.45: over the 40% of a quest item, of a potion (5% x 8 for a boss) and of the loot's 5%, under ten times the last two.
  combat.rng = () => 0.45;
  const fallen = async (mapId: number, dropRate: number): Promise<number[][]> => {
    ctx.config.dropRate = dropRate;
    const m = (await w.spawnOnceAt(mapId, w.playerOf(p.s)!.at(w.now()), BLACK_WOLF, loot))!;
    const ground = (): GroundObject[] => [...w.loaded(mapId)!.objects.values()].filter((o) => o instanceof GroundObject);
    const before = new Set(ground());
    await combat.killed(p.s, m);
    return ground().filter((g) => !before.has(g)).map((g) => [g.itemId, g.count]);
  };
  const [gold, ...none] = await fallen(MIODEN, 1);
  assert.deepEqual([gold![0], none], [GOLD, []]);
  const [sameGold, ...items] = await fallen(MIODEN, 10);
  assert.deepEqual(sameGold, gold);
  const ids = items.map(([id]) => id!);
  assert.ok(ids.includes(loot[0]!.itemId) && ids.length > 1, "the loot and level drops");
  for (const id of (await combat.data()).drops.get(BLACK_WOLF)!) assert.ok(!ids.includes(id), "no quest item");
  const copy = (await w.openCopy(MIODEN, false))!;
  assert.deepEqual(await fallen(copy.id, 10), [gold]);
  w.closeCopy(copy.id);
});
