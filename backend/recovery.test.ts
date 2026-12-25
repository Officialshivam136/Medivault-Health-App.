import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "./db.js";

test("migrate inline uploads, recover corrupt objects and verify a repeat restore", async () => {
  if (process.env.NODE_ENV === "production" || process.env.DATABASE_URL || process.env.DOCUMENT_BUCKET)
    throw Error("Run on embedded development PostgreSQL only.");
  const db = await connect();
  const client = await db.connect();
  const directory = await mkdtemp(join(tmpdir(), "mv-recovery-"));
  const archive = join(directory, "backup");
  process.env.DOCUMENT_DIRECTORY = directory;
  process.env.DOCUMENT_KEY_HEX = randomBytes(32).toString("hex");
  try {
    const { initializeStore, readDocument } = await import("./document-store.js");
    const { migrateDocuments, backupDocuments, restoreDocuments } = await import("./document-maintenance.js");
    await initializeStore();
    await client.query("begin");
    await client.query("set local search_path to pg_temp");
    // Temporary tables shadow the real ones only for this connection.
    await client.query(`create temporary table records(
      id uuid primary key default gen_random_uuid(), content bytea, document_ref jsonb,
      filename text default 'test.png', mime text default 'image/png'
    ) on commit drop;
    create temporary table doctor_applications (like records including defaults) on commit drop;`);
    const data = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVQImWP4DwYMEAoAU7oL9W/sIDEAAAAASUVORK5CYII=", "base64");
    await client.query("insert into records(content) values ($1)", [data]);
    await client.query("insert into doctor_applications(content) values ($1)", [data]);
    assert.equal(await migrateDocuments(client), 2);
    assert.equal(await migrateDocuments(client), 0);
    const row = async () => (await client.query("select * from records")).rows[0];
    const before = await row();
    assert.equal(before.content, null);
    assert.equal(await backupDocuments(client, archive), 2);
    await writeFile(join(directory, before.document_ref.id), Buffer.from("damaged copy"));
    await assert.rejects(readDocument(before), /unavailable/);
    assert.equal(await restoreDocuments(client, archive), 1);
    const after = await row();
    assert.notEqual(after.document_ref.id, before.document_ref.id);
    assert.deepEqual((await readDocument(after)).content, data);
    assert.equal(await restoreDocuments(client, archive), 0);
    await writeFile(join(archive, "records-" + before.id), Buffer.from("truncated"));
    await assert.rejects(restoreDocuments(client, archive, true));
  } finally {
    await client.query("rollback");
    client.release();
    await db.end();
    await rm(directory, { recursive: true, force: true });
  }
});
