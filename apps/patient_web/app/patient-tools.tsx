"use client";
import { useEffect, useState, type FormEvent } from "react";
import { BellRing, BookOpen, ChevronRight, ShieldCheck, UsersRound } from "lucide-react";
import Image from "next/image";
import { api } from "../lib/live-api";
import { useLanguage } from "./language";
import type { PatientProfile } from "./patient-dashboard";
import "./patient-tools.css";

function useAction() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return { busy, run, error: error && <p role="alert">{error}</p> };
}

export function Summary({ id }: { id: string }) {
  const { t } = useLanguage();
  const { busy, error, run } = useAction();
  const [value, set] = useState<{ source: string; quotes: string[] }>();
  return (
    <div className="mv-summary">
      <button
        className="textbtn"
        disabled={busy}
        onClick={() =>
          value ? set(undefined) : run(async () => set(await api("records/" + id + "/summary", {})))
        }
      >
        <BookOpen size={16} />
        {busy
          ? t("Reading…", "पढ़ रहे हैं…")
          : value
            ? t("Hide highlights", "सार छिपाएँ")
            : t("Summarize report", "रिपोर्ट का सार देखें")}
      </button>
      {error}
      {value && (
        <aside>
          <b>
            {t("Report highlights", "रिपोर्ट का सार")} · {value.source}
          </b>
          <ul>
            {value.quotes.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ul>
          <small>
            {t(
              "Selected text can miss context or contain reading errors. Check the original with your clinician.",
              "चुने हुए अंश अधूरे या गलत हो सकते हैं। मूल रिपोर्ट अपने डॉक्टर के साथ जाँचें।",
            )}
          </small>
        </aside>
      )}
    </div>
  );
}

export function DoseTimes({
  id,
  times,
  refresh,
}: {
  id: string;
  times: string[];
  refresh: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const { busy, error, run } = useAction();
  const save = (next: string[]) =>
    run(async () => {
      await api("medications/" + id + "/reminders", { times: next });
      await refresh();
    });
  return (
    <details className="mv-dose">
      <summary>
        <BellRing size={15} /> {t("Daily reminders", "रोज़ के रिमाइंडर")} ·{" "}
        {times.length ? times.join(", ") + " IST" : t("Off", "बंद")}
      </summary>
      <p>
        {t(
          "Choose up to six times in IST. Moving this medicine to previous clears its reminders.",
          "भारतीय समय के अनुसार अधिकतम छह समय चुनें। दवा पिछली सूची में डालने से रिमाइंडर हट जाएँगे।",
        )}
      </p>
      <div className="btnrow">
        {times.map((time) => (
          <button
            className="secondary"
            key={time}
            disabled={busy}
            onClick={() => save(times.filter((v) => v !== time))}
          >
            {time} · {t("Remove", "हटाएँ")}
          </button>
        ))}
      </div>
      {times.length < 6 && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save([...times, String(new FormData(e.currentTarget).get("time"))]);
          }}
        >
          <label>
            {t("Reminder time", "रिमाइंडर का समय")}
            <input required type="time" name="time" />
          </label>
          <button className="primary" disabled={busy}>
            {t("Add reminder", "रिमाइंडर जोड़ें")}
          </button>
        </form>
      )}
      {error}
    </details>
  );
}

