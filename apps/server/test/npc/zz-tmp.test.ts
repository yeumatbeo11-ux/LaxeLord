import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { Reader } from "@laxelore/protocol/reader.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { decodeInitCharacter, decodeInventory, encodeMoveItem, makeItem, type Item, type ItemSlot } from "@laxelore/protocol/item-codec.js";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import {
  ProcessRequest,
  decodeMyCharacter,
  encodeGameServerLogin,
  encodeLogin,
  encodeProcessRequest,
  encodeSelectCharacter,
  BAG_SLOTS,
} from "@laxelore/protocol/wire.js";
import { ACCOUNT, PASSWORD, RawClient, whileFailing } from "../helpers.js";
import { ask, loaded } from "../security/player.js";
import { startApp, type App } from "../../src/app.js";
import { openDatabase, type Database } from "../../src/db/client.js";
import { seedAccount, seedGameData } from "../../src/db/seed-data.js";
import { loadConfig } from "../../src/config.js";
import { enterBundle } from "../../src/core/enter.js";
import { insertCharacter, type NewItemRow } from "../../src/core/characters.js";
import { characters } from "../../src/core/schema.js";
import { NpcObject, worldOf } from "../../src/game/world/index.js";
import { combatOf } from "../../src/game/combat/index.js";
import { npcOf, questKill } from "../../src/game/npc/index.js";
import { weightOf } from "../../src/game/items/index.js";
import { Box, Container } from "../../src/game/npc/bag.js";
import { block } from "../../src/game/npc/quests.js";
import { characterQuests, characterStorage } from "../../src/game/npc/schema.js";
import { Process, questProgress } from "../../src/game/npc/wire.js";
import { characterItems } from "../../src/game/items/schema.js";
import { GROUND } from "../../src/game/items/wire.js";

interface FixtureFrame {
  line: number;
  dir: "c2s" | "s2c";
  id: number;
  body: string;
}
type Part = "enter" | "nia" | "niaKills" | "nia2" | "shopPirro" | "learn" | "shopRuiz" | "storage";
const fixture = JSON.parse(readFileSync(new URL("../fixtures/npc.json", import.meta.url), "utf8")) as Record<Part, FixtureFrame[]>;
const bytes = (f: FixtureFrame): Uint8Array => new Uint8Array(Buffer.from(f.body, "base64"));
const reader = (f: Frame): Reader => new Reader(f);

const CHAR = 4161;
const MIODEN = 40006;
const CELL = 25;
const OURS = new Set([34007, 34013, 34015, 34017, 34022, 34026, 34028, 34030, 34031, 34034, 34002]);
const PIRRO = 983;
const RUIZ = 173;
const WHEENA = 153;

let database: Database;
let app: App;
let base = "";
let accountId = 0;

before(async () => {
  process.env.LOG_UNHANDLED = "0";
  database = await openDatabase({ dataDir: "memory" });
  await database.migrate();
  app = await startApp({ database, config: { port: 0, host: "127.0.0.1", databaseUrl: undefined, worldBossMinutes: 0 } });
  base = `ws://127.0.0.1:${app.port}`;
  const cache = loadConfig().cacheDir;
  await seedGameData(database.db, cache);
  accountId = await seedAccount(database.db, ACCOUNT, PASSWORD);
  npcOf(app.ctx).reload();
});

after(async () => {
  await app.stop();
  await database.close();
});

interface Change {
  bag?: (Item | null)[];
  equip?: (Item | null)[];
  level?: number;
  exp?: number;
  statPoints?: number;
  skillPoints?: number;
  money?: number;
  at: [number, number];
}

async function makeLxteste1(change: Change): Promise<void> {
  const db = app.ctx.db;
  await db.delete(characters).where(eq(characters.id, CHAR));
  const init = fixture.enter.find((f) => f.id === 31021)!;
  const inv = fixture.enter.find((f) => f.id === 34006)!;
  const me = decodeMyCharacter(reader({ id: 31021, body: bytes(init) }));
  const equip = change.equip ?? decodeInitCharacter(reader({ id: 31021, body: bytes(init) })).equipment;
  const bag = change.bag ?? decodeInventory(reader({ id: 34006, body: bytes(inv) })).items;
  const rows: NewItemRow[] = [];
  const push = (container: number, list: (Item | null)[]): void =>
    list.forEach((i, slot) => i && rows.push({ container, slot, itemId: i.id, count: i.count, durability: i.durability, intensify: i.intensify, quality: i.quality, options: i.options, text: i.text }));
  push(3, equip);
  push(1, bag);
  const s = me.stats;
  await insertCharacter(
    db,
    {
      id: CHAR,
      accountId,
      slot: 1,
      name: "Lxteste1",
      tribe: 1,
      classId: s.classId,
      level: change.level ?? s.level,
      exp: change.exp ?? s.exp,
      money: change.money ?? s.money,
      gender: 1,
      face: 1,
      faceVariant: 1,
      hairStyle: 1,
      hairColor: 1,
      eye: 1,
      bodySize: 2,
      strength: s.strength,
      condition: s.condition,
      agility: s.agility,
      intelligence: s.intelligence,
      wisdom: s.wisdom,
      statPoints: change.statPoints ?? s.statPoints,
      skillPoints: change.skillPoints ?? s.skillPoints,
      hp: s.hp,
      mp: s.mp,
      mapId: MIODEN,
      x: change.at[0] * CELL,
      y: change.at[1] * CELL,
      skills: me.skills,
    },
    rows,
  );
}

