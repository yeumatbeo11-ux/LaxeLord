import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Frame } from "@laxelore/protocol/framing.js";
import { ClientMessage, SPACE_GATE } from "@laxelore/protocol/ids.js";
import { decodeItemUpdate, encodeUseItem } from "@laxelore/protocol/item-codec.js";
import { Reader } from "@laxelore/protocol/reader.js";
import {
  decodeGateNews,
  decodeGateTravel,
  encodeGateNews,
  encodeGateTravel,
  type GateNews,
  type GatesState,
} from "@laxelore/protocol/space-gate.js";
import { encodeMove } from "@laxelore/protocol/wire.js";
import { startTestServer, type RawClient, type TestServer } from "../helpers.js";
import { combatOf } from "../../src/game/combat/index.js";
import { MonsterObject, spaceGatesOf, worldOf, type WorldService } from "../../src/game/world/index.js";
import { customMaps } from "../../src/game/world/custom-maps.js";
import { RANGE_SLACK, gateFault, spaceGateData } from "../../src/game/world/space-gates.js";
import { CELL, MIODEN, TWILIGHT, ask, create, enter, join, loaded, place, state, type Player } from "../security/player.js";

const ELF = 40001;
const WIND = 40002;
const GHOST = 50001;
const WARP = 34003;
const CAST_MS = 300;

const handshake = JSON.parse(readFileSync(new URL("../fixtures/handshake.json", import.meta.url), "utf8")) as { frames: { id: number; body: string }[] };
const captured: Frame = { id: SPACE_GATE, body: new Uint8Array(Buffer.from(handshake.frames.find((f) => f.id === SPACE_GATE)!.body, "base64")) };

let server: TestServer;
let w: WorldService;

before(async () => {
  // An empty folder: whether tools/clone-map.mjs was run here must not decide which gates there are.
  server = await startTestServer({ cacheDir: "no-gamedata" });
  w = worldOf(server.app.ctx);
  (await spaceGatesOf(server.app.ctx).state).castMs = CAST_MS;
});

after(() => server.stop());

const news = (out: Frame[]): GateNews[] => out.flatMap((f) => decodeGateNews(f) ?? []);
const gateOf = (map: number) => spaceGateData.gates.find((g) => g.map === map)!;
const GATE = gateOf(MIODEN);
const atGate = { at: GATE.at, money: 1000 };
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Everything up to and with the first frame that `ok` takes. */
async function until(c: RawClient, ok: (f: Frame) => boolean): Promise<Frame[]> {
  const out: Frame[] = [];
  for (;;) {
    const f = await c.next();
    out.push(f);
    if (ok(f)) return out;
  }
}
const isNews = (t: GateNews["t"]) => (f: Frame): boolean => decodeGateNews(f)?.t === t;
const isWarp = (f: Frame): boolean => f.id === WARP;

async function refused(p: Player, to: number, why: string): Promise<void> {
  const was = await state(server, p);
  assert.deepEqual(news(await ask(p.c, encodeGateTravel(to))), [{ t: "refused", why }]);
  assert.deepEqual(await state(server, p), was);
}

/** The journey begun ends with that word, and nothing was paid and nobody left. */
async function stopped(p: Player, why: string, end: () => unknown): Promise<void> {
  assert.deepEqual(news(await ask(p.c, encodeGateTravel(TWILIGHT))), [{ t: "cast", who: p.id, map: TWILIGHT, ms: CAST_MS }]);
  await end();
  const { money } = p.s.char!;
  assert.deepEqual(news(await until(p.c, isNews("stop"))), [{ t: "stop", who: p.id, why }]);
  await wait(CAST_MS + 250);
  assert.deepEqual(news(await ask(p.c)), []);
  assert.deepEqual([p.s.char!.money, p.s.char!.mapId, w.viewer(p.s)!.travel], [money, MIODEN, undefined]);
}

