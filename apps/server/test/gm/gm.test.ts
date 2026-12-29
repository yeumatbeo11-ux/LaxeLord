import { test, before, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { ClientMessage, ServerMessage } from "@laxelore/protocol/ids.js";
import { Reader } from "@laxelore/protocol/reader.js";
import {
  ChatType,
  decodeAnnounce,
  encodeChat,
  encodeGameServerLogin,
  encodeLogin,
  encodeMakeCharacter,
  encodeSelectCharacter,
  encodeWarp,
} from "@laxelore/protocol/wire.js";
import { parseChatInput } from "../../../client/src/panels/social/chat-commands.js";
import { insertCharacter } from "../../src/core/characters.js";
import { CreateError } from "../../src/core/creation.js";
import { characters, classTemplates } from "../../src/core/schema.js";
import type { GameSession } from "../../src/core/session.js";
import { seedAccount } from "../../src/db/seed-data.js";
import { characterItems } from "../../src/game/items/schema.js";
import { MonsterObject, worldOf } from "../../src/game/world/index.js";
import { PASSWORD, RawClient, startTestServer, type TestServer } from "../helpers.js";

const MIODEN = 40006;
const TWILIGHT = 40003;
const CELL = 25;
const POTION = 5111001;
const MONSTER = 10260;
const REFUSED = "You cannot do that now.";
const LOOK = { tribe: 1, classId: 1, gender: 1, face: 1, hairStyle: 1, hairColor: 1, eye: 1, bodySize: 2 };

let server: TestServer;
let gm: RawClient;
let plain: RawClient;
const log = mock.method(console, "log", () => {});

before(async () => {
  server = await startTestServer({ staff: ["Lxgm", "Lxfree"] });
  gm = await enter("lxgm1", "Lxgm");
  plain = await enter("lxgm2", "Lxplain");
});
after(() => server.stop());
beforeEach(() => {
  log.mock.resetCalls();
  for (const s of server.app.ctx.online.values()) s.dropState("chat.local");
});

async function select(account: string): Promise<{ game: RawClient; token: number; accountId: number }> {
  const { db, enc } = server.app.ctx;
  const accountId = await seedAccount(db, account, PASSWORD);
  const login = await RawClient.open(`${server.base}/login`);
  await login.next();
  login.send(ClientMessage.LogIn, encodeLogin(account, PASSWORD, enc));
  const token = new Reader(await login.next()).u32(6);
  login.close();
  const game = await RawClient.open(`${server.base}/game`);
  await game.next();
  game.send(ClientMessage.GameServerLogin, encodeGameServerLogin(token));
  await game.next();
  return { game, token, accountId };
}

const loaded = (c: RawClient): void =>
  c.send(ClientMessage.Warp, encodeWarp({ charId: 0, serial: 0, tileX: 0, tileY: 0, type: 2, mapId: 0 }));

async function enter(account: string, name: string): Promise<RawClient> {
  const { db, enc } = server.app.ctx;
  const { game, token, accountId } = await select(account);
  const stats = { strength: 16, condition: 14, agility: 10, intelligence: 7, wisdom: 8, hp: 188, mp: 46 };
  const { id } = await insertCharacter(db, { accountId, slot: 1, name, ...LOOK, ...stats, mapId: MIODEN, x: 357 * CELL, y: 450 * CELL }, []);
  game.send(ClientMessage.SelectCharacter, encodeSelectCharacter(account, token, 1, id, enc));
  await game.next();
  loaded(game);
  await notice(game);
  await until(() => worldOf(server.app.ctx).viewer(session(name)) !== undefined);
  return game;
}

async function until(ok: () => boolean): Promise<void> {
  const end = Date.now() + 5000;
  while (!ok()) {
    if (Date.now() > end) throw new Error("it did not happen in time");
    await new Promise((r) => setTimeout(r, 20));
  }
}

const session = (name: string): GameSession => [...server.app.ctx.online.values()].find((s) => s.char?.name === name)!;
const me = () => session("Lxgm").char!;
const logged = (): string => log.mock.calls.map((c) => String(c.arguments[0])).filter((l) => l.startsWith("[gm]")).join("\n");

async function notice(c: RawClient): Promise<string> {
  for (;;) {
    const f = await c.next();
    if (f.id === ServerMessage.Announce) return decodeAnnounce(new Reader(f)).text;
  }
}

/** Types the line into the real client's chat parser, sends what it makes of it and returns the server's answer. */
function type(c: RawClient, line: string): Promise<string> {
  for (const s of server.app.ctx.online.values()) s.dropState("chat.local");
  const said = parseChatInput(line, "all", "", "");
  assert.equal(said.t, "say", line);
  assert.ok(said.t === "say" && said.type === ChatType.normal);
  c.send(ClientMessage.Chat, encodeChat(0, said.type, "Lxgm", said.target, said.text, undefined, true, 180));
  return notice(c);
}

test("others cannot use the commands, whatever name they send, and the try is logged", async () => {
  const c = session("Lxplain").char!;
  const was = JSON.stringify([c.money, c.level, c.mapId, c.hp]);
  for (const line of ["/gold 5", "/level 9", "/tp 40003", "/heal", `/give ${POTION}`, `/spawn ${MONSTER}`, ".gold 5"]) {
    assert.equal(await type(plain, line), REFUSED);
  }
  assert.equal(JSON.stringify([c.money, c.level, c.mapId, c.hp]), was);
  assert.match(logged(), /account=lxgm2 target=Lxplain command="\/gold 5": REFUSED/);
  assert.equal(logged().split("\n").length, 7);
});

test("bad arguments are answered and change nothing", async () => {
  const c = me();
  const was = JSON.stringify([c.money, c.level, c.exp, c.mapId, c.statPoints]);
  for (const [line, answer] of [
    ["/gold", /^Usage/],
    ["/gold -5", /^Usage/],
    ["/gold 1.5", /^Usage/],
    ["/gold 1e9", /^Usage/],
    ["/gold 9999999999", /^Usage/],
    ["/gold 0", /starts at 1/],
    ["/heal me", /^Usage/],
    ["/give 1", /no item/],
    ["/give 70000 5", /no item/],
    [`/give ${POTION} 0`, /starts at 1/],
    [`/give ${POTION} 2000000000`, /no room/],
    ["/spawn 1", /no monster/],
    ["/spawn wolf", /^Usage/],
    ["/level 1", /only go up/],
    ["/level 101", /only go up/],
    ["/tp 1", /no map/],
    ["/tp 40003 5", /^Usage/],
    ["/tp 40003 5 99999", /goes from/],
    ["/tp 40004", /give x and y/],
    [".constructor", /cannot do that/],
  ] as const) {
    assert.match(await type(gm, line), answer, line);
  }
  assert.equal(JSON.stringify([c.money, c.level, c.exp, c.mapId, c.statPoints]), was);
});

test("gold, items and levels are given and stored", async () => {
  const { db } = server.app.ctx;
  const c = me();
  assert.equal(await type(gm, "/gold 500"), "Gave 500 gold.");
  assert.equal(await type(gm, `/give ${POTION} 3`), `Gave 3 of item ${POTION}.`);
  const items = await db.select().from(characterItems).where(eq(characterItems.characterId, c.id));
  assert.deepEqual(items.map((i) => [i.itemId, i.count]), [[POTION, 3]]);

  const { statPoints, skillPoints } = c;
  assert.equal(await type(gm, "/level 5"), "Level 5.");
  assert.deepEqual([c.level, c.statPoints - statPoints, c.skillPoints - skillPoints], [5, 20, 4]);
  // No way down and up again for the same points.
  assert.match(await type(gm, "/level 4"), /only go up/);
  assert.match(await type(gm, "/level 5"), /only go up/);
  assert.equal(c.statPoints - statPoints, 20);
  await server.app.ctx.saves.save(c);
  const [row] = await db.select().from(characters).where(eq(characters.id, c.id));
  assert.deepEqual([row!.money, row!.level], [500, 5]);
  assert.match(logged(), /^\[gm\] \d{4}-\d\d-\d\dT\S+ account=lxgm1 target=Lxgm command="\/gold 500": Gave 500 gold\./);
});

test("heal fills hp and mp, but does not wake the dead", async () => {
  const c = me();
  Object.assign(c, { hp: 1, mp: 0 });
  assert.equal(await type(gm, "/heal"), "Healed.");
  const d = server.app.ctx.rules.deriveStats(c);
  assert.deepEqual([c.hp, c.mp], [d.maxHp, d.maxMp]);
  c.hp = 0;
  assert.match(await type(gm, "/heal"), /Not while dead/);
  assert.equal(c.hp, 0);
  c.hp = d.maxHp;
});

test("a spawned monster stands near the GM and does not come back once killed", async () => {
  const w = worldOf(server.app.ctx);
  const here = w.loaded(MIODEN)!;
  const ours = () => [...here.objects.values()].filter((o) => o instanceof MonsterObject && o.home.once) as MonsterObject[];
  assert.match(await type(gm, `/spawn ${MONSTER}`), /^Spawned monster 10260/);
  const [m] = ours();
  const now = w.now();
  const [a, b] = [m!.at(now), w.playerOf(session("Lxgm"))!.at(now)];
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 10 * CELL);
  w.killMonster(m!, me().id);
  here.tick(now + 60_000);
  here.tick(now + 120_000);
  assert.equal(ours().length, 0);
});

