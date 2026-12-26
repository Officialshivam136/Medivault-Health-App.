import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Pool, PoolClient } from "pg";
import { randomBytes, createHash } from "node:crypto";
import QRCode from "qrcode";
import { z } from "zod";
import { readProfile } from "./patient-profile.js";
import { notify } from "./notifications.js";

const text = (limit: number) => z.string().trim().min(1).max(limit);
async function transaction<T>(db: Pool, work: (c: PoolClient) => Promise<T>) {
  const c = await db.connect();
  try {
    await c.query("begin");
    const result = await work(c);
    await c.query("commit");
    return result;
  } catch (e) {
    await c.query("rollback");
    if ((e as { code?: string }).code === "23505")
      throw new ConflictException("This request already exists.");
    throw e;
  } finally {
    c.release();
  }
}

// Keep a rolling three-day window. Rows survive restarts, including when no phone is registered.
export async function scheduleMedicines(db: Pool | PoolClient, id?: string) {
  await db.query(
    `with current_meds as (
    select * from medications where active and cardinality(reminder_times)>0
      and ($1::uuid is null or id=$1) order by id for share
  ), due as (
    select m.id,m.patient,m.name,
      (((now() at time zone 'Asia/Kolkata')::date + day_no) + t::time) at time zone 'Asia/Kolkata' as at_time
    from current_meds m cross join lateral unnest(m.reminder_times) as t
    cross join generate_series(0,2) as day_no
    where (now() at time zone 'Asia/Kolkata')::date + day_no >= m.start_date
  )
  insert into notifications(recipient,kind,message,target,available_at,expires_at,medication_id)
  select patient,'Medicine reminder','Scheduled reminder for '||name||'.','Medications',at_time,at_time+interval '1 hour',id
  from due where at_time > now() on conflict do nothing`,
    [id ?? null],
  );
}

export async function setMedicine(db: Pool, patient: string, id: string, body: unknown, status = false) {
  const times = status
    ? null
    : z
        .object({
          times: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)).max(6),
        })
        .strict()
        .parse(body).times;
  const active = status ? z.object({ active: z.boolean() }).strict().parse(body).active : null;
  return transaction(db, async (c) => {
    const result = await c.query(
      `update medications set active=coalesce($3,active),
        reminder_times=case when $3::boolean=false then '{}'::text[] else coalesce($4,reminder_times) end
      where id=$1 and patient=$2 and ($3::boolean is not null or active)
      returning id,name,strength,frequency,start_date::text,active,reminder_times,'Patient-reported' as source`,
      [z.uuid().parse(id), patient, active, times ? [...new Set(times)].sort() : null],
    );
    if (!result.rowCount) throw new NotFoundException("Current medication unavailable.");
    await c.query(
      "update notifications set retired_at=now() where medication_id=$1 and retired_at is null and expires_at>now()",
      [id],
    );
    await scheduleMedicines(c, id);
    return result.rows[0];
  });
}

export async function familyList(db: Pool, owner: string) {
  return (
    await db.query(
      `select f.id,f.relationship,f.expires_at, f.patient=$1 as incoming,
    case when f.expires_at<=now() then 'Expired' else f.status end as status,
    case when f.patient=$1 then c.name when f.status='Approved' and f.expires_at>now() then p.name
      else f.nickname end as name
    from family_profiles f join accounts c on c.id=f.caregiver left join accounts p on p.id=f.patient
    where $1 in (f.caregiver,f.patient) and f.status<>'Closed' order by f.created_at desc`,
      [owner],
    )
  ).rows;
}

export async function addFamily(db: Pool, owner: string, body: unknown) {
  const data = z
    .discriminatedUnion("type", [
      z
        .object({
          type: z.literal("dependent"),
          name: text(100),
          relationship: text(60),
          guardian: z.literal(true),
        })
        .strict(),
      z.object({ type: z.literal("request"), health_id: text(100), relationship: text(60) }).strict(),
    ])
    .parse(body);
  return transaction(db, async (c) => {
    if (data.type === "dependent")
      return (
        await c.query(
          `insert into family_profiles(caregiver,nickname,relationship,status)
      values($1,$2,$3,'Managed') returning id,status`,
          [owner, data.name, data.relationship],
        )
      ).rows[0];
    const link = (
      await c.query(
        `insert into family_profiles(caregiver,patient,relationship,status,expires_at)
      select $1,id,$2,'Pending',now()+interval '7 days' from accounts
      where role='patient' and id<>$1 and health_id=$3 returning id,status,patient`,
        [owner, data.relationship, data.health_id.toUpperCase()],
      )
    ).rows[0];
    if (!link) throw new NotFoundException("Family account unavailable.");
    await notify(
      c,
      link.patient,
      "Family request",
      "Review a request to view your wallet overview.",
      "Family",
    );
    return { id: link.id, status: link.status };
  });
}

