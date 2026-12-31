import { integer, jsonb, pgTable, serial, smallint, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { characters } from "../../core/schema.js";

export const itemTemplates = pgTable("item_templates", {
  id: integer("id").primaryKey(),
  name: varchar("name", { length: 64 }).notNull(),
  family: smallint("family").notNull(),
  durability: integer("durability"),
  price: integer("price"),
});

export const characterItems = pgTable(
  "character_items",
  {
    id: serial("id").primaryKey(),
    characterId: integer("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    container: smallint("container").notNull(),
    slot: smallint("slot").notNull(),
    itemId: integer("item_id").notNull(),
    count: integer("count").notNull().default(1),
    durability: integer("durability").notNull().default(0),
    intensify: smallint("intensify").notNull().default(0),
    quality: smallint("quality").notNull().default(0),
    options: jsonb("options").$type<number[]>().notNull().default([0, 0, 0, 0, 0]),
    text: varchar("text", { length: 20 }).notNull().default(""),
  },
  (t) => [uniqueIndex("character_items_place").on(t.characterId, t.container, t.slot)],
);

export const itemRules = pgTable("item_rules", {
  id: integer("id").primaryKey(),
  type: smallint("type").notNull().default(0),
  kind: smallint("kind").notNull().default(0),
  maxStack: smallint("max_stack").notNull().default(1),
  durability: integer("durability").notNull().default(0),
  price: integer("price").notNull().default(0),
  weight: integer("weight").notNull().default(0),
  cooldownMs: integer("cooldown_ms").notNull().default(0),
  attackMs: integer("attack_ms").notNull().default(0),
  classMask: integer("class_mask").notNull().default(0),
  level: smallint("level").notNull().default(0),
  needs: jsonb("needs").$type<number[]>().notNull().default([0, 0, 0, 0, 0]),
  effects: jsonb("effects").$type<number[][]>().notNull().default([]),
});

/** What an enhanced piece's option adds, in percent. The id is attribute * 256 + step. */
export const itemOptions = pgTable("item_options", {
  id: integer("id").primaryKey(),
  value: smallint("value").notNull(),
});

export const itemDrops = pgTable("item_drops", {
  itemId: integer("item_id").primaryKey(),
  monsters: jsonb("monsters").$type<number[]>().notNull(),
});