async function leave(c: RawClient): Promise<void> {
  c.close();
  const end = Date.now() + 3000;
  while (app.ctx.online.has(accountId) && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 50));
}

async function enter(): Promise<RawClient> {
  const enc = app.ctx.enc;
  const login = await RawClient.open(`${base}/login`);
  await login.next();
  login.send(3000, encodeLogin(ACCOUNT, PASSWORD, enc));
  const token = reader(await login.next()).u32(6);
  login.close();
  const game = await RawClient.open(`${base}/game`);
  await game.next();
  game.send(3202, encodeGameServerLogin(token));
  await game.next();
  game.send(3205, encodeSelectCharacter(ACCOUNT, token, 1, CHAR, enc));
  await game.next();
  // Until the server is done with it, however long that takes: a frame of the arrival left over would count as an answer.
  await ask(game, loaded());
  return game;
}

function besideNpc(templateId: number): number {
  const w = worldOf(app.ctx);
  const m = w.loaded(MIODEN)!;
  const npc = [...m.objects.values()].find((o): o is NpcObject => o instanceof NpcObject && o.templateId === templateId)!;
  assert.ok(npc, `NPC ${templateId} on the map`);
  const session = app.ctx.online.get(accountId)!;
  const now = w.now();
  w.playerOf(session)!.place(npc.at(now), now);
  return npc.id;
}

async function ours(c: RawClient, n: number): Promise<Frame[]> {
  const out: Frame[] = [];
  while (out.length < n) {
    const f = await c.next(3000).catch((e: Error) => {
      throw new Error(`${e.message}; received ${out.map((g) => g.id).join(",")}`);
    });
    if (OURS.has(f.id)) out.push(f);
  }
  return out;
}

const hex = (b: Uint8Array, ranges: [number, number][] = []): string => {
  const copy = b.slice();
  for (const [a, z] of ranges) copy.fill(0, a - 4, z - 4);
  return Buffer.from(copy).toString("hex");
};

const CHAR_UI_MASK: [number, number][] = [[46, 50], [95, 197]];
const WEIGHT: [number, number] = [83, 87];

function patch(body: Uint8Array, a: number, from: number, to: number): Uint8Array {
  const out = body.slice();
  const v = new DataView(out.buffer);
  if (v.getUint32(a - 4, true) === from) v.setUint32(a - 4, to, true);
  return out;
}

interface Replay {
  npcAt?: Record<number, number[]>;
  npcs?: Record<number, number>;
  weight?: boolean;
  skip?: (f: FixtureFrame) => boolean;
  ignore?: Set<number>;
  then?: (f: FixtureFrame) => void | Promise<void>;
}

async function replay(c: RawClient, part: FixtureFrame[], opts: Replay = {}): Promise<number> {
  const fix = (id: number, body: Uint8Array): Uint8Array => {
    let out = body;
    for (const a of opts.npcAt?.[id] ?? []) for (const [from, to] of Object.entries(opts.npcs ?? {})) out = patch(out, a, Number(from), to);
    return out;
  };
  let compared = 0;
  for (let i = 0; i < part.length; i++) {
    const f = part[i]!;
    if (f.dir !== "c2s" || opts.skip?.(f)) continue;
    const expected: FixtureFrame[] = [];
    for (let k = i + 1; k < part.length && part[k]!.dir === "s2c"; k++) {
      if (OURS.has(part[k]!.id) && !opts.ignore?.has(part[k]!.line)) expected.push(part[k]!);
    }
    c.send(f.id, fix(f.id, bytes(f)));
    const got = await ours(c, expected.length).catch((e: Error) => {
      throw new Error(`line ${f.line} (${f.id}): ${e.message}`);
    });
    assert.deepEqual(got.map((g) => g.id), expected.map((e) => e.id), `ids after line ${f.line}`);
    expected.forEach((e, k) => {
      if (e.id === 34002) return;
      const mask = e.id === 34022 ? [...CHAR_UI_MASK, ...(opts.weight ? [] : [WEIGHT])] : [];
      const want = fix(e.id, bytes(e));
      assert.equal(hex(got[k]!.body, mask), hex(want, mask), `${e.id} from line ${e.line}`);
      compared++;
    });
    await opts.then?.(f);
  }
  return compared;
}

