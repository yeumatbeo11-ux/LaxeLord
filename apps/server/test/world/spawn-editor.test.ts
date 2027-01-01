import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import { startApp } from "../../src/app.js";
import { loadConfig } from "../../src/config.js";
import { customMonsters, parseCustomMonsters } from "../../src/game/monsters/index.js";
import { MAX_ALL_PLACES, checkSpawnOverrides, parseSpawnOverrides, readSpawnOverrides, type Place } from "../../src/game/world/custom-spawns.js";
import { MonsterObject, handleSpawnEditor, mapAdditions, withOverrides, worldOf } from "../../src/game/world/index.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { CELL, MIODEN, join } from "../security/player.js";

const TOKEN = "a-token-only-for-tests";
const CHOGATH = 10900;
const SCARECROW = 10001;
const ELF_PASSAGE = 40009;
const GOBLIN = 10013;

const dir = mkdtempSync(path(tmpdir(), "laxe-spawns-"));
const file = path(dir, "custom-spawns.json");
let server: TestServer;

before(async () => {
  writeFileSync(file, "{}\n");
  server = await startTestServer({ spawnFile: file, spawnEditorToken: TOKEN });
  const json = new URL("../../src/game/monsters/custom-monsters.json", import.meta.url);
  for (const [id, m] of parseCustomMonsters(JSON.parse(readFileSync(json, "utf8")))) customMonsters.set(id, m);
  // On a map that has observed and seeded monsters too.
  customMonsters.get(CHOGATH)!.spawns = [{ mapId: MIODEN, x: 352, y: 430, radius: 4 }];
});
after(async () => {
  await server.stop();
  rmSync(dir, { recursive: true });
});

