import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  serial,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

export const accounts = pgTable("accounts", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 16 }).notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  blocked: boolean("blocked").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
});

export interface SavedPoint {
  unlocked: boolean;
  mapId: number;
  tileX: number;
  tileY: number;
  name: string;
}

export const characters = pgTable(
  "characters",
  {
    id: serial("id").primaryKey(),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    slot: smallint("slot").notNull(),
    name: varchar("name", { length: 20 }).notNull(),
    tribe: smallint("tribe").notNull(),
    classId: smallint("class_id").notNull(),
    level: smallint("level").notNull().default(1),
    exp: bigint("exp", { mode: "number" }).notNull().default(0),
    money: bigint("money", { mode: "number" }).notNull().default(0),
    gender: smallint("gender").notNull(),
    face: smallint("face").notNull(),
    faceVariant: smallint("face_variant").notNull().default(1),
    hairStyle: smallint("hair_style").notNull(),
    hairColor: smallint("hair_color").notNull(),
    eye: smallint("eye").notNull(),
    bodySize: smallint("body_size").notNull(),
    strength: smallint("strength").notNull(),
    condition: smallint("condition").notNull(),
    agility: smallint("agility").notNull(),
    intelligence: smallint("intelligence").notNull(),
    wisdom: smallint("wisdom").notNull(),
    bonus: jsonb("bonus").$type<number[]>().notNull().default([0, 0, 0, 0, 0]),
    statPoints: smallint("stat_points").notNull().default(0),
    skillPoints: smallint("skill_points").notNull().default(1),
    hp: integer("hp").notNull(),
    mp: integer("mp").notNull(),
    mapId: integer("map_id").notNull(),
    x: real("x").notNull(),
    y: real("y").notNull(),
    state: smallint("state").notNull().default(0),
    tendency: integer("tendency").notNull().default(0),
    skills: jsonb("skills").$type<number[]>().notNull().default([]),
    quickBar: jsonb("quick_bar").$type<number[]>().notNull().default([]),
    /** Crafting patterns and skills learned, by their bit in the client's craft.json. */
    recipes: jsonb("recipes").$type<number[]>().notNull().default([]),
    points: jsonb("points").$type<SavedPoint[]>().notNull().default([]),
    defaultPoint: smallint("default_point").notNull().default(0),
    /** 0 or 1: which of the two weapon sets is in hand. */
    weaponSet: smallint("weapon_set").notNull().default(0),
    playSeconds: integer("play_seconds").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("characters_name_lower").on(sql`lower(${t.name})`),
    uniqueIndex("characters_account_slot").on(t.accountId, t.slot),
    index("characters_account").on(t.accountId),
  ],
);

export const classTemplates = pgTable("class_templates", {
  classId: smallint("class_id").primaryKey(),
  tribe: smallint("tribe").notNull(),
  name: varchar("name", { length: 32 }).notNull(),
  stats: jsonb("stats").$type<number[]>().notNull(),
  startPoints: jsonb("start_points").$type<number[]>().notNull(),
  startEquip: jsonb("start_equip").$type<number[]>().notNull(),
  startSkill: integer("start_skill").notNull().default(0),
});
