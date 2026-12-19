"use client";
import { useState } from "react";
import type { FormEvent } from "react";
import { api } from "../lib/live-api";
export type Refund = {
  id: string;
  amount_minor: number;
  status: string;
  created_at: string;
  provider_id: string | null;
};
const money = (amount: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    amount / 100,
  );
export function InvoiceRefunds({
  invoice,
  clinic,
  admin,
  onChange,
}: {
  invoice: {
    id: string;
    status: string;
    amount_minor: number;
    refunds: Refund[];
  };
  clinic: string;
  admin: boolean;
  onChange: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<{
      id: string;
      amount: number;
      reason: string;
    }>(),
    [open, show] = useState(false),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const available =
    invoice.amount_minor -
    invoice.refunds
      .filter((r) => r.status !== "Failed")
      .reduce((sum, r) => sum + r.amount_minor, 0);
  const processed = invoice.refunds
    .filter((r) => r.status === "Processed")
    .reduce((sum, r) => sum + r.amount_minor, 0);
  const prefix = "admin/billing/" + clinic;
  function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      raw = String(f.get("amount")),
      reason = String(f.get("reason")).trim();
    if (!/^\d+(\.\d{1,2})?$/.test(raw) || !reason) {
      fail("Enter an amount and a reason.");
      return;
    }
    const [whole, fraction = ""] = raw.split(".");
    const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    if (!Number.isSafeInteger(amount) || amount < 100 || amount > available) {
      fail("Enter at least ₹1 and stay within the refundable balance.");
      return;
    }
    fail("");
    setDraft({ id: crypto.randomUUID(), amount, reason });
  }
  async function run(action: () => Promise<unknown>, close = false) {
    wait(true);
    fail("");
    try {
      await action();
      if (close) {
        show(false);
        setDraft(undefined);
      }
    } catch (e) {
      fail((e as Error).message);
    } finally {
      try {
        await onChange();
      } catch (e) {
        fail((e as Error).message);
      }
      wait(false);
    }
  }
  return (
    <>
      {invoice.refunds.length > 0 && (
        <div>
          <h3>Refunds</h3>
          {processed > 0 && (
            <p>
              {processed === invoice.amount_minor
                ? "Fully refunded"
                : "Partially refunded"}{" "}
              · {money(processed)}
            </p>
          )}
          <ul>
            {invoice.refunds.map((r) => (
              <li key={r.id}>
                {money(r.amount_minor)} · Refund {r.status.toLowerCase()} ·{" "}
                {new Date(r.created_at).toLocaleDateString()}
                {r.provider_id && <> · {r.provider_id}</>}
                {admin && ["Submitting", "Pending"].includes(r.status) && (
                  <button
                    className="textbtn"
                    disabled={busy}
                    onClick={() =>
                      run(() =>
                        api(prefix + "/refunds/" + r.id + "/reconcile", {}),
                      )
                    }
                  >
                    Check refund status
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {admin && invoice.status === "Paid" && available >= 100 && !open && (
        <button
          className="secondary"
          onClick={() => {
            fail("");
            show(true);
          }}
        >
          Issue refund
        </button>
      )}
      {admin &&
        open &&
        (!draft ? (
          <form onSubmit={confirm}>
            <p>Refundable balance {money(available)}</p>
            <label>
              Refund amount (INR)
              <input
                name="amount"
                required
                inputMode="decimal"
                defaultValue={(available / 100).toFixed(2)}
              />
            </label>
            <label>
              Refund reason
              <input name="reason" required maxLength={250} />
            </label>
            <div className="btnrow">
              <button className="secondary" disabled={busy}>
                Review refund
              </button>
              <button
                type="button"
                className="textbtn"
                onClick={() => show(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <div>
            <p>
              Refund {money(draft.amount)} to the original payment method? This
              cannot be undone.
            </p>
            <div className="btnrow">
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  run(
                    () =>
                      api(prefix + "/invoices/" + invoice.id + "/refunds", {
                        request_id: draft.id,
                        amount_minor: draft.amount,
                        reason: draft.reason,
                      }),
                    true,
                  )
                }
              >
                Confirm refund
              </button>
              <button
                className="textbtn"
                disabled={busy}
                onClick={() => {
                  setDraft(undefined);
                  show(false);
                }}
              >
                Close
              </button>
            </div>
          </div>
        ))}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
