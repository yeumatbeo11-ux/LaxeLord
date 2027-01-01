import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join as path } from "node:path";
import { loadConfig } from "../../src/config.js";
import { PASSIVE, aggroCells } from "../../src/game/combat/aggro.js";
import { combatOf } from "../../src/game/combat/index.js";
import { isBoss } from "../../src/game/monsters/index.js";
import type { MonsterObject } from "../../src/game/world/index.js";
import { worldOf } from "../../src/game/world/index.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { CELL, join, place, type Player } from "../security/player.js";

const DARK_RAFFLESIA = 10061; // level 10, sees farther than others
const TANISE = 20180; // a boss
const GOBLIN = 10260;
const SCARECROW = 10001; // never fights
const [X, Y] = [357, 450];

let server: TestServer;
let players: Player[] = [];
let monsters: MonsterObject[] = [];
let round = 0;

before(async () => {
  server = await startTestServer();
});
after(() => server.stop());
afterEach(() => {
  for (const m of monsters) world().removeObject(m);
  for (const p of players) p.c.close();
  monsters = [];
  players = [];
});

const combat = () => combatOf(server.app.ctx);
const world = () => worldOf(server.app.ctx);
const obj = (p: Player) => world().playerOf(p.s)!;
const settle = (ms = 700) => new Promise((r) => setTimeout(r, ms));

/** Past its arrival protection, and too tough to die here. */
async function player(level = 1): Promise<Player> {
  const p = await join(server, `aggro${++round}`);
  Object.assign(p.s.char!, { level, condition: 5000, hp: 20_000 });
  players.push(p);
  await settle();
  const f = combat().fighter(p.s)!;
  f.protectedUntil = 0;
  obj(p).arrivedAt = -Infinity;
  place(server, p, X * CELL, Y * CELL);
  return p;
}

/** Stands exactly that many cells away and stays there until it chases. */
async function monster(p: Player, templateId: number, cells: number): Promise<MonsterObject> {
  place(server, p, (X + 100) * CELL, Y * CELL);
  const m = (await world().spawnOnce(p.s, templateId))!;
  monsters.push(m);
  m.next = Infinity;
  m.place({ x: (X + cells) * CELL, y: Y * CELL }, world().now());
  place(server, p, X * CELL, Y * CELL);
  return m;
}

test("all but the scarecrows attack first; bosses and the dark ones of level 10 and up see farther", () => {
  const { monsters } = JSON.parse(readFileSync(path(loadConfig().cacheDir, "data", "gamedata.json"), "utf8"));
  for (const { templateId, name, level } of monsters) {
    const fierce = level >= 10 && /^(Dark|Evil|Hell|Soul-eating)\b/.test(name);
    assert.equal(aggroCells(templateId), PASSIVE.has(templateId) ? 0 : isBoss(templateId) ? 12 : fierce ? 8 : 5, `${templateId} ${name} ${level}`);
  }
});

test("attacks first within its radius only", async () => {
  const p = await player();
  const near = await monster(p, DARK_RAFFLESIA, 7);
  const far = await monster(p, DARK_RAFFLESIA, 9);
  const boss = await monster(p, TANISE, 11);
  const usual = await monster(p, GOBLIN, 4);
  const usualFar = await monster(p, GOBLIN, 6);
  const scarecrow = await monster(p, SCARECROW, 2);
  await settle();
  assert.deepEqual([near, far, boss, usual, usualFar, scarecrow].map((m) => m.target), [obj(p), undefined, obj(p), obj(p), undefined, undefined]);
});

test("leaves alone who just arrived or is dead, not who is far stronger", async () => {
  const strong = await player(150);
  obj(strong).arrivedAt = Infinity;
  const m = await monster(strong, DARK_RAFFLESIA, 5);
  await settle();
  assert.equal(m.target, undefined);
  obj(strong).arrivedAt = -Infinity;
  strong.s.char!.hp = 0;
  await settle();
  assert.equal(m.target, undefined);
  strong.s.char!.hp = 100;
  await settle();
  assert.equal(m.target, obj(strong));
});

test("after a chase it is whole again at home, and a hit on the way back starts no new one for 2 s", async () => {
  const p = await player();
  // Only hits start a chase here.
  obj(p).arrivedAt = Infinity;
  const m = await monster(p, GOBLIN, 3);
  combat().hit(p.s, m, 0);
  combat().provoke(m, obj(p));
  assert.equal(m.target, obj(p));
  await settle(200);
  const hurt = m.hp;
  assert.ok(hurt < m.maxHp);
  const here = world().loaded(m.mapId)!;
  m.anchor = { x: m.at(world().now()).x + 5 * CELL, y: Y * CELL };
  here.giveUp(m, world().now());
  combat().provoke(m, obj(p));
  assert.equal(m.target, undefined);
  assert.equal(m.hp, hurt, "only healed at home");
  m.place(m.to, world().now());
  await settle(300);
  assert.deepEqual([m.hp, m.anchor, m.hurt.size], [m.maxHp, undefined, 0]);
  m.calmUntil = 0;
  combat().provoke(m, obj(p));
  assert.equal(m.target, obj(p));
});

test("turns to who did 30% more damage, and to the next one when its target dies", async () => {
  const [a, b] = [await player(), await player()];
  const m = await monster(a, GOBLIN, 1);
  combat().hit(a.s, m, 0);
  combat().provoke(m, obj(a));
  m.hurt.set(obj(a), 100);
  m.hurt.set(obj(b), 129);
  m.nextTurn = 0;
  await settle();
  assert.equal(m.target, obj(a));
  m.hurt.set(obj(b), 130);
  m.nextTurn = 0;
  await settle();
  assert.equal(m.target, obj(b));
  m.hp = 50;
  b.s.char!.hp = 0;
  combat().die(b.s, m.id);
  assert.equal(m.target, obj(a));
  assert.equal(m.hp, 50, "still in the same fight");
  a.s.char!.hp = 0;
  combat().die(a.s, m.id);
  assert.equal(m.target, undefined);
});

test("on a map without players monsters stand still", async () => {
  const map = (await world().map(40003))!;
  const moves = () => [...map.objects.values()].filter((o) => o.kind === 2 && o.moving(1e9)).length;
  const at = () => [...map.objects.values()].map((o) => (o.kind === 2 ? `${o.to.x},${o.to.y}` : ""));
  const before = at();
  for (let t = 1e8; t < 1e8 + 30_000; t += 100) map.tick(t, false);
  assert.deepEqual(at(), before);
  assert.equal(moves(), 0);
  for (let t = 1e8 + 30_000; t < 1e8 + 60_000; t += 100) map.tick(t, true);
  assert.notDeepEqual(at(), before);
});
