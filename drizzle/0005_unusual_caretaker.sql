ALTER TABLE "car_request" ADD COLUMN "cancellation_fee" numeric;--> statement-breakpoint
ALTER TABLE "car_request" ADD COLUMN "km_tier_extra_days" numeric;--> statement-breakpoint
ALTER TABLE "car_request" ADD COLUMN "billing_cap_applied" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "emergency_contact_name" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "emergency_contact_phone" text;