import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Frame } from "@laxelore/protocol/framing.js";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import { Container, GOLD_ITEM_ID, MoneyMove, decodeItemUpdate, encodeMoveItem, encodeMoveMoney, makeItem } from "@laxelore/protocol/item-codec.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { BAG_SLOTS, ProcessRequest, encodeAttack, encodeMove, encodeProcessRequest, encodeWarp } from "@laxelore/protocol/wire.js";
import { Writer } from "@laxelore/protocol/writer.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { combatOf } from "../../src/game/combat/index.js";
import { npcOf } from "../../src/game/npc/index.js";
import { MonsterObject, NpcObject, worldOf, type WorldService } from "../../src/game/world/index.js";
import { CELL, MIODEN, POTION, TWILIGHT, ask, join, loaded, place, state, type Player } from "./player.js";

const CROSS = 48271;
const PORTAL = 4;
const GATE = { x: 497.5 * CELL, y: 309.5 * CELL };

let server: TestServer;
let w: WorldService;

before(async () => {
  server = await startTestServer();
  w = worldOf(server.app.ctx);
});

after(() => server.stop());

const where = (p: Player): { x: number; y: number } => w.playerOf(p.s)!.at(w.now());
const go = (p: Player, x: number, y: number, id: number = ClientMessage.SetTargetPos): Frame => ({
  id,
  body: encodeMove({ objectId: p.id, destination: { x, y, z: 0 }, current: { x, y, z: 0 }, directionX: 1, directionY: 0 }),
});
const cross = (p: Player, map: number): Frame => ({ id: CROSS, body: new Writer(24).header(p.id).u32(16, map).body });
const pick = (p: Player, objectId: number): Frame => encodeMoveMoney(p.id, MoneyMove.pickUp, objectId);
/** What the client sends for anything but gold. */
const pickItem = (p: Player, objectId: number, itemId = POTION, count = 3): Frame =>
  encodeMoveItem(
    p.id,
    { owner: objectId, container: Container.ground, slot: 0, item: makeItem(itemId, count) },
    { owner: p.id, container: Container.bag, slot: 0, item: null },
  );
const updates = (out: Frame[]) => out.filter((f) => f.id === 34034).map((f) => decodeItemUpdate(new Reader(f)));
const errors = (out: Frame[]): Frame[] => out.filter((f) => f.id === 34050);

test("a jump, a place off the map and a place that is no number leave the player where it was", async (t) => {
  t.mock.method(console, "warn", () => {});
  const p = await join(server, "secjump", { at: [300, 300] });
  const start = where(p);
  await ask(p.c, go(p, start.x + 5000, start.y, ClientMessage.SetJump));
  assert.deepEqual(where(p), start);
  for (const [x, y] of [[NaN, NaN], [Infinity, start.y], [start.x, -Infinity], [-1, -1], [1e9, 1e9], [3e38, 0]] as const) {
    for (const id of [ClientMessage.SetTargetPos, ClientMessage.SetJump]) await ask(p.c, go(p, x, y, id));
    assert.deepEqual(where(p), start, `${x},${y}`);
  }
  await server.app.ctx.saves.save(p.s.char!);
  assert.deepEqual([p.s.char!.x, p.s.char!.y], [start.x, start.y]);
  p.c.close();
});

test("many small hops get no farther than walking and the slack", async (t) => {
  t.mock.method(console, "warn", () => {});
  const p = await join(server, "secspeed", { at: [300, 300] });
  const start = where(p);
  const from = w.now();
  let claimed = 0;
  for (let i = 0; i < 40; i++) {
    // From wherever the server has it, so that being put back does not end the cheat.
    await ask(p.c, go(p, where(p).x + 60, start.y));
    claimed += 60;
    await new Promise((r) => setTimeout(r, 20));
  }
  const pace = w.playerOf(p.s)!.speed * 1.25;
  const most = server.app.ctx.config.moveSlack + pace * (w.now() - from) + CELL;
  const gone = where(p).x - start.x;
  assert.ok(gone <= most && most < claimed, `${gone} of ${claimed}, allowed ${most}`);
  p.c.close();
});

