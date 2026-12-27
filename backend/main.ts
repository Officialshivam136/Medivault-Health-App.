import {
  patientProfileInput,
  readProfile,
  saveProfile,
} from "./patient-profile.js";
import { irpInput, irpLookup, registerIrp } from "./irp.js";
import {
  gstList,
  gstPdf,
  gstProfile,
  issueGst,
  saveGstProfile,
} from "./gst.js";
import { issueRefund, reconcileRefund, refundInput } from "./refunds.js";
import {
  autopayStatus,
  cancelAutopay,
  enroll,
  mockAuthorize,
} from "./autopay.js";
import {
  authorized,
  checkout,
  invoiceList,
  mockSettle,
  requestInvoice,
  runBilling,
  webhook,
} from "./billing.js";
import type { RawBodyRequest } from "@nestjs/common";
import {
  assignment,
  change,
  createPlan,
  listPlans,
  mutateSubscription,
  planInput,
  subscriptions,
} from "./subscriptions.js";
import {
  addMembership,
  affiliationInput,
  clinicInput,
  createClinic,
  removeMembership,
  requestGrant,
} from "./organizations.js";
import { validStep } from "./admin-mfa.js";
import {
  profile,
  review,
  submitApplication,
  applicationCols,
} from "./verification.js";
import { encounter, recordEncounter } from "./encounters.js";
import { amendment, amendRecord, amendmentHistory } from "./amendments.js";
import { attachmentSchema, decodeAttachment } from "./documents.js";
import { initializeStore, readDocument, storeDocument } from "./document-store.js";
import type { PoolClient } from "pg";
import type { NestExpressApplication } from "@nestjs/platform-express";
import "reflect-metadata";
import {
  Controller,
  Module,
  Post,
  Get,
  Req,
  Res,
  Body,
  Param,
  Query,
  BadRequestException,
  UnauthorizedException,
  ForbiddenException,
  NotFoundException,
  ConflictException,
  HttpException,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { Request, Response } from "express";
import { randomBytes, randomInt, createHash, createHmac, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { migrate } from "./migrations.js";
import { managePrivacy } from "./privacy.js";
import { protect, limit, failedLogin, cleanup } from "./security.js";
import { z } from "zod";
import { emailVerificationEnabled, sendEmailCode } from "./email-verification.js";
import { connect } from "./db.js";
import {
  booking, calendar, careRole, changeVisit, personalReminder, publishSlots,
  reminderInput, reserve, resolveFollowUp, withdraw,
} from "./appointments.js";
import { inbox, markNotifications, notificationFilter, notificationId } from "./notifications.js";
import { validateProductionConfig } from "./production-config.js";
import { configuredProject, logoutSession, registerPush, removePush, startPush } from "./push.js";
import * as tools from "./patient-tools.js";
import { reportSummary } from "./report-summary.js";
validateProductionConfig();
const pushProject = configuredProject();
await initializeStore();
const db = await connect();
if (process.env.NODE_ENV === "production" && !emailVerificationEnabled())
  throw Error("Gmail verification credentials required in production.");
await migrate(db, process.env.NODE_ENV === "production");
const derive = promisify(scrypt);
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const categories = z.enum([
  "Lab report",
  "Consultation",
  "Prescription",
  "Imaging",
  "Discharge summary",
  "Diagnosis",
  "Surgery",
]);
const label = z.string().trim().min(1).max(200);
const credentials = z.object({
  phone: z.string().regex(/^\+?[0-9]{10,15}$/),
  password: z.string().min(10).max(128),
});
const emailAddress = z.email().max(254).transform((value) => value.toLowerCase());
const emailHash = (value: string) => createHmac("sha256", process.env.GMAIL_SMTP_APP_PASSWORD || "local-unconfigured").update(value).digest("hex");
async function requireEmailProof(email?: string, proof?: string) {
  if (!emailVerificationEnabled()) return;
  if (!email || !proof || !/^[a-f0-9]{64}$/.test(proof))
    throw new ForbiddenException("Verify your email first.");
  const q = await db.query("delete from email_verifications where email=$1 and proof_hash=$2 and expires>now()", [email, emailHash(proof)]);
  if (!q.rowCount) throw new ForbiddenException("Email verification expired. Request a new code.");
}
const token = (r: Request) =>
  r.headers.authorization?.replace(/^Bearer /, "") ||
  r.headers.cookie?.match(/(?:^|; )mv_session=([a-f0-9]+)/)?.[1] ||
  "";
async function actor(r: Request, role?: string) {
  const {
    rows: [a],
  } = await db.query(
    "select a.id,a.health_id,a.name,a.role,a.verified,a.clinic from sessions s join accounts a on a.id=s.account where s.token=$1 and s.expires>now()",
    [digest(token(r))],
  );
  if (!a) throw new UnauthorizedException();
  if (role && (a.role !== role || (role === "doctor" && !a.verified)))
    throw new ForbiddenException();
  return a;
}
async function throttle(r: Request) {
  await limit(db, r.ip || "local", process.env.NODE_ENV === "test" ? 120 : 20);
}
async function session(id: string, r: Request, res: Response) {
  const secret = randomBytes(32).toString("hex");
  await db.query("insert into sessions values($1,$2,now()+interval '1 hour')", [
    digest(secret),
    id,
  ]);
  if (r.headers["x-client"] === "mobile")
    return { access_token: secret, token_type: "Bearer", expires_in: 3600 };
  res.cookie("mv_session", secret, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    maxAge: 3600000,
    path: "/",
  });
  return { authenticated: true };
}
const grantsSql =
  "select g.id,g.allow_treatment,g.purpose,g.categories,g.start_date::text as from_date,g.end_date::text as until,g.expiry::text,case when m.removed_at is not null and status in ('Approved','Pending') then 'Membership ended' when g.expiry<current_date and status in ('Approved','Pending') then 'Expired' else status end as status,a.name as doctor,case when g.membership_id is null then a.clinic else o.name end as clinic,o.id as organization_id,o.city as organization_city,p.name as patient from grants g join accounts a on a.id=g.doctor join accounts p on p.id=g.patient left join organization_memberships m on m.id=g.membership_id left join organizations o on o.id=m.organization ";
const recordCols =
  "id,title,category,provider,date::text,note,source,filename,mime,clinical,revision";
@Controller()
class Api {
  @Get("health/live") live() {
    return { status: "ok" };
  }
  @Get("health") async health() {
    try {
      await db.query("select 1 from schema_migrations limit 1");
    } catch {
      throw new HttpException("Database unavailable", 503);
    }
    return { status: "ok" };
  }
  @Get("auth/email/config") emailConfig() {
    return { required: emailVerificationEnabled() };
  }

  @Post("auth/email/start") async startEmail(@Req() r: Request, @Body() body: unknown) {
    await throttle(r);
    if (!emailVerificationEnabled())
      throw new HttpException("Email verification is unavailable.", 503);
    const { email } = z.object({ email: emailAddress }).strict().parse(body);
    const code = String(randomInt(100000, 1000000));
    const queued = await db.query("insert into email_verifications(email,code_hash,expires) values($1,$2,now()+interval '10 minutes') on conflict(email) do update set code_hash=$2,proof_hash=null,expires=excluded.expires,attempts=0,sent_at=now() where email_verifications.sent_at<now()-interval '1 minute' returning email", [email, emailHash(code)]);
    if (!queued.rowCount) throw new HttpException("Wait a minute before requesting another code.", 429);
    await sendEmailCode(email, code);
    return { sent: true };
  }

  @Post("auth/email/verify") async verifyEmail(@Req() r: Request, @Body() body: unknown) {
    await throttle(r);
    const { email, code } = z.object({ email: emailAddress, code: z.string().regex(/^\d{6}$/) }).strict().parse(body);
    const proof = randomBytes(32).toString("hex");
    const q = await db.query(
      `update email_verifications set attempts=attempts+1,
        proof_hash=case when code_hash=$2 then $3 else null end
       where email=$1 and expires>now() and attempts<5 and proof_hash is null returning proof_hash`,
      [email, emailHash(code), emailHash(proof)]);
    if (!q.rows[0]?.proof_hash)
      throw new UnauthorizedException("Invalid or expired verification code.");
    return { verification_token: proof, expires_in: 600 };
  }

  @Post("auth/password/reset") async resetPassword(
    @Req() r: Request,
    @Body() body: unknown,
  ) {
    await throttle(r);
    if (!emailVerificationEnabled())
      throw new HttpException("Email verification is unavailable.", 503);
    const b = z.object({
      email: emailAddress,
      verification_token: z.string().regex(/^[a-f0-9]{64}$/),
      new_password: credentials.shape.password,
    }).strict().parse(body);
    const salt = randomBytes(16).toString("hex");
    const hash = (await derive(b.new_password, salt, 64)) as Buffer;
    const c = await db.connect();
    try {
      await c.query("begin");
      const proof = await c.query(
        "select proof_hash from email_verifications where email=$1 and expires>now() for update",
        [b.email],
      );
      if (!proof.rowCount || proof.rows[0].proof_hash !== emailHash(b.verification_token))
        throw new ForbiddenException("Verify your email first.");
      const account = await c.query(
        "update accounts set password=$2 where lower(email)=$1 and role in ('patient','doctor') returning id",
        [b.email, salt + ":" + hash.toString("hex")],
      );
      if (!account.rowCount) throw new NotFoundException("Account unavailable");
      await c.query("delete from sessions where account=$1", [account.rows[0].id]);
      await c.query("delete from push_devices where patient=$1", [account.rows[0].id]);
      await c.query("delete from email_verifications where email=$1", [b.email]);
      await c.query("commit");
      return { reset: true };
    } catch (error) {
      await c.query("rollback");
      throw error;
    } finally {
      c.release();
    }
  }

  @Post("auth/register") async register(
    @Req() r: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    await throttle(r);
    const b = credentials.extend({ name: label, email: emailAddress.optional(), verification_token: z.string().optional() }).strict().parse(body),
      salt = randomBytes(16).toString("hex"),
      hash = (await derive(b.password, salt, 64)) as Buffer;
    await requireEmailProof(b.email, b.verification_token);
    const result = await db.query(
      "insert into accounts(name,phone,password,email,email_verified_at) values($1,$2,$3,$4,$5) on conflict do nothing returning id",
      [b.name, b.phone, salt + ":" + hash.toString("hex"), b.email || null, emailVerificationEnabled() ? new Date() : null],
    );
    if (!result.rowCount) throw new ConflictException("Account unavailable");
    return session(result.rows[0].id, r, res);
  }

  @Post("auth/register-doctor") async registerDoctor(
    @Req() r: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    await throttle(r);
    const b = credentials
        .extend({ name: label, application: profile, email: emailAddress.optional(), verification_token: z.string().optional() })
        .strict()
        .parse(body),
      salt = randomBytes(16).toString("hex"),
      hash = (await derive(b.password, salt, 64)) as Buffer;
    await requireEmailProof(b.email, b.verification_token);
    const a = await submitApplication(db, b.application, {
      name: b.name,
      phone: b.phone,
      password: salt + ":" + hash.toString("hex"),
      email: b.email,
      emailVerified: emailVerificationEnabled(),
    });
    return session(a.doctor, r, res);
  }
  @Get("doctors/application") async ownApplication(@Req() r: Request) {
    const a = await actor(r);
    if (a.role !== "doctor") throw new ForbiddenException();
    return (
      (
        await db.query(
          "select " +
            applicationCols +
            " from doctor_applications v join accounts a on a.id=v.doctor where doctor=$1 order by submitted_at desc limit 1",
          [a.id],
        )
      ).rows[0] || { status: a.verified ? "Approved" : "Unsubmitted" }
    );
  }
  @Post("doctors/application") async resubmit(
    @Req() r: Request,
    @Body() body: unknown,
  ) {
    const a = await actor(r);
    if (a.role !== "doctor") throw new ForbiddenException();
    return submitApplication(db, profile.parse(body), { id: a.id });
  }
  @Get("admin/doctor-applications") async queue(@Req() r: Request) {
    await actor(r, "admin");
    return (
      await db.query(
        "select " +
          applicationCols +
          " from doctor_applications v join accounts a on a.id=v.doctor order by (v.status='Pending') desc,v.submitted_at desc",
      )
    ).rows;
  }
  @Get("admin/audit/summary") async auditSummary(
    @Req() r: Request,
    @Query("days") days?: string,
  ) {
    await actor(r, "admin");
    const windowDays = days === undefined ? 30 : Number(days);
    if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 90)
      throw new BadRequestException("Choose 1 to 90 days");
    const [events, daily] = await Promise.all([
      db.query(
        "select event,count(*)::int as count,max(at) as last_at from audit where at>=now()-($1::int*interval '1 day') group by event order by count(*) desc,event",
        [windowDays],
      ),
      db.query(
        "select at::date::text as day,count(*)::int as count from audit where at>=now()-($1::int*interval '1 day') group by at::date order by at::date desc",
        [windowDays],
      ),
    ]);
    return { days: windowDays, events: events.rows, daily: daily.rows };
  }
  @Get("admin/doctor-applications/:id/document") async evidence(
    @Req() r: Request,
    @Param("id") id: string,
    @Res() res: Response,
  ) {
    await actor(r, "admin");
    const result = await db.query(
      "select filename,mime,content,document_ref from doctor_applications where id=$1",
      [z.uuid().parse(id)],
    );
    sendFile(res, await readDocument(result.rows[0]));
  }
  @Post("admin/doctor-applications/:id/decision") async decideDoctor(
    @Req() r: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const a = await actor(r, "admin"),
      b = z
        .object({
          status: z.enum(["Approved", "Rejected"]),
          note: z.string().trim().min(1).max(1000),
        })
        .strict()
        .parse(body);
    return review(db, z.uuid().parse(id), a.id, b.status, b.note);
  }
  @Post("auth/login") async login(
    @Req() r: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    await throttle(r);
    const b = credentials
      .extend({ code: z.string().max(6).optional() })
      .parse(body);
    const lock = await db.query(
      "select blocked_until from auth_login_attempts where phone=$1",
      [b.phone],
    );
    if (lock.rows[0]?.blocked_until > new Date())
      throw new HttpException("Try again in a few minutes", 429);
    const {
      rows: [a],
    } = await db.query(
      "select id,password,role,mfa_secret from accounts where phone=$1",
      [b.phone],
    );
    const [salt, hash] = (a?.password || "missing:" + "00".repeat(64)).split(
      ":",
    );
    const candidate = (await derive(b.password, salt, 64)) as Buffer;
    if (!timingSafeEqual(candidate, Buffer.from(hash, "hex")) || !a) {
      await failedLogin(db,b.phone);
      throw new UnauthorizedException("Invalid credentials");
    }
    if (a.role === "admin") {
      const step =
        b.code && a.mfa_secret ? validStep(a.mfa_secret, b.code) : null;
      if (
        step === null ||
        !(
          await db.query(
            "update accounts set last_mfa_step=$2 where id=$1 and (last_mfa_step is null or last_mfa_step<$2)",
            [a.id, step],
          )
        ).rowCount
      ) {
        await failedLogin(db,b.phone);
        throw new UnauthorizedException("Enter a fresh authenticator code");
      }
    }
    await db.query("delete from auth_login_attempts where phone=$1", [b.phone]);
    return session(a.id, r, res);
  }
  @Post("auth/logout") async logout(
    @Req() r: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await logoutSession(db, digest(token(r)));
    res.clearCookie("mv_session", { path: "/" });
    return { authenticated: false };
  }
  @Get("me") me(@Req() r: Request) {
    return actor(r);
  }
  @Get("patients/me/privacy") async privacyStatus(@Req() r: Request) {
    const a=await actor(r,"patient");
    const row=await db.query("select requested_at from account_closures where patient=$1 and cancelled_at is null",[a.id]);
    return { deletion_requested_at: row.rows[0]?.requested_at ?? null };
  }
  @Post("patients/me/privacy") async privacy(@Req() r: Request, @Body() body: unknown, @Res({passthrough:true}) res:Response) {
    const a=await actor(r,"patient");
    await throttle(r);
    const result=await managePrivacy(db,a.id,body);
    if ((body as { action:string }).action === "logout-all") res.clearCookie("mv_session",{path:"/"});
    return result;
  }
  @Get("admin/deletion-requests") async closureRequests(@Req() r: Request) {
    await actor(r,"admin");
    return (await db.query("select c.id,a.health_id,c.requested_at from account_closures c join accounts a on a.id=c.patient where cancelled_at is null order by requested_at")).rows;
  }

  @Get("appointments") async schedule(@Req() r: Request) {
    return calendar(db, await actor(r), r.query.summary === "1");
  }

  @Post("appointments/slots") async availability(@Req() r: Request, @Body() body: unknown) {
    return publishSlots(db, (await actor(r, "doctor")).id, body);
  }

  @Post("appointments/slots/:id/withdraw") async withdrawSlot(@Req() r: Request, @Param("id") id: string) {
    return withdraw(db, (await actor(r, "doctor")).id, z.uuid().parse(id));
  }

  @Post("appointments") async book(@Req() r: Request, @Body() body: unknown) {
    return reserve(db, (await actor(r, "patient")).id, booking.parse(body));
  }

  @Post("appointments/:id/reschedule") async reschedule(
    @Req() r: Request, @Param("id") id: string, @Body() body: unknown,
  ) {
    return reserve(db, (await actor(r, "patient")).id,
      booking.pick({ slot_id: true }).parse(body), z.uuid().parse(id));
  }

  @Post("appointments/:id/cancel") async cancelVisit(@Req() r: Request, @Param("id") id: string) {
    return changeVisit(db, await actor(r), z.uuid().parse(id), "cancel");
  }

  @Post("appointments/:id/complete") async finishVisit(@Req() r: Request, @Param("id") id: string) {
    return changeVisit(db, await actor(r, "doctor"), z.uuid().parse(id), "complete");
  }

  @Post("follow-ups") async remindMe(@Req() r: Request, @Body() body: unknown) {
    return personalReminder(db, (await actor(r, "patient")).id, reminderInput.parse(body).due_at);
  }

  @Post("follow-ups/:id/status") async closeReminder(
    @Req() r: Request, @Param("id") id: string, @Body() body: unknown,
  ) {
    const patient = await actor(r, "patient");
    const { status } = z.object({ status: z.enum(["Done", "Dismissed"]) }).strict().parse(body);
    return resolveFollowUp(db, patient.id, z.uuid().parse(id), status);
  }

  @Get("notifications") async notifications(@Req() r: Request) {
    return inbox(db, careRole(await actor(r)).id, notificationFilter.parse(r.query));
  }

  @Get("notifications/push") async pushConfig(@Req() r: Request) {
    await actor(r, "patient");
    return { project_id: pushProject ?? null };
  }

  @Post("notifications/push/register") async enablePush(@Req() r: Request, @Body() body: unknown) {
    const patient = await actor(r, "patient");
    if (!r.headers.authorization?.startsWith("Bearer ")) throw new ForbiddenException();
    return registerPush(db, patient.id, digest(token(r)), body, pushProject);
  }

  @Post("notifications/push/remove") async disablePush(@Req() r: Request, @Body() body: unknown) {
    const patient = await actor(r, "patient");
    if (!r.headers.authorization?.startsWith("Bearer ")) throw new ForbiddenException();
    return removePush(db, patient.id, body);
  }

  @Post("notifications/read-all") async readAll(@Req() r: Request) {
    return markNotifications(db, careRole(await actor(r)).id);
  }

  @Post("notifications/:id/read") async readOne(@Req() r: Request, @Param("id") id: string) {
    return markNotifications(db, careRole(await actor(r)).id, notificationId.parse(id));
  }

  @Post("notifications/preferences") async preferences(@Req() r: Request, @Body() body: unknown) {
    const patient = await actor(r, "patient");
    const input = z.object({ reminders_enabled: z.boolean() }).strict().parse(body);
    await db.query("update accounts set reminders_enabled=$2 where id=$1", [patient.id, input.reminders_enabled]);
    return input;
  }

  @Get("family") async family(@Req() r: Request) {
    return tools.familyList(db,(await actor(r,"patient")).id);
  }
  @Post("family") async familyAdd(@Req() r: Request,@Body() body: unknown) {
    const patient=await actor(r,"patient");
    await throttle(r);
    return tools.addFamily(db,patient.id,body);
  }
  @Post("family/:id/decision") async familyDecision(@Req() r: Request,@Param("id") id:string,@Body() body: unknown) {
    return tools.changeFamily(db,(await actor(r,"patient")).id,id,body);
  }
  @Get("family/:id/records") async familyView(@Req() r: Request,@Param("id") id:string) {
    return tools.familyView(db,(await actor(r,"patient")).id,id);
  }
  @Post("family/:id/records") async familyNote(@Req() r: Request,@Param("id") id:string,@Body() body: unknown) {
    return tools.familyNote(db,(await actor(r,"patient")).id,id,body);
  }
  @Get("emergency") async emergency(@Req() r: Request) {
    const patient=await actor(r,"patient");
    return (await db.query("select snapshot,expires_at,views from emergency_cards where patient=$1 and expires_at>now()",[patient.id])).rows[0] ?? {};
  }
  @Post("emergency") async createEmergency(@Req() r: Request,@Body() body: unknown) {
    return tools.issueEmergency(db,(await actor(r,"patient")).id,body);
  }
  @Post("emergency/revoke") async revokeEmergency(@Req() r: Request) {
    await db.query("delete from emergency_cards where patient=$1",[(await actor(r,"patient")).id]);
    return {revoked:true};
  }
  @Post("emergency/view") async openEmergency(@Req() r: Request, @Body() body: unknown) {
    await throttle(r);
    return tools.scanEmergency(db,body);
  }
  @Post("records/:id/summary") async summarize(@Req() r: Request,@Param("id") id:string) {
    return reportSummary(db,(await actor(r,"patient")).id,id);
  }
  @Post("medications/:id/reminders") async medicineTimes(@Req() r: Request,@Param("id") id:string,@Body() body: unknown) {
    return tools.setMedicine(db,(await actor(r,"patient")).id,id,body);
  }
  @Get("patients/me/profile") async patientProfile(@Req() r: Request) {
    const patient = await actor(r, "patient");
    return readProfile(db, patient.id);
  }
  @Post("patients/me/profile") async updatePatientProfile(
    @Req() r: Request,
    @Body() body: unknown,
  ) {
    const patient = await actor(r, "patient");
    return saveProfile(db, patient.id, patientProfileInput.parse(body));
  }
  @Get("patients/me/access-history") async accessHistory(
    @Req() r: Request,
    @Query("before") before?: string,
  ) {
    const patient = await actor(r, "patient");
    if (
      before !== undefined &&
      (!/^\d{1,19}$/.test(before) || BigInt(before) > 9223372036854775807n)
    )
      throw new BadRequestException("Invalid cursor");
    const rows = (
      await db.query(
        `select h.id::text,h.event,h.at,a.name as actor,a.role as actor_role,
                g.purpose,g.categories,coalesce(o.name,a.clinic) as clinic
         from audit h
         join grants g on g.id=h.grant_id
         join accounts a on a.id=h.actor
         left join organization_memberships m on m.id=g.membership_id
         left join organizations o on o.id=m.organization
         where g.patient=$1 and ($2::bigint is null or h.id<$2::bigint)
         order by h.id desc limit 51`,
        [patient.id, before || null],
      )
    ).rows;
    const events = rows.slice(0, 50);
    return {
      events,
      next_cursor: rows.length > 50 ? events[events.length - 1].id : null,
    };
  }
  @Get("records") async records(@Req() r: Request) {
    const a = await actor(r, "patient");
    return (
      await db.query(
        "select " +
          recordCols +
          " from records where patient=$1 order by date desc,id",
        [a.id],
      )
    ).rows;
  }
  @Post("records") async record(@Req() r: Request, @Body() body: unknown) {
    const a = await actor(r, "patient"),
      b = z
        .object({
          title: label,
          category: categories,
          provider: label,
          date: z.iso.date(),
          note: z.string().max(10000).default(""),
          attachment: attachmentSchema.optional(),
        })
        .strict()
        .parse(body);
    const file = b.attachment
      ? await decodeAttachment(b.attachment)
      : undefined;
    return (
      await db.query(
        "insert into records(patient,title,category,provider,date,note,filename,mime,document_ref) values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning " +
          recordCols,
        [
          a.id,
          b.title,
          b.category,
          b.provider,
          b.date,
          b.note,
          b.attachment?.filename,
          file?.mime,
          file ? await storeDocument(file.bytes) : null,
        ],
      )
    ).rows[0];
  }

  @Get("organizations/memberships") async myMemberships(@Req() r: Request) {
    const a = await actor(r, "doctor");
    return (
      await db.query(
        "select m.id,o.id as organization_id,o.name,o.city,m.can_manage_billing from organization_memberships m join organizations o on o.id=m.organization where m.doctor=$1 and m.removed_at is null order by o.name,o.city",
        [a.id],
      )
    ).rows;
  }

  @Get("billing/:clinic/autopay") async mandates(
    @Req() r: Request,
    @Param("clinic") clinic: string,
  ) {
    return autopayStatus(db, z.uuid().parse(clinic), await actor(r));
  }
  @Post("billing/:clinic/subscriptions/:id/autopay") async enableAutopay(
    @Req() r: Request,
    @Param("clinic") clinic: string,
    @Param("id") id: string,
  ) {
    return enroll(
      db,
      z.uuid().parse(clinic),
      z.uuid().parse(id),
      await actor(r),
    );
  }
  @Post("billing/:clinic/autopay/:id/cancel") async stopAutopay(
    @Req() r: Request,
    @Param("clinic") clinic: string,
    @Param("id") id: string,
  ) {
    return cancelAutopay(
      db,
      z.uuid().parse(clinic),
      z.uuid().parse(id),
      await actor(r),
    );
  }
  @Post("billing/:clinic/autopay/:id/test-authorize") async testAutopay(
    @Req() r: Request,
    @Param("clinic") clinic: string,
    @Param("id") id: string,
  ) {
    return mockAuthorize(
      db,
      z.uuid().parse(clinic),
      z.uuid().parse(id),
      await actor(r),
    );
  }

  @Post("admin/billing/:clinic/invoices/:id/refunds") async refund(
    @Req() r: Request,
    @Param("clinic") clinic: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const a = await actor(r, "admin");
    return issueRefund(
      db,
      z.uuid().parse(clinic),
      z.uuid().parse(id),
      a.id,
      refundInput.parse(body),
    );
  }
  @Post("admin/billing/:clinic/refunds/:id/reconcile") async refreshRefund(
    @Req() r: Request,
    @Param("clinic") clinic: string,
    @Param("id") id: string,
  ) {
    await actor(r, "admin");
    return reconcileRefund(db, z.uuid().parse(clinic), z.uuid().parse(id));
  }

  @Get("billing/:clinic/gst") async listGst(
    @Req() r: Request,
    @Param("clinic") clinic: string,
  ) {
    return gstList(db, z.uuid().parse(clinic), await actor(r));
  }
  @Post("admin/billing/:clinic/gst-profile") async setGstProfile(
    @Req() r: Request,
    @Param("clinic") clinic: string,
    @Body() body: unknown,
  ) {
    const a = await actor(r, "admin");
    return saveGstProfile(
      db,
      z.uuid().parse(clinic),
      a.id,
      gstProfile.parse(body),
    );
  }
  @Post("admin/billing/:clinic/invoices/:id/gst") async issueGstDocument(
    @Req() r: Request,
    @Param("clinic") clinic: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const a = await actor(r, "admin"),
      { refund_id } = z
        .object({ refund_id: z.uuid().optional() })
        .strict()
        .parse(body);
    return issueGst(
      db,
      z.uuid().parse(clinic),
      z.uuid().parse(id),
      a.id,
      refund_id,
    );
  }

  @Post("admin/billing/:clinic/gst/:id/irp") async submitIrp(
    @Req() r: Request,
    @Param("clinic") clinic: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const a = await actor(r, "admin");
    const input = z
      .union([irpInput, z.object({ retry: z.literal(true) }).strict()])
      .parse(body);
    return registerIrp(
      db,
      z.uuid().parse(clinic),
      z.uuid().parse(id),
      a.id,
      "retry" in input ? undefined : input,
      undefined,
      "retry" in input,
    );
  }
  @Post("admin/billing/:clinic/gst/:id/irp/reconcile") async reconcileIrp(
    @Req() r: Request,
    @Param("clinic") clinic: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const a = await actor(r, "admin");
    return registerIrp(
      db,
      z.uuid().parse(clinic),
      z.uuid().parse(id),
      a.id,
      undefined,
      irpLookup.parse(body).irn,
    );
  }
  @Get("billing/:clinic/gst/:id/pdf") async getGstPdf(
    @Req() r: Request,
    @Res() res: Response,
    @Param("clinic") clinic: string,
    @Param("id") id: string,
  ) {
    const doc = await gstPdf(
      db,
      z.uuid().parse(clinic),
      z.uuid().parse(id),
      await actor(r),
      r.query.variant === "irp",
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Disposition",
      (r.query.download === "1" ? "attachment" : "inline") +
        '; filename="' +
        doc.number +
        '.pdf"',
    );
    res.type("application/pdf").send(doc.pdf);
  }
  @Get("billing/:clinic/invoices") async invoices(
    @Req() r: Request,
    @Param("clinic") clinic: string,
  ) {
    return invoiceList(db, z.uuid().parse(clinic), await actor(r));
  }
  @Get("billing/:clinic/subscriptions") async billingTerms(
    @Req() r: Request,
    @Param("clinic") clinic: string,
  ) {
    const id = z.uuid().parse(clinic);
    await authorized(db, id, await actor(r));
    return (await subscriptions(db, id)).rows;
  }
  @Post("billing/:clinic/subscriptions/:id/renewal-invoice")
  async invoiceRenewal(
    @Req() r: Request,
    @Param("clinic") clinic: string,
    @Param("id") id: string,
  ) {
    return requestInvoice(
      db,
      z.uuid().parse(clinic),
      z.uuid().parse(id),
      await actor(r),
    );
  }
  @Post("billing/:clinic/invoices/:id/checkout") async invoiceCheckout(
    @Req() r: Request,
    @Param("clinic") clinic: string,
    @Param("id") id: string,
  ) {
    return checkout(
      db,
      z.uuid().parse(clinic),
      z.uuid().parse(id),
      await actor(r),
    );
  }
  @Post("billing/:clinic/invoices/:id/test-payment") async testPayment(
    @Req() r: Request,
    @Param("clinic") clinic: string,
    @Param("id") id: string,
  ) {
    return mockSettle(
      db,
      z.uuid().parse(clinic),
      z.uuid().parse(id),
      await actor(r),
    );
  }
  @Post("billing/razorpay/webhook") async paymentWebhook(
    @Req() r: RawBodyRequest<Request>,
    @Body() body: unknown,
  ) {
    return webhook(
      db,
      r.rawBody,
      r.get("x-razorpay-signature"),
      body,
      r.get("x-razorpay-event-id"),
    );
  }
  @Get("admin/subscription-plans") async plans(@Req() r: Request) {
    await actor(r, "admin");
    return (await listPlans(db)).rows;
  }
  @Post("admin/subscription-plans") async createSubscriptionPlan(
    @Req() r: Request,
    @Body() body: unknown,
  ) {
    const a = await actor(r, "admin");
    return createPlan(db, a.id, planInput.parse(body));
  }
  @Get("admin/organizations/:id/subscriptions") async clinicSubscriptions(
    @Req() r: Request,
    @Param("id") id: string,
  ) {
    await actor(r, "admin");
    return (await subscriptions(db, z.uuid().parse(id))).rows;
  }
  @Post("admin/organizations/:id/subscriptions") async assignPlan(
    @Req() r: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const a = await actor(r, "admin");
    return mutateSubscription(db, z.uuid().parse(id), a.id, {
      type: "Assigned",
      plan: assignment.parse(body).plan_id,
    });
  }
  @Post("admin/organizations/:id/subscriptions/:sid/:operation")
  async changeSubscription(
    @Req() r: Request,
    @Param("id") id: string,
    @Param("sid") sid: string,
    @Param("operation") operation: string,
    @Body() body: unknown,
  ) {
    const a = await actor(r, "admin");
    const op = z.enum(["renew", "cancel"]).parse(operation);
    return mutateSubscription(db, z.uuid().parse(id), a.id, {
      type: op === "renew" ? "Renewed" : "Cancellation scheduled",
      id: z.uuid().parse(sid),
      revision: change.parse(body).revision,
    });
  }
  @Get("admin/organizations") async clinics(@Req() r: Request) {
    await actor(r, "admin");
    return (
      await db.query(
        "select id,name,city from organizations order by name,city",
      )
    ).rows;
  }
  @Post("admin/organizations") async create(
    @Req() r: Request,
    @Body() body: unknown,
  ) {
    await actor(r, "admin");
    return createClinic(db, clinicInput.parse(body));
  }
  @Get("admin/organizations/eligible-doctors") async eligible(
    @Req() r: Request,
  ) {
    await actor(r, "admin");
    return (
      await db.query(
        "select id,name,registration_number from accounts where role='doctor' and verified order by name,id",
      )
    ).rows;
  }
  @Get("admin/organizations/:id/memberships") async members(
    @Req() r: Request,
    @Param("id") id: string,
  ) {
    await actor(r, "admin");
    return (
      await db.query(
        "select m.id,a.id as doctor_id,a.name,a.registration_number,m.added_at,m.removed_at,m.can_manage_billing from organization_memberships m join accounts a on a.id=m.doctor where m.organization=$1 order by m.added_at desc",
        [z.uuid().parse(id)],
      )
    ).rows;
  }
  @Post("admin/organizations/:id/memberships") async addMember(
    @Req() r: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const a = await actor(r, "admin");
    return addMembership(
      db,
      z.uuid().parse(id),
      affiliationInput.parse(body).doctor_id,
      a.id,
      affiliationInput.parse(body).can_manage_billing,
    );
  }
  @Post("admin/organizations/:id/memberships/:membership/remove")
  async removeMember(
    @Req() r: Request,
    @Param("id") id: string,
    @Param("membership") membership: string,
  ) {
    const a = await actor(r, "admin");
    return removeMembership(
      db,
      z.uuid().parse(id),
      z.uuid().parse(membership),
      a.id,
    );
  }
  @Get("consents") async grants(@Req() r: Request) {
    const a = await actor(r);
    if (a.role !== "patient" && !(a.role === "doctor" && a.verified))
      throw new ForbiddenException();
    return (
      await db.query(
        grantsSql +
          (a.role === "patient" ? "where g.patient=$1" : "where g.doctor=$1") +
          " order by g.expiry desc",
        [a.id],
      )
    ).rows;
  }
  @Post("consents") async request(@Req() r: Request, @Body() body: unknown) {
    const a = await actor(r, "doctor"),
      b = z
        .object({
          health_id: label,
          membership_id: z.uuid().optional(),
          allow_treatment: z.boolean().default(false),
          purpose: label,
          categories: z
            .array(z.union([categories, z.literal("Medication"), z.literal("Allergy"), z.literal("Condition")]))
            .min(1)
            .max(10),
          from: z.iso.date(),
          until: z.iso.date(),
          expiry: z.iso.date(),
        })
        .strict()
        .parse(body);
    if (b.allow_treatment && !b.categories.includes("Consultation"))
      throw new BadRequestException(
        "Select Consultation to request treatment permission",
      );
    if (b.from > b.until || b.expiry < new Date().toISOString().slice(0, 10))
      throw new BadRequestException("Invalid date range");
    return requestGrant(db, a.id, b);
  }
  @Post("consents/:id/decision") async decide(
    @Req() r: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const a = await actor(r, "patient"),
      { status } = z
        .object({ status: z.enum(["Approved", "Denied", "Revoked"]) })
        .parse(body);
    const q = await db.query(
      `with changed as (
         update grants set status=$1 where id=$2 and patient=$3 and expiry>=current_date and status=$4
         and ($1<>'Approved' or membership_id is null or exists(select 1 from organization_memberships m where m.id=membership_id and m.removed_at is null))
         returning id,doctor
       ), alerted as (
         insert into notifications(recipient,kind,message,target)
         select doctor,'Access update','A patient changed your access request to ' || $1 || '.','Sharing' from changed
       ) insert into audit(actor,grant_id,event) select $3,id,$1 from changed returning event`,
      [
        status,
        z.uuid().parse(id),
        a.id,
        status === "Revoked" ? "Approved" : "Pending",
      ],
    );
    if (!q.rowCount) throw new ConflictException("Request unavailable");
    return { status };
  }
  @Post("consents/:id/consultations") async consultation(
    @Req() r: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const b = encounter.parse(body);
    return withGrant(
      r,
      id,
      "Recorded consultation",
      async (c, g) => recordEncounter(c, id, g, b),
      true,
    );
  }
  @Post("consents/:id/records/:record/amendments") async amendClinicalRecord(
    @Req() r: Request,
    @Param("id") id: string,
    @Param("record") record: string,
    @Body() body: unknown,
  ) {
    const input = amendment.parse(body);
    return withGrant(r, id, "Amended clinical record", (c, g) =>
      amendRecord(c, z.uuid().parse(record), g, input), true);
  }
  @Get("consents/:id/records/:record/amendments") async sharedAmendments(
    @Req() r: Request,
    @Param("id") id: string,
    @Param("record") record: string,
  ) {
    return withGrant(r, id, "Viewed amendment history", async (c, g) => {
      const rid = z.uuid().parse(record);
      const row = await c.query(
        "select 1 from records where id=$1 and patient=$2 and source='Clinician-authored' and category=any($3) and date between $4 and $5",
        [rid, g.patient, g.categories, g.start_date, g.end_date],
      );
      if (!row.rowCount) throw new NotFoundException();
      return amendmentHistory(c, rid);
    });
  }
  @Get("consents/:id/access-status") async accessStatus(
    @Req() r: Request,
    @Param("id") id: string,
  ) {
    return withGrant(r, id, null, async () => ({ active: true }));
  }
  @Get("consents/:id/records") async shared(
    @Req() r: Request,
    @Param("id") id: string,
  ) {
    return withGrant(r, id, "Viewed records", async (c, v) => {
      const result = await c.query(
        "select " +
          recordCols +
          ", coalesce($5::boolean and clinical->>'doctor_id'=$6, false) as can_amend from records where patient=$1 and category=any($2) and date between $3 and $4 order by date desc",
        [v.patient, v.categories, v.start_date, v.end_date, v.allow_treatment, v.doctor],
      );
      return result.rows;
    });
  }

  @Get("records/:record/amendments") async ownAmendments(
    @Req() r: Request,
    @Param("record") record: string,
  ) {
    const a = await actor(r, "patient");
    const rid = z.uuid().parse(record);
    const row = await db.query(
      "select 1 from records where id=$1 and patient=$2 and source='Clinician-authored'",
      [rid, a.id],
    );
    if (!row.rowCount) throw new NotFoundException();
    return amendmentHistory(db, rid);
  }
  @Get("records/:record/document") async ownDocument(
    @Req() r: Request,
    @Param("record") record: string,
    @Res() res: Response,
  ) {
    const a = await actor(r, "patient");
    const result = await db.query(
      "select filename,mime,content,document_ref from records where patient=$1 and id=$2",
      [a.id, z.uuid().parse(record)],
    );
    sendFile(res, await readDocument(result.rows[0]));
  }
  @Get("consents/:id/records/:record/document") async sharedDocument(
    @Req() r: Request,
    @Param("id") id: string,
    @Param("record") record: string,
    @Res() res: Response,
  ) {
    const file = await withGrant(r, id, "Downloaded document", async (c, v) => {
      const q = await c.query(
        "select filename,mime,content,document_ref from records where patient=$1 and category=any($2) and date between $3 and $4 and id=$5",
        [
          v.patient,
          v.categories,
          v.start_date,
          v.end_date,
          z.uuid().parse(record),
        ],
      );
      return readDocument(q.rows[0]);
    });
    sendFile(res, file);
  }
  @Get("medications") async meds(@Req() r: Request) {
    const a = await actor(r, "patient");
    return (
      await db.query(
        "select " +
          medCols +
          ",reminder_times from medications where patient=$1 order by start_date desc,id",
        [a.id],
      )
    ).rows;
  }
  @Get("conditions") async ownConditions(@Req() r: Request) {
    const a = await actor(r, "patient");
    return (
      await db.query(
        "select id,name,status,onset_date::text,resolved_date::text,note,'Patient-reported' as source from conditions where patient=$1 order by onset_date desc,id",
        [a.id],
      )
    ).rows;
  }
  @Post("conditions") async addCondition(@Req() r: Request, @Body() body: unknown) {
    const a = await actor(r, "patient");
    const b = z.object({
      name: label,
      onset_date: z.iso.date(),
      note: z.string().trim().max(2000).default(""),
    }).strict().parse(body);
    if (b.onset_date > new Date().toISOString().slice(0, 10))
      throw new BadRequestException("Onset date cannot be in the future");
    return (
      await db.query(
        "insert into conditions(patient,name,status,onset_date,note) values($1,$2,'Active',$3,$4) returning id,name,status,onset_date::text,resolved_date::text,note,'Patient-reported' as source",
        [a.id, b.name, b.onset_date, b.note],
      )
    ).rows[0];
  }
  @Post("conditions/:id/status") async conditionStatus(
    @Req() r: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const a = await actor(r, "patient");
    const b = z.object({
      status: z.enum(["Active", "Resolved"]),
      resolved_date: z.iso.date().optional(),
    }).strict().parse(body);
    if (b.status === "Resolved" && !b.resolved_date)
      throw new BadRequestException("Resolution date required");
    if (b.resolved_date && b.resolved_date > new Date().toISOString().slice(0, 10))
      throw new BadRequestException("Resolution date cannot be in the future");
    const q = await db.query(
      "update conditions set status=$3,resolved_date=case when $3='Resolved' then $4::date else null end where id=$1 and patient=$2 and ($3='Active' or $4::date>=onset_date) returning id,name,status,onset_date::text,resolved_date::text,note,'Patient-reported' as source",
      [z.uuid().parse(id), a.id, b.status, b.resolved_date || null],
    );
    if (!q.rowCount) throw new NotFoundException();
    return q.rows[0];
  }
  @Post("medications") async addMed(@Req() r: Request, @Body() body: unknown) {
    const a = await actor(r, "patient");
    const b = z
      .object({
        name: label,
        strength: label,
        frequency: label,
        start_date: z.iso.date(),
        active: z.boolean(),
      })
      .strict()
      .parse(body);
    return (
      await db.query(
        "insert into medications(patient,name,strength,frequency,start_date,active) values($1,$2,$3,$4,$5,$6) returning " +
          medCols,
        [a.id, b.name, b.strength, b.frequency, b.start_date, b.active],
      )
    ).rows[0];
  }
  @Post("medications/:id/status") async medStatus(
    @Req() r: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const a = await actor(r, "patient");
    return tools.setMedicine(db,a.id,id,body,true);
  }
  @Get("consents/:id/medications") async sharedMeds(
    @Req() r: Request,
    @Param("id") id: string,
  ) {
    return withGrant(r, id, "Viewed medications", async (c, v) => {
      if (!v.categories.includes("Medication")) throw new ForbiddenException();
      return (
        await c.query(
          "select " +
            medCols +
            " from medications where patient=$1 and start_date between $2 and $3 order by start_date desc,id",
          [v.patient, v.start_date, v.end_date],
        )
      ).rows;
    });
  }
  @Get("consents/:id/allergies") async sharedAllergies(
    @Req() r: Request,
    @Param("id") id: string,
  ) {
    return withGrant(r, id, "Viewed allergies", async (c, v) => {
      if (!v.categories.includes("Allergy")) throw new ForbiddenException();
      const result = await c.query(
        "select allergies from patient_profiles where patient_id=$1",
        [v.patient],
      );
      return result.rows[0]?.allergies ?? [];
    });
  }
  @Get("consents/:id/conditions") async sharedConditions(
    @Req() r: Request,
    @Param("id") id: string,
  ) {
    return withGrant(r, id, "Viewed conditions", async (c, v) => {
      if (!v.categories.includes("Condition")) throw new ForbiddenException();
      return (
        await c.query(
          "select id,name,status,onset_date::text,resolved_date::text,note,'Patient-reported' as source from conditions where patient=$1 and onset_date between $2 and $3 order by onset_date desc,id",
          [v.patient, v.start_date, v.end_date],
        )
      ).rows;
    });
  }
}
const medCols =
  "id,name,strength,frequency,start_date::text,active,'Patient-reported' AS source";
