import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { decodeAttack, encodeAttack } from "@laxelore/protocol/wire.js";
import { combatOf } from "../../src/game/combat/index.js";
import { Percent, emptyBonus, reduced } from "../../src/game/combat/stats.js";
import { Status } from "../../src/game/combat/status.js";
import { Outcome } from "../../src/game/combat/wire.js";
import { MOUNTS, mountsOf } from "../../src/game/mounts/index.js";
import { worldOf, type MonsterObject } from "../../src/game/world/index.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { ask, join, type Player } from "../security/player.js";

const MONSTER = 10260;
const CRITICAL = 10100;
const MINUTE = 60_000;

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
  combat().mayHurt = () => false;
});

const combat = () => combatOf(server.app.ctx);
const world = () => worldOf(server.app.ctx);
const now = () => world().now();
const stats = (p: Player) => combat().derived(p.s);

async function player(): Promise<Player> {
  const p = await join(server, `caps${++round}`);
  Object.assign(p.s.char!, { condition: 200, strength: 90 });
  players.push(p);
  combat().fighter(p.s)!.protectedUntil = 0;
  combat().setVitals(p.s, 2000, 0);
  return p;
}
async function monster(p: Player, hp = 100_000): Promise<MonsterObject> {
  const m = (await world().spawnOnce(p.s, MONSTER))!;
  m.hp = m.maxHp = hp;
  // Shows it to the player, who is told of its blows only then.
  world().tick(now());
  return m;
}
/** Percentages, as a skill gives them; `flat` ones as points. */
const give = (p: Player, id: number, p1: number, flat = false): void => combat().addEffect(p.s, { id, p0: flat ? 1 : 0, p1, p2: 0, ms: MINUTE });
/** The next rolls in order, then 0.5 for good. */
const rolls = (...values: number[]) => void (combat().rng = () => values.shift() ?? 0.5);

/** What one attack of the monster does, with these rolls. */
async function attacked(m: MonsterObject, p: Player, ...r: number[]): Promise<{ outcome: string; value: number }> {
  combat().setVitals(p.s, 2000, 0);
  await ask(p.c);
  combat()["monsterNext"].clear();
  rolls(...r);
  combat().monsterReached(m, world().playerOf(p.s)!, now());
  const out = (await ask(p.c)).find((f) => f.id === ClientMessage.UseItem)!;
  return decodeAttack(new Reader(out), "basic").targets[0]!;
}

test("timed attack speed effects say the time between attacks: -30 is faster and +30 slower, down to 30% and up to 60%", async () => {
  const p = await player();
  const after = (p1: number) => (give(p, Percent.attackSpeed, p1), stats(p).attackSpeed);
  assert.deepEqual([after(-30), after(30)], [1015, 1885]);
  assert.deepEqual([after(-60), after(-95)], [580, 580]);
  assert.deepEqual([after(200), after(900)], [4350, Math.floor(1450 / 0.3)]);
});

test("the server paces basic attacks by the capped speed", async () => {
  const p = await player();
  const m = await monster(p);
  const body = encodeAttack({ casterId: p.id, code: 0, hp: 0, mp: 0, position: { x: 0, y: 0, z: 0 }, targets: [{ objectId: m.id, hp: 0, mp: 0 }] });
  const errorAfter = async (ms: number): Promise<number> => {
    combat().fighter(p.s)!.lastBasic = now() - ms;
    return new Reader((await ask(p.c, { id: ClientMessage.UseItem, body })).find((f: Frame) => f.id === ClientMessage.UseItem)!).u32(24);
  };
  give(p, Percent.attackSpeed, -95);
  // 70% of 580 ms: the slack every attack has. At 95% it would have been 51 ms.
  assert.equal(await errorAfter(200), 125);
  assert.equal(await errorAfter(420), 0);
});

