import { integer, pgTable, primaryKey } from "drizzle-orm/pg-core";
import { characters } from "../../core/schema.js";

/** The animals a character may ride, by monster template. The item in the bag alone is not enough. */
export const characterMounts = pgTable(
  "character_mounts",
  {
    characterId: integer("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    mountId: integer("mount_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.characterId, t.mountId] })],
);
