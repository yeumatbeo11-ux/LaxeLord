import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../../db/client.js";
import { ItemType } from "../items/data.js";
import { craftNodes, craftRecipes, craftStones } from "./schema.js";

type Pairs = [number, number][];
/** Id, name, text, two icons, grade, type, kind, stack, durability, price, cooldown, attack time, weight, needs, effects. */
type ItemRow = [number, string, string, number, number, number, number, number, number, number, number, number, number, number, number[], number[][], ...unknown[]];

interface CraftJson {
  recipes: [number, number, Pairs, number, Pairs, number][];
  nodes: [number, string, number, number, number, number][];
  stones: [number, number, number, Pairs][];
}

/** The better kinds of a plain piece, by the rule the client shows them with (betterKinds in its panels/social/craft/rules.ts). */
function betterKinds(items: Map<number, ItemRow>, id: number): Pairs {
  const plain = items.get(id);
  if (!plain || plain[6] !== ItemType.equipment || plain[5] !== 0) return [];
  const [mask = 0, level = 0, ...stats] = plain[14];
  return [1, 2, 3].flatMap((grade): Pairs => {
    const b = items.get(id + 100 * grade);
    if (!b || b[5] !== grade || b[7] !== plain[7] || b[10] < plain[10]) return [];
    const [bMask = 0, bLevel = 0, ...bStats] = b[14];
    const wearable = bLevel === level && (mask & ~bMask) === 0 && bStats.every((v, i) => v <= (stats[i] ?? 0));
    const stronger = plain[15].every(([e, p0 = 0, p1 = 0, p2 = 0]) =>
      b[15].some(([o, q0 = 0, q1 = 0, q2 = 0]) => o === e && q0 === p0 && q1 >= p1 && q2 >= p2),
    );
    return wearable && stronger ? [[b[0], grade]] : [];
  });
}

export async function seedCraft(db: Db, cacheDir: string): Promise<Record<string, number>> {
  const file = join(cacheDir, "data", "craft", "craft.json");
  const itemFile = join(cacheDir, "data", "items", "items.json");
  if (!existsSync(file) || !existsSync(itemFile)) return {};
  const craft = JSON.parse(readFileSync(file, "utf8")) as CraftJson;
  const items = new Map((JSON.parse(readFileSync(itemFile, "utf8")) as { items: ItemRow[] }).items.map((i) => [i[0], i]));
  const recipes = craft.recipes.map(([id, productId, materials, fee, learnItems, bit]) => ({
    ...{ id, productId, materials, fee, learnItems, bit },
    better: betterKinds(items, productId),
  }));
  const nodes = craft.nodes.map(([templateId, , level, castMs, productId]) => ({ templateId, level, castMs, productId }));
  const stones = craft.stones.map(([level, attribute, stoneId, extra]) => ({ level, attribute, stoneId, extra }));
  await db.delete(craftRecipes);
  await db.insert(craftRecipes).values(recipes);
  await db.delete(craftNodes);
  await db.insert(craftNodes).values(nodes);
  await db.delete(craftStones);
  await db.insert(craftStones).values(stones);
  return { craft_recipes: recipes.length, craft_nodes: nodes.length, craft_stones: stones.length };
}
