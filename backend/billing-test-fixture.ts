import { connect } from "./db.js";
import { runBilling } from "./billing.js";
import { z } from "zod";
if (
  process.env.PAYMENT_MODE !== "mock" ||
  process.env.NODE_ENV === "production"
)
  throw Error("Local billing fixture only.");
const db = await connect();
try {
  const updated = await db.query(
    "update clinic_subscriptions s set ends_on=greatest(starts_on+1,(now() at time zone 'UTC')::date+1) where id=$1 and exists(select 1 from subscription_invoices i where i.subscription_id=s.id and i.kind='Initial' and i.payment_id like 'mock_%') returning ends_on::text",
    [z.uuid().parse(process.argv[2])],
  );
  if (!updated.rowCount) throw Error("Synthetic paid subscription unavailable");
  await runBilling(db);
  await runBilling(db);
  console.log(updated.rows[0].ends_on);
} finally {
  await db.end();
}
