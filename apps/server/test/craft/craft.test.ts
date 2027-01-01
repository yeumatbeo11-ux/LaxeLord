import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join as path } from "node:path";
import { eq } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import { ServerMessage } from "@laxelore/protocol/ids.js";
import { ItemMessage, decodeItemUpdate, type Item } from "@laxelore/protocol/item-codec.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { BAG_SLOTS } from "@laxelore/protocol/wire.js";
import { loadConfig } from "../../src/config.js";
import { loadCharacter } from "../../src/core/characters.js";
import { enterBundle } from "../../src/core/enter.js";
import { characters } from "../../src/core/schema.js";
import { bonusOf, loadBonus } from "../../src/game/combat/stats.js";
import { CRAFTSMAN, ODDS, POWDERS, REGROW_MS, SKILLS, Skill, apartPowder, apartSkill, craftData } from "../../src/game/craft/data.js";
import { gatherersOf } from "../../src/game/craft/gather.js";
import { CraftError, CraftMessage, CraftMode, collectReply, craftReply, learnReply, oddsFrame } from "../../src/game/craft/wire.js";
import { characterItems } from "../../src/game/items/schema.js";
import { NodeObject, worldOf } from "../../src/game/world/index.js";
import { startTestServer, whileFailing, type TestServer } from "../helpers.js";
import { TWILIGHT, ask, beside, create, enter, join, place, state, type Player } from "../security/player.js";

type Pairs = [number, number][];
interface ClientProtocol {
  readInitBits(r: Reader): Set<number>;
  readLearn(r: Reader): { charId: number; error: number; learnId: number; bits: Set<number> };
  readCraft(r: Reader): { charId: number; error: number; mode: number; remaining: number; id: number; products: { itemId: number; count: number }[] };
  readCollect(r: Reader): { charId: number; error: number; objectId: number };
  readCollected(r: Reader): { charId: number; success: boolean };
  parseOdds(r: { frame: Frame }): { craftHigh: number; craftGrades: number[] } | null;
  craftRequest(charId: number, mode: number, id: number, count?: number, extra?: number): Frame;
  learnRequest(charId: number, id: number, teacher?: number): Frame;
  collectRequest(charId: number, objectId: number): Frame;
  cancelCastRequest(charId: number): Frame;
}
interface ClientItem {
  needs: { level: number };
}
interface ClientRules {
  betterKinds(info: ClientItem, tables: unknown, odds: { craftGrades: number[] }): { info: { id: number } }[];
  apartSkill(info: ClientItem): number;
  powderFromApart(info: ClientItem, odds: { apart: number[] }): number;
}
// Not literals: the client's files need DOM types, which the server is checked without.
const dir: string = "../../../client/src/panels/social/";
const proto = (await import(`${dir}craft/protocol.js`)) as ClientProtocol;
const rules = (await import(`${dir}craft/rules.js`)) as ClientRules;
const { ItemTables } = (await import(`${dir}card/item-tables.js`)) as {
  ItemTables: new (items: unknown, skills: unknown) => { item(id: number): ClientItem | undefined };
};
const json = (...file: string[]) => JSON.parse(readFileSync(path(loadConfig().cacheDir, "data", ...file), "utf8"));

/** The first recipe of the file: one branch and three copper for a plain sword of level 1. */
const SWORD_RECIPE = 10101;
const SWORD = 1111001;
const FINE_SWORD = 1111101;
const [BRANCH, COPPER] = [5313001, 5316001];
const EARTH = POWDERS[0];
const SHARD = EARTH + 1;

let server: TestServer;
before(async () => {
  server = await startTestServer();
});
after(() => server.stop());

