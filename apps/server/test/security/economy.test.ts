import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Frame } from "@laxelore/protocol/framing.js";
import {
  MoneyMove,
  decodeItemUpdate,
  decodeMoney,
  encodeBuyBack,
  encodeMoveItem,
  encodeMoveMoney,
  encodeStatPoint,
  makeItem,
  type Item,
  type ItemSlot,
} from "@laxelore/protocol/item-codec.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { Writer } from "@laxelore/protocol/writer.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { characterQuests } from "../../src/game/npc/schema.js";
import { npcOf } from "../../src/game/npc/index.js";
import { QuestWhat, type NpcData } from "../../src/game/npc/data.js";
import { Process } from "../../src/game/npc/wire.js";
import { MIODEN, POTION, ask, beside, enter, join, state, type Player } from "./player.js";
import { NpcObject, worldOf } from "../../src/game/world/index.js";

const SWORD = 2123001;
const PIRRO = 41121;
const SWORD_INDEX = 20;
const RUIZ = 41142;
const POTION_INDEX = 0;
const WHEENA = 41180;
const Box = { bag: 1, equipment: 3, storage: 4, shop: 8 } as const;

let server: TestServer;
let data: NpcData;

before(async () => {
  server = await startTestServer();
  data = await npcOf(server.app.ctx).tables();
});

after(() => server.stop());

const slot = (owner: number, container: number, at: number, item: Item | null = null): ItemSlot => ({ owner, container, slot: at, item });
const buy = (p: Player, npc: number, index: number, item: Item | null): Frame => encodeMoveItem(p.id, slot(npc, Box.shop, index, item), slot(p.id, Box.bag, 0));
const sell = (p: Player, npc: number, at: number, item: Item | null): Frame => encodeMoveItem(p.id, slot(p.id, Box.bag, at, item), slot(npc, Box.shop, 0));
const store = (p: Player, at: number, item: Item | null, to = 0): Frame => encodeMoveItem(p.id, slot(p.id, Box.bag, at, item), slot(p.id, Box.storage, to));
const take = (p: Player, at: number, item: Item | null, to = 0): Frame => encodeMoveItem(p.id, slot(p.id, Box.storage, at, item), slot(p.id, Box.bag, to));
const gold = (p: Player, amount: number): Frame => encodeMoveMoney(p.id, MoneyMove.storage, amount);
const openStorage = (npc: number): Frame => ({ id: 34065, body: new Writer(16).u32(8, npc).body });

const itemErrors = (out: Frame[]): number[] => out.filter((f) => f.id === 34034).map((f) => decodeItemUpdate(new Reader(f)).error);
const moneyErrors = (out: Frame[]): number[] => out.filter((f) => f.id === 34013).map((f) => decodeMoney(new Reader(f)).error);
const processErrors = (out: Frame[]): number[] => out.filter((f) => f.id === 34017).map((f) => new Reader(f).i32(16));

/** One refusal, no success, and nothing changed in memory or in the DB. */
async function refused(p: Player, what: string, f: Frame): Promise<void> {
  const was = await state(server, p);
  const out = await ask(p.c, f);
  const codes = [...itemErrors(out), ...moneyErrors(out), ...processErrors(out)];
  assert.ok(codes.length === 1 && codes[0] !== 0, `${what}: answered ${codes}`);
  assert.deepEqual(await state(server, p), was, what);
}

const counts = (items: { container: number; itemId: number; count: number }[]): number[][] => items.map((i) => [i.container, i.itemId, i.count]);

test("shop: a tampered index, id, count or NPC buys nothing", async () => {
  const p = await join(server, "secbuy", { money: 100_000 });
  const storage = beside(server, p, WHEENA);
  await refused(p, "an NPC without a shop", buy(p, storage, 0, makeItem(POTION)));
  const pirro = beside(server, p, PIRRO);
  const ruiz = beside(server, p, RUIZ);
  await refused(p, "a shop out of reach", buy(p, pirro, SWORD_INDEX, makeItem(SWORD)));
  await refused(p, "an item from another shop", buy(p, ruiz, POTION_INDEX, makeItem(SWORD)));
  await refused(p, "an id nothing has", buy(p, ruiz, POTION_INDEX, makeItem(0xffffffff)));
  await refused(p, "no item", buy(p, ruiz, POTION_INDEX, null));
  await refused(p, "an index past the end", buy(p, ruiz, 255, makeItem(POTION)));
  await refused(p, "no such NPC", buy(p, 0xffffffff, POTION_INDEX, makeItem(POTION)));
  await refused(p, "itself as the shop", buy(p, p.id, POTION_INDEX, makeItem(POTION)));
  // The count is one byte on the wire: -1 arrives as 255.
  for (const count of [0, -1, data.maxStack(POTION) + 1]) await refused(p, `count ${count}`, buy(p, ruiz, POTION_INDEX, makeItem(POTION, count)));
  await refused(p, "another player as the shop", buy(p, p.id + 1, POTION_INDEX, makeItem(POTION)));
  p.c.close();
});

