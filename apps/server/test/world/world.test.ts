import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { ServerMessage } from "@laxelore/protocol/ids.js";
import { Reader } from "@laxelore/protocol/reader.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { decodeMonster, decodeNpc, decodePlayer, decodeMove, encodeGameServerLogin, encodeLogin, encodeMove, encodeSelectCharacter, encodeWarp } from "@laxelore/protocol/wire.js";
import { ACCOUNT, PASSWORD, RawClient, startTestServer, whileFailing, type TestServer } from "../helpers.js";
import { insertCharacter, loadItems } from "../../src/core/characters.js";
import { accounts, characters } from "../../src/core/schema.js";
import { seedAccount } from "../../src/db/seed-data.js";
import { observed } from "../../src/game/world/data.js";
import { applyShift, gateBetween, gateShift } from "../../src/game/world/gates.js";
import { MonsterObject, worldOf } from "../../src/game/world/index.js";
import { MapInstance } from "../../src/game/world/maps.js";
import { NpcObject, PlayerObject, type PlayerLook } from "../../src/game/world/objects.js";
import type { GameSession } from "../../src/core/session.js";

interface FixtureFrame {
  t: number;
  dir: "c2s" | "s2c";
  id: number;
  body: string;
}
const fixture = JSON.parse(readFileSync(new URL("../fixtures/world.json", import.meta.url), "utf8")) as Record<
  "enter" | "cross" | "portal",
  { map: number; at?: number[]; money?: number; frames: FixtureFrame[] }
>;
const bytes = (f: FixtureFrame): Uint8Array => new Uint8Array(Buffer.from(f.body, "base64"));
const reader = (f: Frame): Reader => new Reader(f);
const CELL = 25;
const OTHER = "lxworld2";

let server: TestServer;
let accountId = 0;
let otherId = 0;
let slot = 0;

before(async () => {
  server = await startTestServer();
  const db = server.app.ctx.db;
  const [acc] = await db.select().from(accounts).where(eq(accounts.name, ACCOUNT));
  accountId = acc!.id;
  otherId = await seedAccount(db, OTHER, PASSWORD);
});

after(async () => {
  await server.stop();
});

async function makeChar(owner: number, mapId: number, x: number, y: number, money = 0): Promise<number> {
  const db = server.app.ctx.db;
  slot++;
  const made = await insertCharacter(
    db,
    {
      accountId: owner,
      slot: (slot % 5) + 1,
      name: `Lxw${slot}`,
      tribe: 1,
      classId: 1,
      gender: 1,
      face: 1,
      hairStyle: 1,
      hairColor: 1,
      eye: 1,
      bodySize: 2,
      strength: 16,
      condition: 14,
      agility: 10,
      intelligence: 7,
      wisdom: 8,
      hp: 188,
      mp: 46,
      money,
      mapId,
      x: x * CELL,
      y: y * CELL,
    },
    [],
  );
  return made.id;
}

async function dropChars(owner: number): Promise<void> {
  await server.app.ctx.db.delete(characters).where(eq(characters.accountId, owner));
}

type Row = typeof characters.$inferSelect;

