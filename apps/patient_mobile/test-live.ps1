param([switch]$NativeWindows)
$ErrorActionPreference = 'Stop'
$mobile = $PSScriptRoot
$backend = (Resolve-Path (Join-Path $mobile '../../backend')).Path
$env:DOCTOR_NAME = 'Synthetic mobile test clinician'
$env:DOCTOR_CLINIC = 'Synthetic mobile test clinic'
$env:DOCTOR_REGISTRATION_NUMBER = 'MOBILE-TEST'
$env:DOCTOR_PHONE = '82' + (Get-Random -Minimum 10000000 -Maximum 99999999)
$env:DOCTOR_PASSWORD = [guid]::NewGuid().ToString('N')
Push-Location $backend
try {
    npm.cmd run provision-doctor
    if ($LASTEXITCODE -ne 0) { throw 'Synthetic clinician provisioning failed.' }
} finally { Pop-Location }
Push-Location $mobile
try {
    $defines = @("--dart-define=API_ORIGIN=http://127.0.0.1:43189", "--dart-define=TEST_DOCTOR_PHONE=$env:DOCTOR_PHONE", "--dart-define=TEST_DOCTOR_PASSWORD=$env:DOCTOR_PASSWORD")
    if ($NativeWindows) { flutter test integration_test/patient_flow_test.dart -d windows @defines }
    else { flutter test test/live_patient_test.dart --dart-define=INTEGRATION_TEST_SHOULD_REPORT_RESULTS_TO_NATIVE=false @defines }
    if ($LASTEXITCODE -ne 0) { throw 'Flutter integration test failed.' }
} finally { Pop-Location }


