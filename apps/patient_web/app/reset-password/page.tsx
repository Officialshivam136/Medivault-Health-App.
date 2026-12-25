"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { api } from "../../lib/live-api";

export default function ResetPassword() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [complete, setComplete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    api("auth/email/config")
      .then((value) => setEnabled(value.required))
      .catch(() => setEnabled(false));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setMessage("");
    try {
      if (!sent) {
        const address = String(form.get("email") || "").trim().toLowerCase();
        await api("auth/email/start", { email: address });
        setEmail(address);
        setSent(true);
        setMessage("Verification code sent. Check your email.");
      } else {
        const password = String(form.get("new_password") || "");
        if (password !== String(form.get("confirm_password") || ""))
          throw Error("Passwords do not match.");
        const proof = await api("auth/email/verify", {
          email,
          code: String(form.get("code") || ""),
        });
        await api("auth/password/reset", {
          email,
          verification_token: proof.verification_token,
          new_password: password,
        });
        setComplete(true);
        setMessage("Password updated. Sign in with your new password.");
      }
    } catch (failure) {
      setMessage((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="reset-shell">
      <section className="panel profile">
        <div className="panelhead"><h1>Reset your password</h1></div>
        <p className="inside">Use the email address verified on your MediVault account.</p>
        {message && <p className="inside" role="status">{message}</p>}
        {enabled === null ? (
          <p className="inside">Checking email service…</p>
        ) : enabled === false ? (
          <p className="inside">Email verification is unavailable on this server.</p>
        ) : complete ? (
          <p className="inside"><Link href="/">Return to sign in</Link></p>
        ) : (
          <form onSubmit={submit}>
            {!sent ? (
              <label>Email address<input name="email" type="email" required autoComplete="email" /></label>
            ) : (
              <>
                <p>Code sent to {email}</p>
                <label>Six-digit code<input name="code" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" /></label>
                <label>New password<input name="new_password" required type="password" minLength={10} maxLength={128} autoComplete="new-password" /></label>
                <label>Confirm password<input name="confirm_password" required type="password" minLength={10} maxLength={128} autoComplete="new-password" /></label>
              </>
            )}
            <button className="primary" disabled={busy}>{sent ? "Update password" : "Send verification code"}</button>
            <Link className="textbtn" href="/">Back to sign in</Link>
          </form>
        )}
      </section>
    </main>
  );
}
