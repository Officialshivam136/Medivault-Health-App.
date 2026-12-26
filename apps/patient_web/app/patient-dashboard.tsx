"use client";

import {useLanguage} from "./language";
import { useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowRight,
  Copy,
  FolderClosed,
  HeartPulse,
  IdCard,
  Pill,
  Search,
  ShieldCheck,
  Sun,
  UsersRound,
} from "lucide-react";

export type Allergy = {
  name: string;
  reaction: string;
  severity: "Unknown" | "Mild" | "Moderate" | "Severe";
};
export type PatientProfile = {
  name: string;
  phone: string;
  birth_date: string | null;
  blood_group: string | null;
  allergies: Allergy[];
};
export type ProfileChanges = Omit<PatientProfile, "phone">;
export const patientSections = [
  "Overview",
  "Records",
  "Medications",
  "Appointments",
  "Sharing",
  "Profile",
] as const;
export const patientTitles: Record<string, string> = {
  Family:"Family profiles", Emergency:"Emergency card",
  Overview: "Health overview",
  Records: "Medical records",
  Medications: "Medications",
  Appointments: "Appointments",
  Sharing: "Sharing & consent",
  Profile: "Profile & settings",
};
export const patientDescriptions: Record<string, string> = {
  Family:"Manage dependent journals and family access requests.", Emergency:"Choose what to share in an emergency.",
  Overview: "Your health information, all in one place.",
  Records: "Find reports, prescriptions, and visits in your health history.",
  Medications: "Track the medicines you take and those you took previously.",
  Appointments: "Book a visit and keep track of follow-ups.",
  Sharing: "Manage clinician access to your health information.",
  Profile: "Manage your personal details and patient-reported allergies.",
};

export function PatientOverview({
  name,
  id,
  recordCount,
  medications,
  pending,
  allergyCount,
  records,
  go,
}: {
  name: string;
  id: string;
  recordCount: number;
  medications: {
    id: string;
    name: string;
    strength: string;
    frequency: string;
  }[];
  pending: { id: string; doctor: string; purpose: string; expiry: string }[];
  allergyCount: number;
  records: ReactNode;
  go: (s: string) => void;
}) {
  const {hi,t}=useLanguage();
  const [copy, setCopy] = useState("");
  const cards = [
    {
      label: t("Medical records","मेडिकल रिकॉर्ड"),
      count: recordCount,
      icon: FolderClosed,
      color: "teal",
      tab: "Records",
    },
    {
      label: t("Active medications","वर्तमान दवाइयाँ"),
      count: medications.length,
      icon: Pill,
      color: "blue",
      tab: "Medications",
    },
    {
      label: t("Pending requests","लंबित अनुरोध"),
      count: pending.length,
      icon: UsersRound,
      color: "amber",
      tab: "Sharing",
    },
    {
      label: t("Recorded allergies","दर्ज एलर्जी"),
      count: allergyCount,
      icon: HeartPulse,
      color: "rose",
      tab: "Profile",
    },
  ];
  return (
    <>
      <div className="herogrid">
        <section className="welcome">
          <div className="welcomeinner">
            <div className="date">
              <Sun size={15} />
              {new Intl.DateTimeFormat(hi?"hi-IN":"en-IN", { dateStyle: "full" }).format(
                new Date(),
              )}
            </div>
            <h2>{t("Hello","नमस्ते")}, {name.split(" ")[0]}.</h2>
            <p>{t("Welcome back to your health workspace.","अपने स्वास्थ्य खाते में फिर से स्वागत है।")}</p>
          </div>
        </section>
        <section className="idcard patient-idcard">
          <div className="idtop">
            <span>
              <ShieldCheck size={15} /> MEDIVAULT HEALTH ID
            </span>
            <IdCard size={22} />
          </div>
          <div className="idnum">{id}</div>
          <footer className="idbottom">
            <span>{name}</span>
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(id);
                  setCopy("Copied");
                } catch {
                  setCopy("Could not copy");
                }
              }}
            >
              <Copy size={13} />
              {copy || t("Copy ID","आईडी कॉपी करें")}
            </button>
          </footer>
        </section>
      </div>
      <div className="sectionlabel">
        <h2>{t("Health snapshot","स्वास्थ्य की झलक")}</h2>
      </div>
      <div className="stats">
        {cards.map(({ label, count, icon: Icon, color, tab }) => (
          <button className="stat" key={tab} onClick={() => go(tab)}>
            <span className="statTop">
              <span className={"iconbox " + color}>
                <Icon size={20} />
              </span>
              <ArrowRight size={14} />
            </span>
            <b>{count}</b>
            <strong>{label}</strong>
          </button>
        ))}
      </div>
      <div className="lower">
        <section className="panel">
          <div className="panelhead">
            <h2>{t("Recent records","हाल के रिकॉर्ड")}</h2>
            <button className="textbtn" onClick={() => go("Records")}>
              {t("View all records","सभी रिकॉर्ड")} <ArrowRight size={14} />
            </button>
          </div>
          {records}
        </section>
        <div className="rightcol">
          <section className="panel">
            <div className="panelhead">
              <h2>{t("Pending access requests","डॉक्टर के लंबित अनुरोध")}</h2>
              {pending.length > 0 && (
                <button className="textbtn" onClick={() => go("Sharing")}>
                  {t("Review requests","अनुरोध देखें")} <ArrowRight size={14} />
                </button>
              )}
            </div>
            {pending.length ? (
              pending.slice(0, 3).map((request) => (
                <article className="grant dashboard-request" key={request.id}>
                  <strong>{request.doctor}</strong>
                  <p>{request.purpose}</p>
                  <small>Expires {request.expiry}</small>
                </article>
              ))
            ) : (
              <p className="inside">{t("No requests awaiting review.","कोई अनुरोध लंबित नहीं है।")}</p>
            )}
          </section>
          <section className="panel">
            <div className="panelhead">
              <h2>{t("Current medications","वर्तमान दवाइयाँ")}</h2>
              <button className="textbtn" onClick={() => go("Medications")}>
                {t("View medications","दवाइयाँ देखें")} <ArrowRight size={14} />
              </button>
            </div>
            {medications.length ? (
              medications.slice(0, 3).map((m) => (
                <div className="dashboard-med" key={m.id}>
                  <Pill size={17} />
                  <div>
                    <strong>
                      {m.name} · {m.strength}
                    </strong>
                    <small>{m.frequency}</small>
                  </div>
                </div>
              ))
            ) : (
              <p className="inside">{t("No current medications.","कोई वर्तमान दवाई नहीं।")}</p>
            )}
          </section>
        </div>
      </div>
    </>
  );
}

