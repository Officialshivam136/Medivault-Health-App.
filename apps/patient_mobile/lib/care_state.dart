import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'care.dart';

typedef InboxQuery = ({bool unread, String? before});
const latest = (unread: false, before: null);

PatientApi _authenticated(Ref ref) {
  final id = ref.watch(
    sessionProvider.select((s) => s.asData?.value?.healthId),
  );
  if (id == null) throw StateError('Sign in to continue.');
  return ref.watch(apiProvider);
}

final scheduleProvider = FutureProvider.autoDispose.family<Schedule, bool>(
  (ref, summary) => _authenticated(ref).schedule(summary: summary),
  retry: (_, _) => null,
);
final visitPreview = scheduleProvider(true);
final calendar = scheduleProvider(false);

final inboxProvider = FutureProvider.autoDispose.family<Inbox, InboxQuery>(
  (ref, query) =>
      _authenticated(ref)
          .notifications(unread: query.unread, before: query.before),
  retry: (_, _) => null,
);

void refreshCare(WidgetRef ref) {
  ref.invalidate(scheduleProvider);
  ref.invalidate(inboxProvider);
}

String timeLabel(BuildContext context, DateTime instant) =>
    MaterialLocalizations.of(context)
        .formatTimeOfDay(TimeOfDay.fromDateTime(indiaTime(instant)));

String when(BuildContext context, DateTime instant) {
  final date = MaterialLocalizations.of(context)
      .formatShortDate(indiaTime(instant));
  return '$date · ${timeLabel(context, instant)} IST';
}

void feedback(BuildContext context, String text) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));
}

class CareList<T> extends StatelessWidget {
  const CareList({
    super.key,
    required this.value,
    required this.refresh,
    required this.content,
  });
  final AsyncValue<T> value;
  final Future<void> Function() refresh;
  final List<Widget> Function(T) content;

  @override
  Widget build(BuildContext context) => SafeArea(
    child: Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 680),
        child: value.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (e, _) => Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(friendlyError(e), textAlign: TextAlign.center),
                  TextButton(onPressed: refresh, child: const Text('Retry')),
                ],
              ),
            ),
          ),
          data: (data) => RefreshIndicator(
            onRefresh: refresh,
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 36),
              children: content(data),
            ),
          ),
        ),
      ),
    ),
  );
}

Future<void> reloadCare<T>(WidgetRef ref, FutureProvider<T> provider) async {
  try {
    ref.invalidate(provider);
    await ref.read(provider.future);
  } catch (_) {
    // CareList renders the provider error and retry action.
  }
}
