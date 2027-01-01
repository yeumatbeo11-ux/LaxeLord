import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import {
  DuelEndReason,
  DuelMessage,
  DuelRequest,
  decodeDuelFlags,
  encodeDuelEnd,
  encodeDuelFlags,
  encodeDuelInfo,
  encodeDuelStart,
  type DuelSetup,
} from "@laxelore/protocol/duel.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import { encodeUseItem } from "@laxelore/protocol/item-codec.js";
import { PartyMessage, encodeRequest } from "@laxelore/protocol/party.js";
import { decodeAttack, encodeAttack } from "@laxelore/protocol/wire.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { limitsUsed } from "../../src/core/rate.js";
import { characters } from "../../src/core/schema.js";
import { combatOf } from "../../src/game/combat/index.js";
import { duelRecords } from "../../src/game/duels/schema.js";
import { duelsOf } from "../../src/game/duels/index.js";
import { newsFrame } from "../../src/game/duels/wire.js";
import { MOUNTS } from "../../src/game/mounts/data.js";
import { mountsOf } from "../../src/game/mounts/index.js";
import { worldOf } from "../../src/game/world/index.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { CELL, MIODEN, POTION, ask, create, place } from "../security/player.js";
import { enterSocial, gone, meet, said, settle, type Social } from "../social-client.js";

const protocolFile: string = "../../../client/src/panels/social/duel-protocol.js";
const decodeFile: string = "../../../client/src/panels/social/decode.js";
const { parseDuelMessage } = (await import(protocolFile)) as { parseDuelMessage(f: Frame): { t: string } | null };
const { decodeSocialMessage } = await import(decodeFile);

/** No monsters live there. */
const QUIET = 40009;
const HP = 188;
const NORMAL: DuelSetup = { time: "limit", kind: "normal", wins: 1 };

interface Duellist extends Social {
  /** The duel messages it got, as its client reads them. */
  news: { t: string; [key: string]: unknown }[];
}

let server: TestServer;
let round = 0;
let all: Duellist[] = [];
let ahead = 0;

const w = () => worldOf(server.app.ctx);
const duels = () => duelsOf(server.app.ctx);
const db = () => server.app.ctx.db;

before(async () => {
  server = await startTestServer();
  w().now = () => performance.now() + ahead;
});
after(() => server.stop());
beforeEach(async () => {
  await Promise.all(all.map(gone));
  all = [];
  round++;
  limitsUsed.clear();
});

const later = (ms: number): void => {
  ahead += ms;
  duels().tick(w().now());
};

async function people(n: number, { mapId = QUIET, levels = [] as number[], bag = [] as [number, number][] } = {}): Promise<Duellist[]> {
  const out: Duellist[] = [];
  for (let i = 0; i < n; i++) {
    const name = `lxd${round}${"abc"[i]}`;
    const id = await create(server, name, { at: [100 + i, 100], money: 100, bag });
    await db().update(characters).set({ mapId, level: levels[i] ?? 1 }).where(eq(characters.id, id));
    const news: Duellist["news"] = [];
    const m: Duellist = { ...(await enterSocial(server, name, id)), news };
    const receive = m.store.receive.bind(m.store);
    m.store.receive = (f) => {
      const read = parseDuelMessage(f);
      if (read) news.push(read);
      return receive(f);
    };
    out.push(m);
    all.push(m);
  }
  for (const m of out.slice(1)) await meet(out[0]!, m);
  return out;
}

/** `a` asks whether it may, then for a duel on these terms, and `b` answers. */
async function challenge(a: Duellist, b: Duellist, setup: DuelSetup = NORMAL, { yes = true, bet = 0 } = {}): Promise<void> {
  limitsUsed.clear();
  a.store.act("duel", b.name);
  await settle(a, b);
  if (!a.store.duelSetup) return;
  a.store.challenge(bet, encodeDuelFlags(setup));
  await settle(a, b);
  b.store.answer(yes);
  await settle(a, b);
}

