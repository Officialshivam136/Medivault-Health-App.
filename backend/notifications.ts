import { NotFoundException } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";

type Target = "Appointments" | "Sharing" | "Records" | "Family" | "Medications";
type DB = Pool | PoolClient;
export const notificationId = z.string().regex(/^[1-9][0-9]{0,17}$/);
export const notificationFilter = z.object({
  before: notificationId.optional(),
  unread: z.literal("1").optional(),
}).strict();

export async function notify(
  db: DB, recipient: string, kind: string, message: string, target: Target,
  reminder?: { id: string; at: Date; expires?: Date },
  grantId?: string,
) {
  await db.query(
    `insert into notifications(recipient,kind,message,target,reminder_for,available_at,expires_at,grant_id)
     values ($1,$2,$3,$4,$5,coalesce($6,now()),$7,$8)`,
    [recipient, kind, message, target, reminder?.id, reminder?.at, reminder?.expires, grantId],
  );
}

export async function retireReminder(db: DB, id: string) {
  await db.query("update notifications set retired_at=now() where reminder_for=$1 and retired_at is null", [id]);
}

// The delivery time is persisted with the original event. A process restart cannot re-send it.
const visible = `recipient=$1 and retired_at is null and available_at<=now()
  and (expires_at is null or expires_at>now())
  and ((reminder_for is null and medication_id is null) or (select reminders_enabled from accounts where id=$1))`;

export async function inbox(db: Pool, account: string, query: z.infer<typeof notificationFilter>) {
  const result = await db.query(
    `select reminders_enabled,
       (select count(*)::integer from notifications where ${visible} and read_at is null) unread_count,
       coalesce((select json_agg(page) from (
         select id::text,kind,message,target,available_at,read_at from notifications n
         where ${visible} and (not $2::boolean or read_at is null)
         and ($3::bigint is null or (available_at,n.id) <
           (select available_at,id from notifications where recipient=$1 and id=$3))
         order by available_at desc,n.id desc limit 31
       ) page),'[]') items
     from accounts where id=$1`,
    [account, !!query.unread, query.before],
  );
  const row = result.rows[0];
  const next_cursor = row.items.length > 30 ? row.items[29].id : null;
  return { ...row, items: row.items.slice(0, 30), next_cursor };
}

export async function markNotifications(db: Pool, account: string, id?: string) {
  const result = await db.query(
    `update notifications set read_at=coalesce(read_at,now())
     where ${visible} and (($2::bigint is null and read_at is null) or id=$2)`,
    [account, id],
  );
  if (id && !result.rowCount) throw new NotFoundException();
  return { read: true };
}
