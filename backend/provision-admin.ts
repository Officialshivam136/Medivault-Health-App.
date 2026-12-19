import { connect } from "./db.js";
import { randomBytes, scryptSync } from "node:crypto";
import { seal } from "./admin-mfa.js";
import { z } from "zod";
const env = z
  .object({
    ADMIN_NAME: z.string().trim().min(1),
    ADMIN_PHONE: z.string().regex(/^\+?[0-9]{10,15}$/),
    ADMIN_PASSWORD: z.string().min(12).max(128),
    ADMIN_TOTP_SECRET: z.string().regex(/^[A-Z2-7]{32}$/),
  })
  .parse(process.env);
const db = await connect();
try {
  const salt = randomBytes(16).toString("hex");
  await db.query(
    "insert into accounts(name,phone,password,role,mfa_secret) values($1,$2,$3,'admin',$4)",
    [
      env.ADMIN_NAME,
      env.ADMIN_PHONE,
      salt + ":" + scryptSync(env.ADMIN_PASSWORD, salt, 64).toString("hex"),
      seal(env.ADMIN_TOTP_SECRET),
    ],
  );
  console.log("Review administrator provisioned.");
} finally {
  await db.end();
}
