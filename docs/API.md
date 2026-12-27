# API v1

Base path /api/v1. Send JSON request bodies with Content-Type application/json. Dates are YYYY-MM-DD. All dates in a grant are inclusive. Error responses include status and message.

|Method and path|Input|Result|
|---|---|---|
|GET /health/live, GET /health|Public|Process liveness and database readiness respectively|
|GET /patients/me/privacy|Patient session|deletion_requested_at or null|
|POST /patients/me/privacy|Patient session, current password in `password`, `action` of `export`, `logout-all`, `request-deletion` or `cancel-deletion`|Wallet JSON or acknowledgement. All actions are audited. Logout removes sessions and push registrations. Deletion requests await manual review.|
|GET /admin/deletion-requests|Administrator session|Open request IDs, Health IDs and submission timestamps|
|POST /auth/register|name, phone, password, email and verification_token when email verification is enabled|Patient session|
|POST /auth/login|phone, password|Patient or clinician session|
|POST /auth/logout|Empty object|Session invalidated|
|GET /me|Session|id, health_id, name, role, verified, clinic|
|GET /auth/email/config|Public|Whether email verification is required for registration|
|POST /auth/email/start|Public, email|Send a six-digit verification code to the email address|
|POST /auth/email/verify|Public, email and code|Short-lived verification_token for registration|
|POST /auth/password/reset|Verified email token and new_password|Rotate patient or doctor password and invalidate all sessions|
|GET /records|Patient session|Owned medical records|
|POST /records|title, category, provider, date, optional note|Created record with id and patient-reported source|
|GET /consents|Session|Own incoming or outgoing requests, including effective status|
|POST /consents|Verified doctor session, health_id, purpose, categories array, from, until, expiry|id and Pending status|
|POST /consents/{id}/decision|Patient session, status (Approved, Denied or Revoked)|New status|
|GET /consents/{id}/records|Requesting doctor session|Records within that approved grant|
|GET /consents/{id}/access-status|Requesting doctor session|`active: true` while approved, unexpired and affiliated; no clinical data returned|
|GET /patients/me/access-history|Patient session, optional `before` event cursor|Up to 50 own consent decisions and successful clinician access events; `next_cursor` for older events|
|GET /consents/{id}/allergies|Requesting doctor session with Allergy category|Patient-reported allergies within an active grant|
|GET /conditions|Patient session|Own patient-reported conditions|
|GET /admin/audit/summary?days=30|Administrator session with MFA, 1–90 days|Aggregate event counts and daily activity without patient record contents|
|POST /conditions|Patient session, name, onset_date, optional note|New Active condition|
|POST /conditions/{id}/status|Patient session, status and resolved_date when resolving|Updated own condition|
|GET /consents/{id}/conditions|Requesting doctor session with Condition category|Approved patient-reported conditions with onset inside the grant date range|

For browser clients, session creation sets an HttpOnly, SameSite=Strict cookie. For native clients, send X-Client: mobile on registration or login. Store the returned access_token in platform secure storage and send Authorization: Bearer TOKEN on subsequent calls. Sessions expire after one hour. On 401, clear the local session and sign in again. Native apps need only HTTPS and JSON to consume these endpoints.

The password reset flow uses POST /auth/email/start, POST /auth/email/verify and then POST /auth/password/reset with `email`, `verification_token` and `new_password` (10–128 characters). It is available only when email delivery is configured. Successful reset consumes the proof and invalidates existing sessions. Administrator passwords are excluded from this self-service flow.

Categories are Lab report, Consultation, Prescription, Imaging, Discharge summary, Diagnosis and Surgery. Use the opaque health_id to identify a patient when requesting consent. Clinical reads use the grant ID and authenticated requesting clinician. The server checks the effective status, date range, record categories, expiry and clinician identity inside the same transaction that records the access event. The grant carries a single declared purpose.

Initial PostgreSQL DDL is in backend/schema.sql. The development launch applies it idempotently. The storage layer uses parameterized SQL via pg.

## Attachments and medication statements

