# MediVault operator guide

Start with the [repository setup](../README.md#quick-start). Use synthetic accounts and data throughout local development and pre-production exercises.

## Production release preflight

Follow [deployment and database recovery](RELEASE.md) for the container stack, least-privilege roles and release steps. Production requires `sslmode=verify-full` in the PostgreSQL connection URL and a canonical `PUBLIC_WEB_ORIGIN` such as `https://health.example.org`. Run migrations as the schema owner and verify the ledger before starting the API. Production cookie-authenticated writes require a matching Origin or Referer. Native clients can send a bearer token without cookies or browser headers.

Patients can request a wallet JSON export, sign out everywhere or submit and withdraw a deletion request under **Profile → Data and privacy**. Attachments remain available separately through Records. Administrators can review open requests. Identity checks, retention decisions, fulfillment, and patient communication require an operator. The request itself keeps the account and records intact.

Set `NODE_ENV=production`, `DATABASE_URL`, `GMAIL_SMTP_USER`, `GMAIL_SMTP_APP_PASSWORD`, and a persistent `ADMIN_MFA_KEY` with at least 32 characters. Configure the [private document settings](#private-documents) below. Configure all three Razorpay values together if billing is enabled. Configure `IRP_MODE`, `IRP_CLEARTAX_TOKEN`, and `IRP_SIGNING_PUBLIC_KEY` together for GST registration. Mock payment and IRP modes are rejected at production startup. Run `npm --prefix backend run preflight` in the repository or `node dist/preflight.js` in the built container. This checks required settings without printing their values or contacting providers.

Put the API behind HTTPS and restrict access to PostgreSQL. The API now sends no-store and defensive response headers; its HSTS header applies when `NODE_ENV=production` and assumes the public endpoint uses HTTPS. Test a database backup and restore, payment webhooks, email delivery, and IRP registration on staging before using real patient data. Review [MVP status](MVP_STATUS.md) for the remaining clinical and operational launch blockers.

## Emergency cards

Set `PUBLIC_WEB_ORIGIN` on the API to the trusted HTTPS web origin serving the same database. The development fallback is `http://localhost:3000`. Public scans require a connection to the website and API. Verify the viewer on a second device before sharing codes. Disable request-body logging on the viewer endpoint and keep analytics away from the emergency route. A screenshot or saved copy of an opened card cannot be recalled by revoking the code. The snapshot remains fixed until replacement. Expiry blocks new views. Revoke or replace the card to remove the previous snapshot from the active table.

## Private documents

New reports, uploaded prescriptions and doctor credentials are encrypted with AES-256-GCM and stored under random object IDs. PostgreSQL holds each reference, version where applicable, and the SHA-256 checksum. Downloads go through the authorized API. A configured scanner runs before parsing uploads and before returning downloaded bytes. Keep storage, backups and scanner traffic private.

### Local development

The default store is `backend/.local/documents`. The backend generates a separate binary key at `backend/.local/document-key` on first use. Preserve the key across restarts. Store a protected copy separately from backups. Changing the key makes existing files unreadable. Use `DOCUMENT_DIRECTORY` to choose a different private directory. Avoid public web folders.

Set `CLAMD_HOST` and optionally `CLAMD_PORT` (default 3310) for [ClamAV INSTREAM](https://docs.clamav.net/manual/Usage/ClamdProtocol.html). Alternatively on an English Windows development machine, set `DEFENDER_CLI` to the absolute path of [Microsoft Defender MpCmdRun](https://learn.microsoft.com/en-us/defender-endpoint/command-line-arguments-microsoft-defender-antivirus). The Windows adapter checks for a clean scan result and unchanged bytes. A missing, failed or ambiguous result from a configured scanner blocks the operation. With neither setting, development skips scanning. Use synthetic files only.

### Production

In addition to the preflight settings above, provide a persistent random `DOCUMENT_KEY_HEX` (64 hex digits), `DOCUMENT_BUCKET`, `AWS_REGION` and `CLAMD_HOST`. Connect to ClamAV over a protected network and maintain its signature updates. Grant the API role access to read bucket versioning and public access block configuration, put objects and get object versions under `medivault/`. Use the AWS SDK credential chain. The API checks for [S3 versioning](https://docs.aws.amazon.com/AmazonS3/latest/userguide/Versioning.html) and all four bucket public access blocks on startup. Preserve pinned versions in lifecycle rules. Validate the bucket policy, IAM restrictions, scanner availability, and recovery with synthetic data before launch.

### Migration and recovery

Run commands from the repository root using the same database, key and storage settings as the API. In the compiled Docker image, use `node dist/manage-documents.js` with the same action and path. Mount private persistent storage for backup directories.

```sh
npm --prefix backend run documents -- migrate .local/first-migration
npm --prefix backend run documents -- backup .local/snapshot-01
npm --prefix backend run documents -- verify .local/snapshot-01
npm --prefix backend run documents -- restore .local/snapshot-01
```

- Apply database migrations before starting the production API. Older inline attachments remain readable. Run the document `migrate` command during a maintenance window to copy inline files to the configured store and verify a new encrypted archive before committing the change. It leaves existing external references in place.
- For a matching recovery set, pause writes and pair the encrypted archive with a PostgreSQL backup and separately safeguarded key. Each backup or migration requires a fresh directory. Keep an off-machine copy. The archive contains encrypted objects indexed by table and row ID. The database retains the patient relationships and clinical history.
- Restore PostgreSQL in an isolated environment, supply the original key, and run `verify` against the matching archive. This checks every referenced file against the database. `restore` verifies the entire archive first, skips healthy files, and writes fresh objects for unreadable files. It verifies replacements before switching references. Rerun `verify` and test authorized downloads. Confirm infrastructure availability before restoring, since access failures may appear as unreadable files.
- Failed database writes can leave unreferenced encrypted objects. Reconcile them against retained database snapshots before any cleanup. A document restore covers uploaded files only. PostgreSQL recovery, independent key recovery and disaster response require separate exercises.

## Clinician consultations and prescriptions

Include DOCTOR_REGISTRATION_NUMBER when provisioning a verified prescriber. For an existing verified clinician missing this field, set DOCTOR_PHONE and DOCTOR_REGISTRATION_NUMBER after verification, then run npm --prefix backend run set-registration. Open a clinician session, request Consultation and Prescription categories and select the treatment permission. After the patient approves, refresh the clinician workspace and choose Start consultation. Completing the form creates the dated patient wallet entries. The same completion endpoint supports native applications and duplicate-safe retries.

### Correcting a clinical record

The original verified clinician opens **View authorized records**, expands the entry, and chooses **Correct consultation** or **Correct prescription**. With an active treatment grant covering that record, the clinician can submit the updated details and a reason. The patient can open **Records → Version history** to review each change. Scoped clinicians can also view this history. Consent revocation ends their access.

## Doctor onboarding and admin review

Doctors can use **Apply as a doctor** on the sign-in screen. Submit registration evidence, council, license number, specialization and clinic. After rejection, sign in to see feedback and submit corrected details. Refresh the registration status after approval to enter the clinician workspace.

Provision review administrators with npm --prefix backend run provision-admin. Supply ADMIN_NAME, ADMIN_PHONE, ADMIN_PASSWORD (12–128 characters) and ADMIN_TOTP_SECRET (32 uppercase base32 characters generated securely and enrolled in the administrator's authenticator). Supply a persistent high-entropy ADMIN_MFA_KEY in production and for external databases without a local development key. Provisioning and the API must use the same key. The local development database key supplies the fallback. Keep these credentials outside source control.

Sign in at the root page with the administrator's mobile number, password and authenticator code. Review the credential against the issuing council, download the document, and record the finding and decision. Verification is a human review workflow. Automatic council/HPR verification remains pending.

## Clinic management

The administrator workspace includes **Clinic management**. Create a clinic, select it, and add an approved doctor. Doctors select their active clinic affiliation when requesting patient consent. Removing a membership blocks access under that affiliation. An independent grant or a grant through another clinic retains its own consent scope.

## Clinic subscriptions

In the administrator workspace, create an INR plan, refresh the clinic list after creating a clinic, and assign the plan. **Renew one term** extends the current end date. **Cancel at term end** schedules the subscription to end on its existing date. Subscription administration does not affect clinical access permissions.

## Payment collection

Set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET on the backend. Register the public HTTPS /api/v1/billing/razorpay/webhook endpoint for payment_link.paid, payment_link.cancelled and payment_link.expired. Use Razorpay test credentials and a staging webhook before enabling live collection. No payment card or bank details are entered in MediVault. Run npm --prefix backend run billing:run to trigger an invoice scan manually.

For a local end-to-end run, start the backend with PAYMENT_MODE=mock and run the browser suite with the same setting. The simulator is disabled in production. To exercise signed webhook verification and replay in that same local test, also set the same dedicated test RAZORPAY_WEBHOOK_SECRET for the API and the test runner. Do not use live secrets in tests.

## Razorpay recurring autopay

Enable Razorpay Subscriptions and create a matching monthly provider plan for each local plan you want to offer. Set RAZORPAY_AUTOPAY_PLANS to a JSON mapping of MediVault plan UUIDs to Razorpay plan IDs. The API checks amount, INR currency and interval before creating a mandate. Subscribe the existing HTTPS billing webhook to the subscription events in the [API reference](API.md), keeping the payment-link events enabled for manual checkout.

Clinic billing delegates can choose **Authorize autopay** in the Billing tab and complete provider authorization. Administrators can select the clinic in **Clinic subscriptions** to view payment and retry history. The provider owns charge retries. Use its dashboard to investigate a stuck setup or payment requiring reconciliation. A timed-out creation stays reserved to avoid creating a second mandate. The provider subscription notes contain medivault_mandate for correlation. Do not enable live autopay until the mandate, charge, retry and cancellation lifecycle has passed in Razorpay test mode.

## Subscription refunds

In **Clinic subscriptions**, select a clinic and open **Issue refund** on a paid invoice. The amount defaults to the remaining refundable balance. Enter a smaller amount for a partial refund, record a reason, and confirm. Use **Check refund status** for pending or unresolved submissions. Clinic billing delegates see the history in Billing. Subscribe the existing Razorpay webhook to refund.created, refund.processed and refund.failed. Local tests use mock refunds and signed simulated webhook events.

## GST documents

Set GST_SUPPLIER_PROFILE in the backend environment with name, gstin, address, state, sac, rate_bps (1800 represents 18%), local_tax (SGST or UTGST) and reverse_charge (false for this workflow). Use the actual registered supplier details and verified classification and rate. Prices in this workflow are GST-inclusive.

In the administrator workspace, select the clinic under **Clinic subscriptions**, save its GST recipient profile and confirm issuance under **GST documents**. Issue the original before issuing a credit note for a processed refund. Administrators and clinic billing delegates can view and download the documents. Issued PDFs keep their original data after a profile edit. Treat the supplied configuration as accounting input and see the next section for IRP registration. GST return filing is outside this workflow.

## GST e-invoicing through ClearTax

Configure GST_SUPPLIER_PROFILE and review the issued GST document first. Set IRP_MODE to sandbox for staging or production for live, and set IRP_CLEARTAX_TOKEN to the relevant ClearTax EInvoice workspace token. In production, supply IRP_SIGNING_PUBLIC_KEY as the IRP verification public key or certificate in PEM, with real newlines or escaped newline sequences. Use the correct signing root for the selected provider and environment. The sandbox token and GSTINs must belong to the provider test account.

In **GST documents**, choose **Submit to IRP**, confirm the supplier and recipient city and PIN, then use **Check IRP status** for a registered document. For uncertain responses, reconcile with the portal's IRN or retry the same saved document. The registered PDF is separate from the original. Credit notes require an original registered invoice.

For local simulation, use IRP_MODE=mock with the same value in the test process. The mock signs synthetic data with a process-local test key and marks the PDF as unsuitable for tax use. Mock mode is disabled in production. This adapter must be tested with the actual ClearTax sandbox account before real filings. The GST API documentation describes the supported domestic B2B workflow.
## Account verification

Set `GMAIL_SMTP_USER` to the sender Gmail address and `GMAIL_SMTP_APP_PASSWORD` to its app password on the backend. Production startup requires both values. Patients and doctors request a six-digit email code, exchange it for a ten-minute registration token, and then create an account. The backend stores a hash of each code and token and limits resend and verification attempts. Existing accounts continue to sign in with their phone number and password. Administrator sign-in continues to require an authenticator code. Keep the Gmail app password in the hosting platform's secret settings.
