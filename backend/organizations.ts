import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import type { Pool } from "pg";
import { z } from "zod";
import { closeMembershipSchedule } from "./appointments.js";
import { notify } from "./notifications.js";

const label = z.string().trim().min(1).max(200);
export const clinicInput = z.object({ name: label, city: label }).strict();
export const affiliationInput = z
  .object({
    doctor_id: z.uuid(),
    can_manage_billing: z.boolean().default(false),
  })
  .strict();
export async function createClinic(
  db: Pool,
  input: z.infer<typeof clinicInput>,
) {
  const result = await db.query(
    "insert into organizations(name,city) values($1,$2) on conflict do nothing returning id,name,city",
    [input.name, input.city],
  );
  if (!result.rowCount)
    throw new ConflictException(
      "A clinic with this name already exists in this city.",
    );
  return result.rows[0];
}
export async function addMembership(
  db: Pool,
  clinic: string,
  doctor: string,
  admin: string,
  billing: boolean,
) {
  if (
    !(await db.query("select id from organizations where id=$1", [clinic]))
      .rowCount
  )
    throw new NotFoundException("Clinic unavailable");
  const result = await db.query(
    "insert into organization_memberships(organization,doctor,added_by,can_manage_billing) select $1,id,$3,$4 from accounts where id=$2 and role='doctor' and verified on conflict do nothing returning id",
    [clinic, doctor, admin, billing],
  );
  if (!result.rowCount)
    throw new ConflictException(
      "Select an approved doctor who is not already a member.",
    );
  return result.rows[0];
}
export async function removeMembership(
  db: Pool,
  clinic: string,
  id: string,
  admin: string,
) {
  const c = await db.connect();
  try {
    await c.query("begin");
    const result = await c.query(
      "update organization_memberships set removed_at=now(),removed_by=$3 where id=$1 and organization=$2 and removed_at is null returning id",
      [id, clinic, admin],
    );
    if (!result.rowCount) throw new NotFoundException("Active membership unavailable");
    await closeMembershipSchedule(c, id);
    await c.query("commit");
    return result.rows[0];
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}
export async function requestGrant(
  db: Pool,
  doctor: string,
  input: {
    membership_id?: string;
    health_id: string;
    purpose: string;
    categories: string[];
    from: string;
    until: string;
    expiry: string;
    allow_treatment: boolean;
  },
) {
  const c = await db.connect();
  try {
    await c.query("begin");
    if (input.membership_id) {
      const membership = await c.query(
        "select id from organization_memberships where id=$1 and doctor=$2 and removed_at is null for share",
        [input.membership_id, doctor],
      );
      if (!membership.rowCount)
        throw new ForbiddenException("Active clinic membership required");
    }
    const q = await c.query(
      "insert into grants(patient,doctor,purpose,categories,start_date,end_date,expiry,allow_treatment,membership_id) select id,$2,$3,$4,$5,$6,$7,$8,$9 from accounts where health_id=$1 and role='patient' returning id,status,patient",
      [
        input.health_id,
        doctor,
        input.purpose,
        input.categories,
        input.from,
        input.until,
        input.expiry,
        input.allow_treatment,
        input.membership_id ?? null,
      ],
    );
    if (!q.rowCount) throw new NotFoundException("Patient unavailable");
    await notify(c, q.rows[0].patient, "Access requested",
      "A verified clinician requested access to your records.", "Sharing", undefined, q.rows[0].id);
    await c.query("commit");
    return { id: q.rows[0].id, status: q.rows[0].status };
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}
