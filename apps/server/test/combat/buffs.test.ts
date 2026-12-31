import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { ClientMessage, ServerMessage } from "@laxelore/protocol/ids.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { HandshakeResult, HandshakeStage, HandshakeType, PartyRequest } from "@laxelore/protocol/party.js";
import { Reader } from "@laxelore/protocol/reader.js";
import {
  decodeAttack,
  decodeEffectChange,
  decodeMotion,
  decodePlayer,
  decodeStats,
  decodeVitals,
  encodeAttack,
} from "@laxelore/protocol/wire.js";
import { combatOf } from "../../src/game/combat/index.js";
import { Effects } from "../../src/game/combat/service.js";
import { partyOf } from "../../src/game/party/index.js";
import { WorldMessage } from "../../src/game/world/wire.js";
import { worldOf } from "../../src/game/world/index.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { CELL, TWILIGHT, ask, create, enter, join, place, type Player } from "../security/player.js";

const PRIEST = 8;
const ATTACK_10 = 9030;
const ATTACK_60 = 9039;
const DEFENSE_10 = 9040;
const HEAL_100 = 9020;
const PARTY_HEAL_100 = 9080;
const MAX_HP_50 = 9090;
const HASTE_20 = 3080;
const HP_TO_MP = 8090;
const RAGE = 2090;
const ATTACK_POWER = 10050;
const MINUTE = 60_000;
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
const stats = (p: Player) => combat().derived(p.s);

async function player(...skills: number[]): Promise<Player> {
  const p = await join(server, `buff${++round}`);
  Object.assign(p.s.char!, { classId: PRIEST, skills, mp: 46 });
  players.push(p);
  return p;
}

function party(a: Player, ...others: Player[]): void {
  const parties = partyOf(server.app.ctx);
  for (const b of others) {
    const names = { type: HandshakeType.party, senderKey: a.id, senderName: a.s.char!.name, targetKey: b.id, targetName: b.s.char!.name, bet: 0, flags: 0 };
    parties.invites.handshake(a.s, { ...names, stage: HandshakeStage.ask, result: 0 });
    parties.invites.handshake(b.s, { ...names, stage: HandshakeStage.answer, result: HandshakeResult.none });
    parties.request(a.s, { result: 0, subtype: PartyRequest.partyJoin, keyA: 0, nameA: "", keyB: 0, nameB: "", arg: 0, arg2: 0 });
  }
  assert.equal(parties.online(a.s)!.length, 1 + others.length);
}

const cast = async (p: Player, code: number, ...targets: number[]): Promise<Frame[]> => {
  combat().fighter(p.s)!.ready.clear();
  p.s.char!.mp = 46;
  const body = encodeAttack({
    ...{ casterId: p.id, code, hp: 0, mp: 0, position: { x: 0, y: 0 } },
    targets: targets.map((objectId) => ({ objectId, hp: 0, mp: 0 })),
  } as Parameters<typeof encodeAttack>[0]);
  return ask(p.c, { id: ClientMessage.UseSkill, body });
};
/** Without the protection after arriving. */
const effects = (out: Frame[]) =>
  out
    .filter((f) => f.id === ServerMessage.UpdateEffect && new Reader(f).u16(20) !== Effects.arrival)
    .map((f) => ({ ...decodeEffectChange(new Reader(f))!, who: new Reader(f).u32(8) }));
const answer = (out: Frame[]) => decodeAttack(new Reader(out.find((f) => f.id === ClientMessage.UseSkill)!), "skill");
const errorOf = (out: Frame[]): number => new Reader(out.find((f) => f.id === ClientMessage.UseSkill)!).u32(24);
/** The stat panel's numbers come a DB read after the buff. */
async function panel(p: Player) {
  for (;;) {
    const f = await p.c.next();
    if (f.id === ServerMessage.UpdateCharUi) return decodeStats(new Reader(f));
  }
}

