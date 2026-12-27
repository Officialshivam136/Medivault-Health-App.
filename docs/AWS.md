# MediVault in AWS Mumbai

This is a deployment kit for a **new** installation in `ap-south-1`. Preparing it locally creates no AWS resources, DNS records, users or GitHub releases. Keep `MV_DEPLOY_ENABLED=false` until the staging exercise has passed. Keep development accounts, keys and patient data out of the stack.

## Local rehearsal

Run from the repository root with Python 3.12, Docker Compose 2.24.4 or newer, Git Bash on Windows, and Node 24. In PowerShell, these commands keep generated files on the project drive.

```powershell
$check = Join-Path $PWD "backend\.local\aws-check"
$env:TEMP = Join-Path $PWD "backend\.local\work-tmp"
$null = New-Item -ItemType Directory -Force -Path $env:TEMP
$env:TMP = $env:TEMP
$env:TMPDIR = $env:TEMP
$env:COMPOSE_PARALLEL_LIMIT = "1"
py -3.12 -m venv $check
$env:MV_CHECK_PYTHON = Join-Path $check "Scripts\python.exe"
& $env:MV_CHECK_PYTHON -m pip install --cache-dir "$check\cache" cfn-lint==1.64.0 psycopg2-binary==2.9.13
& $env:MV_CHECK_PYTHON ops/aws/prepare.py
& "$check\Scripts\cfn-lint.exe" -r ap-south-1 -t ops/aws/build/mumbai.yaml
& $env:MV_CHECK_PYTHON ops/aws/test_host.py
npm.cmd run verify:docker -- --aws
```

On Linux, use a Python virtual environment with the same dependencies. The exact commands are in the `containers` job of [release.yml](../.github/workflows/release.yml). Append `--no-build` to the Docker test only when the four local images are already up to date. It uses loopback ports 3080 and 3443, a temporary PostgreSQL port, and a disposable Docker network on `172.29.61.0/24`. Avoid overlapping routes.

The [packager](../ops/aws/prepare.py) bundles only the listed host files into [EC2 user data](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/user-data.html). Use **`ops/aws/build/mumbai.yaml`** for CloudFormation. The [source template](../ops/aws/mumbai.yaml) has placeholders and cannot initialize a host on its own. Inspect the allowlist, review the diff and keep the generated artifact with the reviewed release. A changed host file requires an updated host before its release will run.

The tests exercise TLS, role creation, grants, health checks, authentication, an additional release preflight, encrypted dumps and isolated restores. Local fixtures replace the storage service and scanner. The tests simulate SSM status and archive uploads. They cannot verify AWS IAM, cloud-init, real threat definitions, public DNS, live providers or delivery of alarms.

## What will run after approval

| Component | Initial configuration |
| --- | --- |
| Application | One Ubuntu 24.04 x86-64 `t3.large` Docker host with 40 GiB encrypted gp3 and a fixed IPv4 address. The host can interrupt service during maintenance. |
| Network | Separate application and database subnets in a dedicated VPC. Inbound traffic starts closed. Only TCP 80 and 443 can open at the edge. Operators use Systems Manager. |
| Database | Private PostgreSQL 17, `db.t4g.small`, 30 GiB encrypted gp3, Multi-AZ by default, forced TLS, managed administrator password, 14 days of automated backups and deletion protection. |
| Documents | Private versioned S3 bucket, blocked public access and HTTPS-only policy. The API encrypts documents and retrieves specific versions. The host cannot delete them. There is no expiration policy for pinned versions. |
| Recovery | A separate private versioned bucket. The host can upload encrypted database dumps only under `postgres/`. Current objects expire after 35 days and noncurrent copies after a further 7 days. Both buckets and their policies are retained on stack deletion. |
| Monitoring | SNS email alerts for EC2 status, low RDS free space and stale or missing archive metrics. The backup alarm can fire until the first successful upload. |
| Release control | `PublicIngress` and `EnableReleases` default to `off` independently. A release role exists only when enabled. No SSH key, AWS access key or provider credential is embedded. |

## Review before any AWS execution

