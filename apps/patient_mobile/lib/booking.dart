import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'care.dart';
import 'care_state.dart';

class BookingPage extends ConsumerStatefulWidget {
  const BookingPage({super.key, this.visit, this.followUp});
  final Visit? visit;
  final FollowUp? followUp;

  @override
  ConsumerState<BookingPage> createState() => _BookingState();
}

class _BookingState extends ConsumerState<BookingPage> {
  String? practice, slotId;
  String query = '';
  DateTime? day;
  bool busy = false;

  Future<void> confirm(Slot slot) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await ref
          .read(apiProvider)
          .bookVisit(slot, replacing: widget.visit, followUp: widget.followUp);
      if (!mounted) return;
      refreshCare(ref);
      final action = widget.visit == null ? 'Booked' : 'Rescheduled';
      feedback(context, '$action for ${when(context, slot.start)}');
      context.pop();
    } catch (error) {
      if (!mounted) return;
      refreshCare(ref);
      setState(() {
        busy = false;
        slotId = null;
      });
      feedback(context, friendlyError(error));
    }
  }

  List<Widget> options(Schedule schedule) {
    final visit = widget.visit, follow = widget.followUp;
    if ((visit != null &&
            !schedule.booked.any(
              (v) => v.id == visit.id && v.start.isAfter(DateTime.now()),
            )) ||
        (follow != null && !schedule.open.any((f) => f.id == follow.id))) {
      return [
        const Text('This visit or reminder has changed. Check your schedule.'),
        TextButton(
          onPressed: () => context.pop(),
          child: const Text('Back to appointments'),
        ),
      ];
    }
    final slots = schedule
        .choices(visit: visit, followUp: follow)
        .where(
          (s) =>
              s.start.isAfter(DateTime.now()) &&
              query
                  .trim()
                  .toLowerCase()
                  .split(RegExp(r'\s+'))
                  .every(
                    (w) => [
                      s.doctor,
                      s.clinic,
                      s.city,
                      s.specialty,
                    ].whereType<String>().join(' ').toLowerCase().contains(w),
                  ),
        )
        .toList();
    final search = TextField(
      key: const Key('doctor-search'),
      decoration: const InputDecoration(
        labelText: 'Find a doctor',
        hintText: 'Name, specialty, city or clinic',
        prefixIcon: Icon(Icons.search),
      ),
      onChanged: (value) => setState(() {
        query = value;
        practice = null;
        day = null;
        slotId = null;
      }),
    );
    if (slots.isEmpty) {
      if (query.isNotEmpty) {
        return [search, const Text('No matching times. Try another search.')];
      }
      return [
        const SizedBox(height: 36),
        const Icon(Icons.event_busy_outlined, size: 40),
        const SizedBox(height: 12),
        Text(
          visit != null || follow?.doctorId != null
              ? 'This doctor has no other available times. Try again later.'
              : 'No appointment times are available. Check back when doctors publish new slots.',
          textAlign: TextAlign.center,
        ),
        TextButton(
          onPressed: () => ref.invalidate(calendar),
          child: const Text('Check again'),
        ),
      ];
    }
    final practices = {for (final s in slots) s.practice: s};
    final doctor = practices[practice] ?? slots.first;
    final available = slots.where((s) => s.practice == doctor.practice);
    final days = available.map((s) => s.day).toSet();
    final date = days.contains(day) ? day! : days.first;
    final times = available.where((s) => s.day == date);
    final choice = times.where((s) => s.id == slotId).firstOrNull;
    final style = Theme.of(context).textTheme.titleMedium;
    final local = MaterialLocalizations.of(context);
    return [
      if (visit == null) search,
      if (visit != null) Text('Current time · ${when(context, visit.start)}'),
      if (follow != null) Text('Follow-up due · ${when(context, follow.due)}'),
      const Text('30-minute visits · All times in IST'),
      const SizedBox(height: 20),
      Text('Doctor and clinic', style: style),
      const SizedBox(height: 8),
      Card(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
          child: DropdownButtonHideUnderline(
            child: DropdownButton<String>(
              key: const Key('select-practice'),
              isExpanded: true,
              itemHeight: null,
              menuMaxHeight: 360,
              value: doctor.practice,
              items: [
                for (final s in practices.values)
                  DropdownMenuItem(
                    value: s.practice,
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 10),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(s.doctor, style: style),
                          Text(
                            [?s.specialty, s.clinic].join(' · '),
                            style: Theme.of(context).textTheme.bodyMedium,
                          ),
                        ],
                      ),
                    ),
                  ),
              ],
              onChanged: busy || practices.length == 1
                  ? null
                  : (value) => setState(() {
                      practice = value;
                      day = null;
                      slotId = null;
                    }),
            ),
          ),
        ),
      ),
      Text('Visit date', style: style),
      const SizedBox(height: 6),
      Wrap(
        spacing: 8,
        children: [
          for (final d in days)
            ChoiceChip(
              label: Text(local.formatShortDate(d)),
              selected: d == date,
              onSelected: busy
                  ? null
                  : (_) => setState(() {
                      day = d;
                      slotId = null;
                    }),
            ),
        ],
      ),
      const SizedBox(height: 18),
      Text('Available times', style: style),
      const SizedBox(height: 6),
      Wrap(
        spacing: 8,
        children: [
          for (final slot in times)
            ChoiceChip(
              key: ValueKey('slot-${slot.id}'),
              label: Text(timeLabel(context, slot.start)),
              selected: slot.id == slotId,
              onSelected: busy
                  ? null
                  : (selected) =>
                        setState(() => slotId = selected ? slot.id : null),
            ),
        ],
      ),
      const SizedBox(height: 22),
      if (choice != null)
        Card(
          child: ListTile(
            leading: const Icon(Icons.event_available),
            title: Text(when(context, choice.start)),
            subtitle: Text('${choice.doctor} · ${choice.clinic}'),
          ),
        ),
      const Text(
        'The doctor sees your name and Health ID. Sharing medical records requires your separate approval.',
      ),
      const SizedBox(height: 16),
      FilledButton(
        onPressed: choice == null || busy ? null : () => confirm(choice),
        child: Text(
          busy
              ? 'Saving…'
              : visit == null
              ? 'Confirm booking'
              : 'Confirm new time',
        ),
      ),
    ];
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !busy,
    child: Scaffold(
      appBar: AppBar(
        title: Text(
          widget.visit != null
              ? 'Reschedule visit'
              : widget.followUp != null
              ? 'Book follow-up'
              : 'Book a visit',
        ),
      ),
      body: CareList(
        value: ref.watch(calendar),
        refresh: () => reloadCare(ref, calendar),
        content: options,
      ),
    ),
  );
}
