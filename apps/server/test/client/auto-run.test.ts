import { test } from "node:test";
import assert from "node:assert/strict";
import { GridTerrain } from "../../../client/src/data/terrain.js";
import type { Leg, RunGuide, RunWay } from "../../../client/src/host/auto-run.js";
import { AutoRun, nextLeg, sidestep, stillLeads } from "../../../client/src/host/auto-run.js";
import { ALL_GATES, gateFront } from "../../../client/src/game/shift.js";

const MIODEN = 40006;
const TWILIGHT = 40003;
const ISLAND = 40001;
const QUEST = 7;
const quest = { id: QUEST, end: 100 };

const toNpc = (map: number, x: number, y: number): RunGuide => ({ quest, done: true, place: { map, kind: "npc" }, way: null, aims: [{ x, y, r: 0 }] });
const toArea = (...aims: RunGuide["aims"]): RunGuide => ({ quest, done: false, place: { map: MIODEN, kind: "area" }, way: null, aims });
const across = (way: RunWay): RunGuide => ({ ...toNpc(way.to, 0, 0), way, aims: [{ x: way.x, y: way.y, r: 0 }] });
const GATE: RunWay = { map: MIODEN, to: TWILIGHT, kind: "gate", price: 0, x: 488, y: 310 };
const SHIP: RunWay = { map: MIODEN, to: ISLAND, kind: "ship", price: 30, x: 20, y: 0 };

/** A world where every step arrives on the next frame, unless `blocked`. */
function stage(guides: Record<number, RunGuide | null>, money = 100) {
  const s = { map: MIODEN, me: { x: 0, y: 0 }, money, now: 1000, blocked: false, held: false, open: false, paying: false, nobody: false, noPath: false, fights: false, idle: true, prey: [] as { x: number; y: number }[], endedOn: null as Leg | null };
  const log: string[] = [];
  let walk: { at: { x: number; y: number }; then: () => void } | null = null;
  const run = new AutoRun({
    guide: (id) => (id === QUEST ? (guides[s.map] ?? null) : null),
    mapId: () => s.map,
    me: () => s.me,
    money: () => s.money,
    held: () => s.held,
    walkable: () => true,
    path: (_from, to) => (s.noPath ? null : [{ x: to.x / 2, y: to.y / 2 }, to]),
    walkTo: (at, then) => {
      log.push(`walk ${Math.round(at.x)},${Math.round(at.y)}`);
      walk = { at, then };
    },
    walking: () => walk !== null,
    halt: () => void (walk = null),
    offer: (way) => {
      log.push(`offer ${way.to}`);
      return (s.open = !s.nobody);
    },
    offered: () => s.open,
    paying: () => s.paying,
    withdraw: () => {
      log.push("withdraw");
      s.open = false;
    },
    hunt: (on) => {
      if (s.fights) log.push(on ? "fight" : "rest");
      return s.fights;
    },
    idle: () => s.idle && walk === null,
    prey: () => s.prey,
    ended: (why, _guide, leg) => {
      log.push(why);
      s.endedOn = leg;
    },
  });
  const frames = (n: number, ms = 100): void => {
    for (let i = 0; i < n; i++) {
      s.now += ms;
      const step = walk;
      if (step && !s.blocked && !s.held) {
        walk = null;
        s.me = step.at;
        step.then();
      }
      run.frame(s.now);
    }
  };
  run.start(QUEST);
  return { s, run, log, frames };
}

test("on the same map it walks the whole way and talks, or stops inside the area", () => {
  const npc = stage({ [MIODEN]: toNpc(MIODEN, 40, 20) });
  npc.frames(6);
  assert.deepEqual(npc.log, ["walk 20,10", "walk 40,20", "talk"]);
  assert.equal(npc.run.questId, 0);
  const area = stage({ [MIODEN]: toArea({ x: 200, y: 0, r: 30 }, { x: 60, y: 0, r: 10 }) });
  area.frames(6);
  assert.deepEqual(area.log, ["walk 30,0", "walk 60,0", "there"]);
});

