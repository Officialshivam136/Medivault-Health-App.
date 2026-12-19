import { initialInvoice } from "./billing.js";
import { ConflictException, NotFoundException } from "@nestjs/common";
import type { Pool } from "pg";
import { z } from "zod";
export const planInput = z
  .object({
    name: z.string().trim().min(1).max(120),
    price_minor: z.number().int().min(0).max(2000000000),
    term_months: z.number().int().min(1).max(36),
  })
  .strict();
export const assignment = z.object({ plan_id: z.uuid() }).strict();
export const change = z
  .object({ revision: z.number().int().positive() })
  .strict();
const today = "(now() at time zone 'UTC')::date";
export const listPlans = (db: Pool) =>
  db.query(
    "select id,name,price_minor,term_months,'INR' as currency from subscription_plans order by name",
  );
export async function createPlan(
  db: Pool,
  actor: string,
  data: z.infer<typeof planInput>,
) {
  const q = await db.query(
    "insert into subscription_plans(name,price_minor,term_months,created_by) values($1,$2,$3,$4) on conflict do nothing returning id,name,price_minor,term_months,'INR' as currency",
    [data.name, data.price_minor, data.term_months, actor],
  );
  if (!q.rowCount) throw new ConflictException("Plan name already exists.");
  return q.rows[0];
}
export function subscriptions(db: Pool, clinic: string) {
  return db.query(
    `select s.id,s.plan_id,p.name as plan_name,p.price_minor,p.term_months,'INR' as currency,s.revision,s.starts_on::text,s.ends_on::text,
 case when s.ends_on<=${today} then case when s.cancel_at_end then 'Cancelled' else 'Expired' end when s.cancel_at_end then 'Cancellation scheduled' else 'Active' end as status
 from clinic_subscriptions s join subscription_plans p on p.id=s.plan_id where s.organization_id=$1 order by s.starts_on desc,s.ends_on desc`,
    [clinic],
  );
}
export async function mutateSubscription(
  db: Pool,
  clinic: string,
  actor: string,
  action:
    | { type: "Assigned"; plan: string }
    | {
        type: "Renewed" | "Cancellation scheduled";
        id: string;
        revision: number;
      },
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
      throw new NotFoundException("Clinic unavailable");
    if (
      (
        await c.query(
          "select 1 from subscription_invoices i join clinic_subscriptions s on s.id=i.subscription_id where s.organization_id=$1 and i.kind='Renewal' and i.status='Open' and i.checkout_started",
          [clinic],
        )
      ).rowCount
    )
      throw new ConflictException(
        "A renewal checkout is awaiting payment reconciliation.",
      );
    if (
      (
        await c.query(
          "select 1 from clinic_autopay m join clinic_subscriptions s on s.id=m.subscription_id where s.organization_id=$1 and m.status not in ('Cancelled','Completed','Expired')",
          [clinic],
        )
      ).rowCount
    )
      throw new ConflictException(
        "Cancel clinic autopay before changing this term.",
      );
    let result;
    if (action.type === "Assigned") {
      if (
        (
          await c.query(
            `select id from clinic_subscriptions where organization_id=$1 and ends_on>${today}`,
            [clinic],
          )
        ).rowCount
      )
        throw new ConflictException(
          "Clinic already has a current subscription.",
        );
      result = await c.query(
        `insert into clinic_subscriptions(organization_id,plan_id,starts_on,ends_on) select $1,id,${today},(${today}+make_interval(months=>term_months))::date from subscription_plans where id=$2 returning id,revision,ends_on::text`,
        [clinic, action.plan],
      );
      if (!result.rowCount) throw new NotFoundException("Plan unavailable");
    } else {
      result = await c.query(
        `update clinic_subscriptions s set revision=s.revision+1,${action.type === "Renewed" ? "ends_on=(s.ends_on+make_interval(months=>p.term_months))::date" : "cancel_at_end=true"} from subscription_plans p where s.plan_id=p.id and s.id=$1 and s.organization_id=$2 and s.revision=$3 and s.ends_on>${today} and not s.cancel_at_end returning s.id,s.revision,s.ends_on::text`,
        [action.id, clinic, action.revision],
      );
      if (!result.rowCount)
        throw new ConflictException(
          "Subscription changed or is no longer eligible. Refresh and check its status.",
        );
    }
    const row = result.rows[0];
    if (action.type === "Assigned") await initialInvoice(c, row.id);
    else
      await c.query(
        "update subscription_invoices set status='Void' where subscription_id=$1 and kind='Renewal' and status='Open'",
        [row.id],
      );
    await c.query(
      "insert into subscription_events(subscription_id,revision,actor,action,ends_on) values($1,$2,$3,$4,$5)",
      [row.id, row.revision, actor, action.type, row.ends_on],
    );
    await c.query("commit");
    return row;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}