const w = () => worldOf(server.app.ctx);
/** Every roll of the world is this one while `work` runs. */
async function rolling<T>(value: number, work: () => Promise<T>): Promise<T> {
  const was = w().rng;
  w().rng = () => value;
  try {
    return await work();
  } finally {
    w().rng = was;
  }
}
const read = <T>(frames: Frame[], id: number, as: (r: Reader) => T): T[] => frames.filter((f) => f.id === id).map((f) => as(new Reader(f)));
const craftOf = async (p: Player, mode: number, id: number, count = 1, extra = 0) => {
  const frames = await ask(p.c, proto.craftRequest(p.id, mode, id, count, extra));
  return { frames, reply: read(frames, CraftMessage.craft, proto.readCraft)[0]! };
};
const learnOf = async (p: Player, id: number) => read(await ask(p.c, proto.learnRequest(p.id, id, CRAFTSMAN)), CraftMessage.learn, proto.readLearn)[0]!;
const bag = async (p: Player) =>
  (await state(server, p)).items.filter((i) => i.container === 1).map((i): [number, number] => [i.itemId, i.count]).sort((a, b) => a[0] - b[0]);
const knowing = (p: Player, ...bits: number[]) => (p.s.char!.recipes = bits);
const SWORD_BIT = 5;

test("the tables and frames are what the client's own files say", async () => {
  const file = json("craft", "craft.json") as { odds: Record<string, unknown>; skills: number[][]; recipes: [number, number, Pairs, number, Pairs, number][] };
  const { craftHigh, craftGrades, craftFail, craftLow, ...odds } = file.odds;
  assert.deepEqual({ excellent: craftHigh, grades: craftGrades, ...odds }, ODDS);
  assert.deepEqual([craftFail, craftLow], [0, 0], "nothing rolls for these");
  assert.deepEqual(file.skills.map(([id, , , , fee, bit]) => [id, { fee, bit, learnItems: [] }]), [...SKILLS]);

  const { recipes, nodes } = await craftData(server.app.ctx);
  assert.equal(recipes.size, 225);
  assert.equal(nodes.size, 18);
  const tables = new ItemTables(json("items", "items.json"), json("items", "skills.json"));
  let better = 0;
  for (const [id, productId, materials, fee, learnItems, bit] of file.recipes) {
    const r = recipes.get(id)!;
    assert.deepEqual([r.productId, r.materials, r.fee, r.learnItems, r.bit], [productId, materials, fee, learnItems, bit]);
    const kinds = rules.betterKinds(tables.item(productId)!, tables, { craftGrades: [1, 1, 1] }).map((k) => k.info.id);
    assert.deepEqual(r.better.map(([item]) => item), kinds);
    better += kinds.length;
  }
  assert.ok(better > 100);
  for (const level of [1, 40, 41, 80, 81, 100]) {
    assert.equal(apartSkill(level), rules.apartSkill({ needs: { level } }));
    assert.equal(apartPowder(level), rules.powderFromApart({ needs: { level } }, { apart: [...ODDS.apart] }));
  }

  const r = (f: Frame) => new Reader(f);
  assert.deepEqual(proto.readLearn(r(learnReply(7, 80101, [0, 9, 277], 23))), { charId: 7, error: 23, learnId: 80101, bits: new Set([0, 9, 277]) });
  assert.deepEqual(proto.readCraft(r(craftReply(7, 3, 5, [[1, 2], [3, 4]], 9))), {
    ...{ charId: 7, error: 9, mode: 3, remaining: 0, id: 5 },
    products: [{ itemId: 1, count: 2 }, { itemId: 3, count: 4 }],
  });
  assert.deepEqual(proto.readCollect(r(collectReply(7, 9, 40))), { charId: 7, error: 40, objectId: 9 });
  assert.deepEqual(proto.parseOdds({ frame: oddsFrame() })?.craftGrades, [...ODDS.grades]);
});

