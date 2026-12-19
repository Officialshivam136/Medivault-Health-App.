import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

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

  Future<Patient> me() async {
    final json = (await _dio.get<Json>('/me', options: _auth)).data!;
    if (json['role'] != 'patient') {
      throw StateError('Sign in with a patient account to open the wallet.');
    }
    return Patient.fromJson(json);
  }

  Future<void> signOut() async {
    await _dio.post<void>(
      '/auth/logout',
      data: <String, dynamic>{},
      options: _auth,
    );
  }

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
