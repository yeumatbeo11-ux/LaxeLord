import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { LoginConnection } from "@laxelore/protocol/login-connection.js";
import { GameConnection } from "@laxelore/protocol/game-connection.js";
import { ServerError, type Closed } from "@laxelore/protocol/errors.js";
import { encodeFrame } from "@laxelore/protocol/framing.js";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import { encodeGameServerLogin, encodeSelectCharacter } from "@laxelore/protocol/wire.js";
import { ACCOUNT, PASSWORD, RawClient, startTestServer, type TestServer } from "../helpers.js";
import { Seats } from "../../src/core/seats.js";
import { characters } from "../../src/core/schema.js";
import { seedAccount } from "../../src/db/seed-data.js";
import type { Config } from "../../src/config.js";

const OTHER = "lxlimits";
const IDLE_MS = 600;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

let server: TestServer;
let config: Config;
let normal: Config;

before(async () => {
  server = await startTestServer({ idleMs: IDLE_MS });
  config = server.app.ctx.config;
  normal = { ...config };
  await seedAccount(server.app.ctx.db, OTHER, PASSWORD);
});

afterEach(async () => {
  Object.assign(config, normal);
  await until("all connections closed", () => !server.app.running.connections.size);
});

after(async () => {
  await server.stop();
});

async function until(what: string, ok: () => boolean, ms = 3000): Promise<void> {
  for (const end = Date.now() + ms; !ok(); await sleep(10)) assert.ok(Date.now() < end, `timed out: ${what}`);
}

async function tokenOf(account: string): Promise<number> {
  const login = new LoginConnection({ url: `${server.base}/login`, pingIntervalMs: 0 });
  try {
    await login.connect();
    return await login.logIn(account, PASSWORD);
  } finally {
    login.close();
  }
}

async function join(account: string, token: number): Promise<GameConnection> {
  const game = new GameConnection({ url: `${server.base}/game`, account, token, pingIntervalMs: 0 });
  try {
    await game.connect();
    return game;
  } catch (e) {
    game.close();
    throw e;
  }
}

const refused = (p: Promise<unknown>): Promise<void> => assert.rejects(p, (e) => e instanceof ServerError && e.code === 100);

test("a flood ends the connection after its burst; the character is saved", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  config.frameRate = 20;
  const game = await join(ACCOUNT, await tokenOf(ACCOUNT));
  const closed = new Promise<Closed>((resolve) => game.on("close", resolve as (d: never) => void));
  const stats = { strength: 16, condition: 14, agility: 10, intelligence: 7, wisdom: 8 };
  const { charId } = await game.createCharacter({ name: "Flooder", tribe: 1, classId: 1, stats, gender: 1, face: 1, hairStyle: 1, hairColor: 1, eye: 1, bodySize: 2 });
  await game.enterWorld(charId);
  await game.mapLoaded();
  for (let i = 0; i < 100; i++) game.send(ClientMessage.Ping, new Uint8Array(16));
  await game.ping();
  assert.equal(game.isOpen, true, "a burst is fine");
  [...server.app.ctx.online.values()][0]!.char!.money = 777;
  for (let i = 0; i < 1000; i++) game.send(ClientMessage.Ping, new Uint8Array(16));
  assert.equal((await closed).code, 1008);
  await until("offline", () => !server.app.ctx.online.size);
  const [row] = await server.app.ctx.db.select().from(characters).where(eq(characters.id, charId));
  assert.equal(row!.money, 777);
  assert.equal(warn.mock.callCount(), 1, "one log line for the whole flood");
});

test("messages without a frame count as well", async (t) => {
  t.mock.method(console, "warn", () => {});
  config.frameRate = 1;
  const c = await RawClient.open(`${server.base}/login`);
  for (let i = 0; i < 20; i++) c.sendBytes(new Uint8Array());
  await until("dropped", () => c.closed);
  assert.equal(c.closeCode, 1008);
});

test("a connection that answers no heartbeat is closed, a silent one that does stays", async (t) => {
  t.mock.method(console, "warn", () => {});
  const dead = await RawClient.open(`${server.base}/game`, { autoPong: false });
  const quiet = await RawClient.open(`${server.base}/game`);
  await until("the dead one closed", () => dead.closed, IDLE_MS * 3);
  await sleep(IDLE_MS);
  assert.equal(quiet.closed, false);
  quiet.close();
});

test("a full server refuses other accounts, but not one that comes back", async () => {
  const early = await tokenOf(OTHER);
  config.maxUsers = 1;
  const token = await tokenOf(ACCOUNT);
  const first = await join(ACCOUNT, token);
  await refused(tokenOf(OTHER));
  await refused(join(OTHER, early));
  const second = await join(ACCOUNT, await tokenOf(ACCOUNT));
  await until("the old session kicked", () => !first.isOpen);
  second.close();
  await until("offline", () => !server.app.ctx.online.size);
  await refused(tokenOf(OTHER));
  const third = await join(ACCOUNT, await tokenOf(ACCOUNT));
  third.quit();
  await until("the place is free", () => !server.app.ctx.online.size);
  (await join(OTHER, await tokenOf(OTHER))).quit();
});

test("a held place is given up in the end", () => {
  const online = new Map<number, unknown>([[1, {}]]);
  const seats = new Seats(online);
  seats.hold(2, 0);
  assert.deepEqual([seats.fullFor(3, 2, 1000), seats.fullFor(2, 2, 1000), seats.fullFor(3, 3, 1000)], [true, false, false]);
  assert.equal(seats.fullFor(3, 2, 120_000), false);
});

test("one address gets only so many connections", async (t) => {
  t.mock.method(console, "warn", () => {});
  config.maxConnectionsPerIp = 2;
  const [a, b] = [await RawClient.open(`${server.base}/login`), await RawClient.open(`${server.base}/game`)];
  await assert.rejects(RawClient.open(`${server.base}/login`));
  a.close();
  await until("one closed", () => server.app.running.connections.size === 1);
  const c = await RawClient.open(`${server.base}/login`);
  b.close();
  c.close();
});

test("bad frames end the connection and only the first is logged", async (t) => {
  const error = t.mock.method(console, "error", () => {});
  t.mock.method(console, "warn", () => {});
  config.maxBadFrames = 3;
  const short = await RawClient.open(`${server.base}/login`);
  for (let i = 0; i < 10; i++) short.send(ClientMessage.LogIn, new Uint8Array(2));
  await until("dropped", () => short.closed);
  assert.deepEqual([short.closeCode, error.mock.callCount()], [1008, 1]);

  const broken = encodeFrame(ClientMessage.WorldList, new Uint8Array(16));
  broken[2]! ^= 1;
  const checksum = await RawClient.open(`${server.base}/login`);
  for (let i = 0; i < 3; i++) checksum.sendBytes(broken);
  await until("dropped", () => checksum.closed);
  assert.deepEqual([checksum.closeCode, error.mock.callCount()], [1008, 1]);

  const token = await tokenOf(ACCOUNT);
  const outOfRange = await RawClient.open(`${server.base}/game`);
  outOfRange.send(ClientMessage.GameServerLogin, encodeGameServerLogin(token));
  for (let i = 0; i < 3; i++) outOfRange.send(ClientMessage.SelectCharacter, encodeSelectCharacter(ACCOUNT, token, 1, 0xffffffff, server.app.ctx.enc));
  await until("dropped", () => outOfRange.closed);
  assert.deepEqual([outOfRange.closeCode, error.mock.callCount()], [1008, 2]);
});