async function saved(charId: number, ok: (c: Row) => boolean): Promise<Row> {
  const end = Date.now() + 2000;
  for (;;) {
    const [row] = await server.app.ctx.db.select().from(characters).where(eq(characters.id, charId));
    if (row && ok(row)) return row;
    if (Date.now() > end) throw new Error(`character ${charId} was not saved`);
    await new Promise((r) => setTimeout(r, 20));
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

async function until(c: RawClient, pred: (f: Frame) => boolean, ms = 3000): Promise<{ before: Frame[]; hit: Frame }> {
  const before: Frame[] = [];
  const end = Date.now() + ms;
  for (;;) {
    const f = await c.next(Math.max(1, end - Date.now()));
    if (pred(f)) return { before, hit: f };
    before.push(f);
  }
}

async function enter(account: string, charId: number): Promise<{ game: RawClient; snapshot: Frame[] }> {
  const enc = server.app.ctx.enc;
  const login = await RawClient.open(`${server.base}/login`);
  await login.next();
  login.send(3000, encodeLogin(account, PASSWORD, enc));
  const token = reader(await login.next()).u32(6);
  login.close();
  const game = await RawClient.open(`${server.base}/game`);
  await game.next();
  game.send(3202, encodeGameServerLogin(token));
  await game.next();
  game.send(3205, encodeSelectCharacter(account, token, 1, charId, enc));
  await game.next();
  game.send(34003, encodeWarp({ charId, serial: 0, tileX: 0, tileY: 0, type: 2, mapId: 0 }));
  let marks = 0;
  await until(game, (f) => f.id === 48110 && ++marks === 2);
  return { game, snapshot: await drain(game, 150) };
}

const patrolled = (mapId: number): Set<number> => new Set(Object.keys(observed.maps[mapId]?.patrols ?? {}).map(Number));

async function patrolTemplates(mapId: number): Promise<Set<number>> {
  const m = await worldOf(server.app.ctx).map(mapId);
  const idx = patrolled(mapId);
  return new Set(m!.data.npcs.filter((_, i) => idx.has(i)).map((n) => n.npcId));
}

const mask = (body: Uint8Array, ...ranges: [number, number][]): string => {
  const copy = body.slice();
  for (const [a, b] of ranges) copy.fill(0, a - 4, b - 4);
  return Buffer.from(copy).toString("hex");
};

test("view by 30-cell sectors and gate shift", () => {
  const p = { x: 357 * CELL, y: 450 * CELL };
  const at = (x: number, y: number) => new NpcObject(1, 1, { x: x * CELL, y: y * CELL });
  assert.equal(MapInstance.sees(p, at(276, 456), 0), true);
  assert.equal(MapInstance.sees(p, at(269, 456), 0), false);
  assert.equal(MapInstance.sees(p, at(419, 539), 0), true);
  assert.equal(MapInstance.sees(p, at(420, 450), 0), false);
  const q = applyShift(gateShift(gateBetween(40006, 40003)!)!, 498.6 * CELL, 310 * CELL);
  assert.deepEqual([Math.round((q.x / CELL) * 10) / 10, Math.round((q.y / CELL) * 10) / 10], [583, 41.6]);
  const back = applyShift(gateShift(gateBetween(40003, 40006)!)!, q.x, q.y);
  assert.deepEqual([Math.round((back.x / CELL) * 10) / 10, Math.round((back.y / CELL) * 10) / 10], [498.6, 310]);
});

test("snapshot on entering Mioden: same NPCs and scarecrows, same bytes", async () => {
  const { map, at, frames } = fixture.enter;
  const charId = await makeChar(accountId, map, at![0]!, at![1]!);
  const { game, snapshot } = await enter(ACCOUNT, charId);
  game.close();
  await dropChars(accountId);

  const theirs = frames.map((f) => ({ id: f.id, body: bytes(f) }));
  const patrol = await patrolTemplates(map);
  const monsters = (list: Frame[]) => new Map(list.filter((f) => f.id === 33508).map((f) => {
    const m = decodeMonster(reader(f), false);
    return [`${m.templateId}@${m.position.x},${m.position.y}`, f];
  }));
  const a = monsters(snapshot);
  const b = monsters(theirs);
  assert.deepEqual([...a.keys()].sort(), [...b.keys()].sort());
  for (const [k, f] of b) {
    if (decodeMonster(reader(f), false).hp !== decodeMonster(reader(f), false).maxHp) continue;
    assert.equal(mask(a.get(k)!.body, [60, 64]), mask(f.body, [60, 64]), `33508 ${k}`);
    assert.equal(reader(a.get(k)!).u32(60) % 10, 2);
  }
  const npcs = (list: Frame[]) => new Map(list.filter((f) => f.id === 33509).map((f) => [decodeNpc(reader(f), false).templateId, f] as const).filter(([t]) => !patrol.has(t)));
  const mine = npcs(snapshot);
  const official = npcs(theirs);
  assert.deepEqual([...mine.keys()].sort(), [...official.keys()].sort());
  for (const [t, f] of official) {
    assert.equal(mask(mine.get(t)!.body, [16, 20]), mask(f.body, [16, 20]), `33509 ${t}`);
    assert.equal(reader(mine.get(t)!).u32(16) % 10, 3);
  }
});

test("crossing Mioden → Twilight Forest: 48271, snapshot of the new map and the wrapped old one", async () => {
  const charId = await makeChar(accountId, 40006, 498.6, 310);
  const { game } = await enter(ACCOUNT, charId);
  const frames = fixture.cross.frames;
  for (const f of frames.filter((x) => x.dir === "c2s")) {
    const body = bytes(f);
    new DataView(body.buffer).setUint32(4, charId, true);
    game.send(f.id, body);
  }
  const { hit } = await until(game, (f) => f.id === 48271);
  const after = await drain(game, 150);
  await saved(charId, (c) => c.mapId === 40003);
  game.close();
  await dropChars(accountId);

  const theirs = frames.filter((f) => f.dir === "s2c").map((f) => ({ id: f.id, body: bytes(f) }));
  assert.equal(mask(hit.body, [8, 12]), mask(theirs[0]!.body, [8, 12]));
  const raw = (list: Frame[]) => new Map(list.filter((f) => f.id === 33509).map((f) => [decodeNpc(reader(f), false).templateId, f]));
  const a = raw(after);
  const b = raw(theirs);
  assert.deepEqual([...a.keys()].sort(), [...b.keys()].sort());
  for (const [t, f] of b) assert.equal(mask(a.get(t)!.body, [16, 20]), mask(f.body, [16, 20]), `33509 ${t}`);
  assert.equal(after.filter((f) => f.id === 33508 || f.id === 33502).length, 0);
  const patrol = await patrolTemplates(40006);
  const wrapped = (list: Frame[]) =>
    new Map(
      list
        .filter((f) => f.id === 48272 && reader(f).u32(20) === 33509)
        .map((f) => [reader(f).u32(40), f] as const)
        .filter(([t]) => !patrol.has(t)),
    );
  const c = wrapped(after);
  const d = wrapped(theirs);
  assert.deepEqual([...c.keys()].sort(), [...d.keys()].sort());
  for (const [t, f] of d) {
    assert.equal(reader(c.get(t)!).u32(16), 40006);
    assert.equal(mask(c.get(t)!.body, [36, 40]), mask(f.body, [36, 40]), `48272/33509 ${t}`);
  }
});

test("a gate far away does not let anyone cross", async () => {
  const charId = await makeChar(accountId, 40006, 357, 450);
  const { game } = await enter(ACCOUNT, charId);
  const cross = fixture.cross.frames.find((f) => f.dir === "c2s" && f.id === 48271)!;
  game.send(cross.id, bytes(cross));
  const { hit } = await until(game, (f) => f.id === 48271);
  assert.deepEqual([reader(hit).u32(16), reader(hit).u32(20)], [40003, 1]);
  const w = worldOf(server.app.ctx);
  const session = server.app.ctx.online.get(accountId)!;
  assert.equal(w.playerOf(session)!.mapId, 40006);
  assert.equal(session.char!.mapId, 40006);
  game.close();
  await dropChars(accountId);
});

test("Captain Leo's portal: gold, everything vanishes, Warp type 4 and Elf Island snapshot", async () => {
  const { map, at, money, frames } = fixture.portal;
  const charId = await makeChar(accountId, map, at![0]!, at![1]!, money);
  const { game } = await enter(ACCOUNT, charId);
  const patch = (f: FixtureFrame): Uint8Array => {
    const body = bytes(f);
    const view = new DataView(body.buffer);
    view.setUint32(4, charId, true);
    view.setUint32(12, charId, true);
    return body;
  };
  const theirs = frames.filter((f) => f.dir === "s2c").map((f) => ({ id: f.id, body: bytes(f) }));
  const [request, loaded] = frames.filter((f) => f.dir === "c2s");
  game.send(34003, patch(request!));
  const money1 = await until(game, (f) => f.id === 34013);
  const warp = await until(game, (f) => f.id === 34003);
  assert.equal(mask(money1.hit.body, [8, 12]), mask(theirs[0]!.body, [8, 12]));
  assert.ok(warp.before.length > 0 && warp.before.every((f) => f.id === 33512 || f.id === 33600));
  const official4 = theirs.find((f) => f.id === 34003)!;
  assert.equal(mask(warp.hit.body, [8, 12], [16, 20]), mask(official4.body, [8, 12], [16, 20]));
  game.send(34003, patch(loaded!));
  const warp2 = await until(game, (f) => f.id === 34003);
  const after = await drain(game, 150);
  const row = await saved(charId, (c) => c.mapId === 40001);
  assert.equal(row.money, money! - 30);
  game.close();
  const official2 = theirs.filter((f) => f.id === 34003)[1]!;
  assert.equal(mask(warp2.hit.body, [8, 12], [16, 20]), mask(official2.body, [8, 12], [16, 20]));
  assert.equal(after[0]?.id, 34023);
  await dropChars(accountId);
  const npc = (list: Frame[], still: boolean) =>
    new Set(
      list
        .filter((f) => f.id === 33509)
        .map((f) => decodeNpc(reader(f), false))
        .filter((n) => !still || (n.position.x === n.destination.x && n.position.y === n.destination.y))
        .map((n) => n.templateId),
    );
  const mine = npc(after, false);
  const listed = new Set((await worldOf(server.app.ctx).map(40001))!.data.npcs.map((n) => n.npcId));
  for (const t of npc(theirs, true)) if (listed.has(t)) assert.ok(mine.has(t), `NPC ${t} on arrival`);
  for (const t of mine) assert.ok(npc(theirs, false).has(t), `extra NPC ${t}`);
});

test("two players: presence, movement, jump and leave", async () => {
  const a = await makeChar(accountId, 40006, 300, 300);
  const b = await makeChar(otherId, 40006, 305, 300);
  const A = await enter(ACCOUNT, a);
  const B = await enter(OTHER, b);
  const seen = B.snapshot.filter((f) => f.id === 33507).map((f) => decodePlayer(reader(f), false));
  assert.deepEqual(seen.map((p) => [p.objectId, p.name]), [[a, "Lxw" + (slot - 1)]]);
  const fresh = await until(A.game, (f) => f.id === 33501);
  assert.equal(decodePlayer(reader(fresh.hit), true).objectId, b);

  const move = new Uint8Array(53);
  const v = new DataView(move.buffer);
  v.setUint32(0, 57, true);
  v.setUint32(4, a, true);
  v.setFloat32(12, 310 * CELL, true);
  v.setFloat32(16, 300 * CELL, true);
  v.setFloat32(28, 300 * CELL, true);
  v.setFloat32(32, 300 * CELL, true);
  v.setFloat32(44, 1, true);
  move[52] = 1;
  A.game.send(33600, move);
  const got = await until(B.game, (f) => f.id === 33600 && reader(f).u32(8) === a);
  assert.equal(Buffer.from(got.hit.body).toString("hex"), Buffer.from(move).toString("hex"));
  assert.deepEqual(decodeMove(reader(got.hit)).destination, { x: 310 * CELL, y: 300 * CELL, z: 0 });

  B.game.send(33603, move.slice().fill(0, 4, 8));
  const jump = await until(A.game, (f) => f.id === 33603);
  assert.equal(reader(jump.hit).u32(8), b);

  const w = worldOf(server.app.ctx);
  const player = w.playerOf(server.app.ctx.online.get(accountId)!)!;
  player.place({ x: 100 * CELL, y: 100 * CELL }, w.now());
  await until(B.game, (f) => f.id === 33512 && reader(f).u32(16) === a);
  await until(A.game, (f) => f.id === 33512 && reader(f).u32(16) === b);

  player.place({ x: 300 * CELL, y: 300 * CELL }, w.now());
  await until(B.game, (f) => f.id === 33501 && reader(f).u32(60) === a);
  A.game.close();
  await until(B.game, (f) => f.id === 33512 && reader(f).u32(16) === a);
  B.game.close();
  const row = await saved(a, (c) => c.lastSeenAt !== null);
  assert.deepEqual([row.x / CELL, row.y / CELL], [300, 300]);
  await dropChars(accountId);
  await dropChars(otherId);
});

const moveTo = (charId: number, at: [number, number], to = at): Uint8Array =>
  encodeMove({ objectId: charId, destination: { x: to[0], y: to[1], z: 0 }, current: { x: at[0], y: at[1], z: 0 }, directionX: 1, directionY: 0 });

test("a teleporting client is put back with Warp type 2 and nobody sees the jump", async () => {
  const [x, y] = [300 * CELL, 300 * CELL];
  const a = await makeChar(accountId, 40006, 300, 300);
  const b = await makeChar(otherId, 40006, 305, 300);
  const A = await enter(ACCOUNT, a);
  const B = await enter(OTHER, b);
  const w = worldOf(server.app.ctx);
  const player = w.playerOf(server.app.ctx.online.get(accountId)!)!;
  const seen = async (): Promise<number[][]> =>
    (await drain(B.game, 150)).filter((f) => f.id === 33600 && reader(f).u32(8) === a).map((f) => [reader(f).f32(32), reader(f).f32(36)]);
  const warps = async (): Promise<Frame[]> => (await drain(A.game, 50)).filter((f) => f.id === 34003);
  await drain(A.game, 50);

  A.game.send(33600, moveTo(a, [x + 1000, y]));
  A.game.send(33600, moveTo(a, [x + 1016, y]));
  assert.deepEqual(await seen(), [[x, y]]);
  const back = await warps();
  assert.equal(back.length, 1, "moves already on their way must not warp again");
  const r = reader(back[0]!);
  assert.deepEqual([r.u16(22), r.u16(24), r.u16(26), r.u16(28)], [300, 300, 2, 40006]);
  assert.deepEqual(player.at(w.now()), { x, y });

  A.game.send(33600, moveTo(a, [x, y], [x + 250, y]));
  assert.deepEqual(await seen(), [[x, y]]);
  A.game.send(33600, moveTo(a, [x + 20, y], [x + 20, y + 100]));
  assert.deepEqual(await seen(), [[x + 20, y]]);
  assert.deepEqual(await warps(), []);

  A.game.close();
  B.game.close();
  await new Promise((done) => setTimeout(done, 200));
  await dropChars(accountId);
  await dropChars(otherId);
});

test("what a player may claim: its speed, the slack, one leap", () => {
  const look = { moveSpeed: 65 } as PlayerLook;
  const born = (): PlayerObject => new PlayerObject({ objectId: 1 } as GameSession, { x: 0, y: 0 }, look, 300);
  const at = (x: number, y = 0) => ({ x, y });
  const PER_S = 162.5;

  const long = born();
  assert.ok(long.claim(at(5000), 0, at(0)));
  assert.ok(long.claim(at(5000, 500), 20_000, at(20 * PER_S)), "a long straight walk without a word");
  assert.ok(long.claim(at(0), 25_000, at(20 * PER_S)), "a client that stood still in a hidden tab is behind, not cheating");

  const idle = born();
  assert.ok(!idle.claim(at(301), 3_600_000, at(301)), "standing does not save up a teleport");
  assert.ok(idle.claim(at(299), 3_600_000, at(299)));
  assert.ok(!idle.claim(at(350), 3_600_010, at(350)), "the slack is spent");

  const fast = born();
  let t = 0;
  while (t < 60_000 && fast.claim(at(fast.from.x + PER_S * 0.2), t, at(fast.from.x + PER_S * 0.2))) t += 100;
  assert.ok(t < 5000, `twice the speed lasted ${t} ms`);

  const circling = born();
  for (let ms = 0; ms < 60_000; ms += 200) {
    const turn = (ms * PER_S) / 200_000;
    const p = at(200 * Math.sin(turn), 200 - 200 * Math.cos(turn));
    const stalled = ms % 10_000 < 1500 ? ms - (ms % 10_000) + 1500 : ms;
    assert.ok(circling.claim(at(p.x + 300 * Math.cos(turn), p.y + 300 * Math.sin(turn)), stalled, p), `stick held in a circle, 1.5 s of lag every 10 s: ${ms} ms`);
  }

  const leaper = born();
  leaper.allowLeap(400, 2000);
  assert.ok(leaper.claim(at(650), 100, at(650)));
  assert.ok(!leaper.claim(at(1300), 200, at(1300)), "one leap per skill");
  leaper.allowLeap(400, 2000);
  assert.ok(!leaper.claim(at(1300), 2001, at(1300)), "too late");
});

test("scarecrow dies, corpse vanishes and another spawns at the same spot; item on the ground", async () => {
  const w = worldOf(server.app.ctx);
  Object.assign(w.timing, { corpseMs: 150, respawnMs: 300 });
  const charId = await makeChar(accountId, 40006, 357, 450);
  const { game, snapshot } = await enter(ACCOUNT, charId);
  const first = decodeMonster(reader(snapshot.find((f) => f.id === 33508)!), false);
  const m = w.object(first.objectId) as MonsterObject;
  w.killMonster(m, charId);
  const die = await until(game, (f) => f.id === 33515);
  assert.deepEqual([reader(die.hit).u32(16), reader(die.hit).u32(20)], [m.id, charId]);
  await until(game, (f) => f.id === 33512 && reader(f).u32(16) === m.id);
  const born = await until(game, (f) => f.id === 33502);
  const again = decodeMonster(reader(born.hit), true);
  assert.notEqual(again.objectId, m.id);
  assert.equal(again.templateId, m.templateId);
  assert.deepEqual(again.position, first.position);

  const g = w.dropItem(40006, { x: 357 * CELL, y: 452 * CELL }, 70000, 6, charId)!;
  const drop = await until(game, (f) => f.id === 33504);
  const r = reader(drop.hit);
  assert.deepEqual([r.u32(16), r.u32(20), r.u32(24), r.f32(44) / CELL, r.f32(48) / CELL, r.u32(60)], [g.id, 70000, 6, 357, 452, charId]);
  assert.equal(g.id % 10, 4);
  w.removeObject(g);
  await until(game, (f) => f.id === 33512 && reader(f).u32(16) === g.id);
  game.close();
  Object.assign(w.timing, { corpseMs: 5000, respawnMs: 10000 });
  await dropChars(accountId);
});

test("what nobody picks up is gone after three minutes, unless someone is just taking it", async () => {
  const w = worldOf(server.app.ctx);
  const charId = await makeChar(accountId, 40006, 357, 450);
  const { game } = await enter(ACCOUNT, charId);
  const now = w.now();
  const drop = (age: number) => w.dropItem(40006, { x: 357 * CELL, y: 452 * CELL }, 70000, 6, charId, now - age)!;
  const [old, claimed, fresh] = [drop(180_000), drop(180_000), drop(170_000)];
  claimed.claimed = true;
  await until(game, (f) => f.id === 33512 && reader(f).u32(16) === old.id);
  assert.deepEqual([old, claimed, fresh].map((g) => w.object(g.id)), [undefined, claimed, fresh]);
  for (const g of [claimed, fresh]) w.removeObject(g);
  game.close();
  await dropChars(accountId);
});

test("neighbor linked: 48270 = 1, NPCs from the other side in 48272; release = 2 and 33512", async () => {
  const charId = await makeChar(accountId, 40006, 495, 310);
  const { game } = await enter(ACCOUNT, charId);
  const ask = new Uint8Array(16);
  const v = new DataView(ask.buffer);
  v.setUint32(0, 20, true);
  v.setUint32(4, charId, true);
  v.setUint32(12, 40003, true);
  game.send(48270, ask);
  const ok = await until(game, (f) => f.id === 48270);
  assert.deepEqual([reader(ok.hit).u32(16), reader(ok.hit).u32(20)], [40003, 1]);
  const wrapped = new Map<number, number>();
  while (wrapped.size < 4) {
    const { hit: f } = await until(game, (x) => x.id === 48272 && reader(x).u32(16) === 40003 && reader(x).u32(20) === 33509);
    wrapped.set(reader(f).u32(40), reader(f).u32(36));
  }
  assert.deepEqual([...wrapped.keys()].sort(), [42236, 42237, 42324, 42325]);
  v.setUint32(12, 0, true);
  game.send(48270, ask);
  const off = await until(game, (f) => f.id === 48270);
  assert.deepEqual([reader(off.hit).u32(16), reader(off.hit).u32(20)], [0, 2]);
  const gone = await drain(game, 100);
  for (const id of wrapped.values()) assert.ok(gone.some((f) => f.id === 33512 && reader(f).u32(16) === id), `33512 for ${id}`);
  game.close();
  await dropChars(accountId);
});

test("monster chases the target, reports on arrival and gives up far from spawn", () => {
  const moved: number[] = [];
  const reached: number[] = [];
  let serial = 0;
  const data = { id: 1, name: "t", rect: null, npcs: [], gates: [], spawns: [], observed: undefined };
  const map = new MapInstance(data, {
    levels: new Map(),
    nextId: (k) => ++serial * 10 + k,
    timing: { corpseMs: 5000, respawnMs: 10000, groundMs: 180_000 },
    rng: () => 0.5,
    events: { moved: (o) => moved.push(o.id), removed: () => {}, reached: (m) => reached.push(m.id) },
  });
  const mon = map.spawn({ templateId: 10260, x: 100 * CELL, y: 100 * CELL, radius: 0, fixed: false }, 0);
  const target = new NpcObject(999_993, 1, { x: 110 * CELL, y: 100 * CELL });
  map.add(target, 0);
  Object.assign(mon, { target, reach: 1.5 * CELL, held: true });
  let now = 0;
  const run = (ms: number) => {
    for (const end = now + ms; now < end; ) map.tick((now += 100));
  };
  run(600);
  assert.ok(moved.includes(mon.id));
  run(5000);
  assert.ok(reached.includes(mon.id));
  assert.ok(Math.hypot(mon.at(now).x - 110 * CELL, mon.at(now).y - 100 * CELL) <= 1.5 * CELL);
  target.place({ x: 300 * CELL, y: 100 * CELL }, now);
  run(20_000);
  assert.equal(mon.target, undefined);
  assert.deepEqual(mon.to, { x: 100 * CELL, y: 100 * CELL });
});

test("the leash counts from where the chase began, not from the middle of a wide spawn circle", () => {
  let serial = 0;
  let reached = 0;
  const data = { id: 1, name: "t", rect: null, npcs: [], gates: [], spawns: [], observed: undefined };
  const map = new MapInstance(data, {
    levels: new Map(),
    nextId: (k) => ++serial * 10 + k,
    timing: { corpseMs: 5000, respawnMs: 10000, groundMs: 180_000 },
    rng: () => 0.5,
    events: { moved: () => {}, removed: () => {}, reached: () => void reached++ },
  });
  const mon = map.spawn({ templateId: 10260, x: 100 * CELL, y: 100 * CELL, radius: 90 * CELL, fixed: false }, 0);
  const target = new NpcObject(999_993, 1, { x: 155 * CELL, y: 100 * CELL });
  map.add(target, 0);
  const hit = () => Object.assign(mon, { target, reach: 1.5 * CELL, held: true });
  let now = 0;
  const run = (ms: number) => {
    for (const end = now + ms; now < end; ) map.tick((now += 100));
  };
  // Wandered over 40 cells away from both the middle and the place it spawned at.
  const began = { x: 150 * CELL, y: 100 * CELL };
  mon.place(began, now);
  hit();
  run(3000);
  assert.equal(mon.target, target);
  assert.ok(reached > 0);

  target.place({ x: 400 * CELL, y: 100 * CELL }, now);
  while (mon.target && now < 60_000) run(100);
  const far = (mon.at(now).x - began.x) / CELL;
  assert.ok(far > 40 && far < 43, `gave up ${far} cells away`);
  assert.deepEqual(mon.to, began);

  // Hit again on its way back: no new leash from there.
  run(1000);
  hit();
  while (mon.target && now < 60_000) run(100);
  assert.ok((mon.at(now).x - began.x) / CELL < 43);
  assert.deepEqual(mon.to, began);

  // Back and wandering again, the next chase counts from its new place.
  run(40_000);
  const next = { x: 60 * CELL, y: 100 * CELL };
  mon.place(next, now);
  target.place({ x: 65 * CELL, y: 100 * CELL }, now);
  hit();
  run(3000);
  assert.equal(mon.target, target);
  map.giveUp(mon, now);
  assert.deepEqual(mon.to, next);
});

test("teleport through the service: 33512 for what it saw, Warp type 4, arrival with type 2 and snapshot", async () => {
  const w = worldOf(server.app.ctx);
  const charId = await makeChar(accountId, 40006, 357, 450);
  const { game } = await enter(ACCOUNT, charId);
  const s = [...w.viewers.keys()].find((x) => x.char?.id === charId)!;
  assert.ok(await w.teleport(s, 40003, { x: 583 * CELL, y: 60 * CELL }));
  const warp = await until(game, (f) => f.id === 34003);
  assert.ok(warp.before.some((f) => f.id === 33512));
  const r = reader(warp.hit);
  assert.deepEqual([r.u16(22), r.u16(24), r.u16(26), r.u16(28)], [583, 60, 4, 40003]);
  game.send(34003, encodeWarp({ charId, serial: 0, tileX: 0, tileY: 0, type: 2, mapId: 0 }));
  const back = await until(game, (f) => f.id === 34003);
  assert.equal(reader(back.hit).u16(26), 2);
  const after = await drain(game, 150);
  assert.equal(after[0]?.id, 34023);
  assert.ok(after.some((f) => f.id === 33509 && decodeNpc(reader(f), false).templateId === 42236));
  game.close();
  const row = await saved(charId, (c) => c.mapId === 40003);
  assert.deepEqual([row.x / CELL, row.y / CELL], [583, 60]);
  await dropChars(accountId);
});

test("an item on the ground goes to one player only, and stays there when picking it up fails", async (t) => {
  t.mock.method(console, "error", () => {});
  const { ctx } = server.app;
  const a = await makeChar(accountId, 40006, 300, 300);
  const b = await makeChar(otherId, 40006, 300, 300);
  const A = await enter(ACCOUNT, a);
  const B = await enter(OTHER, b);
  const w = worldOf(ctx);
  const g = w.dropItem(40006, { x: 300 * CELL, y: 300 * CELL }, 5111001, 3, 0)!;
  const pick = (charId: number): Uint8Array => {
    const body = new Uint8Array(18);
    const v = new DataView(body.buffer);
    v.setUint32(0, 22, true);
    v.setUint32(4, charId, true);
    v.setUint16(12, 10, true);
    v.setUint32(14, g.id, true);
    return body;
  };
  const isError = (f: Frame): boolean => f.id === ServerMessage.ReceiveErrorCode;
  let release = (): void => {};
  try {
    await whileFailing(ctx.db, "insert", "character_items", async () => {
      A.game.send(34045, pick(a));
      await until(A.game, isError);
    });
    assert.equal(w.object(g.id), g);

    void ctx.saves.run(a, () => new Promise<void>((r) => (release = r)));
    A.game.send(34045, pick(a));
    const end = Date.now() + 2000;
    while (!g.claimed && Date.now() < end) await new Promise((r) => setTimeout(r, 5));
    B.game.send(34045, pick(b));
    await until(B.game, isError);
    release();
    await until(A.game, (f) => f.id === 34034);
    assert.equal(w.object(g.id), undefined);
    assert.deepEqual((await loadItems(ctx.db, a, 1)).map((i) => [i.itemId, i.count]), [[5111001, 3]]);
    assert.deepEqual(await loadItems(ctx.db, b, 1), []);
  } finally {
    release();
    A.game.close();
    B.game.close();
    await new Promise((r) => setTimeout(r, 200));
    await dropChars(accountId);
    await dropChars(otherId);
  }
});