type Member = {
  id: string;
  status: string;
  name?: string;
  relationship: string;
  incoming: boolean;
  expires_at?: string;
};
type Entry = { kind: string; title: string; note: string; date: string };
export function Family() {
  const { t } = useLanguage();
  const { busy, error, run } = useAction();
  const [members, set] = useState<Member[]>(),
    [mode, choose] = useState("dependent"),
    [selected, select] = useState<Member>(),
    [rows, show] = useState<Entry[]>([]);
  const [issue, fail] = useState("");
  const reload = async () => set(await api("family"));
  useEffect(() => {
    let active = true;
    api("family")
      .then((data) => {
        if (active) set(data);
      })
      .catch((e) => fail(e.message));
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!selected || selected.status !== "Approved") return;
    const close = () => {
      select(undefined);
      show([]);
    };
    function blur() {
      if (document.hidden) close();
    }
    const timeout = setTimeout(close, 60000);
    document.addEventListener("visibilitychange", blur);
    return () => {
      clearTimeout(timeout);
      document.removeEventListener("visibilitychange", blur);
    };
  }, [selected]);
  const view = async (m: Member) => {
    select(undefined);
    show([]);
    const data = await api("family/" + m.id + "/records");
    show(data);
    select(m);
  };
  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    void run(async () => {
      await api("family", { ...body, type: mode, ...(mode === "dependent" ? { guardian: true } : {}) });
      form.reset();
      await reload();
    });
  }
  function decision(m: Member, action: string) {
    if (
      action === "close" &&
      !confirm(
        t(
          "Close this profile or connection? Access ends immediately.",
          "यह प्रोफ़ाइल या कनेक्शन बंद करें? अनुमति तुरंत समाप्त होगी।",
        ),
      )
    )
      return;
    void run(async () => {
      await api("family/" + m.id + "/decision", { action });
      select(undefined);
      show([]);
      await reload();
    });
  }
  return (
    <div className="mv-grid">
      <section className="panel mv-box">
        <h2>
          <UsersRound />
          {t("Add family", "परिवार जोड़ें")}
        </h2>
        <div className="mv-segment">
          {["dependent", "request"].map((value) => (
            <button key={value} aria-pressed={mode === value} onClick={() => choose(value)}>
              {value === "dependent" ? t("Dependent", "आश्रित") : t("Adult account", "वयस्क खाता")}
            </button>
          ))}
        </div>
        <form key={mode} onSubmit={add}>
          {mode === "dependent" ? (
            <>
              <p>
                {t(
                  "Keep a private journal for someone in your care. It stays separate from your own records.",
                  "अपने आश्रित की जानकारी अपने रिकॉर्ड से अलग रखें।",
                )}
              </p>
              <label>
                {t("Dependent name", "आश्रित का नाम")}
                <input required name="name" maxLength={100} />
              </label>
              <label className="check">
                <input type="checkbox" required />
                {t("I am authorized to manage this profile.", "मुझे यह प्रोफ़ाइल सँभालने की अनुमति है।")}
              </label>
            </>
          ) : (
            <>
              <p>
                {t(
                  "The account holder must approve before you can view anything. Requests expire in seven days.",
                  "कुछ भी देखने से पहले खाताधारक की अनुमति ज़रूरी है। अनुरोध सात दिन बाद समाप्त होगा।",
                )}
              </p>
              <label>
                {t("Family member’s Health ID", "परिजन की हेल्थ आईडी")}
                <input required name="health_id" placeholder="MV-…" maxLength={100} />
              </label>
            </>
          )}
          <label>
            {t("Relationship", "रिश्ता")}
            <input required name="relationship" maxLength={60} />
          </label>
          <button className="primary" disabled={busy}>
            {mode === "dependent"
              ? t("Create profile", "प्रोफ़ाइल बनाएँ")
              : t("Request family access", "पारिवारिक अनुमति माँगें")}
          </button>
        </form>
      </section>
      <section className="panel mv-box">
        <h2>{t("Family profiles", "परिवार की प्रोफ़ाइल")}</h2>
        {error || issue}
        {members?.length === 0 && (
          <p>{t("Your profiles and requests will appear here.", "आपके परिवार और अनुरोध यहाँ दिखेंगे।")}</p>
        )}
        {members?.map((m) => (
          <article key={m.id}>
            <strong>
              {m.name || m.relationship} · {m.status}
            </strong>
            <p>
              {m.name && m.relationship}
              {m.expires_at && " · " + new Date(m.expires_at).toLocaleDateString("en-IN")}
            </p>
            {m.incoming && (
              <p>
                {t(
                  "Approval shares all current and future record titles, categories, dates and current medicine details for 30 days. Files and notes stay private.",
                  "अनुमति देने पर 30 दिनों तक सभी वर्तमान व नए रिकॉर्ड के शीर्षक, श्रेणियाँ, तारीखें और वर्तमान दवाइयों की जानकारी दिखेगी। फ़ाइलें व नोट निजी रहेंगे।",
                )}
              </p>
            )}
            <div className="btnrow">
              {m.incoming && m.status === "Pending" && (
                <button className="primary" disabled={busy} onClick={() => decision(m, "approve")}>
                  {t("Approve for 30 days", "30 दिनों की अनुमति दें")}
                </button>
              )}
              {!m.incoming && ["Managed", "Approved"].includes(m.status) && (
                <button className="primary" disabled={busy} onClick={() => run(() => view(m))}>
                  {t("Open profile", "प्रोफ़ाइल खोलें")} <ChevronRight size={15} />
                </button>
              )}
              <button className="secondary" disabled={busy} onClick={() => decision(m, "close")}>
                {m.incoming && m.status === "Pending"
                  ? t("Decline", "अस्वीकार करें")
                  : m.status === "Approved"
                    ? t("Revoke access", "अनुमति हटाएँ")
                    : t("Close", "बंद करें")}
              </button>
            </div>
          </article>
        ))}
        {selected && (
          <article key={selected.id}>
            <h2>{selected.name}</h2>
            {selected.status === "Managed" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = e.currentTarget;
                  void run(async () => {
                    await api("family/" + selected.id + "/records", Object.fromEntries(new FormData(f)));
                    f.reset();
                    await view(selected);
                  });
                }}
              >
                <label>
                  {t("Type", "प्रकार")}
                  <select name="kind">
                    <option value="Report">{t("Report", "रिपोर्ट")}</option>
                    <option value="Medication">{t("Medication", "दवाई")}</option>
                    <option value="Visit">{t("Visit", "मुलाकात")}</option>
                  </select>
                </label>
                <label>
                  {t("Entry title", "शीर्षक")}
                  <input name="title" required maxLength={160} />
                </label>
                <label>
                  {t("Entry date", "तारीख")}
                  <input type="date" required name="date" />
                </label>
                <label>
                  {t("Details", "विवरण")}
                  <textarea name="note" maxLength={2000} />
                </label>
                <button disabled={busy} className="primary">
                  {t("Save entry", "सहेजें")}
                </button>
              </form>
            )}
            {rows.length === 0 && <p>{t("No entries yet.", "अभी कोई प्रविष्टि नहीं है।")}</p>}
            {rows.map((v, i) => (
              <div className="mv-entry" key={i}>
                <strong>{v.title}</strong>
                <p>
                  {v.date} · {v.kind}
                </p>
                {v.note}
              </div>
            ))}
            <button
              className="textbtn"
              onClick={() => {
                select(undefined);
                show([]);
              }}
            >
              {t("Hide entries", "जानकारी छिपाएँ")}
            </button>
          </article>
        )}
      </section>
    </div>
  );
}

