import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { Reader } from "@laxelore/protocol/reader.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { decodeInventory, decodeItemUpdate, decodeMapItem, decodeMoney, encodeStatPoint } from "@laxelore/protocol/item-codec.js";
import {
  decodeAttack,
  decodeEffectChange,
  decodeExp,
  decodeMonster,
  decodeMyCharacter,
  decodeStats,
  encodeAttack,
  encodeGameServerLogin,
  encodeLogin,
  encodeMove,
  encodeSelectCharacter,
  encodeWarp,
} from "@laxelore/protocol/wire.js";
import { ACCOUNT, PASSWORD, RawClient, startTestServer, whileFailing, type TestServer } from "../helpers.js";
import { Container, insertCharacter } from "../../src/core/characters.js";
import { accounts, characters } from "../../src/core/schema.js";
import * as tables from "../../src/db/tables.js";
import { derive } from "../../src/game/combat/stats.js";
import { combatOf } from "../../src/game/combat/service.js";

interface FixtureFrame {
  line: number;
  dir: "c2s" | "s2c";
  id: number;
  body: string;
}
const fixture = JSON.parse(readFileSync(new URL("../fixtures/combat.json", import.meta.url), "utf8")) as {
  init: Record<string, string>;
  frames: FixtureFrame[];
};
const b64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "base64"));
const at = (line: number, dir: "c2s" | "s2c", id: number): Uint8Array =>
  b64(fixture.frames.find((f) => f.line === line && f.dir === dir && f.id === id)!.body);
const reader = (id: number, body: Uint8Array): Reader => new Reader({ id, body });
const CAPTURED = 4161;
const CELL = 25;
const MIODEN = 40006;
const SPOT = { x: 352.5 * CELL, y: 432.5 * CELL };

let server: TestServer;
let accountId = 0;

before(async () => {
  server = await startTestServer();
  const db = server.app.ctx.db;
  const [acc] = await db.select().from(accounts).where(eq(accounts.name, ACCOUNT));
  accountId = acc!.id;
});

after(async () => {
  await server.stop();
});

async function makeChar(name: string, exp?: number): Promise<number> {
  const me = decodeMyCharacter(reader(31021, b64(fixture.init[31021]!)));
  const bag = decodeInventory(reader(34006, b64(fixture.init[34006]!))).items;
  const st = me.stats;
  await server.app.ctx.db.delete(characters).where(eq(characters.accountId, accountId));
  const made = await insertCharacter(
    server.app.ctx.db,
    {
      accountId,
      slot: 1,
      name,
      tribe: 1,
      classId: st.classId,
      level: st.level,
      exp: exp ?? st.exp,
      money: st.money,
      gender: 1,
      face: 1,
      hairStyle: 1,
      hairColor: 1,
      eye: 1,
      bodySize: 2,
      strength: st.strength,
      condition: st.condition,
      agility: st.agility,
      intelligence: st.intelligence,
      wisdom: st.wisdom,
      statPoints: st.statPoints,
      skillPoints: st.skillPoints,
      hp: st.hp,
      mp: st.mp,
      skills: me.skills,
      mapId: MIODEN,
      x: SPOT.x,
      y: SPOT.y,
    },
    [
      ...me.equipment.flatMap((it, slot) =>
        it ? [{ container: Container.equipment, slot, itemId: it.itemId, count: it.count, durability: it.durability }] : [],
      ),
      ...bag.flatMap((it, slot) => (it ? [{ container: Container.bag, slot, itemId: it.id, count: it.count, durability: it.durability }] : [])),
    ],
  );
  return made.id;
}

async function until(c: RawClient, pred: (f: Frame) => boolean, ms = 3000): Promise<{ before: Frame[]; hit: Frame }> {
  const seen: Frame[] = [];
  const end = Date.now() + ms;
  for (;;) {
    const f = await c.next(Math.max(1, end - Date.now()));
    if (pred(f)) return { before: seen, hit: f };
    seen.push(f);
  }
}

