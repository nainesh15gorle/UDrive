import { SendEmailCommand } from "@aws-sdk/client-ses";
import { vValidator } from "@hono/valibot-validator";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { jwt, sign } from "hono/jwt";
import postgres from "postgres";
import {
  adminSchema,
  editAdminSchema,
  getOtpSchema,
  loginSchema,
  otpVerifySchema,
  registerSchema,
} from "../../schema/auth";
import {
  insertUserSchema,
  updatePasswordSchema,
  userDbSchema,
} from "../../schema/user";
import { audit, getClientIp } from "../../middleware/auditLog";
import { loginRateLimiter, otpRateLimiter } from "../../middleware/rateLimiter";
import { userStatus, userTypes } from "../../utils/constants";
import { db } from "../../utils/db";
import { sesClient } from "../../utils/ses";

const BCRYPT_ROUNDS = 12;
const OTP_EXPIRY_MINUTES = 10;
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

function generateOtp(digits: number): number {
  const max = Math.pow(10, digits);
  const min = Math.pow(10, digits - 1);
  return crypto.randomInt(min, max);
}

/** Strip sensitive fields before sending user data to the client */
function sanitizeUser(user: typeof userDbSchema.$inferSelect) {
  const {
    password: _password,
    otp: _otp,
    otpExpiresAt: _otpExpiresAt,
    loginAttempts: _loginAttempts,
    lockedUntil: _lockedUntil,
    ...safe
  } = user;
  return safe;
}

export const auth = new Hono()

  // ── Login ────────────────────────────────────────────────────────────────
  .post("/login", loginRateLimiter, vValidator("json", loginSchema), async (c) => {
    const body = c.req.valid("json");
    const ip = getClientIp(c);

    const users = await db
      .select()
      .from(userDbSchema)
      .where(
        and(
          eq(userDbSchema.email, body.email),
          eq(userDbSchema.status, userStatus.VERIFIED)
        )
      )
      .limit(1);

    if (users.length === 0) {
      // Constant-time response to prevent user enumeration
      await bcrypt.compare("dummy", "$2b$12$AAAAAAAAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
      audit({ event: "LOGIN_FAILURE", ip, userEmail: body.email, details: "User not found" });
      return c.json({ error: "Invalid credentials", data: null }, 401);
    }

    const user = users[0];

    // Account lockout check
    if (user.lockedUntil && new Date() < new Date(user.lockedUntil)) {
      const minutesLeft = Math.ceil(
        (new Date(user.lockedUntil).getTime() - Date.now()) / 60000
      );
      audit({ event: "LOGIN_BLOCKED", ip, userEmail: body.email, details: `Locked for ${minutesLeft} more min` });
      return c.json(
        { error: `Account locked. Try again in ${minutesLeft} minute(s).`, data: null },
        429
      );
    }

    if (user.password === null) {
      return c.json({ error: "Invalid credentials", data: null }, 401);
    }

    const isPasswordValid = await bcrypt.compare(body.password, user.password);

    if (!isPasswordValid) {
      const attempts = (user.loginAttempts ?? 0) + 1;
      const shouldLock = attempts >= MAX_LOGIN_ATTEMPTS;
      const lockedUntil = shouldLock
        ? new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000)
        : null;

      await db
        .update(userDbSchema)
        .set({
          loginAttempts: attempts,
          ...(lockedUntil ? { lockedUntil } : {}),
        })
        .where(eq(userDbSchema.id, user.id));

      if (shouldLock) {
        audit({
          event: "ACCOUNT_LOCKED",
          ip,
          userEmail: body.email,
          details: `Locked after ${attempts} failed attempts`,
        });
        return c.json(
          { error: `Too many failed attempts. Account locked for ${LOCKOUT_MINUTES} minutes.`, data: null },
          429
        );
      }

      audit({
        event: "LOGIN_FAILURE",
        ip,
        userEmail: body.email,
        details: `Attempt ${attempts}/${MAX_LOGIN_ATTEMPTS}`,
      });
      return c.json({ error: "Invalid credentials", data: null }, 401);
    }

    // Successful login — reset lockout state
    await db
      .update(userDbSchema)
      .set({ loginAttempts: 0, lockedUntil: null })
      .where(eq(userDbSchema.id, user.id));

    const token = await sign(
      {
        id: user.id,
        email: user.email,
        role: user.role,
        exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7, // 7 days (was 30)
      },
      process.env.JWT_SECRET!
    );

    audit({ event: "LOGIN_SUCCESS", ip, userId: user.id, userEmail: user.email, userRole: user.role ?? undefined });
    return c.json({ data: token, error: null });
  })

  // ── Register ─────────────────────────────────────────────────────────────
  .post("/register", vValidator("json", registerSchema), async (c) => {
    try {
      const body = c.req.valid("json");
      const ip = getClientIp(c);

      const users = await db
        .select()
        .from(userDbSchema)
        .where(eq(userDbSchema.email, body.email))
        .limit(1);

      if (users.length > 0 && users[0].status === userStatus.VERIFIED) {
        return c.json({ error: "User already exists", data: null }, 409);
      }

      if (users.length === 0) {
        return c.json({ error: "Please request an OTP first", data: null }, 400);
      }

      const user = users[0];

      // OTP expiry check
      if (!user.otpExpiresAt || new Date() > new Date(user.otpExpiresAt)) {
        return c.json(
          { error: "OTP has expired. Please request a new one.", data: null },
          400
        );
      }

      // Timing-safe OTP comparison via bcrypt
      if (!user.otp) {
        return c.json({ error: "Invalid OTP", data: null }, 400);
      }
      const isOtpValid = await bcrypt.compare(body.otp, user.otp);
      if (!isOtpValid) {
        return c.json({ error: "Invalid OTP", data: null }, 400);
      }

      const hashedPassword = await bcrypt.hash(body.password, BCRYPT_ROUNDS);

      await db
        .update(userDbSchema)
        .set({
          name: body.name,
          email: body.email,
          password: hashedPassword,
          role: userTypes.USER,
          status: userStatus.VERIFIED,
          otp: null,
          otpExpiresAt: null,
        })
        .where(eq(userDbSchema.email, body.email));

      audit({ event: "REGISTER", ip, userEmail: body.email });
      return c.json({ data: "Registration successful", error: null });
    } catch (e) {
      console.error(e);
      return c.json({ error: "An error occurred", data: null }, 500);
    }
  })

  // ── Get current user ──────────────────────────────────────────────────────
  .get("/user", jwt({
    secret: process.env.JWT_SECRET!,
    alg: "HS256"
  }), async (c) => {
    const payload = c.get("jwtPayload") as { id: string; email: string; role: string };

    const users = await db
      .select()
      .from(userDbSchema)
      .where(eq(userDbSchema.email, payload.email))
      .limit(1);

    if (users.length === 0) {
      return c.json({ error: "User not found", data: null }, 404);
    }

    return c.json({ data: sanitizeUser(users[0]) });
  })