test("a quest won by fighting: it fights in the area, goes back when everything is done, and talks", () => {
  const guides = { [MIODEN]: toArea({ x: 60, y: 0, r: 10 }) as RunGuide };
  const { s, run, log, frames } = stage(guides);
  s.fights = true;
  s.idle = false;
  frames(6);
  assert.deepEqual([log, run.hunting], [["walk 30,0", "walk 60,0", "fight"], true]);
  guides[MIODEN] = toNpc(MIODEN, 40, 20);
  frames(6);
  assert.deepEqual([log.slice(3), run.questId, run.hunting], [["rest", "walk 20,10", "walk 40,20", "talk"], 0, false]);
});

test("a hunt goes to monsters out of reach, the next one when the nearest stays out of it, and ends without a blow", () => {
  const { s, run, log, frames } = stage({ [MIODEN]: toArea({ x: 60, y: 0, r: 10 }) });
  s.fights = true;
  s.prey = [{ x: 80, y: 0 }, { x: 100, y: 0 }];
  frames(6);
  log.length = 0;
  frames(25);
  assert.deepEqual(log, []);
  frames(8);
  assert.deepEqual(log, ["walk 40,0", "walk 80,0"]);
  frames(33);
  assert.deepEqual(log.slice(2), ["walk 50,0", "walk 100,0"]);
  run.struck(s.now);
  s.prey = [];
  log.length = 0;
  frames(450);
  assert.deepEqual([log, run.hunting], [[], true]);
  frames(1);
  assert.deepEqual([log, run.questId], [["rest", "noPrey"], 0]);
});

test("the player's stop, a full bag or a quest no longer followed end the fight with the run", () => {
  const hunt = () => {
    const guides: Record<number, RunGuide | null> = { [MIODEN]: toArea({ x: 60, y: 0, r: 10 }) };
    const on = stage(guides);
    on.s.fights = true;
    on.frames(6);
    assert.ok(on.run.hunting);
    on.log.length = 0;
    return { ...on, guides };
  };
  const stopped = hunt();
  stopped.run.stop();
  stopped.run.stop();
  stopped.frames(100);
  assert.deepEqual(stopped.log, ["rest"]);
  const full = hunt();
  full.run.full();
  full.run.full();
  assert.deepEqual([full.log, full.run.questId], [["rest", "bagFull"], 0]);
  const dropped = hunt();
  dropped.guides[MIODEN] = null;
  dropped.frames(2);
  assert.deepEqual([dropped.log, dropped.run.questId], [["rest"], 0]);
});

test("a gate is walked through once it opens, and the next map is planned anew", () => {
  const gate = ALL_GATES.find((g) => g.map === MIODEN && g.to === TWILIGHT)!;
  const { x, y } = gateFront(gate, -18);
  const beyond = `walk ${Math.round(x)},${Math.round(y)}`;
  const { s, log, frames } = stage({ [MIODEN]: across(GATE), [TWILIGHT]: toNpc(TWILIGHT, 10, 10) });
  frames(5);
  assert.equal(log.at(-1), beyond);
  s.map = TWILIGHT;
  frames(6);
  assert.deepEqual(log.slice(-3), ["walk 5,5", "walk 10,10", "talk"]);
  const shut = stage({ [MIODEN]: across(GATE) });
  shut.frames(600);
  assert.equal(shut.log.at(-1), "gateShut");
});

