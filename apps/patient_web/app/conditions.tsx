"use client";

import { useState, type FormEvent } from "react";

export type Condition = {
  id: string;
  name: string;
  status: "Active" | "Resolved";
  onset_date: string;
  resolved_date: string | null;
  note: string;
  source: string;
};

export function ConditionList({
  rows,
  changeStatus,
}: {
  rows: Condition[];
  changeStatus?: (row: Condition) => Promise<void>;
}) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  return (
    <>
      {error && <p role="alert" className="inside">{error}</p>}
      {rows.length ? rows.map((row) => (
        <article className="grant" key={row.id}>
          <strong>{row.name}</strong> <span className="chip teal">{row.status}</span>
          <p>
            Since {row.onset_date}
            {row.resolved_date ? " · Resolved " + row.resolved_date : ""}
            {" · "}{row.source}
          </p>
          {row.note && <p>{row.note}</p>}
          {changeStatus && (
            <button
              className="secondary"
              disabled={Boolean(busy)}
              onClick={async () => {
                setBusy(row.id);
                setError("");
                try {
                  await changeStatus(row);
                } catch (failure) {
                  setError((failure as Error).message);
                } finally {
                  setBusy("");
                }
              }}
            >
              Mark {row.status === "Active" ? "resolved" : "active"}
            </button>
          )}
        </article>
      )) : <p className="inside">No patient-reported conditions recorded.</p>}
    </>
  );
}

export function ConditionManager({
  rows,
  add,
  changeStatus,
}: {
  rows: Condition[];
  add: (body: { name: string; onset_date: string; note: string }) => Promise<void>;
  changeStatus: (row: Condition) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const values = new FormData(form);
    setBusy(true);
    setError("");
    try {
      await add({
        name: String(values.get("name") || "").trim(),
        onset_date: String(values.get("onset_date") || ""),
        note: String(values.get("note") || "").trim(),
      });
      form.reset();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel profile">
      <div className="panelhead"><h2>Health conditions</h2></div>
      <p className="inside">These entries are patient-reported. A clinician sees them only after you approve the Condition category.</p>
      <form onSubmit={submit}>
        <label>Condition name<input name="name" required maxLength={200} /></label>
        <label>Onset date<input name="onset_date" type="date" required max={new Date().toISOString().slice(0, 10)} /></label>
        <label>Notes<textarea name="note" maxLength={2000} /></label>
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>Add condition</button>
      </form>
      <ConditionList rows={rows} changeStatus={changeStatus} />
    </section>
  );
}
