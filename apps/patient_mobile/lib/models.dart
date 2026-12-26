typedef Json = Map<String, dynamic>;

class Patient {
  const Patient(this.name, this.healthId);
  final String name;
  final String healthId;

  factory Patient.fromJson(Json json) =>
      Patient(json['name'] as String, json['health_id'] as String);
}

class Allergy {
  Allergy.fromJson(Json json)
    : name = json['name'] as String,
      reaction = json['reaction'] as String,
      severity = json['severity'] as String;

  const Allergy(this.name, this.reaction, this.severity);
  final String name, reaction, severity;
  Json toJson() => {'name': name, 'reaction': reaction, 'severity': severity};
}

class PatientProfile {
  PatientProfile.fromJson(Json json)
    : name = json['name'] as String,
      phone = json['phone'] as String,
      birthDate = json['birth_date'] as String?,
      bloodGroup = json['blood_group'] as String?,
      allergies = (json['allergies'] as List<dynamic>)
          .map((item) => Allergy.fromJson(item as Json))
          .toList();

  final String name, phone;
  final String? birthDate, bloodGroup;
  final List<Allergy> allergies;
}

class AccessEvent {
  AccessEvent.fromJson(Json json)
    : id = json['id'] as String,
      event = json['event'] as String,
      at = DateTime.parse(json['at'] as String),
      actor = json['actor'] as String,
      actorRole = json['actor_role'] as String,
      purpose = json['purpose'] as String,
      clinic = json['clinic'] as String?;

  final String id, event, actor, actorRole, purpose;
  final String? clinic;
  final DateTime at;
}

class PatientCondition {
  PatientCondition.fromJson(Json json)
    : id = json['id'] as String,
      name = json['name'] as String,
      status = json['status'] as String,
      onsetDate = json['onset_date'] as String,
      resolvedDate = json['resolved_date'] as String?,
      note = json['note'] as String,
      source = json['source'] as String;

  final String id, name, status, onsetDate, note, source;
  final String? resolvedDate;
}

class HealthRecord {
  HealthRecord.fromJson(Json json)
    : id = json['id'] as String,
      title = json['title'] as String,
      category = json['category'] as String,
      date = json['date'] as String,
      provider = json['provider'] as String,
      note = json['note'] as String,
      source = json['source'] as String,
      filename = json['filename'] as String?,
      revision = json['revision'] as int? ?? 1,
      mime = json['mime'] as String?,
      clinical = json['clinical'] as Json?;

  final String id, title, category, date, provider, note, source;
  final String? filename, mime;
  final Json? clinical;
  final int revision;

  bool get isReport =>
      const ['Lab report', 'Imaging', 'Discharge summary'].contains(category);
  bool get isPrescription => category == 'Prescription';
}

class AccessRequest {
  AccessRequest.fromJson(Json json)
    : id = json['id'] as String,
      doctor = json['doctor'] as String,
      clinic = json['organization_id'] == null
          ? 'Individual practice'
          : [
              json['clinic'],
              json['organization_city'],
            ].whereType<String>().join(' · '),
      purpose = json['purpose'] as String,
      categories = (json['categories'] as List).cast<String>(),
      from = json['from_date'] as String,
      until = json['until'] as String,
      expiry = json['expiry'] as String,
      status = json['status'] as String,
      treatment = json['allow_treatment'] == true;

  final String id, doctor, clinic, purpose, from, until, expiry, status;
  final List<String> categories;
  final bool treatment;
}

class Wallet {
  const Wallet(this.records, this.requests, this.medications);
  final List<HealthRecord> records;
  final List<AccessRequest> requests;
  final List<Medication> medications;
}

class Medication {
  Medication.fromJson(Json json)
    : id = json['id'] as String,
      name = json['name'] as String,
      strength = json['strength'] as String,
      frequency = json['frequency'] as String,
      startDate = json['start_date'] as String,
      source = json['source'] as String,
      times = (json['reminder_times'] as List? ?? []).cast<String>(),
      active = json['active'] as bool;

  final String id, name, strength, frequency, startDate, source;
  final bool active;
  final List<String> times;
}
