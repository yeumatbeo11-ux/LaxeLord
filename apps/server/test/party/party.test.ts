import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { ClientMessage, ServerMessage } from "@laxelore/protocol/ids.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { GOLD_ITEM_ID, ItemMessage, MoneyMove, decodeMapItem, encodeMoveMoney } from "@laxelore/protocol/item-codec.js";
import {
  HandshakeResult,
  HandshakeStage,
  HandshakeType,
  LootRule,
  PartyMessage,
  PartyRequest,
  decodeHandshake,
  decodeRequest,
  encodeHandshake,
  encodePartyInfo,
  encodePartyMember,
  encodePartyTarget,
  encodeRequest,
  type PartyMember,
} from "@laxelore/protocol/party.js";
import { Reader } from "@laxelore/protocol/reader.js";
import {
  ChatType,
  ProcessRequest,
  encodeAttack,
  encodeChat,
  encodeDeleteCharacter,
  encodeProcessRequest,
  encodeSelectCharacter,
} from "@laxelore/protocol/wire.js";
import { limitsUsed } from "../../src/core/rate.js";
import { loadCharacter } from "../../src/core/characters.js";
import { combatOf } from "../../src/game/combat/index.js";
import { expShare, killExp } from "../../src/game/combat/service.js";
import { customMonsters } from "../../src/game/monsters/index.js";
import { INVITE_MS, NEWS_MS, OFFLINE_KEEP_MS, SHARE_CELLS } from "../../src/game/party/data.js";
import { partyOf } from "../../src/game/party/index.js";
import { GroundObject, worldOf, type MonsterObject } from "../../src/game/world/index.js";
import { PASSWORD, startTestServer, type TestServer } from "../helpers.js";
import { CELL, MIODEN, POTION, TWILIGHT, ask, create, loaded, place, select, type Player } from "../security/player.js";

// Not literals: their types lead to the browser's, which the server's type check does not have.
const storeFile: string = "../../../client/src/panels/social/social-store.js";
const decodeFile: string = "../../../client/src/panels/social/decode.js";
const { SocialStore } = await import(storeFile);
const { decodeSocialMessage } = await import(decodeFile);

/** The part of the client's own SocialStore used here. */
interface Store {
  party: { id: number; leaderKey: number; loot: number; members: PartyMember[]; marks: Map<number, number> } | null;
  prompt: { from: string } | null;
  asking: unknown;
  lines: { text: string }[];
  receive(f: Frame): boolean;
  act(action: "invite", name: string): boolean;
  problem(action: "invite", name: string): string | null;
  answer(yes: boolean): void;
  cancelAsking(): void;
  kick(m: PartyMember): void;
  makeLeader(m: PartyMember): void;
  setLoot(rule: number): void;
  leaveParty(): void;
  markTarget(objectId: number | null): void;
}
interface Member extends Player {
  name: string;
  store: Store;
}

const POPORI = 10001;
let server: TestServer;
let all: Member[] = [];
let round = 0;

before(async () => {
  server = await startTestServer();
});
after(() => server.stop());
beforeEach(() => {
  round++;
  for (const m of all) m.c.close();
  all = [];
});

async function enter(name: string, id: number): Promise<Member> {
  const { c, token, accountId } = await select(server, name);
  const store: Store = new SocialStore({ on() {}, send: (f: Frame) => c.send(f.id, f.body) });
  const enterFrame = { id: ClientMessage.SelectCharacter, body: encodeSelectCharacter(name, token, 1, id, server.app.ctx.enc) };
  for (const f of await ask(c, enterFrame, loaded())) store.receive(f);
  const m = { c, s: server.app.ctx.online.get(accountId)!, id, name, store };
  all.push(m);
  return m;
}

const people = async (n: number): Promise<Member[]> => {
  const out: Member[] = [];
  for (let i = 0; i < n; i++) {
    const name = `lxp${round}n${i}`;
    out.push(await enter(name, await create(server, name)));
  }
  return out;
};

/** Everything the server sent so far goes through each client, and so do the answers it gives by itself. */
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) for (const m of all) if (!m.c.closed) for (const f of await ask(m.c)) m.store.receive(f);
}

const raw = async (m: Member, id: number, body: Uint8Array): Promise<Frame[]> => ask(m.c, { id, body });

async function invite(from: Member, to: Member, yes = true): Promise<void> {
  limitsUsed.clear();
  assert.equal(from.store.problem("invite", to.name), null);
  from.store.act("invite", to.name);
  await settle();
  assert.equal(to.store.prompt?.from, from.name);
  to.store.answer(yes);
  await settle();
}

