import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { eq, inArray } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { BAG_SLOTS, encodeDeleteCharacter } from "@laxelore/protocol/wire.js";
import { startApp } from "../../src/app.js";
import { limitsUsed } from "../../src/core/rate.js";
import { characters } from "../../src/core/schema.js";
import { duelsOf } from "../../src/game/duels/index.js";
import { friendsOf } from "../../src/game/friends/index.js";
import { characterItems } from "../../src/game/items/schema.js";
import { Ground, KEEPER, MARKET_MAP, RULES } from "../../src/game/market/data.js";
import { marketOf } from "../../src/game/market/index.js";
import { SHOP_NOT_EMPTY } from "../../src/game/market/service.js";
import { marketDeals, marketGoods, marketOrders, marketShops } from "../../src/game/market/schema.js";
import { MARKET } from "../../src/game/market/wire.js";
import { npcOf } from "../../src/game/npc/index.js";
import { worldOf } from "../../src/game/world/index.js";
import { PASSWORD, startTestServer, whileFailing, type TestServer } from "../helpers.js";
import { CELL, POTION, ask, create, place, select, type Start } from "../security/player.js";
import { enterSocial, gone, meet, settle, type Social } from "../social-client.js";
import { walkableFrom } from "../world/walkable.js";

const marketFile: string = "../../../client/src/app/market.js";
const { Market } = await import(marketFile);

const SWORD = 1111000;
const QUEST_ITEM = 6100001;
/** Half a cell in, like a player who walked there. */
const KEEPER_AT = [262, 253] as const;

type News = { t: string; [key: string]: any };

interface Trader extends Social {
  /** The client's own market. */
  market: any;
  toasts: string[];
}

let server: TestServer;
let round = 0;
let all: Trader[] = [];
let ground: Ground;
/** Good places in the market in cells, each well apart from the others. */
let spots: [number, number][];

const ctx = () => server.app.ctx;
const db = () => ctx().db;
const w = () => worldOf(ctx());

before(async () => {
  server = await startTestServer();
  ground = new Ground((await w().map(MARKET_MAP))!.data);
  spots = [];
  for (let y = 240; y < 300; y++)
    for (let x = 240; x < 310; x++)
      if (!ground.at(x, y).why && spots.every(([a, b]) => Math.hypot(a - x, b - y) >= RULES.spacing + 1)) spots.push([x, y]);
  assert.ok(spots.length > 20);
});
after(() => server.stop());
beforeEach(async () => {
  await Promise.all(all.map(gone));
  all = [];
  round++;
  marketOf(ctx()).clock = Date.now;
  for (const { id } of await db().delete(marketShops).returning({ id: marketShops.characterId })) await marketOf(ctx()).forget(id);
  limitsUsed.clear();
});

const stand = (m: Trader, [x, y]: readonly [number, number]): void => place(server, m, (x + 0.5) * CELL, (y + 0.5) * CELL);

async function login(name: string, id: number): Promise<Trader> {
  const toasts: string[] = [];
  let m: Trader | undefined;
  const items = {
    charId: id,
    bag: [],
    now: () => performance.now(),
    position: () => (m && w().playerOf(m.s)?.at(w().now())) ?? null,
    say: (_where: string, text: string) => toasts.push(text),
    nameOf: (item: { id: number }) => String(item.id),
    info: () => undefined,
    request: (f: Frame) => m!.c.send(f.id, f.body),
  };
  const market = new Market(items);
  m = { ...(await enterSocial(server, name, id, (f) => market.receive(f))), market, toasts };
  all.push(m);
  // The market is told a tick after somebody came.
  for (let i = 0; i < 200 && !m.market.ground; i++) {
    await new Promise((r) => setTimeout(r, 10));
    await settle(m);
  }
  assert.ok(m.market.ground);
  return m;
}

async function trader(letter: string, start: Start = {}, spot = spots[0]!, level = 10): Promise<Trader> {
  const name = `lxm${round}${letter}`;
  const id = await create(server, name, { ...start, at: [spot[0], spot[1]] });
  await db().update(characters).set({ level }).where(eq(characters.id, id));
  const m = await login(name, id);
  stand(m, spot);
  return m;
}

const request = (q: object): Frame => {
  const json = new TextEncoder().encode(JSON.stringify(q));
  const body = new Uint8Array(12 + json.length);
  body.set(json, 12);
  return { id: MARKET, body };
};
const send = (m: Trader, ...qs: object[]): void => qs.forEach((q) => m.c.send(MARKET, request(q).body));
const news = (frames: Frame[]): News[] => frames.filter((f) => f.id === MARKET).map((f) => JSON.parse(new TextDecoder().decode(f.body.subarray(12))));

