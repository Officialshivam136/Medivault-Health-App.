# MediVault

The root page is the authenticated patient and clinician workspace. Next.js calls the NestJS REST API through its same-origin /api/v1 proxy. PostgreSQL persists accounts, hashed session credentials, medical record entries, consent requests and consent events. The older local sample wallet remains available at /demo.

## Start

Install with npm install at the repository root and npm --prefix backend install. Run npm run api and npm run dev in separate terminals. Open http://localhost:3000.

The API defaults to http://127.0.0.1:43189. Set API_ORIGIN on the web server to change the proxy destination. Set DATABASE_URL on the API to use an existing PostgreSQL database. For local development without a database URL, the launcher initializes a persistent loopback PostgreSQL instance on port 55432 under backend/.local. Production mode requires DATABASE_URL and HTTPS for session cookies.

## Accounts

Create a patient account from the sign-in screen. Registration assigns a random internal health ID. Login currently uses a mobile number and password. Phone ownership verification is pending.

For a clinician, an operator must first verify the professional identity and clinic. Set DOCTOR_NAME, DOCTOR_PHONE, DOCTOR_PASSWORD and DOCTOR_CLINIC privately in the process environment, then run npm --prefix backend run provision-doctor. This creates a clinician account in the configured database. Public registration creates patients only.

## End-to-end workflow

1. Register as a patient, add a dated medical record and copy the health ID.
2. Sign in as a provisioned clinician in a separate browser profile. Request specific categories, purpose, record dates and expiry.
3. In the patient workspace, refresh Sharing and approve or reject the request.
4. In the clinician workspace, refresh and open the approved request. Revocation blocks subsequent reads. The open clinician viewer polls every five seconds.

See docs/API.md for the mobile and web interface. Run npm run lint, npm run typecheck, npm --prefix backend run typecheck, npm test and npm run build. With a local test API running, run npm run test:e2e. Install Playwright Chromium or set PLAYWRIGHT_CHANNEL=msedge. Live tests create random synthetic accounts, records and grants in the configured database. Use a dedicated development database.

## Current scope

The live path supports registration, login, logout, medical records with PDF, JPEG or PNG attachments, patient-reported medication statements and category-scoped clinician sharing. Profile editing and administration in the sample wallet still use synthetic browser data. OTP delivery, recovery, private object storage, structured prescribing, organization administration, external professional verification and ABDM integration remain separate milestones. Use synthetic information pending a production security review.


## Clinician consultations and prescriptions

Include DOCTOR_REGISTRATION_NUMBER when provisioning a verified prescriber. For an existing verified clinician missing this field, set DOCTOR_PHONE and DOCTOR_REGISTRATION_NUMBER after verification, then run npm --prefix backend run set-registration. Open a clinician session, request Consultation and Prescription categories and select the treatment permission. After the patient approves, refresh the clinician workspace and choose Start consultation. Completing the form creates the dated patient wallet entries. The same completion endpoint supports native applications and duplicate-safe retries.

## Doctor onboarding and admin review

Doctors can use **Apply as a doctor** on the sign-in screen. Submit registration evidence, council, license number, specialization and clinic. After rejection, sign in to see feedback and submit corrected details. Refresh the registration status after approval to enter the clinician workspace.

