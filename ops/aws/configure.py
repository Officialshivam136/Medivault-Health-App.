"""First install only. Run interactively from /opt/medivault as root."""
import getpass
import json
import os
from pathlib import Path
import re
import secrets
import sys
import warnings


ROLES = ("mv_migrate", "mv_runtime", "mv_backup")
LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"


def settings(context, domain, recipient, sender, app_password, passwords):
    host, bucket = context["database"], context["documents"]
    if len(domain) > 253 or not re.fullmatch(rf"(?:{LABEL}\.)+[a-z]{{2,63}}", domain):
        raise ValueError("Enter a bare, lowercase DNS hostname")
    if not re.fullmatch(r"[a-z0-9.-]+\.ap-south-1\.rds\.amazonaws\.com", host):
        raise ValueError("Expected a Mumbai RDS endpoint")
    if not re.fullmatch(r"[a-z0-9-]{3,63}", bucket):
        raise ValueError("Expected the document bucket name")
    # Both native recipient formats. The backup image performs the real parsing
    # and must finish a snapshot before the release can change the schema.
    if not re.fullmatch(r"age1(?:[a-z0-9]{58}|pq1[a-z0-9]{1952})", recipient):
        raise ValueError("Provide the public age recipient only")
    if not re.fullmatch(r"[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}", sender, re.ASCII):
        raise ValueError("Invalid Gmail sender")
    if not re.fullmatch(r"[a-zA-Z0-9]{16}", app_password):
        raise ValueError("Expected a Gmail app password")

    def url(role):
        return (f"postgres://{role}:{passwords[role]}@{host}:5432/medivault"
                "?sslmode=verify-full&sslrootcert=/certs/root.pem")

    return {
        "site.env": {"MV_DOMAIN": domain},
        "migrate.env": {"DATABASE_URL": url("mv_migrate")},
        "api.env": {
            "DATABASE_URL": url("mv_runtime"),
            "GMAIL_SMTP_USER": sender, "GMAIL_SMTP_APP_PASSWORD": app_password,
            "ADMIN_MFA_KEY": secrets.token_hex(32), "DOCUMENT_KEY_HEX": secrets.token_hex(32),
            "AWS_REGION": "ap-south-1", "DOCUMENT_BUCKET": bucket, "CLAMD_HOST": "scanner",
        },
        "backup.env": {
            "PGHOST": host, "PGPORT": "5432", "PGDATABASE": "medivault",
            "PGUSER": "mv_backup", "PGPASSWORD": passwords["mv_backup"],
            "PGSSLROOTCERT": "/certs/root.pem", "BACKUP_RECIPIENT": recipient,
            "RETENTION_DAYS": "14",
        },
    }


def initialize(db, directory, config, passwords):
    from psycopg2 import extensions, sql

    with db, db.cursor() as cursor:
        cursor.execute("SELECT count(*) FROM pg_tables WHERE schemaname='public'")
        if cursor.fetchone()[0]:
            raise RuntimeError("Refusing to configure an existing installation")
        for role in ROLES:
            verifier = extensions.encrypt_password(passwords[role], role, db, "scram-sha-256")
            cursor.execute(sql.SQL("CREATE ROLE {} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %s")
                           .format(sql.Identifier(role)), (verifier,))
        cursor.execute(Path("ops/aws/roles.sql").read_text())
        # Fail closed on an existing file. Never rotate keys on a retry.
        for name, fields in config.items():
            with (directory / name).open("x", encoding="utf-8") as handle:
                for field, value in fields.items():
                    handle.write(f"{field}={value}\n")
                handle.flush()
                os.fsync(handle.fileno())
    (directory / "ready").touch(exist_ok=False)


def main():
    import psycopg2

    if not sys.stdin.isatty() or os.geteuid() != 0:
        raise RuntimeError("Use an interactive root terminal")
    warnings.simplefilter("error", getpass.GetPassWarning)
    os.umask(0o077)
    private = Path("private")
    if not Path("installed").exists() or any(p.name != "root.pem" for p in private.iterdir()):
        raise RuntimeError("Requires a freshly installed host. Restore existing keys separately.")
    context = json.loads(Path("context.json").read_text())
    passwords = {role: secrets.token_hex(32) for role in ROLES}
    domain = input("Public DNS hostname > ").strip().lower()
    recipient = input("Offline age public recipient > ").strip()
    sender = input("Gmail sender > ").strip()
    config = settings(context, domain, recipient, sender,
                      getpass.getpass("Gmail app password > ").replace(" ", ""), passwords)
    db = psycopg2.connect(host=context["database"], dbname="medivault", user="mv_admin",
                          password=getpass.getpass("Current RDS administrator password > "),
                          sslmode="verify-full", sslrootcert=str(private / "root.pem"), connect_timeout=10)
    try:
        initialize(db, private, config, passwords)
    finally:
        db.close()
    print("Roles and private settings created. Securely escrow the keys before first use.")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        sys.exit(f"Setup stopped ({type(error).__name__}). Check the database and private files before retrying.")
