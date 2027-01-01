import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { eq, inArray } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import { MoneyMove, decodeItemUpdate, encodeMoveItem, encodeMoveMoney, encodeUseItem, makeItem, type Item } from "@laxelore/protocol/item-codec.js";
import { HandshakeResult, HandshakeStage, HandshakeType, PartyMessage, encodeHandshake, encodeRequest } from "@laxelore/protocol/party.js";
import { parseSortReply, sortRequest } from "@laxelore/protocol/item-sort.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { BAG_SLOTS } from "@laxelore/protocol/wire.js";
import { encodeGateTravel, decodeGateNews } from "@laxelore/protocol/space-gate.js";
import {
  TRADE_START,
  TradeMessage,
  TradeResult,
  decodeTradeAccept,
  decodeTradeChange,
  decodeTradeLock,
  encodeTradeAccepted,
  encodeTradeClosed,
  encodeTradeError,
  encodeTradeItem,
  encodeTradeItemRemoved,
  encodeTradeLocked,
  encodeTradeMoney,
  encodeTradeStart,
} from "@laxelore/protocol/trade.js";
import { limitsUsed } from "../../src/core/rate.js";
import { characters } from "../../src/core/schema.js";
import { characterItems } from "../../src/game/items/schema.js";
import { npcOf } from "../../src/game/npc/index.js";
import { tradeLog } from "../../src/game/trade/schema.js";
import { tradesOf } from "../../src/game/trade/index.js";
import { startTestServer, whileFailing, type TestServer } from "../helpers.js";
import { CELL, POTION, ask, beside, place, type Start } from "../security/player.js";
import { enterSocial, gone, joinSocial, meet, said, settle, type Social } from "../social-client.js";

const protocolFile: string = "../../../client/src/panels/social/protocol.js";
const decodeFile: string = "../../../client/src/panels/social/decode.js";
const { SocialWriter } = await import(protocolFile);
const { decodeSocialMessage } = await import(decodeFile);
const writer = new SocialWriter();

const SWORD = 1111000;
const QUEST_ITEM = 6100001;
const PIRRO = 41121;
const AT = [357, 450] as const;

let server: TestServer;
let round = 0;
let all: Social[] = [];

before(async () => {
  server = await startTestServer();
});
after(() => server.stop());
beforeEach(async () => {
  await Promise.all(all.map(gone));
  all = [];
  round++;
  limitsUsed.clear();
});

const db = () => server.app.ctx.db;

async function pair(a: Start, b: Start): Promise<[Social, Social]> {
  const [x, y] = [await joinSocial(server, `lxt${round}a`, a), await joinSocial(server, `lxt${round}b`, b)];
  all.push(x, y);
  await meet(x, y);
  return [x, y];
}

async function open(a: Start, b: Start): Promise<[Social, Social]> {
  const [x, y] = await pair(a, b);
  assert.ok(x.store.act("trade", y.name));
  await settle(x, y);
  y.store.answer(true);
  await settle(x, y);
  assert.ok(x.store.trade && y.store.trade);
  return [x, y];
}

async function lockBoth(x: Social, y: Social): Promise<void> {
  x.store.lockTrade(true);
  y.store.lockTrade(true);
  await settle(x, y);
  assert.equal(x.store.trade!.step, "confirm");
}

const accept: Frame = writer.tradeAccept(true);
const send = (m: Social, ...frames: Frame[]): void => frames.forEach((f) => m.c.send(f.id, f.body));

/** Gold and [item, count] of both, from the DB, after checking that memory says the same of the gold. */
async function owned(...who: Social[]) {
  const out = [];
  for (const { id, s } of who) {
    const [c] = await db().select().from(characters).where(eq(characters.id, id));
    const items = await db().select().from(characterItems).where(eq(characterItems.characterId, id)).orderBy(characterItems.container, characterItems.slot);
    if (s.phase === "world") assert.equal(s.char!.money, c!.money);
    out.push({ money: c!.money, items: items.map((i) => [i.itemId, i.count]) });
  }
  return out;
}

