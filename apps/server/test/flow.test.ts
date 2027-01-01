import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { LoginConnection } from "@laxelore/protocol/login-connection.js";
import { GameConnection } from "@laxelore/protocol/game-connection.js";
import { ServerError } from "@laxelore/protocol/errors.js";
import { FrameDecoder, encodeFrame, type Frame } from "@laxelore/protocol/framing.js";
import { ClientMessage, ServerMessage } from "@laxelore/protocol/ids.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { defaultCodec } from "@laxelore/protocol/text-codec.js";
import { decodeDeleteCharacter, encodeDeleteCharacter, encodeGameServerLogin, type NewCharacter } from "@laxelore/protocol/wire.js";
import { eq } from "drizzle-orm";
import { ACCOUNT, PASSWORD, RawClient, startTestServer, whileFailing, type TestServer } from "./helpers.js";
import { characters, classTemplates } from "../src/core/schema.js";
import { PER_ACCOUNT, PER_IP, countFailure, lockedOut } from "../src/core/login-throttle.js";
import { seedAccount } from "../src/db/seed-data.js";
import { characterQuests } from "../src/game/npc/schema.js";

let server: TestServer;

before(async () => {
  server = await startTestServer();
});

after(async () => {
  await server.stop();
});

const fighter = (name: string, stats = { strength: 16, condition: 14, agility: 10, intelligence: 7, wisdom: 8 }): NewCharacter => ({
  name,
  tribe: 1,
  classId: 1,
  stats,
  gender: 1,
  face: 1,
  hairStyle: 1,
  hairColor: 1,
  eye: 1,
  bodySize: 2,
});

async function logIn(account = ACCOUNT, password = PASSWORD): Promise<{ token: number }> {
  const login = new LoginConnection({ url: `${server.base}/login`, pingIntervalMs: 0 });
  try {
    await login.connect();
    const token = await login.logIn(account, password);
    const list = await login.worldList();
    assert.equal(list.channels.length, 1);
    return { token };
  } finally {
    login.close();
  }
}

const codeOf = async (p: Promise<unknown>): Promise<number> => {
  try {
    await p;
    return 0;
  } catch (e) {
    assert.ok(e instanceof ServerError, String(e));
    return e.code;
  }
};

async function listWith(token: number): Promise<number> {
  const game = new GameConnection({ url: `${server.base}/game`, account: ACCOUNT, token, pingIntervalMs: 0 });
  try {
    return await codeOf(game.connect());
  } finally {
    game.close();
  }
}

test("login rejects a wrong account and password", async () => {
  assert.equal(await codeOf(logIn("nobody", "x")), 1);
  assert.equal(await codeOf(logIn(ACCOUNT, "wrong")), 2);
});

test("login → list → create → enter → back → quit", async () => {
  const { token } = await logIn();
  const game = new GameConnection({ url: `${server.base}/game`, account: ACCOUNT, token, pingIntervalMs: 0 });
  try {
    assert.deepEqual(await game.connect(), []);

    assert.equal(await codeOf(game.createCharacter(fighter(""))), 22);
    assert.equal(await codeOf(game.createCharacter(fighter("abcdefghijklmnopqr"))), 27);
    assert.equal(await codeOf(game.createCharacter(fighter("bad name"))), 21);
    assert.equal(await codeOf(game.createCharacter(fighter("Cheater", { strength: 30, condition: 14, agility: 10, intelligence: 7, wisdom: 8 }))), 624);

    const hero = await game.createCharacter(fighter("Hero"));
    assert.equal(hero.slot, 1);
    assert.equal(await codeOf(game.createCharacter(fighter("hero"))), 625);
    for (const n of ["Second", "Third", "Fourth", "Fifth"]) await game.createCharacter(fighter(n));
    assert.equal(await codeOf(game.createCharacter(fighter("Sixth"))), 626);

    const fifth = game.characters.find((c) => c.name === "Fifth")!;
    await game.deleteCharacter(fifth.charId, PASSWORD);
    const again = await game.requestCharacters();
    assert.deepEqual(
      again.map((c) => c.name),
      ["Hero", "Second", "Third", "Fourth"],
    );
    const listed = again.find((c) => c.name === "Hero")!;
    assert.equal(listed.level, 1);
    assert.equal(listed.equipment[2], 1112000);

    const at = await game.enterWorld(listed.charId);
    assert.equal(at.mapId, 40006);
    let inventorySize = -1;
    game.on("inventory", ((inv: { items: unknown[] }) => (inventorySize = inv.items.filter(Boolean).length)) as never);
    const me = await game.mapLoaded();
    assert.ok(me);
    assert.equal(me.name, "Hero");
    assert.equal(me.charId, listed.charId);
    assert.equal(me.stats.maxHp, 188);
    assert.equal(me.stats.hp, 188);
    assert.equal(me.equipment[2]?.itemId, 1112000);
    assert.equal(game.phase, "inWorld");
    assert.equal(inventorySize, 2);
    assert.ok((await game.ping()) >= 0);
    assert.equal(game.openText, true);
    assert.equal(game.chatChars, 180);

    const back = await game.leaveWorld();
    assert.equal(back.length, 4);
    await game.enterWorld(listed.charId);
    await game.mapLoaded();

    game.quit();
    await new Promise((r) => setTimeout(r, 200));
    const [saved] = await server.app.ctx.db.select().from(characters).where(eq(characters.id, listed.charId));
    assert.ok(saved?.lastSeenAt, "saved on quit");
    assert.equal(server.app.ctx.online.size, 0);
  } finally {
    game.close();
  }
  assert.equal(await listWith(token), 1, "the token ends with the quit");
});

