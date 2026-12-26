import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { createHash } from "node:crypto";
import { z } from "zod";
import { createFollowUp } from "./appointments.js";
import { notify } from "./notifications.js";
const short = z.string().trim().min(1).max(200);
export const prescriptionItem = z
  .object({
    medicine: short,
    strength: short,
    dose: short,
    frequency: short,
    route: short,
    duration: short,
    instructions: z.string().trim().max(1000),
  })
  .strict();
export const encounter = z
  .object({
    submission_id: z.uuid(),
    date: z.iso.date(),
    complaint: short,
    diagnosis: short,
    notes: z.string().trim().max(10000),
    observations: z.string().trim().max(2000),
    follow_up_date: z.iso.date().optional(),
    items: z.array(prescriptionItem).max(30).default([]),
  })
  .strict();
export async function recordEncounter(
  c: PoolClient,
  grantId: string,
  g: {
    patient: string;
    organization?: string;
    doctor: string;
    allow_treatment: boolean;
    categories: string[];
    start_date: string;
    end_date: string;
  },
  b: z.infer<typeof encounter>,
) {
  if (
    !g.allow_treatment ||
    !g.categories.includes("Consultation") ||
    (b.items.length && !g.categories.includes("Prescription"))
  )
    throw new ForbiddenException("Treatment permission required");
  if (
    b.date < g.start_date ||
    b.date > g.end_date ||
    b.date > new Date().toISOString().slice(0, 10)
  )
    throw new BadRequestException("Consultation date outside permitted range");
  const hash = createHash("sha256").update(JSON.stringify(b)).digest("hex");
  const prior = (
    await c.query(
      "select id,prescription_id,payload_hash from consultations where grant_id=$1 and submission_id=$2",
      [grantId, b.submission_id],
    )
  ).rows[0];
  if (prior) {
    if (prior.payload_hash !== hash)
      throw new ConflictException("Submission ID already used");
    return { id: prior.id, prescription_id: prior.prescription_id };
  }
  const {
    rows: [identity],
  } = await c.query(
    "select d.id as doctor_id,d.name as doctor,d.clinic,d.registration_number,p.name as patient,p.health_id from accounts d,accounts p where d.id=$1 and d.role='doctor' and d.verified and p.id=$2 for share of d,p",
    [g.doctor, g.patient],
  );
  if (!identity) throw new ForbiddenException();
  if (b.items.length && !identity.registration_number)
    throw new BadRequestException(
      "Clinician registration details required for prescribing",
    );
  if (b.follow_up_date && b.follow_up_date <= b.date)
    throw new BadRequestException("Follow-up must be after the consultation date.");
  const insert = async (
    category: string,
    title: string,
    note: string,
    clinical: object,
  ) =>
    (
      await c.query(
        "insert into records(patient,category,title,note,provider,date,source,clinical) values($1,$2,$3,$4,$5,$6,'Clinician-authored',$7) returning id",
        [
          g.patient,
          category,
          title,
          note,
          identity.doctor,
          b.date,
          {
            ...identity,
            clinic: g.organization ?? identity.clinic,
            ...clinical,
          },
        ],
      )
    ).rows[0].id as string;
  const id = await insert("Consultation", b.complaint, b.notes, {
    diagnosis: b.diagnosis,
    observations: b.observations,
    follow_up_date: b.follow_up_date,
  });
  const prescription_id = b.items.length
    ? await insert("Prescription", "Prescription · " + b.complaint, "", {
        consultation_id: id,
        items: b.items,
      })
    : null;
  await c.query(
    "insert into consultations(id,grant_id,submission_id,payload_hash,prescription_id) values($1,$2,$3,$4,$5)",
    [id, grantId, b.submission_id, hash, prescription_id],
  );
  await notify(c, g.patient, prescription_id ? "New prescription" : "New consultation",
    prescription_id ? "Your consultation and prescription are in Records." : "Your consultation is in Records.", "Records");
  if (b.follow_up_date)
    await createFollowUp(c, g.patient, new Date(b.follow_up_date + "T09:00:00+05:30"),
      { doctor: g.doctor, consultation: id });
  return { id, prescription_id };
}
