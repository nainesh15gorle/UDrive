CREATE TYPE "public"."car_request_status" AS ENUM('pending', 'approved', 'rejected', 'cancelled', 'started', 'completed', 'transferred');--> statement-breakpoint
CREATE TYPE "public"."role" AS ENUM('super_admin', 'admin', 'user');--> statement-breakpoint
CREATE TYPE "public"."status" AS ENUM('verified', 'unverified');--> statement-breakpoint
CREATE TABLE "branch" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(255) NOT NULL,
	"address" text NOT NULL,
	"admin" uuid NOT NULL,
	"latitude" text DEFAULT '22.5' NOT NULL,
	"longitude" text DEFAULT '88.3' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "car" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand" varchar(255) NOT NULL,
	"model" varchar(255) NOT NULL,
	"year" integer NOT NULL,
	"branch" uuid NOT NULL,
	"reg_no" varchar(255) NOT NULL,
	"images" json NOT NULL,
	"rate_per_hour" integer NOT NULL,
	"fuel_type" varchar(255) NOT NULL,
	"transmission" varchar(255) NOT NULL,
	"seats" integer NOT NULL,
	"total_distance" numeric DEFAULT '0' NOT NULL,
	"box_id" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "car_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"car" uuid NOT NULL,
	"user" uuid NOT NULL,
	"from" timestamp with time zone NOT NULL,
	"to" timestamp with time zone NOT NULL,
	"status" "car_request_status" NOT NULL,
	"start_time" timestamp with time zone,
	"end_time" timestamp with time zone,
	"hours_driven" numeric,
	"distance_driven" numeric,
	"free_km" numeric,
	"extra_charges" numeric,
	"extra_charges_description" text,
	"discount" numeric,
	"km_price" numeric,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(255),
	"email" text NOT NULL,
	"phone" text,
	"address" text,
	"city" text,
	"state" text,
	"password" text,
	"pan_card" text,
	"status" "status" NOT NULL,
	"otp" text,
	"driver_license" text,
	"role" "role",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "branch" ADD CONSTRAINT "branch_admin_user_id_fk" FOREIGN KEY ("admin") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "car" ADD CONSTRAINT "car_branch_branch_id_fk" FOREIGN KEY ("branch") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "car_request" ADD CONSTRAINT "car_request_car_car_id_fk" FOREIGN KEY ("car") REFERENCES "public"."car"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "car_request" ADD CONSTRAINT "car_request_user_user_id_fk" FOREIGN KEY ("user") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;