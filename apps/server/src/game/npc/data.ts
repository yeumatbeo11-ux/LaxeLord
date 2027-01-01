import { asc } from "drizzle-orm";
import { skillCharLevel } from "@laxelore/protocol/promotion.js";
import type { Db } from "../../db/client.js";
import { expLevels } from "../combat/schema.js";
import { danvianQuests } from "./bounty-data.js";
import { npcShopItems, npcTemplates, npcTrade, questTemplates, skillRules, tradeItems } from "./schema.js";

export type TradeItem = typeof tradeItems.$inferSelect;
export type SkillRule = typeof skillRules.$inferSelect;

export interface NpcInfo {
  id: number;
  name: string;
  services: string[];
  quests: number[];
  shopId: number;
  tendency: number;
  storage: boolean;
}

export interface Goods {
  index: number;
  itemId: number;
  price: number;
}

export type Pair = [number, number];

export interface QuestDef {
  id: number;
  level: number;
  start: number;
  end: number;
  classId: number;
  title: string;
  exp: number;
  money: number;
  items: Pair[];
  pick: Pair[];
  pickStep: number;
  after: number;
  next: number;
  what: number;
  need: Pair[];
  bring: Pair[];
  /** A bounty: only those of the day can be accepted. */
  daily?: true;
  /** An animal to ride that comes with the reward. */
  mount?: number;
}

export const QuestWhat = { kill: 1400, killAll: 1500, collect: 1600, skill: 4007, tame: 4910 } as const;

const pairs = (v: unknown): Pair[] => (Array.isArray(v) ? (v as Pair[]) : []);

export class NpcData {
  readonly npcs = new Map<number, NpcInfo>();
  readonly stock = new Map<number, Goods[]>();
  readonly quests = new Map<number, QuestDef>();
  readonly items = new Map<number, TradeItem>();
  readonly skills = new Map<number, SkillRule>();
  exp: number[] = [];

  static async load(db: Db): Promise<NpcData> {
    const d = new NpcData();
    const [npcs, trade, stock, quests, items, skills, exp] = await Promise.all([
      db.select().from(npcTemplates),
      db.select().from(npcTrade),
      db.select().from(npcShopItems).orderBy(asc(npcShopItems.position)),
      db.select().from(questTemplates),
      db.select().from(tradeItems),
      db.select().from(skillRules),
      db.select().from(expLevels).orderBy(asc(expLevels.level)),
    ]);
    const trades = new Map(trade.map((t) => [t.npcId, t]));
    for (const n of npcs) {
      const t = trades.get(n.id);
      d.npcs.set(n.id, {
        id: n.id,
        name: n.name,
        services: n.services,
        quests: n.quests,
        shopId: t?.shopId ?? 0,
        tendency: t?.tendency ?? 0,
        storage: t?.storage ?? false,
      });
    }
    for (const g of stock) {
      const list = d.stock.get(g.npcId) ?? [];
      list.push({ index: g.position, itemId: g.itemId, price: g.price });
      d.stock.set(g.npcId, list);
    }
    for (const q of quests) {
      const r = q.reward as Record<string, unknown>;
      const x = q.data as Record<string, unknown>;
      d.quests.set(q.id, {
        id: q.id,
        level: q.level,
        start: q.startNpc ?? 0,
        end: q.endNpc ?? 0,
        classId: q.classId ?? 0,
        title: q.title,
        exp: Number(r.exp ?? 0),
        money: Number(r.money ?? 0),
        items: pairs(r.items),
        pick: pairs(r.pick),
        pickStep: Number(r.pickStep ?? 1),
        after: Number(x.after ?? 0),
        next: Number(x.next ?? 0),
        what: Number(x.what ?? 0),
        need: pairs(x.need),
        bring: pairs(x.bring),
      });
    }
    for (const q of danvianQuests()) d.quests.set(q.id, q);
    for (const i of items) d.items.set(i.id, i);
    for (const s of skills) d.skills.set(s.code, { ...s, charLevel: skillCharLevel(s.baseId, s.charLevel) });
    d.exp = exp.map((e) => e.exp);
    return d;
  }

  levelFor(exp: number): number {
    let level = 1;
    while (level < this.exp.length && exp >= this.exp[level]!) level++;
    return level;
  }

  unitPrice(itemId: number, tendency: number, npc?: NpcInfo): number {
    const price = this.items.get(itemId)?.price ?? 0;
    if (tendency >= 0) return price;
    return npc?.tendency === 1 ? price * 2 : npc?.tendency === 2 ? Math.floor(price / 2) : price;
  }

  /**
   * NEW, not original data: a piece with a maker's name brings a third, whatever the tendency. At the full price, gear from a shop,
   * taken apart and made into other pieces, brings more than it costs. Mirrored in the client's panels/social/card/item-rules.ts.
   */
  sellPrice(itemId: number, count: number, tendency: number, npc?: NpcInfo, maker = ""): number {
    if (maker) return Math.floor(this.unitPrice(itemId, 0) / 15) * count;
    return Math.floor(this.unitPrice(itemId, tendency, npc) / 5) * count;
  }

  maxStack(itemId: number): number {
    return this.items.get(itemId)?.maxStack ?? 1;
  }

  isEquipment(itemId: number): boolean {
    return this.items.get(itemId)?.type === 1;
  }

  weight(itemId: number): number {
    return this.items.get(itemId)?.weight ?? 0;
  }
}
