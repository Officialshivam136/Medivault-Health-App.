import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import type { Pool } from "pg";

async function plan() {
  const dir = new URL("./migrations/", import.meta.url);
  const files = (await readdir(dir)).filter((name) => name.endsWith(".sql")).sort();
  // schema.sql is the frozen, idempotent upgrade from pre-migration installations.
  return Promise.all(
    ["schema.sql", ...files].map(async (file, index) => {
      if (index && (!/^\d{3}_[a-z0-9_]+\.sql$/.test(file) || Number(file.slice(0, 3)) !== index + 1))
        throw Error("Unexpected migration sequence at " + file);
      const sql = (await readFile(new URL(file, index ? dir : import.meta.url), "utf8")).replaceAll(
        "\r\n",
        "\n",
      );
      return { file, sql, hash: createHash("sha256").update(sql).digest("hex") };
    }),
  );
}

export async function migrate(db: Pool, checkOnly = false) {
  const migrations = await plan();
  const c = await db.connect();
  try {
    await c.query(checkOnly ? "begin read only" : "begin");
    await c.query("set local lock_timeout='20s'");
    await c.query("select pg_advisory_xact_lock(213041, 12)");
    if (!checkOnly)
      await c.query(`create table if not exists schema_migrations (
      version integer primary key, filename text not null, checksum text not null,
      applied_at timestamptz not null default now())`);
    const history = await c.query(
      "select version, filename, checksum from schema_migrations order by version",
    );
    for (const [index, row] of history.rows.entries()) {
      const item = migrations[index];
      if (!item || row.version !== index + 1 || row.filename !== item.file || row.checksum !== item.hash)
        throw Error("Unexpected or modified migration at version " + (index + 1));
    }
    const pending = migrations.slice(history.rows.length);
    if (checkOnly && pending.length) throw Error("Pending migrations. Run db:migrate before rollout.");
    for (const [i, item] of pending.entries()) {
      await c.query(item.sql);
      await c.query("insert into schema_migrations(version,filename,checksum) values($1,$2,$3)", [
        history.rows.length + i + 1,
        item.file,
        item.hash,
      ]);
    }
    await c.query("commit");
    return pending.length;
  } catch (error) {
    await c.query("rollback");
    throw error;
  } finally {
    c.release();
  }
}
