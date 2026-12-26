import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'api.dart';
import 'models.dart';

const maxAttachment = 2 * 1024 * 1024;
const recordCategories = [
  'Lab report',
  'Imaging',
  'Discharge summary',
  'Prescription',
];

class Attachment {
  const Attachment(this.name, this.bytes);
  final String name;
  final Uint8List bytes;
}

class PatientFiles {
  Future<Attachment?> pick() async {
    final matches = await FilePicker.pickFiles(
      type: FileType.custom,
      allowedExtensions: ['pdf', 'png', 'jpeg', 'jpg'],
    );
    if (matches.isEmpty) return null;
    final file = matches.first;
    final length = await file.length();
    if (length != null && length > maxAttachment) {
      throw StateError('Choose a file up to 2 MiB.');
    }
    final bytes = BytesBuilder(copy: false);
    await for (final part in file.readAsByteStream()) {
      if (bytes.length + part.length > maxAttachment) {
        throw StateError('Choose a file up to 2 MiB.');
      }
      bytes.add(part);
    }
    if (bytes.length == 0) throw StateError('Choose a nonempty document.');
    return Attachment(file.name, bytes.takeBytes());
  }

  Future<bool> save(String name, Uint8List bytes, String mime) async =>
      await FilePicker.saveFile(fileName: name, bytes: bytes, mimeType: mime) !=
      null;
}

final filesProvider = Provider<PatientFiles>((_) => PatientFiles());

class UploadPage extends ConsumerStatefulWidget {
  const UploadPage({super.key});
  @override
  ConsumerState<UploadPage> createState() => _UploadPageState();
}

class _UploadPageState extends ConsumerState<UploadPage> {
  final form = GlobalKey<FormState>();
  final title = TextEditingController(),
      provider = TextEditingController(),
      notes = TextEditingController();
  String category = 'Lab report';
  DateTime date = DateTime.now();
  String? error;
  Attachment? attachment;
  bool busy = false;

  String get recordDate =>
      MaterialLocalizations.of(context).formatCompactDate(date);
  String get apiDate =>
      '${date.year.toString().padLeft(4, '0')}-${date.month.toString().padLeft(2, '0')}-${date.day.toString().padLeft(2, '0')}';

  @override
  void dispose() {
    title.dispose();
    provider.dispose();
    notes.dispose();
    super.dispose();
  }

