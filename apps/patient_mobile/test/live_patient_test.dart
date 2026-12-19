import 'package:flutter_test/flutter_test.dart';

import '../integration_test/patient_flow_test.dart';

void main() {
  if (const String.fromEnvironment('TEST_DOCTOR_PHONE').isEmpty) {
    test(
      'live patient workflow',
      () {},
      skip: 'Run test-live.ps1 to provision a clinician.',
    );
    return;
  }
  patientFlow(headless: true);
}