test("protocol: the captured state decodes and keeps its header, news and requests survive a round trip", () => {
  const original = decodeGateNews(captured)!;
  const again = encodeGateNews(original);
  assert.deepEqual(decodeGateNews(again), original);
  // The JSON itself differs in bytes only: the original server wrote "<" as \u003c.
  for (const { body } of [captured, again]) {
    const view = new DataView(body.buffer, body.byteOffset);
    assert.deepEqual([view.getUint32(0, true), view.getUint32(4, true), view.getUint32(8, true)], [body.length + 4, 0, 0]);
  }
  const all: GateNews[] = [
    { t: "found", map: ELF },
    { t: "cast", who: 7, map: ELF, ms: 3000 },
    { t: "stop", who: 7, why: "moved" },
    { t: "leave", who: 7, x: 11184.25, y: 8911.25 },
    { t: "arrive", who: 7, face: 70 },
    { t: "refused", why: "gold" },
  ];
  for (const n of all) assert.deepEqual(decodeGateNews(encodeGateNews(n)), n);
  assert.equal(decodeGateNews({ id: SPACE_GATE, body: new Uint8Array(12) }), null);
  assert.equal(decodeGateNews({ id: SPACE_GATE, body: new Uint8Array(20) }), null);
  assert.equal(decodeGateNews({ ...captured, id: 48270 }), null);
  for (const to of [0, ELF, 0xffffffff]) {
    const f = encodeGateTravel(to);
    assert.deepEqual([f.body.length, new DataView(f.body.buffer).getUint32(0, true), new DataView(f.body.buffer).getUint32(12, true)], [16, 20, to]);
    assert.equal(decodeGateTravel(new Reader(f)), to);
  }
});

test("on entering: the original gates exactly, and the new ones in Wind Forest and on our own maps, all of them open", async () => {
  const { t: _t, quests: _quests, ...original } = decodeGateNews(captured) as { t: "state" } & GatesState;
  const custom = Object.keys(customMaps).map(Number);
  const id = await create(server, "gatestate", atGate);
  const c = await enter(server, "gatestate", id);
  // enter() swallowed the first answers; the same hook runs again here.
  await spaceGatesOf(server.app.ctx).enter(c.s);
  const [got] = news(await ask(c.c));
  assert.deepEqual(got, {
    ...original,
    t: "state",
    unlocked: true,
    found: [MIODEN, ELF, TWILIGHT, GHOST, WIND, ...custom],
    castMs: CAST_MS,
    gates: [...original.gates, gateOf(WIND), ...custom.map(gateOf)],
  });
  assert.equal(spaceGateData.castMs, original.castMs);
  c.c.close();
});

test("a gate on no map, or that lets people out beside its map, is left out", () => {
  const known = new Map([[MIODEN, [0, 0, 600, 600]], [ELF, null]]);
  assert.equal(gateFault(GATE, known), undefined);
  assert.equal(gateFault(gateOf(ELF), known), undefined);
  assert.match(gateFault(gateOf(WIND), known)!, /does not exist/);
  assert.match(gateFault({ ...GATE, arrive: [601, 5] }, known)!, /off the map/);
  assert.match(gateFault({ ...GATE, price: -1 }, known)!, /price/);
  assert.match(gateFault({ ...GATE, price: undefined as unknown as number }, known)!, /number/);
});