async function total(...who: Social[]): Promise<Record<string, number>> {
  const sum: Record<string, number> = { gold: 0 };
  for (const o of await owned(...who)) {
    sum.gold! += o.money;
    for (const [id, n] of o.items) sum[id!] = (sum[id!] ?? 0) + n!;
  }
  return sum;
}

test("the server's frames reach the client's decoder, and the client's own the server's", () => {
  const got = (id: number, body: Uint8Array) => decodeSocialMessage({ id, body });
  assert.deepEqual(got(TradeMessage.start, encodeTradeStart(7)), { t: "tradeStart", ok: true, partnerId: 7 });
  assert.deepEqual(got(TradeMessage.closed, encodeTradeClosed(24, 7)), { t: "tradeClosed", code: 24, who: 7 });
  assert.deepEqual(got(TradeMessage.locked, encodeTradeLocked(true, 7)), { t: "tradeLock", locked: true, who: 7 });
  assert.deepEqual(got(TradeMessage.locked, encodeTradeLocked(false, 7)), { t: "tradeLock", locked: false, who: 7 });
  assert.deepEqual(got(TradeMessage.accepted, encodeTradeAccepted(true, 7)), { t: "tradeAccept", accepted: true, who: 7 });
  assert.deepEqual(got(TradeMessage.changed, encodeTradeMoney(7, 4e9)), { t: "tradeMoney", who: 7, amount: 4e9 });
  assert.deepEqual(got(TradeMessage.itemRemoved, encodeTradeItemRemoved(7, 14)), { t: "tradeItemRemoved", slot: 14, who: 7 });
  assert.deepEqual(got(TradeMessage.error, encodeTradeError(21)), { t: "tradeError", code: 21 });
  const item: Item = { id: SWORD, count: 200, durability: 9000, intensify: 5, quality: 2, options: [513, 2, 3, 4, 5], text: "라크" };
  const { id: itemId, ...rest } = item;
  assert.deepEqual(got(TradeMessage.changed, encodeTradeItem(7, 59, 14, item)), { t: "tradeItem", who: 7, bagSlot: 59, slot: 14, item: { itemId, ...rest } });

  assert.deepEqual(decodeTradeChange(new Reader(writer.tradeItem(59, 14, 200))), { kind: "item", bagSlot: 59, slot: 14, count: 200 });
  assert.deepEqual(decodeTradeChange(new Reader(writer.tradeMoney(4e9))), { kind: "money", amount: 4e9 });
  assert.deepEqual([true, false].map((on) => decodeTradeLock(new Reader(writer.tradeLock(on)))), [true, false]);
  assert.deepEqual([true, false].map((on) => decodeTradeAccept(new Reader(writer.tradeAccept(on)))), [true, false]);
  assert.equal(decodeTradeLock(new Reader({ id: 1, body: Uint8Array.of(3) })), null);
});

test("items and gold change hands with all they have, and the trade is logged", async () => {
  const [a, b] = await pair({ money: 500, bag: [[SWORD, 1], [POTION, 12]] }, { money: 40, bag: [[POTION, 15]] });
  const special = { durability: 7, intensify: 3, quality: 2, options: [513, 0, 0, 0, 0], text: "mine" };
  await db().update(characterItems).set(special).where(inArray(characterItems.itemId, [SWORD]));
  a.store.act("trade", b.name);
  await settle(a, b);
  b.store.answer(true);
  await settle(a, b);
  a.store.offerItem(0, 1, 1);
  a.store.offerItem(1, 10, 12);
  a.store.offerMoney(200);
  b.store.offerMoney(40);
  await settle(a, b);
  assert.deepEqual(b.store.trade!.theirs.goods.slice(0, 2).map((g) => [g!.item.itemId, g!.item.count]), [[SWORD, 1], [POTION, 10]]);
  assert.equal(b.store.trade!.theirs.money, 200);
  await lockBoth(a, b);
  a.store.confirmTrade();
  await settle(a, b);
  assert.ok(b.store.trade!.theirs.accepted);
  b.store.confirmTrade();
  await settle(a, b);
  assert.ok(!a.store.trade && !b.store.trade);
  assert.deepEqual([a.store.money, b.store.money], [340, 200]);
  // The stack of 15 takes 5, the rest begins a new one after the sword.
  assert.deepEqual(await owned(a, b), [
    { money: 340, items: [[POTION, 2]] },
    { money: 200, items: [[POTION, 20], [SWORD, 1], [POTION, 5]] },
  ]);
  const [sword] = await db().select().from(characterItems).where(eq(characterItems.itemId, SWORD));
  assert.deepEqual({ ...sword, ...special }, sword);
  const [log] = await db().select().from(tradeLog).where(eq(tradeLog.aId, a.id));
  assert.deepEqual([log!.bId, log!.aGave.money, log!.aGave.items.length, log!.bGave.money, log!.bGave.name], [b.id, 200, 2, 40, b.name]);
});

