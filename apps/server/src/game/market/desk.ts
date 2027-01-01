import { and, asc, count, desc, eq, inArray, isNotNull } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import type { Item } from "@laxelore/protocol/item-codec.js";
import type { Db } from "../../db/client.js";
import type { CharacterRow } from "../../core/session.js";
import { inventory } from "../../core/wire.js";
import { Box, isPlain, type Container } from "../npc/bag.js";
import type { NpcData } from "../npc/data.js";
import { recount } from "../npc/quests.js";
import type { NpcService, Op } from "../npc/service.js";
import { TRADABLE } from "../trade/data.js";
import { moneyFrame } from "../world/wire.js";
import { DEALS_SHOWN, RULES, SHELF } from "./data.js";
import { marketDeals, marketGoods, marketOrders, marketShops } from "./schema.js";
import type { Good, ListingRow, MarketNews, Wanted } from "./wire.js";

type ShopRow = typeof marketShops.$inferSelect;
type GoodRow = typeof marketGoods.$inferSelect;
type OrderRow = typeof marketOrders.$inferSelect;

/** Rolls everything back; `why` is one of the client's e_ texts. */
export class Refusal extends Error {
  readonly why: string;
  constructor(why: string) {
    super(`market refused: ${why}`);
    this.why = why;
  }
}

export const fail = (why: string): never => {
  throw new Refusal(why);
};

/** What the client sent, or `why` it is refused; within 32 bits the DB can hold every id. */
export const whole = (v: unknown, why: string, max = 0x7fffffff, min = 1): number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : fail(why);

export const isOpen = (shop: Pick<ShopRow, "closesAt">, now: number): boolean => shop.closesAt !== null && shop.closesAt.getTime() > now;

const tradable = (data: NpcData, itemId: number): boolean => itemId >= 1_000_000 && TRADABLE.has(data.items.get(itemId)?.type ?? 0);
const toGood = ({ id, item, price }: GoodRow): Good => ({ id, item, sale: price !== null, price: price ?? 0 });
const toWanted = ({ id, itemId, asked, left, price }: OrderRow): Wanted => ({ id, item: itemId, asked, left, price });

const goodsIn = (db: Db, shopId: number, shelf: boolean): Promise<GoodRow[]> =>
  db.select().from(marketGoods).where(and(eq(marketGoods.shopId, shopId), eq(marketGoods.shelf, shelf))).orderBy(asc(marketGoods.id));
const ordersIn = (db: Db, shopId: number): Promise<OrderRow[]> =>
  db.select().from(marketOrders).where(eq(marketOrders.shopId, shopId)).orderBy(asc(marketOrders.id));

/** Goods, on offer or on the shelf, gold in the till or gold in orders. */
export async function holdsAnything(db: Db, { characterId, till }: ShopRow): Promise<boolean> {
  const [goods] = await db.select({ n: count() }).from(marketGoods).where(eq(marketGoods.shopId, characterId));
  const [orders] = await db.select({ n: count() }).from(marketOrders).where(eq(marketOrders.shopId, characterId));
  return till > 0 || goods!.n + orders!.n > 0;
}

export async function onOffer(db: Db, shopId: number): Promise<{ goods: Good[]; wanted: Wanted[] }> {
  return { goods: (await goodsIn(db, shopId, false)).map(toGood), wanted: (await ordersIn(db, shopId)).map(toWanted) };
}

export async function ownShop(db: Db, charId: number, now: number): Promise<MarketNews> {
  const [shop] = await db.select().from(marketShops).where(eq(marketShops.characterId, charId));
  const deals = await db.select().from(marketDeals).where(eq(marketDeals.shopId, charId)).orderBy(desc(marketDeals.id)).limit(DEALS_SHOWN);
  const open = shop !== undefined && isOpen(shop, now);
  return {
    t: "mine",
    open,
    name: shop?.name ?? "",
    x: shop?.x ?? 0,
    y: shop?.y ?? 0,
    seconds: open ? Math.ceil((shop.closesAt!.getTime() - now) / 1000) : 0,
    ...(await onOffer(db, charId)),
    till: shop?.till ?? 0,
    shelf: (await goodsIn(db, charId, true)).map((g) => g.item),
    deals: deals.reverse().map(({ who, itemId, intensify, count, price, sold, at }) => ({ who, item: itemId, intensify, count, price, sold, at: Math.floor(at.getTime() / 1000) })),
    unseen: deals.filter((d) => d.id > (shop?.seenDeal ?? 0)).length,
  };
}

export async function listings(db: Db, shopIds: number[]): Promise<ListingRow[]> {
  if (!shopIds.length) return [];
  const goods = await db.select().from(marketGoods).where(and(inArray(marketGoods.shopId, shopIds), eq(marketGoods.shelf, false), isNotNull(marketGoods.price)));
  const orders = await db.select().from(marketOrders).where(inArray(marketOrders.shopId, shopIds));
  return [
    ...goods.map(({ shopId, id, item, price }): ListingRow => [shopId, 0, id, item.id, item.count, price!, item.intensify, item.quality]),
    ...orders.map(({ shopId, id, itemId, left, price }): ListingRow => [shopId, 1, id, itemId, left, price, 0, 0]),
  ];
}

