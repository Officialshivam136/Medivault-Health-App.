"use client";
import { useState } from "react";
import type { FormEvent } from "react";

export const fields = [
  "medicine",
  "strength",
  "dose",
  "frequency",
  "route",
  "duration",
  "instructions",
] as const;
export type Item = Record<(typeof fields)[number], string>;
export interface ClinicalDetails {
  doctor: string;
  clinic: string;
  patient: string;
  health_id: string;
  registration_number: string | null;
  diagnosis?: string;
  observations?: string;
  follow_up_date?: string;
  consultation_id?: string;
  items?: Item[];
}
export function ClinicalSummary({ value: v }: { value: ClinicalDetails }) {
  return (
    <div>
      <p>
        {v.clinic} · {v.patient} · {v.health_id}
      </p>
      {v.registration_number && (
        <p>Clinician registration · {v.registration_number}</p>
      )}
      {v.diagnosis && (
        <p>
          <strong>Diagnosis</strong> · {v.diagnosis}
        </p>
      )}
      {v.observations && (
        <p>
          <strong>Observations</strong> · {v.observations}
        </p>
      )}
      {v.follow_up_date && <p><strong>Follow-up recommended</strong> · {v.follow_up_date}</p>}
      {v.items?.map((item, i) => (
        <dl key={i}>
          {fields
            .filter((k) => item[k])
            .map((k) => (
              <div key={k}>
                <dt>{k[0].toUpperCase() + k.slice(1)}</dt>
                <dd>{item[k]}</dd>
              </div>
            ))}
        </dl>
      ))}
    </div>
  );
}
export function PrescriptionFields({ lines, setLines, initial, minimum = 0 }: {
  lines: string[];
  setLines: (lines: string[]) => void;
  initial?: Item[];
  minimum?: number;
}) {
  return (
    <>
      {lines.map((id, i) => (
        <fieldset key={id}>
          <legend>Prescription item {i + 1}</legend>
          {fields.map((k) => (
            <label key={k}>
              {k[0].toUpperCase() + k.slice(1)}
              <input
                name={id + k}
                defaultValue={initial?.[Number(id)]?.[k]}
                required={k !== "instructions"}
                maxLength={k === "instructions" ? 1000 : 200}
              />
            </label>
          ))}
          <button
            type="button"
            className="secondary"
            disabled={lines.length <= minimum}
            onClick={() => setLines(lines.filter((x) => x !== id))}
          >
            Remove item
          </button>
        </fieldset>
      ))}
      {lines.length < 30 && (
        <button type="button" className="secondary" onClick={() => setLines([...lines, crypto.randomUUID()])}>
          Add prescription item
        </button>
      )}
    </>
  );
}

export function ConsultationForm({
  canPrescribe,
  from,
  until,
  save,
}: {
  canPrescribe: boolean;
  from: string;
  until: string;
  save: (body: unknown) => Promise<void>;
}) {
  const [open, setOpen] = useState(false),
    [lines, setLines] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [key, setKey] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setMessage("");
    try {
      await save({
        submission_id: key,
        follow_up_date: f.get("follow_up_date") || undefined,
        ...Object.fromEntries(
          ["date", "complaint", "diagnosis", "notes", "observations"].map(
            (k) => [k, f.get(k)],
          ),
        ),
        items: lines.map((id) =>
          Object.fromEntries(fields.map((k) => [k, f.get(id + k)])),
        ),
      });
      setOpen(false);
      setMessage("Consultation saved to the patient wallet.");
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="profile">
      {message && <p role="status">{message}</p>}
      {!open ? (
        <button
          className="primary"
          onClick={() => {
            setKey(crypto.randomUUID());
            setLines([]);
            setMessage("");
            setOpen(true);
          }}
        >
          Start consultation
        </button>
      ) : (
        <form onSubmit={submit}>
          <h3>Consultation</h3>
          <label>
            Consultation date
            <input required name="date" type="date" min={from} max={until} />
          </label>
          {[
            ["Chief complaint", "complaint"],
            ["Diagnosis", "diagnosis"],
          ].map(([l, k]) => (
            <label key={k}>
              {l}
              <input required maxLength={200} name={k} />
            </label>
          ))}
          <label>
            Clinical notes
            <textarea name="notes" maxLength={10000} />
          </label>
          <label>
            Observations
            <textarea name="observations" maxLength={2000} />
          </label>
          <label>
            Follow-up date (optional)
            <input name="follow_up_date" type="date" />
            <small>The patient receives a reminder at 9 am IST on this date. They choose a slot separately.</small>
          </label>
          {canPrescribe && <PrescriptionFields lines={lines} setLines={setLines} />}
          <div className="btnrow">
            <button disabled={busy} className="primary">
              {lines.length
                ? "Complete consultation and issue prescription"
                : "Complete consultation"}
            </button>
            <button
              disabled={busy}
              type="button"
              className="secondary"
              onClick={() => setOpen(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
