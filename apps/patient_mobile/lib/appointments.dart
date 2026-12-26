import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'language.dart';
import 'care.dart';
import 'care_state.dart';

class VisitsCard extends ConsumerWidget {
  const VisitsCard({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final preview = ref.watch(visitPreview);
    final next = preview.value?.booked.firstOrNull;
    final follow = preview.value?.open.firstOrNull;
    return Card(
      child: ListTile(
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
        leading: CircleAvatar(
          backgroundColor: Theme.of(context).colorScheme.primaryContainer,
          child: const Icon(Icons.calendar_month_outlined),
        ),
        title: Text(
          ref.watch(hindiProvider)?'अपॉइंटमेंट':'Appointments',
          style: TextStyle(fontWeight: FontWeight.w600),
        ),
        subtitle: Text(
          [
            if (next != null) '${next.doctor} · ${when(context, next.start)}',
            if (follow != null) 'Follow-up · ${when(context, follow.due)}',
            if (next == null && follow == null)
              preview.hasError
                  ? 'Open to retry your schedule'
                  : 'Book a visit or set a reminder',
          ].join('\n'),
        ),
        trailing: const Icon(Icons.chevron_right),
        onTap: () => context.push('/appointments'),
      ),
    );
  }
}

class AppointmentsPage extends ConsumerStatefulWidget {
  const AppointmentsPage({super.key});
  @override
  ConsumerState<AppointmentsPage> createState() => _AppointmentsState();
}

class _AppointmentsState extends ConsumerState<AppointmentsPage> {
  bool busy = false;

