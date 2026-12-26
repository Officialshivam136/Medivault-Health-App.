import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'api.dart';
import 'household.dart';
import 'language.dart';
import 'appointments.dart';
import 'booking.dart';
import 'care.dart';
import 'care_state.dart';
import 'notifications.dart';
import 'push.dart';
import 'models.dart';
import 'medications.dart';
import 'records.dart';
import 'profile.dart';
import 'reset_password.dart';

void main() => runApp(const ProviderScope(child: MediVault()));

const forest = Color(0xFF215B47);
const canvas = Color(0xFFF6F7F2);

final routerProvider = Provider<GoRouter>((ref) {
  final signedIn = ref.watch(
    sessionProvider.select((state) => state.asData?.value != null),
  );
  final router = GoRouter(
    initialLocation: '/',
    redirect: (_, state) => !signedIn && !['/', '/reset-password'].contains(state.uri.path) ? '/' : null,
    routes: [
      GoRoute(path: '/reset-password', builder: (_, _) => const ResetPasswordPage()),
      GoRoute(
        path: '/',
        builder: (_, _) => const SessionGate(),
        routes: [
          GoRoute(path:'household',builder:(_,_)=>const Household()),
          GoRoute(path: 'report', builder: (_, _) => const UploadPage()),
          GoRoute(path: 'profile', builder: (_, _) => const ProfilePage()),
          GoRoute(path: 'notifications', builder: (_, _) => const NotificationCentre()),
          GoRoute(
            path: 'appointments',
            builder: (_, _) => const AppointmentsPage(),
            routes: [
              GoRoute(path: 'book', builder: (_, state) {
                final intent = state.extra;
                return BookingPage(
                  visit: intent is Visit ? intent : null,
                  followUp: intent is FollowUp ? intent : null,
                );
              }),
            ],
          ),
          GoRoute(
            path: 'record',
            builder: (_, state) {
              final record = state.extra;
              return record is HealthRecord
                  ? RecordPage(record: record)
                  : const SessionGate();
            },
          ),
        ],
      ),
    ],
  );
  ref.onDispose(router.dispose);
  return router;
});

class MediVault extends ConsumerWidget {
  const MediVault({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return MaterialApp.router(
      title: 'MediVault',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: forest,
          primary: forest,
          surface: Colors.white,
        ),
        scaffoldBackgroundColor: canvas,
        appBarTheme: const AppBarTheme(
          backgroundColor: canvas,
          surfaceTintColor: Colors.transparent,
        ),
        inputDecorationTheme: const InputDecorationTheme(
          border: OutlineInputBorder(),
          filled: true,
          fillColor: Colors.white,
        ),
        cardTheme: const CardThemeData(
          color: Colors.white,
          elevation: 0,
          margin: EdgeInsets.only(bottom: 12),
        ),
        filledButtonTheme: FilledButtonThemeData(
          style: FilledButton.styleFrom(minimumSize: const Size(48, 48)),
        ),
      ),
      routerConfig: ref.watch(routerProvider),
    );
  }
}

class SessionGate extends ConsumerWidget {
  const SessionGate({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) => ref
      .watch(sessionProvider)
      .when(
        loading: () =>
            const Scaffold(body: Center(child: CircularProgressIndicator())),
        error: (error, _) => Scaffold(
          body: Center(
            child: ErrorCard(
              error: error,
              retry: () => ref.invalidate(sessionProvider),
            ),
          ),
        ),
        data: (patient) =>
            patient == null ? const SignInPage() : WalletPage(patient: patient),
      );
}

class ErrorCard extends StatelessWidget {
  const ErrorCard({required this.error, required this.retry, super.key});
  final Object error;
  final VoidCallback retry;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.all(24),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(friendlyError(error), textAlign: TextAlign.center),
        TextButton(onPressed: retry, child: const Text('Retry')),
      ],
    ),
  );
}

class SignInPage extends ConsumerStatefulWidget {
  const SignInPage({super.key});
  @override
  ConsumerState<SignInPage> createState() => _SignInPageState();
}

class _SignInPageState extends ConsumerState<SignInPage> {
  final phone = TextEditingController(), password = TextEditingController();
  final form = GlobalKey<FormState>();
  final name = TextEditingController();
  final email = TextEditingController(), code = TextEditingController();
  bool register = false;
  bool emailSent = false;
  String? error;
  bool busy = false, hide = true;