test("a new character starts with its first quest, or is not made at all", async (t) => {
  const { db } = server.app.ctx;
  await seedAccount(db, "starter", PASSWORD);
  const { token } = await logIn("starter");
  const game = new GameConnection({ url: `${server.base}/game`, account: "starter", token, pingIntervalMs: 0 });
  const questsOf = (id: number) => db.select().from(characterQuests).where(eq(characterQuests.characterId, id));
  try {
    await game.connect();
    t.mock.method(console, "error", () => {});
    await whileFailing(db, "insert", "character_quests", async () => {
      assert.equal(await codeOf(game.createCharacter(fighter("Halfway"))), 624);
    });
    assert.deepEqual(await db.select().from(characters).where(eq(characters.name, "Halfway")), []);

    const templates = await db.select().from(classTemplates);
    // The Mechanician has no quest of its own: the first one open to all.
    for (const [classId, quest] of [[1, 10010], [7, 10040], [2, 10060]] as const) {
      const { tribe, stats } = templates.find((c) => c.classId === classId)!;
      const [strength = 0, condition = 0, agility = 0, intelligence = 0, wisdom = 0] = stats;
      const made = await game.createCharacter({ ...fighter(`Starter${classId}`, { strength: strength + 5, condition, agility, intelligence, wisdom }), tribe, classId });
      assert.deepEqual(await questsOf(made.charId), [{ characterId: made.charId, questId: quest, state: 1, progress: [0, 0, 0, 0] }]);
    }

    const books: number[][] = [];
    game.on("unhandled", ((f: Frame) => {
      // The quest book: 25 places of 45 bytes, the quest's id first.
      if (f.id === 34030) books.push(Array.from({ length: 25 }, (_, i) => new Reader(f).u32(20 + i * 45)).filter(Boolean));
    }) as never);
    await game.enterWorld(game.characters.find((c) => c.name === "Starter1")!.charId);
    await game.mapLoaded();
    await game.ping();
    assert.ok(books.length > 0);
    for (const b of books) assert.deepEqual(b, [10010], "the client lists it on the first entry");
  } finally {
    game.close();
  }
});

test("a dropped connection keeps its token", async () => {
  const { token } = await logIn();
  assert.equal(await listWith(token), 0);
  assert.equal(await listWith(token), 0);
});

test("an invalid token does not open the list", async () => {
  const game = new GameConnection({ url: `${server.base}/game`, account: ACCOUNT, token: 12345, pingIntervalMs: 0 });
  try {
    assert.equal(await codeOf(game.connect()), 1);
  } finally {
    game.close();
  }
});

test("wrong passwords lock the account, also for guesses sent at once; good logins do not count", async () => {
  await seedAccount(server.app.ctx.db, "locked", PASSWORD);
  for (let i = 0; i < PER_ACCOUNT.failures + 1; i++) assert.equal(await codeOf(logIn("locked")), 0);
  const codes = await Promise.all(Array.from({ length: PER_ACCOUNT.failures + 3 }, () => codeOf(logIn("locked", "wrong"))));
  assert.equal(codes.filter((c) => c === 2).length, PER_ACCOUNT.failures);
  assert.equal(codes.filter((c) => c === 5).length, 3);
  assert.equal(await codeOf(logIn("LOCKED")), 5, "the right password waits too");
  assert.equal(await codeOf(logIn()), 0, "other accounts do not");
});

