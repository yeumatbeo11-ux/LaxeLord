import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import {
  Container,
  GOLD_ITEM_ID,
  ItemMessage,
  MoneyMove,
  decodeErrorCode,
  decodeInventory,
  decodeItemUpdate,
  decodeMapItem,
  decodeStorage,
  encodeMoveItem,
  encodeMoveMoney,
  makeItem,
  type Item,
  type ItemSlot,
} from "@laxelore/protocol/item-codec.js";
import { SORT_FRAME_ID, parseSortReply, sortHello, sortReply, sortRequest } from "@laxelore/protocol/item-sort.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { BAG_SLOTS, decodeInventory as decodeInventoryEvent } from "@laxelore/protocol/wire.js";
import { Writer } from "@laxelore/protocol/writer.js";
import { limitsUsed } from "../../src/core/rate.js";
import { inventory, readRequest } from "../../src/core/wire.js";
import { itemData, type ItemData } from "../../src/game/items/index.js";
import { characterItems } from "../../src/game/items/schema.js";
import { arrange } from "../../src/game/items/sort.js";
import { worldOf } from "../../src/game/world/index.js";
import { startTestServer, whileFailing, type TestServer } from "../helpers.js";
import { POTION, ask, beside, join, state, type Player } from "../security/player.js";

const SWORD = 1111000;
const WHEENA = 41180;
const OTHER_POTION = 5111002;

let server: TestServer;
let data: ItemData;
before(async () => {
  server = await startTestServer();
  data = await itemData(server.app.ctx);
});
after(() => server.stop());
beforeEach(() => limitsUsed.clear());

const db = () => server.app.ctx.db;
const slot = (owner: number, container: number, at: number, item: Item | null = null): ItemSlot => ({ owner, container, slot: at, item });
const drop = (p: Player, at: number, item: Item | null, box: number = Container.bag, owner = p.id): Frame =>
  encodeMoveItem(p.id, slot(owner, box, at, item), slot(p.id, Container.ground, 0));
const dropGold = (p: Player, n: number): Frame => encodeMoveMoney(p.id, MoneyMove.drop, n);
const pick = (p: Player, objectId: number): Frame => encodeMoveItem(p.id, slot(objectId, Container.ground, 0), slot(p.id, Container.bag, 0));
const updates = (out: Frame[]) => out.filter((f) => f.id === ItemMessage.updateItem).map((f) => decodeItemUpdate(new Reader(f)));
const dropped = (out: Frame[]) => out.filter((f) => f.id === ItemMessage.mapItemDrops).map((f) => decodeMapItem(new Reader(f)));
const sortReplies = (out: Frame[]) => out.map(parseSortReply).filter(Boolean);
const bagOf = async (p: Player): Promise<[number, number, number][]> =>
  (await state(server, p)).items
    .filter((i) => i.container === Container.bag)
    .sort((a, b) => a.slot - b.slot)
    .map((i) => [i.slot, i.itemId, i.count]);

test("a bag of every slot goes over the wire whole, and the original's 60 still decode", () => {
  const items = Array.from({ length: BAG_SLOTS }, (_, i) => ({ ...makeItem(POTION + i, (i % 9) + 1), options: [i, 0, 0, 0, 0] }));
  const f = inventory(7, 42, items);
  assert.deepEqual(decodeInventory(new Reader(f)), { weight: 42, items });
  assert.equal(decodeInventoryEvent(new Reader(f)).items.length, BAG_SLOTS);
  const old = { id: f.id, body: f.body.slice(0, 24 - 4 + 60 * 64) };
  assert.deepEqual(decodeInventory(new Reader(old)).items, items.slice(0, 60));
});

test("sort messages survive the round trip", () => {
  assert.equal(sortHello().id, SORT_FRAME_ID);
  assert.deepEqual(readRequest(sortHello()), { op: "hello" });
  assert.deepEqual(readRequest(sortRequest("bag")), { op: "sort", place: "bag" });
  for (const r of [{ t: "can" }, { t: "done" }, { t: "no", why: "far" }] as const) assert.deepEqual(parseSortReply(sortReply(r)), r);
});

test("part of a stack is dropped and picked up again", async () => {
  const p = await join(server, "dropstack", { bag: [[POTION, 5]] });
  const out = await ask(p.c, drop(p, 0, makeItem(POTION, 2)));
  const [there] = dropped(out);
  assert.deepEqual([there!.itemId, there!.count, there!.ownerId], [POTION, 2, p.id]);
  const [u] = updates(out);
  assert.deepEqual([u!.error, u!.from.container, u!.from.item?.count, u!.to.container], [0, Container.bag, 3, Container.ground]);
  assert.deepEqual(await bagOf(p), [[0, POTION, 3]]);
  await ask(p.c, pick(p, there!.objectId), pick(p, there!.objectId));
  assert.deepEqual(await bagOf(p), [[0, POTION, 5]], "once, though asked twice");
  p.c.close();
});

