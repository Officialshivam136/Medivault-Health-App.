import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:medivault_patient/api.dart';
import 'package:medivault_patient/main.dart';

void main() {
  if (!const bool.fromEnvironment('TEST_PATIENT_TOOLS')) {
    test(
      'live family, emergency card and medication tools',
      () {},
      skip: 'Run test-live.ps1 -PatientTools',
    );
    return;
  }
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets(
    'patient creates a dependent journal, revokes the emergency card, reads a report and schedules reminders',
    (tester) async {
      final client = PatientApi(Dio(BaseOptions(baseUrl: apiBase)));
      client.token = await client.authenticate(
        const String.fromEnvironment('TEST_PATIENT_PHONE'),
        const String.fromEnvironment('TEST_PATIENT_PASSWORD'),
      );
      addTearDown(() async {
        await client.signOut();
        client.close();
      });
      final date = DateTime.now().toIso8601String().substring(0, 10);
      await client.submit('/medications', {
        'name': 'Sample medicine',
        'strength': 'Sample',
        'frequency': 'Sample',
        'start_date': date,
        'active': true,
      });
      await client.submit('/records', {
        'title': 'Sample report',
        'category': 'Lab report',
        'provider': 'Test clinic',
        'date': date,
        'note': 'Only synthetic report text.',
      });
      FlutterSecureStorage.setMockInitialValues({
        'medivault_patient_session': client.token!,
      });
      tester.testTextInput.register();
      await tester.pumpWidget(const ProviderScope(child: MediVault()));
      Future<void> until(Finder finder) async {
        for (var i = 0; i < 100; i++) {
          await tester.pump(const Duration(milliseconds: 60));
          if (finder.evaluate().isNotEmpty) return;
          await Future<void>.delayed(const Duration(milliseconds: 50));
        }
        fail('Missing $finder');
      }

      Future<void> tap(String text) async {
        await until(find.text(text));
        final finder = find.text(text).last;
        await Scrollable.ensureVisible(tester.element(finder), alignment: 0.5);
        await tester.pumpAndSettle();
        await tester.tap(finder);
        await tester.pumpAndSettle(
          const Duration(milliseconds: 100),
          EnginePhase.sendSemanticsUpdate,
          const Duration(seconds: 12),
        );
      }

      await until(find.text('Synthetic mobile patient'));
      await tap('हिन्दी');
      await until(find.text('परिवार और आपातकालीन कार्ड'));
      await tap('English');
      await tap('Family & emergency');
      await tap('Add dependent');
      await tester.enterText(
        find.byKey(const ValueKey('family-name')),
        'Synthetic child',
      );
      await tester.enterText(
        find.byKey(const ValueKey('family-relationship')),
        'Child',
      );
      await tap('I am authorized to manage this private journal.');
      await tap('Save');
      await tap('View profile');
      await tap('Add entry');
      await tester.enterText(
        find.byKey(const ValueKey('family-title')),
        'Sample checkup',
      );
      await tap('Save');
      await until(find.text('Sample checkup'));
      await tap('Hide details');
      await tap('Generate QR card');
      await tester.enterText(
        find.byKey(const ValueKey('family-contact')),
        'Sample contact',
      );
      await tap('I agree to share these details');
      await tap('Save');
      await until(find.byType(Image));
      expect((await client.details('/emergency'))['snapshot'], {
        'contact': 'Sample contact',
      });
      await tester.scrollUntilVisible(
        find.text('Revoke card'),
        140,
        scrollable: find.byType(Scrollable).first,
      );
      await tap('Revoke card');
      expect((await client.details('/emergency')).isEmpty, isTrue);
      await tester.pageBack();
      await tester.pumpAndSettle();
      await tap('Reports');
      await tap('Sample report');
      await tap('Summarize report');
      await until(find.textContaining('Highlights · Record note only'));
      await tester.pageBack();
      await tester.pumpAndSettle();
      await tap('Medicines');
      await tap('Daily reminder · IST');
      await tap('OK');
      await until(find.text('09:00 IST'));
      expect((await client.wallet()).medications.single.times, ['09:00']);
      await tap('Mark as previous');
      await until(find.text('Mark as current'));
      expect((await client.wallet()).medications.single.times, isEmpty);
    },
  );
}
