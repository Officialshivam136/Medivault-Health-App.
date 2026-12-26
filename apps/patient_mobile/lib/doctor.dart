import 'dart:async';
import 'dart:math';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'care.dart';
import 'models.dart';

void main() => runApp(const ProviderScope(child: DoctorApp()));

class DoctorApp extends StatelessWidget {
  const DoctorApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'MediVault Doctor',
    debugShowCheckedModeBanner: false,
    theme: ThemeData(
      colorScheme: ColorScheme.fromSeed(
        seedColor: const Color(0xff165445),
        primary: const Color(0xff165445),
        surface: Colors.white,
      ),
      scaffoldBackgroundColor: const Color(0xfff5f8f6),
      inputDecorationTheme: const InputDecorationTheme(
        border: OutlineInputBorder(),
        filled: true,
        fillColor: Colors.white,
      ),
    ),
    home: const Clinic(),
  );
}

String day([int delta = 0]) =>
    indiaTime(DateTime.now())
        .add(Duration(days: delta))
        .toIso8601String()
        .substring(0, 10);
String newSubmission() {
  final r = Random.secure();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'
      .split('')
      .map(
        (c) => c == '-' || c == '4'
            ? c
            : (c == 'y' ? 8 + r.nextInt(4) : r.nextInt(16)).toRadixString(16),
      )
      .join();
}

class Clinic extends ConsumerStatefulWidget {
  const Clinic({super.key});
  @override
  ConsumerState<Clinic> createState() => _ClinicState();
}

class _ClinicState extends ConsumerState<Clinic> {
  PatientApi get api => ref.read(apiProvider);
  final phone = TextEditingController(), password = TextEditingController();
  Json? user, grant;
  List<Json> visits = [],
      slots = [],
      requests = [],
      records = [],
      memberships = [];
  bool busy = false;
  String? error, message;
  int tab = 0;
  Timer? expiry;
  late final AppLifecycleListener lifecycle;

  @override
  void initState() {
    super.initState();
    api.onExpired = () async {
      if (mounted) reset();
    };
    lifecycle = AppLifecycleListener(onHide: clearRecords);
  }

  void clearRecords() {
    expiry?.cancel();
    if (mounted) {
      setState(() {
        records = [];
        grant = null;
      });
    }
  }

  void reset() {
    Navigator.of(context).popUntil((r) => r.isFirst);
    clearRecords();
    setState(() {
      user = null;
      tab = 0;
      visits = [];
      slots = [];
      requests = [];
      memberships = [];
      message = null;
      error = null;
    });
  }

  @override
  void dispose() {
    expiry?.cancel();
    lifecycle.dispose();
    phone.dispose();
    password.dispose();
    super.dispose();
  }

