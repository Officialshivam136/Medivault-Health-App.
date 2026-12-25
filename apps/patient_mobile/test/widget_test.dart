import 'package:flutter_test/flutter_test.dart';
import 'package:medivault_patient/models.dart';

void main() {
  test('clinical prescriptions and uploaded prescription records share the wallet category', () {
    final uploaded = HealthRecord.fromJson({
      'id': 'sample',
      'title': 'Prescription scan',
      'category': 'Prescription',
      'date': '2026-01-01',
      'provider': 'Sample clinic',
      'note': '',
      'source': 'Patient-reported',
      'filename': 'scan.pdf',
      'mime': 'application/pdf',
    });
    expect(uploaded.isPrescription, isTrue);
    expect(uploaded.isReport, isFalse);
    expect(uploaded.clinical, isNull);
  });

  test('consent reads the managed clinic and treatment scope from the API', () {
    final request = AccessRequest.fromJson({
      'id': 'sample',
      'doctor': 'Sample clinician',
      'clinic': 'Sample clinic',
      'organization_id': 'test',
      'organization_city': 'Pune',
      'purpose': 'Follow-up',
      'categories': ['Lab report'],
      'from_date': '2026-01-01',
      'until': '2026-02-01',
      'expiry': '2026-02-02',
      'status': 'Pending',
      'allow_treatment': true,
    });
    expect(request.clinic, 'Sample clinic · Pune');
    expect(request.treatment, isTrue);
    expect(request.expiry, '2026-02-02');
  });

  test('patient profile and access history use the backend response', () {
    final profile = PatientProfile.fromJson({
      'name': 'Synthetic patient',
      'phone': '9000000000',
      'birth_date': '1995-01-01',
      'blood_group': 'O+',
      'allergies': [
        {'name': 'Pollen', 'reaction': 'Sneezing', 'severity': 'Mild'},
      ],
    });
    final event = AccessEvent.fromJson({
      'id': '1',
      'event': 'Viewed records',
      'at': '2026-01-01T10:00:00Z',
      'actor': 'Synthetic clinician',
      'actor_role': 'doctor',
      'purpose': 'Follow-up',
      'clinic': 'Synthetic clinic',
    });
    expect(profile.allergies.single.toJson()['name'], 'Pollen');
    expect(profile.bloodGroup, 'O+');
    expect(event.actorRole, 'doctor');
    expect(event.event, 'Viewed records');
    final condition = PatientCondition.fromJson({
      'id': 'sample',
      'name': 'Synthetic condition',
      'status': 'Resolved',
      'onset_date': '2026-01-01',
      'resolved_date': '2026-02-01',
      'note': 'Synthetic only',
      'source': 'Patient-reported',
    });
    expect(condition.status, 'Resolved');
    expect(condition.source, 'Patient-reported');
  });
}
