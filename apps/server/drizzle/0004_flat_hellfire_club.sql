CREATE TABLE "character_mounts" (
	"character_id" integer NOT NULL,
	"mount_id" integer NOT NULL,
	CONSTRAINT "character_mounts_character_id_mount_id_pk" PRIMARY KEY("character_id","mount_id")
);
--> statement-breakpoint
ALTER TABLE "character_mounts" ADD CONSTRAINT "character_mounts_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;