async function fight(setup: DuelSetup = NORMAL, start: Parameters<typeof people>[1] = {}): Promise<[Duellist, Duellist]> {
  const [a, b] = (await people(2, start)) as [Duellist, Duellist];
  await challenge(a, b, setup);
  assert.deepEqual([a.store.duel?.opponentId, b.store.duel?.opponentId], [b.id, a.id]);
  later(3000);
  return [a, b];
}

/** One basic attack; what it did to each target, as the attacker's client reads it. */
async function strike(from: Duellist, ...targets: Duellist[]): Promise<number[]> {
  ahead += 3000;
  const position = { ...w().playerOf(from.s)!.at(w().now()), z: 0 };
  const body = encodeAttack({ casterId: from.id, code: 0, hp: 0, mp: 0, position, targets: targets.map((x) => ({ objectId: x.id, hp: 0, mp: 0 })) });
  const frames = await ask(from.c, { id: ClientMessage.UseItem, body });
  for (const f of frames) from.store.receive(f);
  const attacks = frames.filter((f) => f.id === ClientMessage.UseItem).map((f) => decodeAttack(new Reader(f), "basic"));
  // It sees the others' attacks too.
  return attacks.filter((x) => x.casterId === from.id).flatMap((x) => x.targets.map((t) => t.value));
}

const hp = (m: Duellist): number => m.s.char!.hp;
const beat = (m: Duellist): void => {
  combatOf(server.app.ctx).setVitals(m.s, 2, 0);
};
async function record(m: Duellist): Promise<number[]> {
  // Written after the duel, without anybody waiting for it.
  await new Promise((r) => setTimeout(r, 50));
  const [row] = await db().select().from(duelRecords).where(eq(duelRecords.characterId, m.id));
  return row ? [row.wins, row.losses] : [];
}
const ended = (m: Duellist) => m.news.filter((n) => n.t === "end").map(({ reason, winnerId }) => [reason, winnerId]);

test("the client reads every frame as it was meant", () => {
  assert.deepEqual(parseDuelMessage(encodeDuelStart(5, 7)), { t: "start", opponentId: 7 });
  assert.deepEqual(decodeSocialMessage(encodeDuelStart(5, 7)), { t: "duelStart", opponentId: 7 });
  assert.deepEqual(parseDuelMessage(encodeDuelEnd(5, DuelEndReason.gaveUp, 7)), { t: "end", reason: 344, winnerId: 7 });
  assert.deepEqual(decodeSocialMessage(encodeDuelEnd(5, DuelEndReason.gaveUp, 7)), { t: "duelEnd", reason: 344, winnerId: 7 });
  const info = { key: 7, winRate: 67, points: 0, wins: 2, losses: 1, name: "라크" };
  assert.deepEqual(decodeSocialMessage(encodeDuelInfo(5, info)), { t: "duelInfo", ...info });
  for (const news of [
    { t: "duels", limit: 180 },
    { t: "round", round: 2, wins: 1, losses: 0, rounds: 3, count: 3, limit: 180, bet: 0 },
    { t: "roundEnd", round: 1, wins: 0, losses: 1, won: -1, next: 5 },
    { t: "away", left: 10 },
  ] as const) {
    assert.deepEqual(parseDuelMessage(newsFrame(news)), news);
  }
  for (const time of ["limit", "none"] as const) {
    for (const kind of ["normal", "practice", "bet"] as const) {
      for (const wins of [1, 2] as const) assert.deepEqual(decodeDuelFlags(encodeDuelFlags({ time, kind, wins })), { time, kind, wins });
    }
  }
  assert.equal(decodeDuelFlags(0), null);
});

