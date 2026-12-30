import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { power, powerOf, setPower, viewGap, whenAwake } from "../../../client/src/engine/power.js";
import { FixedStep, FrameLimiter } from "../../../client/src/engine/clock.js";

afterEach(() => setPower("full"));

test("a hidden page always sleeps, an unfocused one does what the player chose, a focused one plays", () => {
  for (const choice of ["sleep", "eco", "normal"] as const) {
    assert.equal(powerOf(true, true, choice), "sleep");
    assert.equal(powerOf(true, false, choice), "sleep");
    assert.equal(powerOf(false, true, choice), "full");
  }
  assert.equal(powerOf(false, false, "sleep"), "sleep");
  assert.equal(powerOf(false, false, "eco"), "eco");
  assert.equal(powerOf(false, false, "normal"), "full");
});

test("a loop stands still while the window sleeps and goes on once, not once for each missed frame", () => {
  let frames = 0;
  const loop = (): void => whenAwake(() => void frames++);
  loop();
  assert.equal(frames, 1);
  setPower("sleep");
  loop();
  setPower("sleep");
  assert.equal(frames, 1);
  setPower("eco");
  assert.equal(frames, 2);
  setPower("full");
  assert.equal(frames, 2);
});

test("small views draw at their own rate, ten times a second in eco, never asleep", () => {
  assert.equal(viewGap(33), 33);
  setPower("eco");
  assert.equal(power(), "eco");
  assert.equal(viewGap(33), 100);
  assert.equal(viewGap(200), 200);
  setPower("sleep");
  assert.equal(viewGap(33), Infinity);
});

test("ticks of 250 ms keep the game at full speed; the first frame after waking has no long step", () => {
  const clock = new FixedStep();
  clock.advance(0, 60);
  let steps = 0;
  for (let at = 254; at <= 60_000; at += 254) steps += clock.advance(at, 60);
  assert.ok(steps * 20 > 59_500, `${steps * 20} ms of 60 s`);
  clock.advance(60_000, 60);
  assert.ok(clock.advance(60_016) <= 1);
});

test("eco draws ten of the frames of a second", () => {
  const limiter = new FrameLimiter();
  limiter.fps = 10;
  let drawn = 0;
  for (let at = 1000; at < 11_000; at += 1000 / 30) drawn += Number(limiter.due(at));
  assert.ok(drawn >= 99 && drawn <= 101, `${drawn} in 10 s`);
});
