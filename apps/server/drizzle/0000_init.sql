CREATE TABLE "accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(16) NOT NULL,
	"password_hash" text NOT NULL,
	"blocked" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_login_at" timestamp with time zone,
	CONSTRAINT "accounts_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "characters" (
	"id" serial PRIMARY KEY NOT NULL,
	"account_id" integer NOT NULL,
	"slot" smallint NOT NULL,
	"name" varchar(20) NOT NULL,
	"tribe" smallint NOT NULL,
	"class_id" smallint NOT NULL,
	"level" smallint DEFAULT 1 NOT NULL,
	"exp" bigint DEFAULT 0 NOT NULL,
	"money" bigint DEFAULT 0 NOT NULL,
	"gender" smallint NOT NULL,
	"face" smallint NOT NULL,
	"face_variant" smallint DEFAULT 1 NOT NULL,
	"hair_style" smallint NOT NULL,
	"hair_color" smallint NOT NULL,
	"eye" smallint NOT NULL,
	"body_size" smallint NOT NULL,
	"strength" smallint NOT NULL,
	"condition" smallint NOT NULL,
	"agility" smallint NOT NULL,
	"intelligence" smallint NOT NULL,
	"wisdom" smallint NOT NULL,
	"bonus" jsonb DEFAULT '[0,0,0,0,0]'::jsonb NOT NULL,
	"stat_points" smallint DEFAULT 0 NOT NULL,
	"skill_points" smallint DEFAULT 1 NOT NULL,
	"hp" integer NOT NULL,
	"mp" integer NOT NULL,
	"map_id" integer NOT NULL,
	"x" real NOT NULL,
	"y" real NOT NULL,
	"state" smallint DEFAULT 0 NOT NULL,
	"tendency" integer DEFAULT 0 NOT NULL,
	"skills" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"quick_bar" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"points" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"default_point" smallint DEFAULT 0 NOT NULL,
	"play_seconds" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "class_templates" (
	"class_id" smallint PRIMARY KEY NOT NULL,
	"tribe" smallint NOT NULL,
	"name" varchar(32) NOT NULL,
	"stats" jsonb NOT NULL,
	"start_points" jsonb NOT NULL,
	"start_equip" jsonb NOT NULL,
	"start_skill" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exp_levels" (
	"level" smallint PRIMARY KEY NOT NULL,
	"exp" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "monster_templates" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" varchar(64) NOT NULL,
	"level" smallint DEFAULT 1 NOT NULL,
	"model_id" integer,
	"scale" real DEFAULT 1 NOT NULL,
	"height" integer,
	"hits" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "skill_templates" (
	"code" integer PRIMARY KEY NOT NULL,
	"base_id" integer NOT NULL,
	"level" smallint NOT NULL,
	"name" varchar(64) NOT NULL,
	"range_cells" real DEFAULT 0 NOT NULL,
	"area_cells" real DEFAULT 0 NOT NULL,
	"cost_mp" integer DEFAULT 0 NOT NULL,
	"cooldown_ms" integer DEFAULT 0 NOT NULL,
	"target" varchar(16) DEFAULT '' NOT NULL,
	"passive" boolean DEFAULT false NOT NULL,
	"extra" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "character_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"character_id" integer NOT NULL,
	"container" smallint NOT NULL,
	"slot" smallint NOT NULL,
	"item_id" integer NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"durability" integer DEFAULT 0 NOT NULL,
	"intensify" smallint DEFAULT 0 NOT NULL,
	"quality" smallint DEFAULT 0 NOT NULL,
	"options" jsonb DEFAULT '[0,0,0,0,0]'::jsonb NOT NULL,
	"text" varchar(20) DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "item_drops" (
	"item_id" integer PRIMARY KEY NOT NULL,
	"monsters" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "item_templates" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" varchar(64) NOT NULL,
	"family" smallint NOT NULL,
	"durability" integer,
	"price" integer
);
--> statement-breakpoint
CREATE TABLE "character_quests" (
	"character_id" integer NOT NULL,
	"quest_id" integer NOT NULL,
	"state" smallint DEFAULT 1 NOT NULL,
	"progress" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "character_quests_character_id_quest_id_pk" PRIMARY KEY("character_id","quest_id")
);
--> statement-breakpoint
CREATE TABLE "npc_shop_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"npc_id" integer NOT NULL,
	"position" smallint NOT NULL,
	"item_id" integer NOT NULL,
	"price" integer NOT NULL,
	"stock" integer
);
--> statement-breakpoint
CREATE TABLE "npc_templates" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" varchar(64) NOT NULL,
	"title" varchar(64) DEFAULT '' NOT NULL,
	"level" smallint DEFAULT 0 NOT NULL,
	"icon" smallint DEFAULT 0 NOT NULL,
	"model_id" integer,
	"height" integer,
	"services" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"quests" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"greetings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"talk" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quest_templates" (
	"id" integer PRIMARY KEY NOT NULL,
	"level" smallint DEFAULT 0 NOT NULL,
	"start_npc" integer,
	"end_npc" integer,
	"class_id" smallint,
	"title" varchar(128) DEFAULT '' NOT NULL,
	"goal" varchar(256) DEFAULT '' NOT NULL,
	"reward" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"story" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "map_gates" (
	"id" serial PRIMARY KEY NOT NULL,
	"map_id" integer NOT NULL,
	"rect" jsonb NOT NULL,
	"to_map" integer NOT NULL,
	"to_x" real NOT NULL,
	"to_y" real NOT NULL
);
--> statement-breakpoint
CREATE TABLE "map_npcs" (
	"id" serial PRIMARY KEY NOT NULL,
	"map_id" integer NOT NULL,
	"npc_id" integer NOT NULL,
	"x" real NOT NULL,
	"y" real NOT NULL,
	"heading" real
);
--> statement-breakpoint
CREATE TABLE "map_spawns" (
	"id" serial PRIMARY KEY NOT NULL,
	"map_id" integer NOT NULL,
	"monster_id" integer NOT NULL,
	"x" real NOT NULL,
	"y" real NOT NULL,
	"radius" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "maps" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" varchar(64) NOT NULL,
	"rect" jsonb,
	"size" jsonb,
	"areas" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "portals" (
	"id" integer PRIMARY KEY NOT NULL,
	"npc_id" integer NOT NULL,
	"map_id" integer NOT NULL,
	"at" jsonb NOT NULL,
	"destinations" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "characters" ADD CONSTRAINT "characters_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_items" ADD CONSTRAINT "character_items_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_quests" ADD CONSTRAINT "character_quests_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "characters_name_lower" ON "characters" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "characters_account_slot" ON "characters" USING btree ("account_id","slot");--> statement-breakpoint
CREATE INDEX "characters_account" ON "characters" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "character_items_place" ON "character_items" USING btree ("character_id","container","slot");--> statement-breakpoint
CREATE INDEX "npc_shop_items_npc" ON "npc_shop_items" USING btree ("npc_id");--> statement-breakpoint
CREATE INDEX "map_gates_map" ON "map_gates" USING btree ("map_id");--> statement-breakpoint
CREATE INDEX "map_npcs_map" ON "map_npcs" USING btree ("map_id");--> statement-breakpoint
CREATE INDEX "map_spawns_map" ON "map_spawns" USING btree ("map_id");