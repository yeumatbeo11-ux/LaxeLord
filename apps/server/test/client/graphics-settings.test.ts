import { test } from "node:test";
import assert from "node:assert/strict";
import { GraphicsSettings } from "../../../client/src/engine/graphics-settings.js";

/** `fixed`: nothing is read or saved. */
const settings = (): GraphicsSettings => new GraphicsSettings("desktop", true);

test("the light preset caps the frames at 30 and gives the player's own limit back", () => {
  const s = settings();
  assert.equal(s.fps, 0);
  s.preset("light");
  assert.equal(s.fps, 30);
  assert.equal(s.look.smooth, false);
  assert.equal(s.look.light, true);
  s.preset("high");
  assert.equal(s.fps, 0);
  assert.equal(s.look.light, false);
  s.extra("fps", 15);
  s.preset("light");
  assert.equal(s.fps, 15);
});

test("a change within the light preset keeps the rest of it", () => {
  const s = settings();
  s.preset("light");
  s.change("crowd", 25);
  assert.equal(s.now.preset, "custom");
  assert.equal(s.fps, 30);
  assert.deepEqual([s.look.crowd, s.look.light, s.look.view], [25, true, 50]);

  s.preset("light");
  s.extra("fps", 60);
  assert.deepEqual([s.now.preset, s.fps, s.look.light, s.look.crowd], ["custom", 60, true, 10]);
});

test("settings from before stay as they were, and sleep is the default", () => {
  const saved: Record<string, string> = {
    "laxe.graphics": JSON.stringify({ preset: "custom", own: { view: 140, people: 1700, names: 1000, resolution: 100, textures: "large", smooth: true, plants: 100, effects: "high", crowd: 60 }, fps: 60 }),
  };
  const store = { getItem: (k: string) => saved[k] ?? null, setItem: (k: string, v: string) => void (saved[k] = v) };
  const s = new GraphicsSettings("desktop", false, store as never);
  assert.deepEqual([s.now.preset, s.fps, s.now.unfocused, s.look.light, s.look.view], ["custom", 60, "sleep", false, 140]);
  s.extra("unfocused", "eco");
  assert.equal(new GraphicsSettings("desktop", false, store as never).now.unfocused, "eco");
});
