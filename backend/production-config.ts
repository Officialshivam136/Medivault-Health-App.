export function validateProductionConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV !== "production") return;
  const required = [
    "DATABASE_URL",
    "GMAIL_SMTP_USER",
    "GMAIL_SMTP_APP_PASSWORD",
    "ADMIN_MFA_KEY",
  ] as const;
  const missing = required.filter((key) => !env[key]?.trim());
  if (missing.length) throw Error(`Missing production configuration: ${missing.join(", ")}`);
  if (env.ADMIN_MFA_KEY!.length < 32)
    throw Error("ADMIN_MFA_KEY must have at least 32 characters.");
  if (env.PAYMENT_MODE === "mock" || env.IRP_MODE === "mock")
    throw Error("Mock payment and IRP modes are unavailable in production.");
  const razorpay = ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"] as const;
  if (razorpay.some((key) => env[key]) && razorpay.some((key) => !env[key]?.trim()))
    throw Error("Configure all Razorpay credentials together.");
  if (env.IRP_MODE && !["sandbox", "production"].includes(env.IRP_MODE))
    throw Error("IRP_MODE must be sandbox or production.");
  if (env.IRP_MODE && (!env.IRP_CLEARTAX_TOKEN?.trim() || !env.IRP_SIGNING_PUBLIC_KEY?.trim()))
    throw Error("IRP token and signing public key are required when IRP is enabled.");
}