async function drain(c: RawClient, ms: number): Promise<Frame[]> {
  const out: Frame[] = [];
  const end = Date.now() + ms;
  for (;;) {
    const left = end - Date.now();
    if (left <= 0) return out;
    try {
      out.push(await c.next(left));
    } catch {
      return out;
    }
  }
}

async function collect(c: RawClient, ids: number[], n: number): Promise<Frame[]> {
  const out: Frame[] = [];
  while (out.length < n) {
    const f = await c.next();
    if (ids.includes(f.id)) out.push(f);
  }
  return out;
}

async function enter(charId: number): Promise<{ game: RawClient; snapshot: Frame[]; init: Frame }> {
  const enc = server.app.ctx.enc;
  const login = await RawClient.open(`${server.base}/login`);
  await login.next();
  login.send(3000, encodeLogin(ACCOUNT, PASSWORD, enc));
  const token = reader(11001, (await login.next()).body).u32(6);
  login.close();
  const game = await RawClient.open(`${server.base}/game`);
  await game.next();
  game.send(3202, encodeGameServerLogin(token));
  await game.next();
  game.send(3205, encodeSelectCharacter(ACCOUNT, token, 1, charId, enc));
  await game.next();
  game.send(34003, encodeWarp({ charId, serial: 0, tileX: 0, tileY: 0, type: 2, mapId: 0 }));
  let marks = 0;
  const { before: bundle } = await until(game, (f) => f.id === 48110 && ++marks === 2);
  const init = bundle.find((f) => f.id === 31021)!;
  return { game, snapshot: await drain(game, 200), init };
}

function rewrite(body: Uint8Array, charId: number, target?: number): Uint8Array {
  const copy = body.slice();
  const v = new DataView(copy.buffer);
  for (const a of [8, 20, 65, 97]) if (a - 4 + 4 <= copy.length && v.getUint32(a - 4, true) === CAPTURED) v.setUint32(a - 4, charId, true);
  if (target !== undefined) v.setUint32(65 - 4, target, true);
  return copy;
}

const mask = (body: Uint8Array, ...ranges: [number, number][]): string => {
  const copy = body.slice();
  for (const [a, z] of ranges) copy.fill(0, a - 4, z - 4);
  return Buffer.from(copy).toString("hex");
};
const ATTACK_MASK: [number, number][] = [[8, 12], [65, 81]];

test("Fighter stats with gear: levels 1 and 3 as in the capture", () => {
  const base = { classId: 1, strength: 16, condition: 14, agility: 10, intelligence: 7, wisdom: 8 };
  const gear = { stats: [0, 0, 0, 0, 0] as [number, number, number, number, number], melee: [1, 1] as [number, number], ranged: [0, 0] as [number, number], magic: [0, 0] as [number, number], magicAttack: 0, defense: 9, physicalDefense: 0, damage: 0, critical: 0, maxHp: 0, maxMp: 0, range: 0, weight: 0, moveSpeed: 0, attackMs: 1450 };
  const one = derive({ ...base, level: 1 }, gear);
  assert.deepEqual([one.maxHp, one.maxMp, one.maxWeight, one.meleeAttack, one.defense, one.magicDefense], [188, 46, 385, [18, 18], 12, 12]);
  const three = derive({ ...base, level: 3 }, gear);
  assert.deepEqual(
    [three.maxHp, three.maxMp, three.maxWeight, three.meleeAttack, three.rangedAttack, three.magicAttack, three.defense],
    [220, 56, 395, [18, 18], [12, 12], [11, 11], 12],
  );
  assert.equal(derive({ ...base, level: 3 }, { ...gear, defense: 5 }).defense, 8);
});

