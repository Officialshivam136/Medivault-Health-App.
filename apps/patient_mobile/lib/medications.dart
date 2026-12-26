import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api.dart';
import 'models.dart';

List<Widget> medicationSections(List<Medication> medications) => [
  for (final active in [true, false]) ...[
    Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: Text(
        active ? 'Current medications' : 'Previous medications',
        style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w600),
      ),
    ),
    if (!medications.any((m) => m.active == active))
      Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: Text(
          active ? 'No current medications.' : 'No previous medications.',
        ),
      ),
    for (final medication in medications.where((m) => m.active == active))
      MedicationCard(key: ValueKey(medication.id), medication: medication),
  ],
];

class MedicationCard extends ConsumerStatefulWidget {
  const MedicationCard({required this.medication, super.key});
  final Medication medication;
  @override
  ConsumerState<MedicationCard> createState() => _MedicationCardState();
}

class _MedicationCardState extends ConsumerState<MedicationCard> {
  bool busy = false;
  Future<void> setTimes(List<String> times) async {
    setState(() => busy = true);
    try {
      await ref.read(apiProvider).submit(
        '/medications/${widget.medication.id}/reminders',
        {'times': times},
      );
      if (mounted) ref.invalidate(walletProvider);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(friendlyError(e))));
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> change() async {
    if (busy) return;
    final m = widget.medication;
    setState(() => busy = true);
    try {
      await ref.read(apiProvider).setMedicationStatus(m, !m.active);
      if (mounted) ref.invalidate(walletProvider);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(friendlyError(e))));
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final m = widget.medication;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(m.name, style: Theme.of(context).textTheme.titleMedium),
            Text('${m.strength} · ${m.frequency}'),
            Text('Started ${m.startDate} · ${m.source}'),
            if (m.active) ...[
              Wrap(
                spacing: 6,
                children: [
                  for (final time in m.times)
                    InputChip(
                      label: Text('$time IST'),
                      onDeleted: busy
                          ? null
                          : () => setTimes(
                              m.times.where((v) => v != time).toList(),
                            ),
                    ),
                ],
              ),
              if (m.times.length < 6)
                TextButton.icon(
                  icon: const Icon(Icons.alarm_add),
                  label: const Text('Daily reminder · IST'),
                  onPressed: busy
                      ? null
                      : () async {
                          final time = await showTimePicker(
                            context: context,
                            initialTime: const TimeOfDay(hour: 9, minute: 0),
                            helpText: 'Daily reminder in India Standard Time',
                          );
                          if (time == null || !mounted) return;
                          final value =
                              '${time.hour.toString().padLeft(2, "0")}:${time.minute.toString().padLeft(2, "0")}';
                          if (!m.times.contains(value)) {
                            await setTimes([...m.times, value]);
                          }
                        },
                ),
            ],
            TextButton(
              onPressed: busy ? null : change,
              child: Text(m.active ? 'Mark as previous' : 'Mark as current'),
            ),
          ],
        ),
      ),
    );
  }
}

Future<void> showMedicationForm(BuildContext context) => showDialog<void>(
  context: context,
  barrierDismissible: false,
  builder: (_) => const MedicationForm(),
);

class MedicationForm extends ConsumerStatefulWidget {
  const MedicationForm({super.key});
  @override
  ConsumerState<MedicationForm> createState() => _MedicationFormState();
}

class _MedicationFormState extends ConsumerState<MedicationForm> {
  final form = GlobalKey<FormState>();
  final name = TextEditingController(),
      strength = TextEditingController(),
      frequency = TextEditingController();
  DateTime start = DateTime.now();
  bool active = true, busy = false;
  String? error;

  @override
  void dispose() {
    name.dispose();
    strength.dispose();
    frequency.dispose();
    super.dispose();
  }

  Future<void> save() async {
    if (busy || !form.currentState!.validate()) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await ref
          .read(apiProvider)
          .addMedication(
            name: name.text.trim(),
            strength: strength.text.trim(),
            frequency: frequency.text.trim(),
            date: start.toIso8601String().substring(0, 10),
            active: active,
          );
      if (mounted) {
        ref.invalidate(walletProvider);
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted) setState(() => error = friendlyError(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !busy,
    child: AlertDialog(
      title: const Text('Add medication'),
      scrollable: true,
      content: Form(
        key: form,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            for (final (label, controller) in [
              ('Medication name', name),
              ('Strength', strength),
              ('Frequency', frequency),
            ])
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: TextFormField(
                  controller: controller,
                  maxLength: 200,
                  decoration: InputDecoration(
                    labelText: label,
                    counterText: '',
                  ),
                  validator: (v) =>
                      v == null || v.trim().isEmpty ? 'Required' : null,
                ),
              ),
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Start date'),
              subtitle: Text(
                MaterialLocalizations.of(context).formatMediumDate(start),
              ),
              trailing: const Icon(Icons.calendar_today_outlined),
              onTap: busy
                  ? null
                  : () async {
                      final value = await showDatePicker(
                        context: context,
                        initialDate: start,
                        firstDate: DateTime(1900),
                        lastDate: DateTime.now(),
                      );
                      if (value != null && mounted) {
                        setState(() => start = value);
                      }
                    },
            ),
            DropdownButtonFormField<bool>(
              initialValue: active,
              decoration: const InputDecoration(labelText: 'Medication status'),
              items: const [
                DropdownMenuItem(value: true, child: Text('Current')),
                DropdownMenuItem(value: false, child: Text('Previous')),
              ],
              onChanged: busy
                  ? null
                  : (value) => setState(() => active = value ?? true),
            ),
            if (error != null)
              Padding(
                padding: const EdgeInsets.only(top: 12),
                child: Text(
                  error!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
              ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: busy ? null : () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: busy ? null : save,
          child: Text(busy ? 'Saving…' : 'Save medication'),
        ),
      ],
    ),
  );
}
