import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import { ProcessRequest, encodeProcessRequest } from "@laxelore/protocol/wire.js";
import { characters } from "../../src/core/schema.js";
import { limitsUsed } from "../../src/core/rate.js";
import { combatOf } from "../../src/game/combat/service.js";
import { BOSSES, CLOSING_MS, CRYPT_MAP, EMPTY_MS, ENRAGE_MS, ENTRANCE, EXPEL_MS, HP_POTION, KINDS, LOT_MS, MAX_PLAYERS, OFFER_MS, OFFERS, OUTSIDE, RARE, START, SUPERIOR, type Move } from "../../src/game/crypt/data.js";
import { covers } from "../../src/game/crypt/fight.js";
import { cryptOf } from "../../src/game/crypt/index.js";
import type { CryptRun } from "../../src/game/crypt/run.js";
import { cryptChests, cryptProgress, cryptRecords } from "../../src/game/crypt/schema.js";
import { characterItems } from "../../src/game/items/schema.js";
import { partyOf } from "../../src/game/party/index.js";
import { MonsterObject, baseMap, worldOf } from "../../src/game/world/index.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { CELL, ask, create, loaded, place } from "../security/player.js";
import { enterSocial, gone, settle, type Social } from "../social-client.js";
import { walkableFrom } from "../world/walkable.js";

// Not a literal: its types lead to the browser's, which the server's type check does not have.
const protocolFile: string = "../../../client/src/host/crypt-protocol.js";
const { decodeCryptMessage, encodeCryptMessage } = await import(protocolFile);

// `any`: as the client's decoder gives them, whose types are not to be had here.
type Told = Record<string, any> & { t: string };
interface Diver extends Social {
  crypt: Told[];
  loot: Told[];
}

let server: TestServer;
let all: Diver[] = [];
let round = 0;
const world = () => worldOf(server.app.ctx);
const crypt = () => cryptOf(server.app.ctx);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  server = await startTestServer();
});
after(() => server.stop());
beforeEach(async () => {
  round++;
  limitsUsed.clear();
  for (const m of all) if (!m.c.closed) await gone(m);
  all = [];
  await longEmpty();
  assert.equal(crypt().runs.size, 0);
});

/** As if the time had passed; a tick ahead of time would hold up the later ones. */
async function longEmpty(): Promise<void> {
  for (const run of crypt().runs) run.emptyAt -= EMPTY_MS;
  await crypt().tick(world().now());
}

/** At the portal, of level 30. */
async function diver(name: string, { level = 30, bag }: { level?: number; bag?: [number, number][] } = {}): Promise<Diver> {
  const id = await create(server, `cr${round}${name}`, { bag });
  await server.app.ctx.db
    .update(characters)
    .set({ level, mapId: ENTRANCE.map, x: ENTRANCE.at[0] * CELL, y: ENTRANCE.at[1] * CELL })
    .where(eq(characters.id, id));
  return back(`cr${round}${name}`, id);
}

async function back(name: string, id: number): Promise<Diver> {
  const m = { ...(await enterSocial(server, name, id)), crypt: [], loot: [] };
  all.push(m);
  return m;
}

/** Sends requests, and reads all that came as the client does. */
async function tell(m: Diver, ...requests: object[]): Promise<Told[]> {
  const from = m.crypt.length;
  for (const f of await ask(m.c, ...requests.map((r): Frame => encodeCryptMessage(r)))) heard(m, f);
  return m.crypt.slice(from);
}

function heard(m: Diver, f: Frame): void {
  m.store.receive(f);
  if (f.id === 48440) {
    const told = decodeCryptMessage(f);
    assert.ok(told, `the client cannot read ${new TextDecoder().decode(f.body.subarray(12))}`);
    m.crypt.push(told);
  }
  if (f.id === 48450) m.loot.push(JSON.parse(new TextDecoder().decode(f.body.subarray(12))));
}