export async function markSeen(db: Db, shopId: number): Promise<void> {
  const [last] = await db.select({ id: marketDeals.id }).from(marketDeals).where(eq(marketDeals.shopId, shopId)).orderBy(desc(marketDeals.id)).limit(1);
  if (last) await db.update(marketShops).set({ seenDeal: last.id }).where(eq(marketShops.characterId, shopId));
}

/**
 * One operation on one shop, in the transaction of the character who does it. The row of the shop stays locked until
 * the end, so of two who want the same thing the second one finds it gone. The owner's own row is never touched by a
 * visitor: what he is owed waits in the shop, whether he is online or not.
 */
export class Desk {
  readonly shop: ShopRow;
  readonly op: Op;
  private readonly n: NpcService;
  private readonly db: Db;
  private readonly bag: Container;
  private weight: number;
  private readonly maxWeight: number;
  private handled = false;

  private constructor(n: NpcService, op: Op, shop: ShopRow, bag: Container, weight: number) {
    [this.n, this.op, this.db, this.shop, this.bag, this.weight] = [n, op, op.db, shop, bag, weight];
    this.maxWeight = n.ctx.rules.deriveStats(op.c).maxWeight;
  }

  static async open(n: NpcService, op: Op, shopId: number): Promise<Desk> {
    if (shopId === op.c.id) await op.db.insert(marketShops).values({ characterId: shopId }).onConflictDoNothing();
    const [shop] = await op.db.select().from(marketShops).where(eq(marketShops.characterId, shopId)).for("update");
    const bag = await n.open(op, Box.bag);
    return new Desk(n, op, shop ?? fail("closed"), bag, await n.weight(op, bag));
  }

  async update(values: Partial<Omit<ShopRow, "characterId">>): Promise<void> {
    await this.db.update(marketShops).set(values).where(eq(marketShops.characterId, this.shop.characterId));
    Object.assign(this.shop, values);
  }

  /** What to tell who did it, when bag or gold changed. */
  async news(): Promise<Frame[]> {
    if (!this.handled) return [];
    const { op, bag, weight } = this;
    return [inventory(op.c.id, weight, bag.items()), moneyFrame(op.c.id, op.c.money), await this.n.charUi(op, bag), ...(await recount(this.n, op, bag))];
  }

  private pay(gold: number): void {
    if (gold > this.op.c.money) fail("gold");
    this.op.c.money -= gold;
    this.handled = true;
  }

  /** Takes it out of the bag as it is there. */
  private async hand(slot: unknown, itemId: number, n: number): Promise<Item> {
    const at = whole(slot, "item", this.bag.slots.length - 1, 0);
    const have = this.bag.item(at);
    if (!have || have.id !== itemId) return fail("item");
    if (n > have.count) fail("count");
    if (!tradable(this.op.data, itemId)) fail("nottradable");
    await this.bag.setCount(at, have.count - n);
    this.weight -= n * this.op.data.weight(itemId);
    this.handled = true;
    return { ...have, count: n };
  }

  /** Undefined once it is in the bag, else why not. */
  private async give(item: Item): Promise<string | undefined> {
    const { data } = this.op;
    const more = item.count * data.weight(item.id);
    if (more > 0 && this.weight + more > this.maxWeight) return "heavy";
    if (!(await this.bag.receive(item, data))) return "bagfull";
    this.weight += more;
    this.handled = true;
    return undefined;
  }

  private async good(id: unknown): Promise<GoodRow> {
    const { characterId } = this.shop;
    const [row] = await this.db
      .select()
      .from(marketGoods)
      .where(and(eq(marketGoods.id, whole(id, "gone")), eq(marketGoods.shopId, characterId), eq(marketGoods.shelf, false)));
    return row ?? fail("gone");
  }

  private async order(id: unknown): Promise<OrderRow> {
    const [row] = await this.db
      .select()
      .from(marketOrders)
      .where(and(eq(marketOrders.id, whole(id, "gone")), eq(marketOrders.shopId, this.shop.characterId)));
    return row ?? fail("gone");
  }

  private async setGood({ id, item }: GoodRow, left: number): Promise<void> {
    if (left > 0) await this.db.update(marketGoods).set({ item: { ...item, count: left } }).where(eq(marketGoods.id, id));
    else await this.db.delete(marketGoods).where(eq(marketGoods.id, id));
  }

  /** Neither goods nor orders; what waits to be collected does not count. */
  async bare(): Promise<boolean> {
    const { characterId } = this.shop;
    const [goods] = await this.db.select({ n: count() }).from(marketGoods).where(and(eq(marketGoods.shopId, characterId), eq(marketGoods.shelf, false)));
    const [orders] = await this.db.select({ n: count() }).from(marketOrders).where(eq(marketOrders.shopId, characterId));
    return goods!.n + orders!.n === 0;
  }

