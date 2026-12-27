import { ConflictException, ForbiddenException, ServiceUnavailableException } from "@nestjs/common";
import { GoogleAuth } from "google-auth-library";
import type { Pool } from "pg";
import { z } from "zod";

export const installation = z.object({ installation: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const registration = installation.extend({
  fid: z.string().min(16).max(256).regex(/^[a-zA-Z0-9_-]+$/),
  platform: z.enum(["ios", "android"]),
  project_id: z.string().min(1).max(128),
});

export function configuredProject(env = process.env): string | undefined {
  if (!env.PUSH_PROVIDER || env.PUSH_PROVIDER === "off") return;
  if (env.PUSH_PROVIDER === "local" && env.NODE_ENV !== "production" && !env.DATABASE_URL &&
      (!env.HOST || env.HOST === "127.0.0.1"))
    return "medivault-local-test";
  if (env.PUSH_PROVIDER !== "fcm" || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(env.FIREBASE_PROJECT_ID ?? ""))
    throw Error("Configure PUSH_PROVIDER=fcm with FIREBASE_PROJECT_ID, or leave push off.");
  return env.FIREBASE_PROJECT_ID;
}

export async function registerPush(db: Pool, patient: string, session: string, body: unknown, project?: string) {
  const input = registration.parse(body);
  if (!project) throw new ServiceUnavailableException("Push delivery is not configured.");
  if (input.project_id !== project || (project === "medivault-local-test" && !input.fid.startsWith("test-")))
    throw new ConflictException("Mobile and server push configuration do not match.");
  const c = await db.connect();
  try {
    await c.query("begin");
    // Serialize registration with sign-out. Scheduled notifications still work after normal session expiry.
    const active = await c.query("select 1 from sessions where account=$1 and token=$2 and expires>now() for share",
      [patient,session]);
    if (!active.rowCount) throw new ForbiddenException();
    await c.query(
      `delete from push_devices where (installation=$1 or token=$2 or session_digest=$3)
       and (patient<>$4 or installation<>$1 or project<>$5)`,
      [input.installation,input.fid,session,patient,project]);
    const result = await c.query(
      `insert into push_devices(patient,installation,token,platform,project,session_digest)
       values($1,$2,$3,$4,$5,$6)
       on conflict(installation) do update set token=excluded.token, platform=excluded.platform,
       session_digest=excluded.session_digest, refreshed_at=now()
       where push_devices.patient=excluded.patient and push_devices.project=excluded.project returning id`,
      [patient,input.installation,input.fid,input.platform,project,session]);
    if (!result.rowCount) throw new ConflictException();
    await c.query("commit");
    return { registered:true };
  } catch (e) {
    await c.query("rollback");
    if ((e as {code?:string}).code === "23505") throw new ConflictException();
    throw e;
  } finally { c.release(); }
}

export async function removePush(db: Pool, patient: string, body: unknown) {
  const input = installation.parse(body);
  await db.query("delete from push_devices where patient=$1 and installation=$2", [patient,input.installation]);
  return { registered:false };
}

export async function logoutSession(db: Pool, session: string) {
  const c = await db.connect();
  try {
    await c.query("begin");
    // A concurrent registration can hold the session row until it commits.
    // Use a fresh snapshot for the device deletion after acquiring that lock.
    await c.query("delete from sessions where token=$1", [session]);
    await c.query("delete from push_devices where session_digest=$1", [session]);
    await c.query("commit");
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally { c.release(); }
}

type Delivery = { id:string; token:string; expires_at:Date | null };
type Result = "accepted" | "unregistered" | "invalid" | "simulated" |
  { retry:string; after?:number };
export type Transport = (delivery:Delivery) => Promise<Result>;

export function fcmTransport(project:string, request = fetch,
    auth: Pick<GoogleAuth, "getAccessToken"> = new GoogleAuth({
      scopes: ["https://www.googleapis.com/auth/firebase.messaging"],
    })): Transport {
  return async ({id,token,expires_at}) => {
    const accessToken = await auth.getAccessToken();
    if (!accessToken) return {retry:"credentials"};
    const now = Date.now();
    const ttl = Math.min(900, expires_at ? Math.floor((expires_at.getTime()-now)/1000) : 900);
    if (ttl <= 0) return "invalid";
    // No account, appointment, clinician or grant details leave the API.
    const message = {
      fid: token,
      notification: {title:"MediVault", body:"You have a new update. Open your secure inbox."},
      data: {screen:"inbox"},
      android: {priority:"HIGH", ttl:ttl+"s", notification:{tag:"mv-"+id,visibility:"PRIVATE"}},
      apns: {
        headers: {"apns-push-type":"alert","apns-priority":"10","apns-collapse-id":"mv-"+id,
          "apns-expiration":String(Math.floor(now/1000)+ttl)},
        payload:{aps:{sound:"default"}},
      },
    };
    const response = await request("https://fcm.googleapis.com/v1/projects/"+project+"/messages:send",{
      method:"POST", headers:{Authorization:"Bearer "+accessToken,"Content-Type":"application/json"},
      redirect:"error", signal:AbortSignal.timeout(12000), body:JSON.stringify({message}),
    });
    if (response.ok) return "accepted";
    const result = await response.json().catch(() => null);
    const code = result?.error?.details?.find((d:{errorCode?:string}) => d.errorCode)?.errorCode;
    if (code === "UNREGISTERED") return "unregistered";
    if (response.status===400 && code==="INVALID_ARGUMENT") return "invalid";
    const header = response.headers.get("retry-after");
    const delay = header && !/^\d+$/.test(header) ? (Date.parse(header)-Date.now())/1000 : Number(header);
    return {retry:"HTTP_"+response.status, after:Number.isFinite(delay) ? Math.ceil(delay) : 0};
  };
}

// The existing inbox is the durable event source, including future reminders.
// Never replay the pre-enrolment inbox or send record contents / clinician-only alerts.
const eligible = `
  d.project=$1 and d.refreshed_at>now()-interval '90 days' and a.role='patient'
  and n.kind in ('Appointment booked','Appointment rescheduled','Appointment cancelled',
    'Appointment reminder','Visit completed','Follow-up recommended','Follow-up reminder','Access requested','Medicine reminder')
  and n.read_at is null and n.retired_at is null and n.available_at<=now()
  and n.available_at>=d.enrolled_at and n.available_at>now()-interval '24 hours'
  and (n.expires_at is null or n.expires_at>now())
  and ((n.reminder_for is null and n.medication_id is null) or a.reminders_enabled)
  and (n.kind<>'Access requested' or exists (
    select 1 from grants g left join organization_memberships m on m.id=g.membership_id
    where g.id=n.grant_id and g.patient=n.recipient and g.status='Pending'
    and g.expiry>=current_date and m.removed_at is null
  ))`;
const source = `from notifications n join push_devices d on d.patient=n.recipient
  join accounts a on a.id=n.recipient`;

export async function dispatchPush(db:Pool, project:string, send:Transport) {
  // An atomic claim lets several servers poll concurrently. A crashed worker's
  // lease expires so a replacement can retry with the same OS collapse ID.
  const jobs = await db.query<{notification:string;device:string;attempts:number}>(
    `insert into push_deliveries(notification,device,next_attempt)
     select n.id,d.id,now()+interval '2 minutes' ${source}
     left join push_deliveries j on j.device=d.id and j.notification=n.id
     where ${eligible} and (j.device is null or (j.state='pending' and j.next_attempt<=now()))
     order by n.available_at,n.id,d.id limit 16
     on conflict(notification,device) do update set attempts=push_deliveries.attempts+1,
       next_attempt=excluded.next_attempt
       where push_deliveries.state='pending' and push_deliveries.next_attempt<=now()
     returning notification,device,attempts`,[project]);
  await Promise.all(jobs.rows.map(async job => {
    const item = (await db.query<Delivery>(
      `select n.id::text,d.token,n.expires_at ${source}
       where ${eligible} and n.id=$2 and d.id=$3`,[project,job.notification,job.device])).rows[0];
    if (!item) return;
    let result: Result;
    try { result = await send(item); } catch { result = {retry:"transport"}; }
    if (result === "unregistered") {
      await db.query("delete from push_devices where id=$1 and token=$2", [job.device,item.token]);
      return;
    }
    const retry = typeof result==="object" && job.attempts<6;
    const status = retry ? "pending" : typeof result==="object" || result==="invalid" ? "failed" : result;
    const reason = typeof result==="object" ? result.retry : result==="invalid" ? "invalid" : null;
    const wait = typeof result==="object" ? Math.max(result.after ?? 0, 60*2**(job.attempts-1)+Math.floor(Math.random()*15)) : 0;
    await db.query(
      `update push_deliveries set state=$4,last_error=$5,next_attempt=now()+$6::int*interval '1 second',
        finished_at=case when $4='pending' then null else now() end
       where notification=$1 and device=$2 and attempts=$3`,
      [job.notification,job.device,job.attempts,status,reason,Math.min(wait,86400)]);
    if (reason) console.warn("Push delivery",status,reason);
  }));
  return jobs.rows.length;
}

export function startPush(db:Pool, project?:string) {
  if (!project) return;
  const local = process.env.PUSH_PROVIDER==="local";
  const send:Transport = local ? async () => "simulated" : fcmTransport(project);
  let active = false;
  const run = async () => {
    if (active) return;
    active = true;
    try {
      for (let batch=0;batch<10;batch++) {
        if (await dispatchPush(db,project,send)<16) break;
      }
    } catch { console.error("Push dispatch failed"); }
    finally { active = false; }
  };
  void run();
  const timer=setInterval(run,local ? 500 : 10000).unref();
  return () => clearInterval(timer);
}
