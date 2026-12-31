import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join as path } from "node:path";
import { and, eq } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import { Container, ItemMessage, decodeItemUpdate, encodeMoveItem, type Item, type ItemUpdate } from "@laxelore/protocol/item-codec.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { loadConfig } from "../../src/config.js";
import { bonusOf, loadBonus } from "../../src/game/combat/stats.js";
import { ODDS, POWDERS, apartPowder, canEnhance, craftData, enhanceFee, stoneSuits } from "../../src/game/craft/data.js";
import { EnhanceError } from "../../src/game/craft/wire.js";
import { itemData } from "../../src/game/items/data.js";
import { characterItems } from "../../src/game/items/schema.js";
import { npcOf } from "../../src/game/npc/service.js";
import { worldOf } from "../../src/game/world/index.js";
import { startTestServer, whileFailing, type TestServer } from "../helpers.js";
import { MIODEN, ask, join, state, type Player } from "../security/player.js";

interface ClientEffect {
  id: number;
  p1: number;
  p2: number;
}
interface ClientInfo {
  kind: number;
  price: number;
  effects: ClientEffect[];
}
interface ClientTables {
  item(id: number): ClientInfo | undefined;
  options: Map<number, { value: number }>;
}
interface Outlook {
  chance: number;
  from: number;
  to: number;
  failLevel: number;
  failBonus: { percent: number } | null;
}
// Not literals: the client's files need DOM types, which the server is checked without.
const dir: string = "../../../client/src/panels/social/";
const { enhanceOpenRequest } = (await import(`${dir}craft/protocol.js`)) as { enhanceOpenRequest(charId: number): Frame };
const rules = (await import(`${dir}craft/rules.js`)) as {
  canEnhance(info: ClientInfo): boolean;
  stoneSuits(info: ClientInfo, attribute: number): boolean;
  enhanceFee(info: ClientInfo): number;
  enhanceOutlook(item: Item, stone: unknown, tables: ClientTables, odds: unknown): Outlook;
};
const { makeBonus } = (await import(`${dir}card/item-card.js`)) as {
  makeBonus(item: Item, info: ClientInfo, tables: ClientTables): { effects: ClientEffect[] };
};
const { ItemTables } = (await import(`${dir}card/item-tables.js`)) as { ItemTables: new (items: unknown, skills: unknown) => ClientTables };
const json = (...file: string[]) => JSON.parse(readFileSync(path(loadConfig().cacheDir, "data", ...file), "utf8"));

const SWORD = 1111001;
const ARMOUR = 2111003;
const [OBSIDIAN, SPIRIT, RELIC, CLOUD] = [5151001, 5151201, 3140001, 3140002];
const FEE = 50;

let server: TestServer;
before(async () => {
  server = await startTestServer();
});
after(() => server.stop());

const ctx = () => server.app.ctx;
/** The world's rolls in this order, the last one again and again. */
async function rolling<T>(rolls: number[], work: () => Promise<T>): Promise<T> {
  const w = worldOf(ctx());
  const was = w.rng;
  let i = 0;
  w.rng = () => rolls[Math.min(i++, rolls.length - 1)]!;
  try {
    return await work();
  } finally {
    w.rng = was;
  }
}
const at = (p: Player, container: number, slot: number) => ({ owner: p.id, container, slot, item: null });
const lay = (p: Player, slot: number, place: number) => encodeMoveItem(p.id, at(p, Container.bag, slot), at(p, Container.intensify, place));
const updates = (frames: Frame[]): ItemUpdate[] => frames.filter((f) => f.id === ItemMessage.updateItem).map((f) => decodeItemUpdate(new Reader(f)));
/** As the client's button does it: both on the anvil, then the request. */
async function enhance(p: Player, piece = 0, stone = 1): Promise<{ all: ItemUpdate[]; last: ItemUpdate }> {
  const all = updates(await ask(p.c, lay(p, piece, 0), lay(p, stone, 1), enhanceOpenRequest(p.id)));
  return { all, last: all.at(-1)! };
}
const set = (p: Player, slot: number, values: Partial<typeof characterItems.$inferInsert>) =>
  ctx().db.update(characterItems).set(values).where(and(eq(characterItems.characterId, p.id), eq(characterItems.slot, slot)));
const bagOf = async (p: Player) => (await state(server, p)).items.map((i): [number, number] => [i.itemId, i.count]);
async function ready(name: string, piece = SWORD, stone = OBSIDIAN): Promise<Player> {
  const p = await join(server, name, { money: 10_000, bag: [[piece, 1], [stone, 5], [RELIC, 20], [CLOUD, 20]] });
  await set(p, 0, { durability: 30 });
  return p;
}

