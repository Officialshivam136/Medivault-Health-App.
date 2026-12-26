import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'care.dart';
import 'models.dart';

const apiOrigin = String.fromEnvironment('API_ORIGIN');

String get apiBase {
  final origin = apiOrigin.isNotEmpty
      ? apiOrigin
      : kDebugMode
      ? (defaultTargetPlatform == TargetPlatform.android
            ? 'http://10.0.2.2:43189'
            : 'http://127.0.0.1:43189')
      : '';
  final url = Uri.tryParse(origin);
  if (url == null ||
      !url.hasAuthority ||
      url.userInfo.isNotEmpty ||
      url.query.isNotEmpty ||
      url.fragment.isNotEmpty ||
      (url.path.isNotEmpty && url.path != '/') ||
      (url.scheme != 'https' && !(kDebugMode && url.scheme == 'http'))) {
    throw StateError('A valid HTTPS API origin is required.');
  }
  return '${url.origin}/api/v1';
}

String friendlyError(Object error) {
  if (error is DioException) {
    return switch (error.response?.statusCode) {
      401 => 'Your session is invalid or has expired. Sign in again.',
      403 => 'You do not have permission to perform this action.',
      404 => 'This item is no longer available.',
      409 => 'This item has changed. Refresh and try again.',
      400 =>
        error.response?.data is Map
            ? (error.response?.data['message'] as String? ??
                  'Check the details and try again.')
            : 'Check the details and try again.',
      429 => 'Too many attempts. Wait a minute and try again.',
      _ => 'Could not reach MediVault. Check your connection and retry.',
    };
  }
  return error is StateError
      ? error.message
      : 'Something went wrong. Try again.';
}

final apiProvider = Provider<PatientApi>((ref) {
  final client = PatientApi(
    Dio(
      BaseOptions(
        baseUrl: apiBase,
        connectTimeout: const Duration(seconds: 8),
        receiveTimeout: const Duration(seconds: 20),
        followRedirects: false,
      ),
    ),
  );
  ref.onDispose(client.close);
  return client;
});

class PatientApi {
  PatientApi(this._dio) {
    _dio.interceptors.add(
      InterceptorsWrapper(
        onError: (error, handler) async {
          final sent = error.requestOptions.headers['Authorization'];
          if (error.response?.statusCode == 401 &&
              token != null &&
              sent == 'Bearer $token') {
            token = null;
            await onExpired?.call();
          }
          handler.next(error);
        },
      ),
    );
  }
  final Dio _dio;
  String? token;
  Future<void> Function()? onExpired;

  Options get _auth => Options(headers: {'Authorization': 'Bearer $token'});

  Future<String> authenticate(
    String phone,
    String password, {
    String? name,
    String? email,
    String? verificationToken,
  }) async {
    try {
      final response = await _dio.post<Json>(
        name == null ? '/auth/login' : '/auth/register',
        data: {'phone': phone, 'password': password, 'name': ?name, 'email': ?email, 'verification_token': ?verificationToken},
        options: Options(headers: {'X-Client': 'mobile'}),
      );
      return response.data!['access_token'] as String;
    } on DioException catch (e) {
      if (name == null && e.response?.statusCode == 401) {
        throw StateError('Check your mobile number and password.');
      }
      if (name != null && e.response?.statusCode == 409) {
        throw StateError(
          'Could not create an account with these details. If you already have an account, sign in.',
        );
      }
      rethrow;
    }
  }

  Future<bool> emailVerificationRequired() async {
    final response = await _dio.get<Json>('/auth/email/config');
    return response.data?['required'] == true;
  }

  Future<void> sendEmailCode(String email) async {
    await _dio.post<Json>('/auth/email/start', data: {'email': email});
  }

  Future<String> verifyEmailCode(String email, String code) async {
    final response = await _dio.post<Json>('/auth/email/verify', data: {'email': email, 'code': code});
    return response.data!['verification_token'] as String;
  }

  Future<void> resetPassword(String email, String proof, String newPassword) async {
    await _dio.post<Json>('/auth/password/reset', data: {
      'email': email,
      'verification_token': proof,
      'new_password': newPassword,
    });
  }

  Future<Patient> me() async {
    final json = (await _dio.get<Json>('/me', options: _auth)).data!;
    if (json['role'] != 'patient') {
      throw StateError('Sign in with a patient account to open the wallet.');
    }
    return Patient.fromJson(json);
  }

  Future<PatientProfile> profile() async {
    final json = (await _dio.get<Json>('/patients/me/profile', options: _auth)).data!;
    return PatientProfile.fromJson(json);
  }

