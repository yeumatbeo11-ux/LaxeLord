import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { decodeGateNews, encodeGateTravel } from "@laxelore/protocol/space-gate.js";
import { ProcessRequest, encodeProcessRequest } from "@laxelore/protocol/wire.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { limitsUsed } from "../../src/core/rate.js";
import { characters, type SavedPoint } from "../../src/core/schema.js";
import { combatOf } from "../../src/game/combat/index.js";
import { duelsOf } from "../../src/game/duels/index.js";
import { tradesOf } from "../../src/game/trade/index.js";
import { worldOf, type WorldService } from "../../src/game/world/index.js";
import { NO_POINT, spotsOf } from "../../src/game/world/return-points.js";
import { defaultPointFrame, pointFrame } from "../../src/game/world/wire.js";
import { CELL, MIODEN, TWILIGHT, ask, create, enter, join, loaded, type Player } from "../security/player.js";
import { walkableFrom } from "./walkable.js";

const WARP = 34003;
const [WIND, ELF, GHOST, STORM, PASSAGE] = [40002, 40001, 50001, 50002, 40009];

// Not literals, as in quest-prey.test.ts: their types need the browser's.
const wire: string = "../../../client/src/hud/world/protocol.js";
interface Point { slot: number; mapId: number; tileX: number; tileY: number; name: string; unlocked: boolean }
const { decodeWorldMessage, warpToPointMessage, defaultPointMessage } = (await import(wire)) as {
  decodeWorldMessage(f: Frame): ({ t: "pointSaved"; result: number; point: Point } | { t: "pointDefault"; result: number; slot: number } | { t: "init"; points: Point[]; defaultPoint: number }) | null;
  warpToPointMessage(charId: number, slot: number): Frame;
  defaultPointMessage(charId: number, slot: number): Frame;
};

let server: TestServer;
let w: WorldService;
let p: Player;
let round = 0;
/** The maps in the slots and the slot to rise on, as the client has them from what it was sent. */
let shown: { maps: number[]; rise: number };

before(async () => {
  server = await startTestServer();
  w = worldOf(server.app.ctx);
});
after(() => server.stop());
beforeEach(async (t) => {
  limitsUsed.clear();
  if (t.name.startsWith("data:")) return;
  p?.c.close();
  p = await join(server, `points${++round}`);
  shown = { maps: maps(), rise: p.s.char!.defaultPoint };
});

const maps = (): number[] => Array.from({ length: 9 }, (_, i) => p.s.char!.points[i]?.mapId ?? 0);
const ids = (...list: number[]): number[] => [...list, ...Array<number>(9 - list.length).fill(0)];
const warps = (out: Frame[]): number[][] => out.filter((f) => f.id === WARP).map((f) => { const r = new Reader(f); return [r.u16(28), r.u16(22), r.u16(24)]; });
const why = (out: Frame[]): string[] => out.flatMap((f) => { const n = decodeGateNews(f); return n?.t === "refused" ? [n.why] : []; });

function follow(out: Frame[]): Frame[] {
  for (const f of out) {
    const m = decodeWorldMessage(f);
    if (m?.t === "pointSaved" && m.result === 0) shown.maps[m.point.slot] = m.point.mapId;
    if (m?.t === "pointDefault" && m.result === 0) shown.rise = m.slot;
  }
  assert.deepEqual(shown, { maps: maps(), rise: p.s.char!.defaultPoint }, "the client shows what the server has");
  return out;
}
async function visit(...list: number[]): Promise<void> {
  for (const map of list) {
    const [x, y] = (await spotsOf(server.app.ctx)).get(map) ?? [100, 100];
    assert.ok(await w.teleport(p.s, map, { x: (x + 3) * CELL, y: y * CELL }));
    follow(await ask(p.c, loaded()));
  }
}
const travel = async (slot: number): Promise<Frame[]> => follow(await ask(p.c, warpToPointMessage(p.id, slot)));
const choose = async (slot: number): Promise<Frame[]> => follow(await ask(p.c, defaultPointMessage(p.id, slot)));
async function fallAndRise(): Promise<number[][]> {
  combatOf(server.app.ctx).setVitals(p.s, 0, 0);
  const out = warps(await ask(p.c, { id: ClientMessage.ProcessRequest, body: encodeProcessRequest(p.id, ProcessRequest.reviveAtReturnPoint) }));
  if (out.length) follow(await ask(p.c, loaded()));
  return out;
}

test("data: the client reads a slot and the default as they were written", () => {
  const point: SavedPoint = { unlocked: true, mapId: 60027, tileX: 39, tileY: 84, name: "Hafen" };
  const a = pointFrame(7, 8, point, server.app.ctx.enc);
  assert.deepEqual([a.id, a.body.length], [304101, 66]);
  assert.deepEqual(decodeWorldMessage(a), { t: "pointSaved", result: 0, point: { slot: 8, ...point } });
  const b = defaultPointFrame(7, NO_POINT, 1);
  assert.deepEqual([b.id, b.body.length], [304104, 21]);
  assert.deepEqual(decodeWorldMessage(b), { t: "pointDefault", result: 1, slot: NO_POINT });
});

test("data: one place for each map that can be walked or travelled to, on the ground, and none in the crypt", async () => {
  const spots = await spotsOf(server.app.ctx);
  assert.deepEqual([spots.get(MIODEN), spots.get(STORM), spots.get(PASSAGE)], [[445, 355], [67, 328], [30, 238]]);
  assert.ok(!spots.has(40004));
  for (const id of [STORM, 40005, PASSAGE, 40010, 40011, 50003, 50004]) await walkableFrom(String(id), id, spots.get(id)!);
});

