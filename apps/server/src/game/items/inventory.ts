import { and, eq, inArray } from "drizzle-orm";
import { makeItem, type Item } from "@laxelore/protocol/item-codec.js";
import { BAG_SLOTS } from "@laxelore/protocol/wire.js";
import type { Db } from "../../db/client.js";
import { toItem, type ItemRow } from "../../core/characters.js";
import { characterItems } from "./schema.js";
import type { ServerContext } from "../../core/context.js";
import { ItemType, itemData, type ItemData } from "./data.js";

export const Box = { bag: 1, equipment: 3 } as const;
export const SIZE: Record<number, number> = { [Box.bag]: BAG_SLOTS, [Box.equipment]: 13 };

export interface Place {
  box: number;
  slot: number;
  item: Item | null;
}

export class Inventory {
  readonly db: Db;
  readonly charId: number;
  readonly data: ItemData;
  private readonly boxes = new Map<number, (ItemRow | null)[]>();

  private constructor(db: Db, charId: number, data: ItemData) {
    this.db = db;
    this.charId = charId;
    this.data = data;
  }

  static async open(db: Db, charId: number, data: ItemData): Promise<Inventory> {
    const inv = new Inventory(db, charId, data);
    for (const [box, size] of Object.entries(SIZE)) inv.boxes.set(Number(box), Array<ItemRow | null>(size).fill(null));
    const rows = await db
      .select()
      .from(characterItems)
      .where(and(eq(characterItems.characterId, charId), inArray(characterItems.container, [Box.bag, Box.equipment])));
    for (const r of rows) {
      const list = inv.boxes.get(r.container);
      if (list && r.slot >= 0 && r.slot < list.length) list[r.slot] = r;
    }
    return inv;
  }

  list(box: number): (Item | null)[] {
    return (this.boxes.get(box) ?? []).map((r) => (r ? toItem(r) : null));
  }

  item(box: number, slot: number): Item | null {
    const r = this.boxes.get(box)?.[slot];
    return r ? toItem(r) : null;
  }

  place(box: number, slot: number): Place {
    return { box, slot, item: this.item(box, slot) };
  }

  valid(box: number, slot: number): boolean {
    return slot >= 0 && slot < (SIZE[box] ?? 0);
  }

  weight(): number {
    let n = 0;
    for (const list of this.boxes.values()) for (const r of list) if (r) n += r.count * (this.data.rule(r.itemId)?.weight ?? 0);
    return n;
  }

  /** With a `count` below the whole stack, only that many: to an empty slot or a stack of the same. */
  async move(fromBox: number, fromSlot: number, toBox: number, toSlot: number, count?: number): Promise<[Place, Place] | number> {
    const src = this.boxes.get(fromBox);
    const dst = this.boxes.get(toBox);
    if (!src || !dst || !this.valid(fromBox, fromSlot) || !this.valid(toBox, toSlot)) return 103;
    const a = src[fromSlot];
    const b = dst[toSlot];
    if (!a) return 101;
    const wanted = count ?? a.count;
    if (wanted < 1 || wanted > a.count) return 101;
    if (a === b) return [this.place(fromBox, fromSlot), this.place(toBox, toSlot)];
    const equip = this.list(Box.equipment);
    if (toBox === Box.equipment && !this.data.canWearAt(a.itemId, toSlot, equip)) return 103;
    if (b && fromBox === Box.equipment && !this.data.canWearAt(b.itemId, fromSlot, equip)) return 103;
    const most = this.data.maxStack(a.itemId);
    if (b && most > 1 && plain(a) && plain(b) && a.itemId === b.itemId && b.count < most) {
      const n = Math.min(wanted, most - b.count);
      const left = a.count - n;
      await this.db.transaction(async (tx) => {
        await tx.update(characterItems).set({ count: b.count + n }).where(eq(characterItems.id, b.id));
        if (left > 0) await tx.update(characterItems).set({ count: left }).where(eq(characterItems.id, a.id));
        else await tx.delete(characterItems).where(eq(characterItems.id, a.id));
      });
      dst[toSlot] = { ...b, count: b.count + n };
      src[fromSlot] = left > 0 ? { ...a, count: left } : null;
    } else if (wanted < a.count) {
      if (b) return 123;
      const { id: _id, ...rest } = a;
      const part = { ...rest, container: toBox, slot: toSlot, count: wanted };
      const left = a.count - wanted;
      const made = await this.db.transaction(async (tx) => {
        await tx.update(characterItems).set({ count: left }).where(eq(characterItems.id, a.id));
        return (await tx.insert(characterItems).values(part).returning())[0]!;
      });
      dst[toSlot] = made;
      src[fromSlot] = { ...a, count: left };
    } else {
      await this.db.transaction(async (tx) => {
        if (b) await tx.update(characterItems).set({ container: 0, slot: -1 }).where(eq(characterItems.id, b.id));
        await tx.update(characterItems).set({ container: toBox, slot: toSlot }).where(eq(characterItems.id, a.id));
        if (b) await tx.update(characterItems).set({ container: fromBox, slot: fromSlot }).where(eq(characterItems.id, b.id));
      });
      dst[toSlot] = { ...a, container: toBox, slot: toSlot };
      src[fromSlot] = b ? { ...b, container: fromBox, slot: fromSlot } : null;
    }
    return [this.place(fromBox, fromSlot), this.place(toBox, toSlot)];
  }

