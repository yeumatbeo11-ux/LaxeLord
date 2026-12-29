import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { LoginConnection } from "@laxelore/protocol/login-connection.js";
import { GameConnection } from "@laxelore/protocol/game-connection.js";
import { ServerError } from "@laxelore/protocol/errors.js";
import type { NewCharacter } from "@laxelore/protocol/wire.js";
import { eq } from "drizzle-orm";
import { ACCOUNT, PASSWORD, startTestServer, type TestServer } from "./helpers.js";
import { characters } from "../src/core/schema.js";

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
    await game.deleteCharacter(fifth.charId);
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
});

test("an invalid token does not open the list", async () => {
  const game = new GameConnection({ url: `${server.base}/game`, account: ACCOUNT, token: 12345, pingIntervalMs: 0 });
  try {
    assert.equal(await codeOf(game.connect()), 1);
  } finally {
    game.close();
  }
});
