import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { ClientMessage, ServerMessage } from "@laxelore/protocol/ids.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { Reader } from "@laxelore/protocol/reader.js";
import {
  ChatType,
  decodeAnnounce,
  decodeChat,
  encodeChat,
  encodeGameServerLogin,
  encodeLogin,
  encodeSelectCharacter,
  encodeWarp,
  type Chat,
} from "@laxelore/protocol/wire.js";
import { insertCharacter } from "../../src/core/characters.js";
import { seedAccount } from "../../src/db/seed-data.js";
import { GLOBAL, LOCAL } from "../../src/game/chat/service.js";
import { worldOf } from "../../src/game/world/index.js";
import { PASSWORD, RawClient, startTestServer, type TestServer } from "../helpers.js";

const MIODEN = 40006;
const CELL = 25;
const TOO_FAST = "You are writing too fast. Please wait a moment.";

let server: TestServer;
let speaker: RawClient;
let near: RawClient;
let far: RawClient;
const ids: number[] = [];

before(async () => {
  server = await startTestServer();
  // Names of 19 bytes at most; the second one is Korean, so whispers to it need the EUC-KR name field.
  speaker = await enter("lxchat1", "Lxspeaker", 357);
  near = await enter("lxchat2", "라크세로어", 360);
  far = await enter("lxchat3", "Lxfar", 250);
  const w = worldOf(server.app.ctx);
  const end = Date.now() + 5000;
  const met = (): boolean => [...w.viewers.values()].some((v) => v.player.id === ids[1] && v.known.has(ids[0]!));
  while (w.viewers.size < 3 || !met()) {
    if (Date.now() > end) throw new Error("the players do not see each other");
    await new Promise((r) => setTimeout(r, 20));
  }
});

after(() => server.stop());

beforeEach(() => {
  for (const s of server.app.ctx.online.values()) for (const key of ["chat.local", "chat.global"]) s.dropState(key);
});

async function enter(account: string, name: string, x: number): Promise<RawClient> {
  const { db, enc } = server.app.ctx;
  const accountId = await seedAccount(db, account, PASSWORD);
  const look = { tribe: 1, classId: 1, gender: 1, face: 1, hairStyle: 1, hairColor: 1, eye: 1, bodySize: 2 };
  const stats = { strength: 16, condition: 14, agility: 10, intelligence: 7, wisdom: 8, hp: 188, mp: 46 };
  const { id } = await insertCharacter(db, { accountId, slot: 1, name, ...look, ...stats, mapId: MIODEN, x: x * CELL, y: 450 * CELL }, []);
  ids.push(id);
  const login = await RawClient.open(`${server.base}/login`);
  await login.next();
  login.send(ClientMessage.LogIn, encodeLogin(account, PASSWORD, enc));
  const token = new Reader(await login.next()).u32(6);
  login.close();
  const game = await RawClient.open(`${server.base}/game`);
  await game.next();
  game.send(ClientMessage.GameServerLogin, encodeGameServerLogin(token));
  await game.next();
  game.send(ClientMessage.SelectCharacter, encodeSelectCharacter(account, token, 1, id, enc));
  await game.next();
  game.send(ClientMessage.Warp, encodeWarp({ charId: id, serial: 0, tileX: 0, tileY: 0, type: 2, mapId: 0 }));
  await notice(game);
  return game;
}

async function find(c: RawClient, id: number): Promise<Reader> {
  for (;;) {
    const f = await c.next();
    if (f.id === id) return new Reader(f);
  }
}
const heard = async (c: RawClient): Promise<Chat> => decodeChat(await find(c, ServerMessage.Chat));
const notice = async (c: RawClient): Promise<string> => decodeAnnounce(await find(c, ServerMessage.Announce)).text;

/** Name and id are made up on purpose: the server has to put its own. */
const say = (c: RawClient, type: number, text: string, target = ""): void =>
  c.send(ClientMessage.Chat, encodeChat(999, type, "Impostor", target, text, undefined, true, 180));

test("encode and decode agree on every field, in ASCII, Korean and long text", () => {
  const trip = (sender: string, target: string, text: string, open: boolean): Frame => {
    const f = { id: ClientMessage.Chat, body: encodeChat(7, ChatType.whisper, sender, target, text, undefined, open, 180) };
    assert.deepEqual(decodeChat(new Reader(f)), { objectId: 7, type: ChatType.whisper, sender, target, text });
    return f;
  };
  assert.equal(trip("Lxspeaker", "Lxfar", "hello", false).body.length, 144);
  assert.equal(trip("라크세로어라크세", "가나다라마바사아자", "안녕하세요", false).body.length, 144);
  trip("라크세로어라크세", "가나다라마바사아자", "안녕하세요 \u{1F600} xin chào", true);
  trip("a".repeat(19), "b".repeat(19), "한".repeat(180), true);
  trip("a", "b", "x".repeat(180), true);
});