test("two agree and only they hurt each other, only while it runs; 1 HP ends it, and both are as before", async () => {
  const [a, b, c] = (await people(3)) as [Duellist, Duellist, Duellist];
  combatOf(server.app.ctx).setVitals(a.s, 150, 20);
  assert.deepEqual(await strike(a, b), [0], "no duel");
  await challenge(a, b);
  assert.ok(a.store.duel && b.store.duel);
  assert.deepEqual([hp(a), hp(b)], [HP, HP], "both begin with full HP");
  duels().of(a.s)!.fightAt = w().now() + 10_000;
  assert.deepEqual(await strike(a, b), [0], "still counting down");
  later(10_000);

  const [value] = await strike(a, b);
  assert.ok(value! > 0);
  assert.deepEqual(await strike(a, c), [0], "a third player is out of it");
  assert.equal(hp(b), HP - value!);
  assert.deepEqual([await strike(c, a), await strike(b, c)], [[0], [0]]);
  assert.deepEqual([hp(a), hp(c)], [HP, HP]);

  beat(b);
  assert.deepEqual(await strike(a, b), [1]);
  later(0);
  await settle(a, b, c);
  assert.deepEqual([ended(a), ended(b), ended(c)], [[[DuelEndReason.normal, a.id]], [[DuelEndReason.normal, a.id]], []]);
  assert.deepEqual([hp(a), a.s.char!.mp, hp(b)], [150, 20, HP]);
  assert.equal(b.s.char!.state, 0, "nobody died");
  assert.deepEqual(await strike(a, b), [0], "over");
  assert.deepEqual([a.s.char!.money, b.s.char!.money, a.s.char!.exp, a.s.char!.tendency], [100, 100, 0, 0]);

  assert.deepEqual([await record(a), await record(b)], [[1, 0], [0, 1]]);
  a.store.submit(`/duelinfo ${b.name.toUpperCase()}`);
  a.store.submit("/duelinfo nobodyhere");
  await settle(a);
  const lines = said(a).slice(-2);
  assert.ok(lines[0]!.includes(b.name) && !lines[1]!.includes(b.name), lines.join("|"));
});

test("nothing starts without a yes to this very challenge, and its terms are the ones the other one saw", async () => {
  const [a, b] = (await people(2)) as [Duellist, Duellist];
  const start = { id: PartyMessage.request, body: encodeRequest(a.id, DuelRequest.start, { keyA: a.id, keyB: b.id, nameB: b.name, arg2: encodeDuelFlags(NORMAL) }) };
  await ask(a.c, start);
  assert.ok(!duels().of(a.s));
  await challenge(a, b, NORMAL, { yes: false });
  await ask(a.c, start);
  assert.ok(!duels().of(a.s) && !duels().of(b.s));

  await challenge(a, b, { time: "none", kind: "practice", wins: 2 });
  assert.deepEqual(duels().of(b.s)!.setup, { time: "none", kind: "practice", wins: 2 });
  const [first] = b.news.filter((n) => n.t === "round");
  assert.deepEqual(first, { t: "round", round: 1, wins: 0, losses: 0, rounds: 3, count: 3, limit: 0, bet: 0 });
  b.store.giveUpDuel();
  await settle(a, b);
  assert.deepEqual(ended(a), [[DuelEndReason.gaveUp, a.id]]);
  await ask(a.c, start);
  assert.ok(!duels().of(a.s), "one yes, one duel");
  assert.deepEqual([await record(a), await record(b)], [[], []], "practice does not count");
});

