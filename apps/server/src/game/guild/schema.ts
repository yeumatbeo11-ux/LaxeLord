import { sql } from "drizzle-orm";
import { index, integer, jsonb, pgTable, serial, smallint, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { characters } from "../../core/schema.js";

export const guilds = pgTable(
  "guilds",
  {
    id: serial("id").primaryKey(),
    name: varchar("name", { length: 20 }).notNull(),
    /** Without onDelete on purpose: a guild must have a master, so the deletion of a character hands it over first. */
    masterId: integer("master_id")
      .notNull()
      .references(() => characters.id),
    /** Of rank 0 (the master) to 5; an empty name is the client's own. */
    names: jsonb("names").$type<string[]>().notNull().default(["", "", "", "", "", ""]),
    rights: jsonb("rights").$type<number[]>().notNull(),
    notices: jsonb("notices").$type<string[]>().notNull().default(["", "", ""]),
    /** Day since 1970, UTC, on which it last slew its guild boss. */
    bossDay: integer("boss_day").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("guilds_name_lower").on(sql`lower(${t.name})`)],
);

export const guildMembers = pgTable(
  "guild_members",
  {
    /** The key: a character is in one guild at most. */
    characterId: integer("character_id")
      .primaryKey()
      .references(() => characters.id, { onDelete: "cascade" }),
    guildId: integer("guild_id")
      .notNull()
      .references(() => guilds.id, { onDelete: "cascade" }),
    rank: smallint("rank").notNull(),
    title: varchar("title", { length: 8 }).notNull().default(""),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("guild_members_guild").on(t.guildId)],
);

/** By character, so that nobody goes from guild to guild for more bosses. */
export const guildBossDays = pgTable("guild_boss_days", {
  characterId: integer("character_id")
    .primaryKey()
    .references(() => characters.id, { onDelete: "cascade" }),
  /** Day since 1970, UTC, on which a boss it fought was last slain. */
  day: integer("day").notNull(),
});