test("fight, gold, skill, potion and items: same ids, order and layouts as the capture", async () => {
  const charId = await makeChar("Lxcombat1");
  const { game, snapshot, init } = await enter(charId);
  const combat = combatOf(server.app.ctx);
  const session = [...combat.fighters.keys()].find((s) => s.charId === charId)!;
  const fighter = combat.fighter(session)!;
  const { rng } = combat;
  // Nothing but gold drops.
  combat.rng = () => 0.5;
  try {
    const derived = decodeMyCharacter(reader(31021, init.body)).stats;
    const captured = decodeMyCharacter(reader(31021, b64(fixture.init[31021]!))).stats;
    assert.deepEqual(
      [derived.maxHp, derived.maxMp, derived.meleeAttack, derived.rangedAttack, derived.magicAttack, derived.defense, derived.magicDefense, derived.maxWeight],
      [captured.maxHp, captured.maxMp, captured.meleeAttack, captured.rangedAttack, captured.magicAttack, captured.defense, captured.magicDefense, captured.maxWeight],
    );
    const scarecrows = snapshot
      .filter((f) => f.id === 33508)
      .map((f) => decodeMonster(reader(f.id, f.body), false))
      .filter((m) => (m.templateId === 10001 || m.templateId === 10002) && !m.dead)
      .sort((a, z) => Math.hypot(a.position.x - SPOT.x, a.position.y - SPOT.y) - Math.hypot(z.position.x - SPOT.x, z.position.y - SPOT.y));
    assert.ok(scarecrows.length >= 2, "scarecrows in sight");

    const target = scarecrows[0]!.objectId;
    const ask = rewrite(at(11330, "c2s", 34035), charId, target);
    let hp = 103;
    let tail: Frame[] = [];
    let exp = 799;
    for (let i = 0; i < 20 && hp > 0; i++) {
      fighter.lastBasic = -Infinity;
      game.send(34035, ask);
      const { hit } = await until(game, (f) => f.id === 34035);
      assert.equal(hit.body.length + 4, 705);
      if (i === 0) assert.equal(mask(hit.body, ...ATTACK_MASK), mask(at(11331, "s2c", 34035), ...ATTACK_MASK));
      const a = decodeAttack(reader(34035, hit.body), "basic");
      const t = a.targets[0]!;
      assert.equal(a.error, 0);
      assert.equal(t.objectId, target);
      assert.ok(t.outcome === "hit" || t.outcome === "critical");
      assert.equal(t.hp, Math.max(0, hp - t.value));
      hp = t.hp;
      tail = await drain(game, 120);
    }
    assert.equal(hp, 0);
    const captureKill = fixture.frames.filter((f) => f.line === 11344 && f.dir === "s2c").map((f) => f.id);
    const KILL = new Set([33515, 34028, 34026, 34022, 34015, 33504, 34051]);
    assert.deepEqual([34035, ...tail.map((f) => f.id).filter((id) => KILL.has(id))], captureKill);
    const byId = (id: number): Frame => tail.find((f) => f.id === id)!;
    assert.deepEqual(decodeExp(reader(34028, byId(34028).body)), { total: exp + 16, fromKill: true });
    exp += 16;
    const gold = decodeMapItem(reader(33504, byId(33504).body));
    assert.equal(gold.itemId, 70000);
    assert.equal(gold.ownerId, charId);
    assert.ok(gold.count >= 5 && gold.count <= 10);
    assert.equal(reader(33515, byId(33515).body).u32(20), charId);

    const pick = new Uint8Array(at(11358, "c2s", 34045));
    new DataView(pick.buffer).setUint32(18 - 4, gold.objectId, true);
    game.send(34045, rewrite(pick, charId));
    const picked = await collect(game, [34013, 34034, 33512], 3);
    assert.deepEqual(picked.map((f) => f.id), [34013, 34034, 33512]);
    assert.deepEqual(decodeMoney(reader(34013, picked[0]!.body)), { error: 0, storage: false, total: 282 + gold.count });
    assert.equal(mask(picked[1]!.body, [8, 12], [97, 101]), mask(at(11359, "s2c", 34034), [8, 12], [97, 101]));
    assert.equal(reader(33512, picked[2]!.body).u32(16), gold.objectId);

    const second = scarecrows[1]!.objectId;
    const smash = rewrite(at(11364, "c2s", 34036), charId, second);
    game.send(34036, smash);
    const { hit: sk } = await until(game, (f) => f.id === 34036);
    assert.equal(mask(sk.body, ...ATTACK_MASK), mask(at(11365, "s2c", 34036), ...ATTACK_MASK));
    const s1 = decodeAttack(reader(34036, sk.body), "skill");
    assert.equal(s1.casterMp, 48);
    assert.ok(s1.targets[0]!.value >= 15 + 15 - 3);
    game.send(34036, smash);
    const { hit: again } = await until(game, (f) => f.id === 34036);
    assert.notEqual(decodeAttack(reader(34036, again.body), "skill").error, 0);
    await drain(game, 100);

    game.send(34035, rewrite(at(11415, "c2s", 34035), charId));
    const potion = await collect(game, [34035, 34034, 34025], 3);
    assert.deepEqual(potion.map((f) => f.id), [34035, 34034, 34025]);
    assert.equal(mask(potion[0]!.body, [8, 12], [28, 32]), mask(at(11416, "s2c", 34035), [8, 12], [28, 32]));
    assert.equal(mask(potion[1]!.body, [8, 12], [97, 101]), mask(at(11416, "s2c", 34034), [8, 12], [97, 101]));
    assert.equal(mask(potion[2]!.body, [8, 12]), mask(at(11416, "s2c", 34025), [8, 12]));
    assert.equal(decodeEffectChange(reader(34025, potion[2]!.body))?.effect.id, 11011);
    await drain(game, 100);

    for (const [line, defense] of [[11436, 8], [11440, 12]] as const) {
      game.send(34034, rewrite(at(line, "c2s", 34034), charId));
      const { hit: moved } = await until(game, (f) => f.id === 34034);
      const capturedMove = fixture.frames.find((f) => f.line > line && f.dir === "s2c" && f.id === 34034)!;
      assert.equal(mask(moved.body, [8, 12], [20, 24], [97, 101]), mask(b64(capturedMove.body), [8, 12], [20, 24], [97, 101]));
      const { hit: ui } = await until(game, (f) => f.id === 34022);
      const capturedUi = b64(fixture.frames.find((f) => f.line > line && f.dir === "s2c" && f.id === 34022)!.body);
      const UI_MASK: [number, number][] = [[8, 12], [20, 36], [46, 50], [83, 87]];
      assert.equal(mask(ui.body, ...UI_MASK), mask(capturedUi, ...UI_MASK));
      assert.equal(decodeStats(reader(34022, ui.body)).defense, defense);
    }

    for (const line of [11444, 11446]) {
      game.send(34034, rewrite(at(line, "c2s", 34034), charId));
      const { hit: moved } = await until(game, (f) => f.id === 34034);
      const capturedMove = fixture.frames.find((f) => f.line > line && f.dir === "s2c" && f.id === 34034)!;
      assert.equal(mask(moved.body, [8, 12], [20, 24], [97, 101]), mask(b64(capturedMove.body), [8, 12], [20, 24], [97, 101]));
    }
    const bag = await server.app.ctx.db.select().from(tables.characterItems).where(eq(tables.characterItems.characterId, charId));
    assert.equal(bag.find((r) => r.container === Container.bag && r.slot === 7)?.itemId, 5133007);
    assert.equal(bag.find((r) => r.container === Container.equipment && r.slot === 8)?.itemId, 2113001);
    assert.equal(bag.find((r) => r.container === Container.bag && r.slot === 1)?.count, 18);
  } finally {
    combat.rng = rng;
    game.close();
  }
  const end = Date.now() + 2000;
  for (;;) {
    const [row] = await server.app.ctx.db.select().from(characters).where(eq(characters.id, charId));
    if (row && row.exp >= 815) break;
    if (Date.now() > end) assert.fail("character was not saved");
    await new Promise((r) => setTimeout(r, 20));
  }
});