test("stones, bonus and fee are what the client's own files say", async () => {
  const data = await itemData(ctx());
  const file = json("craft", "craft.json") as { stones: unknown[] };
  assert.deepEqual((await craftData(ctx())).stones.map((x) => [x.level, x.attribute, x.stoneId, x.extra]), file.stones);
  const tables = new ItemTables(json("items", "items.json"), json("items", "skills.json"));
  assert.deepEqual([...data.options], [...tables.options].map(([id, { value }]) => [id, value]));
  let good = 0;
  for (const [id, rule] of data.rules) {
    const info = tables.item(id)!;
    assert.equal(canEnhance(rule), rules.canEnhance(info), String(id));
    if (!canEnhance(rule)) continue;
    good++;
    assert.equal(enhanceFee(rule), rules.enhanceFee(info));
    for (const a of [1, 2, 3, 4, 5]) assert.equal(stoneSuits(rule, a), rules.stoneSuits(info, a));
  }
  assert.ok(good > 500);
});

test("a success adds a level and a bonus, for stone, materials and fee", async () => {
  const p = await ready("enhancer");
  const { all, last } = await rolling([0.5, 0], () => enhance(p));
  assert.deepEqual(all[0], { ...all[0]!, op: 3, error: 0, from: at(p, Container.bag, 0) });
  assert.deepEqual([all[0]!.to.container, all[0]!.to.slot, all[0]!.to.item?.id], [Container.intensify, 0, SWORD]);
  assert.deepEqual([all[1]!.from.item?.count, all[1]!.to.item?.count], [4, 1], "one stone of the pile");
  assert.deepEqual([last.op, last.error, last.from.container, last.to.container, last.to.slot], [34, 0, Container.intensify, Container.bag, 0]);
  assert.deepEqual([last.to.item!.intensify, last.to.item!.options], [1, [259, 0, 0, 0, 0]]);
  assert.deepEqual(await bagOf(p), [[SWORD, 1], [OBSIDIAN, 4], [RELIC, 17], [CLOUD, 19]]);
  const { live, row, items } = await state(server, p);
  assert.deepEqual([live.money, row.money], [10_000 - FEE, 10_000 - FEE]);
  assert.deepEqual([items[0]!.intensify, items[0]!.options[0]], [1, 259]);
  const again = (await rolling([0.5, 0.99], () => enhance(p))).last;
  assert.deepEqual([again.to.item!.intensify, again.to.item!.options[0]], [2, 256 + 9]);
});

test("a failure costs the same and takes a level back from +7 on, as the client foretells", async () => {
  const p = await ready("loser");
  const { stones } = await craftData(ctx());
  const tables = new ItemTables(json("items", "items.json"), json("items", "skills.json"));
  const { odds } = json("craft", "craft.json");
  for (let level = 1; level <= 10; level++) {
    const stone = stones.find((x) => x.level === level + 1 && x.attribute === 1)!;
    const { db } = ctx();
    await db.delete(characterItems).where(eq(characterItems.characterId, p.id));
    const step = level * 4;
    await db.insert(characterItems).values([
      { characterId: p.id, container: 1, slot: 0, itemId: SWORD, count: 1, durability: 30, intensify: level, options: [256 + step, 0, 0, 0, 0] },
      { characterId: p.id, container: 1, slot: 1, itemId: stone.stoneId, count: 2 },
      ...stone.extra.map(([itemId, count], i) => ({ characterId: p.id, container: 1, slot: 2 + i, itemId, count })),
    ]);
    const before = { id: SWORD, intensify: level, quality: 0, options: [256 + step, 0, 0, 0, 0] } as Item;
    const told = rules.enhanceOutlook(before, stone, tables, odds);
    assert.equal(told.chance, ODDS.enhance[level]);
    const { last } = await rolling([told.chance], () => enhance(p));
    assert.deepEqual([last.op, last.error, last.to.item!.intensify], [34, 0, told.failLevel], `+${level}`);
    assert.equal(tables.options.get(last.to.item!.options[0]!)?.value, told.failBonus?.percent);
    assert.deepEqual(await bagOf(p), [[SWORD, 1], [stone.stoneId, 1]]);
  }
  assert.equal(p.s.char!.money, 10_000 - 10 * FEE);
});