test("an enhanced, worn piece comes back as it was dropped", async () => {
  const p = await join(server, "dropsword", { bag: [[SWORD, 1]] });
  const has = { durability: 7, intensify: 3, quality: 2, options: [257, 0, 0, 0, 0], text: "mine" };
  await db().update(characterItems).set(has).where(eq(characterItems.characterId, p.id));
  const [there] = dropped(await ask(p.c, drop(p, 0, makeItem(SWORD, 1))));
  assert.deepEqual(await bagOf(p), []);
  await ask(p.c, pick(p, there!.objectId));
  const [back] = (await state(server, p)).items;
  assert.deepEqual({ ...back, id: 0 }, { ...has, id: 0, characterId: p.id, container: Container.bag, slot: 0, itemId: SWORD, count: 1 });
  p.c.close();
});

test("gold is dropped, leaves the purse in the DB, and is picked up", async () => {
  const p = await join(server, "dropgold", { money: 100 });
  const [there] = dropped(await ask(p.c, dropGold(p, 60)));
  assert.deepEqual([there!.itemId, there!.count], [GOLD_ITEM_ID, 60]);
  const after = await state(server, p);
  assert.deepEqual([after.live.money, after.row.money], [40, 40]);
  await ask(p.c, encodeMoveMoney(p.id, MoneyMove.pickUp, there!.objectId));
  assert.equal(p.s.char!.money, 100);
  p.c.close();
});

test("what is not there, not theirs, worn or too much is not dropped", async (t) => {
  const other = await join(server, "dropvictim", { bag: [[POTION, 3]] });
  const p = await join(server, "dropcheat", { money: 50, bag: [[POTION, 3]] });
  await db().insert(characterItems).values({ characterId: p.id, container: Container.equipment, slot: 2, itemId: SWORD, count: 1 });
  const theirs = await state(server, other);
  const was = await state(server, p);
  const refused = async (what: string, f: Frame): Promise<void> => {
    const out = await ask(p.c, f);
    const errors = [
      ...updates(out).map((u) => u.error),
      ...out.filter((x) => x.id === ItemMessage.error).map((x) => decodeErrorCode(new Reader(x)).code),
    ];
    assert.ok(errors.length === 1 && errors[0] !== 0, `${what}: answered ${errors}`);
    assert.deepEqual(dropped(out), [], what);
    assert.deepEqual(await state(server, p), was, what);
  };
  await refused("more than there is", drop(p, 0, makeItem(POTION, 4)));
  await refused("none", drop(p, 0, makeItem(POTION, 0)));
  await refused("another item", drop(p, 0, makeItem(SWORD)));
  await refused("no item named", drop(p, 0, null));
  await refused("an empty slot", drop(p, 1, makeItem(POTION)));
  await refused("a slot past the bag", drop(p, 250, makeItem(POTION)));
  await refused("what is worn", drop(p, 2, makeItem(SWORD), Container.equipment));
  await refused("somebody else's", drop(p, 0, makeItem(POTION), Container.bag, other.id));
  for (const n of [0, 51, 2 ** 32 - 1]) await refused(`${n} gold`, dropGold(p, n));
  t.mock.method(console, "error", () => {});
  await whileFailing(db(), "update", "character_items", () => refused("a failed write", drop(p, 0, makeItem(POTION, 1))));
  p.s.char!.hp = 0;
  await refused("the dead: an item", drop(p, 0, makeItem(POTION)));
  await refused("the dead: gold", dropGold(p, 1));
  assert.deepEqual(await state(server, other), theirs);
  p.c.close();
  other.c.close();
});

test("the same stack and gold dropped twice at once lie there once, and only so many piles in a row", async () => {
  const p = await join(server, "droptwice", { money: 50, bag: [[POTION, 3]] });
  const out = await ask(p.c, drop(p, 0, makeItem(POTION, 3)), drop(p, 0, makeItem(POTION, 3)), dropGold(p, 50), dropGold(p, 50));
  assert.deepEqual(dropped(out).map((d) => [d.itemId, d.count]), [[POTION, 3], [GOLD_ITEM_ID, 50]]);
  assert.deepEqual([await bagOf(p), p.s.char!.money], [[], 0]);
  p.s.char!.money = 1000;
  const many = dropped(await ask(p.c, ...Array.from({ length: 60 }, () => dropGold(p, 1)))).length;
  assert.ok(many < 40, `${many} piles`);
  assert.equal(p.s.char!.money, 1000 - many);
  p.c.close();
});

