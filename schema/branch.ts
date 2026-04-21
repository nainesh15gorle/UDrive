import { pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import * as v from "valibot";
import { userDbSchema } from "./user";

export const branchDbSchema = pgTable("branch", {
  id: uuid("id").notNull().primaryKey().defaultRandom(),
  name: varchar("name", { length: 255 }).notNull(),
  address: text("address").notNull(),
  phone: text("phone").notNull().default(""),
  admin: uuid("admin")
    .references(() => userDbSchema.id)
    .notNull(),
  latitude: text("latitude").notNull().default("22.5"),
  longitude: text("longitude").notNull().default("88.3"),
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

export const branchSchema = v.object({
  name: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
  address: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
  phone: v.pipe(v.string(), v.minLength(1)),
  admin: v.pipe(v.string(), v.uuid()),
  latitude: v.pipe(
    v.string(),
    v.custom((v) => {
      const lat = parseFloat(String(v));
      return lat >= -90 && lat <= 90;
    })
  ),
  longitude: v.pipe(
    v.string(),
    v.custom((v) => {
      const long = parseFloat(String(v));
      return long >= -180 && long <= 180;
    })
  ),
});

export const updateBranchSchema = v.object({
  id: v.pipe(v.string(), v.uuid()),
  name: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
  address: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
  phone: v.pipe(v.string(), v.minLength(1)),
  admin: v.pipe(v.string(), v.uuid()),
  latitude: v.pipe(
    v.string(),
    v.custom((v) => {
      const lat = parseFloat(String(v));
      return lat >= -90 && lat <= 90;
    })
  ),
  longitude: v.pipe(
    v.string(),
    v.custom((v) => {
      const long = parseFloat(String(v));
      return long >= -180 && long <= 180;
    })
  ),
});

export const assignBranchSchema = v.object({
  branchId: v.pipe(v.string(), v.uuid()),
  userId: v.pipe(v.string(), v.uuid()),
});
