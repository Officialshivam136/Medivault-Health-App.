import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHmac, randomBytes, randomInt, scryptSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { resolve, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const id = "mvcheck" + randomBytes(5).toString("hex");
const dir = mkdtempSync(resolve("ops/private-test-"));
const key = () => randomBytes(32).toString("hex");
const pass = key(),
  migrationPassword = key(),
  smtpPassword = key(),
  apiPassword = key(),
  backupPassword = key();
const env = {
  ...process.env,
  MV_PRIVATE_DIR: dir,
  MV_DOMAIN: "localhost",
  MV_LISTEN: "127.0.0.1",
  MV_HTTP_PORT: "3080",
  MV_HTTPS_PORT: "3443",
  MV_TEST_PASSWORD: pass,
  MV_API_IMAGE: "medivault-api:local",
  MV_WEB_IMAGE: "medivault-web:local",
  MV_BACKUP_IMAGE: "medivault-backup:local",
};
const compose = ["compose", "-p", id, "-f", "compose.yaml", "-f", "ops/test/compose.yaml"];
const aws = process.argv.includes("--aws");
if (aws) compose.push("-f", "ops/aws/compose.yaml", "-f", "ops/test/aws.yaml");
function docker(args, input, expectFailure = false) {
  const r = spawnSync("docker", args, { env, windowsHide: true, input, encoding: "utf8", maxBuffer: 8e6 });
  if (r.error) throw r.error;
  if (expectFailure) {
    assert.notEqual(r.status, 0);
    return;
  }
  if (r.status !== 0)
    throw Error(
      "Docker " +
        args.slice(0, 2).join(" ") +
        " failed\n" +
        [pass, apiPassword, migrationPassword, backupPassword, smtpPassword].reduce(
          (message, secret) => message.replaceAll(secret, "[redacted]"), r.stderr.slice(-1100),
        ),
    );
  return r.stdout.trim();
}
const dc = (...args) => docker([...compose, ...args]);
const sql = (query, db = "medivault") =>
  docker(
    [...compose, "exec", "-T", "db", "psql", "-XAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", db],
    query,
  );
const file = (name, text, mode = 0o600) => writeFileSync(join(dir, name), text, { mode });
let ca;
async function call(path, body, headers = {}) {
  return new Promise((done, fail) => {
    const r = request(
      {
        host: "127.0.0.1",
        port: 3443,
        servername: "localhost",
        ca,
        path,
        timeout: 10000,
        method: body ? "POST" : "GET",
        headers: { Host: "localhost:3443", "Content-Type": "application/json", ...headers },
      },
      (res) => {
        let data = "";
        res.on("data", (b) => (data += b));
        res.on("end", () => done({ status: res.statusCode, headers: res.headers, data }));
      },
    );
    r.on("error", fail);
    r.on("timeout", () => r.destroy(Error("timeout")));
    r.end(body ? JSON.stringify(body) : undefined);
  });
}

try {
  const url = (user, pwd) =>
    "postgres://" + user + ":" + pwd + "@db/medivault?sslmode=verify-full&sslrootcert=/certs/root.pem";
  file("migrate.env", "DATABASE_URL=" + (aws ? url("mv_migrate", migrationPassword) : url("postgres", pass)));
  file(
    "api.env",
    `DATABASE_URL=${url("mv_runtime", apiPassword)}
ADMIN_MFA_KEY=${key()}
DOCUMENT_KEY_HEX=${key()}
DOCUMENT_BUCKET=synthetic-vault
GMAIL_SMTP_USER=synthetic@example.invalid
GMAIL_SMTP_APP_PASSWORD=${smtpPassword}
AWS_REGION=ap-south-1
AWS_ACCESS_KEY_ID=fixture
AWS_SECRET_ACCESS_KEY=fixture
AWS_ENDPOINT_URL_S3=http://fixtures:8080
CLAMD_HOST=fixtures`,
  );
  file("backup.env", ""); // Compose must parse the build targets before key generation.
  console.log("Building restricted containers and test PostgreSQL");
  if (!process.argv.includes("--no-build")) dc("build", "api", "web", "backup", "db");
  const identity = docker(["run", "--rm", "--entrypoint", "age-keygen", "medivault-backup:local"]);
  const recipient = docker(
    ["run", "--rm", "-i", "--entrypoint", "age-keygen", "medivault-backup:local", "-y"],
    identity + "\n",
  );
  file("identity", identity + "\n", 0o644); // parent is 0700, mounted read-only to postgres UID
  file(
    "backup.env",
    `PGHOST=db
PGDATABASE=medivault
PGUSER=mv_backup
PGPASSWORD=${backupPassword}
PGSSLMODE=verify-full
PGSSLROOTCERT=/certs/root.pem
BACKUP_RECIPIENT=${recipient}`,
  );
  dc("up", "-d", "--no-build", "--wait", "db");
  if (aws) {
    console.log("Testing first-time Mumbai role provisioning over local TLS");
    file("root.pem", dc("exec", "-T", "db", "cat", "/certs/root.pem") + "\n", 0o644);
    const port = dc("port", "db", "5432").match(/^127\.0\.0\.1:(\d+)$/)?.[1];
    assert.ok(port);
    const result = spawnSync(process.env.MV_CHECK_PYTHON || "python3", ["ops/test/roles.py"], {
      windowsHide: true, encoding: "utf8", timeout: 30000,
      input: JSON.stringify({
        root: dir, recipient, port, password: pass,
        roles: { mv_migrate: migrationPassword, mv_runtime: apiPassword, mv_backup: backupPassword },
      }),
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr.slice(-600));
    dc("run", "--rm", "--no-deps", "preflight");
    dc("run", "--rm", "--no-deps", "backup", "backup");
  }
  dc("run", "--rm", "--no-deps", "migrate");
  const password = key(),
    hash = scryptSync(password, "fixture", 64).toString("hex");
  if (!aws) sql(`create role mv_runtime login password '${apiPassword}';
    create role mv_backup login password '${backupPassword}';`);
  sql(`insert into accounts(name,phone,password) values ('Synthetic patient','9000000000','fixture:${hash}');
    create database restore_check;`);
  dc("run", "--rm", "--no-deps", "migrate", "node", "dist/permissions.js");
  if (aws) {
    assert.equal(sql(`select pg_get_userbyid(relowner) from pg_class where oid='accounts'::regclass;`), "mv_migrate");
    assert.equal(sql(`select has_schema_privilege('mv_runtime','public','create'),
      has_table_privilege('mv_runtime','audit','delete'),
      has_table_privilege('mv_backup','accounts','update'),
      has_table_privilege('mv_backup','accounts','select');`), "f|f|f|t");
  }
  dc("up", "-d", "--no-build", "--wait", "--wait-timeout", "140");
  // A subsequent release must be able to preflight while the active API holds its reserved IP.
  dc("run", "--rm", "--no-deps", "preflight");
  console.log("Checking HTTPS, restricted database role, secure sessions and origin validation");
  for (let i = 0; i < 20; i++) {
    try {
      ca = dc("exec", "-T", "edge", "cat", "/data/caddy/pki/authorities/local/root.crt");
      break;
    } catch {
      await wait(500);
    }
  }
  assert.ok(ca);
  assert.equal((await call("/")).status, 200);
  assert.equal((await call("/api/v1/health")).status, 200);
  const auth = { phone: "9000000000", password };
  const origin = "https://localhost:3443";
  // Seed only the synthetic email challenge. Never contact a real inbox in CI.
  const email = "test@example.invalid", code = String(randomInt(100000, 1000000));
  const codeHash = createHmac("sha256", smtpPassword).update(code).digest("hex");
  const registration = { name:"Synthetic member", phone:"9000000001", password:key(), email };
  const register = "/api/v1/auth/register", verify = "/api/v1/auth/email/verify";
  assert.equal((await call(register,registration,{origin})).status,403);
  sql(`insert into email_verifications(email,code_hash,expires) values ('${email}','${codeHash}',now()+interval '10 minutes');`);
  const challenge=await call(verify,{email,code},{origin});
  assert.equal(challenge.status,201);
  assert.equal((await call(verify,{email,code},{origin})).status,401);
  const verified={...registration,verification_token:JSON.parse(challenge.data).verification_token};
  assert.equal((await call(register,verified,{origin})).status,201);
  assert.equal((await call(register,verified,{origin})).status,403);
  assert.equal((await call("/api/v1/auth/login", auth, { origin: "https://other.invalid" })).status, 403);
  const login = await call("/api/v1/auth/login", auth, { origin });
  assert.equal(login.status, 201);
  const session = login.headers["set-cookie"][0];
  for (const flag of ["Secure", "HttpOnly", "SameSite=Strict"]) assert.ok(session.includes(flag));
  const cookie = session.split(";")[0];
  assert.equal((await call("/api/v1/me", null, { cookie })).status, 200);
  assert.equal((await call("/api/v1/admin/deletion-requests", null, { cookie })).status, 403);
  assert.equal((await call("/api/v1/auth/logout", {}, { cookie })).status, 403);
  assert.equal((await call("/api/v1/auth/logout", {}, { cookie, origin })).status, 201);
  assert.equal((await call("/api/v1/me", null, { cookie })).status, 401);
  const logs = dc("logs", "--no-log-prefix", "api");
  for (const value of [password, cookie, "9000000000", "Synthetic patient",email,verified.verification_token]) assert.ok(!logs.includes(value));
  assert.ok(logs.includes('"event":"http"'));
  console.log("Restoring encrypted database snapshot and rejecting overwrite and corruption");
  const archive = dc("exec", "-T", "backup", "sh", "-c", "ls -t /backups/*.dump.age | head -1").split("/").pop();
  assert.match(archive, /^medivault-[\w.-]+\.dump\.age$/);
  assert.equal(dc("exec", "-T", "backup", "head", "-n", "1", "/backups/" + archive), "age-encryption.org/v1");
  const restore = (name, target, fail = false) =>
    docker(
      [
        ...compose,
        "run",
        "--rm",
        "--no-deps",
        "-v",
        join(dir, "identity") + ":/run/secrets/backup-identity:ro",
        "-e",
        "PGUSER=postgres",
        "-e",
        "PGPASSWORD",
        "-e",
        "RESTORE_DATABASE=" + target,
        "backup",
        "restore",
        name,
      ],
      undefined,
      fail,
    );
  env.PGPASSWORD = pass;
  restore(archive, "restore_check");
  assert.equal(sql("select count(*) from accounts where name='Synthetic patient';", "restore_check"), "1");
  assert.equal(sql("select count(*) from schema_migrations;", "restore_check"), "2");
  restore(archive, "restore_check", true);
  sql("create database corrupt_check;");
  dc(
    "exec",
    "-T",
    "backup",
    "sh",
    "-c",
    "head -c 100 /backups/" + archive + " >/backups/medivault-corrupt.dump.age",
  );
  restore("medivault-corrupt.dump.age", "corrupt_check", true);
  assert.equal(sql("select count(*) from pg_tables where schemaname='public';", "corrupt_check"), "0");
  console.log("Docker HTTPS, authentication, privacy logging and database recovery passed");
} catch (error) {
  try {
    console.error(dc("ps", "-a", "--format", "{{.Service}} {{.State}} {{.Health}}"));
  } catch {}
  throw error;
} finally {
  try {
    dc("down", "--volumes", "--remove-orphans");
  } finally {
    if (dir.startsWith(resolve("ops/private-test-"))) rmSync(dir, { recursive: true, force: true });
  }
}
