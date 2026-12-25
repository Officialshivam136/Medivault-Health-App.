import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";

// Exercise the actual AWS client against a local fixture without sending data to AWS.
test("S3 checks bucket privacy, pins versions and never stores plaintext", async () => {
  let privateAccess = false, versioned = false, body: Buffer | undefined;
  let pinned = "";
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost");
    const xml = (name: string, data: string) => {
      res.setHeader("content-type", "application/xml");
      res.end("<" + name + ">" + data + "</" + name + ">");
    };
    if (url.searchParams.has("versioning"))
      return xml("VersioningConfiguration", "<Status>" + (versioned ? "Enabled" : "Suspended") + "</Status>");
    if (url.searchParams.has("publicAccessBlock"))
      return xml("PublicAccessBlockConfiguration",
        ["BlockPublicAcls", "BlockPublicPolicy", "IgnorePublicAcls", "RestrictPublicBuckets"]
          .map(k => "<" + k + ">" + privateAccess + "</" + k + ">").join(""));
    res.setHeader("x-amz-version-id", "v1");
    if (req.method === "PUT") {
      const parts = [];
      for await (const data of req) parts.push(data);
      body = Buffer.concat(parts);
      return res.end();
    }
    pinned = url.searchParams.get("versionId") ?? "";
    res.end(body);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  Object.assign(process.env, {
    NODE_ENV: "test", DOCUMENT_BUCKET: "synthetic-vault", AWS_REGION: "ap-south-1",
    DOCUMENT_KEY_HEX: randomBytes(32).toString("hex"),
    AWS_ENDPOINT_URL_S3: "http://127.0.0.1:" + address.port,
    AWS_ACCESS_KEY_ID: "synthetic", AWS_SECRET_ACCESS_KEY: "synthetic",
    AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: "false",
  });
  try {
    const store = await import("./document-store.js");
    await assert.rejects(store.initializeStore(), /versioning/);
    versioned = true;
    await assert.rejects(store.initializeStore(), /public access/);
    privateAccess = true;
    await store.initializeStore();
    const data = Buffer.from("synthetic evidence");
    const ref = await store.storeDocument(data);
    assert.equal(ref.version, "v1");
    assert.equal(body?.includes(data), false);
    const raw = await store.encryptedObject(ref);
    assert.equal(pinned, "v1");
    assert.deepEqual(store.verifyObject(ref, raw), data);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
