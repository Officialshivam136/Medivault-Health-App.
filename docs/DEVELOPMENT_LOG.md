# Frontend milestone

## Local MVP expansion

Added a patient-owned access-history endpoint and web Sharing view over consent audit events. Added category-scoped clinician reads for patient-reported allergies and conditions. Conditions have their own PostgreSQL table, patient create/status APIs, and web and Flutter profile management. Flutter profile now edits demographics and allergies and reads recent access events. Synthetic API tests exercised pre-approval denial, approved reads, patient-only history, and revocation; browser testing verified the profile condition form on localhost.

Added a lightweight consent-status check so the clinician view can clear after revocation without repeatedly fetching clinical data and filling the audit history. Added an administrator-only aggregate security activity dashboard; synthetic MFA administrator access and patient/anonymous denial were checked against the local API.

Added verified-email password recovery for patient and doctor accounts on web and Flutter. The API consumes a short-lived email proof and deletes prior sessions in one database transaction. A synthetic API run verified the new login, old-session invalidation, old-password rejection and proof replay rejection.

ABDM/ABHA remains deferred until sandbox access. See [MVP_STATUS.md](MVP_STATUS.md) for remaining pilot work.

## Implementation sequence

1. Inspect the empty workspace and establish npm workspaces.
2. Implement the responsive patient dashboard, records, medications, sharing and profile.
3. Connect the clinician request and record viewer. Add an administrative activity view.
4. Separate domain models and browser storage, export the JSON Schema, and exercise workflows in a desktop browser and a phone-sized viewport.

## Delivered files

- apps/patient_web/app contains the dashboard, forms, workspace routes and responsive design system.
- apps/patient_web/public contains the original landscape and contour artwork.
- apps/patient_web/lib/demo-wallet.ts provides local demo persistence.
- packages/health-domain contains the wallet model, JSON Schema, sample data, consent selector and unit tests.
- tests/wallet.spec.ts exercises patient and clinician workflows through the browser.
- Root workspace scripts and Playwright, ESLint and TypeScript configurations support local development and verification.

## Integration status

Database migrations and backend endpoints are outside this frontend milestone. No patient data is sent to a health service. The demo clinician is a fictional fixture. ABHA is displayed as unlinked. Before handling real medical information, implement authentication, resource-level server authorization and private document storage. Replace the browser demo adapter and validate each client against the versioned API.