const http = (): string => server.base.replace("ws", "http");
interface Answer {
  status: number;
  body: { error?: string; restartNeeded?: boolean; spawns: Record<string, Place[]>; base: Record<string, Place[]> };
}
async function call(where: string, { body, headers = {} }: { body?: unknown; headers?: Record<string, string> } = {}): Promise<Answer> {
  const res = await fetch(`${http()}/api/spawn-editor/${where}`, {
    method: body === undefined ? "GET" : "PUT",
    headers: { "x-editor-token": TOKEN, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Answer["body"] };
}

/** The same world after a restart: the memory of the old one is gone, the file and the database stay. */
async function restart(): Promise<void> {
  const { ctx, database } = server.app;
  await server.app.stop();
  server.app = await startApp({ database, config: ctx.config });
  server.base = `ws://127.0.0.1:${server.app.port}`;
}

const homes = async (map: number, monster: number): Promise<number[][]> =>
  [...(await worldOf(server.app.ctx).map(map))!.objects.values()]
    .filter((o): o is MonsterObject => o instanceof MonsterObject && o.templateId === monster)
    .map((m) => [m.home.x / CELL, m.home.y / CELL]);

test("the committed file names only maps, monsters and places that exist", async () => {
  await checkSpawnOverrides(server.app.ctx.db, readSpawnOverrides(loadConfig().spawnFile!));
});

test("off without a token in the settings, and never with a short one", async (t) => {
  assert.equal(loadConfig({}).spawnEditorToken, undefined);
  assert.throws(() => loadConfig({ SPAWN_EDITOR_TOKEN: "short" }), /at least 16/);
  const { ctx } = server.app;
  ctx.config.spawnEditorToken = undefined;
  t.after(() => (ctx.config.spawnEditorToken = TOKEN));
  for (const method of ["GET", "PUT"]) {
    const res = await fetch(`${http()}/api/spawn-editor/maps/${MIODEN}`, { method, headers: { "x-editor-token": "undefined" } });
    assert.equal(res.status, method === "GET" ? 404 : 405);
  }
});

test("only this machine with the right token gets in, also through the dev client", async () => {
  assert.equal((await call("world")).status, 200);
  assert.equal((await call("world", { headers: { "x-editor-token": "" } })).status, 401);
  assert.equal((await call("world", { headers: { "x-editor-token": `${TOKEN}x` } })).status, 401);
  assert.equal((await call("world", { headers: { "x-forwarded-for": "::1, ::ffff:127.0.0.1" } })).status, 200);
  for (const sender of ["192.168.1.20", "127.0.0.1, 192.168.1.20", "127.evil", "10.127.0.1"]) {
    assert.equal((await call("world", { headers: { "x-forwarded-for": sender } })).status, 403, sender);
  }
  // The test server listens to this machine only, so a caller from outside is made up.
  let status = 0;
  const req = { url: "/api/spawn-editor/world", method: "GET", headers: { "x-editor-token": TOKEN }, socket: { remoteAddress: "192.168.1.20" } };
  const res = { writeHead: (code: number) => void (status = code), end: () => undefined };
  await handleSpawnEditor(server.app.ctx, file, TOKEN, req as unknown as IncomingMessage, res as unknown as ServerResponse);
  assert.equal(status, 403);
});

test("a bad save is refused with the reason and changes nothing", async () => {
  const bad: [unknown, RegExp][] = [
    [[], /not an object/],
    [{ __x: [] }, /not an id/],
    [{ [CHOGATH]: {} }, /not a list/],
    [{ [CHOGATH]: [[1, 2]] }, /must be \[x, y, radius\]/],
    [{ [CHOGATH]: [[1, "2", 3]] }, /\[1\] must be a number/],
    [{ [CHOGATH]: [[1, null, 3]] }, /\[1\] must be a number/],
    [{ [CHOGATH]: [[-1, 2, 3]] }, /\[0\] must be a number/],
    [{ [CHOGATH]: [[350, 430, 1001]] }, /\[2\] must be a number/],
    [{ [CHOGATH]: [[5000, 430, 4]] }, /outside the map/],
    [{ 999999: [[350, 430, 4]] }, /monster 999999 does not exist/],
    [{ [CHOGATH]: Array(1001).fill([350, 430, 4]) }, /more than 1000/],
  ];
  for (const [body, reason] of bad) {
    const { status, body: answer } = await call(`maps/${MIODEN}`, { body });
    assert.equal(status, 400);
    assert.match(answer.error!, reason);
  }
  assert.equal((await call("maps/1", { body: {} })).status, 404);
  assert.equal(readFileSync(file, "utf8"), "{}\n");
  assert.ok(!existsSync(`${file}.bak`));
  for (const json of [[], { x: {} }, { 40006: [] }]) assert.throws(() => parseSpawnOverrides(json), /custom-spawns\.json/);
  await assert.rejects(checkSpawnOverrides(server.app.ctx.db, { 1: {} }), /map 1 does not exist/);
});

test("Cho'Gath moved in the editor: there after a restart and not before; the others stay", async (t) => {
  const { body: map } = await call(`maps/${MIODEN}`);
  const was = map.base[CHOGATH]!;
  assert.equal(was.length, 1);
  assert.equal(map.restartNeeded, false);
  assert.equal(map.base[SCARECROW]!.length, 24, "the observed places, not the seeded circle");
  const scarecrows = await homes(MIODEN, SCARECROW);

  const to: Place = [370.5, 445.5, 4];
  const saved = await call(`maps/${MIODEN}`, { body: { ...map.spawns, [CHOGATH]: [to] } });
  assert.deepEqual([saved.status, saved.body.restartNeeded], [200, true]);
  assert.deepEqual(readSpawnOverrides(file), { [MIODEN]: { [CHOGATH]: [to] } }, "only what differs");
  assert.equal(readFileSync(`${file}.bak`, "utf8"), "{}\n");
  assert.ok(!existsSync(`${file}.tmp`));
  assert.deepEqual(await homes(MIODEN, CHOGATH), [was[0]!.slice(0, 2)], "the running world is not changed");
  assert.deepEqual(await (await fetch(`${http()}/api/map-additions`)).json(), withOverrides(mapAdditions, {}));

  const before = (await (await fetch(`${http()}/api/map-additions`)).json()) as Record<string, { spawns?: object }>;
  assert.deepEqual(before[MIODEN]!.spawns, { [CHOGATH]: [[352, 430, 4]] }, "the client's map shows our own monsters");

  await restart();
  assert.deepEqual(await homes(MIODEN, CHOGATH), [to.slice(0, 2)]);
  assert.deepEqual(await homes(MIODEN, SCARECROW), scarecrows);
  const p = await join(server, "chomeeter", { at: [370, 445] });
  t.after(() => p.c.close());
  const known = [...worldOf(server.app.ctx).viewers.get(p.s)!.known.values()].map((k) => k.obj);
  assert.ok(known.some((o) => o instanceof MonsterObject && o.templateId === CHOGATH), "the player does not see it");
  assert.equal((await call(`maps/${MIODEN}`)).body.restartNeeded, false);
  const told = (await (await fetch(`${http()}/api/map-additions`)).json()) as Record<string, { spawns?: object }>;
  assert.deepEqual(told[MIODEN]!.spawns, { [CHOGATH]: [to] });

  await call(`maps/${MIODEN}`, { body: map.base });
  assert.deepEqual(readSpawnOverrides(file), {}, "back to original leaves nothing behind");
});

test("it wins over observed and added places, by monster; a radius of 0 stands still, an empty list removes", async () => {
  const mioden = (await call(`maps/${MIODEN}`)).body.base;
  const passage = (await call(`maps/${ELF_PASSAGE}`)).body.base;
  await call(`maps/${MIODEN}`, { body: { ...mioden, [SCARECROW]: [[360.5, 450.5, 0]] } });
  const { [GOBLIN]: _, ...rest } = passage;
  await call(`maps/${ELF_PASSAGE}`, { body: rest });
  assert.deepEqual(readSpawnOverrides(file), { [MIODEN]: { [SCARECROW]: [[360.5, 450.5, 0]] }, [ELF_PASSAGE]: { [GOBLIN]: [] } });
  await restart();
  assert.deepEqual(await homes(MIODEN, SCARECROW), [[360.5, 450.5]]);
  const one = [...worldOf(server.app.ctx).loaded(MIODEN)!.objects.values()].find((o) => o instanceof MonsterObject && o.templateId === SCARECROW);
  assert.equal((one as MonsterObject).home.fixed, true);
  assert.deepEqual(await homes(ELF_PASSAGE, GOBLIN), []);
  assert.ok((await homes(ELF_PASSAGE, 10023)).length > 0);
});

test("all maps together have a limit too, for the file and for a save", async (t) => {
  t.after(() => writeFileSync(file, "{}\n"));
  const { base } = (await call(`maps/${MIODEN}`)).body;
  const other = [40001, 40002, 40003, 40004, 40005];
  const full = Object.fromEntries(other.map((map) => [map, { [GOBLIN]: Array(MAX_ALL_PLACES / other.length).fill([1, 1, 0]) }]));
  assert.doesNotThrow(() => parseSpawnOverrides(full));
  assert.throws(() => parseSpawnOverrides({ ...full, 40007: { [GOBLIN]: [[1, 1, 0]] } }), /5001 places on all maps/);
  writeFileSync(file, JSON.stringify(full));
  const was = readFileSync(file, "utf8");
  const { status, body } = await call(`maps/${MIODEN}`, { body: { ...base, [CHOGATH]: [[370.5, 445.5, 4]] } });
  assert.equal(status, 400);
  assert.match(body.error!, /5001 places on all maps/);
  assert.equal(readFileSync(file, "utf8"), was);
});

test("a file broken by hand is not overwritten, and stops the start", async () => {
  const { body } = await call(`maps/${MIODEN}`);
  writeFileSync(file, "{ oops");
  const { status } = await call(`maps/${MIODEN}`, { body: { ...body.base, [CHOGATH]: [] } });
  assert.equal(status, 500);
  assert.equal(readFileSync(file, "utf8"), "{ oops");
  assert.throws(() => readSpawnOverrides(file), SyntaxError);
  writeFileSync(file, "{}\n");
});