/** Why each was refused, "" for done; the client reads all that came with it. */
async function say(m: Trader, ...qs: object[]): Promise<string[]> {
  limitsUsed.clear();
  const frames = await ask(m.c, ...qs.map(request));
  for (const f of frames) m.store.receive(f);
  return news(frames).filter((n) => n.t === "answer").map((n) => n.error ?? n.why ?? "");
}

const put = (slot: number, item: number, count: number, price: number) => ({ op: "put", slot, item, count, price, sale: true });
const want = (item: number, count: number, price: number) => ({ op: "want", item, count, price });
const OPEN = { op: "open", name: "Fine things", facing: 90 };
const goodsOf = (id: number) => db().select().from(marketGoods).where(eq(marketGoods.shopId, id)).orderBy(marketGoods.id);
const ordersOf = (id: number) => db().select().from(marketOrders).where(eq(marketOrders.shopId, id)).orderBy(marketOrders.id);
const buy = (shop: Trader, id: number, item: number, count: number, price: number) => ({ op: "buy", shop: shop.id, id, item, count, price });
const bagOf = async (id: number) => (await db().select().from(characterItems).where(eq(characterItems.characterId, id)).orderBy(characterItems.container, characterItems.slot)).map((i) => [i.itemId, i.count]);
const goldOf = async (id: number): Promise<number> => (await db().select().from(characters).where(eq(characters.id, id)))[0]!.money;

/** All gold and items of these people, on them and in their shops, after checking that memory and DB agree. */
async function total(...who: Trader[]): Promise<Record<string, number>> {
  const ids = who.map((m) => m.id);
  const sum: Record<string, number> = { gold: 0 };
  const add = (key: string | number, n: number) => void (sum[key] = (sum[key] ?? 0) + n);
  for (const c of await db().select().from(characters).where(inArray(characters.id, ids))) {
    add("gold", c.money);
    const live = who.find((m) => m.id === c.id && m.s.phase === "world");
    if (live) assert.equal(live.s.char!.money, c.money);
  }
  for (const i of await db().select().from(characterItems).where(inArray(characterItems.characterId, ids))) add(i.itemId, i.count);
  for (const s of await db().select().from(marketShops).where(inArray(marketShops.characterId, ids))) add("gold", s.till);
  for (const g of await db().select().from(marketGoods).where(inArray(marketGoods.shopId, ids))) add(g.item.id, g.item.count);
  for (const o of await db().select().from(marketOrders).where(inArray(marketOrders.shopId, ids))) add("gold", o.left * o.price);
  return sum;
}

/** A seller with an open shop and a buyer beside it. */
async function pair(a: Start, b: Start, ...goods: object[]): Promise<[Trader, Trader]> {
  const seller = await trader("a", a, spots[0]);
  const buyer = await trader("b", b, [spots[0]![0], spots[0]![1] + 1]);
  assert.deepEqual(await say(seller, ...goods, OPEN), [...goods.map(() => ""), ""]);
  await settle(buyer);
  return [seller, buyer];
}

async function restart(): Promise<void> {
  const { ctx: old, database } = server.app;
  await server.app.stop();
  server.app = await startApp({ database, config: old.config });
  server.base = `ws://127.0.0.1:${server.app.port}`;
  await w().map(MARKET_MAP);
}

test("the good places can all be walked to, and the client sees the same ones as the server", async () => {
  const check = await walkableFrom("market", MARKET_MAP, [KEEPER_AT[0] + 0.5, KEEPER_AT[1] + 0.5]);
  const { x, y, size } = ground.info;
  const m = await trader("a");
  let good = 0;
  for (let cy = y - 1; cy <= y + size; cy++) {
    for (let cx = x - 1; cx <= x + size; cx++) {
      const verdict = ground.at(cx, cy);
      const seen = m.market.verdict({ x: (cx + 0.5) * CELL, y: (cy + 0.5) * CELL });
      assert.ok(seen.why === verdict.why && seen.npc === verdict.npc, `${cx},${cy}: ${seen.why} instead of ${verdict.why}`);
      if (verdict.why) continue;
      check("a shop", cx, cy);
      good++;
    }
  }
  assert.ok(good > 10_000);
  assert.deepEqual(ground.at(...KEEPER_AT), { why: "npc", npc: KEEPER });
  assert.deepEqual([ground.at(275, 255).why, ground.at(210, 288).why, ground.at(10, 10).why], ["arrival", "route", "outside"]);
});