async function partyOfSize(n: number): Promise<Member[]> {
  const members = await people(n);
  for (const m of members.slice(1)) await invite(members[0]!, m);
  return members;
}

const roster = (m: Member): string[] | undefined => m.store.party?.members.map((x) => x.name);
const said = (m: Member): string[] => m.store.lines.map((l) => l.text);
const listed = (m: Member, other: Member): PartyMember => m.store.party!.members.find((x) => x.key === other.id)!;
const refused = (out: Frame[]): number[] =>
  out.filter((f) => f.id === PartyMessage.request).map((f) => decodeRequest(new Reader(f)).result);

test("every frame comes out of the client's decoder as it went in, at the client's offsets", () => {
  const member = (key: number, state: PartyMember["state"]): PartyMember =>
    ({ key, name: `라크${key}`, objectId: key, mapId: MIODEN, level: 12, classId: 9, state, hp: 30, maxHp: 90, mp: 4, maxMp: 50, x: 8925.5, y: 11250 });
  const members = [member(5, "alive"), member(6, "dead"), member(7, "offline")];
  const trip = (id: number, body: Uint8Array) => decodeSocialMessage({ id, body });

  const info = { partyId: 3, loot: 2, live: true, members };
  const body = encodePartyInfo(5, info);
  assert.deepEqual(trip(PartyMessage.info, body), { t: "partyInfo", ...info });
  assert.equal(body.length, 28 + 3 * 68 - 4);
  const r = new Reader({ id: PartyMessage.info, body });
  assert.deepEqual([r.u32(16), r.u32(28), r.u16(28 + 32), r.u8(28 + 68 + 39), r.u8(28 + 136 + 39)], [3, 5, MIODEN, 9, 18]);

  const update = encodePartyMember(6, members[1]!);
  assert.deepEqual(trip(PartyMessage.member, update), { t: "partyMember", member: members[1] });
  assert.equal(new Reader({ id: PartyMessage.member, body: update }).i16(16), 1120);
  assert.equal(trip(PartyMessage.member, encodePartyMember(6, { ...members[0]!, maxHp: 60_000 })).member.maxHp, 32767);

  const q = { result: 335, type: 1003, senderKey: 5, senderName: "라크세로어", targetKey: 6, targetName: "Lxfar", stage: 2, bet: 0, flags: 0 };
  assert.deepEqual(trip(PartyMessage.handshake, encodeHandshake(5, q)), { t: "handshake", q });
  const reply = { result: 1, subtype: 1123, keyA: 1, nameA: "a", keyB: 2, nameB: "라크", arg: 3, arg2: 4 };
  assert.deepEqual(trip(PartyMessage.request, encodeRequest(5, reply.subtype, reply)), { t: "request", q: reply });
  assert.deepEqual(trip(PartyMessage.target, encodePartyTarget({ from: 5, on: true, objectId: 9, mark: true })), {
    ...{ t: "partyTarget", from: 5, on: true, objectId: 9, mark: true },
  });
});

test("invite and accept make a party led by who asked, up to six", async () => {
  const [a, b, c] = await partyOfSize(6);
  for (const m of all) {
    assert.equal(m.store.party!.leaderKey, a!.id);
    assert.deepEqual(new Set(roster(m)), new Set(all.filter((o) => o !== m).map((o) => o.name)));
  }
  assert.ok(listed(b!, c!).maxHp > 0);

  const late = await enter(`lxp${round}late`, await create(server, `lxp${round}late`));
  assert.match(a!.store.problem("invite", late.name)!, /full/i);
  limitsUsed.clear();
  const out = await raw(a!, PartyMessage.handshake, encodeHandshake(0, { type: HandshakeType.party, stage: HandshakeStage.ask, targetName: late.name }));
  assert.equal(decodeHandshake(new Reader(out.find((f) => f.id === PartyMessage.handshake)!)).result, HandshakeResult.declined);
  await settle();
  assert.equal(late.store.prompt, null);
});

