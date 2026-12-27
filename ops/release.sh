#!/bin/sh
# Run from a new release directory. Host configuration stays outside the checkout.
set -eu
umask 077
export MV_PRIVATE_DIR=${MV_PRIVATE_DIR:-/opt/medivault/private}
test -r "$MV_PRIVATE_DIR/site.env"
for component in API WEB BACKUP; do
  grep -Eq "^MV_${component}_IMAGE=ghcr.io/[a-z0-9_-]+/medivault-[a-z]+@sha256:[0-9a-f]{64}$" release.env || exit 2
done
test "$(wc -l < release.env)" -eq 3
dc() {
  if [ "${MV_DEPLOY_TARGET:-}" = aws ]; then
    set -- -f ops/aws/compose.yaml "$@"
  fi
  docker compose -p medivault --env-file "$MV_PRIVATE_DIR/site.env" --env-file release.env -f compose.yaml "$@"
}
dc config -q
dc pull api web backup edge
if [ "${MV_DEPLOY_TARGET:-}" = aws ]; then
  dc pull scanner
  dc up -d --no-build --wait --wait-timeout 360 scanner
fi
dc run --rm --no-deps preflight
# Fail before schema changes if the backup connection or recipient is invalid.
dc run --rm --no-deps backup backup
if [ "${MV_DEPLOY_TARGET:-}" = aws ]; then
  systemctl start medivault-archive.service
fi
dc run --rm --no-deps migrate
dc run --rm --no-deps migrate node dist/permissions.js
dc up -d --wait --wait-timeout 240 --no-build
domain=$(sed -n 's/^MV_DOMAIN=//p' "$MV_PRIVATE_DIR/site.env")
echo "$domain" | grep -Eq '^[a-zA-Z0-9.-]+$'
for path in / /api/v1/health; do
  curl --silent --show-error --fail --retry 8 --retry-all-errors --max-time 10 "https://${domain}${path}" >/dev/null
done
echo "Deployment and HTTPS checks passed."
