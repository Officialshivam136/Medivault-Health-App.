"""Create a deterministic, credential-free CloudFormation template. No AWS calls."""
import base64
import gzip
import hashlib
import io
from pathlib import Path
import re
import sys
import tarfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
FILES = (
    "compose.yaml", "ops/Caddyfile", "ops/release.sh",
    "ops/aws/compose.yaml", "ops/aws/deploy.sh", "ops/aws/install.sh",
    "ops/aws/roles.sql", "ops/aws/configure.py", "ops/aws/archive.py",
)


def package():
    """Only include reviewed source files. Never archive the working directory."""
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w") as bundle:
        for name in FILES:
            path = ROOT / name
            if path.resolve() != path or not path.is_file():
                raise ValueError(f"Expected regular file at {name}")
            content = path.read_bytes().replace(b"\r\n", b"\n")
            info = tarfile.TarInfo(name)
            info.size = len(content)
            bundle.addfile(info, io.BytesIO(content))
    return stream.getvalue()


def render():
    payload = package()
    encoded = base64.b64encode(gzip.compress(payload, mtime=0)).decode()
    template = (HERE / "mumbai.yaml").read_text(encoding="utf-8")
    if template.count("__HOST_BUNDLE__") != 1 or template.count("__HOST_ID__") != 1:
        raise ValueError("Expected a bundle and fingerprint placeholder")
    template = template.replace("__HOST_ID__", hashlib.sha256(payload).hexdigest())
    template = template.replace("__HOST_BUNDLE__", encoded)
    # Reserve maximum lengths for the RDS endpoint, bucket names and stack name.
    script = template.split("Fn::Base64: !Sub |\n")[1].split("\n  HostAddress:")[0]
    if len(re.sub(r"\$\{[^}]+\}", "x" * 255, script).encode()) > 16384:
        raise ValueError("EC2 user data would exceed 16 KiB")
    if len(template.encode()) > 51200:
        raise ValueError("CloudFormation template exceeds inline upload limit")
    return template


if __name__ == "__main__":
    if sys.argv[1:] == ["--fingerprint"]:
        print(hashlib.sha256(package()).hexdigest())
        sys.exit(0)
    output = HERE / "build" / "mumbai.yaml"
    output.parent.mkdir(exist_ok=True)
    output.write_text(render(), encoding="utf-8", newline="\n")
    print(f"Prepared {output} locally. No AWS resources changed.")
