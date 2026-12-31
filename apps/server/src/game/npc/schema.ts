import { bigint, boolean, integer, jsonb, pgTable, primaryKey, serial, smallint, varchar, index } from "drizzle-orm/pg-core";
import { characters } from "../../core/schema.js";

export const npcTemplates = pgTable("npc_templates", {
  id: integer("id").primaryKey(),
  name: varchar("name", { length: 64 }).notNull(),
  title: varchar("title", { length: 64 }).notNull().default(""),
  level: smallint("level").notNull().default(0),
  icon: smallint("icon").notNull().default(0),
  modelId: integer("model_id"),
  height: integer("height"),
  services: jsonb("services").$type<string[]>().notNull().default([]),
  quests: jsonb("quests").$type<number[]>().notNull().default([]),
  greetings: jsonb("greetings").$type<string[]>().notNull().default([]),
  talk: jsonb("talk").$type<string[]>().notNull().default([]),
});

export const npcTrade = pgTable("npc_trade", {
  npcId: integer("npc_id").primaryKey(),
  shopId: integer("shop_id").notNull().default(0),
  tendency: smallint("tendency").notNull().default(0),
  storage: boolean("storage").notNull().default(false),
});

export const npcShopItems = pgTable(
  "npc_shop_items",
  {
    id: serial("id").primaryKey(),
    npcId: integer("npc_id").notNull(),
    position: smallint("position").notNull(),
    itemId: integer("item_id").notNull(),
    price: integer("price").notNull(),
    stock: integer("stock"),
  },
  (t) => [index("npc_shop_items_npc").on(t.npcId)],
);

export const tradeItems = pgTable("trade_items", {
  id: integer("id").primaryKey(),
  type: smallint("type").notNull().default(0),
  kind: smallint("kind").notNull().default(0),
  maxStack: smallint("max_stack").notNull().default(1),
  durability: integer("durability").notNull().default(0),
  price: integer("price").notNull().default(0),
  weight: integer("weight").notNull().default(0),
});

export const skillRules = pgTable("skill_rules", {
  code: integer("code").primaryKey(),
  baseId: integer("base_id").notNull(),
  level: smallint("level").notNull(),
  points: smallint("points").notNull().default(0),
  charLevel: smallint("char_level").notNull().default(0),
  before: jsonb("before").$type<number[]>().notNull().default([]),
  jobMask: bigint("job_mask", { mode: "number" }).notNull().default(0),
  gauge: boolean("gauge").notNull().default(false),
});

export const questTemplates = pgTable("quest_templates", {
  id: integer("id").primaryKey(),
  level: smallint("level").notNull().default(0),
  startNpc: integer("start_npc"),
  endNpc: integer("end_npc"),
  classId: smallint("class_id"),
  title: varchar("title", { length: 128 }).notNull().default(""),
  goal: varchar("goal", { length: 256 }).notNull().default(""),
  reward: jsonb("reward").$type<Record<string, unknown>>().notNull().default({}),
  // what, need, after, next, bring from the source data
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  story: jsonb("story").$type<string[]>().notNull().default([]),
});

export const characterQuests = pgTable(
  "character_quests",
  {
    characterId: integer("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    questId: integer("quest_id").notNull(),
    state: smallint("state").notNull().default(1),
    progress: jsonb("progress").$type<number[]>().notNull().default([]),
  },
  (t) => [primaryKey({ columns: [t.characterId, t.questId] })],
);

/** The bounties a character was last offered; those it did are DONE rows in character_quests until the next day's come. */
export const characterBounties = pgTable("character_bounties", {
  characterId: integer("character_id")
    .primaryKey()
    .references(() => characters.id, { onDelete: "cascade" }),
  /** Days since 1970, UTC. */
  day: integer("day").notNull(),
  quests: jsonb("quests").$type<number[]>().notNull(),
});

export const characterStorage = pgTable("character_storage", {
  characterId: integer("character_id")
    .primaryKey()
    .references(() => characters.id, { onDelete: "cascade" }),
  money: bigint("money", { mode: "number" }).notNull().default(0),
});
