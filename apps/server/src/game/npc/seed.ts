import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../../db/client.js";
import { npcShopItems, npcTemplates, npcTrade, skillRules, tradeItems } from "./schema.js";

type ItemRow = [number, string, string, number, number, number, number, number, number, number, number, number, number, number, ...unknown[]];
type NpcRow = [number, string, string, number, number, number];
type SkillLevelRow = [number, number, number, number, number, number, number[], number, unknown];
type SkillRow = [number, string, string, number, number, SkillLevelRow[]];

interface ItemsJson {
  items: ItemRow[];
  shops: Record<string, number[]>;
  npcs: NpcRow[];
}

const GAUGE_KIND = 4;

async function chunks<T>(rows: T[], insert: (chunk: T[]) => Promise<unknown>, size = 500): Promise<void> {
  for (let i = 0; i < rows.length; i += size) await insert(rows.slice(i, i + size));
}

export async function seedNpc(db: Db, cacheDir: string): Promise<Record<string, number>> {
  const dir = join(cacheDir, "data", "items");
  const report: Record<string, number> = {};
  if (!existsSync(join(dir, "items.json"))) return report;
  const items = JSON.parse(readFileSync(join(dir, "items.json"), "utf8")) as ItemsJson;

  const trade = items.items.map(([id, , , , , , type, kind, maxStack, durability, price, , , weight]) => ({
    id,
    type,
    kind,
    maxStack: Math.min(255, Math.max(1, maxStack)),
    durability,
    price,
    weight,
  }));
  await db.delete(tradeItems);
  await chunks(trade, (c) => db.insert(tradeItems).values(c));
  report.trade_items = trade.length;
  const priceOf = new Map(trade.map((t) => [t.id, t.price]));

  const known = new Set((await db.select({ id: npcTemplates.id }).from(npcTemplates)).map((r) => r.id));
  const missing = items.npcs.filter(([id]) => !known.has(id)).map(([id, name, title]) => ({ id, name, title }));
  if (missing.length) await db.insert(npcTemplates).values(missing);
  const traders = items.npcs.map(([npcId, , , storage, shopId, tendency]) => ({ npcId, shopId, tendency, storage: storage === 400 }));
  await db.delete(npcTrade);
  await db.insert(npcTrade).values(traders);
  report.npc_trade = traders.length;
  const stock: (typeof npcShopItems.$inferInsert)[] = [];
  for (const [templateId, , , , shopId] of items.npcs) {
    (items.shops[shopId] ?? []).forEach((itemId, position) => {
      const price = priceOf.get(itemId) ?? 0;
      if (itemId && price > 0) stock.push({ npcId: templateId, position, itemId, price });
    });
  }
  await db.delete(npcShopItems);
  await chunks(stock, (c) => db.insert(npcShopItems).values(c));
  report.npc_shop_items = stock.length;

  if (existsSync(join(dir, "skills.json"))) {
    const { skills } = JSON.parse(readFileSync(join(dir, "skills.json"), "utf8")) as { skills: SkillRow[] };
    const rules = skills.flatMap(([baseId, , , , kind, levels]) =>
      levels.map(([step, , , , points, charLevel, before, jobMask]) => ({
        code: baseId * 10 + step,
        baseId,
        level: step + 1,
        points,
        charLevel,
        before,
        jobMask: jobMask >>> 0,
        gauge: kind === GAUGE_KIND,
      })),
    );
    await db.delete(skillRules);
    await chunks(rules, (c) => db.insert(skillRules).values(c));
    report.skill_rules = rules.length;
  }
  return report;
}
