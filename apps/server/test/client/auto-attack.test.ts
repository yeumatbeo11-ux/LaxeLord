import { test } from "node:test";
import assert from "node:assert/strict";
import { autoAttackStep, autoSkillSlot, type AutoAttackView, type MarkedSkill } from "../../../client/src/app/auto-attack.js";

// The client has no test runner of its own; this rule is pure, so the server's runs it.
const view = (over: Partial<AutoAttackView>): AutoAttackView => ({ idle: true, target: undefined, enemy: false, passedOver: false, ...over });
const monster = { kind: "monster", alive: true };

test("auto attack fights a living monster and looks for one when there is none", () => {
  assert.equal(autoAttackStep(view({ target: monster, enemy: true })), "attack");
  assert.equal(autoAttackStep(view({})), "next");
  assert.equal(autoAttackStep(view({ target: { ...monster, alive: false }, enemy: true })), "next");
  assert.equal(autoAttackStep(view({ target: monster, enemy: true, passedOver: true })), "next");
});

test("auto attack never replaces a player or NPC the player selected", () => {
  for (const kind of ["player", "npc"])
    for (const alive of [true, false]) assert.equal(autoAttackStep(view({ target: { kind, alive } })), "wait");
});

test("auto attack fights a duel opponent only as the chosen target, while alive", () => {
  assert.equal(autoAttackStep(view({ target: { kind: "player", alive: true }, enemy: true })), "attack");
  assert.equal(autoAttackStep(view({ target: { kind: "player", alive: false }, enemy: true })), "wait");
});

test("auto attack waits while the character is busy", () => {
  assert.equal(autoAttackStep(view({ idle: false })), "wait");
  assert.equal(autoAttackStep(view({ idle: false, target: monster, enemy: true })), "wait");
});

const skill = (over: Partial<MarkedSkill> = {}): MarkedSkill => ({ target: "enemy", cooling: false, affordable: true, reaches: true, refused: false, ...over });

test("auto attack casts the first marked skill from the left that is ready", () => {
  assert.equal(autoSkillSlot([null, skill(), skill()]), 1);
  assert.equal(autoSkillSlot([skill({ cooling: true }), null, skill({ target: "area" })]), 2);
  assert.equal(autoSkillSlot([]), -1);
  assert.equal(autoSkillSlot([null, null]), -1);
});

test("a marked skill waits for its cooldown, MP, range, and after a refusal", () => {
  for (const not of [{ cooling: true }, { affordable: false }, { reaches: false }, { refused: true }]) {
    assert.equal(autoSkillSlot([skill(not)]), -1);
    assert.equal(autoSkillSlot([skill(not), skill()]), 1);
  }
});

test("marked skills for the player, allies or the fallen are never cast by auto attack", () => {
  for (const target of ["self", "ally", "party", "dead", undefined]) assert.equal(autoSkillSlot([skill({ target })]), -1);
});
