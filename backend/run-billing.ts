import { runBilling } from "./billing.js";
import { connect } from "./db.js";
const db = await connect();
try {
  await runBilling(db);
} finally {
  await db.end();
}