test("Savage Charge lets its caster jump to the target, once and only when accepted", async () => {
  const charId = await makeChar("Lxcombat4");
  await server.app.ctx.db.update(characters).set({ skills: [2050] }).where(eq(characters.id, charId));
  const { game, snapshot } = await enter(charId);
  const combat = combatOf(server.app.ctx);
  const session = [...combat.fighters.keys()].find((s) => s.charId === charId)!;
  const player = combat.w.playerOf(session)!;
  const jumpTo = async (x: number): Promise<number> => {
    const spot = { x, y: SPOT.y, z: 0 };
    game.send(33600, encodeMove({ objectId: charId, destination: spot, current: spot, directionX: 1, directionY: 0 }));
    const warped = (await drain(game, 100)).some((f) => f.id === 34003);
    assert.equal(warped, player.at(combat.w.now()).x !== x);
    return player.at(combat.w.now()).x;
  };
  try {
    const target = snapshot.filter((f) => f.id === 33508).map((f) => decodeMonster(reader(f.id, f.body), false))
      .find((m) => !m.dead && Math.hypot(m.position.x - SPOT.x, m.position.y - SPOT.y) < 250)!;
    const charge = encodeAttack({
      casterId: charId, code: 2050, hp: 0, mp: 0, position: target.position, targets: [{ objectId: target.objectId, hp: 0, mp: 0 }],
    });
    const cast = async (): Promise<number> => {
      game.send(34036, charge);
      return decodeAttack(reader(34036, (await until(game, (f) => f.id === 34036)).hit.body), "skill").error;
    };
    assert.equal(await cast(), 0);
    assert.equal(await jumpTo(SPOT.x + 500), SPOT.x + 500);
    assert.notEqual(await cast(), 0, "still cooling down");
    assert.notEqual(await jumpTo(SPOT.x), SPOT.x);
  } finally {
    game.close();
  }
});

