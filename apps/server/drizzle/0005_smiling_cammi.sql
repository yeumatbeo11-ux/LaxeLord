CREATE TABLE "craft_nodes" (
	"template_id" integer PRIMARY KEY NOT NULL,
	"level" smallint NOT NULL,
	"cast_ms" integer NOT NULL,
	"product_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "craft_recipes" (
	"id" integer PRIMARY KEY NOT NULL,
	"product_id" integer NOT NULL,
	"materials" jsonb NOT NULL,
	"fee" integer NOT NULL,
	"learn_items" jsonb NOT NULL,
	"bit" smallint NOT NULL,
	"better" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "recipes" jsonb DEFAULT '[]'::jsonb NOT NULL;