test("a shop opens only in a good place, with a name, goods, level 5 and one per account", async () => {
  const a = await trader("a", { bag: [[POTION, 5]] }, spots[0], 4);
  assert.deepEqual(await say(a, OPEN), ["level"]);
  a.s.char!.level = 5;
  ctx().config.staff.push("Boss");
  assert.deepEqual(await say(a, OPEN, { ...OPEN, name: " - " }, { ...OPEN, name: "x".repeat(31) }, { ...OPEN, name: "a\u0000b" }, { ...OPEN, name: 7 }, { ...OPEN, name: "boss" }), ["bare", "name", "name", "name", "name", "staff"]);
  ctx().config.staff.pop();
  assert.deepEqual(await say(a, put(0, POTION, 5, 10)), [""]);
  stand(a, KEEPER_AT);
  assert.deepEqual(await say(a, OPEN), ["npc"]);
  assert.match(a.toasts.at(-1)!, /Too close to/);
  stand(a, spots[0]!);
  const b = await trader("b", { bag: [[POTION, 5]] });
  assert.deepEqual(await say(a, OPEN, OPEN), ["", "open"]);
  await settle(b);
  const [stall] = [...b.market.shops.values()];
  assert.deepEqual([stall.id, stall.name, stall.owner, stall.classId, stall.equip.length, stall.look.length], [a.id, "Fine things", a.name, 1, 13, 4]);
  assert.deepEqual(await say(b, put(0, POTION, 5, 10), OPEN), ["", "shop"]);
  stand(b, spots[1]!);
  assert.deepEqual(await say(b, OPEN), [""]);
  // Another character of the same account.
  const second = await db().insert(characters).values({ ...(await db().select().from(characters).where(eq(characters.id, a.id)))[0]!, id: undefined, slot: 2, level: 5, name: `${a.name}2` }).returning();
  await gone(a);
  const c = await login(a.name, second[0]!.id);
  stand(c, spots[2]!);
  assert.equal(c.market.shops.size, 2, "the shop stays while its owner is away");
  assert.deepEqual(await say(c, OPEN), ["account"]);
});

test("two who open in the same place at the same time: one does", async () => {
  const [a, b] = [await trader("a", { bag: [[POTION, 1]] }), await trader("b", { bag: [[POTION, 1]] })];
  await say(a, put(0, POTION, 1, 1));
  await say(b, put(0, POTION, 1, 1));
  const got = (await Promise.all([say(a, OPEN), say(b, OPEN)])).flat().sort();
  assert.deepEqual(got, ["", "shop"]);
  const open = (await db().select().from(marketShops).where(inArray(marketShops.characterId, [a.id, b.id]))).filter((s) => s.closesAt);
  assert.equal(open.length, 1);
});

test("a sale: the item goes over with all it has, the gold waits in the till, and an empty shop closes", async () => {
  const [a, b] = await pair({ money: 7, bag: [[SWORD, 1], [POTION, 12]] }, { money: 1000, bag: [[POTION, 15]] }, put(1, POTION, 12, 10));
  const special = { durability: 7, intensify: 3, quality: 2, options: [513, 0, 0, 0, 0], text: "mine" };
  await db().update(characterItems).set(special).where(eq(characterItems.characterId, a.id));
  assert.deepEqual(await say(a, put(0, SWORD, 1, 300)), [""]);
  assert.deepEqual(await bagOf(a.id), []);
  const was = await total(a, b);
  b.market.visit(a.id);
  await settle(b);
  const [potions, sword] = b.market.visited.goods;
  assert.deepEqual([sword.item.intensify, sword.item.text, potions.price, potions.sale], [3, "mine", 10, true]);
  assert.ok(b.market.buy(potions, 5));
  await settle(b, a);
  assert.equal(b.market.visited.goods[0].item.count, 7);
  assert.deepEqual([a.market.mine.till, a.market.mine.unseen, a.toasts.at(-1)], [50, 1, `${b.name} bought 5 x ${POTION} for 50 gold.`]);
  assert.equal(a.s.char!.money, 7, "the seller's own gold is not touched");
  b.market.buy(sword, 1);
  await settle(b, a);
  b.market.buy(potions, 7);
  await settle(b, a);
  assert.deepEqual([b.market.shops.size, b.market.visited, a.market.mine.open, a.market.mine.till], [0, null, false, 420]);
  assert.deepEqual(await bagOf(b.id), [[POTION, 20], [SWORD, 1], [POTION, 7]]);
  const [got] = await db().select().from(characterItems).where(eq(characterItems.itemId, SWORD));
  assert.deepEqual({ ...got, ...special }, got);
  assert.deepEqual(await say(a, { op: "collect" }, { op: "collect" }), ["", "nothing"]);
  assert.deepEqual([a.s.char!.money, a.store.money], [427, 427]);
  assert.deepEqual(await total(a, b), was);
  await say(a, { op: "seen" });
  await gone(a);
  const back = await login(a.name, a.id);
  assert.deepEqual([back.market.mine.deals.length, back.market.mine.unseen], [3, 0]);
  const deals = await db().select().from(marketDeals).where(eq(marketDeals.shopId, a.id)).orderBy(marketDeals.id);
  assert.deepEqual(deals.map((d) => [d.visitorId, d.itemId, d.count, d.price, d.sold]), [[b.id, POTION, 5, 10, true], [b.id, SWORD, 1, 300, true], [b.id, POTION, 7, 10, true]]);
});