const lootOp = (m: Diver, ...requests: object[]) => ask(m.c, ...requests.map((r): Frame => ({ ...encodeCryptMessage(r), id: 48450 }))).then((out) => out.forEach((f) => heard(m, f)));

async function until(what: string, is: () => boolean, ms = 4000): Promise<void> {
  for (const end = Date.now() + ms; !is(); await sleep(20)) {
    assert.ok(Date.now() < end, `not in time: ${what}`);
    for (const m of all) if (!m.c.closed) await tell(m);
  }
}

async function party(...members: Diver[]): Promise<void> {
  const [leader, ...others] = members;
  for (const o of others) {
    leader!.store.act("invite", o.name);
    await settle(leader!, o);
    o.store.answer(true);
    await settle(leader!, o);
  }
  assert.equal(partyOf(server.app.ctx).of(leader!.s)?.members.length ?? 1, members.length);
}

/** Its client has the map after the warp. */
async function land(m: Diver, run: CryptRun): Promise<void> {
  await until("sent there", () => world().whereabouts(m.s) === run.map.id);
  for (const f of await ask(m.c, loaded())) heard(m, f);
  await until("told the state", () => m.crypt.some((x) => x.t === "state"));
}

async function dive(...members: Diver[]): Promise<CryptRun> {
  if (members.length > 1) await party(...members);
  const [leader, ...others] = members;
  await tell(leader!, { op: "ask" });
  for (const o of others) {
    await until("asked", () => o.crypt.some((x) => x.t === "offer"));
    await tell(o, { op: "ready", id: o.crypt.findLast((x) => x.t === "offer")!.id, yes: true });
  }
  await until("a run", () => members.every((m) => crypt().runOf(m.s)));
  const run = crypt().runOf(leader!.s)!;
  for (const m of members) await land(m, run);
  return run;
}

const monsters = (run: CryptRun) => [...run.map.objects.values()].filter((o): o is MonsterObject => o instanceof MonsterObject && !o.dead);

/** As if fought: the fight and the prizes begin and end by the same rules. */
async function slay(run: CryptRun, by: Diver): Promise<string> {
  await until("a boss", () => run.fight !== undefined, 12_000);
  const { boss, m } = run.fight!;
  await combatOf(server.app.ctx).killed(by.s, m);
  await until("won", () => run.done.includes(boss.key));
  return `chest-${boss.key}`;
}

function toChest(run: CryptRun, id: string, ...who: Diver[]): void {
  const at = (run.loot.objects() as { id: string; x: number; y: number }[]).find((o) => o.id === id)!;
  for (const m of who) place(server, m, at.x, at.y);
}

const itemsOf = async (m: Diver) => {
  const rows = await server.app.ctx.db.select().from(characterItems).where(eq(characterItems.characterId, m.id));
  return new Map(rows.map((r) => [r.itemId, r.count]));
};
const weapons = async (...who: Diver[]) => (await Promise.all(who.map(itemsOf))).map((i) => [...i.keys()].filter((id) => SUPERIOR.includes(id) || RARE.includes(id)).length);
const sealsOf = async (m: Diver) => (await server.app.ctx.db.select().from(cryptProgress).where(eq(cryptProgress.characterId, m.id)))[0]?.seals ?? 0;
const setSeals = (m: Diver, seals: number) =>
  server.app.ctx.db.insert(cryptProgress).values({ characterId: m.id, seals }).onConflictDoUpdate({ target: cryptProgress.characterId, set: { seals } });
const last = (m: Diver, t: string): Told => m.crypt.findLast((x) => x.t === t)!;
const whys = (out: Told[]) => out.filter((x) => x.t === "refused").map((x) => x.why);