test("a change after the lock opens both offers and undoes the yes", async () => {
  const [a, b] = await open({ money: 100, bag: [[SWORD, 1]] }, { money: 100 });
  a.store.offerItem(0, 1, 1);
  await settle(a, b);
  await lockBoth(a, b);
  a.store.confirmTrade();
  await settle(a, b);
  // The client keeps a locked offer from changing; the server has to as well.
  send(b, writer.tradeMoney(50));
  await settle(a, b);
  assert.equal(a.store.trade!.theirs.money, 0);
  assert.match(said(b).at(-1)!, /locked/);
  b.store.lockTrade(false);
  await settle(a, b);
  assert.ok(!a.store.trade!.mine.accepted);
  b.store.offerMoney(1);
  await settle(a, b);
  assert.ok(!a.store.trade!.mine.locked && a.store.trade!.changedAfterLock);
  // A yes that was on its way meanwhile counts for nothing.
  send(a, accept);
  send(b, writer.tradeLock(true), accept);
  await settle(a, b);
  assert.ok(a.store.trade);
  assert.deepEqual(await total(a, b), { gold: 200, [SWORD]: 1 });
});

test("dupe: the same place twice, more than there is, nothing, quest items and forged numbers are not offered", async () => {
  const [a, b] = await open({ money: 100, bag: [[POTION, 5], [QUEST_ITEM, 1]] }, {});
  send(a, writer.tradeItem(0, 0, 5), writer.tradeItem(0, 1, 5), writer.tradeItem(0, 0, 5));
  send(a, writer.tradeItem(1, 2, 1), writer.tradeItem(9, 3, 1), writer.tradeItem(65535, 3, 1), writer.tradeItem(0, 15, 1), writer.tradeItem(0, 255, 0));
  send(a, writer.tradeMoney(101), writer.tradeMoney(4294967295), accept);
  await settle(a, b);
  const { goods, money } = b.store.trade!.theirs;
  assert.deepEqual([goods.filter(Boolean).length, money], [1, 0]);
  a.store.takeBack(0);
  await settle(a, b);
  send(a, writer.tradeItem(0, 0, 6), writer.tradeItem(0, 0, 4294967295));
  await settle(a, b);
  assert.equal(b.store.trade!.theirs.goods.filter(Boolean).length, 0);
});

