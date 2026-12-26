import 'dart:async';
import 'dart:math';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'care_state.dart';

abstract interface class PushDevice {
  String get platform;
  Future<String> initialize();
  Future<bool> allowed({required bool request});
  Future<String?> register();
  Future<void> clear();
  Future<bool> openedAtLaunch();
  Stream<void> get opened;
  Stream<void> get received;
  Stream<String> get rotations;
}

class FirebaseDevice implements PushDevice {
  FirebaseMessaging get messaging => FirebaseMessaging.instance;
  @override
  String get platform => defaultTargetPlatform.name;

  @override
  Future<String> initialize() async {
    final app = Firebase.apps.isEmpty
        ? await Firebase.initializeApp()
        : Firebase.app();
    return app.options.projectId;
  }

  @override
  Future<bool> allowed({required bool request}) async {
    final settings = request
        ? await messaging.requestPermission(
            alert: true,
            badge: true,
            sound: true,
          )
        : await messaging.getNotificationSettings();
    return settings.authorizationStatus == AuthorizationStatus.authorized ||
        settings.authorizationStatus == AuthorizationStatus.provisional;
  }

  @override
  Future<String?> register() async {
    if (platform == 'ios') {
      for (var i = 0; await messaging.getAPNSToken() == null; i++) {
        if (i >= 12) return null;
        await Future<void>.delayed(const Duration(milliseconds: 400));
      }
    }
    final fid = Completer<String>();
    final subscription = messaging.onRegistered.listen(
      (id) {
        if (!fid.isCompleted) fid.complete(id);
      },
      onError: (Object _) {
        if (!fid.isCompleted) fid.complete('');
      },
    );
    try {
      await messaging.setAutoInitEnabled(true);
      await messaging.register();
      return await fid.future.timeout(const Duration(seconds: 15));
    } finally {
      await subscription.cancel();
    }
  }

  @override
  Future<void> clear() async {
    await messaging.setAutoInitEnabled(false);
    await messaging.unregister();
  }

  // Display messages are rendered by the OS in the background. In the
  // foreground only refresh authenticated data, never display payload text.
  bool _inbox(RemoteMessage? message) => message?.data['screen'] == 'inbox';
  @override
  Future<bool> openedAtLaunch() async =>
      _inbox(await messaging.getInitialMessage());
  @override
  Stream<void> get opened =>
      FirebaseMessaging.onMessageOpenedApp.where(_inbox).map((_) {});
  @override
  Stream<void> get received =>
      FirebaseMessaging.onMessage.where(_inbox).map((_) {});
  @override
  Stream<String> get rotations => messaging.onRegistered;
}

final pushDeviceProvider = Provider<PushDevice?>(
  (ref) =>
      !kIsWeb &&
          [
            TargetPlatform.android,
            TargetPlatform.iOS,
          ].contains(defaultTargetPlatform)
      ? FirebaseDevice()
      : null,
);

class PushStatus {
  const PushStatus({
    this.enabled = false,
    this.busy = false,
    this.problem,
    this.supported = true,
    this.configured = true,
  });
  final bool enabled, busy, supported, configured;
  final String? problem;
}

final pushProvider = NotifierProvider.autoDispose<PushController, PushStatus>(
  PushController.new,
);

class PushController extends Notifier<PushStatus> {
  static const key = 'medivault_push_installation';
  late final PushDevice device;
  late final String owner;
  String? installation, project;
  bool stopped = false;
  final taps = StreamController<void>.broadcast();
  final subscriptions = <StreamSubscription<void>>[];

  @override
  PushStatus build() {
    final adapter = ref.read(pushDeviceProvider);
    final patient = adapter == null
        ? null
        : ref.read(sessionProvider).asData?.value;
    ref.onDispose(() {
      stopped = true;
      for (final subscription in subscriptions) {
        unawaited(subscription.cancel());
      }
      unawaited(taps.close());
    });
    if (adapter == null || patient == null) {
      return const PushStatus(supported: false);
    }
    device = adapter;
    owner = patient.healthId;
    Future.microtask(_start);
    return const PushStatus(busy: true);
  }

  bool get active =>
      !stopped &&
      ref.mounted &&
      ref.read(sessionProvider).asData?.value?.healthId == owner;