test("an invite is declined, withdrawn, refused for who is offline or taken, and limited", async () => {
  const [a, b, c, d] = await people(4);
  await invite(a!, b!, false);
  assert.ok(!a!.store.party && !a!.store.asking && !b!.store.party);

  a!.store.act("invite", b!.name);
  await settle();
  a!.store.cancelAsking();
  await settle();
  assert.equal(b!.store.prompt, null);

  await invite(b!, c!);
  limitsUsed.clear();
  for (const [name, why] of [["Nobody", /not online/i], [c!.name, /party/i]] as const) {
    a!.store.act("invite", name);
    await settle();
    assert.equal(a!.store.asking, null);
    assert.match(said(a!).at(-1)!, why);
  }

  // Asked by two at once: the second one hears that it is busy.
  limitsUsed.clear();
  a!.store.act("invite", d!.name);
  await settle();
  b!.store.act("invite", d!.name);
  await settle();
  assert.match(said(b!).at(-1)!, /busy/i);
  assert.equal(d!.store.prompt?.from, a!.name);

  const asks = encodeHandshake(0, { type: HandshakeType.party, stage: HandshakeStage.ask, targetName: "Nobody" });
  const results: number[] = [];
  limitsUsed.clear();
  for (let i = 0; i < 4; i++) for (const f of await raw(a!, PartyMessage.handshake, asks)) if (f.id === PartyMessage.handshake) results.push(decodeHandshake(new Reader(f)).result);
  assert.deepEqual(results, [54, 54, 54, 911]);
});

test("nobody gets into a party without having accepted, whatever a client writes", async () => {
  const [a, b, c] = await people(3);
  const join = encodeRequest(0, PartyRequest.partyJoin, { keyA: a!.id, nameA: a!.name, keyB: b!.id, nameB: b!.name });
  const accept = encodeHandshake(0, { type: HandshakeType.party, stage: HandshakeStage.answer, senderKey: a!.id, targetKey: b!.id });
  const none = async (what: string): Promise<void> => {
    assert.deepEqual(refused(await raw(a!, PartyMessage.request, join)), [1], what);
    assert.equal(partyOf(server.app.ctx).of(b!.s), undefined, what);
  };
  await none("never asked");

  const ask1 = encodeHandshake(0, { type: HandshakeType.party, stage: HandshakeStage.ask, targetName: b!.name });
  await raw(a!, PartyMessage.handshake, ask1);
  await raw(a!, PartyMessage.handshake, accept);
  await raw(c!, PartyMessage.handshake, accept);
  await none("accepted by the asker and by a third one");

  await raw(a!, PartyMessage.handshake, ask1);
  await raw(b!, PartyMessage.handshake, accept);
  const { invites } = partyOf(server.app.ctx).invites as unknown as { invites: Map<number, { until: number }> };
  invites.get(a!.id)!.until -= INVITE_MS;
  await none("too late");

  await raw(a!, PartyMessage.handshake, ask1);
  await raw(b!, PartyMessage.handshake, accept);
  await raw(a!, PartyMessage.request, join);
  assert.equal(partyOf(server.app.ctx).of(b!.s)?.leaderId, a!.id);
  assert.deepEqual(refused(await raw(a!, PartyMessage.request, join)), [1], "a second time");
});

test("only the leader kicks, hands over and sets the loot; leaving passes the lead on and the last one ends it", async () => {
  const [a, b, c, d] = await partyOfSize(4);
  for (const [subtype, args] of [
    [PartyRequest.partyKick, { keyB: c!.id }],
    [PartyRequest.partyLeader, { keyB: b!.id }],
    [PartyRequest.partyLoot, { arg: 2 }],
    [PartyRequest.partyDisbanded, {}],
  ] as const) {
    assert.deepEqual(refused(await raw(b!, PartyMessage.request, encodeRequest(0, subtype, args))), [1]);
  }
  assert.deepEqual(refused(await raw(a!, PartyMessage.request, encodeRequest(0, PartyRequest.partyLoot, { arg: 9 }))), [1]);
  assert.deepEqual(refused(await raw(a!, PartyMessage.request, encodeRequest(0, PartyRequest.partyKick, { keyB: a!.id }))), [1]);

  a!.store.setLoot(3);
  await settle();
  assert.deepEqual(all.map((m) => m.store.party!.loot), [3, 3, 3, 3]);

  a!.store.makeLeader(listed(a!, c!));
  await settle();
  assert.deepEqual(all.map((m) => m.store.party!.leaderKey), [c, c, c, c].map((m) => m!.id));

  c!.store.kick(listed(c!, d!));
  await settle();
  assert.equal(d!.store.party, null);
  assert.deepEqual(new Set(roster(b!)), new Set([a!.name, c!.name]));

  // The leader leaves: a has been in it longest.
  c!.store.leaveParty();
  await settle();
  assert.equal(c!.store.party, null);
  assert.deepEqual([a!, b!].map((m) => m.store.party!.leaderKey), [a!.id, a!.id]);

  b!.store.leaveParty();
  await settle();
  for (const m of all) {
    assert.equal(m.store.party, null);
    assert.equal(partyOf(server.app.ctx).of(m.s), undefined);
  }

  await invite(b!, a!);
  for (const f of await raw(b!, PartyMessage.request, encodeRequest(0, PartyRequest.partyDisbanded))) b!.store.receive(f);
  await settle();
  assert.ok(!a!.store.party && !b!.store.party);
});

