import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import { FriendMessage, FriendRequest, encodeFriendList, encodeFriendUpdate, type FriendView } from "@laxelore/protocol/friends.js";
import { PartyMessage, encodeRequest } from "@laxelore/protocol/party.js";
import { ChatType, encodeChat } from "@laxelore/protocol/wire.js";
import { limitsUsed } from "../../src/core/rate.js";
import { NEWS_MS } from "../../src/game/friends/data.js";
import { friendsOf } from "../../src/game/friends/index.js";
import { characterRelations } from "../../src/game/friends/schema.js";
import { guildOf } from "../../src/game/guild/index.js";
import { worldOf } from "../../src/game/world/index.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { MIODEN, ask, create } from "../security/player.js";
import { enterSocial, gone, joinSocial, meet, said, settle, type Social } from "../social-client.js";

const decodeFile: string = "../../../client/src/panels/social/decode.js";
const { decodeSocialMessage } = await import(decodeFile);

let server: TestServer;
let round = 0;

before(async () => {
  server = await startTestServer({ guildCost: 0 });
});
after(() => server.stop());
beforeEach(() => {
  round++;
  limitsUsed.clear();
});

const name = (who: string): string => `lxf${round}${who}`;
const join = (who: string): Promise<Social> => joinSocial(server, name(who));
const rows = (id: number) => server.app.ctx.db.select().from(characterRelations).where(eq(characterRelations.characterId, id));
let clock = 0;
async function news(...all: Social[]): Promise<void> {
  clock = Math.max(clock, worldOf(server.app.ctx).now()) + NEWS_MS * 2;
  friendsOf(server.app.ctx).tick(clock);
  await settle(...all);
}

test("the list and a change come out of the client's decoder as they went in", () => {
  const f = (key: number, mapId: number): FriendView => ({ key, name: `라크${key}`, level: 12, classId: 9, mapId, status: "away" });
  const [friends, blocked] = [[f(5, MIODEN), f(6, 0)], [f(7, 0)]];
  const body = encodeFriendList(1, friends, blocked);
  assert.equal(body.length, 1528 - 4);
  assert.deepEqual(decodeSocialMessage({ id: FriendMessage.list, body }), { t: "friendList", friends, blocked });
  const many = Array.from({ length: 30 }, (_, i) => f(i + 1, 1));
  const full = decodeSocialMessage({ id: FriendMessage.list, body: encodeFriendList(1, many, many) });
  assert.deepEqual([full.friends.length, full.blocked.length], [25, 25]);
  for (const change of ["blocked", "unblocked", "added", "updated", "removed"] as const) {
    const got = decodeSocialMessage({ id: FriendMessage.update, body: encodeFriendUpdate(1, change, friends[0]!) });
    assert.deepEqual(got, { t: "friend", change, friend: friends[0] });
  }
});

test("a friend is added by name in any case, on- or offline, kept over a login, and removed", async () => {
  const [a, b] = [await join("a"), await join("b")];
  const offId = await create(server, name("off"));
  a.store.act("friend", b.name.toUpperCase());
  a.store.act("friend", name("off"));
  await settle(a, b);
  assert.deepEqual(a.store.friends.map((f) => [f.key, f.mapId]), [[b.id, MIODEN], [offId, 0]]);
  assert.equal(b.store.friends.length, 0, "one way");

  b.store.setStatus("busy");
  await settle(b);
  await news(a);
  assert.equal(a.store.friends[0]!.status, "busy");

  await gone(b);
  await news(a);
  assert.equal(a.store.friends[0]!.mapId, 0);
  const again = await enterSocial(server, b.name, b.id);
  await news(a);
  assert.equal(a.store.friends[0]!.mapId, MIODEN);
  assert.match(said(a).at(-1)!, /online/i);

  await gone(a);
  const back = await enterSocial(server, a.name, a.id);
  assert.deepEqual(back.store.friends.map((f) => f.key), [b.id, offId]);
  back.store.removeFriend(back.store.friends[0]!);
  await settle(back);
  assert.deepEqual(back.store.friends.map((f) => f.key), [offId]);
  assert.deepEqual((await rows(a.id)).map((r) => r.otherId), [offId]);
  for (const m of [again, back]) m.c.close();
});