test("claiming to stand at a gate and crossing at once changes no map", async (t) => {
  t.mock.method(console, "warn", () => {});
  const p = await join(server, "secgate");
  const was = await state(server, p);
  const out = await ask(p.c, go(p, GATE.x, GATE.y), cross(p, TWILIGHT));
  assert.deepEqual(out.filter((f) => f.id === CROSS).map((f) => new Reader(f).u32(20)), [1]);

  place(server, p, GATE.x, GATE.y);
  for (const map of [0, MIODEN, 40012, 0xffffffff]) {
    const [answer] = (await ask(p.c, cross(p, map))).filter((f) => f.id === CROSS);
    assert.equal(new Reader(answer!).u32(20), 1, `no gate from here to ${map}`);
  }
  // Only a warp the server started ends with "loaded"; the map in it counts for nothing.
  await ask(p.c, { id: ClientMessage.Warp, body: encodeWarp({ charId: p.id, serial: 0, tileX: 60, tileY: 60, type: 2, mapId: TWILIGHT }) });
  assert.equal(w.playerOf(p.s)!.mapId, MIODEN);
  assert.deepEqual(await state(server, p), was);
  p.c.close();
});

/** Captain Leo to Elf Island, as recorded in fixtures/world.json: where it stands in cells, and what it costs. */
const LEO = { from: 50106, to: 50101, price: 30, x: 46 * CELL, y: 273 * CELL };

const warp = (p: Player, from: number, to: number): Frame => ({
  id: ClientMessage.Warp,
  body: encodeWarp({ charId: p.id, serial: 0, tileX: from, tileY: to, type: PORTAL, mapId: 0 }),
});

test("a portal takes nobody from far away, without the gold or to a place it does not serve", async () => {
  const p = await join(server, "secportal", { at: [357, 450], money: 1_000_000 });
  const { from, to, price, x, y } = LEO;
  const refused = async (what: string, f: Frame): Promise<void> => {
    const was = await state(server, p);
    assert.equal(errors(await ask(p.c, f)).length, 1, what);
    assert.deepEqual(await state(server, p), was, what);
    assert.equal(w.viewer(p.s)!.travel, undefined, what);
  };
  place(server, p, x + 40 * CELL, y);
  await refused("too far", warp(p, from, to));
  place(server, p, x, y);
  await refused("no such destination", warp(p, from, 0xffff));
  await refused("no such portal", warp(p, 0xffff, to));
  await refused("to itself", warp(p, from, from));
  p.s.char!.money = price - 1;
  await server.app.ctx.saves.save(p.s.char!);
  await refused("one gold short", warp(p, from, to));
  // One gold more and it works, so the gold was the reason, and the place was near enough.
  p.s.char!.money = price;
  assert.equal(errors(await ask(p.c, warp(p, from, to))).length, 0);
  assert.equal(p.s.char!.money, 0);
  p.c.close();
});

test("the ground: nothing for who is too far, not the owner, or names something else", async () => {
  const p = await join(server, "secpick", { at: [300, 300] });
  const other = await join(server, "secowner", { at: [300, 300] });
  const here = where(p);
  const far = w.dropItem(MIODEN, { x: here.x + 9 * CELL, y: here.y }, POTION, 3, 0)!;
  const owned = w.dropItem(MIODEN, here, POTION, 3, other.id)!;
  const ownedGold = w.dropItem(MIODEN, here, GOLD_ITEM_ID, 500, other.id)!;
  const elsewhere = await w.map(TWILIGHT).then(() => w.dropItem(TWILIGHT, here, POTION, 3, 0)!);
  const npc = [...w.loaded(MIODEN)!.objects.values()].find((o) => o instanceof NpcObject)!;
  const was = await state(server, p);
  for (const [what, id] of Object.entries({
    far: far.id, owned: owned.id, "owned gold": ownedGold.id, "on another map": elsewhere.id, "an NPC": npc.id, "a player": other.id, nothing: 0, "-1": -1,
  })) {
    assert.equal(errors(await ask(p.c, pick(p, id))).length, 1, what);
    assert.deepEqual(await state(server, p), was, what);
  }
  for (const g of [far, owned, ownedGold, elsewhere]) {
    assert.equal(w.object(g.id), g, "still there");
    w.removeObject(g);
  }
  p.c.close();
  other.c.close();
});

