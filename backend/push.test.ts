import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Pool } from "pg";
import { changeVisit, personalReminder, publishSlots, reserve, resolveFollowUp } from "./appointments.js";
import { notify } from "./notifications.js";
import { scheduleMedicines, setMedicine } from "./patient-tools.js";
import { requestGrant } from "./organizations.js";
import { dispatchPush, fcmTransport, logoutSession, registerPush, removePush, type Transport } from "./push.js";

const project = "synthetic-project";
const hex = () => randomBytes(32).toString("hex");
const fid = () => randomBytes(16).toString("base64url");

test("HTTP v1 targets the FID without leaking clinical or patient data and honors rate limits", async () => {
  const destination = fid();
  const job = {id:"502", token:destination, expires_at:new Date(Date.now()+120000)};
  const send = fcmTransport(project, async (url,init) => {
    assert.equal(url,"https://fcm.googleapis.com/v1/projects/synthetic-project/messages:send");
    assert.equal(new Headers(init?.headers).get("Authorization"),"Bearer fake");
    const {message} = JSON.parse(String(init?.body));
    assert.equal(message.fid,destination);
    assert.deepEqual(message.data,{screen:"inbox"});
    assert.deepEqual(message.notification,{title:"MediVault",body:"You have a new update. Open your secure inbox."});
    assert.equal(message.android.notification.visibility,"PRIVATE");
    assert.ok(parseInt(message.android.ttl)<=120);
    assert.equal(message.apns.headers["apns-push-type"],"alert");
    return Response.json({name:"accepted"});
  }, {getAccessToken: async () => "fake"});
  assert.equal(await send(job),"accepted");
  const error = (status:number,code:string) => fcmTransport(project,
    async () => Response.json({error:{details:[{errorCode:code}]}},{status,headers:{"Retry-After":"180"}}),
    {getAccessToken:async () => "fake"})(job);
  assert.deepEqual(await error(429,"QUOTA_EXCEEDED"),{retry:"HTTP_429",after:180});
  assert.equal(await error(404,"UNREGISTERED"),"unregistered");
  assert.equal(await error(400,"INVALID_ARGUMENT"),"invalid");
});