/** The monster hit in the recording. */
const HIT = 1222;
const weightIn = (frames: Frame[]): number => reader(frames.findLast((f) => f.id === 34022)!).u32(WEIGHT[0]);

test("Nia's quests: accept, skill progress, turn in and rewards", async () => {
  await makeLxteste1({ at: [357, 450] });
  const c = await enter();
  besideNpc(41325);
  const w = worldOf(app.ctx);
  const target = (await w.spawnOnce(app.ctx.online.get(accountId)!, 10001))!;
  target.hp = target.maxHp = 10_000;
  const n = await replay(c, fixture.nia, {
    weight: true,
    ignore: new Set([7442]),
    npcs: { [HIT]: target.id },
    npcAt: { 34036: [65] },
    then: (f) => {
      if (f.line !== 7426) return;
      w.removeObject(target);
      app.ctx.online.get(accountId)!.char!.exp += 16;
    },
  });
  assert.equal(n, 23);

  const session = app.ctx.online.get(accountId)!;
  const npc = npcOf(app.ctx);
  const kills = fixture.niaKills.filter((f) => f.id === 34031);
  for (const want of kills) {
    const [got] = await questKill(npc, session, 10001);
    assert.equal(hex(got!.body), hex(bytes(want)), `34031 from line ${want.line}`);
  }
  Object.assign(session.char!, { exp: 364, money: 72 });
  const m = await replay(c, fixture.nia2, {
    weight: true,
    // The rest was recorded at the next quest NPC.
    then: async (f) => {
      if (f.line === 7819) besideNpc(41222);
      // The weight with the quest's items, which the original did not tell.
      if (f.line === 7819 || f.line === 7897) assert.equal(weightIn(await ours(c, 1)), await weightOf(app.ctx, CHAR));
    },
  });
  assert.equal(m, 24);
  const rows = await app.ctx.db.select().from(characterQuests).where(eq(characterQuests.characterId, CHAR));
  assert.deepEqual(
    rows.filter((r) => r.state === 2).map((r) => r.questId).sort(),
    [10010, 10060, 10070, 10080, 10090],
  );
  assert.deepEqual(rows.filter((r) => r.state === 1).map((r) => r.questId).sort(), [10100, 10110]);
  await leave(c);
});

test("Pirro's shop: buy, sell, buy back and repair", async () => {
  const bag: (Item | null)[] = Array(60).fill(null);
  [0, 1, 2, 4].forEach((slot) => (bag[slot] = makeItem(5111002, 5)));
  bag[3] = { ...makeItem(2180001), durability: 25 };
  const init = fixture.enter.find((f) => f.id === 31021)!;
  const equip = decodeInitCharacter(reader({ id: 31021, body: bytes(init) })).equipment;
  equip[2] = { ...equip[2]!, durability: 20 };
  await makeLxteste1({ bag, equip, level: 3, exp: 519, statPoints: 10, skillPoints: 3, money: 157, at: [349, 296] });
  const c = await enter();
  const pirro = besideNpc(41121);
  const n = await replay(c, fixture.shopPirro, {
    npcs: { [PIRRO]: pirro },
    npcAt: { 34034: [20, 97], 34017: [48] },
    skip: (f) => f.id === 34065,
  });
  assert.equal(n, 15);
  await leave(c);
});

test("a broken weapon counts again as soon as it is repaired", async () => {
  const init = fixture.enter.find((f) => f.id === 31021)!;
  const equip = decodeInitCharacter(reader({ id: 31021, body: bytes(init) })).equipment;
  equip[2] = { ...equip[2]!, durability: 0 };
  await makeLxteste1({ equip, level: 3, money: 500, at: [349, 296] });
  const c = await enter();
  const pirro = besideNpc(41121);
  const me = app.ctx.online.get(accountId)!.char!;
  const attack = (): number => app.ctx.rules.deriveStats(me).meleeAttack[1];
  const broken = attack();
  c.send(ClientMessage.ProcessRequest, patch(encodeProcessRequest(CHAR, Process.repairAll), 48, 0, pirro));
  const got = await ours(c, 3);
  assert.ok(attack() > broken, `attack stayed ${broken}`);
  const shown = got.find((f) => f.id === 34022)!;
  assert.equal(reader(shown).u16(95 + 6), attack());
  await leave(c);
});

