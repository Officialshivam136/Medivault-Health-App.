# MediVault

[![Validate and release MediVault](https://github.com/Officialshivam136/Medivault-Health-App./actions/workflows/release.yml/badge.svg?branch=main&event=push)](https://github.com/Officialshivam136/Medivault-Health-App./actions/workflows/release.yml)

MediVault lets patients keep their health records in one place, choose what a doctor can see, and book care from the web or their phone. Verified clinicians can manage appointments and issue structured prescriptions. Administrators manage clinician verification, clinics, and subscription billing.

**[Open the patient demo](https://medivault-preview.pages.dev/demo/)** · [Quick start](#quick-start) · [Try the workflow](#try-the-workflow) · [Patient tools](#more-patient-tools) · [Flutter apps](#3-run-the-flutter-apps) · [API reference](docs/API.md) · [Verify locally](#verify-locally) · [Deployment status](#deployment-status)

The public preview uses sample data. For sign-in, shared appointments, and the notification centre, run the Next.js web app and NestJS API locally. The web app and both Flutter apps share one PostgreSQL database through the API. Use synthetic patient information and files for all demos and tests.

![MediVault patient demo showing health ID, recent records, medication, and access requests](docs/images/patient-wallet.webp)

## What you can do

| Workspace | Features |
| --- | --- |
| **Patient wallet** | Upload reports and prescriptions, search and filter records on the web, and track medications, allergies, and conditions. Review access history and approve, deny, or revoke requests. |
| **Data and privacy** | Export wallet data, sign out across devices, or submit and withdraw an account deletion request from the web profile. |
| **Family** | Maintain separate journals for dependents or request a 30-day, read-only overview from an adult patient. Either person can end the connection. |
| **Emergency card** | Choose which details to share through an expiring QR code and revoke it from the wallet. Anyone with the link can open it until it expires or is revoked. |
| **Report highlights** | Select key passages from searchable PDFs, English report images, and record notes on the API server. Compare the excerpts against the original. |
| **Clinicians** | Apply for verification, request access, and record consultations and prescriptions with treatment permission. The original clinician can submit corrections. Patients can compare versions on the web and in Flutter. |
| **Appointments** | Publish half-hour slots as a verified clinician. Patients can book, reschedule, cancel, and track follow-ups on the web or in Flutter. |
| **Notifications** | Filter unread updates and open the related screen. The Flutter patient app supports optional [background alerts](#background-notifications) for appointments, follow-ups, medicine reminders, and doctor access requests. |
| **Administrators** | Review clinician applications, manage clinics and memberships, and create, assign, renew, or cancel subscription plans. |
| **Clinic billing** | Review invoices, delegate billing access, and exercise hosted payments, autopay, refunds, and GST document workflows in test mode. |

**Booking a visit does not grant access to medical records.** Patients review the requested categories, date range, and expiry before approving or denying access. Recording a consultation or issuing a prescription requires treatment permission.

Uploaded reports, prescriptions, and clinician credentials are encrypted before storage. The API checks authorization on download. See [private documents](docs/OPERATIONS.md#private-documents) for scanning, key management, migration, and recovery.

## Preview

| Patient consent | Clinician records |
| --- | --- |
| ![Patient reviews the requested categories, purpose, and expiry](docs/images/patient-consent.webp) | ![Clinician demo displays records covered by an approved grant](docs/images/clinician-view.webp) |

<details>
<summary>Family profiles and dependent journals</summary>

![Family workspace with a dependent profile form and a separate adult account option](docs/images/family-profiles.png)

</details>

<details>
<summary>Flutter patient wallet</summary>

<img src="docs/images/patient-flutter.webp" alt="Flutter patient wallet showing the Health ID and medical history" width="300">

</details>

## Quick start

Use Git, Node.js 24 and npm to match CI. For mobile development, use a Flutter SDK that includes Dart 3.14 or later in the 3.x series and the SDK for your target device. The local API can launch embedded PostgreSQL or connect to an existing development database.

### 1. Clone and install

```bash
git clone https://github.com/Officialshivam136/Medivault-Health-App..git medivault
cd medivault
npm ci
npm --prefix backend ci
```

### 2. Start the API and web app

Run each command from the repository root in a separate terminal.

```bash
npm run api
```

```bash
npm run dev
```

| Address | Workspace |
| --- | --- |
| [localhost:3000](http://localhost:3000) | Authenticated patient, clinician, and administrator workspaces |
| [localhost:3000/demo](http://localhost:3000/demo) | Sample patient wallet with synthetic data |
| [localhost:3000/clinic](http://localhost:3000/clinic) | Browser-local clinician demo |
| [localhost:3000/apply](http://localhost:3000/apply) | Clinician application |

Open the [API health check](http://localhost:3000/api/v1/health) through the web app. A working connection returns `{"status":"ok"}`. The API listens at `http://127.0.0.1:43189/api/v1` by default. Set `API_ORIGIN` on the web server if the API uses a different address.

The embedded database listens on port `55432`. Set `DATABASE_URL` to use a separate development database. Preserve `backend/.local/` across restarts. It contains local database files, encrypted uploads, and the key needed to read them. Keep this directory and provider credentials out of Git.

### 3. Run the Flutter apps

Keep the API running. Both clients live in the same Flutter project.

```bash
cd apps/patient_mobile
flutter pub get
flutter devices
```

Choose an app and run its command from `apps/patient_mobile`.

| App | Run command | First sign-in |
| --- | --- | --- |
| [Patient wallet](apps/patient_mobile/lib/main.dart) | `flutter run -t lib/main.dart` | Register a patient or sign in with an existing patient account. |
| [MediVault Doctor](apps/patient_mobile/lib/doctor.dart) | `flutter run -t lib/doctor.dart` | Complete [clinician verification](docs/OPERATIONS.md#doctor-onboarding-and-admin-review) on the web. Sign in with the approved account. |

Both Android apps can be installed on one device. The [mobile setup guide](apps/patient_mobile/README.md#run-locally) covers emulator routing, USB forwarding, and HTTPS. The [doctor app](apps/patient_mobile/README.md#doctor-app) supports single-item prescriptions. Use the web workspace for multi-item prescriptions, corrections, and clinic administration.

## Try the workflow

**For a quick preview**, open the [sample wallet](http://localhost:3000/demo), review a request in **Sharing**, and approve it. Open the [clinician demo](http://localhost:3000/clinic) in the same browser profile and view the authorized records. Revoke the grant from the wallet to see the clinician view update. This preview uses browser storage and synthetic data.

**For the API-backed workflow**, use separate browser profiles for each role.

1. Register a patient on the [local sign-in page](http://localhost:3000), upload a sample report, and copy the MediVault Health ID.
2. [Provision an administrator](docs/OPERATIONS.md#doctor-onboarding-and-admin-review). Submit a [clinician application](http://localhost:3000/apply) and review it from the administrator account.
3. In the doctor app, open **Access → Request access** and enter the patient's Health ID. Select **Consultation**, **Prescription**, and **Request treatment permission**. Use a date range that includes the visit.
4. As the patient, review and approve the request. Refresh the doctor app and select **Open authorized records**, **Record consultation**, then **Include prescription**.
5. Issue the prescription and open it in the patient's **Prescriptions** tab. To check version history, [submit a correction on the web](docs/OPERATIONS.md#correcting-a-clinical-record). Finally, revoke the grant as the patient and refresh the doctor app to verify access has ended.

**To try a visit**, use two signed-in browser profiles on [localhost](http://localhost:3000).

1. As a verified clinician, open **Appointments** and publish one or more 30-minute slots for your practice or clinic. The calendar uses India Standard Time.
2. As a patient, select **Book a visit** on Overview. Choose the doctor, clinic, date and time, then confirm. Use **Appointments** (**Visits** on smaller screens) to reschedule or cancel.
3. Open the bell on either account to see the update. Booking shares the patient's name and Health ID with the doctor. Access to records still requires a separate request and patient approval.
4. Add a personal reminder or choose a follow-up date when recording a consented consultation. The patient can book the follow-up, mark it done or dismiss it. The bell includes a reminder preference. In-app alerts appear on the web and in the [Flutter patient app](apps/patient_mobile/README.md#appointments-and-notifications).

## More patient tools

See the [patient API routes](docs/API.md#family-medicines-and-emergency-access) for request fields, response details, and access rules.

In the web app, open **Profile → Data and privacy** and confirm your current password. **Download wallet** saves a JSON copy of your records, profile, medicines, consent history and appointments. Download original attachments separately from **Records**. **Sign out everywhere** ends active sessions and removes registered push devices. **Request account deletion** sends a request to the administrator for review. You can withdraw it while your account remains active.

- Open **Family** on the web overview or **Family & emergency** in Flutter. A dependent journal contains separate dated entries for visits, medicines, and reports. An adult must approve a request before you can see their record titles, dates, categories, and current medication details. Files and clinical notes stay private.
- Open **Emergency QR** to select a contact or profile fields. Save the code when it appears. The card contains a snapshot, so replace it after profile changes. Anyone with the code can view those details until expiry, replacement, or revocation. The default link opens on the development computer. For [cross-device scans](docs/OPERATIONS.md#emergency-cards), set the backend's `PUBLIC_WEB_ORIGIN` to the HTTPS website serving the same API.
- In **Medications**, add up to six daily reminder times in IST to a current medicine. Moving it to previous clears the schedule. Alerts expire after one hour. Check the reminder preference in the bell.
- Search by doctor, specialty, clinic, or city when booking. Results cover verified doctors with available times. Individual practices may have no city or specialty on file.
- In **Records**, expand a lab report, imaging report, or discharge summary and select **Summarize report**. Local OCR and extractive ranking return source passages. Check the full report with a clinician. Image-only PDFs need a searchable copy, an image upload, or a record note.
- Switch between English and Hindi on sign-in and in the patient dashboard. Translation coverage is partial. Medical content remains in its original language.

## Background notifications

The web and Flutter inboxes work without Firebase. On a configured Android or iOS build, open the bell, enable **Background notifications**, and grant device permission. Alerts use generic lock-screen text. Tapping one opens the authenticated inbox. Turning off scheduled reminders leaves booking changes and doctor access requests enabled.

| Goal | Setup |
| --- | --- |
| Use the inbox locally | Leave `PUSH_PROVIDER` unset. The API stores updates and scheduled reminders in PostgreSQL. |
| Test background delivery locally | Follow the [simulator setup](docs/PUSH.md#local-check-without-cloud-credentials). It runs a second API on port `43192` and checks simulated deliveries, device registration changes, logout, and opt-out. |
| Test on a phone | [Configure Firebase and the backend sender](docs/PUSH.md#enable-firebase-later), set up APNs for iOS, and run the [device checks](docs/PUSH.md#device-acceptance-check). |

## Repository layout

| Path | Purpose |
| --- | --- |
| [`apps/patient_web`](apps/patient_web) | Next.js patient, clinician, and administrator workspaces |
| [`apps/patient_mobile`](apps/patient_mobile) | Flutter patient and doctor apps with a shared API client |
| [`backend`](backend) | NestJS REST API and PostgreSQL schema |
| [`packages/health-domain`](packages/health-domain) | Shared domain types, JSON schema, and demo fixtures |
| [`tests`](tests) | Playwright browser and API scenarios |
| [`docs/API.md`](docs/API.md) | Versioned API contracts, authorization, and billing lifecycle |
| [`docs/OPERATIONS.md`](docs/OPERATIONS.md) | Account provisioning, document recovery, clinic billing, and GST setup |
| [`docs/PUSH.md`](docs/PUSH.md) | Background delivery, local testing, Firebase, and APNs |
| [`docs/RELEASE.md`](docs/RELEASE.md) | Host configuration, protected releases, backup rotation and recovery drills |
| [`docs/AWS.md`](docs/AWS.md) | Mumbai infrastructure, local rehearsal, release permissions and recovery |
| [`ops/`](ops) | Caddy HTTPS, encrypted PostgreSQL backups, Docker tests and an optional AWS Mumbai deployment |
| [`.github/workflows/release.yml`](.github/workflows/release.yml) | Continuous integration, image publishing and optional production deployment |

## Verify locally

For an isolated run, install dependencies as described above. Use Node 24, Flutter with Dart 3.14+, PowerShell 7, and a Docker engine configured for Linux containers. Run the following commands separately on machines with limited memory.

| Command | Coverage |
| --- | --- |
| `npm run verify` | Fresh PostgreSQL, migrations, NestJS, backend tests, production Next.js build and Playwright including simulated billing, refunds and GST |
| `npm run verify:mobile` | Flutter patient and doctor workflows, care tools and simulated push against an isolated backend |
| `npm run verify:docker` | HTTPS reverse proxy, production containers, database TLS, separate roles, email challenge replay, session controls, encrypted backup and restore |
| `npm run verify:docker -- --aws` | Adds the Mumbai Compose configuration, first-time PostgreSQL role setup and a repeat preflight while the API stays online |

For the AWS rehearsal, follow the [Python and Docker setup](docs/AWS.md#local-rehearsal) first. It runs against disposable local services with synthetic data. No AWS account or domain is needed.

Install Chromium with `npx playwright install chromium` or set `PLAYWRIGHT_CHANNEL=chrome` if Chrome is already installed. See the [release and recovery guide](docs/RELEASE.md) for ports, test fixtures and recovery instructions.

From the repository root, keep the development API running with embedded PostgreSQL for the recovery and push tests.

```bash
npm run lint
npm run typecheck
npm --prefix backend run typecheck
npm --prefix backend run test:config
npm --prefix backend run test:documents
npm --prefix backend run test:recovery
npm --prefix backend run test:push
npm test
npm run build
```

The document recovery test uses temporary tables on embedded development PostgreSQL. See [document operations](docs/OPERATIONS.md#private-documents) for scanner setup, encryption keys, backup and recovery.

Start the development API and web app before running the browser suite.

```bash
npx playwright install chromium
npm run test:e2e
```

For a focused browser run, use the default local ports and embedded PostgreSQL. These tests cover doctor search, booking, follow-ups, the inbox, family permissions, medicine reminders, emergency card revocation, and report extraction.

```bash
npx playwright test tests/appointments.spec.ts tests/patient-tools.spec.ts --workers=1
```

The suite provisions synthetic accounts, so use a development database. Provider simulations are opt-in and documented in the [operator guide](docs/OPERATIONS.md).

For Flutter, run these checks from the repository root after installing mobile dependencies.

```bash
cd apps/patient_mobile
flutter analyze
flutter test
```

The live Flutter tests run separately from `flutter test`. On Windows, keep the API running with embedded PostgreSQL and run the following commands in PowerShell from `apps/patient_mobile`. The scripts create synthetic accounts and use real API sessions.

| Command | What it checks |
| --- | --- |
| `./test-live.ps1` | Patient sign-in, wallet, visits, follow-ups, medications, and consent |
| `./test-live.ps1 -PatientTools` | Language switching, dependent journal, emergency QR creation and revocation, report highlights, and daily medicine reminders |
| `./test-live.ps1 -DoctorApp` | Doctor sign-in, patient approval, consultation, prescription delivery, and revocation |
| `./test-live.ps1 -TestPush` | Simulated alert delivery and device registration. Start the [second local API](docs/PUSH.md#local-check-without-cloud-credentials) first. |

To build both Android debug APKs in PowerShell, save the first build before Flutter reuses its output path. These commands target the Android emulator. For a physical phone, use the [USB setup](apps/patient_mobile/README.md#run-locally) and pass the same `API_ORIGIN` to both builds.

```powershell
flutter build apk --debug -t lib/main.dart
Copy-Item build/app/outputs/flutter-apk/app-debug.apk build/medivault-patient-debug.apk
flutter build apk --debug -t lib/doctor.dart
Copy-Item build/app/outputs/flutter-apk/app-debug.apk build/medivault-doctor-debug.apk
```

## Deployment status

Follow [GitHub Actions](https://github.com/Officialshivam136/Medivault-Health-App./actions/workflows/release.yml) for the latest results. The [release guide](docs/RELEASE.md) covers environment protection, private configuration, monitoring, rollback and encrypted database recovery.

**AWS deployment is disabled.** Pushes to `main` run validation only. Keep the repository variable `MV_DEPLOY_ENABLED=false` during development. The [Mumbai template](ops/aws/mumbai.yaml) also defaults to `PublicIngress=off` and `EnableReleases=off`.

The [AWS Mumbai guide](docs/AWS.md) covers the Docker host, private RDS PostgreSQL instance and separate S3 buckets for documents and encrypted backups. A green validation run checks the configuration and local workflows. Live IAM permissions, alert delivery, DNS and recovery still need staging verification.

| Trigger | What runs |
| --- | --- |
| Pull request, push to `main`, or manual validation | Three jobs cover the web and API, Flutter, and Docker HTTPS with AWS template checks and database recovery. |
| Push of a `v*` tag | After all checks pass, GitHub publishes the tested web, API and backup images to GHCR. |
| Protected production deployment | Requires a version release, a provisioned host and `MV_DEPLOY_ENABLED=true`. Select `MV_DEPLOY_TARGET=aws` for GitHub OIDC and Systems Manager, or `ssh` for the SSH deployment. |

Production uses a separate migration owner, restricted runtime and backup accounts, and verified TLS for PostgreSQL. The backup worker encrypts a daily snapshot using an age public key. Store the recovery identity separately and arrange off-host copies of the snapshots and the [document archive](docs/OPERATIONS.md#migration-and-recovery).

The [Cloudflare Pages preview](https://medivault-preview.pages.dev/demo/) shows the sample wallet. The authenticated MVP runs locally. Review the [pilot checklist](docs/MVP_STATUS.md#remaining-before-a-real-pilot) before hosting it with real data.

| Area | Current status |
| --- | --- |
| Web, API, and Flutter | Local workflows use PostgreSQL. Android debug builds are available through the build command above. Release signing and physical device validation remain open. |
| Mobile push | Local delivery simulation is tested. Firebase project setup, APNs credentials, and real background delivery tests are pending. |
| Documents | Local encryption and recovery tests are available. Validate the production S3 bucket, ClamAV scanner, and backup restoration in staging. |
| Clinic billing and GST | Razorpay test checkout and simulated GST e-invoicing have been exercised. Live collections and IRP submission require provider setup and validation. |
| Health identity | Patients use an internal MediVault Health ID. ABDM/ABHA integration is deferred until sandbox access is available. |

For a deployment, follow the [production preflight guide](docs/OPERATIONS.md#production-release-preflight). With the target environment configured and `NODE_ENV=production`, run `npm --prefix backend run preflight` before starting the API.

## Feedback and support

Open a [GitHub issue](https://github.com/Officialshivam136/Medivault-Health-App./issues) for bugs or feature requests. Include reproduction steps and synthetic examples.