test("the ground: gold and items asked for twice, by two players at once, are given once", async () => {
  const a = await join(server, "secrace1", { at: [300, 300] });
  const b = await join(server, "secrace2", { at: [300, 300] });
  const gold = w.dropItem(MIODEN, where(a), GOLD_ITEM_ID, 500, 0)!;
  const item = w.dropItem(MIODEN, where(a), POTION, 3, 0)!;
  const race = (p: Player): Promise<Frame[]> => ask(p.c, pick(p, gold.id), pick(p, item.id), pick(p, gold.id), pick(p, item.id));
  const out = (await Promise.all([race(a), race(b)])).flat();
  assert.equal(errors(out).length, 6, "8 requests, 2 granted");
  for (const p of [a, b]) await server.app.ctx.saves.save(p.s.char!);
  const [x, y] = [await state(server, a), await state(server, b)];
  assert.deepEqual([x.live.money + y.live.money, x.row.money + y.row.money], [500, 500]);
  assert.deepEqual([...x.items, ...y.items].map((i) => [i.itemId, i.count]), [[POTION, 3]]);
  assert.deepEqual([w.object(gold.id), w.object(item.id)], [undefined, undefined]);
  a.c.close();
  b.c.close();
});

test("the ground: an item moved to the bag lands there once and leaves the ground", async () => {
  const p = await join(server, "secmove", { at: [300, 300], bag: [[POTION, 2]] });
  const g = w.dropItem(MIODEN, where(p), POTION, 3, p.id)!;
  const out = await ask(p.c, pickItem(p, g.id), pickItem(p, g.id));
  const [got, again] = updates(out);
  assert.deepEqual([got!.op, got!.error], [9, 0]);
  assert.deepEqual(got!.to, { owner: p.id, container: Container.bag, slot: 0, item: makeItem(POTION, 5) });
  assert.equal(again!.error, 54, "it is gone by the second time");
  assert.ok(out.some((f) => f.id === 33512 && new Reader(f).u32(16) === g.id), "the client is told the ground is empty");
  assert.equal(w.object(g.id), undefined);
  assert.deepEqual((await state(server, p)).items.map((i) => [i.slot, i.itemId, i.count]), [[0, POTION, 5]]);
  p.c.close();
});

test("the ground: a refused move to the bag says why and changes nothing", async () => {
  const p = await join(server, "secmoveno", { at: [300, 300] });
  const full = await join(server, "secfull", { at: [300, 300], bag: Array.from({ length: BAG_SLOTS }, () => [2123001, 1]) });
  const here = where(p);
  const far = w.dropItem(MIODEN, { x: here.x + 9 * CELL, y: here.y }, POTION, 3, 0)!;
  const owned = w.dropItem(MIODEN, here, POTION, 3, full.id)!;
  const free = w.dropItem(MIODEN, here, POTION, 3, 0)!;
  const refused = async (who: Player, id: number, error: number, what: string): Promise<void> => {
    const was = await state(server, who);
    assert.deepEqual(updates(await ask(who.c, pickItem(who, id))).map((u) => u.error), [error], what);
    assert.deepEqual(await state(server, who), was, what);
  };
  await refused(p, far.id, 40, "too far");
  await refused(p, owned.id, 103, "someone else's");
  await refused(p, full.id, 54, "a player");
  await refused(full, free.id, 123, "a full bag");
  combatOf(server.app.ctx).setVitals(p.s, 0, 0);
  await refused(p, free.id, 103, "dead");
  for (const g of [far, owned, free]) {
    assert.deepEqual([w.object(g.id), g.claimed], [g, false], "still there for others");
    w.removeObject(g);
  }
  p.c.close();
  full.c.close();
});

