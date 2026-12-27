#!/bin/bash
# Send only digest values. Keep command stdout and stderr off the Actions log.
set -euo pipefail
[[ $MV_AWS_INSTANCE =~ ^i-[0-9a-f]{17}$ ]]
[[ $MV_AWS_DOCUMENT =~ ^[a-zA-Z0-9_.-]{3,128}$ ]]
digest() {
  local prefix="ghcr.io/officialshivam136/medivault-$1@sha256:"
  [[ $2 == "$prefix"* && ${2#"$prefix"} =~ ^[0-9a-f]{64}$ ]] || return 2
  printf '%s' "${2#"$prefix"}"
}
api=$(digest api "$MV_API_IMAGE")
web=$(digest web "$MV_WEB_IMAGE")
backup=$(digest backup "$MV_BACKUP_IMAGE")
host_files=$("${MV_CHECK_PYTHON:-python3}" ops/aws/prepare.py --fingerprint)
[[ $host_files =~ ^[0-9a-f]{64}$ ]]
command_id=$(aws ssm send-command --region ap-south-1 --instance-ids "$MV_AWS_INSTANCE" \
  --document-name "$MV_AWS_DOCUMENT" --parameters "Api=$api,Web=$web,Backup=$backup,HostFiles=$host_files" \
  --timeout-seconds 60 --query Command.CommandId --output text)
[[ $command_id =~ ^[a-f0-9-]{36}$ ]]
echo "Submitted release command $command_id"
for ((attempt=0; attempt<100; attempt++)); do
  if status=$(aws ssm get-command-invocation --region ap-south-1 --command-id "$command_id" \
    --instance-id "$MV_AWS_INSTANCE" --query Status --output text 2>&1); then
    case "$status" in
      Success) echo "Release and HTTPS checks passed."; exit 0 ;;
      Pending|InProgress|Delayed|Cancelling) ;;
      *) echo "Release failed. Review the command in Systems Manager." >&2; exit 1 ;;
    esac
  elif [[ $status != *InvocationDoesNotExist* || $attempt -gt 5 ]]; then
    echo "Cannot retrieve the release status." >&2
    exit 1
  fi
  sleep 10
done
echo "Timed out waiting for release confirmation." >&2
exit 1