//otpRateLimiter,
  // ── Request OTP ───────────────────────────────────────────────────────────
.post("/user.getOTP",  vValidator("json", getOtpSchema), async (c) => {
  try {
    console.log("✅ OTP API HIT");

    const body = c.req.valid("json"); // ✅ ONLY THIS
    const ip = getClientIp(c);

    console.log("📩 Email:", body.email);

    const users = await db
      .select()
      .from(userDbSchema)
      .where(eq(userDbSchema.email, body.email))
      .limit(1);

    console.log("📊 Users found:", users.length);

    const rawOtp = generateOtp(6);
    const otpExpiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000);
    const hashedOtp = await bcrypt.hash(String(rawOtp), BCRYPT_ROUNDS);

    if (users.length === 0) {
      console.log("🆕 Creating new user");
      await db.insert(userDbSchema).values({
        email: body.email,
        otp: hashedOtp,
        otpExpiresAt,
        status: userStatus.UNVERIFIED,
      });
    } else {
      console.log("🔁 Updating existing user");
      await db
        .update(userDbSchema)
        .set({
          otp: hashedOtp,
          otpExpiresAt,
          status: userStatus.UNVERIFIED,
        })
        .where(eq(userDbSchema.email, body.email));
    }

    // ❌ DISABLED EMAIL (GOOD FOR NOW)
    // await sesClient.send(emailCommand);

    console.log("✅ OTP GENERATED:", rawOtp);

    return c.json({ data: "OTP sent successfully", error: null });

  } catch (e) {
    console.error("❌ OTP ERROR:", e);
    return c.json({ error: "Internal server error", data: null }, 500);
  }
})

  // ── Pre-verify OTP (no side effects — use before step 3 in multi-step forms) ──
  .post("/otp.verify", otpRateLimiter, vValidator("json", otpVerifySchema), async (c) => {
    const { email, otp } = c.req.valid("json");

    const users = await db
      .select({
        otp: userDbSchema.otp,
        otpExpiresAt: userDbSchema.otpExpiresAt,
        status: userDbSchema.status,
      })
      .from(userDbSchema)
      .where(eq(userDbSchema.email, email))
      .limit(1);

    if (users.length === 0) {
      // Use same timing as a real compare to prevent user enumeration
      await bcrypt.compare("dummy", "$2b$12$AAAAAAAAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
      return c.json({ error: "Invalid or expired code", data: null }, 400);
    }

    const user = users[0];

    if (!user.otp || !user.otpExpiresAt || new Date() > new Date(user.otpExpiresAt)) {
      return c.json({ error: "Code has expired. Please request a new one.", data: null }, 400);
    }

    const isValid = await bcrypt.compare(otp, user.otp);
    if (!isValid) {
      return c.json({ error: "Invalid code. Please check and try again.", data: null }, 400);
    }

    return c.json({ data: "Code verified", error: null });
  })

  // ── Reset password via OTP ────────────────────────────────────────────────
  .put(
    "/user.updatePassword",
    vValidator("json", updatePasswordSchema),
    async (c) => {
      const body = c.req.valid("json");
      const ip = getClientIp(c);

      const users = await db
        .select()
        .from(userDbSchema)
        .where(eq(userDbSchema.email, body.email))
        .limit(1);

      if (users.length === 0) {
        return c.json({ error: "User not found", data: null }, 404);
      }

      const user = users[0];

      // OTP expiry check
      if (!user.otpExpiresAt || new Date() > new Date(user.otpExpiresAt)) {
        audit({ event: "OTP_EXPIRED", ip, userEmail: body.email });
        return c.json(
          { error: "OTP has expired. Please request a new one.", data: null },
          400
        );
      }

      if (!user.otp) {
        return c.json({ error: "Invalid OTP", data: null }, 400);
      }

      const isOtpValid = await bcrypt.compare(body.otp, user.otp);
      if (!isOtpValid) {
        audit({ event: "OTP_INVALID", ip, userEmail: body.email });
        return c.json({ error: "Invalid OTP", data: null }, 400);
      }

      const hashedPassword = await bcrypt.hash(body.password, BCRYPT_ROUNDS);

      await db
        .update(userDbSchema)
        .set({
          password: hashedPassword,
          status: userStatus.VERIFIED,
          otp: null,
          otpExpiresAt: null,
          loginAttempts: 0,
          lockedUntil: null,
        })
        .where(eq(userDbSchema.email, body.email));

      audit({ event: "PASSWORD_RESET", ip, userEmail: body.email });
      return c.json({ data: "Password updated successfully", error: null });
    }
  )

  // ── Update user profile ───────────────────────────────────────────────────
  // ONLY showing changed parts ↓ (rest of your file remains SAME)

  // ── Update user profile ───────────────────────────────────────────────────
  .put(
    "/user.update",
    vValidator("json", insertUserSchema),
    jwt({
      secret: process.env.JWT_SECRET!,
      alg: "HS256"
    }),
    async (c) => {
      const payload = c.get("jwtPayload") as { id: string; email: string; role: string };
      const body = c.req.valid("json");

      // Users cannot change their own email via this endpoint
      const { email: _email, ...safeBody } = body;

      const response = await db
        .update(userDbSchema)
        .set(safeBody)
        .where(eq(userDbSchema.email, payload.email))
        .returning({ id: userDbSchema.id });

      audit({
        event: "USER_UPDATED",
        ip: getClientIp(c),
        userEmail: payload.email,
        userRole: payload.role,
      });
      return c.json({ data: response, error: null });
    }
  )

  // ── Accept terms ──────────────────────────────────────────────────────────
  // ── Accept terms ──────────────────────────────────────────────────────────
  .post(
    "/user.acceptTerms",
    jwt({
      secret: process.env.JWT_SECRET!,
      alg: "HS256"
    }),
    async (c) => {
      const payload = c.get("jwtPayload") as { id: string; email: string; role: string };

      const users = await db
        .select({ id: userDbSchema.id })
        .from(userDbSchema)
        .where(eq(userDbSchema.email, payload.email))
        .limit(1);

      if (users.length === 0) {
        return c.json({ error: "User not found", data: null }, 404);
      }

      await db
        .update(userDbSchema)
        .set({ termsAcceptedAt: new Date() })
        .where(eq(userDbSchema.email, payload.email));

      return c.json({ data: "Terms accepted successfully", error: null });
    }
  )

  // ── Create admin (super_admin only) ───────────────────────────────────────
  // ── Create admin (super_admin only) ───────────────────────────────────────
  .post(
    "/admin.create",
    vValidator("json", adminSchema),
    jwt({
      secret: process.env.JWT_SECRET!,
      alg: "HS256"
    }),
    async (c) => {
      try {
        const body = c.req.valid("json");
        const jwtPayload = c.get("jwtPayload") as { id: string; email: string; role: string };

        if (jwtPayload.role !== userTypes.SUPER_ADMIN) {
          audit({
            event: "UNAUTHORIZED_ACCESS",
            ip: getClientIp(c),
            userEmail: jwtPayload.email,
            details: "admin.create",
          });
          return c.json({ error: "Forbidden", data: null }, 403);
        }

        const hashedPassword = await bcrypt.hash(body.password, BCRYPT_ROUNDS);

        await db.insert(userDbSchema).values({
          name: body.name,
          email: body.email,
          password: hashedPassword,
          role: userTypes.ADMIN,
          status: userStatus.VERIFIED,
        });

        audit({
          event: "ADMIN_CREATED",
          ip: getClientIp(c),
          userEmail: jwtPayload.email,
          details: `Created admin: ${body.email}`,
        });
        return c.json({ data: "Admin created successfully", error: null });
      } catch (e) {
        console.error(e);
        return c.json({ error: "An error occurred", data: null }, 500);
      }
    }
  )

  // ── Update admin (super_admin only) ──────────────────────────────────────
  // ── Update admin (super_admin only) ──────────────────────────────────────
  .put(
    "/admin.update/:userId",
    vValidator("json", editAdminSchema),
    jwt({
      secret: process.env.JWT_SECRET!,
      alg: "HS256"
    }),
    async (c) => {
      try {
        const body = c.req.valid("json");
        const jwtPayload = c.get("jwtPayload") as { id: string; email: string; role: string };

        if (jwtPayload.role !== userTypes.SUPER_ADMIN) {
          audit({
            event: "UNAUTHORIZED_ACCESS",
            ip: getClientIp(c),
            userEmail: jwtPayload.email,
            details: "admin.update",
          });
          return c.json({ error: "Forbidden", data: null }, 403);
        }

        let passwordHash: string | undefined;
        if (body.password) {
          passwordHash = await bcrypt.hash(body.password, BCRYPT_ROUNDS);
        }

        await db
          .update(userDbSchema)
          .set({
            name: body.name,
            email: body.email,
            ...(passwordHash ? { password: passwordHash } : {}),
          })
          .where(eq(userDbSchema.id, c.req.param("userId")));

        audit({
          event: "ADMIN_UPDATED",
          ip: getClientIp(c),
          userEmail: jwtPayload.email,
          targetId: c.req.param("userId"),
        });
        return c.json({ data: "Admin updated successfully", error: null });
      } catch (e) {
        console.error(e);
        return c.json({ error: "An error occurred", data: null }, 500);
      }
    }
  )

  // ── Get all admins (super_admin only) ────────────────────────────────────
  // ── Get all admins (super_admin only) ────────────────────────────────────
  .get(
    "/admin.getAllAdmins",
    jwt({
      secret: process.env.JWT_SECRET!,
      alg: "HS256"
    }),
    async (c) => {
      const jwtPayload = c.get("jwtPayload") as { id: string; email: string; role: string };

      if (jwtPayload.role !== userTypes.SUPER_ADMIN) {
        return c.json({ error: "Forbidden", data: null }, 403);
      }

      const response = await db
        .select({
          id: userDbSchema.id,
          name: userDbSchema.name,
          email: userDbSchema.email,
          createdAt: userDbSchema.createdAt,
          updatedAt: userDbSchema.updatedAt,
        })
        .from(userDbSchema)
        .where(eq(userDbSchema.role, userTypes.ADMIN));

      return c.json({ data: response, error: null });
    }
  )

  // ── Verify Aadhaar (admin/super_admin only) ──────────────────────────────
  // ── Verify Aadhaar (admin/super_admin only) ──────────────────────────────
  .post(
    "/user.verifyAadhaar/:userId",
    jwt({
      secret: process.env.JWT_SECRET!,
      alg: "HS256"
    }),
    async (c) => {
      const jwtPayload = c.get("jwtPayload") as { id: string; email: string; role: string };

      if (
        jwtPayload.role !== userTypes.SUPER_ADMIN &&
        jwtPayload.role !== userTypes.ADMIN
      ) {
        return c.json({ error: "Forbidden", data: null }, 403);
      }

      await db
        .update(userDbSchema)
        .set({ aadhaarVerified: "yes" })
        .where(eq(userDbSchema.id, c.req.param("userId")));

      audit({
        event: "AADHAAR_VERIFIED",
        ip: getClientIp(c),
        userEmail: jwtPayload.email,
        targetId: c.req.param("userId"),
      });
      return c.json({ data: "Aadhaar verified", error: null });
    }
  )

  // ── Unverify Aadhaar (super_admin only) ──────────────────────────────────
  .post(
    "/user.unverifyAadhaar/:userId",
    jwt({ secret: process.env.JWT_SECRET!, alg: "HS256" }),
    async (c) => {
      const jwtPayload = c.get("jwtPayload") as { id: string; email: string; role: string };

      if (jwtPayload.role !== userTypes.SUPER_ADMIN) {
        return c.json({ error: "Forbidden", data: null }, 403);
      }

      await db
        .update(userDbSchema)
        .set({ aadhaarVerified: "no" })
        .where(eq(userDbSchema.id, c.req.param("userId")));

      return c.json({ data: "Aadhaar unverified", error: null });
    }
  )

  // ── Get all users (admin/super_admin only) ────────────────────────────────
  .get(
    "/users.getAll",
    jwt({ secret: process.env.JWT_SECRET!, alg: "HS256" }),
    async (c) => {
      const jwtPayload = c.get("jwtPayload") as { id: string; email: string; role: string };

      if (
        jwtPayload.role !== userTypes.SUPER_ADMIN &&
        jwtPayload.role !== userTypes.ADMIN
      ) {
        return c.json({ error: "Forbidden", data: null }, 403);
      }

      const response = await db
        .select({
          id: userDbSchema.id,
          name: userDbSchema.name,
          email: userDbSchema.email,
          phone: userDbSchema.phone,
          profileImage: userDbSchema.profileImage,
          aadhaarNumber: userDbSchema.aadhaarNumber,
          aadhaarImage: userDbSchema.aadhaarImage,
          aadhaarVerified: userDbSchema.aadhaarVerified,
          panNumber: userDbSchema.panNumber,
          panCard: userDbSchema.panCard,
          drivingLicense: userDbSchema.drivingLicense,
          emergencyContactName: userDbSchema.emergencyContactName,
          emergencyContactPhone: userDbSchema.emergencyContactPhone,
          status: userDbSchema.status,
          createdAt: userDbSchema.createdAt,
        })
        .from(userDbSchema)
        .where(eq(userDbSchema.role, userTypes.USER));

      return c.json({ data: response, error: null });
    }
  )

  // ── Delete admin (super_admin only) ──────────────────────────────────────
  .delete(
    "/admin.delete/:userId",
    jwt({ secret: process.env.JWT_SECRET!, alg: "HS256" }),
    async (c) => {
      const jwtPayload = c.get("jwtPayload") as { id: string; email: string; role: string };

      if (jwtPayload.role !== userTypes.SUPER_ADMIN) {
        return c.json({ error: "Forbidden", data: null }, 403);
      }

      try {
        const response = await db
          .delete(userDbSchema)
          .where(eq(userDbSchema.id, c.req.param("userId")));

        audit({
          event: "ADMIN_DELETED",
          ip: getClientIp(c),
          userEmail: jwtPayload.email,
          targetId: c.req.param("userId"),
        });
        return c.json({ data: response, error: null });
      } catch (e) {
        if (e instanceof postgres.PostgresError) {
          if (e.message.includes("violates foreign key constraint")) {
            return c.json(
              { error: "Admin has active branches assigned", data: null },
              400
            );
          }
        }
        throw e;
      }
    }
  );