  async setCount(box: number, slot: number, count: number): Promise<Place> {
    const list = this.boxes.get(box)!;
    const r = list[slot];
    if (!r) return this.place(box, slot);
    if (count <= 0) {
      await this.db.delete(characterItems).where(eq(characterItems.id, r.id));
      list[slot] = null;
    } else {
      await this.db.update(characterItems).set({ count }).where(eq(characterItems.id, r.id));
      list[slot] = { ...r, count };
    }
    return this.place(box, slot);
  }

  room(itemId: number): number {
    const most = this.data.maxStack(itemId);
    return this.boxes.get(Box.bag)!.reduce((n, r) => n + (r === null ? most : r.itemId === itemId && plain(r) ? Math.max(0, most - r.count) : 0), 0);
  }

  /** Several writes: to call inside a transaction, with an inventory that is thrown away when it fails. */
  async add(itemId: number, count: number): Promise<Place[] | null> {
    if (count <= 0) return [];
    if (this.room(itemId) < count) return null;
    const bag = this.boxes.get(Box.bag)!;
    const most = this.data.maxStack(itemId);
    const out: Place[] = [];
    let left = count;
    for (let slot = 0; most > 1 && slot < bag.length && left > 0; slot++) {
      const r = bag[slot];
      if (!r || r.itemId !== itemId || !plain(r) || r.count >= most) continue;
      const n = Math.min(left, most - r.count);
      out.push(await this.setCount(Box.bag, slot, r.count + n));
      left -= n;
    }
    while (left > 0) {
      const n = Math.min(left, most);
      const item = makeItem(itemId, n);
      const rule = this.data.rule(itemId);
      if (rule?.type === ItemType.equipment) item.durability = rule.durability;
      out.push(...(await this.put(item))!);
      left -= n;
    }
    return out;
  }

  /** An item with all it has, in the first free slot; null without one. */
  async put({ id: itemId, ...rest }: Item): Promise<Place[] | null> {
    const bag = this.boxes.get(Box.bag)!;
    const slot = bag.findIndex((r) => r === null);
    if (slot < 0) return null;
    const [made] = await this.db
      .insert(characterItems)
      .values({ characterId: this.charId, container: Box.bag, slot, itemId, ...rest })
      .returning();
    bag[slot] = made!;
    return [this.place(Box.bag, slot)];
  }
}

const plain = (r: ItemRow): boolean => r.intensify === 0 && r.quality === 0 && r.text === "" && r.options.every((o) => o === 0);

export async function weightOf(ctx: ServerContext, charId: number): Promise<number> {
  return (await Inventory.open(ctx.db, charId, await itemData(ctx))).weight();
}
