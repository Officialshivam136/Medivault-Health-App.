import {
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Pool } from "pg";
import { z } from "zod";
import { authorized, mockPayments, transact } from "./billing.js";
type Actor = { id: string; role: string };
const resource = z.object({
  id: z.string().regex(/^sub_[a-zA-Z0-9_-]+$/),
  short_url: z.url().optional().nullable(),
  status: z.string(),
});
const terminal = ["Cancelled", "Completed", "Expired"];
const states: Record<string, string> = {
  authenticated: "Authorized",
  activated: "Active",
  pending: "Retrying",
  halted: "Retries exhausted",
  cancelled: "Cancelled",
  completed: "Completed",
  expired: "Expired",
  paused: "Paused",
  resumed: "Active",
};
const date = (seconds: number) =>
  new Date(seconds * 1000).toISOString().slice(0, 10);
async function gateway(path: string, body?: unknown) {
  const {
    RAZORPAY_KEY_ID: key,
    RAZORPAY_KEY_SECRET: secret,
    RAZORPAY_WEBHOOK_SECRET: webhook,
  } = process.env;
  if (!key || !secret || !webhook)
    throw new ServiceUnavailableException("Autopay gateway is not configured.");
  try {
    const res = await fetch("https://api.razorpay.com/v1/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization:
          "Basic " + Buffer.from(key + ":" + secret).toString("base64"),
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw Error();
    return await res.json();
  } catch {
    throw new ServiceUnavailableException(
      "Autopay gateway could not confirm this operation. Refresh before retrying.",
    );
  }
}
export async function autopayStatus(db: Pool, clinic: string, actor: Actor) {
  await authorized(db, clinic, actor);
  const mandates = (
    await db.query(
      "select m.id,m.subscription_id,m.status,m.checkout_url,m.amount_minor,m.term_months,m.first_charge_on::text,p.name as plan_name from clinic_autopay m join clinic_subscriptions s on s.id=m.subscription_id join subscription_plans p on p.id=s.plan_id where s.organization_id=$1 order by m.created_at desc",
      [clinic],
    )
  ).rows;
  const events = (
    await db.query(
      "select e.id,e.mandate_id,e.event,e.provider_time,e.payment_id,e.detail,e.next_attempt_at from clinic_autopay_events e join clinic_autopay m on m.id=e.mandate_id join clinic_subscriptions s on s.id=m.subscription_id where s.organization_id=$1 order by e.provider_time desc,e.id limit 100",
      [clinic],
    )
  ).rows;
  return { mandates, events };
}
export async function enroll(
  db: Pool,
  clinic: string,
  id: string,
  actor: Actor,
) {
  const reserved = await transact(db, clinic, async (c) => {
    await authorized(c, clinic, actor, true);
    const {
      rows: [term],
    } = await c.query(
      "select s.ends_on::text,p.price_minor,p.term_months,p.id as plan_id from clinic_subscriptions s join subscription_plans p on p.id=s.plan_id where s.id=$1 and s.organization_id=$2 and not s.cancel_at_end and s.ends_on>(now() at time zone 'UTC')::date and p.price_minor>0",
      [id, clinic],
    );
    if (!term)
      throw new ConflictException("Autopay requires a current paid plan.");
    const old = (
      await c.query(
        "select id,status,checkout_url from clinic_autopay where subscription_id=$1 and status not in ('Cancelled','Completed','Expired')",
        [id],
      )
    ).rows[0];
    if (old) {
      if (old.status === "Awaiting authorization" && old.checkout_url)
        return { ...old, reuse: true };
      throw new ConflictException(
        "An autopay mandate already exists. Review its status.",
      );
    }
    if (
      (
        await c.query(
          "select id from subscription_invoices where subscription_id=$1 and status='Open' and (kind='Initial' or checkout_started)",
          [id],
        )
      ).rowCount
    )
      throw new ConflictException(
        "Resolve open payment checkout and the initial invoice before enabling autopay.",
      );
    let remotePlan: string | undefined;
    if (!mockPayments()) {
      remotePlan = JSON.parse(process.env.RAZORPAY_AUTOPAY_PLANS || "{}")[
        term.plan_id
      ];
      if (!remotePlan || !/^plan_[a-zA-Z0-9]+$/.test(remotePlan))
        throw new ServiceUnavailableException(
          "No provider autopay plan is configured for this plan.",
        );
      const actual = await gateway("plans/" + remotePlan);
      if (
        actual.item?.amount !== term.price_minor ||
        actual.item?.currency !== "INR" ||
        actual.period !== "monthly" ||
        actual.interval !== term.term_months
      )
        throw new ConflictException(
          "The provider plan does not match the clinic plan.",
        );
    }
    const q = await c.query(
      "insert into clinic_autopay(subscription_id,authorized_by,amount_minor,term_months,first_charge_on) values($1,$2,$3,$4,$5) returning id",
      [id, actor.id, term.price_minor, term.term_months, term.ends_on],
    );
    return { id: q.rows[0].id, remotePlan, term, reuse: false };
  });
  if (reserved.reuse)
    return { id: reserved.id, checkout_url: reserved.checkout_url };
  return transact(db, clinic, async (c) => {
    await authorized(c, clinic, actor, true);
    const link = mockPayments()
      ? {
          id: "sub_mock_" + reserved.id,
          short_url: "/billing/mandate/" + clinic + "/" + reserved.id,
        }
      : resource.parse(
          await gateway("subscriptions", {
            plan_id: reserved.remotePlan,
            start_at: Date.parse(reserved.term.ends_on + "T00:00:00Z") / 1000,
            total_count: Math.max(
              1,
              Math.floor(36 / reserved.term.term_months),
            ),
            customer_notify: false,
            notes: { medivault_mandate: reserved.id },
          }),
        );
    if (
      !link.short_url ||
      (!mockPayments() && new URL(link.short_url).origin !== "https://rzp.io")
    )
      throw new ServiceUnavailableException(
        "Provider authorization link unavailable.",
      );
    await c.query(
      "update clinic_autopay set provider_id=$2,checkout_url=$3,status='Awaiting authorization' where id=$1",
      [reserved.id, link.id, link.short_url],
    );
    return { id: reserved.id, checkout_url: link.short_url };
  });
}
export function cancelAutopay(
  db: Pool,
  clinic: string,
  id: string,
  actor: Actor,
) {
  return transact(db, clinic, async (c) => {
    await authorized(c, clinic, actor, true);
    const {
      rows: [m],
    } = await c.query(
      "select m.* from clinic_autopay m join clinic_subscriptions s on s.id=m.subscription_id where m.id=$1 and s.organization_id=$2",
      [id, clinic],
    );
    if (!m) throw new NotFoundException();
    if (terminal.includes(m.status)) return { status: m.status };
    if (!m.provider_id)
      throw new ConflictException(
        "Provider setup needs reconciliation before cancellation.",
      );
    if (!(mockPayments() && m.provider_id.startsWith("sub_mock_"))) {
      const res = resource.parse(
        await gateway("subscriptions/" + m.provider_id + "/cancel", {
          cancel_at_cycle_end: false,
        }),
      );
      if (res.id !== m.provider_id || res.status !== "cancelled")
        throw new ConflictException("Provider has not confirmed cancellation.");
    }
    await c.query(
      "update clinic_autopay set status='Cancelled',checkout_url=null where id=$1",
      [id],
    );
    return { status: "Cancelled" };
  });
}
const providerEvent = z.object({
  event: z.string(),
  created_at: z.number().int().min(0).max(4102444800),
  payload: z.object({
    subscription: z.object({
      entity: z.object({
        id: z.string(),
        current_start: z.number().int().nullish(),
        current_end: z.number().int().nullish(),
        charge_at: z.number().int().nullish(),
        notes: z.object({ medivault_mandate: z.uuid().optional() }).optional(),
      }),
    }),
    payment: z
      .object({
        entity: z.object({
          id: z.string(),
          amount: z.number().int(),
          currency: z.string(),
          status: z.string(),
          error_code: z.string().nullish(),
        }),
      })
      .optional(),
  }),
});
export async function applyAutopayEvent(db: Pool, key: string, body: unknown) {
  const e = providerEvent.parse(body),
    s = e.payload.subscription.entity,
    kind = e.event.split(".")[1],
    payment = e.payload.payment?.entity;
  if (kind !== "charged" && !Object.hasOwn(states, kind))
    return { ignored: true };
  const {
    rows: [target],
  } = await db.query(
    "select m.id, t.organization_id from clinic_autopay m join clinic_subscriptions t on t.id=m.subscription_id where m.provider_id=$1 or (m.provider_id is null and m.id=$2)",
    [s.id, s.notes?.medivault_mandate ?? null],
  );
  if (!target) return { ignored: true };
  return transact(db, target.organization_id, async (c) => {
    const {
      rows: [m],
    } = await c.query(
      "select m.*,t.ends_on::text as current_end,t.revision from clinic_autopay m join clinic_subscriptions t on t.id=m.subscription_id where m.id=$1",
      [target.id],
    );
    if (m.provider_id && m.provider_id !== s.id)
      throw new ConflictException("Mandate does not match provider.");
    const received = await c.query(
      "insert into clinic_autopay_events(id,mandate_id,event,provider_time,payment_id,detail,next_attempt_at) values($1,$2,$3,to_timestamp($4),$5,$6,to_timestamp($7)) on conflict do nothing returning id",
      [
        key,
        m.id,
        e.event,
        e.created_at,
        payment?.id ?? null,
        payment?.error_code ?? null,
        kind === "pending" ? (s.charge_at ?? null) : null,
      ],
    );
    if (!received.rowCount) {
      const previous = await c.query(
        "select 1 from clinic_autopay_events where id=$1 and mandate_id=$2 and detail='Payment requires period reconciliation'",
        [key, m.id],
      );
      if (!previous.rowCount) return { duplicate: true };
    }
    if (kind === "charged") {
      if (
        !payment ||
        payment.status !== "captured" ||
        payment.currency !== "INR" ||
        payment.amount !== m.amount_minor ||
        !s.current_start ||
        !s.current_end ||
        s.current_end <= s.current_start
      )
        throw new ConflictException("Charge does not match the mandate.");
      const start = date(s.current_start),
        end = date(s.current_end);
      const existing = await c.query(
        "select id from subscription_invoices where payment_id=$1",
        [payment.id],
      );
      if (!existing.rowCount) {
        if (
          start !== m.current_end ||
          start < m.first_charge_on ||
          end <= start
        ) {
          await c.query(
            "update clinic_autopay_events set detail='Payment requires period reconciliation' where id=$1",
            [key],
          );
        } else {
          const q = await c.query(
            "insert into subscription_invoices(subscription_id,period_start,period_end,kind,amount_minor,status,paid_at,payment_id,autopay_id) values($1,$2,$3,'Renewal',$4,'Paid',to_timestamp($5),$6,$7) on conflict(subscription_id,period_start,kind) do update set status='Paid',paid_at=excluded.paid_at,payment_id=excluded.payment_id,autopay_id=excluded.autopay_id,period_end=excluded.period_end where subscription_invoices.status in ('Open','Void') and not subscription_invoices.checkout_started returning id",
            [
              m.subscription_id,
              start,
              end,
              m.amount_minor,
              e.created_at,
              payment.id,
              m.id,
            ],
          );
          if (!q.rowCount)
            throw new ConflictException("A manual payment must be reconciled.");
          await c.query(
            "update clinic_autopay_events set detail=null where id=$1",
            [key],
          );
          await c.query(
            "update clinic_subscriptions set ends_on=$2,revision=revision+1 where id=$1",
            [m.subscription_id, end],
          );
          await c.query(
            "insert into subscription_events(subscription_id,revision,actor,action,ends_on) values($1,$2,null,'Autopay received',$3)",
            [m.subscription_id, m.revision + 1, end],
          );
        }
      }
    }
    const status = kind === "charged" ? "Active" : states[kind];
    if (
      !terminal.includes(m.status) &&
      (terminal.includes(status) || e.created_at >= Number(m.event_time))
    )
      await c.query(
        "update clinic_autopay set provider_id=$2,status=$3,event_time=greatest(event_time,$4),checkout_url=null where id=$1",
        [m.id, s.id, status, e.created_at],
      );
    return { status };
  });
}

export async function mockAuthorize(
  db: Pool,
  clinic: string,
  id: string,
  actor: Actor,
) {
  if (!mockPayments()) throw new NotFoundException();
  await authorized(db, clinic, actor);
  const {
    rows: [m],
  } = await db.query(
    "select m.provider_id from clinic_autopay m join clinic_subscriptions s on s.id=m.subscription_id where m.id=$1 and s.organization_id=$2 and m.status='Awaiting authorization'",
    [id, clinic],
  );
  if (m?.provider_id !== "sub_mock_" + id) throw new NotFoundException();
  return applyAutopayEvent(db, "mock-authorized-" + id, {
    event: "subscription.authenticated",
    created_at: Math.floor(Date.now() / 1000),
    payload: { subscription: { entity: { id: m.provider_id } } },
  });
}
