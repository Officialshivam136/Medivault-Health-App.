#!/bin/sh
set -eu
set -o pipefail
umask 077
cd /backups
export PGCONNECT_TIMEOUT=10
export PGSSLMODE=verify-full
case "${PGDATABASE:-}" in ''|*[!a-zA-Z0-9_]*) echo "Set PGDATABASE to a database name" >&2; exit 2;; esac
: "${PGHOST:?Set PGHOST}"
: "${PGUSER:?Set PGUSER}"

snapshot() {
  : "${BACKUP_RECIPIENT:?Supply the age public key}"
  : "${PGDATABASE:?Supply the database connection}"
  days=${RETENTION_DAYS:-14}
  case "$days" in ''|*[!0-9]*) exit 2;; esac
  [ "$days" -ge 1 ] && [ "$days" -le 3650 ] || exit 2
  part=$(mktemp .partial.XXXXXXXX)
  trap 'rm -f "$part"' EXIT
  # No unencrypted dump ever lands on disk. Publish only when both programs exit 0.
  pg_dump --format=custom --no-owner --no-acl --lock-wait-timeout=30s |
    age -r "$BACKUP_RECIPIENT" > "$part"
  out="medivault-$(date -u +%Y%m%dT%H%M%SZ)-${part##*.}.dump.age"
  mv "$part" "$out"
  trap - EXIT
  echo "Created $out"
  find . -maxdepth 1 -type f -name 'medivault-*.dump.age' -mtime "+$days" -delete
}

case "${1:-}" in
  backup) snapshot ;;
  schedule) while true; do snapshot; sleep 86400; done ;;
  health) test -n "$(find . -maxdepth 1 -type f -name 'medivault-*.dump.age' -size +0c -mmin -1560 -print -quit)" ;;
  restore)
    : "${RESTORE_DATABASE:?Supply the isolated restore connection}"
    : "${2:?Supply the archive filename}"
    case "$2" in */*) exit 2;; medivault-*.dump.age) ;; *) exit 2;; esac
    test "$RESTORE_DATABASE" != "${PGDATABASE:-}" || exit 2
    case "$RESTORE_DATABASE" in *[!a-zA-Z0-9_]*) exit 2;; esac
    export PGDATABASE="$RESTORE_DATABASE"
    # Refuse populated targets. Never drop or overwrite a running database.
    test "$(psql -XAt -v ON_ERROR_STOP=1 -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname !~ '^pg_' and n.nspname <> 'information_schema'")" = 0 ||
      { echo "Restore requires an empty target" >&2; exit 1; }
    # Verify the entire authenticated stream before executing any SQL.
    age -d -i /run/secrets/backup-identity "$2" >/dev/null
    age -d -i /run/secrets/backup-identity "$2" |
      pg_restore --single-transaction --exit-on-error --no-owner --no-acl --dbname="$PGDATABASE"
    echo "Restored $2"
    ;;
  *) echo "Choose backup, health, schedule or restore" >&2; exit 2 ;;
esac
