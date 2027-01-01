import { and, eq } from "drizzle-orm";
import { makeItem, type Item } from "@laxelore/protocol/item-codec.js";
import { BAG_SLOTS } from "@laxelore/protocol/wire.js";
import type { Db } from "../../db/client.js";
import { characterItems } from "../items/schema.js";
import { toItem, type ItemRow } from "../../core/characters.js";
import type { NpcData } from "./data.js";

export const Box = { bag: 1, equipment: 3, storage: 4, shop: 8 } as const;
export const SIZE: Record<number, number> = { [Box.bag]: BAG_SLOTS, [Box.equipment]: 13, [Box.storage]: 45 };

export interface Change {
  slot: number;
  item: Item | null;
}

export class Container {
  readonly db: Db;
  readonly charId: number;
  readonly box: number;
  readonly slots: (ItemRow | null)[];

  private constructor(db: Db, charId: number, box: number, rows: ItemRow[]) {
    this.db = db;
    this.charId = charId;
    this.box = box;
    this.slots = Array<ItemRow | null>(SIZE[box] ?? 0).fill(null);
    for (const r of rows) if (r.slot >= 0 && r.slot < this.slots.length) this.slots[r.slot] = r;
  }

  static async open(db: Db, charId: number, box: number): Promise<Container> {
    const rows = await db
      .select()
      .from(characterItems)
      .where(and(eq(characterItems.characterId, charId), eq(characterItems.container, box)));
    return new Container(db, charId, box, rows);
  }

  item(slot: number): Item | null {
    const r = this.slots[slot];
    return r ? toItem(r) : null;
  }

  items(): (Item | null)[] {
    return this.slots.map((r) => (r ? toItem(r) : null));
  }

  firstFree(): number {
    return this.slots.findIndex((r) => r === null);
  }

  count(itemId: number): number {
    return this.slots.reduce((n, r) => n + (r?.itemId === itemId ? r.count : 0), 0);
  }

  room(itemId: number, data: NpcData): number {
    const most = data.maxStack(itemId);
    return this.slots.reduce((n, r) => n + (r === null ? most : plain(r, itemId) ? Math.max(0, most - r.count) : 0), 0);
  }

  /** Whether all of these fit together; `room` alone would promise the same free slot to each. */
  fits(items: [number, number][], data: NpcData): boolean {
    const want = new Map<number, number>();
    for (const [itemId, count] of items) if (count > 0) want.set(itemId, (want.get(itemId) ?? 0) + count);
    const free = this.slots.filter((r) => r === null).length;
    let used = 0;
    for (const [itemId, count] of want) {
      const most = data.maxStack(itemId);
      const stacked = this.room(itemId, data) - free * most;
      used += Math.ceil(Math.max(0, count - stacked) / most);
    }
    return used <= free;
  }

  weight(data: NpcData): number {
    return this.slots.reduce((n, r) => n + (r ? r.count * data.weight(r.itemId) : 0), 0);
  }

  async put(slot: number, item: Item): Promise<Change> {
    const r = this.slots[slot];
    const values = {
      itemId: item.id,
      count: item.count,
      durability: item.durability,
      intensify: item.intensify,
      quality: item.quality,
      options: item.options,
      text: item.text,
    };
    if (r) {
      await this.db.update(characterItems).set(values).where(eq(characterItems.id, r.id));
      this.slots[slot] = { ...r, ...values };
    } else {
      const [made] = await this.db
        .insert(characterItems)
        .values({ characterId: this.charId, container: this.box, slot, ...values })
        .returning();
      this.slots[slot] = made!;
    }
    return { slot, item };
  }

  async clear(slot: number): Promise<Change> {
    const r = this.slots[slot];
    if (r) await this.db.delete(characterItems).where(eq(characterItems.id, r.id));
    this.slots[slot] = null;
    return { slot, item: null };
  }

  async setCount(slot: number, count: number): Promise<Change> {
    const item = this.item(slot);
    if (!item) return { slot, item: null };
    return count <= 0 ? this.clear(slot) : this.put(slot, { ...item, count });
  }

  async add(itemId: number, count: number, data: NpcData): Promise<Change[] | null> {
    if (count <= 0) return [];
    if (this.room(itemId, data) < count) return null;
    const most = data.maxStack(itemId);
    const out: Change[] = [];
    let left = count;
    if (most > 1) {
      for (let slot = 0; slot < this.slots.length && left > 0; slot++) {
        const r = this.slots[slot];
        if (!r || !plain(r, itemId) || r.count >= most) continue;
        const n = Math.min(left, most - r.count);
        out.push(await this.setCount(slot, r.count + n));
        left -= n;
      }
    }
    while (left > 0) {
      const slot = this.firstFree();
      const n = Math.min(left, most);
      out.push(await this.put(slot, fresh(itemId, n, data)));
      left -= n;
    }
    return out;
  }

  /** An item from elsewhere with all it has; what is plain joins the stacks there are. False, and nothing changed, without room. */
  async receive(item: Item, data: NpcData): Promise<boolean> {
    if (data.maxStack(item.id) > 1 && isPlain(item)) return (await this.add(item.id, item.count, data)) !== null;
    const slot = this.firstFree();
    if (slot >= 0) await this.put(slot, item);
    return slot >= 0;
  }

  /** The plainest first, as the client promises when it warns of losing a good one (keepValue in its craft rules). */
  async take(itemId: number, count: number): Promise<Change[]> {
    const out: Change[] = [];
    let left = count;
    const have = this.slots.flatMap((r, slot) => (r?.itemId === itemId ? [{ r, slot }] : []));
    for (const { r, slot } of have.sort((a, b) => worth(a.r) - worth(b.r) || b.slot - a.slot)) {
      if (left <= 0) break;
      const n = Math.min(left, r.count);
      out.push(await this.setCount(slot, r.count - n));
      left -= n;
    }
    return out;
  }
}

const worth = (r: ItemRow): number => r.intensify * 2 + (r.quality === 2 ? 1 : 0);

const plain = (r: ItemRow, itemId: number): boolean =>
  r.itemId === itemId && r.intensify === 0 && r.quality === 0 && r.text === "" && r.options.every((o) => o === 0);

export const isPlain = (i: Item): boolean =>
  i.durability === 0 && i.intensify === 0 && i.quality === 0 && i.text === "" && i.options.every((o) => o === 0);

export function fresh(itemId: number, count: number, data: NpcData): Item {
  const item = makeItem(itemId, count);
  if (data.isEquipment(itemId)) item.durability = data.items.get(itemId)?.durability ?? 0;
  return item;
}
