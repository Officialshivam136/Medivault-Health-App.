param([switch]$NativeWindows, [switch]$TestPush, [switch]$DoctorApp, [switch]$PatientTools)
$ErrorActionPreference = 'Stop'
$mobile = $PSScriptRoot
$backend = (Resolve-Path (Join-Path $mobile '../../backend')).Path
if ($env:DATABASE_URL -or $env:NODE_ENV -eq 'production') { throw 'Only use the embedded development database.' }
$origin = if ($TestPush) { 'http://127.0.0.1:43192' } else { 'http://127.0.0.1:43189' }
if ($env:NODE_ENV -eq 'test' -and $env:MV_TEST_DB_PASSWORD) {
    $origin = 'http://127.0.0.1:43197'
}
$verifiedEmail = (Invoke-RestMethod "$origin/api/v1/auth/email/config").required
$env:DOCTOR_NAME = 'Synthetic mobile test clinician'
$env:DOCTOR_CLINIC = 'Synthetic mobile test clinic'
$env:DOCTOR_REGISTRATION_NUMBER = 'MOBILE-TEST'
$env:DOCTOR_PHONE = '82' + (Get-Random -Minimum 10000000 -Maximum 99999999)
$env:DOCTOR_PASSWORD = [guid]::NewGuid().ToString('N')
Push-Location $backend
try {
    node --import tsx provision-doctor.ts
    if ($LASTEXITCODE -ne 0) { throw 'Synthetic clinician provisioning failed.' }
    if ($verifiedEmail -or $DoctorApp -or $PatientTools -or $TestPush) {
        # Keep live Gmail enabled. Only provision a synthetic test identity in embedded PostgreSQL.
        $env:TEST_PATIENT_PHONE = '81' + (Get-Random -Minimum 10000000 -Maximum 99999999)
        $env:TEST_PATIENT_PASSWORD = [guid]::NewGuid().ToString('N')
        @'
import { connect } from './db.ts';
import { randomBytes, scryptSync } from 'node:crypto';
const db = await connect();
try {
  const salt = randomBytes(16).toString('hex');
  await db.query("insert into accounts(name,phone,password) values($1,$2,$3)", [
    'Synthetic mobile patient', process.env.TEST_PATIENT_PHONE,
    salt + ':' + scryptSync(process.env.TEST_PATIENT_PASSWORD, salt, 64).toString('hex')
  ]);
} finally { await db.end(); }
'@ | node --import tsx --input-type=module
        if ($LASTEXITCODE -ne 0) { throw 'Synthetic patient provisioning failed.' }
    }
} finally { Pop-Location }
Push-Location $mobile
try {
    $defines = @("--dart-define=API_ORIGIN=$origin", "--dart-define=TEST_DOCTOR_PHONE=$env:DOCTOR_PHONE", "--dart-define=TEST_DOCTOR_PASSWORD=$env:DOCTOR_PASSWORD")
    if ($TestPush) {
        $defines += '--dart-define=TEST_PUSH=true', "--dart-define=TEST_BACKEND_PATH=$backend"
    }
    if ($verifiedEmail -or $DoctorApp -or $PatientTools -or $TestPush) {
        $defines += "--dart-define=TEST_PATIENT_PHONE=$env:TEST_PATIENT_PHONE", "--dart-define=TEST_PATIENT_PASSWORD=$env:TEST_PATIENT_PASSWORD"
    }
    if ($PatientTools) { flutter test test/live_tools_test.dart --dart-define=TEST_PATIENT_TOOLS=true --reporter expanded --dart-define=INTEGRATION_TEST_SHOULD_REPORT_RESULTS_TO_NATIVE=false @defines }
    elseif ($DoctorApp) { flutter test test/live_doctor_test.dart --dart-define=TEST_DOCTOR_APP=true --reporter expanded --dart-define=INTEGRATION_TEST_SHOULD_REPORT_RESULTS_TO_NATIVE=false @defines }
    elseif ($NativeWindows) { flutter test integration_test/patient_flow_test.dart -d windows @defines }
    else { flutter test test/live_patient_test.dart --reporter expanded --dart-define=INTEGRATION_TEST_SHOULD_REPORT_RESULTS_TO_NATIVE=false @defines }
    if ($LASTEXITCODE -ne 0) { throw 'Flutter integration test failed.' }
} finally { Pop-Location }