export function RecordFilters({
  query,
  category,
  categories,
  setQuery,
  setCategory,
  count,
}: {
  query: string;
  category: string;
  categories: string[];
  setQuery: (s: string) => void;
  setCategory: (s: string) => void;
  count: number;
}) {
  return (
    <>
      <div className="toolbar live-record-filters">
        <label className="search">
          <Search size={18} />
          <input
            type="search"
            aria-label="Search records"
            placeholder="Search records or providers"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <select
          aria-label="Filter record category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        {(query || category) && (
          <button
            className="textbtn"
            onClick={() => {
              setQuery("");
              setCategory("");
            }}
          >
            Clear filters
          </button>
        )}
      </div>
      <p className="inside filter-results" aria-live="polite">
        {count} {count === 1 ? "record" : "records"}
      </p>
    </>
  );
}

export function PatientProfileForm({
  profile,
  save,
}: {
  profile: PatientProfile;
  save: (changes: ProfileChanges) => Promise<void>;
}) {
  const [allergies, setAllergies] = useState(() =>
    profile.allergies.map((allergy, index) => ({
      ...allergy,
      id: String(index),
    })),
  );
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [failed, setFailed] = useState(false);
  function update(id: string, part: Partial<Allergy>) {
    setAllergies((rows) =>
      rows.map((row) => (row.id === id ? { ...row, ...part } : row)),
    );
    setMessage("");
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      await save({
        name: String(data.get("name")).trim(),
        birth_date: String(data.get("birth_date") || "") || null,
        blood_group: String(data.get("blood_group") || "") || null,
        allergies: allergies.map(({ name, reaction, severity }) => ({
          name: name.trim(),
          reaction: reaction.trim(),
          severity,
        })),
      });
      setMessage("Profile saved.");
    } catch (e) {
      setFailed(true);
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel profile patient-settings">
      <div className="panelhead">
        <h2>Personal profile</h2>
      </div>
      <form method="post" onSubmit={submit}>
        <label>
          Full name
          <input
            name="name"
            required
            maxLength={200}
            defaultValue={profile.name}
          />
        </label>
        <label>
          Mobile number
          <input value={profile.phone} readOnly />
        </label>
        <div className="formgrid">
          <label>
            Date of birth
            <input
              type="date"
              name="birth_date"
              defaultValue={profile.birth_date ?? ""}
              max={new Date().toISOString().slice(0, 10)}
            />
          </label>
          <label>
            Blood group
            <select name="blood_group" defaultValue={profile.blood_group ?? ""}>
              <option value="">Not set</option>
              {["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map(
                (value) => (
                  <option key={value}>{value}</option>
                ),
              )}
            </select>
          </label>
        </div>
        <div className="settings-allergies">
          <h3>Allergies</h3>
          <p>Record any allergies you want to keep in your wallet.</p>
          {allergies.length === 0 && <p>No allergies recorded.</p>}
          {allergies.map((allergy, index) => (
            <fieldset
              key={allergy.id}
              disabled={busy}
              className="allergy-fields"
            >
              <legend>Allergy {index + 1}</legend>
              <label>
                Allergen
                <input
                  required
                  maxLength={120}
                  value={allergy.name}
                  onChange={(e) => update(allergy.id, { name: e.target.value })}
                />
              </label>
              <label>
                Reaction
                <input
                  maxLength={240}
                  value={allergy.reaction}
                  onChange={(e) =>
                    update(allergy.id, { reaction: e.target.value })
                  }
                />
              </label>
              <label>
                Severity
                <select
                  value={allergy.severity}
                  onChange={(e) =>
                    update(allergy.id, {
                      severity: e.target.value as Allergy["severity"],
                    })
                  }
                >
                  {["Unknown", "Mild", "Moderate", "Severe"].map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <button
                className="textbtn"
                type="button"
                onClick={() => {
                  setAllergies((rows) =>
                    rows.filter((row) => row.id !== allergy.id),
                  );
                  setMessage("");
                }}
              >
                Remove allergy {index + 1}
              </button>
            </fieldset>
          ))}
          <button
            type="button"
            className="secondary"
            disabled={busy || allergies.length >= 40}
            onClick={() => {
              setAllergies((rows) => [
                ...rows,
                {
                  id: crypto.randomUUID(),
                  name: "",
                  reaction: "",
                  severity: "Unknown",
                },
              ]);
              setMessage("");
            }}
          >
            Add allergy
          </button>
        </div>
        <button className="primary" disabled={busy}>
          {busy ? "Saving…" : "Save profile"}
        </button>
        {message && <p role={failed ? "alert" : "status"}>{message}</p>}
      </form>
    </section>
  );
}
