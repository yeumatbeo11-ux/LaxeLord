CREATE TABLE "craft_stones" (
	"level" smallint NOT NULL,
	"attribute" smallint NOT NULL,
	"stone_id" integer NOT NULL,
	"extra" jsonb NOT NULL,
	CONSTRAINT "craft_stones_level_attribute_pk" PRIMARY KEY("level","attribute")
);
--> statement-breakpoint
CREATE TABLE "item_options" (
	"id" integer PRIMARY KEY NOT NULL,
	"value" smallint NOT NULL
);