test("dupe: during a trade nothing leaves the bag another way, and gold is not spent", async () => {
  const [a, b] = await open({ money: 100, bag: [[POTION, 5]] }, {});
  const pirro = beside(server, a, PIRRO);
  beside(server, b, PIRRO);
  a.store.offerItem(0, 5, 5);
  a.store.offerMoney(100);
  await settle(a, b);
  const was = await owned(a, b);
  const slot = (owner: number, container: number, at: number, item: Item | null = null) => ({ owner, container, slot: at, item });
  const mine = slot(a.id, 1, 0, makeItem(POTION, 5));
  const out = await ask(
    a.c,
    encodeMoveItem(a.id, mine, slot(pirro, 8, 0)),
    encodeMoveItem(a.id, slot(pirro, 8, 0, makeItem(POTION, 1)), slot(a.id, 1, 0)),
    encodeMoveItem(a.id, mine, slot(a.id, 4, 0)),
    encodeMoveItem(a.id, mine, slot(a.id, 1, 7)),
    encodeUseItem(a.id, POTION, 0, 1, 1),
    encodeMoveMoney(a.id, MoneyMove.storage, 50),
    encodeGateTravel(40003),
    encodeMoveItem(a.id, mine, slot(a.id, 10, 0)),
    encodeMoveMoney(a.id, MoneyMove.drop, 50),
    sortRequest("bag"),
  );
  assert.deepEqual(out.map(parseSortReply).filter(Boolean), [{ t: "no", why: "trade" }]);
  assert.equal(out.filter((f) => f.id === 34034 && decodeItemUpdate(new Reader(f)).error !== 0).length, 5);
  assert.ok(out.some((f) => decodeGateNews(f)?.t === "refused"));
  assert.deepEqual(await owned(a, b), was);
  a.store.cancelTrade();
  await settle(a, b);
  const sold = await ask(a.c, encodeMoveItem(a.id, mine, slot(pirro, 8, 0)));
  assert.ok(sold.some((f) => f.id === 34034 && decodeItemUpdate(new Reader(f)).error === 0), "free again after it");
});

test("dupe: whatever races the swap, everything is there exactly once", async () => {
  const [a, b] = await open({ money: 1000, bag: [[SWORD, 1], [POTION, 20]] }, { money: 300, bag: [[POTION, 7]] });
  const pirro = beside(server, a, PIRRO);
  beside(server, b, PIRRO);
  a.store.offerItem(0, 1, 1);
  a.store.offerItem(1, 20, 20);
  a.store.offerMoney(1000);
  b.store.offerMoney(300);
  await settle(a, b);
  await lockBoth(a, b);
  const sell = encodeMoveItem(a.id, { owner: a.id, container: 1, slot: 0, item: makeItem(SWORD) }, { owner: pirro, container: 8, slot: 0, item: null });
  // Said yes many times by both, while the seller sells, takes back, calls it off and is gone.
  send(a, accept, accept, sell, writer.tradeItem(0, 0, 0), encodeUseItem(a.id, POTION, 1, 1, 1));
  send(b, accept, accept, writer.tradeCancel(), accept);
  await gone(a);
  await b.s.conn.idle();
  const sum = await total(a, b);
  assert.deepEqual(sum, { gold: 1300, [SWORD]: 1, [POTION]: 27 });
  const back = await enterSocial(server, a.name, a.id);
  all.push(back);
  assert.deepEqual(await total(back, b), sum, "the new login has what the DB has");
  await server.app.ctx.saves.save(back.s.char!);
  await server.app.ctx.saves.save(b.s.char!);
  assert.deepEqual(await total(back, b), sum);
});

test("dupe: leaving while the swap is being written leaves no old gold behind", async () => {
  const [a, b] = await open({ money: 900 }, { money: 0 });
  a.store.offerMoney(900);
  await settle(a, b);
  await lockBoth(a, b);
  let go!: () => void;
  // The swap waits in line behind this, and the one who paid leaves meanwhile.
  void server.app.ctx.saves.run(b.id, () => new Promise<void>((resolve) => (go = resolve)));
  send(a, accept);
  await ask(a.c);
  send(b, accept);
  while (!tradesOf(server.app.ctx).of(a.s)?.swapping) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 20));
  a.c.close();
  await new Promise((r) => setTimeout(r, 50));
  go();
  await a.s.conn.idle();
  await b.s.conn.idle();
  tradesOf(server.app.ctx).tick();
  assert.ok(!tradesOf(server.app.ctx).of(b.s));
  assert.deepEqual(await total(a, b), { gold: 900 });
  const back = await enterSocial(server, a.name, a.id);
  all.push(back);
  assert.equal(back.s.char!.money + b.s.char!.money, 900);
});

