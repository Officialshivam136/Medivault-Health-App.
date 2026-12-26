import 'dart:async';
import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'models.dart';

class Household extends ConsumerStatefulWidget {
  const Household({super.key});
  @override
  ConsumerState<Household> createState() => _HouseholdState();
}

class _HouseholdState extends ConsumerState<Household> {
  PatientApi get api => ref.read(apiProvider);
  List<Json> members = [], entries = [];
  Json? selected, card;
  bool busy = false;
  String? error, qr;
  late final AppLifecycleListener lifecycle;
  Timer? expiry;
  @override
  void initState() {
    super.initState();
    lifecycle = AppLifecycleListener(onHide: hide);
    unawaited(run(load));
  }

  @override
  void dispose() {
    lifecycle.dispose();
    expiry?.cancel();
    super.dispose();
  }

  void hide() {
    if (mounted) {
      setState(() {
        entries = [];
        selected = null;
        qr = null;
      });
    }
  }

  Future<void> run(Future<void> Function() action) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action();
    } catch (e) {
      if (mounted) {
        hide();
        error = friendlyError(e);
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> load() async {
    members = await api.rows('/family');
    if (mounted) card = await api.details('/emergency');
  }

  Future<void> view(Json member) async {
    expiry?.cancel();
    entries = await api.rows('/family/${member["id"]}/records');
    if (!mounted) return;
    selected = member;
    if (member['status'] == 'Approved') {
      expiry = Timer(const Duration(minutes: 1), hide);
    }
  }

  Future<void> action(Json m, String action) async {
    final allow = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(
          action == 'approve'
              ? 'Allow 30 days of access?'
              : 'End this connection?',
        ),
        content: Text(
          action == 'approve'
              ? '${m["name"]} will see current and future record titles, categories, dates and current medication details. Files and notes stay private.'
              : 'Closing this profile ends access immediately.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Confirm'),
          ),
        ],
      ),
    );
    if (allow != true || !mounted) return;
    await run(() async {
      await api.submit('/family/${m["id"]}/decision', {'action': action});
      hide();
      await load();
    });
  }

  Future<void> form(String kind) async {
    final profile = kind == 'card' ? await api.profile() : null;
    if (!mounted) return;
    final key = GlobalKey<FormState>();
    final data = <String, dynamic>{};
    final isCard = kind == 'card',
        isEntry = kind == 'entry',
        isChild = kind == 'dependent';
    Widget field(
      String k,
      String label, {
      bool required = true,
      String? initial,
    }) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: TextFormField(
        key: ValueKey('family-$k'),
        initialValue: initial,
        decoration: InputDecoration(labelText: label),
        validator: (v) =>
            required && (v ?? '').trim().isEmpty ? 'Required' : null,
        onSaved: (v) => data[k] = v?.trim() ?? '',
      ),
    );
    if (isCard) {
      data.addAll({
        'days': 7,
        'name': false,
        'allergies': false,
        'blood_group': false,
        'consent': false,
      });
    }
    if (isEntry) data['kind'] = 'Report';
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, update) {
          Widget check(String k, String label) => CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(label),
            value: data[k] == true,
            onChanged: (v) => update(() => data[k] = v),
          );
          return AlertDialog(
            title: Text(
              isCard
                  ? 'Share emergency details'
                  : isEntry
                  ? 'Journal entry'
                  : isChild
                  ? 'Add dependent'
                  : 'Request family access',
            ),
            content: SingleChildScrollView(
              child: Form(
                key: key,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (isCard) ...[
                      const Text(
                        'Anyone with this QR can see selected details for 7 days. A new card disables the previous code.',
                      ),
                      check('name', profile!.name),
                      if (profile.bloodGroup != null)
                        check(
                          'blood_group',
                          'Blood group · ${profile.bloodGroup}',
                        ),
                      if (profile.allergies.isNotEmpty)
                        check('allergies', 'All allergies and reactions'),
                      field('contact', 'Emergency contact', required: false),
                      check('consent', 'I agree to share these details'),
                    ] else if (isEntry) ...[
                      DropdownButton<String>(
                        value: data['kind'],
                        items: [
                          for (final v in ['Report', 'Medication', 'Visit'])
                            DropdownMenuItem(value: v, child: Text(v)),
                        ],
                        onChanged: (v) => update(() => data['kind'] = v),
                      ),
                      field('title', 'Title'),
                      field(
                        'date',
                        'Date (YYYY-MM-DD)',
                        initial: DateTime.now().toIso8601String().substring(
                          0,
                          10,
                        ),
                      ),
                      field('note', 'Details', required: false),
                    ] else ...[
                      if (isChild) ...[
                        field('name', 'Dependent name'),
                        check(
                          'guardian',
                          'I am authorized to manage this private journal.',
                        ),
                      ] else
                        field('health_id', 'Family member’s Health ID'),
                      field('relationship', 'Relationship'),
                    ],
                  ],
                ),
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(context),
                child: const Text('Cancel'),
              ),
              FilledButton(
                onPressed:
                    (isChild && data['guardian'] != true ||
                        isCard && data['consent'] != true)
                    ? null
                    : () {
                        if (key.currentState!.validate()) {
                          key.currentState!.save();
                          Navigator.pop(context, true);
                        }
                      },
                child: const Text('Save'),
              ),
            ],
          );
        },
      ),
    );
    if (!mounted || ok != true) return;
    if (isCard) {
      final result = await api.submit('/emergency', data);
      qr = result['qr'];
    } else if (isEntry) {
      final m = selected;
      if (m == null) return;
      await api.submit('/family/${m["id"]}/records', data);
      await view(m);
    } else {
      await api.submit('/family', {'type': kind, ...data});
    }
    if (mounted) await load();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('Family & emergency'),
      actions: [
        IconButton(
          onPressed: busy
              ? null
              : () {
                  hide();
                  run(load);
                },
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: ListView(
      padding: const EdgeInsets.all(16),
      children: [
        if (busy && ModalRoute.isCurrentOf(context) == true)
          const LinearProgressIndicator(),
        if (error != null) Text(error!),
        Wrap(
          spacing: 8,
          children: [
            OutlinedButton(
              onPressed: busy ? null : () => run(() => form('dependent')),
              child: const Text('Add dependent'),
            ),
            OutlinedButton(
              onPressed: busy ? null : () => run(() => form('request')),
              child: const Text('Link adult'),
            ),
          ],
        ),
        for (final m in members)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${m["name"] ?? m["relationship"]} · ${m["status"]}',
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                  if (m['incoming'] == true)
                    const Text(
                      'Request to view your record list and current medications.',
                    ),
                  Wrap(
                    children: [
                      if (m['incoming'] == true && m['status'] == 'Pending')
                        TextButton(
                          onPressed: busy ? null : () => action(m, 'approve'),
                          child: const Text('Review request'),
                        ),
                      if (m['incoming'] != true &&
                          ['Managed', 'Approved'].contains(m['status']))
                        TextButton(
                          onPressed: busy ? null : () => run(() => view(m)),
                          child: const Text('View profile'),
                        ),
                      TextButton(
                        onPressed: busy ? null : () => action(m, 'close'),
                        child: Text(
                          m['status'] == 'Approved' ? 'Revoke access' : 'Close',
                        ),
                      ),
                    ],
                  ),
                  if (selected?['id'] == m['id']) ...[
                    if (m['status'] == 'Managed')
                      OutlinedButton(
                        onPressed: busy ? null : () => run(() => form('entry')),
                        child: const Text('Add entry'),
                      ),
                    if (entries.isEmpty) const Text('No entries.'),
                    for (final r in entries)
                      ListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(r['title']),
                        subtitle: Text(
                          '${r["kind"]} · ${r["date"]}\n${r["note"]}',
                        ),
                      ),
                    TextButton(
                      onPressed: hide,
                      child: const Text('Hide details'),
                    ),
                  ],
                ],
              ),
            ),
          ),
        const Divider(height: 32),
        Text(
          'Emergency QR card',
          style: Theme.of(context).textTheme.titleLarge,
        ),
        const Text(
          'Use a deployed web address for scans from another phone. Localhost codes work on the development computer only.',
        ),
        if (qr != null)
          Image.memory(base64Decode(qr!.split(',').last), height: 280),
        if (card?['expires_at'] != null) ...[
          Text('Valid until ${card!["expires_at"]} · ${card!["views"]} views'),
          TextButton(
            onPressed: busy
                ? null
                : () => run(() async {
                    await api.submit('/emergency/revoke', {});
                    qr = null;
                    await load();
                  }),
            child: const Text('Revoke card'),
          ),
        ],
        FilledButton(
          onPressed: busy ? null : () => run(() => form('card')),
          child: const Text('Generate QR card'),
        ),
        const Text(
          'The code is only shown once. Save it before leaving this screen.',
        ),
      ],
    ),
  );
}
