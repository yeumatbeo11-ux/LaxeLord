import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { ClientMessage, ServerMessage } from "@laxelore/protocol/ids.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { decodeAttack, decodeResurrect, encodeAcceptResurrect, encodeAttack } from "@laxelore/protocol/wire.js";
import { combatOf } from "../../src/game/combat/index.js";
import type { MonsterObject } from "../../src/game/world/objects.js";
import { worldOf } from "../../src/game/world/index.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { CELL, TWILIGHT, ask, join, place, type Player } from "../security/player.js";

const FIGHTER = 1;
const MAGE = 7;
const PRIEST = 8;
const MAGIC_BOLT_40 = 8000;
const GRENADE_15 = 3010;
const FLASH = 3050;
const ARROW_SHOWER_40 = 5060;
const SACRIFICE_10 = 6080;
const RESURRECTION_30 = 9071;
const MP = 200;
/** One that fights back. */
const MONSTER = 10260;
const [X, Y] = [357 * CELL, 450 * CELL];

let server: TestServer;
let players: Player[] = [];
let round = 0;

before(async () => {
  server = await startTestServer();
});
after(() => server.stop());
afterEach(() => {
  for (const p of players) p.c.close();
  players = [];
  combat().rng = Math.random;
});

const combat = () => combatOf(server.app.ctx);
const world = () => worldOf(server.app.ctx);

async function player(classId: number, ...skills: number[]): Promise<Player> {
  const p = await join(server, `skill${++round}`);
  Object.assign(p.s.char!, { classId, skills, strength: 90, intelligence: 90, wisdom: 60 });
  players.push(p);
  return p;
}

const cast = async (p: Player, code: number, ...targets: number[]): Promise<Frame[]> => {
  combat().fighter(p.s)!.ready.clear();
  p.s.char!.mp = MP;
  const body = encodeAttack({
    ...{ casterId: p.id, code, hp: 0, mp: 0, position: { x: 0, y: 0 } },
    targets: targets.map((objectId) => ({ objectId, hp: 0, mp: 0 })),
  } as Parameters<typeof encodeAttack>[0]);
  return ask(p.c, { id: ClientMessage.UseSkill, body });
};
const reply = (out: Frame[]) => out.find((f) => f.id === ClientMessage.UseSkill)!;
const targets = (out: Frame[]) => decodeAttack(new Reader(reply(out)), "skill").targets.map((t) => [t.objectId, t.value, t.hp]);
const errorOf = (out: Frame[]): number => new Reader(reply(out)).u32(24);
const rises = (out: Frame[]) => out.filter((f) => f.id === ServerMessage.Resurrect).map((f) => decodeResurrect(new Reader(f)));
const spent = (p: Player): number => MP - p.s.char!.mp;

async function monster(p: Player, hp: number, cellsAway = 0): Promise<MonsterObject> {
  place(server, p, X + cellsAway * CELL, Y);
  const m = (await world().spawnOnce(p.s, MONSTER))!;
  m.hp = m.maxHp = hp;
  place(server, p, X, Y);
  return m;
}
/** What the same attack does without a skill's bonus. */
function plain(p: Player, m: MonsterObject, magic = false): number {
  const { hp } = m;
  const { value } = combat().hit(p.s, m, 0, magic);
  m.hp = hp;
  return value;
}

test("Magic Bolt: its magic damage is added", async () => {
  const p = await player(MAGE, MAGIC_BOLT_40);
  const m = await monster(p, 10_000);
  combat().rng = () => 0.5;
  const value = plain(p, m, true) + 40;
  assert.deepEqual(targets(await cast(p, MAGIC_BOLT_40, m.id)), [[m.id, value, 10_000 - value]]);
});

test("an area skill hits every living monster in its area, for one price", async () => {
  const p = await player(FIGHTER, GRENADE_15, ARROW_SHOWER_40);
  const [a, b, far, elsewhere] = [await monster(p, 10_000), await monster(p, 10_000), await monster(p, 10_000, 14), await monster(p, 10_000)];
  const other = await player(FIGHTER);
  const dead = await monster(p, 10_000);
  world().killMonster(dead, p.id);
  elsewhere.mapId = TWILIGHT;
  combat().rng = () => 0.5;
  const value = plain(p, a) + 15;
  const left = 10_000 - value;
  // Named twice it is hit once.
  const out = await cast(p, GRENADE_15, a.id, b.id, a.id, far.id, elsewhere.id, other.id, 123);
  assert.deepEqual(targets(out), [[a.id, value, left], [b.id, value, left], [far.id, 0, 10_000], [other.id, 0, 188]]);
  assert.deepEqual([a.hp, b.hp, far.hp, elsewhere.hp, other.s.char!.hp], [left, left, 10_000, 10_000, 188]);
  assert.equal(spent(p), 10);
  const me = world().playerOf(p.s);
  assert.deepEqual([a, b, far].map((m) => m.target === me), [true, true, false]);
  assert.ok(targets(await cast(p, GRENADE_15, dead.id)).every(([, v]) => v === 0));

  const [, more] = targets(await cast(p, ARROW_SHOWER_40, a.id))[0]!;
  assert.equal(more, value - 15 + 40, "ranged damage counts as well");
});

