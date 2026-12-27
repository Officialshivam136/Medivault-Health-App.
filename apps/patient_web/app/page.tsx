"use client";
import "./appointments.css";
import { PrivacySettings, DeletionRequests } from "./privacy";
import { UsersRound, QrCode } from "lucide-react";
import { DoseTimes, Emergency, Family, Summary } from "./patient-tools";
import { useLanguage,hindiSections,hindiDescriptions } from "./language";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  Activity,
  CalendarDays,
  FolderClosed,
  ShieldCheck,
  LogOut,
  Plus,
  IdCard,
  LayoutGrid,
  Pill,
  Settings2,
} from "lucide-react";
import Link from "next/link";
import type { HealthRecord, Grant } from "@medivault/health-domain/model";
type Med = {
  id: string;
  name: string;
  strength: string;
  frequency: string;
  start_date: string;
  active: boolean;
  reminder_times?: string[];
  source: string;
};
import {
  ClinicalSummary,
  ConsultationForm,
  type ClinicalDetails,
} from "./consultation";
import { RecordVersions } from "./record-versions";
type LiveRecord = HealthRecord & { clinical?: ClinicalDetails; revision: number; can_amend?: boolean };
type Account = {
  name: string;
  health_id: string;
  verified: boolean;
  role: string;
};
type RequestRow = Grant & {
  allow_treatment: boolean;
  from_date: string;
  patient: string;
  organization_city?: string;
};
type AccessEvent = {
  id: string;
  event: string;
  at: string;
  actor: string;
  actor_role: "patient" | "doctor";
  purpose: string;
  categories: string[];
  clinic: string | null;
};
const categories = [
  "Lab report",
  "Consultation",
  "Prescription",
  "Imaging",
  "Discharge summary",
  "Diagnosis",
  "Surgery",
];
import { useHydrated } from "../lib/use-hydrated";
import { api } from "../lib/live-api";
import { ClinicBilling } from "./billing";
import { AuditSummary } from "./audit-summary";
import { ConditionList, ConditionManager, type Condition } from "./conditions";
import { SubscriptionManagement } from "./subscriptions";
import { ClinicManagement } from "./organizations";
import { ApplicationStatus, ReviewQueue } from "./verification";
import {
  PatientOverview,
  PatientProfileForm,
  RecordFilters,
  patientSections,
  patientTitles,
  patientDescriptions,
  type PatientProfile,
  type Allergy,
} from "./patient-dashboard";
import { Appointments, VisitPreview } from "./appointments";
import { NotificationCentre } from "./notification-centre";
const patientIcons = [LayoutGrid, FolderClosed, Pill, CalendarDays, ShieldCheck, Settings2];
export default function Live() {
  const hydrated = useHydrated();
  const {hi,t,toggle}=useLanguage();
  const [me, user] = useState<Account | null>(null),
    [register, signup] = useState(false),
    [showPassword, setShowPassword] = useState(false),
    [emailRequired, setEmailRequired] = useState(false),
    [emailSent, setEmailSent] = useState(false),
    [section, tab] = useState("Overview"),
    [profile, setProfile] = useState<PatientProfile | null>(null),
    [query, setQuery] = useState(""),
    [category, setCategory] = useState(""),
    [meds, setMeds] = useState<Med[]>([]),
    [conditions, setConditions] = useState<Condition[]>([]),
    [sharedConditions, setSharedConditions] = useState<Condition[]>([]),
    [sharedMeds, setSharedMeds] = useState<Med[]>([]),
    [records, setRecords] = useState<LiveRecord[]>([]),
    [memberships, setMemberships] = useState<
      {
        id: string;
        organization_id: string;
        name: string;
        city: string;
        can_manage_billing: boolean;
      }[]
    >([]),
    [grants, setGrants] = useState<RequestRow[]>([]),
    [accessEvents, setAccessEvents] = useState<AccessEvent[]>([]),
    [accessCursor, setAccessCursor] = useState<string | null>(null),
    [form, show] = useState(false),
    [message, msg] = useState(""),
    [busy, wait] = useState(false),
    [selected, select] = useState(""),
    [shared, view] = useState<LiveRecord[]>([]);
  const [sharedAllergies, setSharedAllergies] = useState<Allergy[]>([]);
  const [sharedVersion, reloadShared] = useState(0);
  const [noticeVersion, updateNotices] = useState(0);
  const [scheduleVersion, refreshSchedule] = useState(0);
  const [accessTarget, setAccessTarget] = useState<{ health: string; membership: string | null }>();
  async function refresh() {
    const a = await api("me");
    if (a.role === "admin" || (a.role === "doctor" && !a.verified)) {
      user(a);
      return;
    }
    const [r, g, m, affiliations, details, history, conditionRows] = await Promise.all([
      a.role === "patient" ? api("records") : [],
      api("consents"),
      a.role === "patient" ? api("medications") : [],
      a.role === "doctor" ? api("organizations/memberships") : [],
      a.role === "patient" ? api("patients/me/profile") : null,
      a.role === "patient" ? api("patients/me/access-history") : null,
      a.role === "patient" ? api("conditions") : [],
    ]);
    user(a);
    setRecords(r);
    setMeds(m);
    setConditions(conditionRows);
    setGrants(g);
    setMemberships(affiliations);
    setProfile(details);
    setAccessEvents(history?.events ?? []);
    setAccessCursor(history?.next_cursor ?? null);
    if (a.role === "doctor")
      tab((s) => (s === "Billing" || s === "Appointments" ? s : "Sharing"));
  }
  useEffect(() => {
    api("auth/email/config").then((config) => setEmailRequired(config.required)).catch(() => {});
    Promise.resolve()
      .then(refresh)
      .catch((e) => {
        if (!String(e.message).includes("Unauthorized"))
          msg("Could not reach the API.");
      });
  }, []);

  function go(s: string) {
    if (s !== "Sharing") select("");
    setAccessTarget(undefined);
    tab(s);
    show(false);
    msg("");
  }
  const pending = grants.filter((g) => g.status === "Pending");
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const filtered = records.filter(
    (r) =>
      (!category || r.category === category) &&
      (!normalizedQuery ||
        [r.title, r.provider, r.note, r.category].some((value) =>
          value?.toLocaleLowerCase().includes(normalizedQuery),
        )),
  );
  const billingClinics = memberships.filter((m) => m.can_manage_billing);
  const showSharedMeds = grants.some(
    (g) => g.id === selected && g.categories.includes("Medication"),
  );
  const showSharedAllergies = grants.some(
    (g) => g.id === selected && g.categories.includes("Allergy"),
  );
  const showSharedConditions = grants.some(
    (g) => g.id === selected && g.categories.includes("Condition"),
  );
  useEffect(() => {
    if (!selected) return;
    let active = true;
    const verify = () =>
      Promise.all([
        api("consents/" + selected + "/records"),
        showSharedMeds ? api("consents/" + selected + "/medications") : [],
        showSharedAllergies ? api("consents/" + selected + "/allergies") : [],
        showSharedConditions ? api("consents/" + selected + "/conditions") : [],
      ])
        .then((r) => {
          if (active) {
            view(r[0]);
            setSharedMeds(r[1]);
            setSharedAllergies(r[2]);
            setSharedConditions(r[3]);
          }
        })
        .catch(() => {
          if (active) {
            view([]);
            setSharedAllergies([]);
            setSharedConditions([]);
            select("");
            msg("Access is no longer available.");
          }
        });
    verify();
    const t = setInterval(() => {
      api("consents/" + selected + "/access-status").catch(() => {
        if (active) {
          view([]);
          setSharedMeds([]);
          setSharedAllergies([]);
          setSharedConditions([]);
          select("");
          msg("Access is no longer available.");
        }
      });
    }, 5000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [selected, sharedVersion, showSharedMeds, showSharedAllergies, showSharedConditions]);
  async function run(fn: () => Promise<void>) {
    wait(true);
    msg("");
    try {
      await fn();
    } catch (e) {
      msg((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      b = Object.fromEntries(f);
    run(async () => {
      if (!me) {
        if (register && b.password !== b.confirm_password)
          throw Error("Passwords do not match.");
        delete b.confirm_password;
        if (register && emailRequired) {
          if (!emailSent) {
            await api("auth/email/start", { email: b.email });
            setEmailSent(true);
            msg("Verification code sent. Check your email.");
            return;
          }
          const verified = await api("auth/email/verify", { email: b.email, code: b.code });
          b.verification_token = verified.verification_token;
          delete b.code;
        }
        await api(register ? "auth/register" : "auth/login", b);
      }
      else if (section === "Medications")
        await api("medications", { ...b, active: b.active === "true" });
      else if (section === "Records") {
        const file = f.get("upload") as File;
        delete b.upload;
        if (file?.size) {
          if (file.size > 2097152) throw Error("Choose a file up to 2 MiB.");
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(",")[1]);
            reader.onerror = () => reject(Error("Could not read file"));
            reader.readAsDataURL(file);
          });
          await api("records", {
            ...b,
            attachment: { filename: file.name, base64 },
          });
        } else await api("records", b);
      } else
        await api("consents", {
          ...b,
          membership_id: b.membership_id || undefined,
          allow_treatment: f.has("allow_treatment"),
          categories: f.getAll("categories"),
        });
      await refresh();
      show(false);
    });
  }
  const medicationList = (rows: Med[], editable: boolean) =>
    rows.length ? (
      rows.map((m) => (
        <article className="grant" key={m.id}>
          <strong>
            {m.name} · {m.strength}
          </strong>
          <p>
            {m.frequency} · Started {m.start_date} ·{" "}
            {m.active ? "Current" : "Previous"} · {m.source}
          </p>
          {editable && m.active && <DoseTimes id={m.id} times={m.reminder_times||[]} refresh={refresh} />}
          {editable && (
            <button
              disabled={busy}
              className="secondary"
              onClick={() =>
                run(async () => {
                  await api("medications/" + m.id + "/status", {
                    active: !m.active,
                  });
                  await refresh();
                })
              }
            >
              Mark as {m.active ? "previous" : "current"}
            </button>
          )}
        </article>
      ))
    ) : (
      <p className="inside">No medications to display.</p>
    );
  const listing = (rows: LiveRecord[]) =>
    rows.length ? (
      rows.map((r) => (
        <details className="grant" key={r.id}>
          <summary>
            <strong>{r.title}</strong> · {r.date}
            {r.revision > 1 && <span className="revision-badge">Corrected · v{r.revision}</span>}
          </summary>
          <p>
            {r.category} · {r.provider} · {r.source}
          </p>
          <p>{r.note}</p>
          {me?.role==="patient"&&["Lab report","Imaging","Discharge summary"].includes(r.category)&&<Summary id={r.id}/>}
          {r.clinical && <ClinicalSummary value={r.clinical} />}
          {r.clinical && (
            <RecordVersions
              key={r.id + ":" + r.revision}
              record={{ ...r, clinical: r.clinical }}
              grant={selected}
              refresh={() => reloadShared((version) => version + 1)}
            />
          )}
          {r.filename && (
            <a
              className="textbtn"
              download={r.filename}
              href={
                "/api/v1/" +
                (selected ? "consents/" + selected + "/" : "") +
                "records/" +
                r.id +
                "/document"
              }
            >
              Download {r.filename}
            </a>
          )}
        </details>
      ))
    ) : (
      <p className="inside">No records to display.</p>
    );
  return (
    <>
      <header>
        <div className="headerinner">
          <span className="logo">
            <span className="logomark">
              <Activity />
            </span>
            MediVault
          </span>
          {me?.role === "patient" && (
            <nav aria-label="Patient navigation" className="patient-navigation">
              {patientSections.map((s, index) => {
                const Icon = patientIcons[index];
                return (
                  <button
                    type="button"
                    aria-current={section === s ? "page" : undefined}
                    className={section === s ? "sel" : ""}
                    key={s}
                    onClick={() => go(s)}
                  >
                    <Icon size={16} />
                    {hi ? hindiSections[s] : s === "Appointments" ? <><span className="long-visit-label">Appointments</span><span className="short-visit-label">Visits</span></> : s}
                    {s === "Sharing" && pending.length > 0 && (
                      <small aria-hidden="true">{pending.length}</small>
                    )}
                  </button>
                );
              })}
            </nav>
          )}
          {me && (me.role === "patient" || (me.role === "doctor" && me.verified)) && (
            <NotificationCentre patient={me.role === "patient"} version={noticeVersion}
              navigate={(s) => {
                go(s);
                if (s === "Appointments") refreshSchedule(v => v + 1);
                void run(refresh);
              }} />
          )}
          {me ? (
            <button
              className="textbtn"
              onClick={() =>
                run(async () => {
                  await api("auth/logout", {});
                  location.reload();
                })
              }
            >
              <LogOut size={15} />
              {t("Sign out","लॉग आउट")}
            </button>
          ) : (
            <Link className="textbtn" href="/demo">
              Explore sample wallet
            </Link>
          )}
        </div>
      </header>
      <main lang={hi?"hi":"en"}>
        {(!me||me.role==="patient")&&<button className="mv-lang" onClick={toggle}>{t("हिन्दी","English")}</button>}
        <div className="crumb">
          {me
            ? me.role === "patient"
              ? t("Patient workspace","मरीज़ का खाता")
              : me.role === "admin"
                ? "Administration"
                : "Clinician workspace"
            : t("Patient & clinician access","मरीज़ व डॉक्टर लॉगिन")}
        </div>
        <div className="titlebar">
          <div>
            <h1>
              {me
                ? me.role === "admin"
                  ? "Professional verification"
                  : me.role === "doctor" && !me.verified
                    ? "Doctor application"
                    : me.role === "patient"
                      ? hi ? hindiSections[section] : patientTitles[section]
                      : section === "Appointments" ? "Appointments" : "Health workspace"
                : register
                  ? t("Create your patient account","मरीज़ खाता बनाएँ")
                  : t("Welcome to MediVault","MediVault में आपका स्वागत है")}
            </h1>
            <p>
              {me
                ? me.role === "admin"
                  ? "Review clinician registration details and supporting documents."
                  : me.role === "doctor" && !me.verified
                    ? "Track your professional registration review."
                    : me.role === "patient"
                      ? hi ? hindiDescriptions[section] : patientDescriptions[section]
                      : "Manage medical records and care permissions."
                : t("Your medical history, in one place.","आपका स्वास्थ्य इतिहास एक जगह।")}
            </p>
          </div>
          {me?.role === "patient" && section === "Overview" && (
            <button className="textbtn" onClick={() => { updateNotices(n => n + 1); void run(refresh); }}>
              {t("Refresh dashboard","ताज़ा करें")}
            </button>
          )}
        </div>
        {message && (
          <p className="inside" role="alert">
            {message}
          </p>
        )}
        {!me ? (
          <div className="herogrid authgrid" data-mode={register ? "register" : "login"}>
            <section className="panel profile">
              <div className="panelhead">
                <h2>{register ? t("Patient registration","मरीज़ पंजीकरण") : t("Sign in","लॉगिन")}</h2>
              </div>
              <form method="post" onSubmit={submit}>
                {register && (
                  <label>
                    {t("Full name","पूरा नाम")}
                    <input name="name" required maxLength={200} />
                  </label>
                )}
                {register && emailRequired && (
                  <label>
                    {t("Email address","ईमेल पता")}
                    <input name="email" type="email" autoComplete="email" required maxLength={254} readOnly={emailSent} />
                  </label>
                )}
                <label>
                  {t("Mobile number","मोबाइल नंबर")}
                  <input
                    name="phone"
                    type="tel"
                    autoComplete="tel"
                    pattern="[+]?[0-9]{10,15}"
                    required
                  />
                </label>
                <label>
                  {t("Password","पासवर्ड")}
                  <input
                    name="password"
                    type={showPassword ? "text" : "password"}
                    minLength={10}
                    maxLength={128}
                    autoComplete={
                      register ? "new-password" : "current-password"
                    }
                    required
                  />
                </label>
                <label className="auth-show-password">
                  <input type="checkbox" checked={showPassword} onChange={(e) => setShowPassword(e.target.checked)} />
                  {t("Show password","पासवर्ड दिखाएँ")}
                </label>
                {register && (
                  <label>
                    {t("Confirm password","पासवर्ड दोहराएँ")}
                    <input name="confirm_password" type={showPassword ? "text" : "password"} autoComplete="new-password" minLength={10} maxLength={128} required />
                  </label>
                )}
                {register && emailSent && (
                  <label>
                    {t("Email verification code","ईमेल सत्यापन कोड")}
                    <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
                  </label>
                )}
                {!register && (
                  <details>
                    <summary>Administrator sign-in</summary>
                    <label>
                      Authenticator code
                      <input
                        name="code"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                      />
                    </label>
                  </details>
                )}
                <button disabled={busy || !hydrated} className="primary">
                  {register ? emailRequired && !emailSent ? t("Send verification code","कोड भेजें") : t("Create account","खाता बनाएँ") : t("Sign in","लॉगिन")}
                </button>
                <button
                  type="button"
                  className="textbtn"
                  onClick={() => {
                    signup(!register);
                    setEmailSent(false);
                    msg("");
                  }}
                >
                  {register
                    ? t("Already registered? Sign in","पहले से खाता है? लॉगिन करें")
                    : t("New patient? Create an account","नए मरीज़? खाता बनाएँ")}
                </button>
                <Link className="textbtn" href="/apply">
                  {t("Apply as a doctor","डॉक्टर के रूप में आवेदन करें")}
                </Link>
                {!register && (
                  <Link className="textbtn" href="/reset-password">
                    {t("Forgot password?","पासवर्ड भूल गए?")}
                  </Link>
                )}
              </form>
            </section>
            <section className="welcome">
              <div className="welcomeinner">
                <span className="auth-emblem"><ShieldCheck size={28} /></span>
                <p className="auth-eyebrow">Your health, in your hands</p>
                <h2>{register ? "A home for your health history." : "Your health vault."}</h2>
                <p>{register ? "Create your wallet and decide who can see your records." : "Your records, medications and care permissions in one place."}</p>
                <div className="auth-preview" aria-hidden="true">
                  <span className="auth-preview-line" />
                  <span className="auth-preview-line short" />
                  <div className="auth-preview-cards"><span>Medical records</span><span>Care access</span></div>
                </div>
              </div>
            </section>
          </div>
        ) : me.role === "admin" ? (
          <>
            <ClinicManagement />
            <SubscriptionManagement />
            <ReviewQueue />
            <DeletionRequests />
            <AuditSummary />
          </>
        ) : me.role === "doctor" && !me.verified ? (
          <ApplicationStatus refresh={refresh} />
        ) : (
          <>
            {me.role === "doctor" && section !== "Appointments" && (
              <div className="herogrid">
                <section className="welcome">
                  <div className="welcomeinner">
                    <h2>Hello, {me.name.split(" ")[0]}.</h2>
                    <p>Welcome back to your health workspace.</p>
                  </div>
                </section>
                <section className="idcard">
                  <div className="idtop">
                    <span>
                      <IdCard size={16} />{" "}
                      CLINICIAN WORKSPACE
                    </span>
                  </div>
                  <div style={{ overflowWrap: "anywhere" }}>
                    {me.name}
                  </div>
                </section>
              </div>
            )}
            {me.role === "patient" && section === "Overview" && (
              <>
                <div className="overview-actions">
                  <div className="mv-tools">
                    <button className="secondary" onClick={()=>go("Family")}><UsersRound size={16}/>{t("Family","परिवार")}</button>
                    <button className="secondary" onClick={()=>go("Emergency")}><QrCode size={16}/>{t("Emergency QR","आपातकालीन QR")}</button>
                  </div>
                  <button className="secondary" onClick={() => go("Appointments")}>
                    <CalendarDays size={16} /> {t("Book a visit","अपॉइंटमेंट लें")}
                  </button>
                  <button
                    className="primary"
                    onClick={() => {
                      go("Records");
                      show(true);
                    }}
                  >
                    <Plus size={16} /> {t("Add record","रिकॉर्ड जोड़ें")}
                  </button>
                </div>
                <VisitPreview key={noticeVersion} open={() => go("Appointments")} />
                <PatientOverview
                  name={me.name}
                  id={me.health_id}
                  recordCount={records.length}
                  medications={meds.filter((m) => m.active)}
                  pending={pending}
                  allergyCount={profile?.allergies.length ?? 0}
                  records={listing(records.slice(0, 4))}
                  go={go}
                />
              </>
            )}
            {me.role==="patient" && section==="Family" && <Family/>}
            {me.role==="patient" && section==="Emergency" && profile && <Emergency profile={profile}/>}
            {me.role === "patient" && section === "Profile" && profile && (
              <>
                <PatientProfileForm
                  profile={profile}
                  save={async (changes) => {
                    const updated = await api("patients/me/profile", changes);
                    setProfile(updated);
                    user((current) =>
                      current ? { ...current, name: updated.name } : current,
                    );
                  }}
                />
                <ConditionManager
                  rows={conditions}
                  add={async (body) => {
                    await api("conditions", body);
                    await refresh();
                  }}
                  changeStatus={async (row) => {
                    await api("conditions/" + row.id + "/status", {
                      status: row.status === "Active" ? "Resolved" : "Active",
                      ...(row.status === "Active"
                        ? { resolved_date: new Date().toISOString().slice(0, 10) }
                        : {}),
                    });
                    await refresh();
                  }}
                />
                <PrivacySettings />
              </>
            )}
            {(me.role === "doctor" ||
              ["Records", "Medications"].includes(section)) && (
              <div className="sectionlabel">
                <div className="btnrow">
                  {(me.role === "patient"
                    ? []
                    : billingClinics.length
                      ? ["Sharing", "Appointments", "Billing"]
                      : ["Sharing", "Appointments"]
                  ).map((s) => (
                    <button
                      key={s}
                      className={section === s ? "primary" : "secondary"}
                      onClick={() => {
                        go(s);
                      }}
                    >
                      {s === "Appointments" ? (
                        <CalendarDays size={16} />
                      ) : (
                        <ShieldCheck size={16} />
                      )}{" "}
                      {s}
                    </button>
                  ))}
                </div>
                {section !== "Billing" && section !== "Appointments" &&
                  (section !== "Sharing" || me.role === "doctor") && (
                    <button className="textbtn" onClick={() => { setAccessTarget(undefined); show(!form); }}>
                      <Plus size={15} />
                      {form
                        ? "Close form"
                        : section === "Records"
                          ? "Add record"
                          : section === "Medications"
                            ? "Add medication"
                            : "Request access"}
                    </button>
                  )}
              </div>
            )}
            {form && (
              <section className="panel profile clinicform">
                <form onSubmit={submit}>
                  {section === "Records" ? (
                    <>
                      <label>
                        Record title
                        <input required name="title" />
                      </label>
                      <label>
                        Category
                        <select name="category">
                          {categories.map((c) => (
                            <option key={c}>{c}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Provider
                        <input name="provider" required />
                      </label>
                      <label>
                        Record date
                        <input type="date" name="date" required />
                      </label>
                      <label>
                        Notes
                        <textarea name="note" />
                      </label>
                      <label>
                        Report or prescription file (optional, up to 2 MiB)
                        <input
                          name="upload"
                          type="file"
                          accept="application/pdf,image/png,image/jpeg"
                        />
                      </label>
                    </>
                  ) : section === "Medications" ? (
                    <>
                      {[
                        ["Medicine name", "name"],
                        ["Strength", "strength"],
                        ["Frequency", "frequency"],
                      ].map(([l, k]) => (
                        <label key={k}>
                          {l}
                          <input required name={k} />
                        </label>
                      ))}
                      <label>
                        Start date
                        <input required name="start_date" type="date" />
                      </label>
                      <label>
                        Medication status
                        <select required defaultValue="" name="active">
                          <option disabled value="">
                            Select status
                          </option>
                          <option value="true">Current</option>
                          <option value="false">Previous</option>
                        </select>
                      </label>
                    </>
                  ) : (
                    <>
                      <label>
                        Patient health ID
                        <input name="health_id" required defaultValue={accessTarget?.health} />
                      </label>
                      <label>
                        Clinical purpose
                        <input name="purpose" required />
                      </label>
                      <label>
                        Clinic affiliation
                        <select
                          aria-label="Clinic affiliation"
                          name="membership_id"
                          defaultValue={accessTarget?.membership || ""}
                        >
                          <option value="">Individual practice</option>
                          {memberships.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} · {m.city}
                            </option>
                          ))}
                        </select>
                      </label>
                      <fieldset>
                        <legend>Record categories</legend>
                        {[...categories, "Medication", "Allergy", "Condition"].map((c) => (
                          <label className="check" key={c}>
                            <input
                              type="checkbox"
                              name="categories"
                              value={c}
                            />
                            {c}
                          </label>
                        ))}
                      </fieldset>
                      <p className="hint">
                        Patient-reported allergies are shared only if Allergy is selected.
                        They are not limited by the record date range.
                        Patient-reported conditions are shared only if Condition is
                        selected and their onset falls within the requested dates.
                      </p>
                      <label className="check">
                        <input type="checkbox" name="allow_treatment" />
                        Request permission to record consultations and issue
                        prescriptions within selected categories
                      </label>
                      {["from", "until", "expiry"].map((k) => (
                        <label key={k}>
                          {k === "from"
                            ? "Records from"
                            : k === "until"
                              ? "Records through"
                              : "Access expires"}
                          <input name={k} type="date" required />
                        </label>
                      ))}
                    </>
                  )}
                  <button disabled={busy} className="primary">
                    {section === "Records"
                      ? "Save record"
                      : section === "Medications"
                        ? "Save medication"
                        : "Send request"}
                  </button>
                </form>
              </section>
            )}
            {section === "Overview" ||
            ["Profile","Family","Emergency"].includes(section) ? null : section === "Appointments" ? (
              <Appointments key={scheduleVersion} doctor={me.role === "doctor"} memberships={memberships}
                changed={() => updateNotices(n => n + 1)}
                requestAccess={(health, membership) => {
                  go("Sharing");
                  setAccessTarget({ health, membership });
                  show(true);
                }}
              />
            ) : section === "Billing" &&
              billingClinics.length ? (
              <ClinicBilling clinics={billingClinics} />
            ) : (
              <section className="panel">
                <div className="panelhead">
                  <h2>
                    {section === "Records"
                      ? "Medical records"
                      : section === "Medications"
                        ? "Medications"
                        : "Doctor access requests"}
                  </h2>
                  <button className="textbtn" onClick={() => run(refresh)}>
                    Refresh
                  </button>
                </div>
                {section === "Records" ? (
                  <>
                    <RecordFilters
                      query={query}
                      category={category}
                      setQuery={setQuery}
                      setCategory={setCategory}
                      categories={categories}
                      count={filtered.length}
                    />
                    {filtered.length ? (
                      listing(filtered)
                    ) : (
                      <p className="inside">
                        {query.trim() || category
                          ? "No matching records."
                          : "No records to display."}
                      </p>
                    )}
                  </>
                ) : section === "Medications" ? (
                  medicationList(meds, true)
                ) : grants.length ? (
                  grants.map((g) => (
                    <article className="grant" key={g.id}>
                      <span className="chip teal">{g.status}</span>
                      <h3>{me.role === "patient" ? g.doctor : g.patient}</h3>
                      <p>
                        {g.organization_city
                          ? g.clinic + " · " + g.organization_city
                          : "Individual practice"}{" "}
                        · {g.purpose}
                      </p>
                      <p>
                        {g.categories.join(", ")} · {g.from_date} through{" "}
                        {g.until} · Access expires {g.expiry}
                      </p>
                      <p>
                        {g.allow_treatment
                          ? "Requested permission to record consultations" +
                            (g.categories.includes("Prescription")
                              ? " and issue prescriptions"
                              : "")
                          : "Read-only access"}
                      </p>
                      <div className="btnrow">
                        {me.role === "patient"
                          ? (g.status === "Pending"
                              ? ["Approved", "Denied"]
                              : g.status === "Approved"
                                ? ["Revoked"]
                                : []
                            ).map((s) => (
                              <button
                                disabled={busy}
                                className="secondary"
                                key={s}
                                onClick={() =>
                                  run(async () => {
                                    await api(
                                      "consents/" + g.id + "/decision",
                                      {
                                        status: s,
                                      },
                                    );
                                    await refresh();
                                  })
                                }
                              >
                                {s === "Approved"
                                  ? "Approve"
                                  : s === "Denied"
                                    ? "Reject"
                                    : "Revoke"}
                              </button>
                            ))
                          : g.status === "Approved" && (
                              <button
                                className="secondary"
                                onClick={() => {
                                  view([]);
                                  setSharedMeds([]);
                                  setSharedAllergies([]);
                                  setSharedConditions([]);
                                  select(selected === g.id ? "" : g.id);
                                }}
                              >
                                {selected === g.id
                                  ? "Close records"
                                  : "View authorized records"}
                              </button>
                            )}
                      </div>
                      {me.role === "doctor" &&
                        g.status === "Approved" &&
                        g.allow_treatment && (
                          <ConsultationForm
                            from={g.from_date}
                            until={g.until}
                            canPrescribe={g.categories.includes("Prescription")}
                            save={async (body) => {
                              await api(
                                "consents/" + g.id + "/consultations",
                                body,
                              );
                              if (selected === g.id) reloadShared((version) => version + 1);
                              await refresh();
                            }}
                          />
                        )}
                      {selected === g.id && (
                        <>
                          {listing(shared)}
                          {showSharedMeds && medicationList(sharedMeds, false)}
                          {showSharedAllergies && (
                            <div className="detail">
                              <h3>Patient-reported allergies</h3>
                              {sharedAllergies.length ? (
                                sharedAllergies.map((allergy, index) => (
                                  <p key={index}>
                                    <strong>{allergy.name}</strong> · {allergy.severity}
                                    {allergy.reaction ? " · " + allergy.reaction : ""}
                                  </p>
                                ))
                              ) : (
                                <p>No allergies recorded.</p>
                              )}
                            </div>
                          )}
                          {showSharedConditions && (
                            <div className="detail">
                              <h3>Patient-reported conditions</h3>
                              <ConditionList rows={sharedConditions} />
                            </div>
                          )}
                        </>
                      )}
                    </article>
                  ))
                ) : (
                  <p className="inside">No access requests yet.</p>
                )}
                {me.role === "patient" && section === "Sharing" && (
                  <div className="access-history">
                    <div className="panelhead">
                      <h2>Data access history</h2>
                    </div>
                    {accessEvents.length ? (
                      <>
                        {accessEvents.map((entry) => (
                          <article className="grant" key={entry.id}>
                            <strong>
                              {entry.actor_role === "patient" ? "You" : entry.actor}
                              {" · "}{entry.event}
                            </strong>
                            <p>
                              {entry.clinic ? entry.clinic + " · " : ""}
                              {entry.purpose} · {entry.categories.join(", ")}
                            </p>
                            <small>{new Date(entry.at).toLocaleString("en-IN")}</small>
                          </article>
                        ))}
                        {accessCursor && (
                          <button
                            className="secondary"
                            onClick={() =>
                              run(async () => {
                                const page = await api(
                                  "patients/me/access-history?before=" + accessCursor,
                                );
                                setAccessEvents((current) => [...current, ...page.events]);
                                setAccessCursor(page.next_cursor);
                              })
                            }
                          >
                            Load earlier activity
                          </button>
                        )}
                      </>
                    ) : (
                      <p className="inside">No data access recorded yet.</p>
                    )}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </main>
    </>
  );
}
