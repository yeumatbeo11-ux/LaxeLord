CREATE TABLE "market_deals" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"shop_id" integer NOT NULL,
	"visitor_id" integer NOT NULL,
	"who" varchar(20) NOT NULL,
	"item_id" integer NOT NULL,
	"intensify" smallint NOT NULL,
	"count" integer NOT NULL,
	"price" bigint NOT NULL,
	"sold" boolean NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_goods" (
	"id" serial PRIMARY KEY NOT NULL,
	"shop_id" integer NOT NULL,
	"item" jsonb NOT NULL,
	"price" bigint,
	"shelf" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"shop_id" integer NOT NULL,
	"item_id" integer NOT NULL,
	"asked" integer NOT NULL,
	"left" integer NOT NULL,
	"price" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_shops" (
	"character_id" integer PRIMARY KEY NOT NULL,
	"name" varchar(30) DEFAULT '' NOT NULL,
	"x" real DEFAULT 0 NOT NULL,
	"y" real DEFAULT 0 NOT NULL,
	"facing" real DEFAULT 0 NOT NULL,
	"closes_at" timestamp with time zone,
	"till" bigint DEFAULT 0 NOT NULL,
	"seen_deal" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "market_goods" ADD CONSTRAINT "market_goods_shop_id_market_shops_character_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."market_shops"("character_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_orders" ADD CONSTRAINT "market_orders_shop_id_market_shops_character_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."market_shops"("character_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_shops" ADD CONSTRAINT "market_shops_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "market_deals_shop" ON "market_deals" USING btree ("shop_id","id");--> statement-breakpoint
CREATE INDEX "market_goods_shop" ON "market_goods" USING btree ("shop_id");--> statement-breakpoint
CREATE INDEX "market_orders_shop" ON "market_orders" USING btree ("shop_id");