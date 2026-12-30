import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { ClientMessage, ServerMessage } from "@laxelore/protocol/ids.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import {
  HandshakeResult,
  HandshakeStage,
  HandshakeType,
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
import { ChatType, encodeChat, encodeSelectCharacter } from "@laxelore/protocol/wire.js";
import { loadCharacter } from "../../src/core/characters.js";
import { combatOf } from "../../src/game/combat/index.js";
import { expShare, killExp } from "../../src/game/combat/service.js";
import { INVITE_MS, NEWS_MS, OFFLINE_KEEP_MS, SHARE_CELLS } from "../../src/game/party/data.js";
import { partyOf } from "../../src/game/party/index.js";
import { worldOf, type MonsterObject } from "../../src/game/world/index.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { CELL, MIODEN, ask, create, loaded, place, select, type Player } from "../security/player.js";

// Not literals: their types lead to the browser's, which the server's type check does not have.
const storeFile: string = "../../../client/src/panels/social/social-store.js";
const decodeFile: string = "../../../client/src/panels/social/decode.js";
const { SocialStore } = await import(storeFile);
const { decodeSocialMessage } = await import(decodeFile);

/** The part of the client's own SocialStore used here. */
interface Store {
  party: { leaderKey: number; loot: number; members: PartyMember[]; marks: Map<number, number> } | null;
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
  from.s.dropState("party.invite");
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
  a!.s.dropState("party.invite");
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
  a!.s.dropState("party.invite");
  for (const [name, why] of [["Nobody", /not online/i], [c!.name, /party/i]] as const) {
    a!.store.act("invite", name);
    await settle();
    assert.equal(a!.store.asking, null);
    assert.match(said(a!).at(-1)!, why);
  }

  // Asked by two at once: the second one hears that it is busy.
  a!.s.dropState("party.invite");
  a!.store.act("invite", d!.name);
  await settle();
  b!.store.act("invite", d!.name);
  await settle();
  assert.match(said(b!).at(-1)!, /busy/i);
  assert.equal(d!.store.prompt?.from, a!.name);

  const asks = encodeHandshake(0, { type: HandshakeType.party, stage: HandshakeStage.ask, targetName: "Nobody" });
  const results: number[] = [];
  a!.s.dropState("party.invite");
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
  const { invites } = partyOf(server.app.ctx) as unknown as { invites: Map<number, { until: number }> };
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
