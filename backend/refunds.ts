import {
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { mockPayments, transact } from "./billing.js";

export const refundInput = z
  .object({
    request_id: z.uuid(),
    amount_minor: z.number().int().min(100).max(2000000000),
    reason: z.string().trim().min(1).max(250),
  })
  .strict();
const entity = z.object({
  id: z.string(),
  payment_id: z.string(),
  amount: z.number().int(),
  currency: z.literal("INR"),
  receipt: z.string().nullish(),
  status: z.enum(["pending", "processed", "failed"]),
});
type Entity = z.infer<typeof entity>;
type Row = {
  id: string;
  invoice_id: string;
  amount_minor: number;
  reason: string;
  provider_id: string | null;
  status: string;
  payment_id: string;
};
const terminal = (s: string) => s === "Processed" || s === "Failed";
async function apply(c: PoolClient, row: Row, event: Entity) {
  if (
    event.payment_id !== row.payment_id ||
    event.amount !== row.amount_minor ||
    (row.provider_id ? event.id !== row.provider_id : event.receipt !== row.id)
  )
    throw new ConflictException("Refund does not match the invoice.");
  if (terminal(row.status)) return row.status;
  const status = event.status[0].toUpperCase() + event.status.slice(1);
  await c.query(
    "update subscription_refunds set provider_id=$2,status=$3,updated_at=now() where id=$1 and (status<>$3 or provider_id is distinct from $2)",
    [row.id, event.id, status],
  );
  return status;
}
const select =
  "select r.*,i.payment_id,s.organization_id from subscription_refunds r join subscription_invoices i on i.id=r.invoice_id join clinic_subscriptions s on s.id=i.subscription_id";
async function refundRow(
  c: PoolClient,
  clinic: string,
  id: string,
): Promise<Row> {
  const {
    rows: [r],
  } = await c.query(select + " where r.id=$1 and s.organization_id=$2", [
    id,
    clinic,
  ]);
  if (!r) throw new NotFoundException("Refund unavailable");
  return r;
}
function providerReady() {
  if (
    !process.env.RAZORPAY_KEY_ID ||
    !process.env.RAZORPAY_KEY_SECRET ||
    !process.env.RAZORPAY_WEBHOOK_SECRET
  )
    throw new ServiceUnavailableException("Refund gateway is not configured.");
}
async function gateway(row: Row) {
  if (mockPayments() && row.payment_id.startsWith("pay_"))
    throw new ConflictException(
      "Live payments cannot be refunded in test mode.",
    );
  if (mockPayments())
    return entity.parse({
      id: "rfnd_mock_" + row.id,
      payment_id: row.payment_id,
      amount: row.amount_minor,
      currency: "INR",
      receipt: row.id,
      status: "pending",
    });
  providerReady();
  if (
    !/^pay_[A-Za-z0-9]+$/.test(row.payment_id) ||
    (row.provider_id && !/^rfnd_[A-Za-z0-9]+$/.test(row.provider_id))
  )
    throw new ConflictException(
      "This payment belongs to a different environment.",
    );
  const headers = {
    Authorization:
      "Basic " +
      Buffer.from(
        process.env.RAZORPAY_KEY_ID + ":" + process.env.RAZORPAY_KEY_SECRET,
      ).toString("base64"),
    "Content-Type": "application/json",
    "X-Refund-Idempotency": row.id,
  };
  try {
    const base = "https://api.razorpay.com/v1/payments/" + row.payment_id;
    const response = row.provider_id
      ? await fetch("https://api.razorpay.com/v1/refunds/" + row.provider_id, {
          headers,
          signal: AbortSignal.timeout(8000),
        })
      : await fetch(base + "/refund", {
          method: "POST",
          headers,
          body: JSON.stringify({
            amount: row.amount_minor,
            speed: "normal",
            receipt: row.id,
          }),
          signal: AbortSignal.timeout(8000),
        });
    if (!response.ok) throw Error();
    return entity.parse(await response.json());
  } catch {
    throw new ServiceUnavailableException(
      "Gateway status is unresolved. Refresh the invoice and reconcile the existing refund before trying again.",
    );
  }
}
export async function issueRefund(
  db: Pool,
  clinic: string,
  invoice: string,
  admin: string,
  input: z.infer<typeof refundInput>,
) {
  const row = await transact(db, clinic, async (c) => {
    const prior = await c.query(
      select + " where r.id=$1 and s.organization_id=$2",
      [input.request_id, clinic],
    );
    if (prior.rowCount) {
      const r = prior.rows[0];
      if (
        r.invoice_id !== invoice ||
        r.amount_minor !== input.amount_minor ||
        r.reason !== input.reason
      )
        throw new ConflictException("Refund request ID already used.");
      return r as Row;
    }
    const {
      rows: [i],
    } = await c.query(
      "select i.payment_id,i.amount_minor,(select coalesce(sum(r.amount_minor),0) from subscription_refunds r where r.invoice_id=i.id and r.status<>'Failed') as reserved from subscription_invoices i join clinic_subscriptions s on s.id=i.subscription_id where i.id=$1 and s.organization_id=$2 and i.status='Paid' and i.payment_id is not null",
      [invoice, clinic],
    );
    if (!i) throw new NotFoundException("Paid invoice unavailable");
    if (input.amount_minor > i.amount_minor - Number(i.reserved))
      throw new ConflictException(
        "Amount exceeds the remaining refundable balance.",
      );
    if (mockPayments() && i.payment_id.startsWith("pay_"))
      throw new ConflictException(
        "Live payments cannot be refunded in test mode.",
      );
    if (!mockPayments()) {
      providerReady();
      if (!/^pay_[A-Za-z0-9]+$/.test(i.payment_id))
        throw new ConflictException(
          "This payment belongs to a different environment.",
        );
    }
    const inserted = await c.query(
      "insert into subscription_refunds(id,invoice_id,amount_minor,reason,requested_by) values($1,$2,$3,$4,$5) on conflict(id) do nothing returning id",
      [input.request_id, invoice, input.amount_minor, input.reason, admin],
    );
    if (!inserted.rowCount)
      throw new ConflictException("Refund request ID already used.");
    return refundRow(c, clinic, input.request_id);
  });
  return reconcileRefund(db, clinic, row.id);
}
export async function reconcileRefund(db: Pool, clinic: string, id: string) {
  const row = await transact(db, clinic, (c) => refundRow(c, clinic, id));
  if (terminal(row.status)) return { id, status: row.status };
  const event = await gateway(row);
  return transact(db, clinic, async (c) => ({
    id,
    status: await apply(c, await refundRow(c, clinic, id), event),
  }));
}
export async function refundWebhook(db: Pool, body: unknown) {
  const event = z
    .object({
      event: z.enum(["refund.created", "refund.processed", "refund.failed"]),
      payload: z.object({ refund: z.object({ entity }) }),
    })
    .parse(body);
  const data = event.payload.refund.entity;
  if (
    event.event !== "refund.created" &&
    event.event !== "refund." + data.status
  )
    throw new ConflictException("Refund event status mismatch.");
  const receipt = z.uuid().safeParse(data.receipt);
  const {
    rows: [r],
  } = await db.query(
    select + " where r.provider_id=$1 or (r.id=$2 and r.provider_id is null)",
    [data.id, receipt.success ? receipt.data : null],
  );
  if (!r) return { ignored: true };
  return transact(db, r.organization_id, async (c) => ({
    status: await apply(c, await refundRow(c, r.organization_id, r.id), data),
  }));
}
