import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api.dart';

final hindiProvider = NotifierProvider<PatientLanguage, bool>(
  PatientLanguage.new,
);

class PatientLanguage extends Notifier<bool> {
  @override
  bool build() {
    final storage = ref.read(secureStorageProvider);
    storage
        .read(key: 'medivault_language')
        .then((v) {
          if (ref.mounted && v == 'hi') state = true;
        })
        .catchError((_) {});
    return false;
  }

  Future<void> toggle() async {
    state = !state;
    try {
      await ref
          .read(secureStorageProvider)
          .write(key: 'medivault_language', value: state ? 'hi' : 'en');
    } catch (_) {}
  }
}
