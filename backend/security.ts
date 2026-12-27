import { createHmac, randomUUID } from "node:crypto";
import { HttpException } from "@nestjs/common";
import type { Request, Response } from "express";
import type { Pool } from "pg";

export function allowedRequest(r: Request, origin = process.env.PUBLIC_WEB_ORIGIN) {
  if (["GET", "HEAD", "OPTIONS"].includes(r.method)) return true;
  // Browser clients must stay on the configured origin. Native apps and signed
  // webhook senders have no browser cookies or Origin.
  if (r.headers["sec-fetch-site"] === "cross-site") return false;
  if (!origin) return process.env.NODE_ENV !== "production";
  if (r.headers.origin !== undefined) return r.headers.origin === origin;
  if (r.headers.referer) {
    try {
      return new URL(r.headers.referer).origin === origin;
    } catch {
      return false;
    }
  }
  return !r.headers["sec-fetch-site"] && (!r.headers.cookie || process.env.NODE_ENV !== "production");
}

export function protect(r: Request, res: Response, next: () => void) {
  const id = randomUUID(),
    started = performance.now();
  res.setHeader("X-Request-Id", id);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (process.env.NODE_ENV === "production") res.setHeader("Strict-Transport-Security", "max-age=31536000");
  res.once("finish", () => {
    // Express route templates only. Exclude tokens, query strings, IDs and patient data.
    const route = typeof r.route?.path === "string" ? r.route.path : "unmatched";
    if (res.statusCode < 400 && route.startsWith("/api/v1/health")) return;
    console.log(
      JSON.stringify({
        event: "http",
        id,
        method: r.method,
        route,
        status: res.statusCode,
        duration_ms: Math.round(performance.now() - started),
      }),
    );
  });
  if (!allowedRequest(r)) return res.status(403).json({ message: "Untrusted origin" });
  if (r.method === "POST" && !r.is("application/json"))
    return res.status(415).json({ message: "JSON required" });
  next();
}

// One atomic window shared by all application replicas. The edge must replace forwarded IPs.
export async function limit(db: Pool, ip: string, max = 20) {
  const fingerprint = createHmac("sha256", process.env.ADMIN_MFA_KEY || "development")
    .update("rate-limit:" + ip)
    .digest("hex");
  const result = await db.query(
    `insert into request_windows(fingerprint,requests,expires)
    values($1,1,now()+interval '1 minute') on conflict(fingerprint) do update set
    requests=case when request_windows.expires<=now() then 1 else request_windows.requests+1 end,
    expires=case when request_windows.expires<=now() then excluded.expires else request_windows.expires end
    returning requests`,
    [fingerprint],
  );
  if (result.rows[0].requests > max) throw new HttpException("Try again in a minute", 429);
}

export async function cleanup(db: Pool) {
  await db.query("delete from request_windows where expires<=now()");
  await db.query("delete from sessions where expires<=now()");
  await db.query("delete from email_verifications where expires<=now()");
  await db.query("delete from auth_login_attempts where last_attempt<now()-interval '1 day'");
}

export async function failedLogin(db: Pool, phone: string) {
  await db.query(
    `insert into auth_login_attempts(phone,failures,blocked_until) values($1,1,null)
    on conflict(phone) do update set last_attempt=now(),
    failures=case when auth_login_attempts.blocked_until<=now() or auth_login_attempts.last_attempt<now()-interval '15 minutes'
      then 1 else auth_login_attempts.failures+1 end,
    blocked_until=case when auth_login_attempts.blocked_until<=now() or auth_login_attempts.last_attempt<now()-interval '15 minutes'
      then null when auth_login_attempts.failures>=9 then now()+interval '5 minutes' else null end`,
    [phone],
  );
}
