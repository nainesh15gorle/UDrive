import type { Context, Next } from "hono";

/**
 * Security headers middleware.
 * Adds industry-standard HTTP security headers to every response.
 */
export async function securityHeaders(c: Context, next: Next) {
  await next();

  // Prevent MIME-type sniffing attacks
  c.header("X-Content-Type-Options", "nosniff");

  // Block clickjacking via iframes
  c.header("X-Frame-Options", "DENY");

  // Legacy XSS filter (still supported by some browsers)
  c.header("X-XSS-Protection", "1; mode=block");

  // Control referrer information sent with requests
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");

  // Restrict browser features
  c.header(
    "Permissions-Policy",
    "geolocation=(), microphone=(), camera=(), payment=()"
  );

  // Content Security Policy — tightened for an API backend
  c.header(
    "Content-Security-Policy",
    [
      "default-src 'none'",
      "img-src 'self' https://*.amazonaws.com data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
    ].join("; ")
  );

  // Force HTTPS for 1 year in production (do not set in dev — breaks localhost)
  if (process.env.NODE_ENV === "production") {
    c.header(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains; preload"
    );
  }

  // Remove server identity from responses
  c.header("X-Powered-By", "");
  c.res.headers.delete("X-Powered-By");
}
