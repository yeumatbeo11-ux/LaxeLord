import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { ClientMessage, ServerMessage } from "@laxelore/protocol/ids.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { decodeAttack, decodeEffectChange, decodeInjurious, decodeMonster, decodeMotion, encodeAttack } from "@laxelore/protocol/wire.js";
import { combatOf } from "../../src/game/combat/index.js";
import { Effects } from "../../src/game/combat/service.js";
import { Status } from "../../src/game/combat/status.js";
import { Outcome } from "../../src/game/combat/wire.js";
import { WorldMessage } from "../../src/game/world/wire.js";
import { worldOf, type MonsterObject } from "../../src/game/world/index.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { CELL, ask, join, place, type Player } from "../security/player.js";

const FIGHTER = 1;
const POISON_100 = 4050;
const STUN_3S = 2020;
const HOLD = 6049;
const SLEEP = 7069;
const BLIND = 4029;
const CONFUSE = 5030;
const FLASH = 3059;
const SWAMP_20 = 7070;
const STEALTH = 4040;
const SPIKES = 7040;
const ICE_BARRIER = 8030;
const FIRE_BARRIER = 8080;
const HOLY_ARMOR = 6090;
const PURIFY = 9050;
const RECOVER = 9060;
const ALL = [POISON_100, STUN_3S, HOLD, SLEEP, BLIND, CONFUSE, FLASH, SWAMP_20, STEALTH, SPIKES, ICE_BARRIER, FIRE_BARRIER, HOLY_ARMOR, PURIFY, RECOVER];
const MP = 200;
/** One that fights back. */
const MONSTER = 10260;
const BOSS = 20180;
const [X, Y] = [357 * CELL, 450 * CELL];

let server: TestServer;
let players: Player[] = [];
let round = 0;
let ahead = 0;

const combat = () => combatOf(server.app.ctx);
const world = () => worldOf(server.app.ctx);
const now = () => world().now();

before(async () => {
  server = await startTestServer();
  world().now = () => performance.now() + ahead;
});
after(() => server.stop());
afterEach(() => {
  for (const p of players) p.c.close();
  players = [];
  combat().rng = Math.random;
  combat().mayHurt = () => false;
});

async function player(): Promise<Player> {
  const p = await join(server, `stat${++round}`);
  Object.assign(p.s.char!, { classId: FIGHTER, skills: ALL, strength: 30, intelligence: 90, wisdom: 60 });
  players.push(p);
  place(server, p, X, Y);
  combat().fighter(p.s)!.protectedUntil = 0;
  combat().rng = () => 0.3;
  return p;
}
/** Two who may hurt each other, as in a duel. */
async function duellists(): Promise<[Player, Player]> {
  const two: [Player, Player] = [await player(), await player()];
  world().tick(now());
  combat().mayHurt = (a, b) => a !== b;
  for (const p of two) {
    combat().setVitals(p.s, 180, MP);
    combat().fighter(p.s)!.nextRegen = Infinity;
    await ask(p.c);
  }
  return two;
}
async function monster(p: Player, template = MONSTER, hp = 1000): Promise<MonsterObject> {
  const m = (await world().spawnOnce(p.s, template))!;
  m.hp = m.maxHp = hp;
  world().tick(now());
  await ask(p.c);
  return m;
}
const packet = (p: Player, code: number, targets: number[]) =>
  encodeAttack({
    ...{ casterId: p.id, code, hp: 0, mp: 0, position: { x: 0, y: 0 } },
    targets: targets.map((objectId) => ({ objectId, hp: 0, mp: 0 })),
  } as Parameters<typeof encodeAttack>[0]);
