ALTER TABLE "car" ALTER COLUMN "rate_per_hour" SET DEFAULT 0;--> statement-breakpoint
ALTER TABLE "car" ADD COLUMN "rate_per_day" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "car" ADD COLUMN "price_per_km" integer DEFAULT 10 NOT NULL;