test("learning: only beside the craftsman, for the fee, once, and kept", async () => {
  const p = await join(server, "learner", { at: [250, 250], money: 700 });
  assert.equal((await learnOf(p, Skill.apart1)).error, CraftError.npc);
  beside(server, p, CRAFTSMAN);
  assert.equal((await learnOf(p, 99)).error, CraftError.data);
  assert.equal((await learnOf(p, Skill.split)).error, CraftError.fee);
  assert.equal((await learnOf(p, 10102)).error, CraftError.materials, "the recipe wants the sword before it");
  assert.deepEqual(await learnOf(p, Skill.apart1), { charId: p.id, error: 0, learnId: Skill.apart1, bits: new Set([0]) });
  assert.equal((await learnOf(p, Skill.apart1)).error, CraftError.notPossible);
  assert.deepEqual([...(await learnOf(p, SWORD_RECIPE)).bits], [0, SWORD_BIT]);
  assert.equal(p.s.char!.money, 0);
  const [row] = await server.app.ctx.db.select().from(characters).where(eq(characters.id, p.id));
  assert.deepEqual([row!.recipes, row!.money], [[0, SWORD_BIT], 0]);
  p.c.close();
  const again = await server.app.ctx.db.transaction((db) => loadCharacter(db, row!.accountId, p.id));
  assert.deepEqual(again!.recipes, [0, SWORD_BIT]);
});

test("the learned patterns are in the first frame of a character", async () => {
  const id = await create(server, "knower");
  await server.app.ctx.db.update(characters).set({ recipes: [3, 200] }).where(eq(characters.id, id));
  const p = await enter(server, "knower", id);
  assert.deepEqual(read(await enterBundle(server.app.ctx, p.s), ServerMessage.InitMChar, proto.readInitBits), [new Set([3, 200])]);
});

test("making: only what is known, for the materials, with the maker's name on it", async () => {
  const p = await join(server, "smith", { bag: [[BRANCH, 2], [COPPER, 6]] });
  assert.equal((await craftOf(p, CraftMode.one, SWORD_RECIPE)).reply.error, CraftError.notLearned);
  knowing(p, SWORD_BIT);
  assert.equal((await craftOf(p, CraftMode.many, SWORD_RECIPE, 2)).reply.error, CraftError.notPossible);
  assert.equal((await craftOf(p, CraftMode.one, 1)).reply.error, CraftError.data);

  const { frames, reply } = await rolling(0.99, () => craftOf(p, CraftMode.one, SWORD_RECIPE));
  assert.deepEqual([reply.error, reply.mode, reply.id, reply.remaining], [0, CraftMode.one, SWORD_RECIPE, 0]);
  const made = read(frames, ItemMessage.updateItem, decodeItemUpdate).find((u) => u.op === 12)!.to.item as Item;
  assert.deepEqual([made.id, made.quality, made.text, made.count], [SWORD, 0, "smith", 1]);
  assert.ok(made.durability > 0);
  assert.deepEqual(await bag(p), [[SWORD, 1], [BRANCH, 1], [COPPER, 3]]);

  const best = await rolling(0, () => craftOf(p, CraftMode.one, SWORD_RECIPE));
  const lucky = read(best.frames, ItemMessage.updateItem, decodeItemUpdate).find((u) => u.op === 12)!.to.item as Item;
  assert.deepEqual([lucky.id, lucky.quality], [FINE_SWORD, 2]);
  assert.deepEqual(await bag(p), [[SWORD, 1], [FINE_SWORD, 1]]);
  assert.equal((await craftOf(p, CraftMode.one, SWORD_RECIPE)).reply.error, CraftError.materials);

  knowing(p, 0);
  const slot = (await state(server, p)).items.find((i) => i.itemId === SWORD)!.slot;
  assert.equal((await craftOf(p, CraftMode.apart, SWORD, 1, slot)).reply.error, CraftError.crafted);
});

test("nothing is lost when the bag is full or the database fails", async () => {
  const full = await join(server, "packed", { bag: [[BRANCH, 2], [COPPER, 6], ...Array(BAG_SLOTS - 2).fill([SWORD, 1])] });
  knowing(full, SWORD_BIT);
  const before = await state(server, full);
  assert.equal((await craftOf(full, CraftMode.one, SWORD_RECIPE)).reply.error, CraftError.bagFull);
  assert.deepEqual(await state(server, full), before);

  const p = await join(server, "unlucky", { money: 5000, bag: [[BRANCH, 1], [COPPER, 3]] });
  knowing(p, SWORD_BIT);
  const was = await state(server, p);
  await whileFailing(server.app.ctx.db, "insert", "character_items", async () => {
    assert.equal((await craftOf(p, CraftMode.one, SWORD_RECIPE)).reply.error, CraftError.data);
  });
  assert.deepEqual(await state(server, p), was);
});