const cast = (p: Player, code: number, ...targets: number[]): Promise<Frame[]> => {
  combat().fighter(p.s)!.ready.clear();
  p.s.char!.mp = MP;
  return ask(p.c, { id: ClientMessage.UseSkill, body: packet(p, code, targets) });
};
const errorOf = (out: Frame[], id: number = ClientMessage.UseSkill): number => new Reader(out.find((f) => f.id === id)!).u32(24);
const effects = (out: Frame[], who: number) =>
  out
    .filter((f) => f.id === ServerMessage.UpdateEffect && new Reader(f).u32(8) === who && new Reader(f).u16(20) !== Effects.arrival)
    .map((f) => decodeEffectChange(new Reader(f))!)
    .map((e) => [e.effect.id, e.op]);
const injuries = (out: Frame[], who: number) =>
  out.filter((f) => f.id === ServerMessage.UpdateInjurious).map((f) => decodeInjurious(new Reader(f))).filter((i) => i.objectId === who);
/** Object, effect and percent, where the client's readHoldLimit takes them from. */
const resisted = (out: Frame[]) => out.filter((f) => f.id === 48220).map((f) => [new Reader(f).u32(16), new Reader(f).u16(20), new Reader(f).u16(22)]);
const later = (ms: number): void => {
  ahead += ms;
  combat().tick(now());
};
/** One attack of the monster, whatever its pace. */
async function strikes(m: MonsterObject, p: Player): Promise<{ value: number; outcome: string }> {
  ahead += 10_000;
  combat().monsterReached(m, world().playerOf(p.s)!, now());
  const out = (await ask(p.c)).filter((f) => f.id === ClientMessage.UseItem).map((f) => decodeAttack(new Reader(f), "basic"));
  const { value, outcome } = out.at(-1)!.targets[0]!;
  return { value, outcome };
}

test("poison: its frame comes after the blow, its damage each second in all what the skill says, and the kill counts", async () => {
  const p = await player();
  const m = await monster(p);
  const out = await cast(p, POISON_100, m.id);
  assert.ok(out.findIndex((f) => f.id === ServerMessage.UpdateEffect) > out.findIndex((f) => f.id === ClientMessage.UseSkill));
  assert.deepEqual(effects(out, m.id), [[Status.poison, "added"]]);
  const { hp } = m;
  later(1001);
  assert.deepEqual(injuries(await ask(p.c), m.id), [{ objectId: m.id, damage: 20, hp: hp - 20, mp: m.mp }]);
  later(10_000);
  assert.equal(m.hp, hp - 100);
  assert.deepEqual(effects(await ask(p.c), m.id), [[Status.poison, "removed"]]);

  await cast(p, POISON_100, m.id);
  m.hp = 10;
  const { exp } = p.s.char!;
  later(1001);
  assert.equal(m.dead, true);
  await ask(p.c);
  assert.ok(p.s.char!.exp > exp);
});

test("a stunned monster neither walks nor strikes, a held one strikes who is near, and a blow wakes a sleeping one", async () => {
  const p = await player();
  const m = await monster(p);
  const here = world().loaded(m.mapId)!;
  const start = m.at(now());
  await cast(p, STUN_3S, m.id);
  assert.ok(m.target === world().playerOf(p.s));
  const hp = p.s.char!.hp;
  place(server, p, start.x + 6 * CELL, start.y);
  ahead += 1000;
  here.tick(now());
  assert.deepEqual([m.at(now()), p.s.char!.hp], [start, hp]);
  assert.deepEqual(decodeMonster(new Reader(m.create(true, now())), false).effects.map((e) => e.id), [Status.stun], "who comes later sees it");
  later(2500);
  here.tick(now());
  assert.ok(m.moving(now()));

  await cast(p, HOLD, m.id);
  const held = m.at(now());
  ahead += 1000;
  here.tick(now());
  assert.deepEqual(m.at(now()), held);
  place(server, p, held.x, held.y);
  ahead += 1000;
  here.tick(now());
  assert.ok(p.s.char!.hp < hp);

  later(20_000);
  await ask(p.c);
  assert.deepEqual(effects(await cast(p, SLEEP, m.id), m.id), [[Status.sleep, "added"]]);
  combat().fighter(p.s)!.lastBasic = 0;
  await ask(p.c, { id: ClientMessage.UseItem, body: packet(p, 0, [m.id]) });
  assert.equal(m.stunned(now()), false);
});

