import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import * as v from "valibot";

export const siteSettingsDbSchema = pgTable("site_settings", {
  key: text("key").notNull().primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const updateSettingSchema = v.object({
  value: v.pipe(v.string(), v.minLength(1)),
});

export const ALLOWED_SETTING_KEYS = [
  "terms_and_conditions",
  "privacy_policy",
  // KM billing
  "free_km_per_day",
  "km_tier_extra_limit",
  // Late return
  "late_grace_period_minutes",
  "late_return_fee_per_hour",
  "late_day_threshold_hours",
  // Cancellation
  "cancellation_48h_percent",
  "cancellation_24h_percent",
  "cancellation_lt24h_percent",
  // Long rental cap
  "long_rental_threshold_days",
  "long_rental_cap_days",
  "long_rental_km_cap",
  // Advance payment
  "advance_payment_enabled",
  "advance_payment_amount",
] as const;

export type SettingKey = (typeof ALLOWED_SETTING_KEYS)[number];

export const BILLING_SETTING_DEFAULTS: Record<string, string> = {
  // KM billing
  free_km_per_day: "200",
  km_tier_extra_limit: "100",      // extra 100 km before day-charge kicks in
  // Late return
  late_grace_period_minutes: "30", // free grace period
  late_return_fee_per_hour: "100",
  late_day_threshold_hours: "3",   // after 3 hrs late → charge full extra day
  // Cancellation
  cancellation_48h_percent: "0",   // free if 48+ hours before
  cancellation_24h_percent: "25",  // 25% if 24-48 hours before
  cancellation_lt24h_percent: "50",// 50% if < 24 hours before
  // Long rental cap
  long_rental_threshold_days: "30",
  long_rental_cap_days: "20",
  long_rental_km_cap: "4000",
  // Advance payment
  advance_payment_enabled: "no",
  advance_payment_amount: "500",
};