  Future<void> pick() async {
    setState(() => busy = true);
    try {
      final choice = await ref.read(filesProvider).pick();
      if (mounted && choice != null) {
        setState(() {
          attachment = choice;
          error = null;
        });
      }
    } catch (e) {
      if (mounted) setState(() => error = friendlyError(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> submit() async {
    if (!form.currentState!.validate()) return;
    final file = attachment;
    if (file == null) {
      setState(() => error = 'Choose a report or prescription file.');
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await ref
          .read(apiProvider)
          .upload(
            title: title.text.trim(),
            provider: provider.text.trim(),
            category: category,
            date: apiDate,
            note: notes.text.trim(),
            filename: file.name,
            bytes: file.bytes,
          );
      if (mounted) {
        ref.invalidate(walletProvider);
        context.pop();
      }
    } catch (e) {
      if (mounted) setState(() => error = friendlyError(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  String? requiredField(String? input) =>
      input == null || input.trim().isEmpty ? 'Required' : null;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Add medical record')),
    body: SafeArea(
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 640),
          child: Form(
            key: form,
            child: ListView(
              padding: const EdgeInsets.all(20),
              children: [
                TextFormField(
                  controller: title,
                  maxLength: 200,
                  decoration: const InputDecoration(labelText: 'Record title'),
                  validator: requiredField,
                ),
                const SizedBox(height: 10),
                TextFormField(
                  controller: provider,
                  maxLength: 200,
                  decoration: const InputDecoration(labelText: 'Provider'),
                  validator: requiredField,
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: category,
                  decoration: const InputDecoration(labelText: 'Category'),
                  items: recordCategories
                      .map((c) => DropdownMenuItem(value: c, child: Text(c)))
                      .toList(),
                  onChanged: busy
                      ? null
                      : (c) => setState(() => category = c ?? category),
                ),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Record date'),
                  subtitle: Text(recordDate),
                  trailing: const Icon(Icons.calendar_today_outlined),
                  onTap: busy
                      ? null
                      : () async {
                          final chosen = await showDatePicker(
                            context: context,
                            initialDate: date,
                            firstDate: DateTime(1900),
                            lastDate: DateTime.now(),
                          );
                          if (mounted && chosen != null) {
                            setState(() => date = chosen);
                          }
                        },
                ),
                TextFormField(
                  controller: notes,
                  maxLines: 3,
                  maxLength: 10000,
                  decoration: const InputDecoration(
                    labelText: 'Notes (optional)',
                  ),
                ),
                OutlinedButton.icon(
                  onPressed: busy ? null : pick,
                  icon: const Icon(Icons.attach_file),
                  label: Text(attachment?.name ?? 'Choose document'),
                ),
                const SizedBox(height: 6),
                const Text('PDF, JPEG or PNG · Up to 2 MiB'),
                if (error != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: Text(
                      error!,
                      style: TextStyle(
                        color: Theme.of(context).colorScheme.error,
                      ),
                    ),
                  ),
                const SizedBox(height: 16),
                FilledButton(
                  onPressed: busy ? null : submit,
                  child: const Text('Save record'),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}

class RecordPage extends ConsumerStatefulWidget {
  const RecordPage({required this.record, super.key});
  final HealthRecord record;
  @override
  ConsumerState<RecordPage> createState() => _RecordPageState();
}

class _RecordPageState extends ConsumerState<RecordPage> {
  bool busy = false;
  Uint8List? preview;
  Future<Json>? summary;
  Future<List<Json>>? history;

  Future<void> retrieve({required bool save}) async {
    final record = widget.record;
    setState(() => busy = true);
    try {
      final bytes = await ref.read(apiProvider).document(record.id);
      if (!mounted) return;
      if (save) {
        final saved = await ref
            .read(filesProvider)
            .save(
              record.filename!,
              bytes,
              record.mime ?? 'application/octet-stream',
            );
        if (mounted && saved) {
          ScaffoldMessenger.of(context)
              .showSnackBar(const SnackBar(content: Text('Document saved')));
        }
      } else {
        setState(() => preview = bytes);
      }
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
    final r = widget.record, clinical = r.clinical;
    final items =
        (clinical?['items'] as List?)?.whereType<Json>() ?? const <Json>[];
    return Scaffold(
      appBar: AppBar(title: Text(r.category)),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 650),
            child: ListView(
              padding: const EdgeInsets.all(20),
              children: [
                Text(r.title, style: Theme.of(context).textTheme.headlineSmall),
                const SizedBox(height: 8),
                Text('${r.date} · ${r.provider}'),
                Text(r.source),
                if ([
                  'Lab report',
                  'Imaging',
                  'Discharge summary',
                ].contains(r.category)) ...[
                  OutlinedButton(
                    onPressed: () => setState(() {
                      summary = summary == null
                          ? ref
                                .read(apiProvider)
                                .submit('/records/${r.id}/summary', {})
                                .then((value) => value as Json)
                          : null;
                    }),
                    child: Text(
                      summary == null ? 'Summarize report' : 'Hide highlights',
                    ),
                  ),
                  if (summary != null)
                    FutureBuilder<Json>(
                      future: summary,
                      builder: (context, s) {
                        if (s.hasError) return Text(friendlyError(s.error!));
                        if (!s.hasData) return const LinearProgressIndicator();
                        return Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('Highlights · ${s.data!["source"]}'),
                            for (final q in s.data!['quotes']) Text('• $q'),
                            const Text(
                              'Excerpts may omit context or contain reading errors. Check the original with your clinician.',
                            ),
                          ],
                        );
                      },
                    ),
                ],
                if (r.revision > 1) Text('Corrected · Version ${r.revision}'),
                if (r.note.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 16),
                    child: Text(r.note),
                  ),
                if (clinical != null) ...[
                  const SizedBox(height: 12),
                  for (final field in const {
                    'clinic': 'Clinic',
                    'registration_number': 'Clinician registration',
                    'diagnosis': 'Diagnosis',
                    'observations': 'Observations',
                    'follow_up_date': 'Follow-up recommended',
                  }.entries)
                    if (clinical[field.key] is String &&
                        (clinical[field.key] as String).isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 6),
                        child: Text('${field.value} · ${clinical[field.key]}'),
                      ),
                  if (clinical['follow_up_date'] != null)
                    TextButton.icon(
                      onPressed: () => context.push('/appointments'),
                      icon: const Icon(Icons.calendar_month_outlined),
                      label: const Text('View follow-ups'),
                    ),
                  for (final item in items)
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              item['medicine'] as String? ??
                                  'Prescription item',
                              style: Theme.of(context).textTheme.titleMedium,
                            ),
                            for (final field in const {
                              'strength': 'Strength',
                              'dose': 'Dose',
                              'frequency': 'Frequency',
                              'route': 'Route',
                              'duration': 'Duration',
                              'instructions': 'Instructions',
                            }.entries)
                              if (item[field.key] is String &&
                                  (item[field.key] as String).isNotEmpty)
                                Padding(
                                  padding: const EdgeInsets.only(top: 5),
                                  child: Text(
                                    '${field.value} · ${item[field.key]}',
                                  ),
                                ),
                          ],
                        ),
                      ),
                    ),
                ],
                if (r.revision > 1) ...[
                  OutlinedButton(
                    onPressed: () => setState(() {
                      history = history == null
                          ? ref.read(apiProvider).amendments(r.id)
                          : null;
                    }),
                    child: Text(
                      history == null ? 'Version history' : 'Hide history',
                    ),
                  ),
                  if (history != null)
                    FutureBuilder<List<Json>>(
                      future: history,
                      builder: (context, snapshot) {
                        if (snapshot.hasError) {
                          return Text(friendlyError(snapshot.error!));
                        }
                        if (!snapshot.hasData) {
                          return const LinearProgressIndicator();
                        }
                        return Column(
                          children: [
                            for (final event in snapshot.data!)
                              Card(
                                child: ExpansionTile(
                                  title: Text(
                                    "Version ${event['revision']} · ${event['clinician']}",
                                  ),
                                  subtitle: Text(
                                    "${DateTime.parse(event['amended_at'] as String).toLocal()}\n${event['reason']}",
                                  ),
                                  children: [
                                    _Snapshot(
                                      'Before',
                                      event['previous'] as Json,
                                    ),
                                    _Snapshot(
                                      'After',
                                      event['current'] as Json,
                                    ),
                                  ],
                                ),
                              ),
                          ],
                        );
                      },
                    ),
                ],
                if (r.filename != null) ...[
                  const Divider(height: 32),
                  Text(
                    r.filename!,
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    children: [
                      if (r.mime?.startsWith('image/') == true)
                        OutlinedButton(
                          onPressed: busy ? null : () => retrieve(save: false),
                          child: const Text('Preview image'),
                        ),
                      FilledButton.icon(
                        onPressed: busy ? null : () => retrieve(save: true),
                        icon: const Icon(Icons.download),
                        label: const Text('Download document'),
                      ),
                    ],
                  ),
                  if (preview != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 12),
                      child: Image.memory(
                        preview!,
                        semanticLabel: 'Medical document preview',
                      ),
                    ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _Snapshot extends StatelessWidget {
  const _Snapshot(this.label, this.data);
  final String label;
  final Json data;
  @override
  Widget build(BuildContext context) {
    final details = data['clinical'] as Json;
    final lines = [
      if (details['diagnosis'] != null) "Diagnosis · ${details['diagnosis']}",
      if (data['note'] != '') "Notes · ${data['note']}",
      if ((details['observations'] as String?)?.isNotEmpty ?? false)
        "Observations · ${details['observations']}",
      for (final item in (details['items'] as List? ?? []).cast<Json>())
        [
          for (final field in [
            'medicine',
            'strength',
            'dose',
            'frequency',
            'route',
            'duration',
            'instructions',
          ])
            if ((item[field] as String?)?.isNotEmpty ?? false)
              '$field · ${item[field]}',
        ].join('\n'),
    ];
    return ListTile(
      title: Text("$label · ${data['title']}"),
      subtitle: Text(lines.join('\n')),
    );
  }
}