test("one swing that names the same monster 32 times hits it once", async () => {
  const p = await join(server, "secswing", { at: [357, 450] });
  const combat = combatOf(server.app.ctx);
  const rng = combat.rng;
  combat.rng = () => 0.5;
  try {
    const m = (await w.spawnOnce(p.s, 10260)) as MonsterObject;
    const swing = async (times: number): Promise<number> => {
      m.hp = m.maxHp = 100_000;
      combat.fighter(p.s)!.lastBasic = -Infinity;
      const targets = Array.from({ length: times }, () => ({ objectId: m.id, hp: 0, mp: 0 }));
      const position = { ...m.at(w.now()), z: 0 };
      await ask(p.c, { id: ClientMessage.UseItem, body: encodeAttack({ casterId: p.id, code: 0, hp: 0, mp: 0, position, targets }) });
      return m.maxHp - m.hp;
    };
    const once = await swing(1);
    if (!once) throw new Error("the plain swing missed");
    assert.equal(await swing(32), once);
  } finally {
    combat.rng = rng;
    p.c.close();
  }
});

test("the dead neither walk nor pick things up, nor cross or take a portal, until they rise", async () => {
  const p = await join(server, "secdead", { at: [300, 300] });
  try {
    combatOf(server.app.ctx).setVitals(p.s, 0, 0);
    const start = where(p);
    const g = w.dropItem(MIODEN, start, GOLD_ITEM_ID, 500, 0)!;
    await ask(p.c, go(p, start.x + 100, start.y), pick(p, g.id));
    assert.deepEqual([where(p), p.s.char!.money], [start, 0]);
    await ask(p.c, go(p, start.x + 100, start.y, ClientMessage.SetJump));
    assert.deepEqual(where(p), start);

    place(server, p, GATE.x, GATE.y);
    const out = await ask(p.c, cross(p, TWILIGHT));
    assert.deepEqual(out.filter((f) => f.id === CROSS).map((f) => new Reader(f).u32(20)), [1]);
    p.s.char!.money = LEO.price;
    place(server, p, LEO.x, LEO.y);
    assert.equal(errors(await ask(p.c, warp(p, LEO.from, LEO.to))).length, 1);
    assert.deepEqual([w.playerOf(p.s)!.mapId, w.viewer(p.s)!.travel, p.s.char!.money], [MIODEN, undefined, LEO.price]);

    place(server, p, start.x, start.y);
    await ask(p.c, { id: ClientMessage.ProcessRequest, body: encodeProcessRequest(p.id, ProcessRequest.reviveOnTheSpot) });
    await ask(p.c, go(p, start.x + 50, start.y), pick(p, g.id));
    assert.deepEqual([where(p), p.s.char!.money], [{ x: start.x + 50, y: start.y }, LEO.price + 500]);
  } finally {
    p.c.close();
  }
});

test("a player between two maps picks nothing up, hits nothing and reaches no NPC at the place it left", async () => {
  const p = await join(server, "secghost", { at: [300, 300] });
  const npcs = npcOf(server.app.ctx);
  try {
    const npc = [...w.loaded(MIODEN)!.objects.values()].find((o) => o instanceof NpcObject)!;
    const spot = npc.at(w.now());
    place(server, p, spot.x, spot.y);
    const reached = async (): Promise<boolean[]> => [!!(await npcs.near(p.s, npc.id)), npcs.nearTemplate(p.s, npc.templateId)];
    assert.deepEqual(await reached(), [true, true]);
    const m = (await w.spawnOnce(p.s, 10260)) as MonsterObject;
    const g = w.dropItem(MIODEN, where(p), GOLD_ITEM_ID, 500, 0)!;
    assert.ok(await w.teleport(p.s, TWILIGHT, { x: 583 * CELL, y: 60 * CELL }));
    combatOf(server.app.ctx).fighter(p.s)!.lastBasic = -Infinity;
    const targets = [{ objectId: m.id, hp: 0, mp: 0 }];
    const swing = { id: ClientMessage.UseItem, body: encodeAttack({ casterId: p.id, code: 0, hp: 0, mp: 0, position: { ...m.at(w.now()), z: 0 }, targets }) };
    await ask(p.c, pick(p, g.id), swing);
    assert.deepEqual([p.s.char!.money, m.hp], [0, m.maxHp]);
    assert.deepEqual(await reached(), [false, false]);

    await ask(p.c, loaded());
    const there = w.dropItem(TWILIGHT, where(p), GOLD_ITEM_ID, 500, 0)!;
    await ask(p.c, pick(p, there.id));
    assert.deepEqual([w.playerOf(p.s)!.mapId, p.s.char!.money], [TWILIGHT, 500], "arrived, it can again");
  } finally {
    p.c.close();
  }
});
