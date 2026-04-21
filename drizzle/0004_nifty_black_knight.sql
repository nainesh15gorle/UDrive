ALTER TABLE "car_request" ADD COLUMN "toll_charges" numeric;--> statement-breakpoint
ALTER TABLE "car_request" ADD COLUMN "late_return_fee" numeric;--> statement-breakpoint
ALTER TABLE "car_request" ADD COLUMN "payment_status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "car_request" ADD COLUMN "number_of_days" numeric;--> statement-breakpoint
ALTER TABLE "car_request" ADD COLUMN "rate_per_day" numeric;--> statement-breakpoint
ALTER TABLE "car_request" ADD COLUMN "free_km_per_day" numeric;--> statement-breakpoint
ALTER TABLE "car_request" ADD COLUMN "price_per_km" numeric;