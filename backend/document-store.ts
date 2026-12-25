import {
  S3Client, GetBucketVersioningCommand, GetPublicAccessBlockCommand,
  PutObjectCommand, GetObjectCommand,
} from "@aws-sdk/client-s3";
import { NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { scanDocument } from "./scanner.js";

const reference = z.object({
  id: z.uuid(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  store: z.enum(["local", "s3"]),
  version: z.string().min(1).optional(),
}).strict();
export type DocumentRef = z.infer<typeof reference>;
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const unavailable = () => new ServiceUnavailableException("Document unavailable. Please try again later.");
const bucket = process.env.DOCUMENT_BUCKET;
const s3 = bucket ? new S3Client({ region: process.env.AWS_REGION, maxAttempts: 2 }) : null;
const root = process.env.DOCUMENT_DIRECTORY || ".local/documents";
const objectKey = (id: string) => "medivault/" + id;
let key: Buffer;

export async function initializeStore() {
  if (process.env.DOCUMENT_KEY_HEX) {
    if (!/^[0-9a-f]{64}$/i.test(process.env.DOCUMENT_KEY_HEX)) throw Error("Invalid DOCUMENT_KEY_HEX");
    key = Buffer.from(process.env.DOCUMENT_KEY_HEX, "hex");
  } else {
    if (s3 || process.env.NODE_ENV === "production") throw Error("Configure DOCUMENT_KEY_HEX");
    await mkdir(".local", { recursive: true, mode: 0o700 });
    const file = ".local/document-key";
    try {
      key = await readFile(file);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      await mkdir(root, { recursive: true, mode: 0o700 });
      if ((await readdir(root)).length)
        throw Error("Restore the local document key before opening existing files.");
      await writeFile(file, randomBytes(32), { flag: "wx", mode: 0o600, flush: true });
      key = await readFile(file);
    }
    if (key.length !== 32) throw Error("Invalid local document key");
  }
  if (!s3) {
    if (process.env.NODE_ENV === "production") throw Error("Configure DOCUMENT_BUCKET");
    await mkdir(root, { recursive: true, mode: 0o700 });
    return;
  }
  const [version, block] = await Promise.all([
    s3.send(new GetBucketVersioningCommand({ Bucket: bucket })),
    s3.send(new GetPublicAccessBlockCommand({ Bucket: bucket })),
  ]);
  const p = block.PublicAccessBlockConfiguration;
  if (version.Status !== "Enabled" || !p?.BlockPublicAcls || !p.IgnorePublicAcls ||
      !p.BlockPublicPolicy || !p.RestrictPublicBuckets)
    throw Error("Enable S3 versioning and all four public access blocks.");
}

export async function storeDocument(bytes: Buffer): Promise<DocumentRef> {
  const id = randomUUID();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(id));
  const raw = Buffer.concat([iv, cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
  const sha256 = hash(bytes);
  try {
    if (!s3) {
      await writeFile(join(root, id), raw, { flag: "wx", mode: 0o600, flush: true });
      return { id, sha256, store: "local" };
    }
    const result = await s3.send(new PutObjectCommand({
      Bucket: bucket, Key: objectKey(id), Body: raw, IfNoneMatch: "*",
      ContentType: "application/octet-stream", ChecksumAlgorithm: "SHA256",
    }), { abortSignal: AbortSignal.timeout(15000) });
    if (!result.VersionId || result.VersionId === "null") throw unavailable();
    return { id, sha256, store: "s3", version: result.VersionId };
  } catch {
    throw unavailable();
  }
}

export async function encryptedObject(ref: DocumentRef) {
  const { id, store, version } = reference.parse(ref);
  if (store === "local") return readFile(join(root, id));
  if (!s3 || !version) throw unavailable();
  const result = await s3.send(new GetObjectCommand({
    Bucket: bucket, Key: objectKey(id), VersionId: version,
  }), { abortSignal: AbortSignal.timeout(15000) });
  if (!result.Body || !result.ContentLength || result.ContentLength > 2097152 + 28 ||
      result.VersionId !== version) throw unavailable();
  return Buffer.from(await result.Body.transformToByteArray());
}

export function verifyObject(ref: DocumentRef, raw: Buffer) {
  const { id, sha256 } = reference.parse(ref);
  if (raw.length <= 28 || raw.length > 2097152 + 28) throw unavailable();
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(id));
  decipher.setAuthTag(raw.subarray(-16));
  const content = Buffer.concat([decipher.update(raw.subarray(12, -16)), decipher.final()]);
  if (hash(content) !== sha256) throw unavailable();
  return content;
}

type FileRow = { filename: string; mime: string; content: Buffer | null; document_ref: DocumentRef | null };
export async function readDocument(file?: FileRow) {
  if (!file || (!file.document_ref && !file.content)) throw new NotFoundException();
  let content: Buffer;
  try {
    content = file.document_ref
      ? verifyObject(file.document_ref, await encryptedObject(file.document_ref))
      : file.content!;
  } catch {
    throw unavailable();
  }
  // Old inline uploads and files from development may predate scanning.
  await scanDocument(content);
  return { content, filename: file.filename, mime: file.mime };
}
