# MediVault implementation status

This tracks the uploaded product build prompt against the working local application. The current target is the end-to-end localhost workflow. ABDM/ABHA is deferred by product decision until sandbox access is available.

## Working locally

| Area | Current implementation |
| --- | --- |
| Patient identity | Patient registration, Gmail email verification when configured, password login and verified-email recovery, PostgreSQL session, internal Health ID, profile and allergies. |
| Health wallet | Patient-reported records, private downloads, medications, patient-reported conditions, clinician-authored consultations and structured prescriptions. |
| Family care | Separate dependent journals and time-limited adult sharing of record metadata and current medicines. Caregivers cannot sign in as a dependent or edit another adult's records. Guardian authority is self-attested in the local MVP. |
| Emergency QR | Patients opt into sharing selected details for up to 30 days. A replacement invalidates the previous code. Local codes target the development computer. |
| Report highlights | Source passages selected with local TextRank, English image OCR and PDF text extraction. No clinical interpretation. Review accuracy, resource limits, and handling of complex documents before pilot use. |
| Medicines and discovery | Up to six reminders daily per current medicine in IST. Patients can filter open slots by doctor, specialty, clinic and city. |
| Flutter clinician app | Verified sign-in, availability and appointment management, patient access requests, consent-scoped records, consultation entry and single-item prescriptions. Android debug package is separate from the patient application. |
| Language | Hindi and English are available in patient navigation and selected workflows. Full translation, linguistic review, and accessibility checks are pending. |
| Clinical corrections | Original authors can correct consultations and prescriptions with active patient consent. The web and Flutter wallets show prior versions, author, reason and time. |
| Document protection | Private encrypted objects, integrity checks, optional development scanning, required production ClamAV and versioned S3. Migration and document backup, verification and restore commands are available. |
| Consent | Verified clinician requests with purpose, category, record dates, expiry and treatment scope. Patient approval, denial and revocation. Record, document, medication, allergy and condition reads check active consent. |
| Patient transparency | Paginated access-history API and web view. Flutter profile shows recent access events. |
| Appointments | Verified doctors publish half-hour practice or clinic slots. Patients book, reschedule and cancel on the web and in Flutter. Doctors can cancel and complete visits. Removing a membership cancels its upcoming bookings and withdraws open slots. |
| Follow-ups and notifications | Consultation recommendations, personal reminders, booking links and reminder preferences. The web and Flutter inboxes support read status, unread filtering, earlier messages and links to appointments, sharing and records. |
| Clinician and admin | Clinician application, admin verification, clinic memberships, consent-scoped records and consultation workflow. Admin dashboard includes aggregate security activity. |
| Billing | Clinic subscriptions, payment links, autopay, refunds, GST PDFs and IRP adapter. Razorpay test flow was exercised; live provider filing and collections require production onboarding. |
| Deployment safeguards | Production configuration preflight checks database, email, administrator MFA and enabled provider settings. API responses include no-store and defensive headers. |

## Remaining before a real pilot

1. Validate the real S3 bucket, restricted IAM role, ClamAV service and recovery of matching database, file and key backups in staging. Local tests cover encrypted files, Windows Defender, simulated S3 and ClamAV, and document recovery.
2. Have clinical reviewers validate the correction workflow, including changes to previously issued prescriptions. Electronic signing is pending.
3. Complete structured clinical observations, data export/correction requests, account lifecycle and detailed incident response workflows. The current administrator activity view is aggregate only. Background push is wired to the patient app and API with a local simulator. Firebase, APNs and physical device delivery still require validation.
4. Complete OpenAPI contracts, dedicated schema migrations, repeatable database backup/restore tests, telemetry, load testing, automated dependency scanning and a formal security review. The NestJS API uses parameterized SQL with PostgreSQL. Prisma and Redis remain outside this build.
5. Validate the web and Flutter clients on real devices, including accessibility, Hindi copy and offline/error states. Android/iOS store signing and release review remain separate.
6. Validate Razorpay, GST/IRP and email delivery against the chosen production hosting environment, then set HTTPS, secrets, backups and incident procedures. Do not use real medical data on the localhost or test provider setup.

## External dependencies

- ABDM sandbox access and current integration specifications for ABHA; deferred by product decision.
- Hosting, domain and production secrets for a public service. Localhost is running, but it is not a public deployment.
- Healthcare/privacy and tax review before real patient or tax use.