POST /records accepts an optional attachment object with filename and base64 (standard base64 without a data URL prefix). It accepts one PDF, JPEG or PNG of up to 2 MiB per record. The API scans files when configured, parses their media type and encrypts the bytes before writing them to private storage. The record list returns filename and mime. Object keys, hashes and storage locations stay on the server.

GET /records/{recordId}/document returns the owning patient's file as a binary download. For a clinician, use GET /consents/{grantId}/records/{recordId}/document. Every clinician download checks the grant owner, current status, expiry, category, patient and record date and writes an audit event. A closed or expired grant returns 403. An unavailable document inside an approved grant returns 404.

GET /medications lists the patient's medication statements. POST /medications takes name, strength, frequency, start_date (YYYY-MM-DD) and active (boolean). POST /medications/{id}/status takes active. Statements carry patient-reported provenance. Uploading a prescription does not create a medication statement.

A clinician must request the separate Medication category to use GET /consents/{grantId}/medications. The grant date range selects statements by start_date, regardless of current or previous status. A report or prescription category authorizes matching records and their attachments. The session cookie and native bearer-token conventions apply to all these routes.

A clinician must request the separate Allergy category to use GET /consents/{grantId}/allergies. Allergies are patient-reported profile data and are not limited by the grant's record date range. Both medication and allergy reads check current consent and write a patient-visible audit event. The patient can read these events through GET /patients/me/access-history. An unapproved category or revoked grant returns 403.

The clinician web app checks GET /consents/{grantId}/access-status while a record view is open. This validates the grant without re-reading clinical information or adding duplicate audit events. Revocation makes this check return 403 and clears the open view.

Conditions use a separate Condition category. The patient can add a condition and mark it Resolved or Active; these entries retain patient-reported provenance. Clinician reads select conditions by onset_date within the approved range, check the current grant, and write an audit event. A consultation diagnosis remains a clinician-authored record and is not automatically turned into a patient-reported condition.

New patient attachments and doctor evidence use private encrypted objects. The API can still read older PostgreSQL attachments. A detected threat returns 400. A configured scanner outage, unavailable object or failed integrity check returns 503. The [operator guide](OPERATIONS.md) covers migration and recovery.
## Family, medicines and emergency access

All routes below require the patient session except the emergency viewer. The API derives the patient from the session. Web clients use a session cookie and mobile clients send a bearer token.

| Endpoint | Behaviour |
| --- | --- |
| `GET /family` | Lists incoming and outgoing connections, managed profiles, status, and expiry. |
| `POST /family` | Send `type: dependent`, name, relationship and `guardian: true` to open a separate journal. Send `type: request`, relationship and the other patient's `health_id` to request read access for 30 days. Pending requests expire after seven days. |
| `POST /family/{id}/decision` | The requested patient can send `action: approve`. Either party may send `action: close`. Closing a managed profile hides its journal. |
| `GET /family/{id}/records` | A caregiver may read their dependent journal or an approved adult's record titles, categories, dates and current medicine names, strengths and frequencies. This route grants no file access. |
| `POST /family/{id}/records` | A caregiver may append a title, ISO date, note and kind (`Report`, `Visit` or `Medication`) to their own dependent journal. |
| `POST /medications/{id}/reminders` | Replace the current medication's entire `times` list with up to six daily 24-hour clock strings, e.g. `{"times":["08:00","20:00"]}`. Times use IST. An empty array disables the schedule. `GET /medications` includes `reminder_times`. |
| `POST /records/{id}/summary` | Send `{}` to extract up to five passages from a lab report, imaging report or discharge summary. The response includes `source` and `quotes`. Uses a local TextRank implementation, PDF text extraction (up to 30 pages) and English OCR for JPEG/PNG. Review the original before relying on any excerpt. |
| `POST /emergency` | Send boolean fields `name`, `blood_group`, `allergies`, a `contact` string, `days` from 1 to 30, and `consent: true`. Generates a snapshot and returns a PNG data URL, viewer URL and expiry once. Replaces any older card. |
| `GET /emergency` and `POST /emergency/revoke` | Inspect active snapshot, expiry and view count, or revoke with `{}`. |
| `POST /emergency/view` | Public bearer-link lookup. Pass `token` from the QR URL fragment in the JSON body. A valid token returns the snapshot and expiry. Treat the entire link as sensitive and exclude request bodies from logs. |

