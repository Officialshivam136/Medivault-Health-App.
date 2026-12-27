// Test-only local fixtures. No external provider traffic or real patient data.
import { createServer } from "node:http";
import { createServer as tcp } from "node:net";
const objects = new Map();
createServer(async (req, res) => {
  const { pathname, searchParams: query } = new URL(req.url, "http://fixtures");
  res.setHeader("Content-Type", "application/xml");
  if (query.has("versioning"))
    return res.end("<VersioningConfiguration><Status>Enabled</Status></VersioningConfiguration>");
  if (query.has("publicAccessBlock"))
    return res.end(
      "<PublicAccessBlockConfiguration>" +
        ["BlockPublicAcls", "BlockPublicPolicy", "IgnorePublicAcls", "RestrictPublicBuckets"]
          .map((k) => "<" + k + ">true</" + k + ">")
          .join("") +
        "</PublicAccessBlockConfiguration>",
    );
  res.setHeader("x-amz-version-id", "v1");
  if (req.method === "PUT") {
    const parts = [];
    for await (const piece of req) parts.push(piece);
    objects.set(pathname, Buffer.concat(parts));
    return res.end();
  }
  res.end(objects.get(pathname));
}).listen(8080);
tcp((socket) => socket.once("data", () => socket.end("stream: OK\0"))).listen(3310);
