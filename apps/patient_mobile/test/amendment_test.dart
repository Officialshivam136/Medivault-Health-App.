import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:medivault_patient/api.dart';
import 'package:medivault_patient/models.dart';
import 'package:medivault_patient/records.dart';

void main() {
  testWidgets('patient can compare a corrected prescription to its original', (
    tester,
  ) async {
    Json snapshot(String value) => {
      'title': 'Example prescription',
      'note': '',
      'clinical': {
        'items': [
          {'medicine': 'Synthetic item', 'instructions': value},
        ],
      },
    };
    final client = Dio();
    final api = PatientApi(client)..token = 'synthetic';
    addTearDown(api.close);
    client.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) {
          expect(options.path, '/records/example/amendments');
          expect(options.headers['Authorization'], 'Bearer synthetic');
          handler.resolve(
            Response<List<dynamic>>(
              requestOptions: options,
              data: [
                {
                  'revision': 2,
                  'clinician': 'Sample clinician',
                  'reason': 'Corrected a typing error',
                  'amended_at': '2026-01-02T00:00:00Z',
                  'previous': snapshot('Former wording'),
                  'current': snapshot('Latest wording'),
                },
              ],
            ),
          );
        },
      ),
    );
    final record = HealthRecord.fromJson({
      ...snapshot('Latest wording'),
      'id': 'example',
      'revision': 2,
      'category': 'Prescription',
      'date': '2026-01-01',
      'provider': 'Clinic',
      'source': 'Clinician-authored',
    });
    await tester.pumpWidget(
      ProviderScope(
        overrides: [apiProvider.overrideWithValue(api)],
        child: MaterialApp(home: RecordPage(record: record)),
      ),
    );
    expect(find.textContaining('Former wording'), findsNothing);
    await tester.tap(find.text('Version history'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Version 2 · Sample clinician'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Corrected a typing error'), findsOneWidget);
    expect(find.textContaining('Former wording'), findsOneWidget);
    expect(find.textContaining('Latest wording'), findsNWidgets(2));
  });
}
