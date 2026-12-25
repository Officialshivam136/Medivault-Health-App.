import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { scanDocument } from "./scanner.js";

test("private files reject changed content, mismatched references and missing objects", async () => {
  const directory = await mkdtemp(join(tmpdir(), "mv-documents-"));
  process.env.NODE_ENV = "test";
  process.env.DOCUMENT_DIRECTORY = directory;
  process.env.DOCUMENT_KEY_HEX = randomBytes(32).toString("hex");
  delete process.env.DOCUMENT_BUCKET;
  delete process.env.CLAMD_HOST;
  delete process.env.DEFENDER_CLI;
  try {
    const storage = await import("./document-store.js");
    await storage.initializeStore();
    const content = Buffer.from("synthetic document for a test patient");
    const ref = await storage.storeDocument(content);
    const raw = await storage.encryptedObject(ref);
    assert.equal(raw.includes(content), false);
    const row = { document_ref: ref, filename: "test.pdf", mime: "application/pdf", content: null };
    assert.deepEqual((await storage.readDocument(row)).content, content);
    assert.throws(() => storage.verifyObject({ ...ref, sha256: "0".repeat(64) }, raw));
    assert.throws(() => storage.verifyObject({ ...ref, id: crypto.randomUUID() }, raw));
    await assert.rejects(() => storage.encryptedObject({ ...ref, id: "../another-file" }));
    raw[14] ^= 1;
    await writeFile(join(directory, ref.id), raw);
    await assert.rejects(storage.readDocument(row), /unavailable/);
    await assert.rejects(storage.readDocument({ ...row, document_ref: { ...ref, id: crypto.randomUUID() } }), /unavailable/);
    assert.deepEqual((await storage.readDocument({ ...row, document_ref: null, content })).content, content);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("ClamAV stream handles split replies and fails closed on detections, errors or disconnect", async () => {
  const sample = Buffer.from("synthetic attachment");
  const outcomes = ["stream: OK", "stream: Test.Signature FOUND", "stream: ERROR", ""];
  const server = createServer((socket) => {
    let frame = Buffer.alloc(0);
    socket.on("data", (data) => {
      frame = Buffer.concat([frame, Buffer.from(data)]);
      if (frame.length < sample.length + 18) return;
      assert.equal(frame.subarray(0, 10).toString(), "zINSTREAM\0");
      assert.equal(frame.readUInt32BE(10), sample.length);
      assert.deepEqual(frame.subarray(14, -4), sample);
      assert.equal(frame.readUInt32BE(frame.length - 4), 0);
      const reply = outcomes.shift();
      if (!reply) return socket.end();
      socket.write(reply.slice(0, 4));
      socket.end(reply.slice(4) + "\0");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  process.env.CLAMD_HOST = "127.0.0.1";
  process.env.CLAMD_PORT = String(address.port);
  try {
    await scanDocument(sample);
    await assert.rejects(scanDocument(sample), /rejected/);
    await assert.rejects(scanDocument(sample), /unavailable/);
    await assert.rejects(scanDocument(sample), /unavailable/);
  } finally {
    server.close();
  }
  await assert.rejects(scanDocument(sample), /unavailable/);
});