function sendFile(
  res: Response,
  file: { mime: string; filename: string; content: Buffer } | undefined,
) {
  if (!file) throw new NotFoundException();
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "sandbox");
  res.attachment(file.filename).type(file.mime).send(file.content);
}
async function withGrant<T>(
  r: Request,
  id: string,
  event: string | null,
  fn: (
    c: PoolClient,
    v: {
      patient: string;
      organization?: string;
      doctor: string;
      allow_treatment: boolean;
      categories: string[];
      start_date: string;
      end_date: string;
    },
  ) => Promise<T>,
  exclusive = false,
) {
  const a = await actor(r, "doctor");
  z.uuid().parse(id);
  const c = await db.connect();
  try {
    await c.query("begin");
    const g = await c.query(
      "select membership_id,patient,doctor,allow_treatment,categories,start_date::text,end_date::text from grants where id=$1 and doctor=$2 and status='Approved' and expiry>=current_date " +
        (exclusive ? "for update" : "for share"),
      [id, a.id],
    );
    if (!g.rowCount) throw new ForbiddenException();
    const v = g.rows[0];
    if (v.membership_id) {
      const m = await c.query(
        "select o.name from organization_memberships m join organizations o on o.id=m.organization where m.id=$1 and m.doctor=$2 and m.removed_at is null for share of m",
        [v.membership_id, a.id],
      );
      if (!m.rowCount) throw new ForbiddenException("Clinic membership ended");
      v.organization = m.rows[0].name;
    }
    const result = await fn(c, v);
    if (event) {
      await c.query("insert into audit(actor,grant_id,event) values($1,$2,$3)", [
        a.id,
        id,
        event,
      ]);
    }
    await c.query("commit");
    return result;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}
@Module({ controllers: [Api] })
class App {}
const app = await NestFactory.create<NestExpressApplication>(App, {
  logger: ["warn", "error"],
  rawBody: true,
});
app.disable("x-powered-by");
app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS || 0));
app.use(protect);
app.useBodyParser("json", { limit: "3mb" });
app.setGlobalPrefix("api/v1");
app.useGlobalFilters({
  catch(e: unknown, host: any) {
    const res = host.switchToHttp().getResponse();
    const status =
      e instanceof z.ZodError
        ? 400
        : e instanceof HttpException
          ? e.getStatus()
          : 500;
    res.status(status).json({
      status,
      message:
        e instanceof z.ZodError
          ? "Invalid input"
          : e instanceof HttpException
            ? (e.getStatus() === 404 ? "Not found" : e.message)
            : "Server error",
    });
  },
});
await app.listen(
  Number(process.env.PORT || 43189),
  process.env.HOST || (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1"),
);

const jobs = new Set<Promise<unknown>>();
const timers = new Set<NodeJS.Timeout>();
function job(name:string, period:number, fn:()=>Promise<unknown>) {
  let active=false;
  const run=()=>{
    if(active) return;
    active=true;
    const task=fn().catch(()=>console.error(JSON.stringify({ event:"job_failed", job:name })))
      .finally(()=>{active=false; jobs.delete(task);});
    jobs.add(task);
  };
  run();
  timers.add(setInterval(run,period).unref());
}
job("billing",60000,()=>runBilling(db));
job("medications",3600000,()=>tools.scheduleMedicines(db));
job("cleanup",900000,()=>cleanup(db));
const stopPush=startPush(db,pushProject);
let stopping=false;
async function stop() {
  if(stopping) return;
  stopping=true;
  for(const timer of timers) clearInterval(timer);
  stopPush?.();
  await app.close();
  await Promise.allSettled(jobs);
  await db.end();
}
for(const signal of ["SIGTERM","SIGINT"]) process.once(signal,()=>void stop());