test("self, twice, unknown, too long, a full list and too many requests are refused", async () => {
  const [a, b] = [await join("a"), await join("b")];
  const request = async (subtype: number, args: object) => {
    const out = await ask(a.c, { id: PartyMessage.request, body: encodeRequest(0, subtype, args) });
    return out.map((f) => decodeSocialMessage(f)).filter((e) => e?.t === "request" || e?.t === "friend").map((e) => (e.t === "request" ? e.q.result : e.change));
  };
  const add = (nameB: string) => request(FriendRequest.friendAdd, { nameB });
  assert.deepEqual(await add(b.name), ["added"]);
  for (const bad of [b.name, a.name, "Nobody", "", "x".repeat(25), "' or 1=1"]) {
    limitsUsed.clear();
    assert.deepEqual(await add(bad), [1], bad);
  }
  assert.deepEqual(await request(FriendRequest.friendRemove, { keyB: a.id }), [1]);
  assert.deepEqual(await request(FriendRequest.blockRemove, { keyB: b.id }), [1], "a friend is not unblocked");
  assert.deepEqual(await request(FriendRequest.friendStatus, { arg: 999 }), []);

  limitsUsed.clear();
  const spam = [];
  for (let i = 0; i < 7; i++) spam.push(...(await add(i % 2 ? "Nobody" : name("none"))));
  assert.ok(spam.every((r) => r === 1));
  assert.deepEqual(await add(name("late")), [1]);
  assert.equal((await rows(a.id)).length, 1);

  const relations = [];
  for (let i = 0; i < 24; i++) relations.push({ characterId: a.id, otherId: await create(server, `${name("m")}${i}`), kind: 1 });
  await server.app.ctx.db.insert(characterRelations).values(relations);
  await gone(a);
  Object.assign(a, await enterSocial(server, a.name, a.id));
  assert.equal(a.store.friends.length, 25);
  await create(server, name("over"));
  limitsUsed.clear();
  assert.deepEqual(await add(name("over")), [1]);
  for (const m of [a, b]) m.c.close();
});

test("blocking hides, and stops whispers and invites to the party, the guild and a trade, one way", async () => {
  const [a, b] = [await join("a"), await join("b")];
  a.store.act("friend", b.name);
  b.store.act("friend", a.name);
  await settle(a, b);
  b.store.act("block", a.name);
  await settle(b);
  assert.deepEqual([b.store.friends.length, b.store.blocked.map((f) => f.key)], [0, [a.id]], "a friend becomes blocked");
  assert.deepEqual((await rows(b.id)).map((r) => r.kind), [2]);
  await news(a, b);
  assert.equal(a.store.friends[0]!.mapId, 0, "offline to whom it blocked");

  const whisper = (from: Social, to: Social, text: string) =>
    ask(from.c, { id: ClientMessage.Chat, body: encodeChat(from.id, ChatType.whisper, from.name, to.name, text) });
  for (const f of await whisper(a, b, "hey you")) a.store.receive(f);
  await settle(a, b);
  assert.match(said(a).at(-1)!, /not online/i);
  assert.ok(!said(b).some((l) => l.includes("hey you")));
  await whisper(b, a, "other way");
  await settle(a);
  assert.ok(said(a).some((l) => l.includes("other way")));

  await meet(a, b);
  for (const kind of ["invite", "trade"] as const) {
    a.store.act(kind, b.name);
    await settle(a, b);
    assert.equal(b.store.prompt, null, kind);
  }
  assert.match(said(a).at(-1)!, /not near/i);
  const guild = guildOf(server.app.ctx);
  await guild.request(a.s, { op: "found", text: `Guild${round}` });
  assert.ok(guild.of(a.id));
  assert.match((await guild.command(a.s, `.ginvite ${b.name}`))!, /not online/i);

  b.store.unblock(b.store.blocked[0]!);
  await settle(b);
  await news(a);
  assert.equal(a.store.friends[0]!.mapId, MIODEN);
  limitsUsed.clear();
  a.store.act("invite", b.name);
  await settle(a, b);
  assert.equal(b.store.prompt?.from, a.name);
  for (const m of [a, b]) m.c.close();
});