test("refused: a bet, too many levels apart but for practice, the town, too far, blocked", async () => {
  const [a, b] = (await people(2, { levels: [1, 12] })) as [Duellist, Duellist];
  await challenge(a, b, { ...NORMAL, kind: "bet" }, { bet: 50 });
  assert.match(said(a).at(-1)!, /no bets/);
  // A bet that calls itself something else.
  await challenge(a, b, NORMAL, { bet: 50 });
  assert.match(said(a).at(-1)!, /no bets/);
  await challenge(a, b);
  assert.match(said(a).at(-1)!, /levels apart/);
  assert.ok(!duels().of(a.s) && !b.store.prompt);
  await challenge(a, b, { ...NORMAL, kind: "practice" });
  assert.ok(duels().of(a.s));
  duels().giveUp(a.s);
  await settle(a, b);

  place(server, b, 121.5 * CELL, 100 * CELL);
  await challenge(a, b, { ...NORMAL, kind: "practice" });
  assert.ok(!a.store.duelSetup && !duels().of(a.s));
  place(server, b, 101 * CELL, 100 * CELL);
  await settle(a, b);
  b.store.act("block", a.name);
  await settle(a, b);
  await challenge(a, b, { ...NORMAL, kind: "practice" });
  assert.ok(!b.store.prompt && !duels().of(a.s));

  await Promise.all(all.map(gone));
  all = [];
  round++;
  const [c, d] = (await people(2, { mapId: MIODEN })) as [Duellist, Duellist];
  await challenge(c, d);
  assert.match(said(c).at(-1)!, /cannot duel here/);
  assert.ok(!duels().of(c.s));
});

test("no trade, no potion and no ride in a duel; a trade keeps a duel from starting", async () => {
  const [a, b] = (await people(2, { bag: [[POTION, 5]] })) as [Duellist, Duellist];
  a.store.act("trade", b.name);
  await settle(a, b);
  b.store.answer(true);
  await settle(a, b);
  assert.ok(a.store.trade);
  duels().invites.handshake(a.s, { type: 1005, stage: 1, targetName: b.name, flags: encodeDuelFlags(NORMAL), bet: 0, result: 0, senderKey: 0, senderName: "", targetKey: 0 });
  await settle(a, b);
  assert.ok(!b.store.prompt);
  a.store.cancelTrade();
  await settle(a, b);

  const mounts = mountsOf(server.app.ctx);
  const wolf = MOUNTS[0]!;
  await mounts.tame(db(), a.id, wolf.id);
  await mounts.toggle(a.s, wolf);
  mounts.tick(w().now() + 3000);
  assert.ok(mounts.mountOf(a.id));
  await challenge(a, b);
  assert.ok(duels().of(a.s) && !mounts.mountOf(a.id));
  await mounts.toggle(a.s, wolf);
  mounts.tick(w().now() + 3000);
  assert.ok(!mounts.mountOf(a.id));

  combatOf(server.app.ctx).setVitals(a.s, 50, 0);
  await ask(a.c, encodeUseItem(a.id, POTION, 0, 1, 1));
  assert.ok(hp(a) < 80, "only what it regains by itself");
  limitsUsed.clear();
  b.store.duel = null;
  b.store.act("trade", a.name);
  await settle(a, b);
  assert.ok(!a.store.prompt && !b.store.trade);
});

/** Uses a skill of the Priest on that player; the code of the refusal, 0 for none. */
async function help(from: Duellist, skill: number, on: Duellist): Promise<number> {
  Object.assign(from.s.char!, { classId: 8, skills: [skill], mp: 46 });
  combatOf(server.app.ctx).fighter(from.s)!.ready.clear();
  const body = encodeAttack({ casterId: from.id, code: skill, hp: 0, mp: 0, position: { x: 0, y: 0, z: 0 }, targets: [{ objectId: on.id, hp: 0, mp: 0 }] });
  return new Reader((await ask(from.c, { id: ClientMessage.UseSkill, body })).find((f) => f.id === ClientMessage.UseSkill && new Reader(f).u32(8) === from.id)!).u32(24);
}

