import { refundWebhook } from "./refunds.js";
import { applyAutopayEvent } from "./autopay.js";
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
const day = "(now() at time zone 'UTC')::date";
export const mockPayments = () =>
  process.env.NODE_ENV !== "production" && process.env.PAYMENT_MODE === "mock";
export async function initialInvoice(c: PoolClient, id: string) {
  await c.query(
    "insert into subscription_invoices(subscription_id,period_start,period_end,kind,amount_minor) select s.id,s.starts_on,s.ends_on,'Initial',p.price_minor from clinic_subscriptions s join subscription_plans p on p.id=s.plan_id where s.id=$1 and p.price_minor>0 on conflict do nothing",
    [id],
  );
}
const renewable = `not s.cancel_at_end and p.price_minor>0 and not exists(select 1 from clinic_autopay m where m.subscription_id=s.id and m.status not in ('Cancelled','Completed','Expired')) and not exists(select 1 from subscription_invoices i where i.subscription_id=s.id and i.kind='Initial' and i.status='Open') and not exists(select 1 from clinic_subscriptions newer where newer.organization_id=s.organization_id and newer.starts_on>=s.ends_on)`;
async function issue(c: PoolClient, id?: string) {
  await c.query(
    `insert into subscription_invoices(subscription_id,period_start,period_end,kind,amount_minor)
 select s.id,s.ends_on,(greatest(s.ends_on,${day})+make_interval(months=>p.term_months))::date,'Renewal',p.price_minor from clinic_subscriptions s join subscription_plans p on p.id=s.plan_id
 where (${id ? "s.id=$1" : `s.ends_on<=${day}+7 and s.ends_on>=${day}-30`}) and ${renewable}
 on conflict do nothing`,
    id ? [id] : [],
  );
}
export async function runBilling(db: Pool) {
  const c = await db.connect();
  try {
    await c.query("begin");
    const lock = await c.query(
      "select pg_try_advisory_xact_lock(5720192) as acquired",
    );
    if (lock.rows[0].acquired) {
      await c.query(
        `select o.id from organizations o where exists(select 1 from clinic_subscriptions s where s.organization_id=o.id and s.ends_on between ${day}-30 and ${day}+7) order by o.id for update`,
      );
      await issue(c);
    }
    await c.query("commit");
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}
export async function authorized(
  c: Pool | PoolClient,
  clinic: string,
  actor: { id: string; role: string },
  lock = false,
) {
  if (actor.role === "admin") return;
  if (
    actor.role !== "doctor" ||
    !(
      await c.query(
        "select m.id from organization_memberships m join accounts a on a.id=m.doctor where m.organization=$1 and m.doctor=$2 and m.removed_at is null and m.can_manage_billing and a.verified" +
          (lock ? " for share of m" : ""),
        [clinic, actor.id],
      )
    ).rowCount
  )
    throw new ForbiddenException();
}
export async function invoiceList(
  db: Pool,
  clinic: string,
  actor: { id: string; role: string },
) {
  await authorized(db, clinic, actor);
  return (
    await db.query(
      "select i.id,i.subscription_id,i.kind,i.period_start::text,i.period_end::text,i.amount_minor,'INR' as currency,i.status,i.paid_at,i.payment_id,p.name as plan_name,coalesce(refunds.items,'[]'::jsonb) as refunds from subscription_invoices i join clinic_subscriptions s on s.id=i.subscription_id join subscription_plans p on p.id=s.plan_id left join lateral (select jsonb_agg(jsonb_build_object('id',r.id,'amount_minor',r.amount_minor,'status',r.status,'created_at',r.created_at,'updated_at',r.updated_at,'provider_id',r.provider_id) order by r.created_at desc) as items from subscription_refunds r where r.invoice_id=i.id) refunds on true where s.organization_id=$1 order by i.issued_at desc",
      [clinic],
    )
  ).rows;
}
export async function transact<T>(
  db: Pool,
  clinic: string,
  fn: (c: PoolClient) => Promise<T>,
) {
  const c = await db.connect();
  try {
    await c.query("begin");
    if (
      !(
        await c.query("select id from organizations where id=$1 for update", [
          clinic,
        ])
      ).rowCount
    )
      throw new NotFoundException();
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}
export function requestInvoice(
  db: Pool,
  clinic: string,
  id: string,
  actor: { id: string; role: string },
) {
  return transact(db, clinic, async (c) => {
    await authorized(c, clinic, actor, true);
    if (
      !(
        await c.query(
          "select id from clinic_subscriptions where id=$1 and organization_id=$2",
          [id, clinic],
        )
      ).rowCount
    )
      throw new NotFoundException();
    await issue(c, id);
    const q = await c.query(
      "select i.id,i.status from subscription_invoices i join clinic_subscriptions s on s.id=i.subscription_id where i.subscription_id=$1 and i.kind='Renewal' and i.period_start=s.ends_on and i.status='Open'",
      [id],
    );
    if (!q.rowCount)
      throw new ConflictException(
        "This term is not eligible for a renewal invoice.",
      );
    return q.rows[0];
  });
}
const linkShape = z.object({
  id: z.string(),
  short_url: z.url(),
  reference_id: z.string(),
  amount: z.number(),
  currency: z.literal("INR"),
  status: z.string(),
});
async function hostedLink(id: string, amount: number) {
  const {
    RAZORPAY_KEY_ID: key,
    RAZORPAY_KEY_SECRET: secret,
    RAZORPAY_WEBHOOK_SECRET: webhook,
  } = process.env;
  if (!key || !secret || !webhook)
    throw new ServiceUnavailableException("Payment gateway is not configured.");
  const headers = {
    Authorization:
      "Basic " + Buffer.from(key + ":" + secret).toString("base64"),
    "Content-Type": "application/json",
  };
  const endpoint = "https://api.razorpay.com/v1/payment_links";
  const existing = await fetch(endpoint + "?reference_id=" + id, {
    headers,
    signal: AbortSignal.timeout(8000),
  });
  if (!existing.ok)
    throw new ServiceUnavailableException(
      "Checkout is temporarily unavailable.",
    );
  const found = (await existing.json()).payment_links?.find(
    (x: { reference_id: string }) => x.reference_id === id,
  );
  const res = found
    ? null
    : await fetch(endpoint, {
        method: "POST",
        headers,
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          amount,
          currency: "INR",
          reference_id: id,
          description: "MediVault clinic subscription",
          accept_partial: false,
          notify: { sms: false, email: false },
        }),
      });
  if (res && !res.ok)
    throw new ServiceUnavailableException(
      "Checkout is temporarily unavailable.",
    );
  const parsed = linkShape.safeParse(found ?? (await res?.json()));
  if (
    !parsed.success ||
    parsed.data.reference_id !== id ||
    parsed.data.amount !== amount ||
    new URL(parsed.data.short_url).origin !== "https://rzp.io"
  )
    throw new ServiceUnavailableException("Checkout could not be verified.");
  return parsed.data;
}
export async function checkout(
  db: Pool,
  clinic: string,
  id: string,
  actor: { id: string; role: string },
) {
  await transact(db, clinic, async (c) => {
    await authorized(c, clinic, actor, true);
    if (
      !mockPayments() &&
      (!process.env.RAZORPAY_KEY_ID ||
        !process.env.RAZORPAY_KEY_SECRET ||
        !process.env.RAZORPAY_WEBHOOK_SECRET)
    )
      throw new ServiceUnavailableException(
        "Payment gateway is not configured.",
      );
    const q = await c.query(
      "update subscription_invoices i set checkout_started=true from clinic_subscriptions s where i.subscription_id=s.id and i.id=$1 and s.organization_id=$2 and i.status='Open' and not exists(select 1 from clinic_autopay m where m.subscription_id=s.id and m.status not in ('Cancelled','Completed','Expired')) returning i.id",
      [id, clinic],
    );
    if (!q.rowCount) throw new ConflictException("Invoice unavailable.");
  });
  return transact(db, clinic, async (c) => {
    await authorized(c, clinic, actor, true);
    const {
      rows: [i],
    } = await c.query(
      "select i.* from subscription_invoices i join clinic_subscriptions s on s.id=i.subscription_id where i.id=$1 and s.organization_id=$2",
      [id, clinic],
    );
    if (!i) throw new NotFoundException();
    if (i.status !== "Open") throw new ConflictException("Invoice is closed.");
    if (i.checkout_id) return { checkout_url: i.checkout_url };
    const link = mockPayments()
      ? { id: "mock_" + id, short_url: "/billing/test/" + clinic + "/" + id }
      : await hostedLink(id, i.amount_minor);
    await c.query(
      "update subscription_invoices set checkout_id=$2,checkout_url=$3 where id=$1",
      [id, link.id, link.short_url],
    );
    return { checkout_url: link.short_url };
  });
}
async function settle(
  db: Pool,
  ref: string,
  link: string,
  amount: number,
  payment: string,
) {
  const {
    rows: [org],
  } = await db.query(
    "select s.organization_id from subscription_invoices i join clinic_subscriptions s on s.id=i.subscription_id where i.id=$1",
    [ref],
  );
  if (!org) throw new NotFoundException();
  return transact(db, org.organization_id, async (c) => {
    const {
      rows: [i],
    } = await c.query("select * from subscription_invoices where id=$1", [ref]);
    if (
      !i.checkout_started ||
      (i.checkout_id && i.checkout_id !== link) ||
      i.amount_minor !== amount
    )
      throw new BadRequestException("Payment does not match invoice.");
    if (i.status === "Paid" && i.payment_id === payment)
      return { status: "Paid" };
    if (i.status !== "Open") throw new ConflictException("Invoice is closed.");
    if (i.kind === "Renewal") {
      const q = await c.query(
        `update clinic_subscriptions s set ends_on=greatest($3::date,(${day}+make_interval(months=>p.term_months))::date),revision=s.revision+1 from subscription_plans p where s.plan_id=p.id and s.id=$1 and s.ends_on=$2 and not s.cancel_at_end returning s.revision,s.ends_on::text`,
        [i.subscription_id, i.period_start, i.period_end],
      );
      if (!q.rowCount)
        throw new ConflictException("Subscription term changed.");
      await c.query(
        "insert into subscription_events(subscription_id,revision,actor,action,ends_on) values($1,$2,null,'Payment received',$3)",
        [i.subscription_id, q.rows[0].revision, q.rows[0].ends_on],
      );
    }
    await c.query(
      "update subscription_invoices set status='Paid',paid_at=now(),payment_id=$2,checkout_id=$3 where id=$1",
      [ref, payment, link],
    );
    return { status: "Paid" };
  });
}
export async function mockSettle(
  db: Pool,
  clinic: string,
  id: string,
  actor: { id: string; role: string },
) {
  if (!mockPayments()) throw new NotFoundException();
  await authorized(db, clinic, actor);
  const {
    rows: [i],
  } = await db.query(
    "select i.amount_minor from subscription_invoices i join clinic_subscriptions s on s.id=i.subscription_id where i.id=$1 and s.organization_id=$2 and i.checkout_id=$3",
    [id, clinic, "mock_" + id],
  );
  if (!i) throw new NotFoundException();
  return settle(db, id, "mock_" + id, i.amount_minor, "mock_" + id);
}
export async function webhook(
  db: Pool,
  raw: Buffer | undefined,
  signature: string | undefined,
  body: unknown,
  eventId?: string,
) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (
    !secret ||
    !raw ||
    !signature ||
    !/^[a-f0-9]{64}$/i.test(signature) ||
    !timingSafeEqual(
      Buffer.from(signature, "hex"),
      createHmac("sha256", secret).update(raw).digest(),
    )
  )
    throw new ForbiddenException();
  const event = z.object({ event: z.string() }).parse(body);
  if (
    ["refund.created", "refund.processed", "refund.failed"].includes(
      event.event,
    )
  )
    return refundWebhook(db, body);
  if (event.event.startsWith("subscription."))
    return applyAutopayEvent(
      db,
      eventId || createHmac("sha256", secret).update(raw).digest("hex"),
      body,
    );
  if (
    ["payment_link.cancelled", "payment_link.expired"].includes(event.event)
  ) {
    const {
      payload: {
        payment_link: { entity: l },
      },
    } = z
      .object({
        payload: z.object({
          payment_link: z.object({
            entity: z.object({
              id: z.string(),
              reference_id: z.uuid(),
              amount_paid: z.literal(0),
              status: z.enum(["cancelled", "expired"]),
            }),
          }),
        }),
      })
      .parse(body);
    const {
      rows: [org],
    } = await db.query(
      "select s.organization_id from subscription_invoices i join clinic_subscriptions s on s.id=i.subscription_id where i.id=$1",
      [l.reference_id],
    );
    if (!org) return { ignored: true };
    return transact(db, org.organization_id, async (c) => {
      await c.query(
        "update subscription_invoices set status='Void',checkout_id=$2 where id=$1 and status='Open' and checkout_started and (checkout_id is null or checkout_id=$2)",
        [l.reference_id, l.id],
      );
      return { status: "Closed" };
    });
  }
  if (event.event !== "payment_link.paid") return { ignored: true };
  const {
    payload: {
      payment_link: { entity: l },
      payment: { entity: p },
    },
  } = z
    .object({
      payload: z.object({
        payment_link: z.object({
          entity: z.object({
            id: z.string(),
            reference_id: z.uuid(),
            status: z.literal("paid"),
            currency: z.literal("INR"),
            amount: z.number().int(),
            amount_paid: z.number().int(),
          }),
        }),
        payment: z.object({
          entity: z.object({
            id: z.string(),
            status: z.literal("captured"),
            currency: z.literal("INR"),
            amount: z.number().int(),
          }),
        }),
      }),
    })
    .parse(body);
  if (l.amount !== l.amount_paid || l.amount !== p.amount)
    throw new BadRequestException("Payment amount mismatch.");
  return settle(db, l.reference_id, l.id, p.amount, p.id);
}
