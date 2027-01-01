import { test } from "node:test";
import assert from "node:assert/strict";
import { editorWarning, loadConfig, rated } from "../../src/config.js";

test("EXP_RATE and GOLD_RATE: 1 when unset, any number from 0 up, and garbage stops the server", () => {
  const rates = (env: NodeJS.ProcessEnv): number[] => [loadConfig(env).expRate, loadConfig(env).goldRate];
  assert.deepEqual(rates({}), [1, 1]);
  assert.deepEqual(rates({ EXP_RATE: "", GOLD_RATE: " " }), [1, 1]);
  assert.deepEqual(rates({ EXP_RATE: "2.5", GOLD_RATE: "0" }), [2.5, 0]);
  for (const bad of ["-1", "2x", "1,5", "NaN", "Infinity"]) {
    assert.throws(() => loadConfig({ EXP_RATE: bad }), /EXP_RATE must be a number from 0 up/);
    assert.throws(() => loadConfig({ GOLD_RATE: bad }), /GOLD_RATE must be a number from 0 up/);
  }
});

test("DROP_RATE: 10 when unset, 0 for none, and garbage stops the server", () => {
  const drops = (text?: string): number => loadConfig({ DROP_RATE: text }).dropRate;
  assert.deepEqual([drops(), drops(""), drops("0"), drops("2.5")], [10, 10, 0, 2.5]);
  assert.throws(() => drops("-1"), /DROP_RATE must be a number from 0 up/);
});

test("WORLD_BOSS_MINUTES: 120 when unset, 0 for none, and garbage stops the server", () => {
  const minutes = (text?: string): number => loadConfig({ WORLD_BOSS_MINUTES: text }).worldBossMinutes;
  assert.deepEqual([minutes(), minutes(""), minutes("0"), minutes("30")], [120, 120, 0, 30]);
  assert.throws(() => minutes("2h"), /WORLD_BOSS_MINUTES must be a number from 0 up/);
});

test("a rated amount is whole and fits the 32 bits of the messages", () => {
  assert.deepEqual([rated(77, 1), rated(77, 2.5), rated(3, 0), rated(10, 1e300)], [77, 193, 0, 0xffffffff]);
});

test("the spawn editor is shouted about in production and with a real database, and only when it is on", () => {
  const spawnEditorToken = "a-token-only-for-tests";
  const databaseUrl = "postgres://db/laxelore";
  assert.match(editorWarning({ spawnEditorToken, databaseUrl: undefined }, { NODE_ENV: "production" })!, /WARNING.*NODE_ENV is production/);
  assert.match(editorWarning({ spawnEditorToken, databaseUrl }, {})!, /WARNING.*DATABASE_URL is set/);
  assert.equal(editorWarning({ spawnEditorToken, databaseUrl: undefined }, {}), undefined);
  assert.equal(editorWarning({ spawnEditorToken: undefined, databaseUrl }, { NODE_ENV: "production" }), undefined);
});
