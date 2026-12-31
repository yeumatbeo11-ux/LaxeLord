import { integer, jsonb, pgTable, smallint } from "drizzle-orm/pg-core";

/** What a character has learned is `characters.recipes`. */
export const craftRecipes = pgTable("craft_recipes", {
  id: integer("id").primaryKey(),
  productId: integer("product_id").notNull(),
  materials: jsonb("materials").$type<[number, number][]>().notNull(),
  /** Paid once, to learn it, together with `learnItems`. */
  fee: integer("fee").notNull(),
  learnItems: jsonb("learn_items").$type<[number, number][]>().notNull(),
  bit: smallint("bit").notNull(),
  /** Better kinds that may come out instead: item id and grade, 1 to 3. */
  better: jsonb("better").$type<[number, number][]>().notNull(),
});

export const craftNodes = pgTable("craft_nodes", {
  templateId: integer("template_id").primaryKey(),
  level: smallint("level").notNull(),
  castMs: integer("cast_ms").notNull(),
  productId: integer("product_id").notNull(),
});
