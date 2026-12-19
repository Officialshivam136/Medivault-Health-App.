"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Activity,
  ArrowLeft,
  FolderClosed,
  Plus,
  ShieldCheck,
} from "lucide-react";
import { readWallet, writeWallet } from "../../lib/demo-wallet";
import type { Wallet, Grant } from "@medivault/health-domain/model";
import { consentStatus, permitted } from "@medivault/health-domain/consent";

export default function Clinic() {
  const [wallet, setWallet] = useState<Wallet>(),
    [form, setForm] = useState(false),
    [message, setMessage] = useState(""),
    [requestId, setRequestId] = useState("");
  const doctor = "Dr. Meera Iyer",
    today = new Date().toLocaleDateString("en-CA");
  useEffect(() => {
    const refresh = () =>
      readWallet()
        .then(setWallet)
        .catch(() => setMessage("Could not read the demo workspace."));
    refresh();
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);
  const grants = wallet?.grants.filter((g) => g.doctor === doctor) || [];
  const selected = grants.find(
    (g) => g.id === requestId && consentStatus(g, today) === "Approved",
  );
  const rows =
    wallet && selected
      ? wallet.records.filter((r) =>
          permitted([selected], doctor, r, selected.purpose, today),
        )
      : [];
  return (
    <>
      <header>
        <div className="headerinner">
          <Link className="logo" href="/demo">
            <span className="logomark">
              <Activity />
            </span>
            MediVault
          </Link>
          <Link className="textbtn" href="/demo">
            <ArrowLeft size={15} />
            Patient wallet
          </Link>
        </div>
      </header>
      <main>
        <div className="crumb">Clinic workspace</div>
        <div className="titlebar">
          <div>
            <h1>Clinician dashboard</h1>
            <p>{doctor} · City Care Clinic · Demo clinician</p>
          </div>
          <button className="primary" onClick={() => setForm(!form)}>
            <Plus size={16} />
            Request access
          </button>
        </div>
        {form && wallet && (
          <section className="panel profile clinicform">
            <div className="panelhead">
              <h2>New access request</h2>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const current = await readWallet();
                const categories = f.getAll("categories").map(String);
                const from = String(f.get("from")),
                  until = String(f.get("until"));
                if (
                  f.get("patient") !== current.profile.id ||
                  !categories.length ||
                  from > until
                ) {
                  setMessage(
                    "Check the patient ID, select a category and enter a valid record range.",
                  );
                  return;
                }
                const grant: Grant = {
                  id: crypto.randomUUID(),
                  doctor,
                  clinic: "City Care Clinic",
                  purpose: String(f.get("purpose")),
                  categories,
                  from,
                  until,
                  expiry: String(f.get("expiry")),
                  status: "Pending",
                };
                const next = { ...current, grants: [grant, ...current.grants] };
                try {
                  writeWallet(next);
                  setWallet(next);
                  setForm(false);
                  setMessage("Request sent to the demo patient wallet.");
                } catch {
                  setMessage("Device storage is full.");
                }
              }}
            >
              <label>
                Patient MediVault ID
                <input
                  name="patient"
                  required
                  placeholder="Enter the ID from the patient wallet"
                />
              </label>
              <label>
                Clinical purpose
                <input name="purpose" required />
              </label>
              <fieldset>
                <legend>Requested categories</legend>
                {[
                  "Lab report",
                  "Consultation",
                  "Prescription",
                  "Imaging",
                  "Discharge summary",
                  "Diagnosis",
                  "Surgery",
                ].map((c) => (
                  <label key={c} className="check">
                    <input type="checkbox" name="categories" value={c} />
                    {c}
                  </label>
                ))}
              </fieldset>
              <div className="formgrid">
                <label>
                  Records from
                  <input type="date" name="from" required />
                </label>
                <label>
                  Records through
                  <input type="date" name="until" required max={today} />
                </label>
              </div>
              <label>
                Access expires
                <input type="date" name="expiry" min={today} required />
              </label>
              <button className="primary">Send request</button>
            </form>
          </section>
        )}
        {message && (
          <p role="status" className="inside">
            {message}
          </p>
        )}
        <div className="twocol">
          <section className="panel">
            <div className="panelhead">
              <h2>Patient access requests</h2>
              <ShieldCheck size={18} />
            </div>
            {grants.map((g) => (
              <article className="grant" key={g.id}>
                <span className="chip teal">{consentStatus(g, today)}</span>
                <h3>{wallet?.profile.name}</h3>
                <p>{g.purpose}</p>
                <p>
                  {g.categories.join(", ")} · Expires {g.expiry}
                </p>
                {consentStatus(g, today) === "Approved" && (
                  <button
                    className="secondary"
                    onClick={async () => {
                      setWallet(await readWallet());
                      setRequestId(g.id);
                    }}
                  >
                    View authorized records
                  </button>
                )}
              </article>
            ))}
          </section>
          <section className="panel">
            <div className="panelhead">
              <h2>Authorized records</h2>
              <FolderClosed size={18} />
            </div>
            {selected ? (
              <div className="detail">
                <p>{selected.purpose}</p>
                {rows.length ? (
                  rows.map((r) => (
                    <article className="grant" key={r.id}>
                      <span className="chip teal">{r.category}</span>
                      <h3>{r.title}</h3>
                      <p>
                        {r.provider} · {r.date}
                      </p>
                      <p>{r.note}</p>
                    </article>
                  ))
                ) : (
                  <p>No matching records in this date range.</p>
                )}
              </div>
            ) : (
              <p className="inside">
                Select an approved request to open its records.
              </p>
            )}
          </section>
        </div>
        <footer>Demo workspace · Synthetic health data</footer>
      </main>
    </>
  );
}

