import {
  BadRequestException, ConflictException, ForbiddenException, NotFoundException,
} from "@nestjs/common";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { notify, retireReminder } from "./notifications.js";

type Actor = { id: string; role: string; verified: boolean };
const minute = 60000;
const timestamp = z.iso.datetime({ offset: true }).transform(value => new Date(value));
const slotInput = z.object({
  starts_at: timestamp,
  count: z.number().int().min(1).max(16).default(1),
  membership_id: z.uuid().optional(),
}).strict();
export const booking = z.object({ slot_id: z.uuid(), follow_up_id: z.uuid().optional() }).strict();
export const reminderInput = z.object({ due_at: timestamp }).strict();
const display = (date: Date) => date.toLocaleString("en-IN", {
  day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata",
}) + " IST";

export function careRole(a: Actor) {
  if (a.role !== "patient" && !(a.role === "doctor" && a.verified)) throw new ForbiddenException();
  return a;
}

async function transaction<T>(db: Pool, fn: (c: PoolClient) => Promise<T>) {
  const c = await db.connect();
  try {
    await c.query("begin");
    const value = await fn(c);
    await c.query("commit");
    return value;
  } catch (error) {
    await c.query("rollback");
    if ((error as { code?: string }).code === "23505")
      throw new ConflictException("That time is already taken. Refresh and choose another time.");
    throw error;
  } finally {
    c.release();
  }
}

export async function publishSlots(db: Pool, doctor: string, body: unknown) {
  const { starts_at, count, membership_id } = slotInput.parse(body);
  if (starts_at.getTime() % (30 * minute) || starts_at.getTime() <= Date.now() ||
      starts_at.getTime() > Date.now() + 366 * 86400000)
    throw new BadRequestException("Choose a future half-hour slot within a year.");
  return transaction(db, async c => {
    const result = await c.query(
      "select clinic from accounts where id=$1 and role='doctor' and verified for share", [doctor]);
    if (!result.rowCount) throw new ForbiddenException();
    let clinic = result.rows[0].clinic || "Individual practice";
    if (membership_id) {
      const membership = await c.query(
        `select o.name,o.city from organization_memberships m join organizations o on o.id=m.organization
         where m.id=$1 and m.doctor=$2 and m.removed_at is null for share of m`, [membership_id, doctor]);
      if (!membership.rowCount) throw new ForbiddenException("Active clinic membership required");
      clinic = membership.rows[0].name + " · " + membership.rows[0].city;
    }
    return (await c.query(
      `insert into appointment_slots(doctor,clinic,starts_at,membership_id)
       select $1,$2,$3::timestamptz+i*interval '30 minutes',$4 from generate_series(0,$5::int-1) i
       returning id,starts_at,clinic`, [doctor, clinic, starts_at, membership_id, count],
    )).rows;
  });
}

const activeSlot = `s.withdrawn_at is null and s.starts_at>now() and d.verified and d.role='doctor'
  and (s.membership_id is null or exists(select 1 from organization_memberships m
    where m.id=s.membership_id and m.doctor=d.id and m.removed_at is null))`;

export async function calendar(db: Pool, viewer: Actor, summary = false) {
  const a = careRole(viewer);
  const doctor = a.role === "doctor";
  const [slots, visits, followUps] = await Promise.all([
    summary ? { rows: [] } : db.query(`select s.id,s.doctor as doctor_id,d.name as doctor,s.clinic,s.starts_at,s.membership_id,
      (select specialization from doctor_applications where doctor=d.id and status='Approved') as specialization,
      (select o.city from organization_memberships m join organizations o on o.id=m.organization where m.id=s.membership_id) as city
      from appointment_slots s join accounts d on d.id=s.doctor
      where ${activeSlot} and (not $2::boolean or s.doctor=$1)
      and not exists(select 1 from appointments x where x.status='Booked' and
        (x.slot_id=s.id or (x.patient=$1 and x.starts_at=s.starts_at)))
      order by s.starts_at,d.name,s.id`, [a.id, doctor]),
    db.query(`select a.id, a.starts_at, a.status, a.follow_up_id, a.doctor doctor_id,
      d.name doctor,s.clinic,case when $2 then p.name end patient,
      case when $2 and a.status='Booked' then p.health_id end health_id,
      s.membership_id
      from appointments a join appointment_slots s on s.id=a.slot_id
      join accounts p on p.id=a.patient join accounts d on d.id=a.doctor
      where (case when $2::boolean then a.doctor=$1 else a.patient=$1 end)
        and (not $3::boolean or (a.status='Booked' and a.starts_at>now()))
      order by (a.status='Booked') desc, case when a.status='Booked' then a.starts_at end, a.starts_at desc`,
      [a.id, doctor, summary]),
    doctor ? { rows: [] } : db.query(`select f.id,f.doctor as doctor_id,d.name doctor,f.due_at,f.status,
      f.consultation_id from follow_ups f left join accounts d on d.id=f.doctor
      where f.patient=$1 and (not $2::boolean or f.status='Open') order by f.due_at`, [a.id, summary]),
  ]);
  return { slots: slots.rows, appointments: visits.rows, follow_ups: followUps.rows };
}

