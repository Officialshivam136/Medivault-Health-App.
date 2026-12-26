import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:medivault_patient/api.dart';
import 'package:medivault_patient/booking.dart';
import 'package:medivault_patient/care.dart';
import 'package:medivault_patient/care_state.dart';
import 'package:medivault_patient/models.dart';
import 'package:medivault_patient/notifications.dart';

Json slot(String id, String doctor, String? membership) => {
  'id': id,
  'doctor_id': doctor,
  'doctor': 'Dr. Test',
  'membership_id': membership,
  'clinic': 'Example practice',
  'starts_at': '2098-12-31T18:30:00.000Z',
};

void main() {
  test('IST picker, slot day and display agree across UTC year boundary', () {
    final instant = indiaInstant(DateTime.utc(2099), 0, 0);
    expect(instant, DateTime.utc(2098, 12, 31, 18, 30));
    final choice = Slot.fromJson(slot('1', 'A', null));
    expect(choice.start, instant);
    expect(choice.day, DateTime.utc(2099));
    expect(indiaTime(instant).hour, 0);
  });

  test(
    'rescheduling respects membership and a referral respects the doctor',
    () {
      final schedule = Schedule.fromJson({
        'appointments': [
          {...slot('visit', 'A', 'clinic'), 'status': 'Booked'},
        ],
        'slots': [
          slot('1', 'A', null),
          slot('2', 'A', 'clinic'),
          slot('3', 'B', 'other'),
        ],
        'follow_ups': [
          {
            'id': 'follow',
            'doctor_id': 'A',
            'status': 'Open',
            'due_at': '2099-01-01T09:00:00+05:30',
          },
        ],
      });
      expect(schedule.choices(visit: schedule.booked.single).single.id, '2');
      expect(
        schedule.choices(followUp: schedule.open.single).map((s) => s.id),
        ['1', '2'],
      );
      expect(schedule.choices(), hasLength(3));
    },
  );

  testWidgets(
    'lost booking race refreshes availability without a false confirmation',
    (tester) async {
      tester.view.physicalSize = const Size(360, 740);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final dio = Dio();
      final api = PatientApi(dio)..token = 'fixture';
      addTearDown(api.close);
      var taken = false;
      dio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (options, handler) {
            expect(options.headers['Authorization'], 'Bearer fixture');
            expect(options.path, '/appointments');
            expect(options.data, {'slot_id': 'one'});
            taken = true;
            handler.reject(
              DioException(
                requestOptions: options,
                response: Response(requestOptions: options, statusCode: 409),
              ),
            );
          },
        ),
      );
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            apiProvider.overrideWithValue(api),
            calendar.overrideWith(
              (ref) async => Schedule.fromJson({
                'slots': [if (!taken) slot('one', 'A', null)],
                'appointments': [],
                'follow_ups': [],
              }),
            ),
          ],
          child: const MaterialApp(home: BookingPage()),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('slot-one')));
      await tester.pumpAndSettle();
      final confirm = find.text('Confirm booking');
      await tester.ensureVisible(confirm);
      await tester.pumpAndSettle();
      await tester.tap(confirm);
      await tester.pumpAndSettle();
      expect(taken, isTrue);
      expect(find.text('Check again'), findsOneWidget);
      expect(find.textContaining('Booked for'), findsNothing);
    },
  );

  testWidgets('inbox pages preserve opaque cursor and return to latest', (
    tester,
  ) async {
    final queries = <InboxQuery>[];
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          inboxProvider.overrideWith((ref, query) async {
            queries.add(query);
            return Inbox.fromJson({
              'unread_count': 0,
              'reminders_enabled': true,
              'next_cursor': query.before == null ? '123456789012345678' : null,
              'items': [
                {
                  'id': '1',
                  'kind': query.before == null ? 'Latest' : 'Older',
                  'available_at': '2026-12-18T15:00:00Z',
                  'read_at': '2026-12-18T16:00:00Z',
                  'message': 'Update',
                  'target': 'Sharing',
                },
              ],
            });
          }),
        ],
        child: const MaterialApp(home: NotificationCentre()),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Earlier notifications'));
    await tester.pumpAndSettle();
    expect(queries.last.before, '123456789012345678');
    expect(find.text('Older'), findsOneWidget);
    await tester.tap(find.text('Newer notifications'));
    await tester.pumpAndSettle();
    expect(find.text('Latest'), findsOneWidget);
  });
}