test("dupe: who pays and is gone in the middle of the swap has paid, after the next login too", async () => {
  const [a, b] = await open({ money: 900 }, { bag: [[SWORD, 1]] });
  a.store.offerMoney(900);
  b.store.offerItem(0, 1, 1);
  await settle(a, b);
  await lockBoth(a, b);
  const n = npcOf(server.app.ctx);
  const weigh = n.weight.bind(n);
  // The first thing the swap asks once its transaction is open.
  n.weight = async (...args) => {
    n.weight = weigh;
    a.c.close();
    while (a.s.phase !== "closed") await new Promise((r) => setTimeout(r, 5));
    return weigh(...args);
  };
  send(a, accept);
  await ask(a.c);
  send(b, accept);
  await gone(a);
  await b.s.conn.idle();
  const done = [{ money: 0, items: [[SWORD, 1]] }, { money: 900, items: [] }];
  assert.deepEqual(await owned(a, b), done);
  const back = await enterSocial(server, a.name, a.id);
  all.push(back);
  await server.app.ctx.saves.save(back.s.char!);
  assert.deepEqual(await owned(back, b), done);
});

test("a swap that fails in the DB, or finds an item changed, moves nothing and can be tried again", async () => {
  const [a, b] = await open({ money: 100, bag: [[POTION, 5]] }, { money: 50 });
  a.store.offerItem(0, 5, 5);
  a.store.offerMoney(100);
  b.store.offerMoney(50);
  await settle(a, b);
  const was = await owned(a, b);
  const both = async (): Promise<void> => {
    await lockBoth(a, b);
    a.store.confirmTrade();
    b.store.confirmTrade();
    await settle(a, b);
  };
  // The log is written last: by then all the rest was done in the transaction.
  await whileFailing(db(), "insert", "trade_log", both);
  assert.match(said(a).at(-1)!, /not possible/);
  assert.deepEqual(await owned(a, b), was);
  assert.equal(a.store.trade!.step, "offer");

  await db().update(characterItems).set({ count: 4 }).where(eq(characterItems.characterId, a.id));
  await both();
  assert.match(said(b).at(-1)!, /moved/);
  await db().update(characterItems).set({ count: 5 }).where(eq(characterItems.characterId, a.id));
  a.s.char!.money = 99;
  await both();
  assert.match(said(b).at(-1)!, /not enough money/);
  a.s.char!.money = 100;
  await both();
  assert.ok(!a.store.trade);
  assert.deepEqual(await owned(a, b), [{ money: 50, items: [] }, { money: 100, items: [[POTION, 5]] }]);
});

test("no space and too heavy are refused; a full bag may swap one for one", async () => {
  const swords = Array.from({ length: BAG_SLOTS }, (): [number, number] => [SWORD, 1]);
  const [a, b] = await open({ bag: [[POTION, 5]] }, { bag: swords });
  const both = async (x: Social, y: Social): Promise<void> => {
    await settle(x, y);
    await lockBoth(x, y);
    x.store.confirmTrade();
    y.store.confirmTrade();
    await settle(x, y);
  };
  a.store.offerItem(0, 5, 5);
  await both(a, b);
  assert.match(said(a).at(-1)!, /not enough space/);
  b.store.offerItem(30, 1, 1);
  await both(a, b);
  assert.ok(!a.store.trade);
  assert.deepEqual((await owned(a))[0]!.items, [[SWORD, 1]]);

  round++;
  const [c, d] = await open({ bag: [[POTION, 20]] }, { bag: Array.from({ length: 19 }, (): [number, number] => [POTION, 20]) });
  c.store.offerItem(0, 20, 20);
  await both(c, d);
  assert.match(said(d).at(-1)!, /too heavy/);
  assert.deepEqual(await total(c, d), { gold: 0, [POTION]: 400 });
});

