import { connect } from "./db.js";
const phone = process.env.DOCTOR_PHONE,
  registration = process.env.DOCTOR_REGISTRATION_NUMBER?.trim();
if (!phone || !registration)
  throw Error(
    "Supply DOCTOR_PHONE and the verified DOCTOR_REGISTRATION_NUMBER.",
  );
const db = await connect();
try {
  const result = await db.query(
    "update accounts set registration_number=$2 where phone=$1 and role='doctor' and verified and registration_number is null returning id",
    [phone, registration],
  );
  if (!result.rowCount)
    throw Error(
      "No verified clinician with missing registration details matched.",
    );
  console.log("Registration details saved.");
} finally {
  await db.end();
}
