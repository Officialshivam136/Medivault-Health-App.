import { z } from "zod";
import type { Pool } from "pg";
const text = (limit: number) => z.string().trim().min(1).max(limit);
const bloodGroups = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
export const patientProfileInput = z
  .object({
    name: text(200),
    birth_date: z.iso
      .date()
      .refine(
        (value) => value <= new Date().toISOString().slice(0, 10),
        "Birth date cannot be in the future",
      )
      .nullable(),
    blood_group: z.enum(bloodGroups).nullable(),
    allergies: z
      .array(
        z
          .object({
            name: text(120),
            reaction: z.string().trim().max(240),
            severity: z.enum(["Unknown", "Mild", "Moderate", "Severe"]),
          })
          .strict(),
      )
      .max(40),
  })
  .strict();
export async function readProfile(db: Pool, id: string) {
  const {
    rows: [profile],
  } = await db.query(
    "select a.name,a.phone,p.birth_date::text,p.blood_group,coalesce(p.allergies,'[]'::jsonb) as allergies from accounts a left join patient_profiles p on p.patient_id=a.id where a.id=$1 and a.role='patient'",
    [id],
  );
  return profile;
}
export async function saveProfile(
  db: Pool,
  id: string,
  profile: z.infer<typeof patientProfileInput>,
) {
  const result = await db.query(
    `with changed as (
 update accounts set name=$2 where id=$1 and role='patient' returning id,name,phone
 ), saved as (
 insert into patient_profiles(patient_id,birth_date,blood_group,allergies)
 select id,$3,$4,$5 from changed
 on conflict(patient_id) do update set birth_date=excluded.birth_date,blood_group=excluded.blood_group,allergies=excluded.allergies,updated_at=now()
 returning birth_date::text,blood_group,allergies
 )
 select changed.name,changed.phone,saved.* from changed cross join saved`,
    [
      id,
      profile.name,
      profile.birth_date,
      profile.blood_group,
      JSON.stringify(profile.allergies),
    ],
  );
  return result.rows[0];
}