test("names and text beyond their fields are cut at a whole character, never into the next field", () => {
  const body = encodeChat(7, ChatType.normal, "가".repeat(30), "나".repeat(30), "다".repeat(60));
  const c = decodeChat(new Reader({ id: ClientMessage.Chat, body }));
  assert.deepEqual([c.sender, c.target, c.text], ["가".repeat(9), "나".repeat(9), "다".repeat(31)]);
});

test("normal chat reaches the speaker and who is near; shout and trade reach everybody", async () => {
  say(speaker, ChatType.normal, "안녕 near");
  say(speaker, ChatType.shout, "to all");
  say(speaker, ChatType.trade, "selling");
  const line = (type: number, text: string): Chat => ({ objectId: ids[0]!, type, sender: "Lxspeaker", target: "", text });
  for (const c of [speaker, near]) assert.deepEqual(await heard(c), line(ChatType.normal, "안녕 near"));
  // The first thing the far one hears is the shout: the line before it did not come.
  for (const c of [speaker, near, far]) {
    assert.deepEqual(await heard(c), line(ChatType.shout, "to all"));
    assert.deepEqual(await heard(c), line(ChatType.trade, "selling"));
  }
});

test("a whisper goes to its target and back to the sender, in any letter case, and to nobody else", async () => {
  say(speaker, ChatType.whisper, "psst", "lxFAR");
  say(speaker, ChatType.whisper, "둘째", "라크세로어");
  const whisper = (target: string, text: string): Chat => ({ objectId: ids[0]!, type: ChatType.whisper, sender: "Lxspeaker", target, text });
  assert.deepEqual(await heard(far), whisper("Lxfar", "psst"));
  assert.deepEqual(await heard(near), whisper("라크세로어", "둘째"));
  assert.deepEqual(await heard(speaker), whisper("Lxfar", "psst"));
  assert.deepEqual(await heard(speaker), whisper("라크세로어", "둘째"));
});

test("a whisper to nobody, party, guild and unknown commands are answered, not relayed", async () => {
  say(speaker, ChatType.whisper, "hi", "Nobody");
  assert.equal(await notice(speaker), "Nobody is not online.");
  say(speaker, ChatType.party, "hi");
  assert.equal(await notice(speaker), "You are in no party.");
  say(speaker, ChatType.guild, "hi");
  assert.equal(await notice(speaker), "You are in no guild.");
  say(speaker, ChatType.normal, ".ginvite Lxfar");
  assert.equal(await notice(speaker), "You cannot do that now.");
  say(speaker, ChatType.normal, "...");
  assert.equal((await heard(near)).text, "...");
  assert.equal((await heard(speaker)).text, "...");
});

test("too many messages are refused, shout and trade sooner than the rest", async () => {
  for (let i = 0; i <= LOCAL.burst; i++) say(speaker, ChatType.normal, `n${i}`);
  assert.equal(await notice(speaker), TOO_FAST);
  for (let i = 0; i <= GLOBAL.burst; i++) say(speaker, i % 2 ? ChatType.trade : ChatType.shout, `g${i}`);
  assert.equal(await notice(speaker), TOO_FAST);
  for (let i = 0; i < LOCAL.burst; i++) assert.equal((await heard(near)).text, `n${i}`);
  for (let i = 0; i < GLOBAL.burst; i++) for (const c of [near, far]) assert.equal((await heard(c)).text, `g${i}`);
  // The limit is each connection's own.
  say(far, ChatType.shout, "mine");
  for (const c of [near, far, speaker]) assert.equal((await heard(c)).text, "mine");
});

test("broken, oversized and empty messages are dropped and the session goes on", async () => {
  const send = (body: Uint8Array): void => speaker.send(ClientMessage.Chat, body);
  const good = encodeChat(0, ChatType.normal, "", "", "x", undefined, true, 180);
  send(new Uint8Array(0));
  send(good.subarray(0, 100));
  send(encodeChat(0, ChatType.normal, "", "", "y".repeat(5000), undefined, true, 5000));
  send(encodeChat(0, ChatType.normal, "", "", "z".repeat(181), undefined, true, 181));
  say(speaker, 77, "no such channel");
  say(speaker, ChatType.normal, "\u0001\n \u202E");
  say(speaker, ChatType.normal, "a\u0007b\nc\u202Ed");
  assert.equal((await heard(near)).text, "abcd");
  assert.equal((await heard(speaker)).text, "abcd");
});