test("shop: the server sets the price and makes the item, whatever the message says", async () => {
  const p = await join(server, "secprice", { money: 100_000 });
  const pirro = beside(server, p, PIRRO);
  const forged: Item = { ...makeItem(SWORD), durability: 60_000, intensify: 10, quality: 5, options: [9, 9, 9, 9, 9], text: "forged" };
  assert.deepEqual(itemErrors(await ask(p.c, buy(p, pirro, SWORD_INDEX, forged))), [0]);
  const got = await state(server, p);
  const price = data.unitPrice(SWORD, 0);
  assert.ok(price > 0);
  assert.deepEqual([got.live.money, got.row.money], [100_000 - price, 100_000 - price]);
  const [{ durability, intensify, quality, options, text }] = got.items as [(typeof got.items)[number]];
  assert.deepEqual([durability, intensify, quality, options, text], [data.items.get(SWORD)!.durability, 0, 0, [0, 0, 0, 0, 0], ""]);

  p.s.char!.money = price * 2 - 1;
  await server.app.ctx.saves.save(p.s.char!);
  const both = await ask(p.c, buy(p, pirro, SWORD_INDEX, makeItem(SWORD)), buy(p, pirro, SWORD_INDEX, makeItem(SWORD)));
  assert.deepEqual(itemErrors(both).map((e) => e !== 0), [false, true], "gold for one, asked for two at once");
  const after = await state(server, p);
  assert.deepEqual([after.live.money, after.row.money, after.items.length], [price - 1, price - 1, 2]);
  p.c.close();
});

test("shop: only what is in the bag can be sold, once", async () => {
  const p = await join(server, "secsell", { money: 10, bag: [[POTION, 3], [SWORD, 1]] });
  const pirro = beside(server, p, PIRRO);
  await refused(p, "another id than the slot has", sell(p, pirro, 0, makeItem(SWORD)));
  await refused(p, "an empty slot", sell(p, pirro, 5, makeItem(POTION)));
  await refused(p, "a slot past the end", sell(p, pirro, 255, makeItem(POTION)));
  await refused(p, "no item", sell(p, pirro, 0, null));
  await refused(p, "count 0", sell(p, pirro, 0, makeItem(POTION, 0)));
  const storage = beside(server, p, WHEENA);
  await refused(p, "an NPC without a shop", sell(p, storage, 0, makeItem(POTION)));
  await refused(p, "a shop out of reach", sell(p, pirro, 0, makeItem(POTION)));

  beside(server, p, PIRRO);
  const all = sell(p, pirro, 0, makeItem(POTION, 255));
  assert.deepEqual(itemErrors(await ask(p.c, all, all)).map((e) => e !== 0), [false, true]);
  const after = await state(server, p);
  const paid = data.sellPrice(POTION, 3, 0);
  assert.ok(paid > 0);
  assert.deepEqual([after.live.money, after.row.money], [10 + paid, 10 + paid], "3 potions, not 255, and not twice");
  assert.deepEqual(counts(after.items), [[Box.bag, SWORD, 1]]);
  p.c.close();
});

