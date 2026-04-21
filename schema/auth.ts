import * as v from "valibot";

/**
 * Strong password: min 8 chars, at least one uppercase, one lowercase,
 * one digit, and one special character.
 */
const strongPassword = v.pipe(
  v.string(),
  v.minLength(8, "Password must be at least 8 characters"),
  v.regex(/[A-Z]/, "Password must contain at least one uppercase letter"),
  v.regex(/[a-z]/, "Password must contain at least one lowercase letter"),
  v.regex(/[0-9]/, "Password must contain at least one number"),
  v.regex(
    /[^A-Za-z0-9]/,
    "Password must contain at least one special character"
  )
);

export const loginSchema = v.object({
  email: v.pipe(v.string(), v.email()),
  password: v.pipe(v.string(), v.minLength(1)),
});

export const registerSchema = v.object({
  name: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
  email: v.pipe(v.string(), v.email()),
  password: strongPassword,
  otp: v.pipe(v.string(), v.minLength(6), v.maxLength(6), v.digits()),
});

export const adminSchema = v.object({
  name: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
  email: v.pipe(v.string(), v.email()),
  password: strongPassword,
});

export const editAdminSchema = v.object({
  name: v.optional(v.pipe(v.string(), v.minLength(1), v.maxLength(255))),
  email: v.optional(v.pipe(v.string(), v.email())),
  password: v.optional(strongPassword),
});

export const getOtpSchema = v.object({
  email: v.pipe(v.string(), v.email()),
  reset: v.optional(v.boolean(), false),
});

export const otpVerifySchema = v.object({
  email: v.pipe(v.string(), v.email()),
  otp: v.pipe(v.string(), v.minLength(6), v.maxLength(6), v.digits()),
});