test("a monster held while it goes home walks on afterwards, and is whole only there", async () => {
  const p = await player();
  const m = await monster(p);
  const here = world().loaded(m.mapId)!;
  m.anchor = { x: X + 8 * CELL, y: Y };
  m.hp = 500;
  await cast(p, HOLD, m.id);
  m.target = undefined;
  here.giveUp(m, now());
  ahead += 1000;
  here.tick(now());
  assert.ok(m.hp < 1000 && !m.moving(now()));
  later(5000);
  here.tick(now());
  assert.deepEqual([m.to, m.hp < 1000], [{ x: X + 8 * CELL, y: Y }, true]);
  ahead += 60_000;
  here.tick(now());
  assert.equal(m.hp, 1000);
});

test("Poison Swamp slows and poisons without a blow; the speed comes back", async () => {
  const p = await player();
  const m = await monster(p);
  const speeds = (out: Frame[]) => out.filter((f) => f.id === ServerMessage.ChangeMotion).map((f) => decodeMotion(new Reader(f)).moveSpeed);
  const out = await cast(p, SWAMP_20, m.id);
  assert.deepEqual(effects(out, m.id).map(([id]) => id), [Status.moveSpeed, Status.poison]);
  assert.deepEqual([m.hp, speeds(out)], [1000, [Math.round(m.pace * 0.8)]]);
  assert.ok(m.target === world().playerOf(p.s));
  later(9000);
  assert.deepEqual([m.moveSpeed, speeds(await ask(p.c)), m.hp], [m.pace, [m.pace], 920]);
});

test("a chance that fails says so, and a boss is immune to a stun but not to poison", async () => {
  const p = await player();
  const m = await monster(p);
  combat().rng = () => 0.95;
  assert.deepEqual(resisted(await cast(p, FLASH, m.id)), [[m.id, Status.stun, 100]]);
  assert.ok(!m.stunned(now()) && m.has(Status.hitRate, now()));
  const boss = await monster(p, BOSS);
  combat().rng = () => 0.3;
  assert.deepEqual(resisted(await cast(p, STUN_3S, boss.id)), [[boss.id, Status.stun, 0]]);
  await cast(p, POISON_100, boss.id);
  assert.deepEqual([...boss.buffs.keys()], [Status.poison]);
});

test("blind and confused monsters miss", async () => {
  const p = await player();
  const m = await monster(p);
  combat().setVitals(p.s, 180, MP);
  for (const code of [BLIND, CONFUSE]) {
    assert.equal((await strikes(m, p)).outcome, "hit");
    await cast(p, code, m.id);
    ahead -= 10_000;
    combat()["monsterNext"].clear();
    assert.equal((await strikes(m, p)).outcome, "miss");
    later(30_000);
  }
});

test("stealth: monsters lose the player and do not attack first, until it strikes", async () => {
  const p = await player();
  const m = await monster(p);
  // The first look begins the time in which nothing attacks a newcomer.
  later(500);
  later(5000);
  world().chase(m, world().playerOf(p.s)!);
  await ask(p.c);
  assert.deepEqual(effects(await cast(p, STEALTH), p.id), [[Status.stealth, "added"]]);
  assert.ok(!m.target);
  const boss = await monster(p, BOSS);
  later(5000);
  assert.ok(!boss.target);
  assert.deepEqual(effects(await cast(p, POISON_100, m.id), p.id), [[Status.stealth, "removed"]]);
  later(500);
  assert.ok(boss.target === world().playerOf(p.s));
});