type Card = {
  expires_at?: string;
  views?: number;
  url?: string;
  qr?: string;
  snapshot?: {
    name?: string;
    blood_group?: string;
    contact?: string;
    allergies?: PatientProfile["allergies"];
  };
};
export function CardView({ card }: { card: Card }) {
  const { t } = useLanguage(),
    s = card.snapshot;
  return (
    <>
      {s?.name && <h2>{s.name}</h2>}
      {s?.contact && (
        <p>
          <b>{t("Contact", "संपर्क")}</b> · {s.contact}
        </p>
      )}
      {s?.blood_group && (
        <p>
          <b>{t("Blood group", "रक्त समूह")}</b> · {s.blood_group}
        </p>
      )}
      {s?.allergies && (
        <>
          <h3>{t("Allergies", "एलर्जी")}</h3>
          {s.allergies.map((v, i) => (
            <p key={i}>
              {v.name} · {v.severity} {v.reaction}
            </p>
          ))}
        </>
      )}
      {card.expires_at && (
        <small>
          {t("Expires", "समाप्ति")} · {new Date(card.expires_at).toLocaleString("en-IN")}
        </small>
      )}
    </>
  );
}
export function Emergency({ profile }: { profile: PatientProfile }) {
  const { t } = useLanguage();
  const [card, set] = useState<Card>(),
    [issue, fail] = useState("");
  const { busy, error, run } = useAction();
  useEffect(() => {
    let active = true;
    api("emergency")
      .then((c) => {
        if (active) set(c);
      })
      .catch((e) => fail(e.message));
    return () => {
      active = false;
    };
  }, []);
  return (
    <div className="mv-grid">
      <section className="panel mv-box">
        <h2>
          <ShieldCheck />
          {t("Emergency QR card", "आपातकालीन QR कार्ड")}
        </h2>
        <p>
          {t(
            "Choose details to share. Creating a new card disables any previous code. Profile edits require a new card.",
            "साझा की जाने वाली जानकारी चुनें। नया कार्ड बनाने पर पुराना कोड बंद हो जाएगा। बदलाव के बाद नया कार्ड बनाएँ।",
          )}
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void run(async () => {
              const c = await api("emergency", {
                name: f.has("name"),
                blood_group: f.has("blood"),
                allergies: f.has("allergy"),
                days: Number(f.get("days")),
                contact: f.get("contact"),
                consent: f.has("consent"),
              });
              set({ ...(await api("emergency")), ...c });
            });
          }}
        >
          <label className="check">
            <input type="checkbox" name="name" />
            {profile.name}
          </label>
          {profile.blood_group && (
            <label className="check">
              <input type="checkbox" name="blood" />
              {t("Blood group", "रक्त समूह")} · {profile.blood_group}
            </label>
          )}
          {!!profile.allergies.length && (
            <label className="check">
              <input type="checkbox" name="allergy" />
              {t("Allergies and reactions", "एलर्जी और प्रतिक्रियाएँ")} ·{" "}
              {profile.allergies.map((v) => v.name).join(", ")}
            </label>
          )}
          <label>
            {t("Emergency contact (optional)", "आपातकालीन संपर्क (वैकल्पिक)")}
            <input name="contact" maxLength={100} />
          </label>
          <label>
            {t("Expires in", "वैधता")}
            <select name="days">
              {[1, 7, 30].map((n) => (
                <option key={n} value={n}>
                  {n} {t(n === 1 ? "day" : "days", "दिन")}
                </option>
              ))}
            </select>
          </label>
          <label className="check">
            <input type="checkbox" name="consent" required />
            {t(
              "Anyone with this code can see the selected details without signing in.",
              "कोड वाला कोई भी व्यक्ति बिना लॉगिन चुनी गई जानकारी देख सकता है।",
            )}
          </label>
          <button className="primary" disabled={busy || !card}>
            {t("Generate QR card", "QR कार्ड बनाएँ")}
          </button>
        </form>
        {error || issue}
      </section>
      <section className="panel mv-box">
        <h2>{t("Shared details", "साझा जानकारी")}</h2>
        {card?.expires_at ? (
          <>
            <CardView card={card} />
            <p>
              {t("Views", "बार देखा गया")} · {card.views}
            </p>
            {card.qr && (
              <>
                <Image unoptimized src={card.qr} width={250} height={250} alt="Emergency QR code" />
                <p>
                  {t(
                    "Save this code now. It is only shown once.",
                    "कोड अभी सहेजें। यह केवल एक बार दिखाया जाएगा।",
                  )}
                </p>
                {card.url?.startsWith("http://localhost") && (
                  <p>
                    {t(
                      "Local preview only. This link opens on the development computer.",
                      "यह लिंक केवल डेवलपमेंट कंप्यूटर पर खुलेगा।",
                    )}
                  </p>
                )}
                <div className="btnrow">
                  <a className="secondary" download="medivault-card.png" href={card.qr}>
                    {t("Save QR", "QR सहेजें")}
                  </a>
                  <a className="textbtn" href={card.url} target="_blank" rel="noreferrer">
                    {t("Preview card", "कार्ड देखें")}
                  </a>
                </div>
              </>
            )}
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api("emergency/revoke", {});
                  set({});
                })
              }
            >
              {t("Revoke card", "कार्ड बंद करें")}
            </button>
          </>
        ) : (
          <p>
            {t(
              "No active card. Only the details you select will appear here.",
              "कोई सक्रिय कार्ड नहीं। केवल चुनी हुई जानकारी यहाँ दिखेगी।",
            )}
          </p>
        )}
      </section>
    </div>
  );
}
