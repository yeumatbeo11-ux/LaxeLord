import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Inventory, itemData } from "../../src/game/items/index.js";
import { Box } from "../../src/game/items/inventory.js";
import { startTestServer, whileFailing, type TestServer } from "../helpers.js";
import { POTION, create } from "../security/player.js";

let server: TestServer;
before(async () => {
  server = await startTestServer();
});
after(() => server.stop());

test("joining two stacks happens whole or not at all, in memory and in the DB", async () => {
  const { ctx } = server.app;
  const id = await create(server, "stacker", { bag: [[POTION, 15], [POTION, 3], [POTION, 9]] });
  const open = async (): Promise<Inventory> => Inventory.open(ctx.db, id, await itemData(ctx));
  const counts = (inv: Inventory) => inv.list(Box.bag).slice(0, 3).map((i) => i?.count ?? 0);
  const inv = await open();
  // The second write: the emptied stack goes.
  await whileFailing(ctx.db, "delete", "character_items", async () => {
    await assert.rejects(inv.move(Box.bag, 1, Box.bag, 0));
  });
  assert.deepEqual([counts(inv), counts(await open())], [[15, 3, 9], [15, 3, 9]]);

  await inv.move(Box.bag, 1, Box.bag, 0);
  assert.deepEqual([counts(inv), counts(await open())], [[18, 0, 9], [18, 0, 9]]);
  const most = inv.data.maxStack(POTION);
  await inv.move(Box.bag, 2, Box.bag, 0);
  assert.deepEqual([counts(inv), counts(await open())], [[most, 0, 27 - most], [most, 0, 27 - most]]);
});