The API schedules medicine alerts on a rolling three-day window and replenishes it hourly. These alerts respect the reminder preference, expire after one hour and use the same opt-in delivery path as visits. Alert targets include `Medications` and `Family`. Family requests appear in the inbox. The slot list includes optional `city` and `specialization` for doctor search.

## Appointments, follow-ups and notifications

These authenticated routes use the same v1 session as the wallet. Send ISO 8601 timestamps with an explicit offset or `Z`. The web client displays times in Asia/Kolkata. Slot, appointment, membership and follow-up IDs are UUIDs. Treat notification IDs and cursors as opaque strings.

| Route | User and request | Behaviour |
| --- | --- | --- |
| `GET /appointments` | Patient or verified doctor | Returns `slots`, `appointments` and `follow_ups`. Patients see available slots across practices and their own visits and follow-ups. Doctors see their own slots and visits. `?summary=1` omits availability and shows future bookings and open follow-ups. |
| `POST /appointments/slots` | Verified doctor with `starts_at`, optional `count` (1–16) and optional `membership_id` | Publishes consecutive 30-minute slots on the half hour. Start in the next 366 days. Clinic slots require the doctor's active membership. |
| `POST /appointments/slots/{id}/withdraw` | Owning doctor, `{}` | Withdraw a future unbooked slot. |
| `POST /appointments` | Patient with `slot_id` and optional `follow_up_id` | Creates a booking. A clinician follow-up must match the doctor. Conflicts return 409. |
| `POST /appointments/{id}/reschedule` | Patient with new `slot_id` | Atomically moves a future visit to a different time with the same doctor and clinic. Returns the replacement appointment ID. |
| `POST /appointments/{id}/cancel` | Patient or assigned doctor, `{}` | Cancels a future visit and reopens any linked follow-up. Patient cancellation releases the time. Doctor cancellation withdraws the slot. Ending a clinic membership cancels its future visits and withdraws all remaining future slots. |
| `POST /appointments/{id}/complete` | Assigned doctor, `{}` | Completes a started visit and marks a linked follow-up done. |
| `POST /follow-ups` | Patient with future `due_at` | Creates a personal reminder. |
| `POST /follow-ups/{id}/status` | Patient with `status` of `Done` or `Dismissed` | Closes an open reminder. |
| `GET /notifications` | Patient or verified doctor, optional `unread=1` and `before` cursor | Returns up to 30 newest visible `items`, `next_cursor`, `unread_count` and `reminders_enabled`. Pass the previous page's cursor as `before`. |
| `POST /notifications/{id}/read` or `POST /notifications/read-all` | Recipient, `{}` | Marks one or all currently visible messages read. |
| `POST /notifications/preferences` | Patient, `{"reminders_enabled":false}` or `true` | Hides or restores scheduled reminders. Other account updates stay visible. |
| `GET /notifications/push` | Patient | Returns `project_id` or `null` when device delivery is off. |
| `POST /notifications/push/register` | Patient bearer session with `installation`, `fid`, `platform` and `project_id` | Binds this installation to the authenticated patient. Supply the latest Firebase Installation ID and either `android` or `ios`. Returns `registered: true`. |
| `POST /notifications/push/remove` | Patient bearer session with `installation` | Unlinks only the caller's installation. Returns `registered: false`. |

Booking shows the patient's name and Health ID to the assigned doctor for a separate consent request. The booking itself grants no record or treatment access. A slot and a patient can each have only one active booking at the same time.

Notifications are stored with the event in PostgreSQL. The inbox returns them when due, including after a server restart. The web client refreshes the bell every 15 seconds while visible. A patient receives one advance reminder 24 hours before a visit, or one hour or ten minutes before a short-notice visit, whichever still lies in the future. Bookings within ten minutes receive only the confirmation. Reminders expire at the start of the visit. Booking, cancelling or rescheduling retires superseded reminders.

