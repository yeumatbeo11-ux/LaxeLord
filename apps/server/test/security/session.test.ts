import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import { ClientMessage, ServerMessage } from "@laxelore/protocol/ids.js";
import { MoneyMove, encodeMoveMoney, encodeStatPoint } from "@laxelore/protocol/item-codec.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { encodeDeleteCharacter, encodeGameServerLogin, encodeLogin, encodeSelectCharacter } from "@laxelore/protocol/wire.js";
import { ACCOUNT, PASSWORD, RawClient, startTestServer, type TestServer } from "../helpers.js";
import { PER_IP } from "../../src/core/login-throttle.js";
import { characters } from "../../src/core/schema.js";
import { POTION, ask, create, join, loaded, select, state } from "./player.js";

let server: TestServer;

before(async () => {
  server = await startTestServer();
  // For the malformed messages; what the limits do is in core/limits.test.ts.
  server.app.ctx.config.maxBadFrames = Infinity;
});

after(() => server.stop());

const exists = async (id: number): Promise<boolean> =>
  (await server.app.ctx.db.select().from(characters).where(eq(characters.id, id))).length === 1;
const remove = (id: number, password: string): Frame => ({
  id: ClientMessage.DeleteCharacter,
  body: encodeDeleteCharacter(0, id, password, server.app.ctx.enc),
});

async function closed(c: RawClient): Promise<number> {
  for (const end = Date.now() + 3000; !c.closed && Date.now() < end; ) await new Promise((r) => setTimeout(r, 10));
  assert.ok(c.closed, "the connection was closed");
  return c.closeCode;
}

test("another account's character can be neither deleted nor played, also with a right password", async () => {
  const id = await create(server, "secmine", { money: 5 });
  const thief = await select(server, "secthief");
  const [answer] = await ask(thief.c, remove(id, PASSWORD));
  assert.deepEqual([answer!.id, new Reader(answer!).u32(16)], [ServerMessage.DeleteCharacter, 1]);
  assert.equal(await exists(id), true);

  const body = encodeSelectCharacter("secmine", thief.token, 1, id, server.app.ctx.enc);
  const out = await ask(thief.c, { id: ClientMessage.SelectCharacter, body }, loaded());
  assert.deepEqual(out.map((f) => f.id), [ServerMessage.Logout]);
  const s = server.app.ctx.online.get(thief.accountId)!;
  assert.deepEqual([s.phase, s.char], ["select", undefined]);
  thief.c.close();
});

test("without a login nothing is deleted, played or answered", async () => {
  const id = await create(server, "secnologin");
  const c = await RawClient.open(`${server.base}/game`);
  await c.next();
  const play = { id: ClientMessage.SelectCharacter, body: encodeSelectCharacter("secnologin", 0, 1, id, server.app.ctx.enc) };
  assert.deepEqual(await ask(c, remove(id, PASSWORD), play, loaded(), encodeMoveMoney(id, MoneyMove.storage, -100)), []);
  assert.equal(await exists(id), true);
  assert.equal([...server.app.ctx.online.values()].some((s) => s.char?.id === id), false);
  c.close();
});

test("in the world: empty, short and all-ones messages change nothing and end nothing", async (t) => {
  const error = t.mock.method(console, "error", () => {});
  const p = await join(server, "secfuzz", { money: 500, statPoints: 5, bag: [[POTION, 3]] });
  const was = await state(server, p);
  const ids = [
    3200, 3202, 3205, 33600, 33603, 34003, 34005, 34015, 34017, 34019, 34020, 34027, 34033, 34034, 34035, 34036, 34044, 34045, 34057, 34065, 34066,
    34075, 48120, 48191, 48270, 48271, 0, 0xffffffff,
  ];
  const bodies = [new Uint8Array(), new Uint8Array(3), new Uint8Array(14), new Uint8Array(20), new Uint8Array(1000).fill(0xff)];
  for (const id of ids) {
    await ask(p.c, ...bodies.map((body) => ({ id, body })));
    assert.deepEqual(await state(server, p), was, `message ${id}`);
  }
  const { mapId, x, y, hp } = p.s.char!;
  assert.deepEqual([mapId, x, y, hp, p.s.phase], [was.row.mapId, 357 * 25, 450 * 25, 188, "world"]);
  // Reading past the end is the only thing that may go wrong; anything else is a handler that trusted the message.
  const causes = error.mock.calls.map((call) => call.arguments.at(-1) as unknown);
  assert.ok(causes.length > 0);
  assert.deepEqual(causes.filter((e) => !(e instanceof RangeError)), []);
  p.c.close();
});

