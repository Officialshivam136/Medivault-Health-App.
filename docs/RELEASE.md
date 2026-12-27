# Deploy and recover MediVault

## Local validation

Use Node 24, npm, Chrome or Playwright Chromium, a Linux Docker engine with Docker Compose v2+, PowerShell 7 and Flutter with Dart 3.14 or newer. Run these commands from the repository root after installing Flutter dependencies in `apps/patient_mobile`.

```sh
npm ci
npm --prefix backend ci
npm run lint
npm run typecheck
npm --prefix backend run typecheck
npm test
npx playwright install chromium
npm run verify
npm run verify:mobile
npm run verify:docker
```

Set `PLAYWRIGHT_CHANNEL=chrome` to use an installed Chrome. The web check builds into `.next-verify`, starts services on loopback ports 3098, 43198 and 55439, and runs the browser tests with synthetic payment links, signed webhooks, refunds and GST registration. The mobile check uses 43197 and 55438 and a simulated push worker. Both create fresh test directories under `backend/.local` on Windows and the system temporary directory on Unix. They close the test clusters on completion. Leave these ports unused.

On Windows, keep temporary files and the npm cache on the project drive by setting these variables in the current PowerShell session before running the commands. Docker Desktop manages its own disk image separately.

```powershell
$env:TEMP = Join-Path $PWD "backend\.local\work-tmp"
$null = New-Item -ItemType Directory -Force -Path $env:TEMP
$env:TMP = $env:TEMP
$env:TMPDIR = $env:TEMP
$env:npm_config_cache = Join-Path $PWD "backend\.local\npm-cache"
$env:COMPOSE_PARALLEL_LIMIT = "1"
```

The Docker test creates a unique Compose project on loopback ports 3080 and 3443. It runs the production images, local HTTPS with a test trust root, a TLS PostgreSQL instance, separate application and backup users, and local storage and scanner fixtures. It seeds a synthetic email challenge without sending mail, checks one-time use, cookie security and authorization, and restores an encrypted dump to another database. It checks that corruption and populated destinations are rejected. It removes only that test project's volumes. Run `npm run verify:docker -- --no-build` to retest already-built local images. The fixture overlay in `ops/test` is for tests only.

## Releases

For an AWS host, use the [Mumbai guide](AWS.md) to prepare and test a stack locally. That path uses a restricted Systems Manager command with temporary GitHub OIDC credentials. Skip the SSH setup below. Leave `MV_DEPLOY_ENABLED=false` through preparation.

The [Actions workflow](../.github/workflows/release.yml) checks pull requests, pushes to main, and version tags. A manual workflow dispatch runs validation only. After all jobs pass on a pushed `v*` tag, the workflow publishes the three tested Linux x86-64 images to GHCR under the owner namespace and records their digest references. No repository deployment secret is required to validate changes.

Before enabling deployments, protect main and version tags, restrict the GitHub `production` environment to protected release tags, and configure required reviewers where supported. See [GitHub deployment environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments).

### SSH deployment

Set `MV_DEPLOY_TARGET=ssh` for this route. An unset target preserves the original SSH behavior. Use a dedicated deployment account on the host with permission to run Docker, write to `/opt/medivault/releases` and read `/opt/medivault/private`. Docker access is privileged. Configure read-only GHCR credentials there for private packages. Set environment secrets `MV_SSH_TARGET` (user@hostname), `MV_SSH_KEY` (dedicated Ed25519 private key) and `MV_KNOWN_HOSTS` (independently verified host key entry). Finally set the repository variable `MV_DEPLOY_ENABLED=true`. Leave it unset for build and publish only.

The deployment job transfers the Compose manifest, Caddy configuration, digest file and [release script](../ops/release.sh). On the host, the script validates configuration, takes an encrypted backup, runs migrations and role grants, starts the services and checks HTTPS. The edge needs inbound TCP 80 and 443 and a public DNS record. Only the edge publishes ports. Do not publish the API directly. It trusts one hop and Caddy replaces forwarded client addresses. If another proxy sits in front, review client IP handling first.

## Host configuration

Create `/opt/medivault/private` with mode 0700 and keep the following files there with mode 0600. Use separate high-entropy keys and percent-encode database URL credentials. Compose interpolates dollar signs in unquoted values. Use single quotes for literal dotenv values. Never commit these files, dump `docker compose config` to logs, or put secrets in Next.js or Flutter builds.

| File | Contents |
| --- | --- |
| `site.env` | `MV_DOMAIN` as a bare hostname without scheme, path or quotes |
| `migrate.env` | `DATABASE_URL` for the database owner, ending in `?sslmode=verify-full` |
| `api.env` | `DATABASE_URL` for `mv_runtime` with the same TLS setting, Gmail credentials, `ADMIN_MFA_KEY`, `DOCUMENT_KEY_HEX`, `DOCUMENT_BUCKET`, `AWS_REGION`, `CLAMD_HOST` and any enabled provider settings from [Operations](OPERATIONS.md). Compose supplies `PUBLIC_WEB_ORIGIN`. |
| `backup.env` | `PGHOST`, `PGPORT`, `PGDATABASE` (simple database name), `PGUSER=mv_backup`, `PGPASSWORD`, `PGSSLROOTCERT=system`, `BACKUP_RECIPIENT` and optional `RETENTION_DAYS` (default 14). The backup image uses PostgreSQL 18 clients. Use a server of version 18 or an older supported major. |