test("cancel, death, distance and a lost connection end it with nothing moved", async () => {
  const [a, b] = await open({ money: 100, bag: [[POTION, 5]] }, { money: 100 });
  const was = await owned(a, b);
  const again = async (): Promise<void> => {
    limitsUsed.clear();
    a.store.act("trade", b.name);
    await settle(a, b);
    b.store.answer(true);
    await settle(a, b);
    a.store.offerItem(0, 5, 5);
    a.store.offerMoney(100);
    await settle(a, b);
    await lockBoth(a, b);
    a.store.confirmTrade();
    await settle(a, b);
  };
  b.store.cancelTrade();
  await settle(a, b);
  assert.ok(!a.store.trade && !b.store.trade);
  assert.match(said(a).at(-1)!, new RegExp(b.name));

  await again();
  place(server, b, (AT[0] + 20) * CELL, AT[1] * CELL);
  tradesOf(server.app.ctx).tick();
  send(b, accept);
  await settle(a, b);
  assert.ok(!a.store.trade);
  place(server, b, AT[0] * CELL, AT[1] * CELL);

  await again();
  const { hp } = b.s.char!;
  b.s.char!.hp = 0;
  tradesOf(server.app.ctx).tick();
  b.s.char!.hp = hp;
  await settle(a, b);
  assert.ok(!a.store.trade);

  await again();
  await gone(b);
  await settle(a);
  assert.ok(!a.store.trade);
  assert.deepEqual(await owned(a, b), was);
});

test("nobody is drawn into a trade: forged starts, answers for others, far away or trading already", async () => {
  const [a, b] = await pair({}, {});
  const c = await joinSocial(server, `lxt${round}c`);
  all.push(c);
  const trades = tradesOf(server.app.ctx);
  const start = { id: PartyMessage.request, body: encodeRequest(0, TRADE_START, { keyB: b.id, nameB: b.name }) };
  const shake = (stage: number, senderKey = 0, targetName = "") => ({
    id: PartyMessage.handshake,
    body: encodeHandshake(0, { type: HandshakeType.trade, stage, senderKey, targetName, result: HandshakeResult.none }),
  });
  await ask(a.c, start);
  await ask(a.c, shake(HandshakeStage.ask, 0, b.name), start, shake(HandshakeStage.answer, a.id), start);
  await ask(c.c, shake(HandshakeStage.answer, a.id));
  await ask(a.c, start, shake(HandshakeStage.ask, 0, a.name));
  await ask(b.c, writer.tradeMoney(1), writer.tradeLock(true), accept, writer.tradeCancel());
  assert.ok(![a, b, c].some((m) => trades.of(m.s)));

  await settle(a, b, c);
  limitsUsed.clear();
  place(server, b, (AT[0] + 12) * CELL, AT[1] * CELL);
  await ask(a.c, shake(HandshakeStage.ask, 0, b.name));
  await ask(b.c, shake(HandshakeStage.answer, a.id));
  await ask(a.c, start);
  assert.ok(!trades.of(a.s), "too far to begin");
  place(server, b, AT[0] * CELL, AT[1] * CELL);

  await ask(a.c, shake(HandshakeStage.ask, 0, b.name));
  await ask(b.c, shake(HandshakeStage.answer, a.id));
  await ask(a.c, start, start);
  const running = trades.of(a.s);
  assert.ok(running && running === trades.of(b.s));
  limitsUsed.clear();
  c.store.act("trade", b.name);
  await settle(c);
  assert.match(said(c).at(-1)!, /is trading/);
  assert.equal(trades.of(b.s), running);
});

test("pairs with a character in common never wait on each other, and a failed one frees both", async () => {
  const [a, b] = await pair({ money: 500 }, { money: 500 });
  const { saves } = server.app.ctx;
  const [x, y] = [a.s.char!, b.s.char!];
  const pay = (from: typeof x, to: typeof x, n: number) =>
    saves.transactPair(from, to, async (s, t) => {
      if (s.c.money < n) throw new Error("too poor");
      s.c.money -= n;
      t.c.money += n;
    });
  const results = await Promise.allSettled([pay(x, y, 100), pay(y, x, 550), saves.save(x), pay(y, x, 5000), pay(x, y, 1), saves.save(y), pay(x, y, 600)]);
  assert.deepEqual(results.map((r) => r.status), ["fulfilled", "fulfilled", "fulfilled", "rejected", "fulfilled", "fulfilled", "fulfilled"]);
  assert.deepEqual((await owned(a, b)).map((o) => o.money), [349, 651]);
});