test("Devil's Guidance: icon, stats and damage for the Priest and its party in reach, for a minute", async () => {
  const [priest, near, far, stranger] = [await player(ATTACK_10), await player(), await player(), await player()];
  party(priest, near, far);
  const w = world();
  place(server, far, X + 31 * CELL, Y);
  w.tick(w.now());
  await Promise.all(players.map((p) => ask(p.c)));
  combat().rng = () => 0.5;
  const monster = (await w.spawnOnce(priest.s, 10001))!;
  const damage = (p: Player): number => {
    monster.hp = monster.maxHp = 10_000;
    return combat().hit(p.s, monster, 0).value;
  };
  const was = players.map((p) => [stats(p).meleeAttack, stats(p).magicAttack, damage(p)] as const);

  // What the client names is not who gets it.
  const out = await cast(priest, ATTACK_10, stranger.id);
  assert.deepEqual(answer(out).targets.map((t) => [t.objectId, t.hp]), [[priest.id, 188], [near.id, 188]]);
  for (const seen of [out, await ask(near.c), await ask(stranger.c)]) {
    assert.deepEqual(
      effects(seen).map((e) => [e.who, e.effect?.id, e.op, e.effect?.remainingMs]),
      [[priest.id, ATTACK_POWER, "added", MINUTE], [near.id, ATTACK_POWER, "added", MINUTE]],
    );
  }
  for (const [i, more] of [10, 10, 0, 0].entries()) {
    const [melee, magic, hit] = was[i]!;
    const now = stats(players[i]!);
    assert.deepEqual([now.meleeAttack, now.magicAttack], [melee.map((v) => v + more), magic.map((v) => v + more)]);
    if (more) assert.ok(damage(players[i]!) >= hit + 9, "the damage follows");
    else assert.equal(damage(players[i]!), hit);
  }

  await cast(priest, ATTACK_10, priest.id);
  assert.equal(stats(near).meleeAttack[0], was[1]![0][0] + 10, "cast again it does not stack");
  assert.deepEqual(effects(await ask(near.c)).map((e) => e.op), ["refreshed", "refreshed"]);

  combat().tick(w.now() + MINUTE);
  assert.deepEqual(effects(await ask(near.c)).map((e) => [e.who, e.effect?.id, e.op]), [
    [priest.id, ATTACK_POWER, "removed"],
    [near.id, ATTACK_POWER, "removed"],
  ]);
  for (const [i, p] of players.entries()) assert.equal(damage(p), was[i]![2]);
});

test("the stat panel is sent anew when a buff comes and goes, and defense counts both ways", async () => {
  const p = await player(DEFENSE_10);
  const { defense, magicDefense } = stats(p);
  p.c.send(ClientMessage.UseSkill, encodeAttack({ casterId: p.id, code: DEFENSE_10, hp: 0, mp: 0, position: { x: 0, y: 0 }, targets: [] } as never));
  await panel(p);
  assert.deepEqual([stats(p).defense, stats(p).magicDefense], [defense + 10, magicDefense + 10]);
  combat().tick(world().now() + MINUTE);
  await panel(p);
  assert.deepEqual([stats(p).defense, stats(p).magicDefense], [defense, magicDefense]);
});

test("heals go to the chosen player in reach, or to the party, and never past the maximum or to the dead", async () => {
  const [priest, hurt, dead] = [await player(HEAL_100, PARTY_HEAL_100), await player(), await player()];
  const { maxHp } = stats(hurt);
  const hp = (p: Player, value: number) => combat().setVitals(p.s, value, 46);
  const refused = async (id: number): Promise<void> => {
    assert.equal(errorOf(await cast(priest, HEAL_100, id)), 54);
    assert.equal(priest.s.char!.mp, 46, "and costs nothing");
  };
  hp(hurt, 20);
  let out = await cast(priest, HEAL_100, hurt.id);
  assert.deepEqual([hurt.s.char!.hp, priest.s.char!.mp], [120, 34]);
  assert.deepEqual(answer(out).targets.map((t) => [t.objectId, t.hp]), [[hurt.id, 120]]);
  assert.equal(decodeVitals(new Reader((await ask(hurt.c)).filter((f) => f.id === ServerMessage.UpdateHpMp).at(-1)!)).hp, 120);
  await cast(priest, HEAL_100, hurt.id);
  assert.equal(hurt.s.char!.hp, maxHp);

  hp(hurt, 20);
  hp(dead, 0);
  await refused(dead.id);
  await refused((await world().spawnOnce(priest.s, 10001))!.id);
  await refused(123);
  place(server, hurt, X + 18 * CELL, Y);
  await refused(hurt.id);
  assert.equal(hurt.s.char!.hp, 20);

  place(server, hurt, X + 29 * CELL, Y);
  party(priest, hurt, dead);
  hp(priest, 50);
  // A higher level's cost than a new character can pay.
  (await combat().data()).skills.get(PARTY_HEAL_100)!.costMp = 40;
  out = await cast(priest, PARTY_HEAL_100, priest.id);
  assert.deepEqual([priest, hurt, dead].map((p) => p.s.char!.hp), [150, 120, 0]);

  hp(hurt, 20);
  await world().teleport(hurt.s, TWILIGHT, { x: X, y: Y });
  await refused(hurt.id);
  await cast(priest, PARTY_HEAL_100, priest.id);
  assert.equal(hurt.s.char!.hp, 20, "another map");
});