1. Agree on a spending limit and price the host, public IPv4, Multi-AZ database, storage, snapshot retention, metrics, Secrets Manager and transfer in the [AWS calculator](https://calculator.aws/). Configure account MFA, billing alerts and a dedicated operator role. Review service quotas, data residency, retention, incident response, access logging and recovery objectives. The defaults above are starting values.
2. Choose an operations mailbox and a hostname you control. Use an isolated staging account or stack with synthetic data first. Confirm the VPC CIDR `10.64.0.0/16` and Docker subnet are available.
3. With an authorized AWS CLI session, verify account identity and get the current Canonical image. Record and review the actual AMI ID. Keep that ID unchanged when updating settings. An AMI change can replace the host.

```bash
export AWS_REGION=ap-south-1
aws sts get-caller-identity
ami=$(aws ssm get-parameter --region "$AWS_REGION" \
  --name /aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id \
  --query Parameter.Value --output text)
aws ec2 describe-images --region "$AWS_REGION" --image-ids "$ami" \
  --query 'Images[].{Owner:OwnerId,Name:Name,Architecture:Architecture}'
aws cloudformation validate-template --region "$AWS_REGION" \
  --template-body file://ops/aws/build/mumbai.yaml
```

4. Only after approval for AWS-side work, create a change set without executing it. This creates AWS control-plane state. Replace the monitored mailbox and use your reviewed AMI. Inspect the change set, especially IAM grants and replacement flags. Executing it creates billable resources even with ingress disabled.

```bash
aws cloudformation deploy --region "$AWS_REGION" --stack-name medivault-stage \
  --template-file ops/aws/build/mumbai.yaml --capabilities CAPABILITY_IAM \
  --parameter-overrides "HostImage=$ami" "AlertEmail=$OPS_EMAIL" PublicIngress=off EnableReleases=off \
  --no-execute-changeset
```

## First host and release

1. Once the approved stack is created, confirm the SNS subscription. Open a [Session Manager](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager.html) session to the `MVInstance` output. Verify `cloud-init status --wait`, `sudo systemctl is-active docker medivault-metadata.service medivault-archive.timer` and `sudo docker compose version`. Check that port 22 has no inbound rule. A successful stack alone does not establish host readiness.
2. Point the hostname's DNS A record to the stack's `Address` output and verify public resolution. Do not set an IPv6 address for this IPv4-only host. Keep ingress closed during setup.
3. Generate a dedicated age identity on an offline recovery machine and secure the secret separately. Use only the public recipient on the host. In a private interactive session run `sudo -i`, `cd /opt/medivault` and `python3 ops/aws/configure.py`. Provide the hostname, public recipient, production Gmail sender and app password, and the current database administrator password from the secret referenced by `MasterSecretArn`. Never enter secrets into chat, a release workflow, Run Command parameters or shell history. See [RDS TLS verification](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html).
4. The installer creates `mv_migrate`, `mv_runtime` and `mv_backup` and root-only environment files. It generates document and MFA keys locally. Securely escrow the files and keys outside the host with separate access controls from the database dumps. The administrator password is never saved in these files. Verify the escrow and recovery identity before accepting any data. If interrupted, inspect the roles and files before retrying. For a replacement host restore the original settings and keys, verify the new CA and endpoints, then restore the `private/ready` marker. Never initialize a replacement against existing data.
5. Configure read-only GHCR access for the host's root Docker client if the packages are private. Verify the [ClamAV image](https://docs.clamav.net/manual/Installing/Docker.html), Caddy image and their update policy. Test IMDSv2 access from the API and denial from other containers. The API's reserved address is paired with the host firewall rule in [install.sh](../ops/aws/install.sh). Monitor scanner signature age and disk usage.
6. Protect main and `v*` tags, require a trusted reviewer for the `production` environment and restrict that environment to release tags. Verify the repository-specific [GitHub OIDC subject](https://docs.github.com/en/actions/reference/security/oidc) against the trust policy. A fork, transfer or differently configured subject needs a reviewed policy change. If the account already has the GitHub OIDC provider, set `ExistingGitHubProvider` to its ARN. Enable `EnableReleases=on` in a reviewed stack update. Check for resource replacements before execution.
7. Set GitHub repository variable `MV_DEPLOY_TARGET=aws` and map environment variables `MV_AWS_ROLE_ARN`, `MV_AWS_INSTANCE` and `MV_AWS_DOCUMENT` to stack outputs `RoleArn`, `MVInstance` and `Document`. Keep the deployment switch off until the target is approved. The role may send only that document to that host. The document accepts three image digests and a host bundle fingerprint. It uses the locally installed scripts. Keep the staging target and real deployment credentials separate.
8. Open `PublicIngress=on` only for the approved DNS and TLS check. For a staged manual rehearsal, use `sudo -i` followed by `cd /opt/medivault` and `bash ops/aws/deploy.sh "$API_DIGEST" "$WEB_DIGEST" "$BACKUP_DIGEST"` with the three reviewed 64-character digests from the tagged build. For approved automation, set `MV_DEPLOY_ENABLED=true` and release a reviewed `v*` tag. Confirm external HTTPS, sign-up, access revocation, document uploads and downloads, alert delivery and an isolated restore before inviting users. Disable the switch after testing if further releases require a hold.

## Operations and recovery

- Start in `/opt/medivault/current` and use the [release commands](RELEASE.md#database-operations) with an additional `-f ops/aws/compose.yaml` after `-f compose.yaml`. Use `dc exec api` for operator tasks on the running API. Its address is reserved.
- Before migrations the worker creates an encrypted snapshot and the host must copy it successfully. The archive timer checks for new dumps every 30 minutes. Use `systemctl status medivault-archive.service` and verify actual S3 objects using a separate operator role. Upload markers prevent repeat copies of the same completed file. Test [database recovery](RELEASE.md#restore-drill) and the [matching document archive](OPERATIONS.md#migration-and-recovery). Keep an independent protected copy. Neither RDS backups nor PostgreSQL dumps contain the application keys or external document bytes.
- For host bundle changes compare `python3 ops/aws/prepare.py --fingerprint` with `/opt/medivault/host.id`. Updating EC2 user data alone does not reinstall the files on an existing host. Use a controlled host replacement with validated escrow and a maintenance window. Revisit hardware capacity, OS patching, database growth, external uptime checks, provider callbacks and the [pilot checklist](MVP_STATUS.md#remaining-before-a-real-pilot) before launch.
- For a failed release, disable future deployments. Inspect the SSM command and actual running containers. The `current` link changes after deployment checks pass. Use the [rollback guidance](RELEASE.md#monitoring-and-failed-releases) for schema compatibility. Closing ingress does not stop costs. Decommissioning requires separate review of deletion protection, snapshots, retained objects and keys.
