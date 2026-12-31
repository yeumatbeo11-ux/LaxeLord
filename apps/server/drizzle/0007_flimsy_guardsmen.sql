CREATE TABLE "character_relations" (
	"character_id" integer NOT NULL,
	"other_id" integer NOT NULL,
	"kind" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "character_relations_character_id_other_id_pk" PRIMARY KEY("character_id","other_id")
);
--> statement-breakpoint
CREATE TABLE "trade_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"a_id" integer NOT NULL,
	"b_id" integer NOT NULL,
	"a_gave" jsonb NOT NULL,
	"b_gave" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "character_relations" ADD CONSTRAINT "character_relations_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_relations" ADD CONSTRAINT "character_relations_other_id_characters_id_fk" FOREIGN KEY ("other_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "character_relations_other" ON "character_relations" USING btree ("other_id");--> statement-breakpoint
CREATE INDEX "trade_log_a" ON "trade_log" USING btree ("a_id");--> statement-breakpoint
CREATE INDEX "trade_log_b" ON "trade_log" USING btree ("b_id");