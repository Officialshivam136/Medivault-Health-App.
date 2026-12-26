import 'models.dart';

// Store instants as UTC. Only use India wall-clock components when rendering
// or interpreting the date and time pickers, regardless of the phone's zone.
const indiaOffset = Duration(hours: 5, minutes: 30);
DateTime indiaTime(DateTime instant) => instant.toUtc().add(indiaOffset);
DateTime indiaInstant(DateTime day, int hour, int minute) => DateTime.utc(
  day.year,
  day.month,
  day.day,
  hour,
  minute,
).subtract(indiaOffset);

class Slot {
  Slot.fromJson(Json row)
    : id = row['id'] as String,
      doctorId = row['doctor_id'] as String,
      doctor = row['doctor'] as String,
      clinic = row['clinic'] as String,
      membershipId = row['membership_id'] as String?,
      city = row['city'] as String?,
      specialty = row['specialization'] as String?,
      start = DateTime.parse(row['starts_at'] as String).toUtc();

  final String id, doctorId, doctor, clinic;
  final String? membershipId, specialty, city;
  final DateTime start;

  String get practice => '$doctorId/${membershipId ?? "individual"}';
  DateTime get day {
    final local = indiaTime(start);
    return DateTime.utc(local.year, local.month, local.day);
  }
}

class Visit extends Slot {
  Visit.fromJson(super.row)
    : status = row['status'] as String,
      followUpId = row['follow_up_id'] as String?,
      super.fromJson();

  final String status;
  final String? followUpId;
  bool get booked => status == 'Booked';
}

class FollowUp {
  FollowUp.fromJson(Json row)
    : id = row['id'] as String,
      doctorId = row['doctor_id'] as String?,
      doctor = row['doctor'] as String?,
      due = DateTime.parse(row['due_at'] as String).toUtc(),
      status = row['status'] as String;

  final String id, status;
  final String? doctorId, doctor;
  final DateTime due;
  String get title => doctor ?? 'Personal reminder';
}

class Schedule {
  Schedule.fromJson(Json row)
    : slots = (row['slots'] as List).cast<Json>().map(Slot.fromJson).toList(),
      visits = (row['appointments'] as List)
          .cast<Json>()
          .map(Visit.fromJson)
          .toList(),
      followUps = (row['follow_ups'] as List)
          .cast<Json>()
          .map(FollowUp.fromJson)
          .toList();

  final List<Slot> slots;
  final List<Visit> visits;
  final List<FollowUp> followUps;
  Iterable<Visit> get booked => visits.where((v) => v.booked);
  Iterable<FollowUp> get open => followUps.where((f) => f.status == 'Open');

  List<Slot> choices({Visit? visit, FollowUp? followUp}) => slots
      .where(
        (slot) =>
            (visit == null || slot.practice == visit.practice) &&
            (followUp?.doctorId == null || followUp!.doctorId == slot.doctorId),
      )
      .toList();
}

enum Destination { appointments, access, records, medications, family }

class Notice {
  Notice.fromJson(Json row)
    : id = row['id'] as String,
      kind = row['kind'] as String,
      message = row['message'] as String,
      date = DateTime.parse(row['available_at'] as String).toUtc(),
      unread = row['read_at'] == null,
      destination = switch (row['target']) {
        'Appointments' => Destination.appointments,
        'Medications' => Destination.medications,
        'Family' => Destination.family,
        'Sharing' => Destination.access,
        'Records' => Destination.records,
        _ => null,
      };

  final String id, kind, message;
  final DateTime date;
  final bool unread;
  final Destination? destination;
}

class Inbox {
  Inbox.fromJson(Json row)
    : items = (row['items'] as List).cast<Json>().map(Notice.fromJson).toList(),
      unreadCount = row['unread_count'] as int,
      reminders = row['reminders_enabled'] as bool,
      nextCursor = row['next_cursor'] as String?;

  final List<Notice> items;
  final int unreadCount;
  final bool reminders;
  final String? nextCursor;
}