test("every place is on ground that can be walked to from the start", async () => {
  const check = await walkableFrom("the crypt", CRYPT_MAP, [START[0], START[1]]);
  for (const b of BOSSES) {
    check(b.key, b.at[0], b.at[1]);
    check(`the chest of ${b.key}`, b.chest[0], b.chest[1]);
    check(`where one rises after ${b.key}`, b.rest[0], b.rest[1]);
    for (const [kind, x, y] of b.mobs) check(kind.key, x, y);
  }
  check("the exit", 200, 262);
  const outside = await walkableFrom("the entrance", ENTRANCE.map, [OUTSIDE[0], OUTSIDE[1]]);
  outside("the portal", 413, 849);
});

test("the client can read what the crypt is", async () => {
  const m = await diver("a");
  const d = (await tell(m, { op: "hello", v: 1 })).find((x) => x.t === "hello")!.hello;
  assert.equal(d.entrance.map, ENTRANCE.map);
  assert.equal(d.maxPlayers, MAX_PLAYERS);
  assert.deepEqual(d.bosses, ["tanise", "gordon", "wraith", "hero"]);
  assert.equal(d.kinds.length, KINDS.length);
  assert.equal((await tell(m, { op: "clock", c: 42 })).at(-1)!.c, 42);
  // Nothing of it ends the connection.
  await tell(m, { op: "look", light: true }, { op: 5 }, { op: "ready", id: {} }, { op: "use" }, { op: "trade", offer: null }, { op: "nothing" });
  await lootOp(m, { op: "lot", id: "x", pick: 7 });
  await ask(m.c, { id: 48440, body: new Uint8Array(3) }, { id: 48450, body: new Uint8Array(40) });
  assert.ok(!m.c.closed);
});

test("who is too far, too low, dead or not the leader does not get in", async () => {
  const [a, b, low] = [await diver("a"), await diver("b"), await diver("low", { level: 24 })];
  assert.deepEqual(whys(await tell(low, { op: "ask" })), ["level"]);
  assert.deepEqual(whys(await tell(a, { op: "enter" })), ["noCopy"]);
  place(server, a, 300 * CELL, 700 * CELL);
  assert.deepEqual(whys(await tell(a, { op: "ask" })), ["far"]);
  place(server, a, ENTRANCE.at[0] * CELL, ENTRANCE.at[1] * CELL);
  a.s.char!.hp = 0;
  assert.deepEqual(whys(await tell(a, { op: "ask" })), ["dead"]);
  a.s.char!.hp = 100;
  await party(a, b);
  assert.deepEqual(whys(await tell(b, { op: "ask" })), ["notLeader"]);
  assert.equal(crypt().runs.size, 0);
});

test("the party is asked once, and who says no stays out", async () => {
  const [a, b, c] = [await diver("a"), await diver("b"), await diver("c")];
  await party(a, b, c);
  await tell(a, { op: "ask" });
  assert.deepEqual(whys(await tell(a, { op: "ask" })), ["busy"]);
  await tell(b);
  const { id, members } = last(b, "offer");
  assert.deepEqual(members.map((x: Told) => x.ready), [true, null, null]);
  await tell(b, { op: "ready", id, yes: true }, { op: "ready", id, yes: true });
  await tell(c, { op: "ready", id, yes: false }, { op: "ready", id, yes: true });
  await until("both inside", () => crypt().runOf(a.s) !== undefined && crypt().runOf(b.s) !== undefined);
  assert.equal(crypt().runs.size, 1);
  assert.equal(crypt().runOf(c.s), undefined);
  // It can still follow.
  await until("invited", () => last(c, "invite")?.open === true);
  await tell(c, { op: "enter" });
  assert.equal(crypt().runOf(c.s), crypt().runOf(a.s));

  const [d, e] = [await diver("d"), await diver("e")];
  await party(d, e);
  await tell(d, { op: "ask" });
  await tell(d, { op: "cancel", id: last(d, "offer").id });
  assert.equal(last(d, "offerEnd").why, "cancelled");
  await tell(d, { op: "ask" });
  // Nobody else answered in time.
  for (const open of (crypt() as unknown as { asks: Set<{ endsAt: number }> }).asks) open.endsAt -= OFFER_MS;
  await until("over", () => last(d, "offerEnd").why === "nobody");
  assert.equal(crypt().runs.size, 1);
});