test("a ship waits for the player to pay; closing the window or too little gold ends the run", () => {
  const paid = stage({ [MIODEN]: across(SHIP), [ISLAND]: toNpc(ISLAND, 30, 0) });
  paid.frames(200);
  assert.deepEqual(paid.log.slice(-1), [`offer ${ISLAND}`]);
  assert.ok(paid.run.asks);
  paid.s.money = 0;
  paid.frames(3);
  assert.ok(paid.run.asks, "the fee is gone before the map changes");
  paid.s.map = ISLAND;
  paid.s.open = false;
  paid.frames(6);
  assert.equal(paid.log.at(-1), "talk");

  const declined = stage({ [MIODEN]: across(SHIP) });
  declined.frames(6);
  declined.s.open = false;
  declined.frames(1);
  assert.equal(declined.log.at(-1), "declined");

  const poor = stage({ [MIODEN]: across(SHIP) }, 29);
  poor.frames(6);
  assert.deepEqual(poor.log, ["noGold"]);
  const spent = stage({ [MIODEN]: across(SHIP) });
  spent.frames(2);
  spent.s.money = 0;
  spent.frames(6);
  assert.deepEqual(spent.log, ["walk 10,0", "walk 20,0", "noGold"]);

  const alone = stage({ [MIODEN]: across(SHIP) });
  alone.s.nobody = true;
  alone.frames(6);
  assert.equal(alone.log.at(-1), "nobody");
});

test("another route or fare takes back the offer and makes a new one, but not once the player has agreed to pay", () => {
  const guides = { [MIODEN]: across(SHIP) };
  const { s, run, log, frames } = stage(guides);
  frames(6);
  log.length = 0;
  guides[MIODEN] = across({ ...SHIP, price: 40 });
  frames(6);
  assert.deepEqual([log.filter((line) => !line.startsWith("walk")), run.leg?.way?.price], [["withdraw", `offer ${ISLAND}`], 40]);
  log.length = 0;
  s.paying = true;
  guides[MIODEN] = across(GATE);
  frames(3);
  assert.deepEqual([log, run.leg?.way?.to], [[], ISLAND]);
  s.paying = false;
  frames(1);
  assert.deepEqual([log[0], run.leg?.way?.to], ["withdraw", TWILIGHT]);
  guides[MIODEN] = across({ ...SHIP, price: 101 });
  frames(1);
  assert.equal(log.at(-1), "noGold");
});

test("a journey the server refuses ends the offer and the run, and no other reason follows", () => {
  const { s, run, log, frames } = stage({ [MIODEN]: across(SHIP) });
  run.refused();
  assert.equal(run.questId, QUEST, "nothing was offered yet");
  frames(6);
  log.length = 0;
  run.refused();
  frames(3);
  assert.deepEqual([log, s.open, run.questId], [["withdraw"], false, 0]);
  const poor = stage({ [MIODEN]: across(SHIP) });
  poor.frames(6);
  poor.s.money = 29;
  poor.run.refused();
  assert.deepEqual(poor.log.slice(-2), ["withdraw", "noGold"]);
});

test("a way that closes during the run is not taken for the one before it", () => {
  const guides = { [MIODEN]: across(SHIP) };
  const { s, log, frames } = stage(guides);
  frames(1);
  guides[MIODEN] = { ...toNpc(ISLAND, 0, 0), aims: [] };
  frames(1);
  assert.deepEqual([log.at(-1), s.endedOn], ["noWay", null]);
});

test("walking about without coming closer is being stuck", () => {
  const { s, log, frames } = stage({ [MIODEN]: toNpc(MIODEN, 40, 0) });
  frames(1);
  s.blocked = true;
  for (let i = 0; i < 45; i++) {
    s.me = { x: 0, y: i % 2 ? 5 : -5 };
    frames(1);
  }
  assert.equal(log.length, 2, "it steps aside");
});

