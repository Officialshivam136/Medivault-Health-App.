#!/bin/sh
set -eu
# Ephemeral local CA and server certificate for the TLS smoke test.
cd /var/lib/postgresql
if [ ! -s /certs/root.pem ]; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=db -addext subjectAltName=DNS:db -keyout private.key -out /certs/root.pem
  chown postgres:postgres private.key
  chmod 600 private.key
fi
exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/certs/root.pem -c ssl_key_file=/var/lib/postgresql/private.key
