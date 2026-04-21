import type { Context, Next } from "hono";

export type AuditEventType =
  | "LOGIN_SUCCESS"
  | "LOGIN_FAILURE"
  | "LOGIN_BLOCKED"
  | "REGISTER"
  | "OTP_REQUESTED"
  | "OTP_EXPIRED"
  | "OTP_INVALID"
  | "PASSWORD_RESET"
  | "ACCOUNT_LOCKED"
  | "ADMIN_CREATED"
  | "ADMIN_DELETED"
  | "ADMIN_UPDATED"
  | "USER_UPDATED"
  | "AADHAAR_VERIFIED"
  | "CAR_CREATED"
  | "CAR_DELETED"
  | "CAR_BOOKING_CREATED"
  | "CAR_BOOKING_UPDATED"
  | "CAR_JOURNEY_STARTED"
  | "CAR_JOURNEY_ENDED"
  | "PAYMENT_MARKED"
  | "UNAUTHORIZED_ACCESS"
  | "FILE_UPLOAD"
  | "FILE_DELETED";

export interface AuditEvent {
  event: AuditEventType;
  ip: string;
  userId?: string;
  userEmail?: string;
  userRole?: string;
  targetId?: string;
  details?: string;
}

function getClientIp(c: Context): string {
  return (
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ??
    c.req.header("x-real-ip") ??
    "unknown"
  );
}

/**
 * Emit a structured audit log entry.
 * In production this should be sent to a dedicated log aggregator.
 */
export function audit(event: AuditEvent): void {
  const entry = {
    timestamp: new Date().toISOString(),
    ...event,
  };
  // Structured JSON — easy to ingest into ELK, Loki, CloudWatch, etc.
  console.log(`[AUDIT] ${JSON.stringify(entry)}`);
}

/**
 * Middleware that automatically logs all state-changing API calls.
 * Attach early in the middleware chain so JWT payloads are available.
 */
export async function auditMiddleware(c: Context, next: Next): Promise<void> {
  const ip = getClientIp(c);
  const method = c.req.method;
  const path = c.req.path;

  await next();

  // Only log mutations, not reads
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    const payload = c.get("jwtPayload") as
      | { id?: string; email?: string; role?: string }
      | undefined;

    console.log(
      `[API] ${method} ${path} — status=${c.res.status} ip=${ip} user=${payload?.email ?? "anonymous"}`
    );
  }
}

/** Helper: get client IP from context (re-exported for route handlers) */
export { getClientIp };