  Future<void> _start() async {
    if (!active) return;
    try {
      final stored = await ref.read(secureStorageProvider).read(key: key);
      if (!active) return;
      if (stored != null && stored.startsWith('$owner/')) {
        installation = stored.split('/').last;
      }
      final server = await ref.read(apiProvider).pushProject();
      if (!active) return;
      if (server == null || await device.initialize() != server) {
        if (active) {
          state = const PushStatus(
            configured: false,
            problem: 'Device delivery is not configured for this build.',
          );
        }
        return;
      }
      if (!active) return;
      project = server;
      if (stored != null && installation == null) {
        // This device was previously enrolled under a different patient.
        await device.clear();
        if (!active) return;
        await ref.read(secureStorageProvider).delete(key: key);
      }
      if (!active) return;
      subscriptions.add(
        device.opened.listen((_) {
          if (active && installation != null) taps.add(null);
        }),
      );
      subscriptions.add(
        device.received.listen((_) {
          if (active && installation != null) {
            ref.invalidate(inboxProvider);
            ref.invalidate(scheduleProvider);
            ref.invalidate(walletProvider);
          }
        }),
      );
      subscriptions.add(
        device.rotations.listen(
          (token) {
            if (active && installation != null && !state.busy) {
              unawaited(_register(false, token));
            }
          },
          onError: (Object _) {
            if (active) {
              state = PushStatus(
                enabled: installation != null,
                problem: 'Could not refresh device registration.',
              );
            }
          },
        ),
      );
      if (installation == null) {
        state = const PushStatus();
        return;
      }
      if (await device.openedAtLaunch() && active) taps.add(null);
      await _register(false);
    } catch (_) {
      if (active) {
        state = PushStatus(
          enabled: installation != null,
          problem: 'Device delivery is unavailable. Try again.',
        );
      }
    }
  }

  Future<void> resume() async {
    if (!state.supported || state.busy || !active) return;
    if (project == null) {
      state = const PushStatus(busy: true);
      await _start();
    } else if (installation != null) {
      await _register(false);
    }
  }

  Future<void> _register(bool request, [String? rotation]) async {
    if (!active) return;
    state = PushStatus(enabled: installation != null, busy: true);
    try {
      if (!await device.allowed(request: request)) {
        if (!active) return;
        if (installation != null) await _remove();
        if (active) {
          state = const PushStatus(
            problem:
                'Allow notifications in your device settings, then try again.',
          );
        }
        return;
      }
      if (!active) return;
      final value = rotation ?? await device.register();
      if (value == null || value.isEmpty) {
        throw StateError('Device registration pending');
      }
      if (!active) return;
      final rng = Random.secure();
      final id =
          installation ??
          List.generate(
            32,
            (_) => rng.nextInt(256).toRadixString(16).padLeft(2, '0'),
          ).join();
      final storage = ref.read(secureStorageProvider);
      final api = ref.read(apiProvider);
      await storage.write(key: key, value: '$owner/$id');
      if (!active) return;
      await api.registerPush(id, project!, device.platform, value);
      if (!active) return;
      installation = id;
      state = const PushStatus(enabled: true);
    } catch (_) {
      if (!active) return;
      if (installation == null) {
        try {
          await _remove();
        } catch (_) {}
      }
      if (active) {
        state = PushStatus(
          enabled: installation != null,
          problem: 'Could not register this device. Check your connection and retry.',
        );
      }
    }
  }

  Future<void> _remove() async {
    final id = installation;
    final storage = ref.read(secureStorageProvider);
    if (id != null) await ref.read(apiProvider).removePush(id);
    installation = null;
    await storage.delete(key: key);
    await device.clear();
  }

  Future<void> toggle(bool enabled) async {
    if (state.busy || !state.supported || !active) return;
    if (enabled) {
      if (project == null) await resume();
      if (project != null && active) await _register(true);
      return;
    }
    state = const PushStatus(enabled: true, busy: true);
    try {
      await _remove();
      if (active) state = const PushStatus();
    } catch (_) {
      if (active) {
        state = PushStatus(
          enabled: installation != null,
          problem: 'Could not finish disabling alerts. Try again.',
        );
      }
    }
  }

  Future<void> signOut() async {
    if (!state.supported) return;
    stopped = true;
    final storage = ref.read(secureStorageProvider);
    try {
      await storage.delete(key: key);
    } catch (_) {}
    if (project != null) {
      try {
        await device.clear().timeout(const Duration(seconds: 4));
      } catch (_) {}
    }
    // The logout endpoint also removes this session's push registration.
  }
}

class PushSetting extends ConsumerWidget {
  const PushSetting({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final status = ref.watch(pushProvider);
    if (!status.supported) return const SizedBox.shrink();
    return SwitchListTile(
      key: const Key('device-push'),
      contentPadding: EdgeInsets.zero,
      title: const Text('Background notifications'),
      subtitle: Text(
        status.problem ??
            (status.busy
                ? 'Checking this device…'
                : 'Get private alerts for visits, follow-ups and doctor access requests on this device.'),
      ),
      value: status.enabled,
      onChanged: status.busy || !status.configured
          ? null
          : ref.read(pushProvider.notifier).toggle,
    );
  }
}
