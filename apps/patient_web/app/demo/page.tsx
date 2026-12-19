"use client";
import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  FlaskConical,
  FolderClosed,
  HeartPulse,
  IdCard,
  LayoutGrid,
  Pill,
  Plus,
  Search,
  Share2,
  Shield,
  ShieldCheck,
  Stethoscope,
  Sun,
  UsersRound,
  X,
  ScanLine,
  Settings2,
  Eye,
  EyeOff,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { readWallet, writeWallet } from "../../lib/demo-wallet";
import seed from "@medivault/health-domain/seed";
import type {
  Wallet,
  HealthRecord,
  Category,
  Medication,
} from "@medivault/health-domain/model";
import { consentStatus } from "@medivault/health-domain/consent";

const pages = ["Overview", "Records", "Medications", "Sharing"] as const;
type Page = (typeof pages)[number] | "Profile";
const navIcons = [LayoutGrid, FolderClosed, Pill, Share2];
const categories: Category[] = [
  "Lab report",
  "Consultation",
  "Prescription",
  "Imaging",
  "Discharge summary",
  "Diagnosis",
  "Surgery",
];
const icons: Record<string, [LucideIcon, string]> = {
  "Lab report": [FlaskConical, "teal"],
  Consultation: [Stethoscope, "blue"],
  Prescription: [Pill, "amber"],
  Imaging: [ScanLine, "violet"],
};
const fmt = (d: string) =>
  new Date(d + "T12:00:00").toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