test("who is in a duel gets help from nobody but itself, not from its party nor its opponent", async () => {
  const [HEAL, PARTY_ATTACK, ATTACK_POWER] = [9020, 9030, 10050];
  const [a, b, c] = (await people(3)) as [Duellist, Duellist, Duellist];
  c.store.act("invite", a.name);
  await settle(a, c);
  a.store.answer(true);
  await settle(a, c);
  const combat = combatOf(server.app.ctx);
  const strong = (m: Duellist) => combat.fighter(m.s)!.buffs.has(ATTACK_POWER);
  await challenge(a, b);
  later(3000);
  assert.ok(duels().of(a.s));

  for (const from of [b, c]) {
    combat.setVitals(a.s, 50, 46);
    assert.equal(await help(from, HEAL, a), 54);
    assert.ok(hp(a) < 100, "only what it regains by itself");
  }
  assert.equal(await help(c, PARTY_ATTACK, c), 0);
  assert.deepEqual([strong(c), strong(a)], [true, false]);
  combat.setVitals(a.s, 50, 46);
  assert.equal(await help(a, HEAL, a), 0);
  assert.ok(hp(a) >= 150);

  duels().giveUp(b.s);
  combat.setVitals(a.s, 50, 46);
  assert.equal(await help(c, HEAL, a), 0, "over");
  assert.ok(hp(a) >= 150);
});

test("lost by leaving the game, the map or the area for 10 s; a monster's kill is a draw", async () => {
  let [a, b] = await fight();
  await gone(b);
  await settle(a);
  assert.deepEqual(ended(a), [[DuelEndReason.offline, a.id]]);
  const [row] = await db().select().from(characters).where(eq(characters.id, b.id));
  assert.equal(row!.hp, HP);
  assert.deepEqual([await record(a), await record(b)], [[1, 0], [0, 1]]);

  round++;
  [a, b] = await fight();
  await w().teleport(a.s, MIODEN, { x: 357 * CELL, y: 450 * CELL });
  later(0);
  await settle(a, b);
  assert.deepEqual(ended(b), [[DuelEndReason.leftArea, b.id]]);

  round++;
  [a, b] = await fight();
  place(server, a, 130 * CELL, 100 * CELL);
  later(0);
  later(9000);
  place(server, a, 101 * CELL, 100 * CELL);
  later(2000);
  assert.ok(duels().of(a.s), "back in time");
  place(server, a, 130 * CELL, 100 * CELL);
  later(0);
  later(10_500);
  await settle(a, b);
  assert.deepEqual(a.news.filter((n) => n.t === "away"), [{ t: "away", left: 10 }, { t: "away", left: 10 }]);
  assert.deepEqual(ended(a), [[DuelEndReason.leftArea, b.id]]);

  round++;
  [a, b] = await fight();
  a.s.char!.hp = 0;
  later(0);
  await settle(a, b);
  assert.deepEqual(ended(b), [[DuelEndReason.normal, 0]]);
  assert.equal(hp(a), 0, "stays dead");
  assert.deepEqual(await record(a), []);
});

test("time: who has more HP left wins, the same is a draw", async () => {
  let [a, b] = await fight();
  combatOf(server.app.ctx).setVitals(a.s, 100, 0);
  later(180_000);
  await settle(a, b);
  assert.deepEqual(ended(a), [[DuelEndReason.normal, b.id]]);
  round++;
  [a, b] = await fight();
  later(180_000);
  await settle(a, b);
  assert.deepEqual(ended(a), [[DuelEndReason.normal, 0]]);
});

test("two wins of three: full HP for each round, and the third decides", async () => {
  const [a, b] = await fight({ ...NORMAL, wins: 2 });
  for (const [winner, loser] of [[a, b], [b, a], [a, b]] as const) {
    beat(loser);
    assert.deepEqual(await strike(winner, loser), [1]);
    later(0);
    assert.deepEqual(await strike(winner, loser), [0], "not between the rounds");
    later(2000);
    assert.deepEqual([hp(a), hp(b)], [HP, HP]);
    later(3000);
  }
  await settle(a, b);
  assert.deepEqual(
    b.news.filter((n) => n.t === "roundEnd").map(({ round: n, wins, losses, won, next }) => [n, wins, losses, won, next]),
    [[1, 0, 1, -1, 5], [2, 1, 1, 1, 5], [3, 1, 2, -1, 0]],
  );
  assert.deepEqual(ended(b), [[DuelEndReason.normal, a.id]]);
  assert.deepEqual([await record(a), await record(b)], [[1, 0], [0, 1]]);
});
