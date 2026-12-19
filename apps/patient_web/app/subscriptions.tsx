"use client";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { InvoicePanel } from "./billing";
import { api } from "../lib/live-api";
type Clinic = { id: string; name: string; city: string };
type Plan = {
  id: string;
  name: string;
  price_minor: number;
  term_months: number;
};
type Subscription = {
  id: string;
  plan_name: string;
  status: string;
  starts_on: string;
  ends_on: string;
  revision: number;
};
const planPath = "admin/subscription-plans";
const clinicPath = "admin/organizations";
export function SubscriptionManagement() {
  const [plans, setPlans] = useState<Plan[]>([]),
    [clinics, setClinics] = useState<Clinic[]>([]),
    [selected, select] = useState(""),
    [rows, setRows] = useState<Subscription[]>([]),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [cancel, setCancel] = useState("");
  const url = clinicPath + "/" + selected + "/subscriptions";
  const active = rows.find((r) =>
    ["Active", "Cancellation scheduled"].includes(r.status),
  );
  async function loadOptions() {
    const [p, c] = await Promise.all([api(planPath), api(clinicPath)]);
    setPlans(p);
    setClinics(c);
  }
  useEffect(() => {
    Promise.resolve()
      .then(loadOptions)
      .catch((e) => fail(e.message));
  }, []);
  useEffect(() => {
    let current = true;
    if (selected)
      api(url)
        .then((r) => {
          if (current) setRows(r);
        })
        .catch((e) => {
          if (current) fail(e.message);
        });
    return () => {
      current = false;
    };
  }, [selected, url]);
  async function run(fn: () => Promise<void>) {
    wait(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function formSubmit(e: FormEvent<HTMLFormElement>, create: boolean) {
    e.preventDefault();
    const form = e.currentTarget,
      f = new FormData(form);
    void run(async () => {
      if (create) {
        const raw = String(f.get("price"));
        if (!/^\d+(\.\d{1,2})?$/.test(raw))
          throw Error("Enter a price with up to two decimal places.");
        const [whole, fraction = ""] = raw.split(".");
        await api(planPath, {
          name: f.get("name"),
          price_minor: Number(whole) * 100 + Number(fraction.padEnd(2, "0")),
          term_months: Number(f.get("term")),
        });
        setPlans(await api(planPath));
      } else {
        await api(url, { plan_id: f.get("plan") });
        setRows(await api(url));
      }
      form.reset();
    });
  }
  function change(row: Subscription, op: string) {
    void run(async () => {
      await api(url + "/" + row.id + "/" + op, { revision: row.revision });
      setRows(await api(url));
      setCancel("");
    });
  }
  return (
    <>
      <section className="panel clinicform">
        <div className="panelhead">
          <h2>Clinic subscriptions</h2>
          <button
            className="textbtn"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await loadOptions();
                if (selected) setRows(await api(url));
              })
            }
          >
            Refresh subscriptions
          </button>
        </div>
        <div className="twocol detail">
          <div className="profile">
            <form onSubmit={(e) => formSubmit(e, true)}>
              <label>
                Plan name
                <input name="name" maxLength={120} required />
              </label>
              <label>
                Price per term (INR)
                <input
                  name="price"
                  inputMode="decimal"
                  pattern="[0-9]+([.][0-9]{1,2})?"
                  required
                />
              </label>
              <label>
                Term in months
                <input
                  name="term"
                  type="number"
                  min={1}
                  max={36}
                  defaultValue={1}
                  required
                />
              </label>
              <button className="primary" disabled={busy}>
                Create plan
              </button>
            </form>
            {plans.map((p) => (
              <p key={p.id}>
                {p.name} ·{" "}
                {new Intl.NumberFormat("en-IN", {
                  style: "currency",
                  currency: "INR",
                }).format(p.price_minor / 100)}{" "}
                per {p.term_months} {p.term_months === 1 ? "month" : "months"}
              </p>
            ))}
          </div>
          <div className="profile">
            <form onSubmit={(e) => formSubmit(e, false)}>
              <label>
                Subscription clinic
                <select
                  aria-label="Subscription clinic"
                  disabled={busy}
                  value={selected}
                  onChange={(e) => {
                    select(e.target.value);
                    setRows([]);
                    setCancel("");
                  }}
                >
                  <option value="">Select a clinic</option>
                  {clinics.map((c) => (
                    <option value={c.id} key={c.id}>
                      {c.name} · {c.city}
                    </option>
                  ))}
                </select>
              </label>
              {selected && !active && (
                <>
                  <label>
                    Subscription plan
                    <select
                      aria-label="Subscription plan"
                      required
                      name="plan"
                      defaultValue=""
                    >
                      <option value="">Select a plan</option>
                      {plans.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button className="primary" disabled={busy || !plans.length}>
                    Assign plan
                  </button>
                </>
              )}
            </form>
            {rows.map((r) => (
              <article key={r.id} className="grant">
                <strong>{r.plan_name}</strong>
                <p>
                  <span className="chip teal">{r.status}</span>
                </p>
                <p>
                  Starts {r.starts_on} · Ends {r.ends_on} (UTC)
                </p>
                {r.status === "Active" && (
                  <div className="btnrow">
                    <button
                      className="secondary"
                      disabled={busy || cancel === r.id}
                      onClick={() => change(r, "renew")}
                    >
                      Renew one term
                    </button>
                    {cancel === r.id ? (
                      <>
                        <button
                          className="secondary"
                          disabled={busy}
                          onClick={() => change(r, "cancel")}
                        >
                          Confirm end-of-term cancellation
                        </button>
                        <button
                          className="textbtn"
                          disabled={busy}
                          onClick={() => setCancel("")}
                        >
                          Keep subscription
                        </button>
                      </>
                    ) : (
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() => setCancel(r.id)}
                      >
                        Cancel at term end
                      </button>
                    )}
                  </div>
                )}
              </article>
            ))}
          </div>
        </div>
        {error && (
          <p className="inside" role="alert">
            {error}
          </p>
        )}
      </section>
      {selected && <InvoicePanel key={selected} clinic={selected} admin />}
    </>
  );
}
