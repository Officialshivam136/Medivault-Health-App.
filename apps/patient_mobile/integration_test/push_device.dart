import 'dart:async';
import 'dart:io';

import 'package:medivault_patient/push.dart';

// Replaces only the phone/FCM boundary. Device registration and all clinic
// workflows below still use authenticated HTTP requests and PostgreSQL.
class TestPushDevice implements PushDevice {
  TestPushDevice(String phone) : fid = 'test-mobile-$phone';
  String fid;
  bool permission = false;
  bool launchedFromPush = false;
  int cleared = 0;
  final opens = StreamController<void>.broadcast();
  final deliveries = StreamController<void>.broadcast();
  final refreshes = StreamController<String>.broadcast();

  @override
  String get platform => 'android';
  @override
  Future<String> initialize() async => 'medivault-local-test';
  @override
  Future<bool> allowed({required bool request}) async => permission;
  @override
  Future<String?> register() async => fid;
  @override
  Future<void> clear() async {
    cleared++;
  }

  @override
  Future<bool> openedAtLaunch() async => launchedFromPush;
  @override
  Stream<void> get opened => opens.stream;
  @override
  Stream<void> get received => deliveries.stream;
  @override
  Stream<String> get rotations => refreshes.stream;

  Future<void> verifyBackend(String expected) async {
    final check = await Process.run('node', [
      '--import',
      'tsx',
      'check-mobile-push.ts',
      fid,
      expected,
    ], workingDirectory: const String.fromEnvironment('TEST_BACKEND_PATH'));
    if (check.exitCode != 0) throw StateError(check.stderr.toString());
  }

  Future<void> dispose() async {
    await opens.close();
    await deliveries.close();
    await refreshes.close();
  }
}
