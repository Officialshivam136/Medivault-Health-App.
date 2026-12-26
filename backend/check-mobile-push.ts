// Read-only probe for the desktop Flutter integration fixture. No test HTTP
// endpoints or database credentials are exposed to the mobile application.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { connect } from "./db.js";

const [fid, expected] = process.argv.slice(2);
if (process.env.NODE_ENV === "production" || process.env.DATABASE_URL ||
    !/^test-mobile-81\d{8}-rotated$/.test(fid)) throw Error("Local test devices only");
const db = await connect();
try {
  const deliveries = () => db.query(
    `select n.kind from push_devices d
     left join push_deliveries j on j.device=d.id and j.state='simulated'
     left join notifications n on n.id=j.notification and n.recipient=d.patient
     where d.project='medivault-local-test' and d.token=$1`, [fid]);
  if (expected === "removed") {
    assert.equal((await deliveries()).rowCount, 0, "Device still registered");
  } else {
    assert.equal(expected, "delivered");
    const pending = new Set(["Appointment booked", "Appointment rescheduled", "Appointment cancelled",
      "Follow-up reminder", "Access requested"]);
    for (let attempt = 0; attempt < 20 && pending.size; attempt++) {
      if (attempt) await delay(250);
      for (const row of (await deliveries()).rows) pending.delete(row.kind);
    }
    assert.deepEqual([...pending], [], "Missing simulated deliveries");
  }
} finally { await db.end(); }
