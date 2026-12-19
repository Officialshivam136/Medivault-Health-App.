"use client";
import { useEffect, useState } from "react";
import { AutopayPanel } from "./autopay";
import { InvoiceRefunds, type Refund } from "./refunds";
import { GstDocuments } from "./gst";
import { api } from "../lib/live-api";
type Invoice = {
  id: string;
  kind: string;
  plan_name: string;
  amount_minor: number;
  status: string;
  period_start: string;
  period_end: string;
  payment_id: string | null;
  refunds: Refund[];
};
type Term = {
  id: string;
  status: string;
  plan_name: string;
  price_minor: number;
  term_months: number;
  ends_on: string;
};
export function InvoicePanel({
  clinic,
  admin = false,
}: {
  clinic: string;
  admin?: boolean;
}) {
  const [rows, setRows] = useState<Invoice[]>([]),
    [terms, setTerms] = useState<Term[]>([]),
    [busy, wait] = useState(false),
    [locked, setLocked] = useState(false),
    [error, fail] = useState("");
  const prefix = "billing/" + clinic;
  useEffect(() => {
    let active = true;
    Promise.all([api(prefix + "/invoices"), api(prefix + "/subscriptions")])
      .then(([i, t]) => {
        if (active) {
          setRows(i);
          setTerms(t);
        }
      })
      .catch((e) => {
        if (active) fail(e.message);
      });
    return () => {
      active = false;
    };
  }, [prefix]);
  async function run(action?: () => Promise<void>) {
    wait(true);
    fail("");
    try {
      await action?.();
      const [i, t] = await Promise.all([
        api(prefix + "/invoices"),
        api(prefix + "/subscriptions"),
      ]);
      setRows(i);
      setTerms(t);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const term = terms[0];
  return (
    <>
      <AutopayPanel
        clinic={clinic}
        term={term}
        admin={admin}
        onChange={setLocked}
      />
      <section className="panel clinicform">
        <div className="panelhead">
          <h2>Subscription invoices</h2>
          <button className="textbtn" onClick={() => run()} disabled={busy}>
            Refresh invoices
          </button>
        </div>
        {!admin &&
          !locked &&
          term &&
          ["Active", "Expired"].includes(term.status) &&
          term.price_minor > 0 && (
            <div className="inside">
              <p>
                {term.plan_name} · {term.status}
              </p>
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await api(
                      prefix + "/subscriptions/" + term.id + "/renewal-invoice",
                      {},
                    );
                  })
                }
              >
                Request renewal invoice
              </button>
            </div>
          )}
        {!rows.length && <p className="inside">No invoices yet.</p>}
        {rows.map((i) => (
          <article className="grant" key={i.id}>
            <strong>
              {i.plan_name} · {i.kind}
            </strong>
            <p>Invoice {i.id}</p>
            <p>
              {i.period_start} to {i.period_end} ·{" "}
              {new Intl.NumberFormat("en-IN", {
                style: "currency",
                currency: "INR",
              }).format(i.amount_minor / 100)}
            </p>
            <p>
              <span className="chip teal">{i.status}</span>
              {i.payment_id && <> · {i.payment_id}</>}
            </p>
            <InvoiceRefunds
              clinic={clinic}
              invoice={i}
              admin={admin}
              onChange={async () => setRows(await api(prefix + "/invoices"))}
            />
            {!admin && !locked && i.status === "Open" && (
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const result = await api(
                      prefix + "/invoices/" + i.id + "/checkout",
                      {},
                    );
                    const destination = window.open(
                      result.checkout_url,
                      "_self",
                    );
                    if (!destination) throw Error("Could not open checkout.");
                  })
                }
              >
                Pay invoice
              </button>
            )}
          </article>
        ))}
        {error && (
          <p role="alert" className="inside">
            {error}
          </p>
        )}
      </section>
      <GstDocuments clinic={clinic} admin={admin} invoices={rows} />
    </>
  );
}
export function ClinicBilling({
  clinics,
}: {
  clinics: { organization_id: string; name: string; city: string }[];
}) {
  const [clinic, select] = useState(clinics[0].organization_id);
  const current = clinics.some((c) => c.organization_id === clinic)
    ? clinic
    : clinics[0].organization_id;
  return (
    <>
      <label>
        Billing clinic{" "}
        <select
          aria-label="Billing clinic"
          value={current}
          onChange={(e) => select(e.target.value)}
        >
          {clinics.map((c) => (
            <option key={c.organization_id} value={c.organization_id}>
              {c.name} · {c.city}
            </option>
          ))}
        </select>
      </label>
      <InvoicePanel key={current} clinic={current} />
    </>
  );
}