  Future<PatientProfile> saveProfile({
    required String name,
    required String? birthDate,
    required String? bloodGroup,
    required List<Allergy> allergies,
  }) async {
    final json = (await _dio.post<Json>(
      '/patients/me/profile',
      data: {
        'name': name,
        'birth_date': birthDate,
        'blood_group': bloodGroup,
        'allergies': allergies.map((allergy) => allergy.toJson()).toList(),
      },
      options: _auth,
    )).data!;
    return PatientProfile.fromJson(json);
  }

  Future<List<AccessEvent>> accessHistory() async {
    final json = (await _dio.get<Json>('/patients/me/access-history', options: _auth)).data!;
    return (json['events'] as List<dynamic>)
        .map((item) => AccessEvent.fromJson(item as Json))
        .toList();
  }

  Future<List<Json>> amendments(String id) async {
    final response = await _dio.get<List<dynamic>>(
      '/records/${Uri.encodeComponent(id)}/amendments',
      options: _auth,
    );
    return response.data!.cast<Json>();
  }

  Future<List<PatientCondition>> conditions() async {
    final rows = (await _dio.get<List<dynamic>>('/conditions', options: _auth)).data!;
    return rows.map((item) => PatientCondition.fromJson(item as Json)).toList();
  }

  Future<void> addCondition({
    required String name,
    required String onsetDate,
    required String note,
  }) async {
    await _dio.post<void>(
      '/conditions',
      data: {'name': name, 'onset_date': onsetDate, 'note': note},
      options: _auth,
    );
  }

  Future<void> setConditionStatus(PatientCondition condition) async {
    final resolve = condition.status == 'Active';
    await _dio.post<void>(
      '/conditions/${Uri.encodeComponent(condition.id)}/status',
      data: {
        'status': resolve ? 'Resolved' : 'Active',
        if (resolve) 'resolved_date': DateTime.now().toIso8601String().substring(0, 10),
      },
      options: _auth,
    );
  }

  Future<void> signOut() async {
    await _dio.post<void>(
      '/auth/logout',
      data: <String, dynamic>{},
      options: _auth,
    );
  }

  Future<Json> details(String path) async => (await _dio.get<Json>(path,options:_auth)).data!;
  Future<List<Json>> rows(String path) async => (await _dio.get<List>(path,options:_auth)).data!.cast<Json>();
  Future<dynamic> submit(String path,Json data) async => (await _dio.post(path,data:data,options:_auth)).data;
  Future<Wallet> wallet() async {
    final values = await Future.wait([
      _dio.get<List<dynamic>>('/records', options: _auth),
      _dio.get<List<dynamic>>('/consents', options: _auth),
      _dio.get<List<dynamic>>('/medications', options: _auth),
    ]);
    return Wallet(
      values[0].data!.map((r) => HealthRecord.fromJson(r as Json)).toList(),
      values[1].data!.map((r) => AccessRequest.fromJson(r as Json)).toList(),
      values[2].data!.map((r) => Medication.fromJson(r as Json)).toList(),
    );
  }

  Future<Schedule> schedule({bool summary = false}) async {
    final response = await _dio.get<Json>('/appointments',
      queryParameters: {if (summary) 'summary': '1'}, options: _auth);
    return Schedule.fromJson(response.data!);
  }

  Future<void> bookVisit(Slot slot, {Visit? replacing, FollowUp? followUp}) async {
    assert(replacing == null || followUp == null);
    await _dio.post<void>(
      replacing == null ? '/appointments'
        : '/appointments/${Uri.encodeComponent(replacing.id)}/reschedule',
      data: {'slot_id': slot.id, if (followUp != null) 'follow_up_id': followUp.id},
      options: _auth,
    );
  }

  Future<void> cancelVisit(Visit visit) async {
    await _dio.post<void>('/appointments/${Uri.encodeComponent(visit.id)}/cancel',
      data: <String,dynamic>{}, options: _auth);
  }

  Future<void> addFollowUp(DateTime due) async {
    await _dio.post<void>('/follow-ups',
      data: {'due_at': due.toUtc().toIso8601String()}, options: _auth);
  }

  Future<void> closeFollowUp(FollowUp item, {required bool done}) async {
    await _dio.post<void>('/follow-ups/${Uri.encodeComponent(item.id)}/status',
      data: {'status': done ? 'Done' : 'Dismissed'}, options: _auth);
  }

  Future<Inbox> notifications({bool unread = false, String? before}) async {
    final response = await _dio.get<Json>('/notifications',
      queryParameters: {if (unread) 'unread': '1', 'before': ?before}, options: _auth);
    return Inbox.fromJson(response.data!);
  }

