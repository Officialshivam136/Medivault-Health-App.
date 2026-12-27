import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { Pool } from "pg";
import { connect } from "./db.js";
import { migrate } from "./migrations.js";
import { failedLogin, cleanup, limit } from "./security.js";

test("migrations serialize, resist drift and share throttling across clients", async () => {
  if (process.env.DATABASE_URL || process.env.NODE_ENV === "production")
    throw Error("Embedded test cluster only");
  const admin = await connect();
  const name = "verify_" + randomBytes(10).toString("hex");
  await admin.query("create schema " + name);
  const db = new Pool({
    ...admin.options,
    password: admin.options.password,
    options: "-c search_path=" + name,
  });
  try {
    const counts = await Promise.all([migrate(db), migrate(db)]);
    assert.deepEqual(counts.sort(), [0, 2]);
    await migrate(db, true);
    // Keep the concurrency assertion in one window even across a laptop sleep.
    await limit(db, "test");
    await db.query("update request_windows set requests=0, expires='infinity'");
    const results = await Promise.allSettled(Array.from({ length: 24 }, () => limit(db, "test")));
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 20);
    assert.equal(results.filter((r) => r.status === "rejected" && r.reason.getStatus() === 429).length, 4);
    await db.query("update request_windows set expires=now()-interval '1 hour'");
    await limit(db, "test");
    assert.equal((await db.query("select requests from request_windows")).rows[0].requests, 1);
    await db.query("update request_windows set expires=now()-interval '1 hour'");
    await cleanup(db);
    assert.equal((await db.query("select * from request_windows")).rowCount, 0);
    for (let i = 0; i < 10; i++) await failedLogin(db, "123");
    assert.equal((await db.query("select 1 from auth_login_attempts where blocked_until>now()")).rowCount, 1);
    await db.query("update schema_migrations set checksum='changed' where version=1");
    await assert.rejects(migrate(db, true), /modified migration/);
    await assert.rejects(migrate(db), /modified migration/);
  } finally {
    await db.end();
    await admin.query("drop schema " + name + " cascade");
    await admin.end();
  }
});
