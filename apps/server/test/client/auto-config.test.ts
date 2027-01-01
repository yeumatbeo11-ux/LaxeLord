import { test } from "node:test";
import assert from "node:assert/strict";
import { autoConfig, moveSkill, parseAutoConfig, saveAutoConfig, skillUse, toggleSkill, wantedLoot } from "../../../client/src/app/auto-config.js";

const UNSET = { actives: [], buffs: {}, loot: { on: true, what: "all", within: "normal" }, potions: { hp: 0, mp: 0 }, range: "far" };

function withStorage(saved: Record<string, string>, run: (saved: Record<string, string>) => void): void {
  const was = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => saved[k] ?? null, setItem: (k: string, v: string) => void (saved[k] = v) },
  });
  try {
    run(saved);
  } finally {
    if (was) Object.defineProperty(globalThis, "localStorage", was);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
}

test("whatever is saved, the settings are sound; nothing saved leaves all but looting off", () => {
  for (const saved of [undefined, null, 5, "x", [], { actives: 3, buffs: [], loot: 1, potions: null, range: "moon" }]) assert.deepEqual(parseAutoConfig(saved), UNSET);
  assert.deepEqual(
    parseAutoConfig({ actives: [7, 7, -1, "8", 9.5, 9], buffs: { 3: 1, 4: 1e9, 5: "x", y: 20 }, loot: { on: 1, what: "gold", within: "near" }, potions: { hp: 500, mp: -3 }, range: "near" }),
    { actives: [7, 9], buffs: { 3: 5, 4: 3600, 5: 60 }, loot: { on: true, what: "gold", within: "near" }, potions: { hp: 95, mp: 0 }, range: "near" },
  );
});

test("marks from before the settings become skills once, when the bar is known, and stay saved", () => {
  const marks = JSON.stringify({ 51: [12, 0], 52: "broken" });
  withStorage({ "laxelore.autoskill": marks }, (saved) => {
    assert.deepEqual(autoConfig(51, () => null), UNSET);
    assert.equal(saved["laxelore.auto"], undefined);
    const byslot = (slots: number[]): number[] => slots.map((slot) => 200 + slot);
    assert.deepEqual(autoConfig(51, byslot).actives, [200, 212]);
    assert.deepEqual(JSON.parse(saved["laxelore.auto"]!)[51].actives, [200, 212]);
    assert.deepEqual(autoConfig(52, byslot), UNSET);
    assert.equal(saved["laxelore.autoskill"], marks);
  });
});

test("looting is on for saves from when it was off by default, but stays off where the player switched it off", () => {
  const saved = (loot: object, version?: number): boolean => parseAutoConfig({ loot: { on: false, what: "all", within: "normal", ...loot }, version }).loot.on;
  assert.deepEqual([saved({}), saved({ what: "gold" }), saved({ within: "far" }), saved({}, 2)], [true, false, false, false]);
  withStorage({}, (store) => {
    autoConfig(63, () => []).loot.on = false;
    saveAutoConfig(63);
    assert.equal(parseAutoConfig(JSON.parse(store["laxelore.auto"]!)[63]).loot.on, false);
  });
});

test("settings are kept per character", () => {
  withStorage({ "laxelore.auto": JSON.stringify({ 61: { actives: [4] } }) }, (saved) => {
    const none = (): number[] => [];
    toggleSkill(autoConfig(62, none), "actives", 9);
    saveAutoConfig(62);
    const all = JSON.parse(saved["laxelore.auto"]!);
    assert.deepEqual([all[61].actives, all[62].actives, autoConfig(61, none).actives], [[4], [9], [4]]);
  });
});

test("skills are switched and put in order", () => {
  assert.deepEqual(["enemy", "area", "self", "ally", "party", "dead"].map(skillUse), ["actives", "actives", "buffs", "buffs", "buffs", null]);
  const config = parseAutoConfig({ actives: [1, 2, 3] });
  moveSkill(config, 3, -1);
  moveSkill(config, 1, -1);
  moveSkill(config, 2, 1);
  assert.deepEqual(config.actives, [1, 3, 2]);
  toggleSkill(config, "actives", 3);
  toggleSkill(config, "buffs", 8, 90);
  toggleSkill(config, "buffs", 9, 0);
  assert.deepEqual([config.actives, config.buffs], [[1, 2], { 8: 90, 9: 60 }]);
  toggleSkill(config, "buffs", 8);
  assert.deepEqual(config.buffs, { 9: 60 });
});

test("auto goes only for the player's own loot, of the chosen kind, inside the radius", () => {
  const me = { x: 100, y: 0 };
  const loot = (x: number, over = {}) => ({ x, money: false, quest: false, mine: true, position: { x, y: 0 }, ...over });
  const ground = [loot(290), loot(301), loot(120), loot(90, { quest: true }), loot(60, { money: true }), loot(100, { mine: false, money: true })];
  const of = (what: "gold" | "quest" | "all") => wantedLoot(ground, { on: true, what, within: "normal" }, { x: 0, y: 0 }, me).map((g) => g.x);
  assert.deepEqual([of("gold"), of("quest"), of("all")], [[60], [90, 60], [90, 120, 60, 290]]);
  const forQuest = [...ground, loot(490, { needed: true }), loot(501, { needed: true }), loot(110, { needed: true, mine: false })];
  const off = wantedLoot(forQuest, { on: false, what: "all", within: "near" }, { x: 0, y: 0 }, me);
  assert.deepEqual(off.map((g) => g.x), [490], "with looting off, only what auto-run needs");
});
