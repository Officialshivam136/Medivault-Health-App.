#!/bin/bash
# The SSM document only accepts digests. The host supplies all executable files.
set -euo pipefail
umask 077
[[ $# == 3 ]] || exit 2
for digest in "$@"; do [[ $digest =~ ^[0-9a-f]{64}$ ]] || exit 2; done
test -f installed
test -f private/ready
exec 9>deploy.lock
flock -n 9 || exit 3
release=$(mktemp -d "$PWD/releases/$(date -u +%Y%m%dT%H%M%SZ)-XXXXXXXX")
mkdir -p "$release/ops/aws"
cp compose.yaml "$release"
cp ops/Caddyfile ops/release.sh "$release/ops"
cp ops/aws/compose.yaml "$release/ops/aws"
(
  cd "$release"
  printf 'MV_API_IMAGE=ghcr.io/officialshivam136/medivault-api@sha256:%s\nMV_WEB_IMAGE=ghcr.io/officialshivam136/medivault-web@sha256:%s\nMV_BACKUP_IMAGE=ghcr.io/officialshivam136/medivault-backup@sha256:%s\n' "$@" > release.env
  MV_DEPLOY_TARGET=aws sh ops/release.sh
)
ln -sfn "$release" current
systemctl start medivault-archive.service
