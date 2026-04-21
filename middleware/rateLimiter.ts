import type { Context, Next } from "hono";

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const store = new Map<string, RateLimitEntry>();

// Clean up expired entries every 5 minutes to prevent memory leaks
setInterval(
  () => {
    const now = Date.now();
    for (const [key, entry] of store.entries()) {
      if (entry.resetAt < now) {
        store.delete(key);
      }
    }
  },
  5 * 60 * 1000
);

function getClientIp(c: Context): string {
  return (
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ??
    c.req.header("x-real-ip") ??
    "unknown"
  );
}

export function createRateLimiter(options: {
  windowMs: number;
  max: number;
  keyFn?: (c: Context) => string;
  message?: string;
}) {
  return async (c: Context, next: Next) => {
    const ip = getClientIp(c);
    const key = options.keyFn
      ? options.keyFn(c)
      : `global:${c.req.path}:${ip}`;
    const now = Date.now();

    const entry = store.get(key);

    if (!entry || entry.resetAt < now) {
      store.set(key, { count: 1, resetAt: now + options.windowMs });
      c.header("X-RateLimit-Limit", String(options.max));
      c.header("X-RateLimit-Remaining", String(options.max - 1));
      return next();
    }

    if (entry.count >= options.max) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      c.header("Retry-After", String(retryAfter));
      c.header("X-RateLimit-Limit", String(options.max));
      c.header("X-RateLimit-Remaining", "0");
      return c.json(
        {
          error:
            options.message ?? "Too many requests. Please try again later.",
          data: null,
        },
        429
      );
    }

    entry.count++;
    c.header("X-RateLimit-Limit", String(options.max));
    c.header("X-RateLimit-Remaining", String(options.max - entry.count));
    return next();
  };
}

/** 10 attempts per 15 minutes per IP — brute force protection on login */
export const loginRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyFn: (c) => `login:${getClientIp(c)}`,
  message: "Too many login attempts. Please try again in 15 minutes.",
});

/** 3 OTP requests per 10 minutes per IP */
export const otpRateLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 3,
  keyFn: (c) => `otp:${getClientIp(c)}`,
  message: "Too many OTP requests. Please wait 10 minutes before requesting again.",
});

/** 100 requests per minute per IP — global API protection */
export const globalRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 100,
  keyFn: (c) => `global:${getClientIp(c)}`,
});
