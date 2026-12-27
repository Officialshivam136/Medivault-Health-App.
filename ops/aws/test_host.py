"""Local contracts for the packaged stack, host, backups and release dispatcher."""
import base64
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile
import textwrap
import sys
import unittest
from unittest.mock import Mock, patch

import yaml

import archive
import configure
import prepare

HERE = prepare.HERE
ROOT = prepare.ROOT
BASH = r"C:\Program Files\Git\bin\bash.exe" if os.name == "nt" else "bash"


def config(**overrides):
    args = dict(
        context={"database": "db.test.ap-south-1.rds.amazonaws.com", "documents": "test-bucket"},
        domain="test.example.org", recipient="age1" + "a" * 58,
        sender="user@example.invalid", app_password="t" * 16,
        passwords={role: str(i) * 64 for i, role in enumerate(configure.ROLES)},
    )
    return configure.settings(**{**args, **overrides})


class Template(unittest.TestCase):
    def test_package(self):
        template = prepare.render()
        self.assertEqual(template, prepare.render())
        blob = re.search(r"printf '%s' '([A-Za-z0-9+/=]+)'", template)[1]
        with tarfile.open(fileobj=io.BytesIO(base64.b64decode(blob)), mode="r:gz") as bundle:
            self.assertEqual(tuple(bundle.getnames()), prepare.FILES)
            for item in bundle:
                data = bundle.extractfile(item).read()
                self.assertEqual(data, (ROOT / item.name).read_bytes().replace(b"\r\n", b"\n"))
                self.assertNotIn(b"\r", data)
                self.assertFalse(item.name.endswith((".env", ".agekey", ".pem")))
        script = template.split("Fn::Base64: !Sub |\n")[1].split("\n  HostAddress:")[0]
        result = subprocess.run([BASH, "-n"], input=(textwrap.dedent(script) + "\n").encode(),
                                capture_output=True, check=True)
        self.assertEqual(result.stderr, b"")

    def test_private_defaults(self):
        class Loader(yaml.SafeLoader):
            pass

        def unpack(loader, tag, node):
            if isinstance(node, yaml.SequenceNode):
                return loader.construct_sequence(node)
            return loader.construct_scalar(node)

        Loader.add_multi_constructor("!", unpack)
        stack = yaml.load(prepare.render(), Loader=Loader)
        resources = stack["Resources"]
        for param in ["PublicIngress", "EnableReleases"]:
            self.assertEqual(stack["Parameters"][param]["Default"], "off")
        for name in ["Http", "Https"]:
            self.assertEqual(resources[name]["Condition"], "Public")
        self.assertNotIn("KeyName", resources["Host"]["Properties"])
        self.assertEqual(resources["Host"]["Properties"]["MetadataOptions"]["HttpTokens"], "required")
        db = resources["Database"]["Properties"]
        self.assertFalse(db["PubliclyAccessible"])
        self.assertTrue(db["StorageEncrypted"] and db["ManageMasterUserPassword"])
        self.assertEqual(resources["DatabaseGroup"]["Properties"]["SecurityGroupIngress"], [
            dict(SourceSecurityGroupId="EdgeGroup", IpProtocol="tcp", FromPort=5432, ToPort=5432)
        ])
        for name in ["Documents", "Recovery"]:
            bucket = resources[name]["Properties"]
            self.assertEqual(bucket["VersioningConfiguration"]["Status"], "Enabled")
            self.assertEqual(list(bucket["PublicAccessBlockConfiguration"].values()), [True] * 4)
            self.assertEqual(resources[name]["DeletionPolicy"], "Retain")
        self.assertNotIn("LifecycleConfiguration", resources["Documents"]["Properties"])
        role = resources["ReleaseRole"]
        self.assertEqual(role["Condition"], "Releases")
        policy = role["Properties"]["Policies"][0]["PolicyDocument"]["Statement"]
        self.assertEqual([s["Action"] for s in policy], ["ssm:SendCommand", "ssm:GetCommandInvocation"])
        self.assertEqual(len(policy[0]["Resource"]), 2)
        self.assertNotIn("*", "".join(policy[0]["Resource"]))
        inputs = resources["DeployDocument"]["Properties"]["Content"]["parameters"]
        self.assertEqual(set(inputs), {"Api", "Web", "Backup", "HostFiles"})
        for param in inputs.values():
            self.assertEqual(param["allowedPattern"], "^[0-9a-f]{64}$")

    def test_merged_services(self):
        with tempfile.TemporaryDirectory() as directory:
            for name, fields in config().items():
                (Path(directory) / name).write_text("".join(f"{k}={v}\n" for k, v in fields.items()))
            (Path(directory) / "root.pem").touch()
            env = {k: v for k, v in os.environ.items() if not k.startswith("MV_")}
            env["MV_PRIVATE_DIR"] = directory
            services = json.loads(subprocess.check_output([
                "docker", "compose", "--env-file", str(Path(directory) / "site.env"),
                "-f", "compose.yaml", "-f", "ops/aws/compose.yaml", "config", "--format", "json",
            ], cwd=ROOT, env=env))["services"]
            self.assertEqual([name for name, svc in services.items() if svc.get("ports")], ["edge"])
            self.assertEqual(services["api"]["networks"]["default"]["ipv4_address"], "172.29.61.10")
            self.assertEqual(services["api"]["depends_on"]["scanner"]["condition"], "service_healthy")
            for name in ("api", "backup", "migrate"):
                ca = [v for v in services[name]["volumes"] if v["target"] == "/certs/root.pem"]
                self.assertEqual(len(ca), 1)
                self.assertTrue(ca[0]["read_only"])
            for name in ("api", "migrate"):
                self.assertIn("sslmode=verify-full", services[name]["environment"]["DATABASE_URL"])
            self.assertEqual(services["backup"]["environment"]["PGUSER"], "mv_backup")
            self.assertNotIn("PGPASSWORD", services["api"]["environment"])

    def test_config(self):
        settings = config()
        self.assertNotEqual(settings["api.env"]["DOCUMENT_KEY_HEX"], settings["api.env"]["ADMIN_MFA_KEY"])
        self.assertIn("mv_migrate:", settings["migrate.env"]["DATABASE_URL"])
        self.assertIn("mv_runtime:", settings["api.env"]["DATABASE_URL"])
        self.assertNotIn("mv_admin", str(settings))
        config(recipient="age1pq1" + "a" * 1952)
        for bad in (dict(domain="https://localhost"), dict(recipient="private-key"),
                    dict(sender="user@example.org\nAWS_REGION=foo"), dict(app_password="t" * 15 + "$")):
            with self.assertRaises(ValueError):
                config(**bad)

    def test_ssm(self):
        env = dict(os.environ, MV_AWS_INSTANCE="i-" + "1" * 17, MV_AWS_DOCUMENT="TestOnly",
                   MV_CHECK_PYTHON=Path(sys.executable).as_posix())
        for component in ("api", "web", "backup"):
            env[f"MV_{component.upper()}_IMAGE"] = f"ghcr.io/officialshivam136/medivault-{component}@sha256:" + "f" * 64
        # Override aws with a shell function even if the CLI is installed.
        script = """
        aws() {
          [[ $* == *'--region ap-south-1'* ]] || return 2
          case "$2" in
            send-command) echo 00000000-0000-0000-0000-000000000000 ;;
            get-command-invocation) echo "$RESPONSE" ;;
            *) return 2 ;;
          esac
        }
        source ops/aws/dispatch.sh
        """
        for response, valid, expected in (("Success", True, True), ("Failed", True, False), ("Success", False, False)):
            if not valid:
                env["MV_WEB_IMAGE"] = env["MV_API_IMAGE"]
            result = subprocess.run([BASH, "-c", script], cwd=ROOT, capture_output=True, text=True,
                                    env=dict(env, RESPONSE=response), timeout=15)
            self.assertEqual(result.returncode == 0, expected, result.stderr)
            self.assertEqual("Submitted release" in result.stdout, valid)