test("barriers and thorns answer a monster's blow; Holy Armor lets none through", async () => {
  const p = await player();
  const m = await monster(p);
  Object.assign(p.s.char!, { condition: 200 });
  const heal = () => combat().setVitals(p.s, 2000, MP);
  heal();
  const { effects: thorns } = (await combat().data()).skills.get(SPIKES)!;
  thorns.find((e) => e.id === Status.reflect)!.p1 = 50;
  const plainHp = m.hp;
  await strikes(m, p);
  assert.equal(m.hp, plainHp);

  await cast(p, SPIKES);
  const { value } = await strikes(m, p);
  assert.equal(plainHp - m.hp, Math.round(value / 2));
  later(60_000);

  heal();
  await cast(p, ICE_BARRIER);
  await strikes(m, p);
  assert.deepEqual([m.moveSpeed, m.buffs.get(Status.moveSpeed)!.effect.ms], [Math.round(m.pace * 0.8), 5000]);
  later(60_000);

  combat().rng = () => 0.05;
  heal();
  await cast(p, FIRE_BARRIER);
  await strikes(m, p);
  const { hp } = m;
  later(6000);
  assert.equal(hp - m.hp, 50);

  heal();
  await cast(p, HOLY_ARMOR);
  assert.equal(combat().derived(p.s).moveSpeed, 33);
  ahead -= 8000;
  combat()["monsterNext"].clear();
  assert.deepEqual(await strikes(m, p), { value: 0, outcome: "block" });
});

test("a stunned player can do nothing and keeps its place; Recovery ends it, Purification the poison", async () => {
  const [a, b] = await duellists();
  const seen = await cast(a, STUN_3S, b.id);
  assert.deepEqual([effects(seen, b.id), effects(await ask(b.c), b.id)], [[[Status.stun, "added"]], [[Status.stun, "added"]]]);
  assert.equal(errorOf(await cast(b, POISON_100, a.id)), 125);
  const body = world().playerOf(b.s)!;
  const at = body.at(now());
  const move = new Uint8Array(53);
  const v = new DataView(move.buffer);
  for (const [i, n] of [at.x + 100, at.y, 0, 0, at.x, at.y].entries()) v.setFloat32(12 + i * 4, n, true);
  await ask(b.c, { id: WorldMessage.move, body: move });
  assert.deepEqual([body.at(now()), body.moving(now())], [at, false]);

  await cast(a, POISON_100, b.id);
  combat().mayHurt = () => false;
  assert.deepEqual(effects(await cast(a, PURIFY, b.id), b.id), [[Status.poison, "removed"]]);
  assert.ok(body.stunned(now()));
  assert.deepEqual(effects(await cast(a, RECOVER, b.id), b.id), [[Status.stun, "removed"]]);
  await ask(b.c, { id: WorldMessage.move, body: move });
  assert.equal(body.moving(now()), true);
});

test("between players poison takes half and never the last HP, and stops with the duel", async () => {
  const [a, b] = await duellists();
  await cast(a, POISON_100, b.id);
  const { hp } = b.s.char!;
  later(1001);
  assert.equal(b.s.char!.hp, hp - 10);
  combat().mayHurt = () => false;
  later(1000);
  assert.equal(b.s.char!.hp, hp - 10);
  combat().mayHurt = (x, y) => x !== y;
  combat().setVitals(b.s, 3, 0);
  later(2000);
  assert.equal(b.s.char!.hp, 1);
  combat().cleanse(b.s);
  assert.equal(world().playerOf(b.s)!.has(Status.poison, now()), false);
});

test("Holy Armor takes neither blows nor what comes with them, also from a player", async () => {
  const [a, b] = await duellists();
  await cast(b, HOLY_ARMOR);
  await ask(a.c);
  const out = await cast(a, STUN_3S, b.id);
  const reply = out.find((f) => f.id === ClientMessage.UseSkill)!;
  assert.equal(new Reader(reply).u32(69), Outcome.block);
  assert.deepEqual([b.s.char!.hp, world().playerOf(b.s)!.stunned(now())], [180, false]);
});
