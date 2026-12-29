import { test } from "node:test";
import assert from "node:assert/strict";
import { CAST_AGAIN_MS, LOOK_EVERY_MS } from "../../../client/src/app/auto-attack.js";
import { markedSlots, toggleMark } from "../../../client/src/app/skill-marks.js";

// Not a literal: its types lead to the whole client, which needs the browser's, and the server's type check has none.
const controlsFile: string = "../../../client/src/app/controls.js";
const { Controls } = await import(controlsFile);

const SMASH = 2000;

function fighting(target: { kind: string; alive: boolean } = { kind: "monster", alive: true }) {
  const intents: string[] = [];
  const state = { mayCast: true, swinging: false, busy: false };
  const slot = { code: SMASH, name: "Smash", usable: true, cooldownFraction: 0, auto: true };
  const deps = {
    sim: {
      self: { id: 1, targetId: 7 },
      idle: false,
      get mayCast() { return state.mayCast; },
      get swinging() { return state.swinging; },
      reaches: () => true,
      entity: () => target,
      intent: (i: { t: string }) => intents.push(i.t),
    },
    data: { skill: () => ({ target: "enemy" }) },
    host: { get busy() { return state.busy; }, quick: () => [null, slot], useQuick: () => SMASH, stopWork() {}, autoAttack() {}, duelOpponent: null },
    camera: {},
  };
  return { controls: new Controls(deps), intents, state };
}

test("a refused skill is not cast again until later, says nothing, and stays marked", () => {
  const { controls, intents } = fighting();
  const at = performance.now();
  controls.autoAttack(true);
  controls.fight(at);
  assert.deepEqual(intents, ["useSkill"]);
  assert.equal(controls.autoAttackFailed("skillRefused"), true);
  for (let ms = LOOK_EVERY_MS; ms < CAST_AGAIN_MS; ms += LOOK_EVERY_MS) controls.fight(at + ms);
  assert.deepEqual(intents, ["useSkill"]);
  controls.fight(performance.now() + CAST_AGAIN_MS + 1);
  assert.deepEqual(intents, ["useSkill", "useSkill"]);
});

test("a refusal of the player's own skill is still told", () => {
  const { controls } = fighting();
  controls.autoAttack(true);
  controls.fight(performance.now());
  controls.quickSlot(1);
  assert.equal(controls.autoAttackFailed("skillRefused"), false);
});

test("no skill while auto attack is off, the character is not free, or the target is no enemy", () => {
  const off = fighting();
  off.controls.fight(performance.now());
  assert.deepEqual(off.intents, []);
  for (const not of [{ mayCast: false }, { swinging: true }, { busy: true }]) {
    const { controls, intents, state } = fighting();
    Object.assign(state, not);
    controls.autoAttack(true);
    controls.fight(performance.now());
    assert.deepEqual(intents, [], JSON.stringify(not));
  }
  for (const target of [{ kind: "npc", alive: true }, { kind: "player", alive: true }, { kind: "monster", alive: false }]) {
    const { controls, intents } = fighting(target);
    controls.autoAttack(true);
    controls.fight(performance.now());
    assert.deepEqual(intents, [], target.kind);
  }
});

test("marks are kept per character", () => {
  const saved = new Map<string, string>();
  const was = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v) },
  });
  try {
    toggleMark(5, 0);
    toggleMark(5, 12);
    toggleMark(6, 3);
    toggleMark(5, 0);
    assert.deepEqual([markedSlots(5), markedSlots(6), markedSlots(7)], [[12], [3], []]);
    assert.deepEqual(JSON.parse([...saved.values()][0]!), { 5: [12], 6: [3] });
  } finally {
    if (was) Object.defineProperty(globalThis, "localStorage", was);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});