Use a dedicated PostgreSQL database with a trusted server certificate, an owner for migrations, and separate login roles `mv_runtime` and `mv_backup`. Create the roles through the provider with no superuser, role creation, database creation or ownership privileges. Grant both CONNECT on this database. [Role setup](../backend/permissions.ts) applies table privileges after migrations. If migrating an existing installation, grant the backup role read access to existing tables and sequences before the first deployment. For private CAs mount the trusted certificate read-only into all three database clients and use `sslrootcert=/path/to/ca.pem` in the URLs and `PGSSLROOTCERT` for libpq.

Configure a private versioned object bucket, a scanner with fresh malware definitions, and a workload role or other server-only AWS credentials. Test email delivery, scanner isolation, the bucket access policy and provider callbacks in staging. Keep payments, IRP and push credentials absent until each provider is ready. Production rejects a Razorpay test key and simulated providers. Never serve the static sample site as a live patient portal.

## Database operations

`backend/schema.sql` is the immutable first migration. Add consecutively numbered files to `backend/migrations`, beginning with `003_description.sql`. Use transaction-safe, backward-compatible changes. Never change applied SQL. Migration checksums normalize Windows line endings. A transaction-scoped advisory lock serializes runs. Local development migrates automatically. Production startup only verifies the migration ledger. `npm --prefix backend run db:migrate` and `npm --prefix backend run db:check` expose both operations.

The backup worker writes a [custom PostgreSQL dump](https://www.postgresql.org/docs/current/app-pgdump.html) through age encryption on startup and every 24 hours. It publishes completed files in the `backups` volume, removes older snapshots after a successful run and becomes unhealthy if no completed snapshot is newer than 26 hours. Generate a dedicated recovery identity offline using `age-keygen -o recovery.agekey`. Store the secret offline and provide only the public recipient to the worker. Test access to the secret during recovery exercises. Keep an independently protected copy of snapshots off-host. Enable [continuous archiving and point-in-time recovery](https://www.postgresql.org/docs/current/continuous-archiving.html) with the database provider before storing live patient data. A logical dump omits cluster roles, provider configuration and document objects.

From the active release directory use the same Compose arguments as the script.

```sh
export MV_PRIVATE_DIR=/opt/medivault/private
dc() { docker compose -p medivault --env-file "$MV_PRIVATE_DIR/site.env" --env-file release.env -f compose.yaml "$@"; }
dc ps
dc run --rm --no-deps backup backup
dc exec -T backup ls /backups
dc cp backup:/backups/ARCHIVE.dump.age /secure/offsite-staging/
```

### Restore drill

1. Provision a separate recovery PostgreSQL server and an empty database. Keep it isolated from real callbacks, email and push. Recreate the roles. Copy a trusted encrypted archive to a read-only restore directory. Prepare a recovery-only dotenv file containing PGHOST, PGPORT, PGUSER, PGPASSWORD, PGSSLROOTCERT, PGDATABASE (original name) and RESTORE_DATABASE (a distinct empty target). Use a role that can create objects. Make the offline identity temporarily readable to the container postgres user, UID 70 in the Alpine image.
2. Set `BACKUP_IMAGE` to the digest-pinned backup image in `release.env`. Run the following from the isolated recovery host. Substitute the actual archive basename.

```sh
docker run --rm --read-only --env-file /secure/recovery.env \
  -v /secure/snapshots:/backups:ro \
  -v /secure/recovery.agekey:/run/secrets/backup-identity:ro \
  "$BACKUP_IMAGE" restore medivault-EXAMPLE.dump.age
```

3. Check the schema ledger, row counts and the restored users' access. Reapply grants. Verify the [matching document archive](OPERATIONS.md#migration-and-recovery) using the separately backed-up document key. Test a synthetic download and confirm revoked access remains denied. Keep the original MFA key for enrolled administrators. Invalidate restored sessions, push registrations and email challenges before reconnecting users. Reconcile payment and notification state before resuming workers.
4. Record recovery time, latest recoverable transaction and any missing files. Repeat after schema or storage changes. Protect snapshots and keys separately and test off-host recovery.

## Monitoring and failed releases

Probe `/api/v1/health/live` for process liveness and `/api/v1/health` for database readiness. Collect JSON HTTP events by request ID, route template, status and duration. Alert on repeated 5xx, readiness loss, `job_failed`, `database_connection_error`, backup health or off-host copy failures. Keep request bodies, headers, query strings and health identifiers out of proxy, application and support logs.

If a deployment fails, retain both release directories, inspect health and migration results and stop new writes if data integrity is in doubt. Reuse an older digest set only if its migration check passes. After schema changes, prefer a forward fix or a rehearsed isolated restore. Do not run an automatic down migration or delete volumes during rollback. This single-host setup can briefly interrupt service during replacement.