test("equipping in the wrong slot or without the class is rejected", async () => {
  const charId = await makeChar("Lxcombat2");
  const { game } = await enter(charId);
  try {
    const u = decodeItemUpdate(reader(34034, at(11440, "c2s", 34034)));
    const ask = (fromSlot: number, itemId: number, toSlot: number): Uint8Array => {
      const body = rewrite(at(11440, "c2s", 34034), charId);
      const v = new DataView(body.buffer);
      v.setUint8(32 - 4, fromSlot);
      v.setUint32(33 - 4, itemId, true);
      v.setUint8(109 - 4, toSlot);
      return body;
    };
    assert.equal(u.to.container, 3);
    game.send(34034, ask(3, 2123001, 8));
    let { hit } = await until(game, (f) => f.id === 34034);
    assert.notEqual(decodeItemUpdate(reader(34034, hit.body)).error, 0);
    game.send(34034, ask(0, 5111001, 5));
    ({ hit } = await until(game, (f) => f.id === 34034));
    assert.notEqual(decodeItemUpdate(reader(34034, hit.body)).error, 0);
  } finally {
    game.close();
  }
});

test("level up on the final blow: 34028, 34026, 34022, 34023 and 34015 before the drop, as in the capture", async () => {
  const charId = await makeChar("Lxcombat3", 940);
  const { game, snapshot } = await enter(charId);
  const combat = combatOf(server.app.ctx);
  const fighter = combat.fighter([...combat.fighters.keys()].find((s) => s.charId === charId)!)!;
  const rng = combat.rng;
  combat.rng = () => 0.99;
  try {
    const target = snapshot
      .filter((f) => f.id === 33508)
      .map((f) => decodeMonster(reader(f.id, f.body), false))
      .filter((m) => (m.templateId === 10001 || m.templateId === 10002) && !m.dead)
      .sort((a, z) => Math.hypot(a.position.x - SPOT.x, a.position.y - SPOT.y) - Math.hypot(z.position.x - SPOT.x, z.position.y - SPOT.y))[0]!;
    const ask = rewrite(at(11330, "c2s", 34035), charId, target.objectId);
    let tail: Frame[] = [];
    for (let hp = 103, i = 0; hp > 0 && i < 20; i++) {
      fighter.lastBasic = -Infinity;
      game.send(34035, ask);
      const { hit } = await until(game, (f) => f.id === 34035);
      hp = decodeAttack(reader(34035, hit.body), "basic").targets[0]!.hp;
      tail = await drain(game, 120);
    }
    const ids = tail.map((f) => f.id).filter((id) => id !== 33600);
    assert.deepEqual(ids, [33515, 34028, 34026, 34022, 34023, 34015, 33504, 34051]);
    const level = reader(34026, tail.find((f) => f.id === 34026)!.body);
    assert.deepEqual([level.u16(20), level.u16(30)], [4, 15]);
    const ui = decodeStats(reader(34022, tail.find((f) => f.id === 34022)!.body));
    assert.deepEqual([ui.level, ui.maxHp, ui.hp, ui.maxMp], [4, 236, 236, 61]);
    const [row] = await server.app.ctx.db.select().from(characters).where(eq(characters.id, charId));
    assert.deepEqual([row!.level, row!.hp], [4, 236], "saved on level-up, still in the world");
  } finally {
    combat.rng = rng;
    game.close();
  }
});