test("an order holds its gold, takes only good pieces, and keeps what it bought until it is collected", async () => {
  const [a, b] = await pair({ money: 1000 }, { bag: [[SWORD, 1], [POTION, 20], [POTION, 5]] }, want(POTION, 22, 10), want(SWORD, 2, 200));
  assert.equal(a.s.char!.money, 380);
  const was = await total(a, b);
  const [potions, swords] = await ordersOf(a.id);
  const sell = (id: number, slot: number, item: number, count: number, price: number) => ({ op: "sell", shop: a.id, id, slot, item, count, price });
  assert.deepEqual(await say(b, sell(swords!.id, 0, SWORD, 1, 200)), ["worn"]);
  await db().update(characterItems).set({ durability: 99999 }).where(eq(characterItems.itemId, SWORD));
  assert.deepEqual(
    await say(
      b,
      sell(swords!.id, 1, SWORD, 1, 200),
      sell(swords!.id, 0, SWORD, 2, 200),
      sell(swords!.id, 0, SWORD, 1, 201),
      sell(swords!.id, 0, SWORD, 3, 200),
      sell(swords!.id, 0, SWORD, 1, 200),
      sell(swords!.id, 0, SWORD, 1, 200),
      sell(potions!.id, 1, POTION, 20, 10),
      sell(potions!.id, 2, POTION, 5, 10),
      sell(potions!.id, 2, POTION, 2, 10),
    ),
    ["item", "count", "changed", "fewer", "", "item", "", "fewer", ""],
  );
  assert.equal(b.s.char!.money, 420);
  assert.deepEqual((await goodsOf(a.id)).map((g) => [g.item.id, g.item.count, g.shelf]), [[SWORD, 1, true], [POTION, 20, true], [POTION, 2, true]]);
  // What is on the shelf is nobody's to buy.
  assert.deepEqual(await say(b, buy(a, (await goodsOf(a.id))[0]!.id, SWORD, 1, 1)), ["gone"]);
  assert.deepEqual(await say(a, { op: "unwant", id: potions!.id }, { op: "unwant", id: swords!.id }, { op: "collect" }), ["gone", "", ""]);
  assert.equal(a.market.mine.open, false);
  assert.equal(a.s.char!.money, 580);
  assert.deepEqual(await bagOf(a.id), [[SWORD, 1], [POTION, 20], [POTION, 2]]);
  assert.deepEqual(await total(a, b), was);
});

test("closed, its goods and orders stay until it opens again or all is taken back, as far as the bag holds it", async () => {
  const [a, b] = await pair({ money: 100, bag: [[POTION, 5], [SWORD, 1]] }, { money: 100 }, put(0, POTION, 5, 10), want(POTION, 3, 10));
  assert.deepEqual(await say(a, { op: "empty" }, { op: "rename", name: "Better  things" }, { op: "close" }, { op: "renew" }), ["open", "", "", "closed"]);
  await settle(b);
  assert.equal(b.market.shops.size, 0);
  assert.deepEqual(await say(b, buy(a, (await goodsOf(a.id))[0]!.id, POTION, 1, 10)), ["closed"]);
  assert.deepEqual([a.market.mine.name, a.market.mine.goods.length, a.market.mine.wanted.length], ["Better things", 1, 1]);
  assert.deepEqual(await say(a, OPEN, { op: "close" }), ["", ""]);
  // A full bag: the gold comes back, the potions do not.
  await db().insert(characterItems).values(Array.from({ length: BAG_SLOTS }, (_, slot) => ({ characterId: a.id, container: 1, slot, itemId: SWORD, count: 1 })).filter((i) => i.slot !== 1));
  assert.deepEqual(await say(a, { op: "empty" }), [""]);
  assert.deepEqual([a.s.char!.money, (await goodsOf(a.id)).length, (await ordersOf(a.id)).length], [100, 1, 0]);
  const [why] = await say(a, { op: "empty" });
  assert.ok(why === "bagfull" || why === "heavy", why);
  await db().delete(characterItems).where(eq(characterItems.characterId, a.id));
  assert.deepEqual(await say(a, { op: "empty" }, { op: "empty" }), ["", "nothing"]);
  assert.deepEqual(await bagOf(a.id), [[POTION, 5]]);
});