test("Ruiz's shop: potions stack and the rest goes to the first free slot", async () => {
  const bag: (Item | null)[] = Array(60).fill(null);
  bag[0] = makeItem(5111001, 19);
  for (let slot = 1; slot < 8; slot++) bag[slot] = makeItem(5112001, 1);
  await makeLxteste1({ bag, level: 3, exp: 619, statPoints: 10, skillPoints: 1, money: 184, at: [203, 228] });
  const c = await enter();
  const ruiz = besideNpc(41142);
  const n = await replay(c, fixture.shopRuiz, { npcs: { [RUIZ]: ruiz }, npcAt: { 34034: [20, 97] }, skip: (f) => f.id === 34065 });
  assert.ok(n >= 6, `${n} frames compared`);
  await leave(c);
});

test("master Krion: learn Dragon Wing Strike with 3 points", async () => {
  await makeLxteste1({ level: 3, skillPoints: 3, at: [145, 351] });
  const c = await enter();
  besideNpc(41211);
  assert.equal(await replay(c, fixture.learn), 1);
  const [row] = await app.ctx.db.select().from(characters).where(eq(characters.id, CHAR));
  assert.deepEqual(row!.skills, [2000, 2010]);
  assert.equal(row!.skillPoints, 1);
  await leave(c);
});

test("Wheena's storage: open, store and take out an item and gold", async () => {
  const bag: (Item | null)[] = Array(60).fill(null);
  bag[0] = makeItem(5111001, 10);
  bag[3] = { ...makeItem(2123001), durability: 28 };
  await makeLxteste1({ bag, level: 3, exp: 759, statPoints: 10, skillPoints: 1, money: 262, at: [348, 248] });
  await app.ctx.db.delete(characterStorage).where(eq(characterStorage.characterId, CHAR));
  const c = await enter();
  const wheena = besideNpc(41180);
  const n = await replay(c, fixture.storage, { npcs: { [WHEENA]: wheena }, npcAt: { 34065: [8] } });
  assert.equal(n, 9);
  const [kept] = await app.ctx.db.select().from(characterStorage).where(eq(characterStorage.characterId, CHAR));
  assert.equal(kept?.money, 0);
  await leave(c);
});

/** What an economy operation may touch, as the DB has it. */
async function stored() {
  const { db } = app.ctx;
  const [row] = await db.select().from(characters).where(eq(characters.id, CHAR));
  const items = await db.select().from(characterItems).where(eq(characterItems.characterId, CHAR)).orderBy(characterItems.id);
  const quests = await db.select().from(characterQuests).where(eq(characterQuests.characterId, CHAR));
  const { money, exp, level, statPoints, skillPoints, skills } = row!;
  return { money, exp, level, statPoints, skillPoints, skills, items, quests };
}

const frameAt = (part: Part, line: number): FixtureFrame => fixture[part].find((f) => f.line === line && f.dir === "c2s")!;

test("a buy that fails after the item was added leaves gold and bag as they were; the next one works", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  await makeLxteste1({ bag: Array(60).fill(null), level: 3, money: 500, at: [349, 296] });
  const c = await enter();
  const pirro = besideNpc(41121);
  const s = app.ctx.online.get(accountId)!;
  const request = frameAt("shopPirro", 8033);
  const body = patch(bytes(request), 20, PIRRO, pirro);
  await app.ctx.saves.save(s.char!);
  const before = await stored();
  await whileFailing(app.ctx.db, "update", "characters", async () => {
    c.send(request.id, body);
    const [refused] = await ours(c, 1);
    assert.deepEqual([refused!.id, reader(refused!).u16(18)], [34034, 130]);
  });
  assert.equal(log.mock.callCount(), 1);
  assert.equal(s.char!.money, 500);
  assert.deepEqual(await stored(), before);

  c.send(request.id, body);
  await ours(c, 3);
  const after = await stored();
  assert.ok(after.money < 500);
  assert.equal(after.money, s.char!.money);
  assert.equal(after.items.length, before.items.length + 1);
  await leave(c);
});

