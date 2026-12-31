CREATE TABLE "crypt_chests" (
	"character_id" integer NOT NULL,
	"boss" text NOT NULL,
	"day" integer NOT NULL,
	CONSTRAINT "crypt_chests_character_id_boss_pk" PRIMARY KEY("character_id","boss")
);
--> statement-breakpoint
CREATE TABLE "crypt_progress" (
	"character_id" integer PRIMARY KEY NOT NULL,
	"seals" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crypt_records" (
	"id" serial PRIMARY KEY NOT NULL,
	"size" text NOT NULL,
	"ms" integer NOT NULL,
	"names" text[] DEFAULT '{}' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crypt_chests" ADD CONSTRAINT "crypt_chests_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypt_progress" ADD CONSTRAINT "crypt_progress_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "crypt_records_best" ON "crypt_records" USING btree ("size","ms");