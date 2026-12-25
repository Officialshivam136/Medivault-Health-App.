import { ConflictException } from "@nestjs/common";
import type { Pool } from "pg";
import { z } from "zod";
import { attachmentSchema, decodeAttachment } from "./documents.js";
import { storeDocument } from "./document-store.js";
const field = z.string().trim().min(1).max(200);
export const profile = z
  .object({
    specialization: field,
    council: field,
    registration_number: field,
    clinic: field,
    document: attachmentSchema,
  })
  .strict();
export const applicationCols =
  "v.id,v.specialization,v.council,v.registration_number,v.clinic,v.filename,v.status,v.submitted_at,v.reviewed_at,v.review_note,a.name,a.phone";
export async function submitApplication(
  db: Pool,
  b: z.infer<typeof profile>,
  identity: { id: string } | { name: string; phone: string; password: string; email?: string; emailVerified?: boolean },
) {
  const file = await decodeAttachment(b.document),
    c = await db.connect();
  try {
    await c.query("begin");
    let doctor;
    if ("id" in identity) {
      const q = await c.query(
        "select id from accounts where id=$1 and role='doctor' and not verified for update",
        [identity.id],
      );
      if (!q.rowCount) throw new ConflictException("Application unavailable");
      doctor = identity.id;
    } else {
      const q = await c.query(
        "insert into accounts(name,phone,password,role,email,email_verified_at) values($1,$2,$3,'doctor',$4,$5) returning id",
        [identity.name, identity.phone, identity.password, identity.email || null, identity.emailVerified ? new Date() : null],
      );
      doctor = q.rows[0].id;
    }
    const q = await c.query(
      "insert into doctor_applications(doctor,specialization,council,registration_number,clinic,filename,mime,document_ref) values($1,$2,$3,$4,$5,$6,$7,$8) returning id,status",
      [
        doctor,
        b.specialization,
        b.council,
        b.registration_number,
        b.clinic,
        b.document.filename,
        file.mime,
        await storeDocument(file.bytes),
      ],
    );
    await c.query("commit");
    return { doctor, ...q.rows[0] };
  } catch (e) {
    await c.query("rollback");
    if ((e as { code: string }).code === "23505")
      throw new ConflictException("Account or application already exists");
    throw e;
  } finally {
    c.release();
  }
}
export async function review(
  db: Pool,
  id: string,
  reviewer: string,
  decision: "Approved" | "Rejected",
  note: string,
) {
  const c = await db.connect();
  try {
    await c.query("begin");
    const q = await c.query(
      "update doctor_applications set status=$2,reviewer=$3,reviewed_at=now(),review_note=$4 where id=$1 and status='Pending' returning doctor,registration_number,clinic",
      [id, decision, reviewer, note],
    );
    if (!q.rowCount)
      throw new ConflictException(
        "Application already reviewed or unavailable",
      );
    const a = q.rows[0];
    if (decision === "Approved")
      await c.query(
        "update accounts set verified=true,registration_number=$2,clinic=$3 where id=$1 and role='doctor'",
        [a.doctor, a.registration_number, a.clinic],
      );
    await c.query("commit");
    return { id, status: decision };
  } catch (e) {
    await c.query("rollback");
    if ((e as { code: string }).code === "23505")
      throw new ConflictException(
        "Registration already approved for this council",
      );
    throw e;
  } finally {
    c.release();
  }
}