test("the delete message carries the password after its old fields", () => {
  const roundTrip = (password: string) => {
    const body = encodeDeleteCharacter(7, 1234, password, defaultCodec);
    const [f] = new FrameDecoder().push(encodeFrame(ClientMessage.DeleteCharacter, body));
    assert.equal(f!.id, 34005);
    const r = new Reader(f!);
    assert.deepEqual([r.size, r.u32(4), r.u32(8), r.u32(20)], [40, 40, 7, 1234]);
    return decodeDeleteCharacter(r);
  };
  assert.deepEqual(roundTrip(PASSWORD), { charId: 1234, password: PASSWORD });
  assert.deepEqual(roundTrip("비밀번호1"), { charId: 1234, password: "비밀번호1" });
  assert.deepEqual([...defaultCodec.encode("비")], [0xba, 0xf1], "EUC-KR");
});

test("deleting a character needs the account password and counts wrong ones as failed logins", async () => {
  await seedAccount(server.app.ctx.db, "deleter", PASSWORD);
  const { token } = await logIn("deleter");
  const game = new GameConnection({ url: `${server.base}/game`, account: "deleter", token, pingIntervalMs: 0 });
  const exists = async (id: number) => (await server.app.ctx.db.select().from(characters).where(eq(characters.id, id))).length === 1;
  let charId = 0;
  try {
    await game.connect();
    const [kept, gone] = [await game.createCharacter(fighter("Kept")), await game.createCharacter(fighter("Gone"))];
    charId = kept.charId;
    assert.equal(await codeOf(game.deleteCharacter(gone.charId, "wrong")), 2);
    assert.equal(await codeOf(game.deleteCharacter(gone.charId, "")), 2);
    assert.equal(await exists(gone.charId), true);
    assert.equal(await codeOf(game.deleteCharacter(gone.charId, PASSWORD)), 0);
    assert.equal(await exists(gone.charId), false);
    assert.equal(await codeOf(game.deleteCharacter(gone.charId, PASSWORD)), 1, "already gone");
  } finally {
    game.close();
  }

  const old = await RawClient.open(`${server.base}/game`);
  const answer = async (): Promise<Reader> => {
    for (;;) {
      const f = await old.next();
      if (f.id === ServerMessage.DeleteCharacter) return new Reader(f);
    }
  };
  try {
    old.send(ClientMessage.GameServerLogin, encodeGameServerLogin(token));
    old.send(ClientMessage.DeleteCharacter, encodeDeleteCharacter(0, charId, "", defaultCodec).slice(0, 20));
    const refused = await answer();
    assert.deepEqual([refused.u32(16), refused.u32(20)], [2, charId], "a message without the password field is refused");
    for (let i = 3; i < PER_ACCOUNT.failures; i++) {
      old.send(ClientMessage.DeleteCharacter, encodeDeleteCharacter(0, charId, "wrong", defaultCodec));
      assert.equal((await answer()).u32(16), 2);
    }
    old.send(ClientMessage.DeleteCharacter, encodeDeleteCharacter(0, charId, PASSWORD, defaultCodec));
    assert.equal((await answer()).u32(16), 5, "the right password waits too");
  } finally {
    old.close();
  }
  assert.equal(await exists(charId), true);
  assert.equal(await codeOf(logIn("deleter")), 5, "logins share the lock");
});

test("login locks double up to their limit, then are forgotten", () => {
  const fail = (key: string, limit: typeof PER_IP, times: number, now: number) => {
    for (let i = 0; i < times; i++) countFailure(key, limit, now);
  };
  const locks = (key: string, from: number, ms: number) => {
    assert.equal(lockedOut(key, from + ms - 1), true, `${key} ${ms}`);
    assert.equal(lockedOut(key, from + ms), false, `${key} ${ms}`);
  };
  let now = Date.now();
  fail("a", PER_ACCOUNT, PER_ACCOUNT.failures - 1, now);
  assert.equal(lockedOut("a", now), false);
  for (const ms of [5_000, 10_000, 20_000, 30_000, 30_000]) {
    fail("a", PER_ACCOUNT, 1, now);
    locks("a", now, ms);
    now += ms;
  }
  now += 10 * 60_000 + 1;
  fail("a", PER_ACCOUNT, 1, now);
  assert.equal(lockedOut("a", now), false);

  // Good logins that overlap leave nothing behind either.
  for (let i = 0; i < PER_IP.failures; i++) {
    const [first, second] = [countFailure("b", PER_IP, now), countFailure("b", PER_IP, now)];
    first();
    second();
  }
  fail("b", PER_IP, PER_IP.failures - 1, now);
  assert.equal(lockedOut("b", now), false);
  fail("b", PER_IP, 1, now);
  locks("b", now, 5_000);
  fail("b", PER_IP, 10, now);
  locks("b", now, 60_000);
});