test("a quest turn-in that fails or has no room for every reward grants nothing", async (t) => {
  t.mock.method(console, "error", () => {});
  const bag: (Item | null)[] = Array.from({ length: BAG_SLOTS }, () => makeItem(2180001));
  bag[59] = null;
  await makeLxteste1({ bag, level: 1, exp: 0, money: 10, at: [357, 450] });
  await app.ctx.db.insert(characterQuests).values({ characterId: CHAR, questId: 10010, state: 1, progress: [0, 0, 0, 0] });
  const n = npcOf(app.ctx);
  const q = (await n.tables()).quests.get(10010)!;
  const real = { ...q };
  const c = await enter();
  besideNpc(41325);
  const s = app.ctx.online.get(accountId)!;
  const request = frameAt("nia", 7392);
  const refused = async (): Promise<void> => {
    c.send(request.id, bytes(request));
    const [f] = await ours(c, 1);
    assert.deepEqual([f!.id, reader(f!).u32(16)], [34017, 1]);
  };
  const live = () => {
    const { money, exp, level, statPoints, skillPoints, skills } = s.char!;
    return { money, exp, level, statPoints, skillPoints, skills, quest: structuredClone(n.session(s).quests!.get(10010)) };
  };
  try {
    await app.ctx.saves.save(s.char!);
    const [before, memory] = [await stored(), live()];
    // One free slot: each reward fits alone, not both.
    Object.assign(q, { items: [[2180001, 1], [2123001, 1]], money: 40, exp: 5000 });
    await refused();
    assert.deepEqual([await stored(), live()], [before, memory]);

    q.items = [[2180001, 1]];
    await whileFailing(app.ctx.db, "update", "characters", refused);
    assert.deepEqual([await stored(), live()], [before, memory]);

    c.send(request.id, bytes(request));
    await ours(c, 6);
    const after = await stored();
    assert.deepEqual([after.money, after.exp, after.quests[0]!.state], [50, 5000, 2]);
    assert.ok(after.level > 1);
    assert.equal(after.items.length, before.items.length + 1);
    const { quest, ...row } = live();
    assert.deepEqual(row, { money: after.money, exp: after.exp, level: after.level, statPoints: after.statPoints, skillPoints: after.skillPoints, skills: after.skills });
    assert.equal(quest!.state, 2);
  } finally {
    Object.assign(q, real);
    await leave(c);
  }
});

test("the rates multiply what a quest gives, and only that", async (t) => {
  await makeLxteste1({ level: 1, exp: 0, money: 10, at: [357, 450] });
  await app.ctx.db.insert(characterQuests).values({ characterId: CHAR, questId: 10010, state: 1, progress: [0, 0, 0, 0] });
  const q = (await npcOf(app.ctx).tables()).quests.get(10010)!;
  const [real, { expRate, goldRate }] = [{ ...q }, app.ctx.config];
  t.after(() => {
    Object.assign(q, real);
    Object.assign(app.ctx.config, { expRate, goldRate });
  });
  Object.assign(q, { exp: 5, money: 7 });
  Object.assign(app.ctx.config, { expRate: 2.5, goldRate: 1e12 });
  const c = await enter();
  besideNpc(41325);
  const request = frameAt("nia", 7392);
  await ask(c, { id: request.id, body: bytes(request) });
  const { exp, money } = app.ctx.online.get(accountId)!.char!;
  assert.deepEqual([exp, money], [13, 10 + 0xffffffff]);
  await leave(c);
  assert.equal((await stored()).money, 10 + 0xffffffff);
});

test("a level from a quest heals the living, and who is dead or dies meanwhile stays dead and can revive", async () => {
  await makeLxteste1({ level: 1, exp: 0, at: [357, 450] });
  const n = npcOf(app.ctx);
  const combat = combatOf(app.ctx);
  const c = await enter();
  const s = app.ctx.online.get(accountId)!;
  const live = s.char!;
  const die = (): void => {
    combat.setVitals(s, 0, live.mp);
    combat.die(s, 0);
  };
  const staysDeadUntilRevived = async (): Promise<void> => {
    assert.deepEqual([live.hp, live.state], [0, 9]);
    await ask(c, { id: ClientMessage.ProcessRequest, body: encodeProcessRequest(CHAR, ProcessRequest.reviveOnTheSpot) });
    assert.ok(live.hp > 0 && live.state === 0, "revived");
  };
  try {
    die();
    await n.transact(s, (op) => n.gainExp(op, 5000));
    assert.equal(live.exp, 5000);
    assert.ok(live.level > 1);
    await staysDeadUntilRevived();

    let was = live.level;
    await n.transact(s, async (op) => {
      const out = await n.gainExp(op, 50_000);
      die();
      return out;
    });
    assert.ok(live.level > was);
    await staysDeadUntilRevived();

    was = live.level;
    await n.transact(s, (op) => n.gainExp(op, 500_000));
    assert.ok(live.level > was);
    const { maxHp, maxMp } = app.ctx.rules.deriveStats(live);
    const { look } = worldOf(app.ctx).playerOf(s)!;
    assert.deepEqual([live.hp, live.mp, look.hp, look.maxHp], [maxHp, maxMp, maxHp, maxHp]);
  } finally {
    await leave(c);
  }
});