The Flutter client generates a random 32-byte installation key encoded as 64 lowercase hexadecimal characters and keeps it in secure storage. Register again on Firebase registration changes. The service derives the patient from the bearer session and never returns another device's identifier. A project mismatch returns 409. An unconfigured sender returns 503 on registration. Keep both identifiers out of log messages.

Background delivery is opt-in per installation. The account reminder preference applies to scheduled alerts across all devices. Booking changes and pending doctor requests are independent of that preference. Pushes contain a generic update and an inbox action. They do not grant access, reveal medical data or mark the item read. See [push operations](PUSH.md).

## Complete a consultation

A verified clinician requests access with POST /consents. Include allow_treatment: true and Consultation in categories. Include Prescription when requesting prescribing permission. The field defaults to false on existing and new requests. The patient reviews the permission, categories, purpose, record dates and expiry before approving.

POST /consents/{grantId}/consultations completes a consultation and optionally issues its linked prescription. The clinician must have an approved, unexpired treatment grant and the consultation date must fall inside the grant and on or before today (UTC). Send a JSON payload such as:

    {
      "submission_id": "9e392758-3571-4675-a580-25157cc4e489",
      "date": "2026-01-01",
      "complaint": "Synthetic follow-up",
      "diagnosis": "Synthetic diagnosis",
      "notes": "Synthetic clinical notes",
      "observations": "Synthetic observation",
      "items": [
        {
          "medicine": "Synthetic medicine",
          "strength": "Sample strength",
          "dose": "Sample dose",
          "frequency": "Sample frequency",
          "route": "Sample route",
          "duration": "Sample duration",
          "instructions": "Sample instructions"
        }
      ]
    }

Use a new client-generated UUID for each completed encounter. An identical retry under an active grant returns the original identifiers. Reusing the UUID with different contents returns 409. An empty items array completes a consultation alone. At most 30 prescription items are accepted. The server derives patient and clinician identifiers, organization and registration details. Missing clinician registration prevents prescription issuance. The response contains the consultation record id and nullable prescription_id.

Both wallet entries, their relationship and the clinical audit event commit together. GET /records returns the patient's entries, including the clinical object for clinician-authored records. The prescription includes consultation_id, clinician and patient identity snapshots and structured items. Read-scoped clinicians see only the respective approved categories through the existing scoped records endpoint. Issuance does not add a patient-reported medication. Electronic signing remains pending.

An optional `follow_up_date` in `YYYY-MM-DD` format must be after the consultation date and still in the future at 9 am IST. Saving it creates an open follow-up, an immediate recommendation and a reminder for 9 am IST on that day. Retrying the same submission does not duplicate these entries.

### Clinical corrections

Records include `revision` beginning at 1. Clinician lists include `can_amend`. Fetch the latest record before editing. A correction changes only the selected record and preserves its original date, patient, clinician, clinic and encounter links.

| Method and route | Access and result |
| --- | --- |
| GET /records/{recordId}/amendments | Owning patient. Returns all corrections, newest first. |
| GET /consents/{grantId}/records/{recordId}/amendments | Clinician with active read access to that patient, category and date. Logs a history view. |
| POST /consents/{grantId}/records/{recordId}/amendments | Verified original author with current treatment permission for this record. Returns the record ID and new revision. |

Send `expected_revision`, `category` and a `reason` of 10–1,000 characters. For `Consultation`, include `complaint`, `diagnosis`, `notes` and `observations`. For `Prescription`, supply the complete replacement `items` array with 1–30 entries using the issuance format. The prescriber must still have a registration number. Correct the two records independently.

The history includes `revision`, `clinician`, `amended_at`, `reason`, and the `previous` and `current` snapshots of title, note and clinical details. The record update, immutable history row and audit event commit together. Unchanged content returns 400. A stale revision returns 409. Refresh and review before resubmitting. Revocation blocks clinician reads and edits while the patient retains the history.

