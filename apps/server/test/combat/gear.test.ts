import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { ClientMessage, ServerMessage } from "@laxelore/protocol/ids.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { decodeAttack, decodeMotion, encodeAttack } from "@laxelore/protocol/wire.js";
import { Container } from "../../src/core/characters.js";
import { combatOf, loadBonus } from "../../src/game/combat/index.js";
import { itemData } from "../../src/game/items/data.js";
import { characterItems } from "../../src/game/items/schema.js";
import type { MonsterObject } from "../../src/game/world/index.js";
import { worldOf } from "../../src/game/world/index.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { ask, join, type Player } from "../security/player.js";

const WEAPON = 2;
const OFFHAND = 1;
const RING = 9;
const NECKLACE = 11;
const SPEAR = 1131000;
const RARE_CLAW = 1114301; // 15-18, combo 3%, attack speed 2%, 1050 ms
const RARE_AXE = 1112301; // damage reduction 3%, evasion 3%
const NOVICE_SHIELD = 1191000; // damage reduction 3
const FINE_SHIELD = 1191104; // damage reduction 8, defense 8%
const FINE_CLUB = 1113104; // damage 6%, magic attack 6%
const RARE_STAFF = 1161304; // 40-78 magic, max HP 8%, MP regeneration 8%
const IRON_RING = 3120001; // HP regeneration 6
const NECKLACE_4 = 3130004; // MP regeneration 4
const GUARD_FORM = 3029; // damage reduction 26%, 30 s
const LIGHTNING_WIT = 4039; // evasion 20%, 2 min
const GRACE = 5079; // attack speed -30%, 20 s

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
const stats = (p: Player) => combat().derived(p.s);

async function player(): Promise<Player> {
  const p = await join(server, `gear${++round}`);
  // Level and stats enough for every item here; the class of each one is asked for by `wear`.
  Object.assign(p.s.char!, { level: 30, strength: 90, condition: 90, agility: 90, intelligence: 90, wisdom: 90 });
  players.push(p);
  return p;
}

/** Worn as given, whatever the class: only what the gear does is of interest. */
async function wear(p: Player, gear: Record<number, number>): Promise<void> {
  const { db } = server.app.ctx;
  await db.delete(characterItems).where(and(eq(characterItems.characterId, p.id), eq(characterItems.container, Container.equipment)));
  const rules = await itemData(server.app.ctx);
  for (const [slot, itemId] of Object.entries(gear)) {
    const rule = rules.rule(itemId)!;
    rule.classMask = 0;
    await db.insert(characterItems).values({ characterId: p.id, container: Container.equipment, slot: Number(slot), itemId, count: 1, durability: rule.durability });
  }
  await loadBonus(server.app.ctx, p.s.char!);
}

/** The next rolls in order, then 0.5 for good. */
const rolls = (...values: number[]) => void (combat().rng = () => values.shift() ?? 0.5);

async function monster(p: Player): Promise<MonsterObject> {
  const m = (await world().spawnOnce(p.s, 10001))!;
  m.hp = m.maxHp = 100_000;
  return m;
}

const send = async (p: Player, id: number, code: number, target: number): Promise<Frame[]> => {
  const fighter = combat().fighter(p.s)!;
  fighter.ready.clear();
  fighter.lastBasic = 0;
  const body = encodeAttack({
    ...{ casterId: p.id, code, hp: 0, mp: 0, position: { x: 0, y: 0 } },
    targets: [{ objectId: target, hp: 0, mp: 0 }],
  } as Parameters<typeof encodeAttack>[0]);
  return ask(p.c, { id, body });
};
const struck = (out: Frame[], id: number) => decodeAttack(new Reader(out.find((f) => f.id === id)!), id === ClientMessage.UseSkill ? "skill" : "basic").targets[0]!;

test("a spear's basic attacks and skills are ranged ones, those of bare hands are not", async () => {
  const p = await player();
  p.s.char!.agility = 300;
  const m = await monster(p);
  const basic = async () => (rolls(), struck(await send(p, ClientMessage.UseItem, 0, m.id), ClientMessage.UseItem).value);
  const sized = ([lo, hi]: [number, number]) => Math.round((lo + Math.floor(0.5 * (hi - lo + 1))) * 0.945);
  const skill = () => (rolls(), combat().hit(p.s, m, 0).value);
  assert.deepEqual([await basic(), skill()], [sized(stats(p).meleeAttack), sized(stats(p).meleeAttack)]);
  await wear(p, { [WEAPON]: SPEAR });
  assert.ok(stats(p).rangedAttack[0] > stats(p).meleeAttack[1] * 2);
  assert.deepEqual([await basic(), skill()], [sized(stats(p).rangedAttack), sized(stats(p).rangedAttack)]);
});

