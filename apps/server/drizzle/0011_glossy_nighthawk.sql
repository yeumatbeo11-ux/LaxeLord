CREATE TABLE "guild_boss_days" (
	"character_id" integer PRIMARY KEY NOT NULL,
	"day" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "guilds" ADD COLUMN "boss_day" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "guild_boss_days" ADD CONSTRAINT "guild_boss_days_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;