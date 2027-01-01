import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { ClientMessage, ServerMessage } from "@laxelore/protocol/ids.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import {
  Container,
  ItemMessage,
  decodeItemUpdate,
  encodeItemOp,
  encodeMoveItem,
  makeItem,
  type Item,
  type ItemSlot,
} from "@laxelore/protocol/item-codec.js";
import { decodeMessage } from "@laxelore/protocol/messages.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { encodeSelectCharacter } from "@laxelore/protocol/wire.js";
import { characters } from "../../src/core/schema.js";
import { limitsUsed } from "../../src/core/rate.js";
import { bonusOf } from "../../src/game/combat/stats.js";
import { combatOf } from "../../src/game/combat/index.js";
import { Inventory, itemData, type ItemData } from "../../src/game/items/index.js";
import { Box } from "../../src/game/items/inventory.js";
import { characterItems } from "../../src/game/items/schema.js";
import { worldOf } from "../../src/game/world/index.js";
import { startTestServer, whileFailing, type TestServer } from "../helpers.js";
import { POTION, ask, create, enter, join, loaded, select, state, type Player } from "../security/player.js";

const SWORD = 1111000;
const BOW = 1142000;
const OTHER_POTION = 5111002;

let server: TestServer;
let data: ItemData;
before(async () => {
  server = await startTestServer();
  data = await itemData(server.app.ctx);
});
after(() => server.stop());
beforeEach(() => limitsUsed.clear());

const ctx = () => server.app.ctx;
const slot = (owner: number, container: number, at: number, item: Item | null = null): ItemSlot => ({ owner, container, slot: at, item });
const inBag = (p: Player, from: number, item: Item, to: number): Frame => encodeMoveItem(p.id, slot(p.id, Container.bag, from, item), slot(p.id, Container.bag, to));
const updates = (out: Frame[]) => out.filter((f) => f.id === ItemMessage.updateItem).map((f) => decodeItemUpdate(new Reader(f)));
/** What the client's sim makes of the frames: the set each player has in hand. */
const sets = (out: Frame[]) => out.map(decodeMessage).flatMap((m) => (m.t === "updateEquip" && m.weaponSet !== null ? [[m.objectId, m.weaponSet]] : []));
const bagOf = async (p: Player) =>
  (await state(server, p)).items
    .filter((i) => i.container === Container.bag)
    .sort((a, b) => a.slot - b.slot)
    .map((i) => [i.slot, i.itemId, i.count]);
const savedSet = async (id: number) => (await ctx().db.select().from(characters).where(eq(characters.id, id)))[0]!.weaponSet;

/** A sword in set 1 and a bow in set 2, both for the class and level of the character. */
async function armed(name: string): Promise<number> {
  const id = await create(server, name);
  for (const itemId of [SWORD, BOW]) Object.assign(data.rule(itemId)!, { classMask: 0, level: 1, needs: [0, 0, 0, 0, 0] });
  await ctx().db.insert(characterItems).values(
    [[2, SWORD], [4, BOW]].map(([at, itemId]) => ({ characterId: id, container: Container.equipment, slot: at!, itemId: itemId!, count: 1, durability: 30 })),
  );
  return id;
}

test("the other weapon set counts for the attack, is seen by others, saved and told again on entry", async () => {
  const id = await armed("setswitch");
  const q = await join(server, "setwatch");
  const p = await enter(server, "setswitch", id);
  // Those around are told of who comes at the next tick of the world.
  while (!worldOf(ctx()).viewer(q.s)!.known.has(id)) await new Promise((r) => setTimeout(r, 10));
  await worldOf(ctx()).relook(p.s);
  const attack = () => combatOf(ctx()).weaponAttack(p.s);
  const sword = attack();
  assert.equal(bonusOf(ctx(), id)?.shoots, false);

  const out = await ask(p.c, encodeItemOp(id, 1));
  assert.deepEqual(sets(out), [[id, 1]]);
  assert.ok(out.some((f) => f.id === ServerMessage.UpdateCharUi), "new stats");
  assert.equal(await savedSet(id), 1);
  assert.equal(bonusOf(ctx(), id)?.shoots, true);
  assert.notDeepEqual(attack(), sword);

  // After the figure: made anew, it has set 0 in hand.
  const seen = (await ask(q.c)).map(decodeMessage);
  const made = seen.findLastIndex((m) => m.t === "createPlayer" && m.objectId === id);
  const told = seen.findLastIndex((m) => m.t === "updateEquip" && m.objectId === id && m.weaponSet === 1);
  assert.ok(made >= 0 && told > made, `made ${made}, told ${told}`);

  p.c.close();
  q.c.close();
  while (ctx().online.size) await new Promise((r) => setTimeout(r, 10));
  const again = await enter(server, "setswitch", id);
  assert.equal(bonusOf(ctx(), id)?.shoots, true, "after logging in again");
  const late = await join(server, "setlate");
  assert.ok(worldOf(ctx()).playerOf(again.s)!.also.has("weapons"), "for who comes later");
  assert.deepEqual(sets(await ask(again.c, encodeItemOp(id, 1))).at(-1), [id, 1], "the same again is only answered");

  assert.deepEqual(sets(await ask(again.c, encodeItemOp(id, 0))), [[id, 0]]);
  assert.deepEqual([combatOf(ctx()).weaponAttack(again.s), await savedSet(id)], [sword, 0]);
  again.c.close();
  late.c.close();
});