test("combo: at its rate a basic attack strikes twice, which the client reads as such", async () => {
  const p = await player();
  await wear(p, { [WEAPON]: RARE_CLAW });
  const m = await monster(p);
  const basic = async (...r: number[]) => (rolls(...r), struck(await send(p, ClientMessage.UseItem, 0, m.id), ClientMessage.UseItem));
  const once = await basic(0.5, 0.5, 0.03);
  assert.equal(once.outcome, "hit");
  const twice = await basic(0.5, 0.5, 0.029);
  assert.deepEqual([twice.outcome, twice.value], ["multihit", once.value * 2]);
  rolls(0.5, 0.5, 0.5, 0);
  assert.equal(combat().hit(p.s, m, 0).value, once.value, "a skill never does");
});

test("attack speed shortens the time between attacks, from a claw and from Grace, and the client is told", async () => {
  const p = await player();
  await wear(p, { [WEAPON]: RARE_CLAW });
  await world().relook(p.s);
  await ask(p.c);
  assert.equal(stats(p).attackSpeed, 1029);
  const motions = (out: Frame[]) => out.filter((f) => f.id === ServerMessage.ChangeMotion).map((f) => decodeMotion(new Reader(f)).attackSpeed);
  Object.assign(p.s.char!, { skills: [GRACE], mp: 400 });
  assert.deepEqual(motions(await send(p, ClientMessage.UseSkill, GRACE, p.id)), [714]);
  combat().tick(world().now() + 20_000);
  assert.deepEqual(motions(await ask(p.c)), [1029]);
});

test("evasion and damage reduction, from gear and from buffs, against a monster's attack", async () => {
  const p = await player();
  const m = await monster(p);
  Object.assign(m, { level: 60 });
  world().tick(world().now());
  let now = world().now() + 60_000;
  const attacked = async (...r: number[]) => {
    const c = p.s.char!;
    combat().setVitals(p.s, 1000, 400);
    await ask(p.c);
    rolls(...r);
    combat().monsterReached(m, world().playerOf(p.s)!, (now += 10_000));
    const out = await ask(p.c);
    const { outcome, value } = struck(out, ServerMessage.UseItem);
    assert.equal(c.hp, 1000 - value);
    return [outcome, value] as const;
  };
  const [, bare] = await attacked();
  assert.ok(bare > 100);

  await wear(p, { [WEAPON]: RARE_AXE });
  assert.deepEqual(await attacked(0.029), ["miss", 0]);
  assert.deepEqual(await attacked(0.03), ["hit", Math.round(bare * 0.97)]);
  await wear(p, { [OFFHAND]: NOVICE_SHIELD });
  assert.deepEqual(await attacked(), ["hit", bare - 3]);
  await wear(p, {});

  Object.assign(p.s.char!, { skills: [GUARD_FORM, LIGHTNING_WIT] });
  await send(p, ClientMessage.UseSkill, GUARD_FORM, p.id);
  await send(p, ClientMessage.UseSkill, LIGHTNING_WIT, p.id);
  assert.deepEqual(await attacked(0.199), ["miss", 0]);
  assert.deepEqual(await attacked(0.2), ["hit", Math.round(bare * 0.74)]);
});

test("percent bonuses raise the whole value: defense, magic attack, damage and max HP", async () => {
  const p = await player();
  const was = stats(p);
  const m = await monster(p);
  await wear(p, { [OFFHAND]: FINE_SHIELD });
  assert.deepEqual([stats(p).defense, stats(p).magicDefense], [Math.round(was.defense * 1.08), Math.round(was.magicDefense * 1.08)]);

  await wear(p, { [WEAPON]: FINE_CLUB });
  assert.deepEqual(stats(p).magicAttack, was.magicAttack.map((v) => Math.round(v * 1.06)));
  const [lo, hi] = stats(p).meleeAttack;
  rolls();
  assert.equal(combat().hit(p.s, m, 10).value, Math.round((Math.round((lo + Math.floor(0.5 * (hi - lo + 1))) * 0.945) + 10) * 1.06));

  await wear(p, { [WEAPON]: RARE_STAFF });
  assert.equal(stats(p).maxHp, Math.round(was.maxHp * 1.08));
  assert.deepEqual(stats(p).magicAttack, [was.magicAttack[0] + 40, was.magicAttack[1] + 78]);
});

test("HP and MP regeneration: points on top of the share, a percentage of it", async () => {
  const p = await player();
  let now = world().now();
  const regained = () => {
    combat().setVitals(p.s, 100, 100);
    combat().tick((now += 10_000));
    return [p.s.char!.hp - 100, p.s.char!.mp - 100];
  };
  const share = () => [stats(p).maxHp, stats(p).maxMp].map((v) => v * 0.05);
  assert.deepEqual(regained(), share().map(Math.round));
  await wear(p, { [RING]: IRON_RING, [NECKLACE]: NECKLACE_4 });
  assert.deepEqual(regained(), share().map((v, i) => Math.round(v) + [6, 4][i]!));
  await wear(p, { [WEAPON]: RARE_STAFF });
  assert.deepEqual(regained(), [Math.round(share()[0]!), Math.round(share()[1]! * 1.08)]);
});