const today = () => new Date().toLocaleDateString("en-CA");
function Badge({ icon: Icon, color }: { icon: LucideIcon; color: string }) {
  return (
    <span className={"iconbox " + color}>
      <Icon size={20} strokeWidth={1.8} />
    </span>
  );
}
function Logo() {
  return (
    <span className="logo">
      <span className="logomark">
        <Activity size={24} strokeWidth={2.4} />
      </span>
      MediVault
    </span>
  );
}
function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="modalhead">
        <h2>{title}</h2>
        <button className="plain" onClick={close} aria-label="Close">
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export default function Home() {
  const [data, setData] = useState<Wallet>(seed as Wallet),
    [ready, loaded] = useState(false),
    [page, setPage] = useState<Page>("Overview"),
    [modal, setModal] = useState(""),
    [menu, setMenu] = useState(false),
    [toast, setToast] = useState(""),
    [query, setQuery] = useState(""),
    [filter, setFilter] = useState("All records"),
    [hidden, setHidden] = useState(false),
    [selected, select] = useState<HealthRecord>(),
    [med, setMed] = useState<Medication>(),
    [fileError, setFileError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let mounted = true;
    readWallet()
      .then((value) => {
        if (mounted) setData(value);
      })
      .catch(() => {
        if (mounted) setToast("Saved demo data could not be opened.");
      })
      .finally(() => {
        if (mounted) loaded(true);
      });
    const sync = () => {
      const route = location.hash.slice(1);
      setPage(
        ([...pages, "Profile"].find(
          (p) => p.toLowerCase() === route,
        ) as Page) || "Overview",
      );
      setMenu(false);
      setModal("");
    };
    const refresh = () =>
      readWallet()
        .then((value) => {
          if (mounted) setData(value);
        })
        .catch(() => setToast("Could not refresh saved data."));
    sync();
    window.addEventListener("storage", refresh);
    window.addEventListener("hashchange", sync);
    return () => {
      mounted = false;
      window.removeEventListener("storage", refresh);
      window.removeEventListener("hashchange", sync);
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 3200);
    return () => clearTimeout(t);
  }, [toast]);
  const save = (next: Wallet) => {
    try {
      writeWallet(next);
      setData(next);
      return true;
    } catch {
      setToast("Device storage is full. Try a smaller attachment.");
      return false;
    }
  };
  const go = (p: Page) => {
    window.history.pushState(null, "", "#" + p.toLowerCase());
    setPage(p);
    setModal("");
    setMenu(false);
  };
  const open = (s: string) => {
    setFileError("");
    setModal(s);
    setMenu(false);
  };
  const close = () => setModal("");
  const pending = data.grants.filter(
      (g) => consentStatus(g, today()) === "Pending",
    ).length,
    active = data.medications.filter((m) => m.active),
    profile = data.profile,
    initials = profile.name
      .split(" ")
      .map((s) => s[0])
      .slice(0, 2)
      .join("")
      .toUpperCase();
  const records = [...data.records].sort((a, b) =>
    b.date.localeCompare(a.date),
  );
  const shown = records.filter(
    (r) =>
      (filter === "All records" || r.category === filter) &&
      (r.title + " " + r.provider).toLowerCase().includes(query.toLowerCase()),
  );
  const showRecord = (r: HealthRecord) => {
    select(r);
    open("record");
  };
  async function addRecord(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const file = f.get("file") as File;
    let attachment: string | undefined;
    setFileError("");
    setBusy(true);
    try {
      if (file?.size) {
        if (file.size > 2 * 1024 * 1024)
          throw Error("Choose a file smaller than 2 MB.");
        const b = new Uint8Array(await file.slice(0, 8).arrayBuffer());
        const mime =
          b[0] === 37 && b[1] === 80 && b[2] === 68 && b[3] === 70
            ? "application/pdf"
            : b[0] === 255 && b[1] === 216 && b[2] === 255
              ? "image/jpeg"
              : b[0] === 137 && b[1] === 80 && b[2] === 78 && b[3] === 71
                ? "image/png"
                : "";
        if (!mime) throw Error("Choose a PDF, JPEG or PNG file.");
        attachment = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(Error("Could not read attachment."));
          reader.readAsDataURL(new Blob([file], { type: mime }));
        });
      }
      const entry: HealthRecord = {
        id: crypto.randomUUID(),
        title: String(f.get("title")).trim(),
        category: f.get("category") as Category,
        provider: String(f.get("provider")).trim(),
        date: String(f.get("date")),
        note: String(f.get("note")),
        source: "Patient-reported",
        attachment,
        filename: file?.name,
      };
      if (!entry.title || !entry.provider)
        throw Error("Enter a record title and provider.");
      if (save({ ...data, records: [entry, ...data.records] })) {
        close();
        setToast("Record added to your vault.");
      }
    } catch (err) {
      setFileError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function decision(id: string, status: string) {
    const g = data.grants.find((g) => g.id === id);
    if (!g) return;
    const current = consentStatus(g, today());
    if (!(
      (current === "Pending" && ["Approved", "Denied"].includes(status)) ||
      (current === "Approved" && status === "Revoked")
    ))
      return;
    if (
      save({
        ...data,
        grants: data.grants.map((x) => (x.id === id ? { ...x, status } : x)),
        history: [
          status + " access for " + g.doctor + " · " + fmt(today()),
          ...data.history,
        ],
      })
    )
      setToast("Sharing preference saved.");
  }
  const row = (r: HealthRecord) => {
    const [Icon, color] = icons[r.category] || [FileText, "teal"];
    return (
      <button className="recordrow" key={r.id} onClick={() => showRecord(r)}>
        <Badge icon={Icon} color={color} />
        <span className="rowmain">
          <strong>{r.title}</strong>
          <small>{r.provider}</small>
        </span>
        <span className={"chip " + color}>{r.category}</span>
        <span className="rowdate">{fmt(r.date)}</span>
        <ChevronRight size={15} />
      </button>
    );
  };
  const medRow = (m: Medication) => (
    <button
      key={m.id}
      className="medrow"
      onClick={() => {
        setMed(m);
        open("med");
      }}
    >
      <span className="meddot" />
      <span className="rowmain">
        <strong>
          {m.name} <em>{m.strength}</em>
        </strong>
        <small>{m.frequency}</small>
      </span>
      <ChevronRight size={14} />
    </button>
  );
  const stat = (
    label: string,
    num: number,
    icon: LucideIcon,
    color: string,
    p: Page,
    detail: string,
  ) => (
    <button className="stat" onClick={() => go(p)}>
      <span className="statTop">
        <Badge icon={icon} color={color} />
        <ArrowRight size={14} />
      </span>
      <b>{String(num).padStart(2, "0")}</b>
      <strong>{label}</strong>
      <small>{detail}</small>
    </button>
  );
  return (
    <>
      <header>
        <div className="headerinner">
          <button
            aria-label="MediVault overview"
            className="brand"
            onClick={() => go("Overview")}
          >
            <Logo />
          </button>
          <nav aria-label="Main navigation">
            {pages.map((p, i) => {
              const Icon = navIcons[i];
              return (
                <button
                  key={p}
                  className={page === p ? "sel" : ""}
                  onClick={() => go(p)}
                >
                  <Icon size={16} />
                  {p}
                </button>
              );
            })}
          </nav>
          <div className="actions">
            <button
              className="notification plain"
              aria-label="Notifications"
              onClick={() => open("notifications")}
            >
              <Bell size={19} />
              {pending > 0 && profile.reminders && <i />}
            </button>
            <span className="vline" />
            <button
              className="avatarbtn"
              onClick={() => setMenu(!menu)}
              aria-label="Account menu"
              aria-expanded={menu}
            >
              <span className="avatar">{initials}</span>
              <ChevronDown size={13} />
            </button>
            {menu && (
              <div className="account">
                <strong>{profile.name}</strong>
                <small>Demo patient</small>
                <button onClick={() => go("Profile")}>
                  <Settings2 size={15} /> Profile & settings
                </button>
                <Link href="/clinic">Clinician demo</Link>
                <Link href="/demo/admin">Administration demo</Link>
              </div>
            )}
          </div>
        </div>
      </header>
      <main>
        <div className="crumb">
          <span>Patient workspace</span>
          <ChevronRight size={12} />
          {page}
        </div>
        <div className="titlebar">
          <div>
            <h1>
              {page === "Overview"
                ? "Health overview"
                : page === "Records"
                  ? "Medical records"
                  : page === "Sharing"
                    ? "Sharing & consent"
                    : page === "Profile"
                      ? "Profile & settings"
                      : "Medications"}
            </h1>
            <p>
              {
                {
                  Overview: "Your health information, all in one place.",
                  Records: "Browse your medical history and documents.",
                  Medications:
                    "Keep track of current and previous medications.",
                  Sharing: "Manage who can access your health records.",
                  Profile: "Manage your personal details and preferences.",
                }[page]
              }
            </p>
          </div>
          {(page === "Overview" ||
            page === "Records" ||
            page === "Medications") && (
            <button
              className="primary"
              onClick={() => open(page === "Medications" ? "addMed" : "add")}
            >
              <Plus size={17} />
              {page === "Medications" ? "Add medication" : "Add record"}
            </button>
          )}
        </div>
        {page === "Overview" && (
          <>
            <div className="herogrid">
              <section className="welcome">
                <div className="welcomeinner">
                  <div className="date">
                    <Sun size={15} />
                    {ready
                      ? new Date().toLocaleDateString("en-GB", {
                          weekday: "long",
                          day: "numeric",
                          month: "long",
                          year: "numeric",
                        })
                      : " "}
                  </div>
                  <h2>Hello, {profile.name.split(" ")[0]}.</h2>
                  <p>Welcome back to your health workspace.</p>
                </div>
              </section>
              <section className="idcard">
                <div className="idtop">
                  <span>
                    <ShieldCheck size={15} /> MEDIVAULT HEALTH ID
                  </span>
                  <IdCard size={24} />
                </div>
                <div className="idnum">
                  {hidden ? "•••• •••• ••••" : profile.id}
                  <button
                    className="plain"
                    aria-label={hidden ? "Show health ID" : "Hide health ID"}
                    onClick={() => setHidden(!hidden)}
                  >
                    {hidden ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                <div className="idbottom">
                  <span>{profile.name}</span>
                  <button
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(profile.id);
                        setToast("Health ID copied.");
                      } catch {
                        setToast("Copy unavailable on this device.");
                      }
                    }}
                  >
                    <Copy size={12} /> Copy ID
                  </button>
                </div>
              </section>
            </div>
            <div className="sectionlabel">
              <h2>Health snapshot</h2>
              <span>
                <i /> Up to date
              </span>
            </div>
            <div className="stats">
              {stat(
                "Medical records",
                records.length,
                FolderClosed,
                "teal",
                "Records",
                "Across all categories",
              )}
              {stat(
                "Active medications",
                active.length,
                Pill,
                "blue",
                "Medications",
                "Currently taking",
              )}
              {stat(
                "Access requests",
                pending,
                UsersRound,
                "amber",
                "Sharing",
                "Awaiting your review",
              )}
              {stat(
                "Known allergies",
                profile.allergies.split(",").filter((x) => x.trim()).length,
                HeartPulse,
                "rose",
                "Profile",
                "In your health profile",
              )}
            </div>
            <div className="lower">
              <section className="panel">
                <div className="panelhead">
                  <h2>Recent records</h2>
                  <button className="textbtn" onClick={() => go("Records")}>
                    View all <ArrowRight size={14} />
                  </button>
                </div>
                <div className="records">{records.slice(0, 4).map(row)}</div>
              </section>
              <div className="rightcol">
                <section className="panel">
                  <div className="panelhead">
                    <h2>Current medications</h2>
                    <button
                      aria-label="View all medications"
                      className="square"
                      onClick={() => go("Medications")}
                    >
                      <ArrowRight size={14} />
                    </button>
                  </div>
                  {active.length ? (
                    active.slice(0, 2).map(medRow)
                  ) : (
                    <p className="inside">No current medications.</p>
                  )}
                </section>
                <button className="sharingcall" onClick={() => go("Sharing")}>
                  <Badge color="amber" icon={ShieldCheck} />
                  <span>
                    <strong>Access requests</strong>
                    <small>
                      {pending
                        ? pending + " request awaiting review"
                        : "All requests reviewed"}
                    </small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </>
        )}
        {page === "Records" && (
          <section className="panel">
            <div className="toolbar">
              <label className="search">
                <Search size={16} />
                <input
                  aria-label="Search records"
                  placeholder="Search records or providers"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <select
                aria-label="Record category"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                {["All records", ...categories].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
            {shown.map(row)}
            {!shown.length && <p className="empty">No matching records.</p>}
          </section>
        )}
        {page === "Medications" && (
          <div className="twocol">
            {[true, false].map((current) => (
              <section className="panel" key={String(current)}>
                <div className="panelhead">
                  <h2>{current ? "Current" : "Previous"} medications</h2>
                </div>
                {data.medications
                  .filter((m) => m.active === current)
                  .map(medRow)}
                {!data.medications.some((m) => m.active === current) && (
                  <p className="inside">No medications in this list.</p>
                )}
              </section>
            ))}
          </div>
        )}
        {page === "Sharing" && (
          <div className="twocol">
            <section className="panel">
              <div className="panelhead">
                <h2>Doctor access requests</h2>
              </div>
              {data.grants.map((g) => {
                const st = consentStatus(g, today());
                return (
                  <div className="grant" key={g.id}>
                    <span className="chip amber">{st}</span>
                    <h3>{g.doctor}</h3>
                    <p>{g.clinic} · Demo clinician</p>
                    <dl>
                      <dt>Purpose</dt>
                      <dd>{g.purpose}</dd>
                      <dt>Requested categories</dt>
                      <dd>{g.categories.join(", ")}</dd>
                      <dt>Record date range</dt>
                      <dd>
                        {fmt(g.from)} – {fmt(g.until)}
                      </dd>
                      <dt>Access expires</dt>
                      <dd>{fmt(g.expiry)}</dd>
                    </dl>
                    <div className="btnrow">
                      {st === "Pending" ? (
                        <>
                          <button
                            className="primary"
                            onClick={() => decision(g.id, "Approved")}
                          >
                            Approve access
                          </button>
                          <button
                            className="secondary"
                            onClick={() => decision(g.id, "Denied")}
                          >
                            Reject
                          </button>
                        </>
                      ) : st === "Approved" ? (
                        <button
                          className="secondary"
                          onClick={() => decision(g.id, "Revoked")}
                        >
                          Revoke access
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </section>
            <section className="panel">
              <div className="panelhead">
                <h2>Consent history</h2>
              </div>
              {data.history.length ? (
                data.history.map((v, i) => (
                  <p className="inside" key={i}>
                    {v}
                  </p>
                ))
              ) : (
                <p className="inside">
                  Your consent decisions will appear here.
                </p>
              )}
            </section>
          </div>
        )}
        {page === "Profile" && (
          <section className="panel profile">
            <div className="panelhead">
              <h2>Personal profile</h2>
              <span className="chip teal">Demo patient</span>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                if (
                  save({
                    ...data,
                    profile: {
                      ...profile,
                      name: String(f.get("name")).trim() || profile.name,
                      blood: String(f.get("blood")),
                      allergies: String(f.get("allergies")),
                      reminders: f.has("reminders"),
                    },
                  })
                )
                  setToast("Profile saved.");
              }}
            >
              <label>
                Full name
                <input required name="name" defaultValue={profile.name} />
              </label>
              <div className="formgrid">
                <label>
                  MediVault ID
                  <input readOnly value={profile.id} />
                </label>
                <label>
                  Blood group
                  <input name="blood" defaultValue={profile.blood} />
                </label>
              </div>
              <label>
                Known allergies
                <input name="allergies" defaultValue={profile.allergies} />
                <small>Separate multiple allergies with commas.</small>
              </label>
              <p>ABHA identity · Unlinked</p>
              <label className="check">
                <input
                  type="checkbox"
                  name="reminders"
                  defaultChecked={profile.reminders}
                />{" "}
                Show access request notifications
              </label>
              <button className="primary">Save changes</button>
            </form>
          </section>
        )}
        <footer>
          <Shield size={13} /> Demo workspace <span>·</span> Synthetic health
          data
        </footer>
      </main>
      {modal === "add" && (
        <Modal title="Add medical record" close={close}>
          <form onSubmit={addRecord}>
            <p className="formhint">Use sample documents in this local demo.</p>
            <label>
              Record title
              <input
                required
                autoFocus
                name="title"
                placeholder="e.g. Annual health check"
              />
            </label>
            <div className="formgrid">
              <label>
                Category
                <select name="category">
                  {categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label>
                Record date
                <input
                  required
                  name="date"
                  type="date"
                  defaultValue={today()}
                  max={today()}
                />
              </label>
            </div>
            <label>
              Doctor or provider
              <input
                required
                name="provider"
                placeholder="Clinic or doctor's name"
              />
            </label>
            <label>
              Notes
              <textarea name="note" rows={2} />
            </label>
            <label>
              Attachment <small>PDF, JPEG or PNG · Up to 2 MB</small>
              <input
                type="file"
                name="file"
                accept="application/pdf,image/png,image/jpeg"
              />
            </label>
            {fileError && <p role="alert">{fileError}</p>}
            <button className="primary" disabled={busy || !ready}>
              {busy ? "Saving…" : "Save record"}
            </button>
          </form>
        </Modal>
      )}
      {modal === "record" && selected && (
        <Modal title={selected.title} close={close}>
          <div className="detail">
            <span className="chip teal">{selected.category}</span>
            <dl>
              <dt>Provider</dt>
              <dd>{selected.provider}</dd>
              <dt>Record date</dt>
              <dd>{fmt(selected.date)}</dd>
              <dt>Source</dt>
              <dd>{selected.source}</dd>
              <dt>Clinical description</dt>
              <dd>{selected.note || "No notes added."}</dd>
            </dl>
            {selected.attachment && (
              <>
                <h3>Attachment</h3>
                {selected.attachment.startsWith("data:image/") ? (
                  <Image
                    unoptimized
                    width={420}
                    height={300}
                    style={{ objectFit: "contain" }}
                    className="preview"
                    alt={selected.filename || "Medical document attachment"}
                    src={selected.attachment}
                  />
                ) : (
                  <object
                    className="pdf"
                    data={selected.attachment}
                    type="application/pdf"
                    aria-label="Document preview"
                  />
                )}
                <a
                  className="textbtn"
                  href={selected.attachment}
                  download={selected.filename}
                >
                  <ArrowDownToLine size={15} />
                  {selected.filename}
                </a>
              </>
            )}
          </div>
        </Modal>
      )}
      {modal === "med" && med && (
        <Modal title={med.name} close={close}>
          <div className="detail">
            <span className="chip blue">
              {med.active ? "Current" : "Previous"}
            </span>
            <dl>
              {[
                ["Strength", med.strength],
                ["Frequency", med.frequency],
                ["Prescribing doctor", med.doctor],
                ["Source", med.source],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            <button
              className="secondary"
              onClick={() => {
                if (
                  save({
                    ...data,
                    medications: data.medications.map((m) =>
                      m.id === med.id ? { ...m, active: !m.active } : m,
                    ),
                  })
                ) {
                  close();
                  setToast("Medication status updated.");
                }
              }}
            >
              Mark as {med.active ? "previous" : "currently taking"}
            </button>
          </div>
        </Modal>
      )}
      {modal === "addMed" && (
        <Modal title="Add medication" close={close}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const m: Medication = {
                id: crypto.randomUUID(),
                name: String(f.get("name")),
                strength: String(f.get("strength")),
                frequency: String(f.get("frequency")),
                doctor: String(f.get("doctor")),
                active: f.get("status") === "Current",
                source: "Patient-reported",
              };
              if (save({ ...data, medications: [m, ...data.medications] })) {
                close();
                setToast("Medication added.");
              }
            }}
          >
            {[
              ["Medicine name", "name"],
              ["Strength", "strength"],
              ["Frequency", "frequency"],
              ["Prescribing doctor", "doctor"],
            ].map(([l, n]) => (
              <label key={n}>
                {l}
                <input name={n} required />
              </label>
            ))}
            <label>
              Status
              <select required name="status" defaultValue="">
                <option value="" disabled>
                  Select medication status
                </option>
                <option>Current</option>
                <option>Previous</option>
              </select>
            </label>
            <button className="primary">Save medication</button>
          </form>
        </Modal>
      )}
      {modal === "notifications" && (
        <Modal title="Notifications" close={close}>
          <div className="detail">
            {pending && profile.reminders ? (
              <>
                <h3>Doctor access request</h3>
                <p>Dr. Meera Iyer requested access to selected records.</p>
                <button className="textbtn" onClick={() => go("Sharing")}>
                  Review request <ArrowRight size={14} />
                </button>
              </>
            ) : (
              <p>You have no new notifications.</p>
            )}
          </div>
        </Modal>
      )}
      {toast && (
        <div className="toast" role="status">
          <Check size={16} />
          {toast}
        </div>
      )}
    </>
  );
}



