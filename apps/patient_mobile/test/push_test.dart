import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:medivault_patient/api.dart';
import 'package:medivault_patient/models.dart';
import 'package:medivault_patient/push.dart';

import '../integration_test/push_device.dart';

class _PatientSession extends SessionController {
  @override
  Future<Patient?> build() async => const Patient('Patient', 'MV-TEST');
}

class _PushApi extends PatientApi {
  _PushApi() : super(Dio());
  String? lastId;
  int removals = 0;
  bool configured = true;

  @override
  Future<String?> pushProject() async =>
      configured ? 'medivault-local-test' : null;

  @override
  Future<void> registerPush(
    String installation,
    String project,
    String platform,
    String fid,
  ) async {
    lastId = fid;
  }

  @override
  Future<void> removePush(String installation) async {
    removals++;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late TestPushDevice device;
  late _PushApi api;
  late ProviderContainer container;
  late List<void> opened;
  Future<void> initialize(String previous) async {
    FlutterSecureStorage.setMockInitialValues({
      PushController.key: '$previous/${'a' * 64}',
    });
    container = ProviderContainer.test(
      overrides: [
        sessionProvider.overrideWith(_PatientSession.new),
        apiProvider.overrideWithValue(api),
        pushDeviceProvider.overrideWithValue(device),
      ],
    );
    await container.read(sessionProvider.future);
    container.listen(pushProvider, (_, _) {});
    final subscription = container
        .read(pushProvider.notifier)
        .taps
        .stream
        .listen(opened.add);
    addTearDown(subscription.cancel);
    await pumpEventQueue();
  }

  setUp(() {
    opened = [];
    api = _PushApi();
    device = TestPushDevice('1234567890')
      ..launchedFromPush = true
      ..permission = true;
    addTearDown(device.dispose);
    addTearDown(api.close);
  });

  test('a cold-start tap opens the authenticated inbox and revoked permission unlinks this phone', () async {
    await initialize('MV-TEST');
    expect(opened, hasLength(1));
    expect(api.lastId, device.fid);
    expect(container.read(pushProvider).enabled, isTrue);
    device.permission = false;
    await container.read(pushProvider.notifier).resume();
    expect(api.removals, 1);
    expect(device.cleared, 1);
    expect(container.read(pushProvider).enabled, isFalse);
  });

  test(
    'an old account cannot open or subscribe the next account to notifications',
    () async {
      await initialize('MV-OTHER');
      device.opens.add(null);
      device.refreshes.add('new-registration');
      await pumpEventQueue();
      expect(opened, isEmpty);
      expect(api.lastId, isNull);
      expect(device.cleared, 1);
    },
  );

  test('unconfigured build leaves background delivery disabled', () async {
    api.configured = false;
    await initialize('MV-TEST');
    expect(container.read(pushProvider).configured, isFalse);
    expect(api.lastId, isNull);
    expect(opened, isEmpty);
  });
}
