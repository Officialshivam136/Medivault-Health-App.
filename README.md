# MediVault

A patient health wallet and clinician workspace with patient-controlled record sharing, structured prescriptions, and clinic subscription billing. The repository includes a Next.js web app, a Flutter patient app, and a NestJS API backed by PostgreSQL.

[Quick start](#quick-start) · [Try the workflow](#try-the-workflow) · [Flutter setup](apps/patient_mobile/README.md) · [API reference](docs/API.md) · [MVP status](docs/MVP_STATUS.md) · [Operator guide](docs/OPERATIONS.md)

![MediVault patient demo showing health ID, recent records, medication, and access requests](docs/images/patient-wallet.webp)

*Screenshots use synthetic data. The web showcase is available locally at [/demo](http://localhost:3000/demo).*

## What you can do

| Workspace | Features |
| --- | --- |
| **Patients** | Create a health wallet, recover access through verified email, upload and download medical records, track current and previous medications, record allergies and conditions, and approve, deny, or revoke clinician access. Review data access history and clinician-authored prescriptions. |
| **Clinicians** | Apply for verification, request scoped access, and record or correct consultations and prescriptions with explicit treatment permission. Patients can review the full correction history. |
| **Appointments** | Verified clinicians publish availability on the web. Patients can book, reschedule, cancel and track follow-ups on the web or in Flutter. The notification centre shows visit changes, reminders, access updates and new or corrected records. |
| **Administrators** | Review clinician applications, manage clinics and memberships, and create, assign, renew, or cancel subscription plans. |
| **Clinic billing** | Review invoices, delegate billing access, and exercise hosted payments, autopay, refunds, and GST document workflows in test mode. |

## Preview

| Patient consent | Clinician records |
| --- | --- |
| ![Patient reviews the requested categories, purpose, and expiry](docs/images/patient-consent.webp) | ![Clinician demo displays records covered by an approved grant](docs/images/clinician-view.webp) |

<details>
<summary>Flutter patient wallet</summary>

<img src="docs/images/patient-flutter.webp" alt="Flutter patient wallet showing the Health ID and medical history" width="300">

</details>

## Quick start

**Prerequisites** · Git, Node.js 22+ and npm. For the mobile client, install Flutter and the SDK for your target device. The local API can launch embedded PostgreSQL, or it can connect to an existing development database.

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

The API listens on `http://127.0.0.1:43189` by default and uses the `/api/v1` base path. The local database persists under `backend/.local` on port `55432`. Set `DATABASE_URL` for a separate PostgreSQL database or `API_ORIGIN` on the web server if the API uses a different address. Keep secrets in the backend environment.

### 3. Run the Flutter client

Start the API first, then select a Flutter target.

```bash
cd apps/patient_mobile
flutter pub get
flutter devices
flutter run
```

The [mobile setup guide](apps/patient_mobile/README.md) covers Android emulator routing, USB forwarding, HTTPS configuration, and building the APK. The patient app also provides profile, allergy, condition, and access-history screens against the same API.

## Try the workflow

**For a quick preview**, open the [sample wallet](http://localhost:3000/demo), review a request in **Sharing**, and approve it. Open the [clinician demo](http://localhost:3000/clinic) in the same browser profile and view the authorized records. Revoke the grant from the wallet to see the clinician view update. This preview uses browser storage and synthetic data.

**For the API-backed workflow**, register a patient on the [local sign-in page](http://localhost:3000) and copy the Health ID. Provision an administrator and submit a clinician application from a separate browser profile. After the application is approved, the clinician requests access using the patient's Health ID. The patient approves the requested categories and, when requested, treatment permission. The clinician can then record a consultation and issue a prescription that appears in the patient wallet.

**To try a visit**, use two signed-in browser profiles on [localhost](http://localhost:3000).

1. As a verified clinician, open **Appointments** and publish one or more 30-minute slots for your practice or clinic. The calendar uses India Standard Time.
2. As a patient, select **Book a visit** on Overview. Choose the doctor, clinic, date and time, then confirm. Use **Appointments** (**Visits** on smaller screens) to reschedule or cancel.
3. Open the bell on either account to see the update. Booking shares the patient's name and Health ID with the doctor. Access to records still requires a separate request and patient approval.
4. Add a personal reminder or choose a follow-up date when recording a consented consultation. The patient can book the follow-up, mark it done or dismiss it. The bell includes a reminder preference. In-app alerts appear on the web and in the [Flutter patient app](apps/patient_mobile/README.md#appointments-and-notifications).

See the [operator guide](docs/OPERATIONS.md) for account provisioning, clinic administration, payment testing, and GST e-invoicing. Optional [background notifications](docs/PUSH.md) connect the Flutter patient app to Firebase Cloud Messaging. The default local build uses the inbox until a project is configured.

## Repository layout

| Path | Purpose |
| --- | --- |
| [`apps/patient_web`](apps/patient_web) | Next.js patient, clinician, and administrator workspaces |
| [`apps/patient_mobile`](apps/patient_mobile) | Flutter patient wallet |
| [`backend`](backend) | NestJS REST API and PostgreSQL schema |
| [`packages/health-domain`](packages/health-domain) | Shared domain types, JSON schema, and demo fixtures |
| [`tests`](tests) | Playwright browser and API scenarios |
| [`docs/API.md`](docs/API.md) | Versioned API contracts, authorization, and billing lifecycle |

## Verify locally

```bash
npm run lint
npm run typecheck
npm --prefix backend run typecheck
npm --prefix backend run test:config
npm --prefix backend run test:documents
npm --prefix backend run test:recovery
npm test
npm run build
```

The document recovery test uses temporary tables on embedded development PostgreSQL. See [document operations](docs/OPERATIONS.md#private-documents) for scanner setup, encryption keys, backup and recovery.

Start the development API and web app before running the browser suite.

```bash
npx playwright install chromium
npm run test:e2e
```

With both servers running on the default local ports, run `npx playwright test tests/appointments.spec.ts --workers=1` for the booking, follow-up and inbox workflow. It uses embedded development PostgreSQL, creates synthetic accounts and a clinic, and withdraws the test doctor's remaining slots on exit.

The suite provisions synthetic accounts, so use a development database. Provider simulations are opt-in and documented in the [operator guide](docs/OPERATIONS.md). The [Flutter guide](apps/patient_mobile/README.md#verify) covers analysis, unit tests, the Android debug build, and the API-backed patient test.

## Deployment status

The authenticated application requires a running NestJS API and PostgreSQL. A static GitHub Pages showcase can introduce the project. Use synthetic records in demos and test environments. The API checks required production settings at startup; run `NODE_ENV=production npm --prefix backend run preflight` in the target environment. Razorpay and ClearTax features have been exercised in simulation. Provider sandbox validation, production security review, and ABDM/ABHA integration remain pending.

## Feedback and support

Open a [GitHub issue](https://github.com/Officialshivam136/Medivault-Health-App./issues) for bugs or feature requests. Include reproduction steps and synthetic examples.
