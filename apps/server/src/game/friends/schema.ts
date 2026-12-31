import { index, integer, pgTable, primaryKey, smallint, timestamp } from "drizzle-orm/pg-core";
import { characters } from "../../core/schema.js";

/** One row for each pair, so nobody is a friend and blocked at the same time. */
export const characterRelations = pgTable(
  "character_relations",
  {
    characterId: integer("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    otherId: integer("other_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    /** 1 = friend, 2 = blocked. */
    kind: smallint("kind").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.characterId, t.otherId] }), index("character_relations_other").on(t.otherId)],
);