  @override
  void dispose() {
    name.dispose();
    email.dispose();
    code.dispose();
    phone.dispose();
    password.dispose();
    super.dispose();
  }

  Future<void> submit() async {
    if (busy || !form.currentState!.validate()) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      String? verificationToken;
      if (register) {
        final api = ref.read(apiProvider);
        if (await api.emailVerificationRequired()) {
          if (!emailSent) {
            await api.sendEmailCode(email.text.trim());
            if (mounted) setState(() => emailSent = true);
            return;
          }
          verificationToken = await api.verifyEmailCode(email.text.trim(), code.text.trim());
        }
      }
      await ref
          .read(sessionProvider.notifier)
          .login(
            phone.text.trim(),
            password.text,
            name: register ? name.text.trim() : null,
            email: register ? email.text.trim() : null,
            verificationToken: verificationToken,
          );
    } catch (e) {
      if (mounted) setState(() => error = friendlyError(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 430),
            child: AutofillGroup(
              child: Form(
                key: form,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Align(alignment:Alignment.centerRight,child:TextButton(onPressed:ref.read(hindiProvider.notifier).toggle,child:Text(ref.watch(hindiProvider)?'English':'हिन्दी'))),
                    const Align(
                      alignment: Alignment.centerLeft,
                      child: CircleAvatar(
                        radius: 28,
                        backgroundColor: forest,
                        foregroundColor: Colors.white,
                        child: Icon(Icons.favorite_border_rounded),
                      ),
                    ),
                    const SizedBox(height: 20),
                    Text(
                      'MediVault',
                      style: Theme.of(context).textTheme.headlineLarge
                          ?.copyWith(fontWeight: FontWeight.w700),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      register
                          ? (ref.watch(hindiProvider)?'अपना मरीज़ खाता बनाएँ।':'Create your patient account.')
                          : (ref.watch(hindiProvider)?'अपने हेल्थ वॉलेट में लॉगिन करें।':'Sign in to your health wallet.'),
                    ),
                    const SizedBox(height: 24),

                    if (register) ...[
                      TextFormField(
                        key: const Key('register-name'),
                        controller: name,
                        autofillHints: const [AutofillHints.name],
                        textCapitalization: TextCapitalization.words,
                        maxLength: 200,
                        decoration: const InputDecoration(
                          labelText: 'Full name',
                        ),
                        validator: (v) => v == null || v.trim().isEmpty
                            ? 'Enter your full name.'
                            : null,
                      ),
                      const SizedBox(height: 14),
                      TextFormField(
                        controller: email,
                        readOnly: emailSent,
                        keyboardType: TextInputType.emailAddress,
                        autofillHints: const [AutofillHints.email],
                        decoration: const InputDecoration(labelText: 'Email address'),
                        validator: (value) => value != null && value.isNotEmpty && value.contains('@') ? null : 'Enter your email address.',
                      ),
                      const SizedBox(height: 14),
                      if (emailSent) ...[
                        TextFormField(
                          controller: code,
                          keyboardType: TextInputType.number,
                          maxLength: 6,
                          decoration: const InputDecoration(labelText: 'Email verification code'),
                          validator: (value) => RegExp(r'^\d{6}$').hasMatch(value ?? '') ? null : 'Enter the six-digit code.',
                        ),
                        const SizedBox(height: 14),
                      ],
                    ],
                    TextFormField(
                      key: const Key('login-phone'),
                      controller: phone,
                      keyboardType: TextInputType.phone,
                      autofillHints: const [AutofillHints.telephoneNumber],
                      decoration: InputDecoration(
                        labelText: ref.watch(hindiProvider)?'मोबाइल नंबर':'Mobile number',
                      ),
                      validator: (value) =>
                          RegExp(r'^\+?[0-9]{10,15}$')
                              .hasMatch(value?.trim() ?? '')
                          ? null
                          : 'Enter your registered mobile number.',
                    ),
                    const SizedBox(height: 14),
                    TextFormField(
                      key: const Key('login-password'),
                      controller: password,
                      obscureText: hide,
                      autofillHints: [
                        register
                            ? AutofillHints.newPassword
                            : AutofillHints.password,
                      ],
                      maxLength: register ? 128 : null,
                      onFieldSubmitted: (_) => submit(),
                      decoration: InputDecoration(
                        labelText: ref.watch(hindiProvider)?'पासवर्ड':'Password',
                        suffixIcon: IconButton(
                          tooltip: hide ? 'Show password' : 'Hide password',
                          onPressed: () => setState(() => hide = !hide),
                          icon: Icon(
                            hide
                                ? Icons.visibility_outlined
                                : Icons.visibility_off_outlined,
                          ),
                        ),
                      ),
                      validator: (value) => value == null || value.isEmpty
                          ? 'Enter your password.'
                          : register &&
                                (value.length < 10 || value.length > 128)
                          ? 'Use 10 to 128 characters.'
                          : null,
                    ),
                    if (error != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 12),
                        child: Text(
                          error!,
                          style: TextStyle(
                            color: Theme.of(context).colorScheme.error,
                          ),
                        ),
                      ),
                    const SizedBox(height: 20),
                    FilledButton(
                      onPressed: busy ? null : submit,
                      child: Text(
                        register
                            ? (busy ? 'Please wait…' : (ref.watch(hindiProvider)?'खाता बनाएँ':'Create account'))
                            : (busy ? 'Signing in…' : (ref.watch(hindiProvider)?'लॉगिन':'Sign in')),
                      ),
                    ),
                    TextButton(
                      onPressed: busy
                          ? null
                          : () => setState(() {
                              register = !register;
                              emailSent = false;
                              code.clear();
                              error = null;
                              password.clear();
                            }),
                      child: Text(
                        register
                            ? (ref.watch(hindiProvider)?'लॉगिन पर वापस जाएँ':'Back to sign in')
                            : (ref.watch(hindiProvider)?'मरीज़ खाता बनाएँ':'Create a patient account'),
                      ),
                    ),
                    if (!register)
                      TextButton(
                        onPressed: () => context.push('/reset-password'),
                        child: const Text('Forgot password?'),
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

class WalletPage extends ConsumerStatefulWidget {
  const WalletPage({required this.patient, super.key});
  final Patient patient;
  @override
  ConsumerState<WalletPage> createState() => _WalletPageState();
}

class _WalletPageState extends ConsumerState<WalletPage> {
  int tab = 0;
  bool signingOut = false;
  late final Timer poll;
  late final AppLifecycleListener lifecycle;
  late final StreamSubscription<void> pushTaps;

  @override
  void initState() {
    super.initState();
    pushTaps = ref.read(pushProvider.notifier).taps.stream.listen((_) {
      if (!mounted || signingOut) return;
      refreshCare(ref);
      if (GoRouter.of(context).state.uri.path != '/notifications') {
        unawaited(notifications());
      }
    });
    lifecycle = AppLifecycleListener(onResume: () {
      refreshCare(ref);
      unawaited(ref.read(pushProvider.notifier).resume());
    });
    poll = Timer.periodic(const Duration(seconds: 15), (timer) {
      if (WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed || signingOut) return;
      ref.invalidate(inboxProvider(latest));
      ref.invalidate(inboxProvider((unread: true, before: null)));
      if (timer.tick.isEven) ref.invalidate(scheduleProvider);
    });
  }

  @override
  void dispose() {
    lifecycle.dispose();
    unawaited(pushTaps.cancel());
    poll.cancel();
    super.dispose();
  }

  Future<void> notifications() async {
    ref.invalidate(inboxProvider);
    final target = await context.push<Destination>('/notifications');
    if (!mounted || target == null) return;
    if(target==Destination.family){
      context.push('/household');
    }else if (target == Destination.appointments) {
      ref.invalidate(scheduleProvider);
      context.push('/appointments');
    } else {
      setState(() => tab = target == Destination.access ? 3 : target==Destination.medications?4:0);
      await refresh();
    }
  }

  Future<void> refresh() async {
    try {
      refreshCare(ref);
      ref.invalidate(walletProvider);
      await ref.read(walletProvider.future);
    } catch (_) {
      // The provider surfaces the error in the page.
    }
  }

  @override
  Widget build(BuildContext context) {
    final hi=ref.watch(hindiProvider);
    ref.watch(pushProvider.notifier);
    final state = ref.watch(walletProvider);
    return Scaffold(
      appBar: AppBar(
        titleSpacing: 12,
        title: const FittedBox(fit: BoxFit.scaleDown, child: Text('MediVault')),
        actions: [
          NotificationBell(open: notifications),
          IconButton(
            onPressed: () => context.push('/profile'),
            tooltip: 'Profile and access history',
            icon: const Icon(Icons.person_outline),
          ),
          IconButton(
            onPressed: refresh,
            tooltip: 'Refresh wallet',
            icon: const Icon(Icons.refresh),
          ),
          IconButton(
            tooltip: 'Sign out',
            onPressed: signingOut
                ? null
                : () async {
                    setState(() => signingOut = true);
                    try {
                      await ref.read(pushProvider.notifier).signOut();
                      if (context.mounted) await ref.read(sessionProvider.notifier).logout();
                    } catch (e) {
                      if (context.mounted) {
                        ScaffoldMessenger.of(context).showSnackBar(
                          SnackBar(content: Text(friendlyError(e))),
                        );
                      }
                    } finally {
                      if (mounted) setState(() => signingOut = false);
                    }
                  },
            icon: const Icon(Icons.logout),
          ),
        ],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: tab,
        onDestinationSelected: (value) => setState(() => tab = value),
        destinations: [
          NavigationDestination(
            icon: Icon(Icons.account_balance_wallet_outlined),
            label: hi?'वॉलेट':'Wallet',
          ),
          NavigationDestination(
            icon: Icon(Icons.folder_copy_outlined),
            label: hi?'रिपोर्ट':'Reports',
          ),
          NavigationDestination(
            icon: Icon(Icons.receipt_long_outlined),
            label: hi?'पर्चे':'Prescriptions',
          ),
          NavigationDestination(
            icon: Icon(Icons.shield_outlined),
            label: hi?'अनुमति':'Access',
          ),
          NavigationDestination(
            icon: Icon(Icons.medication_outlined),
            label: hi?'दवाइयाँ':'Medicines',
          ),
        ],
      ),
      floatingActionButton: tab == 1
          ? FloatingActionButton.extended(
              onPressed: () => context.push('/report'),
              icon: const Icon(Icons.upload_file),
              label: const Text('Add record'),
            )
          : tab == 4
          ? FloatingActionButton.extended(
              onPressed: () => showMedicationForm(context),
              icon: const Icon(Icons.add),
              label: const Text('Add medication'),
            )
          : null,
      body: state.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(
          child: ErrorCard(error: e, retry: refresh),
        ),
        data: (wallet) {
          final records = switch (tab) {
            1 => wallet.records.where((r) => r.isReport).toList(),
            2 => wallet.records.where((r) => r.isPrescription).toList(),
            _ => wallet.records,
          };
          return Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 720),
              child: RefreshIndicator(
                onRefresh: refresh,
                child: ListView(
                  physics: const AlwaysScrollableScrollPhysics(),
                  padding: const EdgeInsets.fromLTRB(16, 10, 16, 100),
                  children: [
                    if (tab == 0) ...[
                      _PatientCard(patient: widget.patient),
                      const VisitsCard(),
                      Wrap(spacing:6,children:[
                        TextButton.icon(onPressed:()=>context.push('/household'),icon:const Icon(Icons.family_restroom),label:Text(hi?'परिवार और आपातकालीन कार्ड':'Family & emergency')),
                        TextButton(onPressed:ref.read(hindiProvider.notifier).toggle,child:Text(hi?'English':'हिन्दी')),
                      ]),
                    ],
                    Padding(
                      padding: const EdgeInsets.only(top: 8, bottom: 14),
                      child: Text(
                        [
                          hi?'स्वास्थ्य इतिहास':'Medical history',
                          'Reports',
                          'Prescriptions',
                          hi?'डॉक्टर की अनुमति':'Doctor access',
                          hi?'दवाइयों का इतिहास':'Medication history',
                        ][tab],
                        style: Theme.of(context).textTheme.headlineSmall,
                      ),
                    ),
                    if (tab == 4)
                      ...medicationSections(wallet.medications)
                    else if (tab == 3) ...[
                      if (wallet.requests.isEmpty)
                        const Text('No access requests yet.'),
                      ...wallet.requests.map(
                        (request) => RequestCard(
                          key: ValueKey(request.id),
                          request: request,
                        ),
                      ),
                    ] else ...[
                      if (records.isEmpty)
                        const Text('Nothing in this list yet.'),
                      ...records.map(
                        (record) => Card(
                          child: ListTile(
                            leading: Icon(
                              record.isPrescription
                                  ? Icons.medication_outlined
                                  : Icons.description_outlined,
                              color: forest,
                            ),
                            title: Text(record.title),
                            subtitle: Text(
                              '${record.category} · ${record.date}\n${record.provider}',
                            ),
                            isThreeLine: true,
                            trailing: const Icon(Icons.chevron_right),
                            onTap: () => context.push('/record', extra: record),
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}

class _PatientCard extends StatelessWidget {
  const _PatientCard({required this.patient});
  final Patient patient;
  @override
  Widget build(BuildContext context) => Card(
    color: forest,
    child: Padding(
      padding: const EdgeInsets.all(20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            patient.name,
            style: Theme.of(context).textTheme.headlineSmall
                ?.copyWith(color: Colors.white),
          ),
          const SizedBox(height: 14),
          const Text(
            'MediVault Health ID',
            style: TextStyle(color: Color(0xFFD9EFE6)),
          ),
          Row(
            children: [
              Expanded(
                child: SelectableText(
                  patient.healthId,
                  style: const TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              IconButton(
                tooltip: 'Copy health ID',
                color: Colors.white,
                onPressed: () async {
                  await Clipboard.setData(
                    ClipboardData(text: patient.healthId),
                  );
                  if (context.mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(content: Text('Health ID copied')),
                    );
                  }
                },
                icon: const Icon(Icons.copy_outlined),
              ),
            ],
          ),
        ],
      ),
    ),
  );
}

class RequestCard extends ConsumerStatefulWidget {
  const RequestCard({required this.request, super.key});
  final AccessRequest request;
  @override
  ConsumerState<RequestCard> createState() => _RequestCardState();
}

class _RequestCardState extends ConsumerState<RequestCard> {
  bool busy = false;
  Future<void> decide(String status) async {
    final r = widget.request;
    final action = switch (status) {
      'Approved' => 'Approve',
      'Denied' => 'Reject',
      _ => 'Revoke',
    };
    final answer = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('$action access?'),
        content: Text(
          '${r.doctor} · ${r.clinic}\n${r.categories.join(', ')}\n${r.from} to ${r.until}\nExpires ${r.expiry}\n${r.treatment ? 'Includes treatment permission' : 'Read-only access'}',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text('Confirm ${action.toLowerCase()}'),
          ),
        ],
      ),
    );
    if (answer != true || !mounted) return;
    setState(() => busy = true);
    try {
      await ref.read(apiProvider).decide(r.id, status);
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
    final r = widget.request;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Chip(label: Text(r.status)),
            Text(r.doctor, style: Theme.of(context).textTheme.titleLarge),
            Text(r.clinic),
            const SizedBox(height: 10),
            Text(r.purpose),
            const SizedBox(height: 8),
            Text('Categories · ${r.categories.join(', ')}'),
            Text('Record dates · ${r.from} to ${r.until}'),
            Text('Expires · ${r.expiry}'),
            Text(
              r.treatment
                  ? 'Includes treatment permission'
                  : 'Read-only access',
            ),
            if (r.status == 'Pending' || r.status == 'Approved')
              Padding(
                padding: const EdgeInsets.only(top: 12),
                child: Wrap(
                  spacing: 8,
                  children: [
                    if (r.status == 'Pending') ...[
                      FilledButton(
                        onPressed: busy ? null : () => decide('Approved'),
                        child: const Text('Approve'),
                      ),
                      OutlinedButton(
                        onPressed: busy ? null : () => decide('Denied'),
                        child: const Text('Reject'),
                      ),
                    ] else
                      OutlinedButton(
                        onPressed: busy ? null : () => decide('Revoked'),
                        child: const Text('Revoke'),
                      ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}
