import {
  integer,
  json,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { createSelectSchema } from "drizzle-valibot";
import * as v from "valibot";
import { carRequestStatus } from "../utils/constants";
import { branchDbSchema } from "./branch";
import { userDbSchema } from "./user";

export const carDbSchema = pgTable("car", {
  id: uuid("id").notNull().primaryKey().defaultRandom(),
  brand: varchar("brand", { length: 255 }).notNull(),
  model: varchar("model", { length: 255 }).notNull(),
  year: integer("year").notNull(),
  branch: uuid("branch")
    .references(() => branchDbSchema.id)
    .notNull(),
  regNo: varchar("reg_no", { length: 255 }).notNull(),
  images: json("images").$type<string[]>().notNull(),
  ratePerHour: integer("rate_per_hour").notNull().default(0),
  ratePerDay: integer("rate_per_day").notNull().default(0),
  pricePerKm: integer("price_per_km").notNull().default(10),
  fuelType: varchar("fuel_type", { length: 255 }).notNull(),
  transmission: varchar("transmission", { length: 255 }).notNull(),
  seats: integer("seats").notNull(),
  totalDistance: numeric("total_distance").notNull().default("0"),
  boxId: text("box_id").notNull().default(""),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", {
    withTimezone: true,
  })
    .notNull()
    .defaultNow(),
});

// car request schema for car request table
// multiple users can request for a car and the admin can update the status of the request to pending, approved or rejected
export const carRequestStatusEnum = pgEnum(
  "car_request_status",
  Object.values(carRequestStatus) as [string, ...string[]]
);

export const carRequestDbSchema = pgTable("car_request", {
  id: uuid("id").notNull().primaryKey().defaultRandom(),
  car: uuid("car")
    .references(() => carDbSchema.id, { onDelete: "cascade" })
    .notNull(),
  user: uuid("user")
    .references(() => userDbSchema.id)
    .notNull(),
  from: timestamp("from", {
    withTimezone: true,
  }).notNull(),
  to: timestamp("to", {
    withTimezone: true,
  }).notNull(),
  status: carRequestStatusEnum("status").notNull(),
  startTime: timestamp("start_time", {
    withTimezone: true,
  }),
  endTime: timestamp("end_time", {
    withTimezone: true,
  }),
  hoursDriven: numeric("hours_driven"),
  distanceDriven: numeric("distance_driven"),
  freeKm: numeric("free_km"),
  extraCharges: numeric("extra_charges"),
  extraChargesDescription: text("extra_charges_description"),
  discount: numeric("discount"),
  kmPrice: numeric("km_price"),
  tollCharges: numeric("toll_charges"),
  lateReturnFee: numeric("late_return_fee"),
  paymentStatus: text("payment_status").notNull().default("pending"),
  numberOfDays: numeric("number_of_days"),
  ratePerDay: numeric("rate_per_day"),
  freeKmPerDay: numeric("free_km_per_day"),
  pricePerKm: numeric("price_per_km"),
  cancellationFee: numeric("cancellation_fee"),
  kmTierExtraDays: numeric("km_tier_extra_days"),
  billingCapApplied: text("billing_cap_applied"),
  bookingTermsAcceptedAt: timestamp("booking_terms_accepted_at", {
    withTimezone: true,
  }),
  advanceAmount: numeric("advance_amount"),
  advancePaid: text("advance_paid").notNull().default("no"),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", {
    withTimezone: true,
  })
    .notNull()
    .defaultNow(),
});

export const carSchemaType = createSelectSchema(carRequestDbSchema);
export type CarSchemaType = v.InferInput<typeof carSchemaType>;

export const carSchema = v.object({
  brand: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
  model: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
  year: v.number(),
  branch: v.pipe(v.string(), v.uuid()),
  regNo: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
  images: v.array(v.string()),
  ratePerHour: v.optional(v.number()),
  ratePerDay: v.number(),
  pricePerKm: v.number(),
  fuelType: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
  transmission: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
  seats: v.number(),
  boxId: v.pipe(v.string(), v.minLength(1)),
});

export const imageUploadSchema = v.object({
  image: v.file(),
  name: v.optional(v.string()),
});

export const updateCarSchema = v.object({
  id: v.pipe(v.string(), v.uuid()),
  ...carSchema.entries,
});

export const assignCarSchema = v.object({
  carId: v.pipe(v.string(), v.uuid()),
  branchId: v.pipe(v.string(), v.uuid()),
});

export const carRequestSchema = v.object({
  car: v.pipe(v.string(), v.uuid()),
  from: v.pipe(v.string(), v.isoTimestamp()),
  to: v.pipe(v.string(), v.isoTimestamp()),
  bookingTermsAccepted: v.literal(true),
});

export const updateCarRequestSchema = v.object({
  id: v.pipe(v.string(), v.uuid()),
  status: v.pipe(v.string(), v.picklist(Object.values(carRequestStatus))),
  newCarId: v.optional(v.pipe(v.string(), v.uuid())),
});

export const startCarJourneySchema = v.object({
  carRequestId: v.pipe(v.string(), v.uuid()),
});

export const endCarJourneySchema = v.object({
  carRequestId: v.pipe(v.string(), v.uuid()),
  distanceDriven: v.number(),
  extraCharges: v.number(),
  extraChargesDescription: v.string(),
  discount: v.number(),
  tollCharges: v.number(),
});

export const cancelCarJourneySchema = v.object({
  id: v.pipe(v.string(), v.uuid()),
});

export const updateCarJourneySchema = v.object({
  id: v.pipe(v.string(), v.uuid()),
  car: v.pipe(v.string(), v.uuid()),
  user: v.pipe(v.string(), v.uuid()),
  startTime: v.optional(v.pipe(v.string(), v.isoDate())),
  endTime: v.optional(v.pipe(v.string(), v.isoDate())),
  finalPrice: v.optional(v.string()),
});

export const getTransferableCarsSchema = v.object({
  from: v.pipe(v.string(), v.isoTimestamp()),
  to: v.pipe(v.string(), v.isoTimestamp()),
});

export const carStatusSchema = v.object({
  BoxId: v.string(),
  VehName: v.string(),
  DriverName: v.string(),
  Speed: v.number(),
  Location: v.string(),
  Lastdate: v.string(),
  Distance: v.string(),
  Latitude: v.string(),
  Longitude: v.string(),
  VehicleStatus: v.string(),
});
