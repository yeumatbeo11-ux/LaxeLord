import { integer, jsonb, pgTable, real, serial, varchar, index } from "drizzle-orm/pg-core";

export interface MapArea {
  name: string;
  rects: number[][];
}

export const maps = pgTable("maps", {
  id: integer("id").primaryKey(),
  name: varchar("name", { length: 64 }).notNull(),
  rect: jsonb("rect").$type<number[]>(),
  size: jsonb("size").$type<number[]>(),
  areas: jsonb("areas").$type<MapArea[]>().notNull().default([]),
});

export const mapNpcs = pgTable(
  "map_npcs",
  {
    id: serial("id").primaryKey(),
    mapId: integer("map_id").notNull(),
    npcId: integer("npc_id").notNull(),
    x: real("x").notNull(),
    y: real("y").notNull(),
    heading: real("heading"),
  },
  (t) => [index("map_npcs_map").on(t.mapId)],
);

export const mapGates = pgTable(
  "map_gates",
  {
    id: serial("id").primaryKey(),
    mapId: integer("map_id").notNull(),
    rect: jsonb("rect").$type<number[]>().notNull(),
    toMap: integer("to_map").notNull(),
    toX: real("to_x").notNull(),
    toY: real("to_y").notNull(),
  },
  (t) => [index("map_gates_map").on(t.mapId)],
);

export const mapSpawns = pgTable(
  "map_spawns",
  {
    id: serial("id").primaryKey(),
    mapId: integer("map_id").notNull(),
    monsterId: integer("monster_id").notNull(),
    x: real("x").notNull(),
    y: real("y").notNull(),
    radius: integer("radius").notNull().default(0),
  },
  (t) => [index("map_spawns_map").on(t.mapId)],
);

export const portals = pgTable("portals", {
  id: integer("id").primaryKey(),
  npcId: integer("npc_id").notNull(),
  mapId: integer("map_id").notNull(),
  at: jsonb("at").$type<number[]>().notNull(),
  destinations: jsonb("destinations").$type<number[][]>().notNull(),
});