test("each party has a copy of its own, and is kept at the entrance in the DB", async () => {
  const [a, b, c] = [await diver("a"), await diver("b"), await diver("c")];
  const one = await dive(a, b);
  const two = await dive(c);
  assert.notEqual(one.map.id, two.map.id);
  assert.equal(baseMap(one.map.id), CRYPT_MAP);
  await until("a sees b", () => a.store.players.has(b.id));
  assert.ok(!a.store.players.has(c.id) && !c.store.players.has(a.id));
  assert.equal(last(a, "state").state.gates.length, 2);

  const before = monsters(two).length;
  await combatOf(server.app.ctx).killed(a.s, monsters(one)[0]!);
  assert.equal(monsters(two).length, before);
  // Nobody gets into a copy that is not its own.
  await tell(c, { op: "leave" });
  await ask(c.c, loaded());
  await until("out", () => !crypt().runOf(c.s));
  assert.equal(c.s.char!.mapId, ENTRANCE.map);

  place(server, a, 215 * CELL, 266 * CELL);
  await gone(a);
  const [row] = await server.app.ctx.db.select().from(characters).where(eq(characters.id, a.id));
  assert.equal(row!.mapId, ENTRANCE.map);
  assert.ok(Math.hypot(row!.x - ENTRANCE.at[0] * CELL, row!.y - ENTRANCE.at[1] * CELL) < ENTRANCE.reach * CELL);
  assert.equal(one.members.size, 1);

  // A lost connection is no end: it can go in again.
  const again = await back(a.name, a.id);
  await tell(again, { op: "hello", v: 1 }, { op: "enter" });
  await land(again, one);
  assert.equal(crypt().runOf(again.s), one);
});

test("a copy ends once it is empty for a while, not before", async () => {
  const a = await diver("a");
  const run = await dive(a);
  await gone(a);
  await crypt().tick(world().now());
  assert.ok(world().loaded(run.map.id));
  await longEmpty();
  assert.equal(crypt().runs.size, 0);
  assert.equal(world().loaded(run.map.id), undefined);
});

test("who is no longer of the party has to go, and so has everybody when the time is over", async () => {
  const [a, b, c] = [await diver("a"), await diver("b"), await diver("c")];
  const run = await dive(a, b, c);
  (c.store as unknown as { leaveParty(): void }).leaveParty();
  await until("told", () => last(c, "leaving")?.leaving?.why === "party");
  assert.equal(last(a, "leaving"), undefined);
  run.members.get(c.s)!.leavesAt -= EXPEL_MS;
  await until("out", () => !crypt().runOf(c.s));
  assert.equal(world().whereabouts(c.s), ENTRANCE.map);
  await ask(c.c, loaded());
  assert.deepEqual(whys(await tell(c, { op: "enter" })), ["noCopy"]);

  run.closesAt = world().now() + CLOSING_MS - 1;
  await until("told", () => last(a, "leaving")?.leaving?.why === "time");
  run.closesAt = world().now();
  await until("ended", () => crypt().runs.size === 0);
  assert.equal(world().whereabouts(a.s), ENTRANCE.map);
});