## Doctor applications and administrative review

POST /auth/register-doctor accepts name, phone, password and application. The application contains specialization, council, registration_number, clinic and document. The document uses the same filename/base64 format and 2 MiB PDF/JPEG/PNG limits as record uploads. Account creation and application submission commit together. Registration returns a session under the existing cookie or X-Client: mobile convention. The new doctor starts unverified.

GET /doctors/application returns the authenticated doctor's latest application status and reviewer feedback. POST /doctors/application accepts a corrected application after rejection. Earlier decisions remain in the database. GET /me exposes verified so web and native clients can route an approved doctor into the clinician workspace.

Administrators sign in via POST /auth/login with phone, password and a six-digit authenticator code in code. Native administrators can request the usual bearer session. Public registration cannot create administrators. Administrator APIs are:

- GET /admin/doctor-applications lists pending and reviewed submissions, newest pending first.
- GET /admin/doctor-applications/{id}/document returns the submitted credential as an authenticated download.
- POST /admin/doctor-applications/{id}/decision accepts status (Approved or Rejected) and a nonempty note of up to 1000 characters. The note is visible to the applicant. Decisions are final for that submission. Conflicting reviews return 409.

The review transaction stores the reviewer and review time. Approval copies the reviewed registration and clinic into the account and enables the existing verified-clinician guard. A previously issued session observes the change on its next request. Each patient still approves scope and treatment permissions separately. Applicant documents are separate from patient records.

## Clinics and memberships

Platform administrators use the following endpoints with the existing administrator session:

| Method and path | Input or result |
|---|---|
| GET /admin/organizations | Clinic IDs, names and cities |
| POST /admin/organizations | name and city |
| GET /admin/organizations/eligible-doctors | Approved doctors and their registration numbers |
| GET /admin/organizations/{id}/memberships | Membership IDs, doctor details and start/removal timestamps |
| POST /admin/organizations/{id}/memberships | doctor_id |
| POST /admin/organizations/{id}/memberships/{membershipId}/remove | Empty JSON object |

Verified doctors can fetch their active memberships with GET /organizations/memberships. Include a membership_id in POST /consents to request access on behalf of that clinic. Omit it for individual practice. GET /consents identifies the clinic with organization_id, clinic and organization_city. Existing individual grants do not acquire an organization when a doctor joins a clinic.

Membership is specific to one doctor and clinic. It confers no access to patient data. The patient approves the named clinician, clinic, scope, purpose and dates. Clinician record, document, medication and treatment operations check the linked active membership inside the grant transaction. Removal blocks use and approval of affected grants. Rejoining creates a new membership and requires a new patient request. Prior patient records remain in the wallet.

## Clinic subscriptions

All endpoints below require an administrator session. Use the existing bearer token flow for native clients.

| Method and path | Input or result |
|---|---|
| GET /admin/subscription-plans | Plans with price_minor, currency (INR) and term_months |
| POST /admin/subscription-plans | name, price_minor (paise), term_months (1–36) |
| GET /admin/organizations/{id}/subscriptions | Subscription history with plan, dates, status and revision |
| POST /admin/organizations/{id}/subscriptions | plan_id |
| POST /admin/organizations/{id}/subscriptions/{subscriptionId}/renew | revision from the subscription list |
| POST /admin/organizations/{id}/subscriptions/{subscriptionId}/cancel | revision from the subscription list |

Assignments start on the current UTC date. ends_on is exclusive. Only one current subscription is allowed per clinic. Manual renewal adds one plan term to ends_on. Cancellation preserves the current end date and blocks renewal. At the end date the status becomes Cancelled for a scheduled cancellation or Expired otherwise. An administrator can assign a plan again after the term ends. Each mutation records its administrator and date. Stale revisions and conflicting assignments return 409. Refetch the subscription after a mutation or conflict.

Clinical authorization continues to use patient consent and doctor membership. See Invoice collection and renewal below for the billing lifecycle.

