CREATE TABLE "character_bounties" (
	"character_id" integer PRIMARY KEY NOT NULL,
	"day" integer NOT NULL,
	"quests" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "character_bounties" ADD CONSTRAINT "character_bounties_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;