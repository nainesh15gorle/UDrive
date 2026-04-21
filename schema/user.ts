import {
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { userStatus, userTypes } from "../utils/constants";
import * as v from "valibot";

// role: user | admin | super_admin
export const roleEnum = pgEnum(
  "role",
  Object.values(userTypes) as [string, ...string[]]
);

export const userStatusEnum = pgEnum(
  "status",
  Object.values(userStatus) as ["verified", "unverified"]
);

export const userDbSchema = pgTable("user", {
  id: uuid("id").notNull().primaryKey().defaultRandom(),
  name: varchar("name", { length: 255 }),
  email: text("email").notNull().unique(),
  phone: text("phone"),
  address: text("address"),
  city: text("city"),
  state: text("state"),
  password: text("password"),
  panCard: text("pan_card"),
  panNumber: text("pan_number"),
  aadhaarNumber: text("aadhaar_number"),
  aadhaarImage: text("aadhaar_image"),
  termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
  status: userStatusEnum("status").notNull(),
  otp: text("otp"),
  drivingLicense: text("driver_license"),
  emergencyContactName: text("emergency_contact_name"),
  emergencyContactPhone: text("emergency_contact_phone"),
  profileImage: text("profile_image"),
  aadhaarVerified: text("aadhaar_verified").notNull().default("no"),
  role: roleEnum("role"),
  // Security fields
  otpExpiresAt: timestamp("otp_expires_at", { withTimezone: true }),
  loginAttempts: integer("login_attempts").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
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

export const insertUserSchema = v.object({
  name: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
  email: v.pipe(v.string(), v.email()),
  phone: v.string(),
  address: v.string(),
  city: v.string(),
  state: v.string(),
  panCard: v.string(),
  panNumber: v.pipe(
    v.string(),
    v.regex(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/, "Invalid PAN number format")
  ),
  aadhaarNumber: v.string(),
  aadhaarImage: v.string(),
  drivingLicense: v.string(),
  profileImage: v.optional(v.string()),
  emergencyContactName: v.optional(v.string()),
  emergencyContactPhone: v.optional(v.string()),
});

export const updatePasswordSchema = v.object({
  email: v.pipe(v.string(), v.email()),
  password: v.pipe(v.string(), v.minLength(8)),
  otp: v.pipe(v.string(), v.minLength(6), v.maxLength(6)),
});