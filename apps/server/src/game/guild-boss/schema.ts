import { integer, pgTable } from "drizzle-orm/pg-core";
import { characters } from "../../core/schema.js";

/** By character, so that nobody goes from guild to guild for more bosses. */
export const guildBossDays = pgTable("guild_boss_days", {
  characterId: integer("character_id")
    .primaryKey()
    .references(() => characters.id, { onDelete: "cascade" }),
  /** Day since 1970, UTC, on which a boss it fought was last slain. */
  day: integer("day").notNull(),
});
