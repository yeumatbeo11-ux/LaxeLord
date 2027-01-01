import { test } from "node:test";
import assert from "node:assert/strict";

// Not literals, as in auto-skill.test.ts: their types need the browser's.
const world: string = "../../../client/src/hud/world/";
const { createWorldData, QuestWhat } = await import(`${world}data.js`);
const { isFar, questPlaces, questPrey } = await import(`${world}guide.js`);
const { WorldModel } = await import(`${world}model.js`);

const [DIGS, OTHER_DIGS, WOLF] = [10, 12, 20];
const [HIDE, HERB] = [600, 601];

function follow(what: number, need: [number, number][], remaining: [number, number, number]) {
  const quest = { id: 1, title: "", goal: "", start: 5, end: 5, level: 1, reward: {}, what, need };
  const map = { name: "", rect: [0, 0, 999, 999], gates: [], size: [999, 999], npcs: [[5, 1, 1]], spawns: { [DIGS]: [[100, 100, 30]], [OTHER_DIGS]: [[500, 500, 30]], [WOLF]: [[300, 300, 30]] } };
  const model = new WorldModel(
    createWorldData({
      quests: [quest],
      npcs: { 5: { name: "", title: "", level: 1, icon: 0 } },
      maps: { 7: map },
      monsters: { [DIGS]: "Digs", [OTHER_DIGS]: "Digs", [WOLF]: "Wolf" },
      items: {},
      drops: { [HIDE]: [WOLF, DIGS] },
      portals: [],
    }),
  );
  model.mapId = 7;
  model.active.set(1, { what, targets: [0, 0, 0], remaining, text: 0, npc: 5 });
  return { prey: questPrey(model, quest), areas: questPlaces(model, quest).flatMap((p: { areas: { x: number }[] }) => p.areas.map((a) => a.x)) };
}

test("a kill quest is after the monsters still missing, and not after their namesakes: those do not count", () => {
  assert.deepEqual(follow(QuestWhat.kill, [[DIGS, 5], [WOLF, 5]], [5, 1, 0]), { prey: { monsters: [DIGS, WOLF], items: [] }, areas: [100, 300] });
  assert.deepEqual(follow(QuestWhat.kill, [[DIGS, 5], [WOLF, 5]], [0, 1, 0]), { prey: { monsters: [WOLF], items: [] }, areas: [300] });
  assert.equal(follow(QuestWhat.kill, [[DIGS, 5]], [0, 0, 0]).prey, null);
});

test("a collect quest is after what drops its items; one without such a monster, or of another kind, is not fought for", () => {
  assert.deepEqual(follow(QuestWhat.collect, [[HIDE, 5]], [2, 0, 0]).prey, { monsters: [WOLF, DIGS], items: [HIDE] });
  assert.equal(follow(QuestWhat.collect, [[HERB, 5]], [2, 0, 0]).prey, null);
  assert.equal(follow(QuestWhat.combo, [[WOLF, 5]], [2, 0, 0]).prey, null);
});

test("far is another map, or on this one more than a short walk from the edge of the place", () => {
  const guide = { place: { map: 7 }, aims: [{ x: 100, y: 100, r: 30 }, { x: 900, y: 100, r: 0 }] };
  assert.equal(isFar(guide, 7, { x: 200, y: 100 }), false);
  assert.equal(isFar(guide, 7, { x: 201, y: 100 }), true);
  assert.equal(isFar(guide, 7, { x: 900, y: 160 }), false);
  assert.equal(isFar(guide, 8, { x: 100, y: 100 }), true);
});
