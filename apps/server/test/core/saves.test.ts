import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { LoginConnection } from "@laxelore/protocol/login-connection.js";
import { GameConnection } from "@laxelore/protocol/game-connection.js";
import { ACCOUNT, PASSWORD, startTestServer, type TestServer } from "../helpers.js";
import type { Db } from "../../src/db/client.js";
import { CharacterSaves } from "../../src/core/saves.js";
import { characters } from "../../src/core/schema.js";
import type { CharacterRow, GameSession } from "../../src/core/session.js";
import { combatOf } from "../../src/game/combat/service.js";
import { worldOf } from "../../src/game/world/index.js";

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Stands in for the DB: each write waits until the test finishes it. */
function heldDb() {
  const writes: { money: number; finish(error?: Error): void }[] = [];
  const db = {
    update: () => ({
      set: (v: CharacterRow) => ({
        where: () =>
          new Promise<void>((resolve, reject) => writes.push({ money: v.money, finish: (e) => (e ? reject(e) : resolve()) })),
      }),
    }),
  } as unknown as Db;
  return { writes, saves: new CharacterSaves(db) };
}

test("a change made while a save is in flight stays dirty; nothing overlaps; a clean character is not written", async () => {
  const { writes, saves } = heldDb();
  const c = { id: 1, money: 10 } as CharacterRow;
  saves.autosave(c);
  await sleep(1);
  c.money = 20;
  saves.autosave(c);
  await sleep(1);
  assert.deepEqual(writes.map((w) => w.money), [10]);
  writes[0]!.finish();
  await sleep(1);
  saves.autosave(c);
  await sleep(1);
  assert.deepEqual(writes.map((w) => w.money), [10, 20]);
  writes[1]!.finish();
  await sleep(1);
  saves.autosave(c);
  await sleep(1);
  assert.equal(writes.length, 2);
});

test("a final save waits for a slow autosave and lands last", async () => {
  const { writes, saves } = heldDb();
  const c = { id: 1, money: 10 } as CharacterRow;
  saves.autosave(c);
  await sleep(1);
  c.money = 30;
  let done = false;
  const last = saves.save(c).then(() => (done = true));
  await sleep(1);
  assert.equal(writes.length, 1);
  writes[0]!.finish();
  await sleep(1);
  assert.deepEqual([writes.map((w) => w.money), done], [[10, 30], false]);
  writes[1]!.finish();
  await last;
});

test("a failed autosave is logged and the next one tries again", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const { writes, saves } = heldDb();
  const c = { id: 1, money: 10 } as CharacterRow;
  saves.autosave(c);
  await sleep(1);
  writes[0]!.finish(new Error("db down"));
  await sleep(1);
  assert.equal(log.mock.callCount(), 1);
  saves.autosave(c);
  await sleep(1);
  assert.equal(writes.length, 2);
  writes[1]!.finish();
});

async function logIn(server: TestServer): Promise<GameConnection> {
  const login = new LoginConnection({ url: `${server.base}/login`, pingIntervalMs: 0 });
  await login.connect();
  const token = await login.logIn(ACCOUNT, PASSWORD);
  login.close();
  const game = new GameConnection({ url: `${server.base}/game`, account: ACCOUNT, token, pingIntervalMs: 0 });
  await game.connect();
  return game;
}

async function play(game: GameConnection, server: TestServer): Promise<GameSession> {
  await game.enterWorld(game.characters[0]!.charId);
  await game.mapLoaded();
  return [...server.app.ctx.online.values()][0]!;
}

const HERO = { name: "Saver", tribe: 1, classId: 1, gender: 1, face: 1, hairStyle: 1, hairColor: 1, eye: 1, bodySize: 2 };
const STATS = { strength: 16, condition: 14, agility: 10, intelligence: 7, wisdom: 8 };

test("autosave keeps exp, HP, money and position of a player who stays in the world", async () => {
  const server = await startTestServer({ autosaveMs: 50 });
  const { ctx } = server.app;
  const game = await logIn(server);
  try {
    await game.createCharacter({ ...HERO, stats: STATS });
    const s = await play(game, server);
    const c = s.char!;
    const w = worldOf(ctx);
    await combatOf(ctx).gainExp(s, 1, true);
    combatOf(ctx).setVitals(s, 50, 5);
    c.money += 77;
    const x = c.x + 25;
    w.playerOf(s)!.place({ x, y: c.y }, w.now());
    const want = [1, 77, Math.fround(x)];
    const end = Date.now() + 3000;
    for (;;) {
      const [row] = await ctx.db.select().from(characters).where(eq(characters.id, c.id));
      const got = [row!.exp, row!.money, Math.fround(row!.x)];
      if (want.every((v, i) => v === got[i]) && row!.hp < 188) break;
      assert.ok(Date.now() < end, `not saved: ${got}, hp ${row!.hp}`);
      await sleep(20);
    }
    assert.equal(s.phase, "world");
  } finally {
    game.close();
    await server.stop();
  }
});

test("a login that kicks the old session loads what that session saved", async () => {
  const server = await startTestServer();
  const first = await logIn(server);
  let second: GameConnection | undefined;
  try {
    await first.createCharacter({ ...HERO, stats: STATS });
    const old = await play(first, server);
    void old.conn.enqueue("slow", () => sleep(200));
    old.char!.money = 777;
    second = await logIn(server);
    const s = await play(second, server);
    assert.notEqual(s, old);
    assert.equal(old.phase, "closed");
    assert.equal(s.char!.money, 777);
  } finally {
    first.close();
    second?.close();
    await server.stop();
  }
});
