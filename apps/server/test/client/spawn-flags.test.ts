import { test } from "node:test";
import assert from "node:assert/strict";
import { History, monstersAt, toFlags, toSpawns, type Spawns } from "../../../client/src/editor/flags.js";

test("spawns survive the way to flags and back, in their order", () => {
  const spawns: Spawns = { 10001: [[1.5, 2.5, 0], [3, 4, 9]], 10900: [[352, 430, 4]] };
  assert.deepEqual(toSpawns(toFlags(spawns)), spawns);
  assert.deepEqual([0, 4, 9, 500].map(monstersAt), [1, 1, 2, 16]);
});

test("undo and redo; a new edit ends redo; undone to what was saved is not dirty", () => {
  const [a, b, c] = [1, 2, 3].map((x) => toFlags({ 1: [[x, 0, 0]] }));
  const h = new History(a!);
  h.undo();
  assert.deepEqual([h.now, h.dirty, h.canUndo], [a, false, false]);
  h.edit(b!);
  assert.deepEqual([h.now, h.dirty], [b, true]);
  h.undo();
  assert.deepEqual([h.now, h.dirty, h.canRedo], [a, false, true]);
  h.redo();
  h.markSaved(b!);
  assert.deepEqual([h.now, h.dirty], [b, false]);
  h.undo();
  assert.equal(h.dirty, true);
  h.edit(c!);
  h.redo();
  assert.deepEqual([h.now, h.canRedo], [c, false]);
});
