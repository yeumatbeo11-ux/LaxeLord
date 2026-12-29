CREATE TABLE "skill_effects" (
	"code" integer PRIMARY KEY NOT NULL,
	"cost_hp" integer DEFAULT 0 NOT NULL,
	"effects" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "item_rules" (
	"id" integer PRIMARY KEY NOT NULL,
	"type" smallint DEFAULT 0 NOT NULL,
	"kind" smallint DEFAULT 0 NOT NULL,
	"max_stack" smallint DEFAULT 1 NOT NULL,
	"durability" integer DEFAULT 0 NOT NULL,
	"price" integer DEFAULT 0 NOT NULL,
	"weight" integer DEFAULT 0 NOT NULL,
	"cooldown_ms" integer DEFAULT 0 NOT NULL,
	"attack_ms" integer DEFAULT 0 NOT NULL,
	"class_mask" integer DEFAULT 0 NOT NULL,
	"level" smallint DEFAULT 0 NOT NULL,
	"needs" jsonb DEFAULT '[0,0,0,0,0]'::jsonb NOT NULL,
	"effects" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "character_storage" (
	"character_id" integer PRIMARY KEY NOT NULL,
	"money" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "npc_trade" (
	"npc_id" integer PRIMARY KEY NOT NULL,
	"shop_id" integer DEFAULT 0 NOT NULL,
	"tendency" smallint DEFAULT 0 NOT NULL,
	"storage" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "skill_rules" (
	"code" integer PRIMARY KEY NOT NULL,
	"base_id" integer NOT NULL,
	"level" smallint NOT NULL,
	"points" smallint DEFAULT 0 NOT NULL,
	"char_level" smallint DEFAULT 0 NOT NULL,
	"before" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"job_mask" bigint DEFAULT 0 NOT NULL,
	"gauge" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trade_items" (
	"id" integer PRIMARY KEY NOT NULL,
	"type" smallint DEFAULT 0 NOT NULL,
	"kind" smallint DEFAULT 0 NOT NULL,
	"max_stack" smallint DEFAULT 1 NOT NULL,
	"durability" integer DEFAULT 0 NOT NULL,
	"price" integer DEFAULT 0 NOT NULL,
	"weight" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "character_storage" ADD CONSTRAINT "character_storage_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;