import { BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";

const unavailable = () => new ServiceUnavailableException("Document scanning unavailable. Try again later.");
const rejected = () => new BadRequestException("Document rejected by the malware scanner.");

async function scanStream(bytes: Buffer, host: string, port: number) {
  return new Promise<void>((resolve, reject) => {
    const socket = createConnection({ host, port });
    const timer = setTimeout(() => socket.destroy(new Error("Scanner timed out")), 15000);
    let reply = "";
    socket.once("connect", () => {
      const size = Buffer.alloc(4);
      size.writeUInt32BE(bytes.length);
      socket.write(Buffer.concat([Buffer.from("zINSTREAM\0"), size, bytes, Buffer.alloc(4)]));
    });
    socket.on("data", (part) => {
      reply += part.toString("utf8");
      if (reply.length > 1024) socket.destroy(new Error("Invalid scan response"));
      else if (reply.includes("\0")) {
        if (reply === "stream: OK\0") resolve();
        else reject(reply.endsWith(" FOUND\0") ? rejected() : unavailable());
        socket.destroy();
      }
    });
    socket.once("error", () => reject(unavailable()));
    socket.once("close", () => {
      clearTimeout(timer);
      reject(unavailable());
    });
  });
}

async function scanLocal(bytes: Buffer, executable: string) {
  const folder = ".local/scan";
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const file = join(process.cwd(), folder, randomUUID());
  try {
    await writeFile(file, bytes, { flag: "wx", mode: 0o600 });
    const { stdout } = await promisify(execFile)(executable,
      ["-Scan", "-ScanType", "3", "-File", file], { timeout: 30000, windowsHide: true });
    if (!stdout.includes("found no threats.") || !(await readFile(file)).equals(bytes))
      throw rejected();
  } catch (e) {
    if (e instanceof BadRequestException || (e as { code: unknown }).code === 2) throw rejected();
    throw unavailable();
  } finally {
    await unlink(file).catch((e) => { if (e.code !== "ENOENT") throw unavailable(); });
  }
}

export async function scanDocument(bytes: Buffer) {
  if (process.env.CLAMD_HOST)
    return scanStream(bytes, process.env.CLAMD_HOST, Number(process.env.CLAMD_PORT || 3310));
  if (process.env.NODE_ENV === "production") throw unavailable();
  if (process.env.DEFENDER_CLI) return scanLocal(bytes, process.env.DEFENDER_CLI);
}
