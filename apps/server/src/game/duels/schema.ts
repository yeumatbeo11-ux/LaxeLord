import { integer, pgTable } from "drizzle-orm/pg-core";
import { characters } from "../../core/schema.js";

/** Neither practice nor a draw counts. */
export const duelRecords = pgTable("duel_records", {
  characterId: integer("character_id")
    .primaryKey()
    .references(() => characters.id, { onDelete: "cascade" }),
  wins: integer("wins").notNull().default(0),
  losses: integer("losses").notNull().default(0),
});