test("PostgreSQL dispatch handles scheduling, identity changes, concurrent workers and retries", async () => {
  if (process.env.NODE_ENV==="production" || process.env.DATABASE_URL) throw Error("Use embedded PostgreSQL only");
  const schema = "push_test_"+randomBytes(8).toString("hex");
  const testKey=process.env.MV_TEST_DB_PASSWORD;
  const config = {host:"127.0.0.1",port:testKey?55439:55432,user:"postgres",database:"postgres",password:testKey||readFileSync(".local/key","utf8")};
  const admin = new Pool(config);
  await admin.query("create schema "+schema);
  const db = new Pool({...config,options:"-c search_path="+schema});
  try {
    await db.query(readFileSync("schema.sql","utf8"));
    const [p,q,d] = (await db.query(
      `insert into accounts(name,phone,password,role,verified,clinic)
       values('Patient','1','test','patient',false,null),('Other','2','test','patient',false,null),
       ('Doctor','3','test','doctor',true,'Private clinic') returning *`)).rows;
    const session = hex(), second = hex();
    await db.query("insert into sessions values($1,$2,now()+interval '1 hour'),($3,$4,now()+interval '1 hour')",
      [session,p.id,second,q.id]);
    const device = {installation:hex(),platform:"android",fid:fid(),project_id:project};
    const received:string[] = [];
    const send:Transport = async delivery => {received.push(delivery.token);return "accepted";};
    const run = (transport=send) => dispatchPush(db,project,transport);
    await notify(db,p.id,"Appointment booked","Old visit","Appointments");
    await assert.rejects(registerPush(db,p.id,second,device,project));
    await assert.rejects(registerPush(db,p.id,session,device,"another-project"));
    await registerPush(db,p.id,session,device,project);
    await notify(db,q.id,"Appointment booked","Other patient","Appointments");
    await notify(db,p.id,"New prescription","Prescription contents","Records");
    assert.equal(await run(),0);
    const time = new Date(Math.ceil((Date.now()+3*86400000)/1800000)*1800000);
    const [slot] = await publishSlots(db,d.id,{starts_at:time.toISOString()});
    const visit = await reserve(db,p.id,{slot_id:slot.id});
    await Promise.all([run(),run(),run()]);
    assert.deepEqual(received,[device.fid]);
    assert.equal(await run(),0);
    device.fid = fid();
    await registerPush(db,p.id,session,device,project);
    await db.query("update notifications set available_at=clock_timestamp() where reminder_for=$1",[visit.id]);
    assert.equal(await run(),1);
    assert.equal(received.at(-1),device.fid);
    await changeVisit(db,p,visit.id,"cancel");
    await db.query("update notifications set read_at=now() where kind='Appointment cancelled'");
    assert.equal(await run(),0);
    const due = await personalReminder(db,p.id,time);
    const closed = await personalReminder(db,p.id,time);
    await resolveFollowUp(db,p.id,closed.id,"Dismissed");
    await db.query("update notifications set available_at=clock_timestamp() where kind='Follow-up reminder'");
    await db.query("update accounts set reminders_enabled=false where id=$1",[p.id]);
    assert.equal(await run(),0);
    const access = () => requestGrant(db,d.id,{health_id:p.health_id,purpose:"Sensitive",
      categories:["Consultation"],allow_treatment:false,from:"2020-01-01",until:"2099-12-31",expiry:"2099-12-31"});
    const decided = await access();
    await db.query("update grants set status='Denied' where id=$1",[decided.id]);
    assert.equal(await run(),0);
    await access();
    assert.equal(await run(),1);
    await db.query("update accounts set reminders_enabled=true where id=$1",[p.id]);
    assert.equal(await run(async () => ({retry:"HTTP_503",after:90})),1);
    assert.equal(await run(),0);
    const delivery = await db.query(`update push_deliveries set next_attempt=now() where state='pending'
      and notification in (select id from notifications where reminder_for=$1) returning attempts`,[due.id]);
    assert.equal(delivery.rows[0].attempts,1);
    assert.equal(await run(),1);
    assert.equal(await run(),0);
    await removePush(db,q.id,{installation:device.installation});
    assert.equal((await db.query("select count(*)::int n from push_devices")).rows[0].n,1);
    await registerPush(db,q.id,second,device,project);
    await logoutSession(db,session);
    await assert.rejects(registerPush(db,p.id,session,device,project));
    await notify(db,p.id,"Appointment booked","Former owner","Appointments");
    assert.equal(await run(),0);
    await notify(db,q.id,"Appointment booked","New owner","Appointments");
    assert.equal(await run(async () => "unregistered"),1);
    assert.equal((await db.query("select count(*)::int n from push_devices")).rows[0].n,0);
    await registerPush(db,q.id,second,{...device,fid:fid()},project);
    const medicine = (await db.query(`insert into medications(patient,name,strength,frequency,start_date,active)
      values($1,'Synthetic','Sample','Sample',current_date,true) returning id`,[q.id])).rows[0];
    await setMedicine(db,q.id,medicine.id,{times:["08:15","22:30"]});
    const doses = async () => (await db.query(
      "select id from notifications where medication_id=$1 and retired_at is null order by available_at",
      [medicine.id])).rows;
    const firstWindow = await doses();
    assert.ok(firstWindow.length >= 4);
    await Promise.all([scheduleMedicines(db),scheduleMedicines(db)]);
    assert.deepEqual(await doses(),firstWindow);
    await db.query("update notifications set available_at=clock_timestamp() where id=$1",[firstWindow[0].id]);
    await db.query("update accounts set reminders_enabled=false where id=$1",[q.id]);
    assert.equal(await run(),0);
    await db.query("update accounts set reminders_enabled=true where id=$1",[q.id]);
    assert.equal(await run(),1);
    assert.equal(await run(),0);
    await setMedicine(db,q.id,medicine.id,{active:false},true);
    assert.equal((await doses()).length,0);
    await logoutSession(db,second);
    assert.equal((await db.query("select count(*)::int n from push_devices")).rows[0].n,0);
  } finally {
    await db.end();
    await admin.query("drop schema "+schema+" cascade");
    await admin.end();
  }
});