test("party chat reaches the members and nobody else", async () => {
  const [a, b, c] = await people(3);
  await invite(a!, b!);
  const talk = (m: Member, text: string): Promise<Frame[]> =>
    raw(m, ClientMessage.Chat, encodeChat(0, ChatType.party, "", "", text, undefined, true, 180));
  for (const m of [a!, b!]) for (const f of await talk(m, `from ${m.name}`)) m.store.receive(f);
  const outside = await talk(c!, "let me in");
  await settle();
  for (const m of [a!, b!]) for (const from of [a!, b!]) assert.ok(said(m).includes(`from ${from.name}`));
  assert.ok(!said(c!).some((l) => l.startsWith("from ")) && !said(a!).includes("let me in"));
  assert.ok(outside.some((f) => f.id === ServerMessage.Announce));
});

test("the bars follow health, level and place once a second, and selected targets are passed on", async () => {
  const [a, b, c] = await people(3);
  await invite(a!, b!);
  const parties = partyOf(server.app.ctx);
  let now = worldOf(server.app.ctx).now();
  const tick = async (): Promise<void> => {
    parties.tick((now += NEWS_MS));
    await settle();
  };
  combatOf(server.app.ctx).setVitals(b!.s, 50, 10);
  b!.s.char!.level = 3;
  await tick();
  const { hp, mp, level, state, mapId } = listed(a!, b!);
  assert.deepEqual({ hp, mp, level, state, mapId }, { hp: 50, mp: 10, level: 3, state: "alive", mapId: MIODEN });
  combatOf(server.app.ctx).setVitals(b!.s, 0, 10);
  await tick();
  assert.equal(listed(a!, b!).state, "dead");
  // Whoever changed nothing is not told about again.
  parties.tick((now += NEWS_MS));
  assert.ok(!(await ask(b!.c)).some((f) => f.id === PartyMessage.member));

  a!.store.markTarget(c!.id);
  await settle();
  assert.equal(b!.store.party!.marks.get(a!.id), c!.id);
});

test("who goes offline stays in the list, is back with the party after logging in, and is out after five minutes", async () => {
  const [a, b, c] = await partyOfSize(3);
  const parties = partyOf(server.app.ctx);
  const gone = async (m: Member): Promise<void> => {
    m.c.close();
    for (let i = 0; i < 100 && server.app.ctx.online.get(m.s.accountId) === m.s; i++) await new Promise((r) => setTimeout(r, 20));
    await settle();
  };
  await gone(a!);
  assert.equal(listed(b!, a!).state, "offline");
  const back = await enter(a!.name, a!.id);
  await settle();
  assert.equal(listed(b!, a!).state, "alive");
  assert.equal(back.store.party!.leaderKey, a!.id);
  assert.deepEqual(new Set(roster(back)), new Set([b!.name, c!.name]));

  await gone(back);
  parties.tick(worldOf(server.app.ctx).now() + OFFLINE_KEEP_MS + 1000);
  await settle();
  assert.deepEqual([roster(b!), b!.store.party!.leaderKey], [[c!.name], b!.id]);
  // Logging in again does not bring it back.
  assert.equal((await enter(a!.name, a!.id)).store.party, null);
});

test("the owner's table, floored and never below one", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => expShare(100, n)), [100, 75, 60, 52, 47, 44]);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => expShare(100, n) * n), [100, 150, 180, 208, 235, 264]);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => expShare(46, n)), [46, 34, 27, 23, 21, 20]);
  assert.equal(expShare(1, 6), 1);
});

