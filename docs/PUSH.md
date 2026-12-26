# Patient device notifications

The patient app uses Firebase Cloud Messaging (FCM) for opt-in Android and iOS alerts. The NestJS worker reads committed PostgreSQL notifications. No separate scheduler or phone polling is required for background delivery.

## Local check without cloud credentials

Keep the usual development API running with embedded PostgreSQL. Start a separate loopback-only process from the repository root in a PowerShell terminal.

```powershell
Set-Location backend
$env:PUSH_PROVIDER = 'local'
$env:PORT = '43192'
npm run dev
```

Use a second terminal at the repository root.

```powershell
npm --prefix backend run test:push
Set-Location apps/patient_mobile
./test-live.ps1 -TestPush
```

The backend test creates and removes a dedicated schema. It checks the FCM HTTP v1 request with a stub transport, then runs concurrent workers against PostgreSQL. The Flutter test uses a synthetic device adapter, real patient sessions and a verified test doctor. It exercises permission denial, opt-in, changing the Firebase Installation ID, visits, follow-ups, doctor requests and opening an alert.

The local sender accepts only synthetic identifiers. A test-only script checks PostgreSQL for `simulated` deliveries to the updated device for booking, rescheduling, cancellation, a due follow-up reminder and a pending access request. It also checks that logout and disabling alerts each remove the registration. Stop the extra API when done. Local mode is unavailable in production, with an external database or on a non-loopback host.

These checks cannot verify a real notification tray, APNs registration, Google Play services, OEM battery restrictions or delivery by a cloud provider.

## Enable Firebase later

1. Select a dedicated Firebase project and enable the Firebase Cloud Messaging API (HTTP v1). Leave Analytics off if you do not need it.
2. Register Android application ID `com.medivault.medivault_patient`. Place the project's `google-services.json` at `apps/patient_mobile/android/app/google-services.json`. Gradle applies the Google Services plugin when this file is present. Rebuild the app.
3. Register iOS bundle ID `com.medivault.medivaultPatient`. On macOS add the project's `GoogleService-Info.plist` to the Runner target in Xcode and confirm it appears under Copy Bundle Resources. Enable Push Notifications and Background Modes for remote notifications and background fetch. Use the appropriate APNs entitlement and provisioning profile for each distribution environment. Keep Firebase method swizzling enabled. Upload the APNs authentication key to the project's Cloud Messaging settings. Never bundle a private key with the app.
4. Configure the backend with `PUSH_PROVIDER=fcm` and `FIREBASE_PROJECT_ID` set to that project ID. Provide Google Application Default Credentials with the `cloudmessaging.messages.create` permission in this project. Prefer a dedicated workload identity. If a local credential file is needed, set `GOOGLE_APPLICATION_CREDENTIALS` to its absolute path outside the repository. Keep credentials out of Flutter, Git and logs. Restart the API. Without a configured provider, the API leaves the inbox working and returns a null push project.
5. Sign in to the rebuilt app as a synthetic patient. Open the bell, turn on **Background notifications** and grant permission. The client checks the configured project and sends the [Firebase Installation ID](https://firebase.google.com/docs/cloud-messaging/migrate/tokens-to-fids) to the API over the authenticated mobile session. The device setting and account-wide scheduled reminder preference are independent.

See the official [Flutter setup](https://firebase.google.com/docs/cloud-messaging/flutter/client), [message handling](https://firebase.google.com/docs/cloud-messaging/flutter/receive) and [server authentication](https://firebase.google.com/docs/cloud-messaging/auth-server) guides.

## Device acceptance check

Use synthetic data and a reachable backend. Put the app in the background before the event. From a second signed-in session, book or change a visit, schedule a follow-up a few minutes ahead and request access as a verified doctor. Check each notification before reading it in the web inbox. Lock-screen text should contain only a generic MediVault update. Tapping should open the authenticated inbox. Confirm that expired sessions prompt for sign-in. Repeat from a cold start, then disable push and sign out. Verify later events do not reach that installation. Repeat on a physical iPhone and an Android device with Google Play services.

## Delivery behaviour

- The sender checks every ten seconds. It excludes messages already read, retired or expired, pending requests that have been decided or lost their clinic membership, pre-enrolment events, events older than one day and registrations inactive for 90 days. Read receipt in the inbox is independent from FCM acceptance.
- All qualifying appointment updates, follow-up recommendations, medicine reminders and pending doctor access requests use a generic display notification. Scheduled reminders also require the reminder preference. Only an inbox action and a delivery identifier for grouping accompany the generic message. The server never forwards the original notification text. Family requests stay in the authenticated inbox.
- A unique notification and device pair prevents concurrent workers claiming the same job. A two-minute lease permits recovery. Retries respect provider backoff and stop after six attempts. A crash after provider acceptance and before commit can cause redelivery. Matching Android tags and APNs collapse IDs limit repeated displays.
- Invalid registrations are removed. Explicit logout removes the session's registration and password reset removes all patient registrations. Ordinary session expiry leaves background delivery enrolled. Opening protected data always requires authentication.
- `accepted` means the provider accepted the request. Only a device test proves display. For aggregate monitoring, group `push_deliveries` by `state` and `last_error`. Do not log Firebase IDs, credentials or notification bodies.
