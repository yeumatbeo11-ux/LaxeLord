CREATE TABLE "guild_members" (
	"character_id" integer PRIMARY KEY NOT NULL,
	"guild_id" integer NOT NULL,
	"rank" smallint NOT NULL,
	"title" varchar(8) DEFAULT '' NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "guilds" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(20) NOT NULL,
	"master_id" integer NOT NULL,
	"names" jsonb DEFAULT '["","","","","",""]'::jsonb NOT NULL,
	"rights" jsonb NOT NULL,
	"notices" jsonb DEFAULT '["","",""]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "guild_members" ADD CONSTRAINT "guild_members_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guild_members" ADD CONSTRAINT "guild_members_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guilds" ADD CONSTRAINT "guilds_master_id_characters_id_fk" FOREIGN KEY ("master_id") REFERENCES "public"."characters"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "guild_members_guild" ON "guild_members" USING btree ("guild_id");--> statement-breakpoint
CREATE UNIQUE INDEX "guilds_name_lower" ON "guilds" USING btree (lower("name"));