"""Exercise the host installer against only the disposable local TLS fixture."""
import json
from pathlib import Path
import sys
import psycopg2

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "aws"))
import configure

fixture = json.load(sys.stdin)
root = Path(fixture["root"]).resolve()
assert root.parent == Path("ops").resolve() and root.name.startswith("private-test-")
settings = root / "settings"
settings.mkdir(mode=0o700)
passwords = fixture["roles"]
config = configure.settings(
    {"database": "fixture.ap-south-1.rds.amazonaws.com", "documents": "synthetic-vault"},
    "test.example.org", fixture["recipient"], "user@example.invalid", "t" * 16, passwords,
)
db = psycopg2.connect(host="db", hostaddr="127.0.0.1", port=int(fixture["port"]),
                      user="postgres", dbname="medivault", password=fixture["password"],
                      sslmode="verify-full", sslrootcert=str(root / "root.pem"), connect_timeout=10)
try:
    configure.initialize(db, settings, config, passwords)
    assert (settings / "ready").exists()
    assert all(fixture["password"] not in file.read_text() for file in settings.glob("*.env"))
    with db.cursor() as cur:
        cur.execute("SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()")
        assert cur.fetchone() == (True,)
finally:
    db.close()
