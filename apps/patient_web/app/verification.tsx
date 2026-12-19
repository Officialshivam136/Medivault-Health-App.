"use client";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useHydrated } from "../lib/use-hydrated";
import { api } from "../lib/live-api";
type Application = {
  id: string;
  name: string;
  phone: string;
  specialization: string;
  council: string;
  registration_number: string;
  clinic: string;
  filename: string;
  status: string;
  review_note: string;
  submitted_at: string;
};
const fields = [
  ["Specialization", "specialization"],
  ["Registration council", "council"],
  ["Registration number", "registration_number"],
  ["Clinic or organization", "clinic"],
];
export function DoctorForm({
  resubmit = false,
  done,
}: {
  resubmit?: boolean;
  done: () => void;
}) {
  const hydrated = useHydrated();
  const [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [notice, setNotice] = useState(""),
    [showPassword, setShowPassword] = useState(false),
    [emailRequired, setEmailRequired] = useState(false),
    [emailSent, setEmailSent] = useState(false);
  useEffect(() => {
    if (!resubmit) api("auth/email/config").then((config) => setEmailRequired(config.required)).catch(() => {});
  }, [resubmit]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    wait(true);
    fail("");
    setNotice("");
    try {
      if (!resubmit && f.get("password") !== f.get("confirm_password"))
        throw Error("Passwords do not match.");
      let verificationToken: string | undefined;
      if (!resubmit && emailRequired) {
        if (!emailSent) {
          await api("auth/email/start", { email: f.get("email") });
          setEmailSent(true);
          setNotice("Verification code sent. Check your email.");
          return;
        }
        const result = await api("auth/email/verify", { email: f.get("email"), code: f.get("code") });
        verificationToken = result.verification_token;
      }
      const file = f.get("document") as File;
      if (!file.size || file.size > 2097152)
        throw Error("Choose a document up to 2 MiB.");
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = () => reject(Error("Could not read document"));
        reader.readAsDataURL(file);
      });
      const application = {
        ...Object.fromEntries(fields.map(([, k]) => [k, f.get(k)])),
        document: { filename: file.name, base64 },
      };
      await api(
        resubmit ? "doctors/application" : "auth/register-doctor",
        resubmit
          ? application
          : {
              name: f.get("name"),
              phone: f.get("phone"),
              password: f.get("password"),
              email: emailRequired ? f.get("email") : undefined,
              verification_token: verificationToken,
              application,
            },
      );
      done();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="panel profile">
      <form method="post" onSubmit={submit}>
        {!resubmit && (
          <>
            <label>
              Full name
              <input name="name" required />
            </label>
            {emailRequired && (
              <label>
                Email address
                <input type="email" name="email" autoComplete="email" required maxLength={254} readOnly={emailSent} />
              </label>
            )}
            <label>
              Mobile number
              <input
                type="tel"
                name="phone"
                autoComplete="tel"
                required
                pattern="[+]?[0-9]{10,15}"
              />
            </label>
            <label>
              Password
              <input
                type={showPassword ? "text" : "password"}
                name="password"
                autoComplete="new-password"
                minLength={10}
                maxLength={128}
                required
              />
            </label>
            <label className="auth-show-password">
              <input type="checkbox" checked={showPassword} onChange={(e) => setShowPassword(e.target.checked)} />
              Show password
            </label>
            <label>
              Confirm password
              <input type={showPassword ? "text" : "password"} name="confirm_password" autoComplete="new-password" minLength={10} maxLength={128} required />
            </label>
            {emailSent && (
              <label>
                Email verification code
                <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
              </label>
            )}
          </>
        )}
        {fields.map(([l, k]) => (
          <label key={k}>
            {l}
            <input name={k} required maxLength={200} />
          </label>
        ))}
        <label>
          Professional registration document
          <input
            type="file"
            name="document"
            accept="application/pdf,image/png,image/jpeg"
            required
          />
          <small>PDF, JPEG or PNG · Up to 2 MiB</small>
        </label>
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <button className="primary" disabled={busy || !hydrated}>
          {emailRequired && !emailSent ? "Send verification code" : "Submit for review"}
        </button>
      </form>
    </section>
  );
}
export function ApplicationStatus({
  refresh,
}: {
  refresh: () => Promise<void>;
}) {
  const [a, set] = useState<Application>(),
    [error, fail] = useState("");
  async function load() {
    try {
      set(await api("doctors/application"));
      await refresh();
    } catch (e) {
      fail((e as Error).message);
    }
  }
  useEffect(() => {
    api("doctors/application")
      .then(set)
      .catch((e) => fail(e.message));
  }, []);
  return (
    <>
      <section className="panel">
        <div className="panelhead">
          <h2>Registration status</h2>
          <button className="textbtn" onClick={load}>
            Refresh status
          </button>
        </div>
        <div className="detail">
          {error && <p role="alert">{error}</p>}
          {a && (
            <>
              <span className="chip teal">{a.status}</span>
              <p>
                {a.council} · {a.registration_number}
              </p>
              <p>
                {a.status === "Pending"
                  ? "An administrator will review your professional registration."
                  : a.review_note}
              </p>
            </>
          )}
        </div>
      </section>
      {a?.status === "Rejected" && <DoctorForm resubmit done={load} />}
    </>
  );
}
export function ReviewQueue() {
  const [rows, set] = useState<Application[]>([]),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  async function load() {
    set(await api("admin/doctor-applications"));
  }
  useEffect(() => {
    api("admin/doctor-applications")
      .then(set)
      .catch((e) => fail(e.message));
  }, []);
  async function decide(e: FormEvent<HTMLFormElement>, id: string) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    wait(true);
    fail("");
    try {
      await api(
        "admin/doctor-applications/" + id + "/decision",
        Object.fromEntries(f),
      );
      await load();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="panel">
      <div className="panelhead">
        <h2>Doctor verification queue</h2>
        <button
          className="textbtn"
          onClick={() => load().catch((e) => fail(e.message))}
        >
          Refresh queue
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!rows.length && <p className="inside">No applications.</p>}
      {rows.map((a) => (
        <details className="grant" key={a.id}>
          <summary>
            <strong>{a.name}</strong> · {a.status}
          </summary>
          <p>
            {a.specialization} · {a.clinic} · {a.phone}
          </p>
          <p>
            {a.council} · {a.registration_number}
          </p>
          <a
            className="textbtn"
            href={"/api/v1/admin/doctor-applications/" + a.id + "/document"}
            download
          >
            Download {a.filename}
          </a>
          {a.status === "Pending" ? (
            <form onSubmit={(e) => decide(e, a.id)}>
              <label>
                Verification finding
                <textarea
                  required
                  maxLength={1000}
                  name="note"
                  placeholder="Record the source checked and finding. Shared with the applicant."
                />
              </label>
              <label>
                Decision
                <select
                  aria-label="Decision"
                  name="status"
                  required
                  defaultValue=""
                >
                  <option disabled value="">
                    Select decision
                  </option>
                  <option>Approved</option>
                  <option>Rejected</option>
                </select>
              </label>
              <button className="primary" disabled={busy}>
                Save decision
              </button>
            </form>
          ) : (
            <p>{a.review_note}</p>
          )}
        </details>
      ))}
    </section>
  );
}