test("the set in hand is told on entry", async () => {
  const id = await armed("setentry");
  await ctx().db.update(characters).set({ weaponSet: 1 }).where(eq(characters.id, id));
  const { c, token } = await select(server, "setentry");
  const out = await ask(c, { id: ClientMessage.SelectCharacter, body: encodeSelectCharacter("setentry", token, 1, id, ctx().enc) }, loaded());
  assert.deepEqual(sets(out), [[id, 1]]);
  c.close();
});

test("no other set for the dead or after a failed write, and what is not met in it gives nothing", async (t) => {
  const id = await armed("setrefused");
  const p = await enter(server, "setrefused", id);
  const refused = async (what: string, set = 1): Promise<void> => {
    const out = await ask(p.c, encodeItemOp(id, set));
    assert.deepEqual(sets(out), [], what);
    assert.deepEqual([p.s.char!.weaponSet, await savedSet(id)], [0, 0], what);
  };
  await refused("a third set", 5);
  t.mock.method(console, "error", () => {});
  await whileFailing(ctx().db, "update", "characters", () => refused("a failed write"));
  const { hp } = p.s.char!;
  p.s.char!.hp = 0;
  await refused("the dead");
  p.s.char!.hp = hp;

  const bow = data.rule(BOW)!;
  bow.level = 99;
  await ask(p.c, encodeItemOp(id, 1));
  assert.equal(bonusOf(ctx(), id)?.shoots, false);
  assert.deepEqual(bonusOf(ctx(), id)?.ranged, [0, 0]);
  bow.level = 1;
  p.c.close();
});

test("part of a stack goes to an empty slot or a stack of the same", async () => {
  const p = await join(server, "splitter", { bag: [[POTION, 10], [OTHER_POTION, 1]] });
  const [u] = updates(await ask(p.c, inBag(p, 0, makeItem(POTION, 4), 5)));
  assert.deepEqual([u!.error, u!.from.item?.count, u!.to.slot, u!.to.item?.count], [0, 6, 5, 4]);
  assert.deepEqual(await bagOf(p), [[0, POTION, 6], [1, OTHER_POTION, 1], [5, POTION, 4]]);
  await ask(p.c, inBag(p, 0, makeItem(POTION, 1), 5));
  assert.deepEqual(await bagOf(p), [[0, POTION, 5], [1, OTHER_POTION, 1], [5, POTION, 5]]);
  const was = await bagOf(p);
  for (const [count, to] of [[6, 7], [0, 7], [2, 1]] as const) {
    const [no] = updates(await ask(p.c, inBag(p, 0, makeItem(POTION, count), to)));
    assert.notEqual(no!.error, 0, `${count} to slot ${to}`);
    assert.deepEqual(await bagOf(p), was);
  }
  await ask(p.c, inBag(p, 0, makeItem(POTION, 5), 1));
  assert.deepEqual(await bagOf(p), [[0, OTHER_POTION, 1], [1, POTION, 5], [5, POTION, 5]], "whole ones still swap");
  p.c.close();
});

test("a split happens whole or not at all", async () => {
  const id = await create(server, "splitfail", { bag: [[POTION, 10]] });
  const inv = await Inventory.open(ctx().db, id, data);
  await whileFailing(ctx().db, "insert", "character_items", () => assert.rejects(inv.move(Box.bag, 0, Box.bag, 1, 4)));
  for (const i of [inv, await Inventory.open(ctx().db, id, data)]) assert.deepEqual(i.list(Box.bag).slice(0, 2).map((x) => x?.count ?? 0), [10, 0]);
});

test("a quest item is not dropped", async () => {
  const quest = [...data.rules.values()].find((r) => r.type === 3)!;
  const p = await join(server, "questdrop", { bag: [[quest.id, 2]] });
  const out = await ask(p.c, encodeMoveItem(p.id, slot(p.id, Container.bag, 0, makeItem(quest.id, 1)), slot(p.id, Container.ground, 0)));
  // 134 is the client's "This cannot be dropped."
  assert.deepEqual(updates(out).map((u) => u.error), [134]);
  assert.ok(!out.some((f) => f.id === ItemMessage.mapItemDrops));
  assert.deepEqual(await bagOf(p), [[0, quest.id, 2]]);
  p.c.close();
});
