import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../../db/client.js";
import { itemOptions, itemRules } from "./schema.js";

type ItemRow = [number, string, string, number, number, number, number, number, number, number, number, number, number, number, number[], number[][], ...unknown[]];

export async function seedItems(db: Db, cacheDir: string): Promise<Record<string, number>> {
  const file = join(cacheDir, "data", "items", "items.json");
  if (!existsSync(file)) return {};
  const { items, options } = JSON.parse(readFileSync(file, "utf8")) as { items: ItemRow[]; options: [number, string, number][] };
  const rows = items.map(([id, , , , , , type, kind, maxStack, durability, price, cooldownMs, attackMs, weight, needs, effects]) => {
    const [classMask = 0, level = 0, ...stats] = needs;
    return {
      id,
      type,
      kind,
      maxStack: Math.min(255, Math.max(1, maxStack)),
      durability,
      price,
      weight,
      cooldownMs,
      attackMs,
      classMask,
      level,
      needs: [0, 1, 2, 3, 4].map((i) => stats[i] ?? 0),
      effects,
    };
  });
  await db.delete(itemRules);
  for (let i = 0; i < rows.length; i += 500) await db.insert(itemRules).values(rows.slice(i, i + 500));
  await db.delete(itemOptions);
  await db.insert(itemOptions).values(options.map(([id, , value]) => ({ id, value })));
  return { item_rules: rows.length, item_options: options.length };
}