test("movement: at most 50% faster, points and percentages together, never below 30%, and a mount comes on top", async () => {
  const p = await player();
  const body = world().playerOf(p.s)!;
  give(p, Percent.moveSpeed, 40, true);
  assert.deepEqual([stats(p).moveSpeed, body.look.moveSpeed, body.speed], [98, 98, (9.8 * 25) / 1000], "what movement is checked against");
  const mounts = mountsOf(server.app.ctx);
  const was = mounts.mountOf;
  mounts.mountOf = () => MOUNTS[0];
  assert.equal(stats(p).moveSpeed, Math.round(98 * (1 + MOUNTS[0]!.percent / 100)));
  mounts.mountOf = was;
  give(p, Percent.moveSpeed, -95);
  assert.equal(stats(p).moveSpeed, 20);

  const m = await monster(p);
  const slowed = (p1: number): number => {
    m.buffs.set(Status.moveSpeed, { effect: { id: Status.moveSpeed, p0: 0, p1, p2: 0, ms: MINUTE }, until: now() + MINUTE, next: 0 });
    combat()["paceOf"](m, now());
    return m.moveSpeed;
  };
  assert.deepEqual([slowed(-50), slowed(-95)], [Math.round(m.pace * 0.5), Math.round(m.pace * 0.3)]);
});

test("evasion stops at 50%, against monsters and in a duel", async () => {
  const p = await player();
  const m = await monster(p);
  give(p, Percent.evasion, 100);
  assert.deepEqual([(await attacked(m, p, 0.49)).outcome, (await attacked(m, p, 0.5)).outcome], ["miss", "hit"]);
  const rival = await player();
  combat().mayHurt = () => true;
  const body = world().playerOf(p.s)!;
  const outcome = (roll: number) => (rolls(roll), combat().hit(rival.s, body, 0).outcome);
  assert.deepEqual([outcome(0.49), outcome(0.5)], [Outcome.miss, Outcome.hit]);
});

test("damage reduction: the percentage stops at 60%, the flat part comes off after it; everywhere alike", async () => {
  const p = await player();
  const m = await monster(p);
  const { value: bare } = await attacked(m, p);
  const struckFor = (): number => {
    combat().setVitals(p.s, 2000, 0);
    const { hp } = p.s.char!;
    combat().strike(p.s, m, 500, now());
    return hp - p.s.char!.hp;
  };
  const rival = await player();
  combat().mayHurt = () => true;
  const dealt = (): number => (combat().setVitals(p.s, 2000, 0), rolls(), combat().hit(rival.s, world().playerOf(p.s)!, 1000).value);
  const duel = dealt();
  assert.equal(struckFor(), 500);
  give(p, Percent.damageReduction, 90);
  assert.equal((await attacked(m, p)).value, Math.round(bare * 0.4));
  assert.equal(struckFor(), 200);
  assert.ok(Math.abs(dealt() - duel * 0.4) <= 1);
  assert.equal(reduced({ ...emptyBonus(), damageReduction: 30, percent: { [Percent.damageReduction]: 90 } }, 500), 170);
});

test("combo stops at 50%, the whole critical chance at 60%, for players and monsters", async () => {
  const p = await player();
  const m = await monster(p);
  // Rolls: two for the strike, then combo after a basic attack, two more for a second strike, then critical.
  const basic = (...r: number[]) => (rolls(0.5, 0.5, ...r), combat().hit(p.s, m, 0, false, true).outcome);
  const skill = (roll: number) => (rolls(0.5, 0.5, roll), combat().hit(p.s, m, 0).outcome);
  assert.deepEqual([skill(0.099), skill(0.1)], [Outcome.critical, Outcome.hit], "10% without gear");
  give(p, CRITICAL, 50);
  assert.deepEqual([skill(0.59), skill(0.6)], [Outcome.critical, Outcome.hit]);
  give(p, CRITICAL, 100);
  assert.deepEqual([skill(0.59), skill(0.6)], [Outcome.critical, Outcome.hit]);
  give(p, CRITICAL, -100);
  assert.equal(skill(0), Outcome.hit);
  give(p, Percent.combo, 100);
  assert.deepEqual([basic(0.49), basic(0.5)], [Outcome.combo, Outcome.hit]);

  m.buffs.set(Status.critical, { effect: { id: Status.critical, p0: 0, p1: 100, p2: 0, ms: MINUTE }, until: now() + MINUTE, next: 0 });
  assert.deepEqual([(await attacked(m, p, 0.5, 0.59)).outcome, (await attacked(m, p, 0.5, 0.6)).outcome], ["critical", "hit"]);
});

test("thorns give back at most half of a blow", async () => {
  const p = await player();
  const m = await monster(p);
  give(p, Status.reflect, 100);
  const { hp } = m;
  const { value } = await attacked(m, p);
  assert.ok(value > 1);
  assert.equal(hp - m.hp, Math.round(value / 2));
});
