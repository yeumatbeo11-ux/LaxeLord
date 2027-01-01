import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { MAX_AREA_TARGETS } from "@laxelore/protocol/combat-rules.js";
import { ClientMessage, ServerMessage } from "@laxelore/protocol/ids.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { decodeAttack, decodeResurrect, encodeAcceptResurrect, encodeAttack } from "@laxelore/protocol/wire.js";
import { combatOf, works } from "../../src/game/combat/index.js";
import { RISE_OFFER_MS } from "../../src/game/combat/service.js";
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

test("an area skill takes the first 8 it names, and a client that names more is not refused", async () => {
  const p = await player(FIGHTER, GRENADE_15);
  const all: MonsterObject[] = [];
  for (let i = 0; i < 12; i++) all.push(await monster(p, 10_000));
  const ids = all.map((m) => m.id);
  const out = await cast(p, GRENADE_15, ids[0]!, ...ids);
  assert.equal(errorOf(out), 0);
  assert.deepEqual(targets(out).map(([id]) => id), ids.slice(0, MAX_AREA_TARGETS));
  assert.deepEqual(all.map((m) => m.hp < 10_000), all.map((_, i) => i < 8));
});

test("a basic attack and a skill for one enemy hit the first they name, and need one", async () => {
  const p = await player(MAGE, MAGIC_BOLT_40);
  const [a, b] = [await monster(p, 10_000), await monster(p, 10_000)];
  assert.deepEqual(targets(await cast(p, MAGIC_BOLT_40, a.id, b.id)).map(([id]) => id), [a.id]);
  assert.equal(b.hp, 10_000);
  assert.equal(errorOf(await cast(p, MAGIC_BOLT_40)), 54);
  assert.equal(spent(p), 0, "and costs nothing");

  const basic = async (...ids: number[]) => {
    combat().fighter(p.s)!.lastBasic = 0;
    const body = encodeAttack({ casterId: p.id, code: 0, hp: 0, mp: 0, position: { x: 0, y: 0, z: 0 }, targets: ids.map((objectId) => ({ objectId, hp: 0, mp: 0 })) });
    const out = await ask(p.c, { id: ClientMessage.UseItem, body });
    return decodeAttack(new Reader(out.find((f) => f.id === ClientMessage.UseItem)!), "basic");
  };
  a.hp = 10_000;
  assert.deepEqual((await basic(a.id, b.id)).targets.map((t) => t.objectId), [a.id]);
  assert.ok(a.hp < 10_000);
  assert.equal(b.hp, 10_000);
  assert.equal((await basic()).error, 54);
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

test("an offer to rise is over after a minute", async (t) => {
  const [priest, dead] = [await player(PRIEST, RESURRECTION_30), await player(FIGHTER)];
  const real = world().now;
  t.after(() => (world().now = real));
  let ahead = 0;
  world().now = () => performance.now() + ahead;
  const offered = async (waits: number): Promise<number> => {
    combat().setVitals(dead.s, 0, 5);
    combat().die(dead.s, priest.id);
    assert.equal(errorOf(await cast(priest, RESURRECTION_30, dead.id)), 0);
    ahead += waits;
    await ask(dead.c, { id: ClientMessage.Resurrect, body: encodeAcceptResurrect(dead.id, priest.id) });
    return dead.s.char!.hp;
  };
  assert.equal(await offered(RISE_OFFER_MS + 1), 0);
  assert.equal(await offered(RISE_OFFER_MS - 5000), 30);
});

test("a skill of which nothing works here is refused and costs nothing", async (t) => {
  const { skills } = await combat().data();
  // The last rank of Arrow Shower: its data says "self" where the nine before it say "area", so it would hit nobody.
  assert.deepEqual([...skills.values()].filter((i) => !i.passive && !works(i)).map((i) => i.code), [5069]);
  const p = await player(FIGHTER, FLASH, SACRIFICE_10);
  const flash = skills.get(FLASH)!;
  const { effects, target, costHp } = flash;
  t.after(() => Object.assign(flash, { effects, target, costHp }));
  const unknown = [{ id: 19999, p0: 0, p1: 50, p2: 0, ms: 5000 }];
  const m = await monster(p, 500);
  for (const kind of ["self", "party", "ally", "area"]) {
    Object.assign(flash, { effects: unknown, target: kind, costHp: 1 });
    const { hp } = p.s.char!;
    assert.equal(errorOf(await cast(p, FLASH, kind === "area" ? m.id : p.id)), 213, kind);
    assert.deepEqual([spent(p), p.s.char!.hp, combat().fighter(p.s)!.ready.size], [0, hp, 0], kind);
  }
  Object.assign(flash, { effects: unknown, target: "enemy" });
  assert.equal(errorOf(await cast(p, FLASH, m.id)), 0, "a blow is a blow");
  assert.ok(m.hp < 500);
});
