"""Upload only complete age archives. The host has no read or delete access to recovery objects."""
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import time


def sync(source, markers, context, s3, metrics):
    newest = None
    for path in sorted(source.glob("medivault-*.dump.age")):
        if not re.fullmatch(r"medivault-\d{8}T\d{6}Z-[A-Za-z0-9]+\.dump\.age", path.name):
            continue
        marker = markers / path.name
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
            meta = os.fstat(stream.fileno())
            if not stat.S_ISREG(meta.st_mode) or stream.readline(40) != b"age-encryption.org/v1\n":
                raise ValueError("Unexpected recovery file")
            if not marker.exists():
                stream.seek(0)
                s3.upload_fileobj(stream, context["recovery"], "postgres/" + path.name)
                marker.touch(exist_ok=False)
            newest = max(newest or 0, meta.st_mtime)
    if not newest:
        raise RuntimeError("No complete encrypted dump found")
    age = (time.time() - newest) / 3600
    metrics.put_metric_data(Namespace="MediVault", MetricData=[{
        "MetricName": "BackupAgeHours", "Value": age,
        "Dimensions": [{"Name": "Stack", "Value": context["stack"]}],
    }])
    if age < 0 or age > 26:
        raise RuntimeError("Missing recent encrypted dump")


if __name__ == "__main__":
    import boto3

    context = json.loads(Path("context.json").read_text())
    volume = subprocess.check_output(
        ["docker", "volume", "inspect", "medivault_backups", "--format", "{{.Mountpoint}}"],
        text=True,
    ).strip()
    if not Path(volume).is_absolute():
        raise RuntimeError("Backup volume missing")
    session = boto3.Session(region_name="ap-south-1")
    sync(Path(volume), Path("uploaded"), context, session.client("s3"), session.client("cloudwatch"))
