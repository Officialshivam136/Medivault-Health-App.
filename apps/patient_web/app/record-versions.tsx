"use client";
import { useState, type FormEvent } from "react";
import { History, PencilLine } from "lucide-react";
import { api } from "../lib/live-api";
import { ClinicalSummary, type ClinicalDetails, PrescriptionFields, fields } from "./consultation";

type Snapshot = { title: string; note: string; clinical: ClinicalDetails };
type Version = {
  revision: number;
  reason: string;
  clinician: string;
  amended_at: string;
  previous: Snapshot;
  current: Snapshot;
};
type RecordRow = Snapshot & { id: string; category: string; revision: number; can_amend?: boolean };

export function RecordVersions({ record, grant, refresh }: {
  record: RecordRow;
  grant: string;
  refresh: () => void;
}) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = (grant ? "consents/" + grant + "/" : "") + "records/" + record.id + "/amendments";
  const consultation = record.category === "Consultation";

  async function toggleHistory() {
    if (versions) return setVersions(null);
    setBusy(true);
    setError("");
    try {
      setVersions(await api(path));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await api(path, {
        expected_revision: record.revision, category: record.category, reason: form.get("reason"),
        ...(consultation
          ? { complaint: form.get("complaint"), diagnosis: form.get("diagnosis"),
              observations: form.get("observations"), notes: form.get("notes") }
          : { items: lines.map((id) => Object.fromEntries(fields.map((k) => [k, form.get(id + k)]))) }),
      });
      setEditing(false);
      refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!record.can_amend && record.revision <= 1) return null;
  return (
    <div className="record-versions">
      <div className="btnrow">
        {record.revision > 1 && (
          <button className="secondary" disabled={busy} aria-expanded={!!versions} onClick={toggleHistory}>
            <History size={16} /> {versions ? "Hide history" : "Version history"}
          </button>
        )}
        {grant && record.can_amend && !editing && (
          <button className="secondary" disabled={busy} onClick={() => {
            setLines(record.clinical.items?.map((_, index) => String(index)) ?? []);
            setError("");
            setVersions(null);
            setEditing(true);
          }}>
            <PencilLine size={16} /> Correct {record.category.toLowerCase()}
          </button>
        )}
      </div>
      {versions?.map((entry) => (
        <section key={entry.revision} className="version-entry">
          <strong>Version {entry.revision} · {entry.clinician}</strong>
          <time dateTime={entry.amended_at}>{new Date(entry.amended_at).toLocaleString("en-IN")}</time>
          <p>{entry.reason}</p>
          {([["Before", entry.previous], ["After", entry.current]] as const).map(([label, snapshot]) => (
            <details key={label}>
              <summary>{label} · {snapshot.title}</summary>
              {snapshot.note && <p>{snapshot.note}</p>}
              <ClinicalSummary value={snapshot.clinical} />
            </details>
          ))}
        </section>
      ))}
      {editing && (
        <form onSubmit={save}>
          <h3>Correct {record.category.toLowerCase()} · v{record.revision}</h3>
          <p>The patient will see the correction, your reason and all earlier versions.</p>
          {consultation ? (
            <>
              <label>Chief complaint<input required maxLength={200} name="complaint" defaultValue={record.title} /></label>
              <label>Diagnosis<input required maxLength={200} name="diagnosis" defaultValue={record.clinical.diagnosis} /></label>
              <label>Clinical notes<textarea name="notes" maxLength={10000} defaultValue={record.note} /></label>
              <label>Observations<textarea name="observations" maxLength={2000} defaultValue={record.clinical.observations} /></label>
            </>
          ) : (
            <PrescriptionFields lines={lines} setLines={setLines} initial={record.clinical.items} minimum={1} />
          )}
          <label>Reason for correction<textarea required minLength={10} maxLength={1000} name="reason" /></label>
          <div className="btnrow">
            <button className="primary" disabled={busy}>Save correction</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => {
              setEditing(false);
              setError("");
            }}>Cancel</button>
          </div>
        </form>
      )}
      {error && <p role="alert">{error} {grant && <button className="textbtn" onClick={refresh}>Refresh records</button>}</p>}
    </div>
  );
}
