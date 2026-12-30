import { test } from "node:test";
import assert from "node:assert/strict";
import { limitsUsed, withinLimit } from "../../src/core/rate.js";
import type { GameSession } from "../../src/core/session.js";

const LIMIT = { burst: 2, everyMs: 1000 };
const session = (accountId: number) => ({ accountId }) as GameSession;

test("a limit belongs to the account, fills up again, and is forgotten once it has", () => {
  const ask = (accountId: number, now: number): boolean => withinLimit(session(accountId), "x", LIMIT, now);
  assert.deepEqual([ask(1, 0), ask(1, 0), ask(1, 0), ask(2, 0)], [true, true, false, true]);
  assert.ok(withinLimit(session(1), "y", LIMIT, 0), "another count");
  assert.deepEqual([ask(1, 1000), ask(1, 1000)], [true, false]);

  for (let i = 10; i < 1000; i++) ask(i, 1000);
  assert.ok(limitsUsed.size > 900);
  ask(5000, 10_000);
  assert.equal(limitsUsed.size, 1);
});