test("forged ids, numbers, prices and places change nothing", async () => {
  const [a, b] = await pair({ money: 100, bag: [[POTION, 5], [QUEST_ITEM, 1], [SWORD, 1]] }, { money: 100, bag: [[POTION, 3]] }, put(0, POTION, 4, 10));
  const was = await total(a, b);
  const [good] = await goodsOf(a.id);
  assert.deepEqual(
    await say(
      a,
      ...[put(0, POTION, 2, 1), put(0, POTION, 0, 1), put(0, POTION, -1, 1), put(0, POTION, 0.5, 1), put(9, POTION, 1, 1), put(-1, POTION, 1, 1), put(0, SWORD, 1, 1)],
      ...[put(1, QUEST_ITEM, 1, 1), put(0, POTION, 1, 0), put(0, POTION, 1, 1e9 + 1), put(0, POTION, 1, "5" as never)],
      ...[want(POTION, 11, 10), want(QUEST_ITEM, 1, 1), want(70000, 1, 1), want(1, 1, 1), want(POTION, 1e6, 1), want(POTION, 1, -5)],
      ...[{ op: "take", id: 1e12 }, { op: "take", id: "x" }, { op: "take" }],
    ),
    ["count", "count", "count", "count", "item", "item", "item", "nottradable", "price", "price", "price", "gold", "nottradable", "nottradable", "nottradable", "count", "price", "gone", "gone", "gone"],
  );
  assert.deepEqual(
    await say(
      b,
      ...[buy(a, good!.id, POTION, 5, 10), buy(a, good!.id, POTION, -4, 10), buy(a, good!.id, POTION, 1, 1), buy(a, good!.id, SWORD, 1, 10), buy(a, good!.id + 99, POTION, 1, 10)],
      ...[{ op: "take", id: good!.id }, { op: "price", id: good!.id, price: 1, sale: true }, buy(b, good!.id, POTION, 1, 10), { op: "nonsense" }],
    ),
    ["fewer", "count", "changed", "changed", "gone", "gone", "gone", "closed", "failed"],
  );
  assert.deepEqual(await say(a, buy(a, good!.id, POTION, 1, 10)), ["own"]);
  stand(b, [spots[0]![0], spots[0]![1] + 12]);
  assert.deepEqual(await say(b, { op: "view", shop: a.id }, buy(a, good!.id, POTION, 1, 10)), ["far", "far"]);
  assert.deepEqual(await say(a, { op: "price", id: good!.id, price: 0, sale: false }), [""]);
  stand(b, spots[0]!);
  assert.deepEqual(await say(b, buy(a, good!.id, POTION, 1, 10)), ["display"]);
  assert.deepEqual(await total(a, b), was);
  for (const body of [new Uint8Array(3), new Uint8Array(40), request([]).body, request({ op: 5 }).body]) b.c.send(MARKET, body);
  assert.deepEqual(await say(b, { op: "unview" }), []);
  for (let i = 0; i < 25; i++) send(b, { op: "take", id: 1 });
  assert.ok(news(await ask(b.c)).some((n) => n.error === "busy"));
});

test("the limits of a shop: 20 goods and 10 orders", async () => {
  const a = await trader("a", { money: 1000, bag: [[POTION, 20], [POTION, 20]] });
  assert.deepEqual(await say(a, ...Array.from({ length: 20 }, () => put(0, POTION, 1, 1))), Array(20).fill(""));
  assert.deepEqual(await say(a, put(1, POTION, 1, 1)), ["goodsfull"]);
  assert.deepEqual(await say(a, ...Array.from({ length: 11 }, () => want(POTION, 1, 1))), [...Array(10).fill(""), "wantedfull"]);
});

