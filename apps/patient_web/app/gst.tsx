"use client";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { IrpControls, type IrpDocument } from "./irp";
import { api } from "../lib/live-api";
type Document = IrpDocument & {
  id: string;
  invoice_id: string;
  refund_id: string | null;
  number: string;
  issued_on: string;
};
type Profile = { name: string; gstin: string; address: string; state: string };
type Invoice = {
  id: string;
  kind: string;
  plan_name: string;
  status: string;
  refunds: { id: string; status: string; amount_minor: number }[];
};
export function GstDocuments({
  clinic,
  admin,
  invoices,
}: {
  clinic: string;
  admin: boolean;
  invoices: Invoice[];
}) {
  const [profile, setProfile] = useState<Profile | null>(null),
    [docs, setDocs] = useState<Document[]>([]),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [edit, editing] = useState(false),
    [confirm, setConfirm] = useState("");
  const path = "billing/" + clinic + "/gst";
  useEffect(() => {
    let active = true;
    api(path)
      .then((result) => {
        if (active) {
          setProfile(result.profile);
          setDocs(result.documents);
        }
      })
      .catch((e) => {
        if (active) fail(e.message);
      });
    return () => {
      active = false;
    };
  }, [path]);
  async function run(action?: () => Promise<unknown>) {
    wait(true);
    fail("");
    try {
      await action?.();
      const result = await api(path);
      setProfile(result.profile);
      setDocs(result.documents);
      setConfirm("");
      editing(false);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    void run(() => api("admin/billing/" + clinic + "/gst-profile", body));
  }
  function issue(invoice: string, refund?: string) {
    void run(() =>
      api(
        "admin/billing/" + clinic + "/invoices/" + invoice + "/gst",
        refund ? { refund_id: refund } : {},
      ),
    );
  }
  return (
    <section className="panel clinicform">
      <div className="panelhead">
        <h2>GST documents</h2>
        <button className="textbtn" disabled={busy} onClick={() => run()}>
          Refresh GST documents
        </button>
      </div>
      <div className="detail">
        {profile && (
          <p>
            {profile.name} · {profile.gstin} · {profile.state}
          </p>
        )}
        {admin && !edit && (
          <button className="secondary" onClick={() => editing(true)}>
            {profile ? "Edit GST recipient" : "Set GST recipient"}
          </button>
        )}
        {admin && edit && (
          <form onSubmit={save} method="post">
            <label>
              Recipient legal name
              <input
                name="name"
                required
                maxLength={120}
                defaultValue={profile?.name}
              />
            </label>
            <label>
              Recipient GSTIN
              <input
                name="gstin"
                required
                minLength={15}
                maxLength={15}
                defaultValue={profile?.gstin}
              />
            </label>
            <label>
              Registered address
              <input
                name="address"
                required
                maxLength={240}
                defaultValue={profile?.address}
              />
            </label>
            <label>
              Place of supply state
              <input
                name="state"
                required
                maxLength={60}
                defaultValue={profile?.state}
              />
            </label>
            <button className="primary" disabled={busy}>
              Save GST recipient
            </button>
          </form>
        )}
        {!docs.length && <p>No GST documents issued yet.</p>}
        {docs.map((d) => (
          <article className="grant" key={d.id}>
            <strong>
              {d.refund_id ? "GST credit note" : "GST tax invoice"} · {d.number}
            </strong>
            <p>
              Issued {d.issued_on} · Invoice {d.invoice_id}
            </p>
            <div className="btnrow">
              <a
                className="textbtn"
                href={"/api/v1/" + path + "/" + d.id + "/pdf"}
                target="_blank"
                rel="noopener"
              >
                View {d.number}
              </a>
              <a
                className="textbtn"
                href={"/api/v1/" + path + "/" + d.id + "/pdf?download=1"}
              >
                Download {d.number}
              </a>
            </div>
            <IrpControls
              doc={d}
              clinic={clinic}
              admin={admin}
              refresh={async () => setDocs((await api(path)).documents)}
            />
          </article>
        ))}
        {admin &&
          profile &&
          invoices
            .filter((i) => ["Open", "Paid"].includes(i.status))
            .map((i) => {
              const original = docs.some(
                  (d) => d.invoice_id === i.id && !d.refund_id,
                ),
                options = original
                  ? i.refunds
                      .filter(
                        (r) =>
                          r.status === "Processed" &&
                          !docs.some((d) => d.refund_id === r.id),
                      )
                      .map((r) => ({
                        key: r.id,
                        refund: r.id,
                        label: "Issue GST credit note",
                        detail:
                          "Refund INR " +
                          (r.amount_minor / 100).toFixed(2) +
                          " · " +
                          r.id,
                      }))
                  : [
                      {
                        key: i.id,
                        refund: undefined,
                        label: "Issue GST invoice",
                        detail: "",
                      },
                    ];
              if (!options.length) return null;
              return (
                <article key={i.id} className="grant">
                  <strong>
                    {i.plan_name} · {i.kind}
                  </strong>
                  <p>Invoice {i.id}</p>
                  {options.map((o) => (
                    <div key={o.key}>
                      {o.detail && <p>{o.detail}</p>}
                      {confirm === o.key ? (
                        <div className="btnrow">
                          <button
                            className="primary"
                            disabled={busy}
                            onClick={() => issue(i.id, o.refund)}
                          >
                            Confirm issuance
                          </button>
                          <button
                            className="textbtn"
                            onClick={() => setConfirm("")}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          className="secondary"
                          disabled={busy}
                          onClick={() => setConfirm(o.key)}
                        >
                          {o.label}
                        </button>
                      )}
                    </div>
                  ))}
                </article>
              );
            })}
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
  );
}