test("a boss comes only after the one before, and its signs hit who stands in them", async () => {
  const [a, b] = [await diver("a"), await diver("b")];
  const run = await dive(a, b);
  const fight = run.fight!;
  assert.equal(fight.boss.key, "tanise");
  assert.ok(!monsters(run).some((m) => m.templateId === BOSSES[1]!.kind.id));

  const at = fight.m.at(world().now());
  for (const m of [a, b]) Object.assign(m.s.char!, { hp: 5000 });
  // Out of reach of its blows, but not of its signs.
  place(server, a, at.x, at.y + 14 * CELL);
  place(server, b, at.x, at.y + 24 * CELL);
  world().chase(fight.m, world().playerOf(a.s)!);
  await until("begun", () => fight.on);
  await tell(a);
  assert.ok(last(a, "boss").boss.maxHp > 0);
  await until("a sign", () => a.crypt.some((x) => x.t === "sign"), 8000);
  // One walks out of it in time, the other stays.
  const mine = a.crypt.filter((x) => x.t === "sign").map((x) => x.sign);
  assert.equal(mine.length, 2);
  const [hpA, hpB] = [a.s.char!.hp, b.s.char!.hp];
  place(server, a, at.x + 12 * CELL, at.y);
  await until("struck", () => a.crypt.some((x) => x.t === "signEnd"), 6000);
  const hit = a.crypt.filter((x) => x.t === "signEnd").flatMap((x) => x.hit);
  assert.deepEqual(hit, [b.id]);
  assert.ok(b.s.char!.hp < hpB, "b was hit");
  assert.ok(a.s.char!.hp >= hpA - 200, "a was not");

  // A blow can kill, and nobody rises or comes in as long as it goes on.
  combatOf(server.app.ctx).strike(b.s, fight.m, 1e6, world().now());
  assert.equal(b.s.char!.hp, 0);
  await until("told", () => last(b, "death")?.wait === true);
  await ask(b.c, { id: ClientMessage.ProcessRequest, body: encodeProcessRequest(b.id, ProcessRequest.reviveOnTheSpot) });
  assert.equal(b.s.char!.hp, 0);
  assert.equal(run.deaths, 1);

  // With all dead it starts anew, and they rise at the last place reached.
  combatOf(server.app.ctx).strike(a.s, fight.m, 1e6, world().now());
  await until("reset", () => !fight.on);
  await ask(b.c, { id: ClientMessage.ProcessRequest, body: encodeProcessRequest(b.id, ProcessRequest.reviveOnTheSpot) }, loaded());
  assert.ok(b.s.char!.hp > 1);
  const up = world().playerOf(b.s)!;
  assert.equal(up.mapId, run.map.id);
  assert.ok(Math.hypot(up.at(world().now()).x / CELL - START[0], up.at(world().now()).y / CELL - START[1]) < 2);
});

test("a boss gets help in its second phase and is enraged after too long", async () => {
  const a = await diver("a");
  const run = await dive(a);
  await slay(run, a);
  await slay(run, a);
  await until("the wraith", () => run.fight?.boss.key === "wraith");
  const { m } = run.fight!;
  const fight = run.fight!;
  const at = m.at(world().now());
  a.s.char!.hp = 1e6;
  place(server, a, at.x, at.y + 5 * CELL);
  world().chase(m, world().playerOf(a.s)!);
  await until("begun", () => fight.on);
  const alone = monsters(run).length;
  m.hp = Math.floor(m.maxHp / 2);
  await until("help", () => monsters(run).length === alone + 4);
  const { atk } = m.stats!;
  fight.tick(world().now() + ENRAGE_MS + 1);
  assert.equal(m.stats!.atk, atk * 2);
  assert.equal(BOSSES[2]!.kind.stats.atk, atk);
});

test("the shape of a sign", () => {
  const sign = (kind: Move["kind"]) => ({ x: 0, y: 0, facing: 0, move: { move: "x", kind, radius: 100, castMs: 1, percent: 1 } });
  assert.ok(covers(sign("out"), { x: -99, y: 0 }) && !covers(sign("out"), { x: 101, y: 0 }));
  assert.ok(covers(sign("front"), { x: 90, y: 0 }) && covers(sign("front"), { x: 50, y: 80 }) && !covers(sign("front"), { x: -90, y: 0 }));
});

