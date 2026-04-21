ALTER TABLE "car_request" ADD COLUMN "advance_amount" numeric;--> statement-breakpoint
ALTER TABLE "car_request" ADD COLUMN "advance_paid" text DEFAULT 'no' NOT NULL;