## Invoice collection and renewal

Billing begins on new paid-plan assignments. Existing terms can request a renewal invoice. A billing worker runs at API startup and every minute and creates an upcoming renewal invoice within seven days of expiry, or catches up for up to 30 days after expiry. It skips cancelled subscriptions and waits for the initial invoice to be paid. The unique subscription/period key prevents repeated jobs from creating duplicate invoices. Admin term changes retire open renewal invoices that have no checkout. Close an abandoned checkout in Razorpay before changing the term. A signed cancelled or expired event closes its invoice. A closed renewal invoice cannot be reused.

Set can_manage_billing: true when adding an eligible doctor to a clinic to delegate billing access. Membership alone does not grant billing access. The administrator can view invoices without membership. The clinic delegate signs into the Billing tab and pays through provider-hosted checkout.

| Method and path | Result |
|---|---|
| GET /billing/{clinicId}/invoices | Invoice IDs, amount in paise, INR currency, period, payment status and payment reference |
| GET /billing/{clinicId}/subscriptions | Clinic terms and status |
| POST /billing/{clinicId}/subscriptions/{id}/renewal-invoice | Existing or newly issued renewal invoice |
| POST /billing/{clinicId}/invoices/{id}/checkout | checkout_url for the authenticated delegate |
| POST /billing/razorpay/webhook | Signed payment-link events from Razorpay |

Mobile clients open checkout_url in the browser and refresh invoice status after returning. Redirects do not establish payment. The backend checks the signed raw payload, invoice amount, currency and payment reference. A confirmed renewal extends service in the same transaction that marks the invoice paid. Payment retries and duplicate webhooks do not extend the same term twice.

Invoices are operational billing records. Payment collection uses one-time hosted links. Scheduled invoice issuance does not debit a stored payment method. Tax invoices are outside this increment. Recurring autopay is described below.


## Recurring autopay

Clinic delegates with billing access can set up and cancel autopay. Administrators can inspect the mandate and recent provider attempts for each clinic.

| Method and path | Result |
|---|---|
| GET /billing/{clinicId}/autopay | Mandates and latest 100 provider events, including timestamps, payment references, failure codes and next attempt when supplied |
| POST /billing/{clinicId}/subscriptions/{subscriptionId}/autopay | Accepts an empty object. Returns mandate id and hosted checkout_url |
| POST /billing/{clinicId}/autopay/{mandateId}/cancel | Accepts an empty object. Returns provider-confirmed cancellation status |

Use the existing bearer session in native clients and open checkout_url in the system browser. Refresh the mandate after returning. A signed webhook confirms authorization. The first recurring charge begins at the current term boundary in UTC. A mandate is limited to whole plan cycles covering up to 36 months. Cancellation stops future debits while preserving the paid term. The manual renewal path is blocked while a mandate is open to prevent double collection.

The shared Razorpay webhook processes subscription.authenticated, subscription.activated, subscription.charged, subscription.pending, subscription.halted, subscription.cancelled, subscription.completed, subscription.paused and subscription.resumed. It also accepts subscription.expired when delivered. Razorpay controls the retry schedule. Only a captured matching INR charge can mark a renewal invoice paid and extend the term. The provider event ID, payment ID and period checks protect replay and duplicate settlement. A captured charge with a period gap is shown for reconciliation instead of extending the wrong term. Replay the event after missing earlier periods have been reconciled.



## Subscription payment refunds

Only platform administrators can issue or reconcile refunds. Use the existing browser session or native bearer authentication.

| Method and path | Input or result |
|---|---|
| POST /admin/billing/{clinicId}/invoices/{invoiceId}/refunds | request_id (client UUID), amount_minor (integer paise, minimum 100), reason (1–250 characters). Returns id and status |
| POST /admin/billing/{clinicId}/refunds/{refundId}/reconcile | Empty JSON object. Returns the existing refund id and current status |
| GET /billing/{clinicId}/invoices | Each invoice includes refunds with id, amount_minor, status, timestamps and provider_id |