export async function withdraw(db: Pool, doctor: string, id: string) {
  return transaction(db, async c => {
    const slot = await c.query(
      "select id from appointment_slots where id=$1 and doctor=$2 and withdrawn_at is null and starts_at>now() for update",
      [id, doctor]);
    if (!slot.rowCount) throw new NotFoundException();
    if ((await c.query("select 1 from appointments where slot_id=$1 and status='Booked'", [id])).rowCount)
      throw new ConflictException("Cancel the booked visit first.");
    await c.query("update appointment_slots set withdrawn_at=now() where id=$1", [id]);
    return { withdrawn: true };
  });
}

async function scheduleFollowUp(c: PoolClient, patient: string, id: string, when: Date) {
  await notify(c, patient, "Follow-up reminder", "Your follow-up is due. Book a visit or mark it done.",
    "Appointments", { id, at: when });
}

export async function createFollowUp(
  c: PoolClient, patient: string, when: Date, source?: { doctor: string; consultation: string },
) {
  if (when.getTime() <= Date.now()) throw new BadRequestException("Choose a future follow-up time.");
  const { rows: [row] } = await c.query(
    "insert into follow_ups(patient,due_at,doctor,consultation_id) values($1,$2,$3,$4) returning id,due_at,status",
    [patient, when, source?.doctor, source?.consultation],
  );
  await scheduleFollowUp(c, patient, row.id, when);
  if (source) await notify(c, patient, "Follow-up recommended",
    "Your clinician recommended a follow-up on " + display(when) + ".", "Appointments");
  return row;
}

export const personalReminder = (db: Pool, patient: string, when: Date) =>
  transaction(db, c => createFollowUp(c, patient, when));

export async function resolveFollowUp(db: Pool, patient: string, id: string, status: "Done" | "Dismissed") {
  return transaction(db, async c => {
    const row = await c.query(
      "update follow_ups set status=$3 where id=$1 and patient=$2 and status='Open' returning id,status",
      [id, patient, status]);
    if (!row.rowCount) throw new NotFoundException("Follow-up unavailable");
    await retireReminder(c, id);
    return row.rows[0];
  });
}

async function bookedVisit(c: PoolClient, id: string, accountId: string) {
  const row = (await c.query(
    `select a.*,s.clinic,s.membership_id from appointments a join appointment_slots s on s.id=a.slot_id
     where a.id=$1 and (a.doctor=$2 or a.patient=$2) for update of a`, [id, accountId])).rows[0];
  if (!row) throw new NotFoundException();
  if (row.status !== "Booked") throw new ConflictException("Appointment has already changed.");
  return row;
}