test("max HP: back within the old maximum at the end; death takes buffs, leaving the game does not", async () => {
  const p = await player(MAX_HP_50, ATTACK_60);
  const { maxHp, meleeAttack } = stats(p);
  (await combat().data()).skills.get(MAX_HP_50)!.costMp = 10;
  await cast(p, MAX_HP_50, p.id);
  assert.equal(stats(p).maxHp, maxHp + 50);
  combat().setVitals(p.s, maxHp + 50, 46);
  combat().tick(world().now() + 5 * MINUTE);
  assert.deepEqual([p.s.char!.hp, stats(p).maxHp], [maxHp, maxHp]);

  (await combat().data()).skills.get(ATTACK_60)!.costMp = 10;
  await cast(p, ATTACK_60, p.id);
  assert.equal(stats(p).meleeAttack[0], meleeAttack[0] + 60);
  combat().setVitals(p.s, 0, 0);
  combat().die(p.s, p.id);
  assert.deepEqual(effects(await ask(p.c)).map((e) => e.op).at(-1), "removed");
  assert.equal(stats(p).meleeAttack[0], meleeAttack[0]);

  combat().setVitals(p.s, 100, 46);
  await cast(p, ATTACK_60, p.id);
  const { name } = p.s.char!;
  p.c.close();
  while (server.app.ctx.inWorld(name)) await new Promise((done) => setTimeout(done, 10));
  const again = await enter(server, name, p.id);
  players.push(again);
  const left = combat().fighter(again.s)!.buffs.get(ATTACK_POWER)!.until - world().now();
  assert.ok(left > 0 && left < MINUTE);
  assert.equal(stats(again).meleeAttack[0], meleeAttack[0] + 60);
});

test("who meets a buffed player later sees the buff in the frame that brings it, with the time left", async () => {
  const p = await player(ATTACK_10);
  await cast(p, ATTACK_10, p.id);
  const name = `buff${++round}`;
  const id = await create(server, name);
  const late = await enter(server, name, id);
  players.push(late);
  const [frame] = world().viewer(late.s)!.known.has(p.id) ? [world().playerOf(p.s)!.create(true, world().now(), server.app.ctx.enc)] : [];
  assert.equal(frame!.id, WorldMessage.playerPresent);
  const [seen, ...more] = decodePlayer(new Reader(frame!), false).effects;
  assert.deepEqual([seen!.id, seen!.params, more.length], [ATTACK_POWER, [1, 10, 0], 0]);
  assert.ok(seen!.remainingMs! > 0 && seen!.remainingMs! <= MINUTE);
});

test("haste: client and server take the new speed at once", async () => {
  const p = await player(HASTE_20);
  const motions = (out: Frame[]) => out.filter((f) => f.id === ServerMessage.ChangeMotion).map((f) => decodeMotion(new Reader(f)).moveSpeed);
  assert.deepEqual(motions(await cast(p, HASTE_20, p.id)), [85]);
  const body = world().playerOf(p.s)!;
  assert.equal(body.speed, (8.5 * CELL) / 1000);
  combat().tick(world().now() + 10_000);
  assert.deepEqual(motions(await ask(p.c)), [65]);
  assert.equal(body.speed, (6.5 * CELL) / 1000);
});

test("Ill Omen costs its HP and is refused without it; Bloodthirsty Roar drains HP while it lasts, but not the last", async () => {
  const p = await player(HP_TO_MP, RAGE);
  combat().setVitals(p.s, 188, 46);
  await cast(p, HP_TO_MP, p.id);
  assert.deepEqual([p.s.char!.hp, p.s.char!.mp], [128, 46]);
  combat().setVitals(p.s, 60, 0);
  assert.equal(errorOf(await cast(p, HP_TO_MP, p.id)), 125);
  assert.equal(p.s.char!.hp, 60);

  const { meleeAttack } = stats(p);
  assert.equal(effects(await cast(p, RAGE, p.id)).length, 3);
  assert.equal(stats(p).meleeAttack[0], meleeAttack[0] + 10);
  combat().fighter(p.s)!.nextRegen = Infinity;
  combat().tick(world().now() + 5000);
  assert.equal(p.s.char!.hp, 50);
  combat().tick(world().now() + MINUTE);
  assert.equal(p.s.char!.hp, 1);
  assert.equal(stats(p).meleeAttack[0], meleeAttack[0]);
});