Refunds apply to captured INR payments from either manual checkout or autopay. Send the entire remaining amount for a full refund or a smaller amount for a partial refund. Submitting, pending and processed amounts count against the original payment. Confirmed failed amounts are released. Retry an unresolved request with its original UUID and amount, or use reconcile. A genuinely new refund requires a new UUID. A changed payload under an existing UUID and an amount above the remaining balance return 409.

The signed Razorpay webhook handles refund.created, refund.processed and refund.failed. Retried provider events do not create new refunds. Clinic billing delegates see refund amounts, status and reference. The administrator's reason and identity stay in the internal record. A refund updates the invoice's financial history. The subscription period and autopay mandate are managed separately.

## GST invoice and refund credit note PDFs

The billing workflow treats configured INR plan prices as GST-inclusive. A platform administrator enters the clinic's registered recipient name, GSTIN, address and place-of-supply state. The server reads GST_SUPPLIER_PROFILE from its environment when issuing an original invoice. Credit notes inherit the original supplier, recipient, rate and classification. Supported inputs are domestic, registered, standard-rated services under forward charge, using printable Latin billing fields. An administrator confirms the clerical details and eligibility before issuance.

| Method and path | Input or result |
|---|---|
| POST /admin/billing/{clinicId}/gst-profile | name, gstin, address, state |
| POST /admin/billing/{clinicId}/invoices/{invoiceId}/gst | Empty object issues the GST invoice. refund_id issues the credit note for that processed refund |
| GET /billing/{clinicId}/gst | Recipient profile and issued document IDs, numbers, dates and source invoice/refund IDs |
| GET /billing/{clinicId}/gst/{documentId}/pdf | Inline PDF. Add ?download=1 to return an attachment |

Billing admins and active clinic billing delegates can read documents through the usual session cookie or native bearer token. A platform administrator issues the original and any credits. Each source invoice and processed refund can issue at most one document. Issuance stores the original PDF and immutable tax snapshot with a transactionally assigned financial-year serial number. Partial credit taxes are allocated cumulatively from the original invoice so a series of refunds cannot credit more GST than was charged. The source invoice can be open or paid. Voided operational invoices do not automatically void an issued GST invoice.

The PDFs include invoice/credit references, recipient and supplier addresses and GSTINs, date, place of supply, SAC, taxable value and tax components. Tax rates and classification are operator-configured. See IRP submission below for registered PDF generation. GST returns, exemptions and amendments remain outside this workflow. Review the output and complete any required tax, signing or e-invoice steps before statutory use.


## IRP submission and registered PDFs

| Method and path | Input or result |
|---|---|
| POST /admin/billing/{clinicId}/gst/{documentId}/irp | seller and buyer, each with city and six-digit pin. Use { "retry": true } to resend an unconfirmed submission from its saved payload |
| POST /admin/billing/{clinicId}/gst/{documentId}/irp/reconcile | Empty object checks a known IRN. Pass irn from the portal to recover an unconfirmed submission |
| GET /billing/{clinicId}/gst | Adds irp_status, irp_mode, irn, ack_no, ack_date and irp_error |
| GET /billing/{clinicId}/gst/{documentId}/pdf?variant=irp | View the registered PDF. Add download=1 as before |

The versioned endpoints use the same administrator and clinic billing authentication as GST documents. Only administrators may submit or reconcile. The app sends the archived invoice and tax totals using ClearTax's government-compatible API. It uses INV for the original and CRN with the original number and date for the credit note. Register the original in the same environment before its credit note. The provider's IRN, acknowledgement, signed invoice, signed QR token and request payload are archived. The QR encodes the complete signed token as returned. Production requires the matching IRP public signing key and validates both signatures and document identity before publishing the registered PDF.

A timeout stays Unconfirmed. Retry the saved document or enter the provider portal's IRN. A duplicate status also requires reconciliation. If the provider reports cancellation, the registered PDF becomes unavailable and the original remains accessible. Submission does not cancel IRNs or file GST returns. The test and sandbox PDFs carry a visible non-tax-use label.