test("essences: 100 powder are one shard, and back", async () => {
  const p = await join(server, "alchemist", { bag: [[EARTH, 120]] });
  assert.equal((await craftOf(p, CraftMode.combine, SHARD)).reply.error, CraftError.notLearned);
  knowing(p, 3, 4);
  assert.equal((await craftOf(p, CraftMode.combine, SWORD)).reply.error, CraftError.data, "essences only");
  assert.equal((await craftOf(p, CraftMode.combine, SHARD)).reply.error, 0);
  assert.deepEqual(await bag(p), [[EARTH, 20], [SHARD, 1]]);
  assert.equal((await craftOf(p, CraftMode.combine, SHARD)).reply.error, CraftError.materials);
  assert.equal((await craftOf(p, CraftMode.split, SHARD)).reply.error, 0);
  assert.deepEqual(await bag(p), [[EARTH, 120]]);
  assert.equal((await craftOf(p, CraftMode.split, SHARD)).reply.error, CraftError.materials);
});

test("taking apart gives powder of two different essences", async () => {
  const p = await join(server, "breaker", { bag: [[SWORD, 1], [COPPER, 1]] });
  assert.equal((await craftOf(p, CraftMode.apart, SWORD, 1, 0)).reply.error, CraftError.skill);
  knowing(p, 0);
  assert.equal((await craftOf(p, CraftMode.apart, SWORD, 1, 1)).reply.error, CraftError.data, "not what lies there");
  assert.equal((await craftOf(p, CraftMode.apart, SWORD, 1, 250)).reply.error, CraftError.data);
  assert.equal((await craftOf(p, CraftMode.apart, COPPER, 1, 1)).reply.error, CraftError.notEquipment);
  for (const roll of [0, 0.5, 0.99]) {
    await server.app.ctx.db.delete(characterItems).where(eq(characterItems.characterId, p.id));
    await server.app.ctx.db.insert(characterItems).values({ characterId: p.id, container: 1, slot: 0, itemId: SWORD, count: 1 });
    const { reply } = await rolling(roll, () => craftOf(p, CraftMode.apart, SWORD, 1, 0));
    assert.equal(reply.error, 0);
    assert.equal(new Set(reply.products.map((x) => x.itemId)).size, 2);
    assert.deepEqual(await bag(p), reply.products.map((x): [number, number] => [x.itemId, x.count]).sort((a, b) => a[0] - b[0]));
    assert.ok(reply.products.every((x) => x.count === apartPowder(1)));
  }
});

test("an excellent piece is 20% stronger when worn, and is used up last", async () => {
  const { ctx } = server.app;
  const p = await join(server, "wearer");
  const wear = async (quality: number) => {
    await ctx.db.delete(characterItems).where(eq(characterItems.characterId, p.id));
    await ctx.db.insert(characterItems).values({ characterId: p.id, container: 3, slot: 2, itemId: SWORD, count: 1, durability: 35, quality });
    await loadBonus(ctx, p.s.char!);
    return bonusOf(ctx, p.id)!.melee;
  };
  assert.deepEqual(await wear(0), [6, 7]);
  assert.deepEqual(await wear(2), [7, 8]);

  await ctx.db.delete(characterItems).where(eq(characterItems.characterId, p.id));
  await ctx.db.insert(characterItems).values([0, 1, 2].map((slot) => ({ characterId: p.id, container: 1, slot, itemId: SWORD, count: 1, quality: slot === 2 ? 2 : 0 })));
  p.s.char!.money = 400;
  beside(server, p, CRAFTSMAN);
  assert.equal((await learnOf(p, 10102)).error, 0);
  assert.deepEqual((await state(server, p)).items.map((i) => i.quality), [0, 2]);
});

