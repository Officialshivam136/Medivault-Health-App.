import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { TOTP } from "otpauth";
function key() {
  const secret =
    process.env.ADMIN_MFA_KEY ||
    (process.env.NODE_ENV !== "production" &&
      readFileSync(".local/key", "utf8"));
  if (!secret || secret.length < 32) throw Error("Configure ADMIN_MFA_KEY");
  return createHash("sha256")
    .update("admin-mfa:" + secret)
    .digest();
}
export function seal(secret: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(), iv);
  return Buffer.concat([
    iv,
    cipher.update(secret),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64");
}
export function validStep(value: string, token: string) {
  const b = Buffer.from(value, "base64"),
    cipher = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
  cipher.setAuthTag(b.subarray(-16));
  const secret = Buffer.concat([
    cipher.update(b.subarray(12, -16)),
    cipher.final(),
  ]).toString();
  const timestamp = Date.now(),
    delta = new TOTP({ secret }).validate({ token, timestamp, window: 1 });
  return delta === null ? null : Math.floor(timestamp / 30000) + delta;
}