test("a chest gives each its own once a day, and the shared piece once to one of them", async () => {
  const [a, b] = [await diver("a"), await diver("b")];
  const run = await dive(a, b);
  const id = await slay(run, a);
  assert.deepEqual(whys(await tell(a, { op: "use", id })), ["far"]);
  toChest(run, id, a, b);
  const money = b.s.char!.money;
  await Promise.all([tell(a, { op: "use", id }, { op: "use", id }), tell(b, { op: "use", id })]);
  await until("a lot", () => [a, b].every((m) => m.loot.some((x) => x.t === "lot")));
  for (const m of [a, b]) {
    const { chest } = last(m, "chest");
    assert.equal(chest.seals, 2);
    assert.ok(chest.first && chest.gold > 0);
    assert.equal(await sealsOf(m), 2);
    assert.equal((await itemsOf(m)).get(HP_POTION), BOSSES[0]!.loot.potions);
  }
  assert.equal(b.s.char!.money, money + last(b, "chest").chest.gold);

  const lot = a.loot.find((x) => x.t === "lot")!;
  assert.equal(b.loot.find((x) => x.t === "lot")!.id, lot.id);
  // Need goes before greed, whatever the dice say; a second answer counts for nothing.
  assert.ok(lot.can.includes("need"));
  await lootOp(b, { op: "lot", id: lot.id, pick: "greed" });
  await lootOp(b, { op: "lot", id: lot.id, pick: "need" });
  await lootOp(a, { op: "lot", id: lot.id, pick: "need" }, { op: "lot", id: lot.id, pick: "need" });
  await until("the end", () => a.loot.some((x) => x.t === "lotEnd"));
  assert.equal(a.loot.find((x) => x.t === "lotEnd")!.winner.objectId, a.id);
  await until("done", () => last(a, "object").object.state === "done");
  assert.deepEqual(await weapons(a, b), [1, 0]);
  await tell(a, { op: "use", id });
  assert.deepEqual(await weapons(a, b), [1, 0]);

  // Another run on the same day has nothing for them.
  for (const m of [a, b]) {
    await tell(m, { op: "leave" });
    await ask(m.c, loaded());
  }
  await until("out", () => !run.members.size);
  await longEmpty();
  for (const m of [a, b]) m.crypt = [];
  await tell(a, { op: "ask" });
  await until("asked", () => b.crypt.some((x) => x.t === "offer"));
  await tell(b, { op: "ready", id: last(b, "offer").id, yes: true });
  await until("in", () => crypt().runOf(a.s) !== undefined && crypt().runOf(b.s) !== undefined);
  const next = crypt().runOf(a.s)!;
  for (const m of [a, b]) await land(m, next);
  await slay(next, a);
  toChest(next, id, a, b);
  await tell(a, { op: "use", id });
  await until("told", () => last(a, "chest")?.chest.already === true && last(b, "chest")?.chest.already === true);
  await until("empty", () => last(a, "object").object.state === "done");
  assert.equal(await sealsOf(a), 2);
  assert.deepEqual(await weapons(a, b), [1, 0]);
});

test("the leader can decide, only who was there gets something, and the way stays during a fight", async () => {
  const [a, b] = [await diver("a"), await diver("b")];
  const run = await dive(a, b);
  await lootOp(b, { op: "chestMode", mode: "leader" });
  assert.ok(!b.loot.some((x) => x.t === "chestMode"));
  await lootOp(a, { op: "chestMode", mode: "leader" });
  await until("told", () => b.loot.some((x) => x.t === "chestMode" && x.mode === "leader"));
  const id = await slay(run, a);
  toChest(run, id, a, b);
  await tell(b, { op: "use", id });
  await until("a lot", () => [a, b].every((m) => m.loot.some((x) => x.t === "lot")));
  const lot = a.loot.find((x) => x.t === "lot")!;
  assert.equal(lot.mode, "leader");
  assert.equal(lot.names.length, 2);
  assert.equal(b.loot.find((x) => x.t === "lot")!.names.length, 0);
  await lootOp(a, { op: "chestMode", mode: "dice" });
  assert.ok(a.loot.some((x) => x.t === "refused"));
  await lootOp(b, { op: "lot", id: lot.id, to: b.id });
  assert.deepEqual(await weapons(a, b), [0, 0]);
  await lootOp(a, { op: "lot", id: lot.id, to: b.id });
  await lootOp(a, { op: "lot", id: lot.id, to: a.id });
  await until("done", () => last(a, "object").object.state === "done");
  assert.deepEqual(await weapons(a, b), [0, 1]);
});

