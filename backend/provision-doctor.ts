import { randomBytes, scryptSync } from "node:crypto";
import { connect } from "./db.js";
const {
  DOCTOR_NAME: name,
  DOCTOR_PHONE: phone,
  DOCTOR_PASSWORD: password,
  DOCTOR_CLINIC: clinic,
} = process.env;
if (
  !name ||
  !clinic ||
  !phone ||
  !/^\+?[0-9]{10,15}$/.test(phone) ||
  !password ||
  password.length < 10 ||
  password.length > 128
)
  throw Error(
    "Set DOCTOR_NAME, DOCTOR_PHONE, DOCTOR_PASSWORD and DOCTOR_CLINIC after verifying the clinician.",
  );
const db = await connect();
try {
  const salt = randomBytes(16).toString("hex");
  await db.query(
    "insert into accounts(name,phone,password,role,verified,clinic,registration_number) values($1,$2,$3,'doctor',true,$4,$5)",
    [
      name,
      phone,
      salt + ":" + scryptSync(password, salt, 64).toString("hex"),
      clinic,
      process.env.DOCTOR_REGISTRATION_NUMBER?.trim() || null,
    ],
  );
  console.log("Clinician provisioned.");
} finally {
  await db.end();
}
