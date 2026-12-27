import { configuredProject } from "./push.js";

export function validateProductionConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV !== "production") return;
  configuredProject(env);
  const required = [
    "DATABASE_URL",
    "PUBLIC_WEB_ORIGIN",
    "GMAIL_SMTP_USER",
    "GMAIL_SMTP_APP_PASSWORD",
    "ADMIN_MFA_KEY",
    "DOCUMENT_KEY_HEX",
    "DOCUMENT_BUCKET",
    "AWS_REGION",
    "CLAMD_HOST",
  ] as const;
  const missing = required.filter((key) => !env[key]?.trim());
  if (missing.length) throw Error(`Missing production configuration: ${missing.join(", ")}`);
  const origin = URL.parse(env.PUBLIC_WEB_ORIGIN!);
  if (!origin || origin.protocol !== "https:" || origin.origin !== env.PUBLIC_WEB_ORIGIN)
    throw Error("PUBLIC_WEB_ORIGIN must be a canonical HTTPS origin without a path.");
  if (env.TRUST_PROXY_HOPS && !["0", "1"].includes(env.TRUST_PROXY_HOPS))
    throw Error("TRUST_PROXY_HOPS expects 0 or 1.");
  validateDatabase(env.DATABASE_URL!);
  if (env.ADMIN_MFA_KEY!.length < 32) throw Error("ADMIN_MFA_KEY must have at least 32 characters.");
  if (!/^[a-f0-9]{64}$/i.test(env.DOCUMENT_KEY_HEX!))
    throw Error("DOCUMENT_KEY_HEX must be a 32-byte hexadecimal key.");
  const port = Number(env.CLAMD_PORT || 3310);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid CLAMD_PORT");
  if (env.PAYMENT_MODE === "mock" || env.IRP_MODE === "mock")
    throw Error("Mock payment and IRP modes are unavailable in production.");
  const razorpay = ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"] as const;
  if (razorpay.some((key) => env[key]) && razorpay.some((key) => !env[key]?.trim()))
    throw Error("Configure all Razorpay credentials together.");
  if (env.RAZORPAY_KEY_ID && !env.RAZORPAY_KEY_ID.startsWith("rzp_live_"))
    throw Error("Razorpay production requires a live key.");
  if (env.IRP_MODE && !["sandbox", "production"].includes(env.IRP_MODE))
    throw Error("IRP_MODE must be sandbox or production.");
  if (env.IRP_MODE && (!env.IRP_CLEARTAX_TOKEN?.trim() || !env.IRP_SIGNING_PUBLIC_KEY?.trim()))
    throw Error("IRP token and signing public key are required when IRP is enabled.");
}

export function validateDatabase(value: string) {
  const db = URL.parse(value);
  if (
    !db ||
    !["postgres:", "postgresql:"].includes(db.protocol) ||
    !db.hostname ||
    db.searchParams.getAll("sslmode").length !== 1 ||
    db.searchParams.get("sslmode") !== "verify-full" ||
    [...db.searchParams.keys()].some((key) => !["sslmode", "sslrootcert", "application_name"].includes(key))
  )
    throw Error("DATABASE_URL requires PostgreSQL with sslmode=verify-full.");
}
