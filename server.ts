import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { logger } from "hono/logger";

import { auditMiddleware } from "./middleware/auditLog.ts";
import { globalRateLimiter } from "./middleware/rateLimiter.ts";
import { securityHeaders } from "./middleware/securityHeaders.ts";

import { auth } from "./routes/auth/auth.ts";
import { branch } from "./routes/branch/branch.ts";
import { car } from "./routes/car/car.ts";
import { carJourney } from "./routes/car/carJourney.ts";
import { carRequest } from "./routes/car/carRequest.ts";
import { settings } from "./routes/settings/settings.ts";

import dotenv from "dotenv";

dotenv.config();

// ---------------- API ROUTES ----------------
const api = new Hono()
  .route("/auth", auth)
  .route("/", settings)
  .route("/", branch)
  .route("/", car)
  .route("/", carRequest)
  .route("/", carJourney);

// ---------------- APP SETUP ----------------
const app = new Hono();

// ✅ APPLY CORS TO ALL ROUTES FIRST
app.use(
  "*",
  cors({
    origin: "*",
    allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
  })
);

// 🔐 Security headers
app.use("*", securityHeaders);

// 📦 Body limit
app.use("*", bodyLimit({
  maxSize: 10 * 1024 * 1024,
}));

// 🚦 Rate limiter
app.use("*", globalRateLimiter);

// 🪵 Logger
app.use("*", logger());

// 📊 Audit
app.use("*", auditMiddleware);

// ❤️ Health check
app.get("/healthcheck", (c) => new Response(null, { status: 200 }));

// 🔗 API routes
app.route("/api", api);

// ---------------- SERVER START ----------------
const port = Number(process.env.SERVER_PORT) || 3000;

console.log(`🚀 Server is running on port ${port}`);

serve({
  fetch: app.fetch,
  port,
  hostname: "0.0.0.0",
});