  Future<void> markRead({String? id}) async {
    await _dio.post<void>(id == null ? '/notifications/read-all'
      : '/notifications/${Uri.encodeComponent(id)}/read',
      data: <String,dynamic>{}, options: _auth);
  }

  Future<String?> pushProject() async {
    final row = await _dio.get<Json>('/notifications/push', options: _auth);
    return row.data!['project_id'] as String?;
  }

  Future<void> registerPush(String installation, String project, String platform, String fid) async {
    await _dio.post<void>('/notifications/push/register', data: {
      'installation': installation,
      'platform': platform,
      'project_id': project,
      'fid': fid,
    }, options: _auth);
  }

  Future<void> removePush(String installation) async {
    await _dio.post<void>('/notifications/push/remove',
        data: {'installation': installation}, options: _auth);
  }

  Future<void> setReminders(bool enabled) async {
    await _dio.post<void>('/notifications/preferences',
      data: {'reminders_enabled': enabled}, options: _auth);
  }

  Future<void> addMedication({
    required String name,
    required String strength,
    required String frequency,
    required String date,
    required bool active,
  }) async {
    await _dio.post<void>(
      '/medications',
      data: {
        'name': name,
        'strength': strength,
        'frequency': frequency,
        'start_date': date,
        'active': active,
      },
      options: _auth,
    );
  }

  Future<void> setMedicationStatus(Medication medication, bool active) async {
    final id = Uri.encodeComponent(medication.id);
    await _dio.post<void>(
      '/medications/$id/status',
      data: {'active': active},
      options: _auth,
    );
  }

  Future<void> decide(String id, String status) async {
    await _dio.post<void>(
      '/consents/${Uri.encodeComponent(id)}/decision',
      data: {'status': status},
      options: _auth,
    );
  }

  Future<void> upload({
    required String title,
    required String provider,
    required String category,
    required String date,
    required String note,
    required String filename,
    required Uint8List bytes,
  }) async {
    await _dio.post<void>(
      '/records',
      data: {
        'title': title,
        'provider': provider,
        'category': category,
        'date': date,
        'note': note,
        'attachment': {'filename': filename, 'base64': base64Encode(bytes)},
      },
      options: _auth,
    );
  }

  Future<Uint8List> document(String id) async {
    final response = await _dio.get<List<int>>(
      '/records/${Uri.encodeComponent(id)}/document',
      options: _auth.copyWith(responseType: ResponseType.bytes),
    );
    return Uint8List.fromList(response.data!);
  }

  void close() => _dio.close(force: true);
}

final secureStorageProvider = Provider((_) => const FlutterSecureStorage());
final sessionProvider = AsyncNotifierProvider<SessionController, Patient?>(
  SessionController.new,
);

class SessionController extends AsyncNotifier<Patient?> {
  static const _key = 'medivault_patient_session';
  PatientApi get _api => ref.read(apiProvider);
  FlutterSecureStorage get _storage => ref.read(secureStorageProvider);

  @override
  Future<Patient?> build() async {
    final api = _api;
    api.onExpired = () async {
      state = const AsyncData(null);
      try {
        await _storage.delete(key: _key);
      } catch (_) {
        // The rejected token cannot authenticate again.
      }
    };
    ref.onDispose(() => api.onExpired = null);
    final saved = await _storage.read(key: _key);
    if (saved == null) return null;
    api.token = saved;
    try {
      return await api.me();
    } on DioException catch (error) {
      if (error.response?.statusCode == 401) return null;
      rethrow;
    } on StateError {
      api.token = null;
      await _storage.delete(key: _key);
      return null;
    }
  }

  Future<void> login(String phone, String password, {String? name, String? email, String? verificationToken}) async {
    final api = _api;
    api.token = await api.authenticate(phone, password, name: name, email: email, verificationToken: verificationToken);
    try {
      final patient = await api.me();
      await _storage.write(key: _key, value: api.token);
      state = AsyncData(patient);
    } catch (_) {
      await _revoke();
      rethrow;
    }
  }

  void updatePatientName(String name) {
    final patient = state.asData?.value;
    if (patient != null) state = AsyncData(Patient(name, patient.healthId));
  }

  Future<void> _revoke() async {
    final api = _api;
    try {
      if (api.token != null) await api.signOut();
    } catch (_) {
      // Clear local credentials even when the service is offline.
    } finally {
      api.token = null;
    }
  }

  Future<void> logout() async {
    await _revoke();
    await _storage.delete(key: _key);
    state = const AsyncData(null);
  }
}

final walletProvider = FutureProvider.autoDispose<Wallet>((ref) {
  final patient = ref.watch(sessionProvider).asData?.value;
  if (patient == null) return const Wallet([], [], []);
  return ref.watch(apiProvider).wallet();
});