test("dupe: many buyers, the seller taking it back and changing the price, all at once", async () => {
  const [a, b] = await pair({ bag: [[SWORD, 1], [POTION, 10]] }, { money: 1000 }, put(0, SWORD, 1, 100), put(1, POTION, 10, 10));
  const c = await trader("c", { money: 1000 }, spots[0]);
  const was = await total(a, b, c);
  const [sword, potions] = await goodsOf(a.id);
  const wish = [buy(a, sword!.id, SWORD, 1, 100), buy(a, potions!.id, POTION, 7, 10), buy(a, sword!.id, SWORD, 1, 100)];
  const answers = await Promise.all([
    say(b, ...wish),
    say(c, ...wish),
    say(a, { op: "price", id: potions!.id, price: 11, sale: true }, { op: "take", id: sword!.id }, { op: "take", id: potions!.id }, { op: "collect" }),
  ]);
  assert.deepEqual(await total(a, b, c), was);
  const swords = [...(await bagOf(a.id)), ...(await bagOf(b.id)), ...(await bagOf(c.id))].filter(([id]) => id === SWORD);
  assert.equal(swords.length, 1, JSON.stringify(answers));
});

test("dupe: two buyers for the last one: one is told somebody was faster, and pays nothing", async () => {
  const [a, b] = await pair({ bag: [[SWORD, 1], [POTION, 1]] }, { money: 100 }, put(0, SWORD, 1, 100), put(1, POTION, 1, 1));
  const c = await trader("c", { money: 100 }, spots[0]);
  const [sword] = await goodsOf(a.id);
  const q = buy(a, sword!.id, SWORD, 1, 100);
  assert.deepEqual((await Promise.all([say(b, q), say(c, q)])).flat().sort(), ["", "gone"]);
  assert.deepEqual([(await goldOf(b.id)) + (await goldOf(c.id)), (await bagOf(b.id)).length + (await bagOf(c.id)).length], [100, 1]);
});

test("dupe: sold while the owner is offline, after a restart too, and collected once", async () => {
  const [a, b] = await pair({ money: 5, bag: [[POTION, 10], [SWORD, 1]] }, { money: 1000 }, put(0, POTION, 10, 10), put(1, SWORD, 1, 50));
  const [potions, sword] = await goodsOf(a.id);
  const was = await total(a, b);
  await gone(a);
  assert.deepEqual(await say(b, buy(a, potions!.id, POTION, 4, 10)), [""]);
  assert.equal(await goldOf(a.id), 5, "an offline character's row is not written");
  await restart();
  const again = await login(b.name, b.id);
  stand(again, spots[0]!);
  assert.deepEqual([...again.market.shops.keys()], [a.id]);
  assert.deepEqual(await say(again, buy(a, potions!.id, POTION, 4, 10), buy(a, sword!.id, SWORD, 1, 50)), ["", ""]);
  const back = await login(a.name, a.id);
  assert.match(back.toasts.join(), /3 deals in your shop while you were away/);
  assert.deepEqual([back.s.char!.money, back.market.mine.till], [5, 130]);
  assert.deepEqual(await say(back, { op: "collect" }, { op: "collect" }), ["", "nothing"]);
  await gone(back);
  const last = await login(a.name, a.id);
  assert.equal(last.s.char!.money, 135);
  assert.deepEqual(await total(last, again), was);
});

test("dupe: a buyer who is gone in the middle of the purchase has paid and has it, after the next login too", async () => {
  const [a, b] = await pair({ bag: [[SWORD, 1]] }, { money: 900 }, put(0, SWORD, 1, 900));
  const [sword] = await goodsOf(a.id);
  const n = npcOf(ctx());
  const weigh = n.weight.bind(n);
  // The first thing the purchase asks once its transaction is open.
  n.weight = async (...args) => {
    n.weight = weigh;
    b.c.close();
    await new Promise((r) => setTimeout(r, 50));
    return weigh(...args);
  };
  send(b, buy(a, sword!.id, SWORD, 1, 900), buy(a, sword!.id, SWORD, 1, 900));
  await gone(b);
  const back = await login(b.name, b.id);
  await ctx().saves.save(back.s.char!);
  assert.deepEqual([back.s.char!.money, await goldOf(b.id), await bagOf(b.id)], [0, 0, [[SWORD, 1]]]);
  assert.deepEqual(await total(a, back), { gold: 900, [SWORD]: 1 });
});

test("dupe: the server stopping with purchases on their way leaves all of it there once", async () => {
  const [a, b] = await pair({ money: 50, bag: [[POTION, 10]] }, { money: 100 }, put(0, POTION, 10, 10), want(SWORD, 1, 50));
  const [potions] = await goodsOf(a.id);
  send(b, ...Array.from({ length: 6 }, () => buy(a, potions!.id, POTION, 1, 10)));
  send(a, { op: "take", id: potions!.id }, { op: "close" }, { op: "empty" });
  await restart();
  assert.deepEqual(await total(a, b), { gold: 150, [POTION]: 10 });
});