Provision review administrators with npm --prefix backend run provision-admin. Supply ADMIN_NAME, ADMIN_PHONE, ADMIN_PASSWORD (12–128 characters) and ADMIN_TOTP_SECRET (32 uppercase base32 characters generated securely and enrolled in the administrator's authenticator). Supply a persistent high-entropy ADMIN_MFA_KEY in production and for external databases without a local development key. Provisioning and the API must use the same key. The local development database key supplies the fallback. Keep these credentials outside source control.

Sign in at the root page with the administrator's mobile number, password and authenticator code. Review the credential against the issuing council, download the document, and record the finding and decision. Verification is a human review workflow. Automatic council/HPR verification and malware scanning remain pending.

## Clinic management

The administrator workspace includes **Clinic management**. Create a clinic, select it, and add an approved doctor. Doctors select their active clinic affiliation when requesting patient consent. Removing a membership blocks access under that affiliation. An independent grant or a grant through another clinic retains its own consent scope.

## Clinic subscriptions

In the administrator workspace, create an INR plan, refresh the clinic list after creating a clinic, and assign the plan. **Renew one term** extends the current end date. **Cancel at term end** schedules the subscription to end on its existing date. Subscription administration does not affect clinical access permissions.

## Payment collection

Set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET on the backend. Register the public HTTPS /api/v1/billing/razorpay/webhook endpoint for payment_link.paid, payment_link.cancelled and payment_link.expired. Use Razorpay test credentials and a staging webhook before enabling live collection. No payment card or bank details are entered in MediVault. Run npm --prefix backend run billing:run to trigger an invoice scan manually.

For a local end-to-end run, start the backend with PAYMENT_MODE=mock and run the browser suite with the same setting. The simulator is disabled in production. To exercise signed webhook verification and replay in that same local test, also set the same dedicated test RAZORPAY_WEBHOOK_SECRET for the API and the test runner. Do not use live secrets in tests.

## Razorpay recurring autopay

Enable Razorpay Subscriptions and create a matching monthly provider plan for each local plan you want to offer. Set RAZORPAY_AUTOPAY_PLANS to a JSON mapping of MediVault plan UUIDs to Razorpay plan IDs. The API checks amount, INR currency and interval before creating a mandate. Subscribe the existing HTTPS billing webhook to the subscription events in docs/API.md, keeping the payment-link events enabled for manual checkout.

Clinic billing delegates can choose **Authorize autopay** in the Billing tab and complete provider authorization. Administrators can select the clinic in **Clinic subscriptions** to view payment and retry history. The provider owns charge retries. Use its dashboard to investigate a stuck setup or payment requiring reconciliation. A timed-out creation stays reserved to avoid creating a second mandate. The provider subscription notes contain medivault_mandate for correlation. Do not enable live autopay until the mandate, charge, retry and cancellation lifecycle has passed in Razorpay test mode.

## Subscription refunds

In **Clinic subscriptions**, select a clinic and open **Issue refund** on a paid invoice. The amount defaults to the remaining refundable balance. Enter a smaller amount for a partial refund, record a reason, and confirm. Use **Check refund status** for pending or unresolved submissions. Clinic billing delegates see the history in Billing. Subscribe the existing Razorpay webhook to refund.created, refund.processed and refund.failed. Local tests use mock refunds and signed simulated webhook events.

## GST documents

Set GST_SUPPLIER_PROFILE in the backend environment with name, gstin, address, state, sac, rate_bps (1800 represents 18%), local_tax (SGST or UTGST) and reverse_charge (false for this workflow). Use the actual registered supplier details and verified classification and rate. Prices in this workflow are GST-inclusive.

In the administrator workspace, select the clinic under **Clinic subscriptions**, save its GST recipient profile and confirm issuance under **GST documents**. Issue the original before issuing a credit note for a processed refund. Administrators and clinic billing delegates can view and download the documents. Issued PDFs keep their original data after a profile edit. Treat the supplied configuration as accounting input and complete any required signing, e-invoicing or return filing outside this workflow.

## GST e-invoicing through ClearTax

Configure GST_SUPPLIER_PROFILE and review the issued GST document first. Set IRP_MODE to sandbox for staging or production for live, and set IRP_CLEARTAX_TOKEN to the relevant ClearTax EInvoice workspace token. In production, supply IRP_SIGNING_PUBLIC_KEY as the IRP verification public key or certificate in PEM, with real newlines or escaped newline sequences. Use the correct signing root for the selected provider and environment. The sandbox token and GSTINs must belong to the provider test account.

In **GST documents**, choose **Submit to IRP**, confirm the supplier and recipient city and PIN, then use **Check IRP status** for a registered document. For uncertain responses, reconcile with the portal's IRN or retry the same saved document. The registered PDF is separate from the original. Credit notes require an original registered invoice.

For local simulation, use IRP_MODE=mock with the same value in the test process. The mock signs synthetic data with a process-local test key and marks the PDF as unsuitable for tax use. Mock mode is disabled in production. This adapter must be tested with the actual ClearTax sandbox account before real filings. The GST API documentation describes the supported domestic B2B workflow.

## Flutter patient app

The Flutter app is in apps/patient_mobile. It uses native bearer sessions with the same records, attachment and consent endpoints as the web wallet. See apps/patient_mobile/README.md for Android, iOS and Windows setup and the live PostgreSQL integration test.
