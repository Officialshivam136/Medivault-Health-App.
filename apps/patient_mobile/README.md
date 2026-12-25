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

Choose Create a patient account to register directly in the app, or sign in with an existing MediVault account. Forgot password uses a code sent to the verified account email when email delivery is configured. Use Medicines to add an entry and move it between Current and Previous. Open Profile to update birth date, blood group, allergies, and conditions or review access history. Prescription documents remain in Prescriptions. Bearer credentials remain in platform secure storage. The app fetches records from the API and does not maintain an offline medical record cache. Files explicitly downloaded by the patient go to the location they select.

## Verify

    flutter analyze
    flutter test
    flutter build apk --debug

With the local database and API running, execute ./test-live.ps1 from this folder on Windows. It provisions a synthetic verified clinician and runs the Flutter integration test against the real API. The default runner substitutes platform secure storage. Use ./test-live.ps1 -NativeWindows to run the same flow in the Windows shell with real secure storage. That build requires the Microsoft C++ ATL component for the installed MSVC toolset. Both variants substitute the operating system file picker adapter, so the selected synthetic image and the returned file bytes can be compared without automating a system file dialog. Use a local development database. The test creates synthetic accounts and records.


