import { test } from "node:test";
import assert from "node:assert/strict";
import { keyBindings, keyCode } from "../../../client/src/input/bindings.js";

test("a key event without a code has no action", () => {
  assert.equal(keyBindings.at(undefined), undefined);
  assert.equal(keyBindings.at(keyCode({ shiftKey: true } as never)), undefined);
  assert.equal(keyBindings.at("KeyW"), "forward");
  assert.equal(keyBindings.at("Shift+KeyW"), "forward");
});