export async function reserve(db: Pool, patient: string, input: z.infer<typeof booking>, oldId?: string) {
  return transaction(db, async c => {
    // Lock the membership before its visits, in the same order as clinic removal.
    await c.query(
      `select m.id from organization_memberships m join appointment_slots s on s.membership_id=m.id
       where s.id=$1 and m.removed_at is null for share of m`, [input.slot_id]);
    const old = oldId ? await bookedVisit(c, oldId, patient) : null;
    if (old && (old.starts_at.getTime() <= Date.now() || old.slot_id === input.slot_id))
      throw new ConflictException("Choose another time before the appointment begins.");
    const slot = (await c.query(
      `select s.*,d.name from appointment_slots s join accounts d on d.id=s.doctor
       where s.id=$1 and ${activeSlot} for update of s for share of d`, [input.slot_id])).rows[0];
    if (!slot) throw new ConflictException("This slot is no longer available.");
    if (old && (slot.doctor !== old.doctor || slot.membership_id !== old.membership_id))
      throw new BadRequestException("Choose the original doctor and clinic to reschedule.");
    if (old) {
      await c.query("update appointments set status='Rescheduled' where id=$1", [old.id]);
      await retireReminder(c, old.id);
    } else if (input.follow_up_id) {
      const linked = await c.query(
        `update follow_ups set status='Booked' where id=$1 and patient=$2 and status='Open'
         and (doctor is null or doctor=$3) returning id`, [input.follow_up_id, patient, slot.doctor]);
      if (!linked.rowCount) throw new ConflictException("Follow-up unavailable for this doctor.");
      await retireReminder(c, input.follow_up_id);
    }
    const visit = (await c.query(
      `insert into appointments(patient,doctor,slot_id,starts_at,follow_up_id)
       values($1,$2,$3,$4,$5) returning id,status,starts_at`,
      [patient, slot.doctor, slot.id, slot.starts_at, old ? old.follow_up_id : input.follow_up_id])).rows[0];
    const title = old ? "Appointment rescheduled" : "Appointment booked";
    const time = display(slot.starts_at);
    await notify(c, patient, title, slot.name + " · " + slot.clinic + " · " + time, "Appointments");
    await notify(c, slot.doctor, title, slot.clinic + " · " + time, "Appointments");
    // Avoid an immediate duplicate for a booking made close to its start.
    const remaining = slot.starts_at.getTime() - Date.now();
    const lead = remaining > 1440 * minute ? 1440 : remaining > 60 * minute ? 60 : 10;
    if (remaining > lead * minute)
      await notify(c, patient, "Appointment reminder", slot.name + " · " + time, "Appointments",
        { id: visit.id, at: new Date(slot.starts_at.getTime() - lead * minute), expires: slot.starts_at });
    return visit;
  });
}

async function cancelVisit(c: PoolClient, visit: {
  id: string; slot_id: string; patient: string; doctor: string; starts_at: Date; follow_up_id: string | null;
}, closeSlot: boolean) {
  await c.query("update appointments set status='Cancelled' where id=$1", [visit.id]);
  if (closeSlot) await c.query("update appointment_slots set withdrawn_at=now() where id=$1", [visit.slot_id]);
  await retireReminder(c, visit.id);
  if (visit.follow_up_id) {
    const { rows: [follow] } = await c.query(
      "update follow_ups set status='Open' where id=$1 returning due_at", [visit.follow_up_id]);
    await scheduleFollowUp(c, visit.patient, visit.follow_up_id, new Date(Math.max(Date.now(), follow.due_at.getTime())));
  }
  for (const participant of [visit.doctor, visit.patient])
    await notify(c, participant, "Appointment cancelled", display(visit.starts_at), "Appointments");
}

export async function changeVisit(db: Pool, actor: Actor, id: string, action: "cancel" | "complete") {
  careRole(actor);
  return transaction(db, async c => {
    const visit = await bookedVisit(c, id, actor.id);
    if (action === "cancel") {
      if (visit.starts_at.getTime() <= Date.now()) throw new ConflictException("The visit has already started.");
      await cancelVisit(c, visit, actor.role === "doctor");
      return { status: "Cancelled" };
    }
    if (actor.role !== "doctor") throw new ForbiddenException();
    if (visit.starts_at.getTime() > Date.now()) throw new ConflictException("The visit has not started yet.");
    await c.query("update appointments set status='Completed' where id=$1", [id]);
    if (visit.follow_up_id) await c.query("update follow_ups set status='Done' where id=$1", [visit.follow_up_id]);
    await retireReminder(c, id);
    await notify(c, visit.patient, "Visit completed", display(visit.starts_at), "Appointments");
    return { status: "Completed" };
  });
}

export async function closeMembershipSchedule(c: PoolClient, membership: string) {
  const result = await c.query(
    `select a.* from appointments a join appointment_slots s on s.id=a.slot_id
     where s.membership_id=$1 and a.status='Booked' and a.starts_at>now() order by a.id for update of a`,
    [membership]);
  for (const visit of result.rows) await cancelVisit(c, visit, false);
  await c.query(
    "update appointment_slots set withdrawn_at=now() where membership_id=$1 and starts_at>now() and withdrawn_at is null",
    [membership]);
}