  async put(slot: unknown, itemId: number, n: number, price: number | null): Promise<void> {
    const { characterId: shopId } = this.shop;
    if ((await goodsIn(this.db, shopId, false)).length >= RULES.goods) fail("goodsfull");
    await this.db.insert(marketGoods).values({ shopId, item: await this.hand(slot, itemId, n), price });
  }

  async price(id: unknown, price: number | null): Promise<void> {
    await this.db.update(marketGoods).set({ price }).where(eq(marketGoods.id, (await this.good(id)).id));
  }

  async take(id: unknown): Promise<void> {
    const good = await this.good(id);
    const why = await this.give(good.item);
    if (why) fail(why);
    await this.setGood(good, 0);
  }

  async want(itemId: number, n: number, price: number): Promise<void> {
    const { characterId: shopId } = this.shop;
    if (!tradable(this.op.data, itemId)) fail("nottradable");
    if (n > this.op.data.maxStack(itemId) * RULES.stacks) fail("count");
    if ((await ordersIn(this.db, shopId)).length >= RULES.wanted) fail("wantedfull");
    this.pay(n * price);
    await this.db.insert(marketOrders).values({ shopId, itemId, asked: n, left: n, price });
  }

  private async refund({ id, left, price }: OrderRow): Promise<void> {
    await this.db.delete(marketOrders).where(eq(marketOrders.id, id));
    this.pay(-left * price);
  }

  async unwant(id: unknown): Promise<void> {
    await this.refund(await this.order(id));
  }

  /** The gold, and of the things as many as fit. With `all` the goods and orders too. */
  async collect(all: boolean): Promise<void> {
    const { characterId } = this.shop;
    let why = "nothing";
    if (all) for (const order of await ordersIn(this.db, characterId)) await this.refund(order);
    if (this.shop.till > 0) {
      this.pay(-this.shop.till);
      await this.update({ till: 0 });
    }
    const waiting = [...(all ? await goodsIn(this.db, characterId, false) : []), ...(await goodsIn(this.db, characterId, true))];
    for (const good of waiting) {
      const not = await this.give(good.item);
      if (not) why = not;
      else await this.setGood(good, 0);
    }
    if (!this.handled) fail(why);
  }

  /** A visitor buys, for the price he was shown. */
  async buy(id: unknown, itemId: number, n: number, price: number, feePercent: number): Promise<void> {
    const good = await this.good(id);
    if (good.price === null) fail("display");
    if (good.item.id !== itemId || good.price !== price) fail("changed");
    if (n > good.item.count) fail("fewer");
    const total = n * price;
    this.pay(total);
    const why = await this.give({ ...good.item, count: n });
    if (why) fail(why);
    await this.setGood(good, good.item.count - n);
    await this.update({ till: this.shop.till + total - Math.floor((total * feePercent) / 100) });
    await this.log(good.item, n, price, true);
  }

  /** A visitor sells to an order, whose gold has been in the shop since it was placed. */
  async sell(id: unknown, slot: unknown, itemId: number, n: number, price: number): Promise<void> {
    const { data } = this.op;
    const order = await this.order(id);
    if (order.itemId !== itemId || order.price !== price) fail("changed");
    if (n > order.left) fail("fewer");
    const item = await this.hand(slot, itemId, n);
    if (data.isEquipment(itemId) && (item.quality === 1 || item.durability < (data.items.get(itemId)?.durability ?? 0))) fail("worn");
    await this.shelve(item);
    if (n < order.left) await this.db.update(marketOrders).set({ left: order.left - n }).where(eq(marketOrders.id, order.id));
    else await this.db.delete(marketOrders).where(eq(marketOrders.id, order.id));
    this.pay(-n * price);
    await this.log(item, n, price, false);
  }

  private async shelve(item: Item): Promise<void> {
    const { characterId: shopId } = this.shop;
    const shelf = await goodsIn(this.db, shopId, true);
    const most = this.op.data.maxStack(item.id);
    let left = item.count;
    if (most > 1 && isPlain(item)) {
      for (const g of shelf) {
        if (left === 0 || g.item.id !== item.id || !isPlain(g.item) || g.item.count >= most) continue;
        const n = Math.min(left, most - g.item.count);
        await this.setGood(g, g.item.count + n);
        left -= n;
      }
    }
    if (left === 0) return;
    if (shelf.length >= SHELF) fail("shelf");
    await this.db.insert(marketGoods).values({ shopId, item: { ...item, count: left }, price: null, shelf: true });
  }

  private async log({ id, intensify }: Item, n: number, price: number, sold: boolean): Promise<void> {
    const { id: visitorId, name: who }: CharacterRow = this.op.c;
    await this.db.insert(marketDeals).values({ shopId: this.shop.characterId, visitorId, who, itemId: id, intensify, count: n, price, sold });
  }
}