  Future<void> change(
    Future<void> Function(PatientApi) action,
    String message,
  ) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await action(ref.read(apiProvider));
      if (mounted) feedback(context, message);
    } catch (e) {
      if (mounted) feedback(context, friendlyError(e));
    } finally {
      if (mounted) {
        refreshCare(ref);
        setState(() => busy = false);
      }
    }
  }

  Future<void> cancel(Visit visit) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        scrollable: true,
        title: const Text('Cancel this visit?'),
        content: Text(
          '${visit.doctor}\n${visit.clinic}\n${when(context, visit.start)}\n\n'
          'This time will be available to other patients.'
          '${visit.followUpId == null ? "" : " Your follow-up reminder will reopen."}',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Keep visit'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Confirm cancellation'),
          ),
        ],
      ),
    );
    if (mounted && confirmed == true) {
      await change((api) => api.cancelVisit(visit), 'Appointment cancelled');
    }
  }

  Future<void> remind() async {
    final due = await showDialog<DateTime>(
      context: context,
      builder: (_) => const _ReminderDialog(),
    );
    if (mounted && due != null) {
      await change((api) => api.addFollowUp(due), 'Reminder saved');
    }
  }

  Widget visitCard(Visit visit) {
    final future = visit.start.isAfter(DateTime.now());
    return _CareCard(
      title: visit.doctor,
      detail: visit.clinic,
      date: visit.start,
      label: !future
          ? 'Awaiting completion'
          : visit.followUpId == null
          ? 'Confirmed'
          : 'Follow-up booked',
      actions: [
        if (future) ...[
          OutlinedButton(
            onPressed: busy
                ? null
                : () => context.push('/appointments/book', extra: visit),
            child: const Text('Reschedule'),
          ),
          TextButton(
            onPressed: busy ? null : () => cancel(visit),
            child: const Text('Cancel visit'),
          ),
        ],
      ],
    );
  }

  Widget reminderCard(FollowUp item) => _CareCard(
    title: item.title,
    date: item.due,
    label: item.due.isAfter(DateTime.now()) ? 'Scheduled' : 'Due',
    actions: [
      OutlinedButton(
        onPressed: busy
            ? null
            : () => context.push('/appointments/book', extra: item),
        child: const Text('Book follow-up'),
      ),
      for (final done in [true, false])
        TextButton(
          onPressed: busy
              ? null
              : () => change(
                  (api) => api.closeFollowUp(item, done: done),
                  done ? 'Follow-up completed' : 'Reminder dismissed',
                ),
          child: Text(done ? 'Mark done' : 'Dismiss'),
        ),
    ],
  );

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(calendar);
    final heading = Theme.of(context).textTheme.titleLarge;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Appointments'),
        actions: [
          IconButton(
            tooltip: 'Refresh schedule',
            onPressed: busy ? null : () => refreshCare(ref),
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: CareList(
        value: state,
        refresh: () => reloadCare(ref, calendar),
        content: (schedule) {
          final history = [
            for (final v in schedule.visits.where((v) => !v.booked))
              (at: v.start, title: v.doctor, status: v.status),
            for (final f in schedule.followUps.where(
              (f) => f.status == 'Done' || f.status == 'Dismissed',
            ))
              (at: f.due, title: 'Follow-up · ${f.title}', status: f.status),
          ]..sort((a, b) => b.at.compareTo(a.at));
          return [
            FilledButton.icon(
              onPressed: busy ? null : () => context.push('/appointments/book'),
              icon: const Icon(Icons.add),
              label: Text(ref.watch(hindiProvider)?'अपॉइंटमेंट लें':'Book a visit'),
            ),
            const SizedBox(height: 22),
            Text('Your visits', style: heading),
            const SizedBox(height: 10),
            if (schedule.booked.isEmpty)
              const Text(
                'No visits booked. Choose a doctor and time to get started.',
              ),
            ...schedule.booked.map(visitCard),
            const SizedBox(height: 22),
            Text('Follow-up reminders', style: heading),
            const SizedBox(height: 10),
            ...schedule.open.map(reminderCard),
            OutlinedButton.icon(
              onPressed: busy ? null : remind,
              icon: const Icon(Icons.add_alert_outlined),
              label: const Text('Add reminder'),
            ),
            const SizedBox(height: 8),
            const Text(
              'Manage in-app reminders using the notification bell in your wallet.',
            ),
            if (history.isNotEmpty) ...[
              const SizedBox(height: 20),
              Card(
                child: ExpansionTile(
                  title: const Text('Visit and reminder history'),
                  children: [
                    for (final item in history)
                      ListTile(
                        title: Text(item.title),
                        subtitle: Text(
                          '${item.status} · ${when(context, item.at)}',
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ];
        },
      ),
    );
  }
}

class _CareCard extends StatelessWidget {
  const _CareCard({
    required this.title,
    required this.date,
    required this.label,
    this.detail,
    required this.actions,
  });
  final String title, label;
  final String? detail;
  final DateTime date;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Wrap(
              alignment: WrapAlignment.spaceBetween,
              runSpacing: 6,
              spacing: 10,
              children: [
                Text(title, style: theme.textTheme.titleMedium),
                DecoratedBox(
                  decoration: BoxDecoration(
                    color: label == 'Due'
                        ? const Color(0xFFFFEAC0)
                        : const Color(0xFFE3F3E9),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 4,
                    ),
                    child: Text(label, style: theme.textTheme.labelMedium),
                  ),
                ),
              ],
            ),
            if (detail != null) Text(detail!),
            const SizedBox(height: 8),
            Text(
              when(context, date),
              style: theme.textTheme.titleSmall?.copyWith(
                color: theme.colorScheme.primary,
              ),
            ),
            if (actions.isNotEmpty) ...[
              const SizedBox(height: 10),
              Wrap(
                spacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: actions,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _ReminderDialog extends StatefulWidget {
  const _ReminderDialog();
  @override
  State<_ReminderDialog> createState() => _ReminderDialogState();
}

class _ReminderDialogState extends State<_ReminderDialog> {
  final today = indiaTime(DateTime.now());
  late DateTime day = today.add(const Duration(days: 1));
  TimeOfDay time = const TimeOfDay(hour: 9, minute: 0);

  @override
  Widget build(BuildContext context) {
    final due = indiaInstant(day, time.hour, time.minute);
    final valid = due.isAfter(DateTime.now());
    return AlertDialog(
      scrollable: true,
      title: const Text('New follow-up reminder'),
      content: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text('Choose a date and time in India Standard Time (IST).'),
          TextButton.icon(
            icon: const Icon(Icons.calendar_today_outlined),
            label: Text(MaterialLocalizations.of(context).formatShortDate(day)),
            onPressed: () async {
              final date = await showDatePicker(
                context: context,
                initialDate: day,
                currentDate: today,
                firstDate: today,
                lastDate: DateTime(today.year + 100),
              );
              if (mounted && date != null) setState(() => day = date);
            },
          ),
          TextButton.icon(
            icon: const Icon(Icons.schedule),
            label: Text('${time.format(context)} IST'),
            onPressed: () async {
              final choice = await showTimePicker(
                context: context,
                initialTime: time,
                helpText: 'Time in IST',
              );
              if (mounted && choice != null) setState(() => time = choice);
            },
          ),
          if (!valid) const Text('Choose a time in the future.'),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: valid ? () => Navigator.pop(context, due) : null,
          child: const Text('Save reminder'),
        ),
      ],
    );
  }
}
