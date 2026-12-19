# Frontend milestone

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
