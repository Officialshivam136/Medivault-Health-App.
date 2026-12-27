import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:medivault_patient/api.dart';
import 'package:medivault_patient/main.dart';
import 'package:medivault_patient/push.dart';
import 'package:medivault_patient/records.dart';

import 'care_flow.dart';
import 'push_device.dart';

class TestFiles extends PatientFiles {
  final image = base64Decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVQImWP4DwYMEAoAU7oL9W/sIDEAAAAASUVORK5CYII=',
  );
  Uint8List? savedBytes;
  String? savedName;

  @override
  Future<Attachment> pick() async => Attachment('sample-report.png', image);

  @override
  Future<bool> save(String name, Uint8List bytes, String mime) async {
    savedName = name;
    savedBytes = bytes;
    return true;
  }
}

void main() => patientFlow();

void patientFlow({bool headless = false}) {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  const fixturePhone = String.fromEnvironment('TEST_DOCTOR_PHONE');

  testWidgets(
    'patient uses live wallet, appointments, follow-ups, alerts, medication and consent APIs',
    (tester) async {
      if (headless) FlutterSecureStorage.setMockInitialValues({});
      tester.testTextInput.register();
      const doctorPhone = fixturePhone;
      const doctorPassword = String.fromEnvironment('TEST_DOCTOR_PASSWORD');
      expect(
        doctorPhone,
        isNotEmpty,
        reason: 'Run the mobile integration fixture first.',
      );
      final dio = Dio(
        BaseOptions(baseUrl: apiBase, headers: {'X-Client': 'mobile'}),
      );
      addTearDown(() => dio.close(force: true));
      final random = Random.secure();
      const existing = String.fromEnvironment('TEST_PATIENT_PHONE');
      final phone = existing.isNotEmpty
          ? existing
          : '81${List.generate(8, (_) => random.nextInt(10)).join()}';
      final password = existing.isNotEmpty
          ? const String.fromEnvironment('TEST_PATIENT_PASSWORD')
          : List.generate(
              24,
              (_) => random.nextInt(36).toRadixString(36),
            ).join();

      Options bearer(String token) =>
          Options(headers: {'Authorization': 'Bearer $token'});
      final files = TestFiles();
      const testPush = bool.fromEnvironment('TEST_PUSH');
      final device = TestPushDevice(phone);
      addTearDown(device.dispose);
      const storage = FlutterSecureStorage();
      await storage.delete(key: 'medivault_patient_session');
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            filesProvider.overrideWithValue(files),
            if (testPush) pushDeviceProvider.overrideWithValue(device),
          ],
          child: const MediVault(),
        ),
      );

      Future<void> until(Finder finder) async {
        for (var i = 0; i < 120; i++) {
          await tester.pump(const Duration(milliseconds: 50));
          if (finder.evaluate().isNotEmpty) return;
          await Future<void>.delayed(const Duration(milliseconds: 50));
        }
        fail('Missing expected widget: $finder');
      }

      Future<void> tap(Finder finder) async {
        await until(finder);
        await Scrollable.ensureVisible(tester.element(finder), alignment: 0.5);
        await tester.pumpAndSettle(
          const Duration(milliseconds: 100),
          EnginePhase.sendSemanticsUpdate,
          const Duration(seconds: 12),
        );
        await tester.tap(finder);
        await tester.pumpAndSettle(
          const Duration(milliseconds: 100),
          EnginePhase.sendSemanticsUpdate,
          const Duration(seconds: 12),
        );
      }

      await until(find.byKey(const Key('login-phone')));
      if (existing.isEmpty) {
        await tap(find.text('Create a patient account'));
        await tester.enterText(
          find.byKey(const Key('register-name')),
          'Synthetic mobile patient',
        );
        await tester.enterText(
          find.widgetWithText(TextFormField, 'Email address'),
          'mobile-$phone@example.invalid',
        );
      }
      await tester.enterText(find.byKey(const Key('login-phone')), phone);
      await tester.enterText(find.byKey(const Key('login-password')), password);
      await tap(find.text(existing.isEmpty ? 'Create account' : 'Sign in'));
      // The registration form also contains the patient's name while the API request is in flight.
      await until(find.text('MediVault Health ID'));
      await until(find.text('Synthetic mobile patient'));
      final patientToken = (await storage.read(
        key: 'medivault_patient_session',
      ))!;
      final patient = bearer(patientToken);
      addTearDown(() async {
        // Also retire the test device if a UI assertion interrupts sign-out.
        await dio.post('/auth/logout', options: patient, data: {});
      });
      final doctor = bearer(
        (await dio.post(
              '/auth/login',
              data: {'phone': doctorPhone, 'password': doctorPassword},
            )).data['access_token']
            as String,
      );
      final healthId =
          (await dio.get('/me', options: patient)).data['health_id'] as String;

      Future<String> request(
        String purpose,
        List<String> categories,
        bool treatment,
      ) async =>
          (await dio.post(
                '/consents',
                options: doctor,
                data: {
                  'health_id': healthId,
                  'purpose': purpose,
                  'categories': categories,
                  'from': '2025-01-01',
                  'until': '2099-12-31',
                  'expiry': '2099-12-31',
                  'allow_treatment': treatment,
                },
              )).data['id']
              as String;

      if (testPush) {
        expect(
          (await dio.get(
            '/notifications/push',
            options: patient,
          )).data['project_id'],
          'medivault-local-test',
        );
        await tap(find.byTooltip('Notifications'));
        final setting = find.byKey(const Key('device-push'));
        await tap(setting);
        await until(
          find.textContaining('Allow notifications in your device settings'),
        );
        device.permission = true;
        await tap(setting);
        await until(
          find.byWidgetPredicate(
            (w) =>
                w is SwitchListTile &&
                w.key == const Key('device-push') &&
                w.value &&
                w.onChanged != null,
          ),
        );
        device.fid = '${device.fid}-rotated';
        device.refreshes.add(device.fid);
        await tester.pumpAndSettle();
        await tester.pageBack();
        await tester.pumpAndSettle();
      }
      final treatment = await request('Prescription follow-up', [
        'Consultation',
        'Prescription',
      ], true);
      await dio.post(
        '/consents/$treatment/decision',
        options: patient,
        data: {'status': 'Approved'},
      );
      await dio.post(
        '/consents/$treatment/consultations',
        options: doctor,
        data: {
          'submission_id': healthId
              .substring(3)
              .replaceFirstMapped(
                RegExp(r'(.{8})(.{4})(.{4})(.{4})(.{12})'),
                (m) =>
                    '${m[1]}-${m[2]}-4${m[3]!.substring(1)}-8${m[4]!.substring(1)}-${m[5]}',
              )
              .toLowerCase(),
          'date': '2026-01-01',
          'complaint': 'Synthetic visit',
          'diagnosis': 'Sample finding',
          'notes': 'Sample note',
          'observations': '',
          'follow_up_date': DateTime.now()
              .toUtc()
              .add(const Duration(days: 5))
              .toIso8601String()
              .substring(0, 10),
          'items': [
            {
              'medicine': 'Synthetic medicine',
              'strength': 'Sample strength',
              'dose': 'Sample dose',
              'frequency': 'Sample frequency',
              'route': 'Sample route',
              'duration': 'Sample duration',
              'instructions': 'Sample instructions',
            },
          ],
        },
      );
      await exerciseCare(tester, dio, doctor, patient, tap, until);
      final grant = await request('Mobile report review', [
        'Lab report',
      ], false);
      final secondary = await request('Secondary report review', [
        'Lab report',
      ], false);
      if (testPush) await device.verifyBackend('delivered');

      await tap(find.byTooltip('Refresh wallet'));
      await tap(find.text('Prescriptions'));
      await tap(find.text('Prescription · Synthetic visit'));
      await until(find.text('Synthetic medicine'));
      expect(find.text('Instructions · Sample instructions'), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();

      await tap(find.text('Reports'));
      await tap(find.text('Add record'));
      await tester.enterText(
        find.widgetWithText(TextFormField, 'Record title'),
        'Synthetic mobile report',
      );
      await tester.enterText(
        find.widgetWithText(TextFormField, 'Provider'),
        'Test clinic',
      );
      await tap(find.text('Choose document'));
      await until(find.text('sample-report.png'));
      await tap(find.text('Save record'));
      // The same title is still visible in the form while the file is scanned.
      await tap(find.widgetWithText(ListTile, 'Synthetic mobile report'));
      await tap(find.text('Download document'));
      await until(find.text('Document saved'));
      expect(files.savedBytes, files.image);
      expect(files.savedName, 'sample-report.png');
      await tester.pageBack();
      await tester.pumpAndSettle();

      await tap(find.text('Medicines'));
      await tap(find.text('Add medication'));
      await tester.enterText(
        find.widgetWithText(TextFormField, 'Medication name'),
        'Synthetic medication',
      );
      await tester.enterText(
        find.widgetWithText(TextFormField, 'Strength'),
        'Sample strength',
      );
      await tester.enterText(
        find.widgetWithText(TextFormField, 'Frequency'),
        'Sample frequency',
      );
      await tap(find.text('Save medication'));
      await until(find.text('Mark as previous'));
      await until(find.text('Synthetic medication'));
      final [medication] =
          (await dio.get('/medications', options: patient)).data as List;
      expect(medication['active'], isTrue);
      await tap(find.text('Mark as previous'));
      await until(find.text('Mark as current'));
      expect(
        ((await dio.get('/medications', options: patient)).data as List)
            .single['active'],
        isFalse,
      );
      if (testPush) {
        device.deliveries.add(null);
        await tester.pumpAndSettle();
        device.opens.add(null);
        await until(find.text('Notifications'));
      } else {
        await tap(find.byTooltip('Notifications'));
      }
      await tap(find.text('Open access').first);
      await until(find.text('Doctor access'));
      Future<void> locateAction(Finder action) async {
        final scroll = find.byType(Scrollable).first;
        tester.state<ScrollableState>(scroll).position.jumpTo(0);
        await tester.pumpAndSettle();
        await tester.scrollUntilVisible(action, 140, scrollable: scroll);
      }

      final target = find.byKey(ValueKey(grant));
      final approve = find.descendant(
        of: target,
        matching: find.text('Approve'),
      );
      await locateAction(approve);
      await tap(approve);
      await tap(find.text('Confirm approve'));
      final revoke = find.descendant(of: target, matching: find.text('Revoke'));
      await locateAction(revoke);
      final scoped = await dio.get('/consents/$grant/records', options: doctor);
      expect((scoped.data as List).single['title'], 'Synthetic mobile report');
      await tap(revoke);
      await tap(find.text('Confirm revoke'));
      await locateAction(
        find.descendant(of: target, matching: find.text('Revoked')),
      );
      final denied = await dio.get(
        '/consents/$grant/records',
        options: doctor.copyWith(validateStatus: (_) => true),
      );
      expect(denied.statusCode, 403);

      final secondaryCard = find.byKey(ValueKey(secondary));
      final reject = find.descendant(
        of: secondaryCard,
        matching: find.text('Reject'),
      );
      await locateAction(reject);
      await tap(reject);
      await tap(find.text('Confirm reject'));
      await locateAction(
        find.descendant(of: secondaryCard, matching: find.text('Denied')),
      );

      await tap(find.byTooltip('Sign out'));
      await until(find.byKey(const Key('login-phone')));
      expect(await storage.read(key: 'medivault_patient_session'), isNull);
      if (testPush) {
        expect(await storage.read(key: PushController.key), isNull);
        expect(device.cleared, greaterThan(0));
        await device.verifyBackend('removed');
      }
      await tester.enterText(find.byKey(const Key('login-phone')), phone);
      await tester.enterText(find.byKey(const Key('login-password')), password);
      await tap(find.text('Sign in'));
      await tap(find.text('Medicines'));
      await until(find.text('Mark as current'));
      await tap(find.text('Mark as current'));
      await until(find.text('Mark as previous'));
      expect(find.text('Synthetic medication'), findsOneWidget);
      if (testPush) {
        await tap(find.byTooltip('Notifications'));
        final setting = find.byKey(const Key('device-push'));
        await until(setting);
        expect(tester.widget<SwitchListTile>(setting).value, isFalse);
        await tap(setting);
        await until(
          find.byWidgetPredicate(
            (w) =>
                w is SwitchListTile &&
                w.key == const Key('device-push') &&
                w.value &&
                w.onChanged != null,
          ),
        );
        await tap(setting);
        await until(
          find.byWidgetPredicate(
            (w) =>
                w is SwitchListTile &&
                w.key == const Key('device-push') &&
                !w.value &&
                w.onChanged != null,
          ),
        );
        expect(await storage.read(key: PushController.key), isNull);
        await device.verifyBackend('removed');
        await tester.pageBack();
        await tester.pumpAndSettle();
      }
      await tap(find.byTooltip('Sign out'));
      await until(find.byKey(const Key('login-phone')));
    },
    skip: fixturePhone.isEmpty,
  );
}
