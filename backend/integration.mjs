import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import EmbeddedPostgres from "embedded-postgres";
import { gracefulExit } from "exit-hook";

// A fresh cluster and document directory for every run. Never inherit provider settings.
// Chromium creates a Unix socket below TMPDIR. A nested Actions checkout
// can exceed the socket path limit. Keep Windows test data on the project drive.
const root = process.platform === "win32" ? resolve("backend/.local") : resolve(tmpdir());
await mkdir(root, { recursive: true });
const dir = await mkdtemp(join(root, "verification-"));
const secret = () => randomBytes(32).toString("hex");
const mobile = process.argv.includes("--mobile");
const api = mobile ? "http://127.0.0.1:43197" : "http://127.0.0.1:43198",
  web = "http://127.0.0.1:3098";
const host = Object.fromEntries(
  Object.entries(process.env).filter(([name]) =>
    /^(path|home|userprofile|appdata|localappdata|systemroot|windir|comspec|temp|tmp|pathext|lang|CI|PLAYWRIGHT_CHANNEL|PLAYWRIGHT_BROWSERS_PATH)$/i.test(
      name,
    ),
  ),
);
Object.assign(host, { TEMP: dir, TMP: dir, TMPDIR: dir });
const env = {
  ...host,
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: mobile ? "43197" : "43198",
  MV_MOBILE_TEST: mobile ? "1" : "",
  MV_TEST_PORT: "3098",
  MV_TEST_DB_PASSWORD: secret(),
  DOCUMENT_DIRECTORY: join(dir, "documents"),
  DOCUMENT_KEY_HEX: secret(),
  ADMIN_MFA_KEY: secret(),
  PUBLIC_WEB_ORIGIN: web,
  PAYMENT_MODE: "mock",
  IRP_MODE: "mock",
  RAZORPAY_WEBHOOK_SECRET: secret(),
  GST_SUPPLIER_PROFILE: JSON.stringify({
    name: "Synthetic Supplier",
    gstin: "27AAACC1234A1Z2",
    address: "Sample Road, Pune 411001",
    state: "Maharashtra",
    sac: "998314",
    rate_bps: 1800,
    local_tax: "SGST",
    reverse_charge: false,
  }),
};
const frontend = {
  ...host,
  API_ORIGIN: api,
  NEXT_TELEMETRY_DISABLED: "1",
  NODE_ENV: "production",
  MV_VERIFY_BUILD: "1",
  RAYON_NUM_THREADS: "2",
};
const pg = new EmbeddedPostgres({
  user: "postgres",
  password: env.MV_TEST_DB_PASSWORD,
  port: mobile ? 55438 : 55439,
  databaseDir: join(dir, "data"),
  initdbFlags: ["--auth=scram-sha-256"],
  onLog: () => {},
});
const servers = [];
async function mobileTests() {
  const mobileEnv = { ...env };
  for (const [key, value] of Object.entries(process.env))
    if (
      /^(PUB_CACHE|FLUTTER_ROOT|FLUTTER_HOME|LOCALAPPDATA|ProgramFiles\(x86\)|ProgramFiles|USER|USERNAME|SystemDrive|PSModulePath|COMPUTERNAME|CI|GIT_EXEC_PATH|XDG_CONFIG_HOME)$/i.test(
        key,
      )
    )
      mobileEnv[key] = value;
  for (const flags of [[], ["-PatientTools"], ["-DoctorApp"], ["-TestPush"]]) {
    const processTest = spawn("pwsh", ["-NoProfile", "-File", "./test-live.ps1", ...flags], {
      cwd: "apps/patient_mobile",
      env: mobileEnv,
      stdio: "inherit",
      windowsHide: true,
    });
    const [code] = await once(processTest, "exit");
    if (code !== 0) throw Error("Flutter integration failed " + flags.join(" "));
  }
}
function start(args, cwd, settings = env, stdio = "inherit") {
  return spawn(process.execPath, args, { cwd, env: settings, stdio, windowsHide: true });
}
async function run(args, cwd, settings) {
  const [code] = await once(start(args, cwd, settings), "exit");
  if (code !== 0) throw Error(args.join(" ") + " failed");
}
async function serve(args, cwd, settings, url) {
  const child = start(args, cwd, settings, ["ignore", "ignore", "inherit"]);
  servers.push(child);
  for (let n = 0; n < 100; n++) {
    if (child.exitCode !== null) break;
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(2000) })).ok) return;
    } catch {}
    await delay(300);
  }
  throw Error("Server not ready at " + url);
}
try {
  await pg.initialise();
  await pg.start();
  await run(["--import", "tsx", "migrate.ts"], "backend");
  await run(["--import", "tsx", "migrate.ts", "--check"], "backend");
  if (mobile) {
    await serve(
      ["--import", "tsx", "main.ts"],
      "backend",
      { ...env, PUSH_PROVIDER: "local" },
      api + "/api/v1/health",
    );
    await mobileTests();
  } else {
    await run(
      [
        "--import",
        "tsx",
        "--test",
        "--test-concurrency=1",
        "production-config.test.ts",
        "documents.test.ts",
        "s3-store.test.ts",
        "recovery.test.ts",
        "push.test.ts",
        "hardening.test.ts",
      ],
      "backend",
    );
    await serve(["--import", "tsx", "main.ts"], "backend", env, api + "/api/v1/health");
    const next = resolve("node_modules/next/dist/bin/next");
    await run([next, "build"], "apps/patient_web", frontend);
    await serve([next, "start", "-H", "127.0.0.1", "-p", "3098"], "apps/patient_web", frontend, web);
    await run(
      ["node_modules/@playwright/test/cli.js", "test", "--workers=1", "--timeout=120000", "--reporter=list"],
      ".",
    );
  }
} finally {
  for (const child of servers.reverse()) {
    if (child.exitCode !== null || child.signalCode) continue;
    const done = once(child, "exit");
    child.kill();
    await done;
  }
  await pg.stop();
  if (dir.startsWith(join(root, "verification-")))
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
}
// Windows can retain subprocess pipes after the cluster has stopped.
gracefulExit(0);
