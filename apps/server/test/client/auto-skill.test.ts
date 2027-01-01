import { test } from "node:test";
import assert from "node:assert/strict";
import { BUFF_AGAIN_MS, CAST_AGAIN_MS, LOOK_EVERY_MS } from "../../../client/src/app/auto-attack.js";
import { parseAutoConfig, type AutoConfig } from "../../../client/src/app/auto-config.js";

// Not a literal: its types lead to the whole client, which needs the browser's, and the server's type check has none.
const controlsFile: string = "../../../client/src/app/controls.js";
const { Controls } = await import(controlsFile);

const SMASH = 2000;
const CLEAVE = 2010;
const SHIELD = 3000;
const PURIFY = 9050;
const TARGETS: Record<number, string> = { [SMASH]: "enemy", [CLEAVE]: "area", [SHIELD]: "self", [PURIFY]: "ally" };

function fighting(target: { kind: string; alive: boolean; templateId?: number } = { kind: "monster", alive: true }, saved: unknown = { actives: [SMASH / 10] }) {
  const intents: string[] = [];
  const casts: number[] = [];
  const auto: AutoConfig = parseAutoConfig(saved);
  const state = { mayCast: true, swinging: false, busy: false, idle: false, attacked: false, loot: false, prey: null as { monsters: number[] } | null, stops: [] as boolean[] };
  const cooldownEndsMs = new Map<number, number>();
  const deps = {
    sim: {
      self: { id: 1, targetId: 7, cooldownEndsMs, blocks: { curMp: 10 }, effects: [] as { id: number }[] },
      me: { entity: {} },
      timeMs: 0,
      known: (_me: unknown, code: number) => ({ code, target: TARGETS[code], costMp: 5 }),
      wields: () => true,
      get idle() { return state.idle; },
      get mayCast() { return state.mayCast; },
      get swinging() { return state.swinging; },
      reaches: () => true,
      struckBy: () => state.attacked,
      entity: () => target,
      intent: (i: { t: string; code?: number }) => {
        intents.push(i.t);
        if (i.code) casts.push(i.code);
      },
    },
    data: {},
    host: { get busy() { return state.busy; }, get prey() { return state.prey; }, auto, autoLoot: () => state.loot, autoPotion() {}, useQuick: () => SMASH, stopWork: (auto?: boolean) => void state.stops.push(auto === true), autoAttack() {}, duelOpponent: null },
    camera: {},
  };
  return { controls: new Controls(deps), intents, casts, auto, state, cooldownEndsMs, effects: deps.sim.self.effects };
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

test("skills go off in the order of the settings, read live", () => {
  const { controls, casts, auto, cooldownEndsMs } = fighting(undefined, { actives: [CLEAVE / 10, SMASH / 10] });
  const at = performance.now();
  controls.autoAttack(true);
  controls.fight(at);
  cooldownEndsMs.set(CLEAVE, 1000);
  controls.fight(at + LOOK_EVERY_MS);
  auto.actives = [];
  controls.fight(at + 2 * LOOK_EVERY_MS);
  assert.deepEqual(casts, [CLEAVE, SMASH]);
});

test("a buff is cast again only after its seconds, and rests longer after a refusal", () => {
  const { controls, casts, state } = fighting(undefined, { buffs: { [SHIELD / 10]: 30 } });
  const at = performance.now();
  controls.autoAttack(true);
  state.mayCast = false;
  controls.fight(at);
  assert.deepEqual(casts, [], "a cast in progress was cut off");
  state.mayCast = true;
  controls.fight(at + LOOK_EVERY_MS);
  controls.fight(at + 29_000);
  assert.deepEqual(casts, [SHIELD]);
  controls.fight(at + 31_000);
  assert.deepEqual(casts, [SHIELD, SHIELD]);

  const refused = fighting(undefined, { buffs: { [SHIELD / 10]: 5 } });
  refused.controls.autoAttack(true);
  refused.controls.fight(performance.now());
  assert.equal(refused.controls.autoAttackFailed("skillRefused"), true);
  refused.controls.fight(performance.now() + BUFF_AGAIN_MS - 1000);
  assert.deepEqual(refused.casts, [SHIELD]);
  refused.controls.fight(performance.now() + BUFF_AGAIN_MS + 1000);
  assert.deepEqual(refused.casts, [SHIELD, SHIELD]);
});

test("a cure is cast only against what it cures, and then without waiting for its seconds", () => {
  const { controls, casts, effects } = fighting({ kind: "npc", alive: true }, { buffs: { [PURIFY / 10]: 600 } });
  const at = performance.now();
  controls.autoAttack(true);
  controls.fight(at);
  effects.push({ id: 16080 });
  controls.fight(at + LOOK_EVERY_MS);
  assert.deepEqual(casts, [], "Recovery is for a stun");
  effects.push({ id: 16040 });
  controls.fight(at + 2 * LOOK_EVERY_MS);
  controls.fight(at + 3 * LOOK_EVERY_MS);
  assert.deepEqual(casts, [PURIFY, PURIFY]);
});

test("loot comes before the next monster, also while one strikes the player, and after a kill it is waited for once", () => {
  for (const attacked of [false, true]) {
    const target = { kind: "monster", alive: true };
    const { controls, intents, state } = fighting(target, {});
    Object.assign(state, { idle: true, attacked });
    const at = performance.now();
    controls.autoAttack(true);
    controls.fight(at);
    target.alive = false;
    controls.fight(at + LOOK_EVERY_MS);
    assert.deepEqual(intents, ["attack"], "the drops may still come");
    state.loot = true;
    controls.fight(at + 2 * LOOK_EVERY_MS);
    assert.deepEqual(intents, ["attack"]);
    state.loot = false;
    controls.fight(at + 3 * LOOK_EVERY_MS);
    assert.deepEqual(intents, ["attack", "selectNearest"]);
  }
});

test("a hunt for a quest leaves other monsters alone unless they attack, and only the player's own blow ends the run", () => {
  const seen = (templateId: number, over = {}): string[] => {
    const { controls, intents, state } = fighting({ kind: "monster", alive: true, templateId }, {});
    Object.assign(state, { idle: true, prey: { monsters: [5] }, ...over });
    controls.autoAttack(true);
    controls.fight(performance.now());
    return intents;
  };
  assert.deepEqual(seen(5), ["attack"]);
  assert.deepEqual(seen(6), ["selectNearest"]);
  assert.deepEqual(seen(6, { attacked: true }), ["attack"]);
  assert.deepEqual(seen(6, { prey: null }), ["attack"]);

  const { controls, state } = fighting({ kind: "monster", alive: true, templateId: 5 });
  Object.assign(state, { idle: true, prey: { monsters: [5] } });
  controls.autoAttack(true);
  controls.fight(performance.now());
  state.mayCast = false;
  controls.fight(performance.now() + LOOK_EVERY_MS);
  controls.quickSlot(1);
  controls.attack();
  assert.deepEqual(state.stops, [true, true, false, false]);
});