test("shop: buying back gives each sold item once, and only at its price", async () => {
  const p = await join(server, "secback", { bag: [[SWORD, 1]] });
  const pirro = beside(server, p, PIRRO);
  const back = (npc: number, id: number, index: number): Frame => encodeBuyBack(p.id, npc, id, index);
  await refused(p, "nothing sold yet", back(pirro, SWORD, 0));
  await ask(p.c, sell(p, pirro, 0, makeItem(SWORD)));
  await refused(p, "another item's id", back(pirro, POTION, 0));
  await refused(p, "a wrong index", back(pirro, SWORD, 1));
  await refused(p, "index -1", back(pirro, SWORD, -1));
  const ruiz = beside(server, p, RUIZ);
  await refused(p, "another shop", back(ruiz, SWORD, 0));
  await refused(p, "a shop out of reach", back(pirro, SWORD, 0));
  beside(server, p, PIRRO);
  const { money } = p.s.char!;
  p.s.char!.money = 0;
  await server.app.ctx.saves.save(p.s.char!);
  await refused(p, "no gold", back(pirro, SWORD, 0));

  p.s.char!.money = money * 2;
  assert.deepEqual(itemErrors(await ask(p.c, back(pirro, SWORD, 0), back(pirro, SWORD, 0))).map((e) => e !== 0), [false, true]);
  const after = await state(server, p);
  assert.deepEqual([after.live.money, after.row.money, counts(after.items)], [money, money, [[Box.bag, SWORD, 1]]]);
  p.c.close();
});

test("storage gold: nothing appears from huge, negative or repeated amounts", async () => {
  const p = await join(server, "secgold", { money: 300 });
  await refused(p, "a storage never opened", gold(p, 10));
  const wheena = beside(server, p, WHEENA);
  await ask(p.c, openStorage(wheena), gold(p, 100));
  assert.deepEqual([(await state(server, p)).kept, p.s.char!.money], [100, 200]);
  for (const amount of [0, 201, 2 ** 31 - 1, -101, -(2 ** 31)]) await refused(p, `amount ${amount}`, gold(p, amount));

  assert.deepEqual(moneyErrors(await ask(p.c, gold(p, -100), gold(p, -100))).filter(Boolean).length, 1, "the same 100 taken twice at once");
  assert.deepEqual(moneyErrors(await ask(p.c, gold(p, 300), gold(p, 300))).filter(Boolean).length, 1, "the same 300 stored twice at once");
  const after = await state(server, p);
  assert.deepEqual([after.live.money, after.row.money, after.kept], [0, 0, 300]);

  beside(server, p, PIRRO);
  await refused(p, "opened, then walked away", gold(p, -100));
  p.c.close();
});

test("storage items: a stack moved, stored or sold twice at once stays one stack", async () => {
  const other = await join(server, "secvictim", { bag: [[SWORD, 1]] });
  const p = await join(server, "secstore", { money: 10_000, bag: [[POTION, 3]] });
  const theirs = await state(server, other);
  await refused(p, "a storage never opened", store(p, 0, makeItem(POTION, 3)));
  const wheena = beside(server, p, WHEENA);
  await ask(p.c, openStorage(wheena));
  await refused(p, "another id than the slot has", store(p, 0, makeItem(SWORD)));
  await refused(p, "an empty slot", store(p, 7, makeItem(POTION)));
  await refused(p, "a slot past the end", store(p, 255, makeItem(POTION)));
  await refused(p, "count 0", store(p, 0, makeItem(POTION, 0)));
  await refused(p, "from an empty storage", take(p, 0, makeItem(POTION, 3)));
  await refused(p, "from another player's bag", encodeMoveItem(p.id, slot(other.id, Box.bag, 0, makeItem(SWORD)), slot(p.id, Box.storage, 0)));

  const was = await state(server, p);
  for (const box of [0, 2, Box.equipment, 9, 10, 0xffffffff]) {
    await ask(p.c, encodeMoveItem(p.id, slot(p.id, box, 0, makeItem(POTION, 3)), slot(p.id, Box.storage, 0)));
    assert.deepEqual(await state(server, p), was, `from container ${box}`);
  }

  const potions = async (): Promise<number[][]> => counts((await state(server, p)).items);
  const forged = { ...makeItem(POTION, 255), intensify: 9 };
  assert.deepEqual(itemErrors(await ask(p.c, store(p, 0, forged), store(p, 0, forged, 1))).map((e) => e !== 0), [false, true]);
  assert.deepEqual(await potions(), [[Box.storage, POTION, 3]]);
  assert.equal((await state(server, p)).items[0]!.intensify, 0);
  assert.deepEqual(itemErrors(await ask(p.c, take(p, 0, forged), take(p, 0, forged, 1))).map((e) => e !== 0), [false, true]);
  assert.deepEqual(await potions(), [[Box.bag, POTION, 3]]);

  // So that shop and storage are both in reach.
  const w = worldOf(server.app.ctx);
  const npc = w.object(wheena)!.at(w.now());
  const shop = [...w.loaded(MIODEN)!.objects.values()].find((o) => o instanceof NpcObject && o.templateId === PIRRO)!;
  const back = shop.at(w.now());
  shop.place(npc, w.now());
  try {
    const { money } = p.s.char!;
    assert.deepEqual(itemErrors(await ask(p.c, sell(p, shop.id, 0, makeItem(POTION, 3)), store(p, 0, makeItem(POTION, 3)))).map((e) => e !== 0), [false, true]);
    assert.deepEqual([await potions(), p.s.char!.money], [[], money + data.sellPrice(POTION, 3, 0)]);
  } finally {
    shop.place(back, w.now());
  }
  assert.deepEqual(await state(server, other), theirs);
  p.c.close();
  other.c.close();
});