test("arranged: kinds together, best first, stacks joined, nothing lost", () => {
  const most = data.maxStack(POTION);
  const good = { ...makeItem(SWORD), intensify: 2, durability: 5 };
  const named = { ...makeItem(POTION, 2), text: "x" };
  const slots = [makeItem(POTION, most - 1), null, makeItem(SWORD), named, makeItem(OTHER_POTION, 1), good, makeItem(POTION, 3), null];
  const out = arrange(slots, data);
  assert.equal(out.length, slots.length);
  assert.deepEqual(out.slice(0, 2), [good, makeItem(SWORD)]);
  const potions = out.filter((i) => i?.id === POTION && i.text === "").map((i) => i!.count);
  assert.deepEqual(potions, [most, 2]);
  assert.deepEqual(out.filter((i) => i?.text === "x"), [named]);
  assert.deepEqual(arrange(out, data), out, "again changes nothing");
  // More in a stack than the rules allow is left alone: split, it might not fit.
  const full = Array.from({ length: 3 }, () => makeItem(POTION, most + 5));
  assert.deepEqual(arrange(full, data), full);
});

test("sorting the bag and the storage", async (t) => {
  const p = await join(server, "sorter", { money: 1000, bag: [[POTION, 2], [SWORD, 1], [POTION, 3]] });
  assert.deepEqual(sortReplies(await ask(p.c, sortHello())), [{ t: "can" }]);
  await db().insert(characterItems).values({ characterId: p.id, container: Container.bag, slot: BAG_SLOTS - 1, itemId: POTION, count: 1 });

  const before = await bagOf(p);
  t.mock.method(console, "error", () => {});
  await whileFailing(db(), "delete", "character_items", async () => {
    assert.deepEqual(sortReplies(await ask(p.c, sortRequest("bag"))), [{ t: "no", why: "failed" }]);
  });
  assert.deepEqual(await bagOf(p), before, "whole or not at all");

  const out = await ask(p.c, sortRequest("bag"));
  assert.deepEqual(sortReplies(out), [{ t: "done" }]);
  const shown = decodeInventory(new Reader(out.find((f) => f.id === ItemMessage.inventory)!)).items;
  assert.deepEqual(shown.slice(0, 3).map((i) => i && [i.id, i.count]), [[SWORD, 1], [POTION, 6], null]);
  assert.deepEqual(await bagOf(p), [[0, SWORD, 1], [1, POTION, 6]]);
  const again = await ask(p.c, sortRequest("bag"));
  assert.deepEqual([sortReplies(again), again.some((f) => f.id === ItemMessage.inventory)], [[{ t: "done" }], false]);

  await db().insert(characterItems).values([3, 9].map((at) => ({ characterId: p.id, container: Container.storage, slot: at, itemId: POTION, count: 2 })));
  assert.deepEqual(sortReplies(await ask(p.c, sortRequest("storage"))), [{ t: "no", why: "far" }], "never opened");
  const wheena = beside(server, p, WHEENA);
  await ask(p.c, { id: ItemMessage.selectTarget, body: new Writer(16).u32(8, wheena).body });
  const stored = await ask(p.c, sortRequest("storage"));
  assert.deepEqual(sortReplies(stored), [{ t: "done" }]);
  const box = decodeStorage(new Reader(stored.find((f) => f.id === ItemMessage.storage)!)).items;
  assert.deepEqual(box.flatMap((i, at) => (i ? [[at, i.id, i.count]] : [])), [[0, POTION, 4]]);

  // The sword on the anvil: 9 is the anvil's container.
  await ask(p.c, encodeMoveItem(p.id, slot(p.id, Container.bag, 0, makeItem(SWORD)), slot(p.id, Container.intensify, 0)));
  assert.deepEqual(sortReplies(await ask(p.c, sortRequest("bag"))), [{ t: "no", why: "enhance" }]);
  assert.deepEqual(sortReplies(await ask(p.c, sortRequest("equip"))), [{ t: "no", why: "busy" }]);
  p.c.close();
});

test("a dropped pile is the owner's first, then anybody's", async () => {
  const p = await join(server, "dropper", { bag: [[POTION, 2]] });
  const q = await join(server, "finder");
  const [there] = dropped(await ask(p.c, drop(p, 0, makeItem(POTION, 2))));
  assert.notEqual(updates(await ask(q.c, pick(q, there!.objectId))).at(-1)!.error, 0);
  const g = worldOf(server.app.ctx).object(there!.objectId) as unknown as { droppedAt: number };
  g.droppedAt -= 30_000;
  await ask(q.c, pick(q, there!.objectId));
  assert.deepEqual([await bagOf(p), await bagOf(q)], [[], [[0, POTION, 2]]]);
  p.c.close();
  q.c.close();
});
