import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import {
  type DocumentRef, encryptedObject, readDocument, storeDocument, verifyObject,
} from "./document-store.js";
import { scanDocument } from "./scanner.js";

const sources = ["records", "doctor_applications"] as const;
type Source = typeof sources[number];
type Database = Pool | PoolClient;
type Entry = { source: Source; id: string; ref: DocumentRef };

async function entries(db: Database): Promise<Entry[]> {
  const result: Entry[] = [];
  for (const source of sources) {
    const { rows } = await db.query(
      "select id,document_ref from " + source + " where document_ref is not null order by id",
    );
    for (const row of rows) result.push({ source, id: row.id, ref: row.document_ref });
  }
  return result;
}

// Generate paths only from live database references, never from a backup manifest.
function filePath(folder: string, entry: Entry) {
  return join(folder, entry.source + "-" + z.uuid().parse(entry.id));
}

async function recover(folder: string, entry: Entry) {
  const archived = await readFile(filePath(folder, entry));
  // The original object ID authenticates the ciphertext even after a restore assigned a fresh ID.
  const id = z.uuid().parse(archived.subarray(0, 36).toString("ascii"));
  return verifyObject({ ...entry.ref, id }, archived.subarray(36));
}

export async function backupDocuments(db: Database, folder: string) {
  await mkdir(folder, { mode: 0o700 });
  const list = await entries(db);
  for (const entry of list) {
    const { ref } = entry;
    const raw = await encryptedObject(ref);
    verifyObject(ref, raw);
    const path = filePath(folder, entry);
    await writeFile(path, Buffer.concat([Buffer.from(ref.id), raw]), { mode: 0o600, flag: "wx", flush: true });
    await recover(folder, entry);
  }
  return list.length;
}

async function replace(db: Database, source: Source, id: string, prior: DocumentRef | null, content: Buffer) {
  const ref = await storeDocument(content);
  if (!verifyObject(ref, await encryptedObject(ref)).equals(content))
    throw Error("Stored bytes failed verification.");
  const updated = await db.query(
    "update " + source + " set document_ref=$2,content=null where id=$1 " +
      "and document_ref is not distinct from $3::jsonb and (content is not null or document_ref is not null)",
    [id, ref, prior],
  );
  if (!updated.rowCount) throw Error("Document changed during maintenance.");
}

export async function restoreDocuments(db: Database, folder: string, verifyOnly = false) {
  const list = await entries(db);
  for (const entry of list) await recover(folder, entry);
  if (verifyOnly) return list.length;
  let restored = 0;
  for (const entry of list) {
    const { source, id, ref } = entry;
    try {
      verifyObject(ref, await encryptedObject(ref));
      continue;
    } catch {
      const bytes = await recover(folder, entry);
      await scanDocument(bytes);
      await replace(db, source, id, ref, bytes);
      restored++;
    }
  }
  return restored;
}

export async function migrateDocuments(db: Database) {
  let count = 0;
  for (const source of sources) {
    const { rows } = await db.query("select id from " + source + " where content is not null");
    for (const { id } of rows) {
      const q = await db.query(
        "select filename,mime,content,document_ref from " + source +
          " where id=$1 and content is not null and document_ref is null", [id],
      );
      if (!q.rowCount) continue;
      const { content } = await readDocument(q.rows[0]);
      await replace(db, source, id, null, content);
      count++;
    }
  }
  return count;
}