test("logging in again while a withdrawal is being written neither doubles nor loses it", async () => {
  const { ctx } = server.app;
  const p = await join(server, "secrelog", { money: 300, bag: [[POTION, 3]] });
  const wheena = beside(server, p, WHEENA);
  await ask(p.c, openStorage(wheena), gold(p, 200), store(p, 0, makeItem(POTION, 3)));
  const was = await state(server, p);
  assert.deepEqual([was.kept, counts(was.items)], [200, [[Box.storage, POTION, 3]]]);
  let release = (): void => {};
  void ctx.saves.run(p.id, () => new Promise<void>((r) => (release = r)));
  p.c.send(gold(p, -200).id, gold(p, -200).body);
  p.c.send(34034, take(p, 0, makeItem(POTION, 3)).body);
  const again = enter(server, "secrelog", p.id);
  await new Promise((r) => setTimeout(r, 200));
  release();
  const q = await again;
  assert.notEqual(q.s, p.s);
  const after = await state(server, q);
  const total = was.live.money + 200;
  assert.deepEqual([after.live.money, after.row.money, after.kept], [total, total, 0]);
  assert.deepEqual(counts(after.items), [[Box.bag, POTION, 3]]);
  q.c.close();
});

test("quests: no reward for one not accepted or not finished, and one reward for two turn-ins at once", async () => {
  const p = await join(server, "secquest", { money: 10 });
  const turnIn = (npc: number, quest: number): Frame => ({
    id: 34017,
    body: new Writer(96).header(p.id).u32(20, Process.complete).u32(56, npc).u32(88, quest).u32(92, 0).body,
  });
  const here = new Set([...worldOf(server.app.ctx).loaded(MIODEN)!.objects.values()].map((o) => (o instanceof NpcObject ? o.templateId : 0)));
  const kills = [...data.quests.values()].find((q) => q.what === QuestWhat.kill && here.has(q.end))!;
  const simple = [...data.quests.values()].find((q) => !q.what && !q.pick.length && !q.bring.length && q.money > 0 && here.has(q.end))!;
  assert.ok(kills && simple);

  beside(server, p, kills.end);
  await refused(p, "not accepted", turnIn(kills.end, kills.id));
  await refused(p, "no such quest", turnIn(kills.end, 0xffffffff));
  await server.app.ctx.db.insert(characterQuests).values([
    { characterId: p.id, questId: kills.id, state: 1, progress: [1, 0, 0, 0] },
    { characterId: p.id, questId: simple.id, state: 1, progress: [0, 0, 0, 0] },
  ]);
  npcOf(server.app.ctx).session(p.s).quests = undefined;
  await refused(p, "one kill missing", turnIn(kills.end, kills.id));

  beside(server, p, simple.end);
  const out = await ask(p.c, turnIn(simple.end, simple.id), turnIn(simple.end, simple.id));
  assert.equal(processErrors(out).filter((e) => e !== 0).length, 1);
  const after = await state(server, p);
  assert.deepEqual([after.live.money, after.row.money, after.live.exp], [10 + simple.money, 10 + simple.money, simple.exp]);
  await refused(p, "turned in before", turnIn(simple.end, simple.id));
  p.c.close();
});

test("stat points: requests sent at once spend no more than there are", async () => {
  const p = await join(server, "secstats", { statPoints: 5 });
  const { strength } = p.s.char!;
  const out = await ask(p.c, ...[3, 3, 0xffff, 1, 1, 1].map((n) => encodeStatPoint(p.id, p.id, 1, n)));
  assert.equal(out.filter((f) => f.id === 34050).length, 3);
  const { live, row } = await state(server, p);
  for (const c of [live, row]) assert.deepEqual([c.strength, c.statPoints], [strength + 5, 0]);
  p.c.close();
});