test("Mioden to Wind Forest: seen by others, paid on leaving, arrives where the gate lets out", async () => {
  const p = await join(server, "gatego", atGate);
  const other = await join(server, "gatesees", atGate);
  const there = await join(server, "gatethere");
  const { arrive, price, face } = gateOf(WIND);
  await w.teleport(there.s, WIND, { x: arrive[0] * CELL, y: arrive[1] * CELL });
  await ask(there.c, loaded());
  await wait(150);
  await ask(other.c);

  const [begun] = news(await ask(p.c, encodeGateTravel(WIND)));
  const cast = { t: "cast", who: p.id, map: WIND, ms: CAST_MS };
  assert.deepEqual(begun, cast);
  assert.equal(p.s.char!.money, 1000, "nothing is paid yet");
  const left = await until(p.c, isWarp);
  const leave = { t: "leave", who: p.id, x: GATE.at[0] * CELL, y: GATE.at[1] * CELL };
  assert.deepEqual(news(left), [leave]);
  assert.equal(p.s.char!.money, 1000 - price);
  const at = { x: (arrive[0] + 0.5) * CELL, y: (arrive[1] + 0.5) * CELL };
  const warp = new Reader(left.at(-1)!);
  assert.deepEqual([warp.u16(22), warp.u16(24), warp.u16(28)], [...arrive, WIND]);
  assert.deepEqual(news(await until(other.c, isNews("leave"))), [cast, leave]);

  p.c.send(ClientMessage.Warp, loaded().body);
  const arrived = { t: "arrive", who: p.id, face };
  assert.deepEqual(news(await until(p.c, isNews("arrive"))), [arrived]);
  assert.deepEqual(news(await until(there.c, isNews("arrive"))), [arrived], "whoever is there sees it too");
  assert.deepEqual([w.playerOf(p.s)!.mapId, w.playerOf(p.s)!.at(w.now())], [WIND, at]);
  await server.app.ctx.saves.save(p.s.char!);
  const { row } = await state(server, p);
  assert.deepEqual([row.money, row.mapId], [1000 - price, WIND]);
  for (const o of [p, other, there]) o.c.close();
});

test("Elf Island and Ghost Island are joined for free, both ways", async () => {
  const p = await join(server, "gatefree");
  const go = async (to: number): Promise<void> => {
    p.c.send(ClientMessage.Warp, loaded().body);
    await until(p.c, isWarp);
    assert.deepEqual(news(await ask(p.c, encodeGateTravel(to))).filter((n) => n.t !== "arrive"), [{ t: "cast", who: p.id, map: to, ms: CAST_MS }]);
    await until(p.c, isWarp);
    assert.equal(p.s.char!.mapId, to);
  };
  await w.teleport(p.s, ELF, { x: gateOf(ELF).at[0] * CELL, y: gateOf(ELF).at[1] * CELL });
  await until(p.c, isWarp);
  await go(GHOST);
  await go(ELF);
  assert.equal(p.s.char!.money, 0);
  p.c.close();
});

test("refused: far, here, no such gate, too little gold, level, on the way already, dead", async () => {
  const p = await join(server, "gateno", { ...atGate, money: 74 });
  const reach = spaceGateData.range + RANGE_SLACK;
  place(server, p, (GATE.at[0] + reach + 0.1) * CELL, GATE.at[1] * CELL);
  await refused(p, TWILIGHT, "far");
  place(server, p, (GATE.at[0] + reach - 0.1) * CELL, GATE.at[1] * CELL);
  await refused(p, TWILIGHT, "gold");
  await refused(p, MIODEN, "here");
  for (const map of [1, 40012, 50002, 0xffffffff]) await refused(p, map, "closed");
  const twilight = (await spaceGatesOf(server.app.ctx).state).gates.find((g) => g.map === TWILIGHT)!;
  twilight.minLevel = 2;
  try {
    await refused(p, TWILIGHT, "level");
  } finally {
    twilight.minLevel = 1;
  }
  p.s.char!.money = 75;
  assert.deepEqual(news(await ask(p.c, encodeGateTravel(TWILIGHT), encodeGateTravel(ELF))).map((n) => ("why" in n ? n.why : n.t)), ["cast", "wait"]);
  assert.deepEqual(news(await ask(p.c, encodeGateTravel(0), encodeGateTravel(0))), [{ t: "stop", who: p.id, why: "stopped" }]);
  combatOf(server.app.ctx).setVitals(p.s, 0, 0);
  await server.app.ctx.saves.save(p.s.char!);
  await refused(p, TWILIGHT, "dead");
  p.c.close();
});