test("nothing is lost with a full bag, and what nobody wanted is there for the first who takes it", async () => {
  const a = await diver("a", { bag: Array.from({ length: 200 }, (_, i): [number, number] => [1111001 + (i % 5), 1]) });
  const b = await diver("b");
  const run = await dive(a, b);
  const { db } = server.app.ctx;
  const id = await slay(run, a);
  toChest(run, id, a, b);
  await tell(a, { op: "use", id });
  await until("a lot", () => [a, b].every((m) => m.loot.some((x) => x.t === "lot")));
  assert.equal(last(a, "chest").chest.full, true);
  const lot = a.loot.find((x) => x.t === "lot")!;
  await lootOp(a, { op: "lot", id: lot.id, pick: "greed" });
  await lootOp(b, { op: "lot", id: lot.id, pick: "pass" });
  await until("the end", () => a.loot.some((x) => x.t === "lotEnd"));
  await until("kept", () => run.loot.dividing === false);
  assert.deepEqual(await weapons(a, b), [0, 0]);
  // It is a's, so b gets nothing of it.
  assert.deepEqual(whys(await tell(b, { op: "use", id })), ["notNow"]);
  await db.delete(characterItems).where(and(eq(characterItems.characterId, a.id), eq(characterItems.itemId, 1111001)));
  await tell(a, { op: "use", id }, { op: "use", id });
  await until("done", () => last(a, "object").object.state === "done");
  assert.deepEqual(await weapons(a, b), [1, 0]);
  assert.equal((await itemsOf(a)).get(HP_POTION), BOSSES[0]!.loot.potions);

  const next = await slay(run, a);
  toChest(run, next, a, b);
  await tell(b, { op: "use", id: next });
  await until("both lots", () => b.loot.filter((x) => x.t === "lot").length >= 1 + BOSSES[1]!.loot.superior);
  run.loot.tick(world().now() + LOT_MS + 1);
  await until("nobody", () => b.loot.filter((x) => x.by === "nobody").length === BOSSES[1]!.loot.superior);
  await Promise.all([tell(a, { op: "use", id: next }), tell(b, { op: "use", id: next })]);
  await until("done", () => last(a, "object").object.state === "done");
  const [x, y] = await weapons(a, b);
  const pieces = await db.select().from(characterItems);
  const got = pieces.filter((p) => [a.id, b.id].includes(p.characterId) && SUPERIOR.includes(p.itemId)).length;
  assert.equal(got, 3, `${x} and ${y}`);
});

test("who had the chest today gets nothing of what the others leave", async () => {
  const [a, b] = [await diver("a"), await diver("b")];
  await server.app.ctx.db.insert(cryptChests).values({ characterId: b.id, boss: "tanise", day: Math.floor(Date.now() / 86_400_000) });
  const run = await dive(a, b);
  const id = await slay(run, a);
  toChest(run, id, a, b);
  await tell(b, { op: "use", id });
  await until("a lot", () => a.loot.some((x) => x.t === "lot"));
  await until("told", () => last(b, "chest")?.chest.already === true);
  assert.ok(!b.loot.some((x) => x.t === "lot"), "no part in the dice");
  const lot = a.loot.find((x) => x.t === "lot")!;
  await lootOp(b, { op: "lot", id: lot.id, pick: "greed" });
  await lootOp(a, { op: "lot", id: lot.id, pick: "pass" });
  await until("nobody", () => a.loot.some((x) => x.by === "nobody"));
  assert.deepEqual(whys(await tell(b, { op: "use", id })), ["notNow"]);
  assert.deepEqual(await weapons(a, b), [0, 0]);
  await tell(a, { op: "use", id });
  assert.deepEqual(await weapons(a, b), [1, 0]);
});