test("impossible and oversized frames end the connection; the character is saved as it was", async (t) => {
  t.mock.method(console, "warn", () => {});
  const p = await join(server, "secframe", { money: 500, statPoints: 5 });
  const was = await state(server, p);
  const broken: [string, Uint8Array, number][] = [
    ["length 0", Uint8Array.of(0, 0, 0, 1, 2, 3), 1003],
    ["length 3", Uint8Array.of(3, 0, 0), 1003],
    ["length 65535", Uint8Array.of(255, 255, 0), 1003],
    ["over 1 MB", new Uint8Array((1 << 20) + 1), 1009],
  ];
  for (const [what, bytes, code] of broken.slice(1)) {
    const c = await RawClient.open(`${server.base}/login`);
    c.sendBytes(bytes);
    assert.equal(await closed(c), code, what);
  }
  p.c.sendBytes(broken[0]![1]);
  // Comes after the broken one, so it must not be handled any more.
  p.c.send(34027, encodeStatPoint(p.id, p.id, 1, 5).body);
  assert.equal(await closed(p.c), 1003);
  await p.s.conn.idle();
  assert.equal(server.app.ctx.online.has(p.s.accountId), false);
  assert.deepEqual(await state(server, p), was);

  const alive = await fetch(server.base.replace("ws", "http") + "/health");
  assert.equal(alive.status, 200);
});

// A token is 32 bits and any live one opens its account.
test("guessing login tokens is stopped", async () => {
  const { token, c: mine } = await select(server, "sectoken");
  const c = await RawClient.open(`${server.base}/game`);
  const login = (t: number): Frame => ({ id: ClientMessage.GameServerLogin, body: encodeGameServerLogin(t) });
  try {
    const guesses = Array.from({ length: 200 }, (_, i) => login(((token + 1 + i) % 0xfffffffe) + 1));
    await ask(c, ...guesses).catch(() => {});
    const out = c.closed ? [] : await ask(c, login(token));
    assert.ok(!out.some((f) => f.id === ServerMessage.InitCharList && new Reader(f).u32(16) === 0), "still let in after 200 wrong tokens");
    const [list] = await ask(mine, login(token));
    assert.deepEqual([list!.id, new Reader(list!).u32(16)], [ServerMessage.InitCharList, 0], "a session keeps its own token");
  } finally {
    mine.close();
    c.close();
  }
});

// Last: from here on this address is locked out.
test("one address guessing over many accounts is locked out of all of them", async () => {
  const guess = async (name: string, password: string): Promise<[number, number]> => {
    const c = await RawClient.open(`${server.base}/login`);
    await c.next();
    c.send(ClientMessage.LogIn, encodeLogin(name, password, server.app.ctx.enc));
    const r = new Reader(await c.next());
    c.close();
    return [r.u16(4), r.u32(6)];
  };
  const names = Array.from({ length: PER_IP.failures + 5 }, (_, i) => `secguess${i}`);
  const answers = await Promise.all(names.map((n) => guess(n, "wrong")));
  assert.equal(answers.filter(([code]) => code === 5).length, 5, "the rest is not even checked");
  const [code, token] = await guess(ACCOUNT, PASSWORD);
  assert.deepEqual([code, token], [5, 0], "the right password waits too");
});
