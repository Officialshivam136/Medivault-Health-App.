import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:medivault_patient/api.dart';
import 'package:medivault_patient/doctor.dart';

void main() {
  const doctor = String.fromEnvironment('TEST_DOCTOR_PHONE');
  const patient = String.fromEnvironment('TEST_PATIENT_PHONE');
  if (doctor.isEmpty ||
      patient.isEmpty ||
      !const bool.fromEnvironment('TEST_DOCTOR_APP')) {
    test('live doctor app', () {}, skip: 'Run test-live.ps1 -DoctorApp');
    return;
  }
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets(
    'doctor requests access, records a consultation and issues a prescription to the patient wallet',
    (tester) async {
      final client = PatientApi(Dio(BaseOptions(baseUrl: apiBase)));
      client.token = await client.authenticate(
        patient,
        const String.fromEnvironment('TEST_PATIENT_PASSWORD'),
      );
      addTearDown(() async {
        await client.signOut();
        client.close();
      });
      final who = await client.me();
      tester.testTextInput.register();
      await tester.pumpWidget(const ProviderScope(child: DoctorApp()));
      Future<void> waitFor(Finder target) async {
        for (int i = 0; i < 100; i++) {
          await tester.pump(const Duration(milliseconds: 60));
          if (target.evaluate().isNotEmpty) return;
          await Future<void>.delayed(const Duration(milliseconds: 60));
        }
        fail('Missing $target');
      }

      Future<void> tap(Finder target) async {
        await waitFor(target);
        await Scrollable.ensureVisible(tester.element(target), alignment: 0.5);
        await tester.pumpAndSettle(
          const Duration(milliseconds: 100),
          EnginePhase.sendSemanticsUpdate,
          const Duration(seconds: 12),
        );
        await tester.tap(target);
        await tester.pumpAndSettle(
          const Duration(milliseconds: 100),
          EnginePhase.sendSemanticsUpdate,
          const Duration(seconds: 12),
        );
      }

      Future<void> click(String label) => tap(find.text(label).last);
      Future<void> field(String name, String value) async {
        final finder = find.byKey(ValueKey(name));
        await tester.ensureVisible(finder);
        await tester.enterText(finder, value);
        await tester.pumpAndSettle(
          const Duration(milliseconds: 100),
          EnginePhase.sendSemanticsUpdate,
          const Duration(seconds: 12),
        );
      }

      Future<void> login(String phone, String password) async {
        await tester.enterText(find.byType(TextField).first, phone);
        await tester.enterText(find.byType(TextField).last, password);
        await click('Sign in');
      }

      await tester.pumpAndSettle(
        const Duration(milliseconds: 100),
        EnginePhase.sendSemanticsUpdate,
        const Duration(seconds: 12),
      );
      await login(
        patient,
        const String.fromEnvironment('TEST_PATIENT_PASSWORD'),
      );
      await waitFor(find.textContaining('approved doctor account'));
      await login(doctor, const String.fromEnvironment('TEST_DOCTOR_PASSWORD'));
      await waitFor(find.text('Publish availability'));
      await click('Access');
      await click('Request access');
      await field('health_id', who.healthId);
      await field('purpose', 'Synthetic doctor consultation');
      await click('Prescription');
      await click('Request treatment permission');
      await click('Send request');
      await waitFor(find.textContaining('Pending'));
      final link = (await client.rows('/consents')).single['id'];
      await client.submit('/consents/$link/decision', {'status': 'Approved'});
      await tap(find.byTooltip('Refresh'));
      await click('Open authorized records');
      await click('Record consultation');
      await field('complaint', 'Synthetic complaint');
      await field('diagnosis', 'Synthetic diagnosis');
      await click('Include prescription');
      for (final key in [
        'medicine',
        'strength',
        'dose',
        'frequency',
        'route',
        'duration',
      ]) {
        await field(key, 'Synthetic $key');
      }
      await click('Issue prescription');
      await waitFor(find.text('Prescription issued'));
      final wallet = await client.wallet();
      expect(wallet.records.where((r) => r.isPrescription), hasLength(1));
      expect(wallet.records, hasLength(2));
      await client.submit('/consents/$link/decision', {'status': 'Revoked'});
      await tap(find.byTooltip('Refresh'));
      await waitFor(find.textContaining('Revoked'));
      expect(find.text('Open authorized records'), findsNothing);
      await tap(find.byTooltip('Sign out'));
      await waitFor(find.text('Clinician sign in'));
    },
  );
}
