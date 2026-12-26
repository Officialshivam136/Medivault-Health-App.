import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'care.dart';
import 'care_state.dart';
import 'push.dart';

class NotificationBell extends ConsumerWidget {
  const NotificationBell({super.key, required this.open});
  final VoidCallback open;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final count = ref.watch(
      inboxProvider(latest).select((page) => page.value?.unreadCount),
    );
    return IconButton(
      tooltip: 'Notifications',
      onPressed: open,
      icon: Badge(
        isLabelVisible: count != null && count > 0,
        label: Text((count ?? 0) > 99 ? '99+' : '$count'),
        child: const Icon(Icons.notifications_outlined),
      ),
    );
  }
}

class NotificationCentre extends ConsumerStatefulWidget {
  const NotificationCentre({super.key});
  @override
  ConsumerState<NotificationCentre> createState() => _CentreState();
}

class _CentreState extends ConsumerState<NotificationCentre> {
  bool unread = false, busy = false;
  final cursors = <String>[];
  InboxQuery get query => (unread: unread, before: cursors.lastOrNull);

  Future<void> change(
    Future<void> Function(PatientApi) action, [
    Destination? target,
  ]) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await action(ref.read(apiProvider));
      if (!mounted) return;
      ref.invalidate(inboxProvider);
      if (target != null) {
        context.pop(target);
        return;
      }
      if (unread) cursors.clear();
    } catch (e) {
      if (mounted) {
        ref.invalidate(inboxProvider);
        feedback(context, friendlyError(e));
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Widget notice(Notice item) {
    final (icon, link) = switch (item.destination) {
      Destination.appointments => (
        Icons.calendar_today_outlined,
        'Open appointments',
      ),
      Destination.access => (Icons.shield_outlined, 'Open access'),
      Destination.family => (Icons.family_restroom, 'Open family'),
      Destination.medications => (Icons.medication, 'Open medicines'),
      Destination.records => (Icons.folder_outlined, 'Open wallet'),
      null => (Icons.notifications_none, ''),
    };
    return Card(
      key: ValueKey(item.id),
      color: item.unread ? const Color(0xFFE6F3EB) : null,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(
                  icon,
                  size: 19,
                  color: Theme.of(context).colorScheme.primary,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    item.kind,
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                ),
                if (item.unread)
                  const Icon(Icons.circle, size: 10, semanticLabel: 'Unread'),
              ],
            ),
            const SizedBox(height: 8),
            Text(item.message),
            const SizedBox(height: 6),
            Text(
              when(context, item.date),
              style: Theme.of(context).textTheme.bodySmall,
            ),
            Wrap(
              spacing: 4,
              children: [
                if (item.destination != null)
                  TextButton(
                    onPressed: busy
                        ? null
                        : () {
                            if (item.unread) {
                              change(
                                (api) => api.markRead(id: item.id),
                                item.destination,
                              );
                            } else {
                              context.pop(item.destination);
                            }
                          },
                    child: Text(link),
                  ),
                if (item.unread)
                  TextButton(
                    onPressed: busy
                        ? null
                        : () => change((api) => api.markRead(id: item.id)),
                    child: const Text('Mark read'),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  List<Widget> content(Inbox page) => [
    Wrap(
      spacing: 8,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        for (final filter in [false, true])
          ChoiceChip(
            selected: filter == unread,
            label: Text(filter ? 'Unread (${page.unreadCount})' : 'All'),
            onSelected: busy
                ? null
                : (_) => setState(() {
                    unread = filter;
                    cursors.clear();
                  }),
          ),
        TextButton(
          onPressed: busy || page.unreadCount == 0
              ? null
              : () => change((api) => api.markRead()),
          child: const Text('Mark all read'),
        ),
      ],
    ),
    const PushSetting(),
    SwitchListTile(
      key: const Key('reminder-preference'),
      contentPadding: EdgeInsets.zero,
      title: const Text('Visit, follow-up and medicine reminders'),
      subtitle: const Text(
        'Includes medicine alerts in your inbox and on enabled devices',
      ),
      value: page.reminders,
      onChanged: busy
          ? null
          : (enabled) => change((api) => api.setReminders(enabled)),
    ),
    if (cursors.isNotEmpty)
      TextButton(
        onPressed: busy ? null : () => setState(() => cursors.removeLast()),
        child: const Text('Newer notifications'),
      ),
    if (page.items.isEmpty)
      Padding(
        padding: const EdgeInsets.symmetric(vertical: 32),
        child: Text(
          unread ? 'You’re all caught up.' : 'No notifications yet.',
          textAlign: TextAlign.center,
        ),
      ),
    ...page.items.map(notice),
    if (page.nextCursor != null)
      OutlinedButton(
        onPressed: busy
            ? null
            : () => setState(() => cursors.add(page.nextCursor!)),
        child: const Text('Earlier notifications'),
      ),
  ];

  @override
  Widget build(BuildContext context) {
    final provider = inboxProvider(query);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Notifications'),
        actions: [
          IconButton(
            tooltip: 'Refresh notifications',
            onPressed: () => ref.invalidate(inboxProvider),
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: CareList(
        key: ValueKey(query),
        value: ref.watch(provider),
        refresh: () => reloadCare(ref, provider),
        content: content,
      ),
    );
  }
}
