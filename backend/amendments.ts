import { BadRequestException, ForbiddenException, NotFoundException, ConflictException } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";
import { isDeepStrictEqual } from "node:util";
import { prescriptionItem } from "./encounters.js";
import { notify } from "./notifications.js";
import { z } from "zod";

const short = z.string().trim().min(1).max(200);
export const amendment = z.discriminatedUnion("category", [
  z.object({
    category: z.literal("Consultation"), expected_revision: z.number().int().positive(),
    reason: z.string().trim().min(10).max(1000), complaint: short,
    diagnosis: short, notes: z.string().trim().max(10000),
    observations: z.string().trim().max(2000),
  }).strict(),
  z.object({
    category: z.literal("Prescription"), expected_revision: z.number().int().positive(),
    reason: z.string().trim().min(10).max(1000), items: z.array(prescriptionItem).min(1).max(30),
  }).strict(),
]);

export async function amendRecord(
  c: PoolClient, recordId: string,
  grant: { patient: string; doctor: string; allow_treatment: boolean; categories: string[]; start_date: string; end_date: string },
  input: z.infer<typeof amendment>,
) {
  if (!grant.allow_treatment || !grant.categories.includes(input.category))
    throw new ForbiddenException("Treatment permission required");
  const q = await c.query(
    `select r.id,r.title,r.note,r.clinical,r.category,r.date::text,r.revision
     from records r join consultations cs on cs.id=r.id or cs.prescription_id=r.id
     join grants original on original.id=cs.grant_id
     join accounts author on author.id=original.doctor and author.verified and author.role='doctor'
     where r.id=$1 and r.patient=$2 and original.doctor=$3 and original.patient=$2
       and r.source='Clinician-authored'
       and (r.category <> 'Prescription' or nullif(trim(author.registration_number),'') is not null)
     for update of r for share of author`,
    [recordId, grant.patient, grant.doctor],
  );
  const row = q.rows[0];
  if (!row) throw new NotFoundException();
  if (row.category !== input.category) throw new BadRequestException("Record category mismatch");
  if (row.date < grant.start_date || row.date > grant.end_date)
    throw new ForbiddenException("Record outside consent date range");
  if (row.revision !== input.expected_revision)
    throw new ConflictException("Record changed. Refresh before amending.");
  const previous = { title: row.title, note: row.note, clinical: row.clinical };
  const current = input.category === "Consultation"
    ? {
        title: input.complaint, note: input.notes,
        clinical: { ...row.clinical, diagnosis: input.diagnosis, observations: input.observations },
      }
    : {
        title: row.title, note: row.note,
        clinical: { ...row.clinical, items: input.items },
      };
  if (isDeepStrictEqual(previous, current))
    throw new BadRequestException("No clinical changes supplied");
  const revision = row.revision + 1;
  await c.query("update records set title=$2,note=$3,clinical=$4,revision=$5 where id=$1", [
    recordId, current.title, current.note, current.clinical, revision,
  ]);
  await c.query(
    "insert into record_amendments(record_id,revision,actor,reason,previous,current) values($1,$2,$3,$4,$5,$6)",
    [recordId, revision, grant.doctor, input.reason, previous, current],
  );
  await notify(c, grant.patient, input.category + " corrected",
    "Your clinician saved a correction. Review the version history in Records.", "Records");
  return { id: recordId, revision };
}

export async function amendmentHistory(c: PoolClient | Pool, recordId: string) {
  return (await c.query(
    `select h.revision,h.reason,h.previous,h.current,h.amended_at,
            h.current->'clinical'->>'doctor' as clinician
     from record_amendments h
     where h.record_id=$1 order by h.revision desc`,
    [recordId],
  )).rows;
}