test("quests are neither accepted nor turned in far from their NPC", async () => {
  await makeLxteste1({ level: 1, exp: 0, money: 10, at: [349, 296] });
  const c = await enter();
  const s = app.ctx.online.get(accountId)!;
  await app.ctx.saves.save(s.char!);
  const request = frameAt("nia", 7392);
  const send = async (process: number): Promise<number> => {
    const body = bytes(request);
    new DataView(body.buffer).setUint32(16, process, true);
    c.send(request.id, body);
    const [f] = await ours(c, 1);
    assert.equal(f!.id, 34017);
    return reader(f!).u32(16);
  };
  const fresh = await stored();
  assert.equal(await send(Process.accept), 1);
  assert.deepEqual(await stored(), fresh);

  await app.ctx.db.insert(characterQuests).values({ characterId: CHAR, questId: 10010, state: 1, progress: [0, 0, 0, 0] });
  npcOf(app.ctx).session(s).quests = undefined;
  const active = await stored();
  assert.equal(await send(Process.complete), 1);
  assert.deepEqual(await stored(), active);
  assert.equal(s.char!.money, 10);

  // The same message works at the NPC, so distance was the reason.
  besideNpc(41325);
  c.send(request.id, bytes(request));
  await ours(c, 4);
  assert.equal((await stored()).quests[0]!.state, 2);
  await leave(c);
});

test("a collect quest counts its item as soon as it is picked up, and no longer once it is stored", async () => {
  const [quest, item] = [10510, 6100041];
  await makeLxteste1({ bag: Array(60).fill(null), level: 5, money: 262, at: [348, 248] });
  await app.ctx.db.insert(characterQuests).values({ characterId: CHAR, questId: quest, state: 1, progress: [20, 0, 0, 7] });
  const c = await enter();
  const n = npcOf(app.ctx);
  const s = app.ctx.online.get(accountId)!;
  n.session(s).storageNpc = besideNpc(41180);
  const w = worldOf(app.ctx);
  const q = (await n.tables()).quests.get(quest)!;
  const slot = (owner: number, container: number, id?: number): ItemSlot => ({ owner, container, slot: 0, item: id ? makeItem(id) : null });
  const pick = (itemId: number): void => {
    const g = w.dropItem(MIODEN, w.playerOf(s)!.at(w.now()), itemId, 1, 0)!;
    const { id, body } = encodeMoveItem(CHAR, slot(g.id, GROUND, itemId), slot(CHAR, Box.bag));
    c.send(id, body);
  };
  const counted = async (left: number): Promise<void> => {
    let [got] = await ours(c, 1);
    while (got!.id !== 34031) [got] = await ours(c, 1);
    assert.deepEqual(got, questProgress(CHAR, quest, block(q, { state: 1, progress: [left, 0, 0, 7] })));
  };
  pick(item);
  await counted(19);
  assert.deepEqual((await stored()).quests[0]!.progress, [19, 0, 0, 7]);
  const { id, body } = encodeMoveItem(CHAR, slot(CHAR, Box.bag, item), slot(CHAR, Box.storage));
  c.send(id, body);
  await counted(20);
  pick(5111002);
  const got = await ours(c, 2);
  assert.deepEqual(got.map((f) => f.id), [34034, 34022]);
  const weight = await weightOf(app.ctx, CHAR);
  assert.ok(weight > 0);
  assert.equal(weightIn(got), weight, "the weight is told after a pick-up");
  await assert.rejects(ours(c, 1), /no frame in time/, "nothing changed for the quest");
  await leave(c);
});

test("storing gold that fails halfway keeps it in the bag", async (t) => {
  t.mock.method(console, "error", () => {});
  await makeLxteste1({ level: 3, money: 262, at: [348, 248] });
  const c = await enter();
  const s = app.ctx.online.get(accountId)!;
  npcOf(app.ctx).session(s).storageNpc = besideNpc(41180);
  const request = frameAt("storage", 9490);
  await whileFailing(app.ctx.db, "update", "characters", async () => {
    c.send(request.id, bytes(request));
    const [f] = await ours(c, 1);
    assert.deepEqual([f!.id, reader(f!).u32(16)], [34013, 703]);
  });
  assert.equal(s.char!.money, 262);
  assert.equal((await stored()).money, 262);
  assert.deepEqual(await app.ctx.db.select().from(characterStorage).where(eq(characterStorage.characterId, CHAR)), []);
  await leave(c);
});

test("fits counts what stacks take before asking for free slots", async () => {
  const data = await npcOf(app.ctx).tables();
  const most = data.maxStack(5111002);
  assert.ok(most > 1);
  const bag: (Item | null)[] = Array.from({ length: BAG_SLOTS }, () => makeItem(2180001));
  bag[0] = makeItem(5111002, most - 1);
  bag[1] = null;
  await makeLxteste1({ bag, at: [357, 450] });
  const box = await Container.open(app.ctx.db, CHAR, 1);
  assert.equal(box.fits([[5111002, 1], [2180001, 1]], data), true);
  assert.equal(box.fits([[5111002, 1], [5111002, 1], [2180001, 1]], data), false);
  assert.equal(box.fits([[5111002, most + 1]], data), true);
  assert.equal(box.fits([[5111002, most + 2]], data), false);
});

