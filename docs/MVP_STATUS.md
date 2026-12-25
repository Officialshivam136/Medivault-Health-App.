# MediVault implementation status

This tracks the uploaded product build prompt against the working local application. The current target is the end-to-end localhost workflow. ABDM/ABHA is deferred by product decision until sandbox access is available.

## Working locally

| Area | Current implementation |
| --- | --- |
| Patient identity | Patient registration, Gmail email verification when configured, password login and verified-email recovery, PostgreSQL session, internal Health ID, profile and allergies. |
| Health wallet | Patient-reported records, private downloads, medications, patient-reported conditions, clinician-authored consultations and structured prescriptions. |
| Consent | Verified clinician requests with purpose, category, record dates, expiry and treatment scope. Patient approval, denial and revocation. Record, document, medication, allergy and condition reads check active consent. |
| Patient transparency | Paginated access-history API and web view. Flutter profile shows recent access events. |
| Clinician and admin | Clinician application, admin verification, clinic memberships, consent-scoped records and consultation workflow. Admin dashboard includes aggregate security activity. |
| Billing | Clinic subscriptions, payment links, autopay, refunds, GST PDFs and IRP adapter. Razorpay test flow was exercised; live provider filing and collections require production onboarding. |
| Deployment safeguards | Production configuration preflight checks database, email, administrator MFA and enabled provider settings. API responses include no-store and defensive headers. |

## Remaining before a real pilot

1. Move uploaded documents to private object storage with malware scanning, checksum verification, versioning and recovery procedures. Local MVP currently stores validated files in PostgreSQL.
2. Add an append-only amendment workflow for clinician-authored consultation and prescription corrections, with a complete version history and review UI.
3. Complete structured clinical observations, follow-ups, data export/correction requests, notification preferences, account lifecycle and detailed incident response workflows. The current administrator activity view is aggregate only.
4. Complete OpenAPI contracts, dedicated schema migrations, repeatable database backup/restore tests, telemetry, load testing, dependency scanning and a formal security review. The present NestJS API is small and uses parameterized SQL; it does not yet implement the PRD's Prisma/Redis/S3 architecture.
5. Validate the web and Flutter clients on real devices, including accessibility, Hindi copy and offline/error states. Android/iOS store signing and release review remain separate.
6. Validate Razorpay, GST/IRP and email delivery against the chosen production hosting environment, then set HTTPS, secrets, backups and incident procedures. Do not use real medical data on the localhost or test provider setup.

## External dependencies

- ABDM sandbox access and current integration specifications for ABHA; deferred by product decision.
- Hosting, domain and production secrets for a public service. Localhost is running, but it is not a public deployment.
- Healthcare/privacy and tax review before real patient or tax use.