test("each map visited comes first, once, and the ninth is the last", async () => {
  assert.deepEqual([maps(), p.s.char!.defaultPoint], [ids(MIODEN), NO_POINT], "the map it starts on");
  await visit(WIND, TWILIGHT, WIND);
  assert.deepEqual(maps(), ids(WIND, TWILIGHT, MIODEN));
  const nine = [...(await spotsOf(server.app.ctx)).keys()].filter((id) => ![WIND, TWILIGHT, MIODEN].includes(id)).slice(0, 7);
  await visit(...nine);
  assert.deepEqual(maps(), [...nine.toReversed(), WIND, TWILIGHT], "Mioden is the tenth");
});

test("the map to rise on keeps its slot in the list and the choice, whatever is visited after", async () => {
  await visit(WIND);
  await choose(1);
  assert.equal(maps()[p.s.char!.defaultPoint], MIODEN);
  const others = [...(await spotsOf(server.app.ctx)).keys()].filter((id) => id !== WIND && id !== MIODEN).slice(0, 9);
  await visit(...others);
  assert.deepEqual([maps()[8], p.s.char!.defaultPoint], [MIODEN, 8]);
  assert.deepEqual(await fallAndRise(), [[MIODEN, 445, 355]]);
  assert.deepEqual([maps()[0], p.s.char!.defaultPoint], [MIODEN, 0]);

  await server.app.ctx.saves.save(p.s.char!);
  const before = maps();
  p.c.close();
  p = await enter(server, `points${round}`, p.id);
  assert.deepEqual([maps(), p.s.char!.defaultPoint], [before, 0], "kept for the next time");
});

test("without a choice one rises where one fell, and a slot with nothing in it cannot be chosen", async () => {
  await visit(TWILIGHT);
  for (const slot of [2, 9, 255]) {
    const out = (await choose(slot)).map(decodeWorldMessage);
    assert.ok(out.some((m) => m?.t === "pointDefault" && m.result !== 0), String(slot));
  }
  assert.equal(p.s.char!.defaultPoint, NO_POINT);
  assert.deepEqual(await fallAndRise(), []);
  assert.deepEqual([p.s.char!.mapId, p.s.char!.hp > 0], [TWILIGHT, true]);
});

test("travel is free and leads to the place of that map, also where no Space-Time Gate stands", async () => {
  await visit(GHOST, STORM, ELF);
  const { money } = p.s.char!;
  const out = await travel(1);
  assert.deepEqual([why(out), warps(out)], [[], [[STORM, 67, 328]]]);
  follow(await ask(p.c, loaded()));
  assert.deepEqual([maps(), p.s.char!.money], [ids(STORM, ELF, GHOST, MIODEN), money]);
  assert.deepEqual(warps(await travel(3)), [[MIODEN, 445, 355]]);
});

test("the map window leads to our own maps free and from anywhere, with the level of their gate; to others only a gate does", async () => {
  await visit(STORM);
  const { money, level } = p.s.char!;
  const go = async (map: number): Promise<unknown[]> => {
    const out = follow(await ask(p.c, encodeGateTravel(map)));
    return [why(out), warps(out)];
  };
  assert.deepEqual(await go(TWILIGHT), [["far"], []]);
  assert.deepEqual(await go(60027), [["level"], []]);
  const { hp } = p.s.char!;
  combatOf(server.app.ctx).setVitals(p.s, 0, 0);
  assert.deepEqual(await go(60027), [["dead"], []]);
  combatOf(server.app.ctx).setVitals(p.s, hp, 0);
  p.s.char!.level = 145;
  assert.deepEqual(await go(60027), [[], [[60027, 39, 84]]]);
  p.s.char!.level = level;
  assert.equal(p.s.char!.money, money);
});

test("no travel to an empty slot, when dead, in a trade or duel, from a private copy, or too often", async () => {
  const { ctx } = server.app;
  await visit(TWILIGHT);
  const stays = async (slot: number, reason: string): Promise<void> => {
    const out = await travel(slot);
    assert.deepEqual([why(out), warps(out)], [[reason], []]);
  };
  for (const slot of [2, 9, 255]) await stays(slot, "closed");
  for (const busy of [tradesOf(ctx), duelsOf(ctx)] as { of: unknown }[]) {
    busy.of = () => ({});
    await stays(1, "busy");
    delete busy.of;
  }
  const { hp } = p.s.char!;
  combatOf(ctx).setVitals(p.s, 0, 0);
  await stays(1, "dead");
  combatOf(ctx).setVitals(p.s, hp, 0);

  const copy = (await w.openCopy(40004))!;
  const was = maps();
  await w.teleport(p.s, copy.id, { x: 100 * CELL, y: 100 * CELL });
  follow(await ask(p.c, loaded()));
  assert.deepEqual(maps(), was, "a private copy is no place to return to");
  await stays(1, "closed");
  await stays(1, "closed");
  await stays(1, "wait");
  assert.equal(w.whereabouts(p.s), copy.id);
});

test("an older list is set right on entry: one place for each map, unknown maps gone, the choice kept", async () => {
  const { db } = server.app.ctx;
  const id = await create(server, `points${++round}`);
  const old = (mapId: number, name: string): SavedPoint => ({ unlocked: false, mapId, tileX: 1, tileY: 2, name });
  const points = [old(0, ""), old(TWILIGHT, "a"), old(12345, "b"), old(TWILIGHT, "c"), old(WIND, "d")];
  await db.update(characters).set({ points, defaultPoint: 4 }).where(eq(characters.id, id));
  p.c.close();
  p = await enter(server, `points${round}`, id);
  assert.deepEqual([maps(), p.s.char!.defaultPoint], [ids(MIODEN, TWILIGHT, WIND), 2]);
  assert.deepEqual(p.s.char!.points[2], { unlocked: true, mapId: WIND, tileX: 560, tileY: 870, name: "" });
});
