import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
export async function connect() {
  if (process.env.DATABASE_URL)
    return new pg.Pool({ connectionString: process.env.DATABASE_URL });
  if (process.env.NODE_ENV === "production")
    throw Error("DATABASE_URL required");
  mkdirSync(".local", { recursive: true });
  if (!existsSync(".local/key"))
    writeFileSync(".local/key", randomBytes(32).toString("hex"), {
      mode: 0o600,
      flag: "wx",
    });
  const password = readFileSync(".local/key", "utf8");
  const db = new EmbeddedPostgres({
    databaseDir: ".local/db",
    user: "postgres",
    password,
    port: 55432,
    persistent: true,
    initdbFlags: ["--auth=scram-sha-256"],
    onLog: () => {},
  });
  if (!existsSync(".local/db/PG_VERSION")) await db.initialise();
  const pool = new pg.Pool({
    host: "127.0.0.1",
    user: "postgres",
    password,
    database: "postgres",
    port: 55432,
  });
  try {
    await pool.query("select 1");
  } catch {
    await db.start();
  }
  return pool;
}
