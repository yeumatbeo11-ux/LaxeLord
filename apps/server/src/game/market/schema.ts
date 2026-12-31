import { bigint, boolean, index, integer, jsonb, pgTable, real, serial, smallint, timestamp, varchar } from "drizzle-orm/pg-core";
import type { Item } from "@laxelore/protocol/item-codec.js";
import { characters } from "../../core/schema.js";

const gold = (name: string) => bigint(name, { mode: "number" });

/** One per character. Its row is locked by whoever changes anything of the shop. */
export const marketShops = pgTable("market_shops", {
  characterId: integer("character_id")
    .primaryKey()
    .references(() => characters.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 30 }).notNull().default(""),
  x: real("x").notNull().default(0),
  y: real("y").notNull().default(0),
  facing: real("facing").notNull().default(0),
  /** Open until then; null or past is closed, with all that is in it kept. */
  closesAt: timestamp("closes_at", { withTimezone: true }),
  /** Gold of what was sold. That of the orders is `left` times `price` of each. */
  till: gold("till").notNull().default(0),
  /** The last deal its owner was shown. */
  seenDeal: integer("seen_deal").notNull().default(0),
});

const shopId = () =>
  integer("shop_id")
    .notNull()
    .references(() => marketShops.characterId, { onDelete: "cascade" });

/** Out of every bag: an item is either in character_items or here. */
export const marketGoods = pgTable(
  "market_goods",
  {
    id: serial("id").primaryKey(),
    shopId: shopId(),
    item: jsonb("item").$type<Item>().notNull(),
    /** For each; null only shows it. */
    price: gold("price"),
    /** Bought by an order and waiting for the owner, not on offer. */
    shelf: boolean("shelf").notNull().default(false),
  },
  (t) => [index("market_goods_shop").on(t.shopId)],
);

export const marketOrders = pgTable(
  "market_orders",
  {
    id: serial("id").primaryKey(),
    shopId: shopId(),
    itemId: integer("item_id").notNull(),
    asked: integer("asked").notNull(),
    left: integer("left").notNull(),
    price: gold("price").notNull(),
  },
  (t) => [index("market_orders_shop").on(t.shopId)],
);

/** Every deal. Without foreign keys on purpose: it outlives the characters. */
export const marketDeals = pgTable(
  "market_deals",
  {
    id: serial("id").primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    shopId: integer("shop_id").notNull(),
    visitorId: integer("visitor_id").notNull(),
    who: varchar("who", { length: 20 }).notNull(),
    itemId: integer("item_id").notNull(),
    intensify: smallint("intensify").notNull(),
    count: integer("count").notNull(),
    price: gold("price").notNull(),
    /** By the shop; false is what an order bought. */
    sold: boolean("sold").notNull(),
  },
  (t) => [index("market_deals_shop").on(t.shopId, t.id)],
);