test("stat points: spent on the server, refused when not allowed, kept across a relog", async () => {
  const charId = await makeChar("Lxstats");
  const db = server.app.ctx.db;
  await db.update(characters).set({ statPoints: 5 }).where(eq(characters.id, charId));
  const row = async () => (await db.select().from(characters).where(eq(characters.id, charId)))[0]!;
  const FIELDS = ["strength", "condition", "agility", "intelligence", "wisdom"] as const;
  const values = (c: Record<(typeof FIELDS)[number] | "statPoints", number>): number[] => [...FIELDS.map((k) => c[k]), c.statPoints];
  let { game, init } = await enter(charId);
  const me = decodeMyCharacter(reader(31021, init.body)).stats;
  const base = values(me);
  const spend = async (stat: number, count: number, owner = charId): Promise<Frame> => {
    const { id, body } = encodeStatPoint(owner, charId, stat, count);
    game.send(id, body);
    return (await until(game, (f) => f.id === 34022 || f.id === 34050)).hit;
  };
  try {
    const refused = async (what: string, stat: number, count: number, owner?: number): Promise<void> => {
      const f = await spend(stat, count, owner);
      assert.deepEqual([f.id, reader(f.id, f.body).u32(16)], [34050, 34027], what);
      assert.deepEqual(values(await row()), base, what);
    };
    await refused("more than available", 1, 6);
    await refused("zero", 1, 0);
    await refused("negative", 1, -1);
    await refused("stat 0", 0, 1);
    await refused("stat 6", 6, 1);
    await refused("another character", 1, 1, charId + 1);
    await whileFailing(db, "update", "characters", () => refused("the save fails", 1, 1));

    const ui = decodeStats(reader(34022, (await spend(2, 2)).body));
    const want = [base[0]!, base[1]! + 2, base[2]!, base[3]!, base[4]!, 3];
    assert.deepEqual(values(ui), want);
    assert.equal(ui.maxHp, me.maxHp + 20);
    const { hit: vitals } = await until(game, (f) => f.id === 34023);
    assert.equal(reader(34023, vitals.body).u16(24), me.maxHp + 20);
    assert.deepEqual(values(await row()), want, "saved at once");
    for (const stat of [1, 3, 5]) assert.equal((await spend(stat, 1)).id, 34022);
    const spent = [base[0]! + 1, base[1]! + 2, base[2]! + 1, base[3]!, base[4]! + 1, 0];
    assert.equal((await spend(4, 1)).id, 34050, "none left");

    game.close();
    ({ game, init } = await enter(charId));
    const again = decodeMyCharacter(reader(31021, init.body)).stats;
    assert.deepEqual(values(again), spent);
  } finally {
    game.close();
  }
});