test("walking off, a blow, death or gold spent meanwhile end the journey without a fee", async () => {
  const p = await join(server, "gatestop", atGate);
  const combat = combatOf(server.app.ctx);
  const [x, y] = [GATE.at[0] * CELL, GATE.at[1] * CELL];
  const walk = { objectId: p.id, destination: { x: x + 200, y, z: 0 }, current: { x, y, z: 0 }, directionX: 1, directionY: 0 };
  await stopped(p, "moved", () => p.c.send(ClientMessage.SetTargetPos, encodeMove(walk)));

  place(server, p, x, y);
  const m = (await w.spawnOnce(p.s, 10260)) as MonsterObject;
  const strike = (): void => {
    combat.fighter(p.s)!.protectedUntil = 0;
    combat.monsterReached(m, w.playerOf(p.s)!, w.now() + 60_000);
  };
  p.s.char!.hp = 188;
  await stopped(p, "hit", strike);
  p.s.char!.money = 75;
  await stopped(p, "gold", () => (p.s.char!.money = 74));
  p.s.char!.money = 1000;
  await stopped(p, "dead", () => combat.die(p.s, m.id));
  w.removeObject(m);
  p.c.close();
});

test("who logs out during the journey pays nothing and stays", async () => {
  const p = await join(server, "gatequit", atGate);
  await ask(p.c, encodeGateTravel(TWILIGHT));
  p.c.close();
  await wait(CAST_MS + 250);
  const { row } = await state(server, p);
  assert.deepEqual([row.money, row.mapId], [1000, MIODEN]);
});

const scroll = (p: Player, code: number, slot = 0): Frame => encodeUseItem(p.id, code, slot, 188, 46);
const useErrors = (out: Frame[]): number[] => out.filter((f) => f.id === ClientMessage.UseItem).map((f) => new Reader(f).u32(24));

test("each teleport scroll goes to its map at once, for nothing but the scroll", async () => {
  const p = await join(server, "gatescroll", { bag: [5141001, 5141002, 5141003, 5141004, 5141005].map((id) => [id, 2]) });
  for (const [slot, map] of [ELF, WIND, TWILIGHT, GHOST, MIODEN].entries()) {
    const out = await ask(p.c, scroll(p, 5141001 + slot, slot));
    assert.deepEqual(useErrors(out), [0]);
    const warp = new Reader(out.find(isWarp)!);
    assert.deepEqual([warp.u16(22), warp.u16(24), warp.u16(28)], [...gateOf(map).arrive, map]);
    const [left] = out.filter((f) => f.id === 34034).map((f) => decodeItemUpdate(new Reader(f)));
    assert.equal(left!.to.item?.count, 1);
    // Between two maps the next one does not work, and is kept.
    await ask(p.c, scroll(p, 5141001 + ((slot + 1) % 5), (slot + 1) % 5));
    await ask(p.c, loaded());
    assert.equal(w.playerOf(p.s)!.mapId, map);
  }
  assert.deepEqual((await state(server, p)).items.map((i) => i.count), [1, 1, 1, 1, 1]);
  p.c.close();
});

test("a scroll is kept when it cannot work: dead, a journey begun, or no destination", async () => {
  const p = await join(server, "gatekeep", { ...atGate, bag: [[5141001, 1], [5141999, 1]] });
  const { items } = await state(server, p);
  const kept = async (what: string, code: number, slot: number): Promise<void> => {
    const out = await ask(p.c, scroll(p, code, slot));
    assert.deepEqual(useErrors(out), [103], what);
    assert.ok(!out.some(isWarp), what);
    assert.equal(out.filter((f) => f.id === 34034).length, 0, what);
    assert.deepEqual((await state(server, p)).items, items, what);
  };
  await kept("no destination", 5141999, 1);
  await ask(p.c, encodeGateTravel(TWILIGHT));
  await kept("a journey begun", 5141001, 0);
  await ask(p.c, encodeGateTravel(0));
  combatOf(server.app.ctx).setVitals(p.s, 0, 0);
  await kept("dead", 5141001, 0);
  assert.equal(p.s.char!.mapId, MIODEN);
  p.c.close();
});
