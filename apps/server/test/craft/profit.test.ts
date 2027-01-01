import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join as path } from "node:path";
import { and, eq } from "drizzle-orm";
import { encodeMoveItem, makeItem } from "@laxelore/protocol/item-codec.js";
import { loadConfig } from "../../src/config.js";
import { ODDS, POWDERS, apartPowder, craftData } from "../../src/game/craft/data.js";
import { itemData } from "../../src/game/items/data.js";
import { characterItems } from "../../src/game/items/schema.js";
import { npcOf } from "../../src/game/npc/index.js";
import { startTestServer } from "../helpers.js";
import { ask, beside, join } from "../security/player.js";

const PIRRO = 41121;
const SWORD = 2123001;
const files = ["craft/craft.json", "items/items.json"].map((f) => path(loadConfig().cacheDir, "data", f));

test("nothing that is made of bought goods sells for more than they cost", { skip: !files.every((f) => existsSync(f)) && "no gamedata" }, async () => {
  const server = await startTestServer();
  try {
    const { ctx } = server.app;
    const data = await npcOf(ctx).tables();
    const { recipes } = await craftData(ctx);
    const { rules } = await itemData(ctx);
    const shops = [...data.npcs.values()].filter((n) => n.shopId > 0);
    const loops: string[] = [];
    for (const tendency of [0, -1]) {
      /** The least gold that each thing can be had for. */
      const cost = new Map<number, number>();
      const had = (id: number, price: number): boolean => price < (cost.get(id) ?? Infinity) - 1e-9 && !!cost.set(id, price);
      const costOf = (materials: [number, number][]): number => materials.reduce((sum, [id, count]) => sum + (cost.get(id) ?? Infinity) * count, 0);
      for (const npc of shops) for (const { itemId } of data.stock.get(npc.id) ?? []) had(itemId, data.unitPrice(itemId, tendency, npc));
      // As if all powder were of the kind that is wanted: less than it really costs.
      for (const [id, price] of [...cost]) {
        const rule = rules.get(id);
        if (rule?.type === 1) for (const powder of POWDERS) had(powder, price / (2 * apartPowder(rule.level)));
      }
      for (let more = true; more; ) {
        more = false;
        for (const { productId, materials } of recipes.values()) if (had(productId, costOf(materials))) more = true;
        for (const powder of POWDERS) if (had(powder, (cost.get(powder + 1) ?? Infinity) / 100)) more = true;
      }
      const brings = (id: number, maker: string): number => Math.max(...shops.map((npc) => data.sellPrice(id, 1, tendency, npc, maker)));
      let counted = 0;
      for (const { id, productId, materials, better } of recipes.values()) {
        const maker = data.isEquipment(productId) ? "maker" : "";
        const luck = better.map(([kind, grade]) => ({ kind, odds: ODDS.grades[grade - 1]! }));
        const usual = 1 - luck.reduce((sum, { odds }) => sum + odds, 0);
        const income = luck.reduce((sum, { kind, odds }) => sum + odds * brings(kind, maker), usual * brings(productId, maker));
        const spent = costOf(materials);
        if (spent < Infinity) counted++;
        if (income > spent) loops.push(`${id} with tendency ${tendency}: ${spent.toFixed(0)} -> ${income.toFixed(0)}`);
      }
      assert.ok(counted > 200, "most can be made of what is for sale");
      for (const id of cost.keys()) assert.ok(brings(id, "") <= cost.get(id)! || data.isEquipment(id), `${id} sells for more than it costs`);
    }
    assert.deepEqual(loops, []);

    // The trader goes by the maker's name on the piece itself.
    const p = await join(server, "peddler", { bag: [[SWORD, 1], [SWORD, 1]] });
    const pirro = beside(server, p, PIRRO);
    await ctx.db.update(characterItems).set({ text: "peddler" }).where(and(eq(characterItems.characterId, p.id), eq(characterItems.slot, 1)));
    const paid: number[] = [];
    for (const slot of [0, 1]) {
      const was = p.s.char!.money;
      await ask(p.c, encodeMoveItem(p.id, { owner: p.id, container: 1, slot, item: makeItem(SWORD) }, { owner: pirro, container: 8, slot: 0, item: null }));
      paid.push(p.s.char!.money - was);
    }
    const price = data.unitPrice(SWORD, 0);
    assert.deepEqual(paid, [Math.floor(price / 5), Math.floor(price / 15)]);
    p.c.close();
  } finally {
    await server.stop();
  }
});
