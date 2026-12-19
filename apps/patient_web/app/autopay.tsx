"use client";
import { useEffect, useState } from "react";
import { api } from "../lib/live-api";
type Mandate = {
  id: string;
  subscription_id: string;
  status: string;
  checkout_url: string | null;
  plan_name: string;
  amount_minor: number;
  term_months: number;
  first_charge_on: string;
};
type Attempt = {
  id: string;
  mandate_id: string;
  event: string;
  provider_time: string;
  payment_id: string | null;
  detail: string | null;
  next_attempt_at: string | null;
};
type Term = {
  id: string;
  status: string;
  price_minor: number;
  term_months: number;
  ends_on: string;
};
const closed = (status: string) =>
  ["Cancelled", "Completed", "Expired"].includes(status);
const money = (amount: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    amount / 100,
  );
export function AutopayPanel({
  clinic,
  term,
  admin,
  onChange,
}: {
  clinic: string;
  term?: Term;
  admin: boolean;
  onChange: (locked: boolean) => void;
}) {
  const [mandates, setMandates] = useState<Mandate[]>([]),
    [events, setEvents] = useState<Attempt[]>([]),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [confirm, choose] = useState(false);
  const prefix = "billing/" + clinic;
  const active = mandates.find((m) => !closed(m.status));
  useEffect(() => {
    let current = true;
    api(prefix + "/autopay")
      .then((r) => {
        if (current) {
          setMandates(r.mandates);
          setEvents(r.events);
        }
      })
      .catch((e) => {
        if (current) fail(e.message);
      });
    return () => {
      current = false;
    };
  }, [prefix]);
  useEffect(() => {
    onChange(Boolean(active));
  }, [active, onChange]);
  async function run(action?: () => Promise<void>) {
    wait(true);
    fail("");
    try {
      await action?.();
      const data = await api(prefix + "/autopay");
      setMandates(data.mandates);
      setEvents(data.events);
      choose(false);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="panel clinicform">
      <div className="panelhead">
        <h2>Automatic renewals</h2>
        <button className="textbtn" disabled={busy} onClick={() => run()}>
          Refresh autopay
        </button>
      </div>
      <div className="detail">
        {active ? (
          <>
            <strong>
              {active.plan_name} · {active.status}
            </strong>
            <p>
              {money(active.amount_minor)} every {active.term_months} month(s).
              First renewal {active.first_charge_on} (UTC).
            </p>
            {!admin &&
              active.status === "Awaiting authorization" &&
              active.checkout_url && (
                <a className="textbtn" href={active.checkout_url}>
                  Continue authorization
                </a>
              )}
            {!admin && active.status !== "Creating" && (
              <div className="btnrow">
                {confirm ? (
                  <>
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          await api(
                            prefix + "/autopay/" + active.id + "/cancel",
                            {},
                          );
                        })
                      }
                    >
                      Confirm autopay cancellation
                    </button>
                    <button
                      className="textbtn"
                      disabled={busy}
                      onClick={() => choose(false)}
                    >
                      Keep autopay
                    </button>
                  </>
                ) : (
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => choose(true)}
                  >
                    Cancel autopay
                  </button>
                )}
              </div>
            )}
          </>
        ) : (
          <>
            <p>
              {mandates[0]
                ? "Last mandate · " + mandates[0].status
                : "Autopay is off."}
            </p>
            {!admin && term?.status === "Active" && term.price_minor > 0 && (
              <>
                <p>
                  {money(term.price_minor)} every {term.term_months} month(s),
                  starting {term.ends_on} (UTC).
                </p>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const result = await api(
                        prefix + "/subscriptions/" + term.id + "/autopay",
                        {},
                      );
                      window.open(result.checkout_url, "_self");
                    })
                  }
                >
                  Authorize autopay
                </button>
              </>
            )}
          </>
        )}
        {events.length > 0 && (
          <>
            <h3>Payment and retry history</h3>
            {events.map((e) => (
              <article className="grant" key={e.id}>
                <strong>
                  {(
                    {
                      "subscription.pending": "Charge failed · Retrying",
                      "subscription.halted": "Retries exhausted",
                      "subscription.charged": "Charge captured",
                      "subscription.authenticated": "Mandate authorized",
                    } as Record<string, string>
                  )[e.event] || e.event.replace("subscription.", "")}
                </strong>
                <p>
                  {new Date(e.provider_time).toLocaleString()}
                  {e.payment_id && <> · {e.payment_id}</>}
                </p>
                {e.detail && <p>{e.detail}</p>}
                {e.next_attempt_at && (
                  <p>
                    Provider retry time{" "}
                    {new Date(e.next_attempt_at).toLocaleString()}
                  </p>
                )}
              </article>
            ))}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
  );
}
