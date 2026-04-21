import { vValidator } from "@hono/valibot-validator";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { jwt } from "hono/jwt";
import {
  ALLOWED_SETTING_KEYS,
  siteSettingsDbSchema,
  updateSettingSchema,
  type SettingKey,
} from "../../schema/settings";
import { userTypes } from "../../utils/constants";
import { db } from "../../utils/db";

export const settings = new Hono()

  // Public: get any setting by key
  .get("/settings/:key", async (c) => {
    const key = c.req.param("key") as SettingKey;

    if (!ALLOWED_SETTING_KEYS.includes(key as any)) {
      return c.json({ error: "Invalid setting key" }, 400);
    }

    const result = await db
      .select()
      .from(siteSettingsDbSchema)
      .where(eq(siteSettingsDbSchema.key, key))
      .limit(1);

    if (result.length === 0) {
      return c.json({ data: null });
    }

    return c.json({ data: result[0] });
  })

  // Super admin only: create or update a setting
  .put(
    "/settings/:key",
    jwt({ secret: process.env.JWT_SECRET!, alg: "HS256" }),
    vValidator("json", updateSettingSchema),
    async (c) => {
      const jwtPayload = c.get("jwtPayload") as { id: string; email: string; role: string };

      if (jwtPayload.role !== userTypes.SUPER_ADMIN) {
        return c.json({ error: "Unauthorized" }, 403);
      }

      const key = c.req.param("key") as SettingKey;

      if (!ALLOWED_SETTING_KEYS.includes(key as any)) {
        return c.json({ error: "Invalid setting key" }, 400);
      }

      const { value } = c.req.valid("json");

      await db
        .insert(siteSettingsDbSchema)
        .values({ key, value, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: siteSettingsDbSchema.key,
          set: { value, updatedAt: new Date() },
        });

      return c.json({ data: "Setting updated successfully" });
    }
  );
