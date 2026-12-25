import { connect } from "./db.js";
import { initializeStore } from "./document-store.js";
import { backupDocuments, migrateDocuments, restoreDocuments } from "./document-maintenance.js";
import { validateProductionConfig } from "./production-config.js";

const [action, folder] = process.argv.slice(2);
if (!["migrate", "backup", "verify", "restore"].includes(action) || !folder)
  throw Error("Use migrate <new backup directory>, backup <new directory>, verify <directory>, or restore <directory>.");
validateProductionConfig();
await initializeStore();
const db = await connect();
async function migrateWithBackup() {
  const client = await db.connect();
  try {
    await client.query("begin isolation level repeatable read");
    const migrated = await migrateDocuments(client);
    await backupDocuments(client, folder);
    await client.query("commit");
    return migrated;
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
}
try {
  const count = action === "migrate"
    ? await migrateWithBackup()
    : action === "backup"
      ? await backupDocuments(db, folder)
      : await restoreDocuments(db, folder, action === "verify");
  console.log(`Document ${action} completed for ${count} object(s).`);
} finally {
  await db.end();
}
