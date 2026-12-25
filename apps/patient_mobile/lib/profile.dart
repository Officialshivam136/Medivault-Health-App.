import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api.dart';
import 'models.dart';

class ProfilePage extends ConsumerStatefulWidget {
  const ProfilePage({super.key});

  @override
  ConsumerState<ProfilePage> createState() => _ProfilePageState();
}

class _ProfilePageState extends ConsumerState<ProfilePage> {
  final name = TextEditingController();
  final birthDate = TextEditingController();
  PatientProfile? profile;
  List<Allergy> allergies = [];
  List<PatientCondition> conditions = [];
  List<AccessEvent> history = [];
  String? bloodGroup;
  Object? error;
  bool busy = false;

  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void dispose() {
    name.dispose();
    birthDate.dispose();
    super.dispose();
  }

  Future<void> load() async {
    try {
      final api = ref.read(apiProvider);
      final details = await api.profile();
      final access = await api.accessHistory();
      final conditionRows = await api.conditions();
      if (!mounted) return;
      setState(() {
        profile = details;
        name.text = details.name;
        birthDate.text = details.birthDate ?? '';
        bloodGroup = details.bloodGroup;
        allergies = [...details.allergies];
        history = access;
        conditions = conditionRows;
        error = null;
      });
    } catch (failure) {
      if (mounted) setState(() => error = failure);
    }
  }

  Future<void> save() async {
    if (name.text.trim().isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Enter your name.')),
      );
      return;
    }
    setState(() => busy = true);
    try {
      final saved = await ref.read(apiProvider).saveProfile(
        name: name.text.trim(),
        birthDate: birthDate.text.isEmpty ? null : birthDate.text,
        bloodGroup: bloodGroup,
        allergies: allergies,
      );
      ref.read(sessionProvider.notifier).updatePatientName(saved.name);
      if (!mounted) return;
      setState(() => profile = saved);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Profile saved.')),
      );
    } catch (failure) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(friendlyError(failure))),
        );
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> chooseBirthDate() async {
    final chosen = await showDatePicker(
      context: context,
      firstDate: DateTime(1900),
      lastDate: DateTime.now(),
      initialDate: DateTime.tryParse(birthDate.text) ?? DateTime(1990),
    );
    if (chosen != null) {
      setState(() => birthDate.text = chosen.toIso8601String().substring(0, 10));
    }
  }

  Future<void> addAllergy() async {
    final added = await showDialog<Allergy>(
      context: context,
      builder: (_) => const _AllergyDialog(),
    );
    if (added != null) setState(() => allergies = [...allergies, added]);
  }

  Future<void> refreshConditions() async {
    final rows = await ref.read(apiProvider).conditions();
    if (mounted) setState(() => conditions = rows);
  }

  Future<void> addCondition() async {
    final added = await showDialog<({String name, String date, String note})>(
      context: context,
      builder: (_) => const _ConditionDialog(),
    );
    if (added == null) return;
    try {
      await ref.read(apiProvider).addCondition(
        name: added.name,
        onsetDate: added.date,
        note: added.note,
      );
      await refreshConditions();
    } catch (failure) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(friendlyError(failure))),
        );
      }
    }
  }

  Future<void> changeCondition(PatientCondition condition) async {
    try {
      await ref.read(apiProvider).setConditionStatus(condition);
      await refreshConditions();
    } catch (failure) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(friendlyError(failure))),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final patient = ref.watch(sessionProvider).asData?.value;
    return Scaffold(
      appBar: AppBar(title: const Text('Profile & privacy')),
      body: profile == null
          ? Center(
              child: error == null
                  ? const CircularProgressIndicator()
                  : Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(friendlyError(error!)),
                        TextButton(onPressed: load, child: const Text('Retry')),
                      ],
                    ),
            )
          : Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 720),
                child: ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('MediVault Health ID', style: Theme.of(context).textTheme.titleMedium),
                            const SizedBox(height: 6),
                            SelectableText(patient?.healthId ?? ''),
                            const SizedBox(height: 10),
                            const Text('ABHA identity: Not linked'),
                          ],
                        ),
                      ),
                    ),
                    TextField(
                      controller: name,
                      maxLength: 200,
                      decoration: const InputDecoration(labelText: 'Full name'),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      readOnly: true,
                      decoration: InputDecoration(labelText: 'Mobile number', hintText: profile!.phone),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: birthDate,
                      readOnly: true,
                      onTap: chooseBirthDate,
                      decoration: InputDecoration(
                        labelText: 'Date of birth',
                        suffixIcon: IconButton(
                          onPressed: () => setState(() => birthDate.clear()),
                          tooltip: 'Clear date of birth',
                          icon: const Icon(Icons.clear),
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),
                    DropdownButtonFormField<String>(
                      key: ValueKey(bloodGroup),
                      initialValue: bloodGroup ?? '',
                      decoration: const InputDecoration(labelText: 'Blood group'),
                      items: ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
                          .map((value) => DropdownMenuItem(
                                value: value,
                                child: Text(value.isEmpty ? 'Not specified' : value),
                              ))
                          .toList(),
                      onChanged: (value) => setState(() => bloodGroup = value == '' ? null : value),
                    ),
                    const SizedBox(height: 20),
                    Row(
                      children: [
                        Expanded(child: Text('Patient-reported allergies', style: Theme.of(context).textTheme.titleMedium)),
                        TextButton.icon(
                          onPressed: allergies.length >= 40 ? null : addAllergy,
                          icon: const Icon(Icons.add),
                          label: const Text('Add'),
                        ),
                      ],
                    ),
                    if (allergies.isEmpty) const Text('No allergies recorded.'),
                    for (var index = 0; index < allergies.length; index++)
                      Card(
                        child: ListTile(
                          title: Text(allergies[index].name),
                          subtitle: Text('${allergies[index].reaction} · ${allergies[index].severity}'),
                          trailing: IconButton(
                            tooltip: 'Remove allergy',
                            onPressed: () => setState(() => allergies.removeAt(index)),
                            icon: const Icon(Icons.delete_outline),
                          ),
                        ),
                      ),
                    const SizedBox(height: 14),
                    FilledButton(
                      onPressed: busy ? null : save,
                      child: Text(busy ? 'Saving…' : 'Save profile'),
                    ),
                    const SizedBox(height: 28),
                    Row(
                      children: [
                        Expanded(child: Text('Health conditions', style: Theme.of(context).textTheme.titleMedium)),
                        TextButton.icon(
                          onPressed: addCondition,
                          icon: const Icon(Icons.add),
                          label: const Text('Add'),
                        ),
                      ],
                    ),
                    const Text('Patient-reported conditions are shared only with your consent.'),
                    if (conditions.isEmpty) const Padding(
                      padding: EdgeInsets.symmetric(vertical: 12),
                      child: Text('No conditions recorded.'),
                    ),
                    for (final condition in conditions)
                      Card(
                        child: ListTile(
                          title: Text(condition.name),
                          subtitle: Text('${condition.status} · Since ${condition.onsetDate}\n${condition.note}'),
                          isThreeLine: condition.note.isNotEmpty,
                          trailing: TextButton(
                            onPressed: () => changeCondition(condition),
                            child: Text(condition.status == 'Active' ? 'Resolve' : 'Reopen'),
                          ),
                        ),
                      ),
                    const SizedBox(height: 28),
                    Text('Data access history', style: Theme.of(context).textTheme.titleMedium),
                    const SizedBox(height: 8),
                    if (history.isEmpty) const Text('No data access recorded yet.'),
                    for (final entry in history)
                      Card(
                        child: ListTile(
                          title: Text('${entry.actorRole == 'patient' ? 'You' : entry.actor} · ${entry.event}'),
                          subtitle: Text('${entry.purpose}${entry.clinic == null ? '' : ' · ${entry.clinic}'}'),
                          trailing: Text('${entry.at.toLocal().day}/${entry.at.toLocal().month}/${entry.at.toLocal().year}'),
                        ),
                      ),
                  ],
                ),
              ),
            ),
    );
  }
}