test("the last boss ends the run: a result, a record, and time to leave", async () => {
  const a = await diver("a");
  await server.app.ctx.db.delete(cryptRecords);
  const run = await dive(a);
  for (let i = 0; i < BOSSES.length; i++) await slay(run, a);
  await until("a result", () => a.crypt.some((x) => x.t === "result"));
  const { result } = last(a, "result");
  assert.ok(result.ms > 0 && result.record && result.serverFirst && result.rank === 1 && result.size === "duo");
  assert.ok(run.closesAt <= world().now() + CLOSING_MS);
  const [records] = (await tell(a, { op: "records" })).filter((x) => x.t === "records");
  assert.deepEqual(records!.week.duo[0].names, [a.name]);
  const hello = (await tell(a, { op: "hello", v: 1 })).find((x) => x.t === "hello")!.hello;
  assert.equal(hello.beaten.length, 0, "only a chest that was had counts");
  assert.equal(run.fight, undefined);
});

test("seals buy what is offered, all or nothing", async () => {
  const a = await diver("a");
  const [obsidian, , weapon] = OFFERS;
  await setSeals(a, obsidian!.cost + 1);
  const [trader] = (await tell(a, { op: "trader" })).filter((x) => x.t === "trader");
  assert.equal(trader!.offers.length, OFFERS.length);
  const out = await tell(a, { op: "trade", offer: "obsidian" }, { op: "trade", offer: "obsidian" });
  assert.equal(out.filter((x) => x.t === "traded").length, 1);
  assert.deepEqual(whys(out), ["seals"]);
  assert.equal(await sealsOf(a), 1);
  assert.equal((await itemsOf(a)).get(obsidian!.items[0]!.id), 1);

  await setSeals(a, weapon!.cost);
  assert.deepEqual(whys(await tell(a, { op: "trade", offer: "weapon" }, { op: "trade", offer: "weapon", item: 5151001 }, { op: "trade", offer: "x" })), ["notNow", "notNow", "notNow"]);
  assert.equal(await sealsOf(a), weapon!.cost);
  await tell(a, { op: "trade", offer: "weapon", item: RARE[0] });
  assert.deepEqual([await sealsOf(a), (await itemsOf(a)).get(RARE[0]!)], [0, 1]);

  const full = await diver("full", { bag: Array.from({ length: 200 }, (_, i): [number, number] => [1111001 + (i % 5), 1]) });
  await setSeals(full, weapon!.cost);
  await tell(full, { op: "trade", offer: "weapon", item: RARE[0] });
  assert.equal(await sealsOf(full), weapon!.cost);
  place(server, a, 300 * CELL, 700 * CELL);
  assert.deepEqual(whys(await tell(a, { op: "trade", offer: "obsidian" })), ["far"]);
});

test("a chest that was had today is kept in the DB by day", async () => {
  const a = await diver("a");
  const day = Math.floor(Date.now() / 86_400_000);
  await server.app.ctx.db.insert(cryptChests).values([
    { characterId: a.id, boss: "tanise", day: day - 1 },
    { characterId: a.id, boss: "gordon", day },
  ]);
  const hello = (await tell(a, { op: "hello", v: 1 })).find((x) => x.t === "hello")!.hello;
  assert.deepEqual(new Set(hello.beaten), new Set(["tanise", "gordon"]));
  assert.deepEqual(Object.keys(hello.chests), ["gordon"]);
});