test("a deal that fails in the DB changes nothing, in memory and in the DB", async () => {
  const [a, b] = await pair({ money: 100, bag: [[POTION, 5]] }, { money: 100, bag: [[POTION, 5]] }, put(0, POTION, 5, 10), want(POTION, 5, 10));
  const [[potions], [order], was] = [await goodsOf(a.id), await ordersOf(a.id), await total(a, b)];
  // The log is written last: by then all the rest was done in the transaction.
  await whileFailing(db(), "insert", "market_deals", async () => {
    const sell = { op: "sell", shop: a.id, id: order!.id, slot: 0, item: POTION, count: 5, price: 10 };
    assert.deepEqual(await say(b, buy(a, potions!.id, POTION, 5, 10), sell), ["failed", "failed"]);
  });
  assert.deepEqual([b.s.char!.money, await bagOf(b.id), (await goodsOf(a.id)).length], [100, [[POTION, 5]], 1]);
  assert.deepEqual(await total(a, b), was);
  assert.deepEqual(await say(b, buy(a, potions!.id, POTION, 5, 10)), [""]);
});

test("during a trade or a duel nothing goes in or out of a shop", async () => {
  const [a, b] = await pair({ money: 100, bag: [[POTION, 5], [POTION, 5]] }, { money: 100 }, put(0, POTION, 5, 10));
  const [potions] = await goodsOf(a.id);
  await meet(a, b);
  a.store.act("trade", b.name);
  await settle(a, b);
  b.store.answer(true);
  await settle(a, b);
  assert.ok(a.store.trade && b.store.trade);
  a.store.offerItem(1, 5, 5);
  a.store.offerMoney(100);
  await settle(a, b);
  const was = await total(a, b);
  assert.deepEqual(await say(a, put(1, POTION, 5, 1), want(POTION, 1, 100), { op: "take", id: potions!.id }, { op: "collect" }), Array(4).fill("trading"));
  assert.deepEqual(await say(b, buy(a, potions!.id, POTION, 5, 10)), ["trading"]);
  assert.deepEqual(await total(a, b), was);
  a.store.cancelTrade();
  await settle(a, b);
  const duels = duelsOf(ctx());
  const of = duels.of.bind(duels);
  duels.of = (s) => (s === b.s ? ({} as never) : of(s));
  assert.deepEqual(await say(b, buy(a, potions!.id, POTION, 5, 10)), ["duel"]);
  duels.of = of;
  b.s.char!.hp = 0;
  assert.deepEqual(await say(b, buy(a, potions!.id, POTION, 5, 10)), ["dead"]);
  b.s.char!.hp = 1;
  assert.deepEqual(await say(b, buy(a, potions!.id, POTION, 5, 10)), [""]);
});

test("whom the owner blocked is turned away, also while the owner is offline", async () => {
  const [a, b] = await pair({ bag: [[POTION, 5]] }, { money: 100 }, put(0, POTION, 5, 10));
  await meet(a, b);
  a.store.act("block", b.name);
  await settle(a, b);
  assert.ok(await friendsOf(ctx()).hasBlocked(a.id, b.id));
  const [potions] = await goodsOf(a.id);
  assert.deepEqual(await say(b, { op: "view", shop: a.id }, buy(a, potions!.id, POTION, 1, 10)), ["failed", "failed"]);
  await gone(a);
  assert.deepEqual(await say(b, buy(a, potions!.id, POTION, 1, 10)), ["failed"]);
  assert.deepEqual(await total(a, b), { gold: 100, [POTION]: 5 });
});

test("a shop closes after 48 hours unless it is renewed, and a fee is kept from the seller only", async () => {
  const [a, b] = await pair({ bag: [[POTION, 10]] }, { money: 1000 }, put(0, POTION, 10, 33));
  const market = marketOf(ctx());
  const [potions] = await goodsOf(a.id);
  ctx().config.marketFee = 3;
  assert.deepEqual(await say(b, buy(a, potions!.id, POTION, 2, 33)), [""]);
  ctx().config.marketFee = 0;
  await settle(a);
  assert.deepEqual([a.market.mine.till, b.s.char!.money, a.market.mine.deals[0].price], [65, 934, 33]);
  const start = Date.now();
  market.clock = () => start + 40 * 3_600_000;
  assert.deepEqual(await say(a, { op: "renew" }), [""]);
  market.clock = () => start + 87 * 3_600_000;
  market.tick();
  assert.deepEqual(await say(b, buy(a, potions!.id, POTION, 1, 33)), [""]);
  market.clock = () => start + 89 * 3_600_000;
  // Too late, whether or not a tick took it off the market already.
  assert.deepEqual(await say(b, buy(a, potions!.id, POTION, 1, 33)), ["closed"]);
  market.tick();
  await settle(a, b);
  assert.deepEqual([b.market.shops.size, a.market.mine.open, a.market.mine.goods[0].item.count], [0, false, 7]);
});

