import { sql } from "drizzle-orm";
import { index, integer, pgTable, primaryKey, serial, text, timestamp } from "drizzle-orm/pg-core";
import { characters } from "../../core/schema.js";

const characterId = () =>
  integer("character_id")
    .notNull()
    .references(() => characters.id, { onDelete: "cascade" });

export const cryptProgress = pgTable("crypt_progress", {
  characterId: characterId().primaryKey(),
  seals: integer("seals").notNull().default(0),
});

/** The last chest of each boss that a character had. */
export const cryptChests = pgTable(
  "crypt_chests",
  {
    characterId: characterId(),
    boss: text("boss").notNull(),
    /** Days since 1970, UTC. */
    day: integer("day").notNull(),
  },
  (t) => [primaryKey({ columns: [t.characterId, t.boss] })],
);

export const cryptRecords = pgTable(
  "crypt_records",
  {
    id: serial("id").primaryKey(),
    /** "duo", "party" or "raid": by how many there were. */
    size: text("size").notNull(),
    ms: integer("ms").notNull(),
    names: text("names").array().notNull().default(sql`'{}'`),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("crypt_records_best").on(t.size, t.ms)],
);
