import { index, integer, jsonb, pgTable, serial, timestamp } from "drizzle-orm/pg-core";
import type { Item } from "@laxelore/protocol/item-codec.js";

export interface Gave {
  name: string;
  money: number;
  items: Item[];
}

/** Every finished trade. Without foreign keys on purpose: it outlives the characters. */
export const tradeLog = pgTable(
  "trade_log",
  {
    id: serial("id").primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    aId: integer("a_id").notNull(),
    bId: integer("b_id").notNull(),
    aGave: jsonb("a_gave").$type<Gave>().notNull(),
    bGave: jsonb("b_gave").$type<Gave>().notNull(),
  },
  (t) => [index("trade_log_a").on(t.aId), index("trade_log_b").on(t.bId)],
);