class Recovery(unittest.TestCase):
    def test_upload(self):
        with tempfile.TemporaryDirectory() as directory, \
                patch.object(os, "O_NOFOLLOW", getattr(os, "O_NOFOLLOW", 0), create=True), \
                patch.object(os, "O_NONBLOCK", getattr(os, "O_NONBLOCK", 0), create=True):
            root = Path(directory)
            markers = root / "markers"
            markers.mkdir()
            s3, metrics = Mock(), Mock()
            args = root, markers, dict(recovery="private", stack="test"), s3, metrics
            (root / ".partial.1234").write_bytes(b"ignore me")
            with self.assertRaises(RuntimeError):
                archive.sync(*args)
            path = root / "medivault-20261226T010203Z-TEST.dump.age"
            path.write_bytes(b"plaintext")
            with self.assertRaises(ValueError):
                archive.sync(*args)
            s3.upload_fileobj.assert_not_called()
            path.write_bytes(b"age-encryption.org/v1\nfixture")
            s3.upload_fileobj.side_effect = OSError("offline")
            with self.assertRaises(OSError):
                archive.sync(*args)
            self.assertFalse((markers / path.name).exists())
            metrics.put_metric_data.assert_not_called()
            s3.upload_fileobj.side_effect = None
            archive.sync(*args)
            archive.sync(*args)
            self.assertEqual(s3.upload_fileobj.call_count, 2)
            self.assertEqual(s3.upload_fileobj.call_args.args[1:], ("private", "postgres/" + path.name))
            os.utime(path, (1, 1))
            with self.assertRaises(RuntimeError):
                archive.sync(*args)


if __name__ == "__main__":
    unittest.main(verbosity=2)