const FLOWER = 50010;
const LEAF = 5317010;
async function inForest(name: string, bagged: Pairs = []): Promise<Player> {
  const id = await create(server, name, { bag: bagged });
  await server.app.ctx.db.update(characters).set({ mapId: TWILIGHT, x: 630 * 25, y: 131 * 25 }).where(eq(characters.id, id));
  return enter(server, name, id);
}
const flower = () => [...w().loaded(TWILIGHT)!.objects.values()].find((o): o is NodeObject => o instanceof NodeObject && o.templateId === FLOWER)!;
const collect = async (p: Player, id: number) => read(await ask(p.c, proto.collectRequest(p.id, id)), CraftMessage.collect, proto.readCollect)[0]!;
const collected = (frames: Frame[]) => read(frames, CraftMessage.collected, proto.readCollected);
/** Ends the cast, and waits until the gathering is written. */
async function later(p: Player, ms: number): Promise<Frame[]> {
  gatherersOf(server.app.ctx).tick(w().now() + ms);
  await new Promise((r) => setTimeout(r, 150));
  return ask(p.c);
}

test("gathering: beside the plant, after the cast, once; then it grows again", async () => {
  const p = await inForest("picker");
  const other = await inForest("rival");
  const node = flower();
  assert.equal((await collect(p, node.id)).error, 40, "too far");
  assert.equal((await collect(p, 12345)).error, 54);
  for (const x of [p, other]) place(server, x, node.to.x + 20, node.to.y);
  assert.deepEqual(await collect(p, node.id), { charId: p.id, error: 0, objectId: node.id });
  assert.equal((await collect(p, node.id)).error, 125, "one at a time");
  assert.equal((await collect(other, node.id)).error, 0);
  assert.deepEqual(collected(await later(p, 5000)), [], "not yet");
  const frames = await rolling(0.5, () => later(p, 6500));
  assert.deepEqual(collected(frames).sort((a, b) => Number(b.success) - Number(a.success)), [
    { charId: p.id, success: true },
    { charId: other.id, success: false },
  ]);
  assert.deepEqual(await bag(p), [[LEAF, 2]]);
  assert.deepEqual(await bag(other), []);
  assert.equal(w().object(node.id), undefined);
  assert.equal((await collect(p, node.id)).error, 54);
  gatherersOf(server.app.ctx).tick(w().now() + 7000 + REGROW_MS);
  assert.equal(w().object(node.id), node);
});

test("gathering ends without a plant on walking off, stopping, bad luck or a full bag", async () => {
  const p = await inForest("restless");
  const node = flower();
  const stand = () => place(server, p, node.to.x + 20, node.to.y);
  stand();
  await collect(p, node.id);
  place(server, p, node.to.x + 90, node.to.y);
  assert.deepEqual(collected(await later(p, 100)), [{ charId: p.id, success: false }]);
  stand();
  await collect(p, node.id);
  assert.deepEqual(collected(await ask(p.c, proto.cancelCastRequest(p.id))), [{ charId: p.id, success: false }]);
  assert.deepEqual(collected(await later(p, 7000)), []);
  await collect(p, node.id);
  assert.deepEqual(collected(await rolling(0.95, () => later(p, 7000))), [{ charId: p.id, success: false }]);
  assert.equal(w().object(node.id), node, "still there");
  assert.deepEqual(await bag(p), []);

  const full = await inForest("laden", Array(BAG_SLOTS).fill([SWORD, 1]));
  place(server, full, node.to.x + 20, node.to.y);
  assert.equal((await collect(full, node.id)).error, 123);
  p.s.char!.level = 1;
  const old = (await craftData(server.app.ctx)).nodes.get(FLOWER)!;
  old.level = 2;
  assert.equal((await collect(p, node.id)).error, 70);
  old.level = 1;
});