test("a kill is shared by who is near, alive and on the map, each by its own level", async () => {
  const [a, b, c] = await partyOfSize(3);
  const { ctx } = server.app;
  const w = worldOf(ctx);
  const combat = combatOf(ctx);
  const spot = { x: 357 * CELL, y: 450 * CELL };
  const monster = async (): Promise<MonsterObject> => {
    for (const m of [a!, b!, c!]) {
      place(server, m, spot.x, spot.y);
      Object.assign(m.s.char!, { exp: 0, level: 1 });
      m.s.char!.hp = 100;
    }
    const m = (await w.spawnOnce(a!.s, POPORI))!;
    m.place(spot, w.now());
    return m;
  };
  /** What each got; the others' share is not waited for. */
  const gains = async (m: MonsterObject): Promise<number[]> => {
    await combat.killed(a!.s, m);
    for (const p of [a!, b!, c!]) await ctx.saves.run(p.id, () => {});
    return [a!, b!, c!].map((p) => p.s.char?.exp ?? 0);
  };
  const base = killExp(1, await monster());
  const each = (n: number): number => expShare(base, n);

  assert.deepEqual(await gains(await monster()), [each(3), each(3), each(3)]);
  const { expRate } = ctx.config;
  ctx.config.expRate = 1.5;
  try {
    assert.deepEqual(await gains(await monster()), Array(3).fill(Math.round(each(3) * 1.5)), "with EXP_RATE");
  } finally {
    ctx.config.expRate = expRate;
  }

  let m = await monster();
  place(server, c!, spot.x + (SHARE_CELLS + 1) * CELL, spot.y);
  assert.deepEqual(await gains(m), [each(2), each(2), 0], "too far");
  m = await monster();
  place(server, c!, spot.x + (SHARE_CELLS - 1) * CELL, spot.y);
  assert.deepEqual(await gains(m), [each(3), each(3), each(3)], "just near enough");

  m = await monster();
  c!.s.char!.hp = 0;
  assert.deepEqual(await gains(m), [each(2), each(2), 0], "dead");

  m = await monster();
  w.playerOf(c!.s)!.mapId = 40003;
  assert.deepEqual(await gains(m), [each(2), each(2), 0], "on another map");
  w.playerOf(c!.s)!.mapId = MIODEN;

  // Ten levels above: half of what it would get alone, then its share of that.
  m = await monster();
  b!.s.char!.level = m.level + 10;
  assert.equal(killExp(m.level + 10, m), Math.round(base / 2));
  assert.deepEqual(await gains(m), [each(3), expShare(killExp(m.level + 10, m), 3), each(3)]);

  // One level up for who did not kill, with all that comes with it.
  m = await monster();
  const data = await combat.data();
  const before = { ...b!.s.char!, exp: data.expFor(2) - 1 };
  Object.assign(b!.s.char!, before);
  await settle();
  await gains(m);
  const frames = (await ask(b!.c)).map((f) => f.id);
  const now = b!.s.char!;
  assert.deepEqual(
    [now.level, now.statPoints, now.skillPoints, now.hp],
    [2, before.statPoints + 5, before.skillPoints + 1, ctx.rules.deriveStats(now).maxHp],
  );
  for (const id of [ServerMessage.UpdateExp, ServerMessage.UpdateLevel, ServerMessage.UpdateCharUi, ServerMessage.UpdateHpMp, ServerMessage.UpdateSkillBook]) {
    assert.ok(frames.includes(id), `frame ${id}`);
  }
  await ctx.saves.run(b!.id, () => {});
  assert.equal((await loadCharacter(ctx.db, b!.s.accountId, b!.id))?.level, 2);

  m = await monster();
  for (const p of [b!, c!]) place(server, p, spot.x + 200 * CELL, spot.y);
  assert.deepEqual(await gains(m), [base, 0, 0], "alone it is all");
  m = await monster();
  c!.c.close();
  for (let i = 0; i < 100 && ctx.online.get(c!.s.accountId) === c!.s; i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual((await gains(m)).slice(0, 2), [each(2), each(2)], "offline");
});

const SPOT = { x: 357 * CELL, y: 450 * CELL };
const FAR = { x: SPOT.x + 200 * CELL, y: SPOT.y };
const put = (at: { x: number; y: number }, ...who: Member[]): void => who.forEach((m) => place(server, m, at.x, at.y));

async function monsterBy(m: Member): Promise<MonsterObject> {
  const w = worldOf(server.app.ctx);
  const monster = (await w.spawnOnce(m.s, POPORI))!;
  monster.place(SPOT, w.now());
  return monster;
}

const onGround = (): GroundObject[] =>
  [...worldOf(server.app.ctx).loaded(MIODEN)!.objects.values()].filter((o): o is GroundObject => o instanceof GroundObject);

const offline = async (m: Member): Promise<void> => {
  m.c.close();
  for (let i = 0; i < 100 && server.app.ctx.online.get(m.s.accountId) === m.s; i++) await new Promise((r) => setTimeout(r, 20));
  assert.notEqual(server.app.ctx.online.get(m.s.accountId), m.s);
};

/** Whatever is queued for the character waits until the returned function is called. */
function holdSaves(m: Member): () => Promise<void> {
  const { saves } = server.app.ctx;
  let go = (): void => {};
  const gate = new Promise<void>((r) => (go = r));
  void saves.run(m.id, () => gate);
  return () => {
    go();
    return saves.run(m.id, () => {});
  };
}

test("logging in again gives no new invites", async () => {
  const [a] = await people(1);
  const asks = encodeHandshake(0, { type: HandshakeType.party, stage: HandshakeStage.ask, targetName: "Nobody" });
  const result = async (m: Member): Promise<number> =>
    decodeHandshake(new Reader((await raw(m, PartyMessage.handshake, asks)).find((f) => f.id === PartyMessage.handshake)!)).result;
  assert.deepEqual([await result(a!), await result(a!), await result(a!)], [54, 54, 54]);
  await offline(a!);
  assert.equal(await result(await enter(a!.name, a!.id)), HandshakeResult.busy);
});

test("a lost connection, a second login and the character list all bring a member back once", async () => {
  const [a, b, c] = await partyOfSize(3);
  const parties = partyOf(server.app.ctx);
  const w = worldOf(server.app.ctx);
  const once = async (who: Member, what: string): Promise<void> => {
    await settle();
    const now = [who, b!, c!];
    const { members, leaderId } = parties.of(who.s)!;
    assert.deepEqual(members.map((m) => [m.id, m.session]), now.map((m) => [m.id, m.s]), what);
    assert.equal(leaderId, a!.id);
    for (const m of now) {
      assert.deepEqual(roster(m)!.slice().sort(), now.filter((o) => o !== m).map((o) => o.name).sort(), what);
      assert.equal(m.store.party!.leaderKey, a!.id, what);
    }
    assert.equal(listed(b!, who).state, "alive", what);
    put(SPOT, ...now);
    assert.equal(parties.sharers(b!.s, MIODEN, SPOT, w.now()).length, 3, what);
  };

  await offline(a!);
  const second = await enter(a!.name, a!.id);
  await once(second, "after a lost connection");

  // The first one is still on when the next logs in.
  all = all.filter((m) => m !== second);
  const third = await enter(a!.name, a!.id);
  assert.equal(second.s.phase, "closed");
  await once(third, "after a second login");

  await ask(third.c, { id: ClientMessage.ProcessRequest, body: encodeProcessRequest(third.id, ProcessRequest.returnToCharacterSelect) });
  await settle();
  assert.equal(listed(b!, third).state, "offline");
  const again = { id: ClientMessage.SelectCharacter, body: encodeSelectCharacter(a!.name, third.s.token, 1, a!.id, server.app.ctx.enc) };
  for (const f of await ask(third.c, again, loaded())) third.store.receive(f);
  await once(third, "after the character list");
});

test("a deleted character leaves the party at once, also as its leader", async () => {
  const [a, b, c] = await partyOfSize(3);
  await offline(a!);
  const { c: conn } = await select(server, a!.name);
  await ask(conn, { id: ClientMessage.DeleteCharacter, body: encodeDeleteCharacter(0, a!.id, PASSWORD, server.app.ctx.enc) });
  conn.close();
  await settle();
  assert.deepEqual([roster(b!), roster(c!)], [[c!.name], [b!.name]]);
  assert.deepEqual([b!, c!].map((m) => m.store.party!.leaderKey), [b!.id, b!.id]);
});

test("between two maps a member stays in the party, hears it, and has no share", async () => {
  const [a, b] = await partyOfSize(2);
  const { ctx } = server.app;
  const parties = partyOf(ctx);
  const w = worldOf(ctx);
  put(SPOT, a!, b!);
  assert.ok(await w.teleport(b!.s, TWILIGHT, SPOT));
  // Other tests ticked with a later clock.
  (parties as unknown as { nextNews: number }).nextNews = 0;
  parties.tick(w.now());
  await settle();
  await raw(a!, ClientMessage.Chat, encodeChat(0, ChatType.party, "", "", "still there?", undefined, true, 180));
  await settle();
  assert.ok(said(b!).includes("still there?"));
  assert.deepEqual([listed(a!, b!).mapId, listed(a!, b!).state], [TWILIGHT, "alive"]);
  assert.equal(parties.sharers(a!.s, TWILIGHT, SPOT, w.now()).length, 1);

  for (const f of await ask(b!.c, loaded())) b!.store.receive(f);
  assert.deepEqual(roster(b!), [a!.name]);
  assert.ok(await w.teleport(b!.s, MIODEN, SPOT));
  a!.store.kick(listed(a!, b!));
  await settle();
  assert.deepEqual([a!.store.party, b!.store.party], [null, null]);
});

test("drops go by the loot rule to who shares the kill, and nobody else takes them for 30 seconds", async (t) => {
  const { ctx } = server.app;
  const w = worldOf(ctx);
  const parties = partyOf(ctx);
  customMonsters.set(POPORI, {
    ...{ templateId: POPORI, name: "Popori", level: 1, modelId: 1, hp: 10, atk: 0, def: 0, exp: 1 },
    ...{ gold: [50, 50], drops: [{ itemId: POTION, rate: 1 }], spawns: [] },
  });
  t.after(() => void (customMonsters.delete(POPORI), (parties.rng = Math.random)));
  const [a, b, c] = await partyOfSize(3);
  const other = await enter(`lxp${round}other`, await create(server, `lxp${round}other`));
  const partyId = parties.of(a!.s)!.id;

  /** Its gold and its potion. */
  const kill = async (): Promise<[GroundObject, GroundObject]> => {
    const before = new Set(onGround());
    await combatOf(ctx).killed(a!.s, await monsterBy(a!));
    const [gold, item, ...more] = onGround().filter((g) => !before.has(g));
    assert.deepEqual([gold!.itemId, gold!.count, item!.itemId, more.length], [GOLD_ITEM_ID, 50, POTION, 0]);
    return [gold!, item!];
  };
  const whose = (drops: GroundObject[]): number[][] => drops.map((g) => [g.ownerId, g.partyId]);
  const takes = async (m: Member, g: GroundObject): Promise<boolean> => {
    put(SPOT, m);
    const f = encodeMoveMoney(m.id, MoneyMove.pickUp, g.id);
    await ask(m.c, f);
    return w.object(g.id) === undefined;
  };
  const rule = async (loot: number): Promise<void> => {
    a!.store.setLoot(loot);
    await settle();
  };

  put(SPOT, a!, b!, other);
  put(FAR, c!);
  let drops = await kill();
  assert.deepEqual(whose(drops), [[a!.id, partyId], [a!.id, partyId]], "free");
  const seen = (await ask(b!.c)).filter((f) => f.id === ItemMessage.mapItemDrops).map((f) => decodeMapItem(new Reader(f)));
  assert.deepEqual(seen.map((g) => [g.ownerId, g.partyId]), [[a!.id, b!.store.party!.id], [a!.id, b!.store.party!.id]], "as the client's rule needs it");
  const money = b!.s.char!.money;
  assert.deepEqual([await takes(other, drops[0]), await takes(b!, drops[0]), b!.s.char!.money - money], [false, true, 50]);
  assert.deepEqual([await takes(other, drops[1]), await takes(c!, drops[1])], [false, true]);

  put(FAR, b!, c!);
  assert.deepEqual(whose(await kill()), [[a!.id, 0], [a!.id, 0]], "nobody near to share with");

  await rule(LootRule.random);
  put(SPOT, b!);
  const rolls = [0.99, 0];
  parties.rng = () => rolls.shift()!;
  drops = await kill();
  assert.deepEqual(whose(drops), [[b!.id, 0], [a!.id, 0]], "random, c is too far");
  assert.deepEqual([await takes(a!, drops[0]), await takes(other, drops[0]), await takes(b!, drops[0])], [false, false, true]);
  assert.equal(await takes(b!, drops[1]), false);
  (drops[1] as { droppedAt: number }).droppedAt -= 30_000;
  assert.equal(await takes(other, drops[1]), true, "after 30 seconds anybody");

  await rule(LootRule.inTurn);
  const turns = async (n: number): Promise<string[]> => {
    const out: string[] = [];
    for (let i = 0; i < n; i++) {
      const [gold, item] = whose(await kill());
      assert.deepEqual(gold, item);
      out.push(all.find((m) => m.id === gold![0])!.name.slice(-1));
    }
    return out;
  };
  assert.deepEqual(await turns(3), ["0", "1", "0"]);
  put(SPOT, c!);
  assert.deepEqual(await turns(5), ["2", "1", "0", "2", "1"], "who waited longest is next");
  b!.store.leaveParty();
  await settle();
  assert.deepEqual(await turns(3), ["0", "2", "0"]);

  // The one whose turn it would be leaves between the kill and the drops.
  const release = holdSaves(a!);
  const killing = kill();
  await new Promise((r) => setTimeout(r, 50));
  c!.store.leaveParty();
  await settle();
  void release();
  assert.deepEqual(whose(await killing), [[a!.id, 0], [a!.id, 0]]);
});

test("exp of a kill still counts for who dies, levels up or leaves before it is written", async (t) => {
  const { ctx } = server.app;
  const combat = combatOf(ctx);
  const w = worldOf(ctx);
  const [a, b] = await partyOfSize(2);
  put(SPOT, a!, b!);
  const data = await combat.data();
  const almost = (m: Member, level: number): number => {
    Object.assign(m.s.char!, { level, exp: data.expFor(level + 1) - 1, hp: 100, statPoints: 0 });
    return m.s.char!.exp;
  };

  for (const m of [a!, b!]) {
    almost(m, 1);
    const release = holdSaves(m);
    const monster = await monsterBy(a!);
    const killing = combat.killed(a!.s, monster);
    combat.setVitals(m.s, 0, 0);
    combat.die(m.s, monster.id);
    await Promise.all([release(), killing]);
    const c = m.s.char!;
    assert.deepEqual([c.level, c.statPoints, c.hp], [2, 5, 0], "levels up and stays dead");
    await ask(m.c, { id: ClientMessage.ProcessRequest, body: encodeProcessRequest(m.id, ProcessRequest.reviveOnTheSpot) });
    assert.ok(c.hp > 0 && c.state === 0, "and can revive");
  }

  // Two kills before the first is written: both at the level it had, and one level up.
  const monster = await monsterBy(a!);
  const level = monster.level + 5;
  const had = almost(b!, level);
  const release = holdSaves(b!);
  await combat.killed(a!.s, monster);
  await combat.killed(a!.s, await monsterBy(a!));
  await release();
  assert.deepEqual([b!.s.char!.exp - had, b!.s.char!.level, b!.s.char!.statPoints], [2 * expShare(killExp(level, monster), 2), level + 1, 5]);

  // Leaves while the tables are still being read.
  Object.assign(b!.s.char!, { level: 1, exp: 0 });
  const { data: real } = combat;
  t.after(() => void (combat.data = real));
  combat.data = async () => {
    await new Promise((r) => setTimeout(r, 200));
    return real.call(combat);
  };
  const last = await monsterBy(a!);
  const killing = combat.killed(a!.s, last);
  await offline(b!);
  await killing;
  assert.equal((await loadCharacter(ctx.db, b!.s.accountId, b!.id))!.exp, expShare(killExp(1, last), 2));
  assert.equal(w.object(last.id), last);
});

test("of two monsters killed by one area skill each is paid for once, whoever hits them meanwhile", async (t) => {
  const { ctx } = server.app;
  const combat = combatOf(ctx);
  const [a, b] = await people(2);
  put(SPOT, a!, b!);
  const { rng } = combat;
  t.after(() => void (combat.rng = rng));
  combat.rng = () => 0.5;
  const targets = [await monsterBy(a!), await monsterBy(a!)];
  for (const m of targets) m.hp = 1;
  const before = onGround().length;
  const GRENADE_15 = 3010;
  const blast = (m: Member): Frame => {
    Object.assign(m.s.char!, { skills: [GRENADE_15], mp: 40 });
    const position = { ...SPOT, z: 0 };
    return { id: ClientMessage.UseSkill, body: encodeAttack({ casterId: m.id, code: GRENADE_15, hp: 0, mp: 0, position, targets: targets.map((x) => ({ objectId: x.id, hp: 0, mp: 0 })) }) };
  };
  const release = holdSaves(a!);
  const first = ask(a!.c, blast(a!));
  for (let i = 0; i < 100 && !targets[0]!.dead; i++) await new Promise((r) => setTimeout(r, 10));
  await ask(b!.c, blast(b!));
  await release();
  await first;
  assert.deepEqual(targets.map((m) => m.killerId), [a!.id, a!.id]);
  assert.equal(onGround().length - before, 2, "one heap of gold each");
  assert.deepEqual([a!.s.char!.exp, b!.s.char!.exp], [2 * killExp(1, targets[0]!), 0]);
});