test("a teleport goes through the map change, and the walk goes on from the new place", async () => {
  const w = worldOf(server.app.ctx);
  const v = w.viewer(session("Lxgm"))!;
  assert.equal(await type(gm, "/tp 40003 500 400"), "Teleported to map 40003 at 500,400.");
  assert.match(await type(gm, "/tp 40006"), /changing maps/);
  loaded(gm);
  await until(() => !v.travel);
  assert.equal(v.player.mapId, TWILIGHT);
  const at = v.player.at(w.now());
  assert.deepEqual(at, { x: 500.5 * CELL, y: 400.5 * CELL });
  assert.ok(v.player.claim({ x: at.x + 50, y: at.y }, w.now(), at));
  assert.match(await type(gm, "/tp 40006"), /^Teleported to map 40006/);
  loaded(gm);
  await until(() => !v.travel);
  assert.equal(v.player.mapId, MIODEN);
});

test("nobody can create a character with a staff name", async () => {
  const { game, token } = await select("lxgm3");
  const [t] = await server.app.ctx.db.select().from(classTemplates).where(eq(classTemplates.classId, LOOK.classId));
  const [strength = 0, condition = 0, agility = 0, intelligence = 0, wisdom = 0] = t!.stats;
  const stats = { strength: strength + 5, condition, agility, intelligence, wisdom };
  for (const name of ["Lxfree", "lxFREE"]) {
    game.send(ClientMessage.MakeCharacter, encodeMakeCharacter(token, { name, ...LOOK, stats }, server.app.ctx.enc));
    assert.equal(new Reader(await game.next()).u32(16), CreateError.taken);
  }
  game.close();
});
