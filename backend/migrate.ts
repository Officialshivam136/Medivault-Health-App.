import { connect } from "./db.js";
import { migrate } from "./migrations.js";

const db = await connect();
try {
  const applied = await migrate(db, process.argv.includes("--check"));
  console.log(JSON.stringify({ event: "schema_ready", applied }));
} finally {
  await db.end();
}