  Future<void> run(Future<void> Function() task) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
      message = null;
    });
    try {
      await task();
    } catch (e) {
      if (mounted) {
        clearRecords();
        error = friendlyError(e);
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> load() async {
    clearRecords();
    final client = api;
    final calendar = await client.details('/appointments');
    final grants = await client.rows('/consents');
    final clinics = await client.rows('/organizations/memberships');
    if (!mounted || user == null) return;
    visits = (calendar['appointments'] as List).cast<Json>();
    slots = (calendar['slots'] as List).cast<Json>();
    requests = grants;
    memberships = clinics;
  }

  Future<void> login() async {
    final client = api;
    client.token = await client.authenticate(phone.text.trim(), password.text);
    if (!mounted) return;
    password.clear();
    final me = await client.details('/me');
    if (me['role'] != 'doctor' || me['verified'] != true) {
      try {
        await client.signOut();
      } finally {
        client.token = null;
      }
      throw StateError(
        'Use an approved doctor account. Apply or review your status on the web.',
      );
    }
    if (!mounted) return;
    phone.clear();
    user = me;
    await load();
  }

  Future<void> logout() async {
    final client = api;
    reset();
    try {
      await client.signOut();
    } finally {
      client.token = null;
    }
  }

  Future<void> open(Json m) async {
    clearRecords();
    final rows = await api.rows('/consents/${m["id"]}/records');
    if (!mounted) return;
    records = rows;
    grant = m;
    expiry = Timer.periodic(const Duration(seconds: 15), (timer) async {
      try {
        await api.details('/consents/${m["id"]}/access-status');
      } catch (_) {
        if (mounted && grant == m) {
          clearRecords();
        }
      }
    });
  }

  Future<void> change(String path, String label) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('$label?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Go back'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Confirm'),
          ),
        ],
      ),
    );
    if (!mounted || ok != true) return;
    await api.submit(path, {});
    if (mounted) await load();
  }

  Future<void> form(String type, [Json? row]) async {
    final slot = type == 'Publish availability',
        request = type == 'Request access';
    final rx = row?['categories']?.contains('Prescription') == true;
    final values = <String, String>{};
    final categories = <String>{'Consultation'};
    bool treatment = false, prescribe = false, submitting = false;
    String? issue, membership = row?['membership_id'];
    final submission = newSubmission();
    final key = GlobalKey<FormState>();
    Widget field(
      String k,
      String label, {
      String? initial,
      bool required = true,
      int lines = 1,
    }) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 7),
      child: TextFormField(
        key: ValueKey(k),
        initialValue: initial,
        decoration: InputDecoration(labelText: label),
        maxLines: lines,
        validator: (v) =>
            required && (v ?? '').trim().isEmpty ? 'Required' : null,
        onSaved: (v) => values[k] = v?.trim() ?? '',
      ),
    );
    final result = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, update) {
          Future<void> save() async {
            if (submitting || !key.currentState!.validate()) return;
            key.currentState!.save();
            update(() {
              issue = null;
              submitting = true;
            });
            try {
              if (slot) {
                await api.submit('/appointments/slots', {
                  'starts_at': '${values["day"]}T${values["time"]}:00+05:30',
                  'count': int.tryParse(values['count']!) ?? 0,
                  'membership_id': ?membership,
                });
              } else if (request) {
                if (categories.isEmpty ||
                    treatment && !categories.contains('Consultation')) {
                  throw StateError(
                    'Select the requested categories. Treatment requires Consultation.',
                  );
                }
                await api.submit('/consents', {
                  ...values,
                  'health_id': values['health_id']!.toUpperCase(),
                  'allow_treatment': treatment,
                  'categories': categories.toList(),
                  'membership_id': ?membership,
                });
              } else {
                await api.submit('/consents/${row!["id"]}/consultations', {
                  'submission_id': submission,
                  'date': values['date'],
                  'complaint': values['complaint'],
                  'diagnosis': values['diagnosis'],
                  'observations': values['observations'],
                  'notes': values['notes'],
                  if (values['follow_up_date']!.isNotEmpty)
                    'follow_up_date': values['follow_up_date'],
                  'items': [
                    if (prescribe)
                      {
                        for (final k in [
                          'medicine',
                          'strength',
                          'dose',
                          'frequency',
                          'route',
                          'duration',
                          'instructions',
                        ])
                          k: values[k],
                      },
                  ],
                });
              }
              if (ctx.mounted) Navigator.pop(ctx, true);
            } catch (e) {
              if (ctx.mounted) {
                update(() {
                  issue = friendlyError(e);
                  submitting = false;
                });
              }
            }
          }

          return PopScope(
            canPop: !submitting,
            child: AlertDialog(
              title: Text(type),
              content: SingleChildScrollView(
                child: Form(
                  key: key,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if ((slot || request) && memberships.isNotEmpty)
                        DropdownButton<String>(
                          isExpanded: true,
                          value: membership ?? '',
                          items: [
                            const DropdownMenuItem(
                              value: '',
                              child: Text('Individual practice'),
                            ),
                            for (final item in memberships)
                              DropdownMenuItem(
                                value: item['id'],
                                child: Text(
                                  '${item["name"]} · ${item["city"]}',
                                ),
                              ),
                          ],
                          onChanged: (v) =>
                              update(() => membership = v == '' ? null : v),
                        ),
                      if (slot) ...[
                        const Text(
                          '30-minute visits in India Standard Time. Start on the hour or half hour.',
                        ),
                        field('day', 'Date (YYYY-MM-DD)', initial: day(1)),
                        field('time', 'Time (HH:mm)', initial: '09:00'),
                        field('count', 'Number of slots', initial: '1'),
                      ] else if (request) ...[
                        field(
                          'health_id',
                          'Health ID',
                          initial: row?['health_id'],
                        ),
                        field('purpose', 'Purpose'),
                        field('from', 'Records from', initial: day(-30)),
                        field('until', 'Records through', initial: day()),
                        field('expiry', 'Access expires', initial: day(7)),
                        Wrap(
                          spacing: 4,
                          children: [
                            for (final s in [
                              'Consultation',
                              'Prescription',
                              'Lab report',
                              'Imaging',
                              'Discharge summary',
                              'Diagnosis',
                              'Surgery',
                            ])
                              FilterChip(
                                label: Text(s),
                                selected: categories.contains(s),
                                onSelected: (v) => update(() {
                                  if (v) {
                                    categories.add(s);
                                  } else {
                                    categories.remove(s);
                                  }
                                }),
                              ),
                          ],
                        ),
                        CheckboxListTile(
                          contentPadding: EdgeInsets.zero,
                          value: treatment,
                          onChanged: (v) => update(() => treatment = v!),
                          title: const Text('Request treatment permission'),
                        ),
                      ] else ...[
                        Text('${row!["patient"]} · ${row["purpose"]}'),
                        field('date', 'Visit date', initial: day()),
                        field('complaint', 'Complaint'),
                        field('diagnosis', 'Diagnosis'),
                        field('observations', 'Observations', required: false),
                        field('notes', 'Notes', required: false, lines: 2),
                        field(
                          'follow_up_date',
                          'Follow-up YYYY-MM-DD',
                          required: false,
                        ),
                        if (rx)
                          CheckboxListTile(
                            contentPadding: EdgeInsets.zero,
                            title: const Text('Include prescription'),
                            value: prescribe,
                            onChanged: (v) => update(() => prescribe = v!),
                          ),
                        if (prescribe) ...[
                          field('medicine', 'Medicine'),
                          field('strength', 'Strength'),
                          field('dose', 'Dose'),
                          field('frequency', 'Frequency'),
                          field('route', 'Route'),
                          field('duration', 'Duration'),
                          field(
                            'instructions',
                            'Instructions',
                            required: false,
                          ),
                        ],
                      ],
                      if (issue != null)
                        Text(
                          issue!,
                          style: TextStyle(
                            color: Theme.of(ctx).colorScheme.error,
                          ),
                        ),
                    ],
                  ),
                ),
              ),
              actions: [
                TextButton(
                  onPressed: submitting ? null : () => Navigator.pop(ctx),
                  child: const Text('Cancel'),
                ),
                FilledButton(
                  onPressed: submitting ? null : save,
                  child: Text(
                    slot
                        ? 'Publish'
                        : request
                        ? 'Send request'
                        : prescribe
                        ? 'Issue prescription'
                        : 'Save visit',
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
    if (mounted && result == true) {
      if (request) tab = 1;
      message = slot
          ? 'Availability published'
          : request
          ? 'Request sent'
          : prescribe
          ? 'Prescription issued'
          : 'Consultation saved';
      await load();
    }
  }

  String when(Json v) {
    final d = indiaTime(DateTime.parse(v['starts_at']));
    return '${d.toIso8601String().substring(0, 16).replaceFirst("T", " ")} IST';
  }

  Widget action(String title, Future<void> Function() fn) =>
      TextButton(onPressed: busy ? null : () => run(fn), child: Text(title));
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('MediVault Doctor'),
      actions: [
        if (user != null) ...[
          IconButton(
            tooltip: 'Refresh',
            onPressed: busy ? null : () => run(load),
            icon: const Icon(Icons.refresh),
          ),
          IconButton(
            tooltip: 'Sign out',
            onPressed: busy ? null : () => run(logout),
            icon: const Icon(Icons.logout),
          ),
        ],
      ],
    ),
    bottomNavigationBar: user == null
        ? null
        : NavigationBar(
            selectedIndex: tab,
            onDestinationSelected: busy
                ? null
                : (v) {
                    clearRecords();
                    setState(() {
                      tab = v;
                      message = null;
                      error = null;
                    });
                  },
            destinations: const [
              NavigationDestination(
                icon: Icon(Icons.calendar_month_outlined),
                label: 'Schedule',
              ),
              NavigationDestination(
                icon: Icon(Icons.shield_outlined),
                label: 'Access',
              ),
            ],
          ),
    body: Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 640),
        child: ListView(
          key: ValueKey(user == null ? -1 : tab),
          padding: const EdgeInsets.all(18),
          children: [
            if (busy && ModalRoute.isCurrentOf(context) == true)
              const LinearProgressIndicator(),
            if (error != null)
              Text(
                error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            if (message != null) Text(message!),
            if (user == null) ...[
              const SizedBox(height: 40),
              const Icon(
                Icons.medical_services_outlined,
                size: 52,
                color: Color(0xff165445),
              ),
              const SizedBox(height: 22),
              Text(
                'Clinician sign in',
                style: Theme.of(context).textTheme.headlineMedium,
              ),
              const Text(
                'Sign in with your verified MediVault doctor account.',
              ),
              const SizedBox(height: 24),
              TextField(
                controller: phone,
                keyboardType: TextInputType.phone,
                decoration: const InputDecoration(labelText: 'Mobile number'),
              ),
              const SizedBox(height: 14),
              TextField(
                controller: password,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'Password'),
              ),
              const SizedBox(height: 18),
              FilledButton(
                onPressed: busy ? null : () => run(login),
                child: const Text('Sign in'),
              ),
            ] else ...[
              Text(
                user!['name'],
                style: Theme.of(context).textTheme.headlineSmall,
              ),
              Text(user!['clinic'] ?? 'Individual practice'),
              const SizedBox(height: 20),
              if (tab == 0) ...[
                FilledButton(
                  onPressed: busy
                      ? null
                      : () => run(() => form('Publish availability')),
                  child: const Text('Publish availability'),
                ),
                const SizedBox(height: 18),
                Text('Visits', style: Theme.of(context).textTheme.titleLarge),
                if (visits.isEmpty) const Text('No visits yet.'),
                for (final v in visits)
                  Card(
                    child: Column(
                      children: [
                        ListTile(
                          title: Text(v['patient']),
                          subtitle: Text(
                            '${when(v)} · ${v["clinic"]}\n${v["status"]}',
                          ),
                        ),
                        if (v['status'] == 'Booked')
                          Wrap(
                            children: [
                              action(
                                'Request access',
                                () => form('Request access', v),
                              ),
                              if (DateTime.parse(v['starts_at'])
                                  .isBefore(DateTime.now()))
                                action(
                                  'Complete visit',
                                  () => change(
                                    '/appointments/${v["id"]}/complete',
                                    'Complete visit',
                                  ),
                                ),
                              action(
                                'Cancel visit',
                                () => change(
                                  '/appointments/${v["id"]}/cancel',
                                  'Cancel visit',
                                ),
                              ),
                            ],
                          ),
                      ],
                    ),
                  ),
                Text(
                  'Available times',
                  style: Theme.of(context).textTheme.titleLarge,
                ),
                for (final s in slots)
                  Card(
                    child: ListTile(
                      title: Text(when(s)),
                      subtitle: Text(s['clinic']),
                      trailing: action(
                        'Withdraw',
                        () => change(
                          '/appointments/slots/${s["id"]}/withdraw',
                          'Withdraw time',
                        ),
                      ),
                    ),
                  ),
              ] else ...[
                FilledButton(
                  onPressed: busy
                      ? null
                      : () => run(() => form('Request access')),
                  child: const Text('Request access'),
                ),
                if (requests.isEmpty) const Text('No access requests yet.'),
                for (final r in requests)
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '${r["patient"]} · ${r["status"]}',
                            style: Theme.of(context).textTheme.titleMedium,
                          ),
                          Text(
                            '${r["purpose"]} · ${r["categories"].join(", ")}\nExpires ${r["expiry"]}',
                          ),
                          if (r['status'] == 'Approved')
                            action('Open authorized records', () => open(r)),
                          if (grant == r) ...[
                            if (records.isEmpty)
                              const Text('No matching records.'),
                            for (final rec in records)
                              ExpansionTile(
                                title: Text(rec['title']),
                                subtitle: Text(rec['date']),
                                children: [
                                  Text(rec['note'] ?? ''),
                                  if (rec['clinical'] != null)
                                    Text(
                                      (rec['clinical'] as Json).entries
                                          .where((e) => !e.key.endsWith('_id'))
                                          .map((e) => '${e.key} · ${e.value}')
                                          .join('\n'),
                                    ),
                                ],
                              ),
                            if (r['allow_treatment'] == true)
                              action(
                                'Record consultation',
                                () => form('Record consultation', r),
                              ),
                            action('Close records', () async => clearRecords()),
                          ],
                        ],
                      ),
                    ),
                  ),
              ],
            ],
          ],
        ),
      ),
    ),
  );
}