class _AllergyDialog extends StatefulWidget {
  const _AllergyDialog();

  @override
  State<_AllergyDialog> createState() => _AllergyDialogState();
}

class _AllergyDialogState extends State<_AllergyDialog> {
  final name = TextEditingController();
  final reaction = TextEditingController();
  String severity = 'Unknown';

  @override
  void dispose() {
    name.dispose();
    reaction.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: const Text('Add allergy'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(controller: name, maxLength: 120, decoration: const InputDecoration(labelText: 'Allergen')),
            TextField(controller: reaction, maxLength: 240, decoration: const InputDecoration(labelText: 'Reaction')),
            DropdownButtonFormField<String>(
              initialValue: severity,
              decoration: const InputDecoration(labelText: 'Severity'),
              items: ['Unknown', 'Mild', 'Moderate', 'Severe']
                  .map((value) => DropdownMenuItem(value: value, child: Text(value)))
                  .toList(),
              onChanged: (value) => setState(() => severity = value ?? 'Unknown'),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(
            onPressed: () {
              if (name.text.trim().isEmpty) return;
              Navigator.pop(context, Allergy(name.text.trim(), reaction.text.trim(), severity));
            },
            child: const Text('Add'),
          ),
        ],
      );
}

class _ConditionDialog extends StatefulWidget {
  const _ConditionDialog();

  @override
  State<_ConditionDialog> createState() => _ConditionDialogState();
}

class _ConditionDialogState extends State<_ConditionDialog> {
  final name = TextEditingController();
  final date = TextEditingController();
  final note = TextEditingController();

  @override
  void dispose() {
    name.dispose();
    date.dispose();
    note.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: const Text('Add condition'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(controller: name, maxLength: 200, decoration: const InputDecoration(labelText: 'Condition name')),
            TextField(
              controller: date,
              readOnly: true,
              onTap: () async {
                final chosen = await showDatePicker(
                  context: context,
                  firstDate: DateTime(1900),
                  lastDate: DateTime.now(),
                  initialDate: DateTime.now(),
                );
                if (chosen != null) date.text = chosen.toIso8601String().substring(0, 10);
              },
              decoration: const InputDecoration(labelText: 'Onset date'),
            ),
            const SizedBox(height: 12),
            TextField(controller: note, maxLength: 2000, maxLines: 3, decoration: const InputDecoration(labelText: 'Notes')),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(
            onPressed: () {
              if (name.text.trim().isEmpty || date.text.isEmpty) return;
              Navigator.pop(context, (
                name: name.text.trim(),
                date: date.text,
                note: note.text.trim(),
              ));
            },
            child: const Text('Add'),
          ),
        ],
      );
}
