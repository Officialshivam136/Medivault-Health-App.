import { scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { UnauthorizedException } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";

const derive = promisify(scrypt);
const request = z
  .object({
    action: z.enum(["export", "request-deletion", "cancel-deletion", "logout-all"]),
    password: z.string().min(10).max(128),
  })
  .strict();

async function snapshot(c: PoolClient, id: string) {
  const rows = async (sql: string) => (await c.query(sql, [id])).rows;
  // Explicit allowlists. Never include password material, storage IDs, other
  // patients' data, caregiver notes on dependants, or session/push credentials.
  return {
    format: "medivault.patient.v1",
    created_at: new Date().toISOString(),
    account: (await rows("select name,phone,email,health_id,reminders_enabled from accounts where id=$1"))[0],
    profile:
      (await rows("select birth_date,blood_group,allergies from patient_profiles where patient_id=$1"))[0] ??
      null,
    conditions: await rows(
      "select name,status,onset_date,resolved_date,note from conditions where patient=$1",
    ),
    records: await rows(
      "select id,title,category,provider,date,note,source,filename,mime,clinical,revision from records where patient=$1",
    ),
    medications: await rows(
      "select name,strength,frequency,start_date,active,reminder_times from medications where patient=$1",
    ),
    consents:
      await rows(`select a.name as doctor,g.purpose,g.status,g.categories,g.start_date,g.end_date,g.expiry,g.allow_treatment
      from grants g join accounts a on a.id=g.doctor where patient=$1`),
    appointments: await rows(
      `select a.name as doctor,b.starts_at,b.status from appointments b join accounts a on a.id=b.doctor where b.patient=$1`,
    ),
    follow_ups: await rows("select due_at,status from follow_ups where patient=$1"),
  };
}

export async function managePrivacy(db: Pool, id: string, input: unknown) {
  const { action, password } = request.parse(input);
  const c = await db.connect();
  try {
    await c.query("begin isolation level repeatable read");
    const account = (
      await c.query("select password from accounts where id=$1 and role='patient' for update", [id])
    ).rows[0];
    if (!account) throw new UnauthorizedException();
    const [salt, hash] = account.password.split(":");
    if (!timingSafeEqual((await derive(password, salt, 64)) as Buffer, Buffer.from(hash, "hex")))
      throw new UnauthorizedException("Confirm your current password.");
    let result: unknown = { ok: true };
    if (action === "export") result = await snapshot(c, id);
    if (action === "request-deletion")
      await c.query("insert into account_closures(patient) values($1) on conflict do nothing", [id]);
    if (action === "cancel-deletion")
      await c.query(
        "update account_closures set cancelled_at=now() where patient=$1 and cancelled_at is null",
        [id],
      );
    if (action === "logout-all") {
      await c.query("delete from sessions where account=$1", [id]);
      await c.query("delete from push_devices where patient=$1", [id]);
    }
    await c.query("insert into audit(actor,event) values($1,$2)", [id, "privacy." + action]);
    await c.query("commit");
    return result;
  } catch (error) {
    await c.query("rollback");
    throw error;
  } finally {
    c.release();
  }
}
