#!/bin/bash
# Cloud-init runs this as root once on a new Ubuntu host.
set -euo pipefail
cd /opt/medivault
install -d -m 0700 private releases uploaded
export DEBIAN_FRONTEND=noninteractive
apt-get -o Acquire::Retries=5 update
apt-get -o Acquire::Retries=5 install -y docker.io docker-compose-v2 python3-boto3 python3-psycopg2 ca-certificates curl iptables
curl --proto '=https' --fail --silent --show-error --retry 5 --retry-all-errors \
  https://truststore.pki.rds.amazonaws.com/ap-south-1/ap-south-1-bundle.pem -o private/root.pem.tmp
openssl x509 -in private/root.pem.tmp -noout -checkend 86400
chmod 0644 private/root.pem.tmp
mv private/root.pem.tmp private/root.pem

# Block metadata on the forwarding path before Docker starts, including after reboot.
# Only the API's reserved address may obtain temporary document credentials.
cat > /etc/systemd/system/medivault-metadata.service <<'UNIT'
[Unit]
Description=Restrict container access to EC2 metadata
Before=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/sbin/iptables -t mangle -I FORWARD 1 -d 169.254.169.254/32 ! -s 172.29.61.10/32 -j DROP
UNIT
install -d /etc/systemd/system/docker.service.d
cat > /etc/systemd/system/docker.service.d/metadata.conf <<'UNIT'
[Unit]
Requires=medivault-metadata.service
After=medivault-metadata.service
UNIT

cat > /etc/systemd/system/medivault-archive.service <<'UNIT'
[Unit]
Description=Copy completed encrypted MediVault dumps to private recovery storage
After=docker.service network-online.target
[Service]
Type=oneshot
WorkingDirectory=/opt/medivault
ExecStart=/usr/bin/python3 ops/aws/archive.py
UMask=0077
TimeoutStartSec=30min
UNIT
cat > /etc/systemd/system/medivault-archive.timer <<'UNIT'
[Timer]
OnBootSec=15min
OnUnitActiveSec=30min
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now docker
systemctl start medivault-metadata.service
docker compose version
systemctl enable --now medivault-archive.timer
touch installed
