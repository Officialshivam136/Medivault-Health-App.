import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:medivault_patient/care.dart';

Future<void> exerciseCare(
  WidgetTester tester,
  Dio dio,
  Options doctor,
  Options patient,
  Future<void> Function(Finder) tap,
  Future<void> Function(Finder) until,
) async {
  Future<Schedule> schedule(Options user) async =>
      Schedule.fromJson((await dio.get('/appointments', options: user)).data);
  Future<Inbox> alerts(Options user) async =>
      Inbox.fromJson((await dio.get('/notifications', options: user)).data);
  Future<void> back() async {
    await tester.pageBack();
    await tester.pumpAndSettle();
  }

  final start = indiaInstant(
    indiaTime(DateTime.now()).add(const Duration(days: 5)),
    10,
    0,
  );
  final published = await dio.post(
    '/appointments/slots',
    options: doctor,
    data: {'starts_at': start.toIso8601String(), 'count': 3},
  );
  final ids = (published.data as List)
      .map((row) => row['id'] as String)
      .toList();
  Finder slot(int index) => find.byKey(ValueKey('slot-${ids[index]}'));
  Future<void> confirm(String title) async {
    final button = find.text(title);
    await tester.scrollUntilVisible(
      button,
      180,
      scrollable: find.byType(Scrollable).first,
    );
    await tap(button);
  }

  try {
    await tap(find.byTooltip('Notifications'));
    await tap(find.text('Open wallet').first);
    await until(find.text('Medical history'));
    await tester.scrollUntilVisible(
      find.text('Synthetic visit'),
      120,
      scrollable: find.byType(Scrollable).first,
    );
    await tap(find.text('Synthetic visit'));
    await until(find.textContaining('Follow-up recommended ·'));
    await tap(find.text('View follow-ups'));
    await until(find.text('Book follow-up'));
    await back();
    await back();
    await tap(find.byTooltip('Notifications'));
    await until(find.text('Follow-up recommended'));
    await tap(find.text('Open appointments').first);
    await tap(find.text('Book follow-up'));
    await tap(slot(0));
    await confirm('Confirm booking');
    await until(find.text('Follow-up booked'));
    final booked = (await schedule(patient)).booked.single;
    expect(booked.start, start);
    expect(booked.followUpId, isNotNull);
    expect((await schedule(doctor)).booked.single.id, booked.id);
    expect((await alerts(doctor)).items.first.kind, 'Appointment booked');

    await tap(find.text('Reschedule'));
    await tap(slot(1));
    await confirm('Confirm new time');
    await until(find.text('Follow-up booked'));
    final moved = (await schedule(patient)).booked.single;
    expect(moved.start, start.add(const Duration(minutes: 30)));
    expect(moved.followUpId, booked.followUpId);
    expect(
      (await schedule(doctor)).slots.any((s) => s.id == ids.first),
      isTrue,
    );
    await tap(find.text('Cancel visit'));
    await tap(find.text('Keep visit'));
    expect((await schedule(patient)).booked.single.id, moved.id);
    await tap(find.text('Cancel visit'));
    await tap(find.text('Confirm cancellation'));
    await until(find.text('Book follow-up'));
    expect((await schedule(patient)).open.single.id, booked.followUpId);
    await tap(find.text('Mark done'));
    await until(find.text('Add reminder'));
    expect((await schedule(patient)).followUps.single.status, 'Done');

    await tap(find.text('Add reminder'));
    await tap(find.text('Save reminder'));
    await until(find.text('Personal reminder'));
    final personal = (await schedule(patient)).open.single;
    expect(indiaTime(personal.due).hour, 9);
    expect(personal.doctorId, isNull);
    await tap(find.text('Dismiss'));
    await tester.pumpAndSettle();
    expect((await schedule(patient)).open, isEmpty);

    await tap(find.text('Book a visit'));
    await until(find.byKey(const Key('select-practice')));
    if (slot(2).evaluate().isEmpty) {
      await tap(find.byKey(const Key('select-practice')));
      await tap(find.text('Synthetic mobile test clinician').last);
    }
    await tap(slot(2));
    await confirm('Confirm booking');
    await until(find.text('Confirmed'));
    final regular = (await schedule(patient)).booked.single;
    expect(regular.followUpId, isNull);
    await back();
    await until(find.textContaining('Synthetic mobile test clinician'));
    await dio.post(
      '/appointments/${regular.id}/cancel',
      data: {},
      options: doctor,
    );

    await dio.post(
      '/follow-ups',
      options: patient,
      data: {
        'due_at': DateTime.now()
            .toUtc()
            .add(const Duration(seconds: 3))
            .toIso8601String(),
      },
    );
    expect(
      (await alerts(patient)).items.any((n) => n.kind == 'Follow-up reminder'),
      isFalse,
    );
    await Future<void>.delayed(const Duration(milliseconds: 3300));
    await tap(find.byTooltip('Notifications'));
    await until(find.text('Follow-up reminder'));
    await until(find.text('Appointment cancelled').first);
    const reminders = Key('reminder-preference');
    Future<void> toggleReminders(bool expected) async {
      await tap(find.byKey(reminders));
      // A completed animation does not imply that the inbox reload has arrived.
      await until(
        find.byWidgetPredicate(
          (w) =>
              w is SwitchListTile &&
              w.key == reminders &&
              w.value == expected &&
              w.onChanged != null,
        ),
      );
    }

    await toggleReminders(false);
    expect((await alerts(patient)).reminders, isFalse);
    expect(find.text('Follow-up reminder'), findsNothing);
    await toggleReminders(true);
    await until(find.text('Follow-up reminder'));
    await tap(find.text('Mark read').first);
    expect((await alerts(patient)).items.first.unread, isFalse);
    tester
        .state<ScrollableState>(find.byType(Scrollable).first)
        .position
        .jumpTo(0);
    await tester.pumpAndSettle();
    await tap(find.text('Mark all read'));
    await tap(find.text('Unread (0)'));
    await until(find.text('You’re all caught up.'));
    expect((await alerts(patient)).unreadCount, 0);
    await back();
    await tap(find.text('Appointments'));
    await until(find.text('Due'));
    await tap(find.text('Mark done'));
    await tap(find.text('Visit and reminder history'));
    await tester.scrollUntilVisible(
      find.textContaining('Rescheduled ·'),
      150,
      scrollable: find.byType(Scrollable).first,
    );
    await back();
  } finally {
    for (final visit in (await schedule(doctor)).booked) {
      await dio.post(
        '/appointments/${visit.id}/cancel',
        data: {},
        options: doctor,
      );
    }
    for (final slot in (await schedule(
      doctor,
    )).slots.where((s) => ids.contains(s.id))) {
      await dio.post(
        '/appointments/slots/${slot.id}/withdraw',
        data: {},
        options: doctor,
      );
    }
  }
}
