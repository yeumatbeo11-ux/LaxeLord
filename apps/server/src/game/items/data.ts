import type { Item } from "@laxelore/protocol/item-codec.js";
import type { ServerContext } from "../../core/context.js";
import type { CharacterRow } from "../../core/session.js";
import { itemOptions, itemRules } from "./schema.js";

export type ItemRule = typeof itemRules.$inferSelect;

export interface Effect {
  id: number;
  p0: number;
  p1: number;
  p2: number;
  ms: number;
}

export const toEffect = ([id = 0, p0 = 0, p1 = 0, p2 = 0, ms = 0]: number[]): Effect => ({ id, p0, p1, p2, ms });

export const ItemType = { equipment: 1, usable: 2, quest: 3 } as const;
export const GOLD = 70000;
/** The effects an enhancement's percentage raises, whatever its name: BONUS_EFFECTS of the client's item card. */
export const ENHANCED_EFFECTS: ReadonlySet<number> = new Set([13120, 13130, 13140, 10060]);

const SLOTS_OF_KIND: Record<number, number[]> = {
  9: [1, 3],
  10: [5],
  11: [7],
  12: [8],
  13: [0],
  14: [6],
  15: [9, 10],
  16: [11],
  17: [12],
};
const DUAL_KIND_MAX = 4;
const isTwoHanded = (itemId: number): boolean => [112, 114, 116].includes(Math.floor(itemId / 10000));
const baseClass = (classId: number): number => ((classId - 1) % 8) + 1;

export class ItemData {
  readonly rules = new Map<number, ItemRule>();
  /** Percent by option id. */
  readonly options = new Map<number, number>();

  static async load(ctx: ServerContext): Promise<ItemData> {
    const d = new ItemData();
    try {
      for (const r of await ctx.db.select().from(itemRules)) d.rules.set(r.id, r);
      for (const o of await ctx.db.select().from(itemOptions)) d.options.set(o.id, o.value);
    } catch (e) {
      console.warn("[items] no item_rules:", (e as Error).message);
    }
    return d;
  }

  get ready(): boolean {
    return this.rules.size > 0;
  }

  rule(id: number): ItemRule | undefined {
    return this.rules.get(id);
  }

  maxStack(id: number): number {
    return this.rules.get(id)?.maxStack ?? 1;
  }

  effects(id: number): Effect[] {
    return (this.rules.get(id)?.effects ?? []).map(toEffect);
  }

  /** The first option counts alone, as on the client's item card. */
  enhancedBy(options: number[]): number {
    return options.map((id) => this.options.get(id)).find((v) => v !== undefined) ?? 0;
  }

  canWearAt(itemId: number, slot: number, equip: (Item | null)[]): boolean {
    const r = this.rules.get(itemId);
    if (r?.type !== ItemType.equipment) return false;
    if (slot === 2 || slot === 4) return r.kind >= 1 && r.kind <= 8;
    if (slot === 1 || slot === 3) {
      if (isTwoHanded(itemId) || isTwoHanded(equip[slot + 1]?.id ?? 0)) return false;
      if (r.kind <= DUAL_KIND_MAX) return this.rules.get(equip[slot + 1]?.id ?? 0)?.kind === r.kind;
    }
    return SLOTS_OF_KIND[r.kind]?.includes(slot) ?? false;
  }

  unmet(itemId: number, c: CharacterRow): number {
    const r = this.rules.get(itemId);
    if (!r) return 0;
    if (r.classMask !== 0 && (r.classMask & (1 << (baseClass(c.classId) - 1))) === 0) return 213;
    if (c.level < r.level) return 70;
    const have = [c.strength, c.condition, c.agility, c.intelligence, c.wisdom];
    const codes = [74, 77, 76, 79, 78];
    for (let i = 0; i < 5; i++) if ((have[i] ?? 0) < (r.needs[i] ?? 0)) return codes[i]!;
    return 0;
  }
}

const loaded = new WeakMap<ServerContext, Promise<ItemData>>();

export function itemData(ctx: ServerContext): Promise<ItemData> {
  let p = loaded.get(ctx);
  if (!p) loaded.set(ctx, (p = ItemData.load(ctx)));
  return p;
}
