import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api.dart';

class ResetPasswordPage extends ConsumerStatefulWidget {
  const ResetPasswordPage({super.key});

  @override
  ConsumerState<ResetPasswordPage> createState() => _ResetPasswordPageState();
}

class _ResetPasswordPageState extends ConsumerState<ResetPasswordPage> {
  final email = TextEditingController();
  final code = TextEditingController();
  final password = TextEditingController();
  final confirm = TextEditingController();
  bool? enabled;
  bool sent = false;
  bool complete = false;
  bool busy = false;
  String? message;

  @override
  void initState() {
    super.initState();
    ref.read(apiProvider).emailVerificationRequired().then((value) {
      if (mounted) setState(() => enabled = value);
    }).catchError((Object error) {
      if (mounted) setState(() { enabled = false; message = friendlyError(error); });
    });
  }

  @override
  void dispose() {
    email.dispose();
    code.dispose();
    password.dispose();
    confirm.dispose();
    super.dispose();
  }

  Future<void> submit() async {
    if (busy) return;
    setState(() { busy = true; message = null; });
    try {
      final api = ref.read(apiProvider);
      if (!sent) {
        if (!email.text.contains('@')) throw StateError('Enter your email address.');
        await api.sendEmailCode(email.text.trim());
        if (mounted) setState(() { sent = true; message = 'Verification code sent. Check your email.'; });
      } else {
        if (!RegExp(r'^\d{6}$').hasMatch(code.text.trim())) throw StateError('Enter the six-digit code.');
        if (password.text.length < 10 || password.text.length > 128) throw StateError('Use 10 to 128 characters.');
        if (password.text != confirm.text) throw StateError('Passwords do not match.');
        final proof = await api.verifyEmailCode(email.text.trim(), code.text.trim());
        await api.resetPassword(email.text.trim(), proof, password.text);
        if (mounted) setState(() { complete = true; message = 'Password updated. Sign in again.'; });
      }
    } catch (error) {
      if (mounted) setState(() => message = friendlyError(error));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Reset password')),
        body: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 430),
            child: ListView(
              padding: const EdgeInsets.all(24),
              children: [
                const Text('Use the email address verified on your MediVault account.'),
                const SizedBox(height: 20),
                if (enabled == null) const Center(child: CircularProgressIndicator()),
                if (enabled == false) const Text('Email verification is unavailable on this server.'),
                if (enabled == true && !complete) ...[
                  TextField(
                    controller: email,
                    readOnly: sent,
                    keyboardType: TextInputType.emailAddress,
                    decoration: const InputDecoration(labelText: 'Email address'),
                  ),
                  if (sent) ...[
                    const SizedBox(height: 14),
                    TextField(
                      controller: code,
                      keyboardType: TextInputType.number,
                      maxLength: 6,
                      decoration: const InputDecoration(labelText: 'Six-digit code'),
                    ),
                    const SizedBox(height: 14),
                    TextField(
                      controller: password,
                      obscureText: true,
                      decoration: const InputDecoration(labelText: 'New password'),
                    ),
                    const SizedBox(height: 14),
                    TextField(
                      controller: confirm,
                      obscureText: true,
                      decoration: const InputDecoration(labelText: 'Confirm password'),
                    ),
                  ],
                  const SizedBox(height: 20),
                  FilledButton(
                    onPressed: busy ? null : submit,
                    child: Text(sent ? 'Update password' : 'Send verification code'),
                  ),
                ],
                if (message != null) Padding(
                  padding: const EdgeInsets.only(top: 16),
                  child: Text(message!),
                ),
                if (complete) TextButton(
                  onPressed: () => Navigator.pop(context),
                  child: const Text('Return to sign in'),
                ),
              ],
            ),
          ),
        ),
      );
}