test("the dead use neither shop nor storage nor quest NPCs", async () => {
  const bag: (Item | null)[] = Array(60).fill(null);
  bag[0] = makeItem(5111001, 10);
  bag[1] = { ...makeItem(2180001), durability: 5 };
  await makeLxteste1({ bag, level: 3, exp: 519, money: 5000, at: [349, 296] });
  await app.ctx.db.delete(characterStorage).where(eq(characterStorage.characterId, CHAR));
  await app.ctx.db.insert(characterQuests).values({ characterId: CHAR, questId: 10010, state: 1, progress: [0, 0, 0, 0] });
  const c = await enter();
  const n = npcOf(app.ctx);
  const s = app.ctx.online.get(accountId)!;
  const pirro = besideNpc(41121);
  n.remember(s, pirro, { item: makeItem(5111002, 1), price: 1 });
  const slot = (owner: number, container: number, at: number, item: Item | null): ItemSlot => ({ owner, container, slot: at, item });
  const process = (what: number, ...at: [number, number][]): Frame => {
    const body = encodeProcessRequest(CHAR, what);
    const v = new DataView(body.buffer, body.byteOffset);
    for (const [a, value] of at) v.setUint32(a - 4, value, true);
    return { id: ClientMessage.ProcessRequest, body };
  };
  const quest = (what: number): Frame => {
    const body = bytes(frameAt("nia", 7392));
    new DataView(body.buffer).setUint32(16, what, true);
    return { id: 34017, body };
  };
  const shop = [
    { id: 34034, body: patch(bytes(frameAt("shopPirro", 8033)), 20, PIRRO, pirro) },
    encodeMoveItem(CHAR, slot(CHAR, Box.bag, 0, makeItem(5111001, 10)), slot(pirro, Box.shop, 0, null)),
    process(Process.buyBack, [48, pirro], [88, 5111002], [92, 0]),
    process(Process.repairAll, [48, pirro]),
    process(Process.repair, [48, pirro], [88, Box.bag], [92, 1]),
  ];
  const storage = [
    encodeMoveItem(CHAR, slot(CHAR, Box.bag, 0, makeItem(5111001, 10)), slot(CHAR, Box.storage, 0, null)),
    { id: 34045, body: bytes(frameAt("storage", 9490)) },
  ];
  const quests = [quest(Process.complete), quest(Process.abandon)];
  const { maxHp } = app.ctx.rules.deriveStats(s.char!);
  const places: [number, Frame[]][] = [[41121, shop], [41180, storage], [41325, quests]];
  await app.ctx.saves.save(s.char!);
  const before = await stored();
  s.char!.hp = 0;
  for (const [npc, requests] of places) {
    const id = besideNpc(npc);
    if (requests === storage) n.session(s).storageNpc = id;
    for (const [i, f] of requests.entries()) {
      const out = (await ask(c, f)).filter((g) => OURS.has(g.id));
      assert.equal(out.length, 1, `${npc} request ${i} gets one refusal, not ${out.map((g) => g.id)}`);
      assert.deepEqual(await stored(), before, `${npc} request ${i}`);
    }
  }
  const opened = async () => { const o = await ask(c, { id: 34065, body: patch(bytes(frameAt("storage", fixture.storage.find((f) => f.id === 34065)!.line)), 8, WHEENA, besideNpc(41180)) }); console.log("OPENED", o.map((f) => f.id).join()); return o.length; };
  const closed = await opened();
  // The same messages from the living all do something, so death was the reason.
  s.char!.hp = maxHp;
  assert.ok((await opened()) > closed, "the storage opens");
  let last = before;
  for (const [npc, requests] of places) {
    besideNpc(npc);
    const again = requests === shop ? [shop[4]!, shop[2]!, shop[1]!, shop[0]!] : requests === storage ? [storage[1]!] : [quests[1]!];
    for (const f of again) {
      await ask(c, f);
      const now = await stored();
      assert.notDeepEqual(now, last, `${npc}: ${f.id}`);
      last = now;
    }
  }
  await leave(c);
});

