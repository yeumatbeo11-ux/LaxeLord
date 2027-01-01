import { mock, test } from "node:test";
import assert from "node:assert/strict";
import type { Frame } from "@laxelore/protocol/framing.js";
import { groundFrame } from "../../src/game/world/wire.js";

// Not a literal: the client's files need DOM types, which the server is checked without.
const path: string = "../../../client/src/panels/items/store.js";
interface Store {
  receive(frame: Frame): void;
  ground(): { mine: boolean }[];
  on(listener: (event: { t: string }) => void): void;
}
const { ItemStore } = (await import(path)) as { ItemStore: new (host: unknown) => Store };

test("loot of somebody else is free for all after the server's 30 seconds, and the view is told", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let now = 5000;
    let told = 0;
    const store = new ItemStore({ tables: { item: () => undefined }, send: () => undefined, now: () => now });
    store.on((event) => void (told += +(event.t === "ground")));
    const drop = groundFrame(true, { objectId: 14, itemId: 600, count: 1, at: { x: 0, y: 0 }, ownerId: 99, partyId: 0 });
    store.receive(drop);
    now += 29_999;
    assert.equal(store.ground()[0]!.mine, false);
    store.receive(drop);
    assert.equal(store.ground()[0]!.mine, false);
    now += 1;
    assert.equal(store.ground()[0]!.mine, true);
    told = 0;
    mock.timers.tick(30_100);
    assert.ok(told > 0);
  } finally {
    mock.timers.reset();
  }
});