export async function changeFamily(db: Pool, owner: string, id: string, body: unknown) {
  const { action } = z
    .object({ action: z.enum(["approve", "close"]) })
    .strict()
    .parse(body);
  const result = await db.query(
    `update family_profiles set status=case when $3::boolean then 'Approved' else 'Closed' end,
    expires_at=case when $3::boolean then now()+interval '30 days' else now() end
    where id=$1 and (($3::boolean and patient=$2 and status='Pending' and expires_at>now())
    or (not $3 and $2 in (patient,caregiver) and status<>'Closed')) returning id,status`,
    [z.uuid().parse(id), owner, action === "approve"],
  );
  if (!result.rowCount) throw new NotFoundException("Request no longer available.");
  return result.rows[0];
}

export async function familyView(db: Pool, owner: string, id: string) {
  return transaction(db, async (c) => {
    const row = (
      await c.query(
        `select patient from family_profiles where id=$1 and caregiver=$2 and
      (status='Managed' or (status='Approved' and expires_at>now())) for share`,
        [z.uuid().parse(id), owner],
      )
    ).rows[0];
    if (!row) throw new NotFoundException("Access unavailable.");
    if (!row.patient)
      return (
        await c.query(
          `select title,kind,note,recorded_on::text as date from family_notes
      where profile=$1 order by recorded_on desc,id`,
          [id],
        )
      ).rows;
    // A family link only discloses the fields the patient approved. Attachments and clinical notes stay private.
    const result = await c.query(
      `select title,category as kind,date::text,'' as note from records where patient=$1
      union all select name,'Current medication',start_date::text,strength||' · '||frequency
      from medications where active and patient=$1 order by date desc`,
      [row.patient],
    );
    await c.query("insert into audit(actor,event) values($1,$2)", [owner, "family.view." + id]);
    return result.rows;
  });
}

export async function familyNote(db: Pool, owner: string, id: string, body: unknown) {
  const b = z
    .object({
      title: text(160),
      kind: z.enum(["Report", "Medication", "Visit"]),
      note: z.string().trim().max(2000),
      date: z.iso.date(),
    })
    .strict()
    .parse(body);
  const result = await db.query(
    `insert into family_notes(profile,title,kind,note,recorded_on)
    select id,$3,$4,$5,$6 from family_profiles where id=$1 and caregiver=$2 and status='Managed' returning id`,
    [z.uuid().parse(id), owner, b.title, b.kind, b.note, b.date],
  );
  if (!result.rowCount) throw new NotFoundException();
  return result.rows[0];
}

const digest = (token: string) => createHash("sha256").update(token).digest("hex");
export async function issueEmergency(db: Pool, owner: string, body: unknown) {
  const b = z
    .object({
      name: z.boolean(),
      blood_group: z.boolean(),
      allergies: z.boolean(),
      contact: z.string().trim().max(100),
      days: z.number().int().min(1).max(30),
      consent: z.literal(true),
    })
    .strict()
    .parse(body);
  const profile = await readProfile(db, owner);
  const snapshot = {
    ...(b.name && { name: profile.name }),
    ...(b.blood_group && profile.blood_group && { blood_group: profile.blood_group }),
    ...(b.allergies && profile.allergies.length && { allergies: profile.allergies }),
    ...(b.contact && { contact: b.contact }),
  };
  if (!Object.keys(snapshot).length)
    throw new BadRequestException("Choose a populated field or enter a contact.");
  const base =
    process.env.PUBLIC_WEB_ORIGIN || (process.env.NODE_ENV !== "production" ? "http://localhost:3000" : "");
  if (!base || (process.env.NODE_ENV === "production" && !base.startsWith("https://")))
    throw new ServiceUnavailableException("Configure PUBLIC_WEB_ORIGIN.");
  const token = randomBytes(32).toString("hex");
  const url = new URL("/emergency#" + token, base).href;
  const qr = await QRCode.toDataURL(url, { width: 360, margin: 4, errorCorrectionLevel: "M" });
  const row = (
    await db.query(
      `insert into emergency_cards(patient,digest,snapshot,expires_at) values($1,$2,$3,now()+$4::int*interval '1 day')
    on conflict(patient) do update set digest=excluded.digest,snapshot=excluded.snapshot,expires_at=excluded.expires_at,views=0
    returning expires_at`,
      [owner, digest(token), snapshot, b.days],
    )
  ).rows[0];
  return { ...row, url, qr };
}
export async function scanEmergency(db: Pool, body: unknown) {
  const { token } = z
    .object({ token: z.string().regex(/^[a-f0-9]{64}$/) })
    .strict()
    .parse(body);
  const result = await db.query(
    `update emergency_cards set views=views+1 where digest=$1 and expires_at>now()
    returning snapshot,expires_at`,
    [digest(token)],
  );
  if (!result.rowCount) throw new NotFoundException("Card expired or revoked.");
  return result.rows[0];
}