test("what is refused costs nothing, and the anvil is given back", async () => {
  const p = await ready("refused");
  const refused = async (error: number, piece = 0, stone = 1) => {
    const was = await state(server, p);
    const { all, last } = await rolling([0], () => enhance(p, piece, stone));
    assert.deepEqual([last.op, last.error], [34, error]);
    assert.deepEqual(await state(server, p), was);
    const shown = all.filter((u) => u.to.container === Container.bag && u.to.slot === piece).at(-1);
    assert.equal(shown?.to.item?.id, was.items.find((i) => i.slot === piece)?.itemId, "back in the bag");
  };
  await refused(EnhanceError.stone, 0, 2);
  await refused(EnhanceError.nothing, 1, 2);
  await refused(EnhanceError.nothing, 200, 1);
  await set(p, 0, { durability: 0 });
  await refused(EnhanceError.broken);
  await set(p, 0, { durability: 30, intensify: 11 });
  await refused(EnhanceError.highest);
  await set(p, 0, { intensify: 4 });
  await refused(EnhanceError.stone);
  await set(p, 0, { intensify: 0 });
  p.s.char!.money = FEE - 1;
  await refused(EnhanceError.fee);
  p.s.char!.money = 10_000;
  await set(p, 2, { count: 2 });
  await refused(EnhanceError.materials);
  await set(p, 2, { count: 20 });
  await whileFailing(ctx().db, "update", "character_items", () => refused(150));
  assert.equal(updates(await ask(p.c, enhanceOpenRequest(p.id))).at(-1)!.error, EnhanceError.nothing, "nothing is laid down");
});

test("what is laid down can be taken back, and never left the bag", async () => {
  const p = await ready("hesitant");
  const was = await state(server, p);
  await ask(p.c, lay(p, 0, 0), lay(p, 1, 1));
  assert.deepEqual(await state(server, p), was);
  const back = updates(await ask(p.c, encodeMoveItem(p.id, at(p, Container.intensify, 0), at(p, Container.bag, 9))));
  assert.deepEqual(back.map((u) => [u.from.container, u.from.slot, u.from.item, u.to.slot, u.to.item?.count]), [
    [Container.intensify, 0, null, 0, 1],
    [Container.intensify, 1, null, 1, 5],
  ]);
});

test("an enhanced piece is as strong as its card says", async () => {
  const data = await itemData(ctx());
  const p = await ready("strong", ARMOUR, SPIRIT);
  p.s.char!.level = 30;
  const tables = new ItemTables(json("items", "items.json"), json("items", "skills.json"));
  const defense = async (options: number[], quality: number) => {
    await set(p, 0, { container: Container.equipment, slot: 5, options, quality });
    await set(p, 5, { options, quality });
    await loadBonus(ctx(), p.s.char!);
    return bonusOf(ctx(), p.id)!.defense;
  };
  assert.equal(await defense([0, 0, 0, 0, 0], 0), 12);
  const HALF = 3 * 256 + 46;
  assert.equal(data.options.get(HALF), 50);
  assert.equal(await defense([HALF, 0, 0, 0, 0], 0), 18);
  for (const quality of [0, 2]) {
    const card = makeBonus({ id: ARMOUR, options: [HALF], quality } as Item, tables.item(ARMOUR)!, tables).effects;
    assert.equal(await defense([HALF, 0, 0, 0, 0], quality), card[0]!.p1);
  }
});

test("gear from a shop sells for more than the powder it is taken apart into", async () => {
  const n = await npcOf(ctx()).tables();
  const worth = (count: number) => Math.max(...POWDERS.flatMap((x) => [n.sellPrice(x, count, 0, undefined), (count / 100) * n.sellPrice(x + 1, 1, 0, undefined)]));
  const { rules: all } = await itemData(ctx());
  let gear = 0;
  for (const goods of n.stock.values())
    for (const { itemId } of goods) {
      const rule = all.get(itemId)!;
      if (rule.type !== 1 || rule.price === 0) continue;
      gear++;
      assert.ok(2 * worth(apartPowder(rule.level)) < rule.price / 5, String(itemId));
    }
  assert.ok(gear > 100);
});

test("who walks about takes no roll from what is enhanced", async () => {
  await join(server, "watcher");
  const w = worldOf(ctx());
  let taken = 0;
  await rolling([0], async () => {
    const roll = w.rng;
    w.rng = () => (taken++, roll());
    for (let now = w.now(), k = 0; k < 600; k++) w.loaded(MIODEN)!.tick((now += 100));
  });
  assert.equal(taken, 0);
});
