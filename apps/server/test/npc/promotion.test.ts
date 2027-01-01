import { test } from "node:test";
import assert from "node:assert/strict";
import { Reader } from "@laxelore/protocol/reader.js";
import { decodePromote, encodePromote, promotedClass, skillCharLevel } from "@laxelore/protocol/promotion.js";

test("promoted at 20 and at 30, never back", () => {
  assert.deepEqual([1, 19, 20, 29, 30, 150].map((level) => promotedClass(6, level)), [6, 6, 14, 14, 22, 22]);
  assert.deepEqual([promotedClass(8, 20), promotedClass(8, 30), promotedClass(14, 30)], [16, 24, 22]);
  assert.deepEqual([promotedClass(14, 1), promotedClass(22, 20), promotedClass(38, 30)], [14, 22, 38]);
});

test("the fourth row waits for level 30, the third keeps the level of the data", () => {
  assert.deepEqual([skillCharLevel(706, 21), skillCharLevel(706, 48), skillCharLevel(705, 20)], [30, 48, 20]);
});

test("the promotion message: 9432, class at 4, object at 6", () => {
  const f = encodePromote(0x01020304, 14);
  assert.equal(f.id, 9432);
  assert.deepEqual([...f.body], [14, 0, 4, 3, 2, 1]);
  assert.deepEqual(decodePromote(new Reader(f)), { classId: 14, objectId: 0x01020304 });
});