test("stuck: one step aside, then it gives up; being stunned is not being stuck", () => {
  const { s, run, log, frames } = stage({ [MIODEN]: toNpc(MIODEN, 40, 0) });
  frames(1);
  s.held = true;
  frames(100);
  assert.deepEqual(log, ["walk 20,0"]);
  s.held = false;
  s.blocked = true;
  frames(45);
  assert.deepEqual(log, ["walk 20,0", "walk 0,6"]);
  frames(45);
  assert.equal(log.at(-1), "blocked");
  assert.equal(run.questId, 0);

  const freed = stage({ [MIODEN]: toNpc(MIODEN, 40, 0) });
  freed.frames(1);
  freed.s.blocked = true;
  freed.frames(45);
  freed.s.blocked = false;
  freed.frames(6);
  assert.deepEqual(freed.log, ["walk 20,0", "walk 0,6", "walk 20,0", "walk 40,0", "talk"]);
});

test("no way, no guide, or the player's own stop end it", () => {
  const none = stage({ [MIODEN]: { ...toNpc(MIODEN, 40, 0), aims: [] } });
  none.frames(2);
  assert.deepEqual(none.log, ["noWay"]);
  const island = stage({ [MIODEN]: toNpc(MIODEN, 40, 0) });
  island.s.noPath = true;
  island.frames(2);
  assert.deepEqual(island.log, ["noWay"]);
  const unfollowed = stage({});
  unfollowed.frames(2);
  assert.deepEqual([unfollowed.log, unfollowed.run.questId], [[], 0]);
  const stopped = stage({ [MIODEN]: toNpc(MIODEN, 40, 0) });
  stopped.frames(1);
  stopped.run.stop();
  stopped.frames(5);
  assert.deepEqual(stopped.log, ["walk 20,0"]);
});

test("a leg stays while it leads on, and changes with the quest", () => {
  const near = { x: 50, y: 0, r: 10 };
  const other = { x: -60, y: 0, r: 10 };
  const leg = nextLeg(toArea(near, other), MIODEN, { x: 0, y: 0 })!;
  assert.deepEqual([leg.at, leg.near], [near, 6]);
  assert.ok(stillLeads(leg, toArea(other, near), MIODEN));
  assert.ok(!stillLeads(leg, toArea(other), MIODEN));
  assert.ok(!stillLeads(leg, { ...toArea(near), done: true }, MIODEN));
  assert.ok(!stillLeads(leg, toArea(near), TWILIGHT));
  const way = nextLeg(across(SHIP), MIODEN, { x: 0, y: 0 })!;
  assert.ok(stillLeads(way, across({ ...SHIP, x: 21 }), MIODEN));
  for (const other of [{ to: TWILIGHT }, { price: 31 }, { kind: "portal" as const }]) assert.ok(!stillLeads(way, across({ ...SHIP, ...other }), MIODEN));
  assert.equal(sidestep({ x: 0, y: 0 }, { x: 9, y: 0 }, () => false), null);
  assert.deepEqual(sidestep({ x: 0, y: 0 }, { x: 9, y: 0 }, (_x, y) => y < -5)?.y, -6);
});

test("the way on foot: a long way round only when asked, and it may end near the goal", () => {
  const size = 60;
  const walk = new Uint8Array(size * size).fill(1);
  for (let y = 0; y < size - 1; y++) walk[y * size + 10] = 0;
  const terrain = new GridTerrain({ cellsX: size, cellsY: size, heights: new Float32Array(size * size), walk, patches: new Map() });
  const from = { x: 8.5 * 25, y: 12.5 };
  const to = { x: 14.5 * 25, y: 12.5 };
  assert.equal(terrain.way(from, to), null);
  assert.deepEqual(terrain.way(from, to, undefined, Infinity)?.at(-1), to);
  const end = terrain.way(from, to, 2, Infinity)!.at(-1)!;
  assert.ok(Math.abs(end.x - to.x) <= 50 && Math.abs(end.y - to.y) <= 50 && end.x > 11 * 25);
  assert.deepEqual(terrain.way(from, { x: from.x + 50, y: from.y }, 3), []);
  walk.fill(0, 59 * size, 60 * size);
  assert.equal(terrain.way(from, to, 2, Infinity), null);
});
