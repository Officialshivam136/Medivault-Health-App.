"use client";
import { useState } from "react";
import type { FormEvent } from "react";
import { api } from "../lib/live-api";
export type IrpDocument = {
  id: string;
  number: string;
  irp_status: string;
  irp_mode: string | null;
  irn: string | null;
  ack_no: string | null;
  ack_date: string | null;
  irp_error: string | null;
};
export function IrpControls({
  doc,
  clinic,
  admin,
  refresh,
}: {
  doc: IrpDocument;
  clinic: string;
  admin: boolean;
  refresh: () => Promise<void>;
}) {
  const [form, setForm] = useState<"submit" | "lookup" | null>(null),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const endpoint = "admin/billing/" + clinic + "/gst/" + doc.id + "/irp";
  const signed =
    "/api/v1/billing/" + clinic + "/gst/" + doc.id + "/pdf?variant=irp";
  async function run(body: unknown, lookup = false) {
    wait(true);
    fail("");
    try {
      await api(endpoint + (lookup ? "/reconcile" : ""), body);
      await refresh();
      setForm(null);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void run(
      form === "lookup"
        ? { irn: f.get("irn") }
        : {
            seller: { city: f.get("seller_city"), pin: f.get("seller_pin") },
            buyer: { city: f.get("buyer_city"), pin: f.get("buyer_pin") },
          },
      form === "lookup",
    );
  }
  return (
    <div>
      <p>
        IRP status <span className="chip teal">{doc.irp_status}</span>
        {doc.irp_mode && doc.irp_mode !== "production" && (
          <> · {doc.irp_mode === "mock" ? "Simulated" : "Sandbox"}</>
        )}
      </p>
      {doc.irn && (
        <p style={{ overflowWrap: "anywhere" }}>
          IRN {doc.irn}
          {doc.ack_no && <> · Ack. {doc.ack_no}</>}
        </p>
      )}
      {doc.irp_status === "Registered" && (
        <div className="btnrow">
          <a className="textbtn" href={signed} target="_blank" rel="noopener">
            View IRP PDF {doc.number}
          </a>
          <a className="textbtn" href={signed + "&download=1"}>
            Download IRP PDF {doc.number}
          </a>
          {admin && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() => run({}, true)}
            >
              Check IRP status
            </button>
          )}
        </div>
      )}
      {admin && doc.irp_error && <p>{doc.irp_error}</p>}
      {admin &&
        ["Not submitted", "Rejected"].includes(doc.irp_status) &&
        !form && (
          <button
            className="secondary"
            disabled={busy}
            onClick={() => setForm("submit")}
          >
            Submit to IRP
          </button>
        )}
      {admin && doc.irp_status === "Unconfirmed" && !form && (
        <div className="btnrow">
          <button
            className="secondary"
            disabled={busy}
            onClick={() => run({ retry: true })}
          >
            Retry same submission
          </button>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => setForm("lookup")}
          >
            Reconcile with IRN
          </button>
        </div>
      )}
      {form && (
        <form onSubmit={submit} method="post">
          {form === "lookup" ? (
            <label>
              IRN from provider portal
              <input name="irn" required pattern="[a-fA-F0-9]{64}" />
            </label>
          ) : (
            <>
              <p>
                Enter the city and PIN for the addresses on the issued document.
              </p>
              <div className="formgrid">
                {["Seller", "Buyer"].map((role) => (
                  <div key={role}>
                    <label>
                      {role} city
                      <input
                        name={role.toLowerCase() + "_city"}
                        required
                        minLength={3}
                        maxLength={50}
                      />
                    </label>
                    <label>
                      {role} PIN
                      <input
                        name={role.toLowerCase() + "_pin"}
                        required
                        pattern="[1-9][0-9]{5}"
                        inputMode="numeric"
                      />
                    </label>
                  </div>
                ))}
              </div>
            </>
          )}
          <div className="btnrow">
            <button className="primary" disabled={busy}>
              {form === "lookup" ? "Check IRN" : "Confirm IRP submission"}
            </button>
            <button
              type="button"
              className="textbtn"
              disabled={busy}
              onClick={() => setForm(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