test("the keeper finds all that is on offer; elsewhere there is no market", async () => {
  const [a, b] = await pair({ money: 100, bag: [[POTION, 5], [SWORD, 1]] }, {}, put(0, POTION, 5, 10), { op: "put", slot: 1, item: SWORD, count: 1, price: 0, sale: false }, want(SWORD, 1, 60));
  stand(b, [KEEPER_AT[0], KEEPER_AT[1] + 40]);
  assert.deepEqual(await say(b, { op: "index" }), ["npc"]);
  stand(b, [KEEPER_AT[0] + 2, KEEPER_AT[1]]);
  await say(b, { op: "index" });
  assert.deepEqual(b.market.rows.map((r: number[]) => [r[0], r[1], r[3], r[4], r[5]]), [[a.id, 0, POTION, 5, 10], [a.id, 1, SWORD, 1, 60]]);
  await w().teleport(b.s, 40009, { x: 30 * CELL, y: 238 * CELL });
  await ask(b.c, { id: ClientMessage.Warp, body: (await import("../security/player.js")).loaded().body });
  for (let i = 0; i < 100 && b.market.shops.size; i++) {
    await new Promise((r) => setTimeout(r, 10));
    await settle(b);
  }
  assert.equal(b.market.shops.size, 0, "stalls would stand on every map");
  assert.deepEqual(await say(b, want(POTION, 1, 1), { op: "view", shop: a.id }), ["map", "far"]);
});

test("a character is not deleted while its shop holds anything: goods, gold of orders, what they bought, or the till", async () => {
  const [a, b] = await pair({ money: 100, bag: [[POTION, 5]] }, { money: 100, bag: [[POTION, 5]] }, put(0, POTION, 5, 10), want(POTION, 5, 10));
  const [[potions], [order]] = [await goodsOf(a.id), await ordersOf(a.id)];
  await gone(a);
  const { c } = await select(server, a.name);
  const remove = async (): Promise<number> => {
    const out = await ask(c, { id: ClientMessage.DeleteCharacter, body: encodeDeleteCharacter(0, a.id, PASSWORD, ctx().enc) });
    return new Reader(out.find((f) => f.id === ClientMessage.DeleteCharacter)!).u32(16);
  };
  const refused = async (what: string): Promise<void> => {
    const was = await total(a, b);
    assert.equal(await remove(), SHOP_NOT_EMPTY, what);
    assert.deepEqual(await total(a, b), was, what);
    assert.equal((await db().select().from(characters).where(eq(characters.id, a.id))).length, 1, what);
  };
  await refused("goods and an order");
  await settle(b);
  assert.equal(b.market.shops.size, 1, "the shop stays open");
  assert.deepEqual(await say(b, buy(a, potions!.id, POTION, 5, 10)), [""]);
  await refused("gold in the till and an order");
  assert.deepEqual(await say(b, { op: "sell", shop: a.id, id: order!.id, slot: 0, item: POTION, count: 5, price: 10 }), [""]);
  await refused("the till and what the order bought");
  await db().update(marketShops).set({ till: 0 }).where(eq(marketShops.characterId, a.id));
  await refused("only what the order bought");
  await db().delete(marketGoods).where(eq(marketGoods.shopId, a.id));
  assert.equal(await remove(), 0);
  assert.deepEqual(await db().select().from(marketShops).where(eq(marketShops.characterId, a.id)), []);
  assert.deepEqual(await db().select().from(characters).where(eq(characters.id, a.id)), []);
  c.close();
});

test("a sale and the deletion of the seller at the same time lose nothing", async () => {
  const [a, b] = await pair({ bag: [[POTION, 1]] }, { money: 100 }, put(0, POTION, 1, 10));
  const [potion] = await goodsOf(a.id);
  const was = await total(a, b);
  await gone(a);
  const [[sold], why] = await Promise.all([say(b, buy(a, potion!.id, POTION, 1, 10)), marketOf(ctx()).forget(a.id)]);
  assert.deepEqual([sold, why], ["", SHOP_NOT_EMPTY]);
  assert.deepEqual(await total(a, b), was);
});
