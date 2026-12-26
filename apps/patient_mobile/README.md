# MediVault Patient

The native Flutter client uses the existing NestJS /api/v1 endpoints and PostgreSQL data. The app supports patient registration, sign-in, session restore, a health wallet with the patient's MediVault ID, reports, structured prescriptions, current and previous patient-reported medications, profile details, allergies, conditions, access history, and doctor access approvals, denials and revocations. Patients can upload a PDF, JPEG or PNG and download attachments using the system picker. Image attachments also support in-app preview.

## Run locally

For a corrected consultation or prescription, open the record and choose **Version history**. Expand a version to see the clinician, time, reason and both versions of the entry.

Start the backend from the repository root with npm run api. From apps/patient_mobile run:

    flutter pub get
    flutter run -d windows

The default debug origin is http://127.0.0.1:43189 for Windows and the iOS simulator, or http://10.0.2.2:43189 for an Android Studio emulator. For an Android USB device, run adb reverse tcp:43189 tcp:43189 and launch with --dart-define=API_ORIGIN=http://127.0.0.1:43189. Use an HTTPS origin reachable by the device for deployed builds:

    flutter run --dart-define=API_ORIGIN=https://api.example.com

Supply the origin without /api/v1. Release builds require HTTPS. Android cleartext is allowed by the debug manifest. Use HTTPS for testing on iOS when ATS rejects the local origin. iOS setup requires macOS, Xcode and developer signing.

For a USB-connected Android phone with debugging enabled, the following commands build and install the local debug app. Keep the API running and the phone connected while testing. Repeat the port forwarding command after reconnecting.

    flutter build apk --debug --dart-define=API_ORIGIN=http://127.0.0.1:43189
    adb reverse tcp:43189 tcp:43189
    adb install -r build/app/outputs/flutter-apk/app-debug.apk

Choose Create a patient account to register directly in the app, or sign in with an existing MediVault account. Forgot password uses a code sent to the verified account email when email delivery is configured. Use Medicines to add an entry and move it between Current and Previous. Open Profile to update birth date, blood group, allergies, and conditions or review access history. Prescription documents remain in Prescriptions. Bearer credentials remain in platform secure storage. The app fetches records from the API and does not maintain an offline medical record cache. Files explicitly downloaded by the patient go to the location they select.

## Appointments and notifications

Open **Appointments** in the Wallet tab. A verified doctor must publish times in the web workspace before patients can book. Choose a practice, date and time and review the details before confirming. Visits last 30 minutes. Times use IST even when the device uses another time zone. Rescheduling keeps the same clinician and practice. Cancelling makes the slot available again.

Use **Add reminder** for a personal follow-up, or open a clinician's recommendation from a consultation or the bell. **Book follow-up** links the reminder to a visit. Cancelling that visit reopens the reminder. **Mark done** and **Dismiss** move open reminders into history.

The bell opens **Notifications**. Filter unread messages, mark one or all as read, open the relevant screen, browse earlier messages or switch scheduled reminders off and on. Turning reminders off keeps appointment changes and other account alerts visible. The active app checks for new messages every 15 seconds and refreshes on resume.

On Android and iOS, enable **Background notifications** in this screen and allow device notifications to get generic alerts while the app is closed. This switch requires a configured [Firebase project and backend sender](../../docs/PUSH.md). The inbox still works with push disabled. For local testing use `./test-live.ps1 -TestPush` with the loopback simulator described in that guide.

## Doctor app

The clinician client shares Flutter dependencies and the API with the patient client. Use an approved doctor account. The app signs in for the current session, publishes and withdraws availability, manages booked visits, requests consent, and shows authorized records. With treatment permission the clinician can record a consultation and optionally issue a single-item prescription. Use the web workspace for credential review, multi-item prescriptions, corrections, and clinic administration.

    flutter run -t lib/doctor.dart
    flutter build apk --debug -t lib/doctor.dart --dart-define=API_ORIGIN=http://127.0.0.1:43189

Android builds use `com.medivault.doctor` for the doctor app and `com.medivault.medivault_patient` for the patient app. Save each APK before building the next target because Flutter reuses the debug output path. A separate iOS doctor bundle and signing configuration remain pending.

Run `./test-live.ps1 -DoctorApp` with the development API on port 43189 to exercise the doctor UI and confirm the prescription in a synthetic patient wallet.

## Verify

    flutter analyze
    flutter test
    flutter build apk --debug

Run `./test-live.ps1 -PatientTools` from PowerShell with the local API running. This separate fixture exercises language switching, dependent journals, QR creation and revocation, report highlights, and daily medicine reminders against embedded PostgreSQL. Use synthetic data only.

With the local API on port 43189 and embedded PostgreSQL running, execute `./test-live.ps1` from this folder on Windows. It creates a synthetic verified clinician and runs the Flutter integration test against the real API. With Gmail verification enabled the fixture provisions a synthetic patient directly in the local test database and signs in through the app. With email disabled the test registers through the app. It also publishes availability, checks bookings from both accounts, exercises consultation and personal reminders, waits for a scheduled alert, checks read state and preferences, and withdraws its remaining slots.

The default runner substitutes platform secure storage. Use `./test-live.ps1 -NativeWindows` to run the same flow in the Windows shell with real secure storage. That build requires the Microsoft C++ ATL component for the installed MSVC toolset. Both variants substitute the operating system file picker adapter so the selected synthetic image and returned bytes can be compared. The test creates synthetic accounts and records.


