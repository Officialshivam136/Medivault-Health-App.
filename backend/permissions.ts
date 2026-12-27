// Run only as the migration owner on a dedicated MediVault database.
import { connect } from "./db.js";
import { migrate } from "./migrations.js";

if (process.env.NODE_ENV !== "production" || !process.env.DATABASE_URL)
  throw Error("Use the migration environment");
const db = await connect();
try {
  await migrate(db, true);
  await db.query(`begin;
    revoke create on schema public from public;
    grant usage on schema public to mv_runtime, mv_backup;
    grant select on all tables in schema public to mv_backup;
    grant select on all sequences in schema public to mv_backup;
    grant select,insert,update,delete on all tables in schema public to mv_runtime;
    grant usage,select on all sequences in schema public to mv_runtime;
    revoke insert,update,delete on schema_migrations from mv_runtime;
    revoke update,delete on audit,record_amendments from mv_runtime;
    commit;`);
  console.log("Runtime and backup grants applied.");
} finally {
  await db.end();
}