test("an area skill kills and pays for each kill once", async () => {
  const p = await player(FIGHTER, GRENADE_15);
  const [a, b] = [await monster(p, 1), await monster(p, 1)];
  const { exp } = p.s.char!;
  await cast(p, GRENADE_15, a.id, b.id);
  assert.deepEqual([a.dead, b.dead], [true, true]);
  const gained = p.s.char!.exp - exp;
  assert.ok(gained > 0 && gained % 2 === 0);
  await cast(p, GRENADE_15, a.id, b.id);
  assert.equal(p.s.char!.exp - exp, gained);
});

test("an area skill without damage in its data does none, and shows the real HP", async () => {
  const p = await player(FIGHTER, FLASH);
  const m = await monster(p, 500);
  assert.deepEqual(targets(await cast(p, FLASH, m.id)), [[m.id, 0, 500]]);
  assert.equal(errorOf(await cast(p, FLASH)), 0, "the client casts it with nobody around as well");
});

test("Resurrection is offered to a dead player in reach, who rises on accepting with the skill's HP and MP", async () => {
  const [priest, dead, seer] = [await player(PRIEST, RESURRECTION_30, SACRIFICE_10), await player(FIGHTER), await player(FIGHTER)];
  const accept = (p: Player, by: number) => ask(p.c, { id: ClientMessage.Resurrect, body: encodeAcceptResurrect(p.id, by) });
  const die = (): void => {
    combat().setVitals(dead.s, 0, 5);
    combat().die(dead.s, priest.id);
  };
  const refused = async (id: number): Promise<void> => {
    assert.equal(errorOf(await cast(priest, RESURRECTION_30, id)), 54);
    assert.equal(spent(priest), 0, "and costs nothing");
  };
  await refused(dead.id);
  die();
  await refused((await monster(priest, 10)).id);
  place(server, dead, X + 19 * CELL, Y);
  await refused(dead.id);
  place(server, dead, X, Y);

  await accept(dead, priest.id);
  assert.equal(dead.s.char!.hp, 0, "nobody offered yet");
  assert.deepEqual(targets(await cast(priest, RESURRECTION_30, dead.id)), [[dead.id, 0, 0]]);
  assert.equal(spent(priest), 63);
  assert.equal(dead.s.char!.hp, 0);
  assert.deepEqual(rises(await ask(dead.c)).map((r) => [r.charId, r.error, r.type, r.casterId]), [[dead.id, 0, 3, priest.id]]);
  await accept(dead, seer.id);
  assert.equal(dead.s.char!.hp, 0, "not who offered");

  await ask(seer.c);
  for (const out of [await accept(dead, priest.id), await ask(seer.c)]) {
    assert.deepEqual(rises(out).map((r) => [r.charId, r.type, r.hp, r.mp]), [[dead.id, 1, 30, 35]]);
  }
  assert.deepEqual([dead.s.char!.hp, dead.s.char!.mp, dead.s.char!.state], [30, 35, 0]);

  die();
  await accept(dead, priest.id);
  assert.equal(dead.s.char!.hp, 0, "one offer, one rise");
  combat().setVitals(priest.s, 200, MP);
  assert.equal(errorOf(await cast(priest, SACRIFICE_10, dead.id)), 125, "it gives 200 of its own HP");
  combat().setVitals(priest.s, 230, MP);
  await cast(priest, SACRIFICE_10, dead.id);
  assert.equal(priest.s.char!.hp, 30);
  await accept(dead, priest.id);
  assert.equal(dead.s.char!.hp, 10);

  die();
  await cast(priest, RESURRECTION_30, dead.id);
  combat().setVitals(dead.s, 50, 5);
  die();
  await accept(dead, priest.id);
  assert.equal(dead.s.char!.hp, 0, "an offer for an earlier death is gone");
});
