import { bigint, boolean, integer, jsonb, pgTable, real, smallint, varchar } from "drizzle-orm/pg-core";

export const monsterTemplates = pgTable("monster_templates", {
  id: integer("id").primaryKey(),
  name: varchar("name", { length: 64 }).notNull(),
  level: smallint("level").notNull().default(1),
  modelId: integer("model_id"),
  scale: real("scale").notNull().default(1),
  height: integer("height"),
  hits: jsonb("hits").$type<Record<string, number>>().notNull().default({}),
});

export const skillTemplates = pgTable("skill_templates", {
  code: integer("code").primaryKey(),
  baseId: integer("base_id").notNull(),
  level: smallint("level").notNull(),
  name: varchar("name", { length: 64 }).notNull(),
  rangeCells: real("range_cells").notNull().default(0),
  areaCells: real("area_cells").notNull().default(0),
  costMp: integer("cost_mp").notNull().default(0),
  cooldownMs: integer("cooldown_ms").notNull().default(0),
  target: varchar("target", { length: 16 }).notNull().default(""),
  passive: boolean("passive").notNull().default(false),
  extra: jsonb("extra").$type<Record<string, unknown>>().notNull().default({}),
});

export const expLevels = pgTable("exp_levels", {
  level: smallint("level").primaryKey(),
  exp: bigint("exp", { mode: "number" }).notNull(),
});

export const skillEffects = pgTable("skill_effects", {
  code: integer("code").primaryKey(),
  costHp: integer("cost_hp").notNull().default(0),
  effects: jsonb("effects").$type<number[][]>().notNull().default([]),
});