test("a skill quest counts a cast that worked, and none that was refused", async () => {
  const quest = 10070;
  await makeLxteste1({ level: 1, at: [357, 450] });
  await app.ctx.db.insert(characterQuests).values({ characterId: CHAR, questId: quest, state: 1, progress: [1, 0, 0, 0] });
  const c = await enter();
  const s = app.ctx.online.get(accountId)!;
  const w = worldOf(app.ctx);
  const request = frameAt("nia", 7426);
  const left = () => npcOf(app.ctx).session(s).quests!.get(quest)!.progress[0];
  const cast = async (target: number): Promise<void> => {
    combatOf(app.ctx).fighter(s)!.ready.clear();
    await ask(c, { id: request.id, body: patch(bytes(request), 65, HIT, target) });
    await new Promise((r) => setTimeout(r, 50));
  };
  const near = (await w.spawnOnce(s, 10001))!;
  near.hp = near.maxHp = 10_000;
  await cast(HIT);
  assert.equal(left(), 1, "nobody there");
  const { mp } = s.char!;
  s.char!.mp = 0;
  await cast(near.id);
  assert.equal(left(), 1, "without the MP");
  s.char!.mp = mp;
  const at = near.at(w.now());
  w.playerOf(s)!.place({ x: at.x + 60 * CELL, y: at.y }, w.now());
  await cast(near.id);
  assert.equal(left(), 1, "out of reach");
  w.playerOf(s)!.place(at, w.now());
  s.char!.mp = mp;
  await cast(near.id);
  for (let i = 0; i < 100 && left() !== 0; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(left(), 0);
  w.removeObject(near);
  await leave(c);
});

test("the skill quest of every class counts any class skill, an attack or one on oneself, and no other code", async () => {
  const quest = 10070;
  const gauge = 11670;
  await makeLxteste1({ level: 1, at: [357, 450] });
  await app.ctx.db.insert(characterQuests).values([quest, gauge].map((questId) => ({ characterId: CHAR, questId, state: 1, progress: [1, 0, 0, 0] })));
  const c = await enter();
  const s = app.ctx.online.get(accountId)!;
  const combat = combatOf(app.ctx);
  const target = (await worldOf(app.ctx).spawnOnce(s, 10001))!;
  target.hp = target.maxHp = 10_000;
  const request = frameAt("nia", 7426);
  const used = reader({ id: request.id, body: bytes(request) }).u32(16);
  const npcs = npcOf(app.ctx);
  const left = (id: number) => npcs.session(s).quests!.get(id)!.progress[0];
  const { skills } = await combat.data();
  const onSelf = [...skills.values()].find((k) => k.code >= 8000 && k.target === "self" && !k.passive && !k.costHp)!.code;
  // The Magician's first attack, the Fighter's at the next rank, and a buff.
  for (const code of [8000, 2001, onSelf]) {
    npcs.session(s).quests!.get(quest)!.progress = [1, 0, 0, 0];
    s.char!.skills = [code];
    s.char!.mp = 1000;
    combat.fighter(s)!.ready.clear();
    await ask(c, { id: request.id, body: patch(patch(bytes(request), 16, used, code), 65, HIT, target.id) });
    for (let i = 0; i < 50 && left(quest) !== 0; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(left(quest), 0, `skill ${code}`);
    assert.equal(left(gauge), 1, "gauge skills are others");
  }
  worldOf(app.ctx).removeObject(target);
  await leave(c);
});

test("giving up a quest takes its items back and tells the weight", async () => {
  const q = [...(await npcOf(app.ctx).tables()).quests.values()].find((d) => !d.what && d.bring.length)!;
  const bag: (Item | null)[] = Array(60).fill(null);
  q.bring.forEach(([id, count], i) => (bag[i] = makeItem(id, count)));
  await makeLxteste1({ bag, level: 3, at: [357, 450] });
  await app.ctx.db.insert(characterQuests).values({ characterId: CHAR, questId: q.id, state: 1, progress: [0, 0, 0, 0] });
  const c = await enter();
  const body = bytes(frameAt("nia", 7392));
  const v = new DataView(body.buffer);
  v.setUint32(16, Process.abandon, true);
  v.setUint32(84, q.id, true);
  const out = await ask(c, { id: 34017, body });
  assert.deepEqual((await stored()).quests, []);
  assert.equal((await stored()).items.filter((i) => i.container === Box.bag).length, 0);
  assert.equal(weightIn(out), await weightOf(app.ctx, CHAR));
  await leave(c);
});

test("the weight at login is that of the whole inventory", async () => {
  // Nothing in the bag: what is worn counts.
  await makeLxteste1({ bag: Array(60).fill(null), level: 3, at: [357, 450] });
  const weight = await weightOf(app.ctx, CHAR);
  assert.ok(weight > 0);
  const c = await enter();
  const s = app.ctx.online.get(accountId)!;
  const frames = await enterBundle(app.ctx, s);
  assert.deepEqual(frames.filter((f) => f.id === 34006).map((f) => decodeInventory(reader(f)).weight), [weight]);
  await leave(